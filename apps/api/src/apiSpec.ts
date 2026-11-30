import { SCHEMAS, bodySchema, responseSchema } from "./apiSchemas.js";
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
      ...(o.p.match(/\{(\w+)\}/g) ?? []).map((n) => ({ name: n.slice(1, -1), in: "path", required: true, schema: n === "{report}" ? { type: "string", enum: ["summary", "headcount", "attendance-trends", "leave-utilization", "hiring-trends", "attrition"] } : { type: "string", format: "uuid" } })),
      ...(o.query ?? []).map((n) => ({ name: n, in: "query", required: false, schema: ["page", "pageSize", "months", "year"].includes(n) ? { type: "integer", minimum: 1 } : ["from", "to", "as_of"].includes(n) ? { type: "string", format: "date" } : { type: "string" } })),
    ];
    (paths[o.p] ??= {})[o.m] = {
      tags: [o.tag],
      summary: o.s,
      description: `Allowed roles: ${o.roles}.${o.errors ? ` Errors: ${o.errors}.` : ""} Authorization is enforced server-side.`,
      parameters: params,
      ...(o.p.startsWith("/auth/") && o.p !== "/auth/me" || o.p.includes("webhooks") ? {} : { security: [{ bearer: [] }] }),
      ...(o.body ? { requestBody: { required: true, content: { "application/json": { schema: bodySchema(o.body), example: o.body } } } } : {}),
      responses: { [okStatus(o)]: o.m === "delete" || o.p === "/auth/logout" ? { description: "No content" } : o.p.endsWith("/export") ? { description: "CSV file (MOCK bank file, text/csv)", content: { "text/csv": { schema: { type: "string" } } } } : o.p.endsWith("/download") ? { description: "File bytes (private, audited)", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } } : { description: o.m === "get" ? "OK (lists: {data, meta:{page,pageSize,total,totalPages}}; money as decimal strings)" : "Success", ...(responseSchema(`${o.m} ${o.p}`) ? { content: { "application/json": { schema: responseSchema(`${o.m} ${o.p}`) } } } : {}) }, ...Object.fromEntries(documented(o).map((c) => [c, err])) },
    };
  }
  return {
    openapi: "3.0.3",
    info: { title: "PeopleCore API", version: "1.0.0", description: "HRMS business API. Synthetic data only. Error format: {error:{code,message,details?,requestId}}. Lists: {data,meta:{page,pageSize,total,totalPages}}. Money is always a decimal string." },
    servers: [{ url: "/api/v1" }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } }, schemas: SCHEMAS },
    paths,
  };
}

/** Expected outcome when the collection runs as the demo EMPLOYEE (the login in this collection). */
export function expectation(o: Op): { kind: "success" | "forbidden" | "placeholder-negative" | "public-negative"; codes: number[] } {
  const ok = okStatus(o);
  if (o.p.includes("webhooks")) return { kind: "public-negative", codes: [401] }; // no signature supplied -> must be rejected
  if (o.p.includes("{")) return { kind: "placeholder-negative", codes: [400, 403, 404] }; // unresolved {{id}} placeholder: must be rejected, never 2xx/5xx
  const open = /any authenticated|self|owner|public|reviewed employee|reviewer/.test(o.roles);
  if (!open) return { kind: "forbidden", codes: [403] };
  return { kind: "success", codes: [ok, ...(o.errors?.includes("409") ? [409] : [])] };
}

