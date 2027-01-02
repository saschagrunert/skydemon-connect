# SkyDemonConnect

[![ci](https://github.com/saschagrunert/skydemon-connect/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/saschagrunert/skydemon-connect/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/saschagrunert/skydemon-connect/graph/badge.svg)](https://codecov.io/gh/saschagrunert/skydemon-connect)

Smooth moving map for [SkyDemon](https://www.skydemon.aero) in Microsoft
Flight Simulator 2024 (MSFS): 30 positions a second, on the PC, tablet or
phone. Other simulator bridges usually send one a second, so the aircraft
jumps.

**[Download](https://github.com/saschagrunert/skydemon-connect/releases/latest)** ·
**[Planner in the browser](https://saschagrunert.de/skydemon-connect/)** ·
[Install](#install) · [Your first route](#your-first-route) ·
[Troubleshooting](#troubleshooting)

SkyDemonConnect is a single `.exe` in the system tray, which can start and
stop with MSFS, and [updates itself](docs/reference.md#updates). It also
brings:

- [**Traffic:**](docs/reference.md#traffic) the aircraft around you, in
  SkyDemon.
- [**Weather:**](docs/reference.md#weather) MSFS's METARs, in SkyDemon
  with GDL90.
- [**Your route in the avionics:**](docs/avionics.md) the route you save
  in SkyDemon, in the G1000, G3000, G3X Touch, TDS GTNXi and, through the
  EFB, others.
- [**Cockpit set-up:**](docs/cockpit-setup.md) fuel and payload, radios,
  heading bug and course, altimeter, autopilot altitude and VFR
  transponder code, set at the route's start; the destination's
  frequencies on standby 30 NM out; the heading bug to the runway's
  heading for takeoff and to the final's course, a hand-set HSI's course
  along the GPS's legs.
- [**A pilot log in the EFB:**](docs/efb.md) the route with live and
  block times, its frequencies tuned with a tap; the EFB app also loads
  its fuel and payload, and makes a SkyDemon aircraft of yours. Its page
  also opens [in a window](docs/efb.md#a-window-in-the-pcs-browser) of
  the PC's browser, e.g. on a second monitor.
- [**VATSIM**](docs/flight-plans.md#filing-on-vatsim) **and
  [SimBrief](docs/simbrief.md):** their forms filled in with the route,
  and your new SimBrief plans as SkyDemon routes, by themselves.
- [**IVAO and other networks:**](docs/flight-plans.md#filing-on-ivao-and-other-networks)
  the route copied as an ICAO flight plan, to paste on their sites.
- [**MSFS's World Map:**](docs/flight-plans.md#flight-plans-for-msfs) the
  route as a flight plan for MSFS, also for
  [VFR with BeyondATC](docs/flight-plans.md#vfr-with-beyondatc).
- [**A planner in the browser:**](docs/web.md) your SkyDemon routes
  compared by altitude, power, route, aircraft and departure, also on a
  tablet or phone and without the app, or a route you type, without SkyDemon:
  [saschagrunert.de/skydemon-connect](https://saschagrunert.de/skydemon-connect/).

<p align="center">
<img src="docs/images/efb/flight-936.png" width="420"
alt="SkyDemonConnect's EFB app in flight: its pages Plan, Cockpit and
Flight, the next point, what the aircraft does now, the destination's
frequencies and runway, its METAR, the route's pilot log with live times, and
the block times">
</p>

These pages are of the newest code, which may do more than the latest
release: for the pages of that version, follow the links on
[its page](https://github.com/saschagrunert/skydemon-connect/releases/latest).

- [What you need](#what-you-need)
- [Tablets and phones](#tablets-and-phones)
- [Questions](#questions): X-Plane, MSFS 2020, Store or Steam, SkyDemon
  devices, aircraft and names
- [More](#more): the map of the pages
- [Code signing policy](#code-signing-policy),
  [privacy policy](#privacy-policy) and [license](#license)

## What you need

- **Windows** 10 or 11, 64-bit.
- **MSFS 2024**, from the Microsoft Store or Steam.
- **SkyDemon**: a tablet or phone is enough to see where you fly. For your
  routes in the avionics and in the EFB you also need it on this PC.
- For the route in the avionics, an aircraft with a G1000 NXi, G3000, G3X
  Touch or TDS GTNXi; in others the EFB app shows it and sends it, see
  [Which aircraft get the route?](#which-aircraft-get-the-route)

[The planner in the browser](docs/web.md) needs none of these.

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
   `%LOCALAPPDATA%\Programs\SkyDemonConnect\`, not into Downloads. See
   [Where to put it](docs/install.md#where-to-put-it).
4. <a id="windows-warnings"></a>Start `SkyDemonConnect.exe`. It isn't
   signed, so SmartScreen asks first: choose More info → Run anyway. An
   antivirus may quarantine it, and Windows 11's Smart App Control, if
   on, blocks it: see
   [Windows warnings](docs/install.md#windows-warnings). Its icon is in
   the system tray, at the right of the taskbar; Windows 11 hides new
   icons at first, so click ^ there if you don't see it. To find the exe
   again later, right-click it and choose Pin to Start: Explorer hides the
   folder `AppData` it is in.
5. If MSFS 2024 has never run, start and close it once first. If it was
   already running, restart it once: MSFS loads SkyDemonConnect's route
   plugin and EFB app only when it starts.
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
   and the tray menu says `Route: EDDP-EDAC, loaded`. Cold and dark, the
   MFD may still be off then: check the tray menu, then turn on the
   battery and the avionics, before or after the engine start. The
   route's fuel and payload load without them, with the engine off and
   the parking brake set. With the avionics on, the MFD says next what
   it set up in the cockpit, e.g. of a route with its fuel and payload
   and no VOR or NDB
   `SkyDemonConnect: Cockpit set: ALT 5500, HDG/CRS 075, QNH 1018, COM DEL/ATIS, FUEL/PAYLOAD`.
4. Open the EFB app **SkyDemonConnect**: its page **Cockpit** says
   what was set up, its page **Flight** shows the route as a pilot log.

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
to it and to this PC at once, also when MSFS starts it. The router may
give the tablet another address later: type the new one then, or reserve
the address for it in the router. How this works, how to send to two of
them and what to avoid: see
[Sending to a tablet](docs/reference.md#sending-to-a-tablet).

## Troubleshooting

Start with [Common problems](docs/troubleshooting.md#common-problems),
e.g. a tray icon Windows 11 hides, a Windows warning, no position in
SkyDemon, a tablet that gets nothing, or avionics that don't get the
route. [Troubleshooting](docs/troubleshooting.md) has the rest, what each
text the app shows means, and which files to attach when you
[report a problem](https://github.com/saschagrunert/skydemon-connect/issues/new/choose).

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

SkyDemon on this PC, and on tablets and phones (iPad, iPhone, Android)
on the same network, see [Tablets and phones](#tablets-and-phones): each
gets the position, the traffic and, with
[GDL90](docs/reference.md#gdl90), the weather.

Routes come from SkyDemon **on this PC** only: the one last saved in
`SkyDemon\Routes` in Documents, also on OneDrive, or in the **Routes
folder** of **Settings…**. A route planned on a tablet works once you
open and save it in SkyDemon on the PC.

### Which aircraft get the route?

| Avionics                                                         | How the route gets there                                                | Altitudes    |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------ |
| [G1000 NXi](docs/avionics.md#the-g1000)                          | by itself near the start; elsewhere the MFD asks if saved in the flight | yes          |
| [G3000](docs/avionics.md#the-g3000), e.g. TBM 930                | as the G1000; the GTC asks                                              | yes          |
| [G3X Touch](docs/avionics.md#the-g3x-touch)                      | as the G1000; the display asks                                          | no           |
| [TDS GTNXi](docs/avionics.md#the-tds-gtnxi)                      | you import it on the GTN                                                | no           |
| [Other avionics](docs/avionics.md#other-avionics)                | the EFB app sends it                                                    | cruise only  |
| [MSFS's flight plan](docs/flight-plans.md#flight-plans-for-msfs) | **Save route for MSFS**, load in the World Map                          | each point's |

Which G1000, G3000 and G3X Touch exactly, and what each can't do: see
[The route in the avionics](docs/avionics.md). The
[EFB app's pilot log](docs/efb.md#the-pilot-log) works in every
aircraft.

### Can the route's points have names?

Yes. SkyDemon saves the points as positions only. SkyDemonConnect names
them from your own user waypoints in SkyDemon; from
[openAIP](https://www.openaip.net), the airports, navaids and reporting
points, with an API key of your own; from MSFS's waypoints, VORs and
NDBs; and from [GeoNames](https://www.geonames.org), the towns. See
[Names of the route's points](docs/names.md).

## More

- [Install](docs/install.md): where to put it, Windows warnings,
  checking the download, unstable builds, updating by hand and
  uninstalling.
- [SkyDemon routes](docs/routes.md) and
  [The route in the avionics](docs/avionics.md): how the route gets
  there, and what each kind of avionics does with it.
- [The EFB app](docs/efb.md) and
  [The cockpit set-up](docs/cockpit-setup.md).
- [SimBrief](docs/simbrief.md),
  [Flight plans for VATSIM and MSFS](docs/flight-plans.md) and
  [Names of the route's points](docs/names.md).
- [The planner in the browser](docs/web.md): comparing routes, and what
  stays on your device.
- [Takeoff and landing distances](docs/distances.md): what counts, from
  which handbooks, and your own figures.
- [Settings, tray and options](docs/reference.md): the tray, the log,
  starting with MSFS or Windows, the demo, traffic, GDL90, updates, the
  settings and the options.
- [Troubleshooting](docs/troubleshooting.md): the problems, and what
  each text the app shows means.
- [The exact rules](docs/rules.md), for the curious and for support: you
  don't need them to fly.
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

- The aircraft's position and attitude, the traffic and, with GDL90 on,
  as it is by default, the sim's METARs near the aircraft and at your route's
  aerodromes and alternates, to SkyDemon on this PC
  and on [tablets and phones](#tablets-and-phones): by default as a
  broadcast in every network the PC is in, or to this PC and the one
  tablet you set, see
  [Sending to a tablet](docs/reference.md#sending-to-a-tablet).
- With an openAIP API key of your own, the route's countries, and an
  airport's and those you fly over for their FIS, to
  [openAIP](https://www.openaip.net), see
  [Names from openAIP](docs/names.md#names-from-openaip).
- For a route with towns, the towns' country codes, to
  [GeoNames](https://www.geonames.org), to download its lists of those
  countries.
- With **Import latest SimBrief plan**, in the tray menu or the EFB app,
  and with the EFB app's **Create SkyDemon aircraft** once a SimBrief
  user is set up, your SimBrief username or pilot ID, to
  [SimBrief](https://www.simbrief.com), with SkyDemonConnect's name and
  version. With that user set up also by itself, once a minute at most,
  to look for [new plans](docs/simbrief.md#new-plans-by-themselves),
  unless **Import new SimBrief plans** in **Settings…** is off.
- **Open in Navigraph Charts…** opens [Navigraph](https://navigraph.com)'s
  page in your browser, once clicked, with the route, its altitude and its
  first alternate. **Open in the planner…** opens this project's own page with
  the route, which stays in your browser.
- **File on VATSIM…** and **Plan in SimBrief…** open VATSIM's form or
  SimBrief's dispatch page in your browser, once clicked, with the route
  and the aircraft's type and registration; VATSIM's also with its
  equipment, speed, endurance and Mode S address, SimBrief's with the
  passenger count, fuel and baggage, and your SimBrief airframe's ID in
  place of the registration, if it has one.
- Unless **Channel** in **Settings…** is **Off**, as it starts and
  every six hours, to [GitHub](https://github.com), to ask for a newer
  version, which it downloads from there, see
  [Updates](docs/reference.md#updates).

**Open the EFB page in a window** in the tray menu, or **Open the EFB
page when MSFS starts** ticked in **Settings…**, shows the EFB app's page
in your browser from this PC itself, `http://localhost:49081/`: what it
shows, and what you click there, stays on the PC, but for what a button
sends as above, e.g. **Import latest SimBrief plan**. The browser itself
may ask its maker's servers as it starts, as it does in any window.

Each request to openAIP, GeoNames, SimBrief and GitHub names
SkyDemonConnect and its version, e.g. `SkyDemonConnect/v1.2.0`, as the
user agent. Those services' own privacy policies apply to what they get.

[The planner in the browser](docs/web.md) is a page GitHub serves, which sees
your IP address and, by the ground the page loads, in which part of the world,
20° by 20°, a flight is. Your files stay in the browser: only as you tap does
the page send your SimBrief username or pilot ID to SimBrief, open SimBrief's
page or VATSIM's form with the flight, or make a link of it, which names who is
aboard to whoever you give it. For the wind, clouds and showers near your routes, and
the wind, temperature, pressure, rain and low clouds at your airfields and
alternates, it asks [Open-Meteo](https://open-meteo.com), which can tell which
airfields these are, first as you tap **Add forecast**, and from then on for
each flight you open on that device, until you turn that off. It also asks it
for the airfields in reach of one as you tap **Find destinations**. With a
forecast, for a flight within 30 hours, [metars.eu](https://metars.eu/) gets the codes of your
airfields and alternates, and of airports near them, near the alternates the
page suggests and near your route, for their METARs and TAFs. Both see your IP
address. The aeronautical chart on the map of your routes comes
from the server of [open flightmaps](https://www.openflightmaps.org/), for each
flight you open and without a tap: it sees your IP address and about where your
flights go, as does the [Deutscher Wetterdienst](https://www.dwd.de) as you open
that map large, until you switch off **Rain** there. Once you sign in for NOTAMs,
[EasyVFR](https://notambriefing.com) gets the route, its alternate and the day of each flight you open on that
device, without a tap, until you sign out: it sees your IP address and knows you
by your account. What the page keeps stays in your browser, and **Forget
everything**, at the foot of its page **Aircraft**, deletes it: see [What stays
on your device](docs/web.md#what-stays-on-your-device).

The page keeps your last five flights in that browser, as whole files, also
with the names and weights of people in them, until you forget them there.

## License

[Apache License 2.0](LICENSE). SkyDemonConnect is not affiliated with or
endorsed by any of the companies and services it names, see
[NOTICE.md](NOTICE.md).
