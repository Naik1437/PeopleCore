import { pgTable, pgEnum, uuid, text, timestamp, boolean, date, jsonb, integer, index, numeric, time, smallint, uniqueIndex, check, customType } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { employees, users } from "./schema.js";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

// ---------- Salary (physically separate from employee master for field-level restriction) ----------
export const employeeSalaries = pgTable(
  "employee_salaries",
  {
    employeeId: uuid("employee_id").primaryKey().references(() => employees.id, { onDelete: "cascade" }),
    baseMonthly: numeric("base_monthly", { precision: 14, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("INR"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("base_positive", sql`${t.baseMonthly} > 0`)],
);

export const componentKindEnum = pgEnum("component_kind", ["allowance", "deduction"]);
export const componentCalcEnum = pgEnum("component_calc", ["fixed", "percent_of_base"]);
export const salaryComponents = pgTable(
  "salary_components",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: componentKindEnum("kind").notNull(),
    calc: componentCalcEnum("calc").notNull(),
    value: numeric("value", { precision: 14, scale: 4 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("salary_components_emp_name").on(t.employeeId, t.name), check("value_nonneg", sql`${t.value} >= 0`)],
);

// ---------- Shifts, holidays, attendance ----------
export const shifts = pgTable("shifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  startTime: time("start_time").notNull(),
  endTime: time("end_time").notNull(),
  timezone: text("timezone").notNull(),
  graceMinutes: integer("grace_minutes").notNull().default(10),
});
export const shiftAssignments = pgTable(
  "shift_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    shiftId: uuid("shift_id").notNull().references(() => shifts.id),
    effectiveFrom: date("effective_from").notNull(),
  },
  (t) => [uniqueIndex("shift_assign_emp_from").on(t.employeeId, t.effectiveFrom)],
);
export const holidays = pgTable("holidays", {
  id: uuid("id").primaryKey().defaultRandom(),
  date: date("date").notNull().unique(),
  name: text("name").notNull(),
});

export const attendanceStatusEnum = pgEnum("attendance_status", ["open", "closed", "auto_closed", "corrected"]);
export const attendanceRecords = pgTable(
  "attendance_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    workDate: date("work_date").notNull(),
    shiftId: uuid("shift_id").references(() => shifts.id),
    checkIn: timestamp("check_in", { withTimezone: true }).notNull(),
    checkOut: timestamp("check_out", { withTimezone: true }),
    workedMinutes: integer("worked_minutes").notNull().default(0),
    lateMinutes: integer("late_minutes").notNull().default(0),
    overtimeMinutes: integer("overtime_minutes").notNull().default(0),
    isHoliday: boolean("is_holiday").notNull().default(false),
    status: attendanceStatusEnum("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attendance_emp_date").on(t.employeeId, t.workDate),
    index("attendance_date_idx").on(t.workDate),
    check("attendance_out_after_in", sql`${t.checkOut} is null or ${t.checkOut} > ${t.checkIn}`),
  ],
);

export const decisionEnum = pgEnum("decision_status", ["pending", "approved", "rejected"]);
export const attendanceCorrections = pgTable(
  "attendance_corrections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    workDate: date("work_date").notNull(),
    requestedCheckIn: timestamp("requested_check_in", { withTimezone: true }).notNull(),
    requestedCheckOut: timestamp("requested_check_out", { withTimezone: true }).notNull(),
    reason: text("reason").notNull(),
    status: decisionEnum("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("corr_out_after_in", sql`${t.requestedCheckOut} > ${t.requestedCheckIn}`)],
);

// ---------- Leave ----------
export const leaveTypes = pgTable("leave_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  paid: boolean("paid").notNull().default(true),
  annualEntitlement: numeric("annual_entitlement", { precision: 5, scale: 1 }).notNull(),
});
export const leaveBalances = pgTable(
  "leave_balances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    leaveTypeId: uuid("leave_type_id").notNull().references(() => leaveTypes.id),
    year: integer("year").notNull(),
    entitled: numeric("entitled", { precision: 5, scale: 1 }).notNull(),
    used: numeric("used", { precision: 5, scale: 1 }).notNull().default("0"),
  },
  (t) => [uniqueIndex("leave_bal_unique").on(t.employeeId, t.leaveTypeId, t.year), check("used_nonneg", sql`${t.used} >= 0`), check("used_within_entitlement", sql`${t.used} <= ${t.entitled}`)],
);
export const leaveStatusEnum = pgEnum("leave_status", ["pending_manager", "pending_hr", "approved", "rejected", "cancelled"]);
export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    leaveTypeId: uuid("leave_type_id").notNull().references(() => leaveTypes.id),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    days: numeric("days", { precision: 5, scale: 1 }).notNull(),
    reason: text("reason"),
    status: leaveStatusEnum("status").notNull(),
    managerDecidedBy: uuid("manager_decided_by").references(() => users.id),
    finalDecidedBy: uuid("final_decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("leave_emp_idx").on(t.employeeId, t.startDate), check("leave_dates", sql`${t.endDate} >= ${t.startDate}`), check("leave_days_pos", sql`${t.days} > 0`)],
);

