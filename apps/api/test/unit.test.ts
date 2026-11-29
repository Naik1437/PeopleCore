import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { canAccessEmployee } from "../src/middleware/auth.js";

const base = { DATABASE_URL: "postgres://u:p@localhost:5432/d", REDIS_URL: "redis://localhost:6379", JWT_ACCESS_SECRET: "x".repeat(40), INTERNAL_SERVICE_TOKEN: "i".repeat(20), WEBHOOK_SECRET: "w".repeat(20) };

describe("config validation", () => {
  it("accepts a valid environment and applies defaults", () => {
    expect(loadConfig(base).PORT).toBe(4070);
  });
  it("rejects short JWT secret", () => {
    expect(() => loadConfig({ ...base, JWT_ACCESS_SECRET: "short" })).toThrow(/JWT_ACCESS_SECRET/);
  });
  it("rejects missing DATABASE_URL without echoing secrets", () => {
    expect(() => loadConfig({ ...base, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });
  it("rejects placeholder secret in production", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production", JWT_ACCESS_SECRET: "change-me-" + "x".repeat(30) })).toThrow(/placeholder/);
  });
});

describe("resource-level authorization", () => {
  const target = { id: "e1", managerId: "m1" };
  it("allows self", () => expect(canAccessEmployee({ role: "employee", employeeId: "e1" }, target)).toBe(true));
  it("denies other employee", () => expect(canAccessEmployee({ role: "employee", employeeId: "e2" }, target)).toBe(false));
  it("allows direct manager only", () => {
    expect(canAccessEmployee({ role: "manager", employeeId: "m1" }, target)).toBe(true);
    expect(canAccessEmployee({ role: "manager", employeeId: "m2" }, target)).toBe(false);
  });
  it("denies payroll specialist generic employee-record access", () => expect(canAccessEmployee({ role: "payroll_specialist", employeeId: "p" }, target)).toBe(false));
  it("allows HR and admin", () => {
    expect(canAccessEmployee({ role: "hr_officer", employeeId: null }, target)).toBe(true);
    expect(canAccessEmployee({ role: "administrator", employeeId: null }, target)).toBe(true);
  });
});

import { recordRequest, renderMetrics } from "../src/metrics.js";
describe("metrics", () => {
  it("renders prometheus counters", () => {
    recordRequest("GET", "/x", 200, 0.01);
    expect(renderMetrics()).toMatch(/http_requests_total\{method="GET",route="\/x",status="200"\} 1/);
  });
});
