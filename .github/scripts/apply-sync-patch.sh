#!/usr/bin/env bash
# Stages the patch made by the registry sync job. That job runs npm packages, so the patch is not trusted:
# only regular registry data files and the two generated pages may change.
set -euo pipefail
export LC_ALL=C

git apply --index --binary "$1"
changes="$(mktemp)"
git diff --cached --raw --no-renames -z > "$changes"

refused=0
while IFS= read -r -d '' meta && IFS= read -r -d '' file; do
  read -r _ mode _ <<< "$meta"
  if [[ "$mode" != 100644 && "$mode" != 000000 ]] ||
     [[ ! "$file" =~ ^(README\.md|LEADERBOARD\.md|registry/sync-state\.json|registry/servers/[A-Za-z0-9][A-Za-z0-9._-]*\.json)$ ]]; then
    printf 'Refused change: %q (mode %s)\n' "$file" "$mode" >&2
    refused=1
  fi
done < "$changes"

if [[ "$refused" != 0 ]]; then
  git reset --quiet --hard
  exit 1
fi
