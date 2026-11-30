"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pgCode = exports.isUniqueViolation = exports.sql = void 0;
exports.q = q;
exports.q1 = q1;
const drizzle_orm_1 = require("drizzle-orm");
Object.defineProperty(exports, "sql", { enumerable: true, get: function () { return drizzle_orm_1.sql; } });
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
/** Run a parameterised query and return rows with camelCased keys. */
async function q(ex, query) {
    const res = await ex.execute(query);
    return res.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [camel(k), v])));
}
async function q1(ex, query) {
    return (await q(ex, query))[0];
}
const isUniqueViolation = (e, constraint) => {
    const err = e;
    const c = err?.cause ?? err;
    return c?.code === "23505" && (!constraint || c.constraint === constraint);
};
exports.isUniqueViolation = isUniqueViolation;
const pgCode = (e) => {
    const err = e;
    return err?.cause?.code ?? err?.code;
};
exports.pgCode = pgCode;
