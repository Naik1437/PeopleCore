import { describe, expect, it } from "vitest";
import { addDays, computeAttendance, daysInMonth, isIsoDate, isLeapYear, localDate, monthBounds, shiftWindow, workDateFor, workingDays, zonedTimeToUtc } from "../src/lib/dates.js";

const day = { startTime: "09:00", endTime: "18:00", timezone: "Asia/Kolkata", graceMinutes: 10 };
const night = { startTime: "22:00", endTime: "06:00", timezone: "Asia/Kolkata", graceMinutes: 10 };

describe("leap years", () => {
  it("identifies leap years (incl. century rules)", () => {
    expect([2024, 2028, 2000].every(isLeapYear)).toBe(true);
    expect([2023, 2100, 1900].some(isLeapYear)).toBe(false);
  });
  it("Feb has 29 days in 2028 and 28 in 2027", () => {
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2027, 2)).toBe(28);
    expect(monthBounds(2028, 2).end).toBe("2028-02-29");
  });
  it("working days across 29 Feb 2028 (Mon 28 Feb → Wed 1 Mar = 3)", () => {
    expect(workingDays("2028-02-28", "2028-03-01")).toBe(3);
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });
  it("rejects impossible dates", () => {
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2026-13-01")).toBe(false);
  });
});

describe("working days", () => {
  it("skips weekends and holidays", () => {
    expect(workingDays("2026-03-02", "2026-03-08")).toBe(5);
    expect(workingDays("2026-03-02", "2026-03-08", new Set(["2026-03-04"]))).toBe(4);
    expect(workingDays("2026-03-07", "2026-03-08")).toBe(0);
    expect(workingDays("2026-03-09", "2026-03-02")).toBe(0);
  });
});

describe("shifts, overnight and time zones", () => {
  it("day shift is 540 minutes", () => expect(shiftWindow("2026-03-02", day).scheduledMinutes).toBe(540));
  it("overnight shift spans midnight: 22:00 → 06:00 = 480 min, ends next day", () => {
    const w = shiftWindow("2026-03-02", night);
    expect(w.overnight).toBe(true);
    expect(w.scheduledMinutes).toBe(480);
    expect(localDate(w.end, "Asia/Kolkata")).toBe("2026-03-03");
  });
  it("IST wall clock converts correctly (09:00 IST = 03:30Z)", () => {
    expect(zonedTimeToUtc("2026-03-02", "09:00", "Asia/Kolkata").toISOString()).toBe("2026-03-02T03:30:00.000Z");
  });
  it("DST spring-forward: 01:00→09:00 New York on 2026-03-08 is 420 minutes", () => {
    const ny = { startTime: "01:00", endTime: "09:00", timezone: "America/New_York", graceMinutes: 0 };
    expect(shiftWindow("2026-03-08", ny).scheduledMinutes).toBe(420);
    expect(shiftWindow("2026-03-09", ny).scheduledMinutes).toBe(480);
  });
  it("02:00 IST check-in belongs to the PREVIOUS day's night shift", () => {
    const t = zonedTimeToUtc("2026-03-03", "02:00", "Asia/Kolkata");
    expect(workDateFor(t, night)).toBe("2026-03-02");
  });
  it("22:05 IST check-in belongs to the same day's night shift", () => {
    expect(workDateFor(zonedTimeToUtc("2026-03-02", "22:05", "Asia/Kolkata"), night)).toBe("2026-03-02");
  });
});

describe("attendance computation", () => {
  const at = (d: string, t: string) => zonedTimeToUtc(d, t, "Asia/Kolkata");
  it("on-time full day: 540 worked, 0 late, 0 overtime", () => {
    expect(computeAttendance(at("2026-03-02", "09:00"), at("2026-03-02", "18:00"), "2026-03-02", day, false)).toEqual({ workedMinutes: 540, lateMinutes: 0, overtimeMinutes: 0 });
  });
  it("within grace is not late; beyond grace counts minutes after grace", () => {
    expect(computeAttendance(at("2026-03-02", "09:10"), at("2026-03-02", "18:10"), "2026-03-02", day, false).lateMinutes).toBe(0);
    expect(computeAttendance(at("2026-03-02", "09:25"), at("2026-03-02", "18:30"), "2026-03-02", day, false).lateMinutes).toBe(15);
  });
  it("overtime beyond scheduled minutes", () => {
    expect(computeAttendance(at("2026-03-02", "09:00"), at("2026-03-02", "19:30"), "2026-03-02", day, false).overtimeMinutes).toBe(90);
  });
  it("holiday work is entirely overtime", () => {
    expect(computeAttendance(at("2026-03-02", "09:00"), at("2026-03-02", "13:00"), "2026-03-02", day, true).overtimeMinutes).toBe(240);
  });
  it("overnight: 22:05 → 06:10 next day = 485 worked, 5 overtime, not late", () => {
    expect(computeAttendance(at("2026-03-02", "22:05"), at("2026-03-03", "06:10"), "2026-03-02", night, false)).toEqual({ workedMinutes: 485, lateMinutes: 0, overtimeMinutes: 5 });
  });
  it("never negative worked time", () => {
    expect(computeAttendance(at("2026-03-02", "10:00"), at("2026-03-02", "09:00"), "2026-03-02", day, false).workedMinutes).toBe(0);
  });
});

describe("DST ambiguity policy (documented in docs/ATTENDANCE_POLICY notes)", () => {
  it("fall-back overlap: 01:30 on 2026-11-01 New York resolves to the FIRST occurrence (05:30Z)", () => {
    expect(zonedTimeToUtc("2026-11-01", "01:30", "America/New_York").toISOString()).toBe("2026-11-01T05:30:00.000Z");
  });
  it("spring-forward gap: non-existent 02:30 on 2026-03-08 lands after the gap (07:30Z = 03:30 EDT)", () => {
    expect(zonedTimeToUtc("2026-03-08", "02:30", "America/New_York").toISOString()).toBe("2026-03-08T07:30:00.000Z");
  });
  it("ordinary times are unaffected; overnight shift across fall-back is 9h elapsed", () => {
    expect(zonedTimeToUtc("2026-03-09", "02:30", "America/New_York").toISOString()).toBe("2026-03-09T06:30:00.000Z");
    const ny = { startTime: "22:00", endTime: "06:00", timezone: "America/New_York", graceMinutes: 0 };
    expect(shiftWindow("2026-10-31", ny).scheduledMinutes).toBe(540);
  });
});
