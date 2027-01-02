#!/usr/bin/env bash
# Runs each fuzz test of the module for FUZZTIME, for make fuzz, one after the
# other, as go test fuzzes only one at a time, with all CPUs. One that fails
# doesn't keep the others from running: it names them at the end, and fails.
# Go writes the input that failed to the package's testdata/fuzz.
# Run in the checkout. GO is the go to run.
set -eo pipefail

GO=${GO:-go}
FUZZTIME=${FUZZTIME:-30s}

# Of each package its tests come first, then the package:
#   FuzzParse
#   ok  	github.com/.../internal/update	0.012s
list=$($GO test -list '^Fuzz' ./...)
targets=$(awk '/^Fuzz/ { names[n++] = $1 }
  $1 == "ok" { for (i = 0; i < n; i++) print $2, names[i]; n = 0 }' <<<"$list")
[[ -n "$targets" ]] || {
  echo "ERROR: no fuzz tests found" >&2
  exit 1
}

failed=
while read -r package name; do
  echo "== $package $name"
  # Without the last flag a slow one spends its time on making each new input
  # smaller.
  $GO test -run='^$' -fuzz="^$name\$" -fuzztime="$FUZZTIME" -fuzzminimizetime=10x \
    "$package" </dev/null || failed+="  $package $name"$'\n'
done <<<"$targets"
[[ -z "$failed" ]] || {
  printf 'ERROR: these fuzz tests failed, see above:\n%s' "$failed" >&2
  exit 1
}
