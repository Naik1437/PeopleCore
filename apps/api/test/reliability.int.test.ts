// Reliability regressions for FINAL_VERIFICATION findings. All data is isolated (it-* recipients / fresh employees).
import { afterAll, describe, expect, it, vi } from "vitest";
import { api, app, appWith, as, closeAll, db, makeEmployee, request, resetPayrollMonth, roles } from "./helpers.js";
import { q, q1, sql } from "../src/lib/sql.js";
import { addOutbox } from "../src/lib/outbox.js";
import { applyDeliveryEvent, autoCloseStaleAttendance, deliverOutbox, markFailureResolved, markRetryEnqueued, pendingOutbox, pendingRetryIntents, recordJobFailure } from "../src/jobs/handlers.js";
import { messageIdFor, sendViaSandbox } from "../src/jobs/provider.js";

afterAll(async () => { await resetPayrollMonth(2025, 11); await db.execute(sql`delete from outbox where recipient like 'it-%'`); await db.execute(sql`delete from job_failures where queue = 'it-rel'`); await closeAll(); });
const mkFailure = async (name = "outbox.deliver") => { const jobId = `it-rel-${Date.now()}-${Math.random().toString(36).slice(2)}`; await recordJobFailure(db, { queue: "it-rel", jobId, name, attempts: 3, error: "boom", data: { id: "x" } }); return (await q1<{ id: string }>(db, sql`select id from job_failures where job_id = ${jobId}`))!.id; };

describe("logout revokes access tokens immediately", () => {
  it("the access token stops working the moment the session is logged out", async () => {
    const e = await makeEmployee();
    const l = await request(app).post(api("/auth/login")).send({ email: e.email, password: e.password });
    const bearerTok = `Bearer ${l.body.accessToken}`;
    expect((await request(app).get(api("/auth/me")).set("authorization", bearerTok)).status).toBe(200);
    expect((await request(app).post(api("/auth/logout")).send({ refreshToken: l.body.refreshToken })).status).toBe(204);
    expect((await request(app).get(api("/auth/me")).set("authorization", bearerTok)).status).toBe(401);
    // another session of the same user is unaffected
    expect((await request(app).get(api("/auth/me")).set("authorization", e.auth)).status).toBe(200);
  });
});

describe("failed-job retry is a durable intent (never resolved before success)", () => {
  it("queue outage: intent recorded (503), failure stays unresolved, reconciler finds it, no double request", async () => {
    const id = await mkFailure();
    const down = appWith({}, { add: vi.fn().mockRejectedValue(new Error("ECONNREFUSED redis")) });
    const r = await request(down).post(api(`/admin/job-failures/${id}/retry`)).set("authorization", await as("admin"));
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("QUEUE_UNAVAILABLE");
    const row = (await q1<{ resolvedAt: Date | null; retryRequestedAt: Date | null; retryEnqueuedAt: Date | null }>(db, sql`select resolved_at, retry_requested_at, retry_enqueued_at from job_failures where id = ${id}`))!;
    expect(row.resolvedAt).toBeNull();
    expect(row.retryRequestedAt).not.toBeNull();
    expect(row.retryEnqueuedAt).toBeNull();
    expect((await pendingRetryIntents(db)).some((i) => i.id === id)).toBe(true); // the sweep re-enqueues it when Redis is back
    const again = await request(appWith({}, { add: vi.fn() })).post(api(`/admin/job-failures/${id}/retry`)).set("authorization", await as("admin"));
    expect(again.status).toBe(409);
    await markRetryEnqueued(db, id);
    expect((await pendingRetryIntents(db)).some((i) => i.id === id)).toBe(false);
  });
  it("success path: enqueued with failure id; resolved only when the worker reports completion", async () => {
    const id = await mkFailure();
    const add = vi.fn().mockResolvedValue({});
    const r = await request(appWith({}, { add })).post(api(`/admin/job-failures/${id}/retry`)).set("authorization", await as("admin"));
    expect(r.status).toBe(202);
    expect(add.mock.calls[0][1].__failureId).toBe(id);
    expect((await q1<{ resolvedAt: Date | null }>(db, sql`select resolved_at from job_failures where id = ${id}`))!.resolvedAt).toBeNull();
    await markFailureResolved(db, id); // what the worker's `completed` event does
    expect((await q1<{ resolvedAt: Date | null }>(db, sql`select resolved_at from job_failures where id = ${id}`))!.resolvedAt).not.toBeNull();
  });
});

describe("enqueue loss does not lose business events (Redis outage)", () => {
  it("leave approval still succeeds when the queue is down; outbox rows stay pending and are found by the sweep", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const lt = (await q1<{ id: string }>(db, sql`select id from leave_types where code = 'AL'`))!.id;
    const a = appWith({}, { add: vi.fn().mockRejectedValue(new Error("redis down")) });
    const req = await request(a).post(api("/leave/requests")).set("authorization", e.auth).send({ leaveTypeId: lt, startDate: "2027-07-12", endDate: "2027-07-12" });
    expect(req.status).toBe(201);
    const d = await request(a).post(api(`/leave/requests/${req.body.data.id}/decision`)).set("authorization", await as("manager")).send({ decision: "approve" });
    expect(d.status).toBe(200);
    const pend = await pendingOutbox(db, 0, 500);
    const mine = await q(db, sql`select id from outbox where idempotency_key like ${"%:" + req.body.data.id}`);
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(mine.every((m) => pend.some((p) => p.id === (m as { id: string }).id))).toBe(true);
  });
});

