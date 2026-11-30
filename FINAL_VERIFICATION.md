# PeopleCore final independent verification

Verified 2026-11-30 against commit **a69f8c6b613d261c189815acb8fd9f92ac14b9ac**. Previous score: 997/1500. **Final provisional estimate: 1155/1500 (77.00%). Submission status: NOT READY for an unconditional claim that all 15 assessments are complete.** The project is materially improved and suitable for a local technical review, but mandatory operational, governance, integration and evidence gaps remain.

## Scope and scoring

Read the original `project 7.docx` programmatically, the 430-row requirement matrix, prior independent audit and `AUDIT_REMEDIATION.md`; checked repairs in actual source, migrations, test files, saved evidence, live services and GitHub. Used the original rubric: functional 30, architecture 25, code quality 15, testing 15, documentation/demonstration 15. These are conservative independent estimates, not the evaluator's final grades or a completion percentage. Missing mandatory deliverables are not waived by a high average.

One consolidated pass; ₹0 additional expenditure. No builds, installs, suite reruns, database resets, source changes, commits, pushes or cloud provisioning. Only this report was created. Fresh login/security probes issued tokens and denial audit records; no demonstration business records were edited. Existing regression suites that reset payroll months were deliberately not rerun against the demo database.

| # | Assessment | Functional /30 | Architecture /25 | Quality /15 | Testing /15 | Docs/demo /15 | Total /100 | Basis and remaining deduction |
|---|---|---:|---:|---:|---:|---:|---:|---|
|01|HRMS frontend|27|22|13|13|9|84|Five role screens/workflows, validation, historical browser evidence; admin role form added; human demo pending|
|02|HRMS backend APIs|27|23|13|13|9|85|61 operations, admin-only roles, stronger auth; failed-job/webhook outage defects remain|
|03|HR database model|28|23|13|13|8|85|Four applied migrations, constraints, runtime roles, sequence allocator; seed recovery/reproducibility not closed|
|04|HR data security|27|22|13|13|9|84|Critical prior escalation/superuser findings repaired; fresh RBAC/permissions verified; logout access-token window and limited history scan remain|
|05|Python payroll engine|29|24|14|14|9|90|Decimal and explicit rounding; 22 CI tests, benchmark, five stored input replays match|
|06|FastAPI workforce analytics|28|23|13|13|9|86|Live Express integration, real calculations, restricted analytics role, 20 CI tests|
|07|Attendance and leave engine|27|22|13|13|9|84|Reservation lock, date validation, shift-aware auto-close repaired; DST ambiguity policy and process boundaries incompletely demonstrated|
|08|HR third-party integrations|21|20|12|10|7|70|Private documents, mock bank export, concurrency claim/reconciliation; email/calendar remain mock, recovery gaps below|
|09|Docker HRMS stack|27|22|13|13|8|83|CI Docker build/smoke passed, live endpoints/worker available; staging and fresh local container inventory unverified|
|10|Git/payroll governance|11|13|10|5|9|48|Repository and traceable repair commits now published; protection/reviews absent|
|11|HRMS CI/CD|21|20|12|12|8|73|Real green CI including scans/build/migrations; deploy echo only, no approval rules, no staging deployment|
|12|Payroll and HR testing|28|22|13|14|9|86|201 API/24 web/42 Python CI passes and coverage artifact; process-kill/queue-outage recovery coverage incomplete|
|13|HRMS API documentation|22|19|12|10|9|72|61 operations, improved statuses/Postman; generic field/response schemas and permissive assertions remain|
|14|Secure HRMS deployment|10|14|10|5|6|45|Local TLS/HSTS and backup scripts; no public deployment, hosted controls or independently captured restore run|
|15|HRMS incident simulation|26|21|12|12|9|80|Five drills, regression coverage and lease recovery; real process restart/outage and human live-debug demonstration pending|
| |**Total**| | | | | |**1155/1500**|**77.00%; +158 points from the prior estimate**|

## Independently verified evidence

### GitHub CI and governance

