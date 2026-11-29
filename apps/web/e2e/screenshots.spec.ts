// Captures reference screenshots of each role's key screens into evidence/screenshots (run: npx playwright test screenshots).
import { test } from "@playwright/test";
import path from "node:path";
import { signIn, type users } from "./helpers";

const out = (n: string) => path.resolve(__dirname, "../../../evidence/screenshots", `${n}.png`);
const shots: [keyof typeof users, string, string][] = [
  ["employee", "Home", "employee-home"], ["employee", "Leave", "employee-leave"], ["employee", "Attendance", "employee-attendance"], ["employee", "Payslips", "employee-payslips"],
  ["manager", "Approvals", "manager-approvals"], ["manager", "Performance", "manager-performance"],
  ["hr", "People", "hr-people"], ["hr", "Analytics", "hr-analytics"],
  ["payroll", "Payroll", "payroll-runs"], ["admin", "Admin", "admin-audit"],
];
for (const [who, link, name] of shots) {
  test(`screenshot ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, who);
    if (link !== "Home") await page.getByRole("link", { name: link, exact: true }).click();
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: out(name), fullPage: true });
  });
}
test("screenshot mobile employee", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn(page, "employee");
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: out("employee-mobile-home"), fullPage: true });
});
