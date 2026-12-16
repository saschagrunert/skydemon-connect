# The route in the avionics

How the route you last saved in SkyDemon on this PC gets into each
kind of avionics: the G1000, the G3000 and the G3X Touch through
SkyDemonConnect's plugin, the TDS GTNXi through its files, and others
through the EFB app. When it goes there, at the route's start or after
asking, is in [How the route gets there](routes.md#how-the-route-gets-there),
its altitudes in [Altitudes](routes.md#altitudes), and how its points
are found and named in
[How points are matched and named](names.md#how-points-are-matched-and-named).
See also the [README](../README.md) and the [reference](reference.md).

- [The G1000](#the-g1000), [the G3000](#the-g3000) and
  [the G3X Touch](#the-g3x-touch), with the plugin
- [The TDS GTNXi](#the-tds-gtnxi), with its files
- [Other avionics](#other-avionics), through the EFB app

## The G1000

The route you last saved in SkyDemon on this PC goes to the G1000 by itself,
in any aircraft with Working Title's G1000 NXi, both the MSFS 2024 one and
the one carried over from MSFS 2020, e.g. in the COWS DA40 or the Carenado
C182T:

- **[At the route's start](routes.md#at-the-routes-start)**, the route replaces the
  G1000's flight plan right away: once the G1000 has loaded the EFB's
  flight plan, usually about 10 seconds after the flight has started, or
  as soon as you save it, if the flight plan is empty, the one the G1000
  loaded from the EFB or one SkyDemonConnect loaded. Any other, e.g. one
  typed in or loaded by another tool such as Navigraph's plugin, makes
  the MFD ask first, as below. A plan loaded as the flight starts, before
  the G1000's own load has settled, counts as the G1000's own. It also
  [sets up the cockpit](cockpit-setup.md) for it.
- **Elsewhere and in flight**, a route saved during the flight makes the MFD
  ask first: **LOAD** replaces the active flight plan, **KEEP** leaves it, and
  either way the route isn't offered again until it is saved with changes to
  its points, altitudes or flight rules; changing only its fuel or payload
  doesn't. In flight the G1000 then flies to the nearest leg. A route
  [saved before the flight](routes.md#saved-before-the-flight) is only loaded at
  its start: save it again to have it offered.
- Should the G1000 be asking a question of its own just then, e.g. after
  you chose to activate a flight plan, the MFD asks about the route only
  once that dialog is closed, so that it doesn't replace that question.

The MFD names a route by its departure and destination, e.g. `EDDP-EDDF`,
where the sim has both airports, else by its file's name, as the EFB app
does; asking, it waits 5 seconds at most for the airports. It shows each
text for up to 12 seconds, and at least 6 seconds before the next one, e.g.
that SkyDemonConnect is back before that it was updated: the texts that
come meanwhile wait their turn, three at most, warnings kept before the
others. What each text means, and what to do, is in
[What the MFD and the EFB app say](troubleshooting.md#what-the-mfd-and-the-efb-app-say).

Within a flight, a flight plan changed since the route's load, e.g. by
you, is only replaced with the route after asking, but for the next route
of a plan with [several landings](routes.md#routes-with-several-landings), which
replaces the route flown before it also with the procedures, Direct-Tos
and holds you added or changed, as there. Should the G1000 outlive a
flight, e.g. one restarted, the next one starts over as above, its
cockpit set-up too, see
[a restarted flight](cockpit-setup.md#a-restarted-flight): the flight plan the
G1000 loads as it starts doesn't count as changed.

When something goes wrong, the MFD says so once:

| When                                                                                                                        | The MFD                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the G1000 fails to load the route, e.g. as its flight plan isn't ready yet, or doesn't load it within a minute              | says so, and tries once more by itself once the G1000 is done with it: at once where the G1000 lets the load still running be cancelled, else after 3 minutes at most                       |
| that fails too                                                                                                              | says to save the route in SkyDemon again, which tries anew, even unchanged; until then the EFB app offers [Send to avionics](#other-avionics) for it, which sends it as MSFS's own EFB does |
| SkyDemonConnect doesn't answer, e.g. as it isn't running or can't listen, or answers with an error, three requests in a row | says so after a few seconds, or about 40 when they time out (it isn't answering: start it, and tick **Start with MSFS**), and again when it is back                                         |
| SkyDemon routes are off in SkyDemonConnect's Settings                                                                       | says so (SkyDemon routes are off: tick them in its tray's Settings)                                                                                                                         |
| SkyDemonConnect was started with `-no-route`                                                                                | says so (SkyDemon routes are off: it was started with -no-route, which turns them off whatever its Settings say)                                                                            |
| SkyDemon's Routes folder isn't found or can't be read, or the route saved last can't be read                                | says why; the log names the folder or file. File on VATSIM and Plan in SimBrief say meanwhile that the route can't be read                                                                  |
| an answer the plugin can't read, which takes a fault of SkyDemonConnect's                                                   | says "SkyDemonConnect's route can't be read", until one can be                                                                                                                              |
| SkyDemon's own Routes folder isn't on this PC, e.g. when you plan on a tablet only                                          | says nothing; the EFB app says that there is no SkyDemon route on this PC yet, and the log names the folder. A folder given with `-routes` that is missing is said as above                 |

## The G3000

In aircraft with Working Title's G3000 of MSFS 2024, also as the G5000,
e.g. in the TBM 930, the route goes to the G3000 as to the
[G1000](#the-g1000): by itself on the ground near its start, after asking
elsewhere and in flight, with the same
[names of its user waypoints](names.md#how-points-are-matched-and-named) and the
same [altitudes](routes.md#altitudes). What differs:

- The plugin runs in the GTC that controls the MFD, on the left: of two
  GTCs side by side the pilot's. That GTC shows what the G1000's MFD
  says, and it asks in its message dialog: **LOAD** or **KEEP**. A
  route saved while it asks takes the question over; closing the dialog
  otherwise counts as **KEEP**. Each control mode of the GTC has its own
  dialog: after you change it, e.g. from MFD to PFD, a route saved then
  asks in the mode shown, and the question left in the other mode no
  longer loads anything. Should the dialog be open for a question of the
  G3000's own, the GTC says that the route wasn't offered, and offers it
  once more a few seconds later. The other GTCs do nothing.
- The G3000 loads the flight plan of the EFB in its MFD, as the G1000
  does: the plugin waits for that, and for any other change of the
  flight plan as a whole there, before it loads the route.
- The user waypoints are the G3000's own kind, so that its maps and its
  list of user waypoints show them.
- The altitudes are those the G1000 gets: the G3000's VNAV plans its
  path the same way, one descent at 6° at most. Where an aircraft has
  the G3000's advanced VNAV, its flight plan may show the climbs'
  altitudes too.
- The cockpit set-up also sets the G3000's
  [fuel totalizer](cockpit-setup.md#the-fuel-totalizer) and
  its fuel on board on the Weight and Fuel page, and the plugin sets
  them again as they start at none, after each power-on of the
  avionics, and as the fuel on board changes on the ground.

The plugin is set up for the G3000 of MSFS 2024 only, not for a copy of
MSFS 2020's, which uses other targets and has no route loader for the
plugin to use.

## The G3X Touch

In aircraft with Working Title's G3X Touch of MSFS 2024, the route goes to
it as to the [G1000](#the-g1000), but without altitudes, unless the G3X
Touch can fly the flight plan of another navigator, e.g. a GNS 430 or a
GTN, or its configuration doesn't say: the plugin then only sets the
G3X Touch's
[fuel totalizer](cockpit-setup.md#the-fuel-totalizer), once as it
starts at none and as the fuel on board changes on the ground, and the
[EFB app](#other-avionics) sends the route to the aircraft's avionics,
as without the plugin. What differs:

- The plugin runs in the first display, the only one or usually the
  PFD. That display shows what the G1000's MFD says, and it asks in the
  message dialog of its MFD pane, **LOAD** or **KEEP**, which a display
  showing the PFD alone splits for. A route saved while it asks takes
  the question over; closing the dialog otherwise counts as **KEEP**.
  Should the dialog be open for a question of the G3X Touch's own, e.g.
  of its flight plan page, the display says that the route wasn't
  offered, and offers it once more a few seconds later. The other
  displays do nothing.
- No altitudes: the G3X Touch's own flight plan has no VNAV. The EFB
  app's pilot log still shows the route's.
- The user waypoints are named as in
  [How points are matched and named](names.md#how-points-are-matched-and-named),
  e.g. `VRP01`, rather than the G3X Touch's `FPL000` of the EFB's
  routes, and are its own kind, so that its maps show them.

As for the G3000, the plugin is set up for the G3X Touch of MSFS 2024
only.

## The TDS GTNXi

With the [TDS GTNXi](https://www.tdssim.com) installed, the saved route also
goes to its flight plan folder, `%PROGRAMDATA%\TDS\GTNXi\FPL`, as
`SKYDEMON.gfp`, and the names of its points to the GTN's file of user
waypoints, `%PROGRAMDATA%\TDS\GTNXi\user.wpt`. The plan has no
altitudes: the GTN's format has none.

In this order:

1. Save the route in SkyDemon before you start the flight.
2. Start MSFS. Before you start the flight, wait until the tray menu has
   a `GTN: SKYDEMON … ready` line, e.g.
   `GTN: SKYDEMON + 3 user waypoints ready`. The GTN reads `user.wpt`
   only when it starts.
3. On the GTN, delete the previous route's user waypoints under
   **Waypoints → User Waypoints**: those whose comment starts with `SDC`,
   and the GTN's own whose comment is `GENERATED BY FLP IMPO`.
4. Choose **Waypoints → Import Waypoints**. The key is there while the
   file is.
5. Then open the flight plan catalog and choose **Menu → Import →
   SKYDEMON**.
6. Check the plan's points on the GTN's map.

| What happens                                                                                  | What to do                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the tray's `GTN: SKYDEMON … ready` line is gone                                               | the files were deleted: save the route in SkyDemon again, also unchanged                                                                                                            |
| SKYDEMON isn't listed                                                                         | restart the GTN: some versions read the folder only when they start                                                                                                                 |
| importing SKYDEMON fails                                                                      | the GTN's own data may lack one of the sim's idents, see below: the log says which points went by ident; please report it with the log                                              |
| a point by the GTN's own data is far from where SkyDemon has it                               | the GTN took another point of its ident: please report it with the log                                                                                                              |
| points show as `USRnnn`                                                                       | delete the GTN's `USRnnn` and the old `SDC` user waypoints, then import the waypoints again before the plan; a changed `user.wpt` imports only after a restart of MSFS              |
| `User waypoint import failed`                                                                 | the GTN didn't take a line, and may have lost the lines after it: SkyDemonConnect writes only lines the GTN was seen to take, so please report it with `user.wpt` and the log       |
| the tray warns that `user.wpt` isn't SkyDemonConnect's                                        | it may hold your own user waypoints, so it is left alone, and the points show as `USRnnn`: move that file elsewhere and restart MSFS                                                |
| a route saved during the flight shows `USRnnn`                                                | the GTN still has the names it read when it started: restart MSFS, as restarting only the GTN's window didn't always read the file again                                            |
| the tray says that SkyDemonConnect, run as administrator, doesn't write the GTN's flight plan | other users may modify its folder: start SkyDemonConnect once yourself, not as administrator, or remove other users' Modify and Full control on that folder (Properties → Security) |

<details>
<summary>How the plan names its points</summary>

While SkyDemonConnect is connected to MSFS, it writes the newest route,
and again each time a route is saved or its points' names come.
SkyDemonConnect doesn't write where a folder on the way to the GTN's
is a link, which another user could have made, nor, run as
administrator or where it can't tell whether it is, into a folder other
users may replace, see
[SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#what-skydemonconnect-exposes),
and the log says so (`route: GTN flight plan: not written: the folder
isn't safe: …`), and a balloon, once until a write works. A write that
fails otherwise, e.g. while the GTN holds the file, is tried again, less
often each time; failing again, a balloon says so, once until a write
works.

The plan names a point by the GTN's own data where it can: an airport by
its code, see below, and a point that is the sim's waypoint, VOR or NDB,
found as the G1000 loads it as one, see
[How points are matched and named](names.md#how-points-are-matched-and-named),
by its ident, e.g. `UMVEG` or `VP047`, whoever's name it shows
elsewhere, see [Which name goes where](names.md#which-name-goes-where),
with the position the sim has it at, which tells apart waypoints of the
same ident, as Garmin's guideline for these files has it. The GTN shows
such a point as its own waypoint, VOR or NDB, e.g. on its map as
`MIKE 3 (VP047)`, and it needs no user waypoint. Only these idents go
in: one the GTN's data lacks fails the import of the whole plan, so a
name from openAIP, GeoNames or your user waypoints, one of its kind
numbered, e.g. `VRP01`, and an ident of more than 5 capitals and digits
never do. The GTN has its own navigation data, which may be of another
date than MSFS's: that it has each of the sim's idents is assumed, not
checked. Where it lacks one, the import may fail, or, as idents such as
`VP047` come again at many aerodromes, the GTN may take its own point of
that ident far away without a word: please report either with the log.
The log line of the plan says which points went by ident, e.g.
`route: "…" for the GTN as SKYDEMON, with the airports LOWI, LOWZ; 2
points by ident (UMVEG, VP047); 3 by position`.

Earlier versions also wrote `SKYDEMONP.gfp`, the plan with those points
by their positions only. SkyDemonConnect no longer does, and deletes it
once it writes or keeps the plan, but only if it is SkyDemonConnect's: a
plan just as it writes them, not a link, and not another user's. If
the GTN still lists SKYDEMONP, e.g. as the GTN held the file then, don't
import it: it may hold an earlier route. Delete it in its FPL folder.

The airports are the sim's, found as for the G1000, see
[How points are matched and named](names.md#how-points-are-matched-and-named),
and their codes come from MSFS. SkyDemonConnect asks it for every
airport of the world once it connects, also without the GTN, for
[VATSIM](flight-plans.md#filing-on-vatsim). If the answer in MSFS's main menu came
short, it asks again when a flight starts. Until MSFS has answered, the
plan has no airport codes, and it is written again with the codes then.
A plan of the same route with more codes is kept until MSFS's whole list
came. The log says which (`route: … for the GTN`).

</details>

<details>
<summary>The user waypoints</summary>

Every other point goes by its position, so the GTN names it after a user
waypoint at its position, and makes one of its own where there is none,
`USR000`, `USR001` and so on (`USRnnn`). So SkyDemonConnect writes a user
waypoint at each such point, named as
[MSFS's flight plans](flight-plans.md#flight-plans-for-msfs) name it: by the ident of
its name, e.g. `E` for `ECHO (EDXY)`, `TEST1` for your user waypoint
`Test 1` or `MUHLW` for the town `Mühlwiese`, else by its kind, e.g.
`VRP01` or `WPT01`, see
[How points are matched and named](names.md#how-points-are-matched-and-named).
Its comment is `SDC` and the point's name in capitals, cut to 25
characters, e.g. `SDC ECHO EDXY`, else its name on the GTN, e.g.
`SDC VRP01`, and its position the plan's, to a tenth of a minute.
SkyDemonConnect writes only names of up to 6 capitals and digits and
comments of up to 25 capitals, digits, spaces and `/`, as Garmin's
guideline has them and the GTN was seen to take them. Its list of user
waypoints shows about 20 of the comment's characters.

SkyDemonConnect writes `user.wpt` once the points' names from openAIP,
the sim's waypoints, VORs and NDBs and GeoNames came, or after a minute
without those that didn't; the tray menu says it is ready then, and the
log how many it wrote (`route: GTN user waypoints: … for`). Aerodromes
the sim has no airport for get user waypoints only once MSFS's whole
list of airports came: before, they may be airports the list lacks,
which the GTN would keep a user waypoint on. Until then, e.g. in MSFS's
main menu or after a restart, a `user.wpt` of SkyDemonConnect's that
holds the route's user waypoints, with those of the aerodromes a whole
list gave, is kept, as the log says too (`route: GTN user waypoints: …
for … kept`).

The GTN keeps its user waypoints, and SkyDemonConnect can neither read
nor delete them:

- Names such as `VRP01` and `WPT01` come again in nearly every route, at
  other positions, and the GTN renames a name it holds already as it
  imports it, and names a plan's point after a user waypoint it holds
  within about half a nautical mile: without step 3, the points would
  show other names.
- Previewing or importing the plan before the user waypoints were
  imported makes the GTN create its own `USRnnn` at the points. A later
  import of the names reuses those, and the points keep showing `USRnnn`
  until you delete them. An unchanged `user.wpt` then imports again
  without a restart.
- The GTN holds at most 1000 user waypoints. SkyDemonConnect writes at
  most 1000.

SkyDemonConnect never replaces or deletes a `user.wpt` that isn't its
own, e.g. one with your own user waypoints, or another Windows user's:
its own has only lines just as it writes them, each comment starting
with `SDC`. It then writes no names, and the tray warns of it once
(`route: GTN user waypoints: … isn't SkyDemonConnect's`). The GTN's own
**Export Waypoints** may write this file too (not checked): the names
then stop, with that warning. For a route of airports only,
SkyDemonConnect deletes its own file.

</details>

## Other avionics

Avionics without a plugin of their own, such as the GNS 430 and 530 of
MSFS 2024, get the route from the [EFB app](efb.md#the-efb-app). It sends the
route to the avionics as the button **Send to Avionics** of MSFS's own EFB
does, without the tap, to all of the aircraft's avionics that take routes
from the EFB:

- **[At the route's start](routes.md#at-the-routes-start)** it sends it right
  away, 15 seconds after the flight has started, or as soon as you save
  it, and [sets up the cockpit](cockpit-setup.md)
  for it. Should SkyDemonConnect start only during the flight,
  or not answer for a few seconds (two requests in a row or more), the
  app waits about half a minute once it answers, until a route plugin
  would have asked as well. Should the sim not find the route's airports
  yet, e.g. as it still loads, the app sends it once they are found,
  looking again after 30 seconds, then twice as long each time, up to 5
  minutes. A route found only once the aircraft has left its start, or a
  new flight has started, isn't sent by itself.
- **Elsewhere and in flight**, a route saved during the flight brings a
  notification; open the app and tap **Send to avionics**. It also sends a
  route [saved before the flight](routes.md#saved-before-the-flight), which is
  only sent by itself at its start: the page says how far away that is,
  as the aircraft moves, and that it isn't sent by itself once the
  aircraft has flown.
- Until MSFS has the aircraft's position the app waits for it, and the
  page says so.
- The [cockpit set-up](cockpit-setup.md) sets
  the radios and the altimeter with MSFS's standard events. It sets the
  altimeter to MSFS's sea-level pressure rounded down, to whole hPa, or
  to 0.01 inHg where the field gives its QNH in inHg, and to exactly
  that, so that the altimeter shows the QNH it tells. An aircraft with
  radios or avionics of its own may ignore those events, or put back
  its own setting over them, e.g. a TDS GTN as it boots, the frequency
  it held or another it stored. The set-up reads each again 10 seconds
  later, sets any not taken or no longer as set again, once, reads the
  radios' frequencies taken once more 60 seconds after the set-up, as a
  GTN may finish booting only then, sets any back at what the aircraft
  held before or put back again, once, but not one you tuned or
  flipped, and says what still wasn't taken or didn't stay as not
  taken. A route saved again in
  SkyDemon at its start before the flight sets again what it changed,
  e.g. the autopilot's altitude to a new level, where the aircraft still
  holds what the set-up put there or, of one not taken, what it held
  then. At an airport without Delivery and Ground in MSFS's data, COM1
  goes to its Tower, else, at a field without one, its CTAF or Unicom,
  else its FSS named after it, e.g. EDMK's `KEMPTEN`, as its Radio,
  and its standby to the next you call, e.g. the FIS on a VFR route,
  MSFS's or else [openAIP's](names.md#the-fis-of-an-airport), the
  Departure radar on an IFR one. It
  waits for the avionics' power as MSFS tells it, which one of its own
  electrical system may not tell: the status line then says what it
  waits for, and the log too, with what MSFS's power signals say, e.g.
  `route: the EFB's cockpit set-up: Cockpit set-up waits for the avionics' power | For EDSB-EDDS: sent by itself at its start | Power: avionics bus 0 V, …`.
  In flight, 30 NM before the route's destination, nearer it than the
  departure and never on a circuit, it also puts the destination's
  Approach, Tower or Radio, else its FIS, on COM1's standby and its
  ATIS on COM2's, read back
  once, not set again, but not one you tuned already, nor over a
  standby that holds the other: see
  [Arrival presets](cockpit-setup.md#arrival-presets).
- **Black Square's Bonanza:** its KAS 297B altitude selector doesn't
  take MSFS's event for the autopilot's altitude. In that aircraft, told
  by its title holding "Black Square" and "Bonanza", where that event
  left the selector as it was for 1.5 seconds, while the KAS 297B's
  circuit is on and its self-test off, the cockpit set-up turns the
  selector's knob instead, by the aircraft's own events, the outer knob
  in 1000 ft, the inner in 100 ft, at most 50 clicks: the hundreds only
  once the selector moved by the thousands, and no more once the flight
  is left or a click gets no answer. It reads it back as any other
  value, but one the knob left neither as it was nor as wanted is not
  taken: where the knob changed it, its line ends in "(KAS 297B, by its
  knob)", and the log says the clicks and the altitude they reached.
  Not yet confirmed in the sim: the aircraft's title, that it takes
  these events from the set-up, and that MSFS's autopilot altitude is
  the selector's.

The page says "Sending to the avionics…" while the route is being
looked up and sent, during which **Send to avionics** doesn't send it a
second time, and
then when it was handed to them, with a green dot: MSFS took it for the
avionics, which load it if they take routes from the EFB. **Send again**,
below the status line once tapped, sends it once more, e.g. after the
flight plan was changed in the avionics. Each tap also sets up the
cockpit anew where it can, see
[Anew with a tap](cockpit-setup.md#anew-with-a-tap). In an
aircraft whose G1000, G3000 or G3X Touch loads the routes, the app sends
nothing, and says which loads them: the plugin does, the G1000's and the
G3000's with their altitudes. A route the plugin gave up
on after its retry, see [the G1000](#the-g1000), the app sends with
**Send to avionics**, not by itself, until it is saved again.
Should the plugin not tell which avionics it runs in, e.g. after an
update of MSFS changed them, it doesn't run, and the app sends the
routes, as to other avionics. The avionics get the route as the EFB
would send it, with the airports, navaids and waypoints found as for the
G1000, the other points as positions named as the G1000's user
waypoints, e.g. `VRP01`, also where a Direct-To made it `VRP03` in
the G1000, the highest altitude as the cruise altitude and no altitudes
per leg. Avionics that name their user waypoints themselves show their
own names instead.
