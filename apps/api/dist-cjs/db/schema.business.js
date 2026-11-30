"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.webhookEvents = exports.outbox = exports.onboardingTasks = exports.documents = exports.docVisibilityEnum = exports.performanceReviews = exports.reviewStatusEnum = exports.bankExports = exports.payments = exports.payslips = exports.payrollRuns = exports.payrollPeriods = exports.runStatusEnum = exports.leaveRequests = exports.leaveStatusEnum = exports.leaveBalances = exports.leaveTypes = exports.attendanceCorrections = exports.decisionEnum = exports.attendanceRecords = exports.attendanceStatusEnum = exports.holidays = exports.shiftAssignments = exports.shifts = exports.salaryComponents = exports.componentCalcEnum = exports.componentKindEnum = exports.employeeSalaries = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const drizzle_orm_1 = require("drizzle-orm");
const schema_js_1 = require("./schema.js");
const bytea = (0, pg_core_1.customType)({ dataType: () => "bytea" });
// ---------- Salary (physically separate from employee master for field-level restriction) ----------
exports.employeeSalaries = (0, pg_core_1.pgTable)("employee_salaries", {
    employeeId: (0, pg_core_1.uuid)("employee_id").primaryKey().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    baseMonthly: (0, pg_core_1.numeric)("base_monthly", { precision: 14, scale: 2 }).notNull(),
    currency: (0, pg_core_1.text)("currency").notNull().default("INR"),
    updatedAt: (0, pg_core_1.timestamp)("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [(0, pg_core_1.check)("base_positive", (0, drizzle_orm_1.sql) `${t.baseMonthly} > 0`)]);
exports.componentKindEnum = (0, pg_core_1.pgEnum)("component_kind", ["allowance", "deduction"]);
exports.componentCalcEnum = (0, pg_core_1.pgEnum)("component_calc", ["fixed", "percent_of_base"]);
exports.salaryComponents = (0, pg_core_1.pgTable)("salary_components", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    name: (0, pg_core_1.text)("name").notNull(),
    kind: (0, exports.componentKindEnum)("kind").notNull(),
    calc: (0, exports.componentCalcEnum)("calc").notNull(),
    value: (0, pg_core_1.numeric)("value", { precision: 14, scale: 4 }).notNull(),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [(0, pg_core_1.uniqueIndex)("salary_components_emp_name").on(t.employeeId, t.name), (0, pg_core_1.check)("value_nonneg", (0, drizzle_orm_1.sql) `${t.value} >= 0`)]);
// ---------- Shifts, holidays, attendance ----------
exports.shifts = (0, pg_core_1.pgTable)("shifts", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    name: (0, pg_core_1.text)("name").notNull().unique(),
    startTime: (0, pg_core_1.time)("start_time").notNull(),
    endTime: (0, pg_core_1.time)("end_time").notNull(),
    timezone: (0, pg_core_1.text)("timezone").notNull(),
    graceMinutes: (0, pg_core_1.integer)("grace_minutes").notNull().default(10),
});
exports.shiftAssignments = (0, pg_core_1.pgTable)("shift_assignments", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    shiftId: (0, pg_core_1.uuid)("shift_id").notNull().references(() => exports.shifts.id),
    effectiveFrom: (0, pg_core_1.date)("effective_from").notNull(),
}, (t) => [(0, pg_core_1.uniqueIndex)("shift_assign_emp_from").on(t.employeeId, t.effectiveFrom)]);
exports.holidays = (0, pg_core_1.pgTable)("holidays", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    date: (0, pg_core_1.date)("date").notNull().unique(),
    name: (0, pg_core_1.text)("name").notNull(),
});
exports.attendanceStatusEnum = (0, pg_core_1.pgEnum)("attendance_status", ["open", "closed", "auto_closed", "corrected"]);
exports.attendanceRecords = (0, pg_core_1.pgTable)("attendance_records", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    workDate: (0, pg_core_1.date)("work_date").notNull(),
    shiftId: (0, pg_core_1.uuid)("shift_id").references(() => exports.shifts.id),
    checkIn: (0, pg_core_1.timestamp)("check_in", { withTimezone: true }).notNull(),
    checkOut: (0, pg_core_1.timestamp)("check_out", { withTimezone: true }),
    workedMinutes: (0, pg_core_1.integer)("worked_minutes").notNull().default(0),
    lateMinutes: (0, pg_core_1.integer)("late_minutes").notNull().default(0),
    overtimeMinutes: (0, pg_core_1.integer)("overtime_minutes").notNull().default(0),
    isHoliday: (0, pg_core_1.boolean)("is_holiday").notNull().default(false),
    status: (0, exports.attendanceStatusEnum)("status").notNull().default("open"),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    (0, pg_core_1.uniqueIndex)("attendance_emp_date").on(t.employeeId, t.workDate),
    (0, pg_core_1.index)("attendance_date_idx").on(t.workDate),
    (0, pg_core_1.check)("attendance_out_after_in", (0, drizzle_orm_1.sql) `${t.checkOut} is null or ${t.checkOut} > ${t.checkIn}`),
]);
exports.decisionEnum = (0, pg_core_1.pgEnum)("decision_status", ["pending", "approved", "rejected"]);
exports.attendanceCorrections = (0, pg_core_1.pgTable)("attendance_corrections", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    workDate: (0, pg_core_1.date)("work_date").notNull(),
    requestedCheckIn: (0, pg_core_1.timestamp)("requested_check_in", { withTimezone: true }).notNull(),
    requestedCheckOut: (0, pg_core_1.timestamp)("requested_check_out", { withTimezone: true }).notNull(),
    reason: (0, pg_core_1.text)("reason").notNull(),
    status: (0, exports.decisionEnum)("status").notNull().default("pending"),
    decidedBy: (0, pg_core_1.uuid)("decided_by").references(() => schema_js_1.users.id),
    decidedAt: (0, pg_core_1.timestamp)("decided_at", { withTimezone: true }),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [(0, pg_core_1.check)("corr_out_after_in", (0, drizzle_orm_1.sql) `${t.requestedCheckOut} > ${t.requestedCheckIn}`)]);
