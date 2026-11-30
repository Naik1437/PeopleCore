// Single registry feeding OpenAPI, the Postman collection and the route-existence contract test.
export interface Op {
  m: "get" | "post" | "put" | "patch" | "delete";
  p: string; // OpenAPI-style path under /api/v1
  tag: string;
  s: string; // summary
  roles: string; // who may call (server-enforced)
  body?: Record<string, unknown>;
  query?: string[];
  errors?: string; // notable error cases
}
const ALL = "any authenticated";
export const OPS: Op[] = [
  { m: "post", p: "/auth/login", tag: "auth", s: "Login", roles: "public (rate-limited)", body: { email: "employee@peoplecore.test", password: "{{password}}" }, errors: "400 validation, 401 invalid credentials, 429" },
  { m: "post", p: "/auth/refresh", tag: "auth", s: "Rotate refresh token (reuse revokes family)", roles: "public", body: { refreshToken: "{{refreshToken}}" }, errors: "401" },
  { m: "post", p: "/auth/logout", tag: "auth", s: "Revoke refresh-token family", roles: "public", body: { refreshToken: "{{refreshToken}}" } },
  { m: "get", p: "/auth/me", tag: "auth", s: "Current user", roles: ALL },
  { m: "get", p: "/departments", tag: "employees", s: "List departments with headcount", roles: ALL },
  { m: "post", p: "/departments", tag: "employees", s: "Create department", roles: "hr_officer, administrator", body: { name: "Legal" }, errors: "409 duplicate" },
  { m: "get", p: "/employees/directory", tag: "employees", s: "Minimal staff directory (paginated, searchable)", roles: ALL, query: ["q", "page", "pageSize"] },
  { m: "get", p: "/org/chart", tag: "employees", s: "Reporting hierarchy (recursive)", roles: ALL },
  { m: "get", p: "/employees", tag: "employees", s: "Employee records (HR/admin all; manager = direct reports)", roles: "manager, hr_officer, administrator", query: ["q", "status", "departmentId", "page", "pageSize"] },
  { m: "get", p: "/employees/me", tag: "employees", s: "Own employee record", roles: ALL },
  { m: "post", p: "/employees", tag: "employees", s: "Create employee (onboarding) with optional login account", roles: "hr_officer, administrator (privileged account roles: administrator only)", body: { fullName: "Nina Newhire", email: "nina@peoplecore.test", hireDate: "2026-12-01", jobTitle: "Analyst" }, errors: "400, 409 duplicate email" },
  { m: "patch", p: "/accounts/{employeeId}/role", tag: "employees", s: "Change an account role (revokes tokens; audited)", roles: "administrator", body: { role: "manager" }, errors: "409 SELF_ROLE_CHANGE, 400 invalid role" },
  { m: "get", p: "/employees/{id}", tag: "employees", s: "Employee detail (self, direct manager, HR)", roles: ALL, errors: "404 if not visible" },
  { m: "patch", p: "/employees/{id}", tag: "employees", s: "Update title/department/manager (cycle-checked)", roles: "hr_officer, administrator", body: { jobTitle: "Senior Analyst" }, errors: "400 REPORTING_CYCLE" },
  { m: "post", p: "/employees/{id}/transition", tag: "employees", s: "Lifecycle transition (state machine)", roles: "hr_officer, administrator", body: { to: "offboarding" }, errors: "409 INVALID_TRANSITION" },
  { m: "get", p: "/employees/{id}/onboarding", tag: "employees", s: "Onboarding/offboarding checklist", roles: ALL },
  { m: "patch", p: "/onboarding-tasks/{id}", tag: "employees", s: "Complete checklist task", roles: "hr_officer, administrator", body: { done: true } },
  { m: "get", p: "/shifts", tag: "attendance", s: "List shifts", roles: ALL },
  { m: "post", p: "/shifts", tag: "attendance", s: "Create shift (overnight when end<=start)", roles: "hr_officer, administrator", body: { name: "Late", startTime: "14:00", endTime: "22:00", timezone: "Asia/Kolkata", graceMinutes: 10 } },
  { m: "post", p: "/shifts/assignments", tag: "attendance", s: "Assign shift to employee from a date", roles: "hr_officer, administrator", body: { employeeId: "{{employeeId}}", shiftId: "{{shiftId}}", effectiveFrom: "2026-12-01" } },
  { m: "get", p: "/holidays", tag: "attendance", s: "List holidays", roles: ALL, query: ["year"] },
  { m: "post", p: "/holidays", tag: "attendance", s: "Create holiday", roles: "hr_officer, administrator", body: { date: "2026-12-25", name: "Year-end holiday" } },
  { m: "post", p: "/attendance/check-in", tag: "attendance", s: "Check in (server clock; shift-aware work date)", roles: ALL, errors: "409 ALREADY_CHECKED_IN" },
  { m: "post", p: "/attendance/check-out", tag: "attendance", s: "Check out (computes worked/late/overtime)", roles: ALL, errors: "409 NOT_CHECKED_IN" },
  { m: "get", p: "/attendance", tag: "attendance", s: "Attendance history (paginated)", roles: "self; manager for reports; HR", query: ["employeeId", "from", "to", "page", "pageSize"] },
  { m: "post", p: "/attendance/corrections", tag: "attendance", s: "Request correction", roles: ALL, body: { workDate: "2026-11-02", checkIn: "2026-11-02T03:30:00Z", checkOut: "2026-11-02T12:30:00Z", reason: "Forgot to check in" }, errors: "409 ALREADY_PENDING" },
  { m: "get", p: "/attendance/corrections", tag: "attendance", s: "List corrections (mine / approvals)", roles: ALL, query: ["scope"] },
  { m: "post", p: "/attendance/corrections/{id}/decision", tag: "attendance", s: "Approve/reject correction (no self-approval)", roles: "manager (reports), hr_officer, administrator", body: { decision: "approved" }, errors: "403 SELF_APPROVAL, 409 ALREADY_DECIDED" },
  { m: "get", p: "/leave/types", tag: "leave", s: "Leave types", roles: ALL },
  { m: "get", p: "/leave/balances", tag: "leave", s: "Leave balances", roles: "self; manager for reports; HR", query: ["employeeId", "year"] },
  { m: "post", p: "/leave/requests", tag: "leave", s: "Request leave (working days, overlap + balance checked)", roles: ALL, body: { leaveTypeId: "{{leaveTypeId}}", startDate: "2027-03-01", endDate: "2027-03-02", reason: "Trip" }, errors: "409 LEAVE_OVERLAP / INSUFFICIENT_BALANCE" },
  { m: "get", p: "/leave/requests", tag: "leave", s: "Leave history / approvals queue", roles: ALL, query: ["scope", "status", "employeeId", "page", "pageSize"] },
  { m: "post", p: "/leave/requests/{id}/decision", tag: "leave", s: "Approve/reject (chain: >5 days needs HR)", roles: "manager (reports), hr_officer, administrator", body: { decision: "approve" }, errors: "403 SELF_APPROVAL/HR_APPROVAL_REQUIRED, 409 ALREADY_DECIDED" },
  { m: "post", p: "/leave/requests/{id}/cancel", tag: "leave", s: "Cancel own request (restores balance)", roles: "owner" },
  { m: "get", p: "/employees/{id}/salary", tag: "payroll", s: "Salary + components (restricted)", roles: "self, payroll_specialist, administrator", errors: "403 for HR/manager/others" },
  { m: "put", p: "/employees/{id}/salary", tag: "payroll", s: "Set base monthly salary (decimal string)", roles: "payroll_specialist, administrator", body: { baseMonthly: "52000.00" } },
  { m: "post", p: "/employees/{id}/salary-components", tag: "payroll", s: "Add allowance/deduction", roles: "payroll_specialist, administrator", body: { name: "Meal", kind: "allowance", calc: "fixed", value: "1500" } },
  { m: "delete", p: "/salary-components/{id}", tag: "payroll", s: "Remove component", roles: "payroll_specialist, administrator" },
  { m: "post", p: "/payroll/runs", tag: "payroll", s: "Run payroll for a month (idempotent; Idempotency-Key header optional)", roles: "payroll_specialist, administrator", body: { year: 2026, month: 10 }, errors: "409 RUN_IN_PROGRESS, 400 FUTURE_PERIOD, 502 engine down" },
  { m: "get", p: "/payroll/runs", tag: "payroll", s: "List runs", roles: "payroll_specialist, administrator" },
  { m: "get", p: "/payroll/runs/{id}", tag: "payroll", s: "Run detail + payslip totals", roles: "payroll_specialist, administrator" },
  { m: "get", p: "/payroll/runs/{id}/export", tag: "payroll", s: "MOCK bank file (CSV)", roles: "payroll_specialist, administrator", errors: "404 EXPORT_NOT_READY" },
  { m: "post", p: "/payroll/runs/{id}/void", tag: "payroll", s: "Void a completed run (before export) so the period can be re-run", roles: "administrator", body: { reason: "Misconfigured provident-fund component" }, errors: "409 ALREADY_EXPORTED" },
  { m: "get", p: "/payroll/summary", tag: "payroll", s: "Recent run summary", roles: "payroll_specialist, administrator" },
  { m: "get", p: "/payslips", tag: "payroll", s: "Own payslips (payroll/admin may pass employeeId)", roles: "self, payroll_specialist, administrator", query: ["employeeId", "page"] },
  { m: "get", p: "/payslips/{id}", tag: "payroll", s: "Payslip detail", roles: "owner, payroll_specialist, administrator", errors: "404 for others" },
  { m: "post", p: "/performance/reviews", tag: "performance", s: "Create review (draft)", roles: "manager (reports), hr_officer, administrator", body: { employeeId: "{{employeeId}}", period: "2026-H2", rating: 4, comments: "Strong delivery this period." } },
  { m: "get", p: "/performance/reviews", tag: "performance", s: "Own (non-draft) or team reviews", roles: ALL, query: ["scope"] },
  { m: "post", p: "/performance/reviews/{id}/submit", tag: "performance", s: "Submit review", roles: "reviewer, HR" },
  { m: "post", p: "/performance/reviews/{id}/acknowledge", tag: "performance", s: "Employee acknowledges", roles: "reviewed employee" },
  { m: "post", p: "/documents", tag: "documents", s: "Upload (base64, <=1MB, type-checked)", roles: "self; HR for others", body: { name: "note.txt", mime: "text/plain", contentBase64: "aGVsbG8gUGVvcGxlQ29yZQ==", visibility: "employee" }, errors: "413, 400" },
  { m: "get", p: "/documents", tag: "documents", s: "List documents (visibility-filtered)", roles: "self; HR", query: ["employeeId"] },
  { m: "get", p: "/documents/{id}/download", tag: "documents", s: "Download (private, audited)", roles: "owner if visibility=employee; HR", errors: "404 for others" },
  { m: "delete", p: "/documents/{id}", tag: "documents", s: "Delete document", roles: "hr_officer, administrator" },
  { m: "get", p: "/audit-logs", tag: "admin", s: "Audit trail", roles: "administrator", query: ["action", "resource", "page"] },
  { m: "get", p: "/admin/job-failures", tag: "admin", s: "Permanently failed jobs", roles: "administrator" },
  { m: "post", p: "/admin/job-failures/{id}/retry", tag: "admin", s: "Replay failed job (atomic claim)", roles: "administrator", errors: "409 ALREADY_RESOLVED" },
  { m: "get", p: "/admin/outbox", tag: "admin", s: "Email/calendar outbox (MOCK provider)", roles: "administrator" },
  { m: "post", p: "/admin/outbox/sweep", tag: "admin", s: "Trigger outbox sweep", roles: "administrator" },
  { m: "post", p: "/integrations/webhooks/delivery", tag: "integrations", s: "Delivery webhook (HMAC x-signature: sha256=..., idempotent by eventId)", roles: "provider (signature)", body: { eventId: "evt-00000001", outboxId: "{{outboxId}}", status: "delivered" }, errors: "401 INVALID_SIGNATURE" },
  { m: "get", p: "/analytics/{report}", tag: "analytics", s: "Workforce analytics: summary|headcount|attendance-trends|leave-utilization|hiring-trends|attrition", roles: "hr_officer, administrator", query: ["from", "to", "year", "months"] },
];