export function buildPostman() {
  const groups = new Map<string, unknown[]>();
  const script = (lines: string[]) => [{ listen: "test", script: { type: "text/javascript", exec: lines } }];
  const mk = (o: Op) => {
    const url = `{{baseUrl}}/api/v1${o.p.replace(/\{(\w+)\}/g, "{{$1}}")}`;
    const ex = expectation(o);
    const shape = responseSchema(`${o.m} ${o.p}`) as { properties?: Record<string, unknown> } | undefined;
    const tests = [
      `pm.test('[${ex.kind}] status is exactly one of ${ex.codes.join("/")}', () => pm.expect([${ex.codes.join(",")}]).to.include(pm.response.code));`,
      ...(ex.kind === "success" && o.m === "get" && shape?.properties?.data ? ["pm.test('success body has data' + (typeof pm.response.json().meta !== 'undefined' ? ' and pagination meta' : ''), () => { const j = pm.response.json(); pm.expect(j).to.have.property('data'); });"] : []),
      ...(ex.kind !== "success" ? ["pm.test('error envelope has code, message, requestId', () => { const j = pm.response.json(); pm.expect(j.error).to.have.all.keys('code', 'message', 'requestId'); });"] : []),
      ...(o.p === "/auth/login" ? ["const j = pm.response.json(); pm.collectionVariables.set('accessToken', j.accessToken); pm.collectionVariables.set('refreshToken', j.refreshToken);"] : []),
      ...(o.p === "/leave/types" ? ["const t = pm.response.json().data.find((x) => x.code === 'AL'); pm.collectionVariables.set('leaveTypeId', t.id);"] : []),
      ...(o.p === "/auth/refresh" ? ["const r = pm.response.json(); pm.collectionVariables.set('accessToken', r.accessToken); pm.collectionVariables.set('refreshToken', r.refreshToken);"] : []),
    ];
    return {
      name: `[${ex.kind}] ${o.m.toUpperCase()} ${o.p} — ${o.s}`,
      request: {
        method: o.m.toUpperCase(),
        header: [{ key: "content-type", value: "application/json" }, ...(o.p.startsWith("/auth/") && o.p !== "/auth/me" || o.p.includes("webhooks") ? [] : [{ key: "authorization", value: "Bearer {{accessToken}}" }])],
        url: { raw: url + (o.query?.length ? `?${o.query[0]}=` : ""), host: ["{{baseUrl}}"], path: ["api", "v1", ...o.p.split("/").filter(Boolean).map((x) => x.replace(/\{(\w+)\}/g, "{{$1}}"))] },
        ...(o.body ? { body: { mode: "raw", raw: JSON.stringify(o.body, null, 2) } } : {}),
        description: `Roles: ${o.roles}${o.errors ? `\nErrors: ${o.errors}` : ""}\nCollection runs as the demo EMPLOYEE, so role-restricted operations are expected to return 403.`,
      },
      event: script(tests),
    };
  };
  for (const o of OPS.filter((x) => x.p !== "/auth/logout")) (groups.get(o.tag) ?? groups.set(o.tag, []).get(o.tag)!).push(mk(o));
  const neg = (name: string, method: string, path: string, code: number, body?: object, auth = true) => ({
    name: `[negative] ${name} -> ${code}`,
    request: { method, header: [{ key: "content-type", value: "application/json" }, ...(auth ? [{ key: "authorization", value: "Bearer {{accessToken}}" }] : [])], url: { raw: `{{baseUrl}}/api/v1${path}`, host: ["{{baseUrl}}"], path: ["api", "v1", ...path.split("/").filter(Boolean)] }, ...(body ? { body: { mode: "raw", raw: JSON.stringify(body) } } : {}) },
    event: script([`pm.test('negative case returns exactly ${code}', () => pm.response.to.have.status(${code}));`, "pm.test('safe error envelope (no stack traces)', () => { const t = pm.response.text(); pm.expect(t).to.not.match(/at .*[.](js|ts):[0-9]+/); });"]),
  });
  const pos = (name: string, method: string, path: string, role: string, codes: number[], extra: string[] = [], body?: object) => ({
    name: `[positive:${role}] ${name}`,
    request: { method, header: [{ key: "content-type", value: "application/json" }, { key: "authorization", value: `Bearer {{${role}Token}}` }], url: { raw: `{{baseUrl}}/api/v1${path}`, host: ["{{baseUrl}}"], path: ["api", "v1", ...path.split("?")[0].split("/").filter(Boolean).map((x) => x)] , ...(path.includes("?") ? { query: path.split("?")[1].split("&").map((kv) => ({ key: kv.split("=")[0], value: kv.split("=")[1] })) } : {}) }, ...(body ? { body: { mode: "raw", raw: JSON.stringify(body) } } : {}) },
    event: script([`pm.test('POSITIVE: succeeds with ${codes.join("/")}', () => pm.expect([${codes.join(",")}]).to.include(pm.response.code));`, ...extra]),
  });
  const login = (role: string) => ({
    name: `[positive:${role}] login as ${role}`,
    request: { method: "POST", header: [{ key: "content-type", value: "application/json" }], url: { raw: "{{baseUrl}}/api/v1/auth/login", host: ["{{baseUrl}}"], path: ["api", "v1", "auth", "login"] }, body: { mode: "raw", raw: JSON.stringify({ email: `${role}@peoplecore.test`, password: "{{password}}" }) } },
    event: script(["pm.test('POSITIVE: login 200 with tokens', () => { pm.response.to.have.status(200); pm.expect(pm.response.json().accessToken).to.be.a('string'); });", `pm.collectionVariables.set('${role}Token', pm.response.json().accessToken);`]),
  });
  groups.set("positive-workflows", [
    login("hr"), login("payroll"), login("admin"), login("manager"), login("employee"),
    pos("create a department (unique name)", "POST", "/departments", "hr", [201], ["pm.test('returns id and name', () => { const d = pm.response.json().data; pm.expect(d.id).to.be.a('string'); pm.expect(d.name).to.include('QA '); });"], { name: "QA {{$timestamp}}" }),
    pos("list employees (paginated)", "GET", "/employees?pageSize=5", "hr", [200], ["pm.test('page of 5 with meta', () => { const j = pm.response.json(); pm.expect(j.data.length).to.be.at.most(5); pm.expect(j.meta).to.include.keys('page', 'pageSize', 'total', 'totalPages'); });"]),
    pos("analytics headcount via FastAPI", "GET", "/analytics/headcount", "hr", [200], ["pm.test('headcount total is a number', () => pm.expect(pm.response.json().total).to.be.a('number'));"]),
    pos("own employee record", "GET", "/employees/me", "employee", [200], ["pm.collectionVariables.set('myId', pm.response.json().data.id);"]),
    pos("own salary (decimal strings)", "GET", "/employees/{{myId}}/salary", "employee", [200], ["pm.test('base salary is a decimal string', () => pm.expect(pm.response.json().data.salary.baseMonthly).to.match(/^[0-9]+[.][0-9]{2}$/));"]),
    pos("own payslips", "GET", "/payslips", "employee", [200], ["const d = pm.response.json().data; if (d.length) pm.collectionVariables.set('payslipId', d[0].id); pm.test('payslip list is paginated', () => pm.expect(pm.response.json().meta).to.have.property('total'));"]),
    pos("own payslip detail", "GET", "/payslips/{{payslipId}}", "employee", [200], ["pm.test('net equals gross minus deductions', () => { const p = pm.response.json().data; pm.expect(parseFloat(p.net)).to.be.closeTo(parseFloat(p.gross) - parseFloat(p.totalDeductions), 0.005); });"]),
    pos("payroll runs list", "GET", "/payroll/runs", "payroll", [200], ["const d = pm.response.json().data; if (d.length) pm.collectionVariables.set('runId', d[0].id);"]),
    pos("payroll run detail with payslips", "GET", "/payroll/runs/{{runId}}", "payroll", [200], ["pm.test('completed run lists payslips', () => { const r = pm.response.json().data; pm.expect(r.status).to.eql('completed'); pm.expect(r.payslips.length).to.be.above(0); });"]),
    pos("payroll summary", "GET", "/payroll/summary", "payroll", [200]),
    pos("mock bank export (CSV)", "GET", "/payroll/runs/{{runId}}/export", "payroll", [200], ["pm.test('labelled MOCK, text/csv', () => { pm.expect(pm.response.headers.get('content-type')).to.include('text/csv'); pm.expect(pm.response.text()).to.include('NOT A REAL PAYMENT INSTRUCTION'); });"]),
    pos("approvals queue", "GET", "/leave/requests?scope=approvals", "manager", [200], ["pm.test('queue is a paginated list', () => pm.expect(pm.response.json().data).to.be.an('array'));"]),
    pos("audit log", "GET", "/audit-logs?pageSize=5", "admin", [200], ["pm.test('entries have action and resource', () => pm.response.json().data.forEach((e) => pm.expect(e).to.include.keys('action', 'resource')));"]),
    pos("failed jobs", "GET", "/admin/job-failures", "admin", [200]),
    pos("outbox", "GET", "/admin/outbox", "admin", [200]),
    
  ]);
  groups.set("negative", [
    neg("login with wrong password", "POST", "/auth/login", 401, { email: "employee@peoplecore.test", password: "definitely-wrong-password" }, false),
    neg("login with invalid body", "POST", "/auth/login", 400, { email: "not-an-email" }, false),
    neg("protected route without token", "GET", "/employees/directory", 401, undefined, false),
    neg("employee lists employee records", "GET", "/employees", 403),
    neg("employee runs payroll", "POST", "/payroll/runs", 403, { year: 2025, month: 1 }),
    neg("employee reads audit log", "GET", "/audit-logs", 403),
    neg("leave request with reversed dates", "POST", "/leave/requests", 400, { leaveTypeId: "00000000-0000-4000-8000-000000000000", startDate: "2027-03-10", endDate: "2027-03-09" }),
    neg("invalid document type", "POST", "/documents", 400, { name: "a.exe", mime: "application/x-msdownload", contentBase64: "TVo=" }),
    neg("unknown route", "GET", "/does-not-exist", 404),
  ]);
  groups.set("zz-session-end", [mk(OPS.find((x) => x.p === "/auth/logout")!)]);
  return {
    info: { name: "PeopleCore API", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json", description: "Generated from apps/api/src/apiSpec.ts. Run as the demo employee: `success` items must return their documented success (or documented state conflict); `forbidden` items must return exactly 403; `placeholder-negative` items use unresolved ids and must be rejected; `negative` items are explicit failure tests. Logout runs last." },
    variable: ["baseUrl:http://localhost:4070", "password:", "accessToken:", "refreshToken:", "id:not-a-uuid", "employeeId:not-a-uuid", "shiftId:not-a-uuid", "leaveTypeId:", "outboxId:not-a-uuid", "report:summary"].map((x) => { const [key, ...v] = x.split(":"); return { key, value: v.join(":") }; }),
    item: [...groups].map(([name, item]) => ({ name, item })),
  };
}
