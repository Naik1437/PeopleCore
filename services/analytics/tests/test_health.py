from fastapi.testclient import TestClient
from app.main import app


def test_health():
    r = TestClient(app).get("/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_request_id_header():
    r = TestClient(app).get("/health", headers={"x-request-id": "abc"})
    assert r.headers["x-request-id"] == "abc"


def test_unknown_route_404():
    assert TestClient(app).get("/nope").status_code == 404
