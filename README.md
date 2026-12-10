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
  through the EFB, e.g. the GNS 430, see
  [which aircraft get the route](#which-aircraft-get-the-route). At the
  route's start it also
  [sets up the cockpit](docs/efb.md#cockpit-set-up-at-the-routes-start):
  once a flight: the fuel and payload, the radios, the heading bug and
  course, the altimeter and the autopilot's altitude, with one switch in
  the EFB app; in flight, 30 NM before the destination, it also puts its
  frequencies on the COM radios' standby, see
  [arrival presets](docs/efb.md#arrival-presets).
- [**A pilot log in the EFB:**](docs/efb.md#the-efb-app) the route
  with live times and block times in flight, what was sent and set up,
  and planning before the flight. It also loads the route's
  [fuel and payload](docs/efb.md#fuel-and-payload) where the set-up
  didn't, and
  [makes a SkyDemon aircraft](docs/efb.md#create-skydemon-aircraft)
  of the aircraft in MSFS, to complete from its handbook.
- **VATSIM:** it opens VATSIM's flight plan form
  [filled in with the route](docs/flight-plans.md#filing-on-vatsim).
- **SimBrief:** it opens SimBrief's dispatch page
  [filled in with the route](docs/simbrief.md#planning-in-simbrief), for
  your own SimBrief account, and
  [imports your latest SimBrief plan](docs/simbrief.md#importing-from-simbrief)
  as a SkyDemon route, with its alternate, also by itself as you
  generate a new one.
- **MSFS's World Map:** it saves the route
  [as a flight plan for MSFS](docs/flight-plans.md#flight-plans-for-msfs), to
  load in the World Map, for aircraft whose avionics take the sim's
  flight plan but none of the above.

<p align="center">
<img src="docs/images/efb/flight-936.png" width="420" alt="SkyDemonConnect's EFB app in flight: the status line of what was sent and set up, what the aircraft does now, the block times, the route's pilot log with live times, the fuel and payload, the card Plan and Tools">
</p>

The EFB app in flight, see [The EFB app](docs/efb.md#the-efb-app).

Which simulators, SkyDemon devices and aircraft work: see
[Questions](#questions).

- [Install](#install), with more in [docs/install.md](docs/install.md)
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
2. <a id="checking-the-download"></a>Download
   `SkyDemonConnect-<version>.zip` from the
   [latest release](https://github.com/saschagrunert/skydemon-connect/releases/latest),
   under Assets: the release marked Latest, not an `unstable-` one. You
   can [check the download](docs/install.md#checking-the-download)
   before you extract it.
3. <a id="where-to-put-it"></a>Extract it (right-click → Extract All)
   to a folder of its own in your profile, e.g.
   `%LOCALAPPDATA%\Programs\SkyDemonConnect\`, not into Downloads. See [Where to put it](docs/install.md#where-to-put-it).
4. <a id="windows-warnings"></a>Start `SkyDemonConnect.exe`. It isn't
   signed, so SmartScreen asks first: choose More info → Run anyway. An
   antivirus may quarantine it, and Windows 11's Smart App Control, if
   on, blocks it: see
   [Windows warnings](docs/install.md#windows-warnings). Its icon is in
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

**Open log** in the tray menu shows where positions go and what happened
with MSFS. When you
[report a problem](https://github.com/saschagrunert/skydemon-connect/issues/new/choose),
attach the log it opens, usually `SkyDemonConnect.log`, and
`SkyDemonConnect.crash.log` if a balloon named it. The most common
problems:

- **I don't see the tray icon:** Windows 11 hides new icons at first.
  Click ^ at the right of the taskbar; to keep it in view, drag it from
  there onto the taskbar.
- **Windows warns of the exe, or it disappeared:** it isn't signed, so
  SmartScreen asks first, and an antivirus may quarantine it, see
  [Windows warnings](docs/install.md#windows-warnings).
- **The icon is green, but SkyDemon shows no position:** in SkyDemon,
  choose **Go Flying → Connect to X-Plane**, on each device, and close
  any other simulator bridge. A firewall in security software may block
  it: allow `SkyDemonConnect.exe` there.
- **The tablet gets nothing:** it must be on the same network as the PC,
  not a guest Wi-Fi, and without a VPN in the way; on an iPad or iPhone,
  turn SkyDemon on in Settings → Privacy & Security → Local Network. See
  [Tablets and phones](#tablets-and-phones).
- **The G1000, G3000 or G3X Touch doesn't get the route:** if MSFS
  hasn't restarted since SkyDemonConnect first started, restart it once.
  The aircraft needs one of the avionics in
  [Which aircraft get the route?](#which-aircraft-get-the-route), and
  the route must be saved in SkyDemon on this PC. It loads by itself
  only [at the route's start](docs/routes.md#at-the-routes-start); one
  saved before the flight needs saving again, see
  [more](docs/troubleshooting.md#common-problems).

These and more problems, by feature, the rarer ones, and what the MFD
and the EFB app say are in
[docs/troubleshooting.md](docs/troubleshooting.md).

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

The G1000 NXi includes the MSFS 2020 one carried over, e.g. in the
DA40, and the G3000 the G5000. Other avionics get it from the EFB app by
itself near the start, else with **Send to avionics**. Which G1000,
G3000 and G3X Touch exactly, a route saved away from its start or
before the flight, the G3X Touch with a GNS or GTN as its navigator,
and plans with several landings: see
[The route in the avionics](docs/avionics.md) and
[SkyDemon routes](docs/routes.md).

The [EFB app's pilot log](docs/efb.md#the-efb-app) works in every
aircraft.

### Can the route's points have names?

Yes. SkyDemon saves the points as positions only. SkyDemonConnect names
them from your own user waypoints in SkyDemon, from MSFS's waypoints,
VORs and NDBs, as the G1000 shows them, and from
[GeoNames](https://www.geonames.org) for towns, without any setup: from
a file in the zip, and lists of the towns' countries it downloads by
their codes. Airports, navaids and reporting points get their names from
[openAIP](https://www.openaip.net) with an API key of your own, in
**Settings…**, which asks openAIP for the route's countries only, not
its area or points; it is off without a key. See
[Names of the route's points](docs/names.md).

## More

- [docs/install.md](docs/install.md): Windows warnings, checking the
  download, where to put it, unstable builds, updating by hand and
  uninstalling.
- [docs/reference.md](docs/reference.md): the tray menu, the log,
  starting with MSFS (and adding it to MSFS's `exe.xml` by hand) or
  Windows, the demo, traffic, GDL90, updates, the settings, all options
  and sending to a tablet.
- [docs/troubleshooting.md](docs/troubleshooting.md): the problems, and
  what the MFD and the EFB app say.
- [docs/routes.md](docs/routes.md): how SkyDemon routes reach the
  avionics; [docs/avionics.md](docs/avionics.md): each kind of avionics;
  [docs/efb.md](docs/efb.md): the EFB app and the cockpit set-up.
- [docs/simbrief.md](docs/simbrief.md): SimBrief;
  [docs/flight-plans.md](docs/flight-plans.md): VATSIM and MSFS's World
  Map; [docs/names.md](docs/names.md): how the route's points get names.
- To build it yourself:
  [Development](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/development.md)
  and
  [CONTRIBUTING.md](https://github.com/saschagrunert/skydemon-connect/blob/main/CONTRIBUTING.md);
  to report a security problem:
  [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md).

## Code signing policy

Releases are not signed: Windows may warn about them, see
[Windows warnings](docs/install.md#windows-warnings). They will be only
if a new application for signing succeeds.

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
  [Names from openAIP](docs/names.md#names-from-openaip)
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
- Unless **Channel** in **Settings…** is **Off**, as it starts and
  every six hours, its own version, as the user agent, to
  [GitHub](https://github.com), to ask for a newer one, which it
  downloads from there, see [Updates](docs/reference.md#updates).

Those services' own privacy policies apply to what they get.

## License

[Apache License 2.0](LICENSE). SkyDemonConnect is not affiliated with or
endorsed by SkyDemon (Divelements Ltd), ForeFlight or Microsoft.
