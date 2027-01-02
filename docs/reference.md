# Settings, tray and options

<!-- Links to the sections that moved to install.md and
troubleshooting.md land here, which points there. -->

<a id="update-and-uninstall"></a><a id="more-troubleshooting"></a>
<a id="simconnectdll"></a><a id="the-icon-is-red-for-udp-or-a-com-port"></a>
<a id="the-routes-port-is-in-use"></a><a id="msfs-starts-it-but-it-doesnt-run"></a>
What the [README](../README.md) leaves out: the tray menu, the log,
starting with MSFS or Windows, the demo, traffic, GDL90, updates, the
settings and all options. Installing, updating by hand and uninstalling
are in [Install](install.md), problems in
[Troubleshooting](troubleshooting.md), the exact rules from
[The tray and the log](rules.md#the-tray-and-the-log) on.

- [Tray icon](#tray-icon): [tray menu](#tray-menu),
  [balloons and notices](#balloons-and-notices) and
  [MSFS menus and pause](#msfs-menus-and-pause)
- [Log](#log)
- [Start with MSFS](#start-with-msfs):
  [run as administrator](#run-as-administrator) and
  [add it by hand](#add-it-by-hand)
- [Start with Windows](#start-with-windows)
- [Demo](#demo)
- [Traffic](#traffic)
- [GDL90](#gdl90): [weather](#weather)
- [Updates](#updates):
  [when an update doesn't work](#when-an-update-doesnt-work)
- [Settings](#settings)
- [Options](#options): [sending to a tablet](#sending-to-a-tablet)

## Tray icon

| Icon              | Meaning                                                                   |
| ----------------- | ------------------------------------------------------------------------- |
| green             | sending positions; hover for frame rate, altitude, ground speed and track |
| grey, with a ring | waiting for MSFS: not running, loading or in its menu                     |
| red, with a cross | a problem, e.g. `SimConnect.dll` missing; hover for details               |

### Tray menu

Clicking the icon opens the menu, e.g.:

```text
SkyDemonConnect v1.2.3
30 fps · 2500 ft · 100 kt · trk 090
UDP: 127.0.0.1, 192.168.1.255
Route: EDDP-EDAC (route 2 of 3)
GTN: SKYDEMON + 3 user waypoints ready
─────────────────────────────
Route for the avionics        ▸
File on VATSIM                ▸
Copy ICAO flight plan         ▸
Plan in SimBrief              ▸
Import latest SimBrief plan
Save route for MSFS
Open in Navigraph Charts      ▸
Open in the planner…
─────────────────────────────
Open the EFB page in a window
Settings…
Check for updates now
Open log
Save a problem report
Help…
─────────────────────────────
Quit
```

- **The top lines:** the version, the status and where positions go,
  each address that sending fails to marked `(failing)`, a tablet's name
  that isn't found `(not found)`; with the [routes](routes.md) on, the
  route handed out, of a plan with
  [several landings](routes.md#routes-with-several-landings) which one;
  with the [TDS GTNXi](avionics.md#the-tds-gtnxi), once its files hold
  the route, the GTN's line. While the routes don't reach the avionics,
  a line says why, see
  [the message list](troubleshooting.md#in-the-tray-icon-and-menu).
- **Route for the avionics**, only of a file of
  [several routes](routes.md#routes-with-several-landings), picks the one
  handed out.
- [**File on VATSIM…**](flight-plans.md#filing-on-vatsim) fills in
  VATSIM's flight plan form,
  [**Plan in SimBrief…**](simbrief.md#planning-in-simbrief) SimBrief's
  dispatch page, and
  [**Copy ICAO flight plan**](flight-plans.md#filing-on-ivao-and-other-networks)
  copies the plan to paste on IVAO's or another network's site; of a file
  of several routes, the three are submenus of its routes, as above, as is
  **Open in Navigraph Charts**.
- [**Import latest SimBrief plan**](simbrief.md#importing-from-simbrief)
  saves your latest SimBrief plan as a SkyDemon route.
- [**Save route for MSFS**](flight-plans.md#flight-plans-for-msfs) saves
  the route as a flight plan for MSFS's World Map.
- **Open in Navigraph Charts…** makes a flight of the route
  [in Charts](web.md#in-navigraph-charts), in your browser: sign in there.
- **Open in the planner…** opens the route in use, with its trip and its
  aircraft, in [the planner](web.md), in a tab of your browser. Tap
  [**Keep**](web.md#from-the-share-sheet) there to have it among your flights.
- [**Open the EFB page in a window**](efb.md#a-window-in-the-pcs-browser)
  shows the EFB app's page, with its buttons, in your browser, at
  `http://localhost:49081/`, on this PC only.
- **Settings…** opens the [settings](#settings) window, **Check for
  updates now** checks for an [update](#updates) at once, **Open log**
  opens the [log](#log), **Save a problem report** saves
  [all of them](#log), and **Help…** opens
  [Troubleshooting](troubleshooting.md), of your version, in the browser.

An item that can't work is greyed out and says why, e.g. `SkyDemon
routes are off`. The exact rules:
[The tray and the log](rules.md#the-tray-and-the-log).

### Balloons and notices

While MSFS runs, no balloon pops up but those answering a click, the
welcome, and those the EFB app can't show, e.g. to restart MSFS or that the
routes aren't served: the
[EFB app](efb.md#news-and-warnings) shows the rest in a flight, and what
it didn't show is a balloon once MSFS closes, or at the next start
within 24 hours. Windows holds balloons back while a game runs full
screen or Do not disturb is on: they are in the notification centre
then (Windows key + N), and **Open log** has what they told.

### MSFS menus and pause

In MSFS's menus no position is sent and SkyDemon shows the GPS as lost.
During a pause the last position keeps being sent. MSFS 2024's Esc menu
doesn't end the flight.

## Log

Each start writes a fresh `SkyDemonConnect.log` next to the exe, or in
`%LOCALAPPDATA%\SkyDemonConnect` where it can't, and keeps the two
before as `SkyDemonConnect.previous.log` and
`SkyDemonConnect.previous-2.log`. **Open log** opens the log of the copy
running.

When you
[report a problem](https://github.com/saschagrunert/skydemon-connect/issues/new/choose),
click **Save a problem report** in the tray menu first. It saves all logs, from
next to the exe and from `%LOCALAPPDATA%\SkyDemonConnect`, as one zip in
`SkyDemonConnect\Problem reports` in Documents: attach that. It also copies what
the form asks of your PC: paste it under **Options and setup**. Your openAIP
key, your SimBrief user and your Windows user's folders aren't in it, but your
routes, aircraft, SimBrief plans and other folders are, e.g.
`D:\OneDrive\Your Name`, so look through it before you attach it. Do it soon:
the third start after
the problem deletes its log. `SkyDemonConnect.crash.log` is of a run that
stopped unexpectedly, and `SkyDemonConnect.other.log` says why a copy
MSFS started didn't run.

Only one copy runs at a time in a Windows session, see
[the rules](rules.md#the-tray-and-the-log).

## Start with MSFS

**Start with MSFS**, in the **Start** group of **Settings…**, adds the
exe to the `exe.xml` of the Microsoft Store's and Steam's MSFS 2024, so
that MSFS starts it and it quits with MSFS. MSFS's copy reads the
[settings](#settings), so ticking saves the options this copy was
started with as settings; a balloon names them. Unticking it removes the
entry. After you moved the exe, the window says `Start with MSFS is set
up differently: …`: tick it again. The exact rules:
[Start with MSFS and Windows](rules.md#start-with-msfs-and-windows).

### Run as administrator

Started by an MSFS run as administrator, SkyDemonConnect runs as
administrator too, so whoever may change its folder could have their own
program run as administrator. From a folder other users of the PC may
change, e.g. one directly under a drive such as `D:\SkyDemonConnect`,
such a copy doesn't load `SimConnect.dll` (the icon turns red with
`SimConnect.dll's folder isn't yours alone`), doesn't update itself,
doesn't offer to restart after a change of the settings and logs to
`%LOCALAPPDATA%\SkyDemonConnect`. A balloon says so, the log names who
may change the folder, and ticking **Start with MSFS** there warns of it.

Move the SkyDemonConnect folder into your profile, e.g.
`%LOCALAPPDATA%\Programs\SkyDemonConnect`, and tick **Start with MSFS**
there, or make it yours alone, in a command prompt (for your folder):

```bat
icacls D:\SkyDemonConnect /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F" *S-1-5-32-544:(OI)(CI)F *S-1-5-18:(OI)(CI)F
```

That keeps you, the Administrators group and SYSTEM. A folder above it
that others may change, e.g. `D:\Games`, counts too, as they could move
yours: the warning names it. Make it yours alone the same way, or move
the SkyDemonConnect folder directly under the drive and make that yours
alone: a drive's root doesn't let others move what is in it. A copy you
start yourself, not as administrator, runs from any folder.

Nor does such a copy install or update its plugin in a Community folder
others may change or move, or that is a link, as the tray menu says.
Close MSFS and start SkyDemonConnect once yourself, which updates it, or
remove other users' Modify and Full control on the folder the log names
(Properties → Security).

If MSFS runs as administrator with another account's password, as on a
PC where your own account isn't an administrator, the folder must
belong to Administrators and let only them and SYSTEM change it, in a
command prompt run as administrator:

```bat
icacls D:\SkyDemonConnect /setowner *S-1-5-32-544 /T
icacls D:\SkyDemonConnect /inheritance:r /grant:r *S-1-5-32-544:(OI)(CI)F *S-1-5-18:(OI)(CI)F *S-1-5-32-545:(OI)(CI)RX
```

Everyone else may only read it then, and updates need an administrator
too. What is checked:
[File checks](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#file-checks).

### Add it by hand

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

## Start with Windows

**Start with Windows**, in the **Start** group of **Settings…**, has
Windows start this copy as you log on, without the welcome balloon; it
then runs until you choose **Quit**, also without MSFS. Ticking it saves
this copy's options as settings, as **Start with MSFS** does; unticking
it, or turning it off in Task Manager's **Startup apps**, stops it.
With **Start with MSFS** too, the copy MSFS starts leaves this one
running, unless MSFS runs as administrator: then MSFS's copy takes over,
and none runs after MSFS until you log on again.

## Demo

`.\SkyDemonConnect.exe -demo` flies a 100 kt circle without MSFS, to test
the connection; quit the tray copy first, as only one runs at a time.
`-demo-lat` and `-demo-lon` move the circle. Add `-test-traffic` for three
made-up aircraft around yours, to see traffic in SkyDemon: a helicopter
circling, a glider passing and a light aircraft on the ground, which
[GDL90](#gdl90) shows each with its own symbol.

## Traffic

Every aircraft and helicopter MSFS simulates within 30 NM, up to 50, is
sent to SkyDemon once a second, whoever created it: MSFS's own AI and
live traffic, injectors such as BeyondATC or FSLTL, and VATSIM's from
vPilot. Each is labelled as real ADS-B shows it: an airliner by its
flight ID, e.g. `DLH123`, others mostly by their registration. MSFS's
generic AI models, `AS-GEN`, are left out, as they exist only in your
sim. **Send traffic** in **Settings…** turns it off and on at once,
`-no-traffic` for one start. The exact rules:
[Traffic and GDL90](rules.md#traffic-and-gdl90).

## GDL90

SkyDemonConnect also sends GDL90, the format of traffic receivers and
portable ADS-B boxes, to port 4000 of the same addresses: your aircraft,
the traffic and the [weather](#weather). SkyDemon takes one device at a
time: in **Go Flying**, choose **GDL90 Compatible** instead of **Connect
to X-Plane** to use it. It then shows each aircraft with the symbol of
its kind, e.g. a helicopter or a glider, but moves yours only about once
a second, without attitude. With X-Plane, yours moves 30 times a second
with its attitude, and every aircraft looks like an aeroplane. Both go
out all the time, so each device picks its own, e.g. GDL90 on the tablet
for the traffic, and X-Plane on the PC for a smooth map. Your altitude is
MSL in SkyDemon with either.

**Send GDL90** in **Settings…** turns it off and on at once, `-no-gdl90`
for one start. Like the rest, it only goes out: nothing needs to be let
in on this PC.

### Weather

With GDL90, MSFS's own METARs go to SkyDemon as the weather of a US
ADS-B receiver, FIS-B: of the route's aerodromes and its
alternate, and of up to 10 stations near your aircraft, each from a
ground station at its airport, whose antenna SkyDemon shows. MSFS has
METARs only: no TAF or radar. The [EFB app](efb.md) looks them up in
MSFS, so they need it, and SkyDemon routes on to install it. To see
them, choose **GDL90 Compatible** and turn on the bulletins (METARs and
TAFs) in SkyDemon's **Weather** menu. Why an airport nearby sent none:
[the log, line by line](rules.md#the-log-line-by-line).

## Updates

SkyDemonConnect updates itself. **Channel** in the **Updates** group of
**Settings…** picks what to:

- **Releases**, the default: each new release, the one marked
  [Latest](https://github.com/saschagrunert/skydemon-connect/releases/latest),
  never a pre-release.
- **Unstable**: each build of main, a pre-release named e.g.
  `unstable-v0.6.0-12-g95cce61`, with the newest fixes, and the newest
  mistakes, see [Unstable builds](install.md#unstable-builds).
- **Off**: it stays as it is.

It checks by itself, **Check for updates now** at once, and installs a
new version only while MSFS isn't running. Only a newer version is
installed: to go back, set **Channel** to **Off**, delete the plugin and
extract the older zip by hand, as
[Update and uninstall](install.md#update-and-uninstall) says.
The exact rules: [Updates](rules.md#updates); how the download is
checked:
[SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#updates).

### When an update doesn't work

If installing fails, the old files are put back, and a balloon names the
log with the details, its `update:` lines, usually
`SkyDemonConnect.previous.log`. What each balloon means is in the
[message list](troubleshooting.md#in-balloons-and-the-trays-boxes).
**Check for updates now** tries a version held back again at once. A
copy you start that ends at once gives way to another installing an
update: the new version starts.

If `SkyDemonConnect.exe` is missing from its folder after an update, as
a virus scanner held its files, rename `SkyDemonConnect.exe.old`, or else
the newest `SkyDemonConnect.exe.discard` (or `.1.discard` and on), to
`SkyDemonConnect.exe`.

## Settings

**Settings…** in the tray menu opens one window with what most pilots set
once, for every start, also MSFS's, in groups:

- **Start with MSFS** and **Start with Windows**, see
  [Start with MSFS](#start-with-msfs) and
  [Start with Windows](#start-with-windows).
- **Open the EFB page when MSFS starts**, off at first, opens the EFB
  app's page [in the PC's browser](efb.md#a-window-in-the-pcs-browser)
  each time you start MSFS.
- **Tablet address** takes the tablet's address, see
  [Sending to a tablet](#sending-to-a-tablet). Empty, it sends to this PC
  and every local network (`auto`).
- **Send traffic** turns the [traffic](#traffic) off and on, **Send
  GDL90** [GDL90](#gdl90) with the sim's [METARs](#weather).
- **SkyDemon routes** turns the [routes](routes.md) off and on, and
  **Routes folder** sets the folder SkyDemon saves them to, as `-routes`
  does; empty, it is SkyDemon's own.
- **SimBrief user** is whose plan
  [Import latest SimBrief plan](simbrief.md#importing-from-simbrief)
  fetches, and whose aircraft's equipment the EFB app's
  [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft) takes.
- **Import new SimBrief plans** has the plans you generate come in
  [by themselves](simbrief.md#new-plans-by-themselves); untick it to have
  SimBrief asked only when you click.
- **openAIP key** is your key for
  [names from openAIP](names.md#names-from-openaip).
- **Channel** is what SkyDemonConnect [updates itself](#updates) to.
- **Open settings file** opens the settings in Notepad or your `.txt`
  editor, also for the [options](#options) without a field, e.g.
  `name=My Sim`.

OK checks what you changed: a field that is wrong, e.g. a tablet's
address that can't be one, says why, and the window stays open. Then a
balloon says what changed at once (`Saved: …`). What applies from the
next start (`From the next start of SkyDemonConnect: …`) a box tells,
and asks whether to restart SkyDemonConnect now: SkyDemon loses the
position for some seconds. For the openAIP key alone, a balloon tells it.
After **No**, choose **Quit** later and start it, or restart MSFS if MSFS
starts it. A field is greyed out when this copy was started with its
option, e.g. `-udp given at start`: an option given goes first.

The settings are in `%LOCALAPPDATA%\SkyDemonConnect\settings.txt`, one
option a line as on the command line but without the dash, e.g.
`udp=127.0.0.1,192.168.1.23`. To go back to the defaults, delete it;
**Open settings file** shows where it is. The exact rules:
[The settings file](rules.md#the-settings-file).

## Options

Add options in PowerShell (`.\SkyDemonConnect.exe -demo`) or to a shortcut's
target; `-help` lists them. Quote comma-separated lists in PowerShell, e.g.
`-udp "127.0.0.1:49002,192.168.1.23:49002"`.

An option given goes first, for that start: the [settings](#settings)
fill in the others. To keep one for every start, also MSFS's, set it in
**Settings…**, or start the exe with it and tick **Start with MSFS**
there, which saves it as a setting.

| Option              | Default  | Meaning                                                                                                                                                                                |
| ------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-udp`              | `auto`   | where to send the UDP messages, see below                                                                                                                                              |
| `-no-xatt`          | off      | don't send attitude messages                                                                                                                                                           |
| `-no-traffic`       | off      | don't send the aircraft around yours                                                                                                                                                   |
| `-no-gdl90`         | off      | don't send [GDL90](#gdl90) to port 4000                                                                                                                                                |
| `-no-route`         | off      | turn routes off: avionics, EFB app, File on VATSIM, Copy ICAO flight plan, Plan in SimBrief, Navigraph Charts, the planner, Save route for MSFS; the plugin isn't installed or updated |
| `-routes`           |          | full path of the folder SkyDemon saves routes to, if not `Documents\SkyDemon\Routes`                                                                                                   |
| `-name`             | MSFS     | simulator name in the messages, up to 32 ASCII characters, no commas                                                                                                                   |
| `-efb-window`       | off      | open the EFB app's page in [the PC's browser](efb.md#a-window-in-the-pcs-browser) as MSFS starts                                                                                       |
| `-no-simbrief-auto` | off      | don't import new SimBrief plans [by themselves](simbrief.md#new-plans-by-themselves), only when you click                                                                              |
| `-updates`          | releases | what SkyDemonConnect [updates itself](#updates) to: `releases`, `unstable` or `off`                                                                                                    |
| `-demo`             | off      | fly a 100 kt circle without MSFS                                                                                                                                                       |
| `-demo-lat`         | 51.4239  | centre of the demo circle (Leipzig/Halle), with `-demo`                                                                                                                                |
| `-demo-lon`         | 12.2364  |                                                                                                                                                                                        |
| `-test-traffic`     | off      | three made-up aircraft around yours, instead of MSFS's traffic                                                                                                                         |
| `-console`          | off      | a console window with a live status line instead of the tray                                                                                                                           |
| `-quiet`            | off      | with `-console`: no status line                                                                                                                                                        |
| `-auto`             | off      | used by [**Start with MSFS**](#start-with-msfs): don't add it yourself                                                                                                                 |
| `-logon`            | off      | used by [**Start with Windows**](#start-with-windows): don't add it yourself                                                                                                           |
| `-finish-update`    |          | used by the [update](#updates) itself: don't add it yourself                                                                                                                           |
| `-version`          |          | show the version                                                                                                                                                                       |

`-udp` takes comma-separated `host` or `host:port` targets (port 49002 if
left out). `auto` is this PC and every local network.

`-routes` is also where **Import latest SimBrief plan** saves, also with
`-no-route`.

### Sending to a tablet

`auto` sends to this PC and to each local network's broadcast address,
e.g. `192.168.1.255`, so a tablet on the same Wi-Fi gets it without any
setup, also through most corporate VPNs. That goes for public networks, too,
e.g. a hotel's or an airfield's Wi-Fi: anyone there can read your position. A
**Tablet address**, as below, sends to this PC and that tablet only.

If your router doesn't pass broadcasts to Wi-Fi, or to send to one tablet
only, type its address in **Tablet address** in **Settings…**, e.g.
`192.168.1.23`: SkyDemonConnect then sends to it and to this PC only,
which is `-udp "127.0.0.1:49002,192.168.1.23:49002"`. The router may give
the tablet another address later: type the new one then, or reserve the
address for it in the router. Host names such as `ipad.local:49002` work
too, and follow such a change.

For several devices, type all their addresses with commas between, and
first `127.0.0.1`, this PC, if you use SkyDemon here too, e.g.
`127.0.0.1,192.168.1.23,192.168.1.24`: such a list goes only to what it
names, as with `-udp`.

Don't add the tablet's address to `auto`, which the window refuses: the
tablet would get every position twice, the broadcast copy up to 300 ms late,
as access points hold broadcasts back for devices that save power, and
the aircraft jumps back.
