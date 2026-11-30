"use strict";
// Pure date/time helpers: ISO dates (YYYY-MM-DD) are treated as calendar dates, never via local-time Date parsing.
Object.defineProperty(exports, "__esModule", { value: true });
exports.isWeekend = exports.daysInMonth = exports.isLeapYear = exports.addDays = exports.isIsoDate = void 0;
exports.workingDays = workingDays;
exports.monthBounds = monthBounds;
exports.zonedTimeToUtc = zonedTimeToUtc;
exports.localDate = localDate;
exports.shiftWindow = shiftWindow;
exports.workDateFor = workDateFor;
exports.computeAttendance = computeAttendance;
const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && toIso(toUtc(s)) === s;
exports.isIsoDate = isIsoDate;
const toUtc = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
};
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (s, n) => toIso(toUtc(s) + n * 86_400_000);
exports.addDays = addDays;
const isLeapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
exports.isLeapYear = isLeapYear;
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
exports.daysInMonth = daysInMonth;
const isWeekend = (s) => [0, 6].includes(new Date(toUtc(s)).getUTCDay());
exports.isWeekend = isWeekend;
/** Working days in [start,end] inclusive: Mon–Fri excluding listed holidays. Handles leap years natively. */
function workingDays(start, end, holidays = new Set()) {
    if (end < start)
        return 0;
    let n = 0;
    for (let d = start; d <= end; d = (0, exports.addDays)(d, 1))
        if (!(0, exports.isWeekend)(d) && !holidays.has(d))
            n++;
    return n;
}
function monthBounds(year, month) {
    const mm = String(month).padStart(2, "0");
    return { start: `${year}-${mm}-01`, end: `${year}-${mm}-${String((0, exports.daysInMonth)(year, month)).padStart(2, "0")}` };
}
// ---- Time zones (no dependency; uses Intl) ----
function tzOffsetMs(utcMs, tz) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(utcMs));
    const g = (t) => Number(parts.find((p) => p.type === t).value);
    return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - utcMs;
}
/** Wall-clock `date` + `time` (HH:MM[:SS]) in `tz` → UTC instant. */
function zonedTimeToUtc(date, time, tz) {
    const [y, m, d] = date.split("-").map(Number);
    const [hh, mm] = time.split(":").map(Number);
    const guess = Date.UTC(y, m - 1, d, hh, mm);
    const off1 = tzOffsetMs(guess, tz);
    let t = guess - off1;
    const off2 = tzOffsetMs(t, tz);
    if (off2 !== off1)
        t = guess - off2;
    // DST policy: AMBIGUOUS wall times (fall-back overlap) resolve to the FIRST occurrence (earlier instant, pre-transition offset);
    // NON-EXISTENT wall times (spring-forward gap) are interpreted with the pre-transition offset, i.e. they land `gap` later (02:30 -> 03:30).
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(t));
    const g = (k) => Number(parts.find((p) => p.type === k).value);
    if (g("hour") !== hh || g("minute") !== mm || g("day") !== d)
        t = guess - tzOffsetMs(guess - 86_400_000, tz);
    return new Date(t);
}
/** Calendar date of an instant as seen in `tz`. */
function localDate(instant, tz) {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
    return p; // en-CA => YYYY-MM-DD
}
/** Scheduled window for a shift anchored on `workDate` (start date). Overnight when end <= start. */
function shiftWindow(workDate, s) {
    const start = zonedTimeToUtc(workDate, s.startTime, s.timezone);
    const overnight = s.endTime <= s.startTime;
    const end = zonedTimeToUtc(overnight ? (0, exports.addDays)(workDate, 1) : workDate, s.endTime, s.timezone);
    return { start, end, overnight, scheduledMinutes: Math.round((end.getTime() - start.getTime()) / 60000) };
}
/** Which shift-day (anchor date) does an instant belong to? Picks the anchor whose start is closest. */
function workDateFor(instant, s) {
    const today = localDate(instant, s.timezone);
    const candidates = [(0, exports.addDays)(today, -1), today, (0, exports.addDays)(today, 1)];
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
function computeAttendance(checkIn, checkOut, workDate, s, isHoliday) {
    const w = shiftWindow(workDate, s);
    const worked = Math.max(0, Math.round((checkOut.getTime() - checkIn.getTime()) / 60000));
    const lateRaw = Math.round((checkIn.getTime() - w.start.getTime()) / 60000) - s.graceMinutes;
    const late = Math.max(0, lateRaw);
    const overtime = isHoliday ? worked : Math.max(0, worked - w.scheduledMinutes);
    return { workedMinutes: worked, lateMinutes: late, overtimeMinutes: overtime };
}
