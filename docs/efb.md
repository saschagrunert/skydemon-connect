# The EFB app

SkyDemonConnect's package brings the EFB app **SkyDemonConnect**, in every
aircraft. It shows the route you last saved in SkyDemon on this PC as a pilot
log, loads its fuel and payload, and makes a SkyDemon aircraft of the one in
MSFS. It sends the route to [other avionics](avionics.md#other-avionics), sets
up [the cockpit](cockpit-setup.md) for it there, and
[imports from SimBrief](simbrief.md#importing-from-simbrief). With GDL90 on,
it also hands MSFS's METARs to SkyDemon, see [Weather](reference.md#weather).

What each text means is in
[the message list](troubleshooting.md#on-the-efb-apps-page), the exact rules
in [The EFB app's page](rules.md#the-efb-apps-page) and the sections after it.

- [What the page shows](#what-the-page-shows):
  [the status line](#the-status-line), [Plan](#plan), [Cockpit](#cockpit),
  [Flight](#flight) and [the trip from the side](#the-trip-from-the-side)
- [The pilot log](#the-pilot-log):
  [the avionics' flight plan](#the-avionics-flight-plan),
  [SimBrief's SID and STAR](#the-sid-and-the-star-without-the-avionics-plan),
  [the approach](#the-approach), [frequencies to tap](#tap-a-frequency),
  [the METAR](#the-metar), [the FIS](#the-fis-where-you-are),
  [the block times](#the-block-times),
  [the cruise you flew before](#the-cruise-you-flew-before),
  [the flight summed up](#the-flight-summed-up) and
  [looking back at earlier flights](#looking-back-at-earlier-flights)
- [A window in the PC's browser](#a-window-in-the-pcs-browser), e.g. on a
  second monitor
- [When SkyDemonConnect doesn't answer](#when-skydemonconnect-doesnt-answer)
  and [news and warnings](#news-and-warnings)
- [Import latest SimBrief plan](#import-latest-simbrief-plan)
- [A flight without a route](#a-flight-without-a-route)
- [Fuel and payload](#fuel-and-payload),
  [the balance as planned](#the-balance-as-planned) and
  [before takeoff](#before-takeoff)
- [Takeoff and landing](#takeoff-and-landing),
  [your own figures](#your-own-figures)
- [Create SkyDemon aircraft](#create-skydemon-aircraft)

## What the page shows

The app has three pages, whose tabs are at the top: **Plan** before the
flight, **Cockpit** at the route's start and **Flight** once an engine runs
and the cockpit is set, at the latest off blocks. It opens the one you need by
itself; tap a tab for another one, which then stays until the next part of the
flight. A line with an angle at its end shows more below it when tapped.

<p>
<img src="images/efb/plan-936.png" width="420"
alt="The page Plan on the tablet: the route and the trip from the side, its
alternate, two routes to pick, the button Send to avionics, the fuel and
payload, and the runways of the takeoff and the landings">
<img src="images/efb/flight-936.png" width="420"
alt="The page Flight on the tablet: the next point, the destination with its
time and fuel left, the wind, the destination's frequencies as buttons, its
runway with the METAR, the pilot log and the block times">
</p>

The pages Plan and Flight on the tablet. In a window at least 1140 px wide and
wider than high, a page has two columns:

<p>
<img src="images/efb/flight-1280.png" width="480"
alt="The page Flight in a window 1280 px wide: the next point, the
frequencies and the landing on the left, the pilot log and the block times on
the right">
</p>

### The status line

The line below the tabs, on every page, says the most urgent thing in a few
words, after a mark, which the tabs and cards have, too:

| Mark                    | What it tells                             |
| ----------------------- | ----------------------------------------- |
| a green tick            | all is well                               |
| a blue ring with a dot  | something to do, or something goes on     |
| a grey ring             | neither, e.g. the avionics are off        |
| an amber triangle       | look at it                                |
| a red disc with a cross | there isn't enough: fuel, runway, balance |

Tap the line to open the page that has more of it. What to do is e.g. the next
step to a set cockpit, `Turn on the battery`; else the line says what the app
did, e.g. `Route loaded, cockpit set 14:32Z`.

Before the engine start it has what is worst in the plan: no usable fuel left
at the destination, too heavy, a runway too short or a
[balance](#the-balance-as-planned) outside. An aircraft that weighs more than
its maximum comes before that, until the takeoff. In flight too little fuel
comes before all else, and once as a notification:

<img src="images/efb/low-fuel-936.png" width="420"
alt="The page Flight short of fuel: the status line on a red band, No usable
fuel left at EDFE, and the destination with 8.2 L left in red">

Less fuel than the flight needs.

Then, in amber, comes the weather: in flight an altimeter not at the QNH
within 30 NM of where you land, the destination's METAR below what VFR needs,
and, there and before the takeoff, more crosswind than
[you want](#your-own-figures):

<img src="images/efb/weather-936.png" width="420"
alt="The page Flight on the way in: in amber that the altimeter reads 160 ft
low, and the crosswind over your 12 kt, the ceiling and the visibility too low
for VFR">

An altimeter still to set, low clouds and too much crosswind.

### Plan

- **The route:** its name, distance and time in still air,
  [the trip from the side](#the-trip-from-the-side), its alternate with the
  fuel planned to be left there, and, of a SimBrief plan, the
  [SID and STAR it has](simbrief.md#the-sid-and-the-star). In amber where MSFS
  has no airfield at its start, destination or alternate, with the nearest
  one. Tap the line below for the cruise, climb and descent planned with, and
  [the cruise you flew before](#the-cruise-you-flew-before).
- **Several routes:** of a plan with
  [several landings](routes.md#routes-with-several-landings), tap one, e.g.
  **2 EDNV-EDMK**, to pick it. The one in use has a green bar at its left, and
  those you flew say `Flown`. The blue button below them is what you need now:
  **Use route 2** hands the one picked to the avionics, **Send to avionics**
  the one in use, where it wasn't sent.
- **Fuel and payload:** what SkyDemon plans, the takeoff weight, how far that
  is from the maximum, and the fuel left at landing, see
  [Fuel and payload](#fuel-and-payload).
- **Balance,** see [The balance as planned](#the-balance-as-planned).
- **Takeoff and landing:** how much of each runway you need, see
  [Takeoff and landing](#takeoff-and-landing).
- **File on VATSIM** and **Plan in SimBrief** open their form in the PC's
  browser, and **Open in Navigraph Charts** the route
  [in Charts](web.md#in-navigraph-charts), for the route picked above. Below them is
  [Import latest SimBrief plan](#import-latest-simbrief-plan).

<img src="images/efb/plan-expanded-936.png" width="420"
alt="The page Plan with four lines tapped: the cruise, climb and descent
planned with, each load with its station, how the runway needed comes about,
and your own figures">

The route's line, **Tanks and seats**, the takeoff and **Your own figures**
tapped.

### Cockpit

- **The steps to a set cockpit:** while
  [the set-up](cockpit-setup.md#when-it-sets-up) waits, what is done and what
  to do now: the route, its start, the fuel and payload, the battery, the
  avionics. The avionics may come after the engine start.
- **Load fuel and payload,** only where no set-up loaded them or will, or
  [before takeoff](#before-takeoff) where they differ.
- **Route,** only while there is something to do or to know of it, e.g. that
  the avionics ask whether to load it, or that it is
  [no route for this flight](#a-flight-without-a-route).
- **Cockpit:** each value [the set-up](cockpit-setup.md) set or will set, in
  amber above them what to set by hand, as the aircraft didn't take it, and
  what it didn't set, and why. **All it set, and why** lists each value with
  where it came from.
- **Set-up switches, create aircraft,** tapped:
  [the cockpit set-up's switches](cockpit-setup.md#the-switch),
  [Create SkyDemon aircraft](#create-skydemon-aircraft) and SkyDemonConnect's
  version.

<p>
<img src="images/efb/starting-936.png" width="420"
alt="The page Cockpit at the route's start: the steps, all but the last
ticked, Cockpit set in 2 seconds, and the values that will be set">
<img src="images/efb/cockpit-936.png" width="420"
alt="The page Cockpit once it is set: the status line Route loaded, cockpit
set 14:32Z, the values set, and the button Set up the cockpit now">
</p>

The page Cockpit as the avionics start, and once the cockpit is set.

**Send to avionics** sends a route that wasn't sent, e.g. one saved during the
flight or away from its start; **Send again**, below **All it set, and why**,
sends it anew. Where the G1000, the G3000 or the G3X Touch loads the routes,
the button is e.g. **Load in the G1000**. **Set up the cockpit now** sets up
the cockpit anew, see [Anew with a tap](cockpit-setup.md#anew-with-a-tap).

### Flight

- **Next:** the next point, the altitude planned to it, how far and how long
  it is and the heading to steer (**HDG**), before the takeoff the track
  (**TRK**). Off the altitude planned by more than 250 ft, a figure says by
  how much. Below [the trip from the side](#the-trip-from-the-side) stand the
  destination, its ETA and the fuel left there, with how much more or less
  that is than planned, and, small, the alternate with the fuel left if you
  fly on to it. Amber is less than your aircraft's holding time and final
  reserve, at least 30 minutes, red no usable fuel.
- **The sun where you land:** below the ETA, from an hour before the sunset
  until the sunrise, by the sim's clock, e.g.
  `Sunset 16:31Z · lands 12 min after`. In amber where a VFR flight begun
  earlier lands at night, which begins as the civil twilight ends.
- **Diverting:** fly to the alternate on the last leg, and a few miles on it
  is the next point, until you turn back.
- **What the aircraft does now:** the ground speed, the wind, the fuel on
  board and its flow. The arrows below the wind show how much of it blows on
  you from ahead (↓), from behind (↑), from the right (←) or from the left
  (→), by your track: the G1000's are by the nose, so they differ in a
  crosswind. Level for three minutes, your true airspeed and what you planned
  stand below the ground speed, e.g. `TAS 148 · plan 155`, and the flow
  planned below the flow, e.g. `plan 48.1`: the flow is in amber from 10 %
  more on. Where the engine burns from one of two tanks at a time, a line and
  a notification tell when to change them.
- [The approach](#the-approach) loaded in the avionics, from 30 NM before its
  final approach fix on, or the ILS there.
- [The takeoff](#takeoff-and-landing) from the engine start on, and within 30
  NM of the destination the landing there and at the alternate, each with the
  handbook's speed.
- **Frequencies** [to tap](#tap-a-frequency),
  [the FIS](#the-fis-where-you-are), [the pilot log](#the-pilot-log),
  [the METAR](#the-metar) and [the block times](#the-block-times).

After the landing, [the flight summed up](#the-flight-summed-up) and the next
route stand there instead.

<img src="images/efb/diverted-936.png" width="420"
alt="The page Flight on a diversion: the next point is the alternate EDFZ,
with its landing, its frequencies and the fuel left there, and small the way
back to the destination EDFE">

On the way to the alternate.

<img src="images/efb/landed-936.png" width="420"
alt="The page Flight after the landing: the frequencies of EDFE, the next
route and what to do for it, the stars of the takeoff, the approach and the
landing, both runways to scale, and the flight compared with the plan">

After the landing at a stop.

### The trip from the side

The pages **Plan** and **Flight** draw your trip from the side, as SkyDemon
plans it, in still air and **without terrain**: it doesn't show what you fly
over. On **Plan** it tells when you are at the top of the climb, and when to
begin the descent, which ends 1,000 ft above the destination. Without a rate,
a speed or a burn for the climb or the descent in SkyDemon each altitude is a
step.

In flight the plan is a thin grey line, and in blue is how the flight goes on
from where you are. It says in words what comes next:
`At 4,500 ft in 4.2 NM · 2:52 min`, `Descend in 24 NM`, then `Descend now` or
`Needs` with the rate that still gets you there. From 30 NM before the
destination it shows the last 30 NM alone. The descent is by the altimeter.

Two minutes before the descent to the destination a notification calls it,
e.g. `Descend in 2 min: 500 ft/min to 1,500 ft at EDFE`, and `Descend now` once
you are a minute late: each once a flight.

On final, from the final approach fix of [the approach](#the-approach) loaded
in the avionics on, the line leads down to the runway, with the rate the
glidepath takes at your ground speed, e.g. `3.0° takes 640 ft/min`. It says
nothing there where the avionics have no glidepath, e.g. of an RNAV approach.

<img src="images/efb/above-936.png" width="420"
alt="The page Flight above the altitude planned: the aircraft and the blue
line ahead of it above the thin grey line of the plan, and Descend in 17 NM">

Higher than planned: the descent begins before the plan's.

## The pilot log

The pilot log has each point and the altitude, track and distance of the leg
to it, how long after the takeoff you are there in still air, and the fuel
planned to remain. **ft** is the leg's altitude, not the one the G1000 crosses
the point at, see [Altitudes](rules.md#altitudes). Tap a point for the leg's
true airspeed, time and fuel, and its [frequencies to tune](#tap-a-frequency).

The time and the fuel planned are of the climb, the cruise and the descent to
1,000 ft above the destination, as your aircraft in SkyDemon does them. **So
check its climb and descent there, not only its cruise:** each counts only
with a rate, a speed and a burn, else as cruise. The page [Plan](#plan) says
below the route's line, tapped, what is missing.

In flight the log has for each point ahead its ETA, the time to go and the
fuel left there, by the wind and your speed now, and goes on leg by leg as you
pass the points. Two or more points passed fold into one row: tap it for each.
It never goes back, except by
[the avionics' flight plan](#the-avionics-flight-plan). Save the route again
in flight, and the times of the points passed stay; save the next one, and the
log stays with the one you fly until you land, or load or send the other.

### The avionics' flight plan

Change the flight plan in the G1000, the G3000 or the G3X Touch, and the pilot
log follows it a few seconds later: a point you add, remove or fly to with a
Direct-To, and the points of an approach and, in the G1000 and the G3000, of a
SID and a STAR, each below a line with its name, e.g.
`SID LAVAA5 to BBBBB · runway 10R`, to check against your clearance. SkyDemon
didn't plan these points, so they have estimates only. Load the route again,
and the log is SkyDemon's again.

Each part of the flight has its colour, on the bar left of its points and on
the line ahead in the [trip from the side](#the-trip-from-the-side): the
departure rose, the way between sky blue, the arrival olive green and the
approach orange. The point you fly to stays magenta.

At the points of a SID, a STAR and an approach stand the limits of their
charts, in the column of the altitudes, as a chart has them:

| In the column                             | Means                                |
| ----------------------------------------- | ------------------------------------ |
| `5,000`, a line below it                  | at or above 5,000 ft                 |
| `5,000`, a line above it                  | at or below 5,000 ft                 |
| `5,000`, a line above and one below it    | at 5,000 ft                          |
| `5,000` over `3,000`, a line on each side | between 3,000 and 5,000 ft           |
| `250 kt`, `min 160 kt`                    | 250 kt or less, 160 kt or more there |

Tap the point for it in words. The limits come from the avionics' navigation
data, or are yours once you change them there: check them against the chart.
Below 18,000 ft a level such as FL100 reads `10,000`, as the avionics don't
tell which it is.

Where the avionics stay at a point you flew past, e.g. the G1000 with SUSP on
final, the log goes on along the next leg by itself.

<img src="images/efb/procedures-936.png" width="420"
alt="The page Flight before an IFR flight: in the pilot log the line SID
TESTA1N with its points beside a rose bar, and the line STAR TESTO3B with its
points beside an olive green bar, each with its limits">

A SID and a STAR loaded before the flight, with their limits.

<img src="images/efb/approach-936.png" width="420"
alt="The page Flight with an approach loaded in the G1000: in the pilot log
the line Approach RNAV GPS 08 LPV with its points beside an orange bar, one
with Hold: time not counted">

An approach with a hold, loaded in flight. The time and fuel in a hold or a
procedure turn aren't counted, and to a point you are vectored to the log
counts a straight line. The G3X Touch may have an approach's points only once
you activate it.

### The SID and the STAR without the avionics' plan

Avionics without a route plugin, e.g. a TDS GTNXi, don't tell their flight
plan. For a route [imported from SimBrief](simbrief.md) the pilot log then has
the points of the SID and the STAR SimBrief planned, beside a dashed bar, each
below a line that says `SimBrief plan`. The ETAs and the fuel left count that
way; the time and fuel planned stay SkyDemon's.

**Load both in the avionics as you are cleared:** the log can't tell which you
loaded, only the point the GPS flies to. Until the takeoff the SID's line says
it, to check against your loading: `GPS to TESTU`, and
`GPS from RW11 to TESTU` where the runway there is another than planned.

<img src="images/efb/procedures-simbrief-936.png" width="420"
alt="The page Flight with avionics that tell no flight plan: in the pilot log
the lines SID TESTA1N and STAR TESTO2B, both SimBrief plan, each with its
points beside a dashed bar">

SimBrief's SID and STAR, which the avionics didn't tell.

Once the GPS flies elsewhere for 10 seconds, e.g. along another STAR, the
points you didn't fly are left out, and the line says so:
`STAR TESTO2B · SimBrief plan, not followed · GPS to TESTI`. They come back as
the GPS flies to one of them.

<img src="images/efb/procedures-other-936.png" width="420"
alt="The page Flight past TESTO: in the pilot log the line STAR TESTO2B,
SimBrief plan, not followed, GPS to TESTI, then the destination EDFE">

Another STAR flown than SimBrief planned.

They are a plan, not a clearance, and SimBrief's navigation data may be of
another AIRAC cycle than the avionics': fly what these show. The log has no
limits of the charts here.

### The approach

Load an approach in the G1000, the G3000 or the G3X Touch, and from 30 NM
before its final approach fix a card on the page [Flight](#flight) has what
you brief of it, also without a SkyDemon route:

- its name, the airport, and the frequency and ident of its ILS, localizer or
  VOR: tap that to put it on NAV1's standby;
- the final course, magnetic, on a back course the localizer's **Front
  course**, and the **Glidepath**;
- the **Baro minimum** or **Radio minimum** you set in the avionics, or **Not
  set**;
- the **Missed approach**: the altitude it first climbs to, its points and its
  hold, drawn north up.

**Brief from the chart:** the card has no headings and no conditions of the
missed approach, e.g. a turn at a distance, and a minimum is only as good as
you set it.

While the CDI is on the wrong source, or no NAV radio is on the frequency, the
card says so in grey, from 2 NM before the final approach fix on in amber:

| On the card, in amber               | What to do                         |
| ----------------------------------- | ---------------------------------- |
| `CDI still on GPS: switch to LOC1`  | press the CDI key until it's LOC1  |
| `CDI still on NAV2: switch to LOC1` | the same: NAV1 is on the frequency |
| `NAV1 isn't on 110.30`              | tune it, and flip-flop             |
| `CDI still on NAV1: switch to GPS`  | on an RNAV approach, back to GPS   |

SkyDemonConnect never switches the CDI, nor a frequency to the active: you do.
Either NAV radio will do: it says **LOC2** while only NAV2 is on the
frequency.

<img src="images/efb/ils-warn-936.png" width="420"
alt="The page Flight just before the final approach fix: the ILS's card with
its frequency, in amber CDI still on GPS: switch to LOC1, the course, the
glidepath, the minimum and the missed approach">

An ILS with the CDI still on GPS.

The card says nothing of the CDI with the G3X Touch, which flies every
approach by GPS, for an NDB approach, and where you are vectored to final
without activating the leg to the fix.

**With no approach told by the avionics**, e.g. with a GTN or only NAV radios,
a smaller card has the ILS within 30 NM of the destination or the alternate:
its frequency to tap, its course and glidepath, and the rate that takes at
your ground speed. It is the ILS a NAV radio is on, active or standby. Before
you tune one, an IFR route has that of the runway below
[Takeoff and landing](#takeoff-and-landing).

<img src="images/efb/ils-radio-936.png" width="420"
alt="The page Flight on the way to an ILS the avionics don't tell of: its
frequency as a button, the course, the glidepath and the rate of descent it
takes at 95 kt">

The ILS alone, in an aircraft with a GTN.

### Tap a frequency

The page shows the frequencies you need now by themselves, in the order you
call them: the start's in the pilot log from the engine start to the takeoff,
the destination's from 30 NM out, the alternate's as soon as you divert, and,
while you taxi in, those of the airport you landed at. Tap any point of the
pilot log to see its own.

Tap a frequency, e.g. **TWR 118.755**, to put it on COM1's standby, an ATIS,
AWOS or ASOS on COM2's, and a VOR's or [the approach's](#the-approach) on
NAV1's. The button then says so on its edge, `STBY 1` in blue, and once you
flip-flopped `ACT 1` in green. Where the radio didn't take it, a line below
says `not taken`: tune it yourself. A tap never changes the active frequency:
flip-flop when it is time.

### The METAR

From the engine start on, the page shows one METAR of MSFS: the start's until
the takeoff, then the destination's, or the alternate's once you divert. Where
the airfield has none, it is the nearest station's, which is named. Its wind
is the station's, as an ATIS tells it; the page's **Wind** is MSFS's at the
aircraft, which can differ. Of an aircraft whose distances aren't known, it
has below it which runway its wind favours: the ATIS or the tower may have
another one in use.

On a VFR flight it says in amber below it once the destination has a ceiling
below 1,500 ft or a visibility below 5 km, and how the alternate is, e.g.
`Ceiling 800 ft: below 1,500 ft for VFR. Alternate EDFZ: fine.` Within 30 NM it
also says where your altimeter is 2 hPa or more off the QNH there, and how far
off it reads: [the rules](rules.md#the-pilot-log).

### The FIS where you are

With an [openAIP key](names.md#names-from-openaip), the page shows in flight
whom to call for flight information, e.g. **FIS 126.950**. Tap it to put it on
COM1's standby; the line below then says its name, e.g.
`Muenchen Information`. It changes as you fly into another sector, up to 2
minutes later; where there is none, nothing shows.

### The block times

At its end the page notes engine start, off blocks, takeoff, landing, on
blocks and engine stop as they happen, in the sim's UTC. The next flight
starts them anew.

The exact rules: [The pilot log](rules.md#the-pilot-log) and
[The block times](rules.md#the-block-times).

### The flight summed up

After the landing a card at the top of the page sums up the flight, until you
start the engine again. Flown by the route from its start to its destination,
it compares with the plan:

- **Flight time**, and below it what made the difference, e.g.
  `headwind +4 min · longer way +3 min`: the plan is in still air and straight
  from point to point. `climb` is what climbing took more or less than
  planned, `paused` an active pause, and `slower` or `faster` your airspeed.
- **Fuel used**, from the engine start on. There is none where you added fuel
  in between, or with MSFS's unlimited fuel.
- **Distance** flown over the ground.
- **Cruise** and **Fuel burn** at the altitude you held longest, for 5 minutes
  or more.
- **Block time**, which a route doesn't plan.

Beside where you landed are the stars of the flight, and below them those of
the takeoff, the approach and the landing, each with a line that says why it
has fewer than five:

```text
Landed at EDFE  ★★★½☆
Takeoff   ★★★★☆  Rotated 7 kt early
                 rotated at 62 KIAS · off at 71 · handbook 69 · 4 kt crosswind · 1 kt headwind
Approach  ★★★☆☆  ILS 26, a bit high at first, 8 kt fast
                 localizer within 1 dot · glideslope up to 1.3 dots high · final 79 KIAS · handbook 71
Landing   ★★★☆☆  Firm, bounced once
                 62 KIAS · 2 kt crosswind · 4 kt headwind
```

They say how near you were to the usual way up and down, no more: they are no
judgement of safety. What gives five:

- **a takeoff** near the runway's centre line, at about the handbook's speed,
  without settling back or sinking, and straight on until 500 ft above the
  ground;
- **an approach** within half a dot of the glideslope and the localizer, or by
  eye of one straight way down, at the end within 5 kt of the handbook's
  speed;
- **a soft landing** within the first third of the runway, near its centre
  line and without a bounce.

A crosswind, a go-around and a moment's wobble cost none. What each costs, and
when there are no stars: [The stars](rules.md#the-stars).

Below them the approach is drawn from the side, down to the runway: your way
in blue on the band of what counts as right, and amber where you were farther
off. Then come both runways to scale, with the aircraft where it first touched
down and where it left the ground, on what the figures had it need, e.g.
`Calculated: needs 580 of 1,400 m`. How far you rolled isn't measured.

**Point by point** unfolds when you passed each point of the route, how far
that was off the plan and why, and the fuel left there.

Where the cruise is off SkyDemon's, the card says what to type into the cruise
profile of your SkyDemon aircraft, or which other profile you flew:
SkyDemonConnect never changes one. It is what the aircraft did that day, so
type it in if you fly that way again. Where the tanks and the engines' fuel
flow disagree, plan with the tanks', as they are what runs dry. The cruises
measured are kept for [Create SkyDemon aircraft](#create-skydemon-aircraft),
in `%LOCALAPPDATA%\SkyDemonConnect\measured.json`: delete it to forget them.

### The cruise you flew before

Once a cruise of the aircraft in the sim was measured, also days ago, the page
[Plan](#plan) says below the one planned what it was, e.g.
`Measured 148 kt TAS · 52.0 L/h at 6,000 ft; planned 155 · 48.0`. Where too
little fuel would be left at the destination with that, though not as planned,
it is in amber, and **Fuel and payload** says so, e.g.
`With the cruise measured: less than 30 min of usable fuel left at EDFE`. The
plan stays as it is: type the cruise into your SkyDemon aircraft to plan with
it. There is none for a cruise over 2,000 ft off the altitude planned, or so
different that it is another aircraft's.

Without a route, landed elsewhere, or with touch and goes or short stops on
the way, nothing is compared: the card has the flight's figures, and of two
landings or more a table of the latest 8.

**Next** is a card above this one, once you landed where the next route starts
and the page has it: how far and long it is, the fuel planned beside what is
left on board, and what to do for it, e.g.
`Set the parking brake and stop the engine: the cockpit, fuel and payload are then set`.

The exact rules: [The flight summed up](rules.md#the-flight-summed-up) and
[The stars](rules.md#the-stars).

### Looking back at earlier flights

From the second flight on, the page has a button for each flight since MSFS
started yours, e.g. **1 EDKB-EDFE**. Tap one to see its card and its pilot log
again, and **This flight** to return. The page returns by itself as you start
the engine, take off or land. Looking back changes nothing in the cockpit, the
tanks or the avionics.

<img src="images/efb/looked-back-936.png" width="420"
alt="The page Flight before the way back: a button for the flight to EDFE,
picked, one for this flight, and the card of the flight to EDFE">

The flight before, seen again. The latest five are kept until you leave the
flight in MSFS. To fly a route again, pick it on the page
[Plan](#plan) instead.

## A window in the PC's browser

**Open the EFB page in a window** in the tray menu shows the page in a window
of your browser, e.g. on a second monitor: you don't need to pop the tablet
out of MSFS for it. A click there does what a tap on the tablet does.

<img src="images/efb/window-640.png" width="640"
alt="The page Flight in a window of the browser, 640 px wide: as on the tablet,
but half as large, in two columns, with a pin at the right end below the tabs">

- **It needs MSFS with a flight**, as the EFB app there does the work. The app
  may start only once you opened the tablet in the cockpit: do so once if the
  window stays empty.
- **A button takes a second or so.** The window says which click wasn't done,
  e.g. as the sim is paused: look at the page and click again.
- **A click there makes it the active window:** until you click into MSFS
  again, the keyboard goes to it, not to the sim, e.g. a key for the gear, and
  MSFS may pause its frame generation, so that it looks less smooth.
- **The pin** at the right end of the status line keeps the window on top of
  the others. Better use it on another monitor than MSFS's: over MSFS, it can
  turn off the frame generation.
- **To have it open by itself**, tick **Open the EFB page when MSFS starts**
  in the tray's **Settings…**. Closed, it stays closed until MSFS starts
  again.
- **Chrome, Edge, Brave, Vivaldi and Opera**, as your default browser, show it
  without tabs and address bar, where you left it; others, e.g. Firefox, as
  any page. Its address, `http://localhost:49081/`, works in any browser on
  this PC, typed or as a bookmark, but not as a link on a website.
- It is half as large as on the tablet, with two columns from 570 px of width
  on; the browser's zoom, **Ctrl** and **+**, makes it larger. Its tabs and
  what you unfold are its own, apart from the tablet's.

[The exact rules](rules.md#the-efb-apps-page)

## When SkyDemonConnect doesn't answer

After three requests in a row failed, the page says so, and the route's
buttons go until SkyDemonConnect answers again. The route stays shown, and a
cockpit set-up that waits for the avionics' power still runs.

<img src="images/efb/routes-off-936.png" width="420"
alt="The EFB app with SkyDemon routes off: the status line says to tick them in
SkyDemonConnect's Settings, and the page Plan has the airport, the fuel on
board and the weight alone">

With SkyDemon routes off in SkyDemonConnect's settings. **Import latest
SimBrief plan** and **Create SkyDemon aircraft** need them on, and don't show
then.

## News and warnings

In a flight, the page shows what SkyDemonConnect tells by itself, in place of
the tray's balloons, e.g. that an update was downloaded: each once, as an EFB
notification, news for a while and a warning until you dismiss it. What it
didn't show by the time MSFS closes, the tray tells then, see
[Balloons and notices](reference.md#balloons-and-notices).

## Import latest SimBrief plan

**Import latest SimBrief plan**, on the page **Plan**, imports your latest
SimBrief plan as the tray menu's item does, see
[Importing from SimBrief](simbrief.md#importing-from-simbrief), and shows the
route saved right away. It says how old the plan is and what to check in
SkyDemon, and warns where it may not be the plan you want, see
[Checking it is the right plan](simbrief.md#checking-it-is-the-right-plan).

Where you changed that plan in SkyDemon since, the card asks whether to
replace it. On the ground, **Open in SkyDemon** opens the plan saved in
SkyDemon on the PC, where Windows opens `.flightplan` files with it.

## A flight without a route

A route you saved before the flight counts for it only if the flight starts at
the route's start, on the ground within 5 NM of its first point, or if the
flight starts in the air. One saved during the flight counts. So yesterday's
route from another airport is no route for this flight: the page says
`No route for this flight: …`, and nothing is loaded, sent or set up for it.
The cockpit set-up sets up the airport you stand at instead, after a landing
only [for the next flight](cockpit-setup.md#without-a-route).

To use the route anyway, tap **Send to avionics** or **Load in the G1000**, or
get to its start on the ground before you take off. After you land and shut
down, it is decided again for the next flight.

Where the route ends at your stand, the page says to reverse it in SkyDemon
instead.

<img src="images/efb/no-route-936.png" width="420"
alt="The page Plan at EDDK before the flight: the status line No route for this
flight: your newest, EDKB-EDFE, starts 5.6 NM away, its two routes to pick, and
the button Send to avionics">

At EDDK, 5.6 NM from the newest route's start.

The exact rules: [Which route counts](rules.md#which-route-counts).

## Fuel and payload

On the ground, **Load fuel and payload** puts the route's weight and balance
into the aircraft, whatever the engines and the parking brake do. The
[cockpit set-up](cockpit-setup.md#what-it-sets) does the same by itself at the
route's start, with the engines off and, but in a glider, the parking brake
set, also before the battery is on. It does so again as you save the route
with other fuel or payload before the flight.

The card says whether they will be loaded, e.g.
`Will be loaded with the cockpit set-up`, were loaded, or won't, and why.
Where the aircraft took only a part of the fuel, a bar shows how much of it.
At a stop with [**Refuel at stops**](cockpit-setup.md#the-switch) off, the
set-up loads the payload alone.

**Tanks and seats**, tapped, lists each load and the tank or seat it goes
into, and where SkyDemon's aircraft and the sim's differ, e.g. a profile made
for another variant: the line then says so in amber. MSFS's own **Mass and
balance** app plans with its own seat occupants; its **LOAD AIRCRAFT** puts
its plan in, in place of SkyDemon's.

The exact rules: [Fuel and payload](rules.md#fuel-and-payload).

### The balance as planned

Where your SkyDemon aircraft has a weight and balance envelope, the page
**Plan** draws it with your flight in it: a dot for the takeoff, a ring for
the landing and the way between them as fuel burns, further right for further
aft and higher for heavier. The words below say how far it is to the nearest
limit:

- `57 mm inside` or `On the limit`: the flight stays inside.
- `9 mm too far aft`, `40 kg too heavy` and the like, in red, with from when
  on, e.g. `After 2 h 25 min`: change people, baggage or fuel in SkyDemon, then
  save the route again.
- `At worst, by tank`, in amber: which tank you use first decides it.
- `Too far aft`, in amber, with e.g. `With less than 96 L left`: you land
  inside, but flying on would take you out.

<img src="images/efb/balance-leaves-936.png" width="420"
alt="The card Balance as planned: the takeoff inside the envelope, the way red
past the aft limit, and the landing beyond it: After 2 h 25 min, 9 mm too far aft">

Inside at the takeoff, but the fuel burned moves this flight out of its
limits.

Tap the card for the weights, the arms and the limits. It goes by the arms and
limits your aircraft has in SkyDemon, and is as right as they are: your flight
manual decides. What you change in MSFS alone isn't in it. Without an envelope
there is no card.

## Before takeoff

At the route's start, once an engine runs and the cockpit is set, and again as
you taxi out, the app checks whether the aircraft holds SkyDemon's fuel and
payload, also with the cockpit set-up off. Where they differ, a notification
warns, and the status line says so in amber, e.g.
`Fuel 80.0 L, planned 140.0 L`: tap it for **Load fuel and payload**, or
change them in SkyDemon.

Where the cockpit set-up kept the fuel aboard at a stop, it warns only where
that is too little for the leg or makes the aircraft too heavy.

Where they agree but the [balance](#the-balance-as-planned) is outside, it
says that instead, in red, e.g. `Balance 9 mm too far aft after 2 h 25 min`.
Loading doesn't help then: change people, baggage or fuel in SkyDemon, and
save the route again.

<img src="images/efb/taxi-936.png" width="420"
alt="The page Flight taxiing out: the status line in amber, Fuel 80.0 L, planned
140.0 L, and the takeoff on the wet runway 29 from an intersection, tight, 70 m
left">

Taxiing out with 80 L of the 140 L planned, the parking brake having been off
at the start.

The exact rules: [Before takeoff](rules.md#before-takeoff).

## Takeoff and landing

How much runway you need, over 50 ft, for the takeoff, for the landing at the
destination and at the alternate, with the weight SkyDemon plans, once under
way the aircraft's own. It is a guide: your handbook and the AIP decide. By
which figures it counts, and what they leave out:
[Takeoff and landing distances](distances.md).

Each runway is drawn to scale as you take it, from the left, with your climb
to 50 ft, or your descent from there, above it:

- the bright part is on the ground, the darker one in the air, the hatched one
  what is advised beyond that;
- past the runway's end, its white bar, amber is what is advised only
  (`Tight`), red what you need;
- a part darker than the runway isn't counted, e.g. before a displaced
  threshold or your intersection;
- green is grass or another surface that isn't paved, grey snow and ice, a
  dashed outline a surface MSFS doesn't say;
- the arrow below is the wind over the runway, e.g. `7 kt head · 10 left`: 7
  kt from ahead, 10 kt from the left.

<img src="images/efb/runways-936.png" width="420"
alt="Three runways drawn: EDKB's for the takeoff, in red 90 m too short; EDFE's
for the landing over a displaced threshold, 550 m left; and EDFZ's long one cut
by a gap">

A takeoff too short, a displaced threshold and a long runway.

A landing is on the runway of the [approach](#the-approach) loaded in the
avionics, else on SimBrief's, else on the one the wind favours; tap it to pick
another. The wind, the temperature and the QNH are MSFS's where you stand,
else of the METAR of the field or of the nearest station within 30 NM. Without
one, a landing has the wind where you fly once you are within 10 NM of the
field and 3000 ft above it. The card says so, as the wind on the ground may be
another. Without a temperature the card has what 15 to 30 °C need: the drawing
and what is left are of 30 °C. Where rain freezes there is no figure, until you
tap what else lies on the runway.

In flight the handbook's speed for your weight stands beside the wind, with
the flaps it is for, e.g. `Flaps T/O · rotate 59 KIAS` or
`Flaps LDG · final 71 KIAS`, for the
[aircraft whose speeds are known](distances.md#the-speeds). The same speeds
count in the [stars](rules.md#the-stars).

Tap a field for what the colours are, another runway, its slope, what lies on
it, 50 m less at a time, e.g. from an intersection, and how the figure comes
about. Tap a pick again to drop it; the next route or flight drops them all.
Flown, a route keeps what it showed until you are at its start again, or move
off for the next flight.

### Your own figures

**Your own figures**, tapped, take the place of the handbook's, for the
aircraft of this name in SkyDemon. They are kept on this PC. **Use the
handbook** takes them back.

**Most crosswind** there is the most you want with this aircraft, with or
without a handbook. Where the wind across a runway is more, gusts counted, the
runway's card and the status line say so in amber. The planner has a limit of
its own, which its browser keeps: set both.

## Create SkyDemon aircraft

**Create SkyDemon aircraft**, on the page **Cockpit**, makes a starter
SkyDemon aircraft of the aircraft loaded in MSFS, for one you have none of
yet: it fills in what MSFS knows, and says what still needs the aircraft's
handbook. It needs no route, but needs SkyDemon routes on.

1. Tap **Cockpit**, then its last line, then **Create** beside **Create
   SkyDemon aircraft**. The page says which file it made, in
   `SkyDemonConnect\Aircraft` in your Documents folder, and lists what came
   from where.
2. Close SkyDemon on the PC, and copy the file into SkyDemon's `Aircraft`
   folder, `SkyDemon\Aircraft` in Documents beside its Routes folder.
3. Open SkyDemon, and check and complete the aircraft in its aircraft setup,
   from the handbook, before you plan with it: above all the lever arms and
   the envelope, which MSFS doesn't know, the service ceiling, and the climb
   and descent. Those two are made up by the kind of engine, rather too slow
   and thirsty than too little, and count in the time and the fuel planned.

Fly the aircraft first, and its cruise is the one
[measured in your flights](#the-flight-summed-up) instead of MSFS's own
estimate, which is of one altitude, mostly high up: a turboprop or a jet flown
lower burns more than planned by it.

With a SimBrief user set up in **Settings…**, the equipment comes from your
latest SimBrief plan, where that is of this aircraft. Where no file is made,
the page says why.

The exact rules:
[Create SkyDemon aircraft](rules.md#create-skydemon-aircraft).
