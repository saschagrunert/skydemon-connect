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

The exe builds from any OS, with `make build`. Run what fits your change:

| You changed                                    | Run                                                               | It needs                  |
| ---------------------------------------------- | ----------------------------------------------------------------- | ------------------------- |
| Go code                                        | `make lint test-go`                                               | Go, and a C compiler      |
| the plugin's fragments, `internal/plugin/src`  | `go generate ./internal/plugin`, then `make verify-js test-js`    | Go, node and podman       |
| the look or the texts of the EFB app's page    | the same, and `make screenshots`: commit the images it changes    | Go, node and podman       |
| the planner's page, `web/`                     | `make verify-js test-web`                                         | Go, curl and podman       |
| the look of the planner's page                 | the same, and `make web-pictures`: commit the pictures it changes | Go, curl and podman       |
| what the planner works out, `internal/webplan` | `make lint test-go test-wasm test-web`                            | Go, node, curl and podman |
| the golden files, `go test … -update`          | `make format`                                                     | Go and podman             |
| Markdown, YAML or JSON                         | `make verify-format typos`, and `go test ./internal/doclinks`     | Go, curl and podman       |
| the workflows or `tools/ci`                    | `make actionlint zizmor`                                          | Go, curl and podman       |
| `go.mod` or `tools/go.mod`                     | `make verify-tidy`                                                | Go                        |

`CONTAINER_RUNTIME=docker` uses docker in podman's place. CI fails where an
image of the EFB app's page differs; the planner's pictures nothing checks.
[Build, test and release](docs/development.md#build-test-and-release)
lists all targets and what each needs, `make help` the main ones, and
[the plugin's scripts](docs/development.md#the-plugins-scripts) and
[the planner's page](docs/development.md#the-planners-page) say how those are
laid out.

The Makefile uses the Go of go.mod's `toolchain` line. The root module has
no dependencies; please keep it that way. `_typos.toml` holds the exceptions
of [typos](https://github.com/crate-ci/typos). CI also runs the tests on
Windows, which only a Windows machine or CI can do for the Windows-only
code.

## Pull requests

- Keep a change to one topic, with tests for what it changes.
- Label a change pilots will notice `for pilots`, and give it a title
  they understand, without a prefix: the release notes list those first, and
  a check fails for a `feat:` or `fix:` without them.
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
  imperative, with `feat:` or `fix:` before it for what pilots notice and
  without a trailing period, then a blank line and
  a body wrapped at 72 columns, often a list of `- area: what and why`.
- Things that need MSFS, e.g. a new aircraft or avionics, can't be tested
  in CI: say in the pull request what you tried in the sim, see
  [Trying a change in MSFS](docs/development.md#trying-a-change-in-msfs).