[CI run 46356993457](https://github.com/Naik1437/PeopleCore/actions/runs/46356993457) is completed/success, triggered by push at 2026-11-30 05:02:42 UTC, with head SHA matching the full local HEAD above. Verified through GitHub connector job/step/log responses and read-only GitHub API requests, rather than trusting the reported green badge.

- `node` job 141643290717: lint, typecheck, migration/role provisioning validation, tests and build succeeded. Logs show **201 API tests /12 files** and **24 web tests /2 files** passed.
- Python jobs 141643290417 and 141643290658: **22 payroll** and **20 analytics** tests passed, one warning each.
- `security` job 141643290641: production npm audit reported **0 vulnerabilities**, pip-audit **no known vulnerabilities**, gitleaks **no leaks found**. Installation logs also report **4 moderate vulnerabilities**; the production-only scan does not establish that development dependencies are clean. Gitleaks explicitly scanned **1 commit**, with checkout `fetch-depth: 1` and `--log-opts=-1`; this is not full-history secret assurance. SARIF artifact 15348588520 exists.
- `docker` job 141643900061: image builds and stack smoke step succeeded; logs contain successful API readiness plus web/payroll/analytics health responses. This supports CI stack operation; the smoke script does not independently assert persistent-worker health or test the production override.
- `deploy` job 141644570784 succeeded only because `.github/workflows/ci.yml:112–113` prints “Deployment not yet configured”. **No deployment occurred.** GitHub API reports `production.protection_rules=[]`: there are no environment approval rules.
- Repository is **private**, default branch main. Branch-protection API returns **403: Upgrade to GitHub Pro or make this repository public to enable this feature**. No PR records were returned by the all-state PR query; no actual peer review was evidenced. CODEOWNERS is configuration, not enforcement.

The local working tree was clean at the start. Remote is [Naik1437/PeopleCore](https://github.com/Naik1437/PeopleCore); six commits are present, including repair `08a7374`, CI fix `683a046`, and current `a69f8c6`. The earlier “not pushed / CI never run” documentation is now stale.

### Fresh checks against existing runtime

All fresh assertions below passed; no full test suite was rerun:

- Four HTTP health probes: API `/ready` reports PostgreSQL/Redis OK; web, payroll and analytics health all **200**.
- Five demo-role logins **5/5**; employee self/payroll/admin salary access and HR/manager denial **5/5**; analytics HR/admin access and other-role denial **5/5**.
- Three attempted HR account creations for payroll specialist, HR officer and administrator all **403** before creation: the original critical escalation is closed for these paths.
- One employee-visible private document sampled across five roles: owner/HR/admin **200**, manager/payroll **404**. HR-only and foreign-employee samples were not freshly repeated.
- Replayed **five persisted payslip inputs** through the existing Python calculation endpoint; every gross/net exactly matched stored decimal strings. Query found **no duplicate employee/period payslips** in current data. Concurrency proof comes from inspected source and passing CI tests, not from this absence-of-duplicates query alone.
- **Four** migration rows are applied. Connected as both runtime database principals and queried effective privileges: neither is superuser/createdb/createrole; neither can CREATE in public schema. App role can update employee data and read salary/documents, as required for the primary API. Analytics role cannot update employees or read salary/documents. Active PostgreSQL application session uses `peoplecore_app`; the auditor's owner connection is separate. Compose specifies restricted roles for API/worker/analytics (`docker-compose.yml:48–49,69,89`).
- BullMQ reports **1 connected worker**, **348 completed**, **2 delayed**, **0 failed/waiting/active** at sampling. Current worker availability is verified; restart durability/failure replay was not freshly induced.
- `https://localhost:8471` returned **200** with HSTS `max-age=31536000`. Certificate issuer is **Caddy Local Authority - ECC Intermediate**. Probe deliberately disabled trust verification for this internal CA: this is local TLS, not public/trusted cloud deployment.

The Docker executable is still unavailable in this audit shell and its standard installation path is absent. No fresh local `docker ps` or container image/source identity verification is claimed. Endpoint, DB and queue observations plus genuine CI Docker logs are the available evidence.

### Existing local artifacts, inspected rather than re-executed

`evidence/tests/api-vitest.log`: 201 passed; `web-vitest.log`: 24; pytest payroll/analytics logs: 22/20. Coverage `api-coverage.txt`: **84.68% statements, 78.14% branches, 78.27% functions, 87.73% lines**. Coverage is saved local evidence, not a CI coverage gate.

`evidence/e2e/playwright-results.json`: **28 expected**, no skipped/unexpected/flaky, 2026-11-30 04:17:20 UTC; includes 17 workflows and 11 screenshot cases. HTTPS JSON: **17 expected**, no skipped/unexpected/flaky, but dated **2026-11-29 19:44:13 UTC**, before remediation. It must not be described as a fresh HTTPS regression of the repaired commit. Screenshots exist. Browser tests are not in CI.

Newman saved log: **61 requests/assertions, 0 failures**. This does not prove 61 successful business operations: the generator accepts success or broadly documented errors, including 401/403/404/429 (`apps/api/src/apiSpec.ts:83,124`). No explicit skipped tests were identified in inspected required tests/artifacts.

Two encrypted backup files exist, latest `backups/peoplecore-20261130T040937Z.dump.enc`, 206,880 bytes. Restore execution is asserted in AUDIT_REMEDIATION.md but no dedicated captured restore output was found in evidence. No restore was rerun or production data changed during this verification.

## Disposition of the previous 19 findings

| Prior finding | Final disposition and actual support |
|---|---|
|1 HR privilege escalation|**Closed for inspected paths:** guard at `employees.routes.ts:100–101`, CI regression and fresh 403 probes.|
|2 Runtime superuser|**Closed for inspected runtime/configuration:** `src/db/roles.ts`, Compose overrides, fresh role/privilege queries; CI denial tests.|
|3 Stranded payroll processing|**Implemented/tested by stale-state simulation:** lease/reclaim/claim-token fence at `payroll.service.ts:46–58,95–96`; no real process-kill/zombie execution test.|
|4 Lost export enqueue|**Implemented/tested reconciliation:** replay re-enqueues; `jobs/handlers.ts:79` finds missing exports; `worker.ts:22–25` schedules them. Failed reconciler jobs still need controlled recovery.|
|5 Concurrent outbox delivery|**Closed for fast mock concurrency, partial for real delivery:** atomic 60-second claim and deterministic mock reference (`jobs/handlers.ts:14–37`), six-way regression passes in CI. No real provider deduplication is proven.|
|6 Disable/logout token revocation|**Disable/role-change fixed:** DB active/role checked on each request (`middleware/auth.ts:17–20`); CI termination/role regressions. Logout still revokes refresh tokens only; active-account access JWT lasts up to 15 minutes.|
|7 Input consistency/history|**Partly fixed:** repeatable-read snapshot and terminated-period eligibility (`payroll.service.ts:61–86`). Holidays/period working days are outside that snapshot; failed/void reruns read current inputs. Successful saved payslips remain reproducible.|
|8 Leave reservation race|**Closed in code/CI:** shared balance row `FOR UPDATE` at `leave.routes.ts:60`; disjoint concurrent-request regression.|
|9 Correction calendar mismatch|**Closed in code/CI:** future-instant and shift-day checks (`attendance.routes.ts:111–114`), retained approval ownership rules.|
|10 Hardcoded auto-close|**Substantially fixed:** uses actual shift end and recalculates minutes (`jobs/handlers.ts:64–74`), night-shift regression. Edge fallback still adds one minute if check-in is after scheduled end (`:70`); not a complete no-fabrication policy.|
|11 Mock email/calendar|**Open:** no provider/sandbox integration or evaluator acceptance evidenced.|
|12 Roles workflow|**Implemented:** admin-only audited role API (`employees.routes.ts:131–141`) and admin form (`apps/web/src/app/app/admin/page.tsx:17–31`), backend CI regressions. New form lacks specific browser workflow evidence.|
|13 Docs/Postman|**Partly fixed:** statuses improved; request field validation/response schemas remain generic and assertions permissive.|
|14 Employee codes/seed|**Allocator fixed for tested concurrency:** sequence plus six parallel hire test. Seed remains clock-relative/single-sentinel (`db/seed.ts:11–12,57–58`); interrupted seed reproducibility unproven.|
|15 Governance|**Partly closed:** GitHub repository/commits exist. Branch protection, payroll/migration peer review and enforcement remain blocked/missing.|
|16 CI/CD|**CI/scans/build evidence closed. Deployment/approval/staging still open.**|
|17 Public deployment|**Open.**|
|18 Restore assurance|**Improved, not fully independently verified:** trap, structure count comparison, net invariant and relation query exist (`restore-verify.sh:7–21`). Full content comparison and saved restore-run evidence remain absent.|
|19 Evidence|**Partly closed:** real CI, coverage, updated HTTP Playwright evidence. Demo/scheduled review and public operations evidence remain open; several documents remain stale.|

## Remaining mandatory gaps and residual defects

**HIGH — failed-job recovery can permanently lose a retry.** `apps/api/src/modules/admin/admin.routes.ts:48–50` marks the failure resolved before `queue.add`. Redis outage/process death between those operations leaves no queued replay and rejects another attempt as ALREADY_RESOLVED. This violates controlled recovery/reliability requirements in assessments 08/15 and DOCX section 5. Source-confirmed failure sequence; not injected into demonstration data. Use a durable retry intent/recovery state and test enqueue failure and process interruption.

**HIGH — webhook processing is not atomic.** `admin.routes.ts:78–83` inserts the event deduplication record separately from the outbox delivery-state update. A failure between them causes replay to be acknowledged as duplicate without applying the update. Commit both in one transaction and regression-test the interruption. This limits the claim of safe idempotent integration.

**HIGH — mandatory external integration remains incomplete.** Email/calendar is still a pure mock (`jobs/handlers.ts:11–17`, `docs/KNOWN_LIMITATIONS.md:3`). The brief explicitly permits a mock bank export, but email/calendar acceptance has not been waived. Synthetic sandbox integration or written evaluator acceptance is required; do not send real payroll/bank instructions.

**HIGH — governance and deployment acceptance are unmet.** Private-repository protection is plan-blocked; real payroll/migration review absent; production environment unprotected. No public application/API URL, DNS/public TLS, approved always-on worker hosting, hosted private DB/secret handling/monitoring evidence or real approval-controlled deployment. No separate staging demonstration. Local Compose, internal-CA TLS and a successful echo job do not satisfy assessments 09/10/11/14 in full.

**MEDIUM — payroll reproducibility is only partly closed.** Holiday read and persisted working-day denominator (`payroll.service.ts:35–43`) are outside the repeatable-read input transaction; holiday changes can yield an inconsistent denominator and unpaid-leave count. Failed/void attempts do not persist a reusable input snapshot. Define/version the calculation inputs and policy. Mid-month full salary is a disclosed policy decision, not an independently mandated proration feature.

**MEDIUM — recovery and restore evidence limits.** The lease regression ages a timestamp and verifies token replacement; it does not execute a zombie writer or restart a worker. A deterministic mock reference is not proof that a real provider sends once. Outbox completion/failure updates lack a claim-token fence after expiry (`jobs/handlers.ts:34,37`). Capture focused isolated outage/restart regressions. Restore script computes data totals but only compares constraint/index counts and checks a net invariant/users>0; it does not assert document bytes/content or source snapshot equality. Identical counts do not prove identical constraint/index definitions. Preserve a real scratch-restore log and snapshot manifest. Backup scheduling, off-host retention and hosted restoration are unproven.

**MEDIUM — required documentation/evidence needs reconciliation.** OpenAPI bodies remain bare object schemas and success responses lack typed payloads (`apiSpec.ts:89–106`); Postman errors can count as success. Seed interrupted-run safety is unproven. No demo recording or scheduled live-demonstration evidence; human architecture explanation/change/debug acceptance remains pending for all assessments. ASSESSMENT_MATRIX.md still says CI never ran, three migrations and missing roles; KNOWN_LIMITATIONS and incident runbook still describe nine-hour auto-close/manual stuck-run SQL; DEPLOYMENT_CHECKLIST still says nothing pushed. Replace obsolete instructions so operators do not bypass fencing with stale SQL.

**MEDIUM — secret-history assurance remains incomplete.** Current CI scanned one commit only. A clean result cannot establish that earlier committed credentials were removed from history. Scan full history once without exposing discovered values, assess any findings, and address actual secrets if found. Four moderate installation findings also need classification; no claim of a vulnerability-free whole toolchain is supported.

DST gap/overlap policy and reproducible seed scenarios deserve focused coverage. MFA, tax slabs, password reset, half-days and geographic checks are not explicit mandatory objectives and are not standalone rejection grounds here. Existing synthetic data and configurable payroll are appropriate.

The CSV still counts **254 VERIFIED /108 IMPLEMENTED /36 PENDING /32 BLOCKED**; its rule-based labels and stale GitHub/CI blockers are not independent acceptance counts. No requirement completion percentage is inferred from them.

## Minimal remaining actions and exact readiness gate

1. Repair the two atomicity defects in failed-job retry and webhook processing; add isolated outage regressions. Close the remaining payroll input snapshot inconsistency and define auto-close/claim-expiry behavior.
2. Complete validation/response contracts and meaningful collection assertions; reconcile the matrix, limitations, deployment checklist and incident instructions with this commit. Record one isolated worker-restart/recovery and scratch-restore demonstration; retain full-history scan evidence.
3. Obtain evaluator acceptance of mock email/calendar or provide a synthetic sandbox adapter. Arrange the learner's required short demo/live review.
4. Resolve repository governance without assuming a paid plan: the owner/evaluator must approve a permitted visibility/organization option or an explicit exception; obtain real review and enforce protections. Do not make the private repository public without authorization. Configure genuine deployment reviewers when the selected plan permits.
5. Supply an evaluator-approved ₹0 hosting arrangement that supports the persistent worker and all services, then replace the echo deployment and capture staging/public HTTPS, private DB, secrets, backups/restore, retention and monitoring evidence. If no compliant ₹0 option is available, record a hosting blocker and obtain a written exception; do not label local-only operation a deployment.

**Final readiness:** local implementation and CI are demonstrable, and the two prior critical findings are substantially repaired. **The complete company submission is not ready:** mandatory governance, integration/deployment deliverables, recovery defects and human demonstration are still unresolved. No 95–100% or “all 15 complete” claim is justified. Verification is complete; no repairs or additional audit loop were performed.
