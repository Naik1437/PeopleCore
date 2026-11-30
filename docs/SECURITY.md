# Security notes

**Authentication:** bcrypt password hashes; 15-minute HS256 access JWT; opaque 48-byte refresh tokens stored only as SHA-256 hashes; rotation on every refresh with atomic claim, reuse of a rotated token revokes the whole family; logout and termination revoke tokens; login rate-limited per IP (`LOGIN_RATE_LIMIT_PER_MIN`, default 10); user-enumeration resistant (dummy hash compare, generic error).

**Authorization (server-side only — hiding buttons is UX, not security):**
| Rule | Where | Test |
|---|---|---|
| Every `/api/v1` route except login/refresh/logout/webhook requires a valid token; unknown routes are 401 unauthenticated (no enumeration) | `app.ts` | route-contract test over all 60 registered operations |
| Salary data lives in separate tables; readable by self, payroll specialist, administrator **only** (HR officers and managers are denied) and denials are audited | `payroll.routes.ts` | `rbac.int.test.ts`, Incident 4 |
| Employee record: self / direct manager / HR; others get **404** (no existence leak) | `access.ts` | rbac, attendance, leave tests |
| Leave & correction decisions: direct manager or HR, never self, row-locked, single decision | `leave.routes.ts`, `attendance.routes.ts` | concurrent-approval tests |
| Documents: owner (if visibility `employee`) or HR/admin; managers and payroll never | `people.routes.ts` | `people.int.test.ts` |
| Payroll run/void/export, audit log, job recovery, analytics proxy: role-gated | routers | 403 matrices |
| Administrator accounts can only be created by administrators | `employees.routes.ts` | rbac |

**Input validation:** zod on every request body/query (API), Pydantic in Python services, DB `CHECK`/`UNIQUE`/exclusion constraints as the last line. Money is accepted only as decimal strings. Parameterised SQL everywhere (injection test in rbac suite). JSON body limit 1.5 MB (documents ≤ 1 MB after decode).

**Secrets:** only `.env.example` is committed; `.env` ignored; production deploy script refuses `change-me` values; service-to-service calls use `INTERNAL_SERVICE_TOKEN` (Python services refuse requests without it in production); webhook HMAC secret; logs redact tokens/passwords; audit metadata never contains amounts or document content.

**Transport/headers:** Caddy terminates TLS (internal CA locally, Let's Encrypt with a real domain), HSTS, `nosniff`, referrer policy; Helmet on the API; Next.js sets frame/nosniff headers. In the production override only the proxy is published — Postgres/Redis are unreachable from the host (verified: connection refused on the old DB port).

**Known trade-offs:** tokens are kept in `sessionStorage` (simpler than a cookie BFF; XSS would expose them — mitigated by short TTL, rotation, no inline HTML rendering of user content, React escaping); document storage is DB-backed and not application-level encrypted; no MFA; no CSP on the web app yet; leave/attendance clocks use the server clock only; `LOGIN_RATE_LIMIT_PER_MIN` is raised in the local `.env` for e2e runs (production default 10).

## Remediation additions (Message 4)
* **Least-privilege DB roles:** the `migrate` one-shot (owner credentials) runs migrations and provisions `peoplecore_app` (DML only; no DDL/superuser/createrole) and `peoplecore_analytics` (SELECT on employees, departments, attendance, holidays, leave only; read-only by default). API/worker/analytics containers no longer hold the bootstrap superuser. Verified by `remediation.int.test.ts` (DDL/role creation/salary/users/documents/writes denied).
* **Privilege escalation closed:** HR may only create `employee`/`manager` accounts; privileged roles and role changes are administrator-only and audited.
* **Access-token revocation:** every request re-checks that the account is active and the role is unchanged, so termination or role change takes effect immediately (no 15-minute window).
