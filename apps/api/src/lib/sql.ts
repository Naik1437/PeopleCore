import { sql, type SQL } from "drizzle-orm";
import type { Exec } from "../db/client.js";

export { sql };
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** Run a parameterised query and return rows with camelCased keys. */
export async function q<T = Record<string, any>>(ex: Exec, query: SQL): Promise<T[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await ex.execute(query);
  return res.rows.map((r) => Object.fromEntries(Object.entries(r as object).map(([k, v]) => [camel(k), v]))) as T[];
}
export async function q1<T = Record<string, any>>(ex: Exec, query: SQL): Promise<T | undefined> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return (await q<T>(ex, query))[0];
}
export const isUniqueViolation = (e: unknown, constraint?: string) => {
  const err = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const c = err?.cause ?? err;
  return c?.code === "23505" && (!constraint || c.constraint === constraint);
};
export const pgCode = (e: unknown): string | undefined => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.cause?.code ?? err?.code;
};
