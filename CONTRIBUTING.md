# Contributing / Git governance

- **Branches:** `main` is protected and always deployable. Work on `feat/<req-id>-<slug>`, `fix/...`, `chore/...`; release via annotated tags `vMAJOR.MINOR.PATCH`.
- **Commits:** Conventional Commits (`feat(payroll): ...`) and reference requirement IDs from the traceability matrix.
- **Reviews:** CODEOWNERS enforces owner review on `services/payroll/`, `apps/api/drizzle/` (migrations) and `.github/`.
- **Migrations:** generated with `npm run db:generate -w apps/api`, reviewed as SQL, never edited after merge; CI applies them twice on an empty DB.
- **Release notes:** every release adds a dated section in `CHANGELOG.md`.
- **Required branch protection (apply on GitHub once the repo is pushed — see DEPLOYMENT_CHECKLIST.md):** PR required, 1 approving review, CODEOWNERS review, status checks `node`, `python`, `security`, `docker`, no force-push.
- **Secrets:** only `.env.example` is committed. `.env` is git-ignored; gitleaks runs in CI.
