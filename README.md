# SkyDemonConnect

[![ci](https://github.com/saschagrunert/skydemon-connect/actions/workflows/ci.yml/badge.svg)](https://github.com/saschagrunert/skydemon-connect/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/saschagrunert/skydemon-connect/graph/badge.svg)](https://codecov.io/gh/saschagrunert/skydemon-connect)

Smooth moving map for [SkyDemon](https://www.skydemon.aero) in Microsoft
Flight Simulator 2024 (MSFS): 30 positions a second, on the PC, tablet or
phone. Other simulator bridges usually send one a second, so the aircraft
jumps.

SkyDemonConnect is a single `.exe` in the system tray, which can start and
stop with MSFS, and [updates itself](docs/reference.md#updates). It also
brings:

- [**Traffic:**](docs/reference.md#traffic) the aircraft around you show up
  in SkyDemon, with [GDL90](docs/reference.md#gdl90) each with the symbol
  of its kind, e.g. a helicopter or a glider.
- **Your route in the avionics:** the route you save in SkyDemon loads into
  the G1000, the G3000, the G3X Touch, the TDS GTNXi, or other avionics
  through the EFB, e.g. the GNS 430. See
  [which aircraft get the route](#which-aircraft-get-the-route). At the
  route's start it also
  [sets up the cockpit](docs/efb.md#cockpit-set-up-at-the-routes-start),
  once a flight, and what the route changed once saved again at its
  start: the fuel and payload, the radios to the departure's ATIS and
  Delivery and the route's VORs and NDB, the heading bug and
  course to the first leg's, the altimeter to QNH, and the autopilot's
  altitude, with one switch in the EFB app.
- [**A pilot log in the EFB:**](docs/efb.md#the-efb-app) the route
  with live times and block times in flight, one status line of what was
  sent and set up by itself, and planning first before the flight. It
  also loads the route's
  [fuel and payload](docs/efb.md#fuel-and-payload) where the set-up
  didn't, and
  [makes a SkyDemon aircraft](docs/efb.md#create-skydemon-aircraft)
  of the aircraft in MSFS, to complete from its handbook.
- **VATSIM:** it opens VATSIM's flight plan form
  [filled in with the route](docs/flight-plans.md#filing-on-vatsim).
- **SimBrief:** it opens SimBrief's dispatch page
  [filled in with the route](docs/simbrief.md#planning-in-simbrief), for
  your own SimBrief account; Navigraph Charts imports the plan from there.
  Nothing is planned until you press Generate there. It also
  [imports your latest SimBrief plan](docs/simbrief.md#importing-from-simbrief)
  as a SkyDemon route, from the tray menu or the EFB app, or by itself as
  you generate a new one, for your SkyDemon aircraft with its default
  fuel and payload and with its alternate as a second route, to fly a plan
  made in SimBrief with SkyDemon.
- **MSFS's World Map:** it saves the route
  [as a flight plan for MSFS](docs/flight-plans.md#flight-plans-for-msfs), to
  load in the World Map, for aircraft whose avionics take the sim's
  flight plan but none of the above.

<img src="docs/images/efb/flight-936.png" width="420" alt="SkyDemonConnect's EFB app in flight: the status line of what was sent and set up, what the aircraft does now, the block times, the route's pilot log with live times, the fuel and payload, the card Plan and Tools">

The EFB app in flight, see [The EFB app](docs/efb.md#the-efb-app).

Which simulators, SkyDemon devices and aircraft work: see
[Questions](#questions).

- [Install](#install): [Windows warnings](#windows-warnings),
  [checking the download](#checking-the-download) and
  [where to put it](#where-to-put-it)
- [Your first route](#your-first-route)
- [Tablets and phones](#tablets-and-phones)
- [Troubleshooting](#troubleshooting)
- [Questions](#questions):
  [Connect to X-Plane](#why-does-skydemon-say-connect-to-x-plane),
  [MSFS 2020](#does-it-work-with-msfs-2020),
  [Microsoft Store or Steam](#microsoft-store-or-steam),
  [SkyDemon devices](#which-skydemon-devices-work),
  [aircraft](#which-aircraft-get-the-route) and
  [names of the route's points](#can-the-routes-points-have-names)
- [More](#more)
- [Code signing policy](#code-signing-policy),
  [privacy policy](#privacy-policy) and [license](#license)

## Install

1. Close any other simulator bridge, so that SkyDemon gets one feed only.
2. Download `SkyDemonConnect-<version>.zip` from the
   [latest release](https://github.com/saschagrunert/skydemon-connect/releases/latest),
   under Assets: the release marked Latest, not an `unstable-` one. You
   can [check the download](#checking-the-download) before you extract
   it.
3. Extract it (right-click → Extract All) to a folder of its own in your
   profile, e.g. `%LOCALAPPDATA%\Programs\SkyDemonConnect\`, not into
   Downloads. See [Where to put it](#where-to-put-it).
4. Start `SkyDemonConnect.exe`. It isn't signed, so Windows warns
   you first: see [Windows warnings](#windows-warnings). Its icon is in
   the system tray, at the right of the taskbar; Windows 11 hides new
   icons at first, so click ^ there if you don't see it.
5. If MSFS was already running, restart it once: MSFS loads
   SkyDemonConnect's route plugin and EFB app only when it starts.
6. In SkyDemon, on the PC or a tablet: **Go Flying → Connect to
   X-Plane**. You don't need X-Plane, see
   [why](#why-does-skydemon-say-connect-to-x-plane).
7. Check it works: start a flight in MSFS. The tray icon turns green and
   SkyDemon shows the aircraft moving. The icon's tooltip shows MSFS's frame
   rate, the altitude, ground speed and track, e.g.
   `30 fps · 2500 ft · 100 kt · trk 090`. Without MSFS, try the
   [demo](docs/reference.md#demo).
8. To have MSFS start and stop it, choose **Settings…** in the tray menu
   and tick **Start with MSFS**. To have it run from logon on instead,
   tick **Start with Windows**, see
   [Start with Windows](docs/reference.md#start-with-windows).

The newest commit on `main` is also published once it passed CI, as an
`unstable-…` pre-release, which the
[releases page](https://github.com/saschagrunert/skydemon-connect/releases)
often lists first: untested, for trying what's coming, not for flying.
Updates don't replace it with a release until the next one, as a build
of `main` counts as newer than the release before it.

### Windows warnings

- **Not signed**: `SkyDemonConnect.exe` has no code signature, so its
  Properties (right-click it) show no Digital Signatures tab, see
  [Code signing policy](#code-signing-policy).
- **SmartScreen** asks first: choose More info → Run anyway. Unblocking
  the zip once it checks out, see
  [Checking the download](#checking-the-download), avoids that.
- **Microsoft Defender or another antivirus** may quarantine or delete
  `SkyDemonConnect.exe`, as it is new and unsigned. Check the download
  first, see [Checking the download](#checking-the-download). If it
  checks out, restore it from quarantine (Windows Security: Virus &
  threat protection → Protection history). Then exclude
  SkyDemonConnect's folder, e.g. `%LOCALAPPDATA%\Programs\SkyDemonConnect`
  (Virus & threat protection settings → Manage settings → Exclusions), if
  it holds nothing else; never Downloads. Exclude
  the folder, not the file: updates unpack next to the exe.
- **Windows Firewall** may ask too. Either answer works: SkyDemonConnect
  only sends, and listens only for its route plugin and EFB app on this PC.
- **Controlled folder access** may block **Save route for MSFS**,
  **Import latest SimBrief plan** and the EFB app's **Create SkyDemon
  aircraft**, which write into Documents: in Windows
  Security, open Virus & threat protection → Manage ransomware
  protection → Allow an app through Controlled folder access, and add
  `SkyDemonConnect.exe`.

> [!WARNING]
> **Smart App Control** on Windows 11 blocks unsigned apps, so it blocks
> SkyDemonConnect, and it also judges the DLLs they load, such as
> Microsoft's `SimConnect.dll`. The only way around it is to turn it off
> (Windows Security → App & browser control). Recent Windows 11 updates
> let you turn it back on there; on older ones, only reinstalling Windows
> does.

### Checking the download

To check that the zip is the one this repository's release workflow built
from the version's tag, run this, with the version, e.g. `v1.2.0`, for
`<version>` twice ([GitHub CLI](https://cli.github.com)):

```powershell
gh attestation verify SkyDemonConnect-<version>.zip -R saschagrunert/skydemon-connect --signer-workflow saschagrunert/skydemon-connect/.github/workflows/release.yml --source-ref refs/tags/<version>
```

Without the GitHub CLI, `SHA256SUMS` from the same release at least shows
that the download isn't broken: in PowerShell, in the folder of the zip,
run this and compare the hash with the zip's line in `SHA256SUMS`:

```powershell
Get-FileHash .\SkyDemonConnect-<version>.zip
```

`SHA256SUMS.sig`
is for SkyDemonConnect's own [updates](docs/reference.md#updates), which
check it before they install anything; to check a download yourself, use
the command above.

Once the zip checks out, you may right-click it → Properties → Unblock,
before you extract it. SmartScreen then doesn't ask when you start the exe.

### Where to put it

A folder in your own profile, as in step 3, is safer than one directly
under a drive, e.g. `C:\` or `D:\`, where other users of the PC can
change files. With MSFS run as administrator it is needed: MSFS then
starts the exe as administrator, so whoever can change the exe or its
folder could have their own program run as administrator. From a folder
others can change, SkyDemonConnect run as administrator doesn't load
`SimConnect.dll`, doesn't update itself and writes its log to
`%LOCALAPPDATA%\SkyDemonConnect`, and **Start with MSFS** warns when you
tick it there, see
[Run as administrator](docs/reference.md#run-as-administrator). Don't
run the exe from inside the zip. The zip contains `SimConnect.dll` from
the MSFS 2024 SDK; see [NOTICE.md](NOTICE.md).

## Your first route

1. Plan a route in SkyDemon on this PC and save it.
2. Start a flight in MSFS on the ground at the route's start, in an
   aircraft with the G1000 NXi.
3. About 10 seconds later the MFD shows a message for up to 12 seconds, such
   as `SkyDemonConnect: EDDP-EDAC loaded`, with the route's departure and
   destination, or its name. The G1000's flight plan is now the route,
   and the tray menu says `Route: EDDP-EDAC`. With the avionics on, it
   says next what it set up in the cockpit, e.g.
   `SkyDemonConnect: Cockpit set: ALT 5500, HDG/CRS 075, COM ATIS/DEL`.
4. Open the EFB app **SkyDemonConnect**: its status line says what was
   set up, and it shows the route as a pilot log.

Elsewhere and in flight it works differently, see
[The G1000](docs/avionics.md#the-g1000). Next, read
[How the route gets there](docs/routes.md#how-the-route-gets-there), and
for other aircraft [The route in the avionics](docs/avionics.md).

## Tablets and phones

A tablet or phone on the same Wi-Fi as the PC gets the positions without
any setup.

If it gets nothing, e.g. because your router doesn't pass broadcasts to
Wi-Fi, send to the tablet directly: in the tray menu, choose
**Settings…** and type the tablet's IP address in **Tablet address**, e.g.
`192.168.1.23`, which its Wi-Fi settings show. SkyDemonConnect then sends
to it and to this PC at once, also when MSFS starts it. How this works
and what to avoid: see
[Sending to a tablet](docs/reference.md#sending-to-a-tablet).

## Troubleshooting

**Open log** shows where positions go and what happened with MSFS. When
you [report a problem](https://github.com/saschagrunert/skydemon-connect/issues/new/choose),
attach the log it opens, usually `SkyDemonConnect.log`, and
`SkyDemonConnect.crash.log` if a balloon named it. Rarer problems, e.g.
with `SimConnect.dll`, a COM port, a tablet's host name, the routes'
port, or a copy MSFS starts that doesn't run, are in
[More troubleshooting](docs/reference.md#more-troubleshooting).

The most common first:

- **I don't see the tray icon:** Windows 11 hides new icons at first.
  Click ^ at the right of the taskbar; to keep it in view, drag it from
  there onto the taskbar.
- **Windows warns of the exe, or it disappeared:** it isn't signed, so
  SmartScreen asks first, and an antivirus may quarantine it, see
  [Windows warnings](#windows-warnings).
- **The icon is green, but SkyDemon shows no position:** in SkyDemon,
  choose **Go Flying → Connect to X-Plane**, on each device. Close any
  other simulator bridge, so that SkyDemon gets one feed only. A firewall
  in other security software, e.g. an antivirus suite, may block what
  SkyDemonConnect sends: allow `SkyDemonConnect.exe` there.
- **The tablet gets nothing:** it must be on the same network as the PC,
  not a guest Wi-Fi, and without a VPN in the way. On an iPad or iPhone,
  SkyDemon needs the local network: in Settings → Privacy & Security →
  Local Network, turn SkyDemon on. Some routers don't pass broadcasts to
  Wi-Fi: send to the tablet directly, see
  [Tablets and phones](#tablets-and-phones).
- **The G1000, G3000 or G3X Touch doesn't get the route:** if MSFS hasn't
  restarted since SkyDemonConnect first started, restart it once. The
  aircraft needs one of the avionics in
  [Which aircraft get the route?](#which-aircraft-get-the-route), and the
  route must be saved in SkyDemon on this PC: the tray menu names the
  route handed out, or says why the routes don't reach the avionics. It
  loads by itself only
  [at the route's start](docs/routes.md#at-the-routes-start), and the
  avionics ask first over a flight plan typed in or from another tool.
  Elsewhere, only a route saved during the flight is offered, after
  asking; one [saved before the flight](docs/routes.md#saved-before-the-flight)
  needs saving again. **Open log**'s `route:` lines say where routes go
  and what happened to the plugin; **SkyDemon routes** in **Settings…**
  turns routes off. See
  [The G1000](docs/avionics.md#the-g1000),
  [the G3000](docs/avionics.md#the-g3000) and
  [the G3X Touch](docs/avionics.md#the-g3x-touch), which with a GNS or GTN
  as its navigator gets the route from the EFB app instead.
- **I missed a balloon:** while MSFS runs, the EFB app shows what they
  would tell instead, in a flight, and what it didn't show is a balloon
  once MSFS closes, or, as SkyDemonConnect quits with MSFS, at its next
  start within 24 hours, see [Tray icon](docs/reference.md#tray-icon).
  Windows holds balloons back while a game runs full screen or Do not
  disturb is on. They are in the notification centre then (Windows key +
  N), and **Open log** has what they told. Most reasons why the routes
  don't reach the avionics also stay in the tray menu while they last.
- **I missed the MFD's message:** each shows for up to 12 seconds, at
  least 6 before the next, and messages of the same moment show one
  after the other. **Open log** has SkyDemonConnect's side;
  [What the MFD and the EFB app say](docs/troubleshooting.md#what-the-mfd-and-the-efb-app-say)
  says what the main ones mean.
- **The route's points are `VRP01`, `WPT01` and the like:** they get
  names with an [openAIP key](docs/names.md#names-from-openaip) of your
  own, in **Settings…**, which applies at once. Without
  one, only the sim's waypoints, VORs and NDBs, towns and your own user
  waypoints have names. With a key, a balloon says if openAIP refuses
  it: check it in **Settings…**, and see **Open log**.
- **The icon stays grey in a flight:** see **Open log**. If MSFS runs as
  administrator, a copy you start yourself can't reach it, and the icon
  turns red and says so. Tick **Start with MSFS** in **Settings…** and
  restart MSFS: the
  copy MSFS starts replaces yours.
- **The icon is red, with a cross:** hover over it for the problem, or see
  **Open log** and [More troubleshooting](docs/reference.md#more-troubleshooting).

Then, by feature:

- **The EFB app isn't there:** if MSFS hasn't restarted since
  SkyDemonConnect first started, restart it once: MSFS loads the app only
  when it starts. On the EFB it is the app **SkyDemonConnect**, in every
  aircraft; you can add it to the EFB's favourites. **Open log**'s
  `route:` lines say what happened to it. With SkyDemon routes off
  SkyDemonConnect doesn't install it. See
  [The EFB app](docs/efb.md#the-efb-app).
- **The wrong route of a plan with several landings:** SkyDemonConnect
  hands out the route whose start the aircraft is on the ground at, the
  first at first; the tray menu says which, e.g.
  `Route: EDDP-EDAC (route 2 of 3)`. To start over, save the file again
  in SkyDemon on the ground away from the route handed out, or start a
  new flight in MSFS. See
  [Routes with several landings](docs/routes.md#routes-with-several-landings).
- **The GTN doesn't list SKYDEMON, or importing it fails:** restart the
  GTN, as some versions read the folder only when they start. If the
  import still fails, or a point shows far off, the GTN's own data may
  lack one of the sim's idents: **Open log** says which points went by
  ident; please report it with the log. Points shown as `USRnnn`: delete
  the GTN's `USRnnn` and the old `SDC` user waypoints, then import the
  waypoints before the plan. See
  [TDS GTNXi](docs/avionics.md#tds-gtnxi).
- **Load fuel and payload did nothing, or loaded "by total":** some
  aircraft, e.g. with their own tablet for fuel and payload, keep theirs
  and take none: load it there. Aircraft with MSFS 2024's modular fuel
  system don't name their tanks, so the fuel goes in by total, spread
  over all of them; a SkyDemon aircraft made with
  [Create SkyDemon aircraft](docs/efb.md#create-skydemon-aircraft)
  puts each tank's fuel back into its own. See
  [Fuel and payload](docs/efb.md#fuel-and-payload).
- **An update doesn't install, or a balloon says it didn't work:** see
  [When an update doesn't work](docs/reference.md#when-an-update-doesnt-work).
  Updates install only while MSFS isn't running.
- **The map still jumps:** another simulator bridge is still running, or the
  tablet gets the positions twice, see
  [Sending to a tablet](docs/reference.md#sending-to-a-tablet).

## Questions

### Why does SkyDemon say Connect to X-Plane?

SkyDemon's X-Plane connection reads the ForeFlight simulator messages
(`XGPS`, `XATT` and `XTRAFFIC`). SkyDemonConnect sends these messages, with
the data from MSFS. You don't need X-Plane.

### Does it work with MSFS 2020?

SkyDemonConnect is made for MSFS 2024 and tested with it only. **Start with
MSFS**, the route plugin and the EFB app are only set up in MSFS 2024's
folders, so they don't work with MSFS 2020. Whether MSFS 2020's positions
reach SkyDemon is not tested.

### Microsoft Store or Steam?

Both. **Start with MSFS** and the plugin are set up for each MSFS 2024 found
on the PC, see [Start with MSFS](docs/reference.md#start-with-msfs).

### Which SkyDemon devices work?

SkyDemon on the same PC, and on tablets and phones (iPad, iPhone, Android)
on the same network, see [Tablets and phones](#tablets-and-phones). They
all get the position and the traffic.

Routes are different: the avionics, VATSIM, SimBrief and MSFS's World Map
get the route last saved in SkyDemon **on this PC**. SkyDemonConnect reads
it from `SkyDemon\Routes` in your Documents folder, also when OneDrive
keeps that folder; **Routes folder** in the tray's **Settings…** names
another one. A route planned on a tablet works once you open
and save it in SkyDemon on the PC.

### Which aircraft get the route?

| Avionics                                                         | How the route gets there                                                | Altitudes    |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------ |
| [G1000 NXi](docs/avionics.md#the-g1000)                          | by itself near the start; elsewhere the MFD asks if saved in the flight | yes          |
| [G3000](docs/avionics.md#the-g3000), e.g. TBM 930                | as the G1000; the GTC asks                                              | yes          |
| [G3X Touch](docs/avionics.md#the-g3x-touch)                      | as the G1000; the display asks                                          | no           |
| [TDS GTNXi](docs/avionics.md#tds-gtnxi)                          | you import it on the GTN                                                | no           |
| [Other avionics](docs/avionics.md#other-avionics)                | the EFB app sends it                                                    | cruise only  |
| [MSFS's flight plan](docs/flight-plans.md#flight-plans-for-msfs) | **Save route for MSFS**, load in the World Map                          | each point's |

- The G1000 NXi is Working Title's, both MSFS 2024's and the copy of
  MSFS 2020's that MSFS 2024 carries over, e.g. in the DA40. The G3000
  (also as the G5000) and the G3X Touch are those of MSFS 2024.
- Away from the start and in flight, a route saved during the flight
  makes the avionics ask **LOAD** or **KEEP**; one
  [saved before the flight](docs/routes.md#saved-before-the-flight)
  needs saving again. See [The G1000](docs/avionics.md#the-g1000).
- The G3X Touch's own flight plan has no VNAV. With a GNS 430 or a GTN as
  its navigator, the EFB app sends the route to that instead.
- Other avionics are those that take routes from the EFB, e.g. the GNS
  430 and 530 of MSFS 2024: the EFB app sends the route by itself near
  the start, else when you tap **Send to avionics**.
- MSFS's flight plan, from the World Map, is for aircraft whose avionics
  take it but none of the above.
- A plan with several landings is several routes in SkyDemon, one for
  each flight: each goes out once the aircraft is on the ground at its
  start, see
  [Routes with several landings](docs/routes.md#routes-with-several-landings).

The [EFB app's pilot log](docs/efb.md#the-efb-app) works in every
aircraft.

### Can the route's points have names?

SkyDemon saves the points as positions only. With an API key of your own
from [openAIP](https://www.openaip.net), SkyDemonConnect looks up the
names of airports, navaids and reporting points there, asking openAIP
for the route's countries only, not its area or points. It is off
without a key; see
[Names from openAIP](docs/names.md#names-from-openaip). Towns get their
names from [GeoNames](https://www.geonames.org), with or without a key:
from a file in the zip, offline, and from GeoNames' list of the towns'
countries, which SkyDemonConnect fetches by their codes for a route with
towns and keeps; see
[Town names from GeoNames](docs/names.md#town-names-from-geonames). Your
own user waypoints get the names and identifiers you gave them in
SkyDemon, from its `Waypoints` folder; see
[Names of your user waypoints](docs/names.md#names-of-your-user-waypoints).
A point on one of MSFS's own waypoints, VORs or NDBs, e.g. an IFR
waypoint such as `UMVEG`, gets its ident, as the G1000 shows it; see
[Names from the sim's navigation data](docs/names.md#names-from-the-sims-navigation-data).

## More

[docs/reference.md](docs/reference.md) describes the tray menu, the log,
starting with MSFS (and adding it to MSFS's `exe.xml` by hand), the demo,
traffic, all options, sending to a tablet, updates and uninstalling.
[docs/routes.md](docs/routes.md) describes how SkyDemon routes reach the
avionics, [docs/avionics.md](docs/avionics.md) each kind of avionics,
[docs/efb.md](docs/efb.md) the EFB app and the cockpit set-up,
[docs/simbrief.md](docs/simbrief.md) SimBrief,
[docs/flight-plans.md](docs/flight-plans.md) VATSIM and MSFS's World
Map, [docs/troubleshooting.md](docs/troubleshooting.md) what the MFD and
the EFB app say, and [docs/names.md](docs/names.md) how the route's
points get names. To
build it yourself, see
[Development](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/development.md) and
[CONTRIBUTING.md](https://github.com/saschagrunert/skydemon-connect/blob/main/CONTRIBUTING.md);
to report a security problem,
[SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md).

## Code signing policy

Releases are not signed: Windows may warn about them, see
[Windows warnings](#windows-warnings). They will be only if a new
application for signing succeeds.

- Committers and reviewers: [saschagrunert](https://github.com/saschagrunert)
- Approvers: [saschagrunert](https://github.com/saschagrunert)

Should signing be set up, only `SkyDemonConnect.exe` will be signed,
built by the repository's
[release workflow](https://github.com/saschagrunert/skydemon-connect/blob/main/.github/workflows/release.yml)
from the version's tag, and signed only once an approver approved the
signing request in the signing service. `SimConnect.dll` in the zip is
Microsoft's, unmodified, see [NOTICE.md](NOTICE.md).

## Privacy policy

SkyDemonConnect collects no personal data, has no telemetry and no
accounts. It sends only this, for the features you use:

- The aircraft's position and the traffic, to SkyDemon on this PC and on
  [tablets and phones](#tablets-and-phones): by default as a broadcast in
  every network the PC is in, or to this PC and the one tablet you set,
  see [Sending to a tablet](docs/reference.md#sending-to-a-tablet).
- With an openAIP API key of your own, the route's countries, to
  [openAIP](https://www.openaip.net), see
  [Can the route's points have names?](#can-the-routes-points-have-names)
- For a route with towns, the towns' country codes, to
  [GeoNames](https://www.geonames.org), to download its lists of those
  countries.
- With **Import latest SimBrief plan**, in the tray menu or the EFB app,
  and with the EFB app's **Create SkyDemon aircraft** once a SimBrief
  user is set up, your SimBrief username or pilot ID, to
  [SimBrief](https://www.simbrief.com); with a SimBrief user set up, also
  as it starts, as MSFS connects, every minute and more often after
  **Plan in SimBrief** and as the EFB app starts a flight, and with
  **Check SimBrief now** in the tray menu, to
  [import new plans](docs/simbrief.md#new-plans-by-themselves), unless
  **Import new SimBrief plans** is off.
- **File on VATSIM…** and **Plan in SimBrief…** open VATSIM's form or
  SimBrief's dispatch page in your browser with the route, once clicked;
  SimBrief's also with the aircraft's registration and passenger count.
- Unless **Updates** is off, as it starts and every six hours, its own
  version, as the user agent, to [GitHub](https://github.com), to ask
  for a newer one, which it downloads from there, see
  [Updates](docs/reference.md#updates).

Those services' own privacy policies apply to what they get.

## License

[Apache License 2.0](LICENSE). SkyDemonConnect is not affiliated with or
endorsed by SkyDemon (Divelements Ltd), ForeFlight or Microsoft.
