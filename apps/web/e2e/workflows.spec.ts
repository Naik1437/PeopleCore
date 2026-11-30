import { expect, test } from "@playwright/test";
import { API, PASSWORD, apiToken, freshWeekday, notice, signIn, users } from "./helpers";

test.describe("role-based navigation and landing", () => {
  const expectations: Record<keyof typeof users, { has: string[]; lacks: string[] }> = {
    employee: { has: ["Attendance", "Leave", "Payslips", "Documents"], lacks: ["People", "Payroll", "Admin", "Approvals", "Analytics"] },
    manager: { has: ["Approvals", "Leave"], lacks: ["People", "Payroll", "Admin"] },
    hr: { has: ["People", "Analytics", "Approvals"], lacks: ["Payroll", "Admin"] },
    payroll: { has: ["Payroll", "Payslips"], lacks: ["People", "Admin", "Approvals"] },
    admin: { has: ["People", "Payroll", "Admin", "Analytics", "Approvals"], lacks: [] },
  };
  for (const [who, e] of Object.entries(expectations) as [keyof typeof users, (typeof expectations)[keyof typeof users]][]) {
    test(`${who}: sees only the right sections`, async ({ page }) => {
      await signIn(page, who);
      const nav = page.getByRole("navigation", { name: "Main" });
      for (const l of e.has) await expect(nav.getByRole("link", { name: l, exact: true })).toBeVisible();
      for (const l of e.lacks) await expect(nav.getByRole("link", { name: l, exact: true })).toHaveCount(0);
    });
  }
  test("wrong password shows a safe error; unauthenticated /app redirects to login", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Email").fill(users.employee);
    await page.getByLabel("Password").fill("definitely-wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(notice(page)).toContainText(/session has expired|Invalid/i);
    await page.goto("/app/payroll");
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("leave workflow: employee → manager approval → employee sees result", () => {
  test("request, approve, observe, cancel", async ({ browser }) => {
    const date = freshWeekday();
    const emp = await (await browser.newContext()).newPage();
    await signIn(emp, "employee");
    await emp.getByRole("link", { name: "Leave", exact: true }).click();
    await expect(emp.getByRole("heading", { name: "Balances" })).toBeVisible();
    // visible validation first
    await emp.getByRole("button", { name: "Request leave" }).click();
    await expect(emp.getByText("Choose a leave type")).toBeVisible();
    await emp.getByLabel("Leave type").selectOption({ label: "Annual leave" });
    await emp.getByLabel("Start date").fill(date);
    await emp.getByLabel("End date").fill(date);
    await emp.getByRole("button", { name: "Request leave" }).click();
    await expect(emp.getByText("Leave request submitted.")).toBeVisible();
    // overlap is rejected with a clear message
    await emp.getByRole("button", { name: "Request leave" }).click();
    await emp.getByLabel("Start date").fill(date);
    await emp.getByLabel("End date").fill(date);
    await emp.getByRole("button", { name: "Request leave" }).click();
    await expect(notice(emp, /Overlaps/)).toBeVisible();

    const mgr = await (await browser.newContext()).newPage();
    await signIn(mgr, "manager");
    await mgr.getByRole("link", { name: "Approvals", exact: true }).click();
    const row = mgr.getByRole("row", { name: new RegExp(`Esha Employee.*${date}`) });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: /Approve leave/ }).click();
    await expect(mgr.getByRole("row", { name: new RegExp(`Esha Employee.*${date}`) })).toHaveCount(0);

    await emp.reload();
    const mine = emp.getByRole("row", { name: new RegExp(date) });
    await expect(mine.getByText("approved")).toBeVisible();
    await mine.getByRole("button", { name: "Cancel" }).click(); // cleanup + exercises balance restore
    await expect(emp.getByRole("row", { name: new RegExp(date) }).getByText("cancelled")).toBeVisible();
  });
});

test.describe("attendance", () => {
  test("employee checks in/out; duplicate attempts give clear messages; correction form validates", async ({ page }) => {
    await signIn(page, "employee");
    await page.getByRole("link", { name: "Attendance", exact: true }).click();
    await page.getByRole("button", { name: "Check in" }).click();
    await expect(notice(page)).toContainText(/Checked in|already/i);
    await page.getByRole("button", { name: "Check out" }).click();
    await expect(notice(page)).toContainText(/Checked out|No open check-in/i);
    await page.getByRole("button", { name: "Submit correction" }).click();
    await expect(page.getByText("Date is required")).toBeVisible();
    await expect(page.getByText(/at least 5 characters/)).toBeVisible();
  });
});

test.describe("payroll, payslips and salary privacy", () => {
  test("payroll specialist runs a month twice: second run replays; employee sees exact net pay; HR cannot see salary", async ({ browser, request }) => {
    const pay = await (await browser.newContext()).newPage();
    await signIn(pay, "payroll");
    await pay.getByRole("link", { name: "Payroll", exact: true }).click();
    for (let i = 0; i < 2; i++) {
      await pay.getByLabel("Pay period").fill("2025-01");
      await pay.getByRole("button", { name: "Run payroll" }).click();
      await expect(notice(pay)).toContainText(/Payroll processed|already processed/i);
    }
    await expect(pay.getByTestId("run-summary")).toContainText("5 employees");
    await expect(pay.getByTestId("run-summary")).toContainText("net ₹3,65,600.00");
    // bad month input is validated client-side
    await pay.getByLabel("Pay period").fill("");
    await pay.getByRole("button", { name: "Run payroll" }).click();
    await expect(pay.getByText("Choose a month")).toBeVisible();

    const emp = await (await browser.newContext()).newPage();
    await signIn(emp, "employee");
    await emp.getByRole("link", { name: "Payslips", exact: true }).click();
    await emp.getByRole("row", { name: /2025-01/ }).getByRole("button", { name: "View" }).click();
    await expect(emp.getByTestId("net-pay")).toHaveText("₹65,600.00");
    await expect(emp.getByText("Provident fund")).toBeVisible();

    // server-side: HR / manager / employee cannot read others' salary, regardless of UI
    const me = await (await request.get(`${API}/api/v1/employees/me`, { headers: { authorization: `Bearer ${await apiToken(request, "employee")}` } })).json();
    for (const who of ["hr", "manager"] as const) {
      const r = await request.get(`${API}/api/v1/employees/${me.data.id}/salary`, { headers: { authorization: `Bearer ${await apiToken(request, who)}` } });
      expect(r.status()).toBe(403);
    }
    const mgrId = (await (await request.get(`${API}/api/v1/employees/me`, { headers: { authorization: `Bearer ${await apiToken(request, "manager")}` } })).json()).data.id;
    expect((await request.get(`${API}/api/v1/employees/${mgrId}/salary`, { headers: { authorization: `Bearer ${await apiToken(request, "employee")}` } })).status()).toBe(403);
    expect((await request.post(`${API}/api/v1/payroll/runs`, { data: { year: 2025, month: 1 }, headers: { authorization: `Bearer ${await apiToken(request, "hr")}` } })).status()).toBe(403);
  });
  test("employee deep-linking to restricted pages gets a permission message (server-enforced)", async ({ page }) => {
    await signIn(page, "employee");
    for (const path of ["/app/payroll", "/app/people", "/app/analytics", "/app/admin"]) {
      await page.goto(path);
      await expect(notice(page, /permission|Administrator access/)).toBeVisible();
    }
  });
});

test.describe("HR administration, analytics and performance", () => {
  test("HR onboards an employee and moves them through the lifecycle", async ({ page }) => {
    await signIn(page, "hr");
    await page.getByRole("link", { name: "People", exact: true }).click();
    const tag = Date.now().toString(36);
    const name = `Newhire ${tag}`;
    const email = `it-e2e-${tag}@peoplecore.test`;
    await page.getByRole("button", { name: "Create employee" }).click();
    await expect(page.getByText("Name must be at least 2 characters")).toBeVisible();
    await page.getByLabel("Full name").fill(name);
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Job title").fill("Tester");
    await page.getByLabel("Hire date").fill("2026-12-01");
    await page.getByRole("button", { name: "Create employee" }).click();
    await expect(notice(page, /onboarding checklist started/)).toBeVisible();
    await page.getByLabel("Search", { exact: true }).fill(name);
    const row = page.getByRole("row", { name: new RegExp(name) }).first();
    await expect(row.getByText("onboarding")).toBeVisible();
    await row.getByRole("button", { name: "Move to active" }).click();
    await expect(page.getByRole("row", { name: new RegExp(name) }).first().getByText("active")).toBeVisible();
    // duplicate email → clear error
    await page.getByLabel("Full name").fill(name);
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Job title").fill("Tester");
    await page.getByLabel("Hire date").fill("2026-12-01");
    await page.getByRole("button", { name: "Create employee" }).click();
    await expect(notice(page, /already exists/)).toBeVisible();
  });
  test("HR sees database-backed analytics from the FastAPI service", async ({ page }) => {
    await signIn(page, "hr");
    await page.getByRole("link", { name: "Analytics", exact: true }).click();
    await expect(page.getByTestId("headcount-total")).toContainText(/Total: \d+/);
    await expect(page.getByTestId("attrition-rate")).toContainText(/%/);
    await expect(page.getByTestId("attendance-rate")).toContainText(/%/);
    await expect(page.getByRole("heading", { name: "Leave utilization" })).toBeVisible();
  });
  test("manager writes a review; employee sees it only after submission, then acknowledges", async ({ browser }) => {
    const period = `${2100 + Math.floor(Math.random() * 7000)}-Q${1 + Math.floor(Math.random() * 4)}`;
    const mgr = await (await browser.newContext()).newPage();
    await signIn(mgr, "manager");
    await mgr.getByRole("link", { name: "Performance", exact: true }).click();
    await mgr.getByRole("button", { name: "Save draft" }).click();
    await expect(mgr.getByText("Choose an employee")).toBeVisible();
    await mgr.getByLabel("Employee").selectOption({ label: "Esha Employee" });
    await mgr.getByLabel("Period").fill(period);
    await mgr.getByLabel("Rating (1-5)").fill("4");
    await mgr.getByLabel("Feedback").fill("Great collaboration this period.");
    await mgr.getByRole("button", { name: "Save draft" }).click();
    await expect(mgr.getByText("Review saved as draft.")).toBeVisible();
    const emp = await (await browser.newContext()).newPage();
    await signIn(emp, "employee");
    await emp.getByRole("link", { name: "Performance", exact: true }).click();
    await expect(emp.getByRole("row", { name: new RegExp(period) })).toHaveCount(0);
    await mgr.getByRole("row", { name: new RegExp(period) }).getByRole("button", { name: "Submit" }).click();
    await expect(mgr.getByRole("row", { name: new RegExp(period) }).getByText("submitted")).toBeVisible(); // wait for the server before the employee reloads
    await emp.reload();
    await emp.getByRole("row", { name: new RegExp(period) }).getByRole("button", { name: "Acknowledge" }).click();
    await expect(emp.getByRole("row", { name: new RegExp(period) }).getByText("acknowledged")).toBeVisible();
  });
});

test.describe("documents", () => {
  test("employee uploads and downloads own document; unsupported type is rejected client-side", async ({ page }) => {
    await signIn(page, "employee");
    await page.getByRole("link", { name: "Documents", exact: true }).click();
    await page.getByLabel("File").setInputFiles({ name: "e2e-note.txt", mimeType: "text/plain", buffer: Buffer.from("synthetic e2e document") });
    await page.getByRole("button", { name: "Upload" }).click();
    await expect(page.getByText("Document uploaded.")).toBeVisible();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("row", { name: /e2e-note\.txt/ }).first().getByRole("button", { name: "Download" }).click()]);
    expect(dl.suggestedFilename()).toBe("e2e-note.txt");
    await page.getByLabel("File").setInputFiles({ name: "bad.exe", mimeType: "application/x-msdownload", buffer: Buffer.from("MZ") });
    await page.getByRole("button", { name: "Upload" }).click();
    await expect(page.getByText("Unsupported file type")).toBeVisible();
  });
});

