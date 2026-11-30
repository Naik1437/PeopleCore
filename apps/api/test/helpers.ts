// Integration test helpers: real Postgres + Redis + payroll engine (docker compose up -d), seeded database.
import "../src/env.js";
import { randomBytes } from "node:crypto";
import { Redis } from "ioredis";
import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig, type Config } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import { q, sql } from "../src/lib/sql.js";

export const cfg: Config = loadConfig({ ...process.env, NODE_ENV: "test" });
export const { pool, db } = createDb(cfg.DATABASE_URL);
export const redis = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: 1 });
export const app = createApp({ cfg, db, pool, redis });
export const appWith = (over: Partial<Config>, queue: unknown = null) => createApp({ cfg: { ...cfg, ...over }, db, pool, redis, queue: queue as never });
export const api = (p: string) => `/api/v1${p}`;

const tokens = new Map<string, string>();
export async function tokenFor(email: string, password = process.env.SEED_PASSWORD!): Promise<string> {
  const key = `${email}:${password}`;
  if (!tokens.has(key)) {
    const r = await request(app).post(api("/auth/login")).send({ email, password });
    if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status}`);
    tokens.set(key, r.body.accessToken);
  }
  return tokens.get(key)!;
}
export const roles = {
  admin: "admin@peoplecore.test",
  hr: "hr@peoplecore.test",
  payroll: "payroll@peoplecore.test",
  manager: "manager@peoplecore.test",
  employee: "employee@peoplecore.test",
} as const;
export const as = async (who: keyof typeof roles) => `Bearer ${await tokenFor(roles[who])}`;
export const bearer = (t: string) => `Bearer ${t}`;

export async function empId(email: string): Promise<string> {
  return (await q<{ id: string }>(db, sql`select id from employees where email = ${email}`))[0].id;
}

/** Create a throw-away active employee with a login (via the real HR API). Cleaned up by cleanupTestData. */
export async function makeEmployee(opts: { managerEmail?: string; role?: string; hireDate?: string; shift?: "Night" | "General" } = {}) {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const email = `it-${tag}@peoplecore.test`;
  const password = `${randomBytes(9).toString("hex")}-Aa1!`; // generated per user; no literal credentials in source
  const hr = await as("hr");
  const mgr = opts.managerEmail ? await empId(opts.managerEmail) : null;
  const c = await request(app).post(api("/employees")).set("authorization", hr).send({ fullName: `Test ${tag}`, email, hireDate: opts.hireDate ?? "2026-01-05", managerId: mgr, account: { role: opts.role ?? "employee", initialPassword: password } });
  if (c.status !== 201) throw new Error(`makeEmployee failed ${c.status} ${JSON.stringify(c.body)}`);
  const id: string = c.body.data.id;
  const t = await request(app).post(api(`/employees/${id}/transition`)).set("authorization", hr).send({ to: "active" });
  if (t.status !== 200) throw new Error("activate failed");
  if (opts.shift === "Night") {
    const s = (await q<{ id: string }>(db, sql`select id from shifts where name = 'Night'`))[0].id;
    await db.execute(sql`insert into shift_assignments (employee_id, shift_id, effective_from) values (${id}, ${s}, '2024-01-01') on conflict (employee_id, effective_from) do update set shift_id = excluded.shift_id`);
  }
  const token = await tokenFor(email, password);
  return { id, email, password, token, auth: bearer(token) };
}

export async function cleanupTestData() {
  await db.execute(sql`delete from refresh_tokens where user_id in (select id from users where email like 'it-%@peoplecore.test')`);
  await db.execute(sql`delete from payments where payslip_id in (select id from payslips where employee_id in (select id from employees where email like 'it-%@peoplecore.test'))`);
  await db.execute(sql`delete from payslips where employee_id in (select id from employees where email like 'it-%@peoplecore.test')`);
  const itUsers = sql`(select id from users where email like 'it-%@peoplecore.test')`;
  await db.execute(sql`delete from documents where uploaded_by in ${itUsers}`);
  await db.execute(sql`update leave_requests set manager_decided_by = null where manager_decided_by in ${itUsers}`);
  await db.execute(sql`update leave_requests set final_decided_by = null where final_decided_by in ${itUsers}`);
  await db.execute(sql`update attendance_corrections set decided_by = null where decided_by in ${itUsers}`);
  await db.execute(sql`update payroll_runs set requested_by = null where requested_by in ${itUsers}`);
  await db.execute(sql`delete from users where email like 'it-%@peoplecore.test'`);
  await db.execute(sql`delete from employees where email like 'it-%@peoplecore.test'`);
}
/** Remove payroll artefacts for a month so payroll tests are repeatable. */
export async function resetPayrollMonth(year: number, month: number) {
  const p = await q<{ id: string }>(db, sql`select id from payroll_periods where year = ${year} and month = ${month}`);
  if (!p[0]) return;
  const id = p[0].id;
  await db.execute(sql`delete from payments where payslip_id in (select id from payslips where period_id = ${id})`);
  await db.execute(sql`delete from bank_exports where run_id in (select id from payroll_runs where period_id = ${id})`);
  await db.execute(sql`delete from payslips where period_id = ${id}`);
  await db.execute(sql`delete from payroll_runs where period_id = ${id}`);
  await db.execute(sql`delete from payroll_periods where id = ${id}`);
}
/** Each test file removes its throw-away fixtures so later files (e.g. payroll runs) never see them. */
export const closeAll = async () => { await cleanupTestData(); await pool.end(); redis.disconnect(); };
export { request };
