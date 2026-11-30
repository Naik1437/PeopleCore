import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";
import * as business from "./schema.business.js";

// Keep DATE/TIME as plain strings (avoid JS Date timezone surprises); NUMERIC stays a string (exact money).
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1083, (v) => v);

export function createDb(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.PG_POOL_MAX ?? 10), connectionTimeoutMillis: 5000 });
  return { pool, db: drizzle(pool, { schema: { ...schema, ...business } }) };
}
export type Db = ReturnType<typeof createDb>["db"];
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Exec = Db | Tx;
