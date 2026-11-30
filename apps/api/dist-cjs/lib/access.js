"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireUuid = exports.canSeeSalary = exports.isHr = exports.PAYROLL = exports.HR = void 0;
exports.me = me;
exports.myEmployeeId = myEmployeeId;
exports.isDirectManagerOf = isDirectManagerOf;
exports.assertCanAccessEmployee = assertCanAccessEmployee;
const errors_js_1 = require("../errors.js");
const sql_js_1 = require("./sql.js");
exports.HR = ["hr_officer", "administrator"];
exports.PAYROLL = ["payroll_specialist", "administrator"];
const isHr = (r) => exports.HR.includes(r);
exports.isHr = isHr;
const canSeeSalary = (r) => exports.PAYROLL.includes(r);
exports.canSeeSalary = canSeeSalary;
function me(req) {
    if (!req.auth)
        throw new errors_js_1.HttpError(401, "UNAUTHENTICATED", "Authentication required");
    return req.auth;
}
/** The caller's employee id (accounts without an employee profile get a clear error). */
function myEmployeeId(req) {
    const id = me(req).employeeId;
    if (!id)
        throw new errors_js_1.HttpError(403, "NO_EMPLOYEE_PROFILE", "Account has no employee profile");
    return id;
}
async function isDirectManagerOf(ex, managerEmployeeId, employeeId) {
    if (!managerEmployeeId)
        return false;
    const r = await (0, sql_js_1.q1)(ex, (0, sql_js_1.sql) `select 1 as ok from employees where id = ${employeeId} and manager_id = ${managerEmployeeId}`);
    return !!r;
}
/** Self, direct manager, or HR/admin. Throws 404 (not 403) for non-visible rows to avoid existence leaks. */
async function assertCanAccessEmployee(ex, req, employeeId) {
    const a = me(req);
    if ((0, exports.isHr)(a.role) || a.employeeId === employeeId)
        return;
    if (a.role === "manager" && (await isDirectManagerOf(ex, a.employeeId, employeeId)))
        return;
    throw new errors_js_1.HttpError(404, "NOT_FOUND", "Employee not found");
}
const requireUuid = (v, name = "id") => {
    if (typeof v !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))
        throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", `Invalid ${name}`);
    return v;
};
exports.requireUuid = requireUuid;
