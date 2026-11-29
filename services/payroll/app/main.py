"""Payroll engine service. Stateless: receives inputs, returns computed results; the Express API persists."""
import hmac
import logging
import os
import uuid

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .engine import PayrollError, PayrollInput, PayrollResult, calculate

log = logging.getLogger("payroll")
app = FastAPI(title="PeopleCore Payroll Engine", version="1.0.0")


def require_service_token(x_service_token: str | None = Header(default=None)):
    expected = os.environ.get("INTERNAL_SERVICE_TOKEN", "")
    # No token configured => only allowed outside production (tests/dev).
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


@app.exception_handler(PayrollError)
async def payroll_error(_: Request, exc: PayrollError):
    return JSONResponse(status_code=422, content={"detail": str(exc)})


@app.get("/health")
def health():
    return {"status": "ok", "service": "peoplecore-payroll"}


class BatchIn(BaseModel):
    items: list[PayrollInput] = Field(min_length=1, max_length=2000)


class BatchOut(BaseModel):
    results: list[PayrollResult]


@app.post("/v1/calculate", response_model=PayrollResult, dependencies=[Depends(require_service_token)])
def calculate_one(inp: PayrollInput):
    return calculate(inp)


@app.post("/v1/calculate-batch", response_model=BatchOut, dependencies=[Depends(require_service_token)])
def calculate_batch(body: BatchIn):
    return BatchOut(results=[calculate(i) for i in body.items])
