"""Workforce analytics service (foundation). Report endpoints land in Message 2."""
import uuid
from fastapi import FastAPI, Request

app = FastAPI(title="PeopleCore Workforce Analytics", version="0.1.0")


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    return response


@app.get("/health")
def health():
    return {"status": "ok", "service": "peoplecore-analytics"}
