#!/usr/bin/env bash
# Tells ci.yml's changes job how many parts the tests of the planner's page
# are run in, and by which times they are split, see web/test/parts.js: those
# of the newest five runs of this repository's branches that kept theirs, the
# artifact web-times, whether of main or of a pull request, as main's tests
# often don't run again, see tested.sh. It writes the times to $1 and sets
# parts, a list as [1,2,3], in GITHUB_OUTPUT. Without any, as GitHub
# doesn't answer, each part gets as many tests as the others.
# Run in the checkout, with node, gh and its GH_TOKEN.
set -eo pipefail

artifacts="repos/$GITHUB_REPOSITORY/actions/artifacts"
runs=$(mktemp -d)

# A fork's runs are left out: its times could be anything.
ids=$(gh api "$artifacts?name=web-times&per_page=30" --jq '[.artifacts[]
  | select((.expired | not) and .workflow_run.head_repository_id == .workflow_run.repository_id)]
  | sort_by(.created_at) | reverse | .[:5][].id') ||
  echo "::warning::no times told"
for id in $ids; do
  if ! { gh api "$artifacts/$id/zip" > "$runs/$id.zip" &&
    unzip -p "$runs/$id.zip" web-times.json > "$runs/$id.json" &&
    jq -e 'def each(f): type == "object" and all(.[]; f); each(each(type == "number"))' \
      "$runs/$id.json" > /dev/null; }; then
    echo "::warning::no times in the artifact $id"
    rm -f "$runs/$id.json"
  fi
done

count=$(node web/test/parts.js plan "$runs" "$1")
echo "$count parts, by the times of $(find "$runs" -name '*.json' | wc -l) runs"
echo "parts=$(seq "$count" | jq -cs .)" >> "$GITHUB_OUTPUT"
