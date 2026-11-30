// Pure date/time helpers: ISO dates (YYYY-MM-DD) are treated as calendar dates, never via local-time Date parsing.

export const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && toIso(toUtc(s)) === s;
const toUtc = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => toIso(toUtc(s) + n * 86_400_000);
export const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const isWeekend = (s: string) => [0, 6].includes(new Date(toUtc(s)).getUTCDay());

/** Working days in [start,end] inclusive: Mon–Fri excluding listed holidays. Handles leap years natively. */
export function workingDays(start: string, end: string, holidays: ReadonlySet<string> = new Set()): number {
  if (end < start) return 0;
  let n = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) if (!isWeekend(d) && !holidays.has(d)) n++;
  return n;
}

export function monthBounds(year: number, month: number) {
  const mm = String(month).padStart(2, "0");
  return { start: `${year}-${mm}-01`, end: `${year}-${mm}-${String(daysInMonth(year, month)).padStart(2, "0")}` };
}

// ---- Time zones (no dependency; uses Intl) ----
function tzOffsetMs(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(utcMs));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - utcMs;
}
/** Wall-clock `date` + `time` (HH:MM[:SS]) in `tz` → UTC instant. */
export function zonedTimeToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off1 = tzOffsetMs(guess, tz);
  let t = guess - off1;
  const off2 = tzOffsetMs(t, tz);
  if (off2 !== off1) t = guess - off2;
  // DST policy: AMBIGUOUS wall times (fall-back overlap) resolve to the FIRST occurrence (earlier instant, pre-transition offset);
  // NON-EXISTENT wall times (spring-forward gap) are interpreted with the pre-transition offset, i.e. they land `gap` later (02:30 -> 03:30).
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(t));
  const g = (k: string) => Number(parts.find((p) => p.type === k)!.value);
  if (g("hour") !== hh || g("minute") !== mm || g("day") !== d) t = guess - tzOffsetMs(guess - 86_400_000, tz);
  return new Date(t);
}
/** Calendar date of an instant as seen in `tz`. */
export function localDate(instant: Date, tz: string): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
  return p; // en-CA => YYYY-MM-DD
}

export interface ShiftDef {
  startTime: string;
  endTime: string;
  timezone: string;
  graceMinutes: number;
}
/** Scheduled window for a shift anchored on `workDate` (start date). Overnight when end <= start. */
export function shiftWindow(workDate: string, s: ShiftDef) {
  const start = zonedTimeToUtc(workDate, s.startTime, s.timezone);
  const overnight = s.endTime <= s.startTime;
  const end = zonedTimeToUtc(overnight ? addDays(workDate, 1) : workDate, s.endTime, s.timezone);
  return { start, end, overnight, scheduledMinutes: Math.round((end.getTime() - start.getTime()) / 60000) };
}
/** Which shift-day (anchor date) does an instant belong to? Picks the anchor whose start is closest. */
export function workDateFor(instant: Date, s: ShiftDef): string {
  const today = localDate(instant, s.timezone);
  const candidates = [addDays(today, -1), today, addDays(today, 1)];
  let best = today;
  let bestDiff = Infinity;
  for (const c of candidates) {
    const diff = Math.abs(instant.getTime() - shiftWindow(c, s).start.getTime());
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  return best;
}
/** Worked / late / overtime minutes for a completed attendance span. */
export function computeAttendance(checkIn: Date, checkOut: Date, workDate: string, s: ShiftDef, isHoliday: boolean) {
  const w = shiftWindow(workDate, s);
  const worked = Math.max(0, Math.round((checkOut.getTime() - checkIn.getTime()) / 60000));
  const lateRaw = Math.round((checkIn.getTime() - w.start.getTime()) / 60000) - s.graceMinutes;
  const late = Math.max(0, lateRaw);
  const overtime = isHoliday ? worked : Math.max(0, worked - w.scheduledMinutes);
  return { workedMinutes: worked, lateMinutes: late, overtimeMinutes: overtime };
}
