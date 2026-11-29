# Deployment Checklist & Free-Tier Feasibility

Researched 2026-11-30 from vendor docs/search results (figures change; re-check before relying on them).

| Component | Candidate | Verified facts | Fit |
|-----------|-----------|----------------|-----|
| Next.js web | Vercel Hobby | Free; **non-commercial/personal use only** (acceptable for an educational assessment); functions max 300 s, 2 GB, 250 MB bundle; 1 concurrent build; crons limited to once/day | ✅ |
| Express API | Vercel Hobby (serverless function) | Express supported as a function; no persistent process, so no long-lived workers/WebSocket | ✅ for request/response |
| PostgreSQL | Neon Free | 1 GB/project, 100 CU-hours/month, scale-to-zero after 5 min, no overage billing (writes fail at cap) | ✅ |
| Redis | Upstash Free | 256 MB, **500K commands/month**, no card | ⚠️ BullMQ polling is command-heavy; keep `drainDelay` high, queue use light |
| FastAPI x2 | Render free web service | Free web services supported, no card; sleeps after 15 min idle (cold start ≤ ~1 min); 750 instance-hours/month **shared** across services; **no free background workers** | ⚠️ two services share hours; cold starts |
| Persistent worker / scheduled jobs | none free & managed | Render free has no workers; Vercel Hobby cron = daily only | ❌ → use Vercel daily cron + manual "drain" endpoint; Docker worker is local-only |
| Free VM alternative | Oracle Cloud Always Free | Requires credit/debit card verification (and reported idle reclamation) | ⛔ excluded: card = external approval/billing risk |

**Conclusion:** a complete free managed deployment is feasible for web, API, DB, cache and Python services, with two honest limitations: (1) no always-on worker, (2) cold starts on Render. Local Docker Compose is **not** claimed as public cloud deployment. HTTPS on `*.vercel.app` / `*.onrender.com` is automatic; custom DNS is optional (a free domain is not guaranteed).

## Steps (not yet executed — each needs owner authorization)
- [ ] Create GitHub repo (owner `Naik1437`), push `main` (do **not** include `project 7.docx`; it is git-ignored)
- [ ] Branch protection on `main`: PR + 1 review + CODEOWNERS + checks `node, python, security, docker`
- [ ] Environment `production` with required reviewers (gates `deploy` job)
- [ ] Neon: new isolated project `peoplecore` → `DATABASE_URL` (pooled) as Vercel secret; run `npm run db:migrate`
- [ ] Upstash: new Redis DB `peoplecore` → `REDIS_URL` (TLS)
- [ ] Render: two free web services from `services/payroll`, `services/analytics`
- [ ] Vercel: new projects `peoplecore-web`, `peoplecore-api` (never link to prior projects); env vars via `vercel env add`
- [ ] Verify HTTPS, `/ready`, login on public URLs; record evidence in `evidence/A14/`
- [ ] Encrypted backup + restore verification against Neon dump (local procedure already proven: `scripts/backup.sh`, `scripts/restore-verify.sh`)

## Done locally (verified)
- [x] Compose stack healthy with limited build concurrency (`COMPOSE_PARALLEL_LIMIT=2`)
- [x] Caddy reverse proxy + internal-CA HTTPS (`--profile proxy`, https://localhost:8471)
- [x] Encrypted backup + restore verification (AES-256, scratch DB, row-count check, retention `BACKUP_KEEP`)
