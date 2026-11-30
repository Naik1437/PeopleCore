"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApp = createApp;
const node_crypto_1 = require("node:crypto");
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const pino_http_1 = require("pino-http");
const swagger_ui_express_1 = __importDefault(require("swagger-ui-express"));
const logger_js_1 = require("./logger.js");
const errors_js_1 = require("./errors.js");
const auth_routes_js_1 = require("./modules/auth/auth.routes.js");
const health_routes_js_1 = require("./modules/health/health.routes.js");
const apiSpec_js_1 = require("./apiSpec.js");
const auth_js_1 = require("./middleware/auth.js");
const employees_routes_js_1 = require("./modules/employees/employees.routes.js");
const attendance_routes_js_1 = require("./modules/attendance/attendance.routes.js");
const leave_routes_js_1 = require("./modules/leave/leave.routes.js");
const payroll_routes_js_1 = require("./modules/payroll/payroll.routes.js");
const people_routes_js_1 = require("./modules/people/people.routes.js");
const admin_routes_js_1 = require("./modules/admin/admin.routes.js");
const analytics_routes_js_1 = require("./modules/analytics/analytics.routes.js");
const metrics_js_1 = require("./metrics.js");
function createApp({ cfg, db, pool, redis, queue = null }) {
    const openapi = (0, apiSpec_js_1.buildOpenApi)();
    const app = (0, express_1.default)();
    app.disable("x-powered-by");
    app.set("trust proxy", 1);
    app.use((req, res, next) => {
        const inbound = req.header("x-request-id");
        req.id = inbound && /^[\w-]{8,64}$/.test(inbound) ? inbound : (0, node_crypto_1.randomUUID)();
        res.setHeader("x-request-id", req.id);
        next();
    });
    app.use((0, pino_http_1.pinoHttp)({
        logger: logger_js_1.logger,
        genReqId: (req) => req.id,
        autoLogging: { ignore: (req) => req.url?.startsWith("/health") ?? false },
        serializers: { req: (r) => ({ id: r.id, method: r.method, url: r.url?.split("?")[0] }) },
    }));
    app.use((req, res, next) => {
        const start = process.hrtime.bigint();
        res.on("finish", () => {
            const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : "unmatched";
            (0, metrics_js_1.recordRequest)(req.method, route, res.statusCode, Number(process.hrtime.bigint() - start) / 1e9);
        });
        next();
    });
    app.use((0, helmet_1.default)({ contentSecurityPolicy: false }));
    app.use((0, cors_1.default)({ origin: cfg.CORS_ORIGINS.split(","), credentials: false }));
    app.use(express_1.default.json({ limit: "1.5mb", verify: (req, _res, buf) => { req.rawBody = buf.toString("utf8"); } }));
    app.use((0, health_routes_js_1.healthRouter)(pool, redis));
    app.get("/metrics", (_req, res) => res.type("text/plain; version=0.0.4").send((0, metrics_js_1.renderMetrics)()));
    app.use("/docs", swagger_ui_express_1.default.serve, swagger_ui_express_1.default.setup(openapi));
    app.get("/openapi.json", (_req, res) => res.json(openapi));
    const v1 = express_1.default.Router();
    v1.use("/auth", (0, auth_routes_js_1.authRouter)(db, cfg));
    v1.use((0, admin_routes_js_1.webhookRouter)(db, cfg)); // HMAC-authenticated, no bearer token
    v1.use((0, auth_js_1.authenticate)(cfg.JWT_ACCESS_SECRET, db)); // everything below requires a valid access token
    v1.use((0, employees_routes_js_1.employeesRouter)(db));
    v1.use((0, attendance_routes_js_1.attendanceRouter)(db));
    v1.use((0, leave_routes_js_1.leaveRouter)(db, queue));
    v1.use((0, payroll_routes_js_1.payrollRouter)(db, cfg, queue));
    v1.use((0, people_routes_js_1.performanceRouter)(db));
    v1.use((0, people_routes_js_1.documentsRouter)(db));
    v1.use((0, admin_routes_js_1.adminRouter)(db, cfg, queue));
    v1.use((0, analytics_routes_js_1.analyticsRouter)(cfg));
    app.use("/api/v1", v1);
    app.use(errors_js_1.notFound);
    app.use(errors_js_1.errorHandler);
    return app;
}
