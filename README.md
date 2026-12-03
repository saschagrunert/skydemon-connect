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
  in SkyDemon.
- **Your route in the avionics:** the route you save in SkyDemon loads into
  the G1000, the G3000, the G3X Touch, the TDS GTNXi, or other avionics
  through the EFB, e.g. the GNS 430. See
  [which aircraft get the route](#which-aircraft-get-the-route).
- [**A pilot log in the EFB:**](docs/routes.md#the-efb-app) the route
  with live times and block times in flight. It also loads the route's
  [fuel and payload](docs/routes.md#fuel-and-payload), and
  [makes a SkyDemon aircraft](docs/routes.md#create-skydemon-aircraft)
  of the aircraft in MSFS, to complete from its handbook.
- **VATSIM:** it opens VATSIM's flight plan form
  [filled in with the route](docs/routes.md#filing-on-vatsim).
- **SimBrief:** it opens SimBrief's dispatch page
  [filled in with the route](docs/routes.md#planning-in-simbrief), for
  your own SimBrief account; Navigraph Charts imports the plan from there.
  Nothing is planned until you press Generate there. It also
  [imports your latest SimBrief plan](docs/routes.md#importing-from-simbrief)
  as a SkyDemon route, to fly a plan made in SimBrief with SkyDemon.
- **MSFS's World Map:** it saves the route
  [as a flight plan for MSFS](docs/routes.md#flight-plans-for-msfs), to
  load in the World Map, for aircraft whose avionics take the sim's
  flight plan but none of the above.

Which simulators, SkyDemon devices and aircraft work: see
[Questions](#questions).

## Install

1. Close any other simulator bridge, so that SkyDemon gets one feed only.
2. Download `SkyDemonConnect-<version>.zip` from the
   [releases](https://github.com/saschagrunert/skydemon-connect/releases).
   You can [check the download](#checking-the-download) before you extract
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
8. To have MSFS start and stop it, tick **Start with MSFS** in the tray
   menu.

The newest commit on `main` is also published once it passed CI, as an
`unstable-…` pre-release under
[releases](https://github.com/saschagrunert/skydemon-connect/releases):
untested, for trying what's coming, not for flying.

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

`SHA256SUMS` from the same release only shows that the download isn't
broken: compare it with `Get-FileHash` in PowerShell. `SHA256SUMS.sig`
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
   and the tray menu says `Route: EDDP-EDAC`.
4. Open the EFB app **SkyDemonConnect**: it shows the route as a pilot
   log.

Elsewhere and in flight it works differently, see
[The G1000](docs/routes.md#the-g1000).

## Tablets and phones

A tablet or phone on the same Wi-Fi as the PC gets the positions without
any setup.

If it gets nothing, e.g. because your router doesn't pass broadcasts to
Wi-Fi, send to the tablet directly: in the tray menu, choose **Settings →
Send to a tablet…** and type the tablet's IP address, e.g.
`192.168.1.23`, which its Wi-Fi settings show. SkyDemonConnect then sends
to it and to this PC at once, also when MSFS starts it. How this works
and what to avoid: see
[Sending to a tablet](docs/reference.md#sending-to-a-tablet).

## Troubleshooting

**Open log** shows where positions go and what happened with MSFS. When
you [report a problem](https://github.com/saschagrunert/skydemon-connect/issues/new/choose),
attach the log it opens, usually `SkyDemonConnect.log`, and
`SkyDemonConnect.crash.log` if a balloon named it.

If MSFS starts SkyDemonConnect and it can't run, it writes why to
`SkyDemonConnect.<number>.log` next to the exe instead, or in
`%LOCALAPPDATA%\SkyDemonConnect` if that folder is read-only, see
[Log](docs/reference.md#log). This happens e.g. with a wrong option in
`exe.xml`, with the exe still in the zip, or when another copy is still
running after 15 seconds, or 30 seconds if it was asked to quit, as MSFS
runs as administrator.

- **I don't see the tray icon:** Windows 11 hides new icons at first.
  Click ^ at the right of the taskbar; to keep it in view, drag it from
  there onto the taskbar.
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
  stopped it, see [Windows warnings](#windows-warnings).
- **`SimConnect.dll`'s folder isn't yours alone:** a copy run as
  administrator, e.g. one started by an MSFS run as administrator,
  doesn't load a `SimConnect.dll` that other users of the PC could have
  swapped, e.g. in a folder directly under `C:\` or `D:\`; the log names
  who may change it. Move the SkyDemonConnect folder to one of your own, e.g.
  `%LOCALAPPDATA%\Programs\SkyDemonConnect`, or see
  [Run as administrator](docs/reference.md#run-as-administrator).
- **The tablet gets nothing:** it must be on the same network as the PC, not
  a guest Wi-Fi, and without a VPN in the way. Some routers don't pass
  broadcasts to Wi-Fi: send to the tablet directly, see
  [Tablets and phones](#tablets-and-phones).
- **The icon is red: `Error: UDP: sending to 192.168.1.23 fails, see the log`:**
  the address is the tablet's, or the one its host name resolved to. The
  tablet may be off or no longer on this network, or this PC blocks what
  goes to it, e.g. a firewall in security software or a VPN that blocks
  the local network: allow `SkyDemonConnect.exe` there, or turn the VPN
  off. The tray menu marks such an address `(failing)`, also the
  broadcasts of `auto`, which don't turn the icon red.
- **The icon is red: `Error: UDP: no target host name resolves, see the log`:**
  every address SkyDemonConnect sends to is a host name given by `-udp`
  or `settings.txt`, e.g. `-udp=ipad.local`, and none of them can be
  looked up: the tablet is off, not on this network, or the network
  doesn't answer for such names. (**Send to a tablet…** adds `127.0.0.1`
  to a single address, so that doesn't lead here.) Type the tablet's IP
  address in **Settings → Send to a tablet…** instead, see
  [Sending to a tablet](docs/reference.md#sending-to-a-tablet).
- **The icon is red:
  `Error: COM11: not working (is it plugged in, and an app reading the other end?), see the log`:**
  with `-com`, the COM port can't be written to. Check that the port
  exists, e.g. the USB adapter is plugged in or com0com's pair is set up,
  and that the app reading the other end of the pair is running, see
  [Options](docs/reference.md#options).
- **The icon stays grey in a flight:** see **Open log**. If MSFS runs as
  administrator, a copy you start yourself can't reach it, and the icon
  turns red and says so. Tick **Start with MSFS** and restart MSFS: the
  copy MSFS starts replaces yours.
- **The icon is red, with a cross:** hover over it for the problem, or see
  **Open log**.
- **The icon is green, but SkyDemon shows no position:** in SkyDemon,
  choose **Go Flying → Connect to X-Plane**, on each device. Close any
  other simulator bridge, so that SkyDemon gets one feed only. A firewall
  in other security software, e.g. an antivirus suite, may block what
  SkyDemonConnect sends: allow `SkyDemonConnect.exe` there.
- **The G1000, G3000 or G3X Touch doesn't get the route:** if MSFS hasn't
  restarted since SkyDemonConnect first started, restart it once. The
  aircraft needs one of the avionics in
  [Which aircraft get the route?](#which-aircraft-get-the-route), and the
  route must be saved in SkyDemon on this PC: the tray menu names the
  route handed out. It loads by itself only
  [at the route's start](docs/routes.md#at-the-routes-start), and the
  avionics ask first over a flight plan typed in or from another tool.
  Elsewhere, only a route saved during the flight is offered, after
  asking; one [saved before the flight](docs/routes.md#saved-before-the-flight)
  needs saving again. **Open log**'s `route:` lines say where routes go
  and what happened to the plugin; **Settings → SkyDemon routes** turns
  routes off. See
  [The G1000](docs/routes.md#the-g1000),
  [the G3000](docs/routes.md#the-g3000) and
  [the G3X Touch](docs/routes.md#the-g3x-touch), which with a GNS or GTN
  as its navigator gets the route from the EFB app instead.
- **A balloon says `SkyDemon routes not served`, as another program
  uses the routes' port:** SkyDemonConnect hands routes to the avionics
  and the EFB app on `127.0.0.1:49080`, and something else holds it.
  It takes the port by itself once it is free. Usually it is one of:
  - Another copy of SkyDemonConnect, of another Windows user still
    signed in on this PC: quit it there, or sign that user out.
  - Windows itself, which reserves ranges of ports e.g. for Hyper-V,
    WSL or Docker. To see them, run
    `netsh int ipv4 show excludedportrange protocol=tcp` in a command
    prompt; if a range holds 49080, run `net stop winnat` and then
    `net start winnat` in a command prompt run as administrator, or
    restart Windows. This briefly interrupts the networking of WSL,
    Docker and Hyper-V. Windows then reserves new ranges, which may
    still hold 49080; if it keeps doing so, please report it.
- **The EFB app isn't there:** if MSFS hasn't restarted since
  SkyDemonConnect first started, restart it once: MSFS loads the app only
  when it starts. On the EFB it is the app **SkyDemonConnect**, in every
  aircraft; you can add it to the EFB's favourites. **Open log**'s
  `route:` lines say what happened to it. With SkyDemon routes off
  SkyDemonConnect doesn't install it. See
  [The EFB app](docs/routes.md#the-efb-app).
- **The wrong route of a plan with several landings:** SkyDemonConnect
  hands out the route whose start the aircraft is on the ground at, the
  first at first; the tray menu says which, e.g.
  `Route: EDDP-EDAC (route 2 of 3)`. To start over, save the file again
  in SkyDemon on the ground away from the route handed out, or start a
  new flight in MSFS. See
  [Routes with several landings](docs/routes.md#routes-with-several-landings).
- **I missed the MFD's message:** each shows for up to 12 seconds, at
  least 6 before the next, and messages of the same moment show one
  after the other. **Open log** has SkyDemonConnect's side; the table
  below says what the main ones mean.
- **The GTN doesn't list SKYDEMON, or importing it fails:** restart the
  GTN, as some versions read the folder only when they start. If the
  import still fails, or a point shows far off, import **SKYDEMONP**
  instead, where the tray menu names it, the same plan with the sim's
  fixes by their positions. Points shown as `USRnnn` in SKYDEMON (in
  SKYDEMONP the sim's fixes always do): delete the GTN's `USRnnn` and the
  old `SDC` user waypoints, then import the waypoints before the plan.
  See
  [TDS GTNXi](docs/routes.md#tds-gtnxi).
- **The route's points are `VRP01`, `WPT01` and the like:** they get
  names with an [openAIP key](docs/names.md#names-from-openaip) of your
  own, in **Settings → openAIP key…**, which applies at once. Without
  one, only the sim's waypoints, VORs and NDBs, towns and your own user
  waypoints have names.
- **Load fuel and payload did nothing, or loaded "by total":** some
  aircraft, e.g. with their own tablet for fuel and payload, keep theirs
  and take none: load it there. Aircraft with MSFS 2024's modular fuel
  system don't name their tanks, so the fuel goes in by total, spread
  over all of them; a SkyDemon aircraft made with
  [Create SkyDemon aircraft](docs/routes.md#create-skydemon-aircraft)
  puts each tank's fuel back into its own. See
  [Fuel and payload](docs/routes.md#fuel-and-payload).
- **An update doesn't install, or a balloon says it didn't work:** see
  [When an update doesn't work](docs/reference.md#when-an-update-doesnt-work).
  Updates install only while MSFS isn't running.
- **The map still jumps:** another simulator bridge is still running, or the
  tablet gets the positions twice, see
  [Sending to a tablet](docs/reference.md#sending-to-a-tablet).

### What the MFD and the EFB app say

The MFD (on the G3000 the GTC, on the G3X Touch its display) shows most
texts after `SkyDemonConnect: `, with the route's name, e.g. `EDDP-EDAC`;
the EFB app shows its own on its page.

| Text                                                                                                                                                   | What to do                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EDDP-EDAC loaded`                                                                                                                                     | nothing: the flight plan is the route                                                                                                                                      |
| `EDDP-EDAC loaded; 2 points not found yet, retrying`                                                                                                   | nothing: MSFS still loads its data; at the route's start it loads the route once more when they are found                                                                  |
| `EDDP-EDAC loaded without 3 altitudes`                                                                                                                 | check the flight plan: those points or altitudes are missing, e.g. a descent before the last climb, which VNAV doesn't fly, see [Altitudes](docs/routes.md#altitudes)      |
| `EDDP-EDAC saved before flight, 42 NM away: save it again`                                                                                             | save the route again in SkyDemon, even unchanged: it is then offered, see [Saved before the flight](docs/routes.md#saved-before-the-flight)                                |
| `EDDP-EDAC: you left its start, save it again`                                                                                                         | save the route again in SkyDemon                                                                                                                                           |
| `EDDP-EDAC not loaded (G1000 refused it), trying again`                                                                                                | nothing: it tries once more by itself                                                                                                                                      |
| `EDDP-EDAC not loaded (…): save it again`                                                                                                              | save the route again in SkyDemon, or tap **Send to avionics** in the EFB app                                                                                               |
| `EDDP-EDAC not offered (…)`                                                                                                                            | nothing: the avionics or MSFS failed; it is offered again a few seconds later                                                                                              |
| `SkyDemonConnect is back: SkyDemon routes load again`                                                                                                  | nothing                                                                                                                                                                    |
| `EDDP-EDAC has too many points for the G1000`                                                                                                          | make the route shorter in SkyDemon, e.g. split it                                                                                                                          |
| `SkyDemonConnect isn't answering: start it, and tick Start with MSFS`                                                                                  | start SkyDemonConnect, and tick **Start with MSFS** in its tray menu, so that MSFS starts it from then on                                                                  |
| `SkyDemonConnect answers with an error: see SkyDemonConnect.log`                                                                                       | see **Open log**                                                                                                                                                           |
| `Another program or an older SkyDemonConnect answers: routes not taken`                                                                                | update or quit that copy, e.g. another Windows user's, or restart MSFS after an update, see [Plugin updates](docs/routes.md#plugin-updates-and-turning-routes-off)         |
| `SkyDemon routes are off: tick them in its Settings`                                                                                                   | tick **Settings → SkyDemon routes** in the tray menu, then restart SkyDemonConnect                                                                                         |
| `SkyDemon's Routes folder not found`                                                                                                                   | the folder set in **Settings → SkyDemon's Routes folder…** (or `-routes`) isn't there: correct it, or leave it empty for SkyDemon's own                                    |
| `SkyDemon's Routes folder can't be read: see the log`                                                                                                  | see **Open log**                                                                                                                                                           |
| `the route saved last can't be read: see the log`                                                                                                      | see **Open log**, and save the route again in SkyDemon                                                                                                                     |
| `SkyDemonConnect's route can't be read`                                                                                                                | see **Open log**, and please report it with the log                                                                                                                        |
| `SkyDemonConnect was updated: restart MSFS to update its plugin` (EFB: `… its EFB app as well`)                                                        | restart MSFS                                                                                                                                                               |
| `SkyDemonConnect was updated: quit MSFS to update its plugin` (EFB: `… its EFB app as well`)                                                           | quit MSFS: the plugin is updated as it closes, and runs from its next start on                                                                                             |
| `SkyDemonConnect was updated: see its tray to update its plugin` (EFB: `… its EFB app as well`)                                                        | do what the tray says: start SkyDemonConnect once yourself, not as administrator, with MSFS closed, or remove other users' Modify and Full control on the Community folder |
| `No SkyDemon route on this PC yet: save one in SkyDemon on the PC` (EFB)                                                                               | save a route in SkyDemon on this PC                                                                                                                                        |
| `Flight started: asking SkyDemonConnect for the route` (EFB)                                                                                           | nothing: it answers within about 15 seconds                                                                                                                                |
| `Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan` (EFB)                                                | tap **Send to avionics**, or keep the flight plan                                                                                                                          |
| `Not sent: it starts 42 NM away. Tap Send to avionics to send it anyway` (EFB)                                                                         | tap **Send to avionics**, or save the route again in SkyDemon                                                                                                              |
| `Not sent: you left its start. Tap Send to avionics to send it anyway`, `Not sent: you have flown since. Tap Send to avionics to send it anyway` (EFB) | tap **Send to avionics**                                                                                                                                                   |
| `Not sent (…)` (EFB)                                                                                                                                   | the reason in brackets says why; tap **Send again** once it is fixed                                                                                                       |
| `Not created (…)`, `Not loaded (…)` (EFB)                                                                                                              | the reason in brackets says why, e.g. `the aircraft can't be read`; SkyDemonConnect's side is in **Open log**                                                              |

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
keeps that folder; **Settings → SkyDemon's Routes folder…** in the tray
menu names another one. A route planned on a tablet works once you open
and save it in SkyDemon on the PC.

### Which aircraft get the route?

| Avionics                                                   | How the route gets there                                                | Altitudes    |
| ---------------------------------------------------------- | ----------------------------------------------------------------------- | ------------ |
| [G1000 NXi](docs/routes.md#the-g1000)                      | by itself near the start; elsewhere the MFD asks if saved in the flight | yes          |
| [G3000](docs/routes.md#the-g3000), e.g. TBM 930            | as the G1000; the GTC asks                                              | yes          |
| [G3X Touch](docs/routes.md#the-g3x-touch)                  | as the G1000; the display asks                                          | no           |
| [TDS GTNXi](docs/routes.md#tds-gtnxi)                      | you import it on the GTN                                                | no           |
| [Other avionics](docs/routes.md#other-avionics)            | the EFB app sends it                                                    | cruise only  |
| [MSFS's flight plan](docs/routes.md#flight-plans-for-msfs) | **Save route for MSFS**, load in the World Map                          | each point's |

- The G1000 NXi is Working Title's, both MSFS 2024's and the copy of
  MSFS 2020's that MSFS 2024 carries over, e.g. in the DA40. The G3000
  (also as the G5000) and the G3X Touch are those of MSFS 2024.
- Away from the start and in flight, a route saved during the flight
  makes the avionics ask **LOAD** or **KEEP**; one
  [saved before the flight](docs/routes.md#saved-before-the-flight)
  needs saving again. See [The G1000](docs/routes.md#the-g1000).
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

The [EFB app's pilot log](docs/routes.md#the-efb-app) works in every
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
[docs/routes.md](docs/routes.md) describes SkyDemon routes in the avionics,
on VATSIM, in SimBrief and in MSFS's World Map, and
[docs/names.md](docs/names.md) how the route's points get names. To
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
- With **Import latest SimBrief plan**, and with the EFB app's **Create
  SkyDemon aircraft** once a SimBrief user is set up, your SimBrief
  username or pilot ID, to [SimBrief](https://www.simbrief.com).
- **File on VATSIM…** and **Plan in SimBrief…** open VATSIM's form or
  SimBrief's dispatch page in your browser with the route, once clicked.
- Unless **Updates** is off, a minute after it starts and every six
  hours, its own version, as the user agent, to
  [GitHub](https://github.com), to ask for a newer one, which it
  downloads from there, see [Updates](docs/reference.md#updates).

Those services' own privacy policies apply to what they get.

## License

[Apache License 2.0](LICENSE). SkyDemonConnect is not affiliated with or
endorsed by SkyDemon (Divelements Ltd), ForeFlight or Microsoft.
