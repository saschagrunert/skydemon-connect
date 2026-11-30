# Development

How SkyDemonConnect works, and how to build, test and release it. See
also the [README](../README.md), the [reference](reference.md) and
[SkyDemon routes](routes.md).

## How it works

SkyDemonConnect loads `SimConnect.dll` at runtime (no cgo) and reads the
user aircraft on every MSFS frame. Thirty times a second it sends the
newest position as
[ForeFlight simulator messages](https://foreflight.com/support/network-gps)
(`XGPS` and `XATT` on UDP port 49002) and, with `-com`, as NMEA
sentences. The track is the ground track, including wind drift; all
directions are true. Once a second it asks MSFS for the aircraft and
helicopters within 30 NM and sends up to 50 of them as `XTRAFFIC`,
ranked as in the [reference](reference.md#traffic), leaving out your own
and those labelled `AS-GEN`. The plugin is plain JavaScript using the
avionics' own flight planning code, in a folder per avionics; it lives
in `internal/plugin/package` and is built into the exe.

## Build, test and release

The exe is cross-compiled with Go from any OS. `make help` lists the
targets, e.g. `make build`, `make test`, `make lint` and `make demo`. The
Makefile uses the Go of go.mod's `toolchain` line (downloading it if
needed), so that a build gives the same exe everywhere; CI installs that
one, which `make verify-tidy` checks. `make test` uses the
race detector, which needs a C compiler (`make test RACE=` without), and
runs `make test-js`, which checks the plugin's JavaScript with node (without
one, `make test-js NODE='$(NODE_IN_IMAGE)'` runs the Makefile's pinned node
image with podman, or `CONTAINER_RUNTIME=docker`);
`make lint` needs curl and tar (unzip on Windows); `make verify-format` and
`make format` run Prettier in a node container and need podman (or
`CONTAINER_RUNTIME=docker`), as does `make lint-js`, which checks the
plugin's JavaScript and its tests with ESLint, by `eslint.config.mjs`;
`make bundle` builds the release zip, downloading the 650 MB MSFS SDK
installer, and needs curl, unzip and `msiextract` from msitools. It also downloads GeoNames' `cities500.zip`,
about 14 MB, to make the towns' `places.bin.gz` of it (`make places`
alone), about 3 MB, which holds the download's SHA-256, also printed.
GeoNames makes the zip anew each day, so a rebuild of the same commit on
another day differs in `places.bin.gz`, and so in the release zip.
`go run ./internal/places/genplaces AT.zip AT.bin.gz` makes a country's
file of GeoNames' `AT.zip` alike, as SkyDemonConnect does when it fetches
one for a route's towns.

The route's JSON, which the plugin's scripts read, is kept with every key
in `internal/plugin/jstest/testdata/route.golden.json`: a field of the
route added, renamed or dropped fails a Go test until
`go test ./internal/plugin -update` writes the file anew, and a
JavaScript test checks that the scripts read each of its keys, but those
it lists as sent for neither.

Every push to `main` builds the zip as well, and so do the weekly and
on-demand `ci` runs of `main`: each run keeps it for 30 days as an
artifact of its own name, from `git describe --long`, e.g.
`SkyDemonConnect-v1.2.0-3-g1a2b3c4.zip`, the commit after the `g`, next to
its `SHA256SUMS` and, but for the weekly run, the bare `SkyDemonConnect.exe`
of a separate build. They aren't zipped once more: downloading the zip from
the run's page, signed in to GitHub, gives the release zip itself, to
extract once. Find the run with `gh run list --branch main --workflow ci`,
but download from its page: `gh run download` takes every artifact for a
zip, so it unpacks the release zip and fails on the others. The newest
artifact isn't necessarily the newest commit's, as runs finish out of
order. None of them has build provenance: that comes with releases only.

Pushing a `v*` tag on `main` runs CI and publishes a release with
`SHA256SUMS` and build provenance, which `gh attestation verify` checks. A
tag like `v1.2.0-rc.1` makes a pre-release, to try the release first, also
when published by hand. Nothing waits for an approval: the repository's
"release tags" ruleset lets only admins make, move or delete a `v*` tag,
and only commits on `main` are released, so keep that ruleset.

Without a release made by hand, the release notes link the README, the
reference and the routes page on GitHub, give the SHA-256 of the GeoNames
`cities500.zip` that `places.bin.gz` was made of, and list what GitHub
generates from the pull requests merged since the last release, but
Dependabot's: their titles. For notes users can read, publish a release
on GitHub's page, which also makes the tag on `main`, or save a draft for
the tag before pushing it: the `release` job runs without an approval, as
soon as the build is done. It uploads the assets to a draft, replacing
any of the same name, adds the GeoNames line to its notes and publishes
it. A published release keeps its notes, with the GeoNames line added,
and takes the assets only while it has none: a re-run of the job builds another zip, of that day's
GeoNames data, so it fails rather than replace the assets published, and
says so. Immutable releases, in the repository's settings, take no assets
once published: with them on, a draft, or no release made by hand, still
works, while a release published by hand fails and says so. A tag made
on GitHub's page is not signed. A release published there is public at
once, still without the zip until the job is done, and keeps none if CI
fails; a draft stays hidden until then.

To bump the MSFS SDK, golangci-lint, Prettier, ESLint, node, Go or
zizmor, see the comments at the top of the Makefile and in
`.github/workflows/ci.yml`; Dependabot covers the actions, go-winres and
govulncheck. GitHub turns off scheduled workflows after 60 days without
activity in the repository; re-enable the weekly `ci` run in the Actions
tab if it was.
