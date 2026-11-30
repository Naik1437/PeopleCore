// Typed OpenAPI component schemas (entities mirror what the routes actually return) + request-body typing.
type S = Record<string, unknown>;
const str = { type: "string" }, int = { type: "integer" }, bool = { type: "boolean" }, num = { type: "number" };
const uuid = { type: "string", format: "uuid" }, date = { type: "string", format: "date" }, ts = { type: "string", format: "date-time" };
const money = { type: "string", pattern: "^-?\\d+(\\.\\d{1,4})?$", description: "decimal string (never a float)" };
const obj = (properties: S, required: string[] = Object.keys(properties)) => ({ type: "object", properties, required });
const ROLE = { type: "string", enum: ["employee", "manager", "hr_officer", "payroll_specialist", "administrator"] };

export const SCHEMAS: Record<string, S> = {
  Error: obj({ error: obj({ code: str, message: str, details: {}, requestId: str }, ["code", "message", "requestId"]) }),
  Page: obj({ page: int, pageSize: int, total: int, totalPages: int }),
  Employee: obj({ id: uuid, code: str, fullName: str, email: { type: "string", format: "email" }, jobTitle: str, status: { type: "string", enum: ["onboarding", "active", "offboarding", "terminated"] }, hireDate: date, terminatedAt: { ...date, nullable: true }, departmentId: { ...uuid, nullable: true }, department: { ...str, nullable: true }, managerId: { ...uuid, nullable: true }, managerName: { ...str, nullable: true } }, ["id", "code", "fullName", "email", "status", "hireDate"]),
  Department: obj({ id: uuid, name: str, headcount: int }),
  Shift: obj({ id: uuid, name: str, startTime: str, endTime: str, timezone: str, graceMinutes: int }),
  AttendanceRecord: obj({ id: uuid, workDate: date, checkIn: ts, checkOut: { ...ts, nullable: true }, workedMinutes: int, lateMinutes: int, overtimeMinutes: int, isHoliday: bool, status: { type: "string", enum: ["open", "closed", "auto_closed", "corrected"] } }),
  Correction: obj({ id: uuid, employeeId: uuid, employeeName: str, workDate: date, requestedCheckIn: ts, requestedCheckOut: ts, reason: str, status: { type: "string", enum: ["pending", "approved", "rejected"] } }, ["id", "workDate", "status"]),
  LeaveBalance: obj({ code: str, name: str, paid: bool, year: int, entitled: money, used: money, remaining: money }),
  LeaveRequest: obj({ id: uuid, employeeId: uuid, employeeName: str, leaveType: str, startDate: date, endDate: date, days: money, reason: { ...str, nullable: true }, status: { type: "string", enum: ["pending_manager", "pending_hr", "approved", "rejected", "cancelled"] } }, ["id", "startDate", "endDate", "days", "status"]),
  Salary: obj({ salary: { ...obj({ employeeId: uuid, baseMonthly: money, currency: str }), nullable: true }, components: { type: "array", items: obj({ id: uuid, name: str, kind: { type: "string", enum: ["allowance", "deduction"] }, calc: { type: "string", enum: ["fixed", "percent_of_base"] }, value: money }) } }),
  PayrollRun: obj({ id: uuid, status: { type: "string", enum: ["processing", "completed", "failed"] }, year: int, month: int, workingDays: int, employeeCount: int, totalGross: money, totalDeductions: money, totalNet: money, error: { ...str, nullable: true } }, ["id", "status", "year", "month"]),
  Payslip: obj({ id: uuid, year: int, month: int, gross: money, totalDeductions: money, net: money, breakdown: { type: "array", items: obj({ name: str, kind: str, amount: money }) }, calcHash: str }, ["id", "gross", "net"]),
  Review: obj({ id: uuid, employeeId: uuid, period: { type: "string", pattern: "^\\d{4}-(H1|H2|Q[1-4])$" }, rating: { type: "integer", minimum: 1, maximum: 5 }, comments: str, status: { type: "string", enum: ["draft", "submitted", "acknowledged"] } }, ["id", "period", "rating", "status"]),
  Document: obj({ id: uuid, employeeId: uuid, name: str, mime: { type: "string", enum: ["application/pdf", "image/png", "image/jpeg", "text/plain"] }, size: { type: "integer", minimum: 1, maximum: 1048576 }, visibility: { type: "string", enum: ["employee", "hr_only"] } }, ["id", "name", "mime", "size"]),
  AuditEntry: obj({ id: uuid, action: str, resource: str, resourceId: { ...str, nullable: true }, requestId: { ...str, nullable: true }, actor: { ...str, nullable: true }, createdAt: ts }, ["id", "action", "resource", "createdAt"]),
  Tokens: obj({ accessToken: str, refreshToken: str, tokenType: { type: "string", enum: ["Bearer"] }, expiresIn: int }),
  Me: obj({ id: uuid, email: str, role: ROLE, employeeId: { ...uuid, nullable: true }, fullName: { ...str, nullable: true } }),
  Holiday: obj({ id: uuid, date, name: str }),
  OrgNode: obj({ id: uuid, fullName: str, jobTitle: str, managerId: { ...uuid, nullable: true }, depth: int }),
  LeaveType: obj({ id: uuid, code: str, name: str, paid: bool, annualEntitlement: money }),
  OnboardingTask: obj({ id: uuid, kind: { type: "string", enum: ["onboarding", "offboarding"] }, title: str, done: bool, completedAt: { ...ts, nullable: true } }),
  Decision: obj({ id: uuid, status: str }),
  PayrollSummaryRow: obj({ year: int, month: int, status: str, employeeCount: int, totalGross: money, totalDeductions: money, totalNet: money }),
  PayrollRunDetail: obj({ id: uuid, status: str, year: int, month: int, workingDays: int, employeeCount: int, totalGross: money, totalDeductions: money, totalNet: money, payslips: { type: "array", items: obj({ id: uuid, code: str, fullName: str, gross: money, totalDeductions: money, net: money, paymentStatus: { ...str, nullable: true } }) } }, ["id", "status", "payslips"]),
  OutboxRow: obj({ id: uuid, kind: { type: "string", enum: ["email", "calendar"] }, recipient: str, subject: str, status: { type: "string", enum: ["pending", "sent", "failed"] }, attempts: int, deliveryStatus: { ...str, nullable: true }, lastError: { ...str, nullable: true }, createdAt: ts, sentAt: { ...ts, nullable: true } }, ["id", "kind", "status", "attempts"]),
  JobFailure: obj({ id: uuid, queue: str, jobId: str, attempts: int, error: str, resolvedAt: { ...ts, nullable: true }, createdAt: ts }, ["id", "queue", "jobId", "error"]),
  RetryAccepted: obj({ id: uuid, requeued: str, state: { type: "string", enum: ["retry_enqueued"] } }),
  WebhookResult: obj({ duplicate: bool }),
  SalaryUpdated: obj({ employeeId: uuid, updated: bool }),
  AnalyticsReport: { type: "object", additionalProperties: true, description: "Report-specific object produced by the analytics service (definition included in each payload)" },
  Accepted: obj({ queued: bool }),
  RoleChanged: obj({ employeeId: uuid, role: ROLE }),
  Voided: obj({ id: uuid, status: str, note: str }),
  Generic: obj({}, []),
};

