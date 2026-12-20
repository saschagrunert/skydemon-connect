# The EFB app

SkyDemonConnect's EFB app shows the route you last saved in SkyDemon on
this PC as a pilot log in every aircraft, loads its fuel and payload,
and makes a SkyDemon aircraft of the one in MSFS. It sends the route to
[other avionics](avionics.md#other-avionics), sets up the cockpit for it
there, and [imports from SimBrief](simbrief.md#importing-from-simbrief).
With GDL90 on and a target to send to, it also hands MSFS's METARs to
SkyDemonConnect, which sends them to SkyDemon, see
[Weather](reference.md#weather).

What the cockpit set-up sets at the route's start, and why it didn't, is
in [The cockpit set-up](cockpit-setup.md), how the route gets to the
avionics in [SkyDemon routes](routes.md#how-the-route-gets-there). See
also the [README](../README.md) and the [reference](reference.md).

- [What the page shows](#what-the-page-shows), with
  [the status line](#the-status-line)
- [The pilot log](#the-pilot-log): [in flight](#in-flight),
  [the nearest METAR](#the-nearest-metar),
  [how it follows the flight](#how-it-follows-the-flight) and
  [the block times](#the-block-times)
- [When SkyDemonConnect doesn't answer](#when-skydemonconnect-doesnt-answer)
- [News and warnings](#news-and-warnings)
- [Import latest SimBrief plan](#import-latest-simbrief-plan)
- [A flight without a route](#a-flight-without-a-route)
- [Fuel and payload](#fuel-and-payload):
  [the tanks](#which-tanks-the-fuel-goes-into),
  [the seats and the baggage](#which-station-each-payload-goes-onto),
  [loaded again](#loaded-again-as-changed-in-skydemon),
  [where the aircraft differ](#where-the-aircraft-differ)
- [Before takeoff](#before-takeoff)
- [Create SkyDemon aircraft](#create-skydemon-aircraft)

## What the page shows

SkyDemonConnect's package also brings the EFB app **SkyDemonConnect**, in
every aircraft. Its page puts first what you need now:

- **Before the flight:** the card **Plan** first, with **Import latest
  SimBrief plan**, **File on VATSIM** and **Plan in SimBrief**. Each has
  one line of what it did, or a hint. Of a plan with
  [several landings](routes.md#routes-with-several-landings), a row of
  its routes below the last two, e.g. **1 EDMK-EDNV** and
  **2 EDNV-EDMK**, picks the one they open with: the one picked is
  filled in; at first, the route handed out. Another one picked stays
  picked, also as the next route is handed out after a landing, until
  the file is saved anew or another file is the newest. A new save clears
  the previous status too. Tap the route handed out to follow it again.
  The status line names the route each opened,
  e.g. `SimBrief, route 2: opened in the PC's browser at 14:05Z; …`. See
  [Planning in SimBrief](simbrief.md#planning-in-simbrief). Then come
  the status line and the route. This lasts until the page moves on,
  below.
- **From the route's start on:** the status line first, then what the
  aircraft does now, the block times and the route. The card **Plan**
  comes further down, to file again. This starts once one of these
  happened in this flight, and lasts until the flight ends:
  - the app sent a route, by itself or with a tap;
  - the cockpit was set up, by the app or the route plugin;
  - the aircraft moved off blocks or has flown.
- **Tools**, at the page's end, closed: the
  [cockpit set-up's](cockpit-setup.md#the-switch) switch,
  [Create SkyDemon aircraft](#create-skydemon-aircraft), and at their end
  SkyDemonConnect's version, e.g. `SkyDemonConnect v0.9.1`. The version
  shows once SkyDemonConnect answered, until it stops answering.

<p>
<img src="images/efb/before-936.png" width="420"
alt="The EFB app on the tablet, 936 px wide, before the flight: the card
Plan with Import latest SimBrief plan, File on VATSIM and Plan in
SimBrief, and below them the two routes of a round trip to pick, 1
EDKB-EDFE picked and 2 EDFE-EDKB; the status line Not sent: a new route,
saved during the flight. Tap Send to avionics to replace the flight
plan, with Send to avionics; the route EDKB-EDFE with its pilot log; the
fuel and payload, which the cockpit set-up loads at the route's start,
5.6 NM away, with Load fuel and payload; and Tools">
<img src="images/efb/flight-936.png" width="420"
alt="The EFB app on the tablet, 936 px wide, in flight: the status line
with green dots, Handed to the avionics at 14:32Z and below it Cockpit
set 14:32Z; the ground speed, fuel, wind and heading, and below them the
nearest METAR, of Frankfurt/Main (EDDF), 14 NM away; the block times;
the pilot log with the legs flown in grey, their times passed, and the
ETAs and fuel left ahead; the fuel and payload; the card Plan; and
Tools">
</p>

Before the flight, a route saved during it, 5.6 NM from its start, then
in flight after the cockpit set-up at the route's start, on the tablet,
936 px wide, in portrait.

The page fills the EFB's window, whose size varies:

- On the tablet in the cockpit the window is 936 px wide and about
  1370 px high, in portrait. The page has one column there, and its text
  is as large as the EFB's own.
- In a narrower window the text is smaller, down to the size of a
  window 530 px wide.
- In a window 1140 px wide or more the page has two columns: the cards
  on the left, and on the right the route, what the aircraft does now
  and the block times. Before the flight they come in that order; from
  the route's start on, what the aircraft does now and the block times
  come first.
- The parts change places for the phase once a flight at most, and
  between one and two columns as the window's width changes, never
  during a tap.

A line with a triangle at its end shows more below it when tapped, and
hides it when tapped again. Each stays so until the flight ends.

<p>
<img src="images/efb/flight-1280.png" width="480"
alt="The EFB app in flight in a window 1280 px wide: on the left the
status line, the fuel and payload, the card Plan and Tools; on the right
what the aircraft does now with the nearest METAR, the block times and
the pilot log">
</p>

In flight in a window 1280 px wide: two columns.

### The status line

The status line says what happened by itself, each on its own line
after a dot:

- what was sent to the avionics and when, e.g.
  `Handed to the avionics at 14:32Z`, or that the newest route is
  [no route for this flight](#a-flight-without-a-route), e.g.
  `No route for this flight: your newest, EDDS-EDDP, starts 120 NM away`;
- what [the cockpit set-up](cockpit-setup.md) at the route's start set
  and when, also the route plugin's, e.g.
  `Cockpit set 14:32Z: ALT 2700, HDG/CRS 075, QNH 1018, COM DEL/ATIS, fuel and payload`.
  Tapped, it also says what it didn't set, see
  [What the MFD and the EFB app say](cockpit-setup.md#what-the-mfd-and-the-efb-app-say).

The dot is green where it went, amber where the aircraft didn't take
something, and grey else. **Send to avionics** is below the line only
while the route wasn't sent, e.g. one saved during the flight or away
from its start, or one the route plugin gave up on. Tapped, the line
also shows **Send again**. Either sends the route and sets up the
cockpit for it anew where it can, see
[Anew with a tap](cockpit-setup.md#anew-with-a-tap). The line of the
fuel and payload warns [before takeoff](#before-takeoff) where they
differ from SkyDemon's.

## The pilot log

The route is one line, its name, its first and last point, its level
and the fuel planned, e.g. `Ausflug · EDDK → EDLN · FL55 · fuel 120.0 L`.
The points are left out where the name, of any case, after a leading
`SimBrief `, is the first point's ident, a separator, `-`, `–`, `—`,
`→`, `>`, `_` or spaces, with spaces around it or not, and the last
point's ident, e.g. `EDDK-EDLN · FL55 · fuel 120.0 L`, or for a round
trip the one ident alone, e.g. `EDDK`. An ident counts only with a
letter in it. Any other name keeps the points, e.g. `EDLN-EDDK` flown
from EDDK, or `EDDK local`.

Below the line is a pilot log of six columns. Each cell has a second,
smaller line, and the fuel's a third in flight, so that it fits the
EFB's window, which doesn't scroll sideways:

| Heading             | Top line                      | Below                                                                                            |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------ |
| (point)             | the point's ident             | its full name, if any and not the ident again, and its position or its frequencies and elevation |
| Alt (ft), TAS (kt)  | the leg's altitude (ft or FL) | the true airspeed (kt)                                                                           |
| Trk (°M), Dist (NM) | the track                     | the distance (NM)                                                                                |
| Time                | the leg's time                | in flight, the time to go                                                                        |
| ETA, ATA            | in flight, the ETA            | the ATA of a point passed                                                                        |
| Fuel (L), Rem/left  | the leg's fuel                | the fuel planned to remain (rem), and in flight the fuel left                                    |

The fuel's heading names the route's fuel unit, e.g. `Fuel (kg)`, or
`Fuel (IG)` for imperial gallons, and the track's says `°T` where not
every track is magnetic. The full name of the sim's VOR or NDB that
openAIP doesn't name is MSFS's, e.g. `RODING` below `RDG`, see
[Names from the sim's navigation data](names.md#names-from-the-sims-navigation-data).

In detail:

- **The route's line, tapped:** which route of its file it is, e.g.
  `Route 2 of 3`, for a plan with
  [several landings](routes.md#routes-with-several-landings), the
  aircraft, the rules, and the cruise profile planned with: its
  airspeed, true or indicated as the profile has it, and fuel burn at
  the route's altitude, the climb and the descent.
- **Each leg** has its altitude, magnetic track, distance, to a tenth
  below 0.5 NM, and the profile's true airspeed at that altitude, an
  indicated one made true by 2 % per 1000 ft. Then come the time and
  fuel it takes in still air at that airspeed, with their totals in a
  last row, Total. The units are in the headings.
- **Alt** is the altitude of the leg to the point, not the altitude the
  G1000 crosses the point at, see [Altitudes](routes.md#altitudes), so
  the two may differ, e.g. 2,000 ft and 2,300 ft.
- **The point** is the airport, navaid or waypoint found as for the
  G1000, else the user waypoint named as there, e.g. `VRP01`, with its
  position below. It is still `VRP01` where a Direct-To made it `VRP03`
  in the G1000, see
  [How points are matched and named](names.md#how-points-are-matched-and-named).
- **Below the ident of a VOR or NDB** is its frequency.
- **Below the ident of an airport** are its tower's frequency, its
  ATIS's and its elevation, as MSFS has them, each COM frequency with
  three decimals, e.g. `TWR 118.750`. Without a tower, it is its
  [Radio](cockpit-setup.md#what-counts-as-the-fields-radio), as the
  cockpit set-up tunes it at a field without a CTAF or Unicom of its
  own, else the first of its CTAF, Unicom and Multicom, as `AFIS` where
  its name has `INFO` or `AFIS`, `RADIO` where it has `RADIO`, e.g.
  EDMK's `RADIO 124.005`. One MSFS lists twice, as a 25 kHz and as an
  8.33 kHz channel of the same frequency, shows by the
  [8.33 kHz channel](cockpit-setup.md#one-frequency-listed-twice-at-25-and-833-khz),
  e.g. EDAQ's `TWR 135.155`.
- **Below the leg's fuel** is the fuel planned to be left at each point,
  after the taxi fuel, in red below 0. The unusable fuel is still in it,
  as it is in the fuel on board the page shows in flight.
- **The fuel and payload** planned are in one line, with the takeoff
  mass, SkyDemon's aircraft's empty weight, the payload and the fuel
  less the taxi fuel, and its maximum, in red above it, e.g.
  `Fuel 301.0 L · Payload 418 kg · TOW 1,720 / 1,828 kg`, and
  `the aircraft differs` where SkyDemon's aircraft and the sim's do.
  Tapped, it shows each load, the endurance at the cruise burn after the
  taxi fuel and without the unusable fuel, and below them
  [where the aircraft differ](#where-the-aircraft-differ). Fuel of no
  known mass, e.g. in assumed litres, leaves the takeoff mass out.

### In flight

SkyDemon saves no winds with a route, so there is no heading or ground
speed planned. In flight the page fills them in from the aircraft
instead:

- the ground speed, the fuel on board and the fuel flow, MSFS's wind
  there and the heading to steer with it on the leg flown;
- for each waypoint ahead the time to it, the time there in UTC and the
  fuel left there, in red below 0, as the aircraft flies now, the fuel
  in the [unit the page shows it in](#the-unit-fuel-is-shown-in);
- the legs behind it turn grey, with the time each waypoint was passed,
  and the takeoff as ATD at the start.

### The nearest METAR

Below the line of the ground speed, fuel and wind is the nearest METAR
MSFS has, of a station within 30 NM of the aircraft, on the ground and
in flight. It shows from the engine start on, as that line does: the
station, named by its airport where MSFS has a name, how far it is, and
the METAR as MSFS gives it, without the station the line names already,
e.g. `METAR Memmingen (EDJA), 14 NM: 151150Z 04003KT 9999 FEW040 05/M01 Q1028`,
or `METAR EDJA, 14 NM: …` without a name, and `SPECI …` for a special
report. Without a METAR within 30 NM the line is left out.

Its wind is the station's, as an ATIS or a controller tells it; the line
above has MSFS's wind at the aircraft, which can differ, e.g. where a
weather injector sets the stations' winds and blends between them.

<details>
<summary>How the app looks up the METARs</summary>

While the line shows, from the engine start on, the EFB app looks up
every minute, also with GDL90 off, the METARs of up to 3 stations, at
the airports nearest the aircraft, of the 15 nearest at most; after a
search for them that failed, it waits 5 minutes. It takes those of each
[hand-over](reference.md#weather) too, keeps each station's latest for
30 minutes, and shows the nearest of them as the aircraft moves on.
Those it looks up for the line go nowhere else.

Of the METAR's text, a `METAR` or `SPECI` before it, which the line
starts with instead, the station the line names already and a closing
`=` are left out, its line breaks are joined, and it is cut at 200
characters.

</details>

### How it follows the flight

On the ground the pilot log stays on the first leg until the takeoff.
Then it goes on one leg after the other as the aircraft passes the
points, and never goes back. Where the avionics give MSFS's GPS their
next waypoint, it follows them too.

<details>
<summary>How it tells the leg flown, and its limits</summary>

On the ground the pilot log stays on the first leg until the takeoff, also
on a round trip taxiing near its last, and so does a route new to the page
before the aircraft was seen flying, e.g. as MSFS still places it as the
flight starts. Then it goes on one leg after the other: past a point once
beyond it along the leg, within 0.5 NM of it, or, after a turn within 2 NM
of it, once 3 NM on along the next leg, more than an orbit short of it
covers, or clearly nearer to that leg, at the time it came nearest; so a
route that comes back near an earlier leg, e.g. a figure of eight or an
out-and-back, goes on along the route. Until the aircraft first reached
the route away from its start, e.g. on a SID far off it, beyond a point
counts only within 5 NM of it, or once the aircraft tracked towards the
next point for 3 NM, e.g. after a Direct-To to it. More than 2 NM off the
leg, e.g. after a Direct-To, it goes on with a later leg once the aircraft
has tracked along it within 1 NM for 3 NM, which an orbit never does. It
never goes back, and moves on by one point at most a second, but for
joining a later leg, the GPS's next waypoint and a landing near the
destination, see below, which may leave out several. A point the aircraft
never came within 2 NM of, e.g. one a Direct-To left out, has no time, nor
has the start for a takeoff elsewhere. A route new to the page in the air
starts at its nearest leg, of those about as near the one the aircraft
tracks along, e.g. the last on final of a round trip, else the first;
more than 5 NM off every leg, e.g. on a SID or vectors, at the first,
until the aircraft reaches the route. Where MSFS has no position for the
aircraft, which it gives as 0°/0°, the leg and times passed stay. The
times and fuel predicted at the points ahead return with the position.

Where the avionics give MSFS's GPS their next waypoint, the pilot log
follows them too: as it changes to a later point of the route, by its
ident, its name or its name in the avionics, e.g. VRP01 for a user
waypoint, it goes on to the leg to it once that point is ahead,
within 90° of the aircraft's track, within 2 NM, or without a track, e.g.
as the GPS sequences a turn early or after a Direct-To, the points left
out without a time but those the aircraft came within 2 NM of; a route
new to it in the air starts at the leg to it, of a point named twice the
one nearest its nearest leg. Only where the GPS's last waypoint is the
point before it on the route; where it is no point of the route, or none,
e.g. after a Direct-To or a SID, only to the next point or the one after,
or to a leg within 5 NM: a plan of the departure and the destination
alone isn't the last leg. A waypoint the route hasn't, e.g. of a SID, a
STAR, an approach or a Direct-To off the route, or none, leaves it to the
geometry above, and an earlier point of the route, e.g. a missed
approach's fix, never moves it back. The aircraft leaving the route for a
STAR and an approach stays on the leg it was on, or the last one; landed
within 5 NM of the destination, once it was farther from it in that
flight, not on a circuit at the start of a round trip, it is on the last
leg, and the landing is the ATA there. The log on the PC says each change
of the leg flown and why, and the GPS's waypoints as the EFB reads them,
see [Troubleshooting](troubleshooting.md).

Known limits of the pilot log:

- A round trip picked up in the air near its airport, on a final more
  than 60° off its last leg, stays on its first leg.
- A landing not on the last leg, e.g. on an out-and-back turned back
  short of its far point, gets no ATA, unless within 5 NM of the
  destination.

</details>

### The block times

Below the pilot log the page notes the block times as they happen:
engine start, off blocks, takeoff, landing, on blocks and engine stop,
in the sim's UTC, and the flight and block time.

From a landing on, once on blocks with every engine stopped, and until
the aircraft flies again, also after the next engine start, the cockpit
set-up sets up the newest route at its start, see
[a turnaround](cockpit-setup.md#a-turnaround).

<details>
<summary>Which times count, and when they start anew</summary>

- **Started in the air:** the flight has no takeoff or times before it,
  also after a bounce or a touch and go.
- **Started on the runway** with the engine running: no engine start or
  off blocks. At parking with it running, off blocks still counts.
- **Lifting off,** as a helicopter may without taxiing, counts as moving
  off once the aircraft stayed up for 5 seconds or flew, at the
  lift-off, not as the sim's ground flag drops for a moment, e.g. as the
  aircraft settles.
- **Without an engine,** e.g. a glider, an aircraft has no engine start
  or stop and no off blocks; its takeoff, landing and on blocks count as
  any aircraft's, and its takeoff is the ATD at the route's start.
- **The next flight:** an engine start after an engine stop or on blocks
  starts the times anew, as does a takeoff after two minutes or more on
  blocks with the engine running, off blocks then when the aircraft last
  moved off, or lifted off, after a stand of two minutes or more, not
  after a shorter stop such as a run-up. Until that takeoff, e.g. after a
  long hold while taxiing in, the times stay those of the flight
  before. As both need an engine, two flights of a glider in one
  session share one set of times, from the first takeoff to the last
  landing.

</details>

## When SkyDemonConnect doesn't answer

The page says when SkyDemonConnect isn't answering, answers with an
error, or another program or an older SkyDemonConnect answers in its
place, whose routes it doesn't take, as the MFD does:

- **After three requests in a row failed** it says so, and the route's
  buttons go until it answers again. The route stays shown, e.g. its
  pilot log in flight, except one of the flight before, which goes. One
  or two failed, e.g. as the sim stalled, change nothing.
- **Without a route** it also says why, if SkyDemonConnect says, e.g.
  that SkyDemon routes are off.
- **When an answer can't be read,** a fault of SkyDemonConnect's, it
  says `SkyDemonConnect's route can't be read`. The route stays shown,
  but **Send to avionics**, **Load fuel and payload**, **File on
  VATSIM** and **Plan in SimBrief** go until one can be read.
- **Just after a flight has started,** until SkyDemonConnect's first
  answer about 15 seconds later, it says "Flight started: asking
  SkyDemonConnect for the route".

<img src="images/efb/routes-off-936.png" width="420"
alt="The EFB app with SkyDemon routes off: the status line
SkyDemonConnect: SkyDemon routes are off: tick them in Settings and
restart, the pilot log named EDKB (no route), where the aircraft
stands, and the fuel and payload, The aircraft's own: fuel 10.0 gal and
its mass">

With SkyDemon routes off in SkyDemonConnect's settings.

## News and warnings

In a flight, the page also shows what SkyDemonConnect tells by itself
while MSFS runs, in place of the tray's balloons, e.g. that an update
was downloaded or that openAIP refused the key: each once, as an EFB
notification: news for a while, and a warning, titled SkyDemonConnect,
until you dismiss it, also should the app load anew. What it didn't show
by the time MSFS closes, the tray tells then, and what it can't get, as
the routes aren't served, the tray tells at once; see
[Balloons and notices](reference.md#balloons-and-notices).

## Import latest SimBrief plan

The card **Plan**'s **Import latest SimBrief plan** imports your latest
SimBrief plan as the tray menu's item does, see
[Importing from SimBrief](simbrief.md#importing-from-simbrief), and
shows the route saved right away. It says the tray's text, of its
balloon or box: which plan it was and how old, its alternate, and first
a warning, `Check it is the plan you want: …`, for a plan over 12 hours
old, unless it is planned ahead and its off-block time is near, and for
one that departs more than 5 NM from where the aircraft stands on the
ground.

What each text means, and what to do, is in
[What the MFD and the EFB app say](troubleshooting.md#what-the-mfd-and-the-efb-app-say).

### A plan you changed in SkyDemon

Where you changed the plan `SimBrief.flightplan` holds already in
SkyDemon since, e.g. its fuel or payload, the card asks whether to
replace it, as the tray's box does, with two buttons in place of **File
on VATSIM** and **Plan in SimBrief**:

- **Replace with SimBrief's plan:** the route is SimBrief's plan anew,
  its fuel and payload too, yours kept as
  `SimBrief (your changes).flightplan`.
- **Keep mine,** or not answered within about 2 minutes: yours stays.

An answer refused for the moment, e.g. while another import runs, keeps
the buttons, to tap again, until the 2 minutes are up. A newer plan
replaces your changed route without asking, kept as
`SimBrief (your changes).flightplan`.

### Plans imported by themselves

A plan SkyDemonConnect
[imported by itself](simbrief.md#new-plans-by-themselves) the card says
for 30 minutes, after `New in SimBrief:`: which plan it saved, and as
which file, without its age, and where it kept your changed route;
first, as for **Import latest SimBrief plan**, the warning
`Check it is the plan you want: …` where it applies, e.g. where the
aircraft stands on the ground more than 5 NM from the plan's departure.

A plan made from your route by **Plan in SimBrief**, which
SkyDemonConnect leaves in SimBrief, it says alike, without
`New in SimBrief:`, e.g.
`SimBrief's plan EDDK-EDLN, made from your SkyDemon route, wasn't imported: your route stays. Import latest SimBrief plan brings it in.`:
nothing waits to replace your route.

## A flight without a route

As a flight starts on the ground, the newest route counts for it only
if it starts where the aircraft stands, within 5 NM of its first point,
as [at the route's start](routes.md#at-the-routes-start). A route saved
before the flight that starts elsewhere, e.g. the last flight's from
another airport, is no route for this flight, however old or new it is:

- The status line says so, e.g.
  `No route for this flight: your newest, EDDS-EDDP, starts 120 NM away`,
  with **Send to avionics** below it, which sends it all the same.
  Below 10 NM the distance has a tenth, e.g. `starts 5.4 NM away`.
- The pilot log doesn't show that route. It names the flight by its
  airports instead: where the aircraft stood, the nearest airport MSFS
  has within 5 NM, e.g. `EDDS (no route)`, and, once landed, the
  nearest airport within 5 NM of the touchdown, e.g.
  `EDDS → EDMA (no route)`. Where there is none, it says `no airport`,
  e.g. `EDDS → no airport (no route)`. It notes the
  [block times](#the-block-times) only. A flight without any route
  saved is named the same way.
- The fuel and payload show what the aircraft holds, in US gallons,
  without SkyDemon's plan, e.g.
  `The aircraft's own: fuel 10.0 gal · 871 / 1,111 kg`, the mass in red
  above the maximum. There is no **Load fuel and payload**, and no
  check [before takeoff](#before-takeoff).
- METARs are handed over only for the airports near the aircraft, see
  [Weather](reference.md#weather), and the
  [arrival presets](cockpit-setup.md#arrival-presets) preset nothing.
- The cockpit set-up sets up the airport where the aircraft stands, its
  QNH and COM radios alone, see
  [the cockpit set-up without a route](cockpit-setup.md#without-a-route).

<img src="images/efb/no-route-936.png" width="420"
alt="The EFB app on the tablet, 936 px wide, at EDDK before the flight:
the card Plan, with the two routes of the newest file to pick; the
status line No route for this flight: your newest, EDKB-EDFE, starts 5.6
NM away, with Send to avionics, and below it Cockpit set 14:32Z: QNH
1018, COM DEL/ATIS; the pilot log named EDDK (no route); and the fuel
and payload, The aircraft's own: fuel 10.0 gal and its mass">

At EDDK, 5.6 NM from the newest route's start: the cockpit set up for
EDDK. The card **Plan** stays first, as before a flight with a route.

The same happens where a route plugin loads the routes: the G1000, the
G3000 or the G3X Touch doesn't load such a route, as before, and its
MFD says
`SkyDemonConnect: No route for this flight: EDDS-EDDP starts 120 NM away`.
Once the aircraft has flown to its start, the EFB app says
`No route for this flight: your newest, EDDS-EDDP, starts here, but this flight began elsewhere. Shut down here, or save it again in SkyDemon, to use it`.

### When a route counts again

The route counts from then on, as any route does, once:

- it is saved again in SkyDemon, even unchanged, or another route is
  saved or imported, e.g. from SimBrief, during the flight: away from its
  start, it is offered then as any route saved during the flight, unless
  it was sent before, as the avionics hold it then;
- **Send to avionics** sends it: it stays counted, also as another route
  comes and goes;
- the aircraft gets to its start on the ground before it has flown,
  where it is sent or loaded by itself;
- a [turnaround](cockpit-setup.md#a-turnaround) at its start sets it up:
  the stand is the start then, by the same test.

As the flight starts, only the first route it gets can be no route for
it: a route that comes later counts, as one saved during the flight
does. Started in the air, the newest route counts, as before, e.g.
`Not sent: it starts 120 NM away`. While SkyDemonConnect is still
reading SkyDemon's routes, or can't read them, nothing is decided yet.

### In a turnaround

On blocks with every engine stopped, this is decided again, once: the
newest route counts for the next flight from the stand only if it starts
there, however old or new it is, e.g. not a route that ends here, such
as the one just flown, unless it starts here too, as a circuit does.
Where none does, all of the above holds from then on, the airport there
is set up, and a notification to tap **Send to avionics** for a route
that doesn't count is taken back. Where the newest route starts where
the flight flown began, e.g. a circuit, the airport there is set up
alone too, as the route isn't set up again by itself; a tap on
**Send to avionics** sets it up.

A takeoff after two minutes or more on blocks with the engine running,
which starts the block times anew, decides it again too, by where the
aircraft lifted off after the stand, but without a set-up, as it is in
the air: the route just flown no longer counts unless it starts there,
and a flight without a route is named by the stand's airport. Decided
only later, as SkyDemonConnect didn't answer at the takeoff, a route
saved since the takeoff counts, as one saved during the flight does,
and a touch and go since changes nothing. Where the newest route doesn't
count, the status line says how far from the takeoff it starts, as the
MFD does, not how far away it is as the aircraft flies on, e.g.
`No route for this flight: your newest, EDDS-EDDP, 40 NM from takeoff`,
and its notification to tap **Send to avionics** is taken back, as it is
in a turnaround. After such a takeoff, the G1000, the G3000 and the G3X
Touch ask about a route that counts and that they don't hold yet, e.g.
one that waited for its start, or one saved since, but not one loaded or
answered at the stand, unless saved again since. Where no route plugin
loads the routes, the EFB app offers such a route with a notification,
as one saved during the flight, unless it was sent:
`Not sent yet: EDDS-EDDP starts near where the aircraft took off. Tap Send to avionics to load it`,
or, for one that counts as saved again since the takeoff,
`Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan`.

The route just flown, its pilot log with its ATAs and its fuel and
payload, stays shown until the next takeoff, or until another route is
the newest; then the pilot log names the flight by the stand's airport,
e.g. `EDMA (no route)`. So it is also for a route made in flight, e.g. a
diversion.

### Moved on the ground

Moved within the flight more than 5 NM from where this was decided,
without having flown since, e.g. with MSFS's airport selection or slew,
it is decided again there: any route counts only if it starts within 5
NM of where the aircraft stands now, or once it is saved again or sent
with a tap after the move. A taxi rarely comes near 5 NM.

Where a set-up ran at the place left, the new place sets up once, as at
a start: the route that counts there, at its start, sent or loaded by
itself, else the airport alone. So it does where none ran, e.g. with the
avionics off, but a route's set-up that waits goes on waiting. So it is
once the aircraft turned around after a landing too: the new place is a
start as any, also for a route that starts where the aircraft first
took off since the flight began, its last turnaround, or its last
takeoff after a long stand on blocks with the engine running, or for one
saved in flight and not sent yet. A route sent before the move is
set up there without being sent again. Never in the air. While
SkyDemonConnect doesn't answer, or tells nothing yet, the move is
decided once it answers with a route, or that it has none.

## Fuel and payload

On the ground, **Load fuel and payload** puts the route's weight and
balance into the aircraft, also one with a G1000, whatever the engines
and the parking brake do. The
[cockpit set-up](cockpit-setup.md#fuel-and-payload) does the same by
itself at the route's start, but only with the engines off and the
parking brake set.

The button is below the line of the fuel and payload, with why, until
the aircraft has flown, and again once it slowed after a landing:

- where the set-up is off, didn't load them, e.g.
  `Fuel and payload not loaded: the parking brake is off`, or hasn't
  yet, e.g.
  `The cockpit set-up loads them at the route's start (5.6 NM away)` or
  `The G1000 loads them at the route's start`;
- where they differ [before takeoff](#before-takeoff).

Else tap the line to show it.

<img src="images/efb/before-expanded-936.png" width="420"
alt="The EFB app before the flight, with a route saved during the flight
away from its start, and three lines tapped: below the route's line
which of its file's routes it is, Route 1 of 2, the aircraft, the rules
and the cruise profile; below the fuel and payload each load with the
station it goes onto, the endurance, and Load fuel and payload, as the
cockpit set-up is off; and the Tools, with the switch Cockpit set-up:
off, Create SkyDemon aircraft and SkyDemonConnect's version">

The route's line, the fuel and payload, and **Tools** tapped, with the
cockpit set-up off.

### Which tanks the fuel goes into

The fuel planned, all tanks together, goes into the aircraft's main and
centre tanks first, then into its auxiliary, tip and external ones, each
group spread by the tanks' capacity, up to what they hold.

Aircraft with MSFS 2024's modular fuel system don't say which tank is
which: there it is spread over all of them.

<details>
<summary>When more is planned than the tanks hold</summary>

- **Unusable fuel:** a plan of more than they hold, by no more than the
  SkyDemon aircraft's unusable fuel, fills them as planned where they
  hold its usable fuel to all of it, as MSFS's tanks may hold the usable
  fuel only, e.g.
  `fuel 87.0 gal, full: SkyDemon's 92.0 gal less its 5.0 gal unusable`
  in the C182T, not loaded in part.
- **Fuel by mass** that the tanks hold all of as a volume, by SkyDemon's
  density of it, where the sim's fuel is lighter, fills them as planned
  too, e.g.
  `fuel 279.6 kg (92.0 gal), full: SkyDemon's 292.5 kg is 92.0 gal by its 0.84 kg/L`
  of a diesel where the sim's fuel weighs as Jet A.

</details>

### A SkyDemon aircraft with several tanks

A SkyDemon aircraft with more than one tank instead puts each tank's
fuel into the sim's tanks of its name, e.g. "Main Tanks" into the left
and right main tanks and "Tip Tanks" into the tips, in the groups' order
as above. Fuel more than its own tanks hold goes into the others as
above, and what none has room for isn't loaded; the page says both. The
page lists each tank with the sim's tanks it went into.

One made with [Create SkyDemon aircraft](#create-skydemon-aircraft) puts
each into the tank it was made of, also with the modular fuel system.

<details>
<summary>How the tanks' names are told, and when the fuel goes in by total</summary>

Names are told by whole words: main, centre or center, aux or auxiliary,
tip, and external, ext or drop, with left or right for that side's only,
e.g. "Left Main"; a name of a side alone, e.g. "Left Tank", is all that
side's tanks, its main first.

Where a tank with fuel planned has no such tanks in the sim, e.g.
"Auxiliary Fuel Tank" in an aircraft without, or of no such name, e.g.
"Ferry Tank", all fuel goes together as above, and the page says "by
total" with the tanks it had none for, or that the sim doesn't name its
tanks, as with the modular fuel system.

</details>

### The unit fuel is shown in

SkyDemon saves fuel in litres, or in kg for an aircraft that measures it
by mass; a route whose aircraft isn't in it nor in SkyDemon's `Aircraft`
folder doesn't say which, and the page shows the fuel as assumed litres.

The page, the set-up's lines and the log show fuel and its burns in the
unit SkyDemon shows the aircraft's in, to a tenth:

- e.g. `30.0 gal` for a Bonanza or a DA40 in US gallons,
  `25.0 imp gal (30.0 US gal)`, `120.5 L (31.8 gal)` for a DA20 in
  litres, `86.0 kg` or `190.0 lb`;
- in litres, or kg by mass, without the aircraft, where it doesn't say
  how it measures its fuel or for a unit it doesn't know.

By volume, the fuel on board in flight, each load, the burns and the
set-up's lines have the sim's US gallons in parentheses, except where
the fuel is shown in them; the one-line summaries, of the route and of
the fuel and payload, the before-takeoff warning, what a load's tanks
didn't hold, and what you changed since, in a set-up's line, don't.

### Which station each payload goes onto

Each payload goes onto the aircraft's station of its kind, found by
their names: pilot, front seat, rear seats left and right, baggage. A
row planned as one, e.g. "Front seats", "Pilots", "Crew", "Seats 1 & 2",
"Rear seats" or "Row 2", is split evenly over the row's two stations,
those of the row it numbers where the aircraft numbers them too.

The page shows which goes where, and which has no station in the
aircraft. On the ground the fuel and payload shown follow the aircraft
as it is now, e.g. after you changed its tanks or stations in its own
Mass and balance page, as **Load fuel and payload** loads them.

<details>
<summary>How the names of the seats and rows are told</summary>

- A "Front seat" beside a pilot planned apart goes onto the seat beside
  only.
- Names are told by whole words, e.g. "Autopilot" isn't the pilot, and a
  number right after a word counts, e.g. "Seat1".
- A first row, e.g. "Row 1", is the front seats, "Row 1 Left" the
  pilot's and "Row 1 Right" the copilot's, unless the names have the
  pilot's or a front seat apart, as SkyDemon's DA40 has "Pilot", "Front
  Passenger" and "Row 1 Left": then it is the row behind them.
- A route whose payloads are all named as the aircraft's stations are,
  one for each station, as one made with
  [Create SkyDemon aircraft](#create-skydemon-aircraft) has them, puts
  each onto the station of its name first, e.g. "Row 2" onto Row 2
  alone, not split over the rear seats.
- Elsewhere a load of no kind goes onto the station of its very name,
  e.g. "Station 3".

</details>

### Stations without a payload planned

A station the plan puts nothing on keeps the aircraft's own payload,
e.g. a default copilot of 170 lb: the page lists each with its weight,
and so does the message after loading. A seat beside a row planned as
one is emptied instead, e.g. a bench's third seat for "Row 2", as the
row's load stands for all of it.

### What the aircraft took

The app then reads back what the aircraft holds and says so: some aircraft,
e.g. with their own tablet for fuel and payload, keep theirs and take none.
Fuel planned for an aircraft without tanks the app can find isn't loaded,
which it says too. Below, while that message shows in the flight, until
the next Load, other loads planned or the flight's end, it shows what the
aircraft weighs now and its maximum, e.g. "The aircraft now weighs 1,121 of
1,200 kg", in red above the maximum.

### Loaded again as changed in SkyDemon

Changing only the fuel or payload in SkyDemon leaves the flight plan in
the avionics alone. If the cockpit set-up is waiting for power, it takes
the latest fuel and payload when the power comes on.

After the set-up, if you save the route again with other fuel or
payload, e.g. full tanks, the EFB app loads them again at the route's
start. It says what it loaded, e.g.
`Fuel and payload loaded again at 14:40Z, changed in SkyDemon: fuel 140.0 L (37.0 gal); payload on 3 stations`,
which the log says too. This happens only:

- before the aircraft has flown, or in a
  [turnaround](cockpit-setup.md#a-turnaround) after the set-up there;
- with the cockpit set-up on, the engines off and the parking brake set;
- where you changed none of them since the app last set up or loaded
  them in this flight, by the set-up, **Load fuel and payload** or such
  a load before, with the limits in
  [Fuel and payload you changed](cockpit-setup.md#fuel-and-payload-you-changed);
- where the app sets up the cockpit, not where a route plugin does.

Fuel or payload you changed since stays: the line of the fuel and
payload then says why not, e.g.
`SkyDemon's fuel and payload changed: not loaded again, you changed them since (fuel 25.0 gal, was 20.0 gal)`,
with **Load fuel and payload** below it.

Saved while a load still reads back, it waits for its end. A tap on
**Load fuel and payload** while they are loaded again says
`Being loaded again, as changed in SkyDemon` and loads nothing more.

### MSFS's Mass and balance app

MSFS 2024's own EFB app **Mass and balance** plans with its own seat
occupants, e.g. 170 lb on each front seat, and still shows them after a
Load, which doesn't set them; its total mass and its fuel follow what the
aircraft holds, as does the line of what it weighs above. Its **LOAD
AIRCRAFT** puts its own plan into the aircraft, in place of SkyDemon's.

### Where the aircraft differ

Below the fuel and payload, tapped, the page lists where the SkyDemon
aircraft the route is planned with and the aircraft in the sim differ, so that a
profile made for another variant, e.g. a DA40 NG's envelope up to 1,280 kg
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

## Before takeoff

As the aircraft taxies out from the route's start, faster than 5 kt and
before it has flown, the EFB app checks whether the fuel and payload it
holds are SkyDemon's, as the page shows them, also with the cockpit
set-up off. It checks once a flight, and once more after each
[turnaround](cockpit-setup.md#a-turnaround), not as it taxies in, and
after MSFS moved the aircraft to another airport on the ground.

Where they differ by more than 2 %, as
[the aircraft check](#where-the-aircraft-differ) counts it, the fuel
less up to the taxi fuel planned, which may be burnt by then, a
notification warns, and the line of the fuel and payload says so
instead, in amber, with **Load fuel and payload** below it, e.g.
`Before takeoff: the aircraft holds 80.0 L of fuel, SkyDemon plans 120.0 L`.
Fuel in assumed litres isn't compared, nor a route that is
[no route for this flight](#a-flight-without-a-route).

Once the fuel and payload are loaded after that, or the route is saved
again in SkyDemon with others, the line goes, or says what differs then,
without another notification. It doesn't follow what you change in
MSFS's own fuel and payload settings. It goes with the takeoff.

<img src="images/efb/taxi-936.png" width="420"
alt="The EFB app on the tablet, 936 px wide, taxiing out: the status
line with a green dot, Handed to the avionics at 14:32Z, and below it
with an amber dot, Cockpit set 14:32Z: ALT 2500, HDG/CRS 125, QNH 1018,
COM CTAF/GUARD; not taken: NAV1; the ground speed of 8 kt, and below it
the nearest METAR, of Koln/Bonn (EDDK), 5.9 NM away; the block times
with the engine start at 14:35Z and off blocks at 14:37Z; and the line
of the fuel and payload in amber, Before takeoff: the aircraft holds
80.0 L of fuel, SkyDemon plans 140.0 L, with Load fuel and payload">

Taxiing out with 80 L of the 140 L planned, the parking brake having
been off at the start.

## Create SkyDemon aircraft

**Create SkyDemon aircraft**, in the EFB app's **Tools**, makes a starter
SkyDemon aircraft of the aircraft loaded in MSFS, for one you have no
SkyDemon aircraft of yet: it fills in what MSFS knows, so that you type
less, and says what still needs the aircraft's handbook. It needs no
route, but needs SkyDemon routes on.

1. Tap **Tools**, then **Create SkyDemon aircraft**. The page says which
   file it made, and lists what came from where; no balloon on the PC
   follows, as MSFS runs.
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
makes no second file, and says when the first was made, e.g.
`Created on the PC at 14:02Z: see the file there`, and another aircraft
is made only 2 seconds after the last, 30 an hour at most. Where none
is made, the page says why, e.g. that MSFS gives no registration, or
that the folder can't be written: SkyDemonConnect writes into neither
folder while it is a link, such as a junction.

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
- the fuel: AvGas 100LL for a piston engine, Jet A for a turbine and
  for a diesel, a piston engine whose fuel weighs 6.4 lb per gallon or
  more; for another engine type, by the fuel's weight. A fuel weight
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
ceiling, at least 10,000 ft, and 2,000 ft as the default level.

MSFS doesn't know the rest, and the file shows it rather than guess:
every lever arm is 0 and the envelope empty, so that SkyDemon's weight
and balance means nothing until the handbook's arms and envelope are in;
the climb, descent and cruise performance are placeholders, and the glide
speed and ratio 0, as are the minimum runway length and the colour and
markings.

</details>

The equipment comes from SimBrief, if at all. With a SimBrief user set
up in **Settings…** in the tray menu, see
[Importing from SimBrief](simbrief.md#importing-from-simbrief), each tap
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

<!-- Links to the sections that moved to cockpit-setup.md land here, which
points there. -->

<a id="anew-with-a-tap"></a><a id="a-turnaround"></a>
<a id="a-restarted-flight"></a><a id="arrival-presets"></a>
<a id="the-cockpit-set-up-without-a-route"></a>

## The cockpit set-up at the route's start

At the route's start the avionics' plugin or the EFB app sets up the
cockpit for the route: the fuel and payload, the radios, the heading bug
and courses, the altimeter and the autopilot's altitude. What it sets,
when, and why it may not is in [The cockpit set-up](cockpit-setup.md),
with [Anew with a tap](cockpit-setup.md#anew-with-a-tap),
[a turnaround](cockpit-setup.md#a-turnaround),
[a restarted flight](cockpit-setup.md#a-restarted-flight),
[without a route](cockpit-setup.md#without-a-route) and the
[arrival presets](cockpit-setup.md#arrival-presets).
