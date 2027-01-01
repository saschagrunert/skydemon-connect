# The cockpit set-up

At the route's start SkyDemonConnect sets up the cockpit for the route
you last saved in SkyDemon on this PC: the fuel and payload, the radios,
the heading bug and courses, the altimeter, the autopilot's altitude and
the transponder's VFR code.
It does so once a flight, so that what you set after it stays. In
flight, before the destination, it also puts the destination's
frequencies on the COM radios' standby; the
[heading bug](#the-heading-bug) it sets again as you line up for takeoff
and on final. Its [switches](#the-switch) are in the EFB app: tap
**Cockpit**, then its last line.

How the route gets to the avionics is in
[SkyDemon routes](routes.md#how-the-route-gets-there), the pilot log and
loading fuel and payload by hand in [The EFB app](efb.md).

- [What it sets](#what-it-sets): all of it in a table
- [When it sets up](#when-it-sets-up): [the switch](#the-switch),
  [read back and set again](#read-back-and-set-again),
  [a changed or another route](#a-changed-or-another-route),
  [anew with a tap](#anew-with-a-tap), [a turnaround](#a-turnaround),
  [without a route](#without-a-route)
- [Arrival presets](#arrival-presets)
- [The next call](#the-next-call) and [the next VOR](#the-next-vor)
- [The heading bug and course from takeoff on](#the-heading-bug)

## What it sets

It sets each of these the aircraft has, the COM radios from MSFS's data
of the airport at the route's first point:

| Item                                             | Set to                                                                                                                                                                                                 | From                                        | Not set                                                                                                                                                                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fuel and payload                                 | the route's                                                                                                                                                                                            | the route                                   | with [their switch](#the-switch) off; with an engine running; until the parking brake is set, but in a glider; where you changed them since the app loaded them; the fuel alone where its unit isn't known, or at a stop with [**Refuel at stops**](#the-switch) off |
| Fuel totalizer of the G1000, G3000 and G3X Touch | the fuel on board, the fuel used 0                                                                                                                                                                     | the tanks, once loaded                      | where the fuel wasn't loaded                                                                                                                                                                                                                                         |
| COM1                                             | the first you call: Delivery, else Apron, Ground, Tower, CTAF, Unicom, Radio or Multicom; VFR, at a field with neither Tower nor Ground, Delivery comes last                                           | MSFS's airport data                         | without any of these                                                                                                                                                                                                                                                 |
| COM1 standby                                     | the next you call, e.g. Ground, Tower or FIS                                                                                                                                                           | MSFS's airport data; a FIS also openAIP's   | without a next one                                                                                                                                                                                                                                                   |
| COM2                                             | the departure ATIS, else the AWOS or ASOS, else guard, 121.500                                                                                                                                         | MSFS's airport data                         | only without a COM2                                                                                                                                                                                                                                                  |
| COM2 standby                                     | another ATIS, else guard                                                                                                                                                                               | MSFS's airport data                         | without any ATIS, AWOS or ASOS                                                                                                                                                                                                                                       |
| Receive of COM1 and COM2                         | on; the radio you transmit on stays                                                                                                                                                                    |                                             | never turned off                                                                                                                                                                                                                                                     |
| NAV1                                             | the route's first VOR, standby its second                                                                                                                                                              | the route                                   | without that VOR                                                                                                                                                                                                                                                     |
| NAV2                                             | the route's second VOR, standby its third                                                                                                                                                              | the route                                   | without that VOR                                                                                                                                                                                                                                                     |
| ADF standby                                      | the route's first NDB                                                                                                                                                                                  | the route                                   | without an NDB                                                                                                                                                                                                                                                       |
| Heading bug                                      | the first leg's magnetic course; lined up on a runway, its magnetic heading                                                                                                                            | the route, MSFS's magnetic variation        | without an autopilot                                                                                                                                                                                                                                                 |
| Course of NAV1 and NAV2                          | the course to the VOR on its active, else the first leg's; NAV1's lined up on a runway, [set by hand](#the-heading-bug), its heading, with a VOR only with the CDI on GPS                              | the route, the VOR's declination            | without a NAV radio                                                                                                                                                                                                                                                  |
| Altimeter                                        | the QNH, rounded down, in hPa or in inHg as the field gives it; also on the other altimeters, e.g. the COWS DA40's standby one                                                                         | MSFS's sea-level pressure                   | below 900 or above 1100 hPa                                                                                                                                                                                                                                          |
| Autopilot's altitude                             | VFR: the first leg's altitude; IFR: the filed level                                                                                                                                                    | the route                                   | while an altitude hold is engaged, without an autopilot, or for a route without an altitude                                                                                                                                                                          |
| Transponder's code                               | VFR: 1200 in Canada and the USA with Alaska, Hawaii, Guam, Puerto Rico and the US Virgin Islands, 7000 where the code starts with E or L, most of Europe, and in the Canary Islands, Ceuta and Melilla | the departure's ICAO code or region         | elsewhere; IFR; over a code ATC may have assigned; after the first set-up, but for a new place after a move; in a turnaround                                                                                                                                         |
| COM standby for the arrival, in flight           | see [Arrival presets](#arrival-presets)                                                                                                                                                                | MSFS's airport data of the destination      | what you tuned already, and all of it on a circuit                                                                                                                                                                                                                   |
| COM1 standby, whom you call next                 | see [The next call](#the-next-call)                                                                                                                                                                    | MSFS's airport data; a FIS also openAIP's   | what you tuned already                                                                                                                                                                                                                                               |
| NAV1 standby, the next VOR, in flight            | see [The next VOR](#the-next-vor)                                                                                                                                                                      | the pilot log, MSFS's data of the VOR       | what you tuned already; a localizer; with an approach loaded                                                                                                                                                                                                         |
| Heading bug and course, from takeoff on          | see [The heading bug](#the-heading-bug)                                                                                                                                                                | MSFS's runway, the approach in the avionics | the bug in HDG mode; over what you turned yourself                                                                                                                                                                                                                   |

What isn't set stays as it is, and so does a radio the aircraft lacks.
Where no route counts for the flight, only the altimeter and the COM
radios are set, see [Without a route](#without-a-route). It sets up
once, so set what ATC clears after it, e.g. a lower initial altitude.

The MFD says what it set in one line, the EFB app's page **Cockpit** each
value, above them in amber what to set by hand, as the aircraft didn't take
it; a route plugin's in one line there too. **All it set, and why**,
tapped, lists each value the app set with where it came from, and what it
didn't set and why; the page's last line has [the switches](#the-switch):

<img src="images/efb/cockpit-expanded-936.png" width="420"
alt="The EFB app's page Cockpit with two lines tapped: below All it set, and
why Handed to the avionics at 14:32Z with Send again, each value and where it
came from, e.g. Autopilot altitude 2,500 ft: the route's first leg, the
Heading 110 degrees with runway 11, set at takeoff, and what it didn't set
and why, e.g. ADF not set: no NDB on the route; below Set-up switches,
create aircraft the switches Cockpit set-up, With fuel and payload,
Refuel at stops, Next frequency on standby and Heading bug and course,
all on, Create SkyDemon aircraft, and SkyDemonConnect's version">

The page **Cockpit**, both its lines tapped.

The exact rules:
[What the cockpit set-up sets](rules.md#what-the-cockpit-set-up-sets),
with [fuel and payload](rules.md#fuel-and-payload),
[the fuel totalizer](rules.md#the-fuel-totalizer),
[COM radios](rules.md#com-radios),
[NAV, ADF, heading and course](rules.md#nav-adf-heading-and-course),
[the altimeter](rules.md#the-altimeter),
[the autopilot's altitude](rules.md#the-autopilots-altitude) and
[the transponder](rules.md#the-transponder).

## When it sets up

The cockpit is set up once a flight, on the ground at the
[route's start](routes.md#at-the-routes-start) before the aircraft has
flown, slower than 5 kt, once the avionics have had power for 5
seconds. The fuel and payload need no power: they load cold and dark as
well, once the route is there, the engines off and, but in a glider, the
parking brake set. The page asks for the brake where it is off: set it
before the engine start. In every aircraft, turn on

1. the battery,
2. the avionics, before the engine start, e.g. for the clearance of an
   IFR flight, or after it: the rest is set then.

The EFB app's page **Cockpit** shows which of them is next. The route
plugin of the G1000, the G3000 or the G3X Touch sets up as it loads the
route, else the EFB app as it sends it to
[other avionics](avionics.md#other-avionics). It never sets up in the air
or away from the start, so not for a route saved in flight elsewhere.

<p>
<img src="images/efb/battery-936.png" width="420"
alt="The EFB app's page Cockpit, cold and dark at the route's start: the
status line Turn on the battery, on blue; the steps Route, At its
start and Fuel, payload ticked, Battery marked, Avionics and Cockpit set to
come; and the values that will be set">
<img src="images/efb/avionics-936.png" width="420"
alt="The same with the battery on: the status line Turn on the avionics or
start the engine; Battery ticked too, Avionics marked">
</p>

Cold and dark at the route's start: the fuel and payload are aboard, the
battery is next. Then the avionics, now or once the engine runs.

Saved in SkyDemon with other fuel or payload before the avionics are on,
the route loads them again while the engines are off, unless you changed
them. An aircraft that puts its own back as you switch the battery or the
avionics on, or takes none before, has them loaded once more, with the
engines still off. Those you change within 8 seconds of that switch count
as the aircraft's, so wait with it.

Where a step stays although its switch is on, the page says so after 30
seconds, of avionics that may wait for the engine only once that runs:
that aircraft doesn't tell MSFS that it has power, so set the cockpit by
hand, and report it.

Each value goes in over what the aircraft held, also what you set
before, but for a transponder code ATC may have assigned. After it, what
you set stays for the flight, also when the route is loaded or sent
again, but for the cases below, a new place after a
[move on the ground](rules.md#words-used-on-this-page), e.g. with MSFS's
airport selection, the [arrival presets](#arrival-presets),
[the next call](#the-next-call), [the next VOR](#the-next-vor) and
[the heading bug](#the-heading-bug).
**Restart flight** starts a new flight, which sets up again.

The exact rules:
[When the cockpit is set up](rules.md#when-the-cockpit-is-set-up).

### The switch

On the EFB app's page **Cockpit** tap the last line, **Set-up switches,
create aircraft**. The switch **Cockpit set-up** turns all of it off, and
on again. It is on by default, kept across SkyDemonConnect's starts, and
goes for the route plugin too. So does **With fuel and payload** below it:
off, the set-up sets the rest and leaves the fuel and payload to you, e.g.
for an aircraft that loads them with a tablet of its own. **Load fuel and
payload** still loads them, and the check
[before takeoff](efb.md#before-takeoff) still compares them.

**Refuel at stops**, off, keeps the fuel aboard in a
[turnaround](#a-turnaround), e.g. to tanker fuel for several legs: the
set-up then loads the payload alone. At a flight's start and after a move
it loads the fuel all the same, and **Load fuel and payload** loads both
at a stop too. Before takeoff the app then warns only where the fuel kept
is too little for the leg, or makes the aircraft too heavy, see
[Before takeoff](efb.md#before-takeoff).

**Next frequency on standby** turns [the next call](#the-next-call) and
[the next VOR](#the-next-vor) off and on, and **Heading bug and course**
[the heading bug](#the-heading-bug) then, each on its own: both also work
with **Cockpit set-up** off.

The line says which are off without a tap:

<p>
<img src="images/efb/switched-off-936.png" width="420"
alt="The EFB app's page Cockpit with two switches off: Fuel and payload not
loaded: left to you, as their switch is off, with Load fuel and payload;
Cockpit for EDKB-EDFE with the values set; and below Set-up switches, create
aircraft: Off: fuel and payload, next frequency on standby">
</p>

### Read back and set again

What the aircraft didn't take, 2 seconds after it was set, the MFD names
after `not taken:` and the EFB app shows in amber below
`Set by hand, not taken by this aircraft:`.
Radios that boot slowly, e.g. a TDS GTN's, may put back their own
frequencies, so each value is read again 10 seconds later, and one that
changed, also one you changed yourself, e.g. the heading bug, but not a
transponder code ATC may have assigned or a frequency
[tapped on the page](efb.md#tap-a-frequency), is set again, once. Its
line in the EFB app then ends with e.g.
`(set again after it changed to 120)`. Set your own after that: a
frequency you tune or flip then stays yours; one set back to what the
radio held before may be set again, as each radio is read once more
after a minute.

The G3000 and the G3X Touch put the autopilot's altitude to 0 as their
power comes back, e.g. after you switched them off for the engine start:
it is set again too, unless you changed it.

### A changed or another route

Saved again at its start before the flight, e.g. with another level, the
route sets again what it changed: the autopilot's altitude, the heading
bug and courses, the NAV radios, the ADF, and the COM radios where
MSFS's airport data changed. So does another route from the same start,
e.g. to another destination. What you changed since stays, and so does
the QNH. With the avionics off it waits for their power, as the page
shows. After the set-up, fuel and payload on board stay where a route
plugin loads the routes: the check [before takeoff](efb.md#before-takeoff) tells you
where they differ.

### Anew with a tap

Tap **Set up the cockpit now** on the EFB app's page **Cockpit**: it
sets up all of it anew but the transponder, e.g. after a GTN restarted,
also where a route plugin does it. The switch must be on and the aircraft
stand on the ground: at the route's start it sets up for the route,
elsewhere or without one for the airport you stand at, its altimeter and
COM radios alone. With the avionics off, the page shows the steps until
they have power; what was set stays until then. After a landing it
doesn't wait for the engines to stop. The fuel and payload load only with
the engines off and, but in a glider, the parking brake set; after such a
tap with an engine running they load as the engines stop and the avionics
have power.

**Send to avionics** and **Send again** do the same once they sent the
route; in flight they only send it.

### A turnaround

Landed and [on blocks](efb.md#the-block-times) with every engine
stopped, the newest route at the stand sets up as at a flight's start, but
for the transponder's code, which stays: the next of a plan with
[several landings](routes.md#routes-with-several-landings), a SimBrief
plan imported or a route saved there. One that comes as you taxi in
waits until then. An aircraft whose engines MSFS never showed running,
e.g. a glider, needs 30 seconds on blocks with the parking brake set, or
5 minutes. The route just flown, back at its departure, e.g. after
circuits, is left as it is: tap **Set up the cockpit now**. At a stop
with an engine running, tap it too: by itself the set-up waits until the
engine stops. The fuel planned replaces what is left in the tanks, unless
you turn [**Refuel at stops**](#the-switch) off. With no next route at the
stand, nothing is set yet, see [Without a route](#without-a-route).

### Without a route

Where [no route counts for the flight](efb.md#a-flight-without-a-route),
also in a turnaround back at the departure after circuits, the airport
where the aircraft stands sets up alone, the nearest with a runway within
5 NM, else the nearest: the altimeter and the COM radios, as at a VFR
departure. A route that comes to count at the stand later sets up at its
start, and what you changed since stays.

After a landing that waits for the next flight: as the engine stops, your
radios and the altimeter stay as they are. Turn the avionics off and on
again after it, also hours later, and they are set, with the QNH as it is
then. Off already as the engine stops, on again is enough; the starter
pulling their power down doesn't count. It is the same with a next route
you answered with **KEEP**. A route saved or picked there sets
up at once, or, where it starts where you took off, e.g. another circuit,
the airport alone. So does a tap on **Set up the cockpit now**. Where the
avionics always have power, only a route or a tap does it.

For a fresh QNH, tap **Set up the cockpit now**, see
[Anew with a tap](#anew-with-a-tap): it leaves the flight plan as it is.
**Send to avionics**, or **Load in the G1000**, sends your newest route
although it doesn't count for the flight, e.g. yesterday's, and replaces
the flight plan.

## Arrival presets

In flight, as the aircraft comes within 30 NM of the route's destination
and is nearer it than the departure, the COM radios' standby is preset
for the arrival, once: COM1's to whom you call first inbound, the
destination's Approach, else its Tower, CTAF, Unicom, Radio, Multicom or
FIS, and COM2's to its ATIS, else its AWOS or ASOS. VFR, to a field with
neither Tower nor Ground, its CTAF, Unicom, Radio or Multicom goes before
the Approach. The destination's QNH is told, never set.

Only the standby frequencies: the active ones, and what you receive and
transmit on, stay as they are, so that nothing changes under you or
under an ATC program, e.g. BeyondATC. Flip-flop when it is time. A
frequency you tuned already stays, e.g. after ATC handed you to the
Approach. Pick another route in flight, e.g. the way back, or save the
next route, and the presets stay with the one you fly until you load or
send the other. A notification says what was preset.

The exact rules: [Arrival presets](rules.md#arrival-presets).

## The next call

10 seconds after you flip COM1 to one of the field's frequencies, whom
you call next goes on COM1's standby, so that you only flip-flop from
one to the next:

- departing: Delivery, Apron, Ground, Tower, then the FIS of a VFR route
  or the Departure radar of an IFR one;
- arriving, from where the [arrival presets](#arrival-presets) come:
  Approach, Tower, Ground, Apron, or the alternate's once you divert.

One the field doesn't have is left out, e.g. Delivery is followed by the
Tower where there is no Ground, and so is one on the same frequency. In
the circuit, the Tower is the last. A field without a Tower has its own
station, e.g. a CTAF, and departing the FIS after it.

The active frequency is never touched. The 10 seconds let you flip back
to the former one, which a flip leaves on standby, while nobody answers;
flip back and it stays. A standby you or an ATC program tuned, or you
tapped on the page **Flight**, stays too, also once you flipped to it and
back. Each comes once a flight, so one you changed doesn't come back. A notification says what was set, or
that the aircraft didn't take it, then tune it yourself.

The frequencies are those of MSFS's airport data, a FIS openAIP's where
MSFS has none. Those on VATSIM or IVAO can differ: tune what the
controller says, or turn **Next frequency on standby** off on the EFB
app's page **Cockpit**.

The exact rules: [The next call](rules.md#the-next-call).

## The next VOR

The set-up tunes the route's first three VORs. In flight the next one goes
on NAV1's standby, so that you only flip-flop there too: 10 seconds after
you passed the one before, or flipped NAV1 to it, unless a NAV radio has it
already. On the way in the last one before the destination comes the same
way.

It is the next along the pilot log: the route's, and those of the SID and
the STAR, which SkyDemon's route lacks, where the log has them from the
G1000's or the G3000's flight plan or from the
[SimBrief plan](simbrief.md). Fly a Direct-To past one or load another
route, and it is the next on that way. One whose frequency MSFS doesn't know
is left out.

Never touched are an active frequency, a standby you or another program
tuned or you tapped, and one on a localizer, 108.10 to 111.95 with an odd
tenth: the VOR waits until that is gone. An ILS is yours or the
avionics', so none comes while NAV1 receives a localizer, or is on one you
tuned since the start, nor while an approach is loaded in the G1000, the
G3000 or the G3X Touch. Started in flight, SkyDemonConnect takes the standby
it finds for yours. Each comes once a flight, with a notification, e.g.
`Next VOR: NAV1 standby 114.70 RDG`, or that the aircraft didn't take it,
then tune it yourself.

It has the switch of the next call, **Next frequency on standby**.

The exact rules: [The next call](rules.md#the-next-call), 9 and 10.

## The heading bug

After takeoff **HDG** should fly straight ahead, not turn to a first leg
that may point the other way, and so it should once an approach is broken
off. So the heading bug is set at two moments:

- lined up for takeoff, to the runway's magnetic heading;
- established on the final of the approach loaded in the G1000, the G3000
  or the G3X Touch, also their own visual one, to its course, as the
  [approach's card](efb.md#the-approach) has it; on a back course, the way
  you fly.

Each comes once: turn the bug after it, and it stays. On the ground, a bug
you turned yourself stays too, e.g. to the heading ATC gave you. It is never
set while **HDG** is on, also with the flight director alone: on vectors it
follows once the localizer is captured. A go-around leaves it, and the next
final sets it anew. Never set are a mode or an altitude, and in other
avionics, whose approach SkyDemonConnect can't see, the bug only at takeoff.

In those, without a route plugin, e.g. with a TDS GTN and an HSI whose
course you turn by hand, NAV1's course goes along:

- lined up for takeoff, with the bug to the runway's heading;
- from 400 ft above the ground on, to the desired track of each leg of the
  GPS, also a SID's, once, some ten seconds after the leg came, also in
  **HDG**.

That is while the CDI is on GPS, also with NAV1 on a VOR. Switch the CDI to
NAV1, a GTN's VLOC, in flight, on a VOR of the route or
[the next one](#the-next-vor), and 3 seconds later the course goes, once, to
that of the leg to that VOR, of the route as it was set up or of the pilot
log's SID or STAR, also with an autopilot in **NAV**; back on GPS, to that of
the leg flown.
It stays as the GPS had it, for you to check:

- past that VOR;
- where the GPS's leg leads to or from the VOR by another course than the
  route's, e.g. on a Direct-To or a VOR approach;
- on any other VOR, or with nothing set up since the last landing.

The course is yours, and stays:

- once you turned it: before takeoff through the first leg, in flight until
  the next leg, and on two legs in a row, the CDI on GPS, for the flight;
- in flight with the CDI on NAV1, but once as you switch it there, or with a
  localizer that NAV1 receives or you tuned since the takeoff;
- lined up with the CDI on NAV1, where that is on a VOR of the route or one
  you tapped, or receives a station;
- with the GPS in OBS mode, and along an arc;
- after a takeoff with the GPS still on a leg back to that airport, e.g. as
  you load the next route only then, or on a touch and go.

NAV2's course stays. The GPS's desired track counts only where it fits its
points or the track you fly. A TDS GTN tells the sim that track, its points
and whether its CDI is on GPS or VLOC. With a GTN, two things aren't tried in
the sim yet: whether the course stays yours in OBS mode, and how an autopilot
in **NAV** takes a course that moves. Where yours does something odd, turn
**Heading bug and course** off and send the log, which says what the GPS told
and names each leg whose course went along.

A notification says so, e.g. `Heading bug 247°, runway 25` or
`Heading bug and course 247°, runway 25`, of the legs the first alone, of a
VOR's course none, or that the aircraft didn't take it, then turn it
yourself; the page **Cockpit** shows them as **Heading** and **NAV1 course**.
To set it all by hand, turn **Heading bug and course** off on that page.

The exact rules: [The heading bug](rules.md#the-heading-bug).
