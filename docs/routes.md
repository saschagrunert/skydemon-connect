# SkyDemon routes in the avionics

What happens to the route you last saved in SkyDemon on this PC: how
SkyDemonConnect finds it, how it reaches the avionics, the EFB app,
MSFS's World Map, VATSIM and SimBrief, and how a SimBrief plan becomes a
SkyDemon route. How its points get names is in
[Names of the route's points](names.md). See also the
[README](../README.md), the [reference](reference.md) and
[Development](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/development.md).

- [How the route gets there](#how-the-route-gets-there):
  [at the route's start](#at-the-routes-start),
  [saved before the flight](#saved-before-the-flight), and
  [routes with several landings](#routes-with-several-landings)
- Avionics: [the G1000](#the-g1000), [the G3000](#the-g3000),
  [the G3X Touch](#the-g3x-touch),
  [how points are matched and named](#how-points-are-matched-and-named),
  [altitudes](#altitudes),
  [the cockpit set-up](#cockpit-set-up-at-the-routes-start),
  [the TDS GTNXi](#tds-gtnxi)
- [The EFB app](#the-efb-app), its [fuel and payload](#fuel-and-payload),
  [Create SkyDemon aircraft](#create-skydemon-aircraft) and
  [Import latest SimBrief plan](#importing-from-simbrief)
- [Other avionics](#other-avionics), through the EFB app
- [Flight plans for MSFS](#flight-plans-for-msfs),
  [filing on VATSIM](#filing-on-vatsim),
  [planning in SimBrief](#planning-in-simbrief),
  [importing from SimBrief](#importing-from-simbrief)
- [Plugin updates and turning routes off](#plugin-updates-and-turning-routes-off)
- [What the MFD and the EFB app say](#what-the-mfd-and-the-efb-app-say)

## How the route gets there

With the G1000 (the [G3000](#the-g3000) and the
[G3X Touch](#the-g3x-touch) alike):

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
[Tray icon](reference.md#tray-icon).

The [TDS GTNXi](#tds-gtnxi) gets the route as a flight plan file, and
its points' names as user waypoints, which you import on the GTN. The
[EFB app](#the-efb-app) shows it as a pilot log in every aircraft. It
sends it to [other avionics](#other-avionics), e.g. the GNS 430, by
itself at the route's start, otherwise when you tap **Send to
avionics**. **File on VATSIM**, in the tray menu or the EFB app, opens
[VATSIM's flight plan form](#filing-on-vatsim) filled in with it, **Plan
in SimBrief** [SimBrief's dispatch page](#planning-in-simbrief). **Save
route for MSFS**, in the tray menu, saves it as a
[flight plan for MSFS](#flight-plans-for-msfs), to load in the World
Map.

A route planned on a tablet reaches the avionics once it is opened and saved
in SkyDemon on the PC.

<details>
<summary>How SkyDemonConnect finds the route and hands it out</summary>

- SkyDemonConnect reads the newest `.flightplan` in `SkyDemon\Routes` in
  your Documents folder, where SkyDemon saves routes on the PC (`-routes`
  for another folder), or in the folders in it up to two levels down, so
  routes you sort into folders count too. It hands it out on
  `http://127.0.0.1:49080/route`, to this PC only, so the firewall
  doesn't ask. Each answer proves to the plugin and the EFB app that it
  is SkyDemonConnect's: they take no routes from another program
  answering in its place, nor from an older SkyDemonConnect that can't
  prove it, e.g. one run again after an update, and say so; update that
  copy, or, to go back to the older version, delete the plugin's folder
  while MSFS and SkyDemonConnect are closed. If another program, or
  Windows, e.g. for Hyper-V, holds the port, the log and a balloon say
  so, see [Troubleshooting](../README.md#troubleshooting). Who else can
  read the route, and how the proof works, is in
  [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-route-server).
  A route usually only names its aircraft: SkyDemonConnect then reads it
  from SkyDemon's `Aircraft` folder, the file with the same name and
  registration, and again when the aircraft is changed or added there.
  With `-routes`, that folder is the one beside the nearest folder named
  `Routes` the given one is in, else the one beside the given folder.
- A plugin for the G1000, the G3000 and the G3X Touch asks for it every
  few seconds. SkyDemonConnect installs it as the package
  `skydemon-connect-plugin` in MSFS 2024's Community folder, found
  through MSFS's `UserCfg.opt`. MSFS loads it at its next start; the log
  (`route: MSFS plugin …`) says what happened; if it installs the
  plugin while MSFS runs, a balloon at the tray icon says to restart
  MSFS once. Another package of that name, or a link to one, is left
  alone. How it is updated, and how `-no-route` turns all this off, is in
  [Plugin updates and turning routes off](#plugin-updates-and-turning-routes-off).
- The route last saved is the newest file by modification time: deleting
  it hands on the one saved before it, as a new route, 3 seconds after
  the first request that finds it gone, so that a route replaced in that
  time, as by the [import from SimBrief](#importing-from-simbrief), is
  served next, never the one saved before. A route that can't be read
  just as it is saved, e.g. as SkyDemon is still writing it, is read
  again 3 seconds later; only should that fail too is it said, the route
  before staying meanwhile. A read that hangs, e.g. of a file OneDrive
  is still downloading, holds up no answer for more than 2 seconds, the
  first after SkyDemonConnect starts for 8: the route read before is
  handed out until it ends. After 10 seconds the log says what it is
  still reading, and later when that ended.
- A route dated ahead of this PC's clock, e.g. saved on a PC whose clock
  is ahead and synced by OneDrive, counts as saved when SkyDemonConnect
  first saw it, which it keeps in
  `%LOCALAPPDATA%\SkyDemonConnect\routes-dated-ahead.json` for its next
  starts, and the log says so. One it finds as it starts, without a
  record, counts as older than any other route while it is still ahead,
  as it may have come long ago, and as saved on its date once the clock
  got there: save it again in SkyDemon on this PC to make it the newest
  at once. A route at most 2 minutes ahead, as of a clock a little off,
  counts as saved now.

</details>

### At the route's start

At the route's start means: on the ground, taxiing or stopped below
30 kt, within 5 NM of the route's first point. There the G1000, the G3000
and the G3X Touch load a route by themselves, the EFB app sends it to
other avionics, the one that loads or sends it
[sets up the cockpit](#cockpit-set-up-at-the-routes-start) for it, once
a flight, and of a plan with
[several landings](#routes-with-several-landings) the route starting
there is the one handed out. Until MSFS has the aircraft's position,
which it gives as 0°/0° while it still places the aircraft, a new route
waits for it.

### Saved before the flight

A route saved before the flight started, likely one for another day, is
only loaded or sent by itself [at its start](#at-the-routes-start).
Elsewhere the MFD says once that it was saved before the flight and how
far away its start is, e.g.
`SkyDemonConnect: EDDP-EDAC saved before flight, 42 NM away: save it again`,
and the EFB app how far, as the aircraft moves: save it again in
SkyDemon, even unchanged, and it is offered as one saved during the
flight. Should the aircraft get to its start on the ground before it has
flown in this flight, as when MSFS had it elsewhere at first, it loads
by itself then; once it has flown (in the air at 30 kt or more), landing
there doesn't load it.

## Routes with several landings

SkyDemon saves a plan with several landings, e.g. from A to C with a stop
at B, or a round trip from A to B and back, as several routes in one
file: one for each flight, from one landing to the next, each with its
own altitude, rules, cruise profile, fuel and payload. SkyDemonConnect
hands out one of them at a time, the one you fly: to the avionics, the
EFB app, the GTN, VATSIM's form, SimBrief's page and **Save route for
MSFS** alike. In short:

1. At first it hands out the first route.
2. Land at the next route's start and taxi off the runway: after 20
   seconds on the ground there it hands out that route, which the
   avionics load by themselves, as at any
   [route's start](#at-the-routes-start).
3. To start over, save the file again in SkyDemon on the ground away
   from the route handed out, or start a new flight in MSFS.

The alternate of a [SimBrief plan](#importing-from-simbrief), its second
route as imported, is never handed out this way, also once the file is
saved in SkyDemon, until a point of the alternate's route is changed.

The tray menu says which it hands out, e.g.
`Route: EDDP-EDAC (route 2 of 3)`, the EFB app below the route's name,
e.g. `Route 2 of 3`, and the log
(`route: route 2 of 3 of Plan.flightplan, as the aircraft is on the
ground at its start`).

<details>
<summary>Which route it hands out, in detail</summary>

It tells which by where the aircraft is in MSFS:

- At first, it is the first route, unless the aircraft is on the ground
  at another's start, as below.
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
    a pause. Should MSFS take its Esc menu for a menu, they start anew
    after it. Whether MSFS 2024 does, and how it reports its pauses, is
    not verified yet; the log says, e.g. `simconnect: pause flags 4` for
    the active pause;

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
once flown, its end, or start a new flight in MSFS: that hands out the
first route, or, at another route's start, that one, as above.

A route SkyDemon saved that can't be read, e.g. one without points yet,
is left out, and the log says so; the others are still handed out, by
their numbers in the file.

</details>

## The G1000

The route you last saved in SkyDemon on this PC goes to the G1000 by itself,
in any aircraft with Working Title's G1000 NXi, both the MSFS 2024 one and
the one carried over from MSFS 2020, e.g. in the COWS DA40 or the Carenado
C182T:

- **[At the route's start](#at-the-routes-start)**, the route replaces the
  G1000's flight plan right away: once the G1000 has loaded the EFB's
  flight plan, usually about 10 seconds after the flight has started, or
  as soon as you save it, if the flight plan is empty, the one the G1000
  loaded from the EFB or one SkyDemonConnect loaded. Any other, e.g. one
  typed in or loaded by another tool such as Navigraph's plugin, makes
  the MFD ask first, as below. A plan loaded as the flight starts, before
  the G1000's own load has settled, counts as the G1000's own. It also
  [sets up the cockpit](#cockpit-set-up-at-the-routes-start) for it.
- **Elsewhere and in flight**, a route saved during the flight makes the MFD
  ask first: **LOAD** replaces the active flight plan, **KEEP** leaves it, and
  either way the route isn't offered again until it is saved with changes to
  its points, altitudes or flight rules; changing only its fuel or payload
  doesn't. In flight the G1000 then flies to the nearest leg. A route
  [saved before the flight](#saved-before-the-flight) is only loaded at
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
[What the MFD and the EFB app say](#what-the-mfd-and-the-efb-app-say).

Within a flight, a flight plan changed since the route's load, e.g. by
you, is only replaced with the route after asking, but for the next route
of a plan with [several landings](#routes-with-several-landings), which
replaces the route flown before it also with the procedures, Direct-Tos
and holds you added or changed, as there. Should the G1000 outlive a
flight, e.g. one restarted, the next one starts over as above: the flight
plan the G1000 loads as it starts doesn't count as changed.

When something goes wrong, the MFD says so once:

| When                                                                                                                        | The MFD                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the G1000 fails to load the route, e.g. as its flight plan isn't ready yet, or doesn't load it within a minute              | says so, and tries once more by itself once the G1000 is done with it: at once where the G1000 lets the load still running be cancelled, else after 3 minutes at most                       |
| that fails too                                                                                                              | says to save the route in SkyDemon again, which tries anew, even unchanged; until then the EFB app offers [Send to avionics](#other-avionics) for it, which sends it as MSFS's own EFB does |
| SkyDemonConnect doesn't answer, e.g. as it isn't running or can't listen, or answers with an error, three requests in a row | says so after a few seconds, or about 40 when they time out (it isn't answering: start it, and tick **Start with MSFS**), and again when it is back                                         |
| SkyDemon routes are off in SkyDemonConnect's Settings                                                                       | says so (SkyDemon routes are off: tick them in its tray's Settings)                                                                                                                         |
| SkyDemon's Routes folder isn't found or can't be read, or the route saved last can't be read                                | says why; the log names the folder or file. File on VATSIM and Plan in SimBrief say meanwhile that the route can't be read                                                                  |
| an answer the plugin can't read, which takes a fault of SkyDemonConnect's                                                   | says "SkyDemonConnect's route can't be read", until one can be                                                                                                                              |
| SkyDemon's own Routes folder isn't on this PC, e.g. when you plan on a tablet only                                          | says nothing; the EFB app says that there is no SkyDemon route on this PC yet, and the log names the folder. A folder given with `-routes` that is missing is said as above                 |

## The G3000

In aircraft with Working Title's G3000 of MSFS 2024, also as the G5000,
e.g. in the TBM 930, the route goes to the G3000 as to the
[G1000](#the-g1000): by itself on the ground near its start, after asking
elsewhere and in flight, with the same
[names of its user waypoints](#how-points-are-matched-and-named) and the
same [altitudes](#altitudes). What differs:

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

The plugin is set up for the G3000 of MSFS 2024 only, not for a copy of
MSFS 2020's, which uses other targets and has no route loader for the
plugin to use.

## The G3X Touch

In aircraft with Working Title's G3X Touch of MSFS 2024, the route goes to
it as to the [G1000](#the-g1000), but without altitudes, unless the G3X
Touch can fly the flight plan of another navigator, e.g. a GNS 430 or a
GTN, or its configuration doesn't say: the plugin then does nothing, and
the [EFB app](#other-avionics) sends the route to the aircraft's
avionics, as without the plugin. What differs:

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
  [How points are matched and named](#how-points-are-matched-and-named),
  e.g. `VRP01`, rather than the G3X Touch's `FPL000` of the EFB's
  routes, and are its own kind, so that its maps show them.

As for the G3000, the plugin is set up for the G3X Touch of MSFS 2024
only.

## How points are matched and named

How the G1000, the G3000 and the G3X Touch find the route's points among
the sim's facilities, and name the others. The GTN, the EFB app and MSFS's
flight plans refer to this.

SkyDemon saves positions only, no names or airport codes, but what each
point is. Each of its aerodromes becomes the sim's nearest airport within
1 NM whose code is only letters and digits, so that a heliport with a
code such as `DE-0123` next to an airport leaves the airport its match;
the first and last one are the departure and destination. Where the
sim's nearest airport has such a code, the airport is taken only if it
lies within 500 m of it, as for a helipad on the airfield: an aerodrome
at a hospital's pad near an airport stays a user waypoint. Each radio
aid becomes the sim's nearest VOR or NDB within 0.25 NM, and any other
point, e.g. a reporting point or an IFR waypoint, the sim's nearest
waypoint, VOR or NDB within 0.1 NM, as SkyDemon places it on one. The
waypoints include the sim's IFR, terminal, RNAV and VFR ones, so any of
them within 0.1 NM takes the point. Within 10 m of each other, a VOR
goes before an NDB, and for other points a waypoint before both. That
finds a VOR or NDB, an IFR or RNAV waypoint such as ERUKI or ADMUM, and
a VFR reporting point where the sim has one there among its waypoints.
A point found so is the sim's facility, by its ident, e.g. `VP047`,
also where [openAIP](names.md#names-from-openaip) has a name for it,
e.g. `MIKE 3`. A town is kept as your town, and one of your own
user waypoints in SkyDemon as your point, never matched to the sim's
facilities, also one right at it. Runways, circuits and procedures
aren't carried over.

SkyDemonConnect finds the sim's waypoints, VORs and NDBs the same way,
by the same radii and order, for the outputs it writes itself, e.g. the
GTN's plan. Which name each output shows, the sim's ident or a name from
openAIP, GeoNames or your user waypoints, is in
[Which name goes where](names.md#which-name-goes-where).

Every other point becomes a user waypoint at its position. With no names
in SkyDemon's route, unless they come
[from openAIP](names.md#names-from-openaip), for a town
[from GeoNames](names.md#town-names-from-geonames), or for one of your
user waypoints
[from SkyDemon's Waypoints folder](names.md#names-of-your-user-waypoints),
the G1000 names it by what the point is there, numbered from 01 for each
kind along the route, so the flight plan shows these instead of the
names SkyDemon shows:

- `VRP01`, `VRP02`, …: a reporting point the sim has no waypoint for;
- `AD01`, …: an aerodrome the sim has no airport for, e.g. a glider or
  ultralight site;
- `NAV01`, …: a radio aid the sim has no VOR or NDB for, or whose search
  failed, see below;
- `TWN01`, …: a point picked on a town, which SkyDemon shows by the
  town's name, unless GeoNames names it, see above;
- `USR01`, …: one of your own user waypoints in SkyDemon that has no
  name from SkyDemon's Waypoints folder, see above: SkyDemon's route file
  has only its position, not its name;
- `WPT01`, …: any other point, and one on the same navaid or waypoint as
  the point before, which the G1000 would make one leg of with it.

After 99 of one kind the numbers go on with letters, `0A` to `ZZ`, for
1295 points of each kind. Each route loaded numbers them anew, `USR01`
and the other kinds alike, and the user waypoints of the route before
are removed from the map, but one a Direct-To still goes to: the new
route's point of that name takes the next free number of its kind
instead, e.g. a route with `VRP01` and `VRP02` and a Direct-To to
`VRP01` gets `VRP03` and `VRP02`. The MSFS 2024 G1000 NXi, the G3000 and
the G3X Touch cancel the Direct-To as they load a route, so the new
number only matters when they refuse a route and keep the flight plan
they had, Direct-To included. User waypoints you made in the G1000 stay
as they are, also one of the same name.

When MSFS doesn't answer the search for a navaid or waypoint within 10
seconds, e.g. while it still loads its data as the flight starts, that
point stays a user waypoint, named by its kind as above, and after two
such points the rest of the route's do; the MFD says how many, apart from
what the route was loaded without, e.g. points the G1000 refused. On the
ground at the route's start the G1000 then loads it once more, unless the
flight plan was changed since, and the EFB app below, if it sent the
route by itself, sends it once more when the points are found.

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

## Cockpit set-up at the route's start

[At its start](#at-the-routes-start), as the G1000, the G3000 or the G3X
Touch loads the route, by itself or with **LOAD** over another flight
plan there, or the EFB app sends it by itself to
[other avionics](#other-avionics), the one that does sets up the cockpit
for it, once a flight:

1. **Fuel and payload:** the route's, as
   [Load fuel and payload](#fuel-and-payload) puts them into the
   aircraft, only with the engines off and the parking brake set.
2. **COM radios:** COM2's active frequency to the departure's ATIS,
   COM1's to its Delivery, else its Ground, and COM1's standby to Ground
   where Delivery goes active: from MSFS's data of the airport at the
   route's first point.
3. **NAV and ADF:** NAV1's standby frequency to the route's first VOR,
   NAV2's to its second, and the ADF's standby to its first NDB.
4. **Heading and course:** the heading bug, with an autopilot, and the
   course (CRS or OBS) of NAV1, and of NAV2 where there is one, to the
   first leg's magnetic course: its true course less MSFS's magnetic
   variation there.
5. **The autopilot's altitude:** for a VFR route, the altitude
   preselector to the altitude of the first leg, to 100 ft: a flight
   level as its feet, e.g. FL65 as 6500 ft, the route's altitude where
   that leg has none of its own.

The MFD says what it set in one line, its parts shortened to fit, e.g.
`SkyDemonConnect: Cockpit set: ALT 5500, HDG/CRS 075, COM ATIS/DEL, NAV INN`,
and what the aircraft didn't take after `not taken:`, as a warning. The
EFB app's card **Cockpit set-up** lists it all: each value and where it
came from, e.g. "COM1 Delivery 121.855: EDDP's, of the sim's airport
data", and what wasn't set and why, e.g. "ADF not set: no NDB on the
route". What the EFB app set up itself stays there until another route
comes or the flight ends; what the route plugin set up comes after the
avionics' name, e.g. "The G1000: Cockpit set: …", as SkyDemonConnect
hands it on, and stays until the flight ends.

- **One switch:** the card's button **Cockpit set-up: on** turns all of
  it off, and on again. SkyDemonConnect keeps it, also across its
  starts, in `%LOCALAPPDATA%\SkyDemonConnect\cockpit-setup.txt`, and
  tells it to the route plugin and the EFB app alike. It is on by
  default.
- **Once a flight:** after it, nothing is set again until the next
  flight, so that what you set since stays, e.g. a clearance, also when
  the route is loaded or sent again, or saved again with changes.
- **Each value on its own:** one you set before it, after the flight's
  first request for the route with the avionics on, e.g. at the ramp or
  while the MFD asks **LOAD** or **KEEP**, stays, and so does fuel or
  payload you loaded after the flight's first request, also before the
  avionics were on, e.g. with MSFS's own Mass and balance. A radio the
  aircraft lacks is left out, and so is a frequency MSFS's airport data
  doesn't have, Ground on COM1's standby without Delivery active, the
  fuel and payload with the engines running or the parking brake off,
  and fuel in assumed litres, which may be kg, see
  [Fuel and payload](#fuel-and-payload): the payload goes all the same.
- **Only before the aircraft has flown** in this flight, on the ground at
  the start: never in the air or elsewhere, so not for a route saved
  during the flight away from its start, also when loaded with **LOAD**
  or **Send to avionics**, and not after a landing, e.g. for the next
  route of a plan with [several landings](#routes-with-several-landings).
- The autopilot's altitude isn't set for an IFR route, nor SkyDemon's
  IFR+VFR, whose altitudes are ATC's, nor while an altitude hold is
  engaged; neither it nor the heading bug in an aircraft without an
  autopilot.
- Cold and dark, it waits for the avionics' power: once their bus has
  10 V or more, or the avionics circuit is on, for 5 seconds, as the
  radios may restore frequencies of their own as they boot, it takes
  what they are set to, and sets up the cockpit, if the aircraft is
  still on the ground at the start, and stopped or slower than 5 kt:
  while taxiing it sets nothing.
- A route loaded or sent while MSFS hasn't found all its points yet,
  e.g. as it still loads its data, is loaded or sent again once it has:
  that sets up the cockpit, by the VORs and NDB among them; still not
  found then, it sets up without them.
- Only the one that loads the route sets it up: where the plugin loads
  the routes, the EFB app doesn't, also for a route the plugin failed to
  load and you send with **Send to avionics**.
- Each value is set with MSFS's standard event for it, e.g.
  `AP_ALT_VAR_SET_ENGLISH`, `HEADING_BUG_SET`, `VOR1_SET`,
  `COM_RADIO_SET_HZ`, `NAV1_STBY_SET_HZ` or `ADF_STBY_SET`, and read back
  2 seconds later. Unchanged then, as in an aircraft that doesn't take
  that event, it is not taken: set it yourself. One you set meanwhile is
  left as it is, without a word. An aircraft that keeps its own fuel and
  payload, e.g. with its own tablet for them, takes none.

### Before take-off

As the aircraft taxies out from the route's start, faster than 5 kt and
before it has flown, the EFB app checks once a flight whether the fuel
and payload it holds are SkyDemon's, as the page shows them, also with
the cockpit set-up off. Where they differ by more than 2 %, as
[the aircraft check](#fuel-and-payload) counts it, the fuel less up to
the taxi fuel planned, which may be burnt by then, a notification warns,
and the card says, e.g.
`Before take-off: the aircraft holds 80.0 L of fuel, SkyDemon plans 120.0 L`.
Fuel in assumed litres isn't compared.

## TDS GTNXi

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
and again each time a route is saved or its points' names come. When it
runs as administrator, SkyDemonConnect doesn't write into a folder
another user could have redirected, see
[SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#what-skydemonconnect-exposes),
and the log says so (`route: GTN flight plan: not written as
administrator`), and a balloon, once until a write works.

The plan names a point by the GTN's own data where it can: an airport by
its code, see below, and a point that is the sim's waypoint, VOR or NDB,
found as the G1000 loads it as one, see
[How points are matched and named](#how-points-are-matched-and-named),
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
[How points are matched and named](#how-points-are-matched-and-named),
and their codes come from MSFS. SkyDemonConnect asks it for every
airport of the world once it connects, also without the GTN, for
[VATSIM](#filing-on-vatsim). If the answer in MSFS's main menu came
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
[MSFS's flight plans](#flight-plans-for-msfs) name it: by the ident of
its name, e.g. `E` for `ECHO (EDXY)`, `TEST1` for your user waypoint
`Test 1` or `MUHLW` for the town `Mühlwiese`, else by its kind, e.g.
`VRP01` or `WPT01`, see
[How points are matched and named](#how-points-are-matched-and-named).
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

## The EFB app

SkyDemonConnect's package also brings the EFB app **SkyDemonConnect**, in
every aircraft. Its page shows the route last saved as a pilot log of six
columns. Each cell has a second, smaller line, and the fuel's a third in
flight, so that it fits the EFB's window, which doesn't scroll sideways:

| Column  | Top line                      | Below                                                                    |
| ------- | ----------------------------- | ------------------------------------------------------------------------ |
| (point) | the point's ident             | its full name, if any, and its position or its frequencies and elevation |
| Leg alt | the leg's altitude (ft or FL) | the true airspeed (kt)                                                   |
| Trk     | the track                     | the distance (NM)                                                        |
| Time    | the leg's time                | in flight, the time to go                                                |
| ETA     | in flight, the ETA            | the ATA of a point passed                                                |
| Fuel    | the leg's fuel                | the fuel planned to remain (rem), and in flight the fuel left            |

In detail:

- which route of its file it is, e.g. `Route 2 of 3`, for a plan with
  [several landings](#routes-with-several-landings);
- the aircraft, the rules, and the cruise profile planned with: its
  airspeed, true or indicated as the profile has it, and fuel burn at the
  route's altitude, the climb and the descent;
- each leg with its altitude (**Leg alt**, that of the leg to the point,
  not the altitude the G1000 crosses the point at, see
  [Altitudes](#altitudes), so the two
  may differ, e.g. 2000 ft and 2300 ft), magnetic track, distance, to a
  tenth below 0.5 NM, and the profile's true airspeed at that altitude, an
  indicated one made true by 2 % per 1000 ft, to the airport, navaid or
  waypoint found as for the G1000, else to the user waypoint named as
  there, e.g. `VRP01`, with its position below (still `VRP01` where a
  Direct-To made it `VRP03` in the G1000, see above), and the time and
  fuel it takes in still air at that airspeed, with their totals; the
  units are in the headings;
- below the ident of a VOR or NDB its frequency, and of an airport its
  tower's frequency, else its AFIS or other one, its ATIS's and its
  elevation, as MSFS has them;
- the fuel planned to be left at each point, after the taxi fuel, below
  the leg's fuel, in red below 0;
- the fuel and payload planned, and the endurance at the cruise burn
  after the taxi fuel, and below them where SkyDemon's aircraft and the
  sim's differ, see [Fuel and payload](#fuel-and-payload).

SkyDemon saves no winds with a route, so there is no heading or ground
speed planned. In flight the page fills them in from the aircraft
instead: the ground speed, the fuel on board and the fuel flow, MSFS's
wind there and the heading to steer with it on the leg flown, and for
each waypoint ahead the time to it, the time there in UTC and the fuel
left there, in red below 0, as the aircraft flies now, the fuel in the
route's unit; the legs behind it turn grey, with the time each waypoint
was passed, and the takeoff as ATD at the start.

<details>
<summary>How the pilot log follows the flight, and the block times</summary>

On the ground the pilot log stays on the first leg until the takeoff, also
on a round trip taxiing near its last. Then it goes on one leg after the
other: past a point once beyond it along the leg or within 0.5 NM of it,
or, after a turn within 2 NM of it, once 3 NM on along the next leg, more
than an orbit short of it covers, or clearly nearer to that leg, at the
time it came nearest; so a route that comes back near an earlier leg, e.g.
a figure of eight or an out-and-back, goes on along the route. More than
2 NM off the leg, e.g. after a Direct-To, it goes on with a later leg once
the aircraft has tracked along it within 1 NM for 3 NM, which an orbit
never does. A point the aircraft never came within 2 NM of, e.g. one a
Direct-To left out, has no time, nor has the start for a takeoff
elsewhere. A route new to the page in the air starts at its nearest leg,
of those about as near the one the aircraft tracks along, e.g. the last on
final of a round trip, else the first.

Below, it notes the block times as they happen: engine start, off blocks,
takeoff, landing, on blocks and engine stop, in the sim's UTC, and the
flight and block time. A flight started in the air has no takeoff or
times before it, also after a bounce or a touch and go, and one started
on the runway with the engine running no engine start or off blocks; at
parking with it running, off blocks still counts. Lifting off, as a
helicopter may without taxiing, counts as moving off once the aircraft
stayed up for 5 seconds or flew, at the lift-off, not as the sim's
ground flag drops for a moment, e.g. as the aircraft settles. An
aircraft without an engine, e.g. a glider, has no engine start or stop
and no off blocks; its takeoff, landing and on blocks count as any
aircraft's, and its takeoff is the ATD at the route's start. An engine
start after an engine stop or on blocks starts the times anew, for the
next flight, as does a takeoff after two minutes or more on blocks with
the engine running, off blocks then when the aircraft last moved off or
lifted off; until that takeoff, e.g. after a long hold while taxiing in,
the times stay those of the flight before. As both need an engine, two
flights of a glider in one session share one set of times, from the
first takeoff to the last landing.

Known limits of the pilot log:

- A round trip picked up in the air near its airport, on a final more
  than 60° off its last leg, stays on its first leg.
- A landing not on the last leg, e.g. on an out-and-back turned back
  short of its far point, gets no ATA.
- Where the sim says no game state, a flight restarted in the air isn't
  noticed: its pilot log goes on.

</details>

The page says when SkyDemonConnect isn't answering, answers with an
error, or another program or an older SkyDemonConnect answers in its
place, whose routes it doesn't take, as the MFD does: after three
requests in a row failed, when the route and its buttons go until it
answers again; one or two, e.g. as the sim stalled, change nothing. It
also says why it has no route, if SkyDemonConnect says, e.g. that
SkyDemon routes are off. Just after a flight has started, until
SkyDemonConnect's first answer about 15 seconds later, it says "Flight
started: asking SkyDemonConnect for the route".

Its card **Cockpit set-up** says what
[the cockpit set-up](#cockpit-set-up-at-the-routes-start) at the route's
start set, and what not, also the route plugin's, has its switch, and
warns [before take-off](#before-take-off) where the fuel or payload
differ from SkyDemon's.

Its last card, **Import latest SimBrief plan**, imports your latest
SimBrief plan as the tray menu's item does, see
[Importing from SimBrief](#importing-from-simbrief), and shows the route
saved right away. It says the tray box's text: which plan it was and how
old, its alternate, and first a warning,
`Check it is the plan you want: …`, for a plan over 12 hours old or one
that departs elsewhere than where the aircraft stands. What each text means,
and what to do, is in
[What the MFD and the EFB app say](#what-the-mfd-and-the-efb-app-say).

### Fuel and payload

On the ground, **Load fuel and payload** puts the route's weight and
balance into the aircraft, also one with a G1000, as the
[cockpit set-up](#cockpit-set-up-at-the-routes-start) does by itself at
the route's start, with the engines off and the parking brake set:

- The fuel planned, all tanks together, goes into the aircraft's main and
  centre tanks first, then into its auxiliary, tip and external ones, each
  group spread by the tanks' capacity, up to what they hold. Aircraft with
  MSFS 2024's modular fuel system don't say which tank is which: there it
  is spread over all of them. SkyDemon saves fuel in litres, or in kg for
  an aircraft that measures it by mass; a route whose aircraft isn't in it
  nor in SkyDemon's `Aircraft` folder doesn't say which, and the page shows
  the fuel as assumed litres.
- A SkyDemon aircraft with more than one tank instead puts each tank's fuel
  into the sim's tanks of its name, e.g. "Main Tanks" into the left and
  right main tanks and "Tip Tanks" into the tips, in the groups' order as
  above. Names are told by whole words: main, centre or center, aux or
  auxiliary, tip, and external, ext or drop, with left or right for that
  side's only, e.g. "Left Main"; a name of a side alone, e.g. "Left Tank",
  is all that side's tanks, its main first. Fuel more than its own tanks
  hold goes into the others as above, and what none has room for isn't
  loaded; the page says both. One made with
  [Create SkyDemon aircraft](#create-skydemon-aircraft) puts each into the
  tank it was made of, also with the modular fuel system. Where a tank with
  fuel planned has no such tanks in the sim, e.g. "Auxiliary Fuel Tank" in
  an aircraft without, or of no such name, e.g. "Ferry Tank", all fuel goes
  together as above, and the page says "by total" with the tanks it had
  none for, or that the sim doesn't name its tanks, as with the modular
  fuel system. The page lists each tank with the sim's tanks it went into.
- Each payload goes onto the aircraft's station of its kind, found by their
  names: pilot, front seat, rear seats left and right, baggage. A row
  planned as one, e.g. "Front seats", "Pilots", "Crew", "Seats 1 & 2",
  "Rear seats" or "Row 2", is split evenly over the row's two stations,
  those of the row it numbers where the aircraft numbers them too; a
  "Front seat" beside a pilot planned apart goes onto the seat beside
  only. Names are told by whole words, e.g. "Autopilot" isn't the pilot,
  and a number right after a word counts, e.g. "Seat1". A first row,
  e.g. "Row 1", is the front seats,
  "Row 1 Left" the pilot's and "Row 1 Right" the copilot's, unless the
  names have the pilot's or a front seat apart, as SkyDemon's DA40 has
  "Pilot", "Front Passenger" and "Row 1 Left": then it is the row behind
  them. A route whose payloads are all named as the aircraft's stations
  are, one for each station, as one made with
  [Create SkyDemon aircraft](#create-skydemon-aircraft) has them, puts
  each onto the station of its name first, e.g. "Row 2" onto Row 2 alone,
  not split over the rear seats; elsewhere a load of no kind goes onto the
  station of its very name, e.g. "Station 3". The page shows which goes
  where, and which has no station in the aircraft. On the ground the fuel
  and payload shown follow the aircraft as it is now, e.g. after you
  changed its tanks or stations in its own Mass and balance page, as
  **Load fuel and payload** loads them.
- A station the plan puts nothing on keeps the aircraft's own payload,
  e.g. a default copilot of 170 lb: the page lists each with its weight,
  and so does the message after loading. A seat beside a row planned as
  one is emptied instead, e.g. a bench's third seat for "Row 2", as the
  row's load stands for all of it.

The app then reads back what the aircraft holds and says so: some aircraft,
e.g. with their own tablet for fuel and payload, keep theirs and take none.
Fuel planned for an aircraft without tanks the app can find isn't loaded,
which it says too. Below, while that message shows in the flight, until
the next Load, other loads planned or the flight's end, it shows what the
aircraft weighs now and its maximum, e.g. "The aircraft now weighs 1121 of
1200 kg", in red above the maximum.

MSFS 2024's own EFB app **Mass and balance** plans with its own seat
occupants, e.g. 170 lb on each front seat, and still shows them after a
Load, which doesn't set them; its total mass and its fuel follow what the
aircraft holds, as does the line of what it weighs above. Its **LOAD
AIRCRAFT** puts its own plan into the aircraft, in place of SkyDemon's.

Below the fuel and payload the page lists where the SkyDemon aircraft the
route is planned with and the aircraft in the sim differ, so that a
profile made for another variant, e.g. a DA40 NG's envelope up to 1280 kg
for a DA40 XLT, stands out; nothing where they agree:

- its empty weight, its maximum mass and the highest mass of its weight
  and balance envelope, against the sim's empty weight and maximum gross
  weight;
- its tanks' capacity against what the sim's tanks hold, which agrees
  anywhere from SkyDemon's usable fuel to all its tanks hold, as the sim
  may count the unusable fuel or not. Fuel by mass is compared as a
  volume, by the usual density of the aircraft's fuel in SkyDemon, e.g.
  0.84 kg/L for diesel, as the sim's fuel weight may be another fuel's;
  a batch's may differ by a few percent. A fuel of no known density, or
  fuel in assumed litres, isn't compared.

Masses and capacities within 2 % count as the same, as an empty weight
with or without the oil and the unusable fuel, or the sim's pounds and
gallons rounded, differ by that little. Each is compared only where both
have one, so a route whose aircraft isn't in it nor in SkyDemon's
`Aircraft` folder gets nothing compared, and an envelope other than one
of lever arms and masses isn't. Lever arms and the centre of gravity
aren't compared: SkyDemon's and the sim's are from different datums. The
fuel and payload above already show which loading point goes onto which
station.

### Create SkyDemon aircraft

**Create SkyDemon aircraft**, below the fuel and payload, makes a starter
SkyDemon aircraft of the aircraft loaded in MSFS, for one you have no
SkyDemon aircraft of yet: it fills in what MSFS knows, so that you type
less, and says what still needs the aircraft's handbook. It needs no
route, but needs SkyDemon routes on.

1. Tap **Create SkyDemon aircraft**. The page says which file it made,
   and lists what came from where. On the PC a balloon says so too:
   click it to show the file in Explorer.
2. Close SkyDemon on the PC, and copy the file into SkyDemon's
   `Aircraft` folder, `SkyDemon\Aircraft` in Documents beside its Routes
   folder, as the page names it where it is in Documents.
3. Open SkyDemon, and check and complete the aircraft in its aircraft
   setup, from the handbook, before you plan with it.

It goes into SkyDemonConnect's own folder, `SkyDemonConnect\Aircraft` in
your Documents folder, made if needed, never into SkyDemon's: as
SkyDemon names its aircraft's files, `<name> (<registration>).aircraft`,
e.g. `Test Trainer 172 (D-EXXX).aircraft`, and never over a file, but as
`… (D-EXXX) 2.aircraft`, `3` and so on. A second tap within 5 seconds
makes no second file, and another aircraft is made only 2 seconds after
the last, 30 an hour at most. Where none is made, the page says why,
e.g. that MSFS gives no registration, or that the folder can't be
written: SkyDemonConnect writes into neither folder while it is a link,
such as a junction.

<details>
<summary>What it fills in, and what it leaves to you</summary>

From the sim, as the EFB app's fuel and payload read it:

- the name, MSFS's title of the aircraft, the registration, its ATC ID,
  and the ICAO type, where the ATC model names one, e.g. C172;
- the empty weight and the maximum mass, MSFS's maximum gross weight;
- the tanks of the fuel system in use, as Load fills them, with their
  capacity, full of usable fuel, the unusable fuel MSFS gives spread over
  them by their capacity, each named after its place, e.g. "Left main
  tank", or its number, e.g. "Tank 3", so that Load puts each tank's fuel
  back into it;
- the fuel: AvGas 100LL for a piston engine, Jet A for a turbine, and
  for a piston engine whose fuel weighs 6.4 lb per gallon or more, a
  diesel; for another engine type by the fuel's weight. A fuel weight
  outside 5 to 8 lb per gallon is taken as unknown. For an electric
  aircraft, or one whose engine type and fuel weight are both unknown,
  AvGas 100LL is a placeholder, listed to fill in from the handbook;
- each payload station as a loading point, at its weight now, named as
  the page shows it, on one line, without invisible characters, at most
  40 characters, "Station 3" for one without, and " 2" after one of a
  name before, as Load finds it again, so that Load puts SkyDemon's loads
  back onto it;
- one cruise profile, **MSFS estimate**, at MSFS's design cruise speed,
  taken as true, with the fuel flow MSFS estimates for its engines at
  cruise, at its design cruise altitude, unless below 1000 ft, and the
  climb at its design climb speed.

Masses are in kg, fuel in litres with US gallons as the unit shown, as
SkyDemon keeps it, and speeds in knots. Where the sim says nothing, the
file has defaults, which the page lists: 2 gallons of taxi fuel and 1 of
landing fuel, 45 minutes holding and 5 % contingency, a climb at 500 fpm,
100 fpm at the ceiling, burning 1.25 times the cruise burn, a descent at
500 fpm at the cruise speed and burn, the design cruise altitude as the
ceiling, at least 10,000 ft, and 2000 ft as the default level.

MSFS doesn't know the rest, and the file shows it rather than guess:
every lever arm is 0 and the envelope empty, so that SkyDemon's weight
and balance means nothing until the handbook's arms and envelope are in;
the climb, descent and cruise performance are placeholders, and the glide
speed and ratio 0, as are the minimum runway length and the colour and
markings.

</details>

The equipment comes from SimBrief, if at all. With a SimBrief user set
up in **Settings → SimBrief user…**, see
[Importing from SimBrief](#importing-from-simbrief), each tap
asks SimBrief for your latest plan as the import does: the username or
pilot ID goes to SimBrief, nothing else, and the log never names it.
Only if the plan's aircraft is the one in the sim, the same ICAO type
and the same registration whatever its dashes and case, e.g. DEXXX for
D-EXXX, its equipment goes in: item 10a, with S as L, O and V as SkyDemon
has it, e.g. `BDFGLORVY` of SimBrief's `SBDFGRY`, item 10b, the PBN codes
and the Mode S address. An airframe of the same registration for another
type, e.g. one of yours for each aircraft MSFS has, is another aircraft.
Without a SimBrief user, without SimBrief's answer, or for another
aircraft, the equipment stays empty, and the page says why.

## Other avionics

Avionics without a plugin of their own, such as the GNS 430 and 530 of
MSFS 2024, get the route from the [EFB app](#the-efb-app). It sends the
route to the avionics as the button **Send to Avionics** of MSFS's own EFB
does, without the tap, to all of the aircraft's avionics that take routes
from the EFB:

- **[At the route's start](#at-the-routes-start)** it sends it right
  away, 15 seconds after the flight has started, or as soon as you save
  it, and [sets up the cockpit](#cockpit-set-up-at-the-routes-start)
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
  route [saved before the flight](#saved-before-the-flight), which is
  only sent by itself at its start: the page says how far away that is,
  as the aircraft moves, and that it isn't sent by itself once the
  aircraft has flown.
- Until MSFS has the aircraft's position the app waits for it, and the
  page says so.

The page says "Sending to the avionics…" while the route is being
looked up and sent, during which **Send to avionics** doesn't send it a
second time, and
then when it was handed to them, with a green dot: MSFS took it for the
avionics, which load it if they take routes from the EFB. **Send again**
sends it once more, e.g. after the flight plan was changed in the
avionics. In an aircraft whose G1000, G3000 or G3X Touch loads the routes,
the app sends nothing, and says which loads them: the plugin does, the
G1000's and the G3000's with their altitudes. A route the plugin gave up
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

## Flight plans for MSFS

**Save route for MSFS** in the tray menu saves the route last saved in
SkyDemon as a flight plan for MSFS, a `.pln` file, which MSFS's World Map
loads: for aircraft that neither the route plugin nor the EFB app reach,
e.g. with avionics that only take the sim's flight plan, which they get
as the flight starts.

1. Click **Save route for MSFS** in the tray menu. The box says which
   file it saved, and offers to open its folder: **Yes** opens it in
   Explorer.
2. In MSFS's World Map, before the flight, load that file.

The plans go into `SkyDemonConnect\Flight plans` in your Documents folder,
made at the first click, named as the route, e.g.
`Padova - TrevisoS.Angelo.pln`, or `Plan (route 2 of 3).pln` for one of
a plan with [several landings](#routes-with-several-landings). A file is
never replaced: where one of that name holds another plan, e.g. of the
route before it was changed, or one saved there in MSFS, the plan goes
into `Padova - TrevisoS.Angelo (2).pln`, and so on; the same plan again is
the file that holds it already, so clicking twice makes no copy. Delete
the ones you no longer need; after 99 of a route's name, the box says to.
A route's name Windows keeps for a device, e.g. `CON`, gets a `_` before
it, and a long one is cut. The log says which file it was and which
points are airports and user waypoints.

The plan holds:

- the route's rules, VFR or IFR, and its level as the cruising altitude,
  else its highest leg's, in feet, also for a flight level;
- each aerodrome as the sim's airport, by its code, where the sim has
  one, found as for the G1000, see
  [How points are matched and named](#how-points-are-matched-and-named),
  en route at the altitude of
  the leg to it. Only the sim's list of airports, kept once MSFS gave
  it, see [VATSIM's form](#filing-on-vatsim), makes it the sim's:
  before, an aerodrome is a user waypoint, as below, e.g. `EDKB` by
  [openAIP's](names.md#names-from-openaip) code, so that the plan never
  names an airport the sim lacks. The box then says so: start a flight
  in MSFS once, then click **Save route for MSFS** again;
- every other point as a user waypoint at its position, at the altitude
  of the leg to it, named as the G1000 names its user waypoints: by the
  ident of its name from openAIP, the sim's waypoints, VORs and NDBs,
  GeoNames or your user waypoints in SkyDemon, e.g. `E`, `NVO` or
  `UMVEG`, with a digit added where another point
  has it already, e.g. `E2`, but never another point's own ident nor
  to an ident with a digit, see
  [Names from openAIP](names.md#names-from-openaip), and, in the plan
  only, not in the G1000, where an airport of the plan has it, e.g.
  `EDKB2`; else by its kind, e.g. `VRP01`, `AD01` for an aerodrome the
  sim has no airport for, or `TWN01`;
- the departure and the destination at 0 ft: for an airport the sim
  takes its own elevation; a user waypoint there is written at 0 ft.

Navaids and reporting points are user waypoints too, also where the sim
has them: a navaid or a waypoint of the sim's goes in a plan by its ident
and its ICAO region, and MSFS 2024 fails a plan with one it can't find.
SkyDemonConnect has the region of the sim's lists, but a plan saved with
those kept from an earlier session, e.g. before a navigation data
update, could name one the sim no longer has, so the plan never names
one. So a VOR is a user waypoint named as its identifier, e.g. `NVO`,
right at the VOR, and an IFR waypoint one named as it, e.g. `UMVEG`,
and the numbers,
e.g. `VRP02`, may differ from the G1000's, where the sim's own waypoints
take none. A route starting or ending elsewhere than at an airport the
sim has starts or ends at a user waypoint: the plan's departure or
destination is then that user waypoint, by its name, e.g. `USR01`, and
its position at 0 ft.

The plan has the names as they are at the click: one made before
openAIP's names came, e.g. the first time a country is flown in, has
`VRP01` and the like; click again once they came, which saves a new file.
`-no-route` turns Save route for MSFS off.

## Filing on VATSIM

VATSIM takes flight plans on its website only.

1. Click **File on VATSIM…** in the tray menu, or tap **File on VATSIM**
   in the EFB app: its flight plan form opens in the PC's default
   browser, filled in with the route last saved. The EFB app only asks
   SkyDemonConnect to open the form, on the PC, and says so at once: in
   VR, take the headset off for it.
2. Log in there if asked, check the plan, change what you like and press
   File.
3. Your pilot client, e.g. vPilot, finds the plan when you connect.

A second tap within 5
seconds doesn't open the same form again, nor one while it is still being
opened; one being opened for over 2 minutes, e.g. as Windows never came
back from starting the browser, no longer holds up the next. A web page
in a browser can't make SkyDemonConnect open anything, and it only ever
opens VATSIM's form and [SimBrief's dispatch page](#planning-in-simbrief).

The plan comes from the route and its aircraft, as set up in SkyDemon:

- **Callsign:** the registration without its dash, e.g. DEXXX, also as
  REG/.
- **Aircraft:** the type, and the wake category by the maximum take-off
  mass: L up to 7000 kg, M below 136000 kg, H from there. The equipment
  and the transponder are as SkyDemon has them, with S added where it
  lists VHF, VOR and ILS (V, O and L). PBN/, COM/ and NAV/ are filled in,
  and the Mode S address goes in CODE/.
- **Rules:** the route's; the type of flight is G.
- **Departure and destination:** the ICAO code
  [openAIP](names.md#names-from-openaip) has for SkyDemon's first and last
  aerodrome, else the ICAO code of the sim's airport at it, found as for
  the G1000, see
  [How points are matched and named](#how-points-are-matched-and-named),
  but the nearest one with a code of 4 letters, which may be one of
  the sim's own, also before openAIP's names came. Without either, e.g.
  for a strip, or before MSFS ever answered, it is ZZZZ. The position
  then goes in DEP/ or DEST/ and, as the form has no field for these, in
  the remarks. The sim's list of airports is kept in
  `%LOCALAPPDATA%\SkyDemonConnect` (`airports.gz`, a few hundred KB), so a
  plan filed at the desk, with MSFS closed, gets the codes of the last
  session.
- **Off blocks:** 15 minutes from now, rounded up to 5 minutes, in UTC,
  with its date as DOF/.
- **Speed and level:** the cruising speed is the profile's true airspeed
  at the route's level; an indicated one is made true by 2 % per 1000 ft.
  The level is the route's, or for a route without one, its highest
  leg's.
- **Route:** DCT and each point between the departure and the
  destination, DCT between them. A point
  [openAIP](names.md#names-from-openaip) knows as an airport with an ICAO
  code or as a VOR or NDB with an identifier goes by that code, e.g.
  `EDKB` or `NVO`, if it is 2 to 5 letters and digits starting with a
  letter, and so does a point that is
  [the sim's](names.md#names-from-the-sims-navigation-data) IFR waypoint
  of five letters, e.g. `UMVEG`, or its VOR or NDB of two or three, by
  the same radii as the G1000 loads it as that one. Any other point goes
  as its position to the minute, e.g.
  `5122N01156E`: a reporting point or a strip without an ICAO code,
  whose idents in the G1000 are made up from their names, a navaid of a
  1-character identifier, a waypoint of the sim's with digits, e.g. a
  terminal one, and any point without a name of these or before its
  names came. ICAO's item 15 takes a significant point's coded
  designator, of 2 to 5 characters, e.g. a navaid's or a named
  waypoint's, or its position; an aerodrome's ICAO code is no
  significant point, but VATSIM's form takes it, so SkyDemonConnect puts
  it there. The sim's idents of airports never go in the route: some,
  e.g. of strips, aren't official. The codes may come after the route, e.g. the
  first time a country is flown in: **File on VATSIM** again then opens
  the form with them, even within the 5 seconds in which a second tap
  doesn't open the same form again.
- **Times:** the enroute time is the legs' at the profile's true airspeeds,
  without wind, which SkyDemon doesn't save with a route. The endurance is
  the fuel planned, after the taxi fuel, at the cruise burn, as the EFB
  app shows it.

No alternate is set. A route whose aircraft isn't in it nor in SkyDemon's
`Aircraft` folder leaves the type, the equipment, the speed and the times
for you to fill in. The aircraft needs a registration of at most 7
characters without its dash, for the callsign, and a route with more than
about 100 points is too long for the form's link, as one with more than
about 90 is for [SimBrief's](#planning-in-simbrief), whose link has the
positions to the second: SkyDemonConnect says so instead of opening it.

## Planning in SimBrief

1. Click **Plan in SimBrief…** in the tray menu, or tap **Plan in
   SimBrief** in the EFB app, next to File on VATSIM: SimBrief's dispatch
   page opens in the PC's default browser, filled in with the same plan
   as [VATSIM's form](#filing-on-vatsim).
2. Sign in to your own SimBrief (Navigraph) account there if asked, check
   the plan and press Generate.

The plan is in the page's link, so the browser sends it to
SimBrief, Navigraph's service, as it opens the page, as it sends VATSIM's
to VATSIM; nothing is planned until you press Generate. Navigraph Charts
then imports the plan from SimBrief (Flights → Import from SimBrief).

The link gives SimBrief:

- the departure and the destination, as ICAO codes, left out for ZZZZ;
- the aircraft's ICAO type, left out without one: SimBrief then asks;
- the registration of SkyDemon's aircraft, as `reg`, e.g. `D-EXXX`: left
  out unless it is letters and digits, at most 7, with at most two dashes
  between them;
- the callsign, left out without a registration or for one over 7
  characters, which SimBrief doesn't need: you can type one in there;
- the passengers, as `pax`: those the route's weight and balance in
  SkyDemon seats besides the pilot, also none, told apart by the seats'
  names as the [import](#importing-from-simbrief) does. A seat holding 1
  kg or more is one; a row of seats, e.g. `Rear seats`, as many as its
  weight is of SimBrief's 79 kg, at least one and no more than it seats;
  the front row the pilot sits in, those besides the pilot, a second
  person only over 138 kg, so that a heavy pilot alone isn't two. Left
  out for a route without seats;
- the cruising altitude in feet, also for a flight level;
- the rules, VFR or IFR, as `flightrules`, which SimBrief's public
  documentation doesn't list: whether it takes them isn't verified, so
  check them on the page;
- the off-block date and time, in UTC, as for VATSIM, also the next day
  past midnight UTC;
- the same points as VATSIM's route, without its leading DCT and with
  positions to the second, e.g. `503338N0071029E`: two points in the
  same minute but not the same second are both kept, where VATSIM's
  route keeps one.

`reg` and `pax` are the names SimBrief's API documentation gives;
whether the dispatch page takes the registration over the airframe's,
and what it plans for no passengers, which SimBrief's forum reports may
be a random load, isn't verified: check both on the page. The cargo,
SkyDemon's baggage, isn't given: SimBrief's documentation shows it as
e.g. `5.0`, which may be thousands of kg or pounds, but which isn't
verified, and a wrong unit would be a thousand times off. SimBrief plans
the rest itself, e.g. the alternate, the fuel and the speed, and may
change the altitude, e.g. 2300 ft to 3500 ft. Its own prefile on VATSIM
takes its plan's values, with the equipment and the registration of
SimBrief's airframe for the type and the points without DCT between
them. To file on VATSIM, use **File on VATSIM**: it takes
the equipment and the registration of SkyDemon's aircraft, SkyDemon's
times, the fuel's endurance and the altitude. Plan in SimBrief is for
SimBrief's plan and Navigraph Charts; a SimBrief airframe set up for the
aircraft makes SimBrief's own prefile closer. A second tap within 5
seconds doesn't open the same page again, as for VATSIM's form.

## Importing from SimBrief

**Import latest SimBrief plan** in the tray menu, or in the EFB app, is
the other way round: it fetches the flight plan you last generated in
SimBrief and saves it as a SkyDemon route, for a flight planned in
SimBrief, e.g. IFR, to fly with SkyDemon.

1. Once: choose **Settings → SimBrief user…** in the tray menu and type
   your SimBrief username, or your numeric SimBrief pilot ID. The EFB
   app's [Create SkyDemon aircraft](#create-skydemon-aircraft) uses it
   too, for the aircraft's equipment.
2. Click **Import latest SimBrief plan** in the tray menu, or tap it in
   the EFB app's last card. A box, or the card, says which plan it saved
   and how long ago SimBrief made it, e.g.
   `Saved SimBrief's plan EDDK–EDLN, made 3 hours ago, as SimBrief EDDK-EDLN.flightplan`,
   the SID and STAR it left out, its alternate, how the fuel and payload
   went in, and, with SkyDemon routes on, that it is now the route the
   avionics and the EFB app get; the EFB app shows it at once.
3. Open it in SkyDemon, from its Routes folder.

The EFB app's import is the tray's: one runs at a time, either asked
for meanwhile says that your latest plan is being imported, and the card
says the same texts as the box. It needs SkyDemon routes on: with them
off, the card says so, and the tray's still works. Any MSFS package can
ask as the EFB app does, so SkyDemonConnect takes one request every 5
seconds and 20 an hour at most.

The user applies at once. SkyDemonConnect saves it alone in
`%LOCALAPPDATA%\SkyDemonConnect\simbrief-user.txt`, which you may also
write yourself, e.g. with Notepad, the user on its first line that isn't
blank. There is no option for it, as for the openAIP key. Nothing else is
needed: SimBrief's fetcher is public and takes no key.

Each click or tap asks SimBrief, at `www.simbrief.com`, for your latest
plan: the username or pilot ID goes to SimBrief, the plan comes back.
Nothing else is sent, and nothing is sent without a click or a tap, here
or on the EFB app's [Create SkyDemon aircraft](#create-skydemon-aircraft),
which takes the plan's equipment. The log says that it asked for your
SimBrief user's plan, not the username. The EFB app is told no folder by
a path that holds your Windows user name: Documents is `Documents`, and
SkyDemonConnect's own folder and your profile are named as
`%LOCALAPPDATA%\SkyDemonConnect` and `%USERPROFILE%`.

The plan goes into SkyDemon's Routes folder, `SkyDemon\Routes` in your
Documents folder or the one `-routes` names, also with `-no-route`, as
`SimBrief <departure>-<destination>.flightplan`, e.g.
`SimBrief EDDK-EDLN.flightplan`. The file has the shape of SkyDemon's
own routes, with nothing of SkyDemonConnect's in it. SkyDemonConnect
notes the last 20 files it wrote, with a checksum of each and the points
of its alternate, in
`%LOCALAPPDATA%\SkyDemonConnect\simbrief-written.json`, and replaces
only one of those, unchanged since. Any other file of that name, e.g.
one saved in SkyDemon since, is never replaced: the plan then goes into
`SimBrief EDDK-EDLN (2).flightplan`, and so on. A box, or the EFB app's
card, says which file it was, or why there is none: no SimBrief user set
up in **Settings → SimBrief user…**, SimBrief not knowing the user
(check it there) or having no plan for it, no connection to SimBrief, or
no Routes folder (save a route in SkyDemon once).

The route holds:

- the departure, SimBrief's navlog's points and the destination, without
  the top of climb and of descent, as SkyDemon's aerodromes, radio aids,
  e.g. VORs, and other points, by their positions. Of an IFR plan, the
  SID's points are left out but its last, where the route goes on, and
  all the STAR's, as SkyDemon plans no procedures and the avionics add
  them when you load them: the point before the STAR's, where it starts,
  stays. SimBrief's navlog tells them by its flags and by the SID's or
  STAR's name it reaches a point by, also where it flags neither the
  SID's last point nor the STAR's start. A SID or STAR the navlog
  doesn't name, reached direct, keeps its points, as the avionics can't
  load it by its name. The box says which they were, e.g.
  `SID LAVAA5 (runway 10R), STAR HELNS5 via SEA`, the runway SimBrief
  planned and the point the STAR starts at, as far as the plan tells
  them, also of a SID straight into a STAR, which starts at the SID's
  last point. A VFR plan keeps every point;
- SimBrief's cruise altitude for every leg, as the route's level: a
  flight level at or above the departure's transition altitude, as
  SimBrief gives it, or without one from 18,000 ft, else in feet;
- the rules: an IFR plan as SkyDemon's IFR+VFR, so that SkyDemon keeps
  its VFR charts, and VFR as VFR. SkyDemonConnect itself takes IFR+VFR as
  IFR, for VATSIM's form, SimBrief's page and MSFS's flight plan, as
  SkyDemon's own routes of those rules;
- the aircraft of SkyDemon's `Aircraft` folder with the registration of
  SimBrief's airframe, whatever its dashes, else none: SimBrief's
  default airframes have registrations of their own, e.g. N040SB, so pick
  your aircraft in SkyDemon then, and save the route there: the alternate
  stays one the avionics don't get, see below;
- with that aircraft, SimBrief's fuel and payload as the route's weight
  and balance, which the EFB app's Load then puts into the aircraft, see
  [Fuel and payload](#fuel-and-payload).

The fuel and payload go in as follows, each loading point of the
aircraft in its order, and the box says what went in and what didn't:

- SimBrief's block fuel goes into the tanks, by the words of their names
  as Load tells them apart, e.g. `Main Tanks`, `L_Main` or `Main1` as
  mains: the mains first, then the centre, the auxiliary, the tip and the
  external tanks, then the others, the tanks of a kind by their usable
  fuel, each filled up to it, its capacity less its unusable fuel, as
  SkyDemon loads it. It is in litres at the usual density of the
  aircraft's fuel, e.g. 0.84 kg per litre for a diesel, which the box
  names, e.g. `SimBrief's 100 kg as 119 L at 0.84 kg/L`, or in kg for an
  aircraft whose fuel is by mass, and the first tank's fuel is the
  route's planned fuel, as SkyDemon saves it. What doesn't fit is told,
  not loaded; for a fuel of no known density none is.
- Each of SimBrief's passengers, at SimBrief's weight, takes a seat, a
  front one or the co-pilot's first, then in the aircraft's order, never
  the pilot's: SimBrief counts the crew in the empty weight, so the
  pilot's seat keeps SkyDemon's default, as do loading points of no kind,
  e.g. an avionics bay. The seats are told apart by their names as the
  EFB app's Load tells them: the pilot's is one named so, e.g. `Pilot` or
  `Pilot (Right Front)`, else a front row the pilot sits in, e.g. `Front
seats` or `Pilot and co-pilot`, which passengers then add to, else the
  first row's left seat, e.g. `Row 1 Left`. Without one, the first front
  seat, else the first seat, e.g. `Left Seat`, keeps its weight as the
  pilot's, and the box says so. A pilot's seat that holds nothing, e.g.
  of an aircraft made by Create SkyDemon aircraft of an empty sim, is
  told too: set your weight in SkyDemon. Seats left are empty; passengers without
  a seat are told.
- SimBrief's cargo, its bags and freight, goes into the first baggage
  point, other baggage points empty; without one, it is told.

Without SimBrief's fuel, or its payload, those keep SkyDemon's defaults,
and the box says so: nothing is made up. So they do where SimBrief's
payload isn't its passengers and cargo, as a check that they were read
right.

SimBrief's alternate, if the plan has one, is a second route in the same
file, from the destination to the alternate, as SkyDemon saves a plan of
several flights (see [Routes with several landings](#routes-with-several-landings)):
by SimBrief's points to the alternate, the STAR's and SID's left out as
for the route itself, at SimBrief's cruise altitude to the alternate,
else the highest of those points, a flight level at or above the
destination's transition altitude, with the route's rules. With
SkyDemon's aircraft its weight and balance is the route's payload and
the fuel SimBrief plans to be left on landing, or without that, the
tanks as SkyDemon fills them. The box names it, e.g.
`The alternate EDDL is its second route, from EDLN.`, or says why it is
left out, e.g. without a position. Of several alternates, the first is
taken.

The alternate is in the file for SkyDemon, and the EFB app counts it,
e.g. `Route 1 of 2`, but the avionics get only the route itself:
SkyDemonConnect never hands out the alternate's route by itself, not
after landing at the destination, nor for a flight started there, so
nothing done at a route's start happens there for it. It tells the
alternate by its points, which `simbrief-written.json` notes for the
file, so it stays so when you save the file in SkyDemon, e.g. with your
aircraft picked, another payload or the route itself changed; the log
says so:
`route: … route 2 is SimBrief's alternate, as imported: never served by itself`.
Once you move, add or remove a point of the alternate's route in
SkyDemon, it is a route of several as any, see
[Routes with several landings](#routes-with-several-landings).

The route saved is then the newest one, so SkyDemonConnect hands it to the
route plugin, the EFB app and the GTN like any route saved in SkyDemon. If
another tool, e.g. Navigraph's plugin for the G1000, already loaded
SimBrief's plan there, the MFD asks before replacing it, also at the
route's start unless the tool loaded it as the flight started: answer
**KEEP**. A SimBrief plan imported in MSFS's own EFB is the plan the G1000
loads from the EFB as the flight starts: at the route's start it is
replaced without asking. `-no-route` turns the routes off, for the
avionics, not the import, which only needs SkyDemon's Routes folder.

### Checking it is the right plan

The plan is saved, but the box, or the EFB app's card, starts with a
warning, e.g.
`Check it is the plan you want: it is more than 12 hours old.`, when:

- SimBrief made it more than 12 hours ago, by the PC's clock, as a plan
  for another day may be the latest one in SimBrief; or
- the aircraft stands on the ground in MSFS more than 5 NM from its
  departure, as SkyDemonConnect has it from MSFS, e.g.
  `the aircraft is on the ground 42.3 NM from EDDK, its departure`: not in
  flight, nor without MSFS or a flight.

The log has the warning too. A plan made ahead of the PC's clock counts
as made just now.

### What SkyDemonConnect read of the plan

Some of SimBrief's values, the fuel, the payload, the procedures and the
alternate, are read as SimBrief's documentation and other tools show
them, not yet checked against every plan. So that you can compare them
with SimBrief's own plan, each import writes one line to the log
(**Open log**), e.g.:

```text
simbrief: plan 100002 as read: units lbs; fuel plan_ramp 500, plan_landing 220 (in units); weights pax_count 3, pax_weight 190, cargo 60, payload 630 (in units); initial_altitude 33000 ft, trans_alt 18000 ft; time_generated 1795000000 (2026-11-18 11:06Z); SID ALPHA2 runway 16R, STAR DELTA3 via DELTA; alternate KCCC, cruise_altitude 9000 ft, 3 fixes, STAR HOTEL1 via GOLFF
```

It names SimBrief's fields as SimBrief's plan has them: the weights'
units (`kgs` or `lbs`), the block fuel and the fuel on landing, the
passengers, each one's weight, the cargo and the payload, all in those
units, the cruise altitude and the departure's transition altitude in
feet, when SimBrief made the plan, in UTC, the SID with its runway, the
STAR with the point it is joined at, and the alternate, `-` for what the
plan doesn't give. It never names your SimBrief user. If a value differs
from SimBrief's plan, please
[report it](https://github.com/saschagrunert/skydemon-connect/issues/new/choose)
with the line.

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
MSFS runs, or the update fails 10 times (the log says so), the update
waits until SkyDemonConnect next runs and MSFS is closed or closes.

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

**Settings → SkyDemon routes** in the tray menu turns the routes off,
from SkyDemonConnect's next start, as `-no-route` does for one start:
SkyDemonConnect stops handing out the route, so the avionics, the GTN,
the EFB app, VATSIM, Plan in SimBrief and Save route for MSFS get none,
and it no longer installs or updates the plugin. A plugin already
installed stays: the MFD and the EFB app then say "SkyDemon routes are
off: tick them in its tray's Settings", rather than that
SkyDemonConnect isn't answering, and the EFB app's Create SkyDemon
aircraft, File on VATSIM, Plan in SimBrief and Import latest SimBrief
plan say that the routes are off. The tray's
[import from SimBrief](#importing-from-simbrief) still works, into
SkyDemon's Routes folder. To remove the plugin, turn the routes
off, quit SkyDemonConnect, and delete the `skydemon-connect-plugin`
folder from the Community folder while MSFS is closed; with the routes
on, it installs the plugin again.

## What the MFD and the EFB app say

The MFD (on the G3000 the GTC, on the G3X Touch its display) shows most
texts after `SkyDemonConnect: `, with the route's name, e.g. `EDDP-EDAC`;
the EFB app shows its own on its page.

| Text                                                                                                                                                   | What to do                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EDDP-EDAC loaded`                                                                                                                                     | nothing: the flight plan is the route                                                                                                                                                                                                                                                                                                                    |
| `EDDP-EDAC loaded; 2 points not found yet, retrying`                                                                                                   | nothing: MSFS still loads its data; at the route's start it loads the route once more when they are found                                                                                                                                                                                                                                                |
| `EDDP-EDAC loaded without 3 altitudes`                                                                                                                 | check the flight plan: those points or altitudes are missing, e.g. a descent before the last climb, which VNAV doesn't fly, see [Altitudes](#altitudes)                                                                                                                                                                                                  |
| `Cockpit set: ALT 5500, HDG/CRS 075, COM ATIS/DEL, NAV INN` (also EFB)                                                                                 | nothing: change what you want, see [Cockpit set-up at the route's start](#cockpit-set-up-at-the-routes-start); the EFB app's card lists all it set and what not, and why                                                                                                                                                                                 |
| `Cockpit set: ALT 5500, HDG 075; not taken: COM1, ADF` (also EFB), `Cockpit set-up not taken: …`                                                       | set those yourself: they were unchanged 2 seconds later, as this aircraft doesn't take MSFS's standard event for them; `LOAD` is the fuel and payload, which an aircraft with its own tablet for them may keep                                                                                                                                           |
| `EDDP-EDAC saved before flight, 42 NM away: save it again`                                                                                             | save the route again in SkyDemon, even unchanged: it is then offered, see [Saved before the flight](#saved-before-the-flight)                                                                                                                                                                                                                            |
| `EDDP-EDAC: you left its start, save it again`                                                                                                         | save the route again in SkyDemon                                                                                                                                                                                                                                                                                                                         |
| `EDDP-EDAC not loaded (G1000 refused it), trying again`                                                                                                | nothing: it tries once more by itself                                                                                                                                                                                                                                                                                                                    |
| `EDDP-EDAC not loaded (…): save it again`                                                                                                              | save the route again in SkyDemon, or tap **Send to avionics** in the EFB app                                                                                                                                                                                                                                                                             |
| `EDDP-EDAC not offered (…)`                                                                                                                            | nothing: the avionics or MSFS failed; it is offered again a few seconds later                                                                                                                                                                                                                                                                            |
| `SkyDemonConnect is back: SkyDemon routes load again`                                                                                                  | nothing                                                                                                                                                                                                                                                                                                                                                  |
| `EDDP-EDAC has too many points for the G1000`                                                                                                          | make the route shorter in SkyDemon, e.g. split it                                                                                                                                                                                                                                                                                                        |
| `SkyDemonConnect isn't answering: start it, and tick Start with MSFS`                                                                                  | start SkyDemonConnect, and tick **Start with MSFS** in its tray menu, so that MSFS starts it from then on                                                                                                                                                                                                                                                |
| `SkyDemonConnect answers with an error: see SkyDemonConnect.log`                                                                                       | see **Open log**                                                                                                                                                                                                                                                                                                                                         |
| `Another program or an older SkyDemonConnect answers: routes not taken`                                                                                | update or quit that copy, e.g. another Windows user's, or restart MSFS after an update, see [Plugin updates](#plugin-updates-and-turning-routes-off)                                                                                                                                                                                                     |
| `SkyDemon routes are off: tick them in its tray's Settings`                                                                                            | tick **Settings → SkyDemon routes** in the tray menu, then restart SkyDemonConnect                                                                                                                                                                                                                                                                       |
| `SkyDemon's Routes folder not found`                                                                                                                   | the folder set in **Settings → SkyDemon's Routes folder…** (or `-routes`) isn't there: correct it, or leave it empty for SkyDemon's own                                                                                                                                                                                                                  |
| `SkyDemon's Routes folder can't be read: see the log`                                                                                                  | see **Open log**                                                                                                                                                                                                                                                                                                                                         |
| `the route saved last can't be read: see the log`                                                                                                      | see **Open log**, and save the route again in SkyDemon                                                                                                                                                                                                                                                                                                   |
| `SkyDemonConnect's route can't be read`                                                                                                                | see **Open log**, and please report it with the log                                                                                                                                                                                                                                                                                                      |
| `SkyDemonConnect was updated: restart MSFS to update its plugin` (EFB: `… its EFB app as well`)                                                        | restart MSFS                                                                                                                                                                                                                                                                                                                                             |
| `SkyDemonConnect was updated: quit MSFS to update its plugin` (EFB: `… its EFB app as well`)                                                           | quit MSFS: the plugin is updated as it closes, and runs from its next start on                                                                                                                                                                                                                                                                           |
| `SkyDemonConnect was updated: see its tray menu to update its plugin` (EFB: `… its EFB app as well`)                                                   | the tray menu says `MSFS plugin not updated: others may change Community`, or `MSFS plugin not checked: others may move a folder above it`, and its balloon what to do: start SkyDemonConnect once yourself, not as administrator, with MSFS closed, or remove other users' Modify and Full control on the Community folder, or the folder the log names |
| `No SkyDemon route on this PC yet: save one in SkyDemon on the PC` (EFB)                                                                               | save a route in SkyDemon on this PC                                                                                                                                                                                                                                                                                                                      |
| `Flight started: asking SkyDemonConnect for the route` (EFB)                                                                                           | nothing: it answers within about 15 seconds                                                                                                                                                                                                                                                                                                              |
| `Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan` (EFB)                                                | tap **Send to avionics**, or keep the flight plan                                                                                                                                                                                                                                                                                                        |
| `Not sent: it starts 42 NM away. Tap Send to avionics to send it anyway` (EFB)                                                                         | tap **Send to avionics**, or save the route again in SkyDemon                                                                                                                                                                                                                                                                                            |
| `Not sent: you left its start. Tap Send to avionics to send it anyway`, `Not sent: you have flown since. Tap Send to avionics to send it anyway` (EFB) | tap **Send to avionics**                                                                                                                                                                                                                                                                                                                                 |
| `Sending to the avionics…` (EFB)                                                                                                                       | nothing: the route is being looked up in the sim and sent, which may take a minute; **Send to avionics** doesn't send it a second time                                                                                                                                                                                                                   |
| `Handed to the avionics at 14:05Z` (EFB)                                                                                                               | check the flight plan: MSFS took the route for the avionics, which load it if they take routes from the EFB                                                                                                                                                                                                                                              |
| `Not sent (…)` (EFB)                                                                                                                                   | the reason in brackets says why; tap **Send again** once it is fixed                                                                                                                                                                                                                                                                                     |
| `Not created (…)`, `Not loaded (…)` (EFB)                                                                                                              | the reason in brackets says why, e.g. `the aircraft can't be read`; SkyDemonConnect's side is in **Open log**                                                                                                                                                                                                                                            |
| `Importing your latest SimBrief plan on the PC…` (EFB)                                                                                                 | nothing: SimBrief is asked and the route saved, within a minute; the card then says what the tray's box would, see [Importing from SimBrief](#importing-from-simbrief)                                                                                                                                                                                   |
| `Check it is the plan you want: …`, before `Saved SimBrief's plan …` (EFB and the tray's box)                                                          | the plan is saved, but check it is the one you mean to fly: it is over 12 hours old, or departs elsewhere than where the aircraft stands, see [Checking it is the right plan](#checking-it-is-the-right-plan)                                                                                                                                            |
| `Not imported (…)` (EFB)                                                                                                                               | the reason in brackets says why, e.g. `SkyDemonConnect didn't answer`; SkyDemonConnect's own reasons, e.g. that no SimBrief user is set up, are the tray's, without brackets                                                                                                                                                                             |
| `Before take-off: the aircraft holds 80.0 L of fuel, SkyDemon plans 120.0 L`, `… payload 160 kg, SkyDemon plans 240 kg` (EFB)                          | check the fuel and payload before take-off: tap **Load fuel and payload**, or change the route's in SkyDemon; see [Before take-off](#before-take-off)                                                                                                                                                                                                    |
| `Not changed (…)` (EFB, the cockpit set-up's switch)                                                                                                   | the reason in brackets says why, e.g. that `%LOCALAPPDATA%\SkyDemonConnect` can't be written; the switch stays as it was                                                                                                                                                                                                                                 |
