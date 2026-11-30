"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.jobFailures = exports.auditLogs = exports.refreshTokens = exports.users = exports.employees = exports.departments = exports.employeeStatusEnum = exports.roleEnum = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
exports.roleEnum = (0, pg_core_1.pgEnum)("role", ["employee", "manager", "hr_officer", "payroll_specialist", "administrator"]);
exports.employeeStatusEnum = (0, pg_core_1.pgEnum)("employee_status", ["onboarding", "active", "offboarding", "terminated"]);
exports.departments = (0, pg_core_1.pgTable)("departments", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    name: (0, pg_core_1.text)("name").notNull().unique(),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
});
exports.employees = (0, pg_core_1.pgTable)("employees", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    code: (0, pg_core_1.text)("code").notNull().unique(),
    fullName: (0, pg_core_1.text)("full_name").notNull(),
    email: (0, pg_core_1.text)("email").notNull().unique(),
    departmentId: (0, pg_core_1.uuid)("department_id").references(() => exports.departments.id),
    managerId: (0, pg_core_1.uuid)("manager_id"),
    status: (0, exports.employeeStatusEnum)("status").notNull().default("onboarding"),
    hireDate: (0, pg_core_1.date)("hire_date").notNull(),
    jobTitle: (0, pg_core_1.text)("job_title").notNull().default("Employee"),
    terminatedAt: (0, pg_core_1.date)("terminated_at"),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [(0, pg_core_1.index)("employees_manager_idx").on(t.managerId), (0, pg_core_1.index)("employees_department_idx").on(t.departmentId)]);
exports.users = (0, pg_core_1.pgTable)("users", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    email: (0, pg_core_1.text)("email").notNull().unique(),
    passwordHash: (0, pg_core_1.text)("password_hash").notNull(),
    role: (0, exports.roleEnum)("role").notNull(),
    employeeId: (0, pg_core_1.uuid)("employee_id").references(() => exports.employees.id),
    active: (0, pg_core_1.boolean)("active").notNull().default(true),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
});
exports.refreshTokens = (0, pg_core_1.pgTable)("refresh_tokens", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    userId: (0, pg_core_1.uuid)("user_id").notNull().references(() => exports.users.id, { onDelete: "cascade" }),
    familyId: (0, pg_core_1.uuid)("family_id").notNull(),
    tokenHash: (0, pg_core_1.text)("token_hash").notNull().unique(),
    expiresAt: (0, pg_core_1.timestamp)("expires_at", { withTimezone: true }).notNull(),
    revokedAt: (0, pg_core_1.timestamp)("revoked_at", { withTimezone: true }),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [(0, pg_core_1.index)("refresh_tokens_family_idx").on(t.familyId)]);
exports.auditLogs = (0, pg_core_1.pgTable)("audit_logs", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    actorUserId: (0, pg_core_1.uuid)("actor_user_id"),
    action: (0, pg_core_1.text)("action").notNull(),
    resource: (0, pg_core_1.text)("resource").notNull(),
    resourceId: (0, pg_core_1.text)("resource_id"),
    requestId: (0, pg_core_1.text)("request_id"),
    metadata: (0, pg_core_1.jsonb)("metadata"),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
});
exports.jobFailures = (0, pg_core_1.pgTable)("job_failures", {
    id: (0, pg_core_1.uuid)("id").primaryKey().defaultRandom(),
    queue: (0, pg_core_1.text)("queue").notNull(),
    jobId: (0, pg_core_1.text)("job_id").notNull(),
    attempts: (0, pg_core_1.integer)("attempts").notNull(),
    error: (0, pg_core_1.text)("error").notNull(),
    payload: (0, pg_core_1.jsonb)("payload"),
    resolvedAt: (0, pg_core_1.timestamp)("resolved_at", { withTimezone: true }),
    retryRequestedAt: (0, pg_core_1.timestamp)("retry_requested_at", { withTimezone: true }),
    retryEnqueuedAt: (0, pg_core_1.timestamp)("retry_enqueued_at", { withTimezone: true }),
    createdAt: (0, pg_core_1.timestamp)("created_at", { withTimezone: true }).notNull().defaultNow(),
});
