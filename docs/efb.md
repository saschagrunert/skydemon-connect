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

- [What the page shows](#what-the-page-shows):
  [the status line](#the-status-line), [Plan](#plan),
  [Cockpit](#cockpit), [Flight](#flight) and
  [the trip from the side](#the-trip-from-the-side)
- [The pilot log](#the-pilot-log), with
  [the avionics' flight plan](#the-avionics-flight-plan),
  [its frequencies to tap](#tap-a-frequency),
  [the block times](#the-block-times) and
  [the flight summed up](#the-flight-summed-up)
- [A window in the PC's browser](#a-window-in-the-pcs-browser), e.g. on a
  second monitor
- [When SkyDemonConnect doesn't answer](#when-skydemonconnect-doesnt-answer)
  and [news and warnings](#news-and-warnings)
- [Import latest SimBrief plan](#import-latest-simbrief-plan)
- [A flight without a route](#a-flight-without-a-route)
- [Fuel and payload](#fuel-and-payload),
  [the balance as planned](#the-balance-as-planned) and
  [before takeoff](#before-takeoff)
- [Takeoff and landing](#takeoff-and-landing)
- [Create SkyDemon aircraft](#create-skydemon-aircraft)

## What the page shows

The app has three pages, whose tabs are at the top: **Plan** before the
flight, **Cockpit** at the route's start and **Flight** once an engine
runs and the cockpit is set for the route, at the latest off blocks: with
the avionics turned on after the engine start it waits for the set-up. It
opens the one you need by itself, twice a flight at most; tap a tab for
another one, which then stays until the next part of the flight.

<p>
<img src="images/efb/plan-936.png" width="420"
alt="The EFB app's page Plan on the tablet, 936 px wide: the tabs Plan,
Cockpit and Flight; the status line New route: not in the avionics yet; the
route EDKB-EDFE with its distance, time and altitudes; the trip from the
side, Top of climb 6 min, 4,500 ft, 3,500 ft, Descend at 37 min, 7.8 NM
before, with its points below it; its alternate, EDFZ, 19 NM on, with 109.0
L left there, the two routes of a round trip to pick, 1 EDKB-EDFE, for this
flight, and 2 EDFE-EDKB, not in use, below them Send to avionics in blue; the
fuel, the payload, the takeoff weight, 73 kg below maximum, and what is left at
landing, 3:22 h in cruise, which load at EDKB, 5.6 NM away; the takeoff at
EDKB, the landing at EDFE and at the alternate, each with what is left after a
green tick, its runway drawn to scale, the climb or descent over 50 ft above
it, what is needed of it and the wind along it; and File on VATSIM, Plan in
SimBrief and Import latest SimBrief plan">
<img src="images/efb/flight-936.png" width="420"
alt="The EFB app's page Flight on the tablet, 936 px wide: the tabs, with
a green tick on Cockpit, as all is well; the next point, the altitude planned,
how far and how long it is and the heading to steer, the last 30 NM of the trip
from the side with the aircraft on them, Descend in 11 NM, 5:50 min, and the
destination, how far and how long it is, its time and the fuel left there,
116.4 L, 1.5 more than planned, below it the alternate, small; the ground
speed, the wind, below it an arrow up with 7 and one to the left with 12 kt,
fuel and flow; the destination's ATIS, marked STBY 2, its tower and ground and
the FIS there, 123.525, as buttons; the landing at the destination, its runway
drawn to scale, the descent from 50 ft above it, the wind along it, what is
left and the METAR nearest it, and below it in one line what is left at the
alternate; the pilot log with the 3 points passed in one row, the last at
15:01Z, and the ETAs and fuel left ahead; and the block times">
</p>

The page Plan with a route saved during the flight, 5.6 NM from its
start, and the page Flight after the cockpit set-up, on the tablet,
936 px wide, in portrait.

On the tablet a page has one column, its text as large as the EFB's own;
in a window at least 1140 px wide and wider than high it has two. A line
with an angle at its end shows more below it when tapped.

<p>
<img src="images/efb/flight-1280.png" width="480"
alt="The EFB app's page Flight in a window 1280 px wide: on the left the
next point with the trip from the side, what the aircraft does now in one
row, the destination's frequencies and the FIS there, and the landing at the
destination, with the METAR nearest it, and at the alternate; on the right the
pilot log and the block times">
</p>

The page Flight in a window 1280 px wide: two columns.

The page **Cockpit** has one column there too, with six values in a row. In
two columns the page **Plan** has the balance and the takeoff and landing
on the right, all else on the left; without either, the route on the left,
the rest on the right. The page **Flight** has the pilot log on the right,
and below it, while the takeoff or the landing shows on the left, the block
times, else on the left. Before the engines run it has the pilot log alone,
over the whole width.

### The status line

The line below the tabs, on every page, says the most urgent thing in a
few words, after a mark:

| Mark                    | What it tells                             |
| ----------------------- | ----------------------------------------- |
| a green tick            | all is well                               |
| a blue ring with a dot  | something to do, or something goes on     |
| a grey ring             | neither, e.g. the avionics are off        |
| an amber triangle       | look at it                                |
| a red disc with a cross | there isn't enough: fuel, runway, balance |

The same mark is on the tab of the page that has more of it, and the cards
have the same marks. A tap on the line opens that page: an angle at its end
says that there is something to do there. What is to do in SkyDemon has
neither.

What to do is e.g. the next step to a set cockpit, on blue,
`Turn on the battery`, or to answer the question on the MFD; else the line
says what the app did, e.g. `Route loaded, cockpit set 14:32Z`, with the
tick only for a route of this flight, once the cockpit was set for it. In
the air it goes while all is well. With the avionics off again before the
flight, it says so until they are on: what was set stays, and nothing is
set twice. While the page **Cockpit** shows the steps, it says which is
next, but on the way to the route's start what became of the route. With
the steps for the airport, as the route starts elsewhere, what became of
the route, also the question on the MFD, is on that page alone. A route
loaded without all its points or altitudes has the triangle, and the line
says what is missing. Where something is wrong the whole line is amber;
for what the aircraft didn't take only until the takeoff, then just its
mark, and after five minutes it no longer says so. Once an
engine runs and the cockpit is set, until the takeoff, it also says when
the SkyDemon running on this PC isn't connected, if you flew with it here
the last time.

Before the engine start it says what is worst in the plan, on every page:
no usable fuel left at the destination, too heavy, a runway too short or a
[balance](#the-balance-as-planned) outside, in red; what is only tight in
amber, on the page **Plan** alone. An aircraft that weighs more than its
maximum once [loaded](#fuel-and-payload), or
[without a route](#a-flight-without-a-route), comes before that and before
what differs [before takeoff](#before-takeoff), in red,
`Weight now 18 kg above maximum`, until the takeoff: in the air, where
nothing can be taken out, the page **Plan** alone says so. That
SkyDemonConnect isn't answering comes before it. In flight too little fuel
comes before all else, on every page, and once as a notification:

<img src="images/efb/low-fuel-936.png" width="420"
alt="The page Flight short of fuel: a red disc with a cross on its tab, the
status line on a red band, No usable fuel left at EDFE; below the trip from the
side the destination with 8.2 L left in red, 106.7 less than planned, and the
alternate with 1.5 L left there; the fuel on board, 13.0 L, in red">

Less fuel than the flight needs.

### Plan

- **The route:** its name and places, distance, and time in still air with
  climb and descent; [the trip from the side](#the-trip-from-the-side),
  with its altitudes; of a SimBrief plan, the
  [SID and STAR it has](simbrief.md#the-sid-and-the-star), which the
  route leaves out, and below each what the avionics have, once you loaded
  one there; its alternate, how far that is from the
  destination and the fuel planned to be left there if you climb again
  and fly on to it, in amber and red as on the page [Flight](#flight).
  The line below them says the aircraft and the rules; tapped, also the
  cruise, climb and descent planned with. In amber where MSFS has no airfield
  at its start, destination or alternate, and the nearest one, or where
  SkyDemon [saved an old route over a SimBrief
  plan](simbrief.md#importing-from-simbrief); a notification tells you each
  once, also before you start MSFS.
- **Several routes:** of a plan with
  [several landings](routes.md#routes-with-several-landings), tap one, e.g.
  **2 EDNV-EDMK**, to pick it. The one in use has a green bar at its left
  and says so, the one picked is blue. It stays picked, also after a
  landing, until the file is saved anew or another is the newest; tap the
  one in use to follow it again. The blue button below them is what you
  need now: **Use route 2** hands the one picked to the avionics,
  **Send to avionics** the one in use, where it wasn't sent.
- **Fuel and payload:** what SkyDemon plans, with the takeoff weight, how
  far that is from the maximum, and the fuel left at landing, with how long
  it lasts in cruise without the unusable fuel, see
  [Fuel and payload](#fuel-and-payload).
- **Balance** as planned, with an envelope in your SkyDemon aircraft, see
  [The balance as planned](#the-balance-as-planned).
- **Takeoff and landing:** how much of each runway you need, see
  [Takeoff and landing](#takeoff-and-landing).
- **File on VATSIM** and **Plan in SimBrief** open their form in the PC's
  browser, for the route picked above, which they name where it isn't the
  one in use, e.g. **File route 2 on VATSIM**. Below them is
  [Import latest SimBrief plan](#import-latest-simbrief-plan).

<img src="images/efb/plan-expanded-936.png" width="420"
alt="The page Plan with four lines tapped: below the route's line the
cruise, climb and descent planned with; below the fuel and payload each
load with the station it goes onto, and the endurance; below the takeoff
what the colours of its drawing are, the runways to pick, the slope, what lies
on them, from dry to snow, less of it, and how the 620 m needed come about; and
your own figures with their buttons">

The route's line, **Tanks and seats**, the takeoff and **Your own
figures** tapped.

### Cockpit

With all set as planned, this page is one card: the values set, and all else
below a tap. What asks for something stands above them.

- **The steps to a set cockpit:** while
  [the set-up](cockpit-setup.md#when-it-sets-up) waits, what is done and
  what to do now: the route, its start, the fuel and payload, which need
  no power, the battery, the avionics, then the cockpit is set. They are
  the same in every aircraft. The avionics may come after the engine
  start.
- **Load fuel and payload,** only where no set-up loaded them or will, with
  why, or [before takeoff](#before-takeoff) where they differ.
- **Route,** only while there is something to do or to know of it: to send
  it, or what the G1000, the G3000 or the G3X Touch did with it, e.g. that
  it asks, that it is
  [no route for this flight](#a-flight-without-a-route), or that the avionics
  have it while the values below are still of the one flown.
- **Cockpit:** each value [the set-up](cockpit-setup.md) set, before it
  each it will set, as far as the app knows it, e.g. the frequencies, but
  not those on standby; in amber above them what to set by hand, as the
  aircraft didn't take it; and what it didn't set though the route or the
  airport has it, and why. **All it set, and why** lists each value with
  where it came from, what else it didn't set, and when the route was handed
  to the avionics, with **Send again**.
  Set again for a changed route, it marks what changed; the
  [heading bug and course](cockpit-setup.md#the-heading-bug) set since show
  in their places. From
  [the turnaround](cockpit-setup.md#a-turnaround) after a landing on, it
  is of the next set-up, or says what that waits for.
- **Set-up switches, create aircraft,** tapped:
  [the cockpit set-up's switches](cockpit-setup.md#the-switch),
  [Create SkyDemon aircraft](#create-skydemon-aircraft) and
  SkyDemonConnect's version, e.g. `SkyDemonConnect v0.9.1`. With a switch
  off the line says so, e.g. `Off: fuel and payload`.

<p>
<img src="images/efb/starting-936.png" width="420"
alt="The EFB app's page Cockpit on the tablet, 936 px wide, at the
route's start: the status line Avionics are starting, on blue; the steps
Route, At its start, Fuel, payload, Battery and Avionics ticked, Cockpit set to
come; Cockpit set in 2 seconds, with a bar of five parts, three of them
filled; and Cockpit for EDKB-EDFE with the values that will be set">
<img src="images/efb/cockpit-936.png" width="420"
alt="The page Cockpit once it is set: the status line Route loaded, cockpit
set 14:32Z; Cockpit for EDKB-EDFE, with the altitude, heading, QNH, radios,
transponder, fuel and payload, All it set, and why to tap, and below it Set up
the cockpit now; and the line Set-up switches, create aircraft to tap">
</p>

The page Cockpit as the avionics start, and once the cockpit is set.

**Send to avionics** sends a route that wasn't sent, e.g. one saved
during the flight or away from its start, also from the page **Plan**;
**Send again**, below **All it set, and why**, sends it anew. Either sets
up the cockpit for it anew where it can. Where the G1000, the G3000 or the
G3X Touch loads the routes, the button loads the route there instead, e.g.
**Load in the G1000**, then **Load again in the G1000**. **Set up the
cockpit now** sets up the cockpit anew, see [Anew with a
tap](cockpit-setup.md#anew-with-a-tap); once all is set it is the last of
its card. It isn't there while the first
set-up at the route's start waits, e.g. for the avionics' power.

### Flight

- **Next:** the next point, the altitude planned to it, how far and how
  long it is and the heading to steer (**HDG**), with MSFS's wind, before
  the takeoff the track (**TRK**). A point of a SID, a STAR or an approach
  has the limit of its chart in the altitude's place, e.g. **min 5,000 ft**,
  in the colour of its part. Off the altitude planned by more than 250 ft, a
  figure before it says by how much, with an arrow up above it, or down
  where you are level below it. Below them are
  [the trip from the side](#the-trip-from-the-side), then the destination,
  how far and how long it is, its ETA and the fuel left there, with how much
  more or less that is than planned: in amber below what
  [the status line](#the-status-line) says, by the burn SkyDemon plans and
  the holding time and final reserve your aircraft has there, at least 30
  minutes, in red without usable fuel; and below that the route's
  alternate, small, how far on it is from there and the fuel left if you
  climb again and fly on to it, in amber and red alike. Divert
  to it on the last leg, and a few miles on it is the next point, straight
  from where you are, with its ETA and the fuel left there, until you turn
  back to the destination or to a point of its approach; the destination
  has the small line then, with what would be left if you did. After the
  landing, [the flight summed up](#the-flight-summed-up) instead and the
  next route.
- **What the aircraft does now:** the ground speed, MSFS's wind at the
  aircraft, true, the fuel on board and its flow, once an engine runs, and
  whether MSFS's unlimited fuel is on. The arrows below the wind show how
  much of it blows on you from ahead (↓), from behind (↑), from the right
  (←) or from the left (→), by your track, below 20 kt by your heading; the
  G1000's are always by the nose, so they differ in a crosswind.
  Where the engine burns from one of two tanks at a time, as in the
  DA40-XLS, a line in amber and a notification tell when to change them.
- [The approach](#the-approach) loaded in the avionics, from 30 NM before
  its final approach fix on.
- [The takeoff](#takeoff-and-landing) from the engine start on, once the
  cockpit is set, or off blocks, and within 30 NM
  of the destination the landing there and at the alternate, of an aircraft
  whose distances are known. Back to where you took off it comes on the
  route's last leg; diverting to the alternate from there, within 30 NM of
  that. Only the one you land at is drawn, with [its METAR](#the-metar) below:
  the other is one line with what is left there, until tapped.
- **FIS:** [whom to call where you are](#the-fis-where-you-are), with
  an openAIP key, below the pilot log's last point, with the other
  frequencies you need then.
- [The pilot log](#the-pilot-log), [the METAR](#the-metar) while no takeoff
  or landing has it, and [the block times](#the-block-times).

<img src="images/efb/diverted-936.png" width="420"
alt="The page Flight on a diversion: the next point is the alternate EDFZ,
5.2 NM and 3:12 min to go, heading 256 degrees; the trip from the side,
its last 30 NM, which end at EDFZ, with Descend now; below it 15:37Z and 110.6 L left there,
and small the destination EDFE, 14 NM and 7 min back, 108.9 L left; the landing
on runway 25R of EDFZ, 440 m left, with the METAR nearest it, and in one line
EDFE, 820 m left; in the pilot log EDFE dimmed, and below it EDFZ marked as the
point flown to, with its ETA and its fuel; above the runways the ATIS and tower
of EDFZ and the FIS there as buttons">

On the way to the alternate.

<img src="images/efb/landed-936.png" width="420"
alt="The page Flight after the landing: the ground, ATIS and tower of EDFE
as buttons; Next: EDFE-EDKB, route 2 of 2, with its distance, time and fuel,
and to set the parking brake and stop the engine; Landed at EDFE with five
stars, 15:35Z; the takeoff, five stars, straight, on speed; the approach, five stars, by eye, steady 3.4 degrees to the
threshold; the landing, five stars, soft, in the touchdown zone; 160 ft/min on a
scale from soft over firm to hard; the approach from the side, on its path all
the way down; runway 26 to scale, the aircraft where it touched down, 280 m past
the threshold and 2 m left of centre, that also as a dot on a small runway
ahead, and what the landing was calculated to need, 580 of 1,400 m; runway 29 of the
takeoff at EDKB alike, 380 m on the ground and up to 2 m left of centre,
calculated to need 260 m on the ground and 480 m to 50 ft; a table of
the flight and block time, fuel used, distance, cruise and fuel burn, flown,
planned and their difference, with bars of the time and the fuel, 9 minutes more
for the headwind and a longer way; the block times; and the next route's pilot
log">

After the landing at a stop.

### The trip from the side

The pages **Plan** and **Flight** draw your trip from the side: the
altitudes planned, how far they go, and the points, named where there is
room. It is as SkyDemon plans it, in still air and without terrain, so it
doesn't show what you fly over.

On **Plan** it tells when you are at the top of the climb, and when to
begin the descent, which ends 1,000 ft above the destination, as the
pilot log's does. Without a rate, a speed or a burn for the climb or the
descent in SkyDemon each altitude is a step, and nothing is said of them.
A route without altitudes isn't drawn.

In flight the plan is a thin grey line, and in blue, on a SID, a STAR or
an approach in [its colour](#the-avionics-flight-plan), is how the
flight goes on from where you are, by the same figures as the times and
the fuel. It climbs to the altitude planned while you climb, and is
level about a minute after you levelled off. It says in words what comes
next: `At 4,500 ft in 4.2 NM · 2:52 min` on the way to an altitude, `To
3,500 ft in` before another, and `Descend now to 3,500 ft` where you are
to go down to it but stay level. `Descend in 24 NM` comes before the
descent to the destination, then `Descend now` or `Needs` with the rate
that still gets you there. Stay above the altitude planned, and the
descent begins earlier; begin it early, and `Needs` comes earlier too.

From 30 NM before the destination, or the alternate you divert to, it
shows the last 30 NM alone, over its whole width: what you flew before
runs off to the left, above `30 NM`, and its height is of the altitudes
there. The whole trip comes back only where more than 35 NM are left
again. A trip under 40 NM always shows all of it. The next point is
drawn over the aircraft, so that you see it to the last.

On final it leads down to the runway: from the final approach fix of
[the approach](#the-approach) loaded in the avionics on, the line goes from
you straight to the field, without the plan's, and in the place of `Needs`
stands the rate the glidepath takes at your ground speed, e.g.
`3.0° takes 640 ft/min`. It says nothing there where the avionics have no
glidepath, e.g. of an RNAV approach, nor while you climb. After a go-around,
and on a circling approach, all is as before the fix. The times and the fuel
stay those to 1,000 ft above the field.

It tells no other rate in the last mile, none too steep to fly, and none to a
place whose elevation the app doesn't know: an alternate, or a destination
without an airfield in MSFS. Within 250 ft of the altitude planned you are
drawn on it, except on final. Your altitude is the altimeter's, on a flight level
that of standard pressure; the descent is by the altimeter.

<img src="images/efb/above-936.png" width="420"
alt="The page Flight above the altitude planned: the aircraft and the blue
line ahead of it above the thin grey line of the plan, with 3,500 ft below
it, and in the card's corner an arrow up and 1,000 before it; Descend in 17
NM, 9:44 min; 30 NM at the left, NOVEM next, and EDFE at the
right">

Higher than planned: the descent begins before the plan's.

## The pilot log

The pilot log has each point and the altitude, track and distance of the
leg to it, how long after the takeoff you are there in still air, and the
fuel planned to remain: in grey, once there is an estimate above it. **ft** is
the leg's altitude, not the one the G1000 crosses the point at, see
[Altitudes](rules.md#altitudes). In grey there are the elevations MSFS has of
the departure and the destination. Tap a point for the leg's true airspeed,
time and fuel, and the point's position, or an airport's elevation, where its
row hasn't got it, and its [frequencies to tune](#tap-a-frequency). Times
planned and to go are in minutes, from an hour on as `1:05 h`, times flown as
in a logbook, `0:42`.

The time and the fuel planned are of the climb from the departure's
elevation, the cruise, and the descent to 1,000 ft above the destination,
as your aircraft in SkyDemon does them. So check its climb and descent
there, not only its cruise: the fuel left hangs on them. Each counts only
with a rate, a speed and a burn. Without one of these, that way is
counted as cruise: without the climb's, the flight takes more time and
fuel. The page [Plan](#plan) says below the route's line, tapped, which
speed or burn is missing. A minute or two more than planned at the end is
normal: the last 1,000 ft and the landing aren't in the plan.

In flight, as SkyDemon saves no winds with a route, the page estimates
from the aircraft, with MSFS's wind there now for all legs ahead: for
each point ahead its ETA, the time to go, e.g. `9:24 min` to the next
one, `16 min` or `1:05 h` to those after it, and, above the fuel
planned, the fuel left there. Level off below the altitude planned, e.g.
below an airspace, and the climb to it counts ever less, for about 5
minutes: the ETAs change by as much. Two or more points passed fold into
one row, e.g. **3 points passed, SGB 15:01Z**: tap it for each, with the
time it was passed and the takeoff as ATD. A point you have open stays
as you pass it, with those after it, and closes at the next; after the
landing all show. The log goes on leg by leg as you pass the points,
also as the avionics' GPS sequences, and never goes back, except by
[the avionics' flight plan](#the-avionics-flight-plan). Save the route
again in flight, e.g. with another altitude, and the times of the points
passed stay. Save the next route in flight, and the log stays with the
one you fly until you land, or load or send the other. After the landing
the log stays too, until the next takeoff or route, or, at the route's
own start, until you start the engine again. It is left out while
[the flight summed up](#the-flight-summed-up) has the same **Point by
point**.

### The avionics' flight plan

Change the flight plan in the G1000, the G3000 or the G3X Touch, and the
pilot log follows it a few seconds later: a point you add, remove or fly
to with a Direct-To, and the points of an approach and, in the G1000 and
the G3000, of a SID and a STAR, each below a line with its name, e.g.
`SID LAVAA5 to BBBBB · runway 10R` or
`STAR HELNS5 via SEA · runway 16L`, to check against your clearance. That
line goes once the last of its points is folded away. A SID without points
of its own, on vectors alone, is above the point after it. A Direct-To to
an airport off the route ends the log there. SkyDemon didn't plan the new
points, so they have estimates only, no altitude, fuel planned or
frequencies. After an approach's points the destination has no altitude
either. Below the log are both distances.

Each part of the flight has its colour, on the bar left of its points and
on the line ahead in the [trip from the side](#the-trip-from-the-side):
the departure rose, the way between sky blue, the arrival olive green and
the approach orange. The point you fly to stays magenta.

At the points of a SID, a STAR and an approach stand the limits of their
charts, pale, in the column of the altitudes, as a chart has them:

| In the column                             | Means                                |
| ----------------------------------------- | ------------------------------------ |
| `5,000`, a line below it                  | at or above 5,000 ft                 |
| `5,000`, a line above it                  | at or below 5,000 ft                 |
| `5,000`, a line above and one below it    | at 5,000 ft                          |
| `5,000` over `3,000`, a line on each side | between 3,000 and 5,000 ft           |
| `250 kt`, `min 160 kt`                    | 250 kt or less, 160 kt or more there |

Tap the point for it in words, e.g. **At or above 5,000 ft · 250 kt or
less**, or **at 250 kt**, which the column shows alike. A point with an
altitude you planned keeps that, and has the limit in words below its
name. The limits come from the avionics' navigation data, or are yours
once you change them there: check them against the chart. The avionics
don't tell which altitude a chart has as a flight level, so below 18,000
ft a level such as FL100 reads `10,000`. The limits don't change the
trip drawn. The missed approach is on [the approach's card](#the-approach)
instead.

Where the avionics stay at a point you flew past, e.g. the G1000 with
SUSP on final, the log goes on along the next leg by itself, down to the
destination, until they fly to another point or you come back for the
same one.

<img src="images/efb/procedures-936.png" width="420"
alt="The EFB app's page Flight on the tablet, taxiing to an IFR flight: the
takeoff on runway 29 of EDKB, 320 m left; the trip from the side, its line rose
along the SID, sky blue between and olive green along the STAR; in the pilot
log, below the start EDKB and its AFIS as a button, the line SID TESTA1N to
TESTA, runway 29, then its points beside a rose bar, TESTU at or above 1,000 ft
and TESTA between 2,000 and 3,000 ft at 210 kt or less; below NOVEM the line
STAR TESTO3B via TESTO, runway 26, then beside an olive green bar TESTO between
3,000 and 4,000 ft at 250 kt or less and TESTE at 2,500 ft, and the destination
EDFE">

A SID and a STAR loaded before the flight, with their limits.

<img src="images/efb/approach-936.png" width="420"
alt="The EFB app's page Flight on the tablet, 936 px wide, with an approach
loaded in the G1000: the line ahead in the trip from the side sky blue, then
orange along the approach; the landing on its runway, 08, with in amber
Tailwind: the wind favours 26, and the METAR of EDFE; in the pilot log, below
the next point, NOVEM, the line Approach RNAV GPS 08 LPV, then beside an orange
bar its points TAGIL, at or above 3,000 ft at 210 kt or less, with Hold: time
not counted, and OSPAK, at or above 2,000 ft, each with its ETA and the fuel
left there, and the destination EDFE, with the fuel planned too and its ATIS,
tower and ground and the FIS there as buttons; below them Avionics' flight plan
89 NM and SkyDemon's plan 75 NM">

An approach with a hold, loaded in flight. The time and fuel in a hold or
a procedure turn aren't counted, and to a point you are vectored to the
log counts a straight line, without a track. The G3X Touch may have an
approach's points only once you activate it.

The fuel and payload, the flight summed up after the landing and SkyDemon
itself keep SkyDemon's plan. Load the route again, and the log is
SkyDemon's again.

### The SID and the STAR without the avionics' plan

Avionics without a route plugin, e.g. a TDS GTNXi, don't tell their flight
plan. For a route [imported from SimBrief](simbrief.md) the pilot log then has
the points of the SID and the STAR SimBrief planned, beside a dashed bar, each
below a line that says `SimBrief plan`. The ETAs and the fuel left count that
way, as does the distance below the log, `With the SimBrief plan's SID and
STAR`. The time and fuel planned stay SkyDemon's.

Load both in the avionics as you are cleared: the log can't tell which you
loaded, only the point the GPS flies to. Until the takeoff the SID's line says
it, to check against your loading: `GPS to TESTU`, and `GPS from RW11 to TESTU`
where the runway there is another than planned. No `GPS to`: the avionics name
none, e.g. as nothing is loaded.

From then on the log follows the GPS's next point, also back to one, or on
after a Direct-To. Vectors, a turn or a takeoff the other way change nothing.
Where the avionics never name a point, it goes by where you fly.

<img src="images/efb/procedures-simbrief-936.png" width="420"
alt="The EFB app's page Flight on the tablet, taxiing to an IFR flight with
avionics that tell no flight plan: the trip from the side, its line rose along
the SID, sky blue between and olive green along the STAR; in the pilot log the
line SID TESTA1N to TESTA, runway 29, SimBrief plan, GPS to TESTU, then beside a
dashed rose bar its points TESTU, the next, XX512 and TESTA; further down the
line STAR TESTO2B via TESTO, runway 26, SimBrief plan, then beside a dashed
olive green bar TESTO, XX524 and TESTE, and the destination EDFE; below them With
the SimBrief plan's SID and STAR 92 NM and SkyDemon's plan 75 NM">

SimBrief's SID and STAR, which the avionics didn't tell.

Once the GPS flies elsewhere for 10 seconds, e.g. along another STAR or straight
to an approach, the points you didn't fly are left out, and the line says so:
`STAR TESTO2B · SimBrief plan, not followed · GPS to TESTI`. The log then counts
straight on to the route's next point, so the way of the other STAR isn't in it.
The points come back as the GPS flies to one of them.

<img src="images/efb/procedures-other-936.png" width="420"
alt="The EFB app's page Flight on the tablet, in flight past TESTO: next EDFE;
in the pilot log, below 6 points passed, the line STAR TESTO2B, SimBrief plan,
not followed, GPS to TESTI, then the destination EDFE; below it With the SimBrief
plan's SID 82 NM and SkyDemon's plan 75 NM">

Another STAR flown than SimBrief planned.

They are a plan, not a clearance, and SimBrief's navigation data may be of
another AIRAC cycle than the avionics': fly what these show. SimBrief doesn't
tell the limits of the charts, so the log has none here. The SID shows as long
as SkyDemon's route goes from the start to the SID's last point, the STAR as
long as it goes from the STAR's first point to the destination.

### The approach

Load an approach in the G1000, the G3000 or the G3X Touch, and from 30 NM
before its final approach fix a card on the page [Flight](#flight) has what
you brief of it, also without a SkyDemon route:

- its name, the airport, and the frequency and ident of its ILS,
  localizer or VOR: tap that to put it on NAV1's standby;
- the final course, magnetic, on a back course the localizer's **Front
  course**, and the **Glidepath**; established on it, the
  [heading bug](cockpit-setup.md#the-heading-bug) goes to that course;
- the **Baro minimum** or **Radio minimum** you set in the avionics, or
  **Not set**;
- the **Missed approach**: the altitude it first climbs to, its points and
  its hold, which is drawn too, north up: white the way in to the fix, grey
  the turns and the way out.

What the avionics' navigation data don't have is left out. Brief from the
chart: the card has no headings and no conditions of the missed approach,
e.g. a turn at a distance, and a minimum is only as good as you set it.

An ILS, a localizer or a VOR approach ends on the NAV radio, an RNAV one on
GPS. While the CDI is on the other, or no NAV radio is on the frequency,
the card says so in grey, e.g. **CDI on GPS now, LOC1 for final** or
**NAV1 not on 110.30 yet**. From 2 NM before the final approach fix on it
turns amber, until it is right:

| On the card, in amber               | What to do                         |
| ----------------------------------- | ---------------------------------- |
| `CDI still on GPS: switch to LOC1`  | press the CDI key until it's LOC1  |
| `CDI still on NAV2: switch to LOC1` | the same: NAV1 is on the frequency |
| `NAV1 isn't on 110.30`              | tune it, and flip-flop             |
| `CDI still on NAV1: switch to GPS`  | on an RNAV approach, back to GPS   |

SkyDemonConnect never switches the CDI, nor a frequency to the active: you
do. Either NAV radio will do: it says **LOC2** while only NAV2 is on the
frequency, e.g. as the avionics tuned it with the CDI on NAV1. Flip-flop
NAV1 instead, and that is right too. Go around, and the card says no more
about the CDI, as the avionics go back to GPS.

<img src="images/efb/ils-warn-936.png" width="420"
alt="The EFB app's page Flight on the tablet, 936 px wide, on an ILS just before
its final approach fix OSPAK: below the next point, the trip from the side and
the ground speed, wind, fuel and flow, the card ILS 26 EDFE with 110.30 IFSW as
a button, in amber CDI still on GPS: switch to LOC1, the course 257°M, the
glidepath 3.0°, the baro minimum 640 ft, and the missed approach: climb to
800 ft, FRANK, hold at TAGIL 4,000 ft, inbound 257°M, right turns, 1 min, with
the hold drawn beside it; below it the landing on runway 26 and the pilot log">

An ILS with the CDI still on GPS.

The G3X Touch flies every approach by GPS, so there the card says nothing
of the CDI. Nor does it for an NDB approach, or one whose final approach fix
the avionics' data don't mark. Vectored to final without activating the leg
to the fix, the avionics don't tell that you are on final: the line then stays
quiet, and [the trip](#the-trip-from-the-side) as before the fix. So they do on
a Direct-To to the runway, unless you pass within 2 NM of the fix. The card goes
as you land.

### Tap a frequency

The page shows the frequencies you need now by themselves, in the order you
call them. The start's are open in the pilot log from the engine start to the
takeoff, e.g. **DEL**, **GND**, **TWR** and **ATIS**, and, of a route that
isn't VFR, **DEP**. The destination's stand above the approach and the
runways, below the wind and the fuel, from 30 NM out until you land: the
ATIS first, then e.g. **APP**, **TWR** and **GND**. As soon as you divert, the
alternate's do. Tap any point of the pilot log to see its own, and again to
close them.

While you taxi in, those of the airport you landed at stand at the top of
the page, **GND** first, until you stop the engines on blocks: also where you
landed elsewhere than planned, or without a route, and once the pilot log
below is the next route's. Where there is a tower, **APP** isn't among them.

A field without a tower has its own station, as **AFIS** or **RADIO** where
MSFS's data names it so, else e.g. as **CTAF**. A frequency of two shows once,
by the first you call.

Tap a frequency, e.g. **TWR 118.755**, to put it on COM1's standby, an
ATIS, AWOS or ASOS on COM2's, or on COM1's in an aircraft without a COM2,
and a VOR's or [the approach's](#the-approach) on NAV1's. The
button then says so on its edge, `STBY 1` for COM1 or NAV1 and `STBY 2` for
COM2, in blue, and once you flip-flopped `ACT 1` in green, as does each other
frequency your radios have. Where the radio didn't take it, a line below says
`not taken` two seconds later: then tune it yourself. A tap never changes the
active frequency: flip-flop when it is time. What you tapped stays, as one you
tune by hand, also as you change the route, until the [arrival
presets](cockpit-setup.md#arrival-presets) 30 NM out, a turnaround's set-up or
[one anew with a tap](cockpit-setup.md#anew-with-a-tap).

### The METAR

From the engine start on, the page shows one METAR of MSFS: the start's until
the takeoff, then the destination's, or the alternate's once you divert. It
stands below that airfield's runway while the page shows it, else by itself.
Where the airfield has none, it is the nearest station's within 30 NM of it,
which is named, e.g. **METAR for EDMK: Memmingen (EDJA), 14 NM from it**, and
where there is none either, the one nearest to you, with how far its station
is, below a runway in short, e.g. **METAR EDDF, 5.2 NM**. Its wind and its QNH
are bold, the time it was made last. Its wind is the station's, as an ATIS
tells it; the page's **Wind** is
MSFS's at the aircraft, which can differ.

Within 30 NM of the destination, of an aircraft whose distances aren't known,
it has below it which runway its wind favours, with the headwind and the
crosswind as you land there, by the same arrows, and the runway's length past
its threshold and its surface in MSFS. The ATIS or the tower may have another
one in use.

### The FIS where you are

With an [openAIP key](names.md#names-from-openaip), the page shows in flight
whom to call for flight information, of openAIP's sectors, e.g. **FIS
126.950**: below the pilot log's last point, or behind the destination's or
the alternate's frequencies while they show. Tap it to put it on COM1's
standby; the line below then says its name, e.g. `Muenchen Information`, as do
the last line of the log, and the PC's browser with the mouse on the button.
It changes as you fly into another sector, up to 2 minutes later; where there
is none, nothing shows. It stays while SkyDemonConnect starts again, up to 20
NM on.

### The block times

At its end the page notes engine start, off blocks, takeoff, landing, on
blocks and engine stop as they happen, in the sim's UTC; after the
landing they are in the card that sums up the flight. The next flight,
e.g. after you shut down, starts them anew.

The exact rules: [The pilot log](rules.md#the-pilot-log) and
[The block times](rules.md#the-block-times).

### The flight summed up

After the landing a card at the top of the page sums up the flight, until
you start the engine again, or take off again with it kept running. Flown
by the route from its start to its destination, it compares:

- **Flight time**, flown and planned, and below it what made the
  difference, from 2 minutes on, e.g. `headwind +4 min · longer way +3 min`.
  The plan is in still air and straight from point to point, with
  [the climb and the descent](#the-pilot-log) in it.
  So `headwind` is what the wind cost you, `tailwind` what it gave,
  `longer way` the miles you flew beside the plan's, `climb` what
  climbing took more or less than planned, `paused` an active pause, in
  which the sim's clock runs on, and `slower` or `faster` your airspeed
  against the plan's for the rest, with the last 1,000 ft.
- **Fuel used**, from the engine start on, still counting until the
  engines stop. The fuel planned has the taxi fuel in it, which the pilot
  log's total hasn't: how much is told below it. There is none where you
  added fuel in between.
- **Distance** flown over the ground, against the route's.
- **Cruise** and **Fuel burn** at the altitude you held longest, for 5
  minutes or more with a steady speed and power, beside the figures of
  SkyDemon's cruise profile there. A climb isn't measured: it changes too
  much with the weight, speed and air.

- **Block time**, which a route doesn't plan.

Beside where you landed are the stars of the flight, the takeoff, the approach
and the landing together, and below them each of the three with its own stars
and a line that says why it has fewer than five:

```text
Landed at EDFE  ★★★½☆
Takeoff   ★★★★☆  Rotated 7 kt early
                 rotated at 62 KIAS · off at 71 · handbook 69 · 4 kt crosswind · 1 kt headwind
Approach  ★★★★☆  ILS 26, a bit high at first
                 localizer within 1 dot · glideslope up to 1.3 dots high
Landing   ★★★☆☆  Firm, bounced once
                 62 KIAS · 2 kt crosswind · 14 kt headwind
```

Below them is how fast you touched down, e.g. **270 ft/min**, on a scale from
soft over firm to hard, whose steps are [the stars'](rules.md#the-stars).

The stars at the top are the mean of all, in half stars, but one star more
than the worst of them at most. Your time, fuel and distance don't count, as
wind and a change of plan move them. The stars say how near you were to the
usual way up and down, no more: they are no judgement of safety.

A takeoff near the runway's centre line, at about the handbook's speed, without
settling back or sinking, and straight on until 500 ft above the ground costs
none. Some drift in a crosswind is fine. MSFS doesn't tell when you rotate, so
it is told by the nose coming up. For an aircraft without
[speeds of its handbook](distances.md#the-handbooks) yours are shown, but cost
nothing.

A soft landing within the first third of the runway, near its centre line and
without a bounce costs none, nor does an approach within half a dot of the
glideslope and the localizer, or by eye of one straight way down. A crosswind,
your airspeed, a go-around and a moment's wobble cost none either. What each
costs, how an approach is told, by ILS, GPS or eye, and when there are no
stars: [The stars](rules.md#the-stars).

Below them the approach is drawn from the side, down to the runway: your
way in blue on the band of what counts as right, a dot either way, by eye ½°,
and amber where you were farther off. With a glideslope too high in MSFS
the band is wider, up to its needle. An ILS or a GPS approach has the same
from above below it, left of the course up. Then comes the runway to scale, as
[Takeoff and landing](#takeoff-and-landing) draws it, with the aircraft where
it first touched down, e.g. `280 m past the threshold · 2 m left of centre`,
left as you land: where the darker blue ends is where the figures had it touch
down. They are those of your route's destination or alternate as you landed,
told below it, e.g. `Calculated: needs 580 of 1,400 m`; elsewhere, or for an
aircraft without figures, it is the runway alone. The bright part, on the
ground, is as calculated too: how far you rolled isn't measured. Below its far
end, where there is room, is the runway ahead as you see it, with a dot as far
beside its centre line as you touched down, to scale: amber where that takes a
star. Your landings there before, e.g. of a circuit, have paler ones. The runway is
left out where MSFS has none there. Below it is the runway you took off from,
from where you began to roll, with the aircraft where it left the ground, e.g.
`380 m on the ground · up to 2 m left of centre`, the most in the whole roll,
on what the figures had it need, e.g. `Calculated: 260 m on the ground, 480 m to
50 ft`. How long you rolled costs no star. Last are the figures compared, with a bar
each of the time and the fuel, and the block times.

**Point by point** unfolds when you passed each point of the route, how
far that was off the plan and why, and the fuel left there. A point you
didn't come near shows `–`, and its part counts to the next one's. The
pilot log, which has no more than that, isn't shown below then, but where
the avionics' flight plan had other points, e.g. an approach's.

Where the cruise is off SkyDemon's, the card says what to type into the
cruise profile of your SkyDemon aircraft: SkyDemonConnect never changes
one. It is what the aircraft did that day, with its weight, power and
temperature, so type it in if you fly that way again. Where the burn fits
another cruise profile of your aircraft much better than the one planned
with, it names that one, e.g. `You flew at about 75 % (25/2500), planned with
65 % (23/2300)`, and what to type is for it: nothing where its figures fit,
so plan with it next time. Where the tanks and
the engines' fuel flow disagree by more than a tenth, the card says so in
amber: plan with the tanks', as they are what runs dry. SkyDemonConnect
keeps the cruises measured of each aircraft for
[Create SkyDemon aircraft](#create-skydemon-aircraft), in
`%LOCALAPPDATA%\SkyDemonConnect\measured.json`: delete it to forget them.

The plan is the route's you took off with, also once you saved or picked
the next one in flight. Without a route, landed elsewhere, or with touch
and goes or short stops on the way, nothing is compared, nor by a route
from an airport back to it without a point between: the card has the
flight's figures and each altitude you cruised at, and of two landings or
more a table with the stars, touchdown, place, speed and wind of each, the
latest 8, and how far off the centre where that cost a star, above the
approach and the runway of the last, where a dot marks each one
before on it. The stars beside the title are the last one's, and the takeoff
is the flight's first.
With MSFS's unlimited fuel there is neither fuel used nor a cruise.

**Next** is a card above this one, once you landed where the next route starts, at
the destination or the alternate, and the page has it: of a file of
[several routes](routes.md#routes-with-several-landings) 20 seconds after
the landing, else once you saved it. It says how far and long the route
is, the fuel planned beside what is left on board, and what to do for it,
e.g. `Set the parking brake and stop the engine: the cockpit, fuel and
payload are then set`.

The exact rules: [The flight summed up](rules.md#the-flight-summed-up) and
[The stars](rules.md#the-stars).

## A window in the PC's browser

**Open the EFB page in a window** in the tray menu shows the page in a
window of your browser, e.g. on a second monitor: you don't need to pop
the tablet out of MSFS for it. A click there does what a tap on the
tablet does.

<img src="images/efb/window-640.png" width="640"
alt="The EFB app's page Flight in a window of the browser, 640 px wide:
the page as on the tablet, but half as large, in two columns, with the next
point NOVEM, what the aircraft does now, the landing at EDFE with its runway,
and the pilot log, the frequencies of EDFE and the FIS as buttons; a pin at
the right end below the tabs">

- It is half as large as on the tablet, in two columns from 570 px of
  width on if it is wider than high, else in one. Below 400 px its figures
  are a little smaller, so that a small window over the sim, e.g. 400 x 800,
  shows more. The browser's zoom,
  **Ctrl** and **+**, makes it larger, and the browser remembers that.
- Its tabs, the pilot log's points and what else unfolds are its own: the
  tablet may show another page meanwhile, and one closed there stays open
  here.
- The EFB app in MSFS stays the one that works, and hands over what it
  shows once a second. So the window needs MSFS with a flight; it says so
  where nothing comes. The app may start only once you opened the tablet
  in the cockpit: do so once if the window stays empty.
- So a button takes up to a second and a bit, and the window says **On its
  way to MSFS…** meanwhile. It also says which click wasn't done, e.g. as
  the sim is paused or another route came just then: look at the page and
  click again.
- Chrome, Edge, Brave, Vivaldi and Opera, as your default browser, show
  it without tabs and address bar, and open it where you left it; others,
  e.g. Firefox, as any page. Its address, `http://localhost:49081/`, works
  in any browser on this PC, typed or as a bookmark, but not as a link on
  a website.
- To have it open by itself, tick **Open the EFB page when MSFS starts**
  in the tray's **Settings…**. It comes once each time you start MSFS,
  while MSFS still loads; closed, it stays closed until the next time.
  In one of those five browsers it closes with MSFS too; a window you
  opened yourself stays.
- A click in this window makes it the active one: until you click into
  MSFS again, the keyboard goes to this window, not to the sim, e.g. a key
  for the gear or the flaps, and MSFS may pause its frame generation, so
  that it looks less smooth. That pause is up to MSFS and your graphics
  card.
- Without tabs, it has a pin at the right end of the status line, there also
  while that is hidden, or beside what it says while there is no page yet:
  that keeps the window on top of the others, until you click it again. The
  next window opens as you left the pin. Better keep it so on another monitor
  than MSFS's: over MSFS, it can turn off the frame generation for as long as
  it is there.

[The exact rules](rules.md#the-efb-apps-page)

## When SkyDemonConnect doesn't answer

After three requests in a row failed, the page says so, and the route's
buttons go until SkyDemonConnect answers again; the route stays shown,
unless it is the flight before's, and a cockpit set-up that waits for
the avionics' power still runs.
It also says when SkyDemonConnect answers with an error or without a
route, or another program answers in its place.

<img src="images/efb/routes-off-936.png" width="420"
alt="The EFB app with SkyDemon routes off: the status line SkyDemon
routes are off: tick them in SkyDemonConnect's Settings, then restart it,
the page Plan with EDKB (no route), where the aircraft stands, and the
fuel and payload: Fuel on board 10.0 gal and Weight now 871 kg">

With SkyDemon routes off in SkyDemonConnect's settings.

**Import latest SimBrief plan** and **Create SkyDemon aircraft** need them
on, and don't show then.

## News and warnings

In a flight, the page shows what SkyDemonConnect tells by itself while
MSFS runs, in place of the tray's balloons, e.g. that an update was
downloaded or that openAIP refused the key: each once, as an EFB
notification, news for a while and a warning until you dismiss it. What
it didn't show by the time MSFS closes, the tray tells then; see
[Balloons and notices](reference.md#balloons-and-notices).

## Import latest SimBrief plan

**Import latest SimBrief plan**, on the page **Plan**, imports your latest
SimBrief plan as the tray menu's item does, see
[Importing from SimBrief](simbrief.md#importing-from-simbrief), and
shows the route saved right away. It says in short that it is imported and
how old the plan is, and what to check in SkyDemon, e.g. an aircraft to pick;
first a warning where it may not be the plan you want, see
[Checking it is the right plan](simbrief.md#checking-it-is-the-right-plan).
The tray's text has more, e.g. what fuel and payload it took: the page shows
these.

Where you changed that plan in SkyDemon since, or SkyDemon saved an older
route over it, the card asks whether to replace it, unless a copy of that
route is kept already.

On the ground, **Open in SkyDemon** opens the plan saved in SkyDemon on
the PC, where Windows opens `.flightplan` files with it.

## A flight without a route

A route you saved before the flight counts for it only if the flight
starts at the route's start, on the ground within 5 NM of its first
point, or if the flight starts in the air. One saved during the flight
counts. So a route saved before the flight that starts elsewhere, e.g.
yesterday's from another airport, is no route for this flight: the page
**Cockpit** says `No route for this flight: …` under **Route**, or the
status line does once no step is left, see
[the message list](troubleshooting.md#on-the-mfd). Where the route ends
at your stand, they say to reverse it in SkyDemon instead: in amber where
you saved it for this flight, as start and destination may be swapped.

Then nothing is loaded, sent or set up for that route. The cockpit
set-up sets up the airport you stand at instead, after a landing only
[for the next flight](cockpit-setup.md#without-a-route), the flight is
named after its airports, and the fuel and payload show what the aircraft
holds.

To use the route anyway, tap **Send to avionics**, or **Load in the
G1000** where the G1000, the G3000 or the G3X Touch loads the routes.
Getting to its start on the ground before you take off does it too, also
after MSFS moved the aircraft or after a
[turnaround](cockpit-setup.md#a-turnaround). After you land and shut
down, it is decided again for the next flight: the newest route counts
if it starts at your stand, or you loaded or sent it since you landed.

<img src="images/efb/no-route-936.png" width="420"
alt="The EFB app's page Plan on the tablet, 936 px wide, at EDDK before
the flight: the status line No route for this flight: your newest,
EDKB-EDFE, starts 5.6 NM away; EDDK (no route), with the two routes of
the newest file to pick, neither in use, and Send to avionics; and the fuel
and payload: Fuel on board 10.0 gal and Weight now 871 kg">

At EDDK, 5.6 NM from the newest route's start.

The exact rules: [Which route counts](rules.md#which-route-counts).

## Fuel and payload

On the ground, **Load fuel and payload** puts the route's weight and
balance into the aircraft, whatever the engines and the parking brake
do. The [cockpit set-up](cockpit-setup.md#what-it-sets) does the
same by itself at the route's start, with the engines off and, but
in a glider, the parking brake set, also before the battery and the
avionics are on. It does so again as you save the route with other fuel
or payload before the flight: until the avionics are on, after that only
where the app set up the cockpit.

The button is blue on the pages **Plan** and **Cockpit**, with why, where
the set-up or a tap on it didn't load them, and where they differ
[before takeoff](#before-takeoff); else it is on **Plan** below **Tanks and
seats**, tapped. Until the set-up loads them, the card says `Will be loaded
with the cockpit set-up`, away from the start e.g. `Loads at EDKB · 5.6 NM
away`, or why it won't, e.g. as the engines run, then
`Loaded with the cockpit set-up`, until the takeoff. Where the aircraft took
only a part of the fuel, a bar shows how much of it; where it holds more
than planned, the card says so. At a stop with
[**Refuel at stops**](cockpit-setup.md#the-switch) off it loads the payload
alone, and the card says that the fuel aboard stays. Changed in SkyDemon
since, and not loaded again, the card says so and the button is on both
pages.

**Tanks and seats**, tapped, lists each load and the tank or seat it goes
into, the endurance, and where SkyDemon's aircraft and the sim's differ,
e.g. a profile made for another variant: the line then says so in amber.
MSFS's own **Mass and balance** app plans with its own seat occupants,
still shown after a Load, which doesn't set them; its **LOAD AIRCRAFT**
puts its plan in, in place of SkyDemon's.

The exact rules: [Fuel and payload](rules.md#fuel-and-payload).

### The balance as planned

Where your SkyDemon aircraft has a weight and balance envelope, the page
**Plan** draws it below the fuel and payload, with your flight in it: a dot
for the takeoff, a ring for the landing and the way between them as fuel
burns, further right for further aft and higher for heavier. The limit that
counts is bold, with a line to where the flight is nearest to it, or the
furthest beyond it, and the words below say by how much:

- `57 mm inside` or `On the limit`: the flight stays inside.
- `9 mm too far aft`, `40 kg too heavy` and the like, in red, with from when
  on, e.g. `After 2:25 h`, or `At takeoff` where you get inside on the way:
  change people, baggage or fuel in SkyDemon, then save the route again.
- `At worst, by tank`, in amber: which tank you use first decides it.
- `Too far aft`, in amber, with e.g. `With less than 96 L left`: you land
  inside, but flying on would take you out. The way on is dashed. Said as
  `96 L usable left`, it leaves out the unusable fuel, which the pilot log
  and the fuel on board include.

<img src="images/efb/balance-leaves-936.png" width="420"
alt="The page Plan for EDKB-LFMD: below the card Fuel and payload the card
Balance as planned with the envelope up to 1,655 kg, the takeoff inside, the
way in blue, red past the aft limit, and the landing beyond it: After 2:25
h, 9 mm too far aft">

Inside at the takeoff, but the fuel burned moves this flight out of its
limits.

Tap the card for the weights, the arms and the limits of the takeoff, the
landing and the aircraft without fuel. It is worked out as SkyDemonConnect's
[web planner](web.md#weight-and-balance) does, by the arms and limits your
aircraft has in SkyDemon, and is as right as they are: your flight manual
decides. What you change in MSFS alone isn't in it. Without an envelope
there is no card; where only an arm or the like is missing, **Tanks and
seats** says which.

The exact rule: [Fuel and payload](rules.md#fuel-and-payload), 15.

## Before takeoff

At the route's start, once an engine runs and the cockpit is set, the app
checks whether the aircraft holds SkyDemon's fuel and payload, also with
the cockpit set-up off. Where they differ, a notification warns, and the
status line says so in amber, e.g. `Fuel 80.0 L, planned 140.0 L`: tap it
for **Load fuel and payload**. Load them, or change them in SkyDemon, and
the line goes. It checks again as you taxi out or lift off to a hover, and
warns once more only of what it didn't warn of yet, e.g. as you saved the
route with other fuel after the engine start.

Where the cockpit set-up kept the fuel aboard at a stop, with
[**Refuel at stops**](cockpit-setup.md#the-switch) off, other fuel than
planned is what you want: it then warns only where that is too little for
the leg, e.g. `Fuel 30.3 L, planned 113.6 L: only 15.3 L left at EDFE`, or
makes the aircraft too heavy.

Where they agree but the [balance](#the-balance-as-planned) is outside, it
says that instead, in red as its card, e.g.
`Balance 9 mm too far aft after 2:25 h`: tap it for the balance's card.
Loading doesn't help then: change people,
baggage or fuel in SkyDemon, and save the route again. It says nothing of
the balance where MSFS's aircraft has no seat for some of the payload, too
small tanks or a payload of its own: its balance is another then.

<img src="images/efb/taxi-936.png" width="420"
alt="The EFB app's page Flight on the tablet, 936 px wide, taxiing out: the
status line in amber, Fuel 80.0 L, planned 140.0 L; the next point; the
ground speed of 8 kt, the wind, below it an arrow down with 11 and one to
the right with 8 kt, and fuel; the takeoff on the wet runway 29 of 800 m
from an intersection, 250 m left out and dark in the drawing, tight, 70 m
left, what is advised reaching past the runway's end in amber, 7 kt from ahead
and 10 from the left, and the METAR nearest it, of Koln/Bonn (EDDK); the pilot
log, below the start its AFIS as a button; and the block times with the engine
start and off blocks">

Taxiing out with 80 L of the 140 L planned, the parking brake having
been off at the start.

The exact rules: [Before takeoff](rules.md#before-takeoff).

## Takeoff and landing

How much runway you need, over 50 ft, for the takeoff, for the landing at
the destination and at the alternate, with the weight SkyDemon plans, once
under way the aircraft's own, for a landing less the fuel to the
destination. Once you divert, nothing is taken off for the alternate. It is
a guide: your handbook and the AIP decide. By which figures it counts, and
what they leave out:
[Takeoff and landing distances](distances.md).

Each runway is drawn to scale as you take it, from the left, with your climb
to 50 ft, or your descent from there, above it: the bright part is on the
ground, the darker one in the air, the hatched one what is advised beyond
that. What is past the runway's end, its white bar, is coloured, amber for
what is advised only (`Tight`), red for what you need. What is left has the
marks of [the status line](#the-status-line). The arrow below it is the wind
as it blows over the runway drawn, with its parts along and across it, e.g.
`7 kt head · 10 left`: 7 kt from ahead, 10 kt from the left. A part darker
than the runway isn't counted: before a displaced threshold, with arrows,
before your intersection, or what you left out for a landing. Green is grass
or another surface that isn't paved, a dashed outline one MSFS doesn't say.
Snow and ice, also where rain freezes, are grey, without the bars that a paved
runway has at its threshold. A runway far longer than you need is cut short by
a gap. Where nobody knows how much of the distance is on the ground, it is one
dark part below a straight line; the runway stands alone where there is no
figure.

<img src="images/efb/runways-936.png" width="420"
alt="The page Plan with three runways drawn: the takeoff at EDKB on wet grass,
90 m too short, the climb red past the runway's end and what is advised
beyond it hatched in amber; the landing at EDFE over a displaced threshold,
with arrows before it, 50 ft above the threshold, 550 m left; and the
alternate EDFZ, whose runway of 3,800 m is cut by a gap, 3,240 m left">

A takeoff too short, a displaced threshold and a long runway.

A landing is on the runway of the [approach](#the-approach) loaded in the
avionics, and changes with it; tap it to pick another. Without one, and for a
circling approach, it is on SimBrief's, else on the one the wind favours. With
a tailwind of 5 kt or more on a runway planned, an amber line says so, e.g.
`Tailwind: the wind favours 26`.

The wind, the temperature and the QNH are MSFS's where you stand, else of
the field's METAR, else of the nearest station within 30 NM, which is named.
Rain, snow and hail there count. Where rain freezes there is no figure, until
you tap what else lies on the runway. Where there is no temperature the card
has what 15 to 30 °C need, e.g. `Needs 530–590 of 800 m`: the drawing and
what is left are of 30 °C. The runways are MSFS's.

Tap a field for the rest: what the colours are, another runway, its slope,
what lies on it, 50 m less at a time, e.g. from an intersection, and how the
figure comes about. Tap a pick again to drop it; the next route or flight, also
of the same route, drops them all.

**Your own figures**, tapped, take the place of the handbook's, for the
aircraft of this name in SkyDemon. They are kept on this PC. **Use the
handbook** takes them back.

## Create SkyDemon aircraft

**Create SkyDemon aircraft**, on the page **Cockpit**, makes a starter
SkyDemon aircraft of the aircraft loaded in MSFS, for one you have none of yet:
it fills in what MSFS knows, so that you type less, and says what still
needs the aircraft's handbook. It needs no route, but needs SkyDemon
routes on.

1. Tap **Cockpit**, then its last line, then **Create** beside **Create
   SkyDemon aircraft**. The page says which file it made, in
   `SkyDemonConnect\Aircraft` in your Documents folder, and lists what
   came from where.
2. Close SkyDemon on the PC, and copy the file into SkyDemon's
   `Aircraft` folder, `SkyDemon\Aircraft` in Documents beside its Routes
   folder.
3. Open SkyDemon, and check and complete the aircraft in its aircraft
   setup, from the handbook, before you plan with it: above all the
   lever arms and the envelope, which MSFS doesn't know, the service
   ceiling, above which no climb is counted, and the climb and descent.
   Those two are made up by the kind of engine, slow and thirsty, and
   count in the time and the fuel planned: meant to be rather too much
   than too little.

Fly the aircraft first, and its cruise is the one
[measured in your flights](#the-flight-summed-up), as the page says,
instead of MSFS's own estimate. That is of one altitude, mostly high up:
a turboprop or a jet flown lower burns more than planned by it.

With a SimBrief user set up in **Settings…**, the equipment comes from
your latest SimBrief plan, where that is of this aircraft. Where no file
is made, the page says why, e.g. that MSFS gives no registration.

The exact rules:
[Create SkyDemon aircraft](rules.md#create-skydemon-aircraft).
