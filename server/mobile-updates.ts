import type { Request } from "express";
import { z } from "zod";

export const androidBuildHeader = "X-BRLIFT-Android-Build";
const build = z.number().int().min(1).max(2_100_000_000);
// Strip flags this server does not implement, without clearing the policy.
const featureBuilds = z.object({
  pdf: build.optional(),
  finalize: build.optional(),
  registrations: build.optional(),
});

function supportedDownload(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      ((url.hostname === "admin.brlift.com.br" && url.pathname.startsWith("/updates/") && url.pathname.endsWith(".apk")) ||
        (url.hostname === "expo.dev" && url.pathname.startsWith("/artifacts/eas/")));
  } catch { return false; }
}

const schema = z.strictObject({
  latest: build,
  minimum: build.optional(),
  features: featureBuilds.optional(),
  version: z.string().trim().min(1).max(32),
  downloadUrl: z.string().max(2048).refine(supportedDownload),
  message: z.string().trim().max(240).optional(),
}).refine((policy) => [policy.minimum, ...Object.values(policy.features ?? {})]
  .every((min) => min === undefined || min <= policy.latest));

export type MobileUpdatePolicy = z.infer<typeof schema>;
export type UpdateFeature = keyof z.infer<typeof featureBuilds>;
export function readMobileUpdatePolicy(value: string | undefined): MobileUpdatePolicy | null {
  if (!value?.trim()) return null;
  try {
    return schema.parse(JSON.parse(value));
  } catch {
    // Do not turn a typo into a compulsory update without a usable APK URL.
    console.warn("MOBILE_ANDROID_UPDATE_POLICY inválida; política desativada.");
    return null;
  }
}

export function buildNeedsUpdate(policy: MobileUpdatePolicy | null, header: string | undefined, feature?: UpdateFeature) {
  // Web and APKs shipped before this protocol have no build header.
  if (!policy || !header || !/^[1-9]\d{0,9}$/.test(header)) return false;
  const installed = Number(header);
  return installed < (policy.minimum ?? 0) ||
    (!!feature && installed < (policy.features?.[feature] ?? 0));
}

export function requestUpdateFeature(req: Pick<Request, "path" | "method" | "body">): UpdateFeature | undefined {
  let path: string;
  try { path = decodeURIComponent(req.path); } catch { return undefined; }
  if (/^\/(reports|inspections)\/[^/]+\/document\/pdf\/?$/i.test(path)) return "pdf";
  if (req.method === "PUT" && /^\/(reports|inspections)\/[^/]+\/?$/i.test(path) && req.body?.saveIntent === "finalize")
    return "finalize";
  if (/^\/users(?:\/|$)/i.test(path) || (/^\/catalog\//i.test(path) && ["PUT", "DELETE"].includes(req.method)))
    return "registrations";
}
