"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HR_SECOND_APPROVAL_DAYS = void 0;
exports.nextStatus = nextStatus;
exports.afterManagerApproval = afterManagerApproval;
exports.leaveRouter = leaveRouter;
const express_1 = require("express");
const zod_1 = require("zod");
const errors_js_1 = require("../../errors.js");
const access_js_1 = require("../../lib/access.js");
const audit_js_1 = require("../../lib/audit.js");
const dates_js_1 = require("../../lib/dates.js");
const outbox_js_1 = require("../../lib/outbox.js");
const pagination_js_1 = require("../../lib/pagination.js");
const sql_js_1 = require("../../lib/sql.js");
const isoDate = zod_1.z.string().refine(dates_js_1.isIsoDate, "Expected a valid YYYY-MM-DD date");
/** Requests longer than this need a second (HR) approval: the approval chain. */
exports.HR_SECOND_APPROVAL_DAYS = 5;
function nextStatus(days, hasManager) {
    return hasManager ? "pending_manager" : "pending_hr";
}
function afterManagerApproval(days) {
    return days > exports.HR_SECOND_APPROVAL_DAYS ? "pending_hr" : "approved";
}
async function holidaySet(db, from, to) {
    const rows = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select date from holidays where date between ${from} and ${to}`);
    return new Set(rows.map((r) => r.date));
}
function leaveRouter(db, queue) {
    const r = (0, express_1.Router)();
    r.get("/leave/types", async (_req, res) => res.json({ data: await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select id, code, name, paid, annual_entitlement from leave_types order by name`) }));
    r.get("/leave/balances", async (req, res) => {
        const a = (0, access_js_1.me)(req);
        const { employeeId, year } = zod_1.z.object({ employeeId: zod_1.z.string().uuid().optional(), year: zod_1.z.coerce.number().int().min(2000).max(2100).default(new Date().getUTCFullYear()) }).parse(req.query);
        const target = employeeId ?? a.employeeId;
        if (!target)
            throw new errors_js_1.HttpError(403, "NO_EMPLOYEE_PROFILE", "Account has no employee profile");
        await (0, access_js_1.assertCanAccessEmployee)(db, req, target);
        res.json({ data: await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select t.code, t.name, t.paid, b.year, b.entitled, b.used, (b.entitled - b.used) as remaining from leave_balances b join leave_types t on t.id = b.leave_type_id where b.employee_id = ${target} and b.year = ${year} order by t.name`) });
    });
    r.post("/leave/requests", async (req, res) => {
        const empId = (0, access_js_1.myEmployeeId)(req);
        const b = zod_1.z.object({ leaveTypeId: zod_1.z.string().uuid(), startDate: isoDate, endDate: isoDate, reason: zod_1.z.string().trim().max(500).optional() }).parse(req.body);
        if (b.endDate < b.startDate)
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "endDate must be on or after startDate");
        if (b.startDate.slice(0, 4) !== b.endDate.slice(0, 4))
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "Requests cannot span calendar years; split them");
        if (b.startDate < new Date().toISOString().slice(0, 10))
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "Cannot request leave in the past (use an attendance correction)");
        const year = Number(b.startDate.slice(0, 4));
        const out = await db.transaction(async (tx) => {
            const emp = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select status, manager_id, full_name from employees where id = ${empId}`);
            if (!emp || (emp.status !== "active" && emp.status !== "onboarding"))
                throw new errors_js_1.HttpError(409, "NOT_ACTIVE", "Only current employees can request leave");
            const type = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select paid, code from leave_types where id = ${b.leaveTypeId}`);
            if (!type)
                throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "Unknown leave type");
            const days = (0, dates_js_1.workingDays)(b.startDate, b.endDate, await holidaySet(tx, b.startDate, b.endDate));
            if (days === 0)
                throw new errors_js_1.HttpError(400, "NO_WORKING_DAYS", "The selected range contains no working days");
            // Lazy annual provisioning: balances for the current year and up to two years ahead are created from the entitlement.
            if (year >= new Date().getUTCFullYear() && year <= new Date().getUTCFullYear() + 2)
                await tx.execute((0, sql_js_1.sql) `insert into leave_balances (employee_id, leave_type_id, year, entitled) select ${empId}, id, ${year}, annual_entitlement from leave_types where id = ${b.leaveTypeId} on conflict do nothing`);
            const bal = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select entitled, used from leave_balances where employee_id = ${empId} and leave_type_id = ${b.leaveTypeId} and year = ${year} for update`); // serialises concurrent reservations
            if (!bal)
                throw new errors_js_1.HttpError(409, "NO_BALANCE", "No leave balance for that type/year");
            // Pending requests also count against the balance so users cannot over-request in parallel.
            const [{ pending }] = await (0, sql_js_1.q)(tx, (0, sql_js_1.sql) `select coalesce(sum(days),0) as pending from leave_requests where employee_id = ${empId} and leave_type_id = ${b.leaveTypeId} and status in ('pending_manager','pending_hr') and extract(year from start_date) = ${year}`);
            if (Number(bal.used) + Number(pending) + days > Number(bal.entitled))
                throw new errors_js_1.HttpError(409, "INSUFFICIENT_BALANCE", "Insufficient leave balance");
            let row;
            try {
                row = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `insert into leave_requests (employee_id, leave_type_id, start_date, end_date, days, reason, status) values (${empId}, ${b.leaveTypeId}, ${b.startDate}, ${b.endDate}, ${days}, ${b.reason ?? null}, ${nextStatus(days, !!emp.managerId)}::leave_status) returning id, status, days, start_date, end_date`);
            }
            catch (e) {
                if ((0, sql_js_1.pgCode)(e) === "23P01")
                    throw new errors_js_1.HttpError(409, "LEAVE_OVERLAP", "Overlaps with an existing pending or approved leave");
                throw e;
            }
            if (emp.managerId) {
                const m = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select email from employees where id = ${emp.managerId}`);
                if (m)
                    await (0, outbox_js_1.addOutbox)(tx, { kind: "email", to: m.email, subject: `Leave request from ${emp.fullName}`, body: `${emp.fullName} requested ${days} day(s): ${b.startDate} to ${b.endDate}.`, key: `leave-requested:${row.id}` });
            }
            await (0, audit_js_1.audit)(tx, req, { action: "leave.request", resource: "leave_request", resourceId: row.id, metadata: { days } });
            return row;
        });
        await (0, outbox_js_1.enqueue)(queue, "outbox.sweep", {});
        res.status(201).json({ data: out });
    });
    r.get("/leave/requests", async (req, res) => {
        const a = (0, access_js_1.me)(req);
        const p = pagination_js_1.pageQuery.parse(req.query);
        const f = zod_1.z.object({ scope: zod_1.z.enum(["mine", "approvals", "all"]).default("mine"), status: zod_1.z.enum(["pending_manager", "pending_hr", "approved", "rejected", "cancelled"]).optional(), employeeId: zod_1.z.string().uuid().optional() }).parse(req.query);
        let scope = (0, sql_js_1.sql) `l.employee_id = ${a.employeeId}`;
        if (f.scope === "approvals") {
            if ((0, access_js_1.isHr)(a.role))
                scope = (0, sql_js_1.sql) `l.status in ('pending_manager','pending_hr')`;
            else if (a.role === "manager")
                scope = (0, sql_js_1.sql) `l.status = 'pending_manager' and e.manager_id = ${a.employeeId}`;
            else
                throw new errors_js_1.HttpError(403, "FORBIDDEN", "Insufficient role");
        }
        else if (f.scope === "all" || f.employeeId) {
            if ((0, access_js_1.isHr)(a.role))
                scope = (0, sql_js_1.sql) `(${f.employeeId ?? null}::uuid is null or l.employee_id = ${f.employeeId ?? null}::uuid)`;
            else if (a.role === "manager")
                scope = (0, sql_js_1.sql) `(e.manager_id = ${a.employeeId} or l.employee_id = ${a.employeeId}) and (${f.employeeId ?? null}::uuid is null or l.employee_id = ${f.employeeId ?? null}::uuid)`;
            else
                throw new errors_js_1.HttpError(403, "FORBIDDEN", "Insufficient role");
        }
        const where = (0, sql_js_1.sql) `${scope} and (${f.status ?? null}::text is null or l.status::text = ${f.status ?? null})`;
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from leave_requests l join employees e on e.id = l.employee_id where ${where}`);
        const data = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select l.id, l.employee_id, e.full_name as employee_name, t.name as leave_type, t.code as leave_code, l.start_date, l.end_date, l.days, l.reason, l.status, l.decided_at, l.created_at from leave_requests l join employees e on e.id = l.employee_id join leave_types t on t.id = l.leave_type_id where ${where} order by l.created_at desc limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`);
        res.json((0, pagination_js_1.paged)(data, total, p));
    });
    /**
     * Approve / reject. Concurrency design: the request row is locked FOR UPDATE and must still be in the
     * expected pending state; the balance row is locked FOR UPDATE before it is decremented, and a CHECK
     * (used <= entitled) is the last line of defence. A concurrent second decision sees a non-pending status → 409.
     */
    r.post("/leave/requests/:id/decision", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const a = (0, access_js_1.me)(req);
        if (a.role === "employee" || a.role === "payroll_specialist")
            throw new errors_js_1.HttpError(403, "FORBIDDEN", "Insufficient role");
        const { decision } = zod_1.z.object({ decision: zod_1.z.enum(["approve", "reject"]) }).parse(req.body);
        const result = await db.transaction(async (tx) => {
            const l = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select id, employee_id, leave_type_id, days, status, start_date from leave_requests where id = ${id} for update`);
            if (!l)
                throw new errors_js_1.HttpError(404, "NOT_FOUND", "Leave request not found");
            if (l.employeeId === a.employeeId)
                throw new errors_js_1.HttpError(403, "SELF_APPROVAL", "You cannot decide your own leave request");
            const manages = await (0, access_js_1.isDirectManagerOf)(tx, a.employeeId, l.employeeId);
            if (!(0, access_js_1.isHr)(a.role) && !manages)
                throw new errors_js_1.HttpError(404, "NOT_FOUND", "Leave request not found");
            if (l.status !== "pending_manager" && l.status !== "pending_hr")
                throw new errors_js_1.HttpError(409, "ALREADY_DECIDED", `Leave request is already ${l.status}`);
            if (l.status === "pending_hr" && !(0, access_js_1.isHr)(a.role))
                throw new errors_js_1.HttpError(403, "HR_APPROVAL_REQUIRED", "This request is awaiting HR approval");
            const days = Number(l.days);
            let to;
            if (decision === "reject")
                to = "rejected";
            else if (l.status === "pending_manager" && !(0, access_js_1.isHr)(a.role))
                to = afterManagerApproval(days);
            else
                to = "approved";
            if (to === "approved") {
                const year = Number(l.startDate.slice(0, 4));
                const bal = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select entitled, used from leave_balances where employee_id = ${l.employeeId} and leave_type_id = ${l.leaveTypeId} and year = ${year} for update`);
                if (!bal || Number(bal.used) + days > Number(bal.entitled))
                    throw new errors_js_1.HttpError(409, "INSUFFICIENT_BALANCE", "Insufficient leave balance at approval time");
                await tx.execute((0, sql_js_1.sql) `update leave_balances set used = used + ${days} where employee_id = ${l.employeeId} and leave_type_id = ${l.leaveTypeId} and year = ${year}`);
            }
            const col = l.status === "pending_manager" && !(0, access_js_1.isHr)(a.role) ? (0, sql_js_1.sql) `manager_decided_by` : (0, sql_js_1.sql) `final_decided_by`;
            await tx.execute((0, sql_js_1.sql) `update leave_requests set status = ${to}::leave_status, ${col} = ${a.userId}, decided_at = now() where id = ${id}`);
            const emp = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select email, full_name from employees where id = ${l.employeeId}`);
            if (to === "approved" || to === "rejected") {
                await (0, outbox_js_1.addOutbox)(tx, { kind: "email", to: emp.email, subject: `Leave ${to}`, body: `Your leave starting ${l.startDate} was ${to}.`, key: `leave-${to}:${id}` });
                if (to === "approved")
                    await (0, outbox_js_1.addOutbox)(tx, { kind: "calendar", to: emp.email, subject: "Leave (calendar block)", body: `Out of office from ${l.startDate} (${days} working day(s)).`, key: `leave-cal:${id}` });
            }
            await (0, audit_js_1.audit)(tx, req, { action: `leave.${decision}`, resource: "leave_request", resourceId: id, metadata: { to, employeeId: l.employeeId } });
            return { id, status: to };
        });
        await (0, outbox_js_1.enqueue)(queue, "outbox.sweep", {});
        res.json({ data: result });
    });
    // Cancel: owner only. Approved leave that has not started restores the balance atomically.
    r.post("/leave/requests/:id/cancel", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const a = (0, access_js_1.me)(req);
        const result = await db.transaction(async (tx) => {
            const l = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select employee_id, leave_type_id, days, status, start_date from leave_requests where id = ${id} for update`);
            if (!l || l.employeeId !== a.employeeId)
                throw new errors_js_1.HttpError(404, "NOT_FOUND", "Leave request not found");
            if (!["pending_manager", "pending_hr", "approved"].includes(l.status))
                throw new errors_js_1.HttpError(409, "NOT_CANCELLABLE", `Cannot cancel a ${l.status} request`);
            if (l.status === "approved") {
                if (l.startDate <= new Date().toISOString().slice(0, 10))
                    throw new errors_js_1.HttpError(409, "NOT_CANCELLABLE", "Leave that has started cannot be cancelled");
                await tx.execute((0, sql_js_1.sql) `update leave_balances set used = used - ${Number(l.days)} where employee_id = ${l.employeeId} and leave_type_id = ${l.leaveTypeId} and year = ${Number(l.startDate.slice(0, 4))}`);
            }
            await tx.execute((0, sql_js_1.sql) `update leave_requests set status = 'cancelled' where id = ${id}`);
            await (0, audit_js_1.audit)(tx, req, { action: "leave.cancel", resource: "leave_request", resourceId: id });
            return { id, status: "cancelled" };
        });
        res.json({ data: result });
    });
    return r;
}
