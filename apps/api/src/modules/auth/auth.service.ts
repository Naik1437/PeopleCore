import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { refreshTokens, users } from "../../db/schema.js";
import { HttpError } from "../../errors.js";
import { signAccessToken } from "../../middleware/auth.js";
import type { Config } from "../../config.js";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
// Constant-time-ish defence against user enumeration via timing.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

export class AuthService {
  constructor(
    private db: Db,
    private cfg: Config,
  ) {}

  private async issue(user: typeof users.$inferSelect, familyId: string) {
    const refreshToken = randomBytes(48).toString("base64url");
    await this.db.insert(refreshTokens).values({
      userId: user.id,
      familyId,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + this.cfg.REFRESH_TTL_SECONDS * 1000),
    });
    const accessToken = signAccessToken(this.cfg.JWT_ACCESS_SECRET, this.cfg.ACCESS_TTL_SECONDS, {
      userId: user.id,
      role: user.role,
      employeeId: user.employeeId,
      sid: familyId,
    });
    return { accessToken, refreshToken, tokenType: "Bearer" as const, expiresIn: this.cfg.ACCESS_TTL_SECONDS };
  }

  async login(email: string, password: string) {
    const [user] = await this.db.select().from(users).where(eq(users.email, email.toLowerCase()));
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok || !user.active) throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    return this.issue(user, randomUUID());
  }

  /** Rotation with reuse detection: replaying a rotated token revokes the whole family. */
  async refresh(token: string) {
    const [row] = await this.db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(token)));
    if (!row) throw new HttpError(401, "INVALID_REFRESH", "Invalid refresh token");
    if (row.revokedAt || row.expiresAt < new Date()) {
      await this.revokeFamily(row.familyId);
      throw new HttpError(401, "INVALID_REFRESH", "Refresh token expired or already used");
    }
    // Atomic claim: only one concurrent caller can revoke this row.
    const claimed = await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.id, row.id), isNull(refreshTokens.revokedAt)))
      .returning({ id: refreshTokens.id });
    if (claimed.length === 0) {
      await this.revokeFamily(row.familyId);
      throw new HttpError(401, "INVALID_REFRESH", "Refresh token expired or already used");
    }
    const [user] = await this.db.select().from(users).where(eq(users.id, row.userId));
    if (!user || !user.active) throw new HttpError(401, "INVALID_REFRESH", "Account disabled");
    return this.issue(user, row.familyId);
  }

  async logout(token: string) {
    const [row] = await this.db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(token)));
    if (row) await this.revokeFamily(row.familyId);
  }

  private async revokeFamily(familyId: string) {
    await this.db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
  }
}
