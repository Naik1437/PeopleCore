import { pgTable, pgEnum, uuid, text, timestamp, boolean, date, jsonb, integer, index } from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["employee", "manager", "hr_officer", "payroll_specialist", "administrator"]);
export const employeeStatusEnum = pgEnum("employee_status", ["onboarding", "active", "offboarding", "terminated"]);

export const departments = pgTable("departments", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    fullName: text("full_name").notNull(),
    email: text("email").notNull().unique(),
    departmentId: uuid("department_id").references(() => departments.id),
    managerId: uuid("manager_id"),
    status: employeeStatusEnum("status").notNull().default("onboarding"),
    hireDate: date("hire_date").notNull(),
    jobTitle: text("job_title").notNull().default("Employee"),
    terminatedAt: date("terminated_at"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("employees_manager_idx").on(t.managerId), index("employees_department_idx").on(t.departmentId)],
);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: roleEnum("role").notNull(),
  employeeId: uuid("employee_id").references(() => employees.id),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    familyId: uuid("family_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("refresh_tokens_family_idx").on(t.familyId)],
);

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorUserId: uuid("actor_user_id"),
  action: text("action").notNull(),
  resource: text("resource").notNull(),
  resourceId: text("resource_id"),
  requestId: text("request_id"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const jobFailures = pgTable("job_failures", {
  id: uuid("id").primaryKey().defaultRandom(),
  queue: text("queue").notNull(),
  jobId: text("job_id").notNull(),
  attempts: integer("attempts").notNull(),
  error: text("error").notNull(),
  payload: jsonb("payload"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  retryRequestedAt: timestamp("retry_requested_at", { withTimezone: true }),
  retryEnqueuedAt: timestamp("retry_enqueued_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
