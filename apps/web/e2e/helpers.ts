import { expect, type Page } from "@playwright/test";

export const PASSWORD = process.env.SEED_PASSWORD!;
export const API = process.env.E2E_API_URL ?? "http://localhost:4070";
export const users = { admin: "admin@peoplecore.test", hr: "hr@peoplecore.test", payroll: "payroll@peoplecore.test", manager: "manager@peoplecore.test", employee: "employee@peoplecore.test" } as const;

export async function signIn(page: Page, who: keyof typeof users) {
  await page.goto("/");
  await page.getByLabel("Email").fill(users[who]);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  // 45 s budget: the first request to a serverless + scale-to-zero deployment can take >15 s (observed cold start); assertions stay strict.
  await expect(page.getByTestId("whoami")).toBeVisible({ timeout: 45_000 });
}
export async function apiToken(request: import("@playwright/test").APIRequestContext, who: keyof typeof users) {
  const r = await request.post(`${API}/api/v1/auth/login`, { data: { email: users[who], password: PASSWORD } });
  return (await r.json()).accessToken as string;
}
/** A weekday in 2028 unlikely to collide with prior runs (based on time). */
export function freshWeekday(): string {
  const base = Date.UTC(2028, 0, 3) + (Math.floor(Date.now() / 1000) % 330) * 86_400_000;
  const d = new Date(base);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** In-page notices (excludes Next.js route announcer, which also has role=alert). */
export const notice = (page: Page, text?: RegExp) => { const l = page.locator('p[role="status"], p[role="alert"]'); return (text ? l.filter({ hasText: text }) : l).first(); };
