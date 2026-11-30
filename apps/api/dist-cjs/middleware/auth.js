"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireRole = exports.authenticate = void 0;
exports.signAccessToken = signAccessToken;
exports.canAccessEmployee = canAccessEmployee;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const errors_js_1 = require("../errors.js");
const sql_js_1 = require("../lib/sql.js");
function signAccessToken(secret, ttl, p) {
    return jsonwebtoken_1.default.sign({ role: p.role, eid: p.employeeId, sid: p.sid }, secret, { subject: p.userId, expiresIn: ttl, algorithm: "HS256", issuer: "peoplecore" });
}
const authenticate = (secret, db) => async (req, _res, next) => {
    const header = req.header("authorization");
    if (!header?.startsWith("Bearer "))
        return next(new errors_js_1.HttpError(401, "UNAUTHENTICATED", "Missing bearer token"));
    try {
        const p = jsonwebtoken_1.default.verify(header.slice(7), secret, { algorithms: ["HS256"], issuer: "peoplecore" });
        // Revocation: a disabled/terminated account or a changed role invalidates already-issued access tokens immediately.
        const u = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select active, role, employee_id, exists (select 1 from refresh_tokens t where t.family_id = ${String(p.sid)}::uuid and t.revoked_at is null and t.expires_at > now()) as live from users where id = ${String(p.sub)}`);
        // `live`: logout (or reuse detection / termination) revokes the session's refresh family, which kills its access tokens immediately.
        if (!u || !u.active || u.role !== p.role || !u.live)
            return next(new errors_js_1.HttpError(401, "INVALID_TOKEN", "Invalid or expired token"));
        req.auth = { userId: String(p.sub), role: u.role, employeeId: u.employeeId };
        next();
    }
    catch {
        next(new errors_js_1.HttpError(401, "INVALID_TOKEN", "Invalid or expired token"));
    }
};
exports.authenticate = authenticate;
/** Role-based gate (coarse). Resource-level checks use canAccessEmployee. */
const requireRole = (...roles) => (req, _res, next) => {
    if (!req.auth)
        return next(new errors_js_1.HttpError(401, "UNAUTHENTICATED", "Authentication required"));
    if (!roles.includes(req.auth.role))
        return next(new errors_js_1.HttpError(403, "FORBIDDEN", "Insufficient role"));
    next();
};
exports.requireRole = requireRole;
/** Resource-level rule: self, the employee's manager, or HR/admin. Pure for easy testing. */
function canAccessEmployee(auth, target) {
    if (auth.role === "administrator" || auth.role === "hr_officer")
        return true;
    if (auth.employeeId && auth.employeeId === target.id)
        return true;
    if (auth.role === "manager" && auth.employeeId && target.managerId === auth.employeeId)
        return true;
    return false;
}
