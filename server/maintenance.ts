import { DOCUMENT_CACHE } from "./application/document-service.js";
import { pool } from "./db.js";
import { getObjectStorage } from "./object-storage/index.js";
import { trimReceipts } from "./repositories/sync-receipt-repository.js";

const DAY = 24 * 60 * 60 * 1000;
const CACHE_DAYS = 30;

// Nothing here removes business data: receipts keep their identification and
// documents are generated again on demand.
async function cleanUp() {
  const unusedSince = new Date(Date.now() - CACHE_DAYS * DAY);
  const tasks = [
    trimReceipts(pool),
    getObjectStorage().deleteUnused?.(DOCUMENT_CACHE, unusedSince),
  ];
  for (const result of await Promise.allSettled(tasks))
    if (result.status === "rejected")
      console.error("Limpeza diária incompleta.", result.reason);
}

export function scheduleMaintenance() {
  void cleanUp();
  setInterval(cleanUp, DAY).unref();
}
