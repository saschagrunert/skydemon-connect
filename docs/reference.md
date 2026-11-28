# SkyDemonConnect in detail

What the [README](../README.md) leaves out: the tray menu, starting with
MSFS, the demo, traffic, SkyDemon routes in the G1000, the TDS GTNXi and
the EFB app, filing them on VATSIM, updating, all options and how to build
it.

## Tray icon

| Icon  | Meaning                                                     |
| ----- | ----------------------------------------------------------- |
| green | sending positions; hover for altitude, speed and track      |
| grey  | waiting for MSFS: not running, loading or in its menu       |
| red   | a problem, e.g. `SimConnect.dll` missing; hover for details |

The menu shows the status and where positions go (UDP addresses, the COM
port), then [**File on VATSIM…**](#filing-on-vatsim), **Start with MSFS**,
**Open log** and **Quit**. An item is greyed out when it can't work:
**File on VATSIM…** with `-no-route`, **Open log** when no folder for the
log was writable, **Start with MSFS** when no MSFS 2024 install was found
or the exe's own path is unknown. The item says which. Without a route
saved, or with one that can't be read, **File on VATSIM…** says so once
clicked.

In MSFS's menus no position is sent and SkyDemon shows the GPS as lost.
During an active pause (the Pause key) the last position keeps being sent,
standing still once MSFS's frames stop changing. Whether MSFS 2024 counts its
Esc menu as a menu or as a pause is not verified yet; the log says which
(`simconnect: no flight running` or nothing).

Only one copy runs at a time in a Windows session. Each start writes a fresh
`SkyDemonConnect.log` next to the exe (or in `%LOCALAPPDATA%\SkyDemonConnect`
if that folder is read-only) and keeps the previous one as
`SkyDemonConnect.previous.log`; `-console` writes none. A copy run from the
same folder in another Windows session, or started by MSFS while another copy
runs, logs to `SkyDemonConnect.<number>.log` instead, which is deleted after
a week.

## Start with MSFS

**Start with MSFS** adds the exe to MSFS's `exe.xml` (Microsoft Store and
Steam), so that MSFS starts it and it quits with MSFS. The entry gets the
options this copy was started with that differ from the defaults, e.g.
`-udp`, but not `-auto`, `-console`, `-demo`, `-demo-lat`, `-demo-lon`,
`-test-traffic`, `-quiet` or `-version`, which only make sense for one
start. `-no-route` and `-routes` are passed on.

The original `exe.xml` is backed up once to `exe.xml.bak-skydemonconnect`
(an empty one if there was none), and the file as it was before the latest
change to `exe.xml.prev-skydemonconnect`. After moving the exe, or to change
the options, start it the new way: the menu item then reads "Start with MSFS
(not set up for this copy, click to fix)", and a click replaces the entry
with this copy's.

MSFS starts it with `-auto`, and it exits when MSFS exits. If it can't tell
that MSFS started it, it exits when MSFS's SimConnect session ends instead,
and keeps running if MSFS closes before a session started.

To add it by hand, edit
`%LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\exe.xml`
(Store) or `%APPDATA%\Microsoft Flight Simulator 2024\exe.xml` (Steam). If
the file doesn't exist, create it like this; otherwise add only the
`<Launch.Addon>` block inside `<SimBase.Document>`:

```xml
<?xml version="1.0" encoding="Windows-1252"?>
<SimBase.Document Type="SimConnect" version="1,0">
  <Descr>Auto launch external applications on MSFS start</Descr>
  <Filename>exe.xml</Filename>
  <Disabled>False</Disabled>
  <Launch.ManualLoad>False</Launch.ManualLoad>
  <Launch.Addon>
    <Name>SkyDemonConnect</Name>
    <Disabled>False</Disabled>
    <Path>C:\Users\you\AppData\Local\Programs\SkyDemonConnect\SkyDemonConnect.exe</Path>
    <CommandLine>-auto</CommandLine>
  </Launch.Addon>
</SimBase.Document>
```

