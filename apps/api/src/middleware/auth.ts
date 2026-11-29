import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { HttpError } from "../errors.js";
import type { Role } from "../types.js";

export function signAccessToken(secret: string, ttl: number, p: { userId: string; role: Role; employeeId: string | null }) {
  return jwt.sign({ role: p.role, eid: p.employeeId }, secret, { subject: p.userId, expiresIn: ttl, algorithm: "HS256", issuer: "peoplecore" });
}

export const authenticate = (secret: string): RequestHandler => (req, _res, next) => {
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) return next(new HttpError(401, "UNAUTHENTICATED", "Missing bearer token"));
  try {
    const p = jwt.verify(header.slice(7), secret, { algorithms: ["HS256"], issuer: "peoplecore" }) as jwt.JwtPayload;
    req.auth = { userId: String(p.sub), role: p.role as Role, employeeId: (p.eid as string | null) ?? null };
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
