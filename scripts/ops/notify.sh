#!/usr/bin/env bash
# Incident notification helper (GitHub issues; GitHub emails the owner/watchers). Idempotent: one open issue per label.
#   notify.sh open  <label> <title> <body>   -> create the issue, or comment on the open one
#   notify.sh close <label> <comment> [number] -> close that issue (authoritative) or every open issue with the label
set -euo pipefail
action=$1; label=$2
gh label create "$label" --color B60205 --description "Ops monitor" 2>/dev/null || true
case "$action" in
  open)
    title=$3; body=$4
    n=$(gh issue list --label "$label" --state open --json number -q '.[0].number')
    if [ -n "$n" ]; then gh issue comment "$n" --body "$body"; echo "commented on #$n"; else n=$(gh issue create --label "$label" --title "$title" --body "$body" | grep -oE '[0-9]+$'); echo "opened #$n"; fi ;;
  close)
    comment=$3
    if [ -n "${4:-}" ]; then gh issue close "$4" --comment "$comment"; echo "closed #$4"; exit 0; fi   # by number: authoritative (the list/search index can lag)
    for n in $(gh issue list --label "$label" --state open --json number -q '.[].number'); do gh issue close "$n" --comment "$comment"; echo "closed #$n"; done ;;
esac