// ---------- Leave ----------
exports.leaveTypes = (0, pg_core_1.pgTable)("leave_types", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    code: (0, pg_core_1.text)("code").notNull().unique(),
    name: (0, pg_core_1.text)("name").notNull(),
    paid: (0, pg_core_1.boolean)("paid").notNull().default(true),
    annualEntitlement: (0, pg_core_1.numeric)("annual_entitlement", { precision: 5, scale: 1 }).notNull(),
});
exports.leaveBalances = (0, pg_core_1.pgTable)("leave_balances", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    leaveTypeId: (0, pg_core_1.uuid)("leave_type_id").notNull().references(() => exports.leaveTypes.id),
    year: (0, pg_core_1.integer)("year").notNull(),
    entitled: (0, pg_core_1.numeric)("entitled", { precision: 5, scale: 1 }).notNull(),
    used: (0, pg_core_1.numeric)("used", { precision: 5, scale: 1 }).notNull().default("0"),
}, (t) => [(0, pg_core_1.uniqueIndex)("leave_bal_unique").on(t.employeeId, t.leaveTypeId, t.year), (0, pg_core_1.check)("used_nonneg", (0, drizzle_orm_1.sql) `${t.used} >= 0`), (0, pg_core_1.check)("used_within_entitlement", (0, drizzle_orm_1.sql) `${t.used} <= ${t.entitled}`)]);
exports.leaveStatusEnum = (0, pg_core_1.pgEnum)("leave_status", ["pending_manager", "pending_hr", "approved", "rejected", "cancelled"]);
exports.leaveRequests = (0, pg_core_1.pgTable)("leave_requests", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    leaveTypeId: (0, pg_core_1.uuid)("leave_type_id").notNull().references(() => exports.leaveTypes.id),
    startDate: (0, pg_core_1.date)("start_date").notNull(),
    endDate: (0, pg_core_1.date)("end_date").notNull(),
    days: (0, pg_core_1.numeric)("days", { precision: 5, scale: 1 }).notNull(),
    reason: (0, pg_core_1.text)("reason"),
    status: (0, exports.leaveStatusEnum)("status").notNull(),
    managerDecidedBy: (0, pg_core_1.uuid)("manager_decided_by").references(() => schema_js_1.users.id),
    finalDecidedBy: (0, pg_core_1.uuid)("final_decided_by").references(() => schema_js_1.users.id),
    decidedAt: (0, pg_core_1.timestamp)("decided_at", { withTimezone: true }),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [(0, pg_core_1.index)("leave_emp_idx").on(t.employeeId, t.startDate), (0, pg_core_1.check)("leave_dates", (0, drizzle_orm_1.sql) `${t.endDate} >= ${t.startDate}`), (0, pg_core_1.check)("leave_days_pos", (0, drizzle_orm_1.sql) `${t.days} > 0`)]);
