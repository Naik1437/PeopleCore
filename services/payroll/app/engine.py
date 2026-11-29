"""Deterministic payroll calculation. Decimal only - no floats anywhere in the money path.

Formulae (all documented in docs/PAYROLL_ENGINE.md):
  daily_rate       = base / working_days
  hourly_rate      = base / (working_days * hours_per_day)
  unpaid_deduction = daily_rate * unpaid_leave_days
  overtime_pay     = hourly_rate * (overtime_minutes / 60) * overtime_multiplier
  allowance_i      = value (fixed) | base * value / 100 (percent_of_base)
  gross            = base + sum(allowances) + overtime_pay - unpaid_deduction
  net              = gross - sum(deductions)
Each monetary line is rounded once, with the configured mode, to `scale` places; totals are sums of
rounded lines, so a payslip always adds up exactly.
"""
from __future__ import annotations

import hashlib
import json
from decimal import ROUND_DOWN, ROUND_HALF_EVEN, ROUND_HALF_UP, ROUND_UP, Decimal, localcontext
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

ROUNDING = {"HALF_UP": ROUND_HALF_UP, "HALF_EVEN": ROUND_HALF_EVEN, "DOWN": ROUND_DOWN, "UP": ROUND_UP}


def _no_float(v):
    if isinstance(v, float):
        raise ValueError("floats are not accepted for money; send a string or integer")
    return v


class Component(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    kind: Literal["allowance", "deduction"]
    calc: Literal["fixed", "percent_of_base"]
    value: Decimal = Field(ge=0, le=Decimal("1000000000"))

    _nf = field_validator("value", mode="before")(_no_float)

    @model_validator(mode="after")
    def percent_cap(self):
        if self.calc == "percent_of_base" and self.value > 100:
            raise ValueError("percent_of_base must be <= 100")
        return self


class Period(BaseModel):
    year: int = Field(ge=2000, le=2100)
    month: int = Field(ge=1, le=12)
    working_days: int = Field(ge=1, le=31)


class Config(BaseModel):
    rounding: Literal["HALF_UP", "HALF_EVEN", "DOWN", "UP"] = "HALF_UP"
    scale: int = Field(default=2, ge=0, le=4)
    overtime_multiplier: Decimal = Field(default=Decimal("1.5"), ge=1, le=5)
    hours_per_day: Decimal = Field(default=Decimal("8"), gt=0, le=24)

    _nf = field_validator("overtime_multiplier", "hours_per_day", mode="before")(_no_float)


class PayrollInput(BaseModel):
    employee_id: str = Field(min_length=1, max_length=64)
    period: Period
    base_monthly: Decimal = Field(gt=0, le=Decimal("100000000"))
    components: list[Component] = Field(default_factory=list, max_length=50)
    overtime_minutes: int = Field(default=0, ge=0, le=60 * 400)
    unpaid_leave_days: Decimal = Field(default=Decimal("0"), ge=0)
    config: Config = Field(default_factory=Config)

    _nf = field_validator("base_monthly", "unpaid_leave_days", mode="before")(_no_float)

    @model_validator(mode="after")
    def unpaid_within_period(self):
        if self.unpaid_leave_days > self.period.working_days:
            raise ValueError("unpaid_leave_days cannot exceed working_days")
        return self


class Line(BaseModel):
    name: str
    kind: str
    amount: str


class PayrollResult(BaseModel):
    employee_id: str
    gross: str
    total_deductions: str
    net: str
    lines: list[Line]
    calc_hash: str


class PayrollError(ValueError):
    pass


def canonical_hash(inp: PayrollInput) -> str:
    payload = inp.model_dump(mode="json")
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def calculate(inp: PayrollInput) -> PayrollResult:
    cfg = inp.config
    mode = ROUNDING[cfg.rounding]
    quantum = Decimal(1).scaleb(-cfg.scale)

    with localcontext() as ctx:
        ctx.prec = 40

        def q(x: Decimal) -> Decimal:
            return x.quantize(quantum, rounding=mode)

        base = q(inp.base_monthly)
        wd = Decimal(inp.period.working_days)
        daily = inp.base_monthly / wd
        hourly = inp.base_monthly / (wd * cfg.hours_per_day)

        lines: list[Line] = [Line(name="Base salary", kind="base", amount=str(base))]
        gross = base
        deductions = Decimal(0)

        for c in inp.components:
            raw = c.value if c.calc == "fixed" else inp.base_monthly * c.value / 100
            amt = q(raw)
            if c.kind == "allowance":
                gross += amt
            else:
                deductions += amt
            lines.append(Line(name=c.name, kind=c.kind, amount=str(amt)))

        ot = q(hourly * (Decimal(inp.overtime_minutes) / 60) * cfg.overtime_multiplier)
        if ot:
            gross += ot
            lines.append(Line(name="Overtime", kind="overtime", amount=str(ot)))

        unpaid = q(daily * inp.unpaid_leave_days)
        if unpaid:
            gross -= unpaid
            lines.append(Line(name="Unpaid leave", kind="unpaid_leave", amount=str(-unpaid)))

        net = gross - deductions
        if net < 0:
            raise PayrollError("deductions exceed gross pay")
        return PayrollResult(
            employee_id=inp.employee_id,
            gross=str(gross),
            total_deductions=str(deductions),
            net=str(net),
            lines=lines,
            calc_hash=canonical_hash(inp),
        )
