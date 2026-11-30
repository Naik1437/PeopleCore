import ICAL from "ical.js";
import { afterAll, describe, expect, it } from "vitest";
import { api, app, as, closeAll, db, makeEmployee, request, roles } from "./helpers.js";
import { buildLeaveIcs, fold } from "../src/jobs/ics.js";
import { q, q1, sql } from "../src/lib/sql.js";
import { deliverOutbox } from "../src/jobs/handlers.js";
import { messageIdFor } from "../src/jobs/provider.js";

afterAll(closeAll);
const input = { uid: "uid-1@peoplecore.test", summary: "Out of office: Esha, Employee", description: "Leave; approved\nline2", startDate: "2028-02-28", endDate: "2028-03-01", organizer: { name: "Manoj Manager", email: "manager@peoplecore.test" }, attendee: { name: "Esha Employee", email: "employee@peoplecore.test" }, stamp: new Date("2026-11-30T10:00:00Z") };
const parse = (ics: string) => { const vcal = new ICAL.Component(ICAL.parse(ics)); return { vcal, ev: new ICAL.Event(vcal.getFirstSubcomponent("vevent")!), v: vcal.getFirstSubcomponent("vevent")! }; };

describe("leave ICS (RFC 5545) structure", () => {
  it("is a valid calendar that ical.js imports: all-day DTSTART/DTEND with EXCLUSIVE end, organizer and attendee", () => {
    const { ev, v, vcal } = parse(buildLeaveIcs(input));
    expect(vcal.getFirstPropertyValue("method")).toBe("REQUEST");
    expect(ev.startDate.isDate).toBe(true);
    expect(ev.endDate.isDate).toBe(true);
    expect(ev.startDate.toString()).toBe("2028-02-28");
    expect(ev.endDate.toString()).toBe("2028-03-02"); // last leave day 2028-03-01 + 1 (exclusive end; crosses the leap day)
    expect(ev.duration.days).toBe(3);
    expect(ev.uid).toBe("uid-1@peoplecore.test");
    expect(v.getFirstPropertyValue("transp")).toBe("OPAQUE");
    expect(v.getFirstPropertyValue("status")).toBe("CONFIRMED");
    expect(String(ev.organizer)).toBe("mailto:manager@peoplecore.test");
    const att = v.getFirstProperty("attendee")!;
    expect(att.getFirstValue()).toBe("mailto:employee@peoplecore.test");
    expect(att.getParameter("partstat")).toBe("ACCEPTED");
    expect(att.getParameter("cn")).toBe("Esha Employee");
    expect(ev.summary).toBe("Out of office: Esha, Employee"); // commas/semicolons escaped and unescaped round-trip
    expect(ev.description).toBe("Leave; approved\nline2");
  });
  it("single-day leave: DTEND is the next day; month and year boundaries and non-leap Feb are exact", () => {
    for (const [s, e, end] of [["2027-03-05", "2027-03-05", "2027-03-06"], ["2027-12-31", "2027-12-31", "2028-01-01"], ["2027-02-28", "2027-02-28", "2027-03-01"], ["2028-02-29", "2028-02-29", "2028-03-01"]]) {
      expect(parse(buildLeaveIcs({ ...input, startDate: s, endDate: e })).ev.endDate.toString()).toBe(end);
    }
  });
  it("uses CRLF and folds lines to <= 75 octets (including multibyte text)", () => {
    const ics = buildLeaveIcs({ ...input, description: "é".repeat(120) });
    expect(ics.includes("\r\n")).toBe(true);
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(fold("a".repeat(200)).split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(parse(ics).ev.description).toBe("é".repeat(120));
  });
  it("rejects invalid or reversed dates", () => {
    expect(() => buildLeaveIcs({ ...input, endDate: "2028-02-27" })).toThrow();
    expect(() => buildLeaveIcs({ ...input, startDate: "28/02/2028" })).toThrow();
  });
});

describe("end to end: approved leave → structured outbox payload → SMTP sandbox → importable invitation", () => {
  it("the delivered message carries the REAL leave dates, organizer (approver) and attendee (employee)", async () => {
    process.env.SMTP_HOST = process.env.SMTP_HOST ?? "localhost";
    process.env.SMTP_SANDBOX_API = process.env.SMTP_SANDBOX_API ?? "http://localhost:8025";
    const e = await makeEmployee({ managerEmail: roles.manager });
    const lt = (await q1<{ id: string }>(db, sql`select id from leave_types where code = 'AL'`))!.id;
    const r = await request(app).post(api("/leave/requests")).set("authorization", e.auth).send({ leaveTypeId: lt, startDate: "2027-09-13", endDate: "2027-09-15" });
    expect(r.status).toBe(201);
    expect((await request(app).post(api(`/leave/requests/${r.body.data.id}/decision`)).set("authorization", await as("manager")).send({ decision: "approve" })).status).toBe(200);
    const row = (await q1<{ id: string; payload: { startDate: string; endDate: string; organizer: { email: string }; attendee: { email: string } } }>(db, sql`select id, payload from outbox where idempotency_key = ${"leave-cal:" + r.body.data.id}`))!;
    expect(row.payload).toMatchObject({ startDate: "2027-09-13", endDate: "2027-09-15", organizer: { email: roles.manager }, attendee: { email: e.email } });
    expect(await deliverOutbox(db, row.id)).toEqual({ sent: true });
    const mid = messageIdFor(`leave-cal:${r.body.data.id}`).slice(1, -1);
    const search = (await (await fetch(`${process.env.SMTP_SANDBOX_API}/api/v1/search?query=${encodeURIComponent("message-id:" + mid)}`)).json()) as { messages: { ID: string }[] };
    const raw = await (await fetch(`${process.env.SMTP_SANDBOX_API}/api/v1/message/${search.messages[0].ID}/raw`)).text();
    const icsMatch = raw.replace(/\r?\n[ \t]/g, "").match(/BEGIN:VCALENDAR[\s\S]*?END:VCALENDAR/);
    expect(icsMatch).not.toBeNull();
    const { ev } = parse(icsMatch![0].replace(/\r?\n/g, "\r\n") + "\r\n");
    expect(ev.startDate.toString()).toBe("2027-09-13");
    expect(ev.endDate.toString()).toBe("2027-09-16");
    expect(String(ev.organizer)).toBe(`mailto:${roles.manager}`);
    expect((await q(db, sql`select 1 as x from outbox where id = ${row.id} and status = 'sent'`)).length).toBe(1);
  });
  it("a calendar message without structured leave dates is refused (no narrative-only invitations)", async () => {
    const { sendViaSandbox } = await import("../src/jobs/provider.js");
    await expect(sendViaSandbox({ kind: "calendar", recipient: "it-x@peoplecore.test", subject: "s", body: "b", idempotencyKey: "k-" + Date.now() })).rejects.toThrow(/structured leave dates/);
  });
});
