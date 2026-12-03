#!/usr/bin/env bash
# Tells ci.yml's changes job whether an input of the bundle changed since
# the commit compared with: the base of a pull request, BASE, or the
# commit before a push, BEFORE. It sets test-dll=true in GITHUB_OUTPUT
# then, or when it can't tell, and says why. Run in the checkout, with
# all its commits, and go.mod's go.
set -eo pipefail

# test_dll says why, sets the output and ends the script.
test_dll() {
  echo "$1: the DLL is tested"
  echo test-dll=true >> "$GITHUB_OUTPUT"
  exit 0
}

case "$GITHUB_EVENT_NAME" in
  push) from=$BEFORE ;;
  pull_request) from=$BASE ;;
  *) from= ;;
esac
[[ -n "$from" ]] || test_dll "no commit to compare with"
module=$(go list -m) || test_dll "::warning::go list -m failed"
packages=$(for goos in linux windows; do
  GOOS=$goos go list -deps -f '{{if not .Standard}}{{.ImportPath}}{{end}}' \
    ./internal/places/genplaces ./internal/zipfiles ./internal/simconnect || exit
done) || test_dll "::warning::go list -deps failed"
shipped=$(make -s bundle-files) || test_dll "::warning::make bundle-files failed"
# Files, and folders ending in /, of the checkout, with the workflows and
# this script, which decide whether the DLL is tested.
inputs=$(
  while read -r p; do echo "${p#"$module"/}/"; done <<<"$packages"
  printf '%s\n' "$shipped" go.mod .github/workflows/ci.yml .github/workflows/simconnect-dll.yml \
    tools/ci/changes.sh
)
echo "Inputs of the bundle:"
sort -u <<<"$inputs"
# Without renames, a file moved out of an input folder counts; unquoted,
# a path of other than ASCII matches.
files=$(git -c core.quotepath=off diff --no-renames --name-only "$from" HEAD) ||
  test_dll "no diff to $from, e.g. after a forced push"
makefile=$(git diff "$from" HEAD -- Makefile) ||
  test_dll "no diff to $from, e.g. after a forced push"
pins='^[-+].*(SDK|SIMCONNECT|EULA|BUNDLE|bundle|zipfiles|msiextract|PLACES|GEONAMES|NOTICE|LICENSE|README|docs/)'
# No pipes into grep -q: under pipefail, a writer cut off by SIGPIPE would
# fail the test.
if awk 'NR == FNR { if ($0 == "") next; if (/\/$/) dirs[$0]; else names[$0]; next }
    $0 in names { found = 1 }
    { for (d in dirs) if (index($0, d) == 1) found = 1 }
    END { exit !found }' <(printf '%s\n' "$inputs") <(printf '%s\n' "$files") ||
  grep -qE "$pins" <<<"$makefile"; then
  test_dll "an input of the bundle changed"
fi
echo "No input of the bundle changed: the DLL isn't tested"
