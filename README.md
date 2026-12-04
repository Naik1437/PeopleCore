# PeopleCore — HRMS (synthetic data only)

Employee lifecycle, attendance, leave and payroll platform for an educational assessment. Implemented and verified through local synthetic workflows and hosted CI.

## Evaluator verification — 3 December 2026

- **Verified baseline:** [GitHub Actions run 46364065873](https://github.com/Naik1437/PeopleCore/actions/runs/46364065873) passed on commit `6015c78`.
- **Current checks:** [GitHub Actions](https://github.com/Naik1437/PeopleCore/actions).
- Node lint/typecheck/tests/build, payroll and analytics Python tests, migration idempotency, dependency/secret scans and Docker stack health smoke tests passed.
- The public repository now has protected `main` with required checks: `python (analytics)`, `python (payroll)`, `node`, `security`, `docker`. Older private-repository governance notes in the linked documents are historical. Independent peer approval is not claimed.
- **Live portfolio demo (4 December 2026):** [PeopleCore on Render](https://peoplecore-portfolio-demo.onrender.com). Render's free web service has deployed successfully; it uses synthetic demonstration data and may sleep when idle.
- **Continuous deployment:** the Render GitHub App is authorized for this repository and its service watches `main` with After CI Checks Pass configured. The obsolete echo-only deployment job was removed; [CI run 47279557030](https://github.com/Naik1437/PeopleCore/actions/runs/47279557030) passed with the real build, test, security and hosted smoke checks. Verify a subsequent GitHub-triggered deployment in Render's history before claiming end-to-end CD proof.
- SMTP uses a local Mailpit sandbox; production email/calendar, a real production deployment, and independent evaluator acceptance remain separate. See [deployment checklist](DEPLOYMENT_CHECKLIST.md) and [known limitations](docs/KNOWN_LIMITATIONS.md).

Docs: [ASSESSMENT_MATRIX](ASSESSMENT_MATRIX.md) · [ARCHITECTURE + ER](ARCHITECTURE.md) · [Payroll engine](docs/PAYROLL_ENGINE.md) · [Analytics](docs/ANALYTICS.md) · [Integrations (mocks)](docs/INTEGRATIONS.md) · [Security](docs/SECURITY.md) · [Incident runbook](docs/incidents/INCIDENT_RUNBOOK.md) · [Testing](docs/TESTING.md) · [Deployment](docs/DEPLOYMENT.md) · OpenAPI `docs/openapi.json` (live at `/docs`) · Postman `postman/PeopleCore.postman_collection.json`

## Prerequisites
Docker Compose, Node 22+ (`.nvmrc`; Node 26 also works), npm 10+, Python 3.11 (service tests only).

## Setup
```bash
cp .env.example .env            # replace every change-me value; never commit .env
npm ci
docker compose up -d postgres redis
npm run db:migrate && npm run db:seed        # tracked Drizzle migrations; idempotent synthetic seed (40 employees)
```

## Run
```bash
COMPOSE_PARALLEL_LIMIT=2 docker compose up -d --build            # full stack (web, API, worker, payroll, analytics, Postgres, Redis)
docker compose --profile proxy up -d                              # + Caddy HTTPS at https://localhost:8471
bash scripts/deploy.sh                                            # production-like (only the proxy is published)
```
| Service | URL |
|---|---|
| Web | http://localhost:3070 |
| API / Swagger / health / metrics | http://localhost:4070 · `/docs` · `/health` · `/ready` · `/metrics` |
| SMTP sandbox UI (Mailpit, synthetic mail only) | http://localhost:8025 |
| Payroll engine · Analytics | http://localhost:8071/health · http://localhost:8070/health (service-token protected `/v1/*`) |

### Demo accounts (synthetic; password = `SEED_PASSWORD` from your `.env`)
`employee@peoplecore.test` · `manager@peoplecore.test` · `hr@peoplecore.test` · `payroll@peoplecore.test` · `admin@peoplecore.test`

## Test
```bash
bash scripts/verify-all.sh        # lint, typecheck, vitest (API + web), pytest (22 + 20), benchmark, Playwright (17); logs in evidence/tests
```
Individual commands and results: `docs/TESTING.md`. Regenerate API docs: `npm run docs:gen -w apps/api`.

## Backup / restore
`bash scripts/backup.sh` → AES-256 encrypted dump (keeps newest 7); `bash scripts/restore-verify.sh backups/<file>` restores into a scratch DB, checks row counts, drops it.

## Layout
`apps/api` (Express modules: employees, attendance, leave, payroll, people[performance, documents], admin, analytics proxy; `jobs/`, `worker.ts`) · `apps/web` (Next.js App Router, TanStack Query, zod, Tailwind) · `services/payroll`, `services/analytics` (FastAPI) · `infra/caddy` · `scripts/` · `docs/` · `evidence/`.

## Operational drills (evidence in `evidence/ops`, `evidence/restore`)
`bash scripts/worker-restart-drill.sh` (Redis outage + worker restart + stale-claim recovery through the SMTP sandbox) · `bash scripts/seed-determinism.sh` (scratch DBs only) · `bash scripts/backup.sh` / `restore-verify.sh` (content-hash manifest comparison).
