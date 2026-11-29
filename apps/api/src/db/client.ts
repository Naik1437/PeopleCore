import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";

export function createDb(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 5000 });
  return { pool, db: drizzle(pool, { schema }) };
}
export type Db = ReturnType<typeof createDb>["db"];
