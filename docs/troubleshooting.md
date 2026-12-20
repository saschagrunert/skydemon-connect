# Troubleshooting

**Open log** in the tray menu shows where positions go and what happened
with MSFS; [Log](reference.md#log) says which files to attach when you
[report a problem](https://github.com/saschagrunert/skydemon-connect/issues/new/choose).
See also
[SkyDemon routes](routes.md) and, for what goes wrong with the GTN,
[the TDS GTNXi](avionics.md#the-tds-gtnxi).

- [Common problems](#common-problems)
- [By feature](#by-feature)
- [Rarer problems](#rarer-problems): [`SimConnect.dll`](#simconnectdll),
  [the icon is red for UDP or a COM port](#the-icon-is-red-for-udp-or-a-com-port),
  [the MSFS plugin isn't installed](#the-msfs-plugin-isnt-installed),
  [the routes' port is in use](#the-routes-port-is-in-use) and
  [MSFS starts it, but it doesn't run](#msfs-starts-it-but-it-doesnt-run)
- [What the MFD and the EFB app say](#what-the-mfd-and-the-efb-app-say)
- [The cockpit set-up in the log](#the-cockpit-set-up-in-the-log)
- [No METAR of an airport nearby](#no-metar-of-an-airport-nearby)
- [Pilot log lines](#pilot-log-lines)

## Common problems

- **I don't see the tray icon:** Windows 11 hides new icons at first.
  Click ^ at the right of the taskbar; to keep it in view, drag it from
  there onto the taskbar.
- **Windows warns of the exe, or it disappeared:** it isn't signed, so
  SmartScreen asks first, and an antivirus may quarantine it, see
  [Windows warnings](install.md#windows-warnings). Where to put it is in
  [Where to put it](install.md#where-to-put-it).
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
  [Tablets and phones](../README.md#tablets-and-phones).
- **The G1000, G3000 or G3X Touch doesn't get the route:** if MSFS
  hasn't restarted since SkyDemonConnect first started, restart it once.
  The aircraft needs one of the avionics in
  [Which aircraft get the route?](../README.md#which-aircraft-get-the-route),
  and the route must be saved in SkyDemon on this PC: the tray menu
  names the route handed out, or says why the routes don't reach the
  avionics. It loads by itself only
  [at the route's start](routes.md#at-the-routes-start), and the
  avionics ask first over a flight plan typed in or from another tool.
  Elsewhere, only a route saved during the flight is offered, after
  asking; one
  [saved before the flight](routes.md#saved-before-the-flight) needs
  saving again. **Open log**'s `route:` lines say where routes go and
  what happened to the plugin; **SkyDemon routes** in **Settings…**
  turns routes off. See [The G1000](avionics.md#the-g1000),
  [the G3000](avionics.md#the-g3000) and
  [the G3X Touch](avionics.md#the-g3x-touch), which with a GNS or GTN as
  its navigator gets the route from the EFB app instead.
- **I missed a balloon:** while MSFS runs, the EFB app shows what they
  would tell instead, in a flight, and what it didn't show is a balloon
  once MSFS closes, or, as SkyDemonConnect quits with MSFS, at its next
  start within 24 hours, see
  [Balloons and notices](reference.md#balloons-and-notices).
  Windows holds balloons back while a game runs full screen or Do not
  disturb is on. They are in the notification centre then (Windows key +
  N), and **Open log** has what they told. Most reasons why the routes
  don't reach the avionics also stay in the tray menu while they last.
- **I missed the MFD's message:** each shows for up to 12 seconds, at
  least 6 before the next, and messages of the same moment show one
  after the other. **Open log** has SkyDemonConnect's side;
  [What the MFD and the EFB app say](#what-the-mfd-and-the-efb-app-say)
  says what the main ones mean.
- **The route's points are `VRP01`, `WPT01` and the like:** they get
  names with an [openAIP key](names.md#names-from-openaip) of your
  own, in **Settings…**, which applies at once. Without
  one, only the sim's waypoints, VORs and NDBs, towns and your own user
  waypoints have names. With a key, a balloon says if openAIP refuses
  it: check it in **Settings…**, and see **Open log**.
- **The icon stays grey in a flight:** see **Open log**. If MSFS runs as
  administrator, a copy you start yourself can't reach it, and the icon
  turns red and says so. Tick **Start with MSFS** in **Settings…** and
  restart MSFS: the copy MSFS starts replaces yours.
- **The icon is red, with a cross:** hover over it for the problem, or see
  **Open log** and [Rarer problems](#rarer-problems).

## By feature

- **The EFB app isn't there:** if MSFS hasn't restarted since
  SkyDemonConnect first started, restart it once: MSFS loads the app only
  when it starts. On the EFB it is the app **SkyDemonConnect**, in every
  aircraft; you can add it to the EFB's favourites. **Open log**'s
  `route:` lines say what happened to it. With SkyDemon routes off
  SkyDemonConnect doesn't install it. See
  [The EFB app](efb.md#the-efb-app).
- **The wrong route of a plan with several landings:** SkyDemonConnect
  hands out the route whose start the aircraft is on the ground at, the
  first at first; the tray menu says which, e.g.
  `Route: EDDP-EDAC (route 2 of 3)`. To start over, save the file again
  in SkyDemon on the ground away from the route handed out, or start a
  new flight in MSFS at the first route's start; a new flight elsewhere,
  or where the route handed out starts too, e.g. at A after circuits at
  A, keeps the route handed out. See
  [Routes with several landings](routes.md#routes-with-several-landings).
- **VATSIM's form or SimBrief's page has the wrong route of a plan with
  several landings:** they have the route handed out unless you pick
  another, in the tray menu's submenu of **File on VATSIM** or **Plan in
  SimBrief**, or in the EFB app's row of routes below its buttons; the
  log says which opened, e.g.
  `route: SimBrief's dispatch page opened for the tray, route 2 of 3 (EDNV-EDMK)`.
  If you see `the route file changed, pick the route again`, reopen the
  tray menu or wait for the EFB app to refresh, then pick the route again.
  See [Planning in SimBrief](simbrief.md#planning-in-simbrief).
- **The GTN doesn't list SKYDEMON, importing it fails, or points show
  as `USRnnn`:** see [the TDS GTNXi](avionics.md#the-tds-gtnxi).
- **Load fuel and payload did nothing, or loaded "by total":** some
  aircraft, e.g. with their own tablet for fuel and payload, keep theirs
  and take none: load it there. Aircraft with MSFS 2024's modular fuel
  system don't name their tanks, so the fuel goes in by total, spread
  over all of them; a SkyDemon aircraft made with
  [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft)
  puts each tank's fuel back into its own. See
  [Fuel and payload](efb.md#fuel-and-payload).
- **An update doesn't install, or a balloon says it didn't work:** see
  [When an update doesn't work](reference.md#when-an-update-doesnt-work).
  Updates install only while MSFS isn't running.
- **The map still jumps:** another simulator bridge is still running, or the
  tablet gets the positions twice, see
  [Sending to a tablet](reference.md#sending-to-a-tablet).
- **A `hooks:` line says `not found`:** as the G1000, G3000 or G3X
  Touch and the EFB app start, **Open log** says once whether the
  plugin and the app found the parts of the avionics and the EFB that
  an update of MSFS may change, e.g.
  `route: the G3000's hooks: dialog open (openPopup), …: found`. One not
  found is followed by what is done without it: please report it, with
  the log.

## Rarer problems

### SimConnect.dll

The tray icon turns red and names the problem:

- **`SimConnect.dll` not found:** keep it next to the exe, as in the zip,
  and don't run the exe from inside the zip. Without one there, the SDK
  folder named by the `MSFS2024_SDK` or `MSFS_SDK` environment variable,
  which the SDK installer sets, is tried; a DLL next to the exe is always
  the one used.
- **`SimConnect.dll` can't be loaded:** install the
  [Microsoft Visual C++ runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe).
- **`SimConnect.dll` is not the 64-bit one from the MSFS 2024 SDK, or
  lacks functions:** replace it with the one from the zip; it may be a
  32-bit copy from FSX or an older one.
- **`SimConnect.dll` blocked by Windows:** Smart App Control or a policy
  stopped it, see
  [Windows warnings](install.md#windows-warnings).
- **`SimConnect.dll`'s folder isn't yours alone:** a copy run as
  administrator, e.g. one started by an MSFS run as administrator,
  doesn't load a `SimConnect.dll` that other users of the PC could have
  swapped, e.g. in a folder directly under `C:\` or `D:\`; the log names
  who may change it. Move the SkyDemonConnect folder to one of your own,
  e.g. `%LOCALAPPDATA%\Programs\SkyDemonConnect`, or see
  [Run as administrator](reference.md#run-as-administrator).

### The icon is red for UDP or a COM port

- **`Error: UDP: sending to 192.168.1.23 fails, see the log`:** the
  address is the tablet's, or the one its host name resolved to. The
  tablet may be off or no longer on this network, or this PC blocks what
  goes to it, e.g. a firewall in security software or a VPN that blocks
  the local network: allow `SkyDemonConnect.exe` there, or turn the VPN
  off. The tray menu marks such an address `(failing)`, also the
  broadcasts of `auto`, which don't turn the icon red.
- **`Error: UDP: no target host name resolves, see the log`:** every
  address SkyDemonConnect sends to is a host name given by `-udp` or
  `settings.txt`, e.g. `-udp=ipad.local`, and none of them can be looked
  up: the tablet is off, not on this network, or the network doesn't
  answer for such names. (**Tablet address** adds `127.0.0.1` to a
  single address, so that doesn't lead here.) Type the tablet's IP
  address in **Tablet address** in **Settings…** instead, see
  [Sending to a tablet](reference.md#sending-to-a-tablet).
- **`Error: COM11: not working (is it plugged in, and an app reading the
other end?), see the log`:** with `-com`, the COM port can't be written
  to. Check that the port exists, e.g. the USB adapter is plugged in or
  com0com's pair is set up, and that the app reading the other end of the
  pair is running, see [Options](reference.md#options).

### The MSFS plugin isn't installed

Without SkyDemonConnect's plugin in MSFS, the G1000, G3000, G3X Touch and
the EFB app get no routes; positions and the GTNXi's files work all the
same. A line of the tray menu says why, as long as it lasts:

- `MSFS plugin not installed: see Open log`, also a balloon: MSFS 2024 was
  found, but not its Community folder, or the plugin couldn't be written
  there. The log's `route: MSFS plugin:` line names the folder. Start
  MSFS once if you never did, or make sure that the drive of its packages
  is there and that you may write to the folder; Controlled folder access
  may block it, see [Windows warnings](install.md#windows-warnings). Then
  start SkyDemonConnect again.
- `MSFS plugin not installed: no MSFS 2024 found`: start MSFS 2024 once as
  this Windows user, then SkyDemonConnect again. With MSFS 2020 there is
  nothing to do, see
  [Does it work with MSFS 2020?](../README.md#does-it-work-with-msfs-2020).
- `MSFS plugin not installed: another is in its place`: a package named
  `skydemon-connect-plugin` that isn't this SkyDemonConnect's, e.g. a link
  or a newer version's, is in the Community folder, and is left alone. To
  have it replaced, delete it while MSFS is closed, then start
  SkyDemonConnect again.

### The routes' port is in use

A balloon says `SkyDemon routes not served`, and the tray menu `Routes
not served: 127.0.0.1:49080 in use`: SkyDemonConnect hands routes to the
avionics and the EFB app on `127.0.0.1:49080`, and something else holds
it. It takes the port by itself once it is free. Usually it is one of:

- Another copy of SkyDemonConnect, of another Windows user still signed
  in on this PC: quit it there, or sign that user out.
- Windows itself, which reserves ranges of ports e.g. for Hyper-V, WSL or
  Docker. To see them, run
  `netsh int ipv4 show excludedportrange protocol=tcp` in a command
  prompt; if a range holds 49080, run `net stop winnat` and then
  `net start winnat` in a command prompt run as administrator, or restart
  Windows. This briefly interrupts the networking of WSL, Docker and
  Hyper-V. Windows then reserves new ranges, which may still hold 49080;
  if it keeps doing so, please report it.

If the tray menu says
`Routes not served: couldn't serve on 127.0.0.1:49080` instead, nothing
else holds the port, but SkyDemonConnect couldn't listen or serve there
for another reason, e.g. security software that blocks it: **Open log**
says why. It listens again by itself, also after a first listen that
failed so, after a second, then twice as long each time up to 30
seconds, and the line goes once it served for a minute.

### MSFS starts it, but it doesn't run

If MSFS starts SkyDemonConnect and it can't run, e.g. with a wrong
option in `exe.xml` or with the exe still in the zip, it writes why to
`SkyDemonConnect.other.log` where the log goes, next to the exe or in
`%LOCALAPPDATA%\SkyDemonConnect`, see [Log](reference.md#log). So does
one that finds another copy still running after 23 seconds, or 30
seconds if it was asked to quit, as MSFS runs as administrator: that
copy's icon is in the tray, or it runs in a console window.

## What the MFD and the EFB app say

The MFD (on the G3000 the GTC, on the G3X Touch its display) shows most
texts after `SkyDemonConnect: `, with the route's name, e.g. `EDDP-EDAC`;
the EFB app shows its own on its page. Each text below is followed by
what to do. A distance below 10 NM has a tenth, e.g. `starts 5.4 NM away`,
and one just over 5 NM never reads `5.0`.

- `EDDP-EDAC loaded`

  Nothing: the flight plan is the route.

- `EDDP-EDAC loaded; 2 points not found yet, retrying`

  Nothing: MSFS still loads its data; at the route's start it loads the
  route once more when they are found.

- `EDDP-EDAC loaded without 3 altitudes`

  Check the flight plan: those points or altitudes are missing, e.g. a
  descent before the last climb, which VNAV doesn't fly.
  [Why](rules.md#altitudes)

- `Cockpit set: ALT 5500, HDG/CRS 075, QNH 1018, COM, NAV` (EFB:
  `Cockpit set 14:32Z: …`, with all it set, the fuel and payload as
  `fuel and payload`)

  Nothing: change what you want, see
  [The cockpit set-up](cockpit-setup.md); the EFB app's status line,
  tapped, lists all it set and what not, and why. The QNH is MSFS's
  sea-level pressure rounded down, in whole hPa, or in 0.01 inHg at a
  field that gives it so, e.g. `QNH 29.92`.

- `Cockpit set: ALT 5500, HDG 075; not taken: COM1, ADF`,
  `Cockpit set-up not taken: …` (EFB: `Cockpit set 14:32Z: …`,
  `Cockpit set-up 14:32Z: not taken: …`)

  Set those yourself, after those seconds: they were unchanged 2 seconds
  later, as this aircraft doesn't take MSFS's standard event for them, or
  changed, or it put back its own over them, and each was set again, once,
  10 or 60 seconds later, still not taken, e.g. a TDS GTN starting, which
  the EFB app's status line, tapped, says, e.g.
  `COM1 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own`;
  `LOAD` is the fuel and payload, which an aircraft with its own tablet
  for them may keep.

- `Cockpit set: …; not taken: ALT` (EFB:
  `Autopilot altitude 5,000 ft not taken by this aircraft`)

  Set the autopilot's altitude yourself: an autopilot that takes MSFS's
  event as a step stopped short of it, e.g. after 2 steps in a row that
  didn't move it, or the avionics' altitude select stayed uninitialised,
  so that the PFD shows no altitude selected; the log says which, see
  [The autopilot's altitude](cockpit-setup.md#when-the-altitude-isnt-set).

- `Cockpit set: …; not taken: QNH` (EFB:
  `Altimeter QNH 1018 hPa not taken by this aircraft (the altimeter is on STD)`)

  Push the BARO knob to leave STD: the altimeter stayed on STD, e.g. a
  G3000's, which keeps the QNH told as its preselected setting, see
  [An altimeter on STD](cockpit-setup.md#an-altimeter-on-std).

- `Cockpit set again: ALT FL110` (EFB:
  `Cockpit set again 14:40Z (changed in SkyDemon): …`, or
  `Cockpit set again 14:40Z (changed in the sim): COM GUARD` for the COM
  radios alone), `Cockpit set again: nothing set`

  Nothing: the route, saved again in SkyDemon at its start before the
  flight, changed what the set-up had set, which it set again; a value you
  changed since stays, its line says so, see
  [Saved again in SkyDemon](cockpit-setup.md#saved-again-in-skydemon).
  `nothing set`: you changed all it would set again, or it set only a
  standby, which the summary doesn't name. [Why](rules.md#when-the-cockpit-is-set-up)

- `Arrival EDDP: STBY APP 120.855, ATIS 126.405, QNH 1012` (EFB:
  `Arrival EDDP: COM1 standby Approach 120.855, …`, also as a
  notification)

  Nothing: in flight, 30 NM before the destination, its frequencies went
  on the COM radios' standby, its QNH told, not set: flip-flop when it is
  time; `TUNED APP 120.855` (EFB: `Approach 120.855 on COM1 already`) is
  one you tuned already, left as it is; with `; not taken: COM2 STBY`
  (EFB: `… not taken by this aircraft`, amber, but in grey for a route
  plugin's whose set-up did nothing at the start), set that one yourself;
  see [Arrival presets](cockpit-setup.md#arrival-presets).

- `Cockpit set-up waits for the avionics' power` (EFB, in grey), with
  `Power: …` below it

  The avionics have no power yet as MSFS tells it: turn on the battery and
  the avionics; `Power: …` says what MSFS's power signals say, also in the
  log, e.g.
  `Power: avionics bus 0 V, avionics circuit off, main bus 24 V, avionics master off, general panel on`
  (the general panel has power with the battery alone), and after 30 seconds `Power after 30 s: …` as MSFS has them: an
  aircraft whose own electrical system tells none of them, e.g. without
  `ELECTRICAL AVIONICS BUS VOLTAGE`, isn't set up, so set it yourself, and
  please report it with the log. [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set-up waits for the avionics' power to last` (EFB, in grey)

  They have power: it sets up once that lasted 5 seconds, as the radios
  may restore frequencies of their own as they boot.

- `Cockpit set-up started: the avionics' power lasted, setting up` (EFB,
  in grey)

  It sets the values and reads them back 2 seconds later, then says what
  it set; where the route's lookup found no airport at its start, it first
  looks for it again, for up to 20 seconds.

- `Cockpit not set up: …` (EFB, in grey),
  `Not loaded by the cockpit set-up: …`

  Why, e.g. `it is off`, `not at the route's start`,
  `the aircraft is rolling`, `taxiing`,
  `waiting until the aircraft is on blocks with the engine stopped`,
  `waiting until the aircraft is on blocks for 30 s with the parking brake set, or for 5 min`
  (an aircraft whose engines MSFS never showed running, e.g. a glider) or
  `the aircraft has flown`, or, for the route left alone, see below: it
  sets up once that ends, but not once
  flown, until a [turnaround](cockpit-setup.md#a-turnaround), and only a
  route sent by itself at its start or with a tap on **Send to avionics**
  or **Send again**; see
  [When it sets up](cockpit-setup.md#when-it-sets-up), and the log's
  `route: the EFB's cockpit set-up: …` lines. [Why](rules.md#when-the-cockpit-is-set-up)

- `Not loaded by the cockpit set-up: Leipzig - Leipzig starts near where the aircraft took off. Tap Send to avionics or Send again to set up the cockpit`
  (EFB, on the fuel and payload line),
  `Cockpit left as it is: Leipzig - Leipzig starts near where the aircraft took off. Tap Send to avionics or Send again to set up the cockpit`
  (EFB, in grey), `The G1000: Cockpit left as it is: Leipzig - Leipzig starts near where the aircraft took off`

  Back where the aircraft took off, e.g. after circuits, the route isn't
  set up again by itself. The grey line mostly shows the airport's
  set-up instead, and the fuel and payload line says why, for a route
  with fuel and payload. Tap **Send to avionics** or **Send again** to
  set up the cockpit for it. Where a route plugin loads the routes,
  nothing sets it up then, and the fuel and payload line doesn't say
  this; see [A turnaround](cockpit-setup.md#a-turnaround). [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit not set up: no airport where the aircraft stands` (EFB, in
  grey)

  No route counts for the flight, and MSFS has no airport within 5 NM of
  the aircraft: nothing is set up, see
  [the cockpit set-up without a route](cockpit-setup.md#without-a-route). [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit not set up: the sim didn't answer the search for an airport`
  (EFB, in grey)

  No route counts for the flight, and MSFS didn't answer the search for
  the airport where the aircraft stands, as it may while it still loads
  the flight: it is asked again a few seconds later, up to three times
  in all. After the third, the line ends with
  `not asked again after 3 tries`, and it isn't asked again by itself at
  this stand. A search you tap after that, which MSFS doesn't answer
  either, ends the same way, with the tries so far, e.g.
  `not asked again after 4 tries`. [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set: QNH 1018, COM DEL/ATIS` (EFB: `Cockpit set 14:32Z: …`,
  and, tapped, `For EDDS, without a route: …` first in its list, as in the
  log, e.g.
  `For EDDS, without a route: your newest route starts 120 NM away`,
  `For EDDS, without a route: no SkyDemon route on this PC` or
  `For EDDS, without a route: set up anew with a tap`)

  No route counts for the flight: the cockpit set-up set up the airport
  where the aircraft stands alone, see
  [the cockpit set-up without a route](cockpit-setup.md#without-a-route). [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit not set up anew: …` (EFB, a notification)

  A tap on **Send to avionics** or **Send again** sent the route, but
  didn't set up anew, for the reason given, e.g. `taxiing` as tapped, or
  `the aircraft has flown` while it waited for the avionics' power: what
  was set up stays; before the aircraft has flown, tap again stopped at
  the route's start to set up anew, after it only the next flight or
  turnaround sets up. A tap in flight, or away from the route's start
  after a set-up, only sends the route, and, as with the set-up turned
  off, only the log says why, unless it gives up a tap's set-up still
  waiting. [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set-up forgot EDSB-EDDS: …` (EFB, in grey),
  `Not loaded by the cockpit set-up: it forgot …`

  Why the route waiting no longer does: with `another route came`,
  `SkyDemonConnect answered without a route` or
  `SkyDemonConnect isn't answering`, it waits again once it is the newest
  route again, in that flight, before the aircraft has flown; with
  `the flight was left`, the next flight sends the route again at its
  start, which sets up then; with `the G1000 loads the routes`, the
  G1000's own set-up does it. [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set-up aborted: the flight was left before it read back` (EFB,
  in grey)

  MSFS left the flight, or said so for a moment, as it set up: what it set
  stays, unread; with `it set nothing, so it tries again`, it sets up
  again in that flight. [Why](rules.md#when-the-cockpit-is-set-up)

- `No route for this flight: EDDP-EDAC starts 42 NM away` (EFB:
  `No route for this flight: your newest, EDDP-EDAC, starts 42 NM away`);
  after a takeoff from two minutes or more on blocks with the engine
  running, `No route for this flight: EDDP-EDAC, 42 NM from takeoff`
  (EFB: `No route for this flight: your newest, EDDP-EDAC, 42 NM from takeoff`)

  Save the route again in SkyDemon, even unchanged, or tap **Send to
  avionics** where there is one, see
  [A flight without a route](efb.md#a-flight-without-a-route).
  [Why](rules.md#which-route-counts)

- `EDDP-EDAC not loaded: saved before flight, 42 NM away`, then
  `Save EDDP-EDAC again in SkyDemon to load it`

  Save the route again in SkyDemon, even unchanged: it is then offered,
  see [Saved before the flight](routes.md#saved-before-the-flight).
  [Why](rules.md#loading-and-sending)

- `EDDP-EDAC: you left its start, save it again`

  Save the route again in SkyDemon.

- `EDDP-EDAC not loaded (G1000 refused it), trying again`

  Nothing: it tries once more by itself. [Why](rules.md#the-avionics)

- `EDDP-EDAC not loaded (…): save it again`

  Save the route again in SkyDemon, or tap **Send to avionics** in the EFB
  app. [Why](rules.md#the-avionics)

- `EDDP-EDAC not offered (…)`

  Nothing: the avionics or MSFS failed; it is offered again a few seconds
  later.

- `SkyDemonConnect is back: SkyDemon routes load again`

  Nothing.

- `EDDP-EDAC has too many points for the G1000`

  Make the route shorter in SkyDemon, e.g. split it.

- `SkyDemonConnect isn't answering: start it, and tick Start with MSFS`

  Start SkyDemonConnect, and tick **Start with MSFS** in its tray's
  **Settings…**, so that MSFS starts it from then on.

- `SkyDemonConnect answers with an error: see SkyDemonConnect.log`

  See **Open log**.

- `Another program or an older SkyDemonConnect answers: routes not taken`

  Update or quit that copy, e.g. another Windows user's, or restart MSFS
  after an update; to go back to an older version, delete the plugin's
  folder while MSFS and SkyDemonConnect are closed. Shown while the
  cockpit set-up waits, update SkyDemonConnect: older plugins failed
  their check of its answers once the set-up's text had an apostrophe.
  [Why](rules.md#loading-and-sending)

- `SkyDemon's routes are still being read`

  SkyDemonConnect still reads SkyDemon's routes, e.g. a file OneDrive
  still downloads: wait. Which route counts for the flight is decided
  after it. [Why](rules.md#which-route-counts)

- `SkyDemon routes are off: tick them in Settings and restart`

  Tick **SkyDemon routes** in the tray's **Settings…**, then restart
  SkyDemonConnect. [Why](rules.md#loading-and-sending)

- `SkyDemon routes are off: it was started with -no-route`

  Start SkyDemonConnect without `-no-route` (see the shortcut or the
  command that starts it). [Why](rules.md#loading-and-sending)

- `no Documents folder: set the Routes folder, then restart`

  Windows doesn't tell SkyDemonConnect where your Documents folder is: set
  **Routes folder** in the tray's **Settings…** (or `-routes`), then
  restart SkyDemonConnect.

- `SkyDemon's Routes folder not found`

  The folder set in **Routes folder** in **Settings…** (or `-routes`)
  isn't there: correct it, or leave it empty for SkyDemon's own, then
  restart SkyDemonConnect.

- `SkyDemon's Routes folder can't be read: see the log`

  See **Open log**.

- `the route saved last can't be read: see the log`

  See **Open log**, and save the route again in SkyDemon.

- `SkyDemonConnect's route can't be read`

  See **Open log**, and please report it with the log.

- `SkyDemonConnect was updated: restart MSFS to update its plugin` (EFB:
  `… its EFB app as well`)

  Restart MSFS. [Why](rules.md#loading-and-sending)

- `SkyDemonConnect was updated: quit MSFS to update its plugin` (EFB:
  `… its EFB app as well`)

  Quit MSFS: the plugin is updated as it closes, and runs from its next
  start on. [Why](rules.md#loading-and-sending)

- `SkyDemonConnect was updated: see its tray menu to update its plugin`
  (EFB: `… its EFB app as well`)

  The tray menu says
  `MSFS plugin not updated: others may change Community`, or
  `MSFS plugin not checked: others may move a folder above it`, and its
  balloon what to do: start SkyDemonConnect once yourself, not as
  administrator, with MSFS closed, or remove other users' Modify and Full
  control on the Community folder, or the folder the log names.
  [Why](rules.md#loading-and-sending)

- `No SkyDemon route on this PC yet: save one in SkyDemon on the PC` (EFB)

  Save a route in SkyDemon on this PC.

- `Flight started: asking SkyDemonConnect for the route` (EFB)

  Nothing: it answers within about 15 seconds.

- `Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan`
  (EFB)

  Tap **Send to avionics**, or keep the flight plan.
  [Why](rules.md#loading-and-sending)

- `Not sent yet: EDDP-EDAC starts near where the aircraft took off. Tap Send to avionics to load it`
  (EFB)

  The aircraft took off after two minutes or more on blocks with the
  engine running, where the newest route starts, which was never sent:
  tap **Send to avionics**, or keep the flight plan.
  [Why](rules.md#loading-and-sending)

- `No route for this flight: your newest, EDDP-EDAC, starts here, but this flight began elsewhere. Shut down here, or save it again in SkyDemon, to use it`
  (EFB)

  A route plugin loads the routes, the newest route, saved before the
  flight, started elsewhere as the flight started, and the aircraft has
  flown to its start since: shut down there, on blocks with every
  engine stopped, or save the route again in SkyDemon, even unchanged,
  and it loads.
  [Why](rules.md#which-route-counts)

- `The aircraft's own: fuel 10.0 gal · 871 / 1,111 kg` (EFB)

  Nothing: no route counts for the flight, so the line shows what the
  aircraft holds, without SkyDemon's plan.
  [Why](rules.md#which-route-counts)

- `EDDS (no route)`, `EDDS → EDMA (no route)`,
  `EDDS → no airport (no route)` (EFB, the pilot log)

  Nothing: no route counts for the flight, so it is named by its
  airports, `no airport` for none within 5 NM.
  [Why](rules.md#which-route-counts)

- `Not sent: it starts 42 NM away` (EFB)

  Tap **Send to avionics**, or save the route again in SkyDemon.
  [Why](rules.md#loading-and-sending)

- `Not sent: you left its start`, `Not sent: you have flown since` (EFB)

  Tap **Send to avionics**. [Why](rules.md#loading-and-sending)

- `Sending to the avionics…` (EFB)

  Nothing: the route is being looked up in the sim and sent, which may
  take a minute; **Send to avionics** doesn't send it a second time.

- `Handed to the avionics at 14:05Z` (EFB)

  Check the flight plan: MSFS took the route for the avionics, which load
  it if they take routes from the EFB.

- `Not sent (…)` (EFB)

  The reason in brackets says why; tap **Send to avionics** once it is
  fixed.

- `Created on the PC at 14:02Z: see the file there` (EFB)

  Nothing: a second tap made no second file; copy the one made into
  SkyDemon, see
  [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft).
  [Why](rules.md#create-skydemon-aircraft)

- `Being created on the PC`, `Created a moment ago: see the file on the PC`
  (EFB)

  Nothing: wait, or see the file the tap before made.
  [Why](rules.md#create-skydemon-aircraft)

- `Not created (…)`, `Not loaded (…)` (EFB)

  The reason in brackets says why, e.g. `the aircraft can't be read`;
  SkyDemonConnect's side is in **Open log**.

- `Importing your latest SimBrief plan on the PC…` (EFB)

  Nothing: SimBrief is asked and the route saved, within a minute; the
  card then says what the tray's box would, see
  [Importing from SimBrief](simbrief.md#importing-from-simbrief).

- `Check it is the plan you want: …`, before `Saved SimBrief's plan …`
  (EFB and the tray's box)

  The plan is saved, but check it is the one you mean to fly: it is over
  12 hours old and not planned ahead, or departs elsewhere than where the
  aircraft stands, see
  [Checking it is the right plan](simbrief.md#checking-it-is-the-right-plan).

- `… The route has SkyDemon's …: pick yours in SkyDemon if it isn't.` (EFB
  and the tray's box)

  Check the route's aircraft: several of SkyDemon's aircraft with
  SimBrief's registration are of the plan's type, so it took the first, or
  none is, so it took the one of its model or the first, or, of none with
  it, the only one of the plan's type; pick yours in SkyDemon and save the
  route there, see
  [Importing from SimBrief](simbrief.md#importing-from-simbrief).

- `New in SimBrief: Saved SimBrief's plan …` (EFB), or the balloon
  `SimBrief plan imported`

  Nothing: **Check SimBrief now** imported a plan you generated in
  SimBrief, at once or once the flight ended, see
  [New plans](simbrief.md#new-plans).

- `SimBrief's plan …, made from your SkyDemon route, wasn't imported: your route stays. Import latest SimBrief plan brings it in.`
  (EFB, the balloon `SimBrief plan left in SimBrief`, or **Check SimBrief
  now**)

  Nothing: the plan you generated from SimBrief's page that **Plan in
  SimBrief** opened stays in SimBrief, e.g. for BeyondATC, and your route
  stays the one the avionics and the EFB app get, see
  [New plans](simbrief.md#new-plans); to fly
  SimBrief's plan instead, use **Import latest SimBrief plan**.

- `Not imported (…)` (EFB)

  The reason in brackets says why, e.g. `SkyDemonConnect didn't answer`;
  SkyDemonConnect's own reasons, e.g. that no SimBrief user is set up, are
  the tray's, without brackets.

- `VATSIM: opened in the PC's browser at 14:05Z; log in there, check the plan and file it`,
  `SimBrief, route 2: opened in the PC's browser at 14:05Z; …` (EFB)

  Do so in the PC's browser, see
  [Filing on VATSIM](flight-plans.md#filing-on-vatsim) and
  [Planning in SimBrief](simbrief.md#planning-in-simbrief).

- `SimBrief, route 2: not opened (SimBrief's alternate, as imported: never planned by itself)`
  (EFB), `No plan for SimBrief: route 2: …` (the tray's box)

  Nothing: SimBrief's alternate as imported is never planned, nor handed
  out, by itself, see
  [Importing from SimBrief](simbrief.md#importing-from-simbrief); the app
  and the tray don't offer it, so the file changed since.

- `VATSIM, route 3: not opened (not in the file saved last, of 2 routes)`,
  `… (can't be read: see the log)` (EFB),
  `No flight plan for VATSIM: route 3: …` (the tray's box)

  The file was saved anew with fewer routes since, or with one that can't
  be read, e.g. without points, see
  [Routes with several landings](routes.md#routes-with-several-landings):
  pick one it has, or save it again in SkyDemon.

- `SimBrief's plan … is already imported as SimBrief.flightplan, and you changed it in SkyDemon since (e.g. fuel or payload). Replace it with SimBrief's plan?`
  (EFB and the tray's box)

  Answer: **Replace with SimBrief's plan** (**Yes**) saves SimBrief's plan
  anew, its fuel and payload too; **Keep mine** (**No**) keeps your route;
  see [New plans](simbrief.md#new-plans).

- `Replacing it with SimBrief's plan on the PC…` or `Keeping yours…` (EFB)

  Nothing: SkyDemonConnect takes your answer; the card then says what it
  did.

- `Not answered in time: yours is kept.` (EFB)

  The question went after about 2 minutes without an answer, and your
  route stays: tap **Import latest SimBrief plan** to be asked again.

- `The question is no longer open, so nothing is replaced: import again.`
  (EFB and the tray's box)

  The question was answered already, asked anew, or a newer plan was
  imported meanwhile: tap or click **Import latest SimBrief plan** again.

- `Your latest SimBrief plan is being imported, so nothing is replaced: import again once it is done.`
  (the tray's box)

  You clicked **Yes** while another import ran, e.g. the EFB app's: yours
  is kept; click **Import latest SimBrief plan** again once it is done.

- `Not answered (…)` (EFB)

  The reason in brackets says why the answer didn't reach SkyDemonConnect,
  e.g. `SkyDemonConnect didn't answer`; tap **Import latest SimBrief
  plan** to be asked again.

- `… Your changed route is kept as SimBrief (your changes).flightplan.`
  (EFB, the balloon or the tray's box)

  Nothing: a newer plan replaced the route you changed in SkyDemon, kept
  in that file, numbered where one of yours has the name; open it in
  SkyDemon to fly yours, see
  [New plans](simbrief.md#new-plans).

- `Couldn't keep your changes…`, e.g. in the balloon
  `SimBrief plan not imported`

  SkyDemonConnect couldn't copy the route you changed before replacing it,
  so it saved nothing: allow it where Controlled folder access blocks it,
  see [Windows warnings](install.md#windows-warnings), then import
  again, see [New plans](simbrief.md#new-plans).

- `Couldn't save the plan to SkyDemon's Routes folder: …` or
  `Couldn't save the plan.`, e.g. in the balloon
  `SimBrief plan not imported`

  SkyDemonConnect found a new plan but couldn't write it, e.g. as
  Controlled folder access blocks it: allow it, see
  [Windows warnings](install.md#windows-warnings), then click **Check
  SimBrief now** again, see [New plans](simbrief.md#new-plans).

- `Can't check SimBrief for a new plan now: simbrief-seen.json, …`
  (the balloon of **Check SimBrief now**)

  `simbrief-seen.json` can't be read, e.g. as another program has it
  open: click **Check SimBrief now** again later; the log says why.
  **Import latest SimBrief plan** still imports your latest plan.

- `Before takeoff: the aircraft holds 80.0 L of fuel, SkyDemon plans 120.0 L`,
  `… payload 160 kg, SkyDemon plans 240 kg` (EFB)

  Check the fuel and payload before takeoff: tap **Load fuel and
  payload**, or change the route's in SkyDemon; see
  [Before takeoff](efb.md#before-takeoff).
  [Why](rules.md#before-takeoff)

- `Cockpit set-up is off`, `Not loaded by the cockpit set-up`,
  `Fuel and payload not loaded: …`,
  `Fuel and payload only partly loaded: …`,
  `Fuel not loaded: its unit unknown, …`,
  `The cockpit set-up loads them at the route's start (5.6 NM away)`,
  `The G1000 loads them at the route's start` (EFB, above **Load fuel and
  payload**)

  Tap **Load fuel and payload** for SkyDemon's fuel and payload, or keep
  the aircraft's, or let the cockpit set-up load them at the route's
  start; see [Fuel and payload](efb.md#fuel-and-payload).
  [Why](rules.md#fuel-and-payload)

- `Fuel and payload loaded again at 14:40Z, changed in SkyDemon: fuel 140.0 L (37.0 gal); payload on 3 stations`
  (EFB, also as a notification)

  Nothing: the route, saved again with other fuel or payload before the
  flight, loaded them again. [Why](rules.md#fuel-and-payload)

- `Fuel and payload only partly loaded again at …`,
  `Fuel and payload not loaded again (…)` (EFB, the latter only after a
  tap said `Being loaded again, as changed in SkyDemon`, else in the log)

  Check the line's list, or the reason in brackets, then tap **Load fuel
  and payload**. [Why](rules.md#fuel-and-payload)

- `SkyDemon's fuel and payload changed: not loaded again, you changed them since (fuel 25.0 gal, was 20.0 gal)`
  (EFB)

  Tap **Load fuel and payload** for SkyDemon's, or keep yours.
  [Why](rules.md#fuel-and-payload)

- `Being loaded again, as changed in SkyDemon` (EFB, as you tap **Load
  fuel and payload**)

  Nothing: they are being loaded already. [Why](rules.md#fuel-and-payload)

- `The aircraft now weighs 1,121 of 1,200 kg` (EFB, after a load)

  Nothing; in red, it is above its maximum mass: take some fuel or
  payload out, in SkyDemon or in the aircraft.
  [Why](rules.md#fuel-and-payload)

- `Not changed (…)` (EFB, the cockpit set-up's switch)

  The reason in brackets says why, e.g. that
  `%LOCALAPPDATA%\SkyDemonConnect` can't be written; the switch stays as
  it was.

## The cockpit set-up in the log

What the EFB app's [cockpit set-up](cockpit-setup.md)
does goes to SkyDemonConnect's log with the EFB app's next request for
the route, as it changes, its lines on one, between bars (`|`), and so
does what a route plugin's did, with its next request. What either
logged of how it set the cockpit, e.g. how it stepped the autopilot's
altitude, what the aircraft holds of an altitude not taken, or a set of
the fuel totalizer as the fuel changed on the ground, goes on lines of
its own instead, each once, with the next request SkyDemonConnect
answers, up to 100 lines an hour of each. Each line below is followed by
what it means.

- `route: the EFB is in its flight 2, counted since the EFB app started`

  The flight the EFB app is in: a new number, it took the flight before
  for left, e.g. as MSFS reloaded it, or restarted it with **Restart
  flight**; the set-up's lines that follow are of that flight, also where
  they are the same as before. After 2 minutes without a request, e.g. as
  MSFS restarted, it is logged again, even the same.

- `route: the EFB's cockpit set-up: Cockpit set-up waits for the avionics' power | For EDSB-EDDS: sent by itself at its start | Power: …`

  It waits for the route sent by itself at its start, or with a tap on
  **Send to avionics** or **Send again**, for the reason after `For …:`, e.g.
  `armed again after another route came`; `Power: …` says what MSFS's
  power signals say, logged again as one changes.

- `route: the EFB's cockpit set-up: Cockpit set-up waits for the avionics' power to last | …`

  The avionics have power: it sets up once that lasted 5 seconds.

- `route: the EFB's cockpit set-up: … | Power after 30 s: …`

  Still waiting after 30 seconds: MSFS's power signals as it has them, and
  what counts as power.

- `route: the EFB's cockpit set-up: Cockpit set-up started: the avionics' power lasted, setting up | …`

  It sets the values, read back 2 seconds later, first looking for the
  airport at the route's start again for up to 20 seconds where the
  route's lookup found none: the next line says what it set.

- `route: the EFB's cockpit set-up: EDDM's frequencies in the sim: Clearance DELIVERY 121.730, Ground APRON 121.705, …`

  The departure's frequencies in MSFS's data that the COM radios tune, by
  kind and MSFS's name, which COM1 and COM2 are picked from, see
  [COM radios](cockpit-setup.md#com-radios), e.g. `FSS KEMPTEN 124.005` at
  EDMK, its Radio, named after it, on COM1; `the G1000's` for the route
  plugin's set-up.

- `route: the EFB's cockpit set-up: Cockpit set: …`, `Cockpit set-up | …`

  What it set, or, without `set:`, that it set nothing, and why not each
  value it didn't.

- `route: the EFB's cockpit set-up: Cockpit set: …; not taken: COM1 | … | COM1 went back to 124.850 after it was set, also when set again: …`

  What changed as it read them anew 10 and 60 seconds later, and once more
  10 seconds after it set again one the aircraft put back or didn't take
  at first, e.g. `(set again after the aircraft put back 124.850)` or
  `(set again after the aircraft didn't take it at first)` after a line,
  or one not set again, e.g.
  `COM1 went back to 124.850 after it was set, not set again: taxiing`.

- `route: the G1000 set up the cockpit; the EFB app shows what it did: Cockpit set: … | …`

  What the route plugin's set-up did, as the EFB app shows it; see above
  for its lines.

- `route: the G1000's cockpit set-up, checked again: Cockpit set: … | …`

  The same set-up, its values read again 10 and 60 seconds later, see
  above: not a second set-up.

- `route: the G1000 set the cockpit again, as the route changed in SkyDemon: Cockpit set again: … | …`

  The route plugin set again what the route, saved again in SkyDemon at
  its start, changed, see
  [Saved again in SkyDemon](cockpit-setup.md#saved-again-in-skydemon).

- `route: the EFB's cockpit set-up: … | Arrival EDDP: COM1 standby Approach 120.855, …`,
  `route: the G1000 preset the COM radios' standby for the arrival: Arrival EDDP: …`

  The [arrival presets](cockpit-setup.md#arrival-presets) in flight, of
  the EFB app or of the route plugin;
  `route: the G1000's cockpit set-up: Arrival EDDP: …` where its set-up
  did nothing at the start.

- `route: FIS of EDMK (47.8190, 10.3510) from openAIP (www.openaip.net): MUENCHEN INFORMATION 126.950, …`

  The FIS of openAIP's that a cockpit set-up asked for, of an airport
  whose data in MSFS has none, with its sector and limits: see
  [The FIS of an airport](names.md#the-fis-of-an-airport).

- `route: FIS of EDMK (…) from openAIP: none, …`

  Why there is none, e.g.
  `openAIP's FIS sectors of DE aren't fetched yet`, which come for the
  next time, `… couldn't be fetched; asking again in 5m0s`,
  `… aren't asked for now, see the log`, or
  `no FIS sector of openAIP's covers it …`: the set-up goes on without.
  Without a key nothing is logged of the FIS, and with the routes off
  openAIP isn't asked.

- `route: FIS from openAIP: …; using those kept of it, asking again in 5m0s`

  A country's FIS sectors couldn't be fetched, e.g. offline: the set-up
  uses those kept, if any, and asks again after 5 minutes, or as long as
  openAIP holds it back.

- `route: the G1000's cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 12 x, ALT now 4500`,
  `…: ALT 4500 not initialised …`, `…: KAS 297B: …`

  How the set-up of the EFB app or of a route plugin set the
  [autopilot's altitude](cockpit-setup.md#the-autopilots-altitude), by
  steps or by the KAS 297B's knob; with `: stopped, …` it stopped short:
  not taken.

- `route: the G1000's cockpit set-up: ALT 4500, the aircraft holds: indicated altitude 1203 ft, AUTOPILOT ALTITUDE LOCK VAR:1 2000 ft, …`

  The autopilot's altitude wasn't taken, or changed meanwhile: what the
  aircraft holds of it, to tell why.

- `route: the G1000's cockpit set-up: G1000 fuel totalizer set to 40.0 gal: the fuel on board changed on the ground`

  The route plugin set the fuel totalizer by itself, see
  [The totalizer after refuelling](cockpit-setup.md#the-totalizer-after-refuelling):
  the EFB app's page shows it in place of the set-up's line of it.

- `route: the G1000 sent 100 lines of its cockpit set-up and hooks within an hour: not logged again until 14:32:05`

  Far more such lines than a flight makes, e.g. as another MSFS package
  sends its own: logged again from then on.

- `route: the EFB's cockpit set-up: Cockpit not set up: … | For …`

  Why it doesn't set up now, e.g. `taxiing`: it does once that ends, not
  once flown, until a [turnaround](cockpit-setup.md#a-turnaround).

- `route: the EFB's cockpit set-up: Cockpit set: QNH 1018, COM DEL/ATIS | For EDDS, without a route: …`

  It set up the airport where the aircraft stands alone, its QNH and COM
  radios, as no route counts for the flight, see
  [the cockpit set-up without a route](cockpit-setup.md#without-a-route).

- `route: the EFB's cockpit set-up: Cockpit not set up: no airport where the aircraft stands | Without a route: none within 5 NM of the aircraft`

  No route counts for the flight, and MSFS has no airport within 5 NM of
  the aircraft: nothing is set up. Where MSFS didn't answer the search,
  the line says `the sim didn't answer the search for an airport`
  instead, and the search is asked again by itself, up to three times
  in all; after the third, it says
  `the sim didn't answer the search for an airport, not asked again after 3 tries`,
  as does a search tapped after it that MSFS doesn't answer, with its
  count.

- `route: the EFB's cockpit set-up: Cockpit set-up forgot EDSB-EDDS: …`

  Why the route no longer waits, see above: once it is the newest route
  again in that flight, a line with `armed again after …` follows; not for
  `the flight was left` or `the … loads the routes`.

- `route: the EFB's cockpit set-up: Cockpit set-up aborted: …`

  The flight was left as it set up, see above.

- `route: the EFB's cockpit set-up changed 100 times within an hour: not logged again until 14:32:05`

  Far more changes than a flight makes, e.g. as another MSFS package sends
  its own texts: logged again from then on; the same for the EFB's flight,
  for what a route plugin's set-up does or did, for the departure's
  frequencies the EFB or a route plugin read, and for the route it
  failed to load, or can't load as it has too many points.

- `route: the EFB hasn't asked for the route for 30s`,
  `route: the EFB asks again, after 1m36s without`

  The EFB app's requests paused: between flights, or as it took the flight
  for left; in a flight it asks every 3 seconds, also while its page isn't
  shown. `asks again, after 30s without` again and again: the EFB app
  counts SkyDemonConnect as down, as it took 3 answers in a row for
  failures, and asks only every 30 seconds; its page says
  `SkyDemonConnect isn't answering`.

- `route: the EFB's pauses changed 40 times within an hour: not logged again until 14:32:05`

  The EFB app's requests paused, and went on, far more often than flights
  make them: logged again from then on.

- `route: no route for the EFB: …`, `route: "EDSB-EDDS" for the EFB again`

  The EFB app's, or a route plugin's, answer had no route, and why, e.g.
  `the route saved last can't be read: see the log`, `none saved yet` or
  `SkyDemon's routes are still being read`; and when it got back a route
  it had before, as `"X" for the EFB again`; a route new to it is logged
  as `route: "X", N points, for the EFB`. A route that can't be read, or
  a Routes folder that can't, leaves the route before for 30 seconds
  first.

- `route: the plugins' answers changed 40 times within an hour: not logged again until 14:32:05`

  The answers of the EFB app and the route plugins changed between a
  route and none far more often than flights make them, e.g. as a route
  is saved again and again: logged again from then on.

## No METAR of an airport nearby

SkyDemon shows the METARs of MSFS's weather with GDL90, an antenna at
each airport that sent one, see [Weather](reference.md#weather). Where
an airport nearby has none, the log's `gdl90: weather: lookups:` line
says why. It is logged when the lookups went differently from last
time, and again in a new flight or session, also where they found no
METAR at all, e.g. without the aircraft's position, or before MSFS's
weather loaded, at most every 5 minutes then. For example:

```text
gdl90: weather: lookups: route: EDAQ none; nearby, nearest first: EDDP EDAC's METAR, EDBM none, EDBC own METAR, ETSH own METAR; stopped: time up, of 42 found within 50 NM
```

For each airport, nearest first, what MSFS gave as its METAR:

- `own METAR`: the airport's own, which goes from its antenna.
- `EDAC's METAR`: another station's, here EDAC's, which goes as EDAC's,
  once. MSFS has no METAR of the airport's own, e.g. with a weather
  injector that injects some stations only: MSFS then answers with a
  station nearby.
- `none`: no METAR.
- `unusable METAR`: one that SkyDemonConnect can't send, e.g. of a
  station without a code of 4 letters and digits.
- `failed (…)`: the lookup failed, e.g. `no answer in time`.
- `(not located)` after it: MSFS didn't tell in time where the airport
  lies, so it was looked up last.

`route:` names the route's and its alternate's aerodromes that sent
none of their own. `none looked up` says that no airport nearby was;
`and 5 more` at the end of the list, that the farthest 5 were left out,
to keep the line short. Then where the lookups stopped:
`stopped at 10 METARs nearby`, `stopped after 30 lookups`,
`stopped at 30 METARs`, `stopped: time up`, after a minute, or
`all looked up`, and of how many airports the search found within
50 NM, which counts the 50 nearest at most, or
`none found within 50 NM`; `no search nearby: …` says why none were
searched. A changed count alone isn't logged again, as it changes as
you fly. `not located in time:` names airports the round didn't get to,
which sort last because MSFS didn't tell in time where they lie.

## Pilot log lines

Each change of the leg the EFB app's [pilot log](efb.md#the-pilot-log)
flies goes to SkyDemonConnect's log with its next request for the route,
with why, and so do MSFS's GPS's last and next waypoints, as the EFB app
reads them, as they change: whether the avionics give them, which the
pilot log then follows. The EFB app asks every 3 seconds, so of changes
within one request's time only the last is logged. Each line below is
followed by what it means.

- `route: the EFB's pilot log: on the first leg, to LOMED, until the takeoff`

  The route is new to it on the ground, or before the aircraft was seen
  flying, e.g. as MSFS still places it as the flight starts.

- `route: the EFB's pilot log: on the leg to LOMED (took off; LIPE at 07:55Z)`

  The takeoff, the ATD at the start, `untimed` for one elsewhere.

- `route: the EFB's pilot log: on the leg to OSMOX (passed LOMED at 08:02Z)`

  The point passed, at the time it came nearest, `untimed` where never
  within 2 NM of it.

- `route: the EFB's pilot log: on the leg to GINAR (joined it; LOMED untimed, OSMOX untimed)`

  More than 2 NM off the leg, the aircraft tracked along a later one, e.g.
  after a SID or a Direct-To: the points left out.

- `route: the EFB's pilot log: on the leg to MAREL (by the GPS's next waypoint; OSMOX at 08:05Z, GINAR untimed, AKUTO untimed)`

  The GPS's next waypoint changed to that point of the route, e.g. after a
  Direct-To.

- `route: the EFB's pilot log: on the leg to OSMOX (picked anew in the air, 0.4 NM off it, track 199° true)`

  A route new to it in the air, e.g. saved again in flight, or the flight
  started in the air or the EFB app again, at its nearest leg;
  `picked anew in the air, 12.3 NM off the route, so the first leg until the aircraft reaches the route, …`
  off every leg, e.g. on a SID;
  `picked anew in the air by the GPS's next waypoint` by that.

- `route: the EFB's pilot log: on the leg to LIRJ (landed near it; ELB untimed)`

  Landed within 5 NM of the destination off the last leg, e.g. after a
  STAR and an approach: the landing is the ATA.

- `route: the EFB reads the GPS's waypoints: from LOMED to OSMOX`

  MSFS's GPS's last and next waypoints, `GPS WP PREV ID` and
  `GPS WP NEXT ID`, as the EFB app reads them, `none` for none, also for
  the `0`, `PPOS` or `GARMIN` given without a GPS plan:
  `from none to none` throughout a flight, the avionics don't give them,
  e.g. the TDS GTNXi may not, and the pilot log follows the geometry
  alone.

- `route: the EFB's pilot log changed 100 times within an hour: not logged again until 14:32:05`

  Far more changes than a flight makes: logged again from then on; the
  same for the GPS's waypoints.
