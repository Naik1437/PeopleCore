"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadConfig = loadConfig;
const zod_1 = require("zod");
const schema = zod_1.z.object({
    NODE_ENV: zod_1.z.enum(["development", "test", "production"]).default("development"),
    PORT: zod_1.z.coerce.number().int().default(4070),
    DATABASE_URL: zod_1.z.string().url(),
    REDIS_URL: zod_1.z.string().url(),
    JWT_ACCESS_SECRET: zod_1.z.string().min(32, "JWT_ACCESS_SECRET must be >= 32 chars"),
    ACCESS_TTL_SECONDS: zod_1.z.coerce.number().int().positive().default(900),
    REFRESH_TTL_SECONDS: zod_1.z.coerce.number().int().positive().default(60 * 60 * 24 * 7),
    CORS_ORIGINS: zod_1.z.string().default("http://localhost:3070"),
    PAYROLL_SERVICE_URL: zod_1.z.string().url().default("http://localhost:8071"),
    ANALYTICS_SERVICE_URL: zod_1.z.string().url().default("http://localhost:8070"),
    INTERNAL_SERVICE_TOKEN: zod_1.z.string().min(16, "INTERNAL_SERVICE_TOKEN must be >= 16 chars"),
    WEBHOOK_SECRET: zod_1.z.string().min(16, "WEBHOOK_SECRET must be >= 16 chars"),
    LOGIN_RATE_LIMIT_PER_MIN: zod_1.z.coerce.number().int().min(1).default(10),
    LOG_LEVEL: zod_1.z.string().default("info"),
});
function loadConfig(env = process.env) {
    // Hosted aliases: Vercel integrations own DATABASE_URL (Neon owner role) and PC_SHARED_REDIS_URL; the app uses its restricted role / shared Redis.
    const parsed = schema.safeParse({ ...env, DATABASE_URL: env.APP_DATABASE_URL ?? env.DATABASE_URL, REDIS_URL: env.REDIS_URL ?? env.PC_SHARED_REDIS_URL });
    if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
        throw new Error(`Invalid environment configuration: ${issues}`);
    }
    if (parsed.data.NODE_ENV === "production" && /change-me|dev-only/i.test(parsed.data.JWT_ACCESS_SECRET)) {
        throw new Error("Invalid environment configuration: placeholder JWT secret in production");
    }
    return parsed.data;
}