const CREATES = new Set(["post /departments", "post /employees", "post /shifts", "post /shifts/assignments", "post /holidays", "post /attendance/check-in", "post /attendance/corrections", "post /leave/requests", "post /employees/{id}/salary-components", "post /payroll/runs", "post /performance/reviews", "post /documents"]);
const ACCEPTED = new Set(["post /admin/job-failures/{id}/retry", "post /admin/outbox/sweep"]);
export function okStatus(o: { m: string; p: string }): number {
  const k = `${o.m} ${o.p}`;
  return CREATES.has(k) ? 201 : ACCEPTED.has(k) ? 202 : o.m === "delete" || k === "post /auth/logout" ? 204 : 200;
}
const documented = (o: { errors?: string }) => [...new Set(["400", "401", "403", "404", ...(o.errors ?? "").split(/[^0-9]+/).filter((x) => /^(4[0-9][0-9]|502)$/.test(x))])].map(Number);
const err = { description: "Error envelope", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
export function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const o of OPS) {
    const params = [
      ...(o.p.match(/\{(\w+)\}/g) ?? []).map((n) => ({ name: n.slice(1, -1), in: "path", required: true, schema: { type: "string" } })),
      ...(o.query ?? []).map((n) => ({ name: n, in: "query", required: false, schema: { type: "string" } })),
    ];
    (paths[o.p] ??= {})[o.m] = {
      tags: [o.tag],
      summary: o.s,
      description: `Allowed roles: ${o.roles}.${o.errors ? ` Errors: ${o.errors}.` : ""} Authorization is enforced server-side.`,
      parameters: params,
      ...(o.p.startsWith("/auth/") && o.p !== "/auth/me" || o.p.includes("webhooks") ? {} : { security: [{ bearer: [] }] }),
      ...(o.body ? { requestBody: { required: true, content: { "application/json": { schema: { type: "object" }, example: o.body } } } } : {}),
      responses: { [okStatus(o)]: { description: o.m === "get" ? "OK (lists: {data, meta:{page,pageSize,total,totalPages}}; money as decimal strings)" : "Success" }, ...Object.fromEntries(documented(o).map((c) => [c, err])) },
    };
  }
  return {
    openapi: "3.0.3",
    info: { title: "PeopleCore API", version: "1.0.0", description: "HRMS business API. Synthetic data only. Error format: {error:{code,message,details?,requestId}}. Lists: {data,meta:{page,pageSize,total,totalPages}}. Money is always a decimal string." },
    servers: [{ url: "/api/v1" }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } }, schemas: { Error: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {}, requestId: { type: "string" } } } } } } },
    paths,
  };
}

