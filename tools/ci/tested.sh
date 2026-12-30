#!/usr/bin/env bash
# Tells ci.yml's changes job whether what a push brought to main is, file
# for file, what a pull request's run of ci.yml already passed with, as
# where a pull request of one commit was up to date as it was merged: the
# tests of the planner's page and the screenshots needn't run again then,
# which take most of a run. It sets tested=true in GITHUB_OUTPUT then.
# Whatever it can't tell, e.g. as GitHub doesn't answer, is not tested.
# Run in the checkout, with gh and its GH_TOKEN.
set -eo pipefail

# not_tested says why, and ends the script.
not_tested() {
  echo "$1: all is tested"
  exit 0
}

[[ "$GITHUB_EVENT_NAME" == push ]] || not_tested "no push"

repo="repos/$GITHUB_REPOSITORY"
tree=$(git rev-parse 'HEAD^{tree}')
heads=$(gh api "$repo/commits/$GITHUB_SHA/pulls" \
  --jq '.[] | select(.merged_at != null) | .head.sha') || not_tested "::warning::no pull requests told"

for head in $heads; do
  of_head=$(gh api "$repo/git/commits/$head" --jq .tree.sha) || not_tested "::warning::no tree told"
  [[ "$of_head" == "$tree" ]] || continue
  passed=$(gh api "$repo/actions/workflows/ci.yml/runs?event=pull_request&head_sha=$head&status=success" \
    --jq .total_count) || not_tested "::warning::no runs told"
  if [[ "$passed" -gt 0 ]]; then
    echo "The pull request's run of $head passed with the same files"
    echo tested=true >> "$GITHUB_OUTPUT"
    exit 0
  fi
done
not_tested "no pull request's run passed with the same files"
