#!/usr/bin/env bash
# Merges Ken Kai's Roamies (upstream/main) into a new branch made from the current one, keeping every change of ours.
# Usage: jason/sync-merge.sh <upstream-git-url>      (run in a clean checkout of main, with git user.name/email set)
# Prints key=value lines (also appended to $GITHUB_OUTPUT when set):
#   status=uptodate   nothing new upstream
#   status=merged     merged cleanly, now on the new branch
#   status=conflict   the merge needs a person; nothing was changed (the checkout is back on the starting branch)
#   branch=sync/upstream-<date>-<upstream sha>     (the branch name to use for a pull request)
#   upstream_sha=<short sha of upstream/main>
set -euo pipefail
URL="${1:?usage: sync-merge.sh <upstream-git-url>}"
START="$(git rev-parse --abbrev-ref HEAD)"

if git remote get-url upstream >/dev/null 2>&1; then git remote set-url upstream "$URL"; else git remote add upstream "$URL"; fi
# No tags: Ken's version tags must not appear in this repository.
git fetch --no-tags --quiet upstream main

SHA="$(git rev-parse --short upstream/main)"
BRANCH="sync/upstream-$(date -u +%Y%m%d)-$SHA"
out() { echo "$1"; [ -z "${GITHUB_OUTPUT:-}" ] || echo "$1" >> "$GITHUB_OUTPUT"; }
out "upstream_sha=$SHA"
out "branch=$BRANCH"

if git merge-base --is-ancestor upstream/main HEAD; then
  out "status=uptodate"
  exit 0
fi

git checkout -q -b "$BRANCH"
if git merge --no-ff --no-edit -m "Merge upstream KenKaiii/Roamies ($SHA)" upstream/main >/dev/null 2>&1; then
  out "status=merged"
else
  git merge --abort 2>/dev/null || true
  git checkout -q "$START"
  git branch -q -D "$BRANCH"
  out "status=conflict"
fi
