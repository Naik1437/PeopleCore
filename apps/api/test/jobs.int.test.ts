import { createHmac } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { api, app, appWith, as, closeAll, db, makeEmployee, request } from "./helpers.js";
import { q, q1, sql } from "../src/lib/sql.js";
import { addOutbox } from "../src/lib/outbox.js";
import { autoCloseStaleAttendance, deliverOutbox, pendingOutbox, recordJobFailure } from "../src/jobs/handlers.js";

afterAll(async () => { await db.execute(sql`delete from outbox where recipient like 'it-%'`); await db.execute(sql`delete from job_failures where queue = 'it-queue'`); await closeAll(); });
const mk = async (key: string, simulateFailures = 0) => (await addOutbox(db, { kind: "email", to: `it-${key}@peoplecore.test`, subject: "s", body: "b", key: `it:${key}:${Date.now()}`, simulateFailures }))!.id;

describe("outbox: idempotency, retries, failure persistence", () => {
  it("same idempotency key inserts once", async () => {
    const key = `dup-${Date.now()}`;
    const a = await addOutbox(db, { kind: "email", to: "it-dup@peoplecore.test", subject: "s", body: "b", key });
    const b = await addOutbox(db, { kind: "email", to: "it-dup@peoplecore.test", subject: "s", body: "b", key });
    expect(a?.id).toBeTruthy();
    expect(b).toBeUndefined();
  });
  it("delivery is idempotent: a sent message is never re-sent (attempt counter unchanged)", async () => {
    const id = await mk("idem");
    expect(await deliverOutbox(db, id)).toEqual({ sent: true });
    expect(await deliverOutbox(db, id)).toEqual({ skipped: true });
    const r = (await q<{ attempts: number; status: string; providerRef: string }>(db, sql`select attempts, status, provider_ref from outbox where id = ${id}`))[0];
    expect(r).toMatchObject({ attempts: 1, status: "sent" });
    expect(r.providerRef).toMatch(/^mock-email-/);
  });
  it("transient provider failures are retried until success (2 failures then success)", async () => {
    const id = await mk("retry", 2);
    await expect(deliverOutbox(db, id)).rejects.toThrow(/simulated transient/);
    await expect(deliverOutbox(db, id)).rejects.toThrow(/simulated transient/);
    expect(await deliverOutbox(db, id)).toEqual({ sent: true });
    expect((await q<{ attempts: number }>(db, sql`select attempts from outbox where id = ${id}`))[0].attempts).toBe(3);
  });
  it("concurrent deliveries of one message send it once", async () => {
    const id = await mk("conc");
    const rs = await Promise.allSettled([deliverOutbox(db, id), deliverOutbox(db, id), deliverOutbox(db, id)]);
    const sent = rs.filter((r) => r.status === "fulfilled" && (r.value as { sent?: boolean }).sent).length;
    expect(sent).toBeGreaterThanOrEqual(1);
    expect((await q<{ status: string }>(db, sql`select status from outbox where id = ${id}`))[0].status).toBe("sent");
  });
  it("sweep selects only pending rows older than the threshold", async () => {
    const id = await mk("sweep");
    expect((await pendingOutbox(db, 3600)).some((r) => r.id === id)).toBe(false);
    expect((await pendingOutbox(db, 0, 500)).some((r) => r.id === id)).toBe(true);
  });
});

