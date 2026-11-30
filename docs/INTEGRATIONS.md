# Integrations (Assessment 08)

> **Update:** email/calendar now use real SMTP (+ ICS invitations) against a local **sandbox** (Mailpit; accepts only synthetic `@peoplecore.test`, never relays, idempotent by Message-ID via the sandbox search API). It is a sandbox, not a production provider; the bank export remains a permitted **mock**. Evaluator acceptance of the sandbox is still required. Adapter: `apps/api/src/jobs/provider.ts`; tests: `reliability.int.test.ts`; drill: `scripts/worker-restart-drill.sh`.


Nothing in PeopleCore contacts a real mail, calendar, storage or banking provider, and no real payroll or banking instruction can be produced. These are labelled in the UI, the CSV and the database.

| Integration | What is real | What is mocked |
|---|---|---|
| Email + calendar | transactional **outbox** (`outbox` table, written in the same transaction as the business change, `UNIQUE(idempotency_key)`), BullMQ delivery with 3 attempts + exponential backoff, scheduled sweep (every 60 s), attempt counter, failure persistence, HMAC-verified delivery webhook | the provider call (`mockProviderSend`) — returns `mock-<kind>-<id>`; can be told to fail N times (`simulate_failures`) for drills |
| Secure document storage | access-controlled API, private (no public URLs), MIME allow-list, magic-byte check, 1 MB cap, per-document visibility (`employee` / `hr_only`), audit of every read/denial, `no-store` + `nosniff` headers | storage backend is a PostgreSQL `bytea` column (an S3-compatible adapter would replace it) — **no encryption at rest beyond disk/DB-level** |
| Payroll/bank export | CSV generation, idempotent per run (`bank_exports UNIQUE(run_id)`), SHA-256 checksum header, payments flagged `exported` | the file is headed `# MOCK BANK FILE - SYNTHETIC DATA - NOT A REAL PAYMENT INSTRUCTION`; account refs are `MOCK-ACCT-<code>`; it is never sent anywhere |

## Reliability rules implemented
* **Idempotency:** same key ⇒ one outbox row; delivery of an already `sent` row is skipped (attempt counter unchanged); webhook events de-duplicated by `eventId`.
* **Retries:** only the delivery step is retried (safe because of the `sent` guard); payroll is never retried blindly (period-unique claim).
* **Timeouts:** engine 10 s, analytics 8 s per call (AbortSignal).
* **Webhook verification:** `x-signature: sha256=<hex HMAC of raw body>` with `WEBHOOK_SECRET`, constant-time compare; 401 otherwise.
* **Failure persistence & recovery:** jobs that exhaust retries are stored in `job_failures`; `POST /admin/job-failures/{id}/retry` (administrator, audited, atomic claim so it cannot be replayed twice, allow-list of replayable job names).
* **Scheduled jobs:** `outbox.sweep` (60 s) and `attendance.autoclose` (hourly) registered idempotently with BullMQ job schedulers in the persistent worker container.

Live evidence: after the Playwright runs the worker had delivered 35 mock messages and generated one export (35 `sent` outbox rows, 1 `bank_exports`, 5 payments `exported`). Tests: `apps/api/test/jobs.int.test.ts`, `payroll.int.test.ts` (export), `incidents.int.test.ts` (failed job recovery).


## Calendar and delivery semantics (final round)
- Approved leave -> outbox row with a **structured payload** (`startDate`, `endDate`, organizer = approver, attendee = employee). `apps/api/src/jobs/ics.ts` builds an all-day `VEVENT` (`DTSTART;VALUE=DATE`, exclusive `DTEND;VALUE=DATE`, `ORGANIZER`, `ATTENDEE`, stable `UID`, `TRANSP:OPAQUE`, CRLF, 75-octet folding). Calendar messages without structured dates are refused. Tests parse the invitation with ical.js, including one pulled back out of the SMTP sandbox (`ics.int.test.ts`).
- **At-least-once delivery only** (see KNOWN_LIMITATIONS): never described as exactly-once.
