# Changelog

## [Unreleased]
### Added (Message 2 — business implementation)
- Schema migrations 0001–0002: salary/components, shifts, holidays, attendance + corrections, leave (exclusion constraint), payroll periods/runs/payslips/payments/bank exports, performance, documents, onboarding, outbox, webhook events, job-failure index.
- Express modules for employees/org/onboarding, attendance/shifts, leave (approval chain), payroll (idempotent runs, void), performance, documents, audit, admin job recovery, webhook, analytics proxy; OpenAPI + Postman generated from one registry.
- Python Decimal payroll engine (batch API, service token) and read-only FastAPI analytics.
- BullMQ worker: outbox delivery, payroll export, scheduled sweep/auto-close, failure persistence.
- Role-based Next.js app (11 screens), Playwright e2e, prod compose override, deploy script, incident runbook + drills.
### Fixed
- Form validation showing the last (not first) error per field; Docker web build needing `dotenv`.
### Changed
- Unauthenticated unknown `/api/v1` routes now return 401 (was 404).
### Added
- Foundation: monorepo, Express API (auth with refresh rotation/reuse detection, RBAC, health/ready/metrics, OpenAPI), Drizzle/PostgreSQL schema + migration + synthetic seed, BullMQ worker with failed-job table, FastAPI payroll and analytics skeletons, Next.js shell, Docker Compose (+Caddy HTTPS profile), CI, backup/restore scripts.
