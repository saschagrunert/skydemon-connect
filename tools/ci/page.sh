#!/usr/bin/env bash
# Asks for the planner's page as it is published, for pages.yml, at an
# address, which may be that of a make web-serve on this PC, too:
#
#   page.sh commit <address>
#       prints the commit the page there is of, by git describe's version
#       in its head, nothing without a page or its commit.
#   page.sh keep <address> <folder>
#       puts the files of the page there beside those of the new one in
#       <folder>, make web's: Pages has only what was published last, but a
#       page still open loads some files late, and an index.html of a cache
#       all of them. Without them, e.g. the first time, it warns and goes
#       on. It sets folder=app-<hash>, the new page's, in GITHUB_OUTPUT.
#   page.sh check <address> <app-hash>
#       fails unless the page of that folder is there within WAIT seconds,
#       with each of its files, and says how planner.wasm comes. The same
#       commit published again, e.g. for newer airports, has another folder.
#
# See internal/webplan/gensite for the folder and its SHA256SUMS.
set -eo pipefail

# Pages' servers and what is between may give a page of up to 10 minutes
# ago, as its Cache-Control lets them.
WAIT=${WAIT:-660}
STEP=${STEP:-15}

# get writes the page's file $1, the page itself for "", to $2. Only its
# spaces are what an address can't have: a test of gensite sees to that.
get() {
  mkdir -p "$(dirname "$2")"
  curl -sSfgL --retry 2 --max-time 30 -o "$2" "$page${1// /%20}" || {
    echo "$page$1: not there"
    return 1
  }
}

# get_now writes the page itself to $index, empty without one: as it is
# now, as no cache has the answer to this query.
get_now() {
  get "?now=$(date +%s)" "$index" || : >"$index"
}

# get_folder writes the page's folder $1 into $2. It fails unless each file
# is as gensite made it: SHA256SUMS lists them, and the folder is named by
# the hash of that list.
get_folder() {
  local name sums=$2/$1/SHA256SUMS
  get "$1/SHA256SUMS" "$sums" || return
  [[ "$1" == "app-$(sha256sum <"$sums" | cut -c 1-12)" ]] || {
    echo "$page$1/SHA256SUMS: not the list the folder is named by"
    return 1
  }
  while read -r _ name; do
    [[ "/$name/" != */../* ]] || return
    get "$1/$name" "$2/$1/$name" || return
  done <"$sums"
  (cd "$2/$1" && sha256sum --check --quiet --strict SHA256SUMS)
}

# folder_of prints the folder with the files of the index.html $1.
folder_of() {
  sed -nE 's/.* src="(app-[0-9a-f]+)\/app\.js".*/\1/p' "$1"
}

page=${2%/}/
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
index=$tmp/index.html

case "$1" in
  commit)
    get_now >&2
    version=$(sed -nE 's/.*<meta name="version" content="([^"]+)".*/\1/p' "$index")
    echo "published: ${version:-nothing}" >&2
    git rev-parse --verify --quiet --end-of-options "$version^{commit}" || true
    ;;

  keep)
    new=$(folder_of "$3/index.html")
    [[ -n "$new" ]] || {
      echo "::error::$3/index.html doesn't start app.js"
      exit 1
    }
    echo "folder=$new" >>"$GITHUB_OUTPUT"
    get_now
    old=$(folder_of "$index")
    if [[ -z "$old" ]]; then
      echo "::warning::no page to keep the files of at $page, e.g. the first time"
    elif [[ -d "$3/$old" ]]; then
      echo "$old is published already"
    elif get_folder "$old" "$tmp"; then
      mv "$tmp/$old" "$3/"
      echo "$old, published before $new, is kept"
    else
      echo "::warning::$old, published before $new, isn't kept: a page still open has to be reloaded"
    fi
    ;;

  check)
    for ((waited = 0; ; waited += STEP)); do
      get "" "$index" || : >"$index"
      got=$(folder_of "$index")
      [[ "$got" != "$3" ]] || break
      if ((waited >= WAIT)); then
        echo "::error::$page has ${got:-no page}, not $3, after $waited seconds"
        exit 1
      fi
      echo "${got:-no page}, not $3 yet"
      sleep "$STEP"
    done
    echo "$page has $3"

    failed=
    get_folder "$3" "$tmp" || failed=1
    # What keeps its address, see gensite's steady, has no hash.
    get manifest.webmanifest "$tmp/manifest" || failed=1
    get sw.js "$tmp/sw.js" || failed=1
    while read -r name; do
      get "$name" "$tmp/$name" || failed=1
    done < <(grep -shoE 'icons/[^"]+|social\.png' "$index" "$tmp/manifest" | sort -u)
    [[ -z "$failed" ]] || {
      echo "::error::$page lacks files of $3, see above"
      exit 1
    }

    # As browsers ask for it. The page runs all the same, but starts later.
    wasm=$(curl -sSfL --max-time 60 -o /dev/null -H 'Accept-Encoding: gzip, br, zstd' \
      -w '%{size_download} bytes, %header{content-type}, %header{content-encoding}' \
      "$page$3/planner.wasm")
    echo "planner.wasm: $wasm"
    [[ "$wasm" == *", application/wasm, "?* ]] ||
      echo "::warning::planner.wasm doesn't come compressed as application/wasm: $wasm"
    ;;

  *)
    echo "usage: page.sh commit <address> | keep <address> <folder> | check <address> <app-hash>" >&2
    exit 2
    ;;
esac
