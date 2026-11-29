# Execution Plan (180-minute budget)

| Phase | Budget | Scope | Status |
|-------|--------|-------|--------|
| 1 Foundation | 30 min | Analysis, architecture, monorepo, auth, Docker, CI, backup | done locally (commit e2548c4) |
| 2 Core domain | ~60 min | Full schema (A03); employee/org/onboarding, attendance/shifts/leave engine (A07), salary components, payroll runs with period-unique idempotency + Python Decimal engine (A05), payslips, performance, documents, audit logging; RBAC + salary-field restriction (A04); backend APIs (A02); OpenAPI breadth + Postman (A13) | done locally (Message 2) |
| 3 UI + analytics | ~35 min | Role-based screens (A01), FastAPI analytics (A06), mock integrations with idempotency/retries (A08) | done locally (Message 2) |
| 4 Quality | ~25 min | Test suites for A12 matrix (rounding, leap year, overnight, overlap, duplicate run, salary visibility, corrections), Playwright, incident drill + regression test (A15) | done locally (Message 2) |
| 5 Ship | ~30 min | GitHub push + protection (A10), CI run (A11), free deploy (A14), evidence, demo recording, limitations | pending; needs authorization |

Critical path: schema → payroll engine/idempotency → APIs → UI → deploy. Risks: Upstash command quota, Render cold starts, no free persistent worker, Node 26 vs pinned 22 (CI uses 22).
