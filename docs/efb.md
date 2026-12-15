# The EFB app and the cockpit set-up

SkyDemonConnect's EFB app shows the route you last saved in SkyDemon on
this PC as a pilot log in every aircraft, loads its fuel and payload,
and makes a SkyDemon aircraft of the one in MSFS. At the route's start
the avionics' plugin or the EFB app also sets up the cockpit for it.
With GDL90 on, the EFB app also hands MSFS's METARs to SkyDemonConnect,
which sends them to SkyDemon, see [Weather](reference.md#weather).
How the route gets there is in
[SkyDemon routes](routes.md#how-the-route-gets-there); the EFB app sends
it to [other avionics](avionics.md#other-avionics) and
[imports from SimBrief](simbrief.md#importing-from-simbrief). See also
the [README](../README.md) and the [reference](reference.md).

- [The EFB app](#the-efb-app): its pilot log,
  [a flight without a route](#a-flight-without-a-route),
  [fuel and payload](#fuel-and-payload) and
  [Create SkyDemon aircraft](#create-skydemon-aircraft)
- [The cockpit set-up at the route's start](#the-cockpit-set-up-at-the-routes-start),
  the [arrival presets](#arrival-presets) and the check
  [before takeoff](#before-takeoff)

## The EFB app

SkyDemonConnect's package also brings the EFB app **SkyDemonConnect**, in
every aircraft. Its page puts first what you need now:

- **Before the flight:** the card **Plan** first, with **Import latest
  SimBrief plan**, **File on VATSIM** and **Plan in SimBrief**. Each has
  one line of what it did, or a hint. Then come the status line and the
  route. This lasts until the page moves on, below.
- **From the route's start on:** the status line first, then what the
  aircraft does now, the block times and the route. The card **Plan**
  comes further down, to file again. This starts once one of these
  happened in this flight, and lasts until the flight ends:
  - the app sent a route, by itself or with a tap;
  - the cockpit was set up, by the app or the route plugin;
  - the aircraft moved off blocks or has flown.
- **Tools**, at the page's end, closed: the
  [cockpit set-up's](#the-cockpit-set-up-at-the-routes-start) switch,
  [Create SkyDemon aircraft](#create-skydemon-aircraft), and at their end
  SkyDemonConnect's version, e.g. `SkyDemonConnect v0.9.1`. The version
  shows once SkyDemonConnect answered, until it stops answering.

<p>
<img src="images/efb/before-936.png" width="420" alt="The EFB app on the tablet, 936 px wide, before the flight: the card Plan with Import latest SimBrief plan, File on VATSIM and Plan in SimBrief; the status line Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan, with Send to avionics; the route EDKB-EDFE with its pilot log; the fuel and payload, which the cockpit set-up loads at the route's start, 5.6 NM away, with Load fuel and payload; and Tools">
<img src="images/efb/flight-936.png" width="420" alt="The EFB app on the tablet, 936 px wide, in flight: the status line with green dots, Handed to the avionics at 14:32Z and below it Cockpit set 14:32Z; the ground speed, fuel, wind and heading, and below them the nearest METAR, of Frankfurt/Main (EDDF), 14 NM away; the block times; the pilot log with the legs flown in grey, their times passed, and the ETAs and fuel left ahead; the fuel and payload; the card Plan; and Tools">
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

The status line says what happened by itself, each on its own line
after a dot:

- what was sent to the avionics and when, e.g.
  `Handed to the avionics at 14:32Z`, or that the newest route is
  [no route for this flight](#a-flight-without-a-route), e.g.
  `No route for this flight: your newest, EDDS-EDDP, starts 120 NM away`;
- what [the cockpit set-up](#the-cockpit-set-up-at-the-routes-start) at
  the route's start set and when, also the route plugin's, e.g.
  `Cockpit set 14:32Z: ALT 2700, HDG/CRS 075, QNH 1018, COM DEL/ATIS, fuel and payload`.
  Tapped, it also says what it didn't set.

The dot is green where it went, amber where the aircraft didn't take
something, and grey else. **Send to avionics** is below the line only
while the route wasn't sent, e.g. one saved during the flight or away
from its start, or one the route plugin gave up on. Tapped, the line
also shows **Send again**. Either sends the route and sets up the
cockpit for it anew where it can, see [Anew with a tap](#anew-with-a-tap).
The line of the fuel and payload warns [before takeoff](#before-takeoff)
where they differ from SkyDemon's.

<p>
<img src="images/efb/flight-1280.png" width="480" alt="The EFB app in flight in a window 1280 px wide: on the left the status line, the fuel and payload, the card Plan and Tools; on the right what the aircraft does now with the nearest METAR, the block times and the pilot log">
</p>

In flight in a window 1280 px wide: two columns.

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

- below the route's line, tapped: which route of its file it is, e.g.
  `Route 2 of 3`, for a plan with
  [several landings](routes.md#routes-with-several-landings), the
  aircraft, the rules, and the cruise profile planned with: its
  airspeed, true or indicated as the profile has it, and fuel burn at the
  route's altitude, the climb and the descent;
- each leg with its altitude (**Alt**, that of the leg to the point,
  not the altitude the G1000 crosses the point at, see
  [Altitudes](routes.md#altitudes), so the two
  may differ, e.g. 2000 ft and 2300 ft), magnetic track, distance, to a
  tenth below 0.5 NM, and the profile's true airspeed at that altitude, an
  indicated one made true by 2 % per 1000 ft, to the airport, navaid or
  waypoint found as for the G1000, else to the user waypoint named as
  there, e.g. `VRP01`, with its position below (still `VRP01` where a
  Direct-To made it `VRP03` in the G1000, see
  [How points are matched and named](names.md#how-points-are-matched-and-named)),
  and the time and fuel it takes in still air at that airspeed, with
  their totals in a last row, Total; the units are in the headings;
- below the ident of a VOR or NDB its frequency, and of an airport its
  tower's frequency, else its Radio, as the
  [cockpit set-up](#the-cockpit-set-up-at-the-routes-start) tunes it at
  a field without a CTAF or Unicom of its own, else the first of its
  CTAF, Unicom and Multicom, as `AFIS` where its name has `INFO` or `AFIS`, `RADIO`
  where it has `RADIO`, e.g. EDMK's `RADIO 124.005`, its ATIS's and its
  elevation, as MSFS has them, each COM frequency with three decimals,
  e.g. `TWR 118.750`; one MSFS lists twice, as a 25 kHz and as an 8.33
  kHz channel of the same frequency, by the 8.33 kHz channel, see
  [Cockpit set-up](#the-cockpit-set-up-at-the-routes-start), e.g. EDAQ's
  `TWR 135.155`;
- the fuel planned to be left at each point, after the taxi fuel, below
  the leg's fuel, in red below 0;
- the fuel and payload planned in one line, with the takeoff mass,
  SkyDemon's aircraft's empty weight, the payload and the fuel less the
  taxi fuel, and its maximum, in red above it, e.g.
  `Fuel 301.0 L · Payload 418 kg · TOW 1,720 / 1,828 kg`, and
  `the aircraft differs` where SkyDemon's aircraft and the sim's do;
  tapped, each load, the endurance at the cruise burn after the taxi
  fuel, and below them where the aircraft differ, see
  [Fuel and payload](#fuel-and-payload). Fuel of no known mass, e.g. in
  assumed litres, leaves the takeoff mass out.

SkyDemon saves no winds with a route, so there is no heading or ground
speed planned. In flight the page fills them in from the aircraft
instead: the ground speed, the fuel on board and the fuel flow, MSFS's
wind there and the heading to steer with it on the leg flown, and for
each waypoint ahead the time to it, the time there in UTC and the fuel
left there, in red below 0, as the aircraft flies now, the fuel in the
unit the page shows it in, see [Fuel and payload](#fuel-and-payload);
the legs behind it turn grey, with the time each waypoint was passed,
and the takeoff as ATD at the start.

Below that line is the nearest METAR MSFS has, of a station within 30
NM of the aircraft, on the ground and in flight. It shows from the
engine start on, as the line above does: the station, named by its
airport where MSFS has a name, how far it is, and the METAR as MSFS
gives it, e.g.
`METAR Memmingen (EDJA), 14 NM: EDJA 151150Z 04003KT 9999 FEW040 05/M01 Q1028`,
or `METAR EDJA, 14 NM: …` without a name. Of the METAR's text, a
`METAR` or `SPECI` before it and a closing `=` are left out, its line
breaks are joined, and it is cut at 200 characters. Its wind is the
station's, as an ATIS or a controller tells it; the line above has
MSFS's wind at the aircraft, which can differ, e.g. where a weather
injector sets the stations' winds and blends between them. Without a
METAR within 30 NM the line is left out.

While the line shows, from the engine start on, the EFB app looks up
every minute, also with GDL90 off, the METARs of the 3 airports nearest
the aircraft that have one, of the 15 nearest at most; after a search
for them that failed, it waits 5 minutes. It takes those of each
[hand-over](reference.md#weather) too, keeps each station's latest for
30 minutes, and shows the nearest of them as the aircraft moves on.
Those it looks up for the line go nowhere else.

<details>
<summary>How the pilot log follows the flight, and the block times</summary>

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
aircraft, which it gives as 0°/0°, nothing moves.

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

<a id="the-block-times"></a>Below, it notes the block times as they
happen: engine start, off blocks, takeoff, landing, on blocks and engine
stop, in the sim's UTC, and the flight and block time. A flight
started in the air has no takeoff or times before it, also after a
bounce or a touch and go, and one started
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
first takeoff to the last landing. From a landing on, once on blocks
with every engine stopped, and until the aircraft flies again, also
after the next engine start, the cockpit set-up sets up the newest route
at its start, see [a turnaround](#a-turnaround).

Known limits of the pilot log:

- A round trip picked up in the air near its airport, on a final more
  than 60° off its last leg, stays on its first leg.
- A landing not on the last leg, e.g. on an out-and-back turned back
  short of its far point, gets no ATA, unless within 5 NM of the
  destination.

</details>

The page says when SkyDemonConnect isn't answering, answers with an
error, or another program or an older SkyDemonConnect answers in its
place, whose routes it doesn't take, as the MFD does: after three
requests in a row failed, when the route's buttons go until it answers
again, while the route stays shown, e.g. its pilot log in flight, but
for one of the flight before, which goes; one or two, e.g. as the sim
stalled, change nothing. It
also says why it has no route, if SkyDemonConnect says, e.g. that
SkyDemon routes are off. When an answer can't be read, a fault of
SkyDemonConnect's, it says `SkyDemonConnect's route can't be read`: the
route stays shown, but **Send to avionics**, **Load fuel and payload**,
**File on VATSIM** and **Plan in SimBrief** go until one can be read.
Just after a flight has started, until
SkyDemonConnect's first answer about 15 seconds later, it says "Flight
started: asking SkyDemonConnect for the route".

<img src="images/efb/routes-off-936.png" width="420" alt="The EFB app with SkyDemon routes off: the status line SkyDemonConnect: SkyDemon routes are off: tick them in its tray's Settings, the pilot log named EDKB (no route), where the aircraft stands, and the fuel and payload, The aircraft's own: fuel 10.0 gal and its mass">

With SkyDemon routes off in SkyDemonConnect's settings.

In a flight, it also shows what SkyDemonConnect tells by itself while
MSFS runs, in place of the tray's balloons, e.g. that an update was
downloaded or that openAIP refused the key: each once, as an EFB
notification titled SkyDemonConnect, news for a while and a warning
until you dismiss it, also should the app load anew. What it didn't
show by the time MSFS closes, the tray tells then, and what it can't
get, as the routes aren't served, the tray tells at once; see
[Tray icon](reference.md#tray-icon).

Its card **Plan**'s **Import latest SimBrief plan** imports your latest
SimBrief plan as the tray menu's item does, see
[Importing from SimBrief](simbrief.md#importing-from-simbrief), and shows the route
saved right away. It says the tray's text, of its balloon or box: which plan
it was and how old, its alternate, and first a warning,
`Check it is the plan you want: …`, for a plan over 12 hours old, but
not one planned ahead, whose off-block time is near, or one that departs
elsewhere than where the aircraft stands. Where you changed the plan
`SimBrief.flightplan` holds already in SkyDemon since, e.g. its fuel or
payload, the card asks whether to replace it, as the tray's box does,
with two buttons, **Replace with SimBrief's plan** and **Keep mine**, in
place of **File on VATSIM** and **Plan in SimBrief**: replaced, the
route is SimBrief's plan anew, its fuel and payload too, yours kept as
`SimBrief (your changes).flightplan`; kept, or not answered within
about 2 minutes, yours stays. An answer refused for the
moment, e.g. while another import runs, keeps the buttons, to tap
again, until the 2 minutes are up. A newer plan replaces your changed
route without asking, kept as `SimBrief (your changes).flightplan`. A plan
SkyDemonConnect [imported by itself](simbrief.md#new-plans-by-themselves)
the card says for 30 minutes, after `New in SimBrief:`: which plan it
saved, and as which file, without its age or a warning, and where it
kept your changed route. A plan made from your route by **Plan in
SimBrief**, which SkyDemonConnect leaves in SimBrief, it says alike,
without `New in SimBrief:`, e.g.
`SimBrief's plan EDDK–EDLN, made from your SkyDemon route, wasn't imported: your route stays. Import latest SimBrief plan brings it in.`:
nothing waits to replace your route. What each text means,
and what to do, is in
[What the MFD and the EFB app say](troubleshooting.md#what-the-mfd-and-the-efb-app-say).

### A flight without a route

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
  [arrival presets](#arrival-presets) preset nothing.
- The cockpit set-up sets up the airport where the aircraft stands, see
  below.

The same happens where a route plugin loads the routes: the G1000, the
G3000 or the G3X Touch doesn't load such a route, as before, and its
MFD says
`SkyDemonConnect: No route for this flight: EDDS-EDDP starts 120 NM away`.
The route counts from then on, as any route does, once:

- it is saved again in SkyDemon, even unchanged, or another route is
  saved or imported, e.g. from SimBrief, during the flight;
- **Send to avionics** sends it: it stays counted, also as another route
  comes and goes;
- the aircraft gets to its start on the ground before it has flown,
  where it is sent or loaded by itself;
- a [turnaround](#a-turnaround) at its start sets it up: the stand is
  the start then, by the same test.

As the flight starts, only the first route it gets can be no route for
it: a route that comes later counts, as one saved during the flight
does. Started in the air, the newest route counts, as before, e.g.
`Not sent: it starts 120 NM away`. While SkyDemonConnect is still
reading SkyDemon's routes, or can't read them, nothing is decided yet.

- **In a turnaround,** on blocks with every engine stopped, this is
  decided again, once: the newest route counts for the next flight from
  the stand only if it starts there, however old or new it is, e.g. not
  a route that ends here, such as the one just flown, unless it starts
  here too, as a circuit does. Where none does, all of the above holds from
  then on, and the airport there is set up, see below. The route just
  flown, its pilot log with its ATAs and its fuel and payload, stays
  shown until the next takeoff, or until another route is the newest;
  then the pilot log names the flight by the stand's airport, e.g.
  `EDMA (no route)`. So it is also for a route made in flight, e.g. a
  diversion.
- **Moved on the ground** within the flight, more than 5 NM from where
  this was decided, without having flown since, e.g. with MSFS's
  airport selection or slew, it is decided again there: any route
  counts only if it starts within 5 NM of where the aircraft stands
  now, or once it is saved again or sent with a tap after the move. A
  taxi rarely comes near 5 NM. Where a set-up ran at the place left, the new place
  sets up once, as at a start: the route that counts there, at its
  start, sent or loaded by itself, else the airport alone. Where none
  ran, a route's set-up that waits goes on waiting. Never in the air.
  While SkyDemonConnect doesn't answer, or tells nothing yet, the move
  is decided once it answers with a route, or that it has none.

<img src="images/efb/no-route-936.png" width="420" alt="The EFB app on the tablet, 936 px wide, at EDDK before the flight: the card Plan; the status line No route for this flight: your newest, EDKB-EDFE, starts 5.6 NM away, with Send to avionics, and below it Cockpit set 14:32Z: QNH 1018, COM DEL/ATIS; the pilot log named EDDK (no route); and the fuel and payload, The aircraft's own: fuel 10.0 gal and its mass">

At EDDK, 5.6 NM from the newest route's start: the cockpit set up for
EDDK. The card **Plan** stays first, as before a flight with a route.

<a id="the-cockpit-set-up-without-a-route"></a>**The cockpit set-up
without a route:** where no route counts for the flight as it starts,
in a turnaround or after a move on the ground, because the newest
starts elsewhere or none was saved, the
[cockpit set-up](#the-cockpit-set-up-at-the-routes-start) sets up the
airport where the aircraft stands, the nearest MSFS has within 5 NM of
it, with the rules of a VFR route, as a flight without a route is most
likely VFR:

- the altimeter to QNH, and the COM radios and their receive, as at a
  route's departure, see its step 2. COM1's active goes to the first
  you call there, e.g. its Delivery, and its standby to the next, e.g.
  its Ground. Only at an airport with a Tower, CTAF, Unicom or Radio,
  its FSS named after it, alone, without a Delivery, Apron or Ground
  of its own frequency, does its FIS come next on standby, e.g. at EPZG
  `COM1 standby FIS 126.300: EPZG's POZNAN INFORMATION, of the sim's airport data`,
  else openAIP's, see [The FIS of an airport](names.md#the-fis-of-an-airport),
  else the next
  of the VFR order, e.g. its Approach. COM2 goes to its ATIS, else to
  guard;
- nothing of a route's: no autopilot altitude, heading bug, course, NAV
  or ADF, nor the fuel and payload or the fuel totalizer.

It sets them as for a route, by the same rules: with the switch on, once
at the flight's start, once in each turnaround and once after each
move, on the ground, not after the aircraft has flown, not taxiing,
waiting for the avionics' power, read back and read again 10 and 60
seconds later; never in the air. Not with SkyDemon routes off in
SkyDemonConnect's settings, as the switch can't be turned then. Its
lines start with the airport and why, e.g.
`For EDDS, without a route: your newest route starts 120 NM away`,
`For EDDS, without a route: no SkyDemon route on this PC`, or in a
turnaround
`For EDMA, without a route: after the landing at EDMA, on blocks with the engine stopped`;
the status line says e.g. `Cockpit set 14:32Z: QNH 1018, COM DEL/ATIS`
at EDDS, with its Delivery and ATIS, and the MFD
`SkyDemonConnect: Cockpit set: QNH 1018, COM DEL/ATIS`. The route
plugin sets it up where it loads the routes, else the EFB app. Without
an airport within 5 NM it sets nothing, and says
`Cockpit not set up: no airport where the aircraft stands`.

- **Send to avionics** with no route for the flight sends the route and
  sets up the airport anew, all of it, as a tap does, e.g. to have QNH
  and the frequencies anew:
  `For EDDS, without a route: set up anew with a tap on Send`. Tapped
  while the set-up still waits, e.g. as the aircraft taxies, it sets up
  once that ends. The route's own set-up comes once the aircraft gets
  to its start on the ground, before it has flown, keeping what you
  changed since, as below. Tapped in flight, nothing is set up anew, as
  for any route.
- A route that comes to count at the stand, saved or imported there,
  sets up as at its start, all of a route's: of what the set-up of the
  airport set, what you changed since stays yours, as for a route saved
  again, e.g.
  `COM1 122.500 stays, not set to 121.855: you changed it after the set-up`.
  A tap on **Send again** at the route's start sets up all of it anew,
  as any tap.

### Fuel and payload

On the ground, **Load fuel and payload** puts the route's weight and
balance into the aircraft, also one with a G1000, as the
[cockpit set-up](#the-cockpit-set-up-at-the-routes-start) does by itself at
the route's start, with the engines off and the parking brake set. It is
below the line of the fuel and payload, with why, until the aircraft
has flown, and again once it slowed after a landing, where the set-up is off,
didn't load them, e.g. `Fuel and payload not loaded: the parking brake is off`,
or hasn't yet, e.g. `The cockpit set-up loads them at the route's start (5.6 NM away)`
or `The G1000 loads them at the route's start`, and where they differ
[before takeoff](#before-takeoff); else tap the line to show it:

- The fuel planned, all tanks together, goes into the aircraft's main and
  centre tanks first, then into its auxiliary, tip and external ones, each
  group spread by the tanks' capacity, up to what they hold. More than
  they hold by no more than the SkyDemon aircraft's unusable fuel fills
  them as planned where they hold its usable fuel to all of it, as MSFS's
  tanks may hold the usable fuel only, e.g.
  `fuel 87.0 gal, full: SkyDemon's 92.0 gal less its 5.0 gal unusable` in
  the C182T, not loaded in part. So does fuel by mass that the tanks hold
  all of as a volume, by SkyDemon's density of it, where the sim's fuel
  is lighter, e.g.
  `fuel 279.6 kg (92.0 gal), full: SkyDemon's 292.5 kg is 92.0 gal by its 0.84 kg/L`
  of a diesel where the sim's fuel weighs as Jet A. Aircraft with
  MSFS 2024's modular fuel system don't say which tank is which: there it
  is spread over all of them. SkyDemon saves fuel in litres, or in kg for
  an aircraft that measures it by mass; a route whose aircraft isn't in it
  nor in SkyDemon's `Aircraft` folder doesn't say which, and the page shows
  the fuel as assumed litres. The page, the set-up's lines and the log
  show fuel and its burns in the unit SkyDemon shows the aircraft's in,
  to a tenth, e.g. `30.0 gal` for a Bonanza or a DA40 in US gallons,
  `25.0 imp gal (30.0 US gal)`, `120.5 L (31.8 gal)` for a DA20 in
  litres, `86.0 kg` or `190.0 lb`; in litres, or kg by mass, without the
  aircraft, where it doesn't say how it measures its fuel or for a unit
  it doesn't know. By volume, the sim's US gallons follow in parentheses
  but where the fuel is shown in them.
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

<img src="images/efb/before-expanded-936.png" width="420" alt="The EFB app before the flight, with a route saved during the flight away from its start, and three lines tapped: below the route's line the aircraft, the rules and the cruise profile; below the fuel and payload each load with the station it goes onto, the endurance, and Load fuel and payload, as the cockpit set-up is off; and the Tools, with the switch Cockpit set-up: off, Create SkyDemon aircraft and SkyDemonConnect's version">

The route's line, the fuel and payload, and **Tools** tapped, with the
cockpit set-up off.

The app then reads back what the aircraft holds and says so: some aircraft,
e.g. with their own tablet for fuel and payload, keep theirs and take none.
Fuel planned for an aircraft without tanks the app can find isn't loaded,
which it says too. Below, while that message shows in the flight, until
the next Load, other loads planned or the flight's end, it shows what the
aircraft weighs now and its maximum, e.g. "The aircraft now weighs 1121 of
1200 kg", in red above the maximum.

Saved again in SkyDemon with other fuel or payload, e.g. full tanks, a
route at its start is loaded again by itself, before the aircraft has
flown or in a [turnaround](#a-turnaround) after the set-up there, with
the cockpit set-up on, the engines off and the parking brake
set, where you changed none of them since the app last set up or loaded
them in this flight, by the set-up, **Load fuel and payload** or such a
load before, with the limits the cockpit set-up names, see
[Cockpit set-up](#the-cockpit-set-up-at-the-routes-start): e.g. `Fuel and payload loaded again at 14:40Z, changed in SkyDemon: fuel 140.0 L; payload on 3 stations`,
which the log says too. Saved while a load still reads back, it waits
for its end. Fuel or payload you changed since stays: the
line of the fuel and payload then says why not, e.g.
`SkyDemon's fuel and payload changed: not loaded again, you changed them since (fuel 25.0 gal, was 20.0 gal)`,
with **Load fuel and payload** below it. A tap on it while they are
loaded again says `Being loaded again, as changed in SkyDemon` and
loads nothing more. Only where the app sets up the cockpit, not where a
route plugin does.

MSFS 2024's own EFB app **Mass and balance** plans with its own seat
occupants, e.g. 170 lb on each front seat, and still shows them after a
Load, which doesn't set them; its total mass and its fuel follow what the
aircraft holds, as does the line of what it weighs above. Its **LOAD
AIRCRAFT** puts its own plan into the aircraft, in place of SkyDemon's.

Below the fuel and payload, tapped, the page lists where the SkyDemon
aircraft the route is planned with and the aircraft in the sim differ, so that a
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

## The cockpit set-up at the route's start

[At its start](routes.md#at-the-routes-start), the cockpit is set up for
the route once a flight, once more after each
[turnaround](#a-turnaround), and anew with each tap on the EFB app's
**Send to avionics** or **Send again**. The one that loads or sends the
route sets it up:

- the G1000, the G3000 or the G3X Touch, as it loads the route, by
  itself or with **LOAD** over another flight plan there;
- the EFB app, as it sends the route by itself to
  [other avionics](avionics.md#other-avionics).

Where no route counts for the flight, it sets up the airport where the
aircraft stands instead, its QNH and COM radios alone, see
[the cockpit set-up without a route](#the-cockpit-set-up-without-a-route).

It sets:

1. **Fuel and payload:** the route's, as
   [Load fuel and payload](#fuel-and-payload) puts them into the
   aircraft, only with the engines off and the parking brake set.

   Where the G1000, the G3000 or the G3X Touch sets up, it also sets its
   fuel totalizer once the fuel was loaded and taken, also where the
   tanks held it already. None where the fuel wasn't loaded or taken.
   - The fuel remaining goes to the fuel on board as the totalizer
     counts it, and the fuel used to 0, e.g. "G1000 fuel totalizer set
     to 66.0 gal: the fuel on board".
   - The G1000's counts all the tanks hold, as it starts at.
   - The G3000's and the G3X Touch's count the usable fuel, as the
     G3000's FOB SYNC takes it: "…: the usable fuel on board".
   - The G3000's fuel on board for its weights, on its Weight and Fuel
     page, is set with it, as the FOB SYNC of its Weight and Balance page
     sets it: the usable gallons at 6.7 lb each, "G3000 fuel totalizer
     and fuel on board set to …".
   - Without this, the G1000's would take fuel a load took out for fuel
     used and count none it put in, and the others' would start at none.

   The plugin of the G1000, the G3000 or the G3X Touch also sets them
   the same way by itself:
   - on the ground with every engine off, a few seconds after the fuel
     on board changed by more than 0.2 gal, once it stops changing:
     after a fuel truck, MSFS's fuel menu, or the EFB app's
     **Load fuel and payload** or its set-up, also for a G3X Touch with
     another navigator. E.g. "G1000 fuel totalizer set to 40.0 gal: the
     fuel on board changed on the ground", in the unit the page shows
     fuel in, see [Fuel and payload](#fuel-and-payload); in gallons
     before a route was set up;
   - once where the totalizer starts at none, also in the air or with an
     engine running, e.g. at a start on the runway, as no burn counted
     is left to keep: the G3000's and the G3X Touch's as they start,
     "…, as it starts at none", and the G3000's after each power-on of
     its avionics, which sets its totalizer and fuel on board back to
     none, "…, as the avionics' power came on".

   It never sets them:
   - in the air or with an engine running, but at a start at none, as
     above: there the totalizer counts the burn, which stays counted
     once the engines stopped. A flight started anew in the air or with
     an engine running, e.g. one MSFS restarted, keeps the totalizer's
     figures of the flight before until the fuel next changes on the
     ground;
   - for fuel gone as slowly as an APU burns it;
   - while the set-up runs, which sets them itself.

   Its line shows:
   - in SkyDemonConnect's log;
   - on the EFB app's page, in place of the set-up's line of the
     totalizer;
   - for a G3X Touch with another navigator, in MSFS's developer console
     only, as its plugin asks for no routes.

2. **COM radios and their receive:** from MSFS's data of the airport at
   the route's first point:
   - COM1's active frequency to the first you call there: its Delivery,
     else its Apron, else its Ground, else its Tower, else, at a field
     without a tower, its CTAF, else its Unicom, the first of these that
     isn't a FIS, else the first, e.g. `COM TWR/ATIS` on the MFD at an
     airport with a Tower but neither Delivery nor Ground; else its
     Radio, see below. Its standby to the next of these you call on
     another frequency, then, at an airport with a Tower, CTAF, Unicom
     or Radio, whom you call once out of its zone: on a VFR route its
     FIS, then its Approach, its Departure radar and its Center; on an
     IFR or mixed (IFR and VFR) route its Departure radar, its Approach,
     its Center and its FIS; then its CTAF, and last its Unicom. E.g.
     Ground after Delivery, the Tower after Ground, or, as at EPZG, its
     FIS `POZNAN INFORMATION` after the Tower: "COM1 standby FIS
     126.300: EPZG's POZNAN INFORMATION, of the sim's airport data".
     Where MSFS's data has no FIS of the airport, with an openAIP key
     its FIS is openAIP's, of the FIS sector over it, e.g. at EDMK
     "COM1 standby FIS 126.950: MUENCHEN INFORMATION, of openAIP
     (www.openaip.net), CC BY-NC 4.0", see
     [The FIS of an airport](names.md#the-fis-of-an-airport); without
     a key or an answer, it has none. A FIS of MSFS's data on COM1's
     active frequency, e.g. a UK field's own AFIS, doesn't count. A
     FIS, the flight information service, is a frequency MSFS's data
     names with the whole word `INFORMATION`, but an ATIS, AWOS or ASOS,
     or is of the kind FSS, but one named `RADIO`, e.g.
     `MCALESTER RADIO`; a German field's own station named `INFO`, e.g.
     `INGOLSTADT INFO`, isn't one. Where the field's own is named
     `INFORMATION`, as a UK AFIS, e.g. `WELLESBOURNE INFORMATION`, the
     next FIS goes on standby, e.g. `LONDON INFORMATION`. The Radio is
     an FSS named after the field, at a field without a Tower, CTAF or
     Unicom, but one that is a FIS of another name, which then comes
     next, as MSFS's data has a German field's "Radio" or "Info": each
     word of its name, but single letters, e.g. of `A/G`, and `RADIO`,
     `INFO`, `INFORMATION`, `AFIS` and `FIS`, is one of the airport's
     name or city in MSFS's data, with or without its accents or
     umlauts, e.g. `MUEHLDORF` of Mühldorf; at EDMK, `KEMPTEN-DURACH`,
     its FSS `KEMPTEN`, Kempten Radio: "COM1 Radio 124.005: EDMK's
     KEMPTEN, of the sim's airport data", `COM RADIO` on the MFD. One
     named `INFORMATION` or `FIS`, or `INFO` but at a German field, e.g.
     France's `LYON INFO`, or `RADIO` at a Canadian one, counts by the
     airport's name only, as an FIR's is named after a city, e.g.
     `LONDON INFORMATION` at Elstree, and where that name has several
     words, only by one after the first, e.g. `LETNANY INFORMATION` at
     LKLT, Praha Letňany, not `PRAHA INFORMATION`. At a UK field, whose
     own AFIS is an `INFORMATION`, only London's and Scottish count as
     an FIR's. The city's state or province doesn't count, nor do words
     such as `AIRPORT`. At a US field, by MSFS's region of it, K, P, TJ or TI, else
     by an ident of 4 characters such as `KMLC`, no FSS is the Radio, as
     it is Flight Service. Of several, one without those words comes
     first, e.g. `PADOVA RADIO` before `PADOVA INFORMATION` at LIPU. The
     Radio is never a FIS, nor, at a field without a Tower, is an FSS
     named after the field without those words; one with, e.g. `LONDON
INFORMATION` at LONDON CITY or `MILANO INFORMATION` at LIMB, is, as
     is one of another name, e.g. `LANGEN INFORMATION`. A name MSFS gives as a key of its texts counts
     only where the avionics translate it, which the EFB app may not. An Apron, as at EDDM or EDDB, is a Ground that
     MSFS's data names so, e.g. `APRON`, but not also Ground, e.g.
     `GROUND/APRON`, which is the Ground: the Apron after Delivery,
     Ground after the Apron. Of several of a kind, e.g. two Towers, it
     takes the first in MSFS's data; the log lists them all, see
     [Troubleshooting](troubleshooting.md#the-cockpit-set-up-in-the-log).
   - COM2's active frequency to the departure ATIS, else the first ATIS
     not named an arrival's, else the arrival ATIS, and its standby to
     another ATIS on another frequency, the arrival ATIS first. Their
     names in MSFS's data tell them apart, e.g. `ATIS DEP` or
     `ARR ATIS`. Without another ATIS, as at EDDM, its standby goes to
     the guard frequency, "COM2 standby guard 121.500"; without any
     ATIS, or without that airport, its active frequency goes to guard
     instead, "COM2 guard 121.500", and its standby stays as it is, also
     where it holds guard already, e.g. of an earlier flight: guard then
     shows on both sides. The MFD shows it as `COM GUARD`, e.g.
     `COM TWR/GUARD`.
   - COM1's standby without a next frequency stays as it is.
   - Frequencies are the same by what they tune, as 8.33 kHz channels
     are named: in each block of 25 kHz, e.g. from 135.150, the channels
     135.150 and 135.155 tune 135.150, 135.160 tunes 135.158 and 135.165
     135.167. Where MSFS's data lists one frequency twice, once as the
     25 kHz value and once as its 8.33 kHz channel, as at EDAQ its Tower
     135.150 and its FSS `OPPIN` 135.155, the station's channel goes on
     the radio, "COM1 Tower 135.155: EDAQ's, of the sim's airport data",
     and the FSS, of the active's frequency, doesn't go on standby.
   - Each COM radio's receive on, so that you hear both, also without an
     airport there, e.g. "COM2 receive on": where the audio panel's
     button shows it off, also on the radio you transmit on, by
     `COM1_RECEIVE_SELECT` or `COM2_RECEIVE_SELECT`, as the button does.
     Where MSFS doesn't tell the button, by whether the radio receives,
     which MSFS reads on for the radio you transmit on, so that one stays
     as it is. The mic, the radio you transmit on, stays as you set it,
     and no receive is turned off.
   - Where the route's lookup found no airport there, e.g. as MSFS still
     loaded the flight, the set-up looks for it again, by its code as
     SkyDemonConnect finds it among MSFS's airports, then within 1 NM;
     found neither way, its line says so, e.g. "COM frequencies of the
     departure not set: no airport at the route's start in the sim: none
     within 1 NM of it, nor EDDP by its code".
3. **NAV and ADF:** the NAV radios leapfrog the route's VORs: NAV1's
   active frequency to the first, its standby to the second, NAV2's
   active to the second and its standby to the third, so that NAV1's
   flip-flop past the first VOR tunes the next. The ADF's standby goes
   to the route's first NDB. Each line has the station's ident and
   name, openAIP's, else MSFS's, e.g. "NAV1 114.70 RDG (RODING): the
   route's first VOR", "NAV1 standby 117.80 DKB (DINKELSBUEHL): the
   route's second VOR", see
   [Names from the sim's navigation data](names.md#names-from-the-sims-navigation-data);
   the MFD's line has the actives' idents alone, e.g. `NAV RDG/DKB`.
   With fewer VORs, what has none stays as it is, its line saying so,
   e.g. "NAV1 standby and NAV2 not set: no second VOR on the route" or
   "NAV2 standby not set: no third VOR on the route". The active and
   the standby are set by `NAV1_RADIO_SET_HZ` and `NAV1_STBY_SET_HZ`,
   or NAV2's, which the G1000 NXi, the G3000 and the G3X Touch pass to
   the radios as they are. Without
   a VOR to tune, the NAV line says why of the route's radio aids, two
   and how many more, by their number from the departure, as the log
   counts them: e.g. "NAV not set: point 12 RDG: loaded as a user
   waypoint", where MSFS's search found no VOR or NDB there, didn't
   answer, or found the same as for the point before; "point 12 RDG: a
   TACAN, no VOR", also a DME or an ILS; "point 12 RDG: no frequency".
   A route without such a radio aid has "no VOR on the route".
4. **Heading and course:** the heading bug, with an autopilot, to the
   first leg's magnetic course: its true course less MSFS's magnetic
   variation there. The course (CRS or OBS) of each NAV radio goes to
   the course in to the VOR on its active, NAV1's the first, NAV2's the
   second, on the leg of the route to it, magnetic by the station's own
   declination, else by MSFS's variation there, e.g. "NAV2 course 015°:
   the leg to DKB's magnetic course, 012° true, variation 3° W". A NAV
   radio without a VOR takes the first leg's. Where the first VOR ends
   the first leg, NAV1's is about the first leg's. A course other than
   the heading bug's is on the EFB app's status line as `CRS1` or
   `CRS2`, e.g. `HDG/CRS1 093, CRS2 015`, but not on the MFD, whose line
   stays short; the other radio's then goes by its own name there too,
   e.g. `HDG/CRS1 093`.
5. **Altimeter:** to QNH, MSFS's sea-level pressure there, which has the
   altimeter show the field's elevation in the sim, rounded down, as
   ICAO rounds a QNH, in the unit the field gives it in: to whole hPa,
   e.g. 1018.6 hPa as "Altimeter set to QNH 1018 hPa: the sim's
   sea-level pressure", `QNH 1018` on the MFD; or to 0.01 inHg at a
   field of the USA, also Alaska, Hawaii, Guam and the US Pacific
   islands, American Samoa's too, of the Marshall Islands, Micronesia
   and Palau, Puerto Rico and the US Virgin Islands, of Canada, Mexico,
   Japan, Belize and the Bahamas, by its ICAO code, or the route's for
   it where MSFS hasn't found the airport, else, of an ident that isn't
   one, e.g. a US field's `1G4`, by MSFS's region of it or, without one,
   by its place, e.g. "Altimeter set to QNH 29.92 inHg", `QNH 29.92`.
   Elsewhere, e.g. in Kiribati, South Korea or Colombia, and where the
   set-up knows no airport, in hPa. It goes in by MSFS's B key
   (`BAROMETRIC`), which takes the altimeter off STD where the aircraft
   does, then exactly that value (`KOHLSMAN_SET`), so that the altimeter
   shows what the line says. An altimeter in the other unit shows its
   nearest, e.g. 29.92 inHg as 1013 hPa, 1018 hPa as 30.06 inHg. It is
   read back from the first altimeter. Never below 900 or above 1100
   hPa: "QNH not set: the sim's sea-level pressure of 1101 hPa is out of
   range". An aircraft that takes the B key but not the exact value
   holds MSFS's sea-level pressure, and one may round it to whole hPa;
   where its altimeter shows another number than the QNH told, the line
   says what it shows, e.g. "(taken as 1019 hPa)", and so does the
   status line. A second PFD's or a standby altimeter that the B key set
   gets the same exact value, also where the first stays on STD. An
   altimeter left on STD, as MSFS's own gauges and the G3000 show it,
   isn't taken: "Altimeter QNH 1018 hPa not taken by this aircraft (the
   altimeter is on STD)". The G3000 keeps the QNH told as its
   preselected setting then, the first PFD's, not a second PFD's: push
   the BARO knob to leave STD. An altimeter that took the QNH counts as
   taken, whatever MSFS's STD flag of another aircraft says, and so does
   one on STD where the QNH reads as the standard pressure, 1013 hPa or
   29.92 inHg.
6. **The autopilot's altitude:** the altitude preselector, to 100 ft. A
   flight level goes in as its feet, e.g. FL65 as 6500 ft.
   - A VFR route sets the altitude of the first leg, or the route's
     altitude where that leg has none of its own.
   - An IFR route, also SkyDemon's IFR+VFR, sets the route's filed
     level, whatever its first leg, e.g. "Autopilot altitude 8,000 ft:
     the route's filed level". An IFR route without a route level takes
     its first leg's, as a VFR route does.
   - ATC's initial clearance may be lower. The set-up runs once, at the
     start, so set that yourself after it.
   - **By steps:** some autopilots take MSFS's event as one step towards
     the altitude: the G3X Touch's, and the G1000 NXi's unless the
     aircraft sets its `alt-sel-compat` to false or announces a KAP 140.
     They get the event again, half a second or more apart, until they
     hold the altitude. Each step is 1000 ft, or 100 ft within 999 ft, or
     500 or 50 m with the PFD in metres. The first goes from the
     indicated altitude, maybe away from it.

     <details>
     <summary>How many steps, and where they stop</summary>

     E.g. 12 times from 653 ft to 4,500 ft, some 6 seconds. At most 12
     more than the thousands between, 60 in all, and not after two in a
     row that didn't move it. Steps that go back and forth around the
     altitude, e.g. of 50 m, stop at the nearer, taken as the aircraft
     has it, e.g. "(taken as 4429)".

     </details>

     SkyDemonConnect's log says how many it sent, e.g. "route: the
     G1000's cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH:
     12 x, ALT now 4500". Stopped short, it is not taken, e.g. "…: ALT 0
     stepped by K:AP_ALT_VAR_SET_ENGLISH: 5 x, ALT now 2700: stopped, 2
     in a row didn't move it".

   - Black Square's Bonanza's KAS 297B is set
     [by its knob](avionics.md#other-avionics).
   - **Not initialised:** in a G1000 NXi, G3000 or G3X Touch the route
     plugin also sees whether the avionics' altitude select is
     initialised. Until it takes an altitude other than the one it
     holds, the PFD shows none selected and the autopilot arms no
     altitude capture. Where it isn't initialised while the preselector
     holds the altitude already, e.g. of a flight before, the plugin
     sends 100 ft above first, then the altitude, as above. An autopilot
     that takes the event as a step takes the first as a step from the
     indicated altitude. It logs it, e.g. in a G3000 "ALT 4500 not
     initialised by the avionics: sent 4600 first, ALT now 4600", then
     "ALT 4500, initialised by the avionics now". Still not initialised,
     it is not taken, its line ending in "(no altitude selected on the
     avionics)".
   - Not taken, or changed meanwhile, the log says what the aircraft
     holds, to tell why, e.g. "ALT 5000, the aircraft holds: indicated
     altitude 1203 ft, AUTOPILOT ALTITUDE LOCK VAR:1 2000 ft, :2 0 ft,
     :3 0 ft, slot 1, autopilot off, altitude hold off".

The MFD says what it set in one line, e.g.
`SkyDemonConnect: Cockpit set: ALT 5500, HDG/CRS 075, QNH, COM, NAV, LOAD`,
and what the aircraft didn't take after `not taken:`, as a warning. Its
parts are shortened to fit, then the last ones left out, `…` in their place,
so that what wasn't taken is named; a list of it too long even so is cut
short. The EFB app's status line says it in full, with the time, e.g.
`Cockpit set 14:32Z: ALT 5500, HDG/CRS 075, QNH 1018, COM DEL/ATIS, NAV INN, fuel and payload`,
after a green dot, amber where something wasn't taken. Tapped, it lists
it all: each value and where it came from, e.g. "COM1 Delivery 121.855:
EDDP's, of the sim's airport data", and what wasn't set and why, e.g.
"ADF not set: no NDB on the route" or "Heading bug not set: no autopilot".
What the EFB app set up itself stays there until another route comes or
the flight ends; what the route plugin set up comes after the avionics'
name, e.g. "The G1000: Cockpit set 14:32Z: …", as SkyDemonConnect hands
it on, at the time the app first had it, also once it read its values
again, and stays until the flight ends.

<img src="images/efb/flight-status-936.png" width="420" alt="The EFB app's status line tapped: below it, each value the cockpit set-up set and where it came from, e.g. Autopilot altitude 2,500 ft: the route's first leg, and what it didn't set and why, e.g. ADF not set: no NDB on the route, then Send again">

The status line tapped, in flight.

- **One switch:** the button **Cockpit set-up: on** in the EFB app's
  **Tools**, at the page's end, turns all of it off, and on again; their
  line tells it also while they are closed, e.g.
  `Tools · Cockpit set-up: on`. SkyDemonConnect keeps it, also across its
  starts, in `%LOCALAPPDATA%\SkyDemonConnect\cockpit-setup.txt`, and
  tells it to the route plugin and the EFB app alike. It is on by
  default.
- **Once a flight:** after it, nothing is set again until the next
  flight or a [turnaround](#a-turnaround), but the
  [arrival presets](#arrival-presets)' standby
  frequencies, so that what you set since stays, e.g. a clearance, also when
  the route is loaded or sent again, or another route comes. But the
  same route saved again in SkyDemon, the same file's from the same
  start, before the flight, e.g. with another level, sets again what it
  changed of the set-up: the autopilot's altitude to the new level, the
  heading bug and courses to a new first leg, the NAV radios to new
  VORs, also those a route of fewer VORs left alone, a NAV radio's
  course to a new VOR or leg to it, only with the radio on that VOR,
  e.g. "CRS2 093 stays, not set to 015: NAV2 isn't on DKB", and the
  ADF's standby to a new first NDB. The NAV sides of VORs the route no
  longer has stay as they are, said in one line, e.g. "NAV1 STBY, NAV2
  and NAV2 STBY stay as they are: their VORs no longer on the route",
  and so does a course to such a VOR while its radio is on it, e.g.
  "CRS2 015 stays: NAV2 still on DKB, no second VOR on the route now".
  It also sets again the COM frequencies where MSFS's data of the
  airport changed since, e.g. "COM2 standby guard 121.500, changed in
  the sim" as an ATIS came, and COM1's standby where the route's rules
  changed, VFR or not, which order it, e.g. "COM1 standby Approach
  120.400: …, changed in SkyDemon". Each goes in only
  where the aircraft still holds what the set-up put there, or, of one
  it didn't take, what it held then; a COM radio's standby the set-up
  didn't set only with its other side set again, and where it holds
  what it held at the last read back; a NAV radio's side it didn't set,
  e.g. NAV2's standby without a third VOR then, where it holds what it
  held at its other side's last read back, else right before the
  set-up. Any value that already holds what it would set, also as the
  aircraft rounds it, e.g. a radio you flipped or an altitude you set,
  counts as set. One you changed since stays, e.g. "ALT 9000 stays, not
  set to 11000: you changed it after the set-up", and so does one it
  didn't take, or a side it didn't set, that changed since, which the
  aircraft may have done itself: "…: changed after the set-up". It
  waits as the set-up does, for the set-up to have run, the switch on,
  and the aircraft on the ground at the start, not taxiing, and is
  given up once the aircraft has flown; one saved again meanwhile goes
  after it. It reads back, and once more 10 seconds later. Its lines say so, e.g.
  "Autopilot altitude FL110: the route's filed level, changed in
  SkyDemon", and so does the status line, e.g.
  `Cockpit set again 14:40Z (changed in SkyDemon): ALT FL110`, or, of
  the COM frequencies alone,
  `Cockpit set again 14:40Z (changed in the sim): COM GUARD`, and the
  MFD, `SkyDemonConnect: Cockpit set again: ALT FL110`; where you
  changed all it would set again, or it set only a standby, which the
  summary doesn't name, `Cockpit set again: nothing set`. The fuel and
  payload load again as [Fuel and payload](#fuel-and-payload) says.
- <a id="anew-with-a-tap"></a>**Anew with a tap:** **Send to avionics**
  or **Send again** in the EFB app sends the route, and once it is
  handed to the avionics sets up the cockpit for it anew where it can,
  see **Only where it can** below.
  - **All of it:** also what the set-up set before in this flight, e.g.
    after a GTN restarted and put back its own frequencies. It reads it
    back, again 10 seconds later, and its frequencies once more
    60 seconds after the set-up, as at the start; the set-up it
    replaces reads nothing more. To that last read, a frequency the
    aircraft held before the first set-up, or put back after it, is
    still its own, e.g. one a GTN puts back as it finishes booting.
  - **Only where it can:** with the switch on, on the ground at the
    route's start, not taxiing, before the aircraft has flown or in a
    turnaround, waiting for the avionics' power at most. A tap in
    flight, or away from the start after a set-up, e.g. on a route saved
    during the flight, only sends the route: the log says why it set up
    nothing, and a notification too where it gives up a tap's set-up
    still waiting.
  - **Until it sets,** what was set up stays, also on the status line.
    Should the aircraft taxi, leave the start or fly first, the switch
    be turned off, SkyDemonConnect lose the route or another route come
    meanwhile, it stays for good, and a notification says why, once, as
    for a tap while taxiing, e.g. `Cockpit not set up anew: taxiing`:
    tap again stopped at the start, before the aircraft has flown; once
    it has, only the next flight or turnaround sets up. With the switch
    turned off on purpose, only the log says so.
  - **Nothing set up yet:** where nothing was set up in this flight
    yet, it sets up as at the start, and waits as that does, the status
    line saying why, e.g. `Cockpit not set up: taxiing`, and, tapped,
    `For EDSB-EDDS: sent with a tap on Send`.
  - **The fuel and payload** load only with the engines off and the
    parking brake set, and only where you changed none of them since
    the app last set up or loaded them in this flight: yours stay, also
    once set back to what the aircraft held before, e.g. "Fuel and
    payload not loaded: you changed them since (fuel 25.0 gal, was
    39.7 gal)". From the app's first set-up or load in a flight, it
    follows what the aircraft holds: what it put in, all of it or only
    part, and fuel the engines burn aren't yours, also with the engines
    off as slowly as an APU burns it (3 gal a minute of sim time);
    fuel added, fuel gone faster, and payload changed at any station,
    also moved between stations, are. A set-up waits for a load still
    reading back, by **Load**, a load again or a set-up before it, up to
    12 seconds: still running then, it loads none, "the app was loading
    them just then, so what it put in stays". After a route plugin's
    set-up, which leaves the app no record of them, they aren't loaded,
    nor by a tap or a route saved again after it, until the app loads
    them, e.g. with **Load**. Limits: fuel taken out while the engines
    run, also until the app looks again after they stop (every 3
    seconds, or 30 while SkyDemonConnect doesn't answer), or as slowly
    with them off, counts as burnt, and fuel moved between tanks isn't
    seen; what changes during a load's read back, up to about 12
    seconds of a set-up's and 11 of **Load**'s where the sim is slow to
    answer, counts as the load's; before the app's first set-up or load
    in a flight nothing is followed, and the app restarting forgets it;
    fuel or payload an aircraft changes on its own counts as yours.
  - **A route plugin** that loads the routes: the app sends nothing,
    and the plugin's set-up stays as it is.
- **Whatever the aircraft held:** each value is set, and the fuel and
  payload loaded, whatever the aircraft held before, unless you used
  **Load** before it and changed them since, also one you set
  before the set-up, e.g. while it waited for the switch, the start or
  the end of a taxi, or in a flight started with the avionics on: in
  the seconds after the avionics' power came, the aircraft changes them
  itself as it boots, e.g. a GTN restoring its frequencies, the
  altimeter its setting, or the fuel and payload restored as the flight
  starts, which can't be told from yours. Only what you set after it
  stays. A radio the aircraft lacks is left out, and so is a frequency
  MSFS's airport data doesn't have, a standby without a next one, the
  fuel and payload with the engines running or the parking brake off,
  and fuel in assumed litres, which may be kg, see
  [Fuel and payload](#fuel-and-payload): the payload goes all the same.
- **Only before the aircraft has flown** in this flight, or in a
  [turnaround](#a-turnaround), on the ground at the start: never in the
  air or elsewhere, so not for a route saved during the flight away from
  its start, also when loaded with **LOAD** or **Send to avionics**. Only
  the [arrival presets](#arrival-presets) come in flight.
- <a id="a-turnaround"></a>**A turnaround:** landed, on blocks with
  every engine stopped, as the [block times](#the-block-times) have them,
  the aircraft counts as not flown again until it flies again, also once
  an engine starts for the next flight: the newest route at its start
  sets up as at the flight's start, once, by the same rules, and says
  so, e.g.
  `For SimBrief EDDP-EDAC: after the landing at EDDP, on blocks with the engine stopped`.
  Where the newest route doesn't start at the stand, none counts for the
  next flight from there, and the airport there sets up alone, see
  [A flight without a route](#a-flight-without-a-route).
  It may be the next of a plan with
  [several landings](routes.md#routes-with-several-landings), a SimBrief
  plan imported after the landing, or a route saved in SkyDemon at the
  stand, also with the engine running again, while none set up since.
  It may also have come before the turnaround, e.g. saved in flight for
  the next leg: the G1000, the G3000 or the G3X Touch set it up by its
  load where their flight plan is still that load, else load it by
  themselves then, or ask over a plan changed since, as at the flight's
  start; the EFB app sets up one it sent, else sends it. One you
  answered with **KEEP** on the G1000's question, or its no on the G3000
  or the G3X Touch, isn't loaded by itself then: they ask about it
  again, and **LOAD** sets it up. A route that comes as the aircraft
  taxies in, or stands with an engine running, waits until then, e.g.
  `Cockpit not set up: after the landing, until on blocks with the engine stopped`,
  and is given up should the aircraft fly first, e.g. a stop and go
  with the engine running, to set up at the next turnaround at its
  start. The set-up starts over once the aircraft slowed after the
  landing to below 30 kt: a touch and go or a bounce changes nothing of
  what was set up. An engine stopped and started again as the aircraft
  taxies in, e.g. after a stall, starts the
  [block times](#the-block-times) anew, but the turnaround still comes
  on blocks with it stopped. Never by itself for a route from where the
  leg flown began, its first takeoff, within 1 NM, e.g. a circuit, also
  one loaded or sent in flight, or a return to the departure, whether or
  not it was set up there:
  `Cockpit not set up: it starts where the aircraft took off`; only a
  tap on **Send to avionics** sets it up. The next route from an
  airfield a few NM away sets up as any other. An aircraft whose engines
  MSFS never showed running in the flight, e.g. an electric one or a
  glider, stands on blocks for a turnaround only once it stood still for
  30 seconds with its parking brake set, or for 5 minutes without, as a
  Velis parked without it, not at a stop on the way, e.g. at a holding
  point:
  `Cockpit not set up: after the landing, until on blocks for 30 s with the parking brake set, or for 5 min`.
  The fuel and payload load as at the start, by the record of them,
  which follows the burn and starts anew as the set-up starts over: what
  you changed in the leg before, e.g. the payload before its takeoff, no
  longer counts as yours, but what you change from then on does and
  stays, e.g. a refuel at the stand, also with the engine running, or
  from a fuel truck. The arrival presets stay as they are.
- The autopilot's altitude isn't set while an altitude hold is
  engaged, nor for a route without an altitude; neither it nor the
  heading bug in an aircraft without an autopilot.
- Cold and dark, or with the avionics turned on just as the flight
  started, it waits for the avionics' power: once their bus has
  10 V or more, or the avionics circuit is on, or, for an aircraft whose
  own electrical system fills neither, as neither had power in this
  flight yet, the main bus has 10 V with the avionics master switch on,
  for 5 seconds, as the radios may restore frequencies of their own as
  they boot, it sets up the cockpit, if the aircraft is still on the
  ground at the start, and stopped or slower than 5 kt. While it waits,
  it tells what MSFS's power signals say, also those it doesn't count, e.g.
  `Power: avionics bus 0 V, avionics circuit off, main bus 24 V, avionics master off, general panel on`:
  the general panel has power with the battery alone. A voltage is
  told anew only as it reaches 1 V or 10 V, or falls below. Still
  waiting after 30 seconds, it adds them as MSFS has them, e.g.
  `Power after 30 s: ELECTRICAL AVIONICS BUS VOLTAGE 0 V, …`.
- While the switch is off, the aircraft isn't at the start yet, e.g. as
  MSFS still places it there as the flight starts, or it taxies, the
  route waits, and is set up as that ends, e.g. at once as you turn the
  switch on: never once the aircraft has flown, until a turnaround.
- A route waiting is forgotten while it isn't the newest, e.g. as
  another is saved, or while SkyDemonConnect answers without a route or
  doesn't answer, and waits again once it is the newest again, in the
  same flight. Once a route plugin loads the routes, it is forgotten for
  good. As the flight is left, e.g. as MSFS reloads it, it is forgotten
  too: the next flight sends the newest route again at its start, which
  sets up then. <a id="a-restarted-flight"></a>A flight restarted with
  MSFS's **Restart flight**, which passes no menu, counts as a new one,
  as SkyDemonConnect counts the flights MSFS starts: the set-up, the
  pilot log and the arrival presets start over, and the route is sent
  and set up again, waiting for the avionics' power, as the aircraft is
  reset too. Once a flight, and never by itself over what you set after
  it: only a tap sets up anew, see [Anew with a tap](#anew-with-a-tap).
- A set-up whose flight is left before it read back what it set says
  so; one that set nothing tries again in that flight.
- Until it has set up, the status line says what it does, in grey, e.g.
  `Cockpit set-up waits for the avionics' power` or
  `Cockpit not set up: taxiing`; tapped, it shows below it the route it
  is for and why, e.g. `For EDSB-EDDS: sent by itself at its start`,
  and, while it waits for the avionics' power, the power signals. The
  line of the fuel and payload says why they weren't loaded, e.g.
  `Not loaded by the cockpit set-up: taxiing`.
  What it does and did also goes to SkyDemonConnect's log, as it
  changes, its lines on one, between bars, e.g.
  `route: the EFB's cockpit set-up: Cockpit set-up waits for the avionics' power | For EDSB-EDDS: sent by itself at its start | Power: avionics bus 0 V, …`,
  and so does what a route plugin's does, e.g.
  `route: the G1000's cockpit set-up: …`. See
  [the set-up in the log](troubleshooting.md#the-cockpit-set-up-in-the-log).
- A route loaded or sent while MSFS hasn't found all its points yet,
  e.g. as it still loads its data, is loaded or sent again once it has:
  that sets up the cockpit, by the VORs and NDB among them; still not
  found then, it sets up without them.
- Only the one that loads the route sets it up: where the plugin loads
  the routes, the EFB app doesn't; a route the plugin failed to load for
  good, which you send with **Send to avionics**, the app sets up.
- **Read back:** each value is set with MSFS's standard event for it,
  e.g. `AP_ALT_VAR_SET_ENGLISH`, `HEADING_BUG_SET`, `VOR1_SET`,
  `COM_RADIO_SET_HZ`, `NAV1_STBY_SET_HZ` or `ADF_STBY_SET`. It is read
  back 2 seconds after it was set: the autopilot's altitude 2 seconds
  after its last step, see above, and the fuel and payload 2 seconds
  after they were put in.
  - Unchanged then, as in an aircraft that doesn't take that event, it
    is not taken, e.g. "COM2 ATIS 123.130 not taken by this aircraft".
  - One the aircraft rounds to its own steps, e.g. a radio of 25 kHz
    channels 121.855 to 121.850, is taken as it has it, e.g. "COM1
    Delivery 121.855: EDDP's, of the sim's airport data (taken as
    121.850)".
  - One changed meanwhile to another value says so, e.g. "COM1 Delivery
    121.730: changed to 121.900 meanwhile".
  - An aircraft that keeps its own fuel and payload, e.g. with its own
    tablet for them, takes none.

  <details>
  <summary>Read again 10 and 60 seconds later</summary>

  Each value is read once more 10 seconds after the last of these read
  backs, so after a long climb of the autopilot's altitude by steps that
  much later. An aircraft whose radios boot slower than the avionics'
  power lasts, e.g. with a TDS GTN, may put back its own frequency over
  the one set: the one it held before, or another it stored. Or it may
  not take it at all while it boots.

  - Any value no longer as set, not taken or changed meanwhile is set
    again, once, while the switch is on and the aircraft at the start,
    not taxiing. It is read again 10 seconds later, e.g. "COM1 Ground
    121.830: EDSB's, of the sim's airport data (set again after the
    aircraft put back 124.850)", or "… (set again after the aircraft
    didn't take it at first)".
  - Changed again, it is not taken, e.g. "COM2 went back to 124.325
    after it was set, also when set again: the aircraft's radio keeps
    its own". So is one not set again, e.g. "…, not set again: taxiing".
  - One not taken at first stays not taken where the set again isn't
    taken either.
  - Within these seconds the aircraft's own change can't be told from
    yours: set yours after them.

  Each radio's frequency taken by then is read once more 60 seconds after
  the set-up, as a GTN 650 may finish booting, and put back its own, only
  after the first read:

  - One back at the aircraft's own, what it held before the set-up or
    put back since, is set again, once, and read again 10 seconds later,
    its line saying so as above.
  - One you tuned to another frequency, or a radio you flipped, stays
    yours, only logged. So does one not set again, e.g. while taxiing,
    not said as not taken.
  - None is read after that. Until then, for about 70 seconds after the
    set-up, a frequency you set back to what the radio held before may
    be set again.

  The status line and its list say so anew, at the time of the set-up,
  and the MFD where its line changed.

  </details>

### Arrival presets

In flight, as the aircraft comes within 30 NM of the route's
destination, its last point, where that is an aerodrome MSFS knows, and
is nearer it than the route's departure, so not right after takeoff,
e.g. only past half way on a route of 20 NM, the one of the route
plugin and the EFB app that sets up the cockpit presets the COM radios'
standby for the arrival, once a destination in a flight, while the
[switch](#the-cockpit-set-up-at-the-routes-start) is on; never for a
circuit, a route that ends within 1 NM of its start. They follow the
route SkyDemonConnect serves, the one you fly in SkyDemon, also where
the avionics kept their own flight plan, e.g. as you answered KEEP, or
didn't tap Send to avionics:

- COM1's standby to the first you call inbound: the destination's
  Approach, else its Tower, else its CTAF, else its Unicom, else its
  Radio, an FSS named after it, see
  [the cockpit set-up](#the-cockpit-set-up-at-the-routes-start), e.g.
  at EDMK "COM1 standby Radio 124.005", else its FIS, MSFS's, else,
  with an openAIP key, openAIP's, see
  [The FIS of an airport](names.md#the-fis-of-an-airport), its line
  saying which, e.g. "COM1 standby FIS 126.950 of openAIP
  (www.openaip.net, CC BY-NC 4.0)" or "COM1 standby FIS 128.950 of the
  sim's airport data".
- COM2's standby to its ATIS: one MSFS's data names an arrival's
  first, e.g. `ARR ATIS`, then one named neither, then a departure one.
  Without an ATIS, COM2 stays as it is.
- A frequency MSFS's data lists twice, as a 25 kHz value and as its
  8.33 kHz channel, goes on as the channel, as at the start, e.g. at
  EDAQ "COM1 standby Tower 135.155".
- Only the standby frequencies: the active ones, and what you receive
  and transmit on, stay as they are, so that nothing changes under you
  or under an ATC program, e.g. BeyondATC. Flip-flop when it is time.
- A frequency you tuned already, on either COM radio, active or
  standby, isn't preset, e.g. after ATC handed you to the Approach: the
  notification says where it is, e.g. "Approach 120.855 on COM1
  already", `TUNED APP 120.855` on the MFD.
- A standby that holds the other of the two stays as you set it: the
  one for it goes on the other radio's standby then, e.g. with the
  Approach on COM2's standby the ATIS on COM1's.
- The destination's QNH, where MSFS has a METAR there, is told, never
  set.

An EFB notification says it, e.g.
`Arrival EDDP: COM1 standby Approach 120.855, COM2 standby arrival ATIS 126.405, QNH 1012`,
and so do the log and the status line: last in its list, tapped, after
what the set-up did at the start, else on its own, amber where not
all was taken. A route plugin's whose set-up did nothing at the start
shows in grey after the avionics' name, as what its set-up does. The
MFD says it short, e.g.
`SkyDemonConnect: Arrival EDDP: STBY APP 120.855, ATIS 126.405, QNH 1012`.
A frequency read back unchanged 2 seconds later is not taken, e.g.
"COM2 standby ATIS 126.405 not taken by this aircraft", and not set
again. The destination is looked up as the departure is, by its code,
then within 1 NM. One that didn't get to set, as MSFS didn't answer
the lookup, or the switch was turned off, the aircraft landed or a
newer route came meanwhile, tries again a few seconds later, a failed
lookup 3 times at most; once it set them, never again. A route
saved again in flight with another destination presets that one as
the aircraft comes within 30 NM of it.
SimBrief's alternate, never served by itself, is preset only where it
is the route flown.

### Before takeoff

As the aircraft taxies out from the route's start, faster than 5 kt and
before it has flown, the EFB app checks once a flight, and once more
after each [turnaround](#a-turnaround), not as it taxies in, whether the
fuel and payload it holds are SkyDemon's, as the page shows them, also
with the cockpit set-up off. Where they differ by more than 2 %, as
[the aircraft check](#fuel-and-payload) counts it, the fuel less up to
the taxi fuel planned, which may be burnt by then, a notification warns,
and the line of the fuel and payload says so instead, in amber, with
**Load fuel and payload** below it, e.g.
`Before takeoff: the aircraft holds 80.0 L of fuel, SkyDemon plans 120.0 L`.
Fuel in assumed litres isn't compared, nor a route that is
[no route for this flight](#a-flight-without-a-route).

<img src="images/efb/taxi-936.png" width="420" alt="The EFB app on the tablet, 936 px wide, taxiing out: the status line with a green dot, Handed to the avionics at 14:32Z, and below it with an amber dot, Cockpit set 14:32Z: ALT 2500, HDG/CRS 125, QNH 1018, COM CTAF/GUARD; not taken: NAV1; the ground speed of 8 kt, and below it the nearest METAR, of Koln/Bonn (EDDK), 5.9 NM away; the block times with the engine start at 14:35Z and off blocks at 14:37Z; and the line of the fuel and payload in amber, Before takeoff: the aircraft holds 80.0 L of fuel, SkyDemon plans 140.0 L, with Load fuel and payload">

Taxiing out with 80 L of the 140 L planned, the parking brake having
been off at the start.
