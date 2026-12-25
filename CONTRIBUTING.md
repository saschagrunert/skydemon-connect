# Contributing

Thanks for helping with SkyDemonConnect. Bug reports, ideas and pull
requests are all welcome.

## Reporting a problem

Open an issue with the
[bug report form](https://github.com/saschagrunert/skydemon-connect/issues/new/choose).
It asks for what helps most:

- the SkyDemonConnect version, shown at the top of the tray menu;
- the `SkyDemonConnect*.log` files, right after the problem, from the
  folders [Log](docs/reference.md#log) names;
- the MSFS version, and whether it is from the Microsoft Store or Steam;
- the aircraft, and its avionics if the problem is with a route;
- the SkyDemon device: the PC, or a tablet or phone, and its system;
- what you did, what you expected, and what happened instead.

To report a security problem, don't describe it in an issue: see
[SECURITY.md](SECURITY.md).

## Building and testing

The exe builds from any OS: `make build`, `make test`, `make lint` and
`make verify-format` cover most changes. A change to the plugin's
JavaScript also needs `make lint-js typecheck-js` (or `make verify-js`
for those and `verify-format` at once), and one to go.mod or
tools/go.mod `make verify-tidy`.
[Build, test and release](docs/development.md#build-test-and-release)
lists the targets and what each needs; `make help` lists the main ones.
The plugin's two scripts are made of the fragments in
`internal/plugin/src`: edit those and run `go generate ./internal/plugin`,
see [the layout](docs/development.md#the-plugins-scripts). After
`go test ./internal/plugin -update`, run `make format`: the golden files
it writes are checked by `make verify-format`. A change to
the EFB app's page, its HTML, styles or texts, also needs
`make screenshots` (with podman, or `CONTAINER_RUNTIME=docker`), which
renders the images in `docs/images/efb` anew: commit those it changes,
as CI fails on any difference. A change to
[the planner's page](docs/development.md#the-planners-page), `web/`, or
to what it is built of, also needs `make lint-js typecheck-js` and
`make test-web`, with podman too.

The Makefile uses the Go of go.mod's `toolchain` line. The root module has
no dependencies; please keep it that way. CI also checks spelling with
[typos](https://github.com/crate-ci/typos) (`make typos`; `_typos.toml`
holds the exceptions), checks the workflows with
[actionlint](https://github.com/rhysd/actionlint) (`make actionlint`),
audits them with [zizmor](https://github.com/zizmorcore/zizmor)
(`make zizmor`) and runs the tests on Windows, which only a Windows
machine or CI can do for the Windows-only code.

## Pull requests

- Keep a change to one topic, with tests for what it changes.
- Label a change pilots will notice `for pilots`, and give it a title
  they understand: the release notes list those first.
- Match the code around it: short comments that say why, doc comments on
  identifiers, table tests.
- The route plugin and the EFB app are plain browser JavaScript, without
  npm packages; edit their fragments in `internal/plugin/src`, not the
  scripts in `internal/plugin/package`.
- Update [README.md](README.md) and the pages in [docs](docs) where the
  change makes them wrong. A rule goes in [docs/rules.md](docs/rules.md),
  once, and the guide pages link it; a text the app shows is quoted in
  full only in the message list,
  [The message list](docs/troubleshooting.md#the-message-list).
- Commits follow the existing style, see `git log`: a short subject in the
  imperative, without a prefix or a trailing period, then a blank line and
  a body wrapped at 72 columns, often a list of `- area: what and why`.
- Things that need MSFS, e.g. a new aircraft or avionics, can't be tested
  in CI: say in the pull request what you tried in the sim, see
  [Trying a change in MSFS](docs/development.md#trying-a-change-in-msfs).
