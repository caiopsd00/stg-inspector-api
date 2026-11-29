import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApp } from "../server/app.js";
import { androidBuildHeader, buildNeedsUpdate, readMobileUpdatePolicy, requestUpdateFeature } from "../server/mobile-updates.js";

const portable = {
  latest: 5, version: "1.2.0",
  downloadUrl: "https://expo.dev/artifacts/eas/example.apk",
};

test("políticas opcionais, gerais e por ação comparam build, não a versão exibida", () => {
  const parse = (extra = {}) => readMobileUpdatePolicy(JSON.stringify({ ...portable, ...extra }));
  assert.equal(buildNeedsUpdate(parse(), "2"), false);
  assert.equal(buildNeedsUpdate(parse({ minimum: 4 }), "3"), true);
  assert.equal(buildNeedsUpdate(parse({ minimum: 4 }), "4"), false);
  const scoped = parse({ features: { pdf: 4 } });
  assert.equal(buildNeedsUpdate(scoped, "3", "pdf"), true);
  assert.equal(buildNeedsUpdate(scoped, "3", "finalize"), false);
  assert.equal(buildNeedsUpdate(scoped, undefined, "pdf"), false);
  assert.equal(buildNeedsUpdate(scoped, "5", "pdf"), false);
});

test("classifica PDF, finalização e cadastros sem bloquear rascunhos ou seletores", () => {
  const f = (path: string, method = "GET", body?: unknown) => requestUpdateFeature({ path, method, body });
  assert.equal(f("/reports/id/document/pdf"), "pdf");
  assert.equal(f("/inspections/id", "PUT", { saveIntent: "finalize" }), "finalize");
  assert.equal(f("/inspections/id", "PUT", { saveIntent: "draft" }), undefined);
  assert.equal(f("/users/id", "PUT"), "registrations");
  assert.equal(f("/catalog/clients/id", "DELETE"), "registrations");
  assert.equal(f("/catalog/clients"), undefined);
});

test("ignora funções desconhecidas sem desativar o mínimo geral ou as outras funções", () => {
  const policy = readMobileUpdatePolicy(JSON.stringify({
    ...portable, minimum: 3, features: { pdf: 4, exportarExcel: 999 },
  }));
  assert.deepEqual(policy?.features, { pdf: 4 });
  assert.equal(policy?.latest, 5);
  assert.equal(buildNeedsUpdate(policy, "2"), true);
  assert.equal(buildNeedsUpdate(policy, "3"), false);
  assert.equal(buildNeedsUpdate(policy, "3", "pdf"), true);
  assert.equal(readMobileUpdatePolicy(JSON.stringify({ ...portable, features: { pdf: 6 } })), null);
});

test("falhas de configuração nunca exigem baixar APK de domínio não autorizado", () => {
  assert.equal(readMobileUpdatePolicy(undefined), null);
  assert.equal(readMobileUpdatePolicy(JSON.stringify({ ...portable, minimum: 6 })), null);
  assert.equal(readMobileUpdatePolicy(JSON.stringify({ ...portable, downloadUrl: "https://expo.dev.example.test/artifacts/eas/file.apk" })), null);
});

test("a API divulga a política sem login e responde 426 antes de autenticar APK bloqueado", async () => {
  const previous = process.env.MOBILE_ANDROID_UPDATE_POLICY;
  process.env.MOBILE_ANDROID_UPDATE_POLICY = JSON.stringify({ ...portable, minimum: 4 });
  const server = createApp().listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const update = await fetch(base + "/api/mobile/update", { headers: { [androidBuildHeader]: "3" } });
    assert.equal(update.status, 200);
    assert.equal(update.headers.get("cache-control"), "no-store");
    assert.equal((await update.json()).policy.minimum, 4);
    const blocked = await fetch(base + "/api/reports", { headers: { [androidBuildHeader]: "3" } });
    assert.equal(blocked.status, 426);
    assert.equal((await blocked.json()).code, "MOBILE_UPDATE_REQUIRED");
    assert.equal((await fetch(base + "/api/reports")).status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (previous === undefined) delete process.env.MOBILE_ANDROID_UPDATE_POLICY;
    else process.env.MOBILE_ANDROID_UPDATE_POLICY = previous;
  }
});
