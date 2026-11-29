import { randomUUID } from "node:crypto";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import { logger } from "./logger.js";
import { errorHandler, notFound } from "./errors.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { openapi } from "./openapi.js";
import { recordRequest, renderMetrics } from "./metrics.js";

export interface Deps {
  cfg: Config;
  db: Db;
  pool: Pool;
  redis: Redis | null;
}

export function createApp({ cfg, db, pool, redis }: Deps) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use((req, res, next) => {
    const inbound = req.header("x-request-id");
    req.id = inbound && /^[\w-]{8,64}$/.test(inbound) ? inbound : randomUUID();
    res.setHeader("x-request-id", req.id);
    next();
  });
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).id,
      autoLogging: { ignore: (req) => req.url?.startsWith("/health") ?? false },
      serializers: { req: (r) => ({ id: r.id, method: r.method, url: r.url?.split("?")[0] }) },
    }),
  );
  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.on("finish", () => {
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : "unmatched";
      recordRequest(req.method, route, res.statusCode, Number(process.hrtime.bigint() - start) / 1e9);
    });
    next();
  });
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: cfg.CORS_ORIGINS.split(","), credentials: false }));
  app.use(express.json({ limit: "100kb" }));

  app.use(healthRouter(pool, redis));
  app.get("/metrics", (_req, res) => res.type("text/plain; version=0.0.4").send(renderMetrics()));
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openapi));
  app.get("/openapi.json", (_req, res) => res.json(openapi));

  const v1 = express.Router();
  v1.use("/auth", authRouter(db, cfg));
  app.use("/api/v1", v1);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