describe("webhook dedup + delivery update are atomic", () => {
  it("an interruption after the dedup insert rolls both back; the replay applies the update exactly once", async () => {
    const id = (await addOutbox(db, { kind: "email", to: "it-hook@peoplecore.test", subject: "s", body: "b", key: `it:hook:${Date.now()}` }))!.id;
    const evt = { eventId: `evt-${Date.now()}-atomic`, outboxId: id, status: "delivered" };
    await expect(applyDeliveryEvent(db, evt, true)).rejects.toThrow(/injected/);
    expect((await q(db, sql`select 1 as x from webhook_events where event_id = ${evt.eventId}`)).length).toBe(0);
    expect((await q1<{ deliveryStatus: string | null }>(db, sql`select delivery_status from outbox where id = ${id}`))!.deliveryStatus).toBeNull();
    expect(await applyDeliveryEvent(db, evt)).toEqual({ duplicate: false });
    expect(await applyDeliveryEvent(db, evt)).toEqual({ duplicate: true });
    expect((await q1<{ deliveryStatus: string }>(db, sql`select delivery_status from outbox where id = ${id}`))!.deliveryStatus).toBe("delivered");
  });
});

describe("outbox claim fencing and stale-claim recovery", () => {
  it("a superseded claimant cannot write a result: only the current claim token can complete or fail the row", async () => {
    const id = (await addOutbox(db, { kind: "email", to: "it-fence@peoplecore.test", subject: "s", body: "b", key: `it:fence:${Date.now()}` }))!.id;
    const stale = "00000000-0000-4000-8000-0000000000aa";
    await db.execute(sql`update outbox set claimed_at = now() - interval '5 minutes', claim_token = ${stale}, attempts = 1 where id = ${id}`);
    expect(await deliverOutbox(db, id)).toEqual({ sent: true }); // new claimant recovers the expired claim
    const lateFail = await q(db, sql`update outbox set status = 'failed', claimed_at = null where id = ${id} and claim_token = ${stale} returning id`);
    expect(lateFail.length).toBe(0); // the zombie's late write is fenced out
    expect((await q1<{ status: string }>(db, sql`select status from outbox where id = ${id}`))!.status).toBe("sent");
  });
});

describe("auto-close never fabricates attendance", () => {
  it("a check-in after the scheduled shift end is left OPEN (flagged for manual correction), not given invented minutes", async () => {
    const e = await makeEmployee();
    await db.execute(sql`insert into attendance_records (employee_id, work_date, check_in, status) values (${e.id}, '2026-11-05', '2026-11-05T14:30:00Z', 'open')`); // 20:00 IST, shift ends 18:00
    await autoCloseStaleAttendance(db);
    const r = (await q1<{ status: string; checkOut: Date | null; workedMinutes: number }>(db, sql`select status, check_out, worked_minutes from attendance_records where employee_id = ${e.id}`))!;
    expect(r).toMatchObject({ status: "open", checkOut: null, workedMinutes: 0 });
  });
});

describe("SMTP sandbox email/calendar (Mailpit; synthetic recipients only)", () => {
  process.env.SMTP_HOST = process.env.SMTP_HOST ?? "localhost";
  process.env.SMTP_SANDBOX_API = process.env.SMTP_SANDBOX_API ?? "http://localhost:8025";
  const find = async (key: string) => ((await (await fetch(`${process.env.SMTP_SANDBOX_API}/api/v1/search?query=${encodeURIComponent("message-id:" + messageIdFor(key).slice(1, -1))}`)).json()) as { messages_count: number }).messages_count;
  it("delivers a real SMTP email and an ICS invitation; replay does not duplicate; non-synthetic recipients are refused", async () => {
    const key = `it:smtp:${Date.now()}`;
    await sendViaSandbox({ kind: "email", recipient: "it-smtp@peoplecore.test", subject: "Sandbox hello", body: "synthetic", idempotencyKey: key });
    await sendViaSandbox({ kind: "email", recipient: "it-smtp@peoplecore.test", subject: "Sandbox hello", body: "synthetic", idempotencyKey: key }); // replay
    expect(await find(key)).toBe(1);
    const ckey = `it:ics:${Date.now()}`;
    await sendViaSandbox({ kind: "calendar", recipient: "it-smtp@peoplecore.test", subject: "Out of office", body: "Leave", idempotencyKey: ckey, payload: { type: "leave", startDate: "2027-10-04", endDate: "2027-10-05", organizer: { name: "Org", email: "manager@peoplecore.test" }, attendee: { name: "Att", email: "it-smtp@peoplecore.test" } } });
    expect(await find(ckey)).toBe(1);
    const msg = (await (await fetch(`${process.env.SMTP_SANDBOX_API}/api/v1/search?query=${encodeURIComponent("message-id:" + messageIdFor(ckey).slice(1, -1))}`)).json()) as { messages: { ID: string; Attachments: number }[] };
    const full = (await (await fetch(`${process.env.SMTP_SANDBOX_API}/api/v1/message/${msg.messages[0].ID}`)).json()) as { ICS?: unknown; Attachments?: unknown[] };
    expect(JSON.stringify(full)).toMatch(/BEGIN:VCALENDAR|text\/calendar|VEVENT|ICS/i);
    await expect(sendViaSandbox({ kind: "email", recipient: "someone@gmail.com", subject: "x", body: "x", idempotencyKey: "k" })).rejects.toThrow(/non-synthetic/);
  });
  it("outbox delivery uses the sandbox and records the Message-ID as provider reference", async () => {
    const key = `it:smtp-outbox:${Date.now()}`;
    const id = (await addOutbox(db, { kind: "email", to: "it-smtp2@peoplecore.test", subject: "via outbox", body: "b", key }))!.id;
    expect(await deliverOutbox(db, id)).toEqual({ sent: true });
    expect((await q1<{ providerRef: string }>(db, sql`select provider_ref from outbox where id = ${id}`))!.providerRef).toBe(messageIdFor(key));
    expect(await find(key)).toBe(1);
  });
});

