#!/usr/bin/env bash
# Tells ci.yml's changes job whether what a push brought to main is, file
# for file, what a pull request's run of ci.yml already passed with, as
# where a pull request of one commit was up to date as it was merged: the
# tests of the planner's page and the screenshots needn't run again then,
# which take most of a run. It sets web-tested=true and
# screenshots-tested=true in GITHUB_OUTPUT then, each only where that run ran
# them, or where changes.sh finds no input of them changed since main's newest
# commit that passed: a pull request that left the page alone passes without
# the page's tests, and says nothing of what an earlier push broke. WEB and
# SCREENSHOTS are what changes.sh said of them, true where one changed.
# Whatever it can't tell, e.g. as GitHub doesn't answer, is not tested.
# Run in the checkout, with gh and its GH_TOKEN.
set -eo pipefail

# not_tested says why, and ends the script.
not_tested() {
  echo "$1: all is tested"
  exit 0
}

# tell sets the output $1 where the pull request's run passed a job whose name
# starts with $2, or where $3 isn't true: no input of it changed.
tell() {
  if grep -q "^$2" <<<"$jobs"; then
    echo "$2 passed there"
  elif [[ "$3" != true ]]; then
    echo "$2 didn't run there, and nothing it tests changed since main passed"
  else
    echo "$2 didn't run there, but what it tests changed since main passed: it runs"
    return
  fi
  echo "$1=true" >> "$GITHUB_OUTPUT"
}

[[ "$GITHUB_EVENT_NAME" == push ]] || not_tested "no push"

repo="repos/$GITHUB_REPOSITORY"
tree=$(git rev-parse 'HEAD^{tree}')
heads=$(gh api "$repo/commits/$GITHUB_SHA/pulls" \
  --jq '.[] | select(.merged_at != null) | .head.sha') || not_tested "::warning::no pull requests told"

for head in $heads; do
  of_head=$(gh api "$repo/git/commits/$head" --jq .tree.sha) || not_tested "::warning::no tree told"
  [[ "$of_head" == "$tree" ]] || continue
  runs=$(gh api "$repo/actions/workflows/ci.yml/runs?event=pull_request&head_sha=$head&status=success" \
    --jq '.workflow_runs[].id') || not_tested "::warning::no runs told"
  [[ -n "$runs" ]] || continue
  echo "The pull request's run of $head passed with the same files"
  # Of a run that passed, no job failed: one of web-part's stands for all.
  jobs=$(for run in $runs; do
    gh api "$repo/actions/runs/$run/jobs?per_page=100" \
      --jq '.jobs[] | select(.conclusion == "success") | .name' || exit
  done) || not_tested "::warning::no jobs told"
  tell web-tested web-part "$WEB"
  tell screenshots-tested screenshots "$SCREENSHOTS"
  exit 0
done
not_tested "no pull request's run passed with the same files"
