"""Payroll engine service (foundation). Calculation logic (Decimal) lands in Message 2."""
import uuid
from fastapi import FastAPI, Request

app = FastAPI(title="PeopleCore Payroll Engine", version="0.1.0")


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    return response


@app.get("/health")
def health():
    return {"status": "ok", "service": "peoplecore-payroll"}
