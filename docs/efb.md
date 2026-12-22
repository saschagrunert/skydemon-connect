# The EFB app

SkyDemonConnect's package brings the EFB app **SkyDemonConnect**, in
every aircraft. It shows the route you last saved in SkyDemon on this PC
as a pilot log, loads its fuel and payload, and makes a SkyDemon
aircraft of the one in MSFS. It sends the route to
[other avionics](avionics.md#other-avionics), sets up
[the cockpit](cockpit-setup.md) for it there, and
[imports from SimBrief](simbrief.md#importing-from-simbrief). With GDL90
on and a target to send to, it also hands MSFS's METARs to SkyDemon, see
[Weather](reference.md#weather). What each text means is in
[the message list](troubleshooting.md#on-the-efb-apps-page),
the exact rules in [The EFB app's page](rules.md#the-efb-apps-page) and
the sections after it.

- [What the page shows](#what-the-page-shows), with
  [the status line](#the-status-line)
- [The pilot log](#the-pilot-log), with
  [the block times](#the-block-times)
- [When SkyDemonConnect doesn't answer](#when-skydemonconnect-doesnt-answer)
  and [news and warnings](#news-and-warnings)
- [Import latest SimBrief plan](#import-latest-simbrief-plan)
- [A flight without a route](#a-flight-without-a-route)
- [Fuel and payload](#fuel-and-payload) and
  [before takeoff](#before-takeoff)
- [Create SkyDemon aircraft](#create-skydemon-aircraft)

## What the page shows

The page puts first what you need now:

- **Before the flight:** the card **Plan**, with **Import latest
  SimBrief plan**, **File on VATSIM** and **Plan in SimBrief**, each
  with one line of what it did. Of a plan with
  [several landings](routes.md#routes-with-several-landings), tap one of
  its routes below them, e.g. **2 EDNV-EDMK**, for **File on VATSIM**
  and **Plan in SimBrief** to open with it. It stays picked, also after
  a landing, until the file is saved anew or another is the newest; tap
  the route handed out to follow it again. **Use this route** hands the
  one picked to the avionics. Then come the status line and the route.
- **From the route's start on:** the status line, what the aircraft does
  now, the block times and the route; the card **Plan** further down.
- **Tools**, at the end, closed: the
  [cockpit set-up's switch](cockpit-setup.md#the-switch),
  [Create SkyDemon aircraft](#create-skydemon-aircraft) and
  SkyDemonConnect's version, e.g. `SkyDemonConnect v0.9.1`.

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

On the tablet the page has one column, its text as large as the EFB's
own. In a window 1140 px wide or more it has two: the cards on the left,
the route, what the aircraft does now and the block times on the right.
A line with a triangle at its end shows more below it when tapped.

<p>
<img src="images/efb/flight-1280.png" width="480"
alt="The EFB app in flight in a window 1280 px wide: on the left the
status line, the fuel and payload, the card Plan and Tools; on the right
what the aircraft does now with the nearest METAR, the block times and
the pilot log">
</p>

In flight in a window 1280 px wide: two columns.

### The status line

The status line says what happened by itself, each on its own line after
a dot: what was sent to the avionics and when, or what the G1000, the
G3000 or the G3X Touch did with the newest route, e.g. that it asks, or
that it is [no route for this flight](#a-flight-without-a-route); and what
[the cockpit set-up](cockpit-setup.md) set, also the route plugin's;
tapped, it also says what it didn't set. The dot is green where it
went, amber where the aircraft didn't take something, and grey else.

**Send to avionics** is below the line while the route wasn't sent, e.g.
one saved during the flight or away from its start. Tapped, the line
also shows **Send again**. Either sends the route and sets up the
cockpit for it anew where it can. Where the G1000, the G3000 or the G3X
Touch loads the routes, the button loads the route there instead, e.g.
**Load in the G1000**.

Tap the status line to see all its buttons: **Load again in the G1000**
once the route is loaded, and **Set up the cockpit now**, which sets up
the cockpit anew, see
[Anew with a tap](cockpit-setup.md#anew-with-a-tap). That one shows
without a tap only after a landing where nothing was set up.

## The pilot log

The route's line has its name, its first and last point, unless the name
names them, its level and the fuel planned, e.g.
`Ausflug · EDDK → EDLN · FL55 · fuel 120.0 L`. Tapped, it says which
route of its file it is, the aircraft, the rules and the cruise profile.

Below it, the pilot log has each point, with its name and position, or
its frequencies and elevation, and each leg's altitude, true airspeed,
track, distance, time and fuel in still air, with the fuel planned to
remain. **Alt** is the leg's altitude, not the one the G1000 crosses the
point at, see [Altitudes](rules.md#altitudes). Then comes the line of
the [fuel and payload](#fuel-and-payload).

In flight, as SkyDemon saves no winds with a route, the page fills in
from the aircraft: the ground speed, the fuel on board and its flow,
MSFS's wind and the heading to steer; for each point ahead the time to
it, its ETA and the fuel left there. The legs behind turn grey, with the
time each point was passed and the takeoff as ATD. The log goes on leg
by leg as you pass the points, also as the avionics' GPS sequences, and
never goes back.

### The nearest METAR

Below the line of the ground speed, from the engine start on, is the
nearest METAR MSFS has within 30 NM, with how far its station is. Its
wind is the station's, as an ATIS tells it; the line above has MSFS's
wind at the aircraft, which can differ.

### The block times

Below the pilot log the page notes engine start, off blocks, takeoff,
landing, on blocks and engine stop as they happen, in the sim's UTC,
with the flight and block time. The next flight, e.g. after you shut
down, starts them anew.

The exact rules: [The pilot log](rules.md#the-pilot-log) and
[The block times](rules.md#the-block-times).

## When SkyDemonConnect doesn't answer

After three requests in a row failed, the page says so, and the route's
buttons go until SkyDemonConnect answers again; the route stays shown,
unless it is the flight before's, and a cockpit set-up that waits for
the avionics' power still runs.
It also says when SkyDemonConnect answers with an error or without a
route, or another program answers in its place.

<img src="images/efb/routes-off-936.png" width="420"
alt="The EFB app with SkyDemon routes off: the status line
SkyDemonConnect: SkyDemon routes are off: tick them in Settings and
restart, the pilot log named EDKB (no route), where the aircraft
stands, and the fuel and payload, The aircraft's own: fuel 10.0 gal and
its mass">

With SkyDemon routes off in SkyDemonConnect's settings.

## News and warnings

In a flight, the page shows what SkyDemonConnect tells by itself while
MSFS runs, in place of the tray's balloons, e.g. that an update was
downloaded or that openAIP refused the key: each once, as an EFB
notification, news for a while and a warning until you dismiss it. What
it didn't show by the time MSFS closes, the tray tells then; see
[Balloons and notices](reference.md#balloons-and-notices).

## Import latest SimBrief plan

The card **Plan**'s **Import latest SimBrief plan** imports your latest
SimBrief plan as the tray menu's item does, see
[Importing from SimBrief](simbrief.md#importing-from-simbrief), and
shows the route saved right away. It says what the tray would: which
plan it was and how old, and first a warning where it may not be the
plan you want, see
[Checking it is the right plan](simbrief.md#checking-it-is-the-right-plan).

Where you changed that plan in SkyDemon since, the card asks whether to
replace it.

## A flight without a route

A route you saved before the flight counts for it only if the flight
starts at the route's start, on the ground within 5 NM of its first
point, or if the flight starts in the air. One saved during the flight
counts. So a route saved before the flight that starts elsewhere, e.g.
yesterday's from another airport, is no route for this flight, and the
status line says `No route for this flight: …`, see
[the message list](troubleshooting.md#on-the-mfd).

Then nothing is loaded, sent or set up for that route. The cockpit
set-up sets up the airport you stand at instead, the pilot log is named
after the airports, and the fuel and payload show what the aircraft
holds.

To use the route anyway, tap **Send to avionics**, or **Load in the
G1000** where the G1000, the G3000 or the G3X Touch loads the routes.
Getting to its start on the ground before you take off does it too, also
after MSFS moved the aircraft or after a
[turnaround](cockpit-setup.md#a-turnaround). After you land and shut
down, it is decided again for the next flight: the newest route counts
if it starts at your stand, or you loaded or sent it since you landed.

<img src="images/efb/no-route-936.png" width="420"
alt="The EFB app on the tablet, 936 px wide, at EDDK before the flight:
the card Plan, with the two routes of the newest file to pick; the
status line No route for this flight: your newest, EDKB-EDFE, starts 5.6
NM away, with Send to avionics, and below it Cockpit set 14:32Z: QNH
1018, COM DEL/ATIS; the pilot log named EDDK (no route); and the fuel
and payload, The aircraft's own: fuel 10.0 gal and its mass">

At EDDK, 5.6 NM from the newest route's start: the cockpit set up for
EDDK.

The exact rules: [Which route counts](rules.md#which-route-counts).

## Fuel and payload

On the ground, **Load fuel and payload** puts the route's weight and
balance into the aircraft, whatever the engines and the parking brake
do. The [cockpit set-up](cockpit-setup.md#what-it-sets) does the
same by itself at the route's start, with the engines off and the
parking brake set, and, where the app set up the cockpit, again as you
save the route with other fuel or payload before the flight.

The button is below the line of the fuel and payload, with why, where
the set-up didn't load them or hasn't yet, and where they differ
[before takeoff](#before-takeoff). Else tap the line to show it.

Tapped, the line lists each load and the tank or seat it went into, the
endurance, and where SkyDemon's aircraft and the sim's differ, e.g. a
profile made for another variant. MSFS's own **Mass and balance** app
plans with its own seat occupants, still shown after a Load, which
doesn't set them; its **LOAD AIRCRAFT** puts its plan
in, in place of SkyDemon's.

<img src="images/efb/before-expanded-936.png" width="420"
alt="The EFB app before the flight, with a route saved during the flight
away from its start, and three lines tapped: below the route's line
which of its file's routes it is, Route 1 of 2, the aircraft, the rules
and the cruise profile; below the fuel and payload each load with the
station it goes onto, the endurance, and Load fuel and payload, as the
cockpit set-up is off; and the Tools, with the switches Cockpit
set-up: off and With fuel and payload: on, Create SkyDemon aircraft and
SkyDemonConnect's version">

The route's line, the fuel and payload, and **Tools** tapped, with the
cockpit set-up off.

The exact rules: [Fuel and payload](rules.md#fuel-and-payload).

## Before takeoff

As you taxi out from the route's start, the app checks whether the
aircraft holds SkyDemon's fuel and payload, also with the cockpit set-up
off. Where they differ, a notification warns, and the line of the fuel
and payload says so in amber, with **Load fuel and payload** below it.
Load them, or change them in SkyDemon, and the line goes.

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

The exact rules: [Before takeoff](rules.md#before-takeoff).

## Create SkyDemon aircraft

**Create SkyDemon aircraft**, in **Tools**, makes a starter SkyDemon
aircraft of the aircraft loaded in MSFS, for one you have none of yet:
it fills in what MSFS knows, so that you type less, and says what still
needs the aircraft's handbook. It needs no route, but needs SkyDemon
routes on.

1. Tap **Tools**, then **Create SkyDemon aircraft**. The page says which
   file it made, in `SkyDemonConnect\Aircraft` in your Documents folder,
   and lists what came from where.
2. Close SkyDemon on the PC, and copy the file into SkyDemon's
   `Aircraft` folder, `SkyDemon\Aircraft` in Documents beside its Routes
   folder.
3. Open SkyDemon, and check and complete the aircraft in its aircraft
   setup, from the handbook, before you plan with it: above all the
   lever arms and the envelope, which MSFS doesn't know.

With a SimBrief user set up in **Settings…**, the equipment comes from
your latest SimBrief plan, where that is of this aircraft. Where no file
is made, the page says why, e.g. that MSFS gives no registration.

The exact rules:
[Create SkyDemon aircraft](rules.md#create-skydemon-aircraft).
