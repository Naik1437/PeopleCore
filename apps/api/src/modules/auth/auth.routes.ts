import { Router } from "express";
import rateLimit from "express-rate-limit";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../db/client.js";
import type { Config } from "../../config.js";
import { users, employees } from "../../db/schema.js";
import { authenticate } from "../../middleware/auth.js";
import { AuthService } from "./auth.service.js";

const loginBody = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(200) });
const tokenBody = z.object({ refreshToken: z.string().min(20).max(200) });

export function authRouter(db: Db, cfg: Config) {
  const svc = new AuthService(db, cfg);
  const r = Router();
  const limiter = rateLimit({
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
  r.get("/me", authenticate(cfg.JWT_ACCESS_SECRET, db), async (req, res) => {
    const [u] = await db
      .select({ id: users.id, email: users.email, role: users.role, employeeId: users.employeeId, fullName: employees.fullName })
      .from(users)
      .leftJoin(employees, eq(employees.id, users.employeeId))
      .where(eq(users.id, req.auth!.userId));
    res.json({ data: u });
  });
  return r;
}
