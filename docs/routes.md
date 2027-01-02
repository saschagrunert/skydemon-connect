# SkyDemon routes

How the route you last saved in SkyDemon on this PC reaches the avionics
and the EFB app, which route of a plan with several landings it is, its
altitudes, and the plugin. How its points get names is in
[Names of the route's points](names.md); the exact rules are in
[rules.md](rules.md).

- [How the route gets there](#how-the-route-gets-there):
  [at the route's start](#at-the-routes-start) and
  [saved before the flight](#saved-before-the-flight)
- [Routes with several landings](#routes-with-several-landings)
- [Altitudes](#altitudes)
- [Plugin updates and turning routes off](#plugin-updates-and-turning-routes-off)

## How the route gets there

SkyDemonConnect hands out the route saved last in SkyDemon's Routes
folder on this PC, also in a folder in it. Plan on a tablet, then open
and save the route in SkyDemon on the PC.

With the [G1000](avionics.md#the-g1000) (the
[G3000](avionics.md#the-g3000) and the
[G3X Touch](avionics.md#the-g3x-touch) alike):

1. Save the route in SkyDemon on this PC.
2. Start the flight in MSFS. [At the route's start](#at-the-routes-start)
   the G1000 loads the route by itself, also over the flight plan MSFS
   started the flight with, e.g. of its World Map. Over one typed in,
   changed or loaded by another tool since, the MFD asks.
3. Elsewhere and in flight, the MFD asks about a route saved during the
   flight: **LOAD** it, or **KEEP** the flight plan. One
   [saved before the flight](#saved-before-the-flight) isn't offered
   there: tap **Load in the G1000** in the EFB app.

Another folder is set with **Routes folder** in the tray's
**Settings…**. If nothing arrives, or the MFD says why not, see
[Common problems](troubleshooting.md#common-problems) and
[the message list](troubleshooting.md#on-the-mfd).

The [EFB app](efb.md) shows the route as a pilot log, and sends it to
[other avionics](avionics.md#other-avionics) by itself at the route's
start, otherwise when you tap **Send to avionics**. The
[TDS GTNXi](avionics.md#the-tds-gtnxi) gets it as a flight plan file to
import. **File on VATSIM**, **Copy ICAO flight plan**, **Plan in SimBrief**,
**Open in Navigraph Charts**, **Open in the planner** and **Save route for
MSFS** take it too, see
[Flight plans for VATSIM and MSFS](flight-plans.md) and
[Planning in SimBrief](simbrief.md#planning-in-simbrief).

The exact rules: [Loading and sending](rules.md#loading-and-sending).

### At the route's start

This means on the ground, slower than 30 kt, within 5 NM of the route's
first point. Only there do the G1000, the G3000 and the G3X Touch load a route
by themselves, and the EFB app send it. The one that does
[sets up the cockpit](cockpit-setup.md) for it, once a flight and after
each [turnaround](cockpit-setup.md#a-turnaround).

### Saved before the flight

A route saved before the flight, likely one for another day, is loaded
or sent by itself only at its start, before you have flown. Elsewhere the
MFD and the EFB app say how far away it starts, see
[A flight without a route](efb.md#a-flight-without-a-route). To fly it,
tap **Send to avionics** in the EFB app, or **Load in the G1000** there.
Or land at its start and shut down: after that
[turnaround](cockpit-setup.md#a-turnaround) it is loaded or sent.

## Routes with several landings

SkyDemon saves a plan with several landings, e.g. from A to C with a stop
at B, or a round trip from A to B and back, as several routes in one
file: one for each flight, from one landing to the next, each with its
own altitude, rules, cruise profile, fuel and payload. SkyDemonConnect
hands out one of them at a time, the one you fly: to the avionics, the
EFB app, the GTN, VATSIM's form, SimBrief's page and **Save route for
MSFS** alike. VATSIM's form, the ICAO flight plan copied and SimBrief's
page can be of another route of the file alone, see
[Planning in SimBrief](simbrief.md#planning-in-simbrief). In short:

1. At first it hands out the first route that starts where the aircraft
   is, else the one selected in SkyDemon as you saved the file. The
   routes keep SkyDemon's order.
2. Land at the next route's start and taxi off the runway: after 20
   seconds on the ground there it hands out that route, which the
   avionics load by themselves, as at any
   [route's start](#at-the-routes-start). On blocks with the engine
   stopped, the cockpit is set up for it, as at the flight's start, see
   [a turnaround](cockpit-setup.md#a-turnaround). The EFB app's page
   **Flight** shows the route as
   [**Next**](efb.md#the-flight-summed-up), with what to do for it.
3. To fly another one, e.g. to start over, pick it: in the tray menu
   under **Route for the avionics**, or on the EFB app's page **Plan**
   by a tap on the route, then on **Use this route**. It is as if you
   saved it in SkyDemon just then: at its start it loads by itself,
   elsewhere and in flight the avionics ask, also after **KEEP**, or you
   tap **Send to avionics** or **Load in the G1000**. It stays until you
   have flown it, saved the file again or another; then it goes on by
   itself.

What the GTN needs at a stop is in
[the TDS GTNXi](avionics.md#the-tds-gtnxi).

An alternate, set in SkyDemon or by the
[SimBrief import](simbrief.md#importing-from-simbrief), is no route of its
own: to fly on from there or from the destination, add a route to the plan
in SkyDemon.

The tray menu says which it hands out, e.g.
`Route: EDDP-EDAC (route 2 of 3)`, the EFB app below the route's name,
e.g. `Route 2 of 3`, both with `picked by you` after it while one you
picked is, and the log (`route: route 2 of 3 of Plan.flightplan, as the
aircraft is on the ground at its start`, or `picked in the tray`).

The exact rules: [Routes with several landings](rules.md#routes-with-several-landings).

## Altitudes

The G1000 and the G3000 get the altitudes of SkyDemon's profile, but
show only those of the descent, from the last waypoint reached climbing
down to the destination's circuit altitude: VNAV only flies descents, so
the climbs stay yours. Where one can't be shown, e.g. of a descent
before the last climb, the MFD says how many are left out. The G3X Touch
and the TDS GTNXi get none, other avionics only the highest as a cruise
altitude.

The exact rules: [Altitudes](rules.md#altitudes).

## Plugin updates and turning routes off

SkyDemonConnect installs its plugin and the EFB app in MSFS 2024's
Community folder. MSFS reads them only as it starts, so after an update
of SkyDemonConnect they are updated while MSFS is closed, or as it
closes: when the MFD or the EFB app says so, quit or restart MSFS.

**SkyDemon routes** in the tray's **Settings…** turns the routes off,
from the next start, as `-no-route` does for one start: nothing gets a
route, and the plugin is no longer installed or updated. The tray's
[import from SimBrief](simbrief.md#importing-from-simbrief) still works.
To remove the plugin, turn the routes off first, as with them on
SkyDemonConnect installs it again; quit SkyDemonConnect, and delete the
`skydemon-connect-plugin` folder from the Community folder while MSFS is
closed, see [Update and uninstall](install.md#update-and-uninstall).

The exact rules: [Loading and sending](rules.md#loading-and-sending).
