import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canTransition } from "../src/modules/employees/employees.routes.js";
import { afterManagerApproval, nextStatus } from "../src/modules/leave/leave.routes.js";
import { canReadDocument } from "../src/modules/people/people.routes.js";
import { verifySignature } from "../src/modules/admin/admin.routes.js";
import { buildBankFile } from "../src/modules/payroll/payroll.service.js";
import { buildOpenApi, buildPostman, okStatus, OPS } from "../src/apiSpec.js";

describe("employee lifecycle state machine", () => {
  it("allows the documented paths", () => {
    expect(canTransition("onboarding", "active")).toBe(true);
    expect(canTransition("active", "offboarding")).toBe(true);
    expect(canTransition("offboarding", "terminated")).toBe(true);
  });
  it("blocks skipping and resurrecting", () => {
    expect(canTransition("active", "terminated")).toBe(false);
    expect(canTransition("terminated", "active")).toBe(false);
    expect(canTransition("onboarding", "offboarding")).toBe(false);
  });
});

describe("leave approval chain", () => {
  it("goes to manager first, HR when no manager", () => {
    expect(nextStatus(2, true)).toBe("pending_manager");
    expect(nextStatus(2, false)).toBe("pending_hr");
  });
  it("manager approval finalises up to 5 days; longer needs HR", () => {
    expect(afterManagerApproval(5)).toBe("approved");
    expect(afterManagerApproval(5.5)).toBe("pending_hr");
    expect(afterManagerApproval(6)).toBe("pending_hr");
  });
});

describe("document access rule", () => {
  const doc = { employeeId: "e1", visibility: "employee" as const };
  it("owner can read employee-visible docs only", () => {
    expect(canReadDocument({ role: "employee", employeeId: "e1" }, doc)).toBe(true);
    expect(canReadDocument({ role: "employee", employeeId: "e1" }, { ...doc, visibility: "hr_only" })).toBe(false);
  });
  it("others (manager, payroll, other employee) cannot; HR/admin can", () => {
    for (const role of ["manager", "payroll_specialist", "employee"]) expect(canReadDocument({ role, employeeId: "e2" }, doc)).toBe(false);
    expect(canReadDocument({ role: "hr_officer", employeeId: null }, { ...doc, visibility: "hr_only" })).toBe(true);
    expect(canReadDocument({ role: "administrator", employeeId: null }, doc)).toBe(true);
  });
});

describe("webhook signature", () => {
  const secret = "s".repeat(24);
  const body = '{"eventId":"evt-1"}';
  const good = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  it("accepts valid, rejects tampered/missing", () => {
    expect(verifySignature(secret, body, good)).toBe(true);
    expect(verifySignature(secret, body + " ", good)).toBe(false);
    expect(verifySignature(secret, body, undefined)).toBe(false);
    expect(verifySignature(secret, body, "sha256=abc")).toBe(false);
    expect(verifySignature("x".repeat(24), body, good)).toBe(false);
  });
});

describe("mock bank file", () => {
  it("is clearly labelled and checksummed deterministically", () => {
    const a = buildBankFile("run-1", [{ code: "E001", net: "100.00" }]);
    expect(a.content).toContain("NOT A REAL PAYMENT INSTRUCTION");
    expect(a.content).toContain("E001,MOCK-ACCT-E001,100.00");
    expect(buildBankFile("run-1", [{ code: "E001", net: "100.00" }]).checksum).toBe(a.checksum);
  });
});

describe("API spec registry", () => {
  it("has no duplicate operations and generates OpenAPI + Postman for all", () => {
    const keys = OPS.map((o) => `${o.m} ${o.p}`);
    expect(new Set(keys).size).toBe(keys.length);
    const spec = buildOpenApi();
    expect(Object.values(spec.paths).reduce((n, p) => n + Object.keys(p).length, 0)).toBe(OPS.length);
    expect(buildPostman().item.flatMap((g) => g.item).length).toBe(OPS.length + 9 + 20); // + 9 negative tests + 21 positive workflow items
  });
  it("every operation documents a typed success response (JSON schema, CSV/binary, or 204)", () => {
    const spec = buildOpenApi() as { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { schema?: unknown }>; description: string }> }>> };
    const untyped: string[] = [];
    for (const o of OPS) {
      const op = spec.paths[o.p][o.m];
      const ok = op.responses[okStatus(o)];
      const noContent = okStatus(o) === 204;
      if (!ok || (!noContent && !Object.values(ok.content ?? {}).some((c) => c.schema))) untyped.push(`${o.m} ${o.p}`);
    }
    expect(untyped).toEqual([]);
  });
  it("request bodies are typed with required fields and constraints", () => {
    const spec = buildOpenApi() as { paths: Record<string, Record<string, { requestBody?: { content: { "application/json": { schema: { required: string[]; properties: Record<string, { type?: string; format?: string }> } } } } }>> };
    const s = spec.paths["/leave/requests"].post.requestBody!.content["application/json"].schema;
    expect(s.required).toEqual(expect.arrayContaining(["leaveTypeId", "startDate", "endDate"]));
    expect(s.properties.startDate.format).toBe("date");
    expect(spec.paths["/auth/login"].post.requestBody!.content["application/json"].schema.properties.email.format).toBe("email");
  });
});
