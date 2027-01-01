#!/usr/bin/env bash
# Fetches what the planner's page is made of, for pages.yml, and falls back
# on what was fetched before, as a server may be down for hours:
#
#   fetch.sh <target> <folder>
#       runs make <target>, which fills <folder>, for up to LIMIT. It sets
#       fetched=true in GITHUB_OUTPUT then. Where that fails it leaves
#       <folder> as it was and warns, if it was fetched up to DAYS days ago,
#       and fails without that. BEFORE is the key of the cache <folder> is
#       from, which ends with the day it was fetched, as in 2027-01-31:
#       empty without one.
#
# To be saved in the cache once fetched=true is set, and only then: what is
# of a day before would be taken for that day's, and not be fetched again.
set -eo pipefail

# With what it takes to build and try the page, below the job's own limit.
LIMIT=${LIMIT:-25m}
DAYS=${DAYS:-7}

[[ $# == 2 ]] || {
  echo "usage: fetch.sh <target> <folder>" >&2
  exit 2
}

# Out of the way, so that nothing of it is among what is new.
kept=$2.before
rm -rf "$kept"
[[ ! -d "$2" ]] || mv "$2" "$kept"

if timeout --kill-after=30s "$LIMIT" make "$1"; then
  rm -rf "$kept"
  echo fetched=true >>"$GITHUB_OUTPUT"
  exit 0
fi

day=$(grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}$' <<<"$BEFORE") || :
if [[ ! -d "$kept" || "$day" < $(date -u -d "$DAYS days ago" +%F) ]]; then
  echo "::error::make $1 failed, and there is nothing of the last $DAYS days to fall back on"
  exit 1
fi
rm -rf "$2"
mv "$kept" "$2"
echo "::warning::make $1 failed: the page is made with what it fetched on $day"
