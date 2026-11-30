import assert from "node:assert/strict";
import test from "node:test";

import type { Entry } from "../contracts/domain.js";
import { StorageNotFoundError } from "../server/object-storage/types.js";
import { createDocumentService } from "../server/application/document-service.js";
import {
  concurrencySetting,
  createConcurrencyLimit,
} from "../server/concurrency.js";

test("PDF em andamento não admite outra geração e libera a vaga ao terminar", async () => {
  let finish!: (result: Buffer) => void;
  let calls = 0;
  const generate = createDocumentService(async () => {
    calls++;
    return new Promise<Buffer>((resolve) => {
      finish = resolve;
    });
  }, 1);
  const entry = {} as Entry;
  const first = generate(entry, "pdf");
  await assert.rejects(generate(entry, "docx"), { status: 429 });
  assert.equal(calls, 1);
  finish(Buffer.from("first"));
  assert.equal((await first).toString(), "first");
  const next = generate(entry, "pdf");
  finish(Buffer.from("next"));
  assert.equal((await next).toString(), "next");
});

test("falha de conversão ou upload não deixa o processamento bloqueado", async () => {
  const run = createConcurrencyLimit(1, "Ocupado");
  await assert.rejects(
    run(async () => {
      throw Error("Falha de disco");
    }),
    /Falha de disco/,
  );
  assert.equal(await run(async () => "recuperado"), "recuperado");
  await assert.rejects(
    run(() => {
      throw Error("Falha síncrona");
    }),
    /Falha síncrona/,
  );
  assert.equal(
    await run(async () => "recuperado novamente"),
    "recuperado novamente",
  );
});

test("concorrência inválida é rejeitada em vez de liberar trabalho sem limite", () => {
  const name = "BRLIFT_TEST_CONCURRENCY";
  const before = process.env[name];
  try {
    delete process.env[name];
    assert.equal(concurrencySetting(name), 1);
    for (const invalid of ["", "0", "-1", "1.5", "5", "Infinity", "NaN"]) {
      process.env[name] = invalid;
      assert.throws(() => concurrencySetting(name), /inteiro entre 1 e 4/);
    }
    process.env[name] = "2";
    assert.equal(concurrencySetting(name), 2);
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
});

test("PDFs simultâneos e repetidos da mesma revisão reutilizam os mesmos bytes", async () => {
  const cache = new Map<string, Buffer>();
  let conversions = 0;
  const download = createDocumentService(async () => Buffer.from("PDF " + ++conversions), 1, () => ({
    async read(key) {
      const value = cache.get(key);
      if (!value) throw new StorageNotFoundError(key);
      return value;
    },
    async save(key, bytes) { cache.set(key, bytes); },
    async exists(key) { return cache.has(key); },
    async delete(key) { cache.delete(key); },
  }));
  const web = { id: "record", version: 1, payload: { notes: "Texto", type: "Externo" } } as Entry;
  const mobile = { ...web, payload: { type: "Externo", notes: "Texto" } } as Entry;
  const [first, second] = await Promise.all([download(web, "pdf"), download(mobile, "pdf")]);
  assert.deepEqual(first, second);
  assert.deepEqual(await download(mobile, "pdf"), first);
  assert.equal(conversions, 1);
  assert.notDeepEqual(await download({ ...web, version: 2 }, "pdf"), first);
});
