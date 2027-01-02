# The route in the avionics

How the route you last saved in SkyDemon on this PC gets into each kind
of avionics. When it goes there, by itself or after asking, is in
[How the route gets there](routes.md#how-the-route-gets-there), its
altitudes in [Altitudes](routes.md#altitudes), its points' names in
[Names of the route's points](names.md), and what the MFD and the EFB
app say in [the message list](troubleshooting.md#the-message-list).
The exact rules are in [The avionics](rules.md#the-avionics).

- [The G1000](#the-g1000), [the G3000](#the-g3000) and
  [the G3X Touch](#the-g3x-touch), with the plugin
- [The TDS GTNXi](#the-tds-gtnxi), with its files
- [Other avionics](#other-avionics), through the EFB app

## The G1000

Any aircraft with Working Title's G1000 NXi gets the route, the MSFS
2024 one and the one carried over from MSFS 2020 alike, e.g. the COWS
DA40 or the Carenado C182T.

1. Save the route in SkyDemon on this PC, and start the flight.
2. [At the route's start](routes.md#at-the-routes-start) the G1000 loads
   it by itself, about 10 seconds after the flight has started or as
   soon as you save it, and [sets up the cockpit](cockpit-setup.md) for
   it. Over a flight plan typed in, changed, or loaded by another tool
   such as Navigraph's after the flight started, the MFD asks first. The
   one MSFS started the flight with, e.g. of its World Map, it replaces
   without asking: to fly that one, turn **SkyDemon routes** off in
   **Settings…** and restart SkyDemonConnect before the flight.
3. Elsewhere and in flight, the MFD asks about a route saved during the
   flight: **LOAD** replaces the flight plan, **KEEP** leaves it. In
   flight the G1000 then flies on direct to the point of an active
   Direct-To, if that is ahead and the route still has it or the flight
   plan never had it, else to the nearest leg. Get to the route's start
   before you have flown, and it loads by itself, also after you closed
   the question with CLR; after **KEEP** the MFD asks again, and after
   **LOAD** it only sets up the cockpit.
4. To load the newest route at any time, tap **Load in the G1000** on
   the [EFB app's page](efb.md#cockpit), e.g. one
   [saved before the flight](routes.md#saved-before-the-flight) away
   from its start, or after **KEEP**. Over another tool's flight plan
   the MFD still asks.

What it can't do:

- Ask by itself about a route saved before the flight, away from its
  start, or again there about one you answered or whose question you
  closed: tap **Load in the G1000**.
- Fly the climbs: VNAV flies only the descent, see
  [Altitudes](routes.md#altitudes).

Should a load fail, the MFD says so and tries once more. Failing again,
it says to tap **Send to avionics** in the [EFB app](#other-avionics),
which sends it. What each text of the MFD means, and what to do, is in
[the message list](troubleshooting.md#on-the-mfd).

## The G3000

In aircraft with Working Title's G3000 of MSFS 2024, also as the G5000,
e.g. the TBM 930, the route goes in as to the [G1000](#the-g1000), with
the same altitudes. What differs:

- The left GTC, which controls the MFD, shows the texts and asks in its
  message dialog: **LOAD** or **KEEP**. The other GTCs do nothing.
- The user waypoints are the G3000's own, so its maps and its list of
  user waypoints show them.
- Where an aircraft has the G3000's advanced VNAV, its flight plan may
  show the climbs' altitudes too.
- The cockpit set-up also sets the G3000's
  [fuel totalizer](rules.md#the-fuel-totalizer) and its fuel on
  board.
- It empties its flight plan as its power goes off, e.g. as you shut
  down. At the route's start, before you have flown from there, the
  route loads again by itself.

The G3000 carried over from MSFS 2020 gets no route from the plugin:
the EFB app sends it there, as to [other avionics](#other-avionics).

## The G3X Touch

In aircraft with Working Title's G3X Touch of MSFS 2024, the route goes
in as to the [G1000](#the-g1000), but without altitudes: its flight plan
has no VNAV. The EFB app's pilot log still shows them. What differs:

- The first display, the only one or usually the PFD, shows the texts
  and asks in the message dialog of its MFD pane, **LOAD** or **KEEP**,
  which a display showing only the PFD splits to show it.
- The user waypoints are the G3X Touch's own, so its maps show them,
  named as the G1000's are, e.g. `VRP01`.
- A Direct-To isn't kept to a point off the route, nor without a course
  to the first point, as the G3X Touch makes one there itself: it flies
  to the nearest leg.
- It empties its flight plan as its power goes off, as the
  [G3000](#the-g3000) does, and the route loads again as there.

Where the G3X Touch can fly the flight plan of another navigator, e.g. a
GNS 430 or a GTN, the plugin loads no route: the
[EFB app](#other-avionics) sends it to the aircraft's avionics, and the
plugin only sets the [fuel totalizer](rules.md#the-fuel-totalizer).

## The TDS GTNXi

With the [TDS GTNXi](https://www.tdssim.com) installed, SkyDemonConnect
writes the route as the GTN's flight plan,
`%PROGRAMDATA%\TDS\GTNXi\FPL\SKYDEMON.gfp`, without altitudes, and
its points' names to the GTN's user waypoints,
`%PROGRAMDATA%\TDS\GTNXi\user.wpt`, for you to import. In this order:

1. Save the route in SkyDemon before you start the flight.
2. Start MSFS. Before you start the flight, wait until the tray menu has
   a `GTN: SKYDEMON … ready` line, e.g.
   `GTN: SKYDEMON + 3 user waypoints ready`. The GTN reads the user
   waypoints only when it starts.
3. On the GTN, delete the previous route's user waypoints under
   **Waypoints → User Waypoints**: those whose comment starts with `SDC`,
   and the GTN's own whose comment is `GENERATED BY FLP IMPO`.
4. Choose **Waypoints → Import Waypoints**. The key is there while the
   file is: a route of airports only has none.
5. Open the flight plan catalog and choose **Menu → Import → SKYDEMON**.
6. Check the plan's points on the GTN's map.
7. For an IFR flight, load the SID, the STAR and the approach there, as the
   file can't have them. Of a [SimBrief plan](simbrief.md#the-sid-and-the-star)
   the EFB app shows the points of the SID and the STAR planned, and
   [follows along](efb.md#the-sid-and-the-star-without-the-avionics-plan). Of an
   ILS it shows [the frequency and the rate of descent](efb.md#the-approach).

Of a plan with [several landings](routes.md#routes-with-several-landings),
the user waypoints hold every route's points: at a stop, only import
SKYDEMON (step 5).

Not tried in the sim yet: whether the [HSI's
course](cockpit-setup.md#the-heading-bug) stays yours with the GTN in OBS
mode, and how an autopilot in **NAV** takes a course that goes along with its
legs.

When something goes wrong:

- **The tray's `GTN: SKYDEMON … ready` line is gone:** save the route
  again in SkyDemon, even unchanged.
- **SKYDEMON isn't listed:** restart the GTN, as some versions read the
  folder only when they start.
- **Importing SKYDEMON fails, or a point is far from where SkyDemon has
  it:** the GTN's own data may lack one of the sim's idents. Please
  report it with the log, which says which points went by ident.
- **Points show as `USRnnn`:** delete the GTN's `USRnnn` and the old
  `SDC` user waypoints, then import the waypoints again before the plan.
  For a route saved since MSFS started, e.g. during the flight, restart
  MSFS first.
- **`User waypoint import failed`:** please report it with the log and
  the GTN's `user.wpt`.
- **The tray says the user waypoints aren't SkyDemonConnect's:** that
  file may hold your own, so it is left alone: move it elsewhere and
  restart MSFS.
- **The tray says SkyDemonConnect, run as administrator, doesn't write
  the GTN's flight plan:** start it once yourself, not as administrator,
  or remove other users' Modify and Full control on the GTN's folder
  (Properties → Security).

The files and how their points are named:
[The TDS GTNXi's files](rules.md#the-tds-gtnxis-files).

## Other avionics

Avionics without a plugin of their own, e.g. the GNS 430 and 530 of
MSFS 2024, get the route from the [EFB app](efb.md). It sends it as
**Send to Avionics** of MSFS's own EFB does, to all of the aircraft's
avionics that take routes from the EFB:

- [At the route's start](routes.md#at-the-routes-start) by itself, about
  15 seconds after the flight has started or as soon as you save it, and
  it [sets up the cockpit](cockpit-setup.md).
- Elsewhere and in flight, a route saved during the flight brings a
  notification: open the app and tap **Send to avionics**. **Send
  again** sends it once more, e.g. after you changed the flight plan in
  the avionics.

Load the SID and the STAR in the avionics: the EFB app
[shows SimBrief's](efb.md#the-sid-and-the-star-without-the-avionics-plan), as
these avionics don't tell theirs.

What it can't do:

- Send altitudes per leg: the avionics get the route's highest as the
  cruise altitude.
- Name the user waypoints in avionics that name them themselves.
- Set radios or an autopilot that ignore MSFS's standard events: the
  app says what wasn't taken, see
  [Read back and set again](cockpit-setup.md#read-back-and-set-again).

On an HSI whose course you turn by hand, NAV1's course goes to the runway
as you line up and then follows the GPS's legs, also those of a TDS GTN, while
the CDI is on GPS, also with NAV1 on a VOR, see
[The heading bug](cockpit-setup.md#the-heading-bug).

In an aircraft whose G1000, G3000 or G3X Touch loads the routes, the app
sends nothing and says what became of the newest: loaded, asked about,
or not loaded, why and what to do. In Black Square's Bonanza the cockpit
set-up turns the KAS 297B's knob for the autopilot's altitude, see
[The avionics](rules.md#the-avionics).
