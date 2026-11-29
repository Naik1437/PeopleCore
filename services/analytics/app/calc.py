"""Transparent, pure calculations behind each report (no I/O) so they are testable and benchmarkable.

Definitions (also in docs/ANALYTICS.md):
  attendance_rate_pct  = present_employees / expected_employees * 100          (expected = employed on a working day)
  utilization_pct      = used_days / entitled_days * 100
  attrition_rate_pct   = terminations / average_headcount * 100,  average_headcount = (start + end) / 2
  All percentages are Decimal rounded HALF_UP to 2 places; division by zero yields 0.00.
"""
from decimal import ROUND_HALF_UP, Decimal

TWO = Decimal("0.01")


def pct(numerator, denominator) -> Decimal:
    n, d = Decimal(str(numerator)), Decimal(str(denominator))
    if d == 0:
        return Decimal("0.00")
    return (n / d * 100).quantize(TWO, rounding=ROUND_HALF_UP)


def attrition_rate(terminations: int, headcount_start: int, headcount_end: int) -> Decimal:
    avg = (Decimal(headcount_start) + Decimal(headcount_end)) / 2
    return pct(terminations, avg)


def attendance_rows(rows: list[dict]) -> list[dict]:
    """rows: day, present, late, expected, worked_minutes_total, overtime_minutes_total"""
    out = []
    for r in rows:
        present = int(r["present"])
        out.append(
            {
                "date": str(r["day"]),
                "present": present,
                "late": int(r["late"]),
                "expected": int(r["expected"]),
                "attendance_rate_pct": str(pct(present, r["expected"])),
                "avg_worked_minutes": int(Decimal(r["worked_total"]) / present) if present else 0,
                "overtime_minutes": int(r["overtime_total"]),
            }
        )
    return out


def leave_rows(rows: list[dict]) -> list[dict]:
    return [
        {
            "leave_type": r["name"],
            "entitled_days": str(Decimal(r["entitled"])),
            "used_days": str(Decimal(r["used"])),
            "utilization_pct": str(pct(r["used"], r["entitled"])),
        }
        for r in rows
    ]


def attrition_months(rows: list[dict]) -> list[dict]:
    """rows: month, terminations, headcount_start, headcount_end"""
    return [
        {
            "month": str(r["month"]),
            "terminations": int(r["terminations"]),
            "headcount_start": int(r["headcount_start"]),
            "headcount_end": int(r["headcount_end"]),
            "attrition_rate_pct": str(attrition_rate(int(r["terminations"]), int(r["headcount_start"]), int(r["headcount_end"]))),
        }
        for r in rows
    ]
