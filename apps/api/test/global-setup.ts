// Integration tests share one database: clean throw-away `it-*` data before and after the whole run.
import { cleanupTestData, closeAll } from "./helpers.js";

export async function setup() { await cleanupTestData(); }
export async function teardown() { await cleanupTestData(); await closeAll().catch(() => undefined); }
