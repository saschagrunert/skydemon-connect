#!/usr/bin/env bash
# Tells ci.yml's changes job whether an input of the screenshots of the
# EFB app, or one of the bundle but the pages the zip ships, changed
# since the commit compared with: the base of a pull request, BASE, or
# the commit before a push, BEFORE. It sets screenshots=true and
# test-dll=true in GITHUB_OUTPUT then, or when it can't tell, and says
# why. Run in the checkout, with all its commits, and go.mod's go.
set -eo pipefail

# check_screenshots says why, and sets the output.
check_screenshots() {
  echo "$1: the screenshots are checked"
  echo screenshots=true >> "$GITHUB_OUTPUT"
}

# test_dll says why, sets the output and ends the script.
test_dll() {
  echo "$1: the DLL is tested"
  echo test-dll=true >> "$GITHUB_OUTPUT"
  exit 0
}

# all says why for both, and ends the script.
all() {
  check_screenshots "$1"
  test_dll "$1"
}

# changed tells whether a path of $2, a list of files, is one of $1, a
# list of files and folders ending in /, or in one of those folders.
changed() {
  awk 'NR == FNR { if ($0 == "") next; if (/\/$/) dirs[$0]; else names[$0]; next }
    $0 in names { found = 1 }
    { for (d in dirs) if (index($0, d) == 1) found = 1 }
    END { exit !found }' <(printf '%s\n' "$1") <(printf '%s\n' "$2")
}

case "$GITHUB_EVENT_NAME" in
  push) from=$BEFORE ;;
  pull_request) from=$BASE ;;
  *) from= ;;
esac
[[ -n "$from" ]] || all "no commit to compare with"
# Without renames, a file moved out of an input folder counts; unquoted,
# a path of other than ASCII matches.
files=$(git -c core.quotepath=off diff --no-renames --name-only "$from" HEAD) ||
  all "no diff to $from, e.g. after a forced push"
# Without context lines, each hunk's header names the define or target its
# change is in, not one before the context's first line.
makefile=$(git diff -U0 "$from" HEAD -- Makefile) ||
  all "no diff to $from, e.g. after a forced push"

# The inputs of the screenshots: the EFB app's script, the page of its
# window in the browser, what renders them, with its states, stand-ins
# and font, the images committed, Playwright's image and its version in
# tools/js, the workflow and this script, and the Makefile's lines of
# them, and of the container they run in: the lines changed, and the
# hunks' headers, which name the define or the target a change in its
# body is under, e.g. JS_TOOL's npm ci line.
shots=$(printf '%s\n' internal/plugin/package/html_ui/efb_ui/ \
  internal/efbwindow/page/ internal/plugin/screenshots/ docs/images/efb/ tools/playwright/ \
  tools/js/package.json tools/js/package-lock.json .github/workflows/ci.yml \
  tools/ci/changes.sh)
shot_pins='^([-+]|@@.*@@).*(SCREENSHOT|screenshot|PLAYWRIGHT|JS_TOOL|CONTAINER_|from_line)'
if changed "$shots" "$files" || grep -qE "$shot_pins" <<<"$makefile"; then
  check_screenshots "an input of the screenshots changed"
else
  echo "No input of the screenshots changed: they aren't checked"
fi

module=$(go list -m) || test_dll "::warning::go list -m failed"
packages=$(for goos in linux windows; do
  GOOS=$goos go list -deps -f '{{if not .Standard}}{{.ImportPath}}{{end}}' \
    ./internal/places/genplaces ./internal/zipfiles ./internal/simconnect || exit
done) || test_dll "::warning::go list -deps failed"
# Files, and folders ending in /, of the checkout, with the workflows and
# this script, which decide whether the DLL is tested.
inputs=$(
  while read -r p; do echo "${p#"$module"/}/"; done <<<"$packages"
  printf '%s\n' go.mod .github/workflows/ci.yml .github/workflows/simconnect-dll.yml \
    tools/ci/changes.sh
)
echo "Inputs of the bundle:"
sort -u <<<"$inputs"
# The lines changed, and the hunks' headers, which name the define or the
# target a change in its body is under, e.g. check_sha256's keep mode,
# which only the bundle uses.
pins='^([-+]|@@.*@@).*(SDK|SIMCONNECT|EULA|BUNDLE|bundle|zipfiles|msiextract|PLACES|GEONAMES|check_sha256)'
# No pipes into grep -q: under pipefail, a writer cut off by SIGPIPE would
# fail the test.
if changed "$inputs" "$files" || grep -qE "$pins" <<<"$makefile"; then
  test_dll "an input of the bundle changed"
fi
echo "No input of the bundle changed: the DLL isn't tested"