describe("payroll inputs are versioned and reused by retries", () => {
  it("a failed attempt persists the input snapshot (incl. working days); the retry uses it even if salary changed meanwhile", async () => {
    await resetPayrollMonth(2025, 11);
    const e = await makeEmployee({ hireDate: "2024-01-01" });
    const pay = await as("payroll");
    await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", pay).send({ baseMonthly: "20000.00" });
    const bad = await request(appWith({ PAYROLL_SERVICE_URL: "http://127.0.0.1:1" })).post(api("/payroll/runs")).set("authorization", pay).send({ year: 2025, month: 11 });
    expect(bad.status).toBe(502);
    const snap = (await q1<{ inputsSnapshot: { version: number; items: { base_monthly: string; period: { working_days: number } }[] } }>(db, sql`select r.inputs_snapshot from payroll_runs r join payroll_periods p on p.id = r.period_id where p.year = 2025 and p.month = 11`))!.inputsSnapshot;
    expect(snap.version).toBe(1);
    expect(snap.items[0].period.working_days).toBe(20); // Nov 2025: 20 weekdays
    await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", pay).send({ baseMonthly: "99999.00" }); // changes AFTER the snapshot
    expect((await request(app).post(api("/payroll/runs")).set("authorization", pay).send({ year: 2025, month: 11 })).status).toBe(201);
    expect((await q1<{ gross: string }>(db, sql`select gross from payslips where employee_id = ${e.id}`))!.gross).toBe("20000.00");
  });
});

describe("completed retries whose resolution write was lost are reconciled from authoritative state", () => {
  it("resolves an outbox.deliver failure only when the message is really sent; leaves it open otherwise; payroll.export via bank_exports", async () => {
    const { reconcileResolvedFailures } = await import("../src/jobs/handlers.js");
    const mkOb = async (status: string) => (await addOutbox(db, { kind: "email", to: "it-rec@peoplecore.test", subject: "s", body: "b", key: `it:rec:${status}:${Date.now()}:${Math.random()}` }).then(async (r) => { await db.execute(sql`update outbox set status = ${status} where id = ${r!.id}`); return r!.id; }));
    const sentId = await mkOb("sent");
    const failedId = await mkOb("failed");
    const mk = async (data: object, name = "outbox.deliver", minsAgo = 30) => { const jobId = `it-rel-rec-${Date.now()}-${Math.random()}`; await recordJobFailure(db, { queue: "it-rel", jobId, name, attempts: 3, error: "x", data }); const id = (await q1<{ id: string }>(db, sql`select id from job_failures where job_id = ${jobId}`))!.id; await db.execute(sql`update job_failures set retry_requested_at = now(), retry_enqueued_at = now() - make_interval(mins => ${minsAgo}) where id = ${id}`); return id; };
    const f1 = await mk({ id: sentId }); // work done, resolution lost
    const f2 = await mk({ id: failedId }); // work NOT done
    const f3 = await mk({ id: sentId }, "outbox.deliver", 1); // too recent: the worker may still be finishing
    expect(await reconcileResolvedFailures(db)).toBeGreaterThanOrEqual(1);
    const st = async (id: string) => (await q1<{ resolvedAt: Date | null }>(db, sql`select resolved_at from job_failures where id = ${id}`))!.resolvedAt;
    expect(await st(f1)).not.toBeNull();
    expect(await st(f2)).toBeNull();
    expect(await st(f3)).toBeNull();
    const run = (await q1<{ id: string }>(db, sql`select id from payroll_runs limit 1`));
    if (run) {
      const f4 = await mk({ runId: run.id }, "payroll.export");
      const hasExport = (await q(db, sql`select 1 as x from bank_exports where run_id = ${run.id}`)).length > 0;
      await reconcileResolvedFailures(db);
      expect((await st(f4)) !== null).toBe(hasExport);
    }
  });
});
