import { createHash } from "node:crypto";
import nodemailer from "nodemailer";
import { buildLeaveIcs } from "./ics.js";

export interface OutMessage { kind: string; recipient: string; subject: string; body: string; idempotencyKey: string; payload?: LeavePayload | null }
export interface LeavePayload { type: "leave"; startDate: string; endDate: string; organizer: { name: string; email: string }; attendee: { name: string; email: string } }

/** Deterministic Message-ID per idempotency key: the same logical message always has the same id. */
export const messageIdFor = (key: string) => `<${createHash("sha256").update(key).digest("hex").slice(0, 32)}@peoplecore.test>`;

/** Mode is explicit: `smtp-sandbox` when SMTP_HOST is set (a local catch-all SMTP sandbox such as Mailpit that NEVER relays), otherwise `mock`. */
export const providerMode = () => (process.env.SMTP_HOST ? "smtp-sandbox" : "mock");

/**
 * DELIVERY GUARANTEE: **at-least-once, not exactly-once.** The outbox claim fences DATABASE state only; if a worker dies after the SMTP server
 * accepted the message but before the row is marked sent, the row is redelivered. A stable Message-ID lets receivers/clients de-duplicate, and
 * the Mailpit sandbox search API (when SMTP_SANDBOX_API is set) prevents the duplicate locally; the hosted Ethereal sandbox has no such API.
 * Real SMTP protocol + ICS calendar invitations against a SANDBOX server. Only synthetic *@peoplecore.test recipients are accepted
 * (anything else is refused), so no real employee address can ever be mailed. Idempotent: before sending, the sandbox's REST API
 * is asked whether a message with this Message-ID already exists (covers crash-after-send replays).
 */
export async function sendViaSandbox(m: OutMessage): Promise<{ providerRef: string }> {
  if (!/@peoplecore\.test$/i.test(m.recipient)) throw new Error("sandbox refuses non-synthetic recipient");
  const id = messageIdFor(m.idempotencyKey);
  const api = process.env.SMTP_SANDBOX_API;
  if (api) {
    const r = await fetch(`${api}/api/v1/search?query=${encodeURIComponent(`message-id:${id.slice(1, -1)}`)}`, { signal: AbortSignal.timeout(5000) });
    if (r.ok && ((await r.json()) as { messages_count?: number }).messages_count) return { providerRef: id };
  }
  const t = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 1025), secure: process.env.SMTP_SECURE === "true", ignoreTLS: !process.env.SMTP_USER, ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } } : {}), connectionTimeout: 5000, socketTimeout: 10_000 });
  const base = { from: "PeopleCore Sandbox <noreply@peoplecore.test>", to: m.recipient, subject: m.subject, text: m.body, messageId: id, headers: { "X-Idempotency-Key": createHash("sha256").update(m.idempotencyKey).digest("hex"), "X-PeopleCore-Sandbox": "synthetic" } };
  if (m.kind === "calendar") {
    if (!m.payload || m.payload.type !== "leave") throw new Error("calendar messages require structured leave dates");
    const ics = buildLeaveIcs({ uid: id.slice(1, -1), summary: m.subject, description: m.body, startDate: m.payload.startDate, endDate: m.payload.endDate, organizer: m.payload.organizer, attendee: m.payload.attendee });
    await t.sendMail({ ...base, icalEvent: { method: "REQUEST", content: ics } });
  } else await t.sendMail(base);
  return { providerRef: id };
}
