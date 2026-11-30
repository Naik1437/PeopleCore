"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authRouter = authRouter;
const express_1 = require("express");
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const drizzle_orm_1 = require("drizzle-orm");
const zod_1 = require("zod");
const schema_js_1 = require("../../db/schema.js");
const auth_js_1 = require("../../middleware/auth.js");
const auth_service_js_1 = require("./auth.service.js");
const loginBody = zod_1.z.object({ email: zod_1.z.string().email().max(254), password: zod_1.z.string().min(1).max(200) });
const tokenBody = zod_1.z.object({ refreshToken: zod_1.z.string().min(20).max(200) });
function authRouter(db, cfg) {
    const svc = new auth_service_js_1.AuthService(db, cfg);
    const r = (0, express_1.Router)();
    const limiter = (0, express_rate_limit_1.default)({
        windowMs: 60_000,
        limit: cfg.NODE_ENV === "test" ? 1000 : cfg.LOGIN_RATE_LIMIT_PER_MIN,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: { code: "RATE_LIMITED", message: "Too many attempts, try later" } },
    });
    r.post("/login", limiter, async (req, res) => {
        const { email, password } = loginBody.parse(req.body);
        res.json(await svc.login(email, password));
    });
    r.post("/refresh", limiter, async (req, res) => {
        res.json(await svc.refresh(tokenBody.parse(req.body).refreshToken));
    });
    r.post("/logout", async (req, res) => {
        await svc.logout(tokenBody.parse(req.body).refreshToken);
        res.status(204).end();
    });
    r.get("/me", (0, auth_js_1.authenticate)(cfg.JWT_ACCESS_SECRET, db), async (req, res) => {
        const [u] = await db
            .select({ id: schema_js_1.users.id, email: schema_js_1.users.email, role: schema_js_1.users.role, employeeId: schema_js_1.users.employeeId, fullName: schema_js_1.employees.fullName })
            .from(schema_js_1.users)
            .leftJoin(schema_js_1.employees, (0, drizzle_orm_1.eq)(schema_js_1.employees.id, schema_js_1.users.employeeId))
            .where((0, drizzle_orm_1.eq)(schema_js_1.users.id, req.auth.userId));
        res.json({ data: u });
    });
    return r;
}
