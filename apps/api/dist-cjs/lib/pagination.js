"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.paged = exports.offset = exports.pageQuery = void 0;
const zod_1 = require("zod");
exports.pageQuery = zod_1.z.object({
    page: zod_1.z.coerce.number().int().min(1).default(1),
    pageSize: zod_1.z.coerce.number().int().min(1).max(100).default(20),
});
const offset = (p) => (p.page - 1) * p.pageSize;
exports.offset = offset;
const paged = (data, total, p) => ({ data, meta: { page: p.page, pageSize: p.pageSize, total, totalPages: Math.max(1, Math.ceil(total / p.pageSize)) } });
exports.paged = paged;