export function buildPostman() {
  const groups = new Map<string, unknown[]>();
  for (const o of OPS) {
    const url = `{{baseUrl}}/api/v1${o.p.replace(/\{(\w+)\}/g, "{{$1}}")}`;
    const item = {
      name: `${o.m.toUpperCase()} ${o.p} — ${o.s}`,
      request: {
        method: o.m.toUpperCase(),
        header: [{ key: "content-type", value: "application/json" }, ...(o.p.startsWith("/auth/") && o.p !== "/auth/me" ? [] : [{ key: "authorization", value: "Bearer {{accessToken}}" }])],
        url: { raw: url + (o.query?.length ? `?${o.query[0]}=` : ""), host: ["{{baseUrl}}"], path: ["api", "v1", ...o.p.split("/").filter(Boolean).map((s) => s.replace(/\{(\w+)\}/g, "{{$1}}"))] },
        ...(o.body ? { body: { mode: "raw", raw: JSON.stringify(o.body, null, 2) } } : {}),
        description: `Roles: ${o.roles}${o.errors ? `\nErrors: ${o.errors}` : ""}`,
      },
      event: o.p === "/auth/login" ? [{ listen: "test", script: { type: "text/javascript", exec: ["const j = pm.response.json();", "pm.collectionVariables.set('accessToken', j.accessToken);", "pm.collectionVariables.set('refreshToken', j.refreshToken);", "pm.test('login 200', () => pm.response.to.have.status(200));"] } }] : [{ listen: "test", script: { type: "text/javascript", exec: [`pm.test('status is the documented success or a documented error (never 5xx)', () => pm.expect([${[okStatus(o), ...documented(o), 429].join(",")}]).to.include(pm.response.code));`] } }],
    };
    (groups.get(o.tag) ?? groups.set(o.tag, []).get(o.tag)!).push(item);
  }
  return {
    info: { name: "PeopleCore API", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json", description: "Generated from apps/api/src/apiSpec.ts. Run 'auth/login' first." },
    variable: ["baseUrl:http://localhost:4070", "password:", "accessToken:", "refreshToken:", "id:", "employeeId:", "shiftId:", "leaveTypeId:", "outboxId:", "report:summary"].map((s) => { const [key, ...v] = s.split(":"); return { key, value: v.join(":") }; }),
    item: [...groups].map(([name, item]) => ({ name, item })),
  };
}