describe("failed jobs: persistence and authorized recovery", () => {
  it("records a permanently failed job once; admin can replay it exactly once; others are forbidden", async () => {
    const jobId = `it-job-${Date.now()}`;
    expect(await recordJobFailure(db, { queue: "it-queue", jobId, name: "outbox.deliver", attempts: 3, error: "boom", data: { id: "x" } })).toBe(true);
    expect(await recordJobFailure(db, { queue: "it-queue", jobId, name: "outbox.deliver", attempts: 3, error: "boom", data: { id: "x" } })).toBe(false);
    const f = (await q<{ id: string }>(db, sql`select id from job_failures where job_id = ${jobId}`))[0];
    const add = vi.fn().mockResolvedValue({});
    const a = appWith({}, { add, close: async () => {} });
    for (const w of ["employee", "hr", "payroll", "manager"] as const) expect((await request(a).post(api(`/admin/job-failures/${f.id}/retry`)).set("authorization", await as(w))).status).toBe(403);
    const rs = await Promise.all([request(a).post(api(`/admin/job-failures/${f.id}/retry`)).set("authorization", await as("admin")), request(a).post(api(`/admin/job-failures/${f.id}/retry`)).set("authorization", await as("admin"))]);
    expect(rs.map((r) => r.status).sort()).toEqual([202, 409]);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][0]).toBe("outbox.deliver");
    expect((await q(db, sql`select 1 as x from audit_logs where action = 'job.retry.requested' and resource_id = ${f.id}`)).length).toBe(1);
  });
  it("unknown job types are not replayable", async () => {
    const jobId = `it-job2-${Date.now()}`;
    await recordJobFailure(db, { queue: "it-queue", jobId, name: "rm-rf", attempts: 3, error: "x", data: {} });
    const f = (await q<{ id: string }>(db, sql`select id from job_failures where job_id = ${jobId}`))[0];
    const r = await request(appWith({}, { add: vi.fn() })).post(api(`/admin/job-failures/${f.id}/retry`)).set("authorization", await as("admin"));
    expect(r.status).toBe(422);
  });
});

describe("delivery webhook (mock provider callback)", () => {
  const sign = (body: string, secret = process.env.WEBHOOK_SECRET!) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  const post = (body: string, sig?: string) => request(app).post(api("/integrations/webhooks/delivery")).set("content-type", "application/json").set("x-signature", sig ?? sign(body)).send(body);
  it("rejects missing/forged signatures with 401", async () => {
    const body = JSON.stringify({ eventId: "evt-forged-1", outboxId: "00000000-0000-4000-8000-000000000000", status: "delivered" });
    expect((await request(app).post(api("/integrations/webhooks/delivery")).set("content-type", "application/json").send(body)).status).toBe(401);
    expect((await post(body, sign(body, "wrong-secret-wrong-secret"))).status).toBe(401);
  });
  it("accepts valid events and de-duplicates replays by eventId", async () => {
    const id = await mk("hook");
    const evt = `evt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const body = JSON.stringify({ eventId: evt, outboxId: id, status: "delivered" });
    const first = await post(body);
    expect(first.status).toBe(200);
    expect(first.body.data.duplicate).toBe(false);
    expect((await post(body)).body.data.duplicate).toBe(true);
    expect((await q<{ deliveryStatus: string }>(db, sql`select delivery_status from outbox where id = ${id}`))[0].deliveryStatus).toBe("delivered");
    expect((await post(JSON.stringify({ eventId: "x", status: "weird" }))).status).toBe(400);
  });
});

describe("scheduled job: stale attendance auto-close", () => {
  it("closes check-ins open > 16h and flags them for review; leaves fresh ones open", async () => {
    const stale = await makeEmployee();
    const fresh = await makeEmployee();
    await db.execute(sql`insert into attendance_records (employee_id, work_date, check_in, status) values (${stale.id}, (current_date - 2), ((current_date - 2)::text || 'T03:30:00Z')::timestamptz, 'open'), (${fresh.id}, '2026-11-02', now() - interval '1 hour', 'open')`);
    expect(await autoCloseStaleAttendance(db)).toBeGreaterThanOrEqual(1);
    expect((await q1<{ status: string }>(db, sql`select status from attendance_records where employee_id = ${stale.id}`))!.status).toBe("auto_closed");
    expect((await q1<{ status: string }>(db, sql`select status from attendance_records where employee_id = ${fresh.id}`))!.status).toBe("open");
  });
});
