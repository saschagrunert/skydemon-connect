# Security

- [Reporting a vulnerability](#reporting-a-vulnerability)
- [What SkyDemonConnect exposes](#what-skydemonconnect-exposes):
  [file checks](#file-checks), [the GTN's folders](#the-gtns-folders),
  [the Community folder](#the-community-folder),
  [the exe's folder](#the-exes-folder), [a problem report](#a-problem-report)
- [The route server](#the-route-server):
  [the requests it takes](#the-requests-it-takes),
  [who can ask](#who-can-ask)
- [The EFB page's window](#the-efb-pages-window)
- [Updates](#updates)
- [The planner's page](#the-planners-page):
  [what it sends](#what-the-planner-sends),
  [what it keeps](#what-the-planner-keeps)

## Reporting a vulnerability

Please report security problems privately, not in a public issue:

1. On the repository's
   [Security tab](https://github.com/saschagrunert/skydemon-connect/security),
   choose **Report a vulnerability**. This is GitHub's private
   vulnerability reporting.
2. If that isn't offered, open an
   [issue](https://github.com/saschagrunert/skydemon-connect/issues/new)
   that only asks for a private contact, without any details of the
   problem.

Say what is affected, how to reproduce it and which version you used. The
report stays private while it is looked into. Fixes come in a new
release, so please check with the latest one.

## What SkyDemonConnect exposes

- It sends UDP messages with your aircraft's position, attitude and the
  traffic around it, by default to this PC and to the broadcast address of
  each local network. With GDL90 on, as it is by default, it also sends
  the sim's METARs: those near the aircraft and those of the route's
  aerodromes and alternates, each with its airport's position. Anyone on
  those networks can read them, and so tell where you are and where you
  may fly from and to.
- It serves the route last saved in SkyDemon on `http://127.0.0.1:49080`,
  on this PC only, for its route plugin and EFB app, and opens VATSIM's
  flight plan form, SimBrief's dispatch page or Navigraph Charts when asked, see
  [The route server](#the-route-server).
- It serves the EFB app's page to a window of the browser on
  `http://localhost:49081/`, on this PC only, and hands the taps on the
  page's buttons there to the EFB app, and keeps that window on top while
  its pin is on, see [The EFB page's window](#the-efb-pages-window).
- When you click **Import latest SimBrief plan**, or tap it in the EFB
  app, and by itself while **Import new SimBrief plans** in
  **Settings…** is on, as it is by default, with a SimBrief user set up,
  it sends your SimBrief username or pilot ID, from `simbrief-user.txt`,
  to SimBrief (`www.simbrief.com`), with SkyDemonConnect's version as
  the user agent and its name and version as `client=`, e.g.
  `SkyDemonConnect-1.2.0`, as SimBrief asks, gets your latest plan back
  and saves it in SkyDemon's Routes folder as `SimBrief.flightplan`,
  replacing that file, and notes the last 20 files it wrote, each with
  its plan's name, start and end, SID and STAR, how many passengers it
  has and what they and the baggage weigh, in
  `%LOCALAPPDATA%\SkyDemonConnect\simbrief-written.json`. Where the plan
  replaced another route, also one of your own, that file holds the
  positions of up to 100 of the plan's points too, and the names of the
  last four routes before it, with as many positions of each. It also
  notes the plan's airframe, its registration, Internal ID, types and
  empty weight, and whether it is in pounds or kg, with a hash of your
  SimBrief user, in `simbrief-airframes.json` there, for Plan in
  SimBrief. The hash only tells users apart: an Internal ID starts with
  your SimBrief pilot ID, which the file so holds in clear. Any MSFS
  package can ask as the EFB app does: one import runs at a time, the
  tray's or the EFB app's, one is asked for every 5 seconds and 6 an
  hour at most from the EFB app, and its answer, the tray's text, names
  no folder by a path that holds your user name. By itself it asks every
  minute while MSFS runs but you don't fly, every 5 minutes without
  MSFS, and less often after an error: from that SimBrief can tell when
  SkyDemonConnect runs. It notes in `simbrief-seen.json` there when the
  latest plan was made and SimBrief was asked, the same hash, and the
  departure and destination of the last 20 routes you opened SimBrief's
  page with. See
  [Importing from SimBrief](docs/simbrief.md#importing-from-simbrief).
- When you tap **Create SkyDemon aircraft** in the EFB app, it writes a
  new file into `SkyDemonConnect\Aircraft` in Documents, never over one,
  nor when either folder is a link, such as a junction, checked before
  the write, and held open while it writes, so that neither is swapped
  for one meanwhile. With a SimBrief user set up, it sends your SimBrief
  username or pilot ID to SimBrief, as the import does, to fetch your
  latest plan for its aircraft's equipment; the aircraft itself goes
  nowhere. Any MSFS package can ask as the EFB app does: one aircraft is
  made at a time, one every 2 seconds and 30 an hour at most, for 6 of
  which it asks SimBrief. Its answer names the folders relative to
  Documents, e.g. `Documents\SkyDemonConnect\Aircraft`, also in an
  error, and `simbrief-user.txt` by its name, not by a full path, which
  holds your user name. See
  [Create SkyDemon aircraft](docs/efb.md#create-skydemon-aircraft).
- It changes MSFS's `exe.xml` for **Start with MSFS**, keeping backups,
  with `-auto` alone, and the `Run` key of your user in Windows'
  registry for **Start with Windows**, with `-logon` alone, where it
  also clears that Task Manager had turned it off, and installs its
  package in MSFS 2024's Community folder. Its settings, the SimBrief
  user and the openAIP key are in `%LOCALAPPDATA%\SkyDemonConnect`, in
  plain text, which programs running as you can read; the key is never
  in the settings file or the log. The cockpit set-up's switches are
  there too, in `cockpit-setup.txt`, `cockpit-loads.txt`,
  `cockpit-refuel.txt`, `cockpit-next.txt` and `cockpit-bug.txt`, and the cruise
  measured in your flights, by the aircraft's name in the sim, in
  `measured.json`, your own takeoff and landing distances and crosswind
  limit, by SkyDemon's aircraft, in `distances.json`, when the MSFS started that the EFB page's
  window last opened for, in `efb-window.txt`, and whether its pin is on, in
  `efb-window-pin.txt`. So are the paths of routes dated ahead of the PC's
  clock, in `routes-dated-ahead.json`, and what it couldn't tell you before
  it quit, in `notices-kept.json`.
- In a flight, while it sends to this PC, it reads Windows' lists of the
  processes running and of their open UDP ports, every 5 seconds at most,
  for the EFB app to tell that SkyDemon isn't connected. It opens no
  process, and keeps SkyDemon's port and process name alone, in
  `skydemon-port.txt` in the same folder.
- Only with an openAIP API key set up, it asks openAIP for the data of
  the countries the route's points are in, and for the FIS sectors of
  the countries near an airport whose FIS the cockpit set-up asks it
  for, and near the aircraft in flight, for the EFB app. It sends only
  the countries' codes and the key, never a position, see
  [Names from openAIP](docs/names.md#names-from-openaip) and
  [The FIS of an airport](docs/names.md#the-fis-of-an-airport). The
  set-up asks SkyDemonConnect for that FIS by the airport's position and
  code, the EFB app in flight by the aircraft's position and altitude,
  on this PC only; SkyDemonConnect answers that request only from the
  sim's pages, of the `coui://` origin, never a web page's, also not one
  without an origin, e.g. an image's, so that no web page can make it
  ask openAIP with your key. A program on this PC can name that origin
  itself, so the origin keeps no program out: the
  [limits](#the-requests-it-takes) hold for it.
- It names the route's towns from `places.bin.gz` next to the exe, and,
  only for a route with towns, from the lists of the towns' countries,
  which it downloads from GeoNames (`download.geonames.org`), sending
  only each country's code, e.g. `AT.zip`, and SkyDemonConnect's
  version as the user agent, no key, position or route,
  and keeps in `%LOCALAPPDATA%\SkyDemonConnect\geonames`, see
  [Town names from GeoNames](docs/names.md#town-names-from-geonames).
- With the TDS GTNXi installed, it writes the route to
  `%PROGRAMDATA%\TDS\GTNXi\FPL`, and its points' names and positions as
  `user.wpt` to `%PROGRAMDATA%\TDS\GTNXi`, folders other users of the PC
  can read. How it keeps other users from leading those files elsewhere,
  and which files of theirs there it leaves alone, is in
  [The GTN's folders](#the-gtns-folders).
- Run as administrator, or when it can't tell whether it does, it
  changes nothing in a Community folder that is a link, or that other
  users may change or move, see
  [The Community folder](#the-community-folder),
  and loads `SimConnect.dll` only if no other user of the PC may change
  it or its folder, see [The exe's folder](#the-exes-folder).
- Unless **Channel** in **Settings…** is **Off**, it downloads and
  installs its own updates from GitHub, see [Updates](#updates).

### File checks

How SkyDemonConnect keeps other users of the PC from leading its files
elsewhere, e.g. by a link, such as a junction, or from having a copy run
as administrator, e.g. started by MSFS run as administrator, run their
code. What to do about a folder others may change is in
[Run as administrator](docs/reference.md#run-as-administrator).

#### The GTN's folders

SkyDemonConnect writes to `%PROGRAMDATA%\TDS\GTNXi\FPL` and
`%PROGRAMDATA%\TDS\GTNXi` only if, checked before each write, no folder
on the way is a link, such as a junction, which another user could make
in `%PROGRAMDATA%` to lead the files into a folder only you may write
to, and holds the folder open while it writes, see below.

When it runs as administrator, e.g. started by MSFS run as
administrator, or can't tell whether it does, it also checks that no
other user may replace or delete the folders below `%PROGRAMDATA%`, or
what is in them, by their owner or their permissions, e.g. one an
administrator made that lets Users modify it, so that another user
can't swap one for a link that leads the file elsewhere. Adding files
and folders, which every user may in the folders made in
`%PROGRAMDATA%`, isn't counted, but it is enough to make an empty folder
a link: so it also holds the folder open while it writes there, which
refuses one that is a link and keeps it from being swapped meanwhile,
and once its new file is in the folder, which then can't become a link,
checks that it is still none.

Another user may also put a `SKYDEMON.gfp` of their own there first,
which a copy not run as administrator can't replace, and which it
doesn't delete, so that the GTN loads their route: the tray then warns
of it. A `user.wpt` that isn't its own, by its content, or that another
user made, it doesn't replace or delete, and it reads only a regular
file of up to 59,000 bytes there, not a link. A file swapped for another
between that read and the write or delete could still be replaced or
deleted.

#### The Community folder

Run as administrator, or when it can't tell whether it does,
SkyDemonConnect changes nothing in a Community folder, not even what an
install before left there, unless the Community folder is no link, such
as a junction, no other user may replace or delete it, or what is in it,
by its owner or its permissions, and no folder above it is a link or one
others may move, or move what is in it, as `D:\Games` inheriting
"Authenticated Users: Modify" lets them. A folder it can't check, e.g.
on a drive without permissions such as FAT32, counts as one others may
change.

It holds the Community folder open meanwhile, and asks the folders above
it from the drive's root down, on the path as written: it follows a
link you made, whose writes through it are still checked and refused,
and asks who may move where it leads, or what is in it. Below a folder
others may move, or where such a link leads, it doesn't look through a
link at all, which could be theirs, also not to read its token.

It installs or replaces its package only if, checked before each
change, no folder below the Community folder on the way is a link, and
no other user may replace or delete any of them, or what is in them.
Other users of the PC may modify a Community folder they share, e.g. one
directly under `D:\`, which the folders made in it inherit, and could
otherwise lead the install elsewhere: a copy run as administrator then
leaves the package as it is, and says so in a balloon and in its tray
menu: a copy you start yourself updates it, also in a Community folder
that is a link, e.g. to another drive.

Each file is written as a new one, never through a file or link already
there, in a folder held open and checked again once the file is in it,
as is each folder it makes, and the Community folder, once something is
in it, which then can't become a link; it removes a package's manifest
with its folder held, and removes and reads files through the Community
folder only, never through a link out of it, e.g. to a named pipe or a
share, and reads at most 64 KiB of a package's manifest or stamp. A user
who may only add files or folders to one of them could still put a link
there of a name it is about to make, between that check and the change.

#### The exe's folder

Run as administrator, or when it can't tell whether it does,
SkyDemonConnect loads `SimConnect.dll` only if no other user of the PC
may change it or its folder, e.g. by an access inherited from `C:\`.
Should other users be able to change the exe or its folder, or move a
folder above it, or should one on the way be a link, e.g. to put an exe
of their own there for MSFS run as administrator to start, a copy run as
administrator, or one that can't tell, also turns its updates off for
that run, writes its log only to `%LOCALAPPDATA%\SkyDemonConnect`, not
through a link they could put next to the exe, leaves the update
journal there alone, also one that would end it for an install said to
run, and says so; **Start with MSFS** and **Start with Windows** warn
when ticked in such a folder.

### A problem report

**Save a problem report** in the tray menu saves a zip of the logs in
`SkyDemonConnect\Problem reports` in Documents, and copies which version,
Windows, MSFS, options and settings you have. It sends nothing: you attach it to
a report yourself, where anyone can read it. Your openAIP key, your SimBrief
user and the names of your user folders are taken out of all of it, as far as
they stand there as set up now. Your routes, aircraft, SimBrief plans, tablets'
addresses and other folders, e.g. `D:\OneDrive\Your Name`, stay in: look
through it first.

## The route server

SkyDemonConnect serves the route last saved in SkyDemon, with the names
of your user waypoints on it from SkyDemon's `Waypoints` folder, on
`http://127.0.0.1:49080`, on this PC only. It opens VATSIM's flight plan
form, SimBrief's dispatch page or Navigraph Charts in the browser when asked,
the only pages it opens for a request. SkyDemonConnect opens four more: the
help on GitHub, by **Help…**, an update's release there, by the balloon
that tells of it, and [the planner](#the-planners-page) with your route, by
**Open in the planner…**, all only as you click at the tray icon; and
[the EFB page's window](#the-efb-pages-window), from this PC, as you click
there or, with **Open the EFB page when MSFS starts** ticked, off at
first, as MSFS starts. The plan is in the link of VATSIM's form or
SimBrief's page: opening it sends the plan, e.g. the route, the
callsign, the aerodromes, the alternate and the off-block time, with the
type and registration of SkyDemon's aircraft, to the site opened, VATSIM
or SimBrief (Navigraph's). VATSIM's also gets its equipment, speed and
endurance, and its Mode S address where SkyDemon has one; SimBrief's the
passengers, fuel and baggage of the route's weight and balance.
SimBrief's gets no registration that would select another airframe you
saved with it, and, for your airframe saved in SimBrief, its Internal ID
in its place, which holds your SimBrief pilot ID, see
[Planning in SimBrief](docs/simbrief.md#planning-in-simbrief). Navigraph
Charts (`charts.navigraph.com`) gets the route, its altitude and its first
alternate. Nothing
is filed or planned until you do it there, logged in to VATSIM or signed
in to your own SimBrief account. With SkyDemon routes off, it still
listens there, with the same checks, but answers each request of the
plugin and the EFB app only that the routes are off, with whether the
cockpit set-up is on and, to the EFB app, SkyDemonConnect's notices,
still logs the EFB app's own state and the plugins' `notes`, and serves
nothing else but `/weather`, `/efb-page`, `/fis` and `/script-error`,
see below.

### The requests it takes

Besides the one for the route, it takes a GET of `/balance`, of `/fis`,
of `/measured` and of `/script-error`, and POSTs of the others below,
and of `/measured` too. Any MSFS package can send each as the plugins
do, so each does only what the table says, and only so often; your
clicks in the tray menu aren't counted. With SkyDemon routes off, all
but `/weather`, `/efb-page`, `/fis` and `/script-error` are refused.

| Request            | Takes                                               | Does                                              | At most                                             |
| ------------------ | --------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------- |
| `/vatsim`          | the route's number and the save it is of            | opens VATSIM's form                               | 20 an hour                                          |
| `/simbrief`        | the same                                            | opens SimBrief's page                             | 20 an hour                                          |
| `/charts`          | the same                                            | opens Navigraph Charts                            | 20 an hour                                          |
| `/aircraft`        | a body: the sim's values of the aircraft            | writes a new file, and may ask SimBrief           | one at a time, every 2 s, 30 an hour, 6 to SimBrief |
| `/measured`        | a body: the cruise at up to 8 altitudes             | writes `measured.json`, of 50 aircraft at most    | every 2 s, 30 an hour                               |
| `/distances`       | a body: runways, their air, your figures            | tells what is needed; may write `distances.json`  | your figures every second, 120 an hour              |
| `/simbrief-import` | nothing                                             | imports your latest SimBrief plan                 | one at a time, every 5 s, 6 an hour                 |
| `/simbrief-answer` | a question's ID, `replace=1` or `=0`                | replaces your changed plan, or keeps it           | every second, 40 an hour                            |
| `/simbrief-open`   | nothing                                             | opens `SimBrief.flightplan` in SkyDemon           | every 5 s, 20 an hour                               |
| `/cockpit-setup`   | `on=`, `loads=`, `refuel=`, `next=`, `bug=`: 1 or 0 | writes the switch's file, e.g. `cockpit-next.txt` | 60 an hour                                          |
| `/pick-route`      | the route's number and the save it is of            | hands out that route of the newest file           | every second, 60 an hour                            |
| `/ask-plugin`      | `do=load` with the route's ID, `do=setup`           | has the route plugin load the route or set up     | every second, 60 an hour                            |
| `/weather`         | a body: up to 30 METARs, and `notes`                | sends the METARs out with GDL90                   | every 2 s, 60 an hour                               |
| `/efb-page`        | a body: what the EFB app's page shows               | shows it in the page's window                     | while one is open, 4 a second                       |
| `/balance`         | the route's ID, and two elevations                  | tells the route's balance, as planned             | as often as asked                                   |
| `/fis`             | a position, and an ICAO code or altitude            | asks openAIP for the sectors there, with your key | 60 new positions an hour, 300 asked again           |
| `/script-error`    | which script didn't start, and why                  | writes a line of the log                          | 100 an hour of each script, as it changes           |

A body, which only `/aircraft`, `/measured`, `/distances`, `/weather` and
`/efb-page` have, is of at most 32 KiB, that of `/efb-page` 1 MiB, and must
come within 5 seconds.

- `/aircraft`: each number is checked to be finite and within bounds, the
  counts of tanks and seats too, and the names are cleaned for the file
  and its name, and cut where too long.
- `/measured`: each number is checked to be within bounds and the
  aircraft's name cleaned. It also writes a line of the log. A GET with an
  aircraft's name as `title=` answers what `measured.json` has of it, as
  often as asked: it only reads, logs nothing and, like `/fis`, answers no
  web page.
- `/distances` answers how much of each runway sent, of up to 3 airfields
  and 80 runway ends each, the aircraft of a route served needs, by the
  weight, wind and temperature sent, each checked to be within bounds. Only
  with figures of your own for the takeoff and the landing, whole metres
  within bounds, or the most crosswind you want, 0 to 99 kt, does it write:
  they take the place of those kept for that aircraft in `distances.json`,
  of 200 aircraft at most, and the distances of the handbook's from then on.
  A package could so change them, and when the EFB app warns of a crosswind:
  what counts
  stands on the EFB app's page, and each change in the log.
- `/simbrief-import` does what the tray's **Import latest SimBrief plan**
  does, and nothing else. Where you changed the plan it imported before,
  it answers a question instead, with a random ID.
- `/simbrief-answer` takes only that ID, of 64 bytes at most, within 2
  minutes, of the question asked last, and once. Replacing saves the plan
  the question named, as an import does, your changed route kept first as
  `SimBrief (your changes).flightplan`; any other ID replaces nothing.
- `/simbrief-open` opens only `SimBrief.flightplan` in SkyDemon's Routes
  folder, not in flight, and only where Windows opens `.flightplan` files
  with a program whose path names SkyDemon.
- `/cockpit-setup` turns the
  [cockpit set-up](docs/cockpit-setup.md#the-switch), or the fuel and
  payload in it, the fuel at stops, the next frequency or the heading bug,
  on or off, and writes the file only as that changes; its answers name no
  folder by a full path.
- `/pick-route` picks
  [which route of the newest file](docs/routes.md#routes-with-several-landings)
  is handed out.
- `/ask-plugin`: the plugin gets it once, with its next request within a
  minute, and still asks you before it replaces another tool's flight
  plan. It is refused while no route plugin asks for routes.
- `/weather` is taken only while GDL90 is on with a target, and only for
  the flight the sim runs. Each METAR must look like one, in printable
  ASCII of a bounded length; SkyDemon would show one a package made up.
  `notes`, how the EFB app's lookups went, up to 1000 bytes of printable
  ASCII, are only logged, as they change.
- `/efb-page` is taken only as
  [the EFB page's window](#the-efb-pages-window) says, and answered with
  the taps in the window, if any.
- `/balance` answers where the aircraft of the route served, or of one of
  the last 8 asked for, is in its envelope with the people, the baggage
  and the fuel planned. It only reads: nothing is kept or logged. Like
  `/fis`, it answers no web page, also not one that sends no origin.
- `/fis` answers the flight information service there from openAIP's data,
  never the key. One found is answered again for 10 minutes without
  asking. The limits are there as each other position could add a line to
  the log.

The plugins' requests for the route also tell texts. SkyDemonConnect
cleans each of control and format characters, e.g. one that turns the
text around, cuts it at the size below, and logs it as it changes, at
most 100 times an hour of each kind. Any MSFS package could send such a
text in a plugin's place, and so write it into the log:

| Text                                                         | Size, at most |
| ------------------------------------------------------------ | ------------- |
| what the route plugin's cockpit set-up did, and what it does | 4.5 KiB each  |
| what became of the route: a known state with a text          | 600 bytes     |
| why the route plugin failed to load a route, named by its ID | 200 bytes     |
| which route has too many points for the avionics, by its ID  | no text       |
| what the EFB app's own set-up did                            | 4.5 KiB       |
| `notes`: how a set-up set the cockpit, and a script's errors | 4.5 KiB       |
| `freqs`: the departure's frequencies as a set-up read them   | 3 KiB         |
| `plan`: the avionics' flight plan where you changed it       | 3 KiB         |
| `procedures`: the SID, STAR and approach loaded, with limits | 900 bytes     |
| `bugSet`: what the route plugin last set the heading bug to  | 512 bytes     |
| the EFB app's pilot-log leg                                  | 1 KiB         |
| the GPS's last and next waypoints                            | 64 bytes each |
| the number of the EFB app's flight                           | 1 to 100000   |

The first two, `plan`, `procedures` and `bugSet` also go to the EFB app,
whose page shows them as text, never as markup; the others are only logged.
`plan`, `procedures` and `bugSet` aren't logged. `plan`, points with their
positions, and `procedures` are dropped, not cut, where they are longer or
need cleaning. `notes` are logged line by
line, whether changed or not, up to 100 lines an hour of each plugin,
and 30 errors, each of 600 bytes at most. Past those, the log says once
that they stop. An error is logged without the token below, the user name
in a folder's path and what follows the `?` of a URL.

The text of `/script-error`, which only a page of the sim's may send, is
logged as an error is. It never counts as avionics that ask for routes.

### Who can ask

The route plugin of your G1000, G3000 and G3X Touch and the EFB app take
routes, fuel and payload only from SkyDemonConnect: it installs its
package with a random token, kept in the package's
`skydemon-connect.json`, with a copy in its own folder in
`%LOCALAPPDATA%`, and the same from then on, and each of its answers
carries an HMAC-SHA256, made with the token, of the request, with a
random number it carries, and of the answer itself: its status, the
headers the plugins read and its body. See
[Loading and sending](docs/rules.md#loading-and-sending).

- **A web page** in a browser can't read the route, open the forms,
  import a plan or open it, hand over METARs, have openAIP asked, pick a
  route, have the avionics load the route or set up the cockpit, or turn
  the cockpit set-up or any of its switches on or off: a page can make
  the browser ask for the route, but the browser keeps the answer from it,
  and a page's request to do any of the others is refused. Only requests
  as the sim's pages send them get a proof: not one without their origin,
  nor one SkyDemonConnect refuses, e.g. a web page's or one to another
  host name.
- **Another program on this PC**, and any MSFS package, can read the
  route and ask SkyDemonConnect to open VATSIM's form, SimBrief's
  dispatch page or Navigraph Charts, to make an aircraft in `SkyDemonConnect\Aircraft`, to
  hand over a cruise it didn't measure, for the next one made, to hand
  over METARs of its own, which GDL90 sends out over the network, to have
  openAIP asked with your key for the FIS at a position, though the
  answer never holds the key, to import your latest SimBrief plan into
  SkyDemon's Routes folder and open it in SkyDemon, to turn the cockpit
  set-up or any of its switches on or off, to hand out another route of
  the newest file, or to have the route plugin load the newest route,
  over any flight plan but another tool's without asking, or set up the
  cockpit anew; right after SkyDemonConnect starts, before a flight runs,
  in flight, or on the ground at that route's start or end, it can also
  pick, by the route's ID, which route of a file of several is handed
  out, as the route plugin does after a restart; it can ask for an import
  and answer its question, so that SimBrief's plan replaces your changed
  route, which is kept as a copy first, see
  [Importing from SimBrief](docs/simbrief.md#importing-from-simbrief).
  It can also read SkyDemonConnect's notices for the EFB app, whose
  texts name no folder of yours by a full path, and tell it that the EFB
  app showed them, by their IDs, so that the EFB app doesn't: a number
  beyond the notices' is ignored, and the log says which were.
  Programs running as you can also read the token, in the package and in
  the copy, and the proof holds only while it stays secret.
  - One that listens on `127.0.0.1:49080` in SkyDemonConnect's place,
    e.g. while it doesn't run or before it starts, can't hand the
    plugins routes of its own: the MFD and the EFB app say that another
    program answers.
  - Any program may send SkyDemonConnect the same request, with the same
    random number, but the proof proves only SkyDemonConnect's answer to
    it, which such a program could at most hand on as it is. The random
    numbers come from the sim's browser engine, from `Math.random` where
    it offers nothing better, which a program that watched many of them
    could foresee: it could then ask SkyDemonConnect for its answers to
    them beforehand and hand them on later, e.g. once it is closed, which
    gives the plugins a route SkyDemonConnect served then, not one of its
    own.
  - The plugins read an answer only with a proof and the length of its
    body, at most 256 KiB, which SkyDemonConnect never exceeds, and stop
    reading past it where the sim's browser engine streams the body, so
    that another program's long answer can't hold up the sim; where it
    doesn't, they rely on the length told.
  - While SkyDemonConnect runs, Windows keeps other users' programs from
    listening there too; a program running as you can still share the
    port, by asking for it with `SO_REUSEADDR`, and take some of the
    requests, as it could read the token anyway. One that listens there
    first, or a port Windows keeps, keeps SkyDemonConnect from serving
    the routes, which its log and a balloon at the tray icon say after 45
    seconds of trying again, and its tray menu while it lasts; it takes
    the port once free.
- **Another Windows user**, or their copy of SkyDemonConnect, listening
  on `127.0.0.1:49080` is another program as above. They can read the
  token too where MSFS keeps its packages outside your user folder, e.g.
  on another drive, as `UserCfg.opt` tells. The token stays the guard
  against them. Besides, SkyDemonConnect checks each connection as it
  reads its request, and closes it, logged, where Windows' list of
  processes says its process runs in another Windows session, e.g.
  switched to or over Remote Desktop, and also where its process can't be
  told: the connection is gone, e.g. closed right after the request was
  sent, Windows names its own idle or System process for it, or the list
  doesn't hold the process, e.g. as it ended and left the socket to
  another: such a connection can't be tied to a session. It serves the
  connection, logged, only where Windows' lookups themselves fail, or
  where it can't tell its own session, which it logs as it starts. That
  stops use from another session, e.g. its plugins asking for the route,
  but not a user who sets out to get past it, e.g. by a program run in
  your session, or by one given the process ID of a process of your
  session that ended within the quarter of a second the list is kept.
  Not refused either is another user's program in the same session,
  e.g. one run with `runas`, nor one of yours run as administrator, e.g.
  MSFS. The log has at most 8 such lines a minute; the rest are
  counted, and told in one line after.
- **The network** can't reach it: it listens on `127.0.0.1` only.

A SkyDemonConnect from before the token, which proves nothing, or from
before the proof was of the answer, is taken for another program too
while a newer one's package is installed, e.g. after going back to an
older version, or with two versions sharing the packages folder: its
routes aren't taken until it is updated, or the plugin's folder deleted
while MSFS and SkyDemonConnect are closed. A plugin MSFS loaded before
an update that changed the proof refuses the updated SkyDemonConnect's
answers the same way, until MSFS restarts with the new plugin. A token
that can't be read in the package at the start, e.g. while a virus
scanner holds the file, is taken from the copy; without one, it is
replaced by a new one, which the plugin MSFS runs then refuses until
MSFS restarts: the log and a balloon say so too. A package of that name
SkyDemonConnect didn't install, e.g. a linked one, checks nothing.

## The EFB page's window

[A window of the browser](docs/efb.md#a-window-in-the-pcs-browser) shows
the EFB app's page, with its buttons. SkyDemonConnect serves it on a port
of its own, `http://localhost:49081/`, on `127.0.0.1` and `::1` only, from
its start on, and only the page's own files, the EFB app's script among
them, without the token, and what the page shows, e.g. the route, the
aircraft's fuel and payload and where it flies. It takes two things: a tap
on one of the page's buttons, with which it does nothing itself but hand
it to the EFB app in MSFS, and a click on the window's pin.

- **What it shows** comes from the EFB app in MSFS, as values, not as
  HTML. While a window is open, and only then, the app posts them to
  `/efb-page` of [the route server](#the-route-server), under that one's
  checks. Each post is proven, by an HMAC-SHA256 made with the token, of
  the window open, a random name anew for each, of the app, of a number
  that only rises and of the SHA-256 of what it shows: another program, or
  an MSFS package that doesn't read the token, can hand nothing over, nor
  change a post on its way, nor send one seen before once more. What isn't
  proven is refused before its body is read, and a body that isn't the
  one proven after.
- **What a tap may do** is a fixed list of 19 names, those of the page's
  buttons, e.g. to send the route, set up the cockpit, tune a frequency the
  page shows or import the SimBrief plan: never a value to set, a file, an
  address or a command. The app does each as a tap on its own page, with
  the same checks, and what it asks of the route server for it is under
  that one's limits as ever. A tap names what the page showed: the app,
  the flight, the route and what else its button depends on. Where any of
  it is another by then, or the page has no such button, the app does
  nothing.
- **How it gets there**: `POST /tap`, JSON of at most 4 KiB with nothing
  unknown in it, 4 at a time and a second at most, of all windows
  together, each with a random ID, by which it counts once. It goes with
  the answer to the next post of the app that showed the page, and to no
  other, e.g. of a second tablet; that answer is proven by the token, as
  all the app acts on, so that no other program can send it a tap this
  way. One the app doesn't fetch within 5 seconds is dropped, never done
  later. Each is a line of the log.
- **The pin** keeps the window on top of the others: `POST /pin`, JSON that
  says on or off and nothing else, under the checks of a tap. Which window
  that is, SkyDemonConnect finds itself: those of Chrome, Edge, Brave,
  Vivaldi or Opera titled `SkyDemonConnect` and no more, as the page's is
  without tabs, not one with tabs, whose title goes on. It changes only
  whether they stay on top, not their place or size, nor which window gets
  the keyboard, and notes on or off in `efb-window-pin.txt`, for the next
  one. Each click is a line of the log.
- **A web page** gets nothing and can't tap: each request must name the
  host `localhost:49081`, so that no other name that leads to this PC
  counts, and come from the page itself, as the headers `Origin` and
  `Sec-Fetch-Site` tell. All but a tap and a click on the pin must be a GET
  without a body, and those two must name the page's `Origin` exactly and
  be `application/json`. They and what the page shows need a header of
  their own too, which no other page can send. No answer allows another
  page to read it (no CORS), nor to show it in a frame, nor may another
  page open it, e.g. in a small window or by a link: only you do, from the
  tray, by a bookmark or by typing its address. So none can place its
  buttons under your click. The page may load only its own files and
  connect only there, by its Content-Security-Policy. It answers 20
  requests a second at most, for what it shows and the pin together.
- **Another program on this PC** can open the page as your browser does,
  read what it shows, as it can the route, and tap on it. It could do more
  to the sim without, by SimConnect, and to the window, as any program can.
  Another Windows user's is refused by its session, as at the route
  server.
- **The network** can't reach it.
- **Opened by itself**: with **Open the EFB page when MSFS starts**
  ticked, off at first, SkyDemonConnect opens the window once in each run
  of MSFS, at `http://localhost:49081/?with=msfs`, and notes when that
  MSFS started in `efb-window.txt`. Such a page closes its own window as
  the answer to its next request, after MSFS closed, says so:
  SkyDemonConnect ends no browser, and closes no window you opened.
- **The browser's profile** for the window is in
  `%LOCALAPPDATA%\SkyDemonConnect\EFB window`, apart from your own, with
  neither its extensions nor its passwords, and is started without
  extensions, sync and the browser's own background downloads. Where the
  page opens in your usual browser instead, e.g. Firefox or by a bookmark,
  an extension you allowed on all sites can read it and tap on it, as on
  any page. Run as administrator, SkyDemonConnect has Windows' Explorer
  open the page in the usual browser, without those rights. Where the desktop is another user's than
  SkyDemonConnect's, e.g. as MSFS was run with another account's password,
  or that can't be told, it opens it itself: a browser that starts then
  has its rights, as with every page SkyDemonConnect opens. To avoid that,
  type the address into your own browser instead.
- **The way to the planner**: an address of `/to/` there, with a random name,
  new for each click on **Open in the planner…**, leads the browser on to
  [the planner's page](#the-planners-page) with the route behind its `#`, for
  two minutes or until the next click: Windows hands no browser an address as
  long as that. It is refused to other sites' pages as the page is, and no
  other program can guess it.
- **The port in use** by another program: the tray says so and opens
  nothing, and the rest of SkyDemonConnect goes on.
- **While SkyDemonConnect doesn't run**, another program on this PC, also
  another Windows user's, can take the port. The browser can't tell: a
  window still open, or the bookmark, may then show that program's page
  at the same address. SkyDemonConnect's page never asks you to type
  anything, nor to download or install anything: close one that does.

## Updates

Unless **Channel** in **Settings…** is **Off**, SkyDemonConnect updates
itself, see [Updates](docs/reference.md#updates). As it starts and
every six hours it asks GitHub's API (`api.github.com`) for this
repository's latest release, or, on the Unstable channel, for its
releases, to find the newest build of main, without a token, sending
only `SkyDemonConnect/<version>` as its user agent. It downloads the
zip, `SHA256SUMS` and `SHA256SUMS.sig` of that release from
`github.com`.

It installs the zip only if all of this holds:

- `SHA256SUMS.sig` is an Ed25519 signature of the exact bytes of
  `SHA256SUMS`, checked before anything in it is read, against the
  public keys built into the app: on the Releases channel the stable key
  and its next, which is to replace it, on the Unstable channel those or
  the unstable key. A release without the signature isn't installed until
  it has one; one whose signature doesn't match isn't installed, and the
  app says so once.
- Its SHA-256 is the one the signed `SHA256SUMS` gives, and GitHub's own
  digest of the asset, where GitHub gives one.
- It holds `SkyDemonConnect.exe` and `SimConnect.dll`, and only names
  Windows extracts where they say, inside the folder.
- Its version is newer.

A download kept for the next start, as it wasn't installed yet, is used
only once a check finds the same zip with a `SHA256SUMS` of the same
bytes, whose signature that check verifies, and is checked so anew;
anything else the check finds removes it. The update replaces only the
files the zip holds, in the exe's folder, and removes only files of the
version before that the update before noted in its journal and the new
zip lacks; it keeps the old ones until the new version runs, and puts
them back if it doesn't. Right before the swap, each file extracted is
read again and must still have the SHA-256 it was extracted with, of the
zip checked; otherwise nothing is swapped, and that version waits as one
whose files couldn't be swapped in. The staging folder next to
the exe is held open while files are extracted into it, moved out of it
or deleted in it, so that it can't be swapped for a link, such as a
junction, meanwhile; one that is a link is removed, the link only. No
file of the update, nor one its journal names, is moved or deleted
through a folder in the exe's that is a link.

- **The network**: everything goes over HTTPS, following redirects only
  to GitHub's own download hosts, and only of the size GitHub gives and a
  bound. A changed zip doesn't match the signed `SHA256SUMS`, and a
  changed `SHA256SUMS` doesn't match its signature.
- **Write access to the repository's releases** alone, e.g. a leaked
  token, can't ship an update. The private keys are secrets of two
  GitHub environments: the stable one's only `v*` tags may use, the
  unstable one's only `main`; each signs in a job of its own that gets
  only `SHA256SUMS`. So an update takes a workflow run that the
  environments let use the key, from a `v*` tag, which only admins may
  push, or from `main`. The next stable key's private half isn't in
  GitHub: the maintainer keeps it offline, to sign with should the
  stable key leak or be lost. A build of main signed with the unstable
  key is never installed on the Releases channel. Such access can keep
  users on an older signed release, though, by marking it the latest or
  deleting the newer ones: the Releases channel takes the release GitHub
  calls the latest, and installs it only if it is newer, so that nobody
  is moved back to an older version.
- **What it doesn't check**: the exe itself has no Authenticode
  signature, so the update doesn't check one with Windows'
  `WinVerifyTrust`. The build provenance that
  [Checking the download](docs/install.md#checking-the-download) checks
  by hand isn't checked by the update. Builds of main on the Unstable
  channel are built by the same CI from every change merged into `main`,
  without a review of a release.

How to check that a download is the one this repository built is in
[Checking the download](docs/install.md#checking-the-download).

## The planner's page

[The planner in the browser](docs/web.md) is a static page on GitHub
Pages, `https://saschagrunert.de/skydemon-connect/`, with no server of
its own. It doesn't ask SkyDemonConnect on your PC for anything. The two meet
in two places, each only as you click: **Open in the planner…** in the tray
menu opens the page with your route in its address, and **To the sim** on the
page writes a route into SkyDemon's Routes folder, where SkyDemonConnect finds
it as any other.

- **What may be sent**, and to whom: see
  [What the planner sends](#what-the-planner-sends).
- **What a link can open.** Anybody can make an address of the page with files
  behind `#open=`, as [a shortcut](docs/web.md#from-the-share-sheet) or [a
  flight sent](docs/web.md#send-it-as-a-link) does. A browser doesn't send
  that part, but may keep it in its history. The page opens them, but asks
  first where something else is open. Until you tap **Keep** they and all you
  do in that tab stay in its sessionStorage: the page changes nothing it keeps
  for you, but for what you forget there. Before, it says which of your
  flights, aircraft and names of waypoints **Keep** replaces.
- **What Open in the planner hands over.** The tray's item makes such a link
  of the route in use, with its trip, its aircraft and the names of its
  waypoints, and opens it in your browser, which doesn't send that part
  to GitHub. In that tab, too, nothing is kept until you tap **Keep**.
- **SkyDemon's Routes folder.** Chrome, Edge and their like on a PC let the page
  into one folder, which you pick in the browser's own dialog, as you click **To
  the sim** or **List SkyDemon's Routes folder**. The browser asks you whether
  the page may change files there, and asks again on another day, unless you
  allowed it for good. The page reads the routes in it, for the start page, and
  sends none of them. It writes only as you click **To the sim**, one
  `.flightplan`, never over one of yours with another content: only over a file
  it wrote there itself, which nobody saved since. It takes a folder only where
  that is called `Routes` or has a `.flightplan` in it. Which folder it is, it
  keeps in this browser until you click **Forget** there or **Forget
  everything**, also from the tab of a link, which can't pick one itself.
- **What a link you send holds.** **Send or file** makes such a link of a
  flight, or of all flights of its trip: each route whole, so with the names
  and weights of the people in it, and the aircraft with its registration, and
  the names of its waypoints. The page lists the people, their weights and the registration
  before you send it. The link isn't encrypted and has no end: whoever gets it,
  and each service it is sent by, can read the flights. The page itself uploads
  nothing of it. The link of the route alone, `#route=`, has its points and
  altitudes as text and nothing else of the flight: opened, it only fills in the
  field for a typed route.
- **What a backup holds.** **Back up** saves a zip of the aircraft kept, with the
  names and weights they have, and of what you entered, unencrypted, where you
  put it. It has no flight, no SimBrief user and no sign-in. Of one restored the
  page reads the aircraft and the figures it knows, up to 16 MB in all, and
  nothing else.
- **What may run in it.** The page's policy (Content-Security-Policy) lets it
  run only script files of its own site, its service worker among them, none
  written into the page, and load from nowhere but that site,
  `www.simbrief.com`, `api.open-meteo.com`, `metars.eu`, `dynam.easyvfr.stream`,
  `auth.easyvfr.app` and, for the GAFOR, `raw.githubusercontent.com`, and
  pictures, for the chart, from `nwy-tiles-api.prod.newaydata.com`, and for the
  rain radar and the map of destinations from `maps.dwd.de`. Of a forecast only
  numbers are read, up to a size; why Open-Meteo refused one is shown as plain
  text, 200 letters of it at most; of a METAR or TAF only its text, printable
  ASCII up to 400 and 1,600 characters, is read, group by group, and shown as
  plain text; a NOTAM is shown as plain text, with links to `notambriefing.com`
  alone; of the GAFOR only numbers, classes and a word or two of weather are
  read, and shown as plain text. No redirect is followed but SimBrief's and
  those of the pictures, which the policy keeps to the addresses above. So text
  in a file, e.g. a route's name, that got into the page as markup could neither
  run a script nor load anything from elsewhere. A browser that knows Trusted
  Types is told more: to take no text for markup at all, and none for the
  address of a script but the service worker's, by the page's one rule for it.
  The page uses no code of others but Go's.
- **What it keeps**, and where: see
  [What the planner keeps](#what-the-planner-keeps).
- **What a policy in the page can't do.** GitHub Pages lets a page send
  no headers of its own, so the page can't keep another site from showing
  it in a frame. The most a click led there could do is what a tap does:
  it can't send a file or read one.
- **How it is published.** By `pages.yml`, from `main` alone, built and
  tested with read-only rights: only the job that hands the finished files
  to GitHub Pages may write there. One step of it alone gets the API key that
  openAIP's data is fetched with: the key is neither in the page nor in the
  repository. Each of the page's files but
  `index.html`, `sw.js`, the manifest and the pictures is in a folder
  named by the hash of them all, so that no two versions mix. The folder
  of the version
  before stays online for pages still open. It is taken from the page as
  published, not built again, and only if all its files have the hashes
  the folder is named by.

### What the planner sends

A file you open is read in the browser, by Go code built as WebAssembly, and not
uploaded. This is what goes out, by who gets it. Each of them sees your IP
address. SimBrief, Open-Meteo, metars.eu, EasyVFR, open flightmaps and GitHub's
`raw.githubusercontent.com` also see the site that asks,
`https://saschagrunert.de`, but none the page's address.

Only as you tap:

- **SimBrief** (`www.simbrief.com`), with **Import latest SimBrief plan**: your
  SimBrief username or pilot ID, and SkyDemonConnect's name and version as
  `client=`, for your latest plan.
- **SimBrief's page**, which **Plan in SimBrief** opens with the flight in its
  address: the route, its altitude and times, the callsign, the aircraft, the
  people, baggage and fuel, and the registration or your SimBrief airframe's
  Internal ID, which holds your pilot ID.
- **VATSIM's form** (`my.vatsim.net`), which **File on VATSIM** opens with the
  flight in its address: the route, its altitude, its times and its endurance,
  the callsign, and the aircraft with its equipment and, where SkyDemon has it,
  its Mode S address, but not who is aboard.
- **Navigraph Charts**, its app or its page (`charts.navigraph.com`), which
  **Open in Navigraph Charts** opens with the route, its altitude and its first
  alternate in its address.
- **DFS's AIP**, of which **AIP** opens an airfield's page: DFS sees which one.
- **Open-Meteo** (`api.open-meteo.com`), with **Find destinations**: the airfield
  you leave from and up to 39 in reach, to a tenth of a degree, places on the ways
  there, on a grid of a degree or more, and the hours.
- **the Deutscher Wetterdienst** (`maps.dwd.de`), once that found some: the area of
  their map, for the ground of it. So it can tell about where you leave
  from, and nothing else.

With each flight you open:

- **open flightmaps** (`nwy-tiles-api.prod.newaydata.com`), for the map of the
  routes: it gives the pictures of the chart's squares that the map has, or that
  you look at on the large one, some 6 to 200 km wide. So it can tell about where
  the flight goes, and gets nothing else.

As you open the large map, until you switch it off there:

- **the Deutscher Wetterdienst** (`maps.dwd.de`), for **Rain**, of a flight that
  leaves within 2 hours or is on its way, in or near Germany: each picture of the
  radar is of all of that map, so it can tell about where the flight goes, and
  nothing else.
- **GitHub** (`raw.githubusercontent.com`), for **GAFOR**, of a flight in or near
  Germany, Austria or Switzerland: one file, the same for everyone, which tells
  nothing of the flight.

With a forecast, from the first you add:

- **Open-Meteo** (`api.open-meteo.com`), for the wind, the clouds, showers, the
  height of 0 °C, and the air and the rain at the ground. It gets places on a grid
  of half a degree, up to 20 NM off, near your routes, their airfields and
  alternates, the altitudes and the hours, and then the airfields and alternates
  themselves, to a tenth of a degree, up to 4 NM off, for the same hours: **it
  can tell from that which airfields they are**. It gets nothing else of the
  flights, and may keep such requests in its logs for 90 days.
- **metars.eu**, for the METAR of a flight that takes off within 3 hours, and the
  TAF within 30. It gets the ICAO codes of its airfields and alternates, where
  one has none those of the next airports within 30 NM, three for each at most,
  and that of one station for each of the up to three airfields the page suggests
  as alternates. Within those 3 hours it gets those of airports within 20 NM of
  the route, too, 20 at most, so **it can tell about where the flight goes**. It
  gets nothing else. It says that it keeps such requests in its logs, with the
  browser and the time.

Once you sign in for NOTAMs, until you sign out:

- **EasyVFR** (`dynam.easyvfr.stream`), for the NOTAMs along the route and, with
  EasyVFR Live, its restricted and danger areas: the route's points and the
  alternate, to some 10 m, and the day of the flight, **by your account**. It
  gets nothing else of the flight.

Always:

- **GitHub** serves the page, and sees the requests for its files, as for any
  site. Those of the ground tell in which part of the world, 20° by 20°, a flight
  is, and after an update those of flights before, where the ground changed.

What a link brings or holds stands behind the `#` of its address, which a browser
sends to nobody.

#### When it asks by itself

- **Open-Meteo**: before the first tap on **Add forecast**, **Get this
  forecast**, **Get the newest** or **Try again** on a device nothing asks it,
  but for **Find destinations** at each tap.
  From the first forecast that came of one on, but for one in the example, the
  page asks by itself for the flight shown and the others of its trip: where it
  has none for their routes and departures, or for another departure you pick, and
  where the one it has is 6 hours old as you come back, go on or leave the page
  in front. It begins none while it is hidden, nor for the example or a flight
  you put back to still air.
- **Again**: what failed it asks for after 6 hours at the earliest, but for want
  of a connection or as the page was left or reloaded meanwhile. Each open page
  asks for about half of what Open-Meteo gives away in a minute and an hour at
  most.
- **Off**: **Always add the forecast**, in the sheet of the forecast, turns that
  off, as do **Turn off** on the Aircraft page and **Forget everything**.
- **metars.eu** it asks only for the flight shown: by itself wherever it asks
  Open-Meteo by itself, else in the 10 minutes after a forecast that came by a
  tap, or after a tap on **Try again**. It asks again for a METAR after 10
  minutes, for a TAF after 30 and for one that a station lacks after 60, and for
  nothing in the 10 minutes after a request that failed, unless the page is
  loaded anew or you tap **Try again**.
- **EasyVFR** it asks at a tap and, signed in, by itself for the flight shown:
  for the same route and day once in 6 hours at most, but again for want of a
  connection or once EasyVFR takes more, never while it is hidden nor for the
  example.

#### The sign-in for NOTAMs

As you tap **Get NOTAMs** the first time, the page leads to EasyVFR's
(`auth.easyvfr.app`), where you sign in: the page never sees your password. What
you come back with it turns into an access, by OAuth 2.1 with PKCE and a state
that only the tab you left from knows; an answer without that state is dropped.

The access reads NOTAMs and airspace, and nothing of your account. It lasts up to
an hour, and what renews it until you sign out or EasyVFR ends it. Both are sent
to EasyVFR alone. Before the sign-in the page asks it for nothing. **Sign out of
EasyVFR** and **Forget everything** delete both here, and ask EasyVFR to end them.

Signed in, a flight of a link (`#open=`) counts as any you open: the page asks
EasyVFR for its NOTAMs by your account without a tap, on purpose. So whoever has
you open such a link has you ask for their route, and sees nothing of the answer.

### What the planner keeps

All of it unencrypted, in the browser. A browser keeps it per site, not per
folder: the other pages on `saschagrunert.de`, the repository owner's, could read
it.

- **In its cache**, for a service worker, `sw.js`, to start the page without a
  connection: the page's own files, only those GitHub Pages served it, none of
  yours and no answer of another site. These are some 13 MB, and the ground, the
  airspace and the places that your routes asked for. It takes the page published
  by now wherever that comes within 3 seconds, and keeps it in place of the one
  before.
- **In its IndexedDB**:
  - your last five flights, up to 20 MB, each with its files whole, so with the
    names and weights of the people in them, or, in a SimBrief plan, your name
    and pilot ID, and with what you picked and the figures you saw last, until
    you forget it, or newer ones take its place;
  - the aircraft you opened;
  - which folder SkyDemon's routes are in, see above.
- **In its localStorage**:
  - how many those flights are;
  - by the aircraft's name and registration, the power you picked last, the most
    crosswind, the distances and the hourly rates you entered;
  - the runways you entered, by the airfield's code, and the fuel prices, by the
    kind of fuel, with the currency;
  - the lowest ceiling and the least visibility you entered as your weather
    minima;
  - the names and positions of the waypoints in the files and SimBrief plans you
    opened;
  - which files the page wrote into SkyDemon's folder;
  - whether each flight gets its forecast by itself, and whether you switched off
    the rain or the GAFOR on the large map;
  - your SimBrief user, while **Remember it on this device** is ticked, as it is
    at first;
  - your sign-in with EasyVFR until you sign out, also from the tab of a link, as
    you signed in there yourself, but no NOTAM.
- **In its sessionStorage**, until the tab is closed: your SimBrief user, what is
  open, the last twelve forecasts of Open-Meteo's, with those places, and the last
  64 METARs and TAFs.

Of a tab that opened a link it keeps nothing of yours before you tap **Keep**.

Once you enter something the page asks the browser to keep its data, and Firefox
passes that question on to you. Safari clears all of it after a week without a
visit, any browser as you clear its data for the site.
