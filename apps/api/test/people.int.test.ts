import { afterAll, describe, expect, it } from "vitest";
import { api, app, as, closeAll, db, empId, makeEmployee, request, roles } from "./helpers.js";
import { q, sql } from "../src/lib/sql.js";

afterAll(closeAll);
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
const upload = (t: string, body: object) => request(app).post(api("/documents")).set("authorization", t).send(body);
const txt = (name = "note.txt", extra: object = {}) => ({ name, mime: "text/plain", contentBase64: b64("hello synthetic doc"), ...extra });

describe("documents: private storage and access control", () => {
  it("owner uploads and downloads own document with safe headers; access is audited", async () => {
    const e = await makeEmployee();
    const u = await upload(e.auth, txt());
    expect(u.status).toBe(201);
    expect(JSON.stringify(u.body)).not.toMatch(/contentBase64|content"/);
    const d = await request(app).get(api(`/documents/${u.body.data.id}/download`)).set("authorization", e.auth);
    expect(d.status).toBe(200);
    expect(d.headers["x-content-type-options"]).toBe("nosniff");
    expect(d.headers["cache-control"]).toContain("no-store");
    expect(d.headers["content-disposition"]).toContain("attachment");
    expect(d.text).toBe("hello synthetic doc");
    const audited = await q(db, sql`select 1 as x from audit_logs where action = 'document.download' and resource_id = ${u.body.data.id}`);
    expect(audited.length).toBe(1);
  });
  it("other employees, managers and payroll specialists CANNOT download or list someone else's documents (404)", async () => {
    const owner = await makeEmployee({ managerEmail: roles.manager });
    const u = await upload(owner.auth, txt());
    const id = u.body.data.id;
    const other = await makeEmployee();
    for (const t of [other.auth, await as("manager"), await as("payroll")]) {
      expect((await request(app).get(api(`/documents/${id}/download`)).set("authorization", t)).status).toBe(404);
      expect((await request(app).get(api(`/documents?employeeId=${owner.id}`)).set("authorization", t)).status).toBe(404);
    }
    expect((await request(app).get(api(`/documents/${id}/download`)).set("authorization", await as("hr"))).status).toBe(200);
    expect((await request(app).get(api(`/documents?employeeId=${owner.id}`)).set("authorization", await as("hr"))).body.data.length).toBe(1);
    const denied = await q(db, sql`select 1 as x from audit_logs where action = 'document.read.denied' and resource_id = ${id}`);
    expect(denied.length).toBeGreaterThanOrEqual(3);
  });
  it("HR-only documents are invisible to the owner; employees cannot mark documents HR-only", async () => {
    const e = await makeEmployee();
    const hr = await as("hr");
    const u = await upload(hr, txt("warning.txt", { employeeId: e.id, visibility: "hr_only" }));
    expect(u.status).toBe(201);
    expect((await request(app).get(api(`/documents/${u.body.data.id}/download`)).set("authorization", e.auth)).status).toBe(404);
    expect((await request(app).get(api("/documents")).set("authorization", e.auth)).body.data.length).toBe(0);
    expect((await upload(e.auth, txt("x.txt", { visibility: "hr_only" }))).status).toBe(403);
    expect((await upload(e.auth, txt("x.txt", { employeeId: await empId(roles.manager) }))).status).toBe(403);
  });
  it("validates type, size, content, name; delete is HR-only", async () => {
    const e = await makeEmployee();
    expect((await upload(e.auth, { name: "a.exe", mime: "application/x-msdownload", contentBase64: b64("MZ") })).status).toBe(400);
    expect((await upload(e.auth, { name: "a.pdf", mime: "application/pdf", contentBase64: b64("not a pdf") })).status).toBe(400); // magic bytes mismatch
    expect((await upload(e.auth, { name: "a.pdf", mime: "application/pdf", contentBase64: b64("%PDF-1.4 tiny") })).status).toBe(201);
    expect((await upload(e.auth, txt("../../etc/passwd"))).status).toBe(400);
    expect((await upload(e.auth, { ...txt(), contentBase64: "***not-base64***" })).status).toBe(400);
    const big = await upload(e.auth, txt("big.txt", { contentBase64: b64(Buffer.alloc(1_048_577, 65)) }));
    expect(big.status).toBe(413);
    const ok = await upload(e.auth, txt("one.txt"));
    expect((await request(app).delete(api(`/documents/${ok.body.data.id}`)).set("authorization", e.auth)).status).toBe(403);
    expect((await request(app).delete(api(`/documents/${ok.body.data.id}`)).set("authorization", await as("hr"))).status).toBe(204);
  });
});

describe("performance reviews", () => {
  const review = (t: string, employeeId: string, period = "2026-H2", rating = 4) => request(app).post(api("/performance/reviews")).set("authorization", t).send({ employeeId, period, rating, comments: "Solid work this half." });
  it("full flow: manager drafts → employee cannot see draft → submit → employee sees → acknowledges", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const m = await as("manager");
    const r = await review(m, e.id);
    expect(r.status).toBe(201);
    expect((await request(app).get(api("/performance/reviews")).set("authorization", e.auth)).body.data.length).toBe(0);
    expect((await request(app).post(api(`/performance/reviews/${r.body.data.id}/acknowledge`)).set("authorization", e.auth)).status).toBe(409);
    expect((await request(app).post(api(`/performance/reviews/${r.body.data.id}/submit`)).set("authorization", e.auth)).status).toBe(404);
    expect((await request(app).post(api(`/performance/reviews/${r.body.data.id}/submit`)).set("authorization", m)).status).toBe(200);
    expect((await request(app).get(api("/performance/reviews")).set("authorization", e.auth)).body.data.length).toBe(1);
    expect((await request(app).post(api(`/performance/reviews/${r.body.data.id}/acknowledge`)).set("authorization", e.auth)).status).toBe(200);
    expect((await request(app).post(api(`/performance/reviews/${r.body.data.id}/submit`)).set("authorization", m)).status).toBe(409);
  });
  it("authorization & validation: only the report's manager/HR; no self-review; rating 1-5; unique per period", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const outsiderMgr = await makeEmployee({ role: "manager" });
    expect((await review(outsiderMgr.auth, e.id)).status).toBe(404);
    expect((await review(e.auth, e.id)).status).toBe(403);
    expect((await review(await as("payroll"), e.id)).status).toBe(403);
    const m = await as("manager");
    expect((await review(m, e.id, "2026-H2", 6)).status).toBe(400);
    expect((await review(m, e.id, "bad-period")).status).toBe(400);
    expect((await review(m, e.id, "2026-H1")).status).toBe(201);
    expect((await review(m, e.id, "2026-H1")).status).toBe(409);
    expect((await request(app).get(api("/performance/reviews?scope=team")).set("authorization", e.auth)).status).toBe(403);
    expect((await request(app).get(api("/performance/reviews?scope=team")).set("authorization", m)).body.data.some((x: { employeeId: string }) => x.employeeId === e.id)).toBe(true);
  });
});
