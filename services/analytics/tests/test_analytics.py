import secrets
import time
from datetime import date
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from app import calc
from app.main import app, get_repo


class FakeRepo:
    """Deterministic synthetic data so report arithmetic can be asserted exactly."""

    def headcount_by_department(self, as_of):
        return [{"department": "Engineering", "count": 12}, {"department": "Finance", "count": 8}]

    def headcount_by_status(self):
        return [{"status": "active", "count": 19}, {"status": "terminated", "count": 3}]

    def attendance_daily(self, start, end):
        return [
            {"day": date(2026, 3, 2), "expected": 20, "present": 18, "late": 3, "worked_total": 9720, "overtime_total": 60},
            {"day": date(2026, 3, 3), "expected": 20, "present": 20, "late": 0, "worked_total": 10800, "overtime_total": 0},
        ]

    def leave_utilization(self, year):
        return [{"name": "Annual leave", "entitled": Decimal("400.0"), "used": Decimal("100.0")}, {"name": "Sick leave", "entitled": Decimal("200.0"), "used": Decimal("15.0")}]

    def hires_by_month(self, months):
        return [{"month": "2026-01", "hires": 2}, {"month": "2026-02", "hires": 3}]

    def attrition_by_month(self, months):
        return [
            {"month": "2026-01", "terminations": 1, "headcount_start": 20, "headcount_end": 21},
            {"month": "2026-02", "terminations": 2, "headcount_start": 21, "headcount_end": 22},
        ]


TOKEN = secrets.token_hex(12)
app.dependency_overrides[get_repo] = lambda: FakeRepo()
client = TestClient(app)


def test_pct_and_zero_division():
    assert calc.pct(1, 3) == Decimal("33.33")
    assert calc.pct(2, 3) == Decimal("66.67")
    assert calc.pct(5, 0) == Decimal("0.00")


def test_attrition_formula_documented_example():
    # 3 leavers, headcount 100 -> 96 : avg 98 -> 3.06%
    assert calc.attrition_rate(3, 100, 96) == Decimal("3.06")


def test_headcount_report():
    j = client.get("/v1/headcount").json()
    assert j["total"] == 20 and j["by_department"][0]["department"] == "Engineering"


def test_attendance_report_values():
    j = client.get("/v1/attendance-trends", params={"from": "2026-03-02", "to": "2026-03-03"}).json()
    assert j["days"][0]["attendance_rate_pct"] == "90.00"
    assert j["days"][0]["avg_worked_minutes"] == 540
    assert j["overall_attendance_rate_pct"] == "95.00"  # 38/40


def test_leave_utilization_values():
    j = client.get("/v1/leave-utilization", params={"year": 2026}).json()
    assert j["by_type"][0]["utilization_pct"] == "25.00"
    assert j["by_type"][1]["utilization_pct"] == "7.50"


def test_hiring_and_attrition():
    assert client.get("/v1/hiring-trends").json()["total_hires"] == 5
    a = client.get("/v1/attrition").json()
    assert a["period_terminations"] == 3
    assert a["months"][0]["attrition_rate_pct"] == "4.88"  # 1 / 20.5
    assert a["period_attrition_rate_pct"] == "14.29"  # 3 / ((20+22)/2) = 3/21


def test_summary_shape():
    s = client.get("/v1/summary").json()
    assert set(s) == {"headcount", "attendance_rate_30d_pct", "leave_utilization_pct", "attrition_12m_pct", "hires_12m"}


@pytest.mark.parametrize(
    "path,params",
    [
        ("/v1/attendance-trends", {"from": "2026-03-05", "to": "2026-03-01"}),
        ("/v1/attendance-trends", {"from": "2024-01-01", "to": "2026-01-01"}),
        ("/v1/attendance-trends", {"from": "not-a-date"}),
        ("/v1/hiring-trends", {"months": 0}),
        ("/v1/hiring-trends", {"months": 99}),
        ("/v1/attrition", {"months": "abc"}),
        ("/v1/leave-utilization", {"year": 1999}),
    ],
)
def test_validation_errors_are_422(path, params):
    assert client.get(path, params=params).status_code == 422


def test_service_token_enforced(monkeypatch):
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", TOKEN)
    assert client.get("/v1/headcount").status_code == 401
    assert client.get("/v1/headcount", headers={"x-service-token": TOKEN}).status_code == 200


def test_health_open():
    assert client.get("/health").status_code == 200


def test_benchmark_calculations_scale():
    rows = [{"day": date(2026, 1, 1), "expected": 1000, "present": 900 + i % 100, "late": i % 50, "worked_total": 540 * 900, "overtime_total": i % 90} for i in range(20000)]
    t = time.perf_counter()
    out = calc.attendance_rows(rows)
    dt = time.perf_counter() - t
    assert len(out) == 20000 and dt < 2.0
    print(f"benchmark: 20000 attendance rows in {dt:.3f}s")
