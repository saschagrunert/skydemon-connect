# SkyDemon routes

What happens to the route you last saved in SkyDemon on this PC: how
SkyDemonConnect finds it, when it reaches the avionics and the EFB app,
which route of a plan with several landings it hands out, its altitudes,
and how the plugin is updated or the routes turned off. The avionics,
the EFB app, SimBrief, VATSIM and MSFS's World Map have pages of their
own, see [Where to find the rest](#where-to-find-the-rest). How its
points get names is in [Names of the route's points](names.md). See also
the [README](../README.md), the [reference](reference.md) and
[Development](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/development.md).

- [Where to find the rest](#where-to-find-the-rest): the avionics, the
  EFB app, SimBrief, VATSIM and MSFS's World Map
- [How the route gets there](#how-the-route-gets-there):
  [at the route's start](#at-the-routes-start) and
  [saved before the flight](#saved-before-the-flight)
- [Routes with several landings](#routes-with-several-landings)
- [Altitudes](#altitudes)
- [Plugin updates and turning routes off](#plugin-updates-and-turning-routes-off)

## Where to find the rest

- [The route in the avionics](avionics.md):
  [the G1000](avionics.md#the-g1000),
  [the G3000](avionics.md#the-g3000),
  [the G3X Touch](avionics.md#the-g3x-touch),
  [the TDS GTNXi](avionics.md#the-tds-gtnxi) and
  [other avionics](avionics.md#other-avionics), through the EFB app
- [The EFB app](efb.md): its [pilot log](efb.md#the-pilot-log),
  [fuel and payload](efb.md#fuel-and-payload) and
  [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft), and the check
  [before takeoff](efb.md#before-takeoff)
- [The cockpit set-up](cockpit-setup.md) at the route's start, with
  [what it sets](cockpit-setup.md#what-it-sets) and the
  [arrival presets](cockpit-setup.md#arrival-presets)
- [SimBrief](simbrief.md):
  [importing from SimBrief](simbrief.md#importing-from-simbrief),
  [checking it is the right plan](simbrief.md#checking-it-is-the-right-plan),
  [what SkyDemonConnect read of the plan](simbrief.md#what-skydemonconnect-read-of-the-plan)
  and [planning in SimBrief](simbrief.md#planning-in-simbrief)
- [Flight plans for VATSIM and MSFS](flight-plans.md):
  [filing on VATSIM](flight-plans.md#filing-on-vatsim) and
  [flight plans for MSFS](flight-plans.md#flight-plans-for-msfs)
- [Names of the route's points](names.md), with
  [how points are matched and named](names.md#how-points-are-matched-and-named)
- [Troubleshooting](troubleshooting.md):
  [what the MFD and the EFB app say](troubleshooting.md#what-the-mfd-and-the-efb-app-say)

## How the route gets there

With the [G1000](avionics.md#the-g1000) (the
[G3000](avionics.md#the-g3000) and the
[G3X Touch](avionics.md#the-g3x-touch) alike):

1. Save the route in SkyDemon on this PC.
2. Start the flight in MSFS. [At the route's start](#at-the-routes-start)
   the G1000 loads the route by itself, unless another flight plan is
   loaded: then the MFD asks.
3. Elsewhere and in flight, the MFD asks about a route saved during the
   flight: **LOAD** it, or **KEEP** the flight plan. One
   [saved before the flight](#saved-before-the-flight) isn't offered
   there: save it again.

The tray menu names the route handed out, e.g.
`Route: EDDP-EDAC (route 2 of 3)`, see
[Tray menu](reference.md#tray-menu).

The [TDS GTNXi](avionics.md#the-tds-gtnxi) gets the route as a flight plan file, and
its points' names as user waypoints, which you import on the GTN. The
[EFB app](efb.md#the-efb-app) shows it as a pilot log in every aircraft. It
sends it to [other avionics](avionics.md#other-avionics), e.g. the GNS 430, by
itself at the route's start, otherwise when you tap **Send to
avionics**. **File on VATSIM**, in the tray menu or the EFB app, opens
[VATSIM's flight plan form](flight-plans.md#filing-on-vatsim) filled in with it, **Plan
in SimBrief** [SimBrief's dispatch page](simbrief.md#planning-in-simbrief). **Save
route for MSFS**, in the tray menu, saves it as a
[flight plan for MSFS](flight-plans.md#flight-plans-for-msfs), to load in the World
Map.

A route planned on a tablet reaches the avionics once it is opened and saved
in SkyDemon on the PC.

<details>
<summary>How SkyDemonConnect finds the route and hands it out</summary>

- SkyDemonConnect reads the newest `.flightplan` in `SkyDemon\Routes` in
  your Documents folder, where SkyDemon saves routes on the PC
  (`-routes` for another folder), or in the folders in it up to two
  levels down, so routes you sort into folders count too. It hands it
  out on `http://127.0.0.1:49080/route`, to this PC only, so the
  firewall doesn't ask. Each answer proves to the plugin and the EFB app
  that it is SkyDemonConnect's: they take no routes from another program
  answering in its place, nor from an older SkyDemonConnect that can't
  prove it, e.g. one run again after an update, and say so; update that
  copy, or, to go back to the older version, delete the plugin's folder
  while MSFS and SkyDemonConnect are closed. If another program, or
  Windows, e.g. for Hyper-V, holds the port, the log and a balloon say
  so, see
  [The routes' port is in use](troubleshooting.md#the-routes-port-is-in-use).
  Who else can read the route, and how the proof works, is in
  [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-route-server).
  A route usually only names its aircraft: SkyDemonConnect then reads it
  from SkyDemon's `Aircraft` folder, the file with the same name and
  registration, and again when the aircraft is changed or added there.
  One it can't read, e.g. as SkyDemon is still writing it, it tries again
  after 3 seconds, then less often, up to every 10 minutes.
  With `-routes`, that folder is the one beside the nearest folder named
  `Routes` the given one is in, else the one beside the given folder.
- A plugin for the G1000, the G3000 and the G3X Touch asks for it every
  few seconds. SkyDemonConnect installs it as the package
  `skydemon-connect-plugin` in MSFS 2024's Community folder, found
  through MSFS's `UserCfg.opt`. MSFS loads it at its next start; the log
  (`route: MSFS plugin …`) says what happened; if it installs the
  plugin while MSFS runs, a balloon at the tray icon says to restart
  MSFS once, as the EFB app isn't loaded yet. Another package of that
  name, or a link to one, is left alone. How it is updated, and how
  `-no-route` turns all this off, is in
  [Plugin updates and turning routes off](#plugin-updates-and-turning-routes-off).
- The route last saved is the newest file by modification time: deleting
  it hands on the one saved before it, as a new route, 3 seconds after
  the first request that finds it gone, so that a route replaced in that
  time, as by the [import from SimBrief](simbrief.md#importing-from-simbrief), is
  served next, never the one saved before. A route that can't be read
  just as it is saved, e.g. as SkyDemon is still writing it, or another
  program holds it, is read again 3 seconds later, and less often after;
  the route before stays for 30 seconds meanwhile, only then is it said.
  So does the route as the Routes folder can't be read for a moment. A
  read that hangs, e.g. of a file OneDrive
  is still downloading, holds up no answer for more than 2 seconds, the
  first after SkyDemonConnect starts for 8: the route read before is
  handed out until it ends. After 10 seconds the log says what it is
  still reading, and later when that ended.
- A route dated ahead of this PC's clock, e.g. saved on a PC whose clock
  is ahead and synced by OneDrive, counts as saved when SkyDemonConnect
  first saw it, which it keeps in
  `%LOCALAPPDATA%\SkyDemonConnect\routes-dated-ahead.json` for its next
  starts, and the log says so. One it finds as it starts, without a
  record, counts as older than any other route, also once the clock got
  to its date, as it may have come long ago: save it again in SkyDemon on
  this PC to make it the newest. But where it was this PC's clock that
  was behind as SkyDemonConnect started, e.g. on a PC that also runs
  Linux until Windows sets its clock, and the clock is set right while
  SkyDemonConnect runs, such a route that isn't dated ahead any more by
  it counts as saved at that start: newer than the routes of before, older
  than one saved since. The log and the plugins get the corrected time
  even if the same route stays newest. Learning the save time this way
  doesn't make the EFB app pick a route it ruled out at the start of
  the flight. At the next start its file date counts again. If the clock
  was set right while SkyDemonConnect wasn't running, it can't tell the
  two apart:
  save the route again. A route at most 2 minutes ahead, as of a
  clock a little off, counts as saved when first seen, as SkyDemonConnect
  starts too, and is kept in that file the same way.

</details>

### At the route's start

At the route's start means: on the ground, taxiing or stopped below
30 kt, within 5 NM of the route's first point. There the G1000, the G3000
and the G3X Touch load a route by themselves, the EFB app sends it to
other avionics, the one that loads or sends it
[sets up the cockpit](cockpit-setup.md) for it, once
a flight and once more after each [turnaround](cockpit-setup.md#a-turnaround),
and of a plan with [several landings](#routes-with-several-landings)
the route starting there is the one handed out. Until MSFS has the
aircraft's position, which it gives as 0°/0° while it still places the
aircraft, a new route waits for it.

### Saved before the flight

A route saved before the flight started, likely one for another day, is
only loaded or sent by itself [at its start](#at-the-routes-start).
Elsewhere on the ground as the flight starts it is no route for this
flight, see
[A flight without a route](efb.md#a-flight-without-a-route): the MFD
says so once, e.g.
`SkyDemonConnect: No route for this flight: EDDP-EDAC starts 42 NM away`,
and the EFB app how far, as the aircraft moves. Started in the air, the
MFD says once that it was saved before the flight and how far away its
start is, then what to do, e.g.
`SkyDemonConnect: EDDP-EDAC not loaded: saved before flight, 42 NM away`
and `SkyDemonConnect: Save EDDP-EDAC again in SkyDemon to load it`,
and the EFB app `Not sent: it starts 42 NM away`. Either way, save it again in
SkyDemon, even unchanged, and it is offered as one saved during the
flight. Should the aircraft get to its start on the ground before it has
flown in this flight, as when MSFS had it elsewhere at first, it loads
by itself then; once it has flown (in the air at 30 kt or more), landing
there doesn't load it, but a
[turnaround](cockpit-setup.md#a-turnaround) there, on blocks with every
engine stopped, does, and sets up the cockpit for it.

## Routes with several landings

SkyDemon saves a plan with several landings, e.g. from A to C with a stop
at B, or a round trip from A to B and back, as several routes in one
file: one for each flight, from one landing to the next, each with its
own altitude, rules, cruise profile, fuel and payload. SkyDemonConnect
hands out one of them at a time, the one you fly: to the avionics, the
EFB app, the GTN, VATSIM's form, SimBrief's page and **Save route for
MSFS** alike. VATSIM's form and SimBrief's page can be of another route
of the file too, picked in the tray menu or the EFB app, see
[Planning in SimBrief](simbrief.md#planning-in-simbrief). In short:

1. At first it hands out the first route.
2. Land at the next route's start and taxi off the runway: after 20
   seconds on the ground there it hands out that route, which the
   avionics load by themselves, as at any
   [route's start](#at-the-routes-start). On blocks with the engine
   stopped, the cockpit is set up for it, as at the flight's start, see
   [a turnaround](cockpit-setup.md#a-turnaround).
3. To start over, save the file again in SkyDemon on the ground away
   from the route handed out, or start a new flight in MSFS at the first
   route's start, unless the route handed out starts there too, e.g. at
   A after circuits at A: it stays until flown, so save the file again
   away from A then.

The GTN's user waypoints hold the points of every route of the file, as
it reads them only when it starts: at a stop, only import the plan, see
[the TDS GTNXi](avionics.md#the-tds-gtnxi).

The alternate of a [SimBrief plan](simbrief.md#importing-from-simbrief), its second
route as imported, is never handed out this way, also once the file is
saved in SkyDemon, until its start or end is moved more than 1 NM.

The tray menu says which it hands out, e.g.
`Route: EDDP-EDAC (route 2 of 3)`, the EFB app below the route's name,
e.g. `Route 2 of 3`, and the log
(`route: route 2 of 3 of Plan.flightplan, as the aircraft is on the
ground at its start`).

<details>
<summary>Which route it hands out, in detail</summary>

It tells which by where the aircraft is in MSFS:

- At first, it is the first route, unless the aircraft is on the ground
  at another's start, as below. Restarted in flight, e.g. after it
  crashed, it hands out the route the avionics or the EFB app hold
  (`route: route 2 of 3 of Plan.flightplan, as the G1000 holds it, started in flight`),
  also where you save the file again right after. Restarted on the ground
  where the route they hold starts, it hands out that one, also where an
  earlier route starts there too, e.g. a flight from A after circuits at
  A (`route: route 2 of 2 of Plan.flightplan, as the G1000 holds it, at its start`),
  even where the EFB app or other avionics ask first, holding no route
  or the first one. Restarted on the ground where the route they hold
  ends, e.g. back at A on the second route of a plan from A to B, back
  to A and on to C, it hands out that one first
  (`route: route 2 of 3 of Plan.flightplan, as the G1000 holds it, at its end`),
  and then the next route after it that starts there, as below, not the
  first again. After a restart no route counts as flown, though. So the
  avionics ask before they load that next route over a flight plan you
  changed in flight, also with a procedure alone. Where no route after
  the one they hold starts there, it hands out the first route that
  starts there: back at A after a round trip of two routes, the first
  again, which the avionics load over the one flown. Where none starts
  there, the route they hold stays. And where the route they hold starts
  there too, e.g. a circuit or a hop of less than 5 NM, it stays until
  flown again: the next one doesn't come by itself, so save the plan
  again in SkyDemon without it. On the ground, what they hold counts
  only where the plan's first route starts there, or no route does.
  Where a later route starts there and the first doesn't, it hands out
  the first of those at once, as below: back at B on the third route of
  a plan from A to B, on to C, back to B and on to D, the second again.
- When you save the file again in SkyDemon, the route handed out before
  stays, as without the save, while the aircraft is:
  - in flight, also with MSFS paused in its menu;
  - on the ground at that route's start, e.g. a flight from A after
    circuits at A, changed there;
  - at that route's end once flown, e.g. back at A after a round trip.

  SkyDemonConnect finds that route in the new file by its start and
  points, else by its start and destination, else by its start alone,
  also when routes before it were added or removed. In any other case
  the file starts over as at first, by the aircraft's last position,
  also while paused. A failed read of the file, e.g. while SkyDemon
  saves it, changes nothing.

- [At a route's start](#at-the-routes-start):
  - the route handed out stays at its own start until it has been flown:
    while you taxi out, or in a flight started again there;
  - otherwise it is the next route after it that starts there: landed at
    B, the route from B. So a round trip goes on to its second route at
    B, and circuits from A back to A go on to a route from A after them.

    Once the route handed out has been flown, this happens only after the
    aircraft has stayed on the ground there below 30 kt for 20 seconds
    without a break, as it does taxiing off the runway. After a touch and
    go, a bounced landing or a go-around after touching down, the route
    flown stays, everywhere. The same goes for a stop and go below
    30 kt shorter than 20 seconds; most take longer, and count as a
    stop.

    The 20 seconds are the sim's: they run slower at a slower simulation
    rate. They don't run while MSFS says it is paused, also in the active
    pause, as long as the aircraft doesn't move, for up to 10 minutes of
    a pause. MSFS 2024's Esc menu ends no flight, see
    [MSFS's menus and pause](reference.md#msfs-menus-and-pause);

  - otherwise, once flown, the route stays: landed back at A at the end of
    a round trip, the first route isn't handed out again while you taxi
    in;
  - otherwise it is the first route that starts there, e.g. for a new
    flight started at an earlier route's start.
- In flight, elsewhere, and without a flight, e.g. in MSFS's menus, the
  route stays. A flight started anew in MSFS, after its main menu or
  loading, counts as not flown yet; one resumed from the pause menu
  doesn't.

To the G1000, the G3000 and the G3X Touch the next route is a new one: on
the ground at its start they load it by themselves, as any route, also
over the route just flown, with what you did to it in flight: a
departure, arrival or approach added or changed, also its runway or
vectors to final, a leg activated, a Direct-To (on the G3X Touch only
to a point of the flight plan: one elsewhere replaces its flight plan),
a hold at one of its points, and the legs the G1000 changes with them,
e.g. the destination it adds before an approach loaded in flight, or
the route's first or last point a procedure starts or ends at: that
flight is over. Any other change to that flight plan, e.g. a waypoint or
an airway added or removed, another destination, the plan inverted, or a
flight plan you already entered for the next flight, makes them ask, as
for a first route. A plan for MSFS is named so, e.g.
`Plan (route 2 of 3).pln`. To start over, save the file again in
SkyDemon on the ground away from the route handed out, its start and,
once flown, its end, or start a new flight in MSFS at the first route's
start: that hands out the first route, unless the route handed out
starts there too, which stays, or, at another route's start, that one,
as above; a new flight elsewhere keeps the route handed out.

A route SkyDemon saved that can't be read, e.g. one without points yet,
is left out, and the log says so; the others are still handed out, by
their numbers in the file.

</details>

## Altitudes

The G1000 gets the altitudes of SkyDemon's legs, but its flight plan shows
only those of the descent. The climbs stay yours: VNAV only flies descents.
In detail:

- Each waypoint gets the altitude it is crossed at in SkyDemon's profile.
  That is the altitude of the leg that starts there, climbing or descending
  to it before. Where SkyDemon plans it so, it is the altitude of the leg
  that ends there instead, e.g. with a climb that airspace only allows
  after the waypoint.
- The G1000's VNAV plans one descent and shows only its altitudes. So the
  flight plan shows them from the last waypoint reached climbing on: its
  altitude, and each lower one after it at the waypoint where it is
  reached.
- The waypoints before it show none. Neither does an altitude between two
  waypoints, such as a leg flown higher than both its ends. When a descent
  before the last climb is left out that way, the MFD says how many
  altitudes are.
- The destination, if it is one of the sim's airports, gets its circuit
  altitude when that is below the last leg's altitude: its elevation plus
  1000 ft, rounded up to 100 ft, an altitude, never a flight level. VNAV
  then plans the descent to it.
- A waypoint of the descent that is too close to the next lower altitude
  for a descent from its own shows none, so that the descent can start
  before it. An example is the last waypoint reached climbing, with the
  destination's circuit altitude close behind it. The waypoint before it
  is then checked the same way.

The [G3000](avionics.md#the-g3000) gets the same altitudes; the
[G3X Touch](avionics.md#the-g3x-touch) and the
[TDS GTNXi](avionics.md#the-tds-gtnxi) get none,
[other avionics](avionics.md#other-avionics) the highest as the cruise
altitude only, and [MSFS's flight plans](flight-plans.md#flight-plans-for-msfs)
each point at the altitude of the leg to it.

## Plugin updates and turning routes off

After an update of SkyDemonConnect, the plugin is updated when its files or
its version changed, but not while MSFS runs, because MSFS only reads its
packages when it starts. It is updated as MSFS closes, also for a
restart right away, because SkyDemonConnect looks every second, so the
new plugin runs from the next start on. Until then, where its files
changed, the MFD and the EFB app say to quit MSFS, or, where a copy run
as administrator refused the update, to see the tray menu, which says
why, as its balloon said what to do; a plugin of a version that didn't
say so yet, as at the first update from one, says to restart MSFS
instead. If MSFS still runs an older plugin once the new one is
installed, they say to restart MSFS. If you quit SkyDemonConnect while
MSFS runs, or the update fails 10 times (the log and a balloon say so),
the update waits until SkyDemonConnect next runs and MSFS is closed or
closes.

<details>
<summary>A plugin from before the proof of the whole answer</summary>

A plugin from before SkyDemonConnect proved the whole answer, e.g. of a
build of main, says instead that another program or an older
SkyDemonConnect answers, and takes no routes, until MSFS restarts with
the new one; the log says to restart MSFS.

</details>

A plugin of a newer SkyDemonConnect, e.g. of another copy sharing the
packages folder, is left alone: a pre-release, e.g. `v1.3.0-rc.1`, is
older than its release, and a build of main after a release newer than
it. The log says so and what to do, and the MFD and the EFB app
don't ask to restart MSFS. Of the same version, this copy's files replace
others, e.g. damaged ones, or another build's of that version.
A build without a version, e.g. of a clone without its tags, replaces any
plugin whose files differ, also a newer one.

**SkyDemon routes** in the tray's **Settings…** turns the routes off,
from SkyDemonConnect's next start, as `-no-route` does for one start:
SkyDemonConnect stops handing out the route, so the avionics, the GTN,
the EFB app, VATSIM, Plan in SimBrief and Save route for MSFS get none,
and it no longer installs or updates the plugin. A plugin already
installed stays: the MFD and the EFB app then say "SkyDemon routes are
off: tick them in Settings and restart", or, with `-no-route` given,
"SkyDemon routes are off: it was started with -no-route", rather than
that SkyDemonConnect isn't answering, and the EFB app's Create SkyDemon
aircraft, File on VATSIM, Plan in SimBrief and Import latest SimBrief
plan say that the routes are off. The tray's
[import from SimBrief](simbrief.md#importing-from-simbrief) still works, into
SkyDemon's Routes folder. To remove the plugin, turn the routes
off, quit SkyDemonConnect, and delete the `skydemon-connect-plugin`
folder from the Community folder while MSFS is closed; with the routes
on, it installs the plugin again.
