import { createHash } from "node:crypto";
import { StorageConflictError, StorageNotFoundError, type ObjectStorage } from "../object-storage/types.js";
import { reportTeam, type Entry } from "../../contracts/domain.js";
import { pool } from "../db.js";
import { catalogTables, reference } from "../repositories/catalog-repository.js";
import { fail } from "../errors.js";
import { documentForRecord } from "../documents.js";
import { getObjectStorage } from "../object-storage/index.js";
import { concurrencySetting, createConcurrencyLimit } from "../concurrency.js";

export const DOCUMENT_CACHE = "documents";

type GenerateDocument = (
  item: Entry,
  format: "pdf" | "docx",
) => Promise<Buffer>;

export function createDocumentService(
  generate: GenerateDocument = (item, format) =>
    documentForRecord(item, format, getObjectStorage()),
  limit = concurrencySetting("DOCUMENT_CONCURRENCY"),
  cache?: () => ObjectStorage,
) {
  const run = createConcurrencyLimit(
    limit,
    "Há outro documento em geração. Aguarde e tente novamente.",
  );
  const pending = new Map<string, Promise<Buffer>>();
  return async (item: Entry, format: "pdf" | "docx") => {
    if (!cache || format !== "pdf") return run(() => generate(item, format));
    const storage = cache();
    const key = pdfStorageKey(item);
    const existing = pending.get(key);
    if (existing) return existing;
    const task = (async () => {
      const cached = await storage.read(key).catch((error: unknown) => {
        if (!(error instanceof StorageNotFoundError)) throw error;
        return null;
      });
      if (cached) return cached;
      return run(async () => {
        const bytes = await generate(item, "pdf");
        try {
          await storage.save(key, bytes, "application/pdf");
          return bytes;
        } catch (error) {
          if (!(error instanceof StorageConflictError)) throw error;
          return storage.read(key);
        }
      });
    })().finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  };
}

// The same authorized snapshot uses the same artifact, regardless of device or converter metadata.
// When a layout changes, raise its number: otherwise unchanged records keep the old file.
function pdfStorageKey(item: Entry) {
  const hash = createHash("sha256").update(JSON.stringify(item, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value,
  )).digest("hex");
  const layout = item.kind === "reports" && item.status === "draft" ? "pdf-v2" : "pdf-v1";
  return DOCUMENT_CACHE + "/" + layout + "/" + hash + ".pdf";
}

// A working copy keeps raw selections for later editing. A valid-looking ID
// there is not proof that its catalogue row exists or belongs to the client.
export async function validateWorkingDocumentLinks(item: Entry) {
  const client = await reference(pool, item.clientId, "clients", true);
  const equipment = await reference(pool, item.equipmentId, "equipment", true);
  if (equipment && equipment.clientId !== client?.id)
    throw fail(422, "Equipamento não pertence ao cliente selecionado.");
  await reference(pool, item.vehicleId ?? null, "vehicles", true);
  const technicians = item.kind === "reports"
    ? reportTeam(item).map((member) => member.technicianId)
    : [item.technicianId, item.payload.approvedByTechnicianId as string | null | undefined];
  const checkLinks = async (kind: "technicians" | "parts", ids: (string | null | undefined)[]) => {
    const requested = [...new Set(ids.filter(Boolean))];
    if (!requested.length) return;
    const result = await pool.query(
      `SELECT id FROM ${catalogTables[kind]} WHERE id=ANY($1::text[])`, [requested],
    );
    if (result.rowCount !== requested.length) throw fail(422, "Cadastro inexistente: " + kind);
  };
  await checkLinks("technicians", technicians);
  if (item.kind === "reports")
    await checkLinks("parts", item.payload.parts.map((part: { catalogId?: string }) => part.catalogId));
}