// ---------- Payroll ----------
export const runStatusEnum = pgEnum("run_status", ["processing", "completed", "failed"]);
export const payrollPeriods = pgTable(
  "payroll_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    year: integer("year").notNull(),
    month: smallint("month").notNull(),
    workingDays: integer("working_days").notNull(),
  },
  (t) => [uniqueIndex("payroll_period_ym").on(t.year, t.month), check("month_range", sql`${t.month} between 1 and 12`)],
);
export const payrollRuns = pgTable(
  "payroll_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    periodId: uuid("period_id").notNull().references(() => payrollPeriods.id),
    status: runStatusEnum("status").notNull().default("processing"),
    idempotencyKey: text("idempotency_key").unique(),
    requestedBy: uuid("requested_by").references(() => users.id),
    employeeCount: integer("employee_count").notNull().default(0),
    totalGross: numeric("total_gross", { precision: 16, scale: 2 }).notNull().default("0"),
    totalDeductions: numeric("total_deductions", { precision: 16, scale: 2 }).notNull().default("0"),
    totalNet: numeric("total_net", { precision: 16, scale: 2 }).notNull().default("0"),
    error: text("error"),
    claimToken: uuid("claim_token"),
    inputsSnapshot: jsonb("inputs_snapshot"),
    inputVersion: integer("input_version").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("payroll_run_period_unique").on(t.periodId)],
);
export const payslips = pgTable(
  "payslips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id").notNull().references(() => payrollRuns.id),
    periodId: uuid("period_id").notNull().references(() => payrollPeriods.id),
    employeeId: uuid("employee_id").notNull().references(() => employees.id),
    gross: numeric("gross", { precision: 14, scale: 2 }).notNull(),
    totalDeductions: numeric("total_deductions", { precision: 14, scale: 2 }).notNull(),
    net: numeric("net", { precision: 14, scale: 2 }).notNull(),
    breakdown: jsonb("breakdown").notNull(),
    inputs: jsonb("inputs").notNull(),
    calcHash: text("calc_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("payslip_run_emp").on(t.runId, t.employeeId), uniqueIndex("payslip_period_emp").on(t.periodId, t.employeeId), check("net_nonneg", sql`${t.net} >= 0`)],
);
export const payments = pgTable("payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  payslipId: uuid("payslip_id").notNull().unique().references(() => payslips.id),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  status: text("status").notNull().default("queued"), // queued | exported (MOCK: no real payment is ever made)
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const bankExports = pgTable("bank_exports", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().unique().references(() => payrollRuns.id),
  filename: text("filename").notNull(),
  content: text("content").notNull(),
  checksum: text("checksum").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Performance, documents, onboarding ----------
export const reviewStatusEnum = pgEnum("review_status", ["draft", "submitted", "acknowledged"]);
export const performanceReviews = pgTable(
  "performance_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    reviewerId: uuid("reviewer_id").notNull().references(() => employees.id),
    period: text("period").notNull(),
    rating: smallint("rating").notNull(),
    comments: text("comments").notNull(),
    status: reviewStatusEnum("status").notNull().default("draft"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("review_emp_period").on(t.employeeId, t.period), check("rating_range", sql`${t.rating} between 1 and 5`)],
);
export const docVisibilityEnum = pgEnum("doc_visibility", ["employee", "hr_only"]);
export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    content: bytea("content").notNull(),
    visibility: docVisibilityEnum("visibility").notNull().default("employee"),
    uploadedBy: uuid("uploaded_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("documents_emp_idx").on(t.employeeId), check("doc_size", sql`${t.size} between 1 and 1048576`)],
);
export const onboardingTasks = pgTable("onboarding_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // onboarding | offboarding
  title: text("title").notNull(),
  done: boolean("done").notNull().default(false),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

// ---------- Integrations (MOCK providers; see docs/INTEGRATIONS.md) ----------
export const outbox = pgTable(
  "outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(), // email | calendar
    recipient: text("recipient").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    status: text("status").notNull().default("pending"), // pending | sent | failed
    attempts: integer("attempts").notNull().default(0),
    simulateFailures: integer("simulate_failures").notNull().default(0),
    providerRef: text("provider_ref"),
    deliveryStatus: text("delivery_status"),
    lastError: text("last_error"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    claimToken: uuid("claim_token"),
    payload: jsonb("payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("outbox_status_idx").on(t.status)],
);
export const webhookEvents = pgTable("webhook_events", {
  eventId: text("event_id").primaryKey(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});
