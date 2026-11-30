import type { Queue } from "bullmq";
import type { Exec } from "../db/client.js";
import { q1, sql } from "./sql.js";

export type JobName = "outbox.deliver" | "payroll.export" | "outbox.sweep" | "attendance.autoclose";

/** Transactional outbox: insert inside the business transaction; enqueue after commit (sweep job covers lost enqueues). */
export async function addOutbox(ex: Exec, m: { kind: "email" | "calendar"; to: string; subject: string; body: string; key: string; simulateFailures?: number; payload?: Record<string, unknown> }) {
  return q1<{ id: string }>(
    ex,
    sql`insert into outbox (kind, recipient, subject, body, idempotency_key, simulate_failures, payload)
        values (${m.kind}, ${m.to}, ${m.subject}, ${m.body}, ${m.key}, ${m.simulateFailures ?? 0}, ${m.payload ? JSON.stringify(m.payload) : null}::jsonb)
        on conflict (idempotency_key) do nothing returning id`,
  );
}

export async function enqueue(queue: Queue | null, name: JobName, data: Record<string, unknown>, jobId?: string) {
  if (!queue) return;
  try {
    // jobId makes enqueue idempotent in BullMQ as well
    await queue.add(name, data, jobId ? { jobId } : undefined);
  } catch {
    /* outbox sweep recovers undelivered rows; never fail the business request on enqueue */
  }
}
