#!/usr/bin/env bash
# Runs every automated check and stores raw output under evidence/tests/. Requires: docker compose up -d (stack healthy), seeded DB.
set -uo pipefail
cd "$(dirname "$0")/.."; mkdir -p evidence/tests evidence/benchmarks
PY=".venv-py/Scripts/python"; [ -x "$PY" ] || PY=python
status=0
run() { name="$1"; shift; echo "== $name"; if "$@" >"evidence/tests/$name.log" 2>&1; then echo "   PASS"; else echo "   FAIL (see evidence/tests/$name.log)"; status=1; fi; }
run lint            npm run lint
run typecheck       npm run typecheck
run api-vitest      npm test -w apps/api
run web-vitest      npm test -w apps/web
run pytest-payroll  bash -c "cd services/payroll && ../../$PY -m pytest -q"
run pytest-analytics bash -c "cd services/analytics && ../../$PY -m pytest -q"
run bench-payroll   bash -c "cd services/payroll && ../../$PY benchmark.py | tee ../../evidence/benchmarks/payroll-benchmark.json"
run playwright      bash -c "cd apps/web && npx playwright test"
run docs-gen        npm run docs:gen -w apps/api
exit $status
