# Development

How SkyDemonConnect works, and how to build, test and release it. See
also the [README](../README.md), the [reference](reference.md),
[SkyDemon routes](routes.md) and [Names of the route's points](names.md).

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

The exe is cross-compiled with Go from any OS. The Makefile uses the Go
of go.mod's `toolchain` line (downloading it if needed), so that a build
gives the same exe everywhere; CI installs that one, which
`make verify-tidy` checks. `make help` lists all targets; the main ones:

| Command              | What it does                                                      | Needs                                                                            |
| -------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `make build`         | builds `build/SkyDemonConnect.exe`, cross-compiled                | Go                                                                               |
| `make test`          | runs `make test-js`, then `make test-go`                          | what those need                                                                  |
| `make test-go`       | runs the Go tests with the race detector and coverage             | a C compiler for the race detector (`make test-go RACE=` without)                |
| `make test-js`       | checks the plugin's JavaScript with node and runs its tests       | node, or `make test-js NODE='$(NODE_IN_IMAGE)'` for the pinned image with podman |
| `make lint`          | runs the pinned golangci-lint, for the host and Windows           | curl and tar (unzip on Windows)                                                  |
| `make lint-js`       | checks the plugin's JavaScript and its tests with ESLint          | podman                                                                           |
| `make actionlint`    | checks the GitHub workflows with actionlint and shellcheck        | Go, curl and tar (unzip on Windows)                                              |
| `make verify-format` | checks the Markdown, YAML, JSON and JavaScript with Prettier      | podman                                                                           |
| `make format`        | formats them                                                      | podman                                                                           |
| `make demo`          | flies the demo circle in a console, without MSFS                  | Go                                                                               |
| `make bundle`        | builds the release zip, with `SimConnect.dll` and `places.bin.gz` | curl, unzip and `msiextract` from msitools                                       |

Where podman is needed, `CONTAINER_RUNTIME=docker` uses docker instead.
ESLint follows `eslint.config.mjs`. `make bundle` downloads the 650 MB
MSFS SDK installer and GeoNames' `cities500.zip`, about 14 MB, to make
the towns' `places.bin.gz` of it (`make places` alone), about 3 MB, which
holds the download's SHA-256, also printed. GeoNames makes the zip anew
each day, so a rebuild of the same commit on another day differs in
`places.bin.gz`, and so in the release zip.
`go run ./internal/places/genplaces AT.zip AT.bin.gz` makes a country's
file of GeoNames' `AT.zip` alike, as SkyDemonConnect does when it fetches
one for a route's towns.

The exe has no Go build ID, which may differ between builds of the same
Go release, so a release after v0.5.0 can be rebuilt byte for byte with
any unpatched build of the Go release in go.mod's `toolchain` line: the
Makefile downloads the official one unless the local `go` is exactly that
version. A patched Go, e.g. a distribution's FIPS build, may still give
another exe. For an unsigned release, on the tag,
`make build VERSION=<tag>` gives the exe of the release zip, for
`sha256sum` to compare, and with the `places.bin.gz` of the release zip
copied to `build/`, `make bundle VERSION=<tag> -o build/places.bin.gz`
takes it as it is, rather than make it of the day's GeoNames data, and
gives the release zip itself.

The route's JSON, which the plugin's scripts read, is kept with every key
in `internal/plugin/jstest/testdata/route.golden.json`: a field of the
route added, renamed or dropped fails a Go test until
`go test ./internal/plugin -update` writes the file anew, and a
JavaScript test checks that the scripts read each of its keys, but those
it lists as sent for neither.

Every push to `main` builds the zip as well, and so do the weekly and
on-demand `ci` runs of `main`: each run keeps it for 30 days as an
artifact of its own name, from `git describe --long` of the highest `v*`
tag in the commit's history (`make bundle DESCRIBE=--long`), e.g.
`SkyDemonConnect-v1.2.0-3-g1a2b3c4.zip`, the commit after the `g`, next to
its `SHA256SUMS` and, but for the weekly run, the bare `SkyDemonConnect.exe`
of a separate build. They aren't zipped once more: downloading the zip from
the run's page, signed in to GitHub, gives the release zip itself, to
extract once. Find the run with `gh run list --branch main --workflow ci`,
but download from its page: `gh run download` takes every artifact for a
zip, so it unpacks the release zip and fails on the others. The newest
artifact isn't necessarily the newest commit's, as runs finish out of
order. The artifacts have no build provenance; a zip published as an
[unstable build](#unstable-builds), which needs no sign-in, keeps its
attestation, also once the next build replaced it.

The check to require for the real `SimConnect.dll`'s test is
`simconnect-dll-result`: it is there in every run, and passes when the
test passed or wasn't needed, while the test's own check, which runs only
when an input of the bundle changed, is named differently when skipped.

Pushing a `v*` tag on `main` runs CI and publishes a release with
`SHA256SUMS`, its signature `SHA256SUMS.sig` for the app's updates, see
[Update signing](#update-signing), build provenance, which
`gh attestation verify` checks, and an SPDX SBOM attested to the zip,
naming the Go, the MSFS SDK installer and the GeoNames download it was
made with. A tag like
`v1.2.0-rc.1` makes a pre-release, to try the release first, also when
published by hand. The tag must be a version as the app's updates parse
it (`internal/update`'s `versionRE`): `v1.2.3`, or with a pre-release of
dot-separated letters and digits, not `-dirty`. Nothing waits for an
approval on GitHub: the
repository's "release tags" ruleset lets only admins make, move or delete
a `v*` tag, and only commits on `main` are released, so keep that
ruleset.

The release runs `ci` too, but for the steps of third-party tools that
fetch code as they run (the Codecov upload, typos, zizmor): any job of a
run can upload or replace the run's artifacts. Each job of the release
gives the SHA-256 of what it made as an output, which no other job can
set, and the jobs after it check the artifacts against it, up to the
files published. The `run-exe` job extracts the zip on Windows and starts
its exe with `-console -demo -quiet -udp 127.0.0.1:<port>`, which must
send `XGPS` to that port (`TestRealExe`), as `ci`'s `make-windows` job
does with the exe it builds; `make verify-version` checks that the exe's
`LDFLAGS` set the version, and the zip's exe must hold it.

**Before tagging**, run the release workflow by hand on `main`, or on a
branch that changes it (**Actions → release → Run workflow**, or
`gh workflow run release.yml --ref main`): a dry run of the commit's
build, named as `ci`'s bundle names it, that runs all but signing and
publishing, never asking for the signing environment. Otherwise a tag
runs those steps for the first time, with the workflow as it is at the
tag, so that a mistake there costs a moved tag or a version number: the
build to bundle hand-off, the GeoNames SHA-256 that `genplaces` prints
(its `TestSummaryReleaseReads` keeps that line as the workflow reads it),
the SBOM and the tests of the zip. Signing runs the same `sign.yml` as
every unstable build. Still only a tag runs:

- the `update-signing-stable` environment and its key, in `sign-sums`;
- the `release` job: its checks of the files against the other jobs'
  outputs, the build provenance and the SBOM's attestation, and the
  release notes;
- publishing: a new release, or the assets of a draft or of a release
  published by hand, with the checks for an immutable one or one with
  assets already, see below.

The release notes:

- **Without a release made by hand**, the notes link the README, the
  reference, the routes and names pages, the code signing and privacy policies
  on GitHub, give the SHA-256 of the GeoNames `cities500.zip` that
  `places.bin.gz` was made of, and list what GitHub generates from the
  pull requests merged since the last release, the newest tag like
  `v1.2.0` before it, except Dependabot's: their titles.
- **For notes users can read**, publish a release on GitHub's page, which
  also makes the tag on `main`, or save a draft for the tag before
  pushing it. With **Generate release notes** there, pick the `v*` tag
  before as the previous tag: left to choose, GitHub may take an
  `unstable-*` tag, often on the very commit, see
  [Unstable builds](#unstable-builds). The `release` job runs without an
  approval on GitHub, as soon as the zip is built and `SHA256SUMS`
  signed.
- **A draft**: the `release` job uploads the assets to it, replacing any
  of the same name, adds the GeoNames line to its notes and publishes
  it. A draft stays hidden until then.
- **A published release** keeps its notes, with the GeoNames line added,
  and takes the assets only while it has none: a re-run of the job builds
  another zip, of that day's GeoNames data, so it fails rather than
  replace the assets published, and says so. A release published on
  GitHub's page is public at once, still without the zip until the job
  is done, and keeps none if CI fails. A tag made there is not signed.
- **Immutable releases**, which are on in the repository's settings,
  take no assets once published: a draft, or no release made by hand,
  works, while a release published by hand fails and says so; delete it,
  and its tag, and tag a new version, as its tag name can't be used
  again.

To bump the MSFS SDK, golangci-lint, shellcheck, node's major version
(to the next LTS), Go or zizmor, see the comments at the top of the
Makefile and in `.github/workflows/ci.yml`; the weekly `ci` run fails,
which GitHub emails about, while any but node's is behind its latest
release. Dependabot covers the
actions, the node image's minor and patch versions in
`tools/node/Containerfile`, Prettier, ESLint and their dependencies in
`tools/js/package-lock.json`, and go-winres, govulncheck and actionlint
in `tools/go.mod`, with the dependencies they require. A Prettier bump
may format some files anew: run `make format` and push that to
Dependabot's pull request. GitHub turns off scheduled workflows after 60
days without activity in the repository; re-enable the weekly `ci` run in
the Actions tab if it was.

## Unstable builds

Once `ci` passed for a push to `main`, the `unstable` workflow publishes
the zip of `main`'s newest commit as a pre-release, which anyone, and the
app's updates on the Unstable channel, can download without signing in
to GitHub, as a run's artifacts need. Nobody tried these builds in the
sim: they are untested.

What it publishes, which the app's updates may rely on:

- **The unstable build** is, of the releases
  `GET /repos/saschagrunert/skydemon-connect/releases` lists whose tag
  starts with `unstable-` and that are pre-releases, the complete one
  (see below) of the highest version, as the app's updates
  (`internal/update`) order versions: by the `v*` tag's numbers and
  pre-release, as semantic versioning does, then by the commits since
  it; not by the list's order or dates. There may be none, before the
  first publish or once deleted by hand: then there is nothing to update
  to. Without signing in, GitHub allows 60 requests an hour from an IP
  address, shared by all that use it: check rarely, with one request a
  check. Being a pre-release, it is never GitHub's latest release
  (`releases/latest`), which stays the newest `v*` release.
- **Its tag** is `unstable-<version>`, made at the commit the zip was
  built of and never moved. The version is `git describe --long` of the
  commit by the highest `v*` tag in its history, a pre-release before
  its release, as the Makefile's `VERSION` tells, e.g.
  `v0.6.1-3-g1a2b3c4`, also on a tagged commit (`v0.7.0-0-g…`): not by
  the nearest tag, so that a lower tag after a higher pre-release, e.g.
  `v1.2.4` after `v1.3.0-rc.1`, doesn't make the builds after it older
  than those before. The exe
  in the zip has that version, which `-version` prints. **Its title** is
  `Unstable <version>`.
- **Its assets** are `SkyDemonConnect-<version>.zip`, the zip `ci`'s
  `bundle` job built, as a release's but for the version (the exe,
  `SimConnect.dll`, `places.bin.gz`, the docs, `NOTICE.md`…),
  `SHA256SUMS`, with the zip's SHA-256 and name on its one line, which is
  what tells the zip's name and so the version, and `SHA256SUMS.sig`, its
  signature with the unstable key, see [Update signing](#update-signing).
- **Its notes** give a warning that this is an untested build of `main`,
  the commit's SHA and subject and the URL of the `ci` run, then what
  GitHub generates from the pull requests merged since the newest `v*`
  tag without a pre-release in the commit's history, except
  Dependabot's, as for a release.
- **Replacing it**: each publish makes a new tag and release, with all
  assets uploaded before it is published, and only then deletes the
  unstable releases before and their tags. For those seconds, or after a
  run that failed in between, two may be out. A complete one has all
  three assets and the zip that `SHA256SUMS` names; check the signature,
  then the zip against it. As each green push to `main` publishes one,
  anyone who watches the repository's releases is told of each; that is
  meant so.
- **Build provenance**, which
  `gh attestation verify SkyDemonConnect-<version>.zip -R saschagrunert/skydemon-connect --signer-workflow saschagrunert/skydemon-connect/.github/workflows/unstable.yml --source-ref refs/heads/main --source-digest <commit>`
  checks, also once the release is gone, with the commit's full SHA from
  the notes, which starts with the hex after the `g` of the version: the
  attestation names the commit the workflow ran at, and it publishes
  the zip of that commit only. It names the `unstable` workflow, which
  publishes the zip, not `ci`'s run, which built it. The README's command
  for releases, with `release.yml` and the version's tag, takes no
  unstable zip.

The workflow runs once `ci` completed, through `workflow_run`, and goes
on only for a `ci` run of a push to this repository's `main` in which
every job passed or was skipped, the DLL's test too when it ran: not for
the weekly run, one on demand, pull requests or forks. It goes on only
while `main` is still at the commit it was when that `ci` run
completed, which the build provenance names: once `main` moved on, the
run for the newer commit follows. Unless a complete unstable release of
that commit is out already, it looks up the commit's `ci` run, checks
that it is a push to `main` of this repository and passed, downloads
the zip and `SHA256SUMS` that run's `bundle` job uploaded and checks
that the zip's name is of that commit and its SHA-256 the one in
`SHA256SUMS` (job `prepare`); makes the zip anew of the commit,
compares it byte for byte and checks that its exe holds the version
(job `verify`, see below); starts its exe on Windows, as the release workflow does (job
`run-exe`); signs `SHA256SUMS` (job `sign`, see
[Update signing](#update-signing)); and attests the zip, makes the tag
and publishes the release (job `publish`). Then it deletes the other
unstable releases and tags, also when the commit was out already, so
that a run that failed there is made up for. The `publish` jobs go one
at a time, and GitHub cancels those waiting but the newest; each looks
again whether `main` is still at its commit: so each run publishes
`main`'s newest commit, rather than the one it was started for.

Any job of `ci`'s run, e.g. one whose tool was compromised, could
upload another zip and `SHA256SUMS` of those names, which agree with
each other. So `verify`, without secrets, checks out the commit, checks
that the zip's version is the one `make version DESCRIBE=--long` gives
it, as `ci`'s `bundle` job names it (a zip of the real commit named,
say, `v99.0.0-0-g<commit>` would be newer than every build after it),
and runs `make bundle VERSION=<version>` with the `places.bin.gz`,
`SimConnect.dll` and EULA of `ci`'s zip, the latter two checked against
the Makefile's pins: it builds the exe anew, as reproducibly as a
release's, and must give the zip itself. Only `places.bin.gz`, the
towns' names of the day's GeoNames data, is taken unverified. Within
the `unstable` run, each job checks the artifacts against the SHA-256
that `prepare` and `sign` give as outputs, which no other job can set.
The build provenance can't tell any of this: `ci`'s `bundle` job can't
attest the zip itself, as the release workflow calls `ci` with
read-only permissions, which no job it calls may exceed.

When `main`'s newest commit fails `ci`, nothing is published for it, and
the unstable build stays the last one published, which may be older than
the last commit that passed `ci`: a commit that passed after `main` moved
on is never published. A run that fails, e.g. as GitHub refuses the tag
or the release, publishes nothing new, leaves the unstable build as it
was, and shows red. To publish once more, e.g. after a flaky failure,
re-run `ci`'s failed jobs, or the failed `unstable` run, of `main`'s
newest commit: while `main` is still there, it publishes it, taking the
tag a failed run made, and replacing a release it left incomplete.

The "release tags" ruleset covers `v*` tags only, so the workflow's
token may make and delete the `unstable-*` tags. It is unverified on
GitHub whether that token, which may not change workflows, may make a
tag at a commit of `main` that changed one: a tag at a commit `main`
already has, and never moved, should not count as such a change.
Immutable releases are on in the repository's settings, which both
workflows work with: `gh release create` makes the release a draft,
uploads its assets and only then publishes it, and the workflow deletes
the old unstable releases first, then their tags, which GitHub allows.
A tag name of an immutable release can't be used again once deleted.
Each unstable tag names its commit, by the commits since the highest
`v*` tag and the commit's hash, so a new commit gets a new one; only a
commit published before, whose release was deleted since, e.g. as
`main` was moved back to it, can't be published again, and the next
commit is. Clones keep the `unstable-*` tags they fetched:
`git fetch --prune --prune-tags` drops the ones deleted. The Makefile
and `ci` name builds by `v*` tags only, so that no `unstable-*` tag ever
names one, and the release workflow's notes start at a `v*` tag.

## Update signing

The app's updates install a release only if its `SHA256SUMS.sig` is a
signature of its `SHA256SUMS` by a key the app has: `SHA256SUMS.sig` is
the base64 of the 64-byte Ed25519 signature over `SHA256SUMS` exactly as
published, on one line, see `internal/update/sign.go`. There are two
keys, each held only by a job of its own GitHub environment, and each
with a next key, which the app trusts as it does the key:

- **Stable**, in the environment `update-signing-stable`, which only
  `v*` tags may deploy to: the release workflow's `sign-sums` job signs
  each release with it. Its next key, `stableNext`, is made; its seed is
  kept offline by the maintainer, not in GitHub. The Releases channel
  takes these two keys only.
- **Unstable**, in the environment `update-signing-unstable`, which only
  `main` may deploy to: the `unstable` workflow's `sign` job signs each
  build of main with it. It has no next key yet: one would go into
  `unstableNext`. The Unstable channel takes the stable and the unstable
  keys.

Both jobs call `.github/workflows/sign.yml`, whose job takes the
channel's environment, so that each build of main runs the same signing
as a release, before a tag does; the environments' deployment rules,
of the calling workflow's tag or branch, still decide. A reusable
workflow gets only the secrets it is passed, an environment's too: so
both callers pass `UPDATE_SIGNING_KEY` by name, which, with no
repository secret of that name, the job takes from its environment. The
job checks the `SHA256SUMS` it gets against the SHA-256 that the job
that made it gave as an output.

Each environment has the secret `UPDATE_SIGNING_KEY`: the base64 of the
32-byte Ed25519 seed. The job gets `SHA256SUMS` alone, as an artifact,
and runs `go run ./internal/update/signsums <releases|unstable>
<version> SHA256SUMS`, which signs only a `SHA256SUMS` of that version's
zip, checks that the key is one of the channel's, the key or its next,
whose public halves `internal/update/sign.go` has, and never prints the
key. Without the secret the job fails and nothing is published: a
release without the signature would not be installed by any copy.

To set up an environment, under Settings → Environments create it,
limit its deployments to the tags `v*` (stable) or the branch `main`
(unstable), without reviewers, and add the secret.

### Making a key

`go run ./internal/update/signsums -generate <file>` makes a new key: it
writes the seed, base64, to `<file>`, a new file, and prints the public
half, never the seed; a file there already is kept. On Linux and macOS
only you may read the file; on Windows it gets the folder's permissions,
so write it into a folder only you can read. GitHub's secrets can be
written but never read again, so a key that is only there is lost with
the environment: keep the seed offline too, e.g. in a password manager
or on a USB stick in a drawer, and delete `<file>` once it is in both
places.

### Rotating a key

Copies take only the keys their own version has. v0.6.1, the release
before the next key, has no updates. But builds of main, which run on
the Releases channel unless set otherwise, have signed updates since
the first of them, and those before the next key trust the stable key
alone on that channel, and with the unstable key on Unstable. Builds of
main update themselves on Unstable within a day; on Releases only to a
release. So rotating the stable key needs one release out first that
has the next key, signed with the stable key: the next release is it.
Copies older than that, which never installed it, need to be installed
anew by hand once the key is rotated.

Once that release is out, the stable key is replaced, e.g. as it
leaked, was lost or is to be retired, without a release in between:

1. Put the next key's seed, kept offline, into the secret
   `UPDATE_SIGNING_KEY` of `update-signing-stable`. From the next
   release on, the copies take the releases signed with it.
2. In a later release, make it the key: move its public half from
   `stableNext` to `stableKey`, and put a new key's public half, see
   above, into `stableNext`, its seed kept offline. The old key can go
   from the exe in the same release, as every copy that updates trusts
   the next key already.

A leaked key is trusted by each copy until it installed the release of
step 2, so make that one at once then.

The unstable key is replaced so too once it has a next key in
`unstableNext`, which a release, or builds of main, must carry first.
Should the unstable key be lost before that, the copies on the Unstable
channel still take the stable keys, but they only look at builds of
main, which the unstable environment signs: make a new unstable key, put
it into `unstableKey` and its seed into `update-signing-unstable`, and
release that, signed with the stable key. Those copies get it by
switching **Updates** to **Releases** until it is installed, then back,
or by extracting its zip by hand. Should the stable key and its next
both be lost, the other way round works: copies on Unstable still take
the builds of main, signed with the unstable key, so put new stable keys
into a build of main; copies on Releases get them by switching
**Updates** to **Unstable** until that build is installed, then back.
Only a copy that does neither stays as it is, which is why the seeds
are kept offline too.

## Code signing

Releases are not Authenticode-signed. The SignPath Foundation declined
the application in December 2026, for lack of public visibility of the
project; releases stay unsigned until a reapplication succeeds. The
release workflow's `sign` job, which signed the exe through SignPath,
was removed: bring it back from the history of
`.github/workflows/release.yml`, with its steps in this section, between
the `build` and `bundle` jobs, should that succeed.
