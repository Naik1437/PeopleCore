// Integration tests: require DATABASE_URL + REDIS_URL (docker compose up postgres redis; npm run db:migrate).
import "../src/env.js";
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Redis } from "ioredis";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import { users } from "../src/db/schema.js";

const cfg = loadConfig({ ...process.env, NODE_ENV: "test" });
const { pool, db } = createDb(cfg.DATABASE_URL);
const redis = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: 1 });
const app = createApp({ cfg, db, pool, redis });
const email = `it-${Date.now()}@peoplecore.test`;
const password = `${Date.now().toString(36)}-Zz9!${Math.random().toString(36).slice(2)}`;

beforeAll(async () => {
  await db.insert(users).values({ email, passwordHash: await bcrypt.hash(password, 4), role: "employee" });
});
afterAll(async () => {
  await db.delete(users).where(eq(users.email, email));
  await pool.end();
  redis.disconnect();
});

describe("health", () => {
  it("liveness ok", async () => expect((await request(app).get("/health")).body.status).toBe("ok"));
  it("readiness checks postgres and redis", async () => {
    const r = await request(app).get("/ready");
    expect(r.status).toBe(200);
    expect(r.body.checks).toEqual({ postgres: "ok", redis: "ok" });
  });
  it("echoes x-request-id", async () => {
    const r = await request(app).get("/health").set("x-request-id", "req-12345678");
    expect(r.headers["x-request-id"]).toBe("req-12345678");
  });
});

describe("auth lifecycle", () => {
  it("logs in and reads /me", async () => {
    const l = await request(app).post("/api/v1/auth/login").send({ email, password });
    expect(l.status).toBe(200);
    const me = await request(app).get("/api/v1/auth/me").set("authorization", `Bearer ${l.body.accessToken}`);
    expect(me.body.data.email).toBe(email);
    expect(JSON.stringify(me.body)).not.toMatch(/password/i);
  });
  it("rejects wrong password with generic error", async () => {
    const r = await request(app).post("/api/v1/auth/login").send({ email, password: "nope" });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("INVALID_CREDENTIALS");
  });
  it("rejects invalid input with 400 and details", async () => {
    const r = await request(app).post("/api/v1/auth/login").send({ email: "not-an-email" });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });
  it("rejects malformed JSON safely", async () => {
    const r = await request(app).post("/api/v1/auth/login").set("content-type", "application/json").send("{bad");
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).not.toMatch(/at .*\.js/);
  });
  it("requires a token and rejects tampered tokens", async () => {
    expect((await request(app).get("/api/v1/auth/me")).status).toBe(401);
    expect((await request(app).get("/api/v1/auth/me").set("authorization", "Bearer abc.def.ghi")).status).toBe(401);
  });
  it("rotates refresh tokens and revokes the family on reuse", async () => {
    const l = await request(app).post("/api/v1/auth/login").send({ email, password });
    const r1 = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: l.body.refreshToken });
    expect(r1.status).toBe(200);
    const reuse = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: l.body.refreshToken });
    expect(reuse.status).toBe(401);
    const afterReuse = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: r1.body.refreshToken });
    expect(afterReuse.status).toBe(401);
  });
  it("logout revokes refresh token", async () => {
    const l = await request(app).post("/api/v1/auth/login").send({ email, password });
    expect((await request(app).post("/api/v1/auth/logout").send({ refreshToken: l.body.refreshToken })).status).toBe(204);
    expect((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: l.body.refreshToken })).status).toBe(401);
  });
  it("unknown routes: 401 without a token (no route enumeration), safe 404 envelope with one", async () => {
    expect((await request(app).get("/api/v1/nope")).status).toBe(401);
    const l = await request(app).post("/api/v1/auth/login").send({ email, password });
    const r = await request(app).get("/api/v1/nope").set("authorization", `Bearer ${l.body.accessToken}`);
    expect(r.status).toBe(404);
    expect(r.body.error.requestId).toBeTruthy();
    expect(JSON.stringify(r.body)).not.toMatch(/at .*\.(js|ts)/);
  });
});
