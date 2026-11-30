# Production operations (free GitHub Actions + Vercel/Neon)

Production: https://peoplecore-eight.vercel.app. Workflows live in `.github/workflows/`; they were first exercised by real runs on the PR branch (evidence: `evidence/ops/github-ops-workflows-run.txt`).

| Concern | Implementation | Verified |
|---|---|---|
| **Encrypted backups** | `neon-backup.yml`: daily 21:17 UTC (+ manual). `pg_dump -Fc` of Neon via the `postgres:18-alpine` image, encrypted **immediately** with AES-256-CBC + PBKDF2 (600k iterations) using the `BACKUP_PASSPHRASE` repo secret; only the encrypted file is uploaded as an artifact (retention **14 days** = rolling retention). The artifact starts with the OpenSSL `Salted__` header (checked after download) | run 46398106214: 118,080-byte encrypted file |
| **Restore verification** | same job decrypts the encrypted file, restores into a scratch PostgreSQL 18 container and compares per-table content hashes (incl. document bytes), constraint and index definition hashes with the source (`scripts/ops/manifest.sql`; tables that changed during the dump are listed and excluded) | 28 stable hashes identical; users=5, employees=40, payslips=5; payslip invariant violations=0; `RESTORE VERIFIED` |
| **Health monitoring** | `prod-monitor.yml`: every 15 min — web home, `/health`, `/ready` (Postgres + Redis), `/docs/`, HSTS; 3 tries per probe for cold starts | run 46398106149: all 5 probes OK |
| **Failure notification** | on failure the monitor opens/updates one issue labelled `prod-down` (GitHub emails the owner/watchers) and closes it on recovery; a failed backup opens an `ops` issue | **not exercised** (issue steps are skipped on PR runs; no failure was injected) |
| **Approval-gated deploy** | `deploy-production.yml`: triggers only after `CI` succeeds on `main` (or manual dispatch from `main`), then waits for the **`production` environment required reviewer** (owner `Naik1437`; deploy branches limited to protected branches). The placeholder deploy job was removed from `ci.yml` | **not exercised** |

## Hard facts and limits
- **Scheduled and dispatch triggers run only from the default branch.** Until PR #1 is merged (requires an independent reviewer — not bypassed), the daily backup and 15-minute monitor will **not** run on a schedule; the runs above were PR-triggered proofs.
- **Deploy needs a `VERCEL_TOKEN` repository secret** that only the owner can create in the Vercel dashboard (the CLI cannot mint tokens). Until then the deploy job stops with a clear error. `VERCEL_ORG_ID`/`VERCEL_PROJECT_ID` are set as repository variables.
- The repository is **public**: artifacts of a public repo are downloadable by anyone. Backups are therefore encrypted before leaving the database; confidentiality depends on the strength of `BACKUP_PASSPHRASE` (32 random bytes; also kept in the git-ignored `.env.vercel.local`). Data is synthetic. Retention is 14 days only; no off-GitHub copy, no point-in-time recovery beyond Neon's own free window.
- GitHub Actions free limits apply (a public repo has no minute cap, but jobs can be delayed; the 15-minute cron may be throttled). Cold starts can exceed 10 s, hence the retries.
- Monitoring checks availability only (no login, payroll or worker-queue checks, no latency alerting). Self-review of the environment approval by the owner is allowed (`prevent_self_review=false`) because no second collaborator exists; an independent approver is better.
- Restore procedure (manual): download the artifact, `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in <file> | pg_restore -d <target> --no-owner`.
