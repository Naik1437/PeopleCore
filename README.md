# PeopleCore — HRMS (synthetic data only)

Employee lifecycle, attendance, leave & payroll platform. Foundation phase: see `ASSESSMENT_MATRIX.md`, `ARCHITECTURE.md`, `EXECUTION_PLAN.md`, `DEPLOYMENT_CHECKLIST.md`.

## Prerequisites
Node 22+ (`.nvmrc`), npm 10+, Docker Compose, Python 3.11 (for service tests).

## Setup
```bash
cp .env.example .env          # replace every change-me value (never commit .env)
npm ci
docker compose up -d postgres redis
npm run db:migrate && npm run db:seed
```
Seed creates synthetic users `admin|hr|payroll|manager|employee@peoplecore.test` with `SEED_PASSWORD`.

## Run
- Full stack: `COMPOSE_PARALLEL_LIMIT=2 docker compose up -d --build` (add `--profile proxy` for HTTPS at https://localhost:8471)
- Dev: `npm run dev -w apps/api`, `npm run dev -w apps/web`
- URLs: web http://localhost:3070 · API http://localhost:4070 (`/docs`, `/health`, `/ready`, `/metrics`) · payroll :8071 · analytics :8070

## Test
```bash
npm run lint && npm run typecheck && npm test       # API integration tests need postgres+redis up and migrated
cd services/payroll && pip install -r requirements-dev.txt && pytest
```

## Backup / restore
`bash scripts/backup.sh` → encrypted dump in `backups/`; `bash scripts/restore-verify.sh backups/<file>` restores into a scratch DB and checks counts.

## Known limitations (foundation)
Business modules, role dashboards, Postman collection, Playwright, public deployment and CI run evidence are not yet done — tracked in the traceability matrix.
