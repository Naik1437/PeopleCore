import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { HttpError } from "../errors.js";
import type { Role } from "../types.js";
import type { Db } from "../db/client.js";
import { q1, sql } from "../lib/sql.js";

export function signAccessToken(secret: string, ttl: number, p: { userId: string; role: Role; employeeId: string | null; sid: string }) {
  return jwt.sign({ role: p.role, eid: p.employeeId, sid: p.sid }, secret, { subject: p.userId, expiresIn: ttl, algorithm: "HS256", issuer: "peoplecore" });
}

export const authenticate = (secret: string, db: Db): RequestHandler => async (req, _res, next) => {
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) return next(new HttpError(401, "UNAUTHENTICATED", "Missing bearer token"));
  try {
    const p = jwt.verify(header.slice(7), secret, { algorithms: ["HS256"], issuer: "peoplecore" }) as jwt.JwtPayload;
    // Revocation: a disabled/terminated account or a changed role invalidates already-issued access tokens immediately.
    const u = await q1<{ active: boolean; role: Role; employeeId: string | null; live: boolean }>(db, sql`select active, role, employee_id, exists (select 1 from refresh_tokens t where t.family_id = ${String(p.sid)}::uuid and t.revoked_at is null and t.expires_at > now()) as live from users where id = ${String(p.sub)}`);
    // `live`: logout (or reuse detection / termination) revokes the session's refresh family, which kills its access tokens immediately.
    if (!u || !u.active || u.role !== p.role || !u.live) return next(new HttpError(401, "INVALID_TOKEN", "Invalid or expired token"));
    req.auth = { userId: String(p.sub), role: u.role, employeeId: u.employeeId };
    next();
  } catch {
    next(new HttpError(401, "INVALID_TOKEN", "Invalid or expired token"));
  }
};

/** Role-based gate (coarse). Resource-level checks use canAccessEmployee. */
export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) => {
  if (!req.auth) return next(new HttpError(401, "UNAUTHENTICATED", "Authentication required"));
  if (!roles.includes(req.auth.role)) return next(new HttpError(403, "FORBIDDEN", "Insufficient role"));
  next();
};

/** Resource-level rule: self, the employee's manager, or HR/admin. Pure for easy testing. */
export function canAccessEmployee(
  auth: { role: Role; employeeId: string | null },
  target: { id: string; managerId: string | null },
): boolean {
  if (auth.role === "administrator" || auth.role === "hr_officer") return true;
  if (auth.employeeId && auth.employeeId === target.id) return true;
  if (auth.role === "manager" && auth.employeeId && target.managerId === auth.employeeId) return true;
  return false;
}
