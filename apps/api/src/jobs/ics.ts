// RFC 5545 iCalendar builder for leave blocks. Leave is a whole-calendar-day concept, so the event is an ALL-DAY event:
// DTSTART;VALUE=DATE (inclusive first day) and DTEND;VALUE=DATE (EXCLUSIVE: the day after the last leave day). Dates are floating
// (no time zone) by design — an all-day block lands on the same calendar dates in every attendee's zone.
import { addDays } from "../lib/dates.js";

export interface LeaveIcsInput {
  uid: string;
  summary: string;
  description: string;
  startDate: string; // YYYY-MM-DD, first leave day
  endDate: string; // YYYY-MM-DD, last leave day (inclusive)
  organizer: { name: string; email: string };
  attendee: { name: string; email: string };
  stamp?: Date;
}
const ymd = (d: string) => d.replace(/-/g, "");
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const param = (s: string) => `"${s.replace(/["\r\n]/g, "")}"`;
/** Fold at 75 octets (RFC 5545 §3.1) with CRLF + space continuation. */
export function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length === 0 ? 75 : 74)) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}
export function buildLeaveIcs(i: LeaveIcsInput): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(i.endDate) || i.endDate < i.startDate) throw new Error("invalid leave dates for ICS");
  const stamp = (i.stamp ?? new Date()).toISOString().replace(/[-:]|\.\d{3}/g, "");
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//PeopleCore//Leave//EN", "CALSCALE:GREGORIAN", "METHOD:REQUEST",
    "BEGIN:VEVENT", `UID:${i.uid}`, `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${ymd(i.startDate)}`, `DTEND;VALUE=DATE:${ymd(addDays(i.endDate, 1))}`,
    `SUMMARY:${esc(i.summary)}`, `DESCRIPTION:${esc(i.description)}`, "STATUS:CONFIRMED", "TRANSP:OPAQUE", "SEQUENCE:0", "CLASS:PRIVATE",
    `ORGANIZER;CN=${param(i.organizer.name)}:mailto:${i.organizer.email}`,
    `ATTENDEE;CN=${param(i.attendee.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:${i.attendee.email}`,
    "END:VEVENT", "END:VCALENDAR",
  ].map(fold).join("\r\n") + "\r\n";
}
