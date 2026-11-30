import { z } from "zod";

const RAW_API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4070";
export const API_URL = RAW_API_URL === "same-origin" ? "" : RAW_API_URL; // "same-origin" = relative /api/v1 (Vercel services rewrite)

export const loginSchema = z.object({
  email: z.string().min(1, "Email is required").email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
});
export type LoginInput = z.infer<typeof loginSchema>;

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export type Tokens = { accessToken: string; refreshToken: string; expiresIn: number };

async function parse(res: Response) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "ERROR", body?.error?.message ?? "Request failed", body?.error?.details);
  return body;
}

export async function login(input: LoginInput, fetchImpl: typeof fetch = fetch): Promise<Tokens> {
  const res = await fetchImpl(`${API_URL}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  return parse(res);
}
export async function refresh(refreshToken: string, fetchImpl: typeof fetch = fetch): Promise<Tokens> {
  const res = await fetchImpl(`${API_URL}/api/v1/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken }) });
  return parse(res);
}

/** Maps server errors to messages that are safe and useful for end users. */
export function friendlyError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === "INVALID_CREDENTIALS") return "Invalid email or password.";
    if (e.code === "RATE_LIMITED" || e.status === 429) return "Too many sign-in attempts. Wait a minute and try again.";
    if (e.status === 403) return "You do not have permission to do that.";
    if (e.status === 401) return "Your session has expired. Please sign in again.";
    if (e.status >= 500) return "The server had a problem. Please try again.";
    return e.message;
  }
  return "Unable to reach the server. Check your connection and try again.";
}

/** Format money strings without floating-point math (strings in, strings out). */
export function inr(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  const [int, dec = "00"] = String(v).split(".");
  const neg = int.startsWith("-");
  const digits = neg ? int.slice(1) : int;
  const grouped = digits.length > 3 ? digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + digits.slice(-3) : digits;
  return `${neg ? "-" : ""}₹${grouped}.${dec.padEnd(2, "0").slice(0, 2)}`;
}