// ---------- Payroll ----------
exports.runStatusEnum = (0, pg_core_1.pgEnum)("run_status", ["processing", "completed", "failed"]);
exports.payrollPeriods = (0, pg_core_1.pgTable)("payroll_periods", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    year: (0, pg_core_1.integer)("year").notNull(),
    month: (0, pg_core_1.smallint)("month").notNull(),
    workingDays: (0, pg_core_1.integer)("working_days").notNull(),
}, (t) => [(0, pg_core_1.uniqueIndex)("payroll_period_ym").on(t.year, t.month), (0, pg_core_1.check)("month_range", (0, drizzle_orm_1.sql) `${t.month} between 1 and 12`)]);
exports.payrollRuns = (0, pg_core_1.pgTable)("payroll_runs", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    periodId: (0, pg_core_1.uuid)("period_id").notNull().references(() => exports.payrollPeriods.id),
    status: (0, exports.runStatusEnum)("status").notNull().default("processing"),
    idempotencyKey: (0, pg_core_1.text)("idempotency_key").unique(),
    requestedBy: (0, pg_core_1.uuid)("requested_by").references(() => schema_js_1.users.id),
    employeeCount: (0, pg_core_1.integer)("employee_count").notNull().default(0),
    totalGross: (0, pg_core_1.numeric)("total_gross", { precision: 16, scale: 2 }).notNull().default("0"),
    totalDeductions: (0, pg_core_1.numeric)("total_deductions", { precision: 16, scale: 2 }).notNull().default("0"),
    totalNet: (0, pg_core_1.numeric)("total_net", { precision: 16, scale: 2 }).notNull().default("0"),
    error: (0, pg_core_1.text)("error"),
    claimToken: (0, pg_core_1.uuid)("claim_token"),
    inputsSnapshot: (0, pg_core_1.jsonb)("inputs_snapshot"),
    inputVersion: (0, pg_core_1.integer)("input_version").notNull().default(1),
    startedAt: (0, pg_core_1.timestamp)("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: (0, pg_core_1.timestamp)("completed_at", { withTimezone: true }),
}, (t) => [(0, pg_core_1.uniqueIndex)("payroll_run_period_unique").on(t.periodId)]);
exports.payslips = (0, pg_core_1.pgTable)("payslips", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    runId: (0, pg_core_1.uuid)("run_id").notNull().references(() => exports.payrollRuns.id),
    periodId: (0, pg_core_1.uuid)("period_id").notNull().references(() => exports.payrollPeriods.id),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id),
    gross: (0, pg_core_1.numeric)("gross", { precision: 14, scale: 2 }).notNull(),
    totalDeductions: (0, pg_core_1.numeric)("total_deductions", { precision: 14, scale: 2 }).notNull(),
    net: (0, pg_core_1.numeric)("net", { precision: 14, scale: 2 }).notNull(),
    breakdown: (0, pg_core_1.jsonb)("breakdown").notNull(),
    inputs: (0, pg_core_1.jsonb)("inputs").notNull(),
    calcHash: (0, pg_core_1.text)("calc_hash").notNull(),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [(0, pg_core_1.uniqueIndex)("payslip_run_emp").on(t.runId, t.employeeId), (0, pg_core_1.uniqueIndex)("payslip_period_emp").on(t.periodId, t.employeeId), (0, pg_core_1.check)("net_nonneg", (0, drizzle_orm_1.sql) `${t.net} >= 0`)]);
