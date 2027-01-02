# Development

How SkyDemonConnect works, and how to build, test and release it: for
contributors. What a pilot sees is in the [README](../README.md) and the
pages its [More](../README.md#more) lists.

- [How it works](#how-it-works)
- [Packages](#packages)
- [Build, test and release](#build-test-and-release):
  [building a release again](#building-a-release-again),
  [the golden files](#the-golden-files),
  [the screenshots](#the-screenshots),
  [the plugin's scripts](#the-plugins-scripts),
  [the type check](#the-type-check),
  [the planner's page](#the-planners-page),
  [after an update of MSFS](#after-an-update-of-msfs),
  [to try in the sim](#to-try-in-the-sim),
  [CI's artifacts](#cis-artifacts),
  [the fuzz tests](#the-fuzz-tests), [newer tools](#newer-tools),
  [simulated flights](#simulated-flights),
  [trying a change in MSFS](#trying-a-change-in-msfs),
  [trying an update](#trying-an-update) and [releasing](#releasing)
- [Unstable builds](#unstable-builds)
- [Update signing](#update-signing): [making a key](#making-a-key) and
  [rotating a key](#rotating-a-key)
- [Code signing](#code-signing)

## How it works

SkyDemonConnect loads `SimConnect.dll` at runtime (no cgo) and reads the
user aircraft on every MSFS frame. Thirty times a second it sends the
newest position as
[ForeFlight simulator messages](https://foreflight.com/support/network-gps)
(`XGPS` and `XATT` on UDP port 49002). The track is the ground track,
including wind drift; all directions are true. Once a second it asks
MSFS for the [traffic](reference.md#traffic) and sends it as `XTRAFFIC`.
Alongside, it sends GDL90 to port 4000 of the same addresses: the
heartbeat once a second, and in a flight the own aircraft five times a
second, the traffic with the `XTRAFFIC`, and MSFS's METARs, which the
EFB app hands over, as FIS-B once a second, see
[Traffic and GDL90](rules.md#traffic-and-gdl90). The route plugin is
one plain JavaScript file, `html_ui/SkyDemonConnect/route-plugin.js`,
using the avionics' own flight planning code; `html_ui/Plugins/skydemon-connect.xml`
registers it for each avionics it supports. `go generate` makes it and
the EFB app of the fragments in `internal/plugin/src`, into
`internal/plugin/package`, which is built into the exe.

## Packages

`cmd/skydemon-connect` is the app: its options and settings, and the
wiring of the packages below into the tray's run and the console's.

- `internal/aircraft`: makes a starter SkyDemon aircraft of the sim's
  aircraft, for the EFB app, and keeps the cruise measured in flights
  for it.
- `internal/airspace`: the airspace of the planner's page, in tiles as
  `internal/terrain` has them. `genairspace` in it makes them of openAIP's,
  `build/openaip/airspaces.json`; without that file they are empty, and the
  page says that it has none.
- `internal/appupdate`: the tray's updates, wired by the app to its
  options and settings: when an update is due, its install as the copy
  ends, and what the updates tell.
- `internal/background`: the app's work in the background, which it
  waits for as it stops, and the waits for work, or MSFS, to end.
- `internal/balance`: where a flight is in its aircraft's weight and
  balance envelope as fuel burns, for the planner's page, and, with
  `Pictured`, in every line and word, for the EFB app, whose scripts only
  draw it. `internal/balance/balancetest` has what the tests of both ask.
- `internal/balloon`: a balloon of the tray icon and the size of its
  text, apart from the tray, for what tells the pilot something in one,
  e.g. `internal/simbriefimport`.
- `internal/barejs`: a script without its comments, on the same lines, for
  the exe's plugin and the planner's page.
- `internal/charset`: reads Windows-1252, ISO-8859-1, the ANSI code page
  and text a user wrote in Notepad, whichever its encoding.
- `internal/demo`: a fake flight, a circle, to test SkyDemon without
  MSFS.
- `internal/diskcache`: the namers' cache of openAIP's items and
  GeoNames' places, a file per key.
- `internal/distances`: what a takeoff and a landing need, for the EFB app
  and the planner's page alike, in every word they show of it. Each
  aircraft's handbook is a file in `tables`: the numbers alone, never its
  text or charts, with what was `corrected` in them, examples of the
  handbook, and in `check` the cells of a copy still to look up, which
  `go test -v -run TestCheckCells` prints. A distance too short is the
  worst mistake there: where two sources differ, the longer counts.
  See [Takeoff and landing distances](distances.md).
- `internal/doclinks`: reads the Markdown pages' links and heading
  anchors as GitHub renders them, for the tests that check every
  relative link, every one to main's files on GitHub, and the pages and
  anchors the workflows, the issue forms and the code point at. Others
  check that a page's list of contents has all of it, that a guide page
  stays within its words (`mostWords`), that the pictures are sharp and their
  `alt` texts short, and that the message list quotes each sentence of the Go
  code.
- `internal/efbwindow`: serves the EFB app's page to its window in the
  PC's browser, takes what the EFB app hands over for it, and gives it
  the taps there with the answer, see `taps.go`. Its `page` stands in
  there for what the app's script uses of the EFB; the page is drawn by
  the script itself, see `inWindow` in `src/efb/view.js`. What acts goes
  to the app in the sim by its name, one of `WINDOW_TAPS` in
  `src/efb/window.js` and of `tapNames`; a click on the page's own pin to
  `cmd/skydemon-connect/efbwindowpin.go`. `make screenshots` checks that
  the window shows each screenshot's page as the EFB does.
- `internal/enough`: stops a build whose data has far less of something
  than it had, as where a source calls a field otherwise, for `genairports`,
  `genairspace` and `genplaces`.
- `internal/exexml`: adds or removes SkyDemonConnect in MSFS's exe.xml.
- `internal/feed`: sends the newest position to the outputs, keeps the
  sim's METARs the EFB app hands over and sends them as FIS-B, and tells
  its status. SkyDemon takes the traffic's height relative to the
  pressure altitude of GDL90's Ownship Report. Not yet confirmed in the
  sim: that MSFS gives `PRESSURE ALTITUDE` of the user's aircraft and of
  AI aircraft, each its own, which the GDL90 reports carry.
- `internal/fetch`: the HTTP client and GET the web clients share,
  GitHub's too.
- `internal/fileio`: writes files whole or not at all, under the first
  free name and one Windows can hold, and opens and reads them up to a
  size, again for about a second while another program has them open,
  but for the `Once` reads of a caller that mustn't wait; in a folder
  held, through an `os.Root` of it, so that no name or link leads out of
  it, except where WriteNew puts its new file in place on Windows, by
  path, once the folder was found still to be the one held. Product
  code reads files through it only: `make lint` refuses `os.Open`,
  `os.OpenFile`, `os.OpenInRoot` and `os.ReadFile`, also an `os.Root`'s,
  outside it, `internal/testutil` and the tests. The dev tool
  `internal/plugin/genscripts` is the exception: it reads the fragments
  and the scripts with `fs.ReadFile` of an `os.DirFS`.
- `internal/fisb`: the sim's METARs as FIS-B, the weather of ADS-B
  receivers, for GDL90's Uplink Data messages.
- `internal/flightplan`: reads and writes SkyDemon's `.flightplan`
  files, and knows SkyDemon's Aircraft and Waypoints folders beside
  Routes.
- `internal/foreflight`: the ForeFlight simulator messages SkyDemon reads.
- `internal/forms`: makes the ICAO flight plan and the route for Navigraph
  Charts, and fills in VATSIM's flight plan form and SimBrief's
  dispatch page.
- `internal/gafor`: works out the classes of the planner's GAFOR of DWD's
  weather model. `internal/gafor/fetchgafor` fetches that and writes the
  forecast, see [The planner's page](#the-planners-page).
- `internal/gdl90`: the GDL90 messages of the own aircraft, the traffic
  and the weather.
- `internal/geoid`: how far mean sea level is from the WGS-84 ellipsoid,
  which SkyDemon takes GDL90's geometric altitude to be above. Its table,
  `egm96.bin`, is committed; `gengeoid` in it made it of `egm96-15.pgm`,
  of `egm96-15.zip` in
  [GeographicLib's geoids](https://sourceforge.net/projects/geographiclib/files/geoids-distrib/):
  `go run ./internal/geoid/gengeoid egm96-15.pgm internal/geoid/egm96.bin`.
- `internal/geonames`: names SkyDemon's towns from GeoNames.
- `internal/gtn`: writes the route as a flight plan for the TDS GTNXi, and
  its points' names as the GTN's user waypoints.
- `internal/icon`: draws the tray icon.
- `internal/ident`: makes the names and idents of points alike.
- `internal/logfile`: the log files, the two before kept aside, the one
  of a copy that ends at once, or of a crash, closed and opened again
  around an update, and where a panic's stack goes.
- `internal/notice`: what the app tells unprompted, once: in the tray's
  balloons, or by the EFB app while MSFS runs, and kept for the next
  start where not told.
- `internal/openaip`: names the route's points from openAIP, and tells an
  airport's FIS, or an aircraft's in flight, from its FIS sectors.
- `internal/places`: the places near a position, from the file built
  from GeoNames, and which of them a town is, for the app and the
  planner's page alike.
- `internal/peaks`: the names of mountains and passes, for the planner's
  page, in tiles as `internal/terrain` has them. Its files, `web/peaks`, are
  committed, too. `genpeaks` in it made them of GeoNames'
  [`allCountries.zip`](https://download.geonames.org/export/dump/), about
  400 MB: `go run ./internal/peaks/genpeaks allCountries.zip web/peaks`.
  Likewise `gencities` in `internal/places` made `web/cities.txt`, the cities on
  the map of destinations, of `cities5000.zip`.
- `internal/pln`: writes the route as an MSFS `.pln` flight plan.
- `internal/plugin`: installs the MSFS plugin into the Community
  folders, keeps it current over a run, an update waiting for MSFS to
  close, and holds its sources. Below it, `simtest` flies whole sessions
  of its scripts as a test, see [Simulated flights](#simulated-flights).
- `internal/position`: the aircraft state from the sim to the outputs.
- `internal/prose`: cuts text to a size, at a character, makes an error
  a sentence or a log entry's one line, and sets a number's thousands
  apart, for the names, boxes, balloons, logs and fixed fields of the
  outputs.
- `internal/report`: logs errors that repeat once.
- `internal/route`: the route as the plugins take it, SkyDemon's types
  of its points, and the cap on the countries the namers fetch for one.
- `internal/routeserver`: serves the newest route to the plugins and
  the EFB app, on this PC only. Below it, `formopen` opens VATSIM's
  form, SimBrief's page and Navigraph Charts filled in with a route the
  server hands it,
  `weatherpost` takes the sim's METARs the EFB app posts, and `pace`
  spaces what the requests ask for.
- `internal/semver`: the one order of versions that `internal/update`
  and `internal/plugin` share; the plugin's parse of the versions it
  installed is lenient around it.
- `internal/settingsfile`: reads and edits the settings file's text.
- `internal/simbrief`: imports the latest SimBrief plan as a SkyDemon
  route.
- `internal/simbriefimport`: the app's SimBrief import, for the tray and
  the EFB app, and of new plans by themselves; the app hands it its
  folders.
- `internal/simconnect`: reads the aircraft and traffic from
  `SimConnect.dll`, without cgo, and the sim's airports, waypoints, VORs
  and NDBs.
- `internal/simfixes`: keeps the sim's waypoints, VORs and NDBs and
  names the route's points by them, as the route plugin's facilitiesOf
  does, which `fix-matches.json` in `internal/plugin/jstest/testdata`
  checks for both. Not yet confirmed in the sim: that
  SimConnect_RequestAllFacilities gives the whole world's waypoints, and
  that their list has the waypoint MSFS keeps at each VOR and NDB, of
  its ident, with no type to tell it by, which the namer leaves out by
  its ident, as the plugin's search leaves it out by its type.
- `internal/targets`: turns `-udp` into UDP destinations.
- `internal/terrain`: the highest ground of each cell of a twentieth of a
  degree, for the planner's page. Its files, `web/terrain`, one for each 20°
  by 20°, are committed and only in the page, not in the exe. `genterrain` in
  it made them of Copernicus DEM GLO-90,
  [as Amazon has it](https://registry.opendata.aws/copernicus-dem/):
  `go run ./internal/terrain/genterrain web/terrain`. That reads about
  70 GB, so it is only for another format. `make web` has `genobstacles` put
  DFS's obstacles into them, in `build/terrain`, where `make web-dfs` fetched
  them.
- `internal/testutil`: helpers the tests share.
- `internal/throttle`: spaces the requests to openAIP and GeoNames.
- `internal/tiles`: the format that the files of `internal/airspace` and
  `internal/peaks` share.
- `internal/tray`: the tray icon and menu; its logic is portable, and
  the Win32 calls it makes, all through `internal/win`, are behind an
  interface.
- `internal/update`: checks, downloads and stages updates, swaps them
  in over the copy that runs, starts the new version and waits for it to
  confirm that it runs, putting the old files back otherwise, after a
  minute in which the time the PC sleeps doesn't count.
- `internal/userfolders`: names the user's folders in what the EFB app
  is told without the user's name, says how to allow a write that
  Controlled folder access blocked, and reads and writes the small files
  in the app's folder in `%LOCALAPPDATA%`. A file there but not read
  just now isn't one missing: what would be lost with it, e.g. the note
  of your SimBrief airframes, is read again later, and not written before.
- `internal/webplan`: what the planner's web page knows and works out: it
  opens SkyDemon's files and SimBrief's plans, compares altitudes,
  powers, routes and aircraft, and makes the files and links the page
  hands over, without a network, files or a clock of its own. The exe has
  the flight's time on VATSIM's form, `EET`, its balance for the EFB
  app, `BalanceOf`, and the link of **Open in the planner**, `LinkTo`, from
  it.
  `web/planner.d.ts` is its contract with the page, which a test compares
  with its types. `genairports` in it makes the page's airports, and
  `gensite` the folder that is published, see
  [The planner's page](#the-planners-page).
- `internal/userwaypoints`: names the pilot's user waypoints from
  SkyDemon's GPX files.
- `internal/win`: the Windows helpers: boxes, the hidden windows, their
  timers, the notification area icon, its menu and icons, the single
  instance, the console, MSFS's process, opening files and URLs,
  the process list, the processes' UDP ports (`UDPProcesses`), the session
  of a connection or a process (`ConnSession`, `ProcessIDSession`), and a
  path's short, long and final forms (`ShortPath`, `LongPath`,
  `FinalPath`).
- `internal/zipfiles`: the command that writes the release zip the same
  each time.
- `internal/zipname`: checks the names of a zip's entries for Windows.

## Build, test and release

The exe is cross-compiled with Go from any OS. The Makefile uses the Go
of go.mod's `toolchain` line (downloading it if needed), so that a build
gives the same exe everywhere; CI installs that one, which
`make verify-tidy` checks. `make help` lists the main targets, which
include those that follow; the Makefile describes the helpers CI uses,
such as `make version` and `make last-release`.

| Command                  | What it does                                                                                       | Needs                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `make build`             | builds `build/SkyDemonConnect.exe`, cross-compiled                                                 | Go                                                                               |
| `make test`              | runs `make test-js`, `make test-wasm` (not on Windows), then `make test-go`                        | what those need                                                                  |
| `make test-go`           | runs the Go tests with coverage and, but for three packages without goroutines, the race detector  | a C compiler for the race detector (`make test-go RACE=` without)                |
| `make fuzz`              | fuzzes with each of [the fuzz tests](#the-fuzz-tests) for half a minute                            | Go                                                                               |
| `make test-js`           | checks the plugin's scripts are up to date (with Go), runs their tests and the simulated flights   | node 20.11 or newer, or podman alone with `make test-js NODE='$(NODE_IN_IMAGE)'` |
| `make test-wasm`         | runs the tests of the planner's Go part as WebAssembly, and asks it what the page asks             | Go and node 20.11 or newer, or podman as for `make test-js`; not on Windows      |
| `make test-sim`          | flies the simulated flights against the real route server, and fails unless they flew              | node 16.9 or newer and what `make test-go` needs; not on Windows                 |
| `make lint`              | runs the pinned golangci-lint, for the host, Windows and WebAssembly                               | Go, curl and tar (Windows' own tar on Windows)                                   |
| `make golangci-lint`     | checks the pinned golangci-lint, and the Go code's formatting                                      | Go, curl and tar (Windows' own tar on Windows)                                   |
| `make format-go`         | formats the Go code with the pinned golangci-lint                                                  | Go, curl and tar (Windows' own tar on Windows)                                   |
| `make lint-js`           | checks the JavaScript of the plugin, its tests and the planner's page with ESLint                  | podman                                                                           |
| `make typecheck-js`      | checks the plugin's scripts against the MSFS SDK's typings, and the planner's page's, tsc          | podman                                                                           |
| `make actionlint`        | checks the GitHub workflows with actionlint and shellcheck, and tools/ci's scripts with shellcheck | Go, curl and tar (Windows' own tar on Windows)                                   |
| `make verify-format`     | checks the Markdown, YAML, JSON and JavaScript with Prettier                                       | podman                                                                           |
| `make verify-js`         | runs `verify-format`, `lint-js` and `typecheck-js` at once                                         | podman                                                                           |
| `make format`            | formats them, and the plugin's fragments by its scripts                                            | Go and podman                                                                    |
| `make verify-tidy`       | checks go.mod and tools/go.mod are tidy and pin the same Go                                        | Go                                                                               |
| `make typos`             | checks the spelling with the pinned typos, as CI does                                              | curl and tar (Windows' own tar on Windows)                                       |
| `make zizmor`            | audits the GitHub workflows with zizmor of `ci.yml`'s version, offline unless `GH_TOKEN` is set    | podman                                                                           |
| `make screenshots`       | renders the EFB app's screenshots into `docs/images/efb`                                           | podman                                                                           |
| `make screenshots-check` | checks them against a new rendering, with images of the differences in `build/screenshots`         | podman                                                                           |
| `make govulncheck`       | checks the release build and its tools for known vulnerabilities                                   | Go                                                                               |
| `make demo`              | flies the demo circle in a console, without MSFS                                                   | Go                                                                               |
| `make bundle`            | builds the release zip, with `SimConnect.dll` and `places.bin.gz`                                  | curl, unzip and `msiextract` from msitools                                       |
| `make places`            | builds only `places.bin.gz`, the towns, of GeoNames' cities500                                     | curl                                                                             |
| `make web`               | builds [the planner's page](#the-planners-page) into `build/web`                                   | Go and curl                                                                      |
| `make web-openaip`       | fetches openAIP's points, radio aids, airports and airspace for it, into `build/openaip`           | Go and an openAIP API key as `OPENAIP_API_KEY`                                   |
| `make web-dfs`           | fetches DFS's points, airfields, runways and obstacles of Germany for it, into `build/dfs`         | Go                                                                               |
| `make gafor`             | calculates the GAFOR from DWD's newest weather model, into `build/gafor.json`                      | Go                                                                               |
| `make web-serve`         | builds it and shows it on this PC, `http://127.0.0.1:8080/skydemon-connect/`                       | Go, curl and node 20.11 or newer                                                 |
| `make test-web`          | builds it and tests it in Chromium, WebKit and Firefox                                             | Go, curl and podman                                                              |
| `make web-pictures`      | builds it and takes its pictures, `docs/images/web` and `web/social.png`                           | Go, curl and podman                                                              |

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

### Building a release again

The exe has no Go build ID, which may differ between builds of the same
Go release, so a release after v0.5.0 can be rebuilt byte for byte with
any unpatched build of the Go release in go.mod's `toolchain` line
without a default `GOEXPERIMENT`: the Makefile downloads the official one
unless the local `go` is exactly that version. A patched Go, e.g. a
distribution's FIPS build, may still give another exe. After v0.7.0, the
build sets `GOAMD64=v1`, `GOFIPS140=off` and `GOWORK=off`, and refuses a
`GOFLAGS` or `GOEXPERIMENT`, also one of `go env -w` or a Go's default;
for v0.7.0 and before, unset `GOAMD64`, `GOFIPS140`, `GOWORK`, `GOFLAGS`
and `GOEXPERIMENT`, also with `go env -u`. On the tag,
`make build VERSION=<tag>` gives the exe of the release zip, for
`sha256sum` to compare, and with the `places.bin.gz` of the release zip
copied to `build/`, `make bundle VERSION=<tag> -o build/places.bin.gz`
takes it as it is, rather than make it of the day's GeoNames data, and
gives the release zip itself.

### The golden files

The route's JSON, which the plugin's scripts read, is kept with every key
in `internal/plugin/jstest/testdata/route.golden.json`: a field of the
route added, renamed or dropped fails a Go test until
`go test ./internal/plugin -update` writes the file anew; `make format`
then lays it out as Prettier wants, as `make verify-format` checks. A
JavaScript test checks that the scripts read each of its keys, but those
it lists as sent for neither. Next to it, `cruise.golden.json` keeps the
true airspeed and the endurance VATSIM's form gets of a few routes, which
the EFB app's pilot log is checked against. Its climb and descent are
checked against those of the planner's web page, by the flights of
`golden.json` and `pilotlog.json` in `internal/webplan/testdata`:
`go test ./internal/webplan -update` writes the second of them anew.
`balance.golden.json` has what `/balance` answers of made-up flights, one
for each state and limit, for the page's tests and screenshots to draw.
The rules both Go and the scripts have, e.g. which airport codes are taken,
how far off an aerodrome may be or which names are tanks', are checked by
`internal/plugin/contract_internal_test.go`.

### The screenshots

The pictures in `docs/images/efb` are screenshots of the EFB app's page, which
`docs/efb.md`, `docs/cockpit-setup.md` and the README show. Some are there only
to be looked at before a release, of what goes wrong or of long names, e.g.
`setup-not-taken` or `file-routes`.

How `internal/plugin/screenshots/render.js` makes them:

- It loads the app's script of `internal/plugin/package` into Chromium,
  unchanged, with stand-ins for the EFB's globals (`harness.js`).
- It sets up each state of `states.js`, e.g. `plan` or `taxi`, of a made-up
  aircraft and route. A state runs what the app does where it can: the cockpit
  set-up by its key events, the tracker tick by tick as the aircraft moves, the
  check before takeoff.
- It saves the page, as high as it is, at each width the state names, as
  `<state>-<width>.png`, on the EFB's background: 936 px, the tablet's app area
  in portrait, or 1280 px, a wide window in landscape. The window of the PC's
  browser is drawn with scroll bars, as there.

Each render, on any machine, gives the same pixels:

- It runs in the linux/amd64 build of Playwright's image, which
  `tools/playwright/Containerfile` pins by digest, with the Playwright of
  `tools/js`. An arm64 machine runs it emulated, slower: a Mac as it is, Linux
  with `qemu-user-static` (binfmt) installed.
- Every text is in the Inter of `fonts/`, so that no system font matters.
- The clock and the sim's time are fixed, and no animation runs.

After a change to the page, its styles or the states:

1. Run `make screenshots`. It writes only the images whose pixels changed, or
   are new, optimised losslessly by the oxipng of `tools/js`, a few seconds each:
   the others stay as committed.
2. Commit those. A state or width dropped leaves its images, to delete.
3. Show a new image in the docs by its relative path, with an `alt` text that
   says what it shows, of 40 words at most, and a `width` of half its pixels or
   less. The release zip ships no images: its pages show the `alt` texts, GitHub
   the images.

`make screenshots-check` renders them and fails, listing them, unless each is the
committed one, pixel for pixel, a channel's 2 of 255 aside. It writes each that
differs, optimised, into `build/screenshots`, with `<name>-diff.png`, the
differences in pink over the committed image.

Both also fail where:

- a live value of the page **Flight** no longer fits its line, in any unit, a
  runway or the route on the page **Plan** its own, or one of a few pages its
  window, from 530 to 1280 px,
- the page has not the columns its window's size is to have,
- no state shows a part of the page: add one that does.

CI's `screenshots` job runs `make screenshots-check` when the app's script, the
renderer, its states or font, the images, Playwright's pins, the workflow or the
Makefile's lines of them change. When it fails it keeps `build/screenshots` as
the artifact `screenshots`: if in doubt, commit that artifact's images.

### The plugin's scripts

The plugin's two scripts, the route plugin's `route-plugin.js` and the EFB
app's `SkyDemonConnect.js` in `internal/plugin/package`, are each one
plain script, as MSFS loads them: in an engine without modules, into
instruments that share no code. They are made of the fragments in
`internal/plugin/src` by `internal/plugin/genscripts`, which joins each
script's fragments, in the order it lists them, a blank line apart:

- `src/shared` holds what both scripts have, each fragment between its
  "shared" lines: the constants the shared code reads, the requests and
  the proof of their answers, the helpers, the facility lookups, the
  route's names, the fuel and payload, the cockpit set-up and the poll.
  The set-up's are `power.js`, the avionics' power, `courses.js`, the
  first leg's level and the courses, `runways.js`, where the aircraft is by
  a runway, `frequencies.js`, the NAV, ADF and COM frequencies,
  `setup-vars.js`, the SimVars it sets and reads back,
  `setup-routes.js`, the route or airport it is for, `cockpit.js`, the
  class that runs it, `set-again.js`, what another route there changes,
  `recheck.js`, the reads again after it, `setup-steps.js`, its steps and
  summary, `arrival.js`, the arrival presets, `standby.js`, what the
  pilot chose on a standby, `next-call.js`, the frequency called next,
  `next-vor.js`, the next VOR, and `heading-bug.js`, the heading bug at takeoff
  and on final; NAV1's course after it is the EFB app's `course.js`.
- `src/route-plugin` and `src/efb` hold what only one has, by concern,
  e.g. the avionics, the loads, the levels, the tracker, the sender, the
  HTML and the view.
- `src/efb/style.css` is the style of the EFB app's page, a style sheet as
  any, which genscripts puts into the script as its `STYLE`: without the
  comments, and with the colours its `:root` names in the place of the
  names, as nobody has tried CSS's variables in the EFB's engine.

Edit the fragments, never the scripts, and run
`go generate ./internal/plugin`: a Go test fails while a script differs
from what its fragments make. The scripts stay committed, as the exe
embeds them, and node, ESLint, Prettier and `make typecheck-js` check
them; the fragments, indented as in the scripts and no scripts on their
own, are left out (`.prettierignore`, `eslint.config.mjs`), but for the
style sheet, which Prettier checks. GitHub folds the scripts' changes in a
pull request (`.gitattributes`). `make format` lays out the scripts, and
writes what it changed in one back into its fragment, by
`genscripts -split`: no other change to a script counts.

`make build` leaves the comments out of the scripts it puts into the exe,
nearly half of them (`genscripts -strip`, into `build/scripts`): MSFS
reads less, and as the lines stay, a line that a log names is the same
line in `internal/plugin/package`. `make test-js` runs some of the tests of
those scripts too, `BARE_TESTS`. Every other build, e.g. `go run`, has them
with their comments.

The tests' coverage for Codecov, of `make test-js JS_COVERAGE=1`, is of
the scripts too, so a shared fragment's lines count in each.

Not yet confirmed in the sim, of
[NAV1's course](cockpit-setup.md#the-heading-bug) along the GPS's legs, see
`course.js` of the EFB app; the log's `GPS leg from … to …` tells the values:

- that a TDS GTN writes `GPS OBS ACTIVE`: seen were `GPS DRIVES NAV1`, 1 with
  its CDI on GPS and 0 on VLOC, `GPS WP DESIRED TRACK`, magnetic, and the
  points' idents and places, also of a SID's legs;
- how an autopilot in NAV takes the HSI's course while the GPS drives it.

Not yet confirmed in the sim, of [the approach's card](efb.md#the-approach),
see `approach.js` of the route plugin and of the EFB app:

- that `GPS DRIVES NAV1` and `AUTOPILOT NAV SELECTED` follow the G1000's and
  the G3000's CDI key at once, and that the EFB app reads the avionics'
  `L:WT_MINIMUMS_MODE`;
- that the active leg goes on past the final approach fix with the CDI on
  LOC: else the check stays at the fix, and a go-around within 2 NM of it
  shows amber until 300 ft higher;
- that a localizer's course and glidepath are the chart's, also where the
  variation is large, for a back course and an offset LDA, and that MSFS
  2024's `ils` has them;
- which altitudes, turns and lengths the missed approach's legs and its hold
  carry, and that the final legs name their station and their fix, also with
  Navigraph's data;
- that a G3X Touch tells the approach loaded on its other display, and its
  minimums.

### The type check

`make typecheck-js` runs tsc, with `checkJs`, on the two scripts, against
the typings Working Title publishes on npm of the avionics framework the
sim ships (`@microsoft/msfs-sdk`, `-garminsdk`, `-wtg3x` for the G3X
Touch, `-wtg3000-gtc` and `-wtg3000-common` for the G3000's GTC, and
`-efb-api`) and of the sim's own globals, which those refer to
(`@microsoft/msfs-types`), which `tools/js` pins:
`internal/plugin/typecheck/msfs.d.ts` declares the globals the scripts
read as those packages' and the few types their JSDoc names, e.g. the
`FacilityLoader` and `Fms` that functions take, and the G3000's and the
G3X Touch's plugin binders, which `avionicsOf` types its reads by.
`internal/plugin/typecheck/server.d.ts` types the JSON of the route
server, e.g. `ServerRoute`, which the functions that take a route name in
their JSDoc; `TestServerTypes` checks its keys against the Go types' json
tags. It catches a member of the framework renamed or gone, a call with
too few arguments or one of the wrong kind, e.g. a flight phase where
`setUserConstraintAdvanced` wants an altitude restriction, a key of the
server's JSON misspelled, and a value that may be null used as if it
weren't (`strictNullChecks`), and what the EFB app's page reads of the
app's `Sender` that its window in the PC's browser isn't given, see
`PageSender` in `src/efb/window.js`, but not two numbers swapped, nor
anything of the G1000's binder, which has no typings. `strict` is on but
for `useUnknownInCatchVariables` and `noImplicitAny`, which would need a
type for each of the scripts' some 700 parameters, so values the JSDoc
doesn't name stay as loosely typed as JavaScript has them. Type a function
that other fragments call, and a field set outside a constructor, as
`this.x = null` is typed null. The packages may lag the sim by months, so
a pass says nothing of the MSFS that pilots fly; a Dependabot bump that
fails it tells of a change in the framework the scripts call.

### The planner's page

[The planner in the browser](web.md) is a static page of
`web/`, native modules without a framework or a bundler, over Go built as
WebAssembly, `cmd/web`, with all that is worked out in `internal/webplan`.
`make web` builds it into `build/web`: `planner.wasm` with Go's own
`wasm_exec.js` of the same Go (`make web-wasm` alone), the airports of
OurAirports' newest lists, with their runways of `runways.csv`
(`make web-airports` alone, which `internal/webplan/genairports` makes
smaller), openAIP's reporting points, radio aids, frequencies and facts of
airfields, and DFS's waypoints, radio aids, opening hours, runways and declared
distances of Germany, if `make web-openaip` and `make web-dfs` fetched them before, the
towns' `places.bin.gz` as the release zip has it (`make places` alone), which
the page loads only for a route with a town, the ground of `web/terrain`, with DFS's obstacles in
it if they were fetched, of which it loads the files a flight goes over, mostly
one or two, and up to six more for its map, openAIP's airspace, if that was
fetched, too, in tiles of the same size (`make web-airspace` alone), the names
of mountains of `web/peaks`, which it loads once the profile is opened large,
the Inter of the screenshots, and what
`internal/webplan/gensite` makes of them with `web/`:

- `index.html`, `sw.js`, the manifest, `social.png` and the icons, made of
  `internal/icon`, keep their addresses, as others have them.
- The scripts go without their comments, a third of them, on the same lines,
  see `internal/barejs`: an error names the line of `web/`.
- All else goes into `app-<hash>/`, named by its content, as GitHub Pages
  lets a browser keep each file for 10 minutes: two versions never mix. So
  a script finds a file from its own address, see `addressOf` in
  `web/page/load.js`, never from the page's. Its `SHA256SUMS` lists the
  files, and the folder is named by the hash of that list. The folder of
  the version before stays online, see below: a page still open loads some
  files late, e.g. the airports, and an `index.html` of a cache all of them.
- `index.html` gets the version, and a `modulepreload` for each script
  that `app.js` imports; one that isn't there fails the build.

The policy in `index.html`'s head refuses inline scripts and styles,
also a `style="…"` in markup that a script inserts, and any other site
but SimBrief, Open-Meteo, metars.eu, EasyVFR and, for pictures, open
flightmaps:
set a style by the element's `style` in the script. `TestPolicy` holds it
as it is. The page is for Safari and iPadOS 16 or newer, as older ones
refuse WebAssembly under that policy, and for other browsers of 2024 or
newer, for the styles' `:has()`. The scripts are of ES2022:
`web/tsconfig.json` refuses newer functions, but nothing checks the styles.

`cmd/web` alone uses `syscall/js`: `internal/webplan` is plain Go, whose
tests `make test-go` runs, and `make test-wasm` once more as WebAssembly.
That then loads `planner.wasm` in node as the page does, see
`cmd/web/jstest`, asks it all there is to ask of the files of the tests,
and compares each answer with `web/planner.d.ts`.
Nothing of the page's Go part may import `net/http`, which would make it
twice as large: `internal/simbrief` leaves its `Client` out of a build for
a browser, where the page itself asks SimBrief.

`web/sw.js`, a service worker, has the page start without a connection. It keeps
`index.html` and the files of its folder in the browser's cache, all but the
airports, the cities, `places.bin.gz`, the ground, the airspace and the
mountains' names, which it keeps once asked for them, of later versions too, and
drops the version before only once the new one is there whole. A file with the same hash in
both lists of `SHA256SUMS` it takes over and doesn't load again: `planner.wasm`,
most of it all, so doesn't hold the version, which the page tells it as it
starts. The page comes from the network, as long as that answers within 3
seconds, else as kept; a file of a folder, which never changes, as kept. It has
to stay at its address and to be served by every version from now on: to take it back, publish one that unregisters itself, as a
browser that has it goes on with it. The tests run without it, but for those of
`offline.browser.js`, which say so with `serviceWorkers: "allow"`: they switch
the server off, or publish another version beside it.

As Go's part is the largest file, `gensite` writes its size into `index.html`,
and the page counts what came of it: a file opened, or the example tapped,
before it is there says so much of it is loaded. The airports come only after
it, and not before the pilot opens a file or types a route. A test sees that
with a server that holds a file back half way, see `half` in
`web/test/serve.js`.

`make test-web` runs `web/test/*.test.js` in node and then
`web/test/*.browser.js` with `browserTest` of `browsers.js`, each in the
Chromium and the WebKit of [the screenshots'](#the-screenshots) image, and
those of `firefox.browser.js` in its Firefox: it
fails for each error or warning in the console, a refusal of the policy
among them, and lets no request out: a test answers in SimBrief's place, in
Open-Meteo's with a made-up wind, and in metars.eu's with made-up METARs and
TAFs, else that there are none, see `weather.js`, and in EasyVFR's with its
sign-in and made-up NOTAMs, see `notams.js`. EasyVFR knows the page by the
`CLIENT` of `web/page/easyvfr.js`, which is no secret, and lets a pilot back
only to the address registered for it, `https://saschagrunert.de/skydemon-connect/`:
signing in doesn't work from `localhost`.
With `WEB_COVERAGE=1` Chromium counts the lines of the scripts that the
tests run, into `build/web-coverage`, with a table by folder, the lines
not run in the ten files that have the most, and `lcov.info` there, see
`web/test/coverage.js`. CI shows them on a run's page, job `web-coverage`,
which fails below 96.5 %; Codecov doesn't get it.
In its container the example's airfields lie over the day's, which anybody
may edit at OurAirports. Of those it checks one large airport, and
`gensite` that the page can read them.
`measures.js` finds words that touch, are cut or faint, and buttons too
small for a finger, by the page's elements.

Of each of the first ten tests that failed, a folder in `build/web-failed`
has its error, and a picture and the HTML of its pages. With
`WEB_TRACE=1`, which CI sets for a job run again, as it costs a fifth of the
time, it has Playwright's trace, too, each step with the page before and
after it: open `trace.zip` at
<https://trace.playwright.dev>, which reads it in the browser and sends it
nowhere. CI keeps them for a week, on the run's page: what failed in
`web-part (2)` at the first try is in `web-failed-2-1`.

CI runs it when an input of the page changed, and on `main`, also once a
week, but not again for a pull request merged with just the files its own
run tested (`tools/ci/tested.sh`), as for the screenshots. It splits
the tests among jobs beside each other, `web-part (1)` and so on, by how
long each test took in the last five runs (`tools/ci/times.sh`,
`web/test/parts.js`): as many jobs as it takes for five minutes of tests
each, but twelve at most, as GitHub runs 20 of an account at once. A test
counts once for each browser, and one that wasn't timed yet goes to the parts
in turn. `make test-web WEB_PART=2/12` runs the
second of twelve parts of about as many tests each, and with `WEB_SPLIT` too,
the path in the checkout of a run's artifact `web-split`, just what that
run's job did.
The check to require is `web`: it is there in every run, and passes when
all parts and `web-coverage` did or weren't needed.

The pictures in `docs/images/web`, which `docs/web.md` shows, and
`social.png`, which links to the page show, are taken by
`web/test/pictures.js`, of the example's files. No check compares them, CI's
weekly run only sees that they can be taken, and a change of the page leaves them
as they are: `make web-pictures` takes them anew once before
[a release](#releasing). Only a new section's own picture comes with it:
`make web-pictures WEB_PICTURE=<part of its name>` takes that one alone.

The drawing of a flight, `web/draw.js` with `web/draw`, stands on its own:
it takes a flight and what is picked, and tells the page what the pilot
picks. ESLint refuses an import of the page's there. After a change of how it looks, let `web/test/faults.js` look at
all the flights of `web/test/flights.js` with every pick, at many widths
and text sizes, where the test alone takes a few: no word may touch
another, or the line. That takes about 10 minutes:

```sh
make test-web WEB_TESTS=web/test/draw.browser.js DRAW_SWEEP=full
```

`pages.yml` publishes the page from `main` to GitHub Pages when an input
of it changed since the version that is published, which the page tells in
its head. Weekly, on Wednesday, and on demand (`gh workflow run pages`) it
does so whatever changed, for the newest airports, reporting points and
towns. It doesn't wait for `ci`, which tested the page in the pull request and
does again on `main`: it only tries that the page starts and opens files, and
publishes only `main`'s newest commit. What it asks of the page's address is in
`tools/ci/page.sh`:

- `keep` puts the folder of the version published so far beside the new
  one, each file checked by its `SHA256SUMS`, as Pages serves only what was
  published last. If it can't, as the first time, the run warns and goes
  on: a page still open then has to be reloaded.
- `check` waits, once the page is published, until its `index.html` starts
  the new folder, also where it is of the same version as the one before,
  and compares each file. It prints how `planner.wasm` comes: compressed,
  or the page starts slowly.

Before it builds the page, once a day, it runs `make web-openaip`:
`internal/webplan/fetchopenaip` fetches openAIP's reporting points, its radio
aids, its airports with their frequencies and facts and its airspace, that of the
flight information services with theirs, of the whole world, into
`build/openaip`, in under twenty minutes: the airspace alone is over half a
gigabyte. `make web-dfs` fetches [DFS's data sets](https://aip.dfs.de/datasets/) of Germany's waypoints,
radio aids, airfields, runways and obstacles, with `internal/webplan/fetchdfs`,
into `build/dfs`, and the list of the pages of DFS's AIP VFR, which the page links.
That list is no interface of DFS's: without it the run warns, and the page has no
such links.
Where it can't get all of one of them, `tools/ci/fetch.sh` takes what it got up to a week
before, and the run warns. Without that, as after a change of the fetching, the
run fails, and the page published before stays. So it does where a source has
less than about half of what it had of airfields, frequencies, opening hours, airspaces of a
kind or the like, as after a change of its form: the tools that read it name what
is missing, and `least` in each has the numbers. openAIP's API key is the
repository's secret `OPENAIP_API_KEY`: that step alone gets it, and sends it in a
request's header. DFS needs none. Without the folders, as in CI, `make web` makes
the page without any of them, and with no radio aid known to be in service. To
see it with them, run `make web-dfs`, and
`OPENAIP_API_KEY=… make web-openaip` with a key of your own, see
[Names from openAIP](names.md#names-from-openaip), then `make web`. To try a
change of the fetching with the repository's key, run
`gh workflow run pages --ref <branch>`, which builds and tries that branch's
page and publishes nothing.

The GAFOR isn't in the page, as it is new every three hours. `gafor.yml` runs
`make gafor`, which fetches some 130 MB of the fields of ICON-D2 from
[DWD's open data](https://opendata.dwd.de/), and puts the forecast, some 200 KB,
on the branch `gafor`, which has nothing else and one commit without a parent,
made anew each time. The page asks `raw.githubusercontent.com` for it. As GitHub
starts scheduled runs late or not at all, it is due every quarter of an hour, and
ends at once where the branch has the newest forecast. Where it can't make one,
the page has the one before, and the run fails only once that is 12 hours old.
The areas and routes are in `web/gafor/places.json`, by hand: change a number or
a reference altitude there when a country does. `gh workflow run gafor` makes the
forecast at once, in any case.

`TestKeep` and `TestCheck` of `gensite` run it against a server of their
own, on Linux. The repository's Settings → Pages → Source has to be
**GitHub Actions**, once. To take a version back, revert its commit on
`main`: its folder stays online, which nothing links any more, until the
page is published once more.

### After an update of MSFS

Start each of the avionics and the EFB once, and look in the log for:

- `simconnect: connected to "SunRise" …`, the version and build it is of,
- `route: the G1000's hooks: …`, so the G3000's, the G3X Touch's and the
  EFB's, each `found`,
- `route: the EFB app didn't start in MSFS: …`, or `the route plugin`,
  and `route: the G1000's error: …`: a part of the framework is gone or
  changed. `removed.test.js` of the
  [simulated flights](#simulated-flights) takes the parts away one by
  one, and fails where neither the route arrives nor the log says so: add
  a part the scripts start to use to its list.

Then fly once with it, before the next release:

1. Save a VFR route in SkyDemon and start a flight in the G1000 NXi at its
   first airfield, cold and dark: the route is in the MFD, and the fuel, the
   radios, the altimeter and the heading bug are set.
2. Open the EFB app: the pages **Plan**, **Cockpit** and **Flight** show the
   route, and a tap on a frequency tunes it.
3. Take off and fly the first leg: SkyDemon moves smoothly, the pilot log has
   live times, and the heading bug goes along at the first point.
4. Land at any airfield: the card with the flight summed up comes.
5. Load the same route once in the G3000 and the G3X Touch.
6. Quit MSFS: SkyDemonConnect quits too, where MSFS started it, and its log
   tells of no error.

Note the version and the build of the log's `connected to "SunRise"` line:
the next release's notes name it, see [Releasing](#releasing).

### To try in the sim

What the code takes from documents, or from others' files, and nobody has seen
yet. Each is marked where it counts, mostly with `UNCONFIRMED`: once you tried one, say so
there and take it off here.

In MSFS, with any aircraft:

- The page of the EFB draws SVG, dashes the bar beside planned legs, and shows
  a button pressed as you tap it (`efb/draw.js`, `efb/style.css`).
- Every aircraft tells what its COM and NAV radios have, and on which side,
  which the marks on the frequencies' buttons go by (`efb/tuning.js`).
- With slew, what the ground speed and the height read (`shared/helpers.js`);
  in an active pause, that the speeds stay as they were (`efb/measured.js`).
- Setting the time of day moves the UTC alone; a pause and the sim's rate
  change both clocks alike (`shared/blocks.js`).
- `E:ABSOLUTE TIME` tells the sim's date on the tablet (`efb/sun.js`): the
  log's `the sun at the landing: …` says what came of it.
- `UNLIMITED FUEL` follows MSFS's assistance as it is switched in flight, and
  the calibrated altitude is that of the sim's pressure, whatever is set
  (`efb/tracker.js`).
- `ON ANY RUNWAY` is true on add-on scenery's runways, too
  (`shared/heading-bug.js`).
- The runway's localizer course is magnetic, the sign of its variation, and
  which way and in what unit the needles count (`efb/final.js`).
- A helicopter's `CATEGORY` says so (`efb/touchdown.js`).
- `FLAPS HANDLE INDEX` is above 0 with the flaps set for the takeoff
  (`efb/takeoff.js`): the log's `takeoff: …` says `flaps set`.
- `FLAPS HANDLE PERCENT` is 1 with the flaps full (`efb/final.js`): the log's
  `approach to …` says `not all of the flaps` otherwise.
- An airport without a region gets its altimeter's unit by its place
  (`shared/setup-steps.js`); Bahamian airfields use inHg, by their AIP
  (`shared/constants.js`).
- SimConnect gives the pressure altitude, of other aircraft their own, and
  the flags and the unit of a VOR and a DME (`internal/simconnect`).
- Links open where Explorer is set to open folders in a process of their own,
  also VATSIM's longest (`internal/win/open_windows.go`).

With particular avionics or aircraft:

- G1000 NXi: `BAROMETRIC` sets it below 18,000 ft off STD; a direct-to is kept
  as another route is loaded; its own visual approach has the legs the final's
  course is read of (`shared/setup-steps.js`, `route-plugin/direct-to.js`,
  `route-plugin/approach.js`).
- Two altimeters: `KOHLSMAN_SET` without an index sets only the first; and
  why an autopilot's altitude selector didn't take what was set
  (`shared/setup-steps.js`).
- TDS GTN: that it tells the sim of OBS mode, how it names a point no chart
  shows, and that it tunes the sim's NAV radios (`efb/course.js`,
  `efb/planned-way.js`, `efb/final.js`, `efb/fields.js`).
- An autopilot in **NAV** takes a course that moves with the legs
  (`efb/course.js`).
- An aircraft with an autopilot of its own tells the sim of HDG mode
  (`shared/heading-bug.js`); one with a fuel system of its own keeps MSFS's
  left and right quantities (`efb/tanks.js`).
- COWS DA40, any livery: its `TITLE`, the L:var of the NG's engine once it is
  stopped, and the one the standby altimeter goes by (`shared/constants.js`,
  `shared/setup-vars.js`, `efb/tanks.js`). Black Square's Bonanza: its
  `TITLE` (`shared/constants.js`).

In SkyDemon on a PC, open a file the planner or the SimBrief import saved, see
`internal/flightplan/write.go`. Does it take, as written there:

- the aircraft of the file, found by its name and registration,
- people, baggage and fuel, also of tanks that hold different amounts,
- flight levels, and legs that move with the route's level,
- the cruise profile, also of a second route in the file,
- the alternate,
- the departure's time,
- a leg that climbs or descends only from its start on?

What only SimBrief's or openAIP's answers can show is marked in
`internal/simbrief`, `internal/forms` and `internal/openaip`, and what
SkyDemon counts as reserve in `internal/webplan/needed.go`.

### CI's artifacts

Every `ci` run of `main` builds the zip as well, also the weekly and
on-demand ones. Pushes are tested one after the other, and of those waiting
only the newest stays, so not every commit has a run. Each run keeps the zip
for 30 days as an artifact of its own name, from `git describe --long` of
the highest `v*` tag in the commit's history
(`make bundle DESCRIBE=--long`), e.g.
`SkyDemonConnect-v1.2.0-3-g1a2b3c4.zip`, the commit after the `g`, next to
its `SHA256SUMS` and, but for the weekly run, the bare `SkyDemonConnect.exe`
of a separate build. They aren't zipped once more: downloading the zip from
the run's page, signed in to GitHub, gives the release zip itself, to
extract once. Find the run with `gh run list --branch main --workflow ci`,
but download from its page: `gh run download` takes every artifact for a
zip, so it unpacks the release zip and fails on the others. The artifacts
have no build provenance; a zip published as an
[unstable build](#unstable-builds), which needs no sign-in, keeps its
attestation, also once the next build replaced it. A pull request's run that
tests the real `SimConnect.dll` keeps its zip for 7 days, for that test.

The check to require for the real `SimConnect.dll`'s test is
`simconnect-dll-result`: it is there in every run, and passes when the
test passed or wasn't needed, while the test's own check, which runs only
when an input of the bundle changed, is named differently when skipped.

### The fuzz tests

The fuzz tests, `Fuzz…` functions in the tests of the packages that
parse what comes from outside, e.g. `internal/update`,
`internal/flightplan` and `internal/openaip`
(`grep -rn '^func Fuzz' --include='*_test.go' .` lists them), run in
`make test-go` and CI on their seeds only, as plain tests. CI's weekly run
fuzzes each for half a minute, as `make fuzz` does, and keeps an input that
fails as the run's artifact `fuzz`, for a month. To fuzz one
locally, e.g. for a few minutes:

```sh
go test -run='^$' -fuzz='^FuzzParseVersion$' -fuzztime=5m -fuzzminimizetime=10x ./internal/update
```

Without `-fuzzminimizetime`, a slow target, e.g. `internal/flightplan`'s
`FuzzParse`, spends up to a minute on making each new input smaller, and
tries hardly any.

An input that fails is written to the package's `testdata/fuzz/`, where
every `go test` runs it as a seed from then on: commit it with the fix.

### Newer tools

To bump the MSFS SDK, golangci-lint, shellcheck, typos, node's major
version (to the next LTS), Playwright (its image and `tools/js`
together), Go or zizmor (`ci.yml`'s version and the image in
`tools/zizmor/Containerfile` together), see the comments in the Makefile
and in `.github/workflows/ci.yml`; the weekly `pins` run fails, which
GitHub emails about, while any but node's is behind its latest release of
a week ago or more, Go and the SDK behind their latest.
Dependabot covers the actions, the node image's minor and patch versions
in `tools/node/Containerfile`, Prettier, ESLint, tsc, the MSFS SDK's
typings, oxipng and their dependencies in `tools/js/package-lock.json`,
but for Playwright, and go-winres, govulncheck and actionlint in
`tools/go.mod`, with the dependencies they require. A Prettier bump may
format some files anew: run `make format` and push that to Dependabot's
pull request. An ESLint bump that recommends a new rule fails `make lint-js`
until `eslint.config.mjs` has it. GitHub turns off scheduled workflows after 60 days without
activity in the repository; re-enable the weekly `ci`, `pins` and `pages`
runs, and `gafor`, in the Actions tab if they were.

### Simulated flights

The unit tests in `internal/plugin/jstest` step one script by hand,
against stand-ins. The simulated flights in `internal/plugin/simtest` fly
whole sessions instead: the EFB app's script and the route plugin's, as
generated, run together in one simulated sim on one virtual clock, each
on its own timers, and ask SkyDemonConnect as they do in MSFS. A scenario
is a short script of what the pilot and the world do, and of what the
pilot is then shown. No real time passes, so a flight of half an hour
takes a fraction of a second, and the same run gives the same result
every time: what is random in it comes of a seed.

They fly in two tiers:

- The first, the `*.test.js` files, flies in node alone, against a
  scripted stand-in for SkyDemonConnect (`scripted.js`): it serves the
  route saved last, none, no answer at all, or one that can't be read.
  `make test-js` flies it with the unit tests, also on Windows.
- The second, the scenarios of `served.js`, flies against the real route
  server (`internal/routeserver`) and the real flight tracker
  (`internal/feed`), for what only they decide or tell: which route of a
  plan of several is handed out when, also once SkyDemonConnect started
  again, which file's route is the newest and when it was saved, which
  flight the sim is in, and what the route plugin's set-up did, for the
  EFB app's page. The Go test `TestFlights`
  (`sim_test.go`) starts node with `runner.js` for each scenario and
  answers what it asks over its standard output and input, a line of JSON
  each way, strictly in turn: where the aircraft is, a request of a
  script's, a file SkyDemon saves, a restart. Each request has the
  session's time. The Go side runs in a `testing/synctest` bubble, whose
  clock starts at 2000-01-01 00:00 UTC, as the session's does: it sleeps
  until that time before it answers, so every timer of the Go code fires
  in the same virtual time, and it answers a script's request by the
  server's `ServeHTTP`, without a network. `make test-go` flies it with
  the Go tests. It needs Node.js 16.9 or newer. Without node on the PATH
  that test is skipped, and with an older one, e.g. a distribution's,
  which it names: the Go tests pass without node. On Windows it isn't
  run yet. With `SIMTEST_REQUIRED=1`, as CI's `test` job runs it on Linux
  and `make test-sim`, which flies it alone, it fails instead of being
  skipped. Each of its flights also keeps the stand-in of the first tier
  in step with the real server, in what `scripted.js` copies of it by
  hand: the headers that let a page of the sim's read an answer, what it
  says of an airport's FIS, and how long the route plugin counts as
  asking. A copy that differs from what the real one answers fails the
  flight.

The second tier is the real `routeserver.Server` and `feed.Feed`, not
all of SkyDemonConnect. It leaves out:

- The server's `Serve` and its listener: no network, none of net/http's
  server and its timeouts, and not the look `Serve` takes every five
  seconds for an EFB app that stopped asking. So SkyDemonConnect's log
  never says `the EFB hasn't asked for the route for …`; it does say
  `the EFB asks again`, which the next request logs.
- The server's `NameRoutes` and `Watch`: no point of a route is named,
  e.g. by openAIP, and no route is handed on to the TDS GTNXi.
- The feed's `Run`: no position goes out, e.g. to SkyDemon. The feed
  only tracks the flight, of the positions it is told.
- Most of the server's settings, e.g. openAIP for an airport's FIS, the
  forms of VATSIM and SimBrief, and the sim's METARs.
- The sim's pace: SkyDemonConnect is told where the aircraft is once a
  second, where the sim tells it each frame.
- A restart's downtime: `skyDemonConnect.restart()` quits and starts in
  the same instant, connected to the sim and in the flight at once. A
  scenario that wants SkyDemonConnect down for a while says `quit`,
  stands, and `start`.

A scenario asserts only what a pilot or the log shows: the MFD's
messages, the status and the cockpit set-up's lines of the EFB app's
page, the EFB's notifications, the flight plan loaded or the route sent
to the avionics, the key events, the fuel on board, the block times, and
in the second tier SkyDemonConnect's own log. Besides, the monitor
(`monitor.js`) checks each second of every session what holds in every
flight:

1. Neither script threw, left a promise's failure unhandled, or logged
   an error. A line a script logs with `console.error` fails the session
   unless its scenario said before that it expects it, with
   `expectError` of that script's `log`, e.g. that SkyDemonConnect isn't
   answering in a scenario that quits it; and an error it says it
   expects must come. An error of the engine's in a line logged as any
   other, e.g. `is not a function`, fails it too.
2. The block times of each are in the order of a flight and none is from
   before the session, also once the pilot set the sim's clock.
3. Once both decided whether the newest route counts for the flight,
   they agree, but for the ten seconds one poll may take.
4. At one stand, a route goes to the avionics once and the cockpit is
   set up once, unless the pilot gave occasion for more, e.g. saved a
   route, or, for the route alone, the avionics emptied their flight
   plan. A stand ends where the aircraft leaves the ground, or where
   MSFS moves it on the ground, e.g. by its airport selection.
5. In the air, nothing goes to the avionics without the pilot's LOAD or
   tap on **Send to avionics**.

Only `adapter.js` reads the scripts' own objects, in two groups: what
the EFB app's page shows and what a tap on it does, which it takes where
the page's view does, or, where a scenario opens the app with
`efb.open()`, from the page the view renders; and what neither the
page nor the log shows, for the monitor: whether each script counts the
newest route, for the third check, and the route plugin's block times.
Should the scripts keep these otherwise one day, it alone follows, and a
field that is gone fails the session with its name, rather than read as
nothing. The monitor also fails a session in which it didn't see what it
watches, where there was something to see: a takeoff in each script's
block times of an aircraft that flew, each script's decision on a route
both had, and the log's line of a set-up's start of a script that showed
the pilot a set-up done. So a line or a field that gets another name
can't make a check pass for nothing.

**What they can and can't show:** the sim is a stand-in (`sim.js`,
`g1000.js`, `garmin.js`, `efb.js`): an aircraft that moves as the
pilot's steps say, its SimVars and key events, three made-up airports,
where the magnetic variation is 3° east, a G1000 NXi's flight plan,
question, fuel totalizer and the messages on its MFD, and the EFB's
notifications and its Send to Avionics. A message counts once the MFD
shows it, not one the plugin writes while its line is hidden. It knows
nothing of MSFS that the unit tests' stand-ins don't assume too. So the
flights find what goes wrong between the two scripts and
SkyDemonConnect, and in their timing, e.g. one script taking a takeoff
for a new flight and the other not. They can't find a wrong belief about
MSFS or the avionics, which only a flight in the sim shows. The route
plugin flies as the G1000 NXi's, or, in a session of `avionics`
`"G3000"` or `"G3X Touch"`, as theirs, which empty their flight plan and
close the question with their power, see `garmin.js` and
`power.test.js`. Another avionics has the binder of its own, named in
`world.js`'s `AVIONICS`. A session carries the scripts' GET requests
without headers of their own, for the route and an airport's FIS, and
the POST of a tap on **Load in the G1000** or **Set up the cockpit
now**, and to the real SkyDemonConnect of the page for its window and of
**Create SkyDemon aircraft**, asking SkyDemonConnect first whether it may send it, as a browser
engine does: another, e.g. one with a body, fails it until `world.js`'s
`fetch` carries it too. That `fetch` gives a script of an answer what a
browser engine gives a page of another origin, in both tiers: nothing of
an answer that doesn't allow the origin of the sim's pages, which fails
the request, and of the others' headers those the answer exposes,
besides the few any page may read.

The random walks of `walks.test.js`,
stands, creeps and taxiing in an order drawn of a seed, which the
monitor alone checks, leave out what the two scripts may still see
differently, as each looks at the aircraft once a second by its own
timer: a creep shorter than a second and a half, and a stand within a
few seconds of the two minutes that make the takeoff after it a new
flight. Every run flies six of them, chosen for that rule, see
`walks.test.js`. The random flights of `flights.test.js` are whole ones
of two legs, with a G1000, with a G3000, whose pilot may also switch the
power, and without a route plugin: routes saved, the question answered,
the sim's clock set, SkyDemonConnect restarted, touch and goes,
turnarounds, and MSFS moving the aircraft or restarting the flight.
Besides the monitor's checks, a pilot parked where the newest route
starts must have it. Every run flies twelve of each kind.

**To fly them:**

```sh
make test-js    # the first tier, with the unit tests
make test-sim   # the second tier
node --test internal/plugin/simtest/stand.test.js
go test -count=1 -run 'TestFlights/restarted' -v ./internal/plugin/simtest
```

`go test` keeps a pass of the second tier in its cache while the Go
code, the files of this checkout that node reads, the simulation's, the
unit tests' helpers and the package's scripts, and the `SIMTEST_`
variables stay the same: `TestFlights` reads them for that. `-count=1`
flies it all the same, as the Makefile's targets do. It is needed where
`SIMTEST_PACKAGE` names a folder outside this checkout, and once node
itself changed at its path, e.g. a newer one installed where the test
was skipped for an old one: the cache sees neither.

`SIMTEST_TIMELINE=1` prints each session's whole timeline, also of one
that passed, to node's standard error, which `go test -v` shows for the
second tier. `SIMTEST_WALKS=300` flies that many random walks and
flights, not those of every run, from the seed `SIMTEST_SEED`, 1 unless
given, and `SIMTEST_SEED` alone those of that seed. Fly a few hundred
after a change to the flights' logic, each file alone: three hundred
walks take about a minute, as many flights of each kind about three.
CI's weekly run flies 150 new ones of each; one that fails says its
seed, so fly it again with `SIMTEST_SEED` alone.

```sh
SIMTEST_WALKS=300 node --test internal/plugin/simtest/walks.test.js
SIMTEST_WALKS=300 node --test internal/plugin/simtest/flights.test.js
```

`make test-js`, `make test-wasm` and `make test-web` end a test that still
runs after three minutes, but for an endless loop that never waits, and,
by `jstest/leftover.js`, fail a test file that runs on after its tests,
e.g. by a timer or a browser they left behind, and say what it was.
A node before 24 ends the test's whole file instead, so there that many
flights need a longer limit, in milliseconds:
`SIMTEST_WALKS=300 make test-js JS_TEST_TIMEOUT=600000`.
`SIMTEST_PACKAGE` names another package folder whose scripts the
sessions run, e.g. another checkout's `internal/plugin/package`, to see
what a scenario says of them; a relative path is taken from this
repository's root, in both tiers, and the second tier's Go code is this
checkout's all the same.

**To add a scenario,** add a test to one of the `*.test.js` files, or a
file of its own, or, where the real server's choice of a route matters, a
function to `served.js`, by its name:

```js
test("with a G1000, the route loads by itself at its start", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, avionics: g1000 } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    g1000.mfd.told("EDAA-EDBB loaded");
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
  }));
```

`avionics: null` is an aircraft without a route plugin; a scenario of
`served.js` flies one with a G1000 unless `withoutRoutePlugin` wraps it.
The pilot's steps are in `pilot.js`, e.g. `prepare`, `depart`, `flyTo`,
`arrive`, `stand`, `creep`, `shutDown`, `answer("LOAD")` and `tapSend`;
each that takes time is awaited. `world.js` has the rest of a session:
`skyDemon.save`, `skyDemonConnect.quit`, `start`, `restart` and, in the
first tier, `unreadable`, `msfs.restartFlight` and `msfs.move`, and what
the pilot is shown, by the `avionics` (`g1000.js`), the `efb` (`efb.js`)
and the `cockpit`. What tells something over time is a channel
(`timeline.js`), e.g. `g1000.mfd`, `efb.status`, `efb.notifications`,
`efb.withdrawn` for those of them the app took back, each script's `log`
and `skyDemonConnect.log`: `told(text)` asks for a text after the one
found before it, so a scenario reads in the order of the flight, and
`toldNoMore`, `never`, `count` and `last` ask the rest. Ask for a whole
text where the text is what the scenario is about, e.g. a message the
pilot acts on, and else for the part that tells, by a pattern, e.g.
`/^The G1000 loads /`, so that a line worded anew fails only the
scenarios about it. Where the scenario makes a script log an error, e.g.
as SkyDemonConnect doesn't answer, say so before that step, with the
script's `log.expectError(text)`. The airports and `route` are of
`places.js`. Assert what the pilot sees, not a script's fields, and
leave to the monitor what holds in every flight.

**To read a failure:** a session that fails, by an assertion of its
scenario's or by the monitor, says why, and then who said what in its
last four minutes, a line each, so that it can be read without a
debugger. Where it says when the pilot was told what shouldn't have been
told, as `never` and `toldNoMore` do, it is the three minutes before
that time and the one after it instead: a scenario mostly asks once the
flight is over. E.g., of a route plugin that looked at the aircraft only
with each of its requests, and so missed a creep that split a long
stand:

```text
the EFB app and the route plugin disagree for more than 10 s on whether the newest route counts for the flight: the EFB app says it counts, the route plugin says it doesn't

The session's last minutes, at 1115 s (minutes:seconds, who, what):
15:31.8  pilot              creeps forward for 1.5 s
15:33.3  pilot              stands for 98.5 s, the engine running
17:11.8  pilot              taxies for 60 s
18:11.8  pilot              takes off
18:23.3  G1000 log          taken off after a stand on blocks with the engine running, a new flight: no route for it
18:23.3  G1000 log          No route for this flight: EDAA-EDBB, 13 NM from takeoff
18:23.3  G1000 MFD          SkyDemonConnect: No route for this flight: EDAA-EDBB, 13 NM from takeoff
```

The lines are the pilot's steps, each script's log, with what it logged
as an error told as its `error`, the MFD's messages, the page's texts,
SkyDemon's saves, what the scripts set in the sim and, in the second
tier, SkyDemonConnect's log, in the order they came. The stack below
them names the scenario's step that ran, in both tiers, and a random
walk's name tells its seed and its steps. Should a scenario show a bug
that isn't fixed yet, keep it out of the committed ones until it is:
they all pass.

### Trying a change in MSFS

1. After a change of a fragment, run `go generate ./internal/plugin`;
   then `make build`.
2. On the PC with MSFS, extract a release's zip, for its
   `SimConnect.dll`, into a folder of your own, e.g.
   `%LOCALAPPDATA%\Programs\SkyDemonConnect-test`, and replace its exe
   with `build/SkyDemonConnect.exe`.
3. Quit any other copy and MSFS, and start yours in PowerShell with
   `.\SkyDemonConnect.exe -updates off`. It installs the plugin and the
   EFB app it was built with, as the log's `route: MSFS plugin` lines
   say; where they say that a newer one is there, delete that as in step
   5 and start yours again. It shares your usual copy's settings: don't
   tick **Start with MSFS** in it.
4. Start MSFS. For the next change, quit both first: MSFS loads the
   plugin only as it starts.
5. To go back, quit both, delete `skydemon-connect-plugin` from the
   Community folder, as a release leaves a newer build's, and start your
   usual copy.

### Trying an update

A copy updates itself only if its version is one as the updates parse it
(`internal/update`'s `versionRE`): a release's tag, or a build after one
as `git describe` names it, e.g. `v0.6.1-8-gd0d7e87`. `go build` gives
`dev`, a changed checkout `-dirty` and a clone without tags a bare
commit: none of them update, and their **Channel** and **Check for
updates now** say "development build". `make build` of a clean checkout
with its tags names the exe like a build of main, which does update
itself.

The repository the updates come from (`repo` in
`internal/update/github.go`) and the public keys
(`internal/update/sign.go`) are constants. So a fork's build named like
a version updates itself to this repository's releases, replacing the
fork's code. A fork that publishes builds of its own needs its own
`repo` and keys, see [Making a key](#making-a-key); otherwise build it
without a version, e.g. `VERSION=dev`, or set **Channel** in
**Settings…** to **Off**.

CI's `make-windows` job builds two exes of different versions, puts their
files as the swap of an update leaves them, and starts the new one
(`TestRealUpdate`): it must confirm the update, or, after too many starts
that didn't, put the old one back and start it. No test covers a download
from GitHub, nor the old exe's own swap and start of the new one, in the
exe as it ships: that takes a try by hand.

To try an update by hand, on Windows:

1. `make bundle VERSION=v0.0.1` builds `build/SkyDemonConnect-v0.0.1.zip`,
   older than every build published. It needs what `make bundle` needs,
   see the table above.
2. Quit any other copy, as only one runs at a time, and extract the zip
   into a folder of your own, e.g.
   `%LOCALAPPDATA%\Programs\SkyDemonConnect-test`.
3. With MSFS closed, start it in PowerShell with
   `.\SkyDemonConnect.exe -updates unstable`, which isn't saved, unlike
   **Channel** in **Settings…**, whose choice your usual copy shares. The
   Releases channel installs only a release with `SHA256SUMS.sig`, which
   releases up to v0.6.1 lack. Not with `-console`, which never updates,
   or `-demo`, which doesn't install.
4. As it starts, or with **Check for updates now**, it downloads the
   newest build of main, quits, and starts that: a balloon says
   `Updated to v… (Unstable).` The log's `update:` lines tell each step.

Don't tick **Start with MSFS** in that copy, as it would replace your
usual copy's entry.

### Releasing

Pushing a `v*` tag on `main` runs the release workflow, which publishes
a release with the zip, `SHA256SUMS`, and its signature `SHA256SUMS.sig`
for the app's updates, see [Update signing](#update-signing). The zip
has build provenance, which `gh attestation verify` checks, and an SPDX
SBOM attested to it, naming the Go, go-winres, the MSFS SDK installer
and the GeoNames download it was made with. A tag like `v1.2.0-rc.1`
makes a pre-release, to try the release first, also when published by
hand.

1. If the planner's page looks otherwise than in `docs/images/web`, run
   `make web-pictures` and merge the pictures it changes.
2. Check that `ci` passed on the commit of `main` to release.
3. Do a dry run: **Actions → release → Run workflow** on `main`, or
   `gh workflow run release.yml --ref main`, and wait for it to pass. Run
   it on a branch that changes the release workflow too, before merging.
4. Check the labels and titles of the pull requests merged since the
   last release: the balloon after the update opens this release's page,
   which is all a pilot hears of it. For release notes users can read,
   save a draft for the tag on GitHub's releases page first, what no
   longer works on top, e.g. an option that is gone. See the release
   notes below.
5. Push the tag, e.g. `v1.2.0`, at that commit. It must be a version as
   the app's updates parse it: `v1.2.3`, or with a pre-release of
   dot-separated letters and digits, not `-dirty`.
6. Watch the run: `sign-sums` signs `SHA256SUMS` with the
   `update-signing-stable` environment's key, then the `release` job
   checks the files, attests them and publishes the release. If a job
   fails, re-run the failed jobs, within 30 days, as long as the run's
   artifacts are kept.
7. Check the release: its three assets, the GeoNames line in its notes,
   and the zip with the command in
   [Checking the download](install.md#checking-the-download). A copy on
   the Releases channel downloads it at its next check, or at once with
   **Check for updates now**, and installs it once MSFS isn't running.

Nothing waits for an approval on GitHub: the repository's "release tags"
ruleset lets only admins make, move or delete a `v*` tag, and only
commits on `main` are released, so keep that ruleset.

The release runs `ci` too, but for the steps of third-party tools that
fetch code as they run (the Codecov upload, typos, zizmor): any job of a
run can upload or replace the run's artifacts. Each job of the release
gives the SHA-256 of what it made as an output, which no other job can
set, and the jobs after it check the artifacts against it, up to the
files published. The `run-exe` job extracts the zip on Windows and starts
its exe with `-console -demo -quiet -udp 127.0.0.1:<port>`,
then in the tray with `-demo -udp 127.0.0.1:<port>`,
which must each send `XGPS` to that port, the tray's without a panic in
its log nor a crash log kept (`TestRealExe`), as `ci`'s `make-windows`
job does with the exe it builds; `make verify-version` checks that the exe's
`LDFLAGS` set the version, and the zip's exe must hold it.

The dry run builds the commit, named as `ci`'s bundle names it, and runs
all but signing and publishing, never asking for the signing
environment. Without it a tag runs those steps for the first time, with
the workflow as it is at the tag, so that a mistake there costs a moved
tag or a version number: the build to bundle hand-off, the GeoNames
SHA-256 that `genplaces` prints (its `TestSummaryReleaseReads` keeps that
line as the workflow reads it), the SBOM and the tests of the zip.
Signing runs the same `sign.yml` as every unstable build. Still only a
tag runs:

- the `update-signing-stable` environment and its key, in `sign-sums`;
- the `release` job: its checks of the files against the other jobs'
  outputs, and of the zip's exe and `SimConnect.dll` against `build`'s
  and the Makefile's `SIMCONNECT_SHA256`, the build provenance and the
  SBOM's attestation, and the release notes;
- publishing: a new release, or the assets of a draft or of a release
  published by hand, with the checks for an immutable one or one with
  assets already, see below.

The release notes:

- **Without a release made by hand**, the notes link the pages the zip
  ships, and the code signing and privacy policies, on GitHub, as
  [`release.yml`](../.github/workflows/release.yml) lists them
  (`internal/update`'s tests check them against the Makefile's
  `BUNDLE_FILES`), give the SHA-256 of the
  GeoNames `cities500.zip` that `places.bin.gz` was made of, and list
  what GitHub generates from the pull requests merged since the last
  release, the newest tag like `v1.2.0` before it, except Dependabot's:
  their titles, those labelled `for pilots` first, the others below
  **Internal**, see [`.github/release.yml`](../.github/release.yml). So
  each change a pilot notices needs the label and a title they
  understand, without a prefix: the `notes` workflow fails where a commit
  says `feat:` or `fix:` and the label is missing, or the title says so, too.
- **The MSFS version tried**: put a line on top, of the flight of
  [After an update of MSFS](#after-an-update-of-msfs), e.g.
  `Last tried with MSFS 2024 <version>`, so that a pilot can tell whether a
  new update of the sim came since. Without such a flight leave the line out,
  rather than name a version nobody tried.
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

## Unstable builds

Once `ci` passed for a push to `main`, the `unstable` workflow publishes
the zip of `main`'s newest commit as a pre-release, which anyone, and
the app's updates on the Unstable channel, can download without signing
in to GitHub, as a run's artifacts need. What pilots are told of it is
in [Unstable builds](install.md#unstable-builds).

What it publishes, which the app's updates may rely on:

- **The unstable build** is, of the pre-releases
  `GET /repos/saschagrunert/skydemon-connect/releases` lists whose tag
  is `unstable-` followed by a build's version, the complete one (see
  below) of the highest version, as `internal/update` orders versions:
  by the `v*` tag's numbers and pre-release, as semantic versioning
  does, then by the commits since it; not by the list's order or dates.
  One of a release's version, e.g. `unstable-v9.0.0`, is skipped, as no
  build after it would be newer. There may be none, before the first
  publish or once deleted by hand: then there is nothing to update to.
  Without signing in, GitHub allows 60 requests an hour from an IP
  address, shared by all that use it: check rarely, with one request a
  check. Being a pre-release, it is never `releases/latest`.
- **Its tag** is `unstable-<version>`, made at the commit the zip was
  built of and never moved, with the version
  [`ci`'s artifacts](#cis-artifacts) are named by, also on a
  tagged commit (`v0.7.0-0-g…`), which the exe's `-version` prints.
  **Its title** is the version alone.
- **Its assets** are `SkyDemonConnect-<version>.zip`, the zip `ci`'s
  `bundle` job built; `SHA256SUMS`, whose one line, the zip's SHA-256 and
  name, tells the version; and `SHA256SUMS.sig`, signed with the unstable
  key, see [Update signing](#update-signing).
- **Its notes** say it is an untested build of `main` and give the
  commit's SHA and subject and the URL of the `ci` run, then GitHub's
  notes as for a [release](#releasing), since the newest `v*` tag without
  a pre-release in the commit's history.
- **Replacing it**: each publish makes a new tag and release, with all
  assets uploaded before it is published, and only then deletes the
  unstable releases before and their tags. For those seconds, or after a
  run that failed in between, two may be out. A complete one has all
  three assets and the zip that `SHA256SUMS` names; check the signature,
  then the zip against it. Anyone who watches the repository's releases
  is told of each; that is meant so.
- **Build provenance**, which
  `gh attestation verify SkyDemonConnect-<version>.zip -R saschagrunert/skydemon-connect --signer-workflow saschagrunert/skydemon-connect/.github/workflows/unstable.yml --source-ref refs/heads/main --source-digest <commit>`
  checks, also once the release is gone, with the commit's full SHA from
  the notes, which starts with the hex after the `g` of the version,
  names the `unstable` workflow, which publishes the zip, not
  `ci`'s run, which built it.

The workflow publishes only for a `ci` run of a push to this
repository's `main` in which every job passed or was skipped, and only
while `main` is still at that commit. Before it signs, it checks the zip
and `SHA256SUMS` that `ci`'s `bundle` job uploaded, as any job of that
run could have replaced them: it makes the zip anew of the commit, with
`places.bin.gz` of GeoNames' data downloaded anew, which must give the
zip itself byte for byte, and starts its exe on Windows. How, and why,
is in the comments of `.github/workflows/unstable.yml`.

A commit that fails `ci`, or passed after `main` moved on, is never
published, and the unstable build stays the last one published. To
publish once more, e.g. after a flaky failure, re-run `ci`'s failed
jobs, or the failed `unstable` run, of `main`'s newest commit. When
GeoNames made its data anew between `ci`'s `bundle` job and the
`unstable` run, re-run `ci`'s `bundle` job; while GeoNames can't be
reached, nothing is published.

The "release tags" ruleset covers `v*` tags only, so the workflow's
token may make and delete the `unstable-*` tags. It is unverified on
GitHub whether that token, which may not change workflows, may make a
tag at a commit of `main` that changed one. With immutable releases on,
a tag name can't be used again once its release is deleted: a commit
published before, e.g. as `main` was moved back to it, can't be
published again, and the next commit is. Clones keep the `unstable-*`
tags they fetched: `git fetch --prune --prune-tags` drops the ones
deleted. The Makefile and `ci` name builds by `v*` tags only, so that no
`unstable-*` tag ever names one.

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
zip, of the channel's kind (a build's for `unstable`, a release's or a
pre-release's for `releases`), checks that the key is one of the
channel's, the key or its next, whose public halves
`internal/update/sign.go` has, and never prints the key. Without the
secret the job fails and nothing is published: a release without the
signature would not be installed by any copy.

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
has the next key, signed with the stable key: v0.7.0 is it. Copies older
than v0.7.0, which never installed it, need to be installed anew by hand
once the key is rotated.

So the stable key can be replaced now, e.g. as it leaked, was lost or
is to be retired, without a release in between:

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
switching **Channel** to **Releases** until it is installed, then back,
or by extracting its zip by hand. Should the stable key and its next
both be lost, the other way round works: copies on Unstable still take
the builds of main, signed with the unstable key, so put new stable keys
into a build of main; copies on Releases get them by switching
**Channel** to **Unstable** until that build is installed, then back.
Only a copy that does neither stays as it is, which is why the seeds
are kept offline too.

## Code signing

Releases are not Authenticode-signed, see the
[Code signing policy](../README.md#code-signing-policy): the SignPath
Foundation declined the application in December 2026. Should a new one
succeed, bring back the release workflow's `sign` job, which signed the
exe through SignPath, between the `build` and `bundle` jobs, and the
steps to set SignPath up, in this section, both from commit `b8c2f24`.
