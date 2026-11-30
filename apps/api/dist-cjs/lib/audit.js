"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.audit = audit;
const sql_js_1 = require("./sql.js");
/** Append an audit row. Never put salary amounts or document contents in metadata. */
async function audit(ex, req, e) {
    await ex.execute((0, sql_js_1.sql) `insert into audit_logs (actor_user_id, action, resource, resource_id, request_id, metadata)
        values (${req.auth?.userId ?? null}, ${e.action}, ${e.resource}, ${e.resourceId ?? null}, ${req.id ?? null}, ${JSON.stringify(e.metadata ?? {})}::jsonb)`);
}
