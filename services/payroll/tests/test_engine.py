import json
import secrets
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.engine import PayrollError, PayrollInput, calculate
from app.main import app

client = TestClient(app)
TOKEN = secrets.token_hex(12)


def mk(**kw):
    base = {
        "employee_id": "E1",
        "period": {"year": 2026, "month": 2, "working_days": 20},
        "base_monthly": "50000.00",
    }
    base.update(kw)
    return PayrollInput(**base)


def test_sample_payslip_exact():
    r = calculate(
        mk(
            components=[
                {"name": "HRA", "kind": "allowance", "calc": "percent_of_base", "value": "40"},
                {"name": "PF", "kind": "deduction", "calc": "percent_of_base", "value": "12"},
                {"name": "Transport", "kind": "allowance", "calc": "fixed", "value": "1600"},
            ],
            overtime_minutes=150,
            unpaid_leave_days="2",
        )
    )
    # hourly = 50000/(20*8)=312.5 ; OT = 312.5*2.5*1.5 = 1171.875 -> 1171.88 (HALF_UP)
    # unpaid = 2500*2 = 5000 ; gross = 50000+20000+1600+1171.88-5000
    assert r.gross == "67771.88"
    assert r.total_deductions == "6000.00"
    assert r.net == "61771.88"
    assert Decimal(r.gross) - Decimal(r.total_deductions) == Decimal(r.net)


@pytest.mark.parametrize(
    "mode,expected",
    [("HALF_UP", "1171.88"), ("HALF_EVEN", "1171.88"), ("DOWN", "1171.87"), ("UP", "1171.88")],
)
def test_rounding_modes(mode, expected):
    r = calculate(mk(overtime_minutes=150, config={"rounding": mode}))
    ot = next(l for l in r.lines if l.kind == "overtime")
    assert ot.amount == expected


def test_half_even_vs_half_up_tie():
    # 0.125 base-percent tie: 0.5% of 25 = 0.125
    comp = [{"name": "x", "kind": "allowance", "calc": "percent_of_base", "value": "0.5"}]
    up = calculate(mk(base_monthly="25", components=comp, config={"rounding": "HALF_UP"}))
    even = calculate(mk(base_monthly="25", components=comp, config={"rounding": "HALF_EVEN"}))
    assert next(l for l in up.lines if l.name == "x").amount == "0.13"
    assert next(l for l in even.lines if l.name == "x").amount == "0.12"


def test_leap_year_working_days_input_is_honoured():
    # Feb 2028 (leap) has 21 weekdays; engine uses the provided working_days exactly.
    r = calculate(mk(period={"year": 2028, "month": 2, "working_days": 21}, base_monthly="21000", unpaid_leave_days="1"))
    assert r.gross == "20000.00"


def test_deterministic_and_hash_stable():
    a, b = calculate(mk(overtime_minutes=61)), calculate(mk(overtime_minutes=61))
    assert a == b and a.calc_hash == b.calc_hash
    assert calculate(mk(overtime_minutes=62)).calc_hash != a.calc_hash


def test_no_float_drift_in_classic_case():
    r = calculate(mk(base_monthly="0.10", period={"year": 2026, "month": 1, "working_days": 1}, components=[{"name": "a", "kind": "allowance", "calc": "fixed", "value": "0.20"}]))
    assert r.gross == "0.30"  # 0.1 + 0.2 would be 0.30000000000000004 in binary floats


def test_rejects_float_money():
    with pytest.raises(ValidationError):
        PayrollInput(employee_id="x", period={"year": 2026, "month": 1, "working_days": 20}, base_monthly=50000.5)


@pytest.mark.parametrize(
    "bad",
    [
        {"base_monthly": "0"},
        {"base_monthly": "-5"},
        {"unpaid_leave_days": "21"},
        {"period": {"year": 2026, "month": 13, "working_days": 20}},
        {"components": [{"name": "p", "kind": "allowance", "calc": "percent_of_base", "value": "101"}]},
        {"overtime_minutes": -1},
    ],
)
def test_invalid_inputs(bad):
    with pytest.raises(ValidationError):
        mk(**bad)


def test_deductions_exceeding_gross_rejected():
    with pytest.raises(PayrollError):
        calculate(mk(components=[{"name": "loan", "kind": "deduction", "calc": "fixed", "value": "60000"}]))


def test_api_success_and_validation_and_error_shapes():
    payload = {"items": [json.loads(mk().model_dump_json())]}
    r = client.post("/v1/calculate-batch", json=payload)
    assert r.status_code == 200 and r.json()["results"][0]["net"] == "50000.00"
    bad = client.post("/v1/calculate-batch", json={"items": [{"employee_id": "x"}]})
    assert bad.status_code == 422
    over = {"items": [json.loads(mk(components=[{"name": "l", "kind": "deduction", "calc": "fixed", "value": "999999"}]).model_dump_json())]}
    assert client.post("/v1/calculate-batch", json=over).json()["detail"] == "deductions exceed gross pay"


def test_service_token_enforced(monkeypatch):
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", TOKEN)
    payload = {"items": [json.loads(mk().model_dump_json())]}
    assert client.post("/v1/calculate-batch", json=payload).status_code == 401
    assert client.post("/v1/calculate-batch", json=payload, headers={"x-service-token": "wrong"}).status_code == 401
    assert client.post("/v1/calculate-batch", json=payload, headers={"x-service-token": TOKEN}).status_code == 200
