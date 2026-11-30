# Contributing

Thanks for helping with SkyDemonConnect. Bug reports, ideas and pull
requests are all welcome.

## Reporting a problem

Open an issue with the
[bug report form](https://github.com/saschagrunert/skydemon-connect/issues/new/choose).
It asks for what helps most:

- the SkyDemonConnect version, shown at the top of the tray menu;
- `SkyDemonConnect.log`, from **Open log** in the tray menu, right after
  the problem. Each start writes a new one and keeps the one before as
  `SkyDemonConnect.previous.log`;
- the MSFS version, and whether it is from the Microsoft Store or Steam;
- the aircraft, and its avionics if the problem is with a route;
- the SkyDemon device: the PC, or a tablet or phone, and its system;
- what you did, what you expected, and what happened instead.

To report a security problem, don't describe it in an issue: see
[SECURITY.md](SECURITY.md).

## Building and testing

[Build, test and release](docs/development.md#build-test-and-release)
describes what each target needs. In short, from any OS:

| Command              | What it does                                                 |
| -------------------- | ------------------------------------------------------------ |
| `make build`         | builds `build/SkyDemonConnect.exe`, cross-compiled           |
| `make test`          | runs the tests with the race detector, and `make test-js`    |
| `make test-js`       | checks the plugin's JavaScript with node and runs its tests  |
| `make lint`          | runs the pinned golangci-lint, for the host and Windows      |
| `make lint-js`       | checks the plugin's JavaScript and its tests with ESLint     |
| `make verify-format` | checks the Markdown, YAML, JSON and JavaScript with Prettier |
| `make format`        | formats them                                                 |
| `make demo`          | flies the demo circle in a console, without MSFS             |
| `make bundle`        | builds the release zip with `SimConnect.dll`                 |
| `make help`          | lists all targets                                            |

The Makefile uses the Go of go.mod's `toolchain` line. The root module has
no dependencies; please keep it that way. CI also checks spelling with
[typos](https://github.com/crate-ci/typos) (`_typos.toml` holds the
exceptions), audits the workflows with
[zizmor](https://github.com/zizmorcore/zizmor) and runs the tests on
Windows, which only a Windows machine or CI can do for the Windows-only
code.

## Pull requests

- Keep a change to one topic, with tests for what it changes.
- Match the code around it: short comments that say why, doc comments on
  identifiers, table tests.
- The route plugin and the EFB app in `internal/plugin/package` are plain
  browser JavaScript, without a build step or npm packages.
- Update [README.md](README.md) and the pages in [docs](docs) where the
  change makes them wrong.
- Commits follow the existing style, see `git log`: a short subject in the
  imperative, without a prefix or a trailing period, then a blank line and
  a body wrapped at 72 columns, often a list of `- area: what and why`.
- Things that need MSFS, e.g. a new aircraft or avionics, can't be tested
  in CI: say in the pull request what you tried in the sim.
