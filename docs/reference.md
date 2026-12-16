# SkyDemonConnect in detail

<!-- Links to the sections that moved to install.md and
troubleshooting.md land here, which points there. -->

<a id="update-and-uninstall"></a><a id="more-troubleshooting"></a>
<a id="simconnectdll"></a><a id="the-icon-is-red-for-udp-or-a-com-port"></a>
<a id="the-routes-port-is-in-use"></a><a id="msfs-starts-it-but-it-doesnt-run"></a>
What the [README](../README.md) leaves out: the tray menu, the log,
starting with MSFS or Windows, the demo, traffic, GDL90, updates, the
settings and all options, and sending to a tablet. Installing, updating
by hand and uninstalling are in [Install](install.md), problems in
[Troubleshooting](troubleshooting.md). SkyDemon routes are in
[SkyDemon routes](routes.md), [the avionics](avionics.md),
[the EFB app](efb.md), [the cockpit set-up](cockpit-setup.md),
[SimBrief](simbrief.md),
[Flight plans for VATSIM and MSFS](flight-plans.md), the names of
their points in [Names of the route's points](names.md), how it works and
how to build it in
[Development](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/development.md).

- [Tray icon](#tray-icon)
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

Clicking the icon opens the menu, e.g.:

```text
SkyDemonConnect v1.2.3
30 fps · 2500 ft · 100 kt · trk 090
UDP: 127.0.0.1, 192.168.1.255
Route: EDDP-EDAC (route 2 of 3)
GTN: SKYDEMON + 3 user waypoints ready
─────────────────────────────
File on VATSIM…
Plan in SimBrief…
Import latest SimBrief plan
Check SimBrief now
Save route for MSFS
─────────────────────────────
Settings…
Check for updates now
Open log
Help…
─────────────────────────────
Quit
```

At the top are the version, the status and where positions go: the UDP
addresses, each marked `(failing)` while sending to it fails, of many
only some, the failing ones first, and how many more there are, and with
`-com` the COM port (`NMEA: COM11 at 115200 baud`). The icon turns red
when sending fails to every address, or to every address you named, e.g.
a tablet behind a firewall or VPN, see
[Sending to a tablet](#sending-to-a-tablet). `127.0.0.1` doesn't count
there: a send to it works even with nothing listening. When only
`auto`'s broadcasts fail, they are marked but the icon stays green, as
SkyDemon on this PC still gets the positions. A host name that no longer
resolves is left out of the menu and shows in the log only.

Below them, with the [routes](routes.md) on, the route the avionics and
the EFB app get, by its departure and destination as the MFD names it,
else by its file's name, and which of a plan with
[several landings](routes.md#routes-with-several-landings) it is, e.g.
`Route: EDDP-EDAC (route 2 of 3)`; or `No SkyDemon route on this PC
yet`, or why there is none, e.g. `No route: SkyDemon's Routes folder not
found`. With the [TDS GTNXi](avionics.md#the-tds-gtnxi), once its files hold
the route: `GTN: SKYDEMON + 3 user waypoints ready`. That line goes when
the files are deleted; save the route again to write them anew. A long
line is cut.
The menu shows what was looked up last, without waiting for SkyDemon's
folder: a route saved a moment ago shows the next time it opens.

While the routes don't reach the avionics, a line below says why, for as
long as it lasts, and a balloon tells it once as it starts:
`Routes not served: 127.0.0.1:49080 in use` while another program has
the routes' port, see
[The routes' port is in use](troubleshooting.md#the-routes-port-is-in-use),
with the route then as `Route not served: EDDP-EDAC`;
`MSFS plugin not installed: …` where MSFS runs none of
SkyDemonConnect's, see
[The MSFS plugin isn't installed](troubleshooting.md#the-msfs-plugin-isnt-installed);
`Routes not served: couldn't serve on 127.0.0.1:49080` when it couldn't
for another reason, which **Open log** says;
`SkyDemon routes aren't served: no Documents folder` while Windows
doesn't say where the Documents folder is, which holds SkyDemon's
Routes folder: set the Routes folder in **Settings…**; or
`MSFS plugin not updated: others may change Community` while a copy run
as administrator refuses to update the plugin, see
[Run as administrator](#run-as-administrator). The MFD and the EFB app
point to the plugin's line, saying to see the tray menu to update the
plugin.

**Help…** opens [Troubleshooting](troubleshooting.md) in the browser, of
your version.

[**File on VATSIM…**](flight-plans.md#filing-on-vatsim),
[**Plan in SimBrief…**](simbrief.md#planning-in-simbrief),
[**Import latest SimBrief plan**](simbrief.md#importing-from-simbrief),
[**Check SimBrief now**](simbrief.md#new-plans-by-themselves) and
[**Save route for MSFS**](flight-plans.md#flight-plans-for-msfs) are about
routes; [**Settings…**](#settings) opens the settings window, which also
holds [**Start with MSFS**](#start-with-msfs),
[**Start with Windows**](#start-with-windows) and what
SkyDemonConnect [updates itself](#updates) to; **Check for updates now**
checks at once. An item is greyed out when it can't work, and says why:

- **File on VATSIM…**, **Plan in SimBrief…** and **Save route for MSFS**
  with the routes off, in the settings or by `-no-route` ("SkyDemon
  routes are off");
- **Open log** when no folder for the log was writable ("can't save a log
  file");
- **Check for updates now** with updates off ("updates are off"), while
  it can't read the channel ("can't read the settings file"), or when
  this copy can't update itself, see
  [When an update doesn't work](#when-an-update-doesnt-work).

With a file of several routes, of a plan with
[several landings](routes.md#routes-with-several-landings), **File on
VATSIM** and **Plan in SimBrief** are submenus of its routes, e.g.
`Route 1: EDDP-EDAC (handed out)` and `Route 2: EDAC-EDDP`, to fill the
form in with another than the route handed out; SimBrief's alternate as
imported isn't one of them.

Without a route saved, or with one that can't be read, **File on VATSIM…**,
**Plan in SimBrief…** and **Save route for MSFS** say so once clicked.
**Save route for MSFS** says once clicked which file it saved, or why it
couldn't, and offers to open the folder of the plan saved. **Import
latest SimBrief plan**, which works also with `-no-route`, says which
file it saved in a balloon, also while MSFS runs. Where that doesn't fit
a balloon whole, or starts with a warning that it may not be the plan
you want, a box says it instead; why it couldn't, e.g. without a
SimBrief user set up in **Settings…**, is a box too. Where your latest
plan is the one it imported before, which you changed in SkyDemon since,
a box asks whether to replace it, **No** the default; a newer plan
replaces your changed route, kept as a copy, see
[New plans by themselves](simbrief.md#new-plans-by-themselves). When the
EFB app's [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft)
saved an aircraft, its page says so; as MSFS runs then, no balloon
follows.
**Check SimBrief now** looks for a new plan of yours at once, as
SkyDemonConnect does by itself, see
[New plans by themselves](simbrief.md#new-plans-by-themselves), and
imports it by the same rules; a balloon says what it found, e.g.
`No new SimBrief plan: your latest, EDDK–EDLN, made 3 hours ago, was looked at before.`,
or that it waits for the end of the flight, or that
`SimBrief.flightplan` keeps your changes, and a plan imported has its
usual balloon: each an answer to the click, also while MSFS runs. Of
its own looks, SkyDemonConnect tells only a plan imported and a plan it
couldn't import. With
**Import new SimBrief plans** off in **Settings…**, it imports your
latest plan as **Import latest SimBrief plan** does, told in a balloon.

While MSFS runs, also in its menus, no balloon pops up but those
answering a click in the tray menu, the welcome when you start
SkyDemonConnect yourself, the one saying to restart MSFS, and those the
EFB app can't get, as the routes aren't served or their answers can't be
proven, e.g. `SkyDemon routes not served`, then also the feed's problem:
the [EFB app](efb.md#news-and-warnings) shows what SkyDemonConnect tells by itself
instead, in a flight, as notifications, each once, a warning until you
dismiss it. What it didn't show by the time MSFS closes, e.g. as no
flight started, is a balloon then, the latest of each kind, but for what
no longer holds, e.g. a problem that is over. What isn't told by the
time SkyDemonConnect quits, e.g. with MSFS, or Windows ends the session,
the log says; what doesn't depend on the moment, e.g. a plan imported or
an update installed, is kept, the newest as many as fit 4 KB, in
`%LOCALAPPDATA%\SkyDemonConnect\notices-kept.json` and told at the next
start, if it is less than 24 hours old and not told anew already, the
file then removed.
Windows holds balloons back while a game runs full screen or Do not
disturb is on: they are in the notification centre then (Windows key +
N), and **Open log** has what they told.

<a id="msfs-menus-and-pause"></a>In MSFS's menus no position is sent
and SkyDemon shows the GPS as lost.
During an active pause (the Pause key) the last position keeps being
sent, standing still once MSFS's frames stop changing. MSFS 2024's Esc
menu is no menu to it: the log says `simconnect: pause flags 8`, not
`simconnect: no flight running`, so the flight goes on after it, not a
new one. The log says MSFS's Pause_EX1 flags at each change, e.g. 4 for
the active pause.

## Log

Only one copy runs at a time in a Windows session. Each start writes a
fresh `SkyDemonConnect.log` next to the exe (or in
`%LOCALAPPDATA%\SkyDemonConnect` if that folder is read-only, a link, or
another user's, or, for a copy run as administrator, one other users may
change, see [Run as administrator](#run-as-administrator)) and keeps the
two before: the previous one as `SkyDemonConnect.previous.log`, the one
before it as `SkyDemonConnect.previous-2.log`; `-console` writes none.
**Open log** opens it. The log says whether the copy runs as
administrator. If the run before stopped unexpectedly, e.g. it crashed or
was ended in Task Manager, its log is also kept as
`SkyDemonConnect.crash.log`, which the next start doesn't replace, and a
balloon says so: attach that file to a bug report. A log stops at
32 MiB, e.g. of a run that logs the same error for days: a line says so,
and after it only the updater's lines, a crash's stack and how the run
ended are logged. Of a log larger than 64 MiB, of an older version,
`SkyDemonConnect.crash.log` keeps its last 4 MiB.

So the log may be in either place. If the exe is in a folder only
administrators can change, e.g. under `C:\Program Files`, a copy started
by MSFS run as administrator writes the log next to the exe, and one you
start writes it to `%LOCALAPPDATA%\SkyDemonConnect`. **Open log** opens
the one of the copy running.

A copy run from the same folder in another Windows session, whose log is
in use, logs in `%LOCALAPPDATA%\SkyDemonConnect` instead, keeping the
two before there too, and so does one that can't move
`SkyDemonConnect.previous.log` on, e.g. as a viewer has it open: the
log's first lines name the file. It writes none if the log there is in
use as well, or if its log is in `%LOCALAPPDATA%\SkyDemonConnect`
already, e.g. as the exe's folder is read-only, a link or another
user's. A copy that MSFS, or Windows at logon, starts while another runs
in the same Windows session ends at once, and so does one MSFS starts that
doesn't start, e.g. with a wrong option in `exe.xml`. Each says why in
`SkyDemonConnect.other.log`, next to the log, which the next such start
replaces, and leaves the log and the two before alone. An
update's balloon names the log that says why it failed by its full path
if it is in `%LOCALAPPDATA%\SkyDemonConnect` instead.
The `SkyDemonConnect.<number>.log` files of earlier versions are deleted
after a week.

A copy MSFS starts waits up to 23 seconds for one still ending, e.g.
updating the plugin after MSFS closed, and doesn't start if MSFS closed
meanwhile. With MSFS run as administrator, it first asks a copy that
isn't, e.g. one you started, to quit, as that one can't reach MSFS, and
then waits up to 30 seconds for it; a copy in a console window, without
the tray icon, isn't asked. Any other start waits up to 3 seconds,
usually long enough for one just quit, but says at once that it is
already running while that copy's icon is there. When a copy started by
MSFS fails, its log says why instead of a box, unless it can write no
log at all; a copy you start yourself shows a box.

## Start with MSFS

**Start with MSFS**, in the **Start** group of **Settings…**, adds the exe to MSFS's `exe.xml` (Microsoft Store and
Steam), so that MSFS starts it and it quits with MSFS. The entry has
`-auto` alone: MSFS's copy reads the [settings](#settings) like any
other. Your options are kept as settings instead, and the balloon names
the ones it saved, left out or dropped:

- Options this copy was started with, e.g. `-udp`, are saved as
  settings first, where they differ from the defaults and the settings
  can hold them. One given at its default, e.g. `-udp=auto`, removes a
  setting with another value instead, which the balloon says. Until
  then, the window says that Start with MSFS is set up differently, or
  that Start with Windows "runs this copy without the options it was
  started with: untick it and save, then tick it again": that box stays
  ticked meanwhile, as Windows still starts this copy.
- So are the options of an entry an older version wrote, e.g.
  `-auto -udp=…`. Where the settings have another value for one, that
  option is left out, and the balloon names it.
- Options of such an entry that can't be read, e.g. `-udp` without its
  value, are dropped: MSFS couldn't start it with them anyway. The
  balloon and the log name them.

`-auto`, `-logon`, `-console`, `-demo`, `-demo-lat`, `-demo-lon`,
`-test-traffic`, `-quiet`, `-version` and `-finish-update` only make
sense for one start,
and are neither saved nor named as dropped.

The original `exe.xml` is backed up once to
`exe.xml.bak-skydemonconnect`, and the file as it was before the latest
change to `exe.xml.prev-skydemonconnect`; one that wasn't there, or was
blank, is backed up as an `exe.xml` without entries. **Start with MSFS**
is ticked when MSFS starts this copy. After moving the exe, for an entry
with options, or while this copy's options aren't saved as settings, it
is unticked, and the top of the window says "Start with MSFS is set up
differently: tick it to set it up for this copy": ticking it replaces
the entry with this copy's and saves the options. Unticking it removes
the entry. It is greyed out when neither the Microsoft Store's nor
Steam's MSFS 2024 was found, also one installed but never started ("MSFS
2024 not found: start it once first"), or when the exe's own path is
unknown ("can't find its own program file"). With both installs, if
one's `exe.xml` can't be changed, e.g. as it is read-only, a box says
which install it changed, whose `exe.xml` it couldn't change, and why.

The exe's path goes into the entry as it is where `exe.xml`'s encoding,
usually Windows-1252, holds it, as it holds e.g. ä and é. A path with
other characters, e.g. a Polish or Cyrillic user name, goes in as
Windows' short name of it, e.g. `C:\Users\UKASZ~1\...\SKYDEM~1.EXE`;
where the drive makes no short names, a box says so: move the exe to a
folder of plain letters, e.g. `C:\SkyDemonConnect`, made your own if MSFS
runs as administrator, see [below](#run-as-administrator).

MSFS starts it with `-auto`, and it exits when MSFS exits. If it can't tell
that MSFS started it, it exits when MSFS's SimConnect session ends instead,
and keeps running if MSFS closes before a session started.

### Run as administrator

Started by an MSFS run as administrator, SkyDemonConnect runs as
administrator too. Whoever may change the exe, `SimConnect.dll` or their
folder could have their own code run as administrator: by a DLL loaded,
by an update it installs, or by an exe of their own in its place, which
MSFS starts next time. A folder directly under a drive, e.g.
`C:\SkyDemonConnect` or `D:\SkyDemonConnect`, lets every user of the PC
change it, as it inherits "Authenticated Users: Modify" from the drive.
From such a folder, a copy run as administrator:

- doesn't load `SimConnect.dll`: the tray icon turns red with
  "SimConnect.dll's folder isn't yours alone";
- turns its updates off for that run: **Channel** and **Check for
  updates now** are greyed out with "other users of this PC may change its folder";
- writes its log to `%LOCALAPPDATA%\SkyDemonConnect` only;
- says so once in a balloon, and the log names who may change the
  folder, e.g. `S-1-5-11 (NT AUTHORITY\Authenticated Users)`.

Ticking **Start with MSFS** in such a folder warns of it, in a box that
names who may change it, also in a copy not run as administrator. Move
the SkyDemonConnect folder into your profile, e.g.
`%LOCALAPPDATA%\Programs\SkyDemonConnect`, and tick **Start with MSFS**
there, or make it yours alone, in a command prompt (for your folder):

```bat
icacls D:\SkyDemonConnect /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F" *S-1-5-32-544:(OI)(CI)F *S-1-5-18:(OI)(CI)F
```

That keeps you, the Administrators group and SYSTEM, and removes the
rest. The folders above it count too: one others may move, e.g.
`D:\Games` inheriting the same "Authenticated Users: Modify", lets them
move the SkyDemonConnect folder with it and put their own in its place.
So the warning also names a folder above it, and one on the way that is
a link, e.g. a junction. Make such a folder yours alone the same way,
or put SkyDemonConnect's folder directly under the drive, as above: a
drive's root doesn't let others move what is in it. A copy you start
yourself, not as administrator, loads it from any folder, and updates
itself there.

Run as administrator, SkyDemonConnect also doesn't install or update its
plugin in a Community folder other users may replace, e.g.
`D:\Community`, which inherits the same "Authenticated Users: Modify": a
balloon says so, the tray menu says `MSFS plugin not updated: others may
change Community`, and the MFD and the EFB app say to see the tray menu.
Close MSFS and start SkyDemonConnect once yourself, not as
administrator, which updates it, or remove other users' Modify and Full
control on that folder (Properties → Security), e.g. Authenticated
Users'. A drive without permissions, e.g. exFAT or FAT32, can't be
checked, so a copy run as administrator leaves the plugin there as it
is. The folders above the Community folder count too, as for
SkyDemonConnect's own: one others may move, e.g. `D:\MSFS` inheriting
"Authenticated Users: Modify" above a `D:\MSFS\Community` you made yours
alone, is refused as well, and the log names it. Make that folder yours
alone the same way, or start SkyDemonConnect once yourself. A Community
folder that is a link, e.g. a junction to another drive, is refused too,
as is one with a link above it: close MSFS and start SkyDemonConnect
once yourself, not as administrator, which installs or updates the
plugin through the link.

Below a folder others may move, a link on the way could be theirs, e.g.
a junction `D:\MSFS\Packages` under a `D:\MSFS` inheriting
"Authenticated Users: Modify", or one below where a junction of yours
leads to such a folder. A copy run as administrator then doesn't look
through it at all, on every start: a balloon says so, and the tray menu
says `MSFS plugin not checked: others may move a folder above it`.
Starting SkyDemonConnect yourself installs the plugin through the link,
and keeps its token in `plugin-token.txt`, but the copy run as
administrator still refuses it: remove other users' Modify and Full
control on the folder the log names.

So too for the TDS GTNXi's folder below `%PROGRAMDATA%`, whose
installer may let other users modify it: a balloon says that
SkyDemonConnect doesn't write the GTN's flight plan, and the tray menu
has no GTN line.

A copy run as administrator hands what it opens to Explorer, so that it
opens without administrator rights: the browser for **File on VATSIM…**
and **Plan in SimBrief…**, the log and the settings file. One exception:
when it runs as another account than the one signed in (see below),
these open as that other account, as the account signed in may not be
allowed to read its files.

If MSFS runs as administrator with another account's password, as on a
PC where your own account isn't an administrator, that account is the
one that counts, and yours is another user's: neither your profile nor
the line above helps. Then the folder must let only the Administrators
group and SYSTEM change it, and belong to Administrators, in a command
prompt run as administrator:

```bat
icacls D:\SkyDemonConnect /setowner *S-1-5-32-544 /T
icacls D:\SkyDemonConnect /inheritance:r /grant:r *S-1-5-32-544:(OI)(CI)F *S-1-5-18:(OI)(CI)F *S-1-5-32-545:(OI)(CI)RX
```

Everyone else may only read it then, and updates need an administrator
too.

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
Windows start this copy as you log on, with `-logon`, which shows no
welcome balloon; it then runs until you choose **Quit**, also without
MSFS. It is the value `SkyDemonConnect` in
`HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run`, listed
in Task Manager's **Startup apps**. Unticking it removes the value. An
update keeps the exe's path, so the entry stays right; after moving the
folder, the top of the window says "Start with Windows runs another
copy": tick it in the new copy. Turned off in **Startup apps**, it is
unticked and the window says so: ticking it turns it on again. Ticking
it saves the options this copy was started with as settings, as
**Start with MSFS** does, since the copy Windows starts has `-logon`
alone; while the settings lack them, the window says so: untick it,
save, and tick it again. In a copy that runs as administrator as another
Windows user, it is greyed out: the entry would be that user's, not yours.

It works with **Start with MSFS** too: the copy MSFS starts finds this one
running and leaves it, which then sends MSFS's positions as usual. Only
when MSFS runs as administrator does MSFS's copy take over, as this one
can't reach MSFS, see [Run as administrator](#run-as-administrator); it
then quits with MSFS, and nothing runs until you log on again.

Ticking it warns as **Start with MSFS** does when others may change the
exe or its folder, as what they put there would run as you at each logon,
or when the exe is in a folder that gets tidied up, e.g. Downloads.

## Demo

`.\SkyDemonConnect.exe -demo` flies a 100 kt circle without MSFS, to test
the connection; quit the tray copy first, as only one runs at a time.
`-demo-lat` and `-demo-lon` move the circle. Add `-test-traffic` for three
made-up aircraft around yours, to see traffic in SkyDemon: a helicopter
circling, a glider passing and a light aircraft on the ground, which
[GDL90](#gdl90) shows each with its own symbol.

## Traffic

Every aircraft and helicopter MSFS simulates within 30 NM is sent to
SkyDemon once a second, whoever created it: MSFS's own AI and live
traffic, and traffic injectors such as BeyondATC or FSLTL. When there are
more than 50, it sends the airborne ones first, then those moving on the
ground, then the parked ones, each nearest first, up to 50. VATSIM
traffic from vPilot shows up too, as vPilot adds its aircraft to MSFS
like an injector; MSFS's own multiplayer traffic is not verified yet.
Each aircraft also gets its kind, GDL90's emitter category: a
helicopter is a rotorcraft, an aircraft below 15,500 lb without an
engine, as MSFS's `ENGINE TYPE` says, a glider, and the others go by
their maximum gross weight: light below 15,500 lb, small below 75,000 lb, large up to
300,000 lb and heavy above, light where MSFS doesn't tell. Only
[GDL90](#gdl90) carries it: with the X-Plane connection, SkyDemon shows
every aircraft like an aeroplane, as ForeFlight's traffic message has no
field for the kind. The label is what real ADS-B shows: for an airliner
its flight ID, e.g. `DLH123` or `EZY45AB`, when MSFS gives its airline
as a 3-letter ICAO code and a flight number of 1
to 4 digits, without leading zeros, and up to 2 letters, together at
most 8 characters; otherwise the aircraft's ATC ID as MSFS shows it,
mostly the registration, also for an airline MSFS gives by name, e.g.
`Lufthansa`, or as `ZZZ` or `XXX`; or `T` and its made-up ICAO address
without one. An ATC ID that already is a flight ID, e.g. `BAW45`, as
vPilot and injectors may set it, is kept, as the airline and flight
number are then those of the livery. Aircraft with the ATC ID
`AS-GEN`, MSFS's generic AI models, are left out, as they exist only in
your sim, not on VATSIM or IVAO. For the first 10 minutes of traffic
after SkyDemonConnect connects to MSFS, the log says once per aircraft,
for up to 40, what MSFS gives and the label it got, e.g.

`simconnect: traffic "D-AIBL" airline "DLH" flight "123" -> DLH123`

While MSFS is paused, the traffic is sent where it is, at a ground and
vertical speed of 0, also as ForeFlight's traffic message for SkyDemon,
and so is an aircraft whose position MSFS keeps telling the same for 2
seconds. A change in altitude alone counts as movement, as when a
helicopter climbs straight up.

Traffic goes over UDP only, as NMEA on `-com` has no traffic sentences,
and so does `-test-traffic`. **Send traffic** in **Settings…** turns it off
and on at once, or `-no-traffic` for one start.

## GDL90

While UDP is on, SkyDemonConnect also sends GDL90, the format of
traffic receivers and portable ADS-B boxes, to port 4000 of the same
addresses as the ForeFlight messages: this PC (`127.0.0.1`) and every
local network with `auto`, or this PC and the tablet you set. An
address you give port 4000 yourself, e.g. `-udp 192.168.1.23:4000`, gets
no GDL90, as the ForeFlight messages go there already. It sends:

- the heartbeat and ForeFlight's ID message, naming it
  `SkyDemonConnect`, once a second, also without MSFS or a flight, so
  that the EFB keeps the device, the heartbeat then saying there is no
  valid position, and counting the uplinks of the [weather](#weather)
  sent in the last second;
- while there is a position to send, the own aircraft, its Ownship Report and Geometric Altitude, five
  times a second, with its vertical speed, and the altitude MSL for
  both, as MSFS's pressure altitude isn't read;
- the [traffic](#traffic) once a second, the same aircraft as with the
  X-Plane connection, each with its kind, and its label as ADS-B sends
  it: upper case, letters and digits only, at most 8, e.g. `D-EABC` as
  `DEABC`. One says it is extrapolated where MSFS told its position
  more than one and a half seconds before, or keeps telling the same
  one of an aircraft it says is moving. While MSFS is paused, and for
  such a held aircraft, the speeds sent are 0;
- while there is a position to send, MSFS's own METARs, see
  [Weather](#weather), once a second, as a ground station broadcasts.

Below 2 kt, where the ground track is noise, the heading goes in its
place, and the reports say so: of your own aircraft also while sent at
0, e.g. paused; of traffic only below 2 kt as MSFS told it, so that a
target sent at 0 while paused or held keeps its track.

SkyDemon takes one device at a time: in **Go Flying**, choose **GDL90
Compatible** instead of **Connect to X-Plane** to use it. It then shows
each aircraft with the symbol of its kind, e.g. a helicopter or a glider,
but moves your own aircraft only about once a second, whatever is sent,
and shows no attitude. With X-Plane, your aircraft moves 30 times a
second with its attitude, and every aircraft looks like an aeroplane.
Both go out all the time, so each device picks its own, e.g. GDL90 on
the tablet for the traffic, and X-Plane on the PC for a smooth map.

**Send GDL90** in **Settings…** turns it off and on at once, or `-no-gdl90`
for one start; the log says `gdl90: GDL90 on port 4000 to …` and where,
again whenever that changes, e.g. once a tablet's name is looked up, or
`gdl90: GDL90 off`. Like the rest, it only goes out: nothing needs to
be let in on this PC.

### Weather

MSFS's own METARs go with GDL90 as the weather of a US ADS-B receiver,
FIS-B. MSFS has METARs only, so there is no TAF, radar or other product.
The [EFB app](efb.md#the-efb-app) looks them up in MSFS, so they need
it: with SkyDemon routes off, SkyDemonConnect doesn't install or update
it, see
[Turning routes off](routes.md#plugin-updates-and-turning-routes-off),
though one already installed still hands them over.

How they go out:

- Each METAR goes as a text report, in the Uplink Data messages such a
  receiver passes on from a ground station.
- Each goes once a second, as a ground station broadcasts. The
  heartbeat counts those of the last second.
- SkyDemonConnect sends them only while MSFS runs that flight.
- They go in FIS-B's text records: upper case, a space for each
  character FIS-B's text hasn't, runs of spaces made one, and without
  the closing `=`, which SkyDemon would read as part of the last group,
  e.g. `METAR EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018`.
- One that isn't a METAR of a station's code, 4 letters and digits with
  a letter, is left out.
- Each METAR goes from a ground station of its own at its airport,
  where the EFB app found the airport in MSFS. So SkyDemon shows a
  ground station's antenna at each airport with a METAR.

<details>
<summary>Where the ground stations stand, and when they stop</summary>

- A METAR whose airport MSFS didn't tell in time goes from one ground
  station for the flight. That station is placed where your aircraft
  was as the first such METAR went, often next to the departure's. It
  sends the METAR until a later hand-over finds the airport; one whose
  airport's station sent it before goes on from there.
- No station moves for the flight, as SkyDemon draws a station anew for
  each place it is told. The next flight, or a new SimConnect session,
  as after any reconnect to MSFS, places them anew.
- A station stops as its METARs are dropped, see below, or go from
  their airports' stations, and every station stops as a new flight
  begins. A station that stops is out of reach for SkyDemon, as a real
  ground station far behind you would be: SkyDemon shows its antenna as
  such, e.g. red, where it stood.

</details>

The EFB app looks them up by the SDK's own METAR lookup, while
SkyDemonConnect says it wants them, with GDL90 on and a flight running:

- those of the route's aerodromes;
- those of the alternate of a SimBrief plan imported with one;
- those of the 10 airports nearest your aircraft within 50 NM that have
  a METAR of their own. MSFS's nearest-airport search finds the 50
  nearest with a runway of a hard surface, such as asphalt or concrete,
  not grass, gravel or water. Of those, the 30 nearest are looked up at
  most, as most small airfields have none.

In a [flight without a route](efb.md#a-flight-without-a-route), e.g.
where the newest route starts at another airport, only the airports
near your aircraft: not the route's, nor its alternate's, until a
route counts for the flight.

All are looked up in a minute at most, each station once, as MSFS names
it in the METAR. The EFB app looks them up:

- every 5 minutes;
- as the route or the flight changes, and as the route's alternates or
  airports come, once SkyDemonConnect has the sim's airports;
- as SkyDemonConnect dropped those it kept;
- a minute later again where they didn't go, or where it found none,
  e.g. as MSFS's weather isn't loaded yet;
- 5 minutes after SkyDemonConnect took too many in an hour.

For its line of the nearest METAR, the EFB app looks up METARs of its
own, also with GDL90 off, and doesn't hand those over, see
[The nearest METAR](efb.md#the-nearest-metar).

SkyDemonConnect keeps the latest METAR of each station for 2 hours, of
the flight they came in, and none across a new SimConnect session.
If MSFS reconnects while the EFB app looks up METARs, the app hands
them over anew for the new session. SkyDemonConnect keeps 30 at most,
as many as the EFB app sends at most. Beyond that,
those of the oldest hand-over go first, and of one hand-over the
farthest from your aircraft first.

To see them in SkyDemon, use **GDL90 Compatible** in **Go Flying**, as
above, and turn on the bulletins (METARs and TAFs) in its **Weather**
menu, where SkyDemon shows the weather a device receives in flight.
**Send GDL90** turns them off with the rest. The log says which stations
go from where as they change, e.g. `gdl90: weather: 3 METARs of the
sim's, as FIS-B uplinks from their airports: EDAC, EDDP; from the
flight's ground station: EDAQ`, and `gdl90: weather: no METARs of the
sim's left to send` once none are left, e.g. in the next flight before
the EFB app sent its own.

## Updates

SkyDemonConnect updates itself, by default to each new release, while
MSFS isn't running. **Channel** in the **Updates** group of
**Settings…** picks what it updates to:

- **Releases**, the default: each new release, the one marked
  [Latest](https://github.com/saschagrunert/skydemon-connect/releases/latest)
  on the releases page, never a pre-release.
- **Unstable**: each build of main, the latest build of the code on
  GitHub, a pre-release named `unstable-` and its version, e.g.
  `unstable-v0.6.0-12-g95cce61`, made anew with each change. It has the
  newest fixes, and the newest mistakes. Each change that passes CI
  publishes a new one and deletes the one before, so watching the
  repository's releases on GitHub notifies you of every change.
- **Off**: it stays as it is.

**Check for updates now** in the tray menu checks at once and says what
it found; otherwise it checks
as it starts, so that an update found then installs before MSFS runs,
and every six hours. A copy MSFS started, which installs only as MSFS
closes, checks a minute after it starts, and so does a start after an
install that failed or was cut short. An update downloaded but not
installed yet, e.g. as SkyDemonConnect was quit in flight, is checked
for and installed at once at the next start. A first check that fails,
e.g. as the network isn't up yet, is tried again a minute later. A newer version is downloaded, checked and
extracted into the folder `SkyDemonConnect-update` next to the exe in
the background, also in flight. It is installed only while MSFS isn't
running, and never during a flight:

- A copy you started quits once MSFS is closed, e.g. right after MSFS
  closed, and starts the new version with the same options. A balloon
  says `Updated to v1.2.0 (Releases).`: click it to see the release on
  GitHub.
- A copy MSFS started installs it as it quits with MSFS: MSFS starts
  the new version next time, and the EFB app says so then. While MSFS
  runs, the EFB app says once that a version is downloaded and installs
  once MSFS is closed. If that start,
  and the two after it, crash before the tray icon shows, the next start
  puts the old version back; a start that ends on an error it shows, e.g.
  a port in use, doesn't count, unless five did.

If SkyDemonConnect quits before it could install an update, e.g. as MSFS
still runs or Windows shuts down, the download is kept. If the check
after the next start finds that same version, with the same
`SHA256SUMS`, the download is checked again and installed as above,
without downloading it again. If the check finds another version, or
none newer, e.g. as the release was withdrawn, the kept download is
deleted and never installed.

The new version updates the
[plugin](routes.md#plugin-updates-and-turning-routes-off) in MSFS's
Community folder at once, as MSFS is closed. A copy in a console window
(`-console`) doesn't update itself, and one flying the
[demo](#demo) (`-demo`) doesn't install an update while it runs.

Only a newer version is installed. A build of main, e.g.
`v0.6.0-12-g95cce61`, the twelfth change after `v0.6.0`, is newer than
`v0.6.0` and older than `v0.6.1`. So going from **Unstable** to
**Releases** while the build of main is newer than the latest release
waits for a newer release. To go back to an older version, set
**Channel** to **Off** and extract its zip by hand, as below.

The files the update replaces, e.g. `SkyDemonConnect.exe`, are kept as
`SkyDemonConnect.exe.old` until the new version runs, then deleted.
Files of the folder that aren't in the zip stay, but for files of the
version before that the new zip no longer has, if that version came by
an update, which noted its files: they go too, kept as `.old` until the
new version runs. `SkyDemonConnect-update.json` next to the exe keeps
track of this. The update installs only a zip whose release has
`SHA256SUMS.sig`, a signature of its `SHA256SUMS` by SkyDemonConnect's
own key. How the download is checked is in
[SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#updates).

### When an update doesn't work

If installing an update fails, the old files are put back. A copy you
started then starts again; one MSFS started is the old version at MSFS's
next start. A file of the new version still in use is moved aside, as
`.discard`, and deleted later. A start of the new version that puts the
old one back starts the old one in its place. Each failure is told once,
in a balloon, which names the log with the details (its `update:`
lines), usually `SkyDemonConnect.previous.log`. **Check for updates now** tries a
version held back after a failure again at once.

| What you see                                                                                         | What happened                                                                                                                                               | What to do                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Check for updates now** says "Couldn't check for updates", e.g. offline                            | the check failed; checks on their own don't say so                                                                                                          | nothing: it checks again after 15 minutes, then 30, doubling up to six hours; at GitHub's rate limit, once it lifts                                                                                |
| **Check for updates now** says the release "has no SHA256SUMS.sig yet"                               | the release isn't complete yet                                                                                                                              | nothing: it is installed once it has its signature                                                                                                                                                 |
| "SkyDemonConnect doesn't install the update, as its signature is wrong"                              | the release's `SHA256SUMS.sig` doesn't match SkyDemonConnect's key; it may not be SkyDemonConnect's                                                         | nothing: that release is never installed; please report it, see [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md)                                             |
| "The update to … couldn't be put in place"                                                           | a file couldn't be replaced, also when tried again for a second, or one extracted changed or went missing before, e.g. as a virus scanner held or took it   | nothing: it is tried again at the first check at least an hour later, after a second failure two hours later, after a third four; after a fourth, that version isn't tried again, only a newer one |
| "Installing … was cut short"                                                                         | the install stopped halfway, e.g. as Windows shut down                                                                                                      | as above                                                                                                                                                                                           |
| "The update to … didn't work"                                                                        | the new version didn't start within a minute, e.g. as Windows blocked it, or, started by MSFS, it crashed three starts in a row before its tray icon showed | see the log the balloon names. That version isn't tried again, a newer one is                                                                                                                      |
| "… some of its files are in use, e.g. by a virus scanner"                                            | a file of the new version couldn't even be moved aside                                                                                                      | nothing: the next start puts the old file back, before SkyDemonConnect loads its files; no update is installed until then. If it stays, restart Windows                                            |
| "Updates wait: SkyDemonConnect-update.json next to SkyDemonConnect.exe can't be read"                | the file that keeps track of updates is damaged                                                                                                             | if no update is running, delete it                                                                                                                                                                 |
| "Updates can't be installed"                                                                         | the exe's folder can't be written to, e.g. below `C:\Program Files`; it stops checking until it starts again                                                | move it to a folder of your own, see [Where to put it](install.md#where-to-put-it)                                                                                                                 |
| the **Channel** and **Check for updates now** say "development build"                                | a copy built by hand, of a version that isn't a release's or a build of main's                                                                              | none: it never updates. Use a release                                                                                                                                                              |
| the **Channel** and **Check for updates now** say "its program file isn't named SkyDemonConnect.exe" | the exe was renamed; an update installs `SkyDemonConnect.exe`                                                                                               | rename it back to `SkyDemonConnect.exe`; tick **Start with MSFS** if the settings then say it is set up differently                                                                                |
| the **Channel** and **Check for updates now** say "other users of this PC may change its folder"     | a copy run as administrator, e.g. started by MSFS run as administrator, in a folder others may change                                                       | move it to a folder of your own, or make that yours alone, see [Run as administrator](#run-as-administrator)                                                                                       |
| a copy you start, e.g. by a double-click, ends at once                                               | another copy is installing an update just then                                                                                                              | nothing: the new version starts                                                                                                                                                                    |
| `SkyDemonConnect.exe` is missing from its folder after an update                                     | a virus scanner held its files through every try as the old version was put back                                                                            | rename `SkyDemonConnect.exe.old`, or else the newest `SkyDemonConnect.exe.discard` (or `.1.discard` and on), to `SkyDemonConnect.exe`                                                              |

## Settings

**Settings…** in the tray menu opens one window with what most pilots set
once, for every start, also MSFS's, in groups:

- **Start with MSFS** and **Start with Windows**, see
  [Start with MSFS](#start-with-msfs) and
  [Start with Windows](#start-with-windows).
- **Tablet address** takes the tablet's address, see
  [Sending to a tablet](#sending-to-a-tablet). Empty, it sends to this PC
  and every local network (`auto`). It applies at once while UDP is on,
  else at the next start, e.g. after `udp=` turned it off; then an empty
  field keeps UDP off.
- **Send traffic** turns the [traffic](#traffic) off and on, at once.
- **Send GDL90** turns [GDL90](#gdl90) off and on, at once, with the
  sim's [METARs](#weather).
- **SkyDemon routes** turns the [routes](routes.md) off and on, and
  **Routes folder** sets the folder SkyDemon saves them to, as `-routes`
  does; empty, it is SkyDemon's own. A path in quotes, as Explorer's
  **Copy as path** gives it, is taken without them. A folder that doesn't
  answer within 2 seconds, e.g. on a server switched off, is taken
  unchecked, and the balloon says so.
- **SimBrief user** sets the user that
  [Import latest SimBrief plan](simbrief.md#importing-from-simbrief)
  fetches the plan of, and the EFB app's
  [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft) the
  aircraft's equipment of, and applies at once.
- **Import new SimBrief plans** has SkyDemonConnect import a plan you
  generate in SimBrief by itself, see
  [New plans by themselves](simbrief.md#new-plans-by-themselves), and
  turns it off and on at once; on by default, it does so only with a
  SimBrief user set.
- **openAIP key** sets the API key for
  [names from openAIP](names.md#names-from-openaip), which asks openAIP
  for the airports, navaids and reporting points of the route's
  countries, and for
  [the FIS of an airport](names.md#the-fis-of-an-airport) MSFS's data
  has none of, which asks for the FIS sectors, the airspaces of type 33,
  of the airport's countries. It applies at once with the routes on;
  the field hides it. `OPENAIP_API_KEY`, if set, goes
  first, which the top of the window says.
- **Channel** is what SkyDemonConnect [updates itself](#updates) to,
  kept as `updates=unstable` or `updates=off`, and applies at once.
- **Open settings file** opens the settings in Notepad or your `.txt`
  editor, also for the options without a field, e.g. `com=COM11` and
  `baud=9600` for [`-com`](#options), or `name=My Sim`.

OK checks what you changed: a field that is wrong, e.g. a tablet's
address that can't be one, says why and takes the focus, and the window
stays open. Then one balloon says what changed, at once ("Saved: …") or
from the next start ("From the next start of SkyDemonConnect: …"); for
the latter, choose **Quit** and start it, or restart MSFS if MSFS starts
it. A change back to how this copy runs applies at once. Changes to the
file by hand apply from the next start too, but for `updates=`, which
the next check for updates reads. With traffic off in the
settings, SkyDemonConnect doesn't ask MSFS for it, but stays ready to,
so that it can turn it on without a restart.

The settings are in `%LOCALAPPDATA%\SkyDemonConnect\settings.txt`, of
64 KB at most, one option a line as on the command line but without the
dash, e.g. `udp=127.0.0.1,192.168.1.23` or `no-traffic=true`, for any
option that **Start with MSFS** saves: `-udp`, `-com`, `-baud`,
`-no-xatt`, `-no-traffic`, `-no-gdl90`, `-no-route`, `-no-simbrief-auto`,
`-routes`, `-name` and `-updates`, in any case, e.g. `UDP=auto`. Lines
starting with `#` are comments. A line that is wrong, e.g. `baud=9600`
without `com`, is left out, and the log says why (`settings:`). A file none of whose lines reads, and
garbled, e.g. saved in an encoding the app doesn't read, isn't written
over: the settings window says so, to correct it in Notepad or delete
it. The SimBrief user and the openAIP key keep their own files,
`simbrief-user.txt` and `openaip-key.txt`, in the same folder,
each on its first line that isn't blank, and so does the EFB app's
switch of the cockpit set-up, `cockpit-setup.txt`, `off` while it is
off, see
[The switch](cockpit-setup.md#the-switch).
Notepad may save them in any of its encodings, UTF-16 and ANSI too,
which is read in Windows' code page, e.g. Windows-1250 on a Polish
Windows. To go back to the defaults,
delete `settings.txt`; **Open settings file** shows where it is. One that
can't be read, also when tried again for about a second while another
program has it open, or is over 64 KB, isn't used, which the top of the
window says. Until it can read the file, SkyDemonConnect also skips
update checks and leaves downloaded updates uninstalled, unless you
gave `-updates` at the start. If a change would put the file over 64 KB,
the window leaves the file as it was and asks you to shorten it.

A field is greyed out when this copy was started with its option, and
says so below it, e.g. "-udp given at start": an option given goes
first. **Send traffic** is also greyed out with `-test-traffic` given at
start, whose test traffic replaces MSFS's, and while UDP is off, as
traffic goes over UDP only, and so is **Send GDL90** while UDP is off.
Without a folder for the settings, all fields of the file are. After an
update, MSFS's copy may have its options from an entry an older version
wrote ("set in MSFS's entry: tick Start with MSFS"): ticking **Start
with MSFS** moves them into the settings, and the field then says
"saved: applies at MSFS's next start" until MSFS starts SkyDemonConnect
again.

## Options

Add options in PowerShell (`.\SkyDemonConnect.exe -demo`) or to a shortcut's
target; `-help` lists them. Quote comma-separated lists in PowerShell, e.g.
`-udp "127.0.0.1:49002,192.168.1.23:49002"`, and write `-udp=` rather than
`-udp ""`, which PowerShell 5.1 drops.

An option given goes first, for that start: the [settings](#settings)
fill in the others. To keep one for every start, also MSFS's, set it in
**Settings…**, or start the exe with it and tick **Start with MSFS**
there, which the window then says is set up differently: it saves the
option as a setting. Where Start with Windows runs this copy, its box
stays ticked, and the window says it "runs this copy without the
options it was started with: untick it and save, then tick it again",
which saves them too. An entry in `exe.xml` with options, as older
versions wrote, still works, its options going first in MSFS's copy;
ticking moves them into the settings.

| Option              | Default  | Meaning                                                                                                                          |
| ------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `-udp`              | `auto`   | where to send the UDP messages, see below                                                                                        |
| `-com`              |          | also write NMEA (RMC, GGA, GSA) to a COM port                                                                                    |
| `-baud`             | 115200   | COM port baud rate (with `-com`)                                                                                                 |
| `-no-xatt`          | off      | don't send attitude messages                                                                                                     |
| `-no-traffic`       | off      | don't send the aircraft around yours                                                                                             |
| `-no-gdl90`         | off      | don't send [GDL90](#gdl90) to port 4000                                                                                          |
| `-no-route`         | off      | turn routes off: avionics, EFB app, File on VATSIM, Plan in SimBrief, Save route for MSFS; the plugin isn't installed or updated |
| `-no-simbrief-auto` | off      | don't [import new SimBrief plans](simbrief.md#new-plans-by-themselves) by themselves                                             |
| `-routes`           |          | full path of the folder SkyDemon saves routes to, if not `Documents\SkyDemon\Routes`                                             |
| `-name`             | MSFS     | simulator name in the messages, up to 32 ASCII characters, no commas                                                             |
| `-updates`          | releases | what SkyDemonConnect [updates itself](#updates) to: `releases`, `unstable` or `off`                                              |
| `-demo`             | off      | fly a 100 kt circle without MSFS                                                                                                 |
| `-demo-lat`         | 51.4239  | centre of the demo circle (Leipzig/Halle), with `-demo`                                                                          |
| `-demo-lon`         | 12.2364  |                                                                                                                                  |
| `-test-traffic`     | off      | three made-up aircraft around yours, instead of MSFS's traffic                                                                   |
| `-console`          | off      | a console window with a live status line instead of the tray                                                                     |
| `-quiet`            | off      | with `-console`: no status line                                                                                                  |
| `-auto`             | off      | used by [**Start with MSFS**](#start-with-msfs): don't add it yourself                                                           |
| `-logon`            | off      | used by [**Start with Windows**](#start-with-windows): don't add it yourself                                                     |
| `-finish-update`    |          | used by the [update](#updates) itself: don't add it yourself                                                                     |
| `-version`          |          | show the version                                                                                                                 |

`-udp` takes comma-separated `host` or `host:port` targets (port 49002 if
left out). `auto` is this PC and every local network; `-udp=` turns UDP
off, for use with `-com`.

`-routes` is also where **Import latest SimBrief plan** saves, also with
`-no-route`.

`-com` is for apps that read a GPS from a serial port: create a virtual
null-modem pair, e.g. COM11 and COM12 with
[com0com](https://com0com.sourceforge.net), run `-com COM11` and point the
app at COM12. A port that isn't there yet, e.g. a USB adapter, is opened
once it is.

### Sending to a tablet

`auto` sends to this PC and to each local network's broadcast address,
e.g. `192.168.1.255`, so a tablet on the same Wi-Fi gets it without any
setup. It covers every network adapter with IPv4 and broadcast, also e.g.
Hyper-V's or WSL's, public Wi-Fi, and VPNs whose adapter looks like
Ethernet to Windows (most corporate ones); dial-up and tunnel adapters
are left out.

If your router doesn't pass broadcasts to Wi-Fi, or to send to one tablet
only, type its address in **Tablet address** in **Settings…**, e.g.
`192.168.1.23`: SkyDemonConnect then sends to it and to this PC only,
which is `-udp "127.0.0.1:49002,192.168.1.23:49002"`. A comma-separated
list there is taken as it is, as for `-udp`. Don't add the tablet's
address to `auto`, which the window refuses: the tablet then gets every
position twice, and as access points hold broadcasts back for devices
that save power, the broadcast copy can come up to 300 ms late. The
messages carry no time, so the aircraft jumps back. Host names such as
`ipad.local:49002` work too and are looked up again every 10 seconds.
