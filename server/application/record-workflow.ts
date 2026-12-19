import type { Entry } from "../../contracts/domain.js";
import { matchesRecordSearch, recordSearchText } from "../../contracts/record-search.js";
import { canAdminister } from "../../contracts/domain.js";
import type { User } from "../auth.js";
import { sha } from "../auth.js";
import { transaction } from "../db.js";
import { validateMediaReferences } from "./media-service.js";
import {
  assertTechnicianCanSave,
  technicianIdForUser,
  type RecordKind,
} from "../repositories/record-access.js";
import {
  recordRefs,
  recordTotals,
  type RecordFilter,
  type RecordOrder,
  type RecordTotals,
} from "../repositories/record-query.js";
import { readInspections } from "../repositories/inspection-repository.js";
import { readServiceOrders } from "../repositories/service-order-repository.js";
import type { DB } from "../relational-utils.js";
import type { z } from "zod";
import type { recordInput } from "../validation.js";
import {
  receiptFor,
  saveReceipt,
} from "../repositories/sync-receipt-repository.js";

type SaveInput = z.infer<typeof recordInput>;
type Read = (db: DB, filter: RecordFilter) => Promise<Entry[]>;
const readers: Record<RecordKind, Read> = {
  reports: readServiceOrders,
  inspections: readInspections,
};
type Save = (
  db: DB,
  id: string,
  input: SaveInput,
  userId: string,
) => Promise<Entry>;

const searchTextOf = (entry: Entry) =>
  recordSearchText([entry.number, entry.clientName, entry.technicianName, entry.payload]);
const matches = (entry: Entry, query: string) => matchesRecordSearch(searchTextOf(entry), query);

// One snapshot, limited to what this user may see.
function readVisible<T>(
  user: User,
  filter: RecordFilter,
  run: (db: DB, filter: RecordFilter) => Promise<T>,
) {
  return transaction(async (db) => {
    await db.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
    );
    const ownTechnicianId = canAdminister(user.role)
      ? null
      : (await technicianIdForUser(db, user)) || "";
    return run(db, {
      ...filter,
      ownTechnicianId,
      ownUserId: ownTechnicianId ? user.id : undefined,
      technicianId: canAdminister(user.role) ? filter.technicianId : undefined,
    });
  });
}

export async function listRecordKind(
  user: User,
  filter: RecordFilter,
  read: Read,
) {
  const entries = await readVisible(user, filter, read);
  const query = filter.q;
  return query ? entries.filter((entry) => matches(entry, query)) : entries;
}

const SEARCH_BATCH = 100;
const SEARCH_CACHE_LIMIT = 20_000;

// The search covers every text of the form, which is spread over many tables.
// Each record's search text is kept by id and rebuilt only when the record was
// saved (its cursor carries updated_at) or a client or user name changed, since
// those names come from the catalog and not from the record.
type Searchable = { stamp: string; status: Entry["status"]; text: string };
const searchCache = new Map<string, Searchable>();

async function catalogNamesStamp(db: DB) {
  return (
    await db.query(
      `SELECT md5(
         COALESCE((SELECT string_agg(id||':'||name,',' ORDER BY id) FROM users),'')||'|'||
         COALESCE((SELECT string_agg(id||':'||name,',' ORDER BY id) FROM clients),'')
       ) AS stamp`,
    )
  ).rows[0].stamp as string;
}

// `totals` covers every page and comes only with the first one.
export function pageRecords(
  kind: RecordKind,
  user: User,
  { q, ...filter }: RecordFilter,
  { limit, ...order }: RecordOrder & { limit: number },
): Promise<{ items: Entry[]; nextCursor: string | null; totals?: RecordTotals }> {
  return readVisible(user, filter, async (db, visible) => {
    const loaded = new Map<string, Entry>();
    const load = async (ids: string[]) => {
      const missing = ids.filter((id) => !loaded.has(id));
      if (missing.length)
        for (const entry of await readers[kind](db, { ids: missing })) loaded.set(entry.id, entry);
      return ids.map((id) => loaded.get(id)!);
    };
    const first = !order.cursor;
    if (!q) {
      const refs = await recordRefs(db, kind, visible, { ...order, limit: limit + 1 });
      return {
        items: await load(refs.slice(0, limit).map((ref) => ref.id)),
        nextCursor: refs.length > limit ? refs[limit - 1].cursor : null,
        totals: first ? await recordTotals(db, kind, visible) : undefined,
      };
    }
    const refs = await recordRefs(db, kind, visible, order);
    const names = await catalogNamesStamp(db);
    const stampOf = (ref: { id: string; cursor: string }) => kind + ":" + ref.cursor + ":" + names;
    const stale = refs.filter((ref) => searchCache.get(kind + ":" + ref.id)?.stamp !== stampOf(ref));
    if (searchCache.size + stale.length > SEARCH_CACHE_LIMIT) searchCache.clear();
    for (let start = 0; start < stale.length; start += SEARCH_BATCH) {
      const batch = stale.slice(start, start + SEARCH_BATCH);
      const entries = await readers[kind](db, { ids: batch.map((ref) => ref.id) });
      const byId = new Map(entries.map((entry) => [entry.id, entry]));
      for (const ref of batch) {
        const entry = byId.get(ref.id)!;
        searchCache.set(kind + ":" + ref.id, { stamp: stampOf(ref), status: entry.status, text: searchTextOf(entry) });
      }
    }
    const totals = { draft: 0, finalized: 0 };
    const page: string[] = [];
    let nextCursor: string | null = null;
    let last = "";
    for (const ref of refs) {
      const found = searchCache.get(kind + ":" + ref.id)!;
      if (!matchesRecordSearch(found.text, q)) continue;
      totals[found.status]++;
      if (page.length < limit) {
        page.push(ref.id);
        last = ref.cursor;
      } else {
        nextCursor = last;
        if (!first) break;
      }
    }
    return { items: await load(page), nextCursor, totals: first ? totals : undefined };
  });
}

export async function saveRecordKind(
  kind: RecordKind,
  id: string,
  input: SaveInput,
  user: User,
  save: Save,
) {
  const hash = sha(JSON.stringify({ kind, id, input: { ...input, overwrite: undefined } }));
  return transaction(async (db) => {
    // Serialize authorization and the subsequent write using the repository lock.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [kind + ":" + id]);
    await assertTechnicianCanSave(db, kind, id, user);
    const receipt = await receiptFor<Entry>(
      db,
      user.id,
      input.mutationId,
      hash,
    );
    if (receipt)
      return receipt.response ?? (await readers[kind](db, { id }))[0];
    await validateMediaReferences(db, input.payload, user);
    const saved = await save(db, id, input, user.id);
    await saveReceipt(db, user.id, input.mutationId, hash, saved);
    return saved;
  });
}
