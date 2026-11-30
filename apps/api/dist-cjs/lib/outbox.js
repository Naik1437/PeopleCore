"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.addOutbox = addOutbox;
exports.enqueue = enqueue;
const sql_js_1 = require("./sql.js");
/** Transactional outbox: insert inside the business transaction; enqueue after commit (sweep job covers lost enqueues). */
async function addOutbox(ex, m) {
    return (0, sql_js_1.q1)(ex, (0, sql_js_1.sql) `insert into outbox (kind, recipient, subject, body, idempotency_key, simulate_failures)
        values (${m.kind}, ${m.to}, ${m.subject}, ${m.body}, ${m.key}, ${m.simulateFailures ?? 0})
        on conflict (idempotency_key) do nothing returning id`);
}
async function enqueue(queue, name, data, jobId) {
    if (!queue)
        return;
    try {
        // jobId makes enqueue idempotent in BullMQ as well
        await queue.add(name, data, jobId ? { jobId } : undefined);
    }
    catch {
        /* outbox sweep recovers undelivered rows; never fail the business request on enqueue */
    }
}