/** operation -> [schema name, "item" | "list"] for the 2xx body. */
export const RES: Record<string, [string, "item" | "list" | "raw"]> = {
  "post /auth/login": ["Tokens", "raw"], "post /auth/refresh": ["Tokens", "raw"], "get /auth/me": ["Me", "item"],
  "get /departments": ["Department", "list"], "post /departments": ["Department", "item"],
  "get /employees/directory": ["Employee", "list"], "get /employees": ["Employee", "list"], "get /employees/me": ["Employee", "item"], "post /employees": ["Employee", "item"],
  "get /employees/{id}": ["Employee", "item"], "patch /employees/{id}": ["Employee", "item"], "post /employees/{id}/transition": ["Employee", "item"],
  "get /shifts": ["Shift", "list"], "post /attendance/check-in": ["AttendanceRecord", "item"], "post /attendance/check-out": ["AttendanceRecord", "item"], "get /attendance": ["AttendanceRecord", "list"],
  "post /attendance/corrections": ["Correction", "item"], "get /attendance/corrections": ["Correction", "list"],
  "get /leave/balances": ["LeaveBalance", "list"], "post /leave/requests": ["LeaveRequest", "item"], "get /leave/requests": ["LeaveRequest", "list"],
  "get /employees/{id}/salary": ["Salary", "item"], "post /payroll/runs": ["PayrollRun", "item"], "get /payroll/runs": ["PayrollRun", "list"], 
  "get /payslips": ["Payslip", "list"], "get /payslips/{id}": ["Payslip", "item"],
  "post /performance/reviews": ["Review", "item"], "get /performance/reviews": ["Review", "list"],
  "post /documents": ["Document", "item"],
  "get /holidays": ["Holiday", "list"], "post /holidays": ["Holiday", "item"], "post /shifts": ["Shift", "item"], "post /shifts/assignments": ["Generic", "item"],
  "get /org/chart": ["OrgNode", "list"], "get /leave/types": ["LeaveType", "list"], "get /employees/{id}/onboarding": ["OnboardingTask", "list"], "patch /onboarding-tasks/{id}": ["OnboardingTask", "item"],
  "post /attendance/corrections/{id}/decision": ["Decision", "item"], "post /leave/requests/{id}/decision": ["Decision", "item"], "post /leave/requests/{id}/cancel": ["Decision", "item"],
  "post /performance/reviews/{id}/submit": ["Decision", "item"], "post /performance/reviews/{id}/acknowledge": ["Decision", "item"],
  "put /employees/{id}/salary": ["SalaryUpdated", "item"], "post /employees/{id}/salary-components": ["Generic", "item"], "get /payroll/summary": ["PayrollSummaryRow", "list"],
  "get /payroll/runs/{id}": ["PayrollRunDetail", "item"], "post /payroll/runs/{id}/void": ["Voided", "item"],
  "get /admin/job-failures": ["JobFailure", "list"], "post /admin/job-failures/{id}/retry": ["RetryAccepted", "item"], "get /admin/outbox": ["OutboxRow", "list"], "post /admin/outbox/sweep": ["Accepted", "item"],
  "post /integrations/webhooks/delivery": ["WebhookResult", "item"], "get /analytics/{report}": ["AnalyticsReport", "raw"], "patch /accounts/{employeeId}/role": ["RoleChanged", "item"], "get /documents": ["Document", "list"], "get /audit-logs": ["AuditEntry", "list"],
};

