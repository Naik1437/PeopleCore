// Child process for the crash test: starts a payroll run against an engine that never answers, so the process is killed mid-run.
import "../../src/env.js";
import { loadConfig } from "../../src/config.js";
import { createDb } from "../../src/db/client.js";
import { runPayroll } from "../../src/modules/payroll/payroll.service.js";

const cfg = { ...loadConfig({ ...process.env, NODE_ENV: "test" }), PAYROLL_SERVICE_URL: process.env.HANG_ENGINE_URL! };
const { db } = createDb(cfg.DATABASE_URL);
await runPayroll({ db, cfg, queue: null }, { year: 2025, month: 12 }, { id: "child" }).catch(() => undefined);
