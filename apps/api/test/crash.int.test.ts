// REAL process termination: a child process claims a payroll period and is SIGKILLed mid-run; the system must recover without duplicates.
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, app, as, closeAll, db, request, resetPayrollMonth } from "./helpers.js";
import { q, q1, sql } from "../src/lib/sql.js";

let hang: Server;
let url = "";
beforeAll(async () => {
  process.env.PAYROLL_LEASE_SECONDS = "3";
  await resetPayrollMonth(2025, 12);
  hang = createServer(() => { /* accept and never answer: simulates an engine call in flight */ });
  await new Promise<void>((r) => hang.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(hang.address() as { port: number }).port}`;
});
afterAll(async () => { hang.closeAllConnections?.(); hang.close(); await resetPayrollMonth(2025, 12); delete process.env.PAYROLL_LEASE_SECONDS; await closeAll(); });

describe("process crash during payroll (real SIGKILL)", () => {
  it("kill -9 mid-run strands the claim; it is blocked while the lease is live, then recovered by a fenced re-claim with no duplicates", async () => {
    const child = spawn(process.execPath, ["--import", "tsx", "test/support/payroll-kill-child.ts"], { env: { ...process.env, HANG_ENGINE_URL: url, PAYROLL_LEASE_SECONDS: "3" }, stdio: "ignore" });
    let claim: { id: string; claimToken: string } | undefined;
    for (let i = 0; i < 60 && !claim; i++) {
      await new Promise((r) => setTimeout(r, 500));
      claim = await q1(db, sql`select r.id, r.claim_token from payroll_runs r join payroll_periods p on p.id = r.period_id where p.year = 2025 and p.month = 12 and r.status = 'processing'`);
    }
    expect(claim, "child must have claimed the period").toBeTruthy();
    expect(child.kill("SIGKILL")).toBe(true);
    await new Promise((r) => child.once("exit", r));
    // Stranded: still 'processing', no payslips, no cleanup ran (process died).
    expect((await q1<{ status: string }>(db, sql`select status from payroll_runs where id = ${claim!.id}`))!.status).toBe("processing");
    expect((await q(db, sql`select 1 as x from payslips where run_id = ${claim!.id}`)).length).toBe(0);
    const t = await as("payroll");
    expect((await request(app).post(api("/payroll/runs")).set("authorization", t).send({ year: 2025, month: 12 })).status).toBe(409); // lease still live
    await new Promise((r) => setTimeout(r, 3500)); // real time passes; nothing is edited by hand
    const rec = await request(app).post(api("/payroll/runs")).set("authorization", t).send({ year: 2025, month: 12 });
    expect(rec.status).toBe(201);
    const after = (await q1<{ status: string; claimToken: string }>(db, sql`select status, claim_token from payroll_runs where id = ${claim!.id}`))!;
    expect(after.status).toBe("completed");
    expect(after.claimToken).not.toBe(claim!.claimToken); // fence rotated: a resurrected zombie could not commit
    expect((await q<{ n: number }>(db, sql`select count(*)::int as n from payslips where run_id = ${claim!.id}`))[0].n).toBeGreaterThanOrEqual(5);
    expect((await q(db, sql`select employee_id from payslips where run_id = ${claim!.id} group by 1 having count(*) > 1`)).length).toBe(0);
    expect((await q(db, sql`select 1 as x from payroll_runs r join payroll_periods p on p.id = r.period_id where p.year = 2025 and p.month = 12`)).length).toBe(1);
  });
});
