import express from "express";
import { z } from "zod";

import { databaseIdentity } from "./application/database-identity.js";
import { requireAuth } from "./auth.js";
import { createAuthRoutes } from "./routes/auth.routes.js";
import { createCatalogRoutes } from "./routes/catalog.routes.js";
import { createDocumentsRoutes } from "./routes/documents.routes.js";
import { createMediaRoutes } from "./routes/media.routes.js";
import { createRecordsRoutes } from "./routes/records.routes.js";
import { createUsersRoutes } from "./routes/users.routes.js";
import { type ErrorCode } from "./errors.js";
import { httpConfig } from "./http-config.js";
import { androidBuildHeader, buildNeedsUpdate, readMobileUpdatePolicy, requestUpdateFeature } from "./mobile-updates.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  const { allowAllOrigins, origins, trustProxy } = httpConfig();
  const mobileUpdatePolicy = readMobileUpdatePolicy(process.env.MOBILE_ANDROID_UPDATE_POLICY);
  app.set("trust proxy", trustProxy);

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Frame-Options", "DENY");
    // Always: a cached photo loaded by <img> (no Origin) must not answer a fetch.
    res.setHeader("Vary", "Origin");
    const origin = req.headers.origin;
    if (origin && !allowAllOrigins && !origins.includes(origin)) {
      res.status(403).json({ error: "Origem não autorizada." });
      return;
    }
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
    res.setHeader(
      "Access-Control-Allow-Headers",
      `Content-Type,Authorization,X-BRLIFT-Database,X-BRLIFT-Contract,${androidBuildHeader}`,
    );
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET,POST,PUT,DELETE,OPTIONS",
    );
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.get("/health", async (_req, res) => {
    res.json({
      ok: true,
      service: "brlift-api",
      ...(await databaseIdentity()),
    });
  });

  app.get("/api/mobile/update", (_req, res) => res.json({ policy: mobileUpdatePolicy }));
  app.use("/api", (req, res, next) => {
    if (buildNeedsUpdate(mobileUpdatePolicy, req.get(androidBuildHeader))) {
      res.status(426).json({ error: "Atualize o BR LIFT para continuar.", code: "MOBILE_UPDATE_REQUIRED" });
      return;
    }
    next();
  });

  const authRoutes = createAuthRoutes();
  app.use(
    "/api/auth",
    express.json({ limit: "16kb", inflate: false }),
    authRoutes.publicRoutes,
  );
  app.use("/api", requireAuth);
  // A 25 MB photo grows by a third as base64; other requests stay smaller.
  app.use("/api/media", express.json({ limit: "35mb", inflate: false }));
  app.use("/api", express.json({ limit: "16mb", inflate: false }));
  app.use("/api/auth", authRoutes.privateRoutes);
  app.use("/api", (req, res, next) => {
    if (buildNeedsUpdate(mobileUpdatePolicy, req.get(androidBuildHeader), requestUpdateFeature(req))) {
      res.status(426).json({ error: "Atualize o BR LIFT para usar esta função.", code: "MOBILE_UPDATE_REQUIRED" });
      return;
    }
    next();
  });

  app.use("/api", async (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const identity = await databaseIdentity();
    if (req.get("X-BRLIFT-Contract") !== String(identity.contractVersion)) {
      res.status(428).json({
        error:
          "Aplicativo desatualizado. Atualize web/mobile e backend juntos; não apague seus dados locais.",
        code: "CLIENT_OUTDATED",
      });
      return;
    }
    if (req.get("X-BRLIFT-Database") !== identity.databaseId) {
      res.status(428).json({
        error:
          "Banco reinicializado ou aplicativo desatualizado. Entre novamente e reinicialize o espaço local antes de enviar dados.",
        code: "DATABASE_CHANGED",
      });
      return;
    }
    next();
  });

  app.use("/api", createUsersRoutes());
  app.use("/api", createCatalogRoutes());
  app.use("/api", createMediaRoutes());
  app.use("/api", createDocumentsRoutes());
  app.use("/api", createRecordsRoutes());

  app.use(
    (
      error: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (error.type === "entity.parse.failed") {
        res.status(400).json({ error: "Corpo JSON inválido." });
        return;
      }
      if (error.type === "entity.too.large") {
        res.status(413).json({ error: "A requisição excede o tamanho permitido." });
        return;
      }
      if (error instanceof z.ZodError) {
        res.status(422).json({
          error: error.issues
            .map((issue) => issue.path.join(".") + ": " + issue.message)
            .join("; "),
        });
        return;
      }
      if (error.code === "23505") {
        res.status(409).json({
          error:
            "Número, documento ou código já cadastrado. Use outro valor ou edite o cadastro existente.",
          code: "ALREADY_REGISTERED" satisfies ErrorCode,
        });
        return;
      }
      if (error.code === "23503") {
        res.status(422).json({ error: "Referência a cadastro inexistente." });
        return;
      }
      if (
        ["23514", "22003", "22007", "22008", "22P02", "23502"].includes(
          error.code,
        )
      ) {
        res.status(422).json({
          error:
            "Dados inválidos: confira os campos numéricos, datas e vínculos obrigatórios.",
        });
        return;
      }
      if (!error.status) console.error(error);
      res.status(error.status || 500).json({
        error: error.status
          ? error.message
          : "Não foi possível concluir a operação.",
        ...(error.status && error.code ? { code: error.code } : {}),
      });
    },
  );
  return app;
}