/** Typed request body derived from the documented example plus known field constraints (mirrors the zod/pydantic rules in the routes). */
const FIELD: Record<string, S> = {
  email: { type: "string", format: "email", maxLength: 254 }, password: { type: "string", minLength: 1, maxLength: 200 }, refreshToken: { type: "string", minLength: 20, maxLength: 200 },
  fullName: { type: "string", minLength: 2, maxLength: 120 }, jobTitle: { type: "string", minLength: 2, maxLength: 80 }, name: { type: "string", minLength: 1, maxLength: 120 },
  hireDate: date, startDate: date, endDate: date, effectiveFrom: date, date, workDate: date, checkIn: ts, checkOut: ts,
  startTime: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" }, endTime: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" }, timezone: { type: "string", description: "IANA zone, e.g. Asia/Kolkata" },
  graceMinutes: { type: "integer", minimum: 0, maximum: 120 }, year: { type: "integer", minimum: 2000, maximum: 2100 }, month: { type: "integer", minimum: 1, maximum: 12 },
  rating: { type: "integer", minimum: 1, maximum: 5 }, period: { type: "string", pattern: "^\\d{4}-(H1|H2|Q[1-4])$" }, comments: { type: "string", minLength: 5, maxLength: 2000 },
  reason: { type: "string", minLength: 5, maxLength: 500 }, baseMonthly: { type: "string", pattern: "^\\d{1,12}(\\.\\d{1,2})?$", description: "decimal string, max 2 places" },
  value: { type: "string", pattern: "^\\d{1,10}(\\.\\d{1,4})?$" }, kind: { type: "string", enum: ["allowance", "deduction"] }, calc: { type: "string", enum: ["fixed", "percent_of_base"] },
  role: ROLE, to: { type: "string", enum: ["active", "offboarding", "terminated"] }, decision: { type: "string", enum: ["approve", "reject", "approved", "rejected"] },
  done: bool, visibility: { type: "string", enum: ["employee", "hr_only"] }, mime: { type: "string", enum: ["application/pdf", "image/png", "image/jpeg", "text/plain"] },
  contentBase64: { type: "string", description: "base64, decoded size 1..1048576 bytes; PDF/PNG magic bytes are verified" }, status: { type: "string", enum: ["delivered", "bounced"] },
  eventId: { type: "string", minLength: 8, maxLength: 100 }, employeeId: uuid, shiftId: uuid, leaveTypeId: uuid, outboxId: uuid, managerId: { ...uuid, nullable: true }, departmentId: { ...uuid, nullable: true },
};
export function bodySchema(example: Record<string, unknown>, optional: string[] = []) {
  const properties: Record<string, S> = {};
  for (const [k, v] of Object.entries(example)) properties[k] = FIELD[k] ?? (typeof v === "number" ? (Number.isInteger(v) ? int : num) : typeof v === "boolean" ? bool : str);
  return { type: "object", properties, required: Object.keys(example).filter((k) => !["reason", "visibility", "jobTitle", "graceMinutes", "managerId", "departmentId", "account"].includes(k) && !optional.includes(k)), additionalProperties: false };
}
export function responseSchema(key: string) {
  const r = RES[key];
  if (!r) return undefined;
  const [name, shape] = r;
  const ref = { $ref: `#/components/schemas/${name}` };
  if (shape === "raw") return ref;
  if (shape === "item") return obj({ data: ref }, ["data"]);
  return obj({ data: { type: "array", items: ref }, meta: { $ref: "#/components/schemas/Page" } });
}