## Demo

`.\SkyDemonConnect.exe -demo` flies a 100 kt circle without MSFS, to test
the connection; quit the tray copy first, as only one runs at a time.
`-demo-lat` and `-demo-lon` move the circle. Add `-test-traffic` for three
made-up aircraft around yours, to see traffic in SkyDemon.

## Traffic

Every aircraft and helicopter MSFS simulates within 30 NM is sent to SkyDemon
once a second, the 50 nearest if there are more, whoever created it: MSFS's
own AI and live traffic, and traffic injectors such as BeyondATC or FSLTL.
Whether MSFS 2024 hands out multiplayer aircraft this way is not verified
yet. The label is the aircraft's ATC ID as MSFS shows it, for airliners
mostly the registration rather than the flight number, or `T` and its
made-up ICAO address without one. Airborne aircraft come first, parked ones
last. Aircraft labelled `AS-GEN`, MSFS's generic AI models, are left out,
as they exist only in your sim, not on VATSIM or IVAO. Traffic goes over
UDP only, as NMEA on `-com` has no traffic sentences, and so does
`-test-traffic`. `-no-traffic` turns it off.

## SkyDemon routes in the G1000

The route you last saved in SkyDemon on this PC goes to the G1000 by itself,
in any aircraft with Working Title's G1000 NXi, both the MSFS 2024 one and
the one carried over from MSFS 2020, e.g. in the COWS DA40 or the Carenado
C182T:

- **On the ground** within 5 NM of the route's start, the route replaces the
  G1000's flight plan right away: once the G1000 has loaded the EFB's flight
  plan, usually about 10 seconds after the flight has started, or as soon as
  you save it.
- **Elsewhere and in flight**, a route saved during the flight makes the MFD
  ask first: **LOAD** replaces the active flight plan, **KEEP** leaves it, and
  either way the route isn't offered again until it is saved with changes to
  its points, altitudes or flight rules; changing only its fuel or payload
  doesn't. In flight the G1000 then flies to the nearest leg. A route saved
  before the flight, likely one for another day, is only loaded at its start.

The route last saved is the folder's newest file by modification time:
deleting it hands on the one saved before it, as a new route.

SkyDemon saves positions only, no names or airport codes, but what each
point is. Each of its aerodromes becomes the sim's airport within 1 NM, the
first and last one the departure and destination; each radio aid the sim's
nearest VOR or NDB within 0.25 NM; and any other point, e.g. a reporting
point or an IFR waypoint, the sim's nearest waypoint, VOR or NDB within
0.1 NM, as SkyDemon places it on one. Within 10 m of each other, a VOR goes
before an NDB, and for other points a waypoint before both. That finds a
VOR or NDB, an IFR waypoint such as ERUKI, and a VFR reporting point only
where the sim has one there among its waypoints. Every other point becomes
a user waypoint `SKD…`, as does one on the same navaid or waypoint as the
point before. Runways, circuits and procedures aren't carried over.

When MSFS doesn't answer the search for a navaid or waypoint within 10
seconds, e.g. while it still loads its data as the flight starts, that
point stays a user waypoint, and after two such points the rest of the
route's do; the MFD says so. On the ground at the route's start the G1000
then loads it once more, and the EFB app below, if it sent the route by
itself, sends it once more when the points are found.

