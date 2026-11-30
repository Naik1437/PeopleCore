# Known limitations and disclosures (doc §11–12)

**Mocks (clearly labelled, never presented as production integrations; evaluator acceptance of the mocked email/calendar is still REQUIRED and unobtained):** email, calendar, document-storage backend (Postgres `bytea`), delivery webhook provider, bank/payroll export file and payments. No real money, messages or banking data exist.

**Not done / not verified**
* Nothing is pushed to GitHub: CI has **never run**; branch protection, required reviews, `production` environment approvers, gitleaks/audit job results, peer-review evidence are all unverified.
* No public deployment, public HTTPS certificate, DNS, or hosted monitoring. Free hosting for a **persistent worker** has not been found (see DEPLOYMENT_CHECKLIST.md); Vercel Hobby eligibility for an employer assessment is unconfirmed.
* API coverage measured once (statements 84.7%, branches 78.1%, lines 87.7%; `evidence/tests/api-coverage.txt`); web/Python coverage not measured.
* No demo recording; "explain and modify during review" is human-dependent.

**Product limitations**
* Password reset/change, MFA and account-lockout are not implemented (rate-limit only; not mandated by the brief). Role changes are administrator-only via `PATCH /accounts/{employeeId}/role`.
* Payroll: single currency (INR), monthly periods only; no tax slabs/statutory rules (deductions are configured components); no supplementary/arrears run — corrections are void-and-re-run before export; stale `processing` payroll runs are recovered by a fenced lease (`PAYROLL_LEASE_SECONDS`, default 300 s) on the next request; overtime needs no approval step; half-day leave not supported; leave cannot span calendar years (split requests).
* Attendance: one record per shift-day; auto-close assumes 9 h; no geo/device checks; server clock only.
* Authorization of managers is **direct reports only** (no transitive hierarchy scope).
* Frontend: tokens in `sessionStorage`; no CSP; analytics charts are simple CSS bars; German/i18n not supported; Playwright is not yet part of CI.
* Seed attendance covers ~26 of ~37 current employees, so demo attendance rate is ~66% by construction.
* Side effect to disclose: installing Playwright's Chromium garbage-collected an unused older Chromium revision in the shared `ms-playwright` cache on this laptop (no project files touched).
