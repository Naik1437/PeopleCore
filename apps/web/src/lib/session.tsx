"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { API_URL, ApiError, login as apiLogin, refresh as apiRefresh, type LoginInput, type Tokens } from "./api";

export type Role = "employee" | "manager" | "hr_officer" | "payroll_specialist" | "administrator";
export interface Me { id: string; email: string; role: Role; employeeId: string | null; fullName: string | null }

// Tokens live in sessionStorage (cleared with the tab). Trade-off documented in docs/SECURITY.md:
// simpler than an httpOnly-cookie BFF; mitigated by short access-token TTL, rotation and strict CSP headers.
const KEY = "peoplecore.tokens";
const read = (): Tokens | null => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { return null; } };

interface Ctx {
  me: Me | null;
  ready: boolean;
  signIn: (i: LoginInput) => Promise<void>;
  signOut: () => Promise<void>;
  api: <T = any>(path: string, init?: { method?: string; body?: unknown; raw?: boolean }) => Promise<T>;  
}
const SessionCtx = createContext<Ctx | null>(null);
export const useSession = () => { const c = useContext(SessionCtx); if (!c) throw new Error("SessionProvider missing"); return c; };

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const tokens = useRef<Tokens | null>(null);
  const refreshing = useRef<Promise<Tokens> | null>(null);

  const store = (t: Tokens | null) => { tokens.current = t; if (t) sessionStorage.setItem(KEY, JSON.stringify(t)); else sessionStorage.removeItem(KEY); };

  const raw = useCallback(async function rawFetch(path: string, init: { method?: string; body?: unknown } = {}, retry = true): Promise<Response> {
    const res = await fetch(`${API_URL}/api/v1${path}`, {
      method: init.method ?? "GET",
      headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...(tokens.current ? { authorization: `Bearer ${tokens.current.accessToken}` } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (res.status === 401 && retry && tokens.current) {
      try {
        refreshing.current ??= apiRefresh(tokens.current.refreshToken).finally(() => { refreshing.current = null; });
        store(await refreshing.current);
        return rawFetch(path, init, false);
      } catch { store(null); setMe(null); }
    }
    return res;
  }, []);

  const api: Ctx["api"] = useCallback(async (path: string, init: { method?: string; body?: unknown; raw?: boolean } = {}): Promise<never> => {
    const res = await raw(path, init);
    if (init.raw) { if (!res.ok) throw new ApiError(res.status, "ERROR", "Request failed"); return res as never; }
    if (res.status === 204) return undefined as never;
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "ERROR", body?.error?.message ?? "Request failed", body?.error?.details);
    return body as never;
  }, [raw]);

  const loadMe = useCallback(async () => { const b = await api("/auth/me"); setMe(b.data); }, [api]);

  useEffect(() => {
    tokens.current = read();
    (tokens.current ? loadMe().catch(() => store(null)) : Promise.resolve()).finally(() => setReady(true));
  }, [loadMe]);

  const signIn = useCallback(async (i: LoginInput) => { store(await apiLogin(i)); await loadMe(); }, [loadMe]);
  const signOut = useCallback(async () => {
    const t = tokens.current;
    store(null); setMe(null);
    if (t) await fetch(`${API_URL}/api/v1/auth/logout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: t.refreshToken }) }).catch(() => undefined);
  }, []);

  const value = useMemo(() => ({ me, ready, signIn, signOut, api }), [me, ready, signIn, signOut, api]);
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export const can = {
  hr: (r: Role) => r === "hr_officer" || r === "administrator",
  payroll: (r: Role) => r === "payroll_specialist" || r === "administrator",
  approver: (r: Role) => r === "manager" || r === "hr_officer" || r === "administrator",
  admin: (r: Role) => r === "administrator",
};

export interface NavItem { href: string; label: string }
export function navFor(role: Role): NavItem[] {
  const items: NavItem[] = [{ href: "/app", label: "Home" }, { href: "/app/attendance", label: "Attendance" }, { href: "/app/leave", label: "Leave" }, { href: "/app/payslips", label: "Payslips" }, { href: "/app/performance", label: "Performance" }, { href: "/app/documents", label: "Documents" }, { href: "/app/directory", label: "Directory" }];
  if (can.approver(role)) items.push({ href: "/app/approvals", label: "Approvals" });
  if (can.hr(role)) items.push({ href: "/app/people", label: "People" }, { href: "/app/analytics", label: "Analytics" });
  if (can.payroll(role)) items.push({ href: "/app/payroll", label: "Payroll" });
  if (can.admin(role)) items.push({ href: "/app/admin", label: "Admin" });
  return items;
}
