#!/usr/bin/env bash
# Prints the newest commit of main whose run of ci.yml passed, which ci.yml's
# changes job has changes.sh compare a push to main with: not with the commit
# before the push, as that one's run may have been dropped for this one, or
# have failed, and what it changed would never be checked. Where there is
# none, GitHub doesn't answer, or main was moved back behind it, it prints
# nothing, and changes.sh then has all checked. For a pull request, which has
# its base, and weekly too.
# Run in the checkout, with all its commits, and gh with its GH_TOKEN.
set -eo pipefail

[[ "$GITHUB_EVENT_NAME" == push ]] || exit 0

runs="repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs"
passed=$(gh api "$runs?branch=main&event=push&status=success&per_page=1" \
  --jq '.workflow_runs[0].head_sha // empty') || {
  echo "::warning::no runs told" >&2
  exit 0
}
if [[ -n "$passed" ]] && git merge-base --is-ancestor "$passed" HEAD; then
  echo "$passed"
fi