exports.payments = (0, pg_core_1.pgTable)("payments", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    payslipId: (0, pg_core_1.uuid)("payslip_id").notNull().unique().references(() => exports.payslips.id),
    amount: (0, pg_core_1.numeric)("amount", { precision: 14, scale: 2 }).notNull(),
    status: (0, pg_core_1.text)("status").notNull().default("queued"), // queued | exported (MOCK: no real payment is ever made)
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
});
exports.bankExports = (0, pg_core_1.pgTable)("bank_exports", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    runId: (0, pg_core_1.uuid)("run_id").notNull().unique().references(() => exports.payrollRuns.id),
    filename: (0, pg_core_1.text)("filename").notNull(),
    content: (0, pg_core_1.text)("content").notNull(),
    checksum: (0, pg_core_1.text)("checksum").notNull(),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
});
// ---------- Performance, documents, onboarding ----------
exports.reviewStatusEnum = (0, pg_core_1.pgEnum)("review_status", ["draft", "submitted", "acknowledged"]);
exports.performanceReviews = (0, pg_core_1.pgTable)("performance_reviews", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    reviewerId: (0, pg_core_1.uuid)("reviewer_id").notNull().references(() => schema_js_1.employees.id),
    period: (0, pg_core_1.text)("period").notNull(),
    rating: (0, pg_core_1.smallint)("rating").notNull(),
    comments: (0, pg_core_1.text)("comments").notNull(),
    status: (0, exports.reviewStatusEnum)("status").notNull().default("draft"),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [(0, pg_core_1.uniqueIndex)("review_emp_period").on(t.employeeId, t.period), (0, pg_core_1.check)("rating_range", (0, drizzle_orm_1.sql) `${t.rating} between 1 and 5`)]);
exports.docVisibilityEnum = (0, pg_core_1.pgEnum)("doc_visibility", ["employee", "hr_only"]);
exports.documents = (0, pg_core_1.pgTable)("documents", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    name: (0, pg_core_1.text)("name").notNull(),
    mime: (0, pg_core_1.text)("mime").notNull(),
    size: (0, pg_core_1.integer)("size").notNull(),
    content: bytea("content").notNull(),
    visibility: (0, exports.docVisibilityEnum)("visibility").notNull().default("employee"),
    uploadedBy: (0, pg_core_1.uuid)("uploaded_by").notNull().references(() => schema_js_1.users.id),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [(0, pg_core_1.index)("documents_emp_idx").on(t.employeeId), (0, pg_core_1.check)("doc_size", (0, drizzle_orm_1.sql) `${t.size} between 1 and 1048576`)]);
exports.onboardingTasks = (0, pg_core_1.pgTable)("onboarding_tasks", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    employeeId: (0, pg_core_1.uuid)("employee_id").notNull().references(() => schema_js_1.employees.id, { onDelete: "cascade" }),
    kind: (0, pg_core_1.text)("kind").notNull(), // onboarding | offboarding
    title: (0, pg_core_1.text)("title").notNull(),
    done: (0, pg_core_1.boolean)("done").notNull().default(false),
    completedAt: (0, pg_core_1.timestamp)("completed_at", { withTimezone: true }),
});
// ---------- Integrations (MOCK providers; see docs/INTEGRATIONS.md) ----------
exports.outbox = (0, pg_core_1.pgTable)("outbox", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    kind: (0, pg_core_1.text)("kind").notNull(), // email | calendar
    recipient: (0, pg_core_1.text)("recipient").notNull(),
    subject: (0, pg_core_1.text)("subject").notNull(),
    body: (0, pg_core_1.text)("body").notNull(),
    idempotencyKey: (0, pg_core_1.text)("idempotency_key").notNull().unique(),
    status: (0, pg_core_1.text)("status").notNull().default("pending"), // pending | sent | failed
    attempts: (0, pg_core_1.integer)("attempts").notNull().default(0),
    simulateFailures: (0, pg_core_1.integer)("simulate_failures").notNull().default(0),
    providerRef: (0, pg_core_1.text)("provider_ref"),
    deliveryStatus: (0, pg_core_1.text)("delivery_status"),
    lastError: (0, pg_core_1.text)("last_error"),
    claimedAt: (0, pg_core_1.timestamp)("claimed_at", { withTimezone: true }),
    claimToken: (0, pg_core_1.uuid)("claim_token"),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: (0, pg_core_1.timestamp)("sent_at", { withTimezone: true }),
}, (t) => [(0, pg_core_1.index)("outbox_status_idx").on(t.status)]);
exports.webhookEvents = (0, pg_core_1.pgTable)("webhook_events", {
    eventId: (0, pg_core_1.text)("event_id").primaryKey(),
    receivedAt: (0, pg_core_1.timestamp)("received_at", { withTimezone: true }).notNull().defaultNow(),
});
