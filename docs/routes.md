# SkyDemon routes in the avionics

What happens to the route you last saved in SkyDemon on this PC: how
SkyDemonConnect finds it, how it reaches the avionics, the EFB app,
MSFS's World Map, VATSIM and SimBrief, how its points get names, and how a
SimBrief plan becomes a SkyDemon route. See also the
[README](../README.md), the [reference](reference.md) and
[Development](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/development.md).

- [How the route gets there](#how-the-route-gets-there)
- Avionics: [the G1000](#the-g1000), [the G3000](#the-g3000),
  [the G3X Touch](#the-g3x-touch),
  [how points are matched and named](#how-points-are-matched-and-named),
  [altitudes](#altitudes), [the TDS GTNXi](#tds-gtnxi)
- [The EFB app](#the-efb-app) and its [fuel and payload](#fuel-and-payload)
- [Other avionics](#other-avionics), through the EFB app
- [Flight plans for MSFS](#flight-plans-for-msfs),
  [filing on VATSIM](#filing-on-vatsim),
  [planning in SimBrief](#planning-in-simbrief),
  [importing from SimBrief](#importing-from-simbrief)
- Names: [from openAIP](#names-from-openaip),
  [towns from GeoNames](#town-names-from-geonames),
  [your user waypoints](#names-of-your-user-waypoints)
- [Plugin updates and turning routes off](#plugin-updates-and-turning-routes-off)

## How the route gets there

With the G1000 (the [G3000](#the-g3000) and the
[G3X Touch](#the-g3x-touch) alike):

1. Save the route in SkyDemon on this PC.
2. Start the flight in MSFS. On the ground within 5 NM of the route's
   start, the G1000 loads the route by itself, unless another flight
   plan is loaded: then the MFD asks.
3. Elsewhere and in flight, the MFD asks about a route saved during the
   flight: **LOAD** it, or **KEEP** the flight plan.

The [TDS GTNXi](#tds-gtnxi) gets the route as a flight plan file, which
you import on the GTN. The [EFB app](#the-efb-app) shows it as a pilot log
in every aircraft. It sends it to [other avionics](#other-avionics), e.g.
the GNS 430, by itself on the ground near the route's start, otherwise when
you tap **Send to avionics**. **File on VATSIM**, in the tray menu or the
EFB app, opens [VATSIM's flight plan form](#filing-on-vatsim) filled in
with it, **Plan in SimBrief** [SimBrief's dispatch
page](#planning-in-simbrief). **Save route for MSFS**, in the tray menu,
saves it as a [flight plan for MSFS](#flight-plans-for-msfs), to load in
the World Map.

Behind this are two parts:

- SkyDemonConnect reads the newest `.flightplan` in `SkyDemon\Routes` in
  your Documents folder, where SkyDemon saves routes on the PC (`-routes`
  for another folder), or in the folders in it up to two levels down, so
  routes you sort into folders count too. It hands it out on
  `http://127.0.0.1:49080/route`, to this PC only, so the firewall
  doesn't ask. Web pages in a browser are
  refused, but any program on the PC, and any MSFS package (on a `coui://`
  page), can read the route and ask to open VATSIM's form or SimBrief's
  dispatch page, the only pages SkyDemonConnect ever opens. A route
  usually only names its aircraft: SkyDemonConnect then reads it from
  SkyDemon's `Aircraft` folder, the file with the same name and
  registration, and again when the aircraft is changed or added there.
  With `-routes`, that folder is the one beside the nearest folder named
  `Routes` the given one is in, else the one beside the given folder.
- A plugin for the G1000, the G3000 and the G3X Touch asks for it every
  few seconds. SkyDemonConnect installs it as the package
  `skydemon-connect-plugin` in MSFS 2024's Community folder, found
  through MSFS's `UserCfg.opt`. MSFS loads it at its next start; the log
  (`route: MSFS plugin …`) says what happened. Another package of that
  name, or a link to one, is left alone. How it is updated, and how
  `-no-route` turns all this off, is in
  [Plugin updates and turning routes off](#plugin-updates-and-turning-routes-off).

A route planned on a tablet reaches the avionics once it is opened and saved
in SkyDemon on the PC.

## The G1000

The route you last saved in SkyDemon on this PC goes to the G1000 by itself,
in any aircraft with Working Title's G1000 NXi, both the MSFS 2024 one and
the one carried over from MSFS 2020, e.g. in the COWS DA40 or the Carenado
C182T:

- **On the ground** within 5 NM of the route's start, the route replaces the
  G1000's flight plan right away: once the G1000 has loaded the EFB's flight
  plan, usually about 10 seconds after the flight has started, or as soon as
  you save it, if the flight plan is empty, the one the G1000 loaded from
  the EFB or one SkyDemonConnect loaded. Any other, e.g. one typed in or
  loaded by another tool such as Navigraph's plugin, makes the MFD ask
  first, as below. A plan loaded as the flight starts, before the G1000's
  own load has settled, counts as the G1000's own.
- **Elsewhere and in flight**, a route saved during the flight makes the MFD
  ask first: **LOAD** replaces the active flight plan, **KEEP** leaves it, and
  either way the route isn't offered again until it is saved with changes to
  its points, altitudes or flight rules; changing only its fuel or payload
  doesn't. In flight the G1000 then flies to the nearest leg. A route saved
  before the flight, likely one for another day, is only loaded at its
  start: elsewhere the MFD says once how far away its start is, and saving
  it again, even unchanged, offers it.

The MFD names a route by its departure and destination, e.g. `EDDP-EDDF`,
where the sim has both airports, else by its file's name, as the EFB app
does; asking, it waits 5 seconds at most for the airports. Within a flight,
a flight plan changed since the route's load, e.g. by you, is only replaced
with the route after asking. Should the G1000 outlive a flight, e.g. one
restarted, the next one starts over as above: the flight plan the G1000
loads as it starts doesn't count as changed.

A route the G1000 fails to load, e.g. as its flight plan isn't ready
yet, or doesn't load within a minute, is tried once more by itself, as
the MFD says, once the G1000 is done with it, after 3 minutes at most;
should that fail too, the MFD says to save the route in SkyDemon again,
which tries anew, even unchanged. While SkyDemonConnect doesn't answer,
e.g. as it isn't running or runs with `-no-route`, or answers with an
error, the MFD says so once, after about a minute, and again when it is
back. When it runs without a route to hand out, as SkyDemon's Routes
folder isn't found or can't be read, or the route saved last can't be
read, the MFD says why, once, and the log names the folder or file. A
route that can't be read just as it is saved, e.g. as SkyDemon is still
writing it, is read again 3 seconds later; only should that fail too is
it said, the route before staying meanwhile. File on VATSIM and Plan in
SimBrief say meanwhile that the route can't be read.

The route last saved is the newest file by modification time, in the
folder or the folders in it up to two levels down: deleting it hands on
the one saved before it, as a new route.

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
GTN: the plugin then does nothing, and the [EFB app](#other-avionics)
sends the route to the aircraft's avionics, as without the plugin. What
differs:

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
  e.g. `VRP01`, rather
  than the G3X Touch's `FPL000` of the EFB's routes, and are its own
  kind, so that its maps show them.

As for the G3000, the plugin is set up for the G3X Touch of MSFS 2024
only.

## How points are matched and named

How the G1000, the G3000 and the G3X Touch find the route's points among
the sim's facilities, and name the others. The GTN, the EFB app and MSFS's
flight plans refer to this.

SkyDemon saves positions only, no names or airport codes, but what each
point is. Each of its aerodromes becomes the sim's airport within 1 NM, the
first and last one the departure and destination; each radio aid the sim's
nearest VOR or NDB within 0.25 NM; and any other point, e.g. a reporting
point or an IFR waypoint, the sim's nearest waypoint, VOR or NDB within
0.1 NM, as SkyDemon places it on one. The waypoints include the sim's
IFR, terminal, RNAV and VFR ones, so any of them within 0.1 NM takes the
point. Within 10 m of each other, a VOR goes before an NDB, and for other
points a waypoint before both. That finds a VOR or NDB, an IFR or RNAV
waypoint such as ERUKI or ADMUM, and a VFR reporting point where the sim
has one there among its waypoints. A point found so shows the sim's
ident, also where [openAIP](#names-from-openaip) has a name for it: the
sim's facilities go first. A town is kept as your town, and one of your
own user waypoints in SkyDemon as your point, never matched to the sim's
facilities, also one right at it. Runways, circuits and procedures
aren't carried over.

Every other point becomes a user waypoint at its position. With no names
in SkyDemon's route, unless they come
[from openAIP](#names-from-openaip), for a town
[from GeoNames](#town-names-from-geonames), or for one of your user
waypoints [from SkyDemon's Waypoints folder](#names-of-your-user-waypoints),
the G1000 names it by what the point is there, numbered from 01 for each
kind along the route, so the flight plan shows these instead of the names
SkyDemon shows:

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
`VRP01` gets `VRP03` and `VRP02`. User waypoints you made in the G1000
stay as they are, also one of the same name.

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

## TDS GTNXi

With the [TDS GTNXi](https://www.tdssim.com) installed, the saved route also
goes to its flight plan folder, `%PROGRAMDATA%\TDS\GTNXi\FPL`, as
`SKYDEMON.gfp`. While SkyDemonConnect is connected to MSFS, it writes the
newest route, and again each time a route is saved. On the GTN, open the
flight plan catalog and choose **Menu → Import → SKYDEMON**. If it isn't
listed, restart the GTN: some versions read the folder only when they start.
The plan has no altitudes: the GTN's format has none.

Each of SkyDemon's aerodromes becomes the sim's airport within 1 NM, as
for the G1000. The other points stay positions: the GTN gets no navaids or
waypoints, which would need MSFS's list of all of them.

The airport codes come from MSFS. SkyDemonConnect asks it for every
airport of the world once it connects, also without the GTN, for
[VATSIM](#filing-on-vatsim). If the answer in MSFS's main menu came short,
it asks again when a flight starts. Until MSFS has answered, the plan holds
positions only, and it is written again with the codes then. A plan of the
same route with more codes is kept until MSFS's whole list came. The log
says which (`route: … for the GTN`).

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

On the ground the log stays on the first leg until the takeoff, also on
a round trip taxiing near its last. Then it goes on one leg after the
other: past a point once beyond it along the leg or within 0.5 NM of it,
or, after a turn within 2 NM of it, once 3 NM on along the next leg, more
than an orbit short of it covers, or clearly nearer to that leg, at the
time it came nearest; so a route that comes back near an earlier leg,
e.g. a figure of eight or an out-and-back, goes on along the route. More
than 2 NM off the leg, e.g. after a Direct-To, it goes on with a later
leg once the aircraft has tracked along it within 1 NM for 3 NM, which
an orbit never does. A point the aircraft never came within 2 NM of,
e.g. one a Direct-To left out, has no time, nor has the start for a
takeoff elsewhere. A route new to the page in the air starts at its nearest
leg, of those about as near the one the aircraft tracks along, e.g. the
last on final of a round trip, else the first.

Below, it notes the block times as they happen: engine start, off blocks,
takeoff, landing, on blocks and engine stop, in the sim's UTC, and the
flight and block time. A flight started in the air has none for what came
before, and one started on the runway with the engine running no engine
start or off blocks; at parking with it running, off blocks still counts.
An engine start after an engine stop or on blocks starts the times anew,
for the next flight, as does a takeoff after two minutes or more on blocks
with the engine running, off blocks then when the aircraft last moved off;
until that takeoff, e.g. after a long hold while taxiing in, the times
stay those of the flight before.

The page says when SkyDemonConnect isn't answering or answers with an
error, as the MFD does, and why it has no route, if it says.

Known limits of the log:

- A round trip picked up in the air near its airport, on a final more
  than 60° off its last leg, stays on its first leg.
- A landing not on the last leg, e.g. on an out-and-back turned back
  short of its far point, gets no ATA.
- Where the sim says no game state, a flight restarted in the air isn't
  noticed: its log goes on.

### Fuel and payload

On the ground, **Load fuel and payload** puts the route's weight and
balance into the aircraft, also one with a G1000:

- The fuel planned, all tanks together, goes into the aircraft's main and
  centre tanks first, then into its auxiliary, tip and external ones, each
  group spread by the tanks' capacity, up to what they hold. Aircraft with
  MSFS 2024's modular fuel system don't say which tank is which: there it
  is spread over all of them. SkyDemon saves fuel in litres, or in kg for
  an aircraft that measures it by mass; a route whose aircraft isn't in it
  nor in SkyDemon's `Aircraft` folder doesn't say which, and the page shows
  the fuel as assumed litres.
- Each payload goes onto the aircraft's station of its kind, found by their
  names: pilot, front seat, rear seats left and right, baggage. A row
  planned as one, e.g. "Front seats" or "Rear seats", is split evenly over
  the row's two stations. A first row, e.g. "Row 1", is the front seats,
  "Row 1 Left" the pilot's and "Row 1 Right" the copilot's, unless the
  names have the pilot's or a front seat apart, as SkyDemon's DA40 has
  "Pilot", "Front Passenger" and "Row 1 Left": then it is the row behind
  them. The page shows which goes where, and which has no station in the
  aircraft.
- A station the plan puts nothing on keeps the aircraft's own payload,
  e.g. a default copilot of 170 lb: the page lists each with its weight,
  and so does the message after loading.

The app then reads back what the aircraft holds and says so: some aircraft,
e.g. with their own tablet for fuel and payload, keep theirs and take none.
Fuel planned for an aircraft without tanks the app can find isn't loaded,
which it says too. The EFB's own Mass and Balance page doesn't show
weights set this way, a known shortcoming of MSFS 2024, though the
aircraft flies with them.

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

## Other avionics

Avionics without a plugin of their own, such as the GNS 430 and 530 of
MSFS 2024, get the route from the [EFB app](#the-efb-app). It sends the
route to the avionics as the button **Send to Avionics** of MSFS's own EFB
does, without the tap, to all of the aircraft's avionics that take routes
from the EFB:

- **On the ground** within 5 NM of the route's start it sends it right away,
  15 seconds after the flight has started, or as soon as you save it. Should
  SkyDemonConnect start only during the flight, the app waits about half a
  minute, until a route plugin would have asked as well. Should the sim
  not find the route's airports yet, e.g. as it still loads, the app sends
  it once they are found, looking again after 30 seconds, then twice as
  long each time, up to 5 minutes. A route found only once the aircraft
  has left its start, or a new flight has started, isn't sent by itself.
- **Elsewhere and in flight**, a route saved during the flight brings a
  notification; open the app and tap **Send to avionics**. It also sends a
  route saved before the flight, which is only sent by itself at its start.

The page says whether and when the route was sent, with a green dot; **Send
again** sends it once more, e.g. after the flight plan was changed in the
avionics. In an aircraft whose G1000, G3000 or G3X Touch loads the routes,
the app sends nothing, and says which loads them: the plugin does, the
G1000's and the G3000's with their altitudes. The avionics get
the route as the EFB would send it, with the airports, navaids and waypoints
found as for the G1000, the other points as positions named as the G1000's
user waypoints, e.g. `VRP01`, also where a Direct-To made it `VRP03` in
the G1000, the highest altitude as the cruise altitude and no altitudes
per leg. Avionics that name their user waypoints themselves show their
own names instead.

## Flight plans for MSFS

**Save route for MSFS** in the tray menu saves the route last saved in
SkyDemon as a flight plan for MSFS, a `.pln` file, which MSFS's World Map
loads: for aircraft that neither the route plugin nor the EFB app reach,
e.g. with avionics that only take the sim's flight plan, which they get
as the flight starts. Load it in the World Map before the flight, from
the folder below; the box after the click says which file it is.

The plans go into `SkyDemonConnect\Flight plans` in your Documents folder,
made at the first click, named as the route, e.g.
`Padova - TrevisoS.Angelo.pln`. A file is never replaced: where one of
that name holds another plan, e.g. of the route before it was changed,
or one saved there in MSFS, the plan goes into
`Padova - TrevisoS.Angelo (2).pln`, and so on; the same plan again is
the file that holds it already, so clicking twice makes no copy. Delete
the ones you no longer need; after 99 of a route's name, the box says to.
A route's name Windows keeps for a device, e.g. `CON`, gets a `_` before
it, and a long one is cut. The log says which file it was and which
points are airports and user waypoints.

The plan holds:

- the route's rules, VFR or IFR, and its level as the cruising altitude,
  else its highest leg's, in feet, also for a flight level;
- each aerodrome as the sim's airport, by its code, where the sim has one
  within 1 NM of it, as for the GTN, en route at the altitude of the leg
  to it. Only the sim's list of airports, kept once MSFS gave it, see
  [VATSIM's form](#filing-on-vatsim), makes it the sim's: before, an
  aerodrome is a user waypoint, as below, e.g. `EDKB` by
  [openAIP's](#names-from-openaip) code, so that the plan never names an
  airport the sim lacks. The box then says so: start a flight in MSFS
  once, then save again;
- every other point as a user waypoint at its position, at the altitude
  of the leg to it, named as the G1000 names its user waypoints: by the
  ident of its name from openAIP, GeoNames or your user waypoints in
  SkyDemon, e.g. `E` or `NVO`, else by
  its kind, e.g. `VRP01`, `AD01` for an aerodrome the sim has no airport
  for, or `TWN01`;
- the departure and the destination at 0 ft: for an airport the sim
  takes its own elevation; a user waypoint there is written at 0 ft.

Navaids and reporting points are user waypoints too, also where the sim
has them: a navaid or a waypoint of the sim's goes in a plan by its ident
and its ICAO region, which neither SkyDemon nor openAIP gives, and MSFS
2024 fails a plan with one it can't find. So a VOR is a user waypoint
named as its identifier, e.g. `NVO`, right at the VOR, and the numbers,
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

VATSIM takes flight plans on its website only. **File on VATSIM…** in the
tray menu, or **File on VATSIM** in the EFB app, opens its flight plan
form in the PC's default browser, filled in with the route last saved. Log
in there if asked, check the plan, change what you like and press File;
your pilot client, e.g. vPilot, finds the plan when you connect. The EFB
app only asks SkyDemonConnect to open the form, on the PC, and says so
at once: in VR, take the headset off for it. A second tap within 5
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
  [openAIP](#names-from-openaip) has for SkyDemon's first and last
  aerodrome, else the ICAO code of the sim's airport at it, as for the
  GTN, which may be one of the sim's own, also before openAIP's names
  came. Without either, e.g. for a strip, or before MSFS ever answered, it
  is ZZZZ. The position then goes in DEP/ or DEST/ and, as the form has no
  field for these, in the remarks. The sim's list of airports is kept in
  `%LOCALAPPDATA%\SkyDemonConnect` (`airports.gz`, a few hundred KB), so a
  plan filed at the desk, with MSFS closed, gets the codes of the last
  session.
- **Off blocks:** 15 minutes from now, rounded up to 5 minutes, in UTC,
  with its date as DOF/.
- **Speed and level:** the cruising speed is the profile's true airspeed
  at the route's level; an indicated one is made true by 2 % per 1000 ft.
  The level is the route's, or for a route without one, its highest
  leg's.
- **Route:** DCT and each point between the departure and the destination,
  DCT between them. A point [openAIP](#names-from-openaip) knows as an
  airport with an ICAO code or as a VOR or NDB with an identifier goes by
  that code, e.g. `EDKB` or `NVO`, if it is 2 to 5 letters and digits
  starting with a letter. Any other point goes as its position to the
  minute, e.g. `5122N01156E`: a reporting point or a strip without an
  ICAO code, whose idents in the G1000 are made up from their names, a
  navaid of a 1-character identifier, and any point without openAIP's
  key or before its names came. ICAO's item
  15 takes a significant point's coded designator, of 2 to 5 characters,
  e.g. a navaid's or a named waypoint's, or its position; an aerodrome's
  ICAO code is no significant point, but VATSIM's form takes it, so
  SkyDemonConnect puts it there. The sim's idents never go in the route:
  some, e.g. of strips, aren't official. The codes may come after the
  route, e.g. the first time a country is flown in: **File on VATSIM**
  again then opens the form with them, even within the 5 seconds in which
  a second tap doesn't open the same form again.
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

**Plan in SimBrief…** in the tray menu, or **Plan in SimBrief** in the EFB
app, next to File on VATSIM, opens SimBrief's dispatch page in the PC's
default browser, filled in with the same plan as
[VATSIM's form](#filing-on-vatsim). SimBrief needs your own SimBrief
(Navigraph) account: sign in there if asked, check the plan and press
Generate. The plan is in the page's link, so the browser sends it to
SimBrief, Navigraph's service, as it opens the page, as it sends VATSIM's
to VATSIM; nothing is planned until you press Generate. Navigraph Charts
then imports the plan from SimBrief (Flights → Import from SimBrief).

The link gives SimBrief:

- the departure and the destination, as ICAO codes, left out for ZZZZ;
- the aircraft's ICAO type, left out without one: SimBrief then asks;
- the callsign, left out without a registration or for one over 7
  characters, which SimBrief doesn't need: you can type one in there;
- the cruising altitude in feet, also for a flight level, and the rules,
  VFR or IFR;
- the off-block date and time, in UTC, as for VATSIM, also the next day
  past midnight UTC;
- the same points as VATSIM's route, without its leading DCT and with
  positions to the second, e.g. `503338N0071029E`: two points in the
  same minute but not the same second are both kept, where VATSIM's
  route keeps one.

The registration isn't given: SimBrief takes it from its airframes.
SimBrief plans the rest itself, e.g. the alternate, the fuel and the
speed, and may change the altitude, e.g. 2300 ft to 3500 ft. Its own
prefile on VATSIM takes its plan's values, with the equipment and the
registration of SimBrief's airframe for the type and the points without
DCT between them. To file on VATSIM, use **File on VATSIM**: it takes
the equipment and the registration of SkyDemon's aircraft, SkyDemon's
times, the fuel's endurance and the altitude. Plan in SimBrief is for
SimBrief's plan and Navigraph Charts; a SimBrief airframe set up for the
aircraft makes SimBrief's own prefile closer. A second tap within 5
seconds doesn't open the same page again, as for VATSIM's form.

## Importing from SimBrief

**Import latest SimBrief plan** in the tray menu is the other way round:
it fetches the flight plan you last generated in SimBrief and saves it as
a SkyDemon route, for a flight planned in SimBrief, e.g. IFR, to fly with
SkyDemon.

To set it up, save your SimBrief username, or your numeric SimBrief
pilot ID, alone on the first line of a text file
`%LOCALAPPDATA%\SkyDemonConnect\simbrief-user.txt`, e.g. with Notepad.
There is no option for it, as for the openAIP key. Nothing else is
needed: SimBrief's fetcher is public and takes no key.

Each click asks SimBrief, at `www.simbrief.com`, for your latest plan:
the username or pilot ID goes to SimBrief, the plan comes back. Nothing
else is sent, and nothing is sent without a click. The log says that it
asked for your SimBrief user's plan, not the username.

The plan goes into SkyDemon's routes folder, `SkyDemon\Routes` in your
Documents folder or the one `-routes` names, also with `-no-route`, as
`SimBrief <departure>-<destination>.flightplan`, e.g.
`SimBrief EDDK-EDLN.flightplan`; open it in SkyDemon from there. The
file has the shape of SkyDemon's own routes, with nothing of
SkyDemonConnect's in it. SkyDemonConnect notes the last 20 files it
wrote, with a checksum of each, in
`%LOCALAPPDATA%\SkyDemonConnect\simbrief-written.json`, and replaces only
one of those, unchanged since. Any other file of that name, e.g. one
saved in SkyDemon since, is never replaced: the plan then goes into
`SimBrief EDDK-EDLN (2).flightplan`, and so on. A box says which file it
was, or why there is none: no `simbrief-user.txt`, SimBrief not knowing
the user or having no plan for it, no connection to SimBrief, or no
routes folder (save a route in SkyDemon once).

The route holds:

- the departure, SimBrief's navlog's points and the destination, without
  the top of climb and of descent, as SkyDemon's aerodromes, radio aids,
  e.g. VORs, and other points, by their positions;
- SimBrief's cruise altitude, in feet, for every leg;
- the rules, IFR unless SimBrief's plan is VFR;
- the aircraft of SkyDemon's `Aircraft` folder with the registration of
  SimBrief's airframe, whatever its dashes, else none: SimBrief's
  default airframes have registrations of their own, e.g. N040SB, so pick
  your aircraft in SkyDemon then.

The route saved is then the newest one, so SkyDemonConnect hands it to the
route plugin, the EFB app and the GTN like any route saved in SkyDemon. If
another tool, e.g. Navigraph's plugin for the G1000, already loaded
SimBrief's plan there, the MFD asks before replacing it, also at the
route's start unless the tool loaded it as the flight started: answer
**KEEP**. A SimBrief plan imported in MSFS's own EFB is the plan the G1000
loads from the EFB as the flight starts: at the route's start it is
replaced without asking. `-no-route` turns the routes off, for the
avionics, not the import, which only needs SkyDemon's routes folder.

## Names from openAIP

SkyDemon saves a route's points as positions, without names, and the sim
has no names for many of them, e.g. most VFR reporting points. With an
API key of your own, SkyDemonConnect looks the points up in the airports,
navaids and reporting points of [openAIP](https://www.openaip.net). This is
off without a key: SkyDemonConnect then sends nothing to openAIP.

To turn it on:

1. Log in to your openAIP account on [openaip.net](https://www.openaip.net),
   open your profile's **API Clients** page, request a client and copy its
   API key.
2. Save the key alone in a text file
   `%LOCALAPPDATA%\SkyDemonConnect\openaip-key.txt`, e.g. with Notepad, or
   set the environment variable `OPENAIP_API_KEY` to it, which goes first.
   There is no option for it: **Start with MSFS** would write the key into
   MSFS's `exe.xml` and its backups.
3. Restart SkyDemonConnect. The log says `route: names from openAIP on`,
   or `off` and why.

Each time a route is read, SkyDemonConnect tells the countries of its
points by the sim's airports near them: the countries of all within 30 km,
and that of the nearest within 300 km; an airport's ICAO code tells its
country, e.g. `ED` and `ET` Germany. For a territory, e.g. Jersey, it also
takes the country it belongs to, e.g. the United Kingdom, and for Kosovo
and Western Sahara the country whose ICAO codes their airports had, as
openAIP may list their data under either. The log says how many points
have no country. SkyDemonConnect takes the sim's airports from the list it
keeps for [VATSIM](#filing-on-vatsim), so until MSFS gave them once, there
are no names; the log says so.

It then looks for each point among openAIP's airports, navaids and
reporting points of its countries: for an aerodrome the airport within
1 NM, for a radio aid the VOR or NDB within 0.25 NM, for a reporting
point the one within 300 m, and for a point SkyDemon knows no type of, a
reporting point within 100 m; the nearest one each time. A town is kept
as your town, never matched to openAIP's, which has no towns, and one of
your own user waypoints as your point, also one right at a reporting
point: it gets its name [from SkyDemon](#names-of-your-user-waypoints).
A point gets the name in full, a reporting point's with its
airport's ICAO code, e.g. `ECHO (EDXY)`, and an ident of up to 5 letters
and digits: the ICAO code, the navaid's identifier, or the name made
short, e.g. `NOVEMBER 1` becomes `N1`, `Mühlwiese` `MUHLW`. The log lists
each point named and how far openAIP's position was from SkyDemon's. The
ICAO codes and the navaids' identifiers, not the idents made short, also
go in [VATSIM's form](#filing-on-vatsim) and
[SimBrief's page](#planning-in-simbrief).

In the G1000, the G3000 and the G3X Touch, a point the sim has no
facility for becomes a user waypoint
named by its ident instead of `VRP01` and the like, with a digit added
where two would be the same, e.g. `E2`, and so does the position the EFB
app sends to other avionics; airports, navaids and waypoints the sim has
stay the sim's. The EFB app's log shows the name in full below each
point, with `Names: © openAIP (www.openaip.net), CC BY-NC 4.0` below the
legs.

Such an ident may be the same as a real ICAO code or navaid identifier,
e.g. a reporting point named after a town with a VOR: the G1000's
Direct-To may then list both, while the flight plan has ours, as our user
waypoints have a region of their own. This is still to be checked in the
sim.

The names never hold the route back: it goes to the avionics and the EFB
app at once, with the names of openAIP's data kept, see below, and the
others follow when they come. A country's data not kept yet takes about
a second for each thousand airports, navaids or reporting points of it,
so the first time a country is flown in, the route goes out without
names, which take from seconds to about a minute, e.g. for the USA; once
kept, the route has them from its first answer on. They
don't make it a new route, so the G1000 doesn't offer it again for them.
So the idents depend on when the route came: the G1000 and the EFB app
each keep those they first got for a route, e.g. `VRP01` and the like when
the names came later, for as long as the route stays the same in the
flight, the EFB app while it stays the newest route, also when loaded or
sent again. The EFB app's log shows the full names below as they come. As
each asks on its own, the two may differ where names came in between.
When not all names came, e.g. offline, SkyDemonConnect asks again once
openAIP lets it, a minute later at the earliest, else after 5 minutes.

What is sent: only with a key, SkyDemonConnect asks openAIP's server
`api.core.openaip.net` for all airports, navaids and reporting points of
each country the route's points are in, by its two-letter code, e.g. `DE`,
never for an area or the points themselves, with your key, which ties the
requests to your openAIP account. The key goes to openAIP only, in a
header, and SkyDemonConnect never logs it or writes it anywhere.

openAIP's answers are kept in `%LOCALAPPDATA%\SkyDemonConnect\openaip`,
one file for each kind and country, a few MB for a large country, and
asked for again after 28 days, an AIRAC cycle; until there is an answer,
and offline, the names kept are used. Those fetched more than 90 days ago
are deleted when SkyDemonConnect starts, as are files left over for a day
from a write that broke off. An answer that can't be written, e.g. to a
full disk, is kept in memory while the route needs it, and not asked for
again meanwhile. A kind of a country of more than 50 pages of openAIP's,
50000 items, is used as kept and asked for again a day later, noted
while SkyDemonConnect runs only. SkyDemonConnect asks at most once a
second. When a request for a page fails, the next try within an hour
goes on from that page, keeping the pages before it in memory. After
openAIP refused the key it asks nothing for an hour, as it does after
openAIP's site blocked the request: the log then says so, with the title
of the page that Cloudflare, which guards the site, answered with. After
openAIP said too many requests came, it asks nothing for as long as
openAIP says, else 15 minutes. Without an answer and nothing kept, the
route has no names.

The names are openAIP's data, © openAIP,
[www.openaip.net](https://www.openaip.net), under its licence, which is
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/):
non-commercial use, with attribution. SkyDemonConnect ships none of it:
each user fetches it with their own key. SkyDemonConnect is not
affiliated with openAIP.

## Town names from GeoNames

A point picked on a town, which SkyDemon shows by the town's name, is
never matched to the sim's facilities or openAIP's, see
[How points are matched and named](#how-points-are-matched-and-named),
but gets a name from
[GeoNames](https://www.geonames.org), of one of its populated places
within 1 km of SkyDemon's point. Other points, also your own user
waypoints, get no name from GeoNames.

SkyDemonConnect looks in two lists. GeoNames' places of 500 people or
more are in `places.bin.gz` next to `SkyDemonConnect.exe`, as in the
release zip, so they work offline, without a key or an account. They
miss many villages and hamlets that SkyDemon names, so SkyDemonConnect
also fetches all populated places of a town's country from GeoNames, in
the background, as described below. For each town it looks in its
country's list where that is kept, else in the bundled one.

Of the places within 1 km it takes the nearest, e.g. one 31 m away, of
those as near a seat first, else by name, with a few exceptions for
GeoNames' administrative seats, its places that are the seat of a
capital, a state or a district (`PPLC`, `PPLG`, `PPLA`, `PPLA2`) or of a
municipality or the like (`PPLA3` to `PPLA5`):

- A seat at the nearest place, less than 50 m from it, is the town: GeoNames
  often has a municipality's seat at the position of one of its hamlets.
- A capital, a state's or a district's seat at most 150 m farther than
  the nearest place is the town, so that a town in a city isn't named by
  a part of it a little nearer. Where the nearest is a part of a place
  (`PPLX`), e.g. a city's old town or district, such a seat anywhere
  within 1 km is the town, and a municipality's seat at most 150 m
  farther: farther, the part may be a village of its own.
- A seat never gives way. GeoNames may have a municipality's seat apart
  from the village a map names, e.g. 110 m from it and 100 m nearer to
  SkyDemon's town: that town gets the municipality's name, as nothing
  GeoNames has tells it from the many seats that are the town.

A town without a place within 1 km keeps `TWN01` and the like, as does
every town without `places.bin.gz`, e.g. an exe copied without it, or
with one of an older format; the log then says once, at the start,
`route: town names from GeoNames off` and why, and nothing is fetched
either.

The names come as the route is read, with its first answer, also without
an openAIP key, and don't make it a new route. A town gets GeoNames' name
in full, made one line of at most 40 characters as openAIP's names are,
and an ident made short alike, a word of the spelling alphabet to its
letter too, e.g. `Mühlwiese an der Probe` becomes `MUHLW` and `Lima`
`L`, which the G1000 and the EFB app take as they take
[openAIP's](#names-from-openaip): the town's user waypoint is named by it,
with a digit added where two would be the same. The ident is no official
code, so [VATSIM's form](#filing-on-vatsim) and
[SimBrief's page](#planning-in-simbrief) keep the town's coordinates. The
log lists each town named, how far GeoNames' place was from SkyDemon's
point and which list it is from. The EFB app's log shows the name below
the point, with `Town names: © GeoNames (geonames.org), CC BY 4.0` below
the legs, after openAIP's credit when it names other points.

### The countries' places

A town's country is that of the nearest place of the bundled list
within 50 km, which SkyDemonConnect tells on this PC, without the sim's
airports; a town farther from any, e.g. far out at sea, has none, and
nothing is fetched for it. Near a border, where a place of another
country is less than 3 km farther than the nearest, the town is taken to
be in both. For each such country SkyDemonConnect fetches GeoNames' list
of it, e.g. `AT.zip` from
`https://download.geonames.org/export/dump/`, 1.5 MB for Austria, a few
tens of MB for the largest countries, and keeps its populated places,
reduced as the bundled ones and without those that are no more
(historical, abandoned or destroyed), about 200 kB for Austria.

This never holds the route back: it goes to the avionics and the EFB app
at once, with the names of the lists kept, and the names of a list
fetched follow when it came, as [openAIP's](#names-from-openaip) do, also
under the same route. openAIP's names don't wait for GeoNames' list, nor
GeoNames' for openAIP's data, and a route saved meanwhile gets both as
they come. So the first time a country is flown in, a town may
show the bundled list's name, or `TWN01`, at first, and the village's
name in the EFB app's log a few seconds later; as with openAIP's, the
G1000 and the EFB app keep the idents they first got for a route. Once
the list is kept, the route has the village's names from its first
answer on. A route without towns fetches nothing.

What is sent: only the country's two-letter code, in the file's name,
e.g. `AT.zip`, to GeoNames' download server `download.geonames.org`,
with `SkyDemonConnect/` and its version as the User-Agent; no key,
account, position or route. SkyDemonConnect fetches one country at a
time, at most one request a second. After an error it tries again after
5 minutes, after GeoNames refused a request (403) after an hour, and after
GeoNames said too many requests came (429) after as long as it says, else
15 minutes. After a request that timed out, as on a slow link (no
connection or no answer within 30 seconds, or a download not done within
15 minutes), or a download that broke off, it tries again after an hour,
twice as long each time again, up to a day; a connection refused at once,
as offline, is an error as above. After a download that can't be
written, e.g. to a full disk, it tries again after an hour. A country
GeoNames has no list of, or one that can't be used, e.g. larger than
128 MiB, is asked for again a day later; that is noted while
SkyDemonConnect runs only, so after a restart it is asked for again.

The lists are kept in `%LOCALAPPDATA%\SkyDemonConnect\geonames`, one file
for each country, e.g. `AT.bin.gz`, and fetched again after 28 days; until
then, and offline, the list kept is used, and without one the bundled
list. Those fetched more than 90 days ago are deleted when
SkyDemonConnect starts, as are files left over for a day from a download
or a write that broke off, e.g. `AT-123.zip.part` or `AT.bin.gz.456.tmp`.

The bundled places come from GeoNames' `cities500`, which is downloaded
when the release is built, so they are as new as the release. Both lists
are reduced to the places' names, positions, countries and kinds, e.g.
administrative seats: their data is © GeoNames,
[www.geonames.org](https://www.geonames.org), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), see
[NOTICE.md](../NOTICE.md). SkyDemonConnect is not affiliated with
GeoNames.

## Names of your user waypoints

SkyDemon's route file has only the position of a point that is one of your
own user waypoints, so the G1000 would name it `USR01` and the like.
SkyDemon keeps your user waypoints with their names in its `Waypoints`
folder, `SkyDemon\Waypoints` in your Documents folder, as GPX files whose
names end in `.userwaypoints.gpx`, e.g. `NoSync_SkyDemon
Waypoints.userwaypoints.gpx`. SkyDemonConnect reads all of them, up to 16
of 8 MiB each, when it starts and again when one is saved, added or
deleted, or, when one couldn't be read, e.g. an online-only OneDrive file
while the PC is offline, after a minute, then twice as long each time up
to 30 minutes. It names each point SkyDemon saved as a user waypoint by
the one of them nearest to it within 25 m. SkyDemon saves the route's
positions to a hundredth of a second of arc, the files' to 8 decimals of a
degree, so the two are within a metre; 25 m would still hold a position
rounded to a whole second. Other points, e.g. a town, a reporting point or
a point SkyDemon knows no type of, keep their names as above, also right
at one of your user waypoints. With `-routes`, the folder is the
`Waypoints` folder beside the nearest folder named `Routes` the given one
is in, else the one beside the given folder, as for the aircraft.

A user waypoint gets its name in full, made one line of at most 40
characters as openAIP's names are, and as its ident its identifier in
SkyDemon in capitals where it has one of up to 5 letters and digits, e.g.
`TST1`, else one made short from the identifier, else from the name, as
openAIP's are, e.g. `Test 1` becomes `TEST1`. Its category isn't used.
The G1000 and the EFB app take the ident as they take
[openAIP's](#names-from-openaip): the point's user waypoint is named by
it, with a digit added where two would be the same, and user waypoints
you made in the G1000 stay as they are. An identifier that is also a
real ICAO code or navaid identifier, e.g. `EDAC`, may make the G1000's
Direct-To list both, while the flight plan has yours. The ident is no
official code, so [VATSIM's form](#filing-on-vatsim) and
[SimBrief's page](#planning-in-simbrief) keep the point's coordinates.
The EFB app's log shows the name below the point, without a credit: the
names are yours.

The names come as the route is read, with its first answer, also without
an openAIP key or a network, and don't make it a new route. Should
SkyDemon write its file of user waypoints only after the route was
saved, e.g. for one just added or renamed, the route gets the name once
the file is written: the EFB app's log shows it, while the G1000 and the
EFB app keep the idents they first got for a route, as with openAIP's
names. The log says at the start
`route: names of your user waypoints in SkyDemon on`, with how many it
read of which file, or `off` and why, e.g. no folder, and for each route
which point is which of your user waypoints and how far it was, or how
far the nearest was.

## Plugin updates and turning routes off

After an update of SkyDemonConnect, the plugin is updated when its files or
its version changed, but not while MSFS runs, because MSFS only reads its
packages when it starts. It is updated as MSFS closes, also for a
restart right away, because SkyDemonConnect looks every second, so the
new plugin runs from the next start on. Until then, where its files
changed, the MFD and the EFB app say to quit MSFS; a plugin of a version
that didn't say so yet, as at the first update from one, says to restart
MSFS instead. If MSFS still runs an older plugin once the new one is
installed, they say to restart MSFS. If you quit SkyDemonConnect while
MSFS runs, or the update fails 10 times (the log says so), the update
waits until SkyDemonConnect next runs and MSFS is closed or closes.

A plugin of a newer SkyDemonConnect, e.g. of another copy sharing the
packages folder, is left alone: a pre-release, e.g. `v1.3.0-rc.1`, is
older than its release, and a development build after a release newer
than it. The log says so and what to do, and the MFD and the EFB app
don't ask to restart MSFS. Of the same version, this copy's files replace
others, e.g. damaged ones, or another development build's of that version.
A build without a version, e.g. of a clone without its tags, replaces any
plugin whose files differ, also a newer one.

`-no-route` turns the routes off: SkyDemonConnect stops handing out the
route, so the avionics, the GTN, the EFB app, VATSIM, Plan in SimBrief and
Save route for MSFS get none, and it no longer installs or updates the
plugin. A plugin already installed stays. The [import from
SimBrief](#importing-from-simbrief) still works, into the folder `-routes`
names, if given. To remove the plugin, delete the
`skydemon-connect-plugin` folder from the Community folder while MSFS is
closed, and start SkyDemonConnect with `-no-route` from then on; otherwise
it installs the plugin again.