The altitudes of the legs go to the waypoints, as in SkyDemon's profile: a
waypoint is crossed at the altitude of the leg that starts there, climbing or
descending to it before, or, if SkyDemon plans it so, at the altitude of the
leg that ends there, e.g. with a climb that airspace only allows after the
waypoint. The G1000's VNAV plans one descent and shows only its altitudes, so
the flight plan shows them from the last waypoint reached climbing on: its
altitude, and each lower one after it at the waypoint where it is reached. The
waypoints before it show none, and neither does an altitude between two
waypoints, such as a leg flown higher than both its ends. When a descent
before the last climb is left out that way, the MFD says how many altitudes
are. The destination, if it is one of the sim's airports, gets its circuit
altitude, its elevation plus 1000 ft rounded up to 100 ft, when that is below
the last leg's altitude; VNAV then plans the descent to it. When a waypoint
of the descent is too close to the next lower altitude for a descent from its
own, e.g. the last waypoint reached climbing, with the destination's circuit
altitude close behind it, that waypoint shows none, so that the descent can start before it;
the waypoint before it is then checked the same way. The climbs stay yours:
VNAV only flies descents.

It works with two parts:

- SkyDemonConnect reads the newest `.flightplan` in `SkyDemon\Routes` in
  your Documents folder, where SkyDemon saves routes on the PC (`-routes`
  for another folder). It hands it out on `http://127.0.0.1:49080/route`,
  to this PC only, so the firewall doesn't ask. A route usually only names
  its aircraft: SkyDemonConnect then reads it from SkyDemon's `Aircraft`
  folder, the file with the same name and registration, and again when the
  aircraft is changed or added there. With `-routes`, that folder is the
  one beside the nearest folder named `Routes` the given one is in, else
  the one beside the given folder.
- A plugin for the G1000 asks for it every few seconds. SkyDemonConnect
  installs it as the package `skydemon-connect-plugin` in MSFS 2024's
  Community folder, found through MSFS's `UserCfg.opt`. MSFS loads it at
  its next start; the log (`route: MSFS plugin …`) says what happened.
  Another package of that name, or a link to one, is left alone.

After an update of SkyDemonConnect, the plugin is updated when its files
changed, but not while MSFS runs, as MSFS only reads its packages when it
starts: with **Start with MSFS** that is when MSFS closes, so the new plugin
runs from the next start on. Until then the MFD and the EFB app say to
restart MSFS. Quit SkyDemonConnect while MSFS runs, and the update waits
until the next time SkyDemonConnect runs and MSFS is closed or closes.

A route planned on a tablet reaches the G1000 once it is opened and saved in
SkyDemon on the PC.

`-no-route` turns all of this off, also for the GTN, the EFB and VATSIM
below, and leaves the plugin alone. To remove the plugin, delete the
`skydemon-connect-plugin` folder from the Community folder while MSFS is
closed, and start SkyDemonConnect with `-no-route` from then on; otherwise it
installs the plugin again.

### TDS GTNXi