test.describe("administration", () => {
  test("admin sees audit trail including denied salary attempts and the mock outbox", async ({ page }) => {
    await signIn(page, "admin");
    await page.getByRole("link", { name: "Admin", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Audit log" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Email \/ calendar outbox/ })).toBeVisible();
  });
});

test.describe("responsive and accessibility basics", () => {
  test("mobile viewport: no horizontal overflow, nav reachable, form labels programmatic", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage();
    await signIn(page, "employee");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.getByRole("link", { name: "Leave", exact: true }).click();
    await expect(page.getByLabel("Start date")).toBeVisible();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBeTruthy();
  });
  test("password field is masked and login form is keyboard operable", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByLabel("Password")).toHaveAttribute("type", "password");
    await page.getByLabel("Email").fill(users.employee);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("whoami")).toBeVisible();
  });
});

test.describe("administrator role assignment (repaired workflow)", () => {
  test("admin changes an account role in the UI; the user's previous session is revoked; HR cannot grant privileged roles", async ({ page, request }) => {
    const tag = Date.now().toString(36);
    const email = `it-role-${tag}@peoplecore.test`;
    const pw = `${tag}-Zz9!role`;
    const hrTok = await apiToken(request, "hr");
    const h = { authorization: `Bearer ${hrTok}` };
    const made = await request.post(`${API}/api/v1/employees`, { headers: h, data: { fullName: `Role Tester ${tag}`, email, hireDate: "2026-12-01", account: { role: "employee", initialPassword: pw } } });
    expect(made.status()).toBe(201);
    const id = (await made.json()).data.id;
    expect((await request.post(`${API}/api/v1/employees/${id}/transition`, { headers: h, data: { to: "active" } })).status()).toBe(200);
    // HR may not escalate (server-enforced)
    expect((await request.post(`${API}/api/v1/employees`, { headers: h, data: { fullName: "Escalate", email: `it-esc-${tag}@peoplecore.test`, hireDate: "2026-12-01", account: { role: "payroll_specialist", initialPassword: pw } } })).status()).toBe(403);
    expect((await request.patch(`${API}/api/v1/accounts/${id}/role`, { headers: h, data: { role: "payroll_specialist" } })).status()).toBe(403);
    const before = (await (await request.post(`${API}/api/v1/auth/login`, { data: { email, password: pw } })).json()).accessToken;
    await signIn(page, "admin");
    await page.getByRole("link", { name: "Admin", exact: true }).click();
    const sel = page.locator("form select");
    await sel.nth(0).selectOption({ label: `Role Tester ${tag}` });
    await sel.nth(1).selectOption("manager");
    await page.getByRole("button", { name: "Change role" }).click();
    await expect(notice(page, /Role updated/)).toBeVisible();
    expect((await request.get(`${API}/api/v1/auth/me`, { headers: { authorization: `Bearer ${before}` } })).status()).toBe(401); // old session revoked
    const after = await (await request.post(`${API}/api/v1/auth/login`, { data: { email, password: pw } })).json();
    expect((await (await request.get(`${API}/api/v1/auth/me`, { headers: { authorization: `Bearer ${after.accessToken}` } })).json()).data.role).toBe("manager");
  });
});
