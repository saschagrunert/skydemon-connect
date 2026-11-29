# Development

How SkyDemonConnect works, and how to build, test and release it. See
also the [README](../README.md), the [reference](reference.md) and
[SkyDemon routes](routes.md).

## How it works

SkyDemonConnect loads `SimConnect.dll` at runtime (no cgo) and reads the user
aircraft on every MSFS frame. Thirty times a second it sends the newest
position as
[ForeFlight simulator messages](https://foreflight.com/support/network-gps)
(`XGPS` and `XATT` on UDP port 49002) and, with `-com`, as NMEA sentences.
The track is the ground track, including wind drift; all directions are
true. Once a second it asks MSFS for the aircraft and helicopters within
30 NM and sends up to 50 of them as `XTRAFFIC`, ranked as in the
[reference](reference.md#traffic), leaving out your own and those labelled
`AS-GEN`. The plugin is plain
JavaScript using the avionics' own flight planning code, in a folder per
avionics; it lives in `internal/plugin/package` and is built into the exe.

## Build, test and release

The exe is cross-compiled with Go from any OS. `make help` lists the
targets, e.g. `make build`, `make test`, `make lint` and `make demo`. The
Makefile uses the Go of go.mod's `toolchain` line (downloading it if
needed), so that a build gives the same exe everywhere. `make test` uses the
race detector, which needs a C compiler (`make test RACE=` without), and
runs `make test-js`, which checks the plugin's JavaScript with node (without
one, `make test-js NODE='$(NODE_IN_IMAGE)'` runs the Makefile's pinned node
image with podman, or `CONTAINER_RUNTIME=docker`);
`make lint` needs curl and tar (unzip on Windows); `make verify-format` and
`make format` run Prettier in a node container and need podman (or
`CONTAINER_RUNTIME=docker`); `make bundle` builds the release zip,
downloading the 650 MB MSFS SDK installer, and needs curl, unzip and
`msiextract` from msitools.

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
tag like `v1.2.0-rc.1` makes a pre-release, to try the release first.

Without a draft, the release notes link the README, the reference and the
routes page on GitHub, and list what GitHub generates from the pull
requests merged since the last release, but Dependabot's: their titles.
For notes users can read, save a draft release for the tag before
approving the `release` job. The job uploads the assets to the draft and
publishes it. Don't publish or delete the release by hand: releases are
immutable, so a published one takes no assets, and a deleted one's tag
can't be released again.

To bump the MSFS SDK, golangci-lint, Prettier, node, Go or zizmor, see
the comments at the top of the Makefile
and in `.github/workflows/ci.yml`; Dependabot covers the actions, go-winres
and govulncheck. GitHub turns off
scheduled workflows after 60 days without activity in the repository;
re-enable the weekly `ci` run in the Actions tab if it was.
