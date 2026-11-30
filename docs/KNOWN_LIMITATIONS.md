# Known limitations and disclosures (doc §11-12) - reconciled with the repository and production state

**Integrations**
* **Email/calendar:** real SMTP + RFC 5545 invitations to a **sandbox** SMTP server (local Mailpit; hosted **Ethereal** in production) with synthetic `@peoplecore.test` recipients only. It is a sandbox, **not** a production mail/calendar provider; whether the evaluator accepts a sandbox as the required integration is **unconfirmed**.
* **Delivery guarantee is at-least-once, never exactly-once.** The outbox claim and fencing protect *database* state only. If a worker dies after the SMTP server accepted a message but before the row is marked sent, the row is redelivered. A stable `Message-ID` lets recipients de-duplicate; the Mailpit search-API check prevents the duplicate locally, but **Ethereal (production) has no such API**, so a duplicate message is possible in that narrow window.
* **Calendar semantics:** each approved leave creates an **all-day** event: `DTSTART;VALUE=DATE` = first leave day, `DTEND;VALUE=DATE` = day *after* the last leave day (exclusive), floating dates (no time zone, so the same calendar days everywhere), `ORGANIZER` = the approver, `ATTENDEE` = the employee (`PARTSTAT=ACCEPTED`), `UID` stable per leave. Import is verified with a real iCalendar parser (ical.js) in tests; it has not been imported into Outlook/Google (not available at no cost here).
* **Bank/payroll export:** permitted **mock** (labelled CSV, nothing transmitted). **Documents:** PostgreSQL `bytea` behind an access-controlled API (no object storage, no application-level encryption).

**Hosting, governance, operations (see `docs/OPERATIONS.md`, `DEPLOYMENT_CHECKLIST.md`)**
* **Production** runs on Vercel (Hobby), Neon (free) and a shared free Upstash Redis. Hobby is for personal/non-commercial use: eligibility for an employer assessment is **unconfirmed**; the Daemon quota (5 h CPU, 420 GB-h memory per month) and the shared 500K-commands/month Redis budget are **unverified over a full month**. Hosting choices need **evaluator approval** (doc §13).
* **Private database access:** Neon is reachable over the Internet with TLS and non-superuser credentials; no IP allow-list/private network exists on the free tier. Whether that satisfies "private database access" is an interpretation for the evaluator.
* **Governance:** the repository is **public**; `main` is protected (required checks, 1 approving review, admins included). **PR #1 has no independent review yet** and no payroll/migration owner review has happened; CODEOWNERS alone does not enforce it (`require_code_owner_reviews` is off).
* **Schedules are inactive.** GitHub runs `schedule`/`workflow_dispatch` only from the default branch; the backup, monitor and deploy workflows reach `main` only when PR #1 is merged. Runs so far are pull-request proofs.
* **Deploy workflow:** gated by the `production` environment reviewer (the owner; self-approval is allowed because there is no second collaborator) and pinned to the CI-tested commit SHA, but it has **never run**; the revision-verification step needs the new `/health` revision field, which exists only after the first approved deploy of the merged code.
* **Monitoring:** availability + worker heartbeat + queue health probes; the worker probe reports "SKIP (not deployed)" until the new endpoint is deployed. Notification and recovery are proven by a self-test on a dedicated label, not by an actual production outage. No login/payroll synthetic checks, no latency alerting.
* **Backups:** 14-day encrypted GitHub artifacts of a **public** repository (confidentiality = passphrase strength; synthetic data), no off-GitHub copy, no point-in-time recovery beyond Neon's own window.
* No demo recording; human explain/modify/live-debug acceptance is pending for every assessment. Scores are the evaluator's.

**Product limitations**
* Logout, termination and role changes revoke access tokens immediately; no password reset/change, MFA or lockout (rate limit only).
* Payroll: INR, monthly, no tax slabs, full month for anyone employed in the period; no supplementary run (void-and-re-run before export). Inputs (incl. holidays/working days) are read in one repeatable-read snapshot and persisted with the run.
* Attendance: one record per shift-day; auto-close at the scheduled shift end (0 overtime, flagged); a check-in after the scheduled end stays open for a manual correction. DST: ambiguous times -> first occurrence, gap times shift forward.
* Crash recovery is proven by a real `kill -9` of a payroll process in an isolated test (`crash.int.test.ts`); a *resurrected zombie* writer is covered by the claim-token fence design/tests but was not physically resurrected.
* Managers see direct reports only; no half-days; leave cannot span calendar years.
* Frontend: tokens in `sessionStorage`, no CSP; Playwright is local-only (not in CI).
* API coverage was measured earlier (statements 86.6 %, branches 79.7 %, lines 89.6 %); it was not re-measured after the newest changes. Full `npm audit` reports 4 moderate **dev-only** findings (esbuild inside drizzle-kit); production dependencies: 0.
* Side effect disclosed earlier: installing Playwright's Chromium garbage-collected an unused older Chromium revision in the shared `ms-playwright` cache.