With the [TDS GTNXi](https://www.tdssim.com) installed, the saved route also
goes to its flight plan folder, `%PROGRAMDATA%\TDS\GTNXi\FPL`, as
`SKYDEMON.gfp`. While SkyDemonConnect is connected to MSFS, it writes the
newest route, and again each time a route is saved. On the GTN, open the
flight plan catalog and choose **Menu → Import → SKYDEMON**. If it isn't
listed, restart the GTN: some versions read the folder only when they start.
The plan has no altitudes: the GTN's format has none.

The airport codes come from MSFS: SkyDemonConnect asks it for every
airport of the world once it connects, also without the GTN, for
[VATSIM](#filing-on-vatsim), and again when a flight starts if the answer
in its main menu came short, and each of SkyDemon's aerodromes becomes the
one within 1 NM, as for the G1000. Until MSFS has answered, the plan holds
positions only, and it is written again with the codes then; a plan of the
same route with more codes is kept until MSFS's whole list came. The log
says which (`route: … for the GTN`). The other points stay positions: the
GTN gets no navaids or waypoints, which would need MSFS's list of all of
them.

### The EFB app

SkyDemonConnect's package also brings the EFB app **SkyDemonConnect**, in
every aircraft. Its page shows the route last saved, as a pilot log:

- the aircraft, the rules, and the cruise profile planned with: its
  airspeed, true or indicated as the profile has it, and fuel burn at the
  route's altitude, the climb and the descent;
- each leg with its altitude, magnetic track, distance and the profile's
  airspeed at that altitude, to the airport, navaid or waypoint found as
  for the G1000, else to a position;
- the fuel and payload planned, and the endurance at the cruise burn
  after the taxi fuel.

SkyDemon saves no winds with a route, so there is no heading, ground speed
or time planned. In flight the page fills them in from the aircraft
instead: the ground speed, the fuel on board and the fuel flow, and for
each waypoint ahead the time to it, the time there in UTC and the fuel
left there, as the aircraft flies now; the legs behind it turn grey. Below,
it notes the block times as they happen: engine start, off blocks,
takeoff, landing, on blocks and engine stop, in the sim's UTC, and the
flight and block time. A flight started in the air, or with the engine
running, has none for what came before.

#### Other avionics

Avionics without a plugin of their own, such as the GNS 430 and 530 of MSFS
2024, get the route from the app. It sends the route to the avionics as the
EFB's **Send to Avionics** does, without the tap, to all of the aircraft's
avionics that take routes from the EFB:

- **On the ground** within 5 NM of the route's start it sends it right away,
  15 seconds after the flight has started, or as soon as you save it. Should
  SkyDemonConnect start only during the flight, the app waits about half a
  minute, until a G1000 plugin would have asked as well.
- **Elsewhere and in flight**, a route saved during the flight brings a
  notification; open the app and tap **Send to avionics**. It also sends a
  route saved before the flight, which is only sent by itself at its start.

The page says whether and when the route was sent, with a green dot; **Send
again** sends it once more, e.g. after the flight plan was changed in the
avionics. In an aircraft whose G1000 loads the routes, the app sends
nothing: the G1000 plugin loads them, with their altitudes. The avionics get
the route as the EFB would send it, with the airports, navaids and waypoints
found as for the G1000, the highest altitude as the cruise altitude and no
altitudes per leg.

#### Fuel and payload

On the ground, **Load fuel and payload** puts the route's weight and
balance into the aircraft, also one with a G1000:

- The fuel planned, all tanks together, goes into the aircraft's main tanks
  first, then into its auxiliary, tip and external ones, each kind spread by
  the tanks' capacity, up to what they hold. Aircraft with MSFS 2024's
  modular fuel system don't say which tank is which: there it is spread over
  all of them. SkyDemon saves fuel in litres, or in kg for an aircraft that
  measures it by mass; a route whose aircraft isn't in it nor in SkyDemon's
  `Aircraft` folder doesn't say which, and the page shows the fuel as
  assumed litres.
- Each payload goes onto the aircraft's station of its kind, found by their
  names: pilot, front seat, rear seats left and right, baggage. A row
  planned as one, e.g. "Front seats" or "Rear seats", is split evenly over
  the row's two stations. The page shows which goes where, and which has no
  station in the aircraft.

The app then reads back what the aircraft holds and says so: some aircraft,
e.g. with their own tablet for fuel and payload, keep theirs and take none.
The EFB's own Mass and Balance page doesn't show weights set this way, a
known shortcoming of MSFS 2024, though the aircraft flies with them.

### Filing on VATSIM

VATSIM takes flight plans on its website only. **File on VATSIM…** in the
tray menu, or **File on VATSIM** in the EFB app, opens its flight plan
form in the PC's default browser, filled in with the route last saved. Log
in there if asked, check the plan, change what you like and press File;
your pilot client, e.g. vPilot, finds the plan when you connect. The EFB
app only asks SkyDemonConnect to open the form, on the PC: in VR, take the
headset off for it. A web page in a browser can't make SkyDemonConnect
open anything, and it only ever opens VATSIM's form.

The plan comes from the route and its aircraft, as set up in SkyDemon:

- the callsign is the registration without its dash, e.g. DEXXX, also as
  REG/; the type, the wake category by the maximum take-off mass (L up to
  7000 kg, M below 136000 kg, H from there), the equipment and the
  transponder as SkyDemon has them, S added where it lists VHF, VOR and
  ILS (V, O and L); PBN/, COM/, NAV/ and the Mode S address as CODE/;
- the rules are the route's, the type of flight G;
- the departure and the destination are the ICAO codes of the sim's
  airports at SkyDemon's first and last aerodrome, as for the GTN. The
  sim's list of airports is kept in `%LOCALAPPDATA%\SkyDemonConnect`
  (`airports.gz`, a few hundred KB), so that a plan filed at the desk, with
  MSFS closed, gets the codes of the last session. Without one, e.g. for
  a strip, or before MSFS ever answered, it is ZZZZ, with the position as
  DEP/ or DEST/ and, as the form has no field for these, in the remarks;
- off blocks 15 minutes from now, rounded up to 5 minutes, in UTC, with
  its date as DOF/;
- the cruising speed is the profile's true airspeed at the route's level,
  an indicated one made true by 2 % per 1000 ft; the altitude is the
  route's level, for a route without one its highest leg's;
- the route is DCT and each point between the departure and the
  destination as its position to the minute, e.g. `5122N01156E`;
- the enroute time is the legs' at the profile's true airspeeds, without
  wind, which SkyDemon doesn't save with a route; the endurance is the
  fuel planned, after the taxi fuel, at the cruise burn, as the EFB app
  shows it.

No alternate is set. A route whose aircraft isn't in it nor in SkyDemon's
`Aircraft` folder leaves the type, the equipment, the speed and the times
for you to fill in. The aircraft needs a registration, for the callsign,
and a route with more than about 100 points is too long for the form's
link: SkyDemonConnect says so instead of opening it.

## Update and uninstall

To update, choose **Quit**, extract the new zip into the same folder and
replace the files; if you extract it elsewhere, click **Start with MSFS**
again in the new copy.

To uninstall, untick **Start with MSFS** (if it reads "not set up for this
copy", click it twice: the first click puts this copy's entry in its
place), choose **Quit** and delete the folder and, from MSFS's Community
folder, `skydemon-connect-plugin`. The backups
`exe.xml.bak-skydemonconnect` and `exe.xml.prev-skydemonconnect` next to
MSFS's `exe.xml`, and `%LOCALAPPDATA%\SkyDemonConnect` if it exists, can go
too.

## Options

Add options in PowerShell (`.\SkyDemonConnect.exe -demo`) or to a shortcut's
target; `-help` lists them. Quote comma-separated lists in PowerShell, e.g.
`-udp "127.0.0.1:49002,192.168.1.23:49002"`, and write `-udp=` rather than
`-udp ""`, which PowerShell 5.1 drops.

| Option          | Default | Meaning                                                                              |
| --------------- | ------- | ------------------------------------------------------------------------------------ |
| `-udp`          | `auto`  | where to send the UDP messages, see below                                            |
| `-com`          |         | also write NMEA (RMC, GGA, GSA) to a COM port                                        |
| `-baud`         | 115200  | COM port baud rate (with `-com`)                                                     |
| `-no-xatt`      | off     | don't send attitude messages                                                         |
| `-no-traffic`   | off     | don't send the aircraft around yours                                                 |
| `-no-route`     | off     | don't hand SkyDemon routes to the avionics, nor install the plugin                   |
| `-routes`       |         | full path of the folder SkyDemon saves routes to, if not `Documents\SkyDemon\Routes` |
| `-name`         | MSFS    | simulator name in the messages, up to 32 ASCII characters, no commas                 |
| `-demo`         | off     | fly a 100 kt circle without MSFS                                                     |
| `-demo-lat`     | 51.4239 | centre of the demo circle (Leipzig/Halle), with `-demo`                              |
| `-demo-lon`     | 12.2364 |                                                                                      |
| `-test-traffic` | off     | three made-up aircraft around yours, instead of MSFS's traffic                       |
| `-console`      | off     | a console window with a live status line instead of the tray                         |
| `-quiet`        | off     | with `-console`: no status line                                                      |
| `-auto`         | off     | for `exe.xml`: no welcome balloon or "already running" dialog, exit when MSFS closes |
| `-version`      |         | show the version                                                                     |

`-udp` takes comma-separated `host` or `host:port` targets (port 49002 if
left out). `auto` is this PC and every local network; `-udp=` turns UDP
off, for use with `-com`.

`-com` is for apps that read a GPS from a serial port: create a virtual
null-modem pair, e.g. COM11 and COM12 with
[com0com](https://com0com.sourceforge.net), run `-com COM11` and point the
app at COM12. A port that isn't there yet, e.g. a USB adapter, is opened
once it is.

## Which networks `auto` covers

`auto` covers every network adapter with IPv4 and broadcast, also e.g.
Hyper-V's or WSL's, public Wi-Fi, and VPNs whose adapter looks like Ethernet
to Windows (most corporate ones); dial-up and tunnel adapters are left out.
To send to one tablet instead, see
[Tablets and phones](../README.md#tablets-and-phones).

## How it works

SkyDemonConnect loads `SimConnect.dll` at runtime (no cgo) and reads the user
aircraft on every MSFS frame. Thirty times a second it sends the newest
position as
[ForeFlight simulator messages](https://foreflight.com/support/network-gps)
(`XGPS` and `XATT` on UDP port 49002) and, with `-com`, as NMEA sentences.
The track is the ground track, including wind drift; all directions are
true. Once a second it asks MSFS for the aircraft and helicopters within
30 NM and sends each but your own as `XTRAFFIC`. The plugin is plain
JavaScript using the avionics' own flight planning code, in a folder per
avionics; it lives in `internal/plugin/package` and is built into the exe.

## Development

The exe is cross-compiled with Go from any OS. `make help` lists the
targets, e.g. `make build`, `make test`, `make lint` and `make demo`. The
Makefile uses the Go of go.mod's `toolchain` line (downloading it if
needed), so that a build gives the same exe everywhere. `make test` uses the
race detector, which needs a C compiler (`make test RACE=` without);
`make lint` needs curl and tar (unzip on Windows); `make verify-format` and
`make format` run Prettier in a node container and need podman (or
`CONTAINER_RUNTIME=docker`); `make bundle` builds the release zip,
downloading the 650 MB MSFS SDK installer, and needs curl, unzip and
`msiextract` from msitools.

Every push to `main` builds the zip as well, and so do the weekly and
on-demand `ci` runs of `main`: each run keeps it for 30 days as the
artifact `SkyDemonConnect-zip`, with `SHA256SUMS`, named by
`git describe --long`, e.g. `SkyDemonConnect-v1.2.0-3-g1a2b3c4.zip`, the
commit after the `g`. Download it from the run's page while signed in to
GitHub, or pick the run with `gh run list --branch main --workflow ci` and
take its zip with `gh run download <run-id> --name SkyDemonConnect-zip`.
The newest artifact isn't necessarily the newest commit's, as runs finish
out of order. It has no build provenance: that comes with releases only.

Pushing a `v*` tag on `main` runs CI and publishes a release with
`SHA256SUMS` and build provenance, which `gh attestation verify` checks. A
tag like `v1.2.0-rc.1` makes a pre-release, to try the release first. For
notes of your own, save a draft release for the tag before approving the
`release` job; it publishes the draft with the assets. Don't publish or delete
the release by hand: releases are immutable, so a published one takes no
assets, and a deleted one's tag can't be released again. To
bump the MSFS SDK, golangci-lint, Prettier, node or Go, see the comments at the
top of the Makefile and in `.github/workflows/ci.yml`; Dependabot covers the
actions, go-winres and govulncheck. GitHub turns off scheduled workflows
after 60 days without activity in the repository; re-enable the weekly `ci`
run in the Actions tab if it was.
