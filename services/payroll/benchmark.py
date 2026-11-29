"""Correctness + speed benchmark: python benchmark.py  (prints JSON; evidence saved by the runner)."""
import json
import time
from decimal import Decimal

from app.engine import PayrollInput, calculate

N = 10_000
items = [
    PayrollInput(
        employee_id=f"E{i}",
        period={"year": 2026, "month": 3, "working_days": 22},
        base_monthly=str(30000 + (i % 500) * 100),
        components=[
            {"name": "HRA", "kind": "allowance", "calc": "percent_of_base", "value": "40"},
            {"name": "PF", "kind": "deduction", "calc": "percent_of_base", "value": "12"},
        ],
        overtime_minutes=i % 600,
        unpaid_leave_days=str(i % 3),
    )
    for i in range(N)
]
t = time.perf_counter()
res = [calculate(x) for x in items]
dt = time.perf_counter() - t
ok = all(Decimal(r.gross) - Decimal(r.total_deductions) == Decimal(r.net) for r in res)
again = [calculate(x).calc_hash for x in items[:1000]] == [r.calc_hash for r in res[:1000]]
print(json.dumps({"payslips": N, "seconds": round(dt, 3), "per_second": int(N / dt), "net_identity_holds": ok, "deterministic_rerun": again}))
