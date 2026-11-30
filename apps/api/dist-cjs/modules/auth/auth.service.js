"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthService = void 0;
const node_crypto_1 = require("node:crypto");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const drizzle_orm_1 = require("drizzle-orm");
const schema_js_1 = require("../../db/schema.js");
const errors_js_1 = require("../../errors.js");
const auth_js_1 = require("../../middleware/auth.js");
const sha256 = (s) => (0, node_crypto_1.createHash)("sha256").update(s).digest("hex");
// Constant-time-ish defence against user enumeration via timing.
const DUMMY_HASH = bcryptjs_1.default.hashSync("not-a-real-password", 10);
class AuthService {
    db;
    cfg;
    constructor(db, cfg) {
        this.db = db;
        this.cfg = cfg;
    }
    async issue(user, familyId) {
        const refreshToken = (0, node_crypto_1.randomBytes)(48).toString("base64url");
        await this.db.insert(schema_js_1.refreshTokens).values({
            userId: user.id,
            familyId,
            tokenHash: sha256(refreshToken),
            expiresAt: new Date(Date.now() + this.cfg.REFRESH_TTL_SECONDS * 1000),
        });
        const accessToken = (0, auth_js_1.signAccessToken)(this.cfg.JWT_ACCESS_SECRET, this.cfg.ACCESS_TTL_SECONDS, {
            userId: user.id,
            role: user.role,
            employeeId: user.employeeId,
            sid: familyId,
        });
        return { accessToken, refreshToken, tokenType: "Bearer", expiresIn: this.cfg.ACCESS_TTL_SECONDS };
    }
    async login(email, password) {
        const [user] = await this.db.select().from(schema_js_1.users).where((0, drizzle_orm_1.eq)(schema_js_1.users.email, email.toLowerCase()));
        const ok = await bcryptjs_1.default.compare(password, user?.passwordHash ?? DUMMY_HASH);
        if (!user || !ok || !user.active)
            throw new errors_js_1.HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password");
        return this.issue(user, (0, node_crypto_1.randomUUID)());
    }
    /** Rotation with reuse detection: replaying a rotated token revokes the whole family. */
    async refresh(token) {
        const [row] = await this.db.select().from(schema_js_1.refreshTokens).where((0, drizzle_orm_1.eq)(schema_js_1.refreshTokens.tokenHash, sha256(token)));
        if (!row)
            throw new errors_js_1.HttpError(401, "INVALID_REFRESH", "Invalid refresh token");
        if (row.revokedAt || row.expiresAt < new Date()) {
            await this.revokeFamily(row.familyId);
            throw new errors_js_1.HttpError(401, "INVALID_REFRESH", "Refresh token expired or already used");
        }
        // Atomic claim: only one concurrent caller can revoke this row.
        const claimed = await this.db
            .update(schema_js_1.refreshTokens)
            .set({ revokedAt: new Date() })
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_js_1.refreshTokens.id, row.id), (0, drizzle_orm_1.isNull)(schema_js_1.refreshTokens.revokedAt)))
            .returning({ id: schema_js_1.refreshTokens.id });
        if (claimed.length === 0) {
            await this.revokeFamily(row.familyId);
            throw new errors_js_1.HttpError(401, "INVALID_REFRESH", "Refresh token expired or already used");
        }
        const [user] = await this.db.select().from(schema_js_1.users).where((0, drizzle_orm_1.eq)(schema_js_1.users.id, row.userId));
        if (!user || !user.active)
            throw new errors_js_1.HttpError(401, "INVALID_REFRESH", "Account disabled");
        return this.issue(user, row.familyId);
    }
    async logout(token) {
        const [row] = await this.db.select().from(schema_js_1.refreshTokens).where((0, drizzle_orm_1.eq)(schema_js_1.refreshTokens.tokenHash, sha256(token)));
        if (row)
            await this.revokeFamily(row.familyId);
    }
    async revokeFamily(familyId) {
        await this.db.update(schema_js_1.refreshTokens).set({ revokedAt: new Date() }).where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_js_1.refreshTokens.familyId, familyId), (0, drizzle_orm_1.isNull)(schema_js_1.refreshTokens.revokedAt)));
    }
}
exports.AuthService = AuthService;
