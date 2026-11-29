"""Workforce analytics service. Read-only, database-backed, transparent calculations (see calc.py)."""
import hmac
import os
import uuid
from datetime import date, timedelta
from decimal import Decimal

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request

from . import calc
from .repo import Repo

app = FastAPI(title="PeopleCore Workforce Analytics", version="1.0.0")


def get_repo() -> Repo:
    return Repo()


def require_service_token(x_service_token: str | None = Header(default=None)):
    expected = os.environ.get("INTERNAL_SERVICE_TOKEN", "")
    if not expected:
        if os.environ.get("APP_ENV") == "production":
            raise HTTPException(status_code=503, detail="service token not configured")
        return
    if not x_service_token or not hmac.compare_digest(x_service_token, expected):
        raise HTTPException(status_code=401, detail="invalid service token")


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    return response


@app.get("/health")
def health():
    return {"status": "ok", "service": "peoplecore-analytics"}


auth = [Depends(require_service_token)]


@app.get("/v1/headcount", dependencies=auth)
def headcount(as_of: date | None = None, repo: Repo = Depends(get_repo)):
    d = as_of or date.today()
    by_dept = repo.headcount_by_department(d)
    return {
        "as_of": d.isoformat(),
        "total": sum(r["count"] for r in by_dept),
        "by_department": by_dept,
        "by_status": repo.headcount_by_status(),
        "definition": "Employees hired on/before as_of and not terminated on/before as_of",
    }


@app.get("/v1/attendance-trends", dependencies=auth)
def attendance_trends(from_: date | None = Query(default=None, alias="from"), to: date | None = None, repo: Repo = Depends(get_repo)):
    end = to or date.today()
    start = from_ or end - timedelta(days=29)
    if start > end:
        raise HTTPException(status_code=422, detail="'from' must be on or before 'to'")
    if (end - start).days > 365:
        raise HTTPException(status_code=422, detail="range cannot exceed 366 days")
    days = calc.attendance_rows(repo.attendance_daily(start, end))
    tot_present = sum(d["present"] for d in days)
    tot_expected = sum(d["expected"] for d in days)
    return {
        "from": start.isoformat(),
        "to": end.isoformat(),
        "days": days,
        "overall_attendance_rate_pct": str(calc.pct(tot_present, tot_expected)),
        "definition": "present / expected * 100 on working days (weekdays excluding holidays)",
    }


@app.get("/v1/leave-utilization", dependencies=auth)
def leave_utilization(year: int = Query(default=None, ge=2000, le=2100), repo: Repo = Depends(get_repo)):
    y = year or date.today().year
    rows = calc.leave_rows(repo.leave_utilization(y))
    return {"year": y, "by_type": rows, "definition": "used_days / entitled_days * 100 across current (non-terminated) employees"}


@app.get("/v1/hiring-trends", dependencies=auth)
def hiring_trends(months: int = Query(default=12, ge=1, le=36), repo: Repo = Depends(get_repo)):
    rows = repo.hires_by_month(months)
    return {"months": rows, "total_hires": sum(r["hires"] for r in rows)}


@app.get("/v1/attrition", dependencies=auth)
def attrition(months: int = Query(default=12, ge=1, le=36), repo: Repo = Depends(get_repo)):
    rows = calc.attrition_months(repo.attrition_by_month(months))
    total_term = sum(r["terminations"] for r in rows)
    avg_hc = (Decimal(rows[0]["headcount_start"]) + Decimal(rows[-1]["headcount_end"])) / 2 if rows else Decimal(0)
    return {
        "months": rows,
        "period_terminations": total_term,
        "period_attrition_rate_pct": str(calc.pct(total_term, avg_hc)),
        "definition": "terminations / ((headcount at period start + end) / 2) * 100",
    }


@app.get("/v1/summary", dependencies=auth)
def summary(repo: Repo = Depends(get_repo)):
    today = date.today()
    hc = sum(r["count"] for r in repo.headcount_by_department(today))
    att = calc.attendance_rows(repo.attendance_daily(today - timedelta(days=29), today))
    present, expected = sum(d["present"] for d in att), sum(d["expected"] for d in att)
    leave = repo.leave_utilization(today.year)
    ent = sum(Decimal(r["entitled"]) for r in leave)
    used = sum(Decimal(r["used"]) for r in leave)
    attr = calc.attrition_months(repo.attrition_by_month(12))
    terms = sum(r["terminations"] for r in attr)
    avg_hc = (Decimal(attr[0]["headcount_start"]) + Decimal(attr[-1]["headcount_end"])) / 2 if attr else Decimal(0)
    return {
        "headcount": hc,
        "attendance_rate_30d_pct": str(calc.pct(present, expected)),
        "leave_utilization_pct": str(calc.pct(used, ent)),
        "attrition_12m_pct": str(calc.pct(terms, avg_hc)),
        "hires_12m": sum(r["hires"] for r in repo.hires_by_month(12)),
    }
