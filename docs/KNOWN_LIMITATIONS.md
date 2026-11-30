# Known limitations and disclosures (doc §11–12) — current as of the final-verification repair commit

**Integrations**
* **Email/calendar:** delivered over real SMTP (with ICS invitations) to a **local SMTP sandbox (Mailpit, free, never relays)**; only synthetic `@peoplecore.test` recipients are accepted. This is a genuine protocol integration with a *sandbox*, **not** a production mail/calendar provider (no Google/Microsoft/SES). Whether the evaluator accepts a sandbox as satisfying "email/calendar integration" is **unconfirmed — evaluator acceptance is still required**. When `SMTP_HOST` is unset the adapter falls back to a labelled mock.
* **Bank/payroll export:** permitted **mock** — labelled CSV, no transmission, no real accounts.
* **Document storage:** private access-controlled API over PostgreSQL `bytea` (no object storage, no application-level encryption).

**External / not done**
* **Governance:** repository `Naik1437/PeopleCore` is pushed (private). **Branch protection is unavailable** on this plan (GitHub returns 403 "Upgrade to GitHub Pro or make this repository public"); CODEOWNERS and the PR template are configuration only. No real peer review has happened. Visibility has not been changed.
* **CI:** runs on `main` (build, tests, migrations/roles, audits, full-history gitleaks, Docker smoke). The **deploy job is a placeholder echo — no deployment occurs**, and the `production` environment has **no approval rules**.
* **Deployment:** no public URL, DNS, public TLS, hosted DB/monitoring, or always-on worker host. Local HTTPS (Caddy internal CA) is *not* a public deployment. Hosting eligibility (Vercel Hobby) and a ₹0 persistent-worker host remain unresolved.
* No demo recording; human explain/modify/live-debug acceptance is pending for every assessment. Scores are the evaluator's.

**Product limitations**
* Logout, termination and role changes revoke access tokens **immediately** (session-bound token + per-request account check); password reset/change, MFA and account lockout are not implemented.
* Payroll: INR only, monthly periods, no tax slabs, full month for anyone employed in the period (no mid-month proration — policy decision), no supplementary run (void-and-re-run before export). Calculation inputs (including holidays and working days) are read in one repeatable-read snapshot and persisted (versioned) with the run; a retry after an *engine failure* reuses that snapshot, a *void* discards it.
* Attendance: one record per shift-day; auto-close closes at the scheduled shift end (overtime 0, flagged `auto_closed`); **a check-in made after the scheduled shift end is left open for a manual correction** (no invented minutes). DST policy: ambiguous wall times resolve to the first occurrence; non-existent (gap) times shift forward by the gap.
* Managers' scope is direct reports only; no half-days; leave cannot span calendar years.
* Frontend: tokens in `sessionStorage`, no CSP, simple CSS charts; Playwright is local-only (not in CI).
* Coverage is measured for the API only: statements 86.6 %, branches 79.7 %, functions 79.9 %, lines 89.6 % (`evidence/tests/api-coverage.txt`, measured after the final repairs); web/Python coverage is not measured.
* Full `npm audit` reports 4 moderate findings, all one dev-only chain: `esbuild <=0.24.2` inside drizzle-kit's legacy loader (dev-server request exposure; drizzle-kit is only run for `generate`/`check`, never as a server). Production dependencies: 0 vulnerabilities. The only offered fix downgrades drizzle-kit to 0.18.1 (breaking), so it is **accepted and documented**, not silenced.
* Side effect disclosed earlier: installing Playwright's Chromium garbage-collected an unused older Chromium revision in the shared `ms-playwright` cache.

* **Operations (production):** backups/monitoring workflows are real but only run on a schedule after PR #1 merges (default-branch rule); the notification-on-failure and approval-gated deploy paths have not been exercised; `VERCEL_TOKEN` is not configured; backups live only as 14-day encrypted GitHub artifacts of a public repository. See `docs/OPERATIONS.md`.
