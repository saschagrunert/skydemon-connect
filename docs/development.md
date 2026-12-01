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
`SHA256SUMS` and build provenance, which `gh attestation verify` checks,
and with the exe signed once [signing](#signing) is set up. A tag like
`v1.2.0-rc.1` makes a pre-release, to try the release first, also when
published by hand. Nothing waits for an approval on GitHub: the
repository's "release tags" ruleset lets only admins make, move or delete
a `v*` tag, and only commits on `main` are released, so keep that
ruleset.

The release notes:

- **Without a release made by hand**, the notes link the README, the
  reference, the routes and names pages, the code signing and privacy policies
  on GitHub, give the SHA-256 of the GeoNames `cities500.zip` that
  `places.bin.gz` was made of, and list what GitHub generates from the
  pull requests merged since the last release, except Dependabot's:
  their titles.
- **For notes users can read**, publish a release on GitHub's page, which
  also makes the tag on `main`, or save a draft for the tag before
  pushing it. The `release` job runs without an approval on GitHub, as
  soon as the zip is built. With signing set up, the zip is built only
  after the exe's signing request is approved in SignPath, which the
  `sign` job waits up to an hour for.
- **A draft**: the `release` job uploads the assets to it, replacing any
  of the same name, adds the GeoNames line to its notes and publishes
  it. A draft stays hidden until then. With signing set up, save the
  release as a draft: published, it stays without its zip until the
  approval.
- **A published release** keeps its notes, with the GeoNames line added,
  and takes the assets only while it has none: a re-run of the job builds
  another zip, of that day's GeoNames data, so it fails rather than
  replace the assets published, and says so. A release published on
  GitHub's page is public at once, still without the zip until the job
  is done, and keeps none if CI fails. A tag made there is not signed.
- **Immutable releases**, in the repository's settings, take no assets
  once published: with them on, a draft, or no release made by hand,
  still works, while a release published by hand fails and says so.

To bump the MSFS SDK, golangci-lint, shellcheck, node's major version
(to the next LTS), Go or zizmor, see the comments at the top of the
Makefile and in `.github/workflows/ci.yml`; Dependabot covers the
actions, the node image's minor and patch versions in
`tools/node/Containerfile`, Prettier, ESLint and their dependencies in
`tools/js/package-lock.json`, and go-winres, govulncheck and actionlint
in `tools/go.mod`, with the dependencies they require. A Prettier bump
may format some files anew: run `make format` and push that to
Dependabot's pull request. GitHub turns off scheduled workflows after 60
days without activity in the repository; re-enable the weekly `ci` run in
the Actions tab if it was.

## Signing

Releases are not signed yet. The SignPath Foundation declined the
application in December 2026, for lack of public visibility of the
project; releases stay unsigned until a reapplication succeeds, and
until then the `sign` job only notes in its log that the exe is released
unsigned. The steps below stay for then.

Once set up, the release workflow's `sign` job signs
`SkyDemonConnect.exe` with an Authenticode signature, through
[SignPath](https://signpath.io), with the certificate of the
[SignPath Foundation](https://signpath.org), which is free for
open-source projects. Windows 11's Smart App Control blocks unsigned
apps, and SmartScreen warns less about signed ones. Only the exe is
signed: `SimConnect.dll` stays as Microsoft ships it, and Smart App
Control judges it too as the exe loads it, so a signed exe alone may not
get past it. The `simconnect-dll` job notes the DLL's signature in its
log. Until signing is set up, without the secret and the variables of
step 5, the `sign` job only notes in its log that the exe is released
unsigned, and the zip is as before. With some of them only, it fails and
says which, so that once signing is set up, a deleted secret stops the
release rather than ship an unsigned exe; to release unsigned again,
delete the variables too. Either way, every release runs the job, on
Windows, and records a deployment to the environment `signpath`, which
GitHub creates on its first use: harmless.

1. Apply for the repository at the SignPath Foundation, and read its
   conditions: among them, a code signing policy on the project's page,
   which names who may approve signing, and multi-factor authentication on
   GitHub and SignPath. Say that the zip ships Microsoft's
   `SimConnect.dll`, unsigned by this, under the SDK's EULA.
2. In SignPath, in the organization made for it, create the project for
   this repository and link the trusted build system GitHub.com to it.
3. Add an artifact configuration to the project. The `build` job uploads
   the exe as an artifact, which is a zip with the exe at its top. The
   Foundation requires the product name and version to be restricted;
   the `sign` job passes the tag as `version`, which `make` sets as the
   exe's product version:

   ```xml
   <?xml version="1.0" encoding="utf-8"?>
   <artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
     <parameters>
       <parameter name="version" required="true" />
     </parameters>
     <zip-file>
       <pe-file path="SkyDemonConnect.exe" product-name="SkyDemonConnect"
                product-version="${version}" original-filename="SkyDemonConnect.exe">
         <authenticode-sign />
       </pe-file>
     </zip-file>
   </artifact-configuration>
   ```

4. Add a signing policy for releases, with the Foundation's certificate,
   the approvers, and, as SignPath offers, only this repository's
   `release.yml` and its `v*` tags allowed. Every request then waits for an
   approval in SignPath: the `sign` job waits an hour for it, and fails
   after that; re-run the failed jobs to submit a new request. That works
   for 30 days, as long as GitHub lets a run be re-run and the release
   workflow keeps the unsigned exe, which the re-run sends to SignPath
   again. Leave re-runs allowed, should the policy offer to refuse them:
   the workflow runs only on the tag's push, so the only other retry,
   also after the 30 days, is to delete the tag and push it anew.
5. Make an API token of a SignPath user that may submit requests for that
   policy. On GitHub, under Settings → Environments, the `sign` job uses
   the environment `signpath`, which its first run creates if it doesn't
   exist: limit its deployments to the tags `v*`, without reviewers, and
   add to it the secret `SIGNPATH_API_TOKEN` and the variables
   `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`,
   `SIGNPATH_SIGNING_POLICY_SLUG` and
   `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG`, the IDs and slugs SignPath
   shows. With the secret set but a variable missing, or a variable set
   but the secret missing, the job fails and says which.
6. Try it with a pre-release tag, e.g. `v1.2.0-rc.1`. The `sign` job checks
   the signed exe with `Get-AuthenticodeSignature` on Windows: the
   signature must be valid, trusted by Windows, and timestamped, so that it
   stays valid once the certificate expires. The release's zip and its build
   provenance then hold the signed exe; in Explorer, its Properties show a
   Digital Signatures tab. Check `SimConnect.dll` from the zip as well, with
   `Get-AuthenticodeSignature SimConnect.dll` in PowerShell, as the
   `simconnect-dll` job's log does, and try the exe on a PC with Smart App
   Control on.
