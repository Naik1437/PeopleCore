import type { Request } from "express";
import type { Exec } from "../db/client.js";
import { HttpError } from "../errors.js";
import { q1, sql } from "./sql.js";
import type { Role } from "../types.js";

export const HR: Role[] = ["hr_officer", "administrator"];
export const PAYROLL: Role[] = ["payroll_specialist", "administrator"];
export const isHr = (r: Role) => HR.includes(r);
export const canSeeSalary = (r: Role) => PAYROLL.includes(r);

export function me(req: Request) {
  if (!req.auth) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  return req.auth;
}
/** The caller's employee id (accounts without an employee profile get a clear error). */
export function myEmployeeId(req: Request): string {
  const id = me(req).employeeId;
  if (!id) throw new HttpError(403, "NO_EMPLOYEE_PROFILE", "Account has no employee profile");
  return id;
}

export async function isDirectManagerOf(ex: Exec, managerEmployeeId: string | null, employeeId: string): Promise<boolean> {
  if (!managerEmployeeId) return false;
  const r = await q1(ex, sql`select 1 as ok from employees where id = ${employeeId} and manager_id = ${managerEmployeeId}`);
  return !!r;
}

/** Self, direct manager, or HR/admin. Throws 404 (not 403) for non-visible rows to avoid existence leaks. */
export async function assertCanAccessEmployee(ex: Exec, req: Request, employeeId: string): Promise<void> {
  const a = me(req);
  if (isHr(a.role) || a.employeeId === employeeId) return;
  if (a.role === "manager" && (await isDirectManagerOf(ex, a.employeeId, employeeId))) return;
  throw new HttpError(404, "NOT_FOUND", "Employee not found");
}

export const requireUuid = (v: unknown, name = "id"): string => {
  if (typeof v !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw new HttpError(400, "VALIDATION_ERROR", `Invalid ${name}`);
  return v;
};
