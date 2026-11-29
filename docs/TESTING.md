# Testing (commands and latest local results — 2026-11-30)

Prerequisites: `docker compose up -d` (stack healthy), `npm run db:migrate && npm run db:seed`. One command: `bash scripts/verify-all.sh` (raw logs in `evidence/tests/`).

| Framework | Command | Result | Scope |
|---|---|---|---|
| Vitest + Supertest (API) | `npm test -w apps/api` | **185 passed / 0 failed / 0 skipped** (11 files) | unit (dates, DST, leap year, overnight, rules, config), RBAC matrix + 60-route contract, leave (overlap, balances, approval chain, concurrent approvals), attendance + corrections, payroll (exact totals, concurrency, idempotency, outage), documents, performance, jobs/webhook/outbox, 5 incident drills — against real Postgres, Redis and the Python engine |
| Vitest + React Testing Library (web) | `npm test -w apps/web` | **24 passed** | login, validation, safe errors, role navigation, leave form, query states, money formatting |
| pytest + HTTPX/TestClient (payroll) | `cd services/payroll && pytest` | **22 passed** | rounding modes, ties, floats rejected, validation, token, determinism |
| pytest (analytics) | `cd services/analytics && pytest` | **20 passed** | formulae, validation (422), token, benchmark |
| Playwright (live stack) | `cd apps/web && npx playwright test` | **17 passed** (+11 screenshot captures) over HTTP :3070 **and** over HTTPS via proxy | five roles, leave workflow across two users, attendance, payroll twice, salary privacy, HR lifecycle, analytics, performance, documents, admin, mobile viewport |
| Newman (Postman collection) | `npx newman run postman/PeopleCore.postman_collection.json …` | 60 requests, 0 failures | the collection executes; asserts only "no 5xx" (not full functional coverage) |
| Lint / typecheck / build | `npm run lint`, `npm run typecheck`, `npm run build` | clean | ESLint, tsc (API + web), Next build (14 routes) |
| Benchmark | `python services/payroll/benchmark.py` | 10,000 payslips ≈ 0.4 s (≈24k/s), identity + determinism hold | `evidence/benchmarks/` |

Skipped tests: none. Failures during development (fixed, not hidden): payroll array-param bug, leave-balance provisioning for future years, test-data cleanup FK ordering, Docker web build missing `dotenv`, login rate limit vs e2e, unauthenticated-404 expectation changed to 401.
