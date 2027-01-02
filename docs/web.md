# The planner in the browser

**[saschagrunert.de/skydemon-connect](https://saschagrunert.de/skydemon-connect/)**
compares your SkyDemon routes: what another altitude, power, route, aircraft
or departure takes in time, fuel and money. It runs in the browser of a PC, a tablet or a
phone and needs neither SkyDemonConnect nor MSFS. Without a file at hand,
**Try it with an example** shows what it does, and without SkyDemon you type a
route and pick [a ready-made aircraft](#without-skydemon).

After your first visit it also starts without a connection: only SimBrief, the
forecast and the weather need one each time. It takes a browser of 2024 or
newer; on an iPhone or iPad, iOS 16 or iPadOS 16 is enough. Where something
doesn't work,
[report it](https://github.com/saschagrunert/skydemon-connect/issues/new?template=planner.yml).

<p>
<img src="images/web/compare-1440.png" width="720"
alt="The planner on a PC: a route with its time, cost, fuel and weight, drawn above
the hills, a row for each altitude, and the weight and balance">
</p>

- [Your first comparison](#your-first-comparison)
- [Open a route](#open-a-route), [names of waypoints](#names-of-waypoints),
  [from the share sheet](#from-the-share-sheet),
  [type or paste a route](#type-or-paste-a-route),
  [without SkyDemon](#without-skydemon),
  [change the route](#change-the-route)
- [Compare](#compare): [forecast](#forecast),
  [when to leave](#when-to-leave), [night](#night),
  [across a border](#across-a-border), [clouds, ice and storms](#clouds-ice-and-storms),
  [what changed](#what-changed),
  [trips and the way back](#trips-and-the-way-back),
  [the highest ground](#the-highest-ground), [the map](#the-map),
  [cost](#cost)
- [Fuel and reserves](#fuel-and-reserves)
- [Weight and balance](#weight-and-balance):
  [change the loading](#change-the-loading)
- [Takeoff and landing](#takeoff-and-landing):
  [METAR and TAF](#metar-and-taf),
  [the hours at an airfield](#the-hours-at-an-airfield),
  [where the models disagree](#where-the-models-disagree),
  [weather minima](#weather-minima),
  [crosswind limit](#crosswind-limit)
- [NOTAMs](#notams)
- [Take it along](#take-it-along): [to the sim](#to-the-sim),
  [open in SkyDemon](#open-in-skydemon),
  [send it as a link](#send-it-as-a-link), [file it](#file-it)
- [Aircraft](#aircraft)
- [What stays on your device](#what-stays-on-your-device)
- [How the figures are made](#how-the-figures-are-made)

## Your first comparison

1. In SkyDemon, save a route. On a tablet or phone, choose **Route**,
   **Share**, and save the file.
2. Open [the planner](https://saschagrunert.de/skydemon-connect/), tap **Open
   SkyDemon files** and pick the route.
3. Tap another **Altitude** or **Power** above the drawing: each row says how
   much time, fuel and money it takes more or less.
4. Tap **Add forecast** to count the wind.
5. Tap **Save for SkyDemon** and open the file in SkyDemon, to fly it that
   way. An iPhone or iPad needs [a shortcut](#open-in-skydemon) for that,
   once.

## Open a route

- **Open SkyDemon files** takes routes and aircraft, `.flightplan` and
  `.aircraft` files, and the `.gpx` of a route for the
  [names of its waypoints](#names-of-waypoints).
  - On a PC they are in the folder `SkyDemon` in Documents. You can also drop
    them on the page.
  - On a tablet or phone, choose **Route**, **Share** in SkyDemon, or **Send
    by Email** on Android, save the file, and open it here. An iPhone or iPad
    can do it [in one tap](#from-the-share-sheet).
- **Import latest SimBrief plan** asks SimBrief for the plan you generated
  last, by your username or pilot ID. If that fails, the page has a link to
  the plan, to save it and open it as a file.

A route you changed in SkyDemon takes the place of the one before when you
open its file again, and what you picked stays. **Keep both** brings the older
one back, to compare them.

Your last five flights stay on the start page: one tap opens one as you left
it, with the file as it was that day. **Forget** deletes one from this device,
not from SkyDemon.

<p align="center">
<img src="images/web/flights-1440.png" width="800"
alt="The start page with the last flights and the ways to open more">
</p>

**Your aircraft** is needed for time, fuel and weight. A route shared from a
tablet brings it along. One saved on the PC often only names it, and a
SimBrief plan never has it: open the aircraft's file once, from SkyDemon's
folder `Aircraft` on a PC or shared from a tablet or phone, and the page keeps
it.

**Legs** lists the points with the altitude, the length and the wind of each
leg, and **Over**: how long after the takeoff you are there. Between them
stands whom to call: the frequencies of the two airfields and, on a VFR
flight, the stations of the flight information service (FIS), e.g. "Langen
Information 125.100 after 12 NM". Of many countries, e.g. Austria or the
United Kingdom, the page has none. They aren't for navigation, and on VATSIM
other stations may be online.

**A SimBrief plan** is for the simulator only. Its own time and fuel stand
above the drawing; the page's have yours. The way of its SID and STAR counts
here, but the file for SkyDemon leaves them out, as
[you load both in the avionics](simbrief.md#the-sid-and-the-star).

### Names of waypoints

A `.flightplan` has only the positions of its waypoints. The page names the
airfields, radio aids, reporting points and towns among them by itself, and
numbers the others. To see all names as SkyDemon has them, export the same
route from SkyDemon as GPX, too, and open both files here. With several routes
in the file, export each one.

The page keeps the names for later routes over the same waypoints. The route's
`.fpl` or `.gfp` does as well, but lacks some of them.

### From the share sheet

On an iPhone or iPad, SkyDemon's **Share** can open the route here directly,
with the names of its waypoints, by a shortcut in Apple's app Shortcuts. It
takes iOS or iPadOS 16.4, and this once:

1. In Shortcuts, tap **+** and name the new shortcut, e.g. `SkyDemonConnect`.
   In its details, **ⓘ**, turn on **Show in Share Sheet**.
2. Add these actions, in this order. Each takes what the one before gives:
   1. **Filter Files**: those of the **Shortcut Input** where **Any** is true:
      **File Extension** is `flightplan`, **File Extension** is `gpx`.
   2. **Make Archive**, as `.zip`.
   3. **Base64 Encode**, with **Line Breaks** at **None**.
   4. **Replace Text**: `/` with `_`.
   5. **Replace Text** once more: `+` with `-`, in the **Updated Text** of the
      one before.
   6. **URL**: `https://saschagrunert.de/skydemon-connect/#open=` and, right
      behind it, the variable **Updated Text** of the second **Replace Text**.
   7. **Open URLs**, with the variable **URL** alone. With the address right
      in this action, iOS cuts some routes short.

From then on: **Route**, **Share** in SkyDemon, then your shortcut. It opens
the page in Safari, also where you have the page on the Home Screen: what that
one keeps is its own. The files are in the address behind the `#`, which a
browser doesn't send. Safari's history may still have that address.

Anybody can make such a link. So **the page keeps nothing of a link's tab
until you tap Keep** at its top. All of it stays as long as the tab is open,
and the page asks before something you have is replaced.

### Type or paste a route

To see about how long a flight takes before you plan it, type its two
airfields on the start page, e.g. `EDKB EDFE`, and tap **Plan route**. The
same field takes a whole route, typed or copied, e.g. from Navigraph Charts:
`EDKB TAU EDFE`, `EDKB DCT 503338N0071029E DCT EDFE`, or a flight plan from
`(FPL` on. It is flown in an aircraft of yours, from a file you opened before, or
in [a ready-made one](#without-skydemon).

<p>
<img src="images/web/typed-390.png" width="300"
alt="A route typed on the start page, with the points it suggests next and how far
each is from the last one">
</p>

- Tap a point it suggests, or pick it with the arrow keys and Enter.
- It knows airfields, radio aids, reporting points as on the chart, e.g. `E`
  or `N1`, positions, the waypoints of instrument flight of Germany, and the
  points of files you opened. It knows no airways, SIDs or STARs.
- What it read stands below the field, and so does each word it doesn't know
  and leaves out. The first and the last place have to be known.

It opens with the aircraft's usual fuel and loads, each leg at the lowest VFR
cruising level that is high enough above the ground, unless the text has
altitudes. How it reads the text is in
[the exact rules](rules.md#the-web-planner).

**Check its airspace** in SkyDemon: two airfields alone are the straight line
between them, and [what the page knows](#airspace) is a hint.

### Where to?

To find somewhere to fly to by the weather, tap **Where to?** on the start
page. Say from where and when you leave, how long you want to fly at most, and,
if you like, when to fly back, the same day or a later one. **Find
destinations** has the page look at up to 39 airfields in reach, each with a
paved runway long enough for your aircraft, and shows the best 12.

Each has its weather as you land, and as you leave again for home, with the
flying time in the forecast wind and the runway left. The first has the best
weather, there and on the way: a thunderstorm counts against one the most, then
fog, wind across the runway, low clouds and rain. Tap one to open the flight
there, with its forecast, and the one back. How they are picked is in
[the exact rules](rules.md#the-web-planner).

<p>
<img src="images/web/where-to-390.png" width="300"
alt="Destinations an hour from Bonn-Hangelar on a small map, and below it each with
its weather, distance, flying time and runway, the best first">
</p>

They are ideas by weather models alone, which know no ceiling and miss much of
the fog. Check the airspace, the NOTAMs, and whether you may land there.

### Without SkyDemon

Until the page has an aircraft of yours, it offers ready-made ones for the
simulator below the field. Pick one, type a route, and go on to SimBrief or
Navigraph Charts from there.

| Aircraft         | By its handbook        | Not in it, so assumed           |
| ---------------- | ---------------------- | ------------------------------- |
| Cessna 172S      | 172SPHBUS, 2007        | descent                         |
| Cessna 182T      | 182TPHBUS, revision 3  | descent                         |
| Diamond DA20-A1  | DA202-D, amendment 5   | descent, fuel of taxi and climb |
| Diamond DA40-180 | 6.01.01-E, revision 10 | descent, fuel of taxi and climb |
| Diamond DA40 D   | 6.01.05, revision 5    | descent, fuel of taxi and climb |
| A36TC            | 36-590003-3, A13       |                                 |

- Each is the handbook's sample aircraft, no real one. The plan, and the name
  of each file you save of it, say that it is for the simulator only.
- It starts with full tanks, 80 kg for the pilot and 10 kg of baggage:
  [change that](#change-the-loading) as you like.
- Where the engine has less than the power picked, high up, what it has left
  counts.
- The final reserve is 45 minutes, and the contingency 5 %.

Once you open an aircraft of your own, they are gone from the start page.

### Change the route

**Change**, at the legs, opens the points of the route, with the altitude of
each leg between them. What the changes add in distance, time and fuel stands
above, in still air.

<p>
<img src="images/web/change-390.png" width="300"
alt="The points of a route on a phone: TAU is typed to be added, and each point found
has how much longer the way gets">
</p>

- **Add a point** by a code, e.g. `TAU`, a name, e.g. `Siegerland`, or a
  position, e.g. `503338N0071029E` or `50.5605, 7.1747`. `EDFE` finds the
  airfield's reporting points, too, and `E EDFE` its E alone. It goes in where
  the way gets least longer.
- **Drag** a point to another place by its grip. A tap on the grip has ways up
  and down instead, and the cross removes the point.
- **On the map** you drag a point, or a leg to put a point in. It goes to the
  airfield, radio aid or reporting point below it, else to that position. Tap
  a point to remove it.
- **An altitude** is in feet, e.g. `4500`, or a flight level, e.g. `FL95`. An
  empty one is that of the leg before.

**Apply** adds the changed route beside yours, as another **Route** to
[compare](#compare). What you save or send has it while it is picked. The two
airfields stay, and a SimBrief plan you change at SimBrief. **Check the
airspace** of a changed route in SkyDemon.

## Compare

Pick **Altitude**, **Power**, **Route** or **Aircraft** above the drawing:
each row is the flight with that choice, with its time, its fuel, its
[cost](#cost) and how they differ from the plan. Tap a row to take it: the
legs, the fuel and the weight follow. **least fuel** and **quickest** mark the
best of them.

- A route of several altitudes keeps its steps: **+1,000 ft** is every leg
  1,000 ft higher, and **Steps** is as planned.
- Another aircraft flies with its own usual fuel, and the page says how much
  that is.

**Slide along the drawing** to read the time, the altitude, the fuel left and
the distance to go at that spot. With your browser's **Print** a flight mostly
fits on one sheet.

Four marks say how it is:

- **A green tick**: within its limits, as far as the page knows them.
- **A red cross in a ring**: wrong, e.g. too little fuel, too heavy, a runway
  too short, or an altitude no higher than the ground near the way.
- **An amber triangle**: look at it, e.g. a tight runway, a tailwind of 5 kt
  or more there, or less than 1,000 ft above the ground near the way.
- **A ring**: the page doesn't know it, or has taken it for granted.

On a tablet or phone four tiles have these marks, for the **Fuel**, the
**Balance**, the **Runways** and the **Weather**. Tap one for its card, and
**Not checked** for what the figures leave out.

### Forecast

**Add forecast** counts the flight in what is forecast for its departure, up
to a week ahead: the wind on the way, and at the airfields the wind, the
temperature, the pressure and the rain, for [the runways](#takeoff-and-landing).
Below the points stands the wind of each leg, e.g. `270°/25`, 25 kt from 270°
true. Its arrow blows onto the flight, which goes to the right.

From then on each flight you open on that device gets its forecast by itself,
and a newer one when you come back after 6 hours or more. Tap **Forecast** for
the weather models behind it, another departure, still air, or to turn off
**Always add the forecast**.

<p>
<img src="images/web/wind-1440.png" width="720"
alt="The planner with the forecast: arrows for the wind, grey bands for clouds, a
dotted line at 0 °C, signs for clouds and ice, and the wind in each row">
</p>

### When to leave

With a forecast there is one question more, **Departure**: the hours around
yours beside each other, each with its wind, time and fuel. Tap one to leave
then. The way back, and what else follows in a trip, moves with it.

An hour has a mark where the crosswind is over your limit, a runway is too
short or tight, or the weather is below your [minima](#weather-minima), and a
ring where a VFR flight takes off or lands after sunset, or where the forecast
has a thunderstorm, fog or low cloud at an airfield that no TAF tells of.

For any other time tap the one below the name of the flight.

### Night

A VFR flight that takes off or lands between sunset and sunrise says so, e.g.
`Lands 14 min after sunset at EDFE (19:38Z)`, and where some of it is at night,
that this needs a flight plan in Europe if you leave the vicinity of the
airfield. In the drawing the sky is blue from sunset to sunrise, darker at
night.

### Across a border

A VFR flight that lands in another country, or goes by an airfield there, says
that this needs a flight plan, unless the countries' AIPs say otherwise. Some
countries of the Schengen area let VFR flights between them go without one:
look it up in the AIP of each on the way, mostly in ENR 1.10. A flight that
only crosses the corner of another country isn't told.

### Clouds, ice and storms

With a forecast each altitude to pick from has a sign for the worst of the
weather it runs into, and the flight's line has one where that is:

- **A cloud**: a VFR flight is in clouds there.
- **A snow crystal**: in clouds above the 0 °C line, where ice forms.
- **A cloud with rain**: there are showers as you pass.
- **A cloud with lightning**: there are thunderstorms, or showers that may
  become one.

The drawing also has, on a phone the line only in the
[large profile](#airspace):

- **Grey bands** where more than about half of the sky has clouds.
- **A dotted line** at `0 °C`: above it clouds and rain can put ice on the
  aircraft.
- **A small cloud** at each airfield whose METAR or TAF has a ceiling, its
  base at that height.

**It is a hint, not a check.** The bands and the signs are one coarse
model's: a low ceiling, or a shower, may well be missing, and an altitude
without a sign may still have ice.

### What changed

Where you open a file or one of your last flights again, or a newer forecast
comes, a line says what is different since, e.g. `Since 09:10Z +4 min −2.5 L
left`. **OK** takes it away.

### Trips and the way back

Several routes between the same two airfields are compared: open the next one
with **Add a route or aircraft**. Routes that follow each other are added up
as a trip. **Close this route**, at the legs, takes one away.

**Add the way back**, at the legs, adds the flight in the other direction: the
same points and altitudes in reverse order, with the same aircraft, loads and
fuel, half an hour after the landing. Flight levels move by FL10, without a
look at airspace or ground. From then on it is a flight of its own.

<p>
<img src="images/web/phone-390.png" width="300"
alt="The planner on a phone: three routes compared, and the way back as the second
flight of a trip">
</p>

### The highest ground

The drawing has the ground as hills below the flight's line: at each place of
the way the highest within 5 NM of it, and `▲ 2,900 ft` at the highest of all,
on a phone only in the [large profile](#airspace). Wind turbines, masts and
other obstacles in Germany stand on them with a dotted edge, with `Λ 3,100 ft`
where the highest is one. What is less than 1,000 ft below the leg is amber,
and red where it is as high as that or higher. The altitudes to pick from are
marked for the same.

At the **Legs**, `≥ 2,900` below an altitude is 1,000 ft above the highest
ground or obstacle of that leg, amber where you plan to be lower.

**It is a hint, not a check**, and `≥` is no minimum safe altitude. Look at
the chart:

- **Obstacles** are only those the German air navigation service, DFS, lists:
  few lower than 100 m, hardly any cables, and none outside Germany.
- **A sharp summit** can be a few hundred feet higher than the data has it.
- **Flight levels** are taken as altitudes as long as there is no forecast.
  With one they are where the lowest QNH on the way has them, e.g. FL65 at
  5,850 ft with 990 hPa, in the drawing and beside the ground and the
  airspace. The large profile says so at the line.
- **In cold air** you are lower than the altimeter says, also at an altitude.
  The page doesn't count that.
- **1,000 ft** is only where the page draws its line. In the mountains, in
  wind and by the rules you may need more.

### Airspace

<p>
<img src="images/web/profile-1440.png" width="720"
alt="The profile opened large: the flight from the side over hills, through a
made-up class D airspace and below one of class C">
</p>

The drawing has the airspace on the way as boxes, from their lower to their
upper limits. Amber is what a VFR flight needs a clearance for, red what it
has to stay out of. A phone has only these, the large profile all. The
altitudes to pick from have the letter of the strictest: **P**, **R**, **A**,
**B**, **C**, **CTR** or **D**, but not of the control zone you start or land
in. A flight by IFR gets none.

The arrows in the corner open the profile as large as the screen, with the
names and limits and the wind. There the high ground has its names, too: `▲`
the mountains near the way, and `)(` the passes it leads over, each at its own
height. The closer you look, the more of them. Drag it, or look closer with two
fingers, the wheel or **+**.

**It is a hint, not a check**: an altitude without a letter may not be free.
Look at the chart and the [NOTAMs](#notams).

- **When an airspace is active** is told of restricted, danger and reserved
  areas alone, with [EasyVFR Live](#active-areas). What is reserved at times is
  dashed.
- **The data is openAIP's**, made by its community, and up to two weeks old.
  Where it has none the page says `Not checked: airspace`. What is in it is in
  [the exact rules](rules.md#the-web-planner).

### The map

<p>
<img src="images/web/map-1440.png" width="720"
alt="The map: the route picked in blue, two others in grey, before the chart is there">
</p>

Above the legs is a small map, north up. The route picked is blue, the
flight's other routes are grey: tap one to pick it. Tap the map to open it as
large as the screen. **Change** there [changes the route](#change-the-route)
on it.

Below your routes is the aeronautical chart of
[open flightmaps](https://www.openflightmaps.org/), with airspace,
frequencies, reporting points and towns. It covers much of Europe and a few
regions elsewhere; where there is none, the map has the ground, the sea and
the airfields. **Its data isn't for navigating**, and isn't what the planner
goes by for the [airspace](#airspace) in the drawing.

**Rain**, on the large map, lays the rain radar of the
[Deutscher Wetterdienst](https://www.dwd.de) over it, from an hour ago to two
hours ahead, which is a forecast: drag the time below the map, or play it. It is
there for a flight that leaves within 2 hours or is on its way, in Germany and
just beyond its borders. **It is the real weather**, not the simulator's.

**GAFOR**, on the large map, shows how well one can fly by sight, for two days
ahead in steps of two hours: the 68 areas of Germany, and the routes of Austria
and Switzerland. Drag the time below the map; it begins with that of your
departure. Tap an area or a route for its clouds, visibility and weather, and
the classes below the map for their limits.

It has the official areas, routes, reference altitudes and limits, but **it isn't
the official GAFOR**: SkyDemonConnect calculates it from the weather model
ICON-D2 of the [Deutscher Wetterdienst](https://www.dwd.de), every three hours,
without a forecaster, see [the exact rules](rules.md#the-web-planner). Get the
official one from the DWD, [Austro Control](https://www.austrocontrol.at) or
[skybriefing](https://www.skybriefing.com) before a real flight. It is the real
weather, too.

Both are on as you open the large map, the GAFOR for a flight by sight that
leaves within its two days. Tap **Rain** or **GAFOR** there to switch it off:
it stays off, also for your next flights, until you tap it again.

### Cost

A flight costs what your aircraft has as its hourly cost in SkyDemon, for the
flight time shown, without taxi or block time. Where that is without fuel,
what the flight uses comes on top.

**Change**, on the card **Cost** or under **Aircraft**, takes a rate of your
own, whether fuel is in it, and what a litre or a US gallon costs. An aircraft
without a rate shows no cost. SkyDemon's files name no currency, so pick
yours: it is only a sign, and nothing is converted. Your rates stay in this
browser.

## Fuel and reserves

On the card **Fuel** stands how far what is left at the landing is above or
below the minimum: the fuel the flight needs with its reserves, line by line,
as SkyDemon's "Minimum Fuel".

| The page says                            | What it means                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| **short**                                | the fuel doesn't last to the destination, with how far it gets                             |
| **no reserve set**                       | your aircraft has neither a holding time nor a final reserve in SkyDemon: set them there   |
| **without alternate**                    | the alternate's place can't be read, so the way there isn't counted                        |
| **without climb**                        | the aircraft has no climb figures in SkyDemon, so the flight takes more than counted       |
| **without SID/STAR**                     | their way isn't counted, as the plan or the file doesn't have it                           |
| **with usual fuel**, **with full tanks** | the route has no fuel: [say what is in the tanks](#change-the-loading)                     |
| **without refuelling**                   | of a later flight of a trip: how it is with what the flight before leaves                  |
| **unclear**, or a ring                   | the page knows less of this choice than of the others, so don't take it for the better one |

An amber triangle also marks less than **the final reserve of EASA's rule**: 30
minutes for VFR by day, 45 at night and by IFR. It is one reserve more, beside
your aircraft's own.

The way to the alternate counts with its climb, which SkyDemon leaves out: so
with an alternate the page mostly wants more fuel than SkyDemon does. A
SimBrief plan has reserves of its own, so nothing is said of them for it.

### Alternates nearby

Where no alternate is planned, the card **Fuel** has up to three airfields
within 50 NM of the destination where your aircraft can land: which way and
how far each is, the fuel above the minimum with it as the alternate, e.g.
`+25.2 L`, and the runway left, dry and without a wind.

With a forecast each has a row for its weather, by the METAR and the TAF there
or of the nearest station: **an amber triangle** for one below
[your minima](#weather-minima) or with a thunderstorm, **a dot** for one with
nothing below them, **a ring** where nobody knows. Tap **METAR and TAF there**
for all of them.

Small marks tell of each what [the runway's card](#about-the-airfield) has: tap
them for all of it, or **AIP** for its page there.

They are ideas: airspace isn't checked, and whether you may land there only where
its opening hours are known. None counts in the flight's fuel: plan the one you
take in SkyDemon.

## Weight and balance

The card **Weight and balance** says whether the flight is within the limits
of the aircraft, from the takeoff to the landing, with what the weight is made
of and the envelope of the limits. What is over a limit stands first, with a
red mark.

- To check the arms against SkyDemon's, tap the envelope.
- The page also tells with how much fuel left the flight would get outside:
  think of it before you fly on to another airfield.
- **Not checked** are arms across the aircraft. All tanks are counted as used
  alike: where it matters which one you use first, the page says so.
- **Balance not checked** stands where SkyDemon lacks something for it, with
  what is missing.

It goes by the limits and the arms your aircraft has in SkyDemon, so it is as
right as they are. It is no replacement for the aircraft's own handbook.

### Change the loading

**Change**, on the cards **Fuel** and **Weight and balance**, opens the fuel
in the tanks and the weight on each seat and in each baggage area. The figures
follow as you type, and the flight changes once you tap **Apply**.

- **Minimum needed** fills in what the flight needs with its reserves, **Full
  tanks** all they hold, and **Up to max. weight** the most fuel these people
  and this baggage leave room for.
- An amount can have a unit of its own, e.g. `40 L` or `180 lb`.
- The main tanks are filled first, then the others, left as right. Fill them
  the same way in the simulator.
- What you save or send takes the loading along, and so does the way back.
  **As in SkyDemon** and **Back to the plan** undo it.
- A SimBrief plan has its people and fuel from SimBrief: change them there.
  Empty weight, limits and arms you change in SkyDemon.

## Takeoff and landing

The card **Runways** has, for the takeoff, the landing and the alternate, how
much runway the flight needs to or from 50 ft, and how much is **left** or
**too short**.

<p>
<img src="images/web/runways-1440.png" width="720"
alt="A takeoff with 130 m left and an amber triangle, a landing with more than 500 m
left, and under each a compass with the wind, the hours by the forecast with a
made-up storm, the METAR and the TAF">
</p>

- **Tight**, with an amber triangle, is a runway that is long enough, but has
  less left than is **advised**: a third more for a takeoff, 43 % more for a
  landing.
- With a forecast a small compass, north up, has the runway, the aircraft and
  the wind, all true. The figures count the wind, not the gusts. Before, they
  are without a wind and for 15 to 30 °C.
- **Tap the runway**, e.g. **Runway 29**, to take another one, the **best** in
  this wind marked, to enter one that isn't listed, to set its condition, from
  dry to snow, and to see how its figure comes about. Until you set the
  condition the figures are for a dry one, also where rain is forecast.
- **Your own figures**, there, takes the distances of your aircraft's
  handbook, for aircraft the page has none of, and in place of one it has.

The runways are OurAirports': check them in the AIP. What counts, and by which
handbooks: [Takeoff and landing distances](distances.md). It is a guide: your
handbook and the AIP decide.

### About the airfield

Below each runway stands what there is to know of its airfield. A tap on it
opens all of it.

<p>
<img src="images/web/airfield-390.png" width="300"
alt="What is known of an airfield on a phone, made up: open from 6 to 19, PPR at
other times, no Jet A-1, a circuit on the right of runway 26, and lights">
</p>

- **Open to 18:30Z** is for when your flight is there. **PPR from 18:30Z** or
  **Closed from 18:30Z**, with an amber triangle, is outside of its hours. An
  open ring beside **PPR** says that you have to ask before you come at any time.
- **Avgas**, or what else your aircraft burns, is struck through where the
  airfield has only others.
- A bent arrow is a circuit flown on the right of that runway. A parachute and a
  winch are there to look out for.
- **Lights?**, with an amber triangle, is for after sunset where no list has
  runway lights for the airfield.
- **AIP** opens its page of the German AIP, with the visual approach chart, in a
  new tab.

Hours and pages are there for Germany only, the other marks where openAIP has
them. Where less of a runway is declared than there is, that counts, and the
picture marks the rest. It all may be out of date: the AIP and the NOTAMs decide.

### METAR and TAF

For a flight in a forecast the **METAR** and the **TAF** stand below the
compass in plain words: the METAR where it takes off within 3 hours, the TAF
up to 30 hours ahead. An airfield without its own shows those of the nearest
airport within 30 NM. **A tap on them** opens the texts as sent.

**The worst counts.** Of the forecast, the TAF and the METAR each runway takes
the wind that is worst for it, and of the METAR also a higher temperature or a
lower pressure. Beside the compass stands whose wind it is, e.g. `TAF EDDF`.
While the TAF's wind turns around, both directions of a runway can have a
tailwind: its sheet says from what to what it changes. A station [too far off](rules.md#the-web-planner) or too much higher or lower is
shown, but `not counted`, and so is what is only for a time.

The time, the fuel and the altitudes go by the forecast alone. METARs and TAFs
here aren't for operational flight use: get your briefing where you always do.

### The hours at an airfield

With a forecast a strip below the compass has up to 24 hours at the airfield,
with a line at the time you are there: **low cloud**, the more of it the
stronger the grey, with stripes for **fog** and a flash for **thunderstorms**,
then **rain** and **gusts**, with the most of each at the end.

**It is no METAR**: a model knows no ceiling and misses much of the fog, so the
strip is never compared with your minima.

### Where the models disagree

The figures go by one model, the finest there is. Where the others have a
crosswind that differs by 5 kt or more, the range of all stands beside it, e.g.
`8 to 17 across by model`. A ring tells of a model whose crosswind is over your
limit, or that favours another runway that is long enough. Once a METAR counts
at the airfield there is neither.

### Weather minima

Where the ceiling or the visibility at an airfield is below your minima as you
are there, an amber triangle says so, e.g. `ceiling 900 ft, below your
1,500 ft`. A thunderstorm is always marked.

Type them in under **Your own figures** of a runway, as **Lowest ceiling** and
**Least visibility**: they are for all your aircraft. Without your own, a VFR
flight has 1,500 ft and 5 km, what a control zone takes, and one by IFR has
none.

**It never says that you can go**: the station may be some miles away, and the
simulator may have other weather.

### Weather on the way

With a forecast, for the next 3 hours of a flight, [the map](#the-map) has the
METARs of airports near your route: **an amber triangle** for one below
[your minima](#weather-minima) or with a thunderstorm, **a dot** for one with
nothing below them, **a ring** for one that doesn't say. Tap the line below
the map for all of them.

<p>
<img src="images/web/on-way-390.png" width="300"
alt="The map with a made-up amber triangle at EDXW, a dot at EDRK, and below it: EDXW
on the way, ceiling 900 ft">
</p>

**It is a hint, not a check**: between two airports it may be worse, and a
ceiling is above the ground there, not above you.

### Crosswind limit

**Most crosswind**, under **Your own figures** of a runway, is your own limit,
or the one demonstrated in the handbook: where the crosswind or its gusts are
over it, an amber triangle and e.g. `over your 15 kt` say so. Without a limit
nothing is marked.

## NOTAMs

**Get NOTAMs**, below the runways, lists the real NOTAMs of the flight, from
[NOTAMbriefing.com](https://notambriefing.com) by EasyVFR: you sign in there
with a free EasyVFR account and come back to your flight. From then on each
flight you open gets its own **by itself**, until you **sign out** below them.

<p>
<img src="images/web/notams-390.png" width="300"
alt="Made-up NOTAMs of a flight: an active danger area, a closed runway at EDKB, a
restricted area on the way, and two above it or for IFR only">
</p>

- Tap a line to read its NOTAMs. Of many on the way those to look at first
  stand, and the rest is sorted by what it is about, e.g. **Obstacles**.
- An **amber triangle** is a NOTAM to look at first: an airfield or runway that
  is or may be closed, no fuel, or an active restricted or danger area. With an
  **open ring** it doesn't hold while you are there. A NOTAM without either may
  matter as much.
- The **areas** of those about airspace are on the map and in the drawing. A
  dashed circle is only about where one is. Tap an area on the large map to
  read its NOTAM.
- A free account has **today's** NOTAMs alone, as UTC has it: for another day the
  page shows these and says so.

**The simulator doesn't know them**: a runway closed there is open in MSFS. And
it is no official briefing: for a real flight get yours where you always do.

### Active areas

With **EasyVFR Live**, its paid or trial licence, **Restricted and danger
areas** there has those your route goes through, each with when it is active,
e.g. `active 13:00 to 16:00Z`, by the day's airspace use plan, NOTAMs and
published hours:

- An **amber triangle** is one you are in while it is or may be active.
- An **open ring** is one that isn't active as you pass, or not at your
  altitude.

The drawing goes by it, too: a restricted area that isn't active as you pass is
dashed and gives no altitude its **R**. An active danger area (**Q**) or reserved
area (**TRA**) is amber, as one to ask for. One that EasyVFR can't say for sure
counts as active.

The airspace use plan of a day comes the day before and changes: tap **Get them
again** before you go, and ask the flight information service on the way.

## Take it along

- **Plan in SimBrief** opens SimBrief's page with the route, the altitude and
  the aircraft you picked, as
  [the app does](simbrief.md#planning-in-simbrief). Nothing is planned until
  you generate it there.
- **Save for SkyDemon** saves the route with what you picked as a new file:
  your own stays as it is. On a PC or an Android tablet or phone, open it from
  Downloads in SkyDemon. On an iPhone or iPad, the share sheet opens: choose
  [your shortcut to SkyDemon](#open-in-skydemon) there.
- **To the sim**, on a PC in Chrome or Edge, puts the route
  [into SkyDemon's own folder](#to-the-sim), where SkyDemonConnect finds it.
- **Send or file** has the [link](#send-it-as-a-link), the
  [flight plan](#file-it) and the
  [route for Navigraph Charts](#in-navigraph-charts).

On a phone the first two are called **To SimBrief** and **Save file**.

### To the sim

With [SkyDemonConnect](../README.md) running on the same PC, **To the sim** has
the flight as you picked it in the EFB app and the avionics, as
[any route saved in SkyDemon](routes.md): it is the newest one then.

1. Click **To the sim**, and pick SkyDemon's folder `Routes`, in `Documents`,
   `SkyDemon`. This is asked once.
2. Allow the browser to save there. It may ask again on another day: **Allow on
   every visit** ends that.

Your own routes stay as they are: a changed one gets a name of its own, as with
**Save for SkyDemon**, whose place it takes. SkyDemon itself shows it once you
open it there.

From then on the start page lists the five newest routes of that folder: click
one to open it. **List SkyDemon's Routes folder** on the start page does the
same without a flight, and **Forget** ends it.

Firefox and Safari have no such way into a folder: there, and on a tablet or
phone, **Save for SkyDemon** it is.

The other way round, **Open in the planner…** in SkyDemonConnect's
[tray menu](reference.md#tray-menu) opens the route in use here.

### Open in SkyDemon

On an iPhone or iPad, the share sheet of a web page doesn't list SkyDemon. A
shortcut of your own puts it there, which takes this once:

1. In the app Shortcuts, tap **+** and name the new shortcut, e.g.
   `Open in SkyDemon`. In its details, **ⓘ**, turn on **Show in Share Sheet**.
2. In **Receive**, at its top, pick **Files** alone.
3. Add the action **Open File**, not **Open App**: its file is the **Shortcut
   Input**, its app **SkyDemon**.

From then on: **Save file** here, then your shortcut.

### Send it as a link

**Send as a link**, or **Copy the link**, makes a link that holds the flight
as you picked it, of a trip all flights: open it on your PC, or give it to
another pilot. Nothing of it is kept there
[until they tap **Keep**](#from-the-share-sheet). An iPhone or iPad opens such
a link from iOS or iPadOS 16.4 on.

**Whoever has the link sees who is aboard:** the names and the weights in the
route, and the aircraft's registration. The page lists them above the button.
To send a flight without them, change them first, [here](#change-the-loading)
or in SkyDemon. Nothing is uploaded, so a link can't be taken back either. It
is long, some 2,000 characters for the example: an app that cuts it breaks it.

**Copy the route link**, or **Send the route**, makes a short one of the route
and its altitudes alone: no people, no aircraft, no alternate. On a PC it is
there as a QR code, too, for your phone's camera. It puts the route in the
[field for a typed one](#type-or-paste-a-route), so whoever opens it flies it in
an aircraft of their own, or in a [ready-made one](#without-skydemon).

### File it

- **File on VATSIM** opens VATSIM's form, filled in with the flight as you
  picked it. Log in there, check it, and press File. What it has is in
  [Filing on VATSIM](flight-plans.md#filing-on-vatsim).
- **Copy the ICAO flight plan** copies the same as an ICAO message, for
  [IVAO and other networks](flight-plans.md#filing-on-ivao-and-other-networks).
  Type in the endurance and the people aboard there.

Both need the aircraft's registration, for the callsign. A route that SkyDemon
has as VFR and IFR is written as IFR, and the page says so.

### In Navigraph Charts

**Open in Navigraph Charts** makes a flight of the route there, VFR or IFR, with
its altitude and its first alternate: on a phone or tablet in Charts' app, on a
PC in the browser. You have to be signed in to Charts.

Airfields, radio aids and fixes go by their codes, the other points as
positions without a name: tap one in Charts to keep it as a user waypoint.

## Aircraft

**Aircraft** shows what your aircraft does at one altitude, by its values in
SkyDemon: a line for each power, with the true airspeed, the burn, what 100 NM
take and what full tanks last for, then the climb, the descent, the ceiling
and the best glide. Below stand its fuel and reserves, what an hour
[costs](#cost), its weights, and its balance limits.

**Compared with** puts one of two beside it:

- **Another of your aircraft**, with what it does more or less at each value.
- **SimBrief's plan**, first what differs, to copy SkyDemon's values over.

For an aircraft SkyDemon doesn't have yet, a SimBrief plan makes a starter
one, for the simulator, with a list of what you have to add. On a PC, put it
into SkyDemon's folder `Aircraft` and start SkyDemon again. A tablet gets it
from there: **Save to Cloud** in the aircraft library on the PC, then **Load
from Cloud** on the tablet.

**Back up**, at the foot, saves one file with your aircraft and
[what you entered](#what-stays-on-your-device), so with names and weights.
**Restore** reads it, here or on another device, and asks before it replaces
something. Your flights aren't in it.

<p>
<img src="images/web/aircraft-1440.png" width="720"
alt="The values of a Diamond DA40D in SkyDemon beside those of a SimBrief plan,
first the five that differ">
</p>

## What stays on your device

Your files are read in the browser and not uploaded. The page has no account of
its own, no cookies and no statistics. It keeps in this browser:

- your last five flights, each with its files whole, so with the names and
  weights of the people in them, or, in a SimBrief plan, your name and pilot
  ID, and with what you picked and the figures you saw last,
- the aircraft you opened, and the names and positions of waypoints in the
  files and SimBrief plans you opened,
- what you entered for your aircraft: distances, limits, minima, runways,
  rates and prices, and the power you picked last,
- your SimBrief user, while **Remember it on this device** is ticked, as it is
  at first; else only until you close the tab,
- whether each flight gets its forecast by itself,
- whether you switched off the rain or the GAFOR on the large map,
- your sign-in with EasyVFR, not its password, until you tap **Sign out of
  EasyVFR**; the NOTAMs themselves are never kept,
- which folder [SkyDemon's routes](#to-the-sim) are in, and which files the page
  wrote there,
- what is open, and the forecasts, METARs and TAFs you got for it, until you
  close the tab.

**Forget everything**, at the foot of the page **Aircraft**, deletes it all at
once, and **Forget** on the start page one flight. From the tab of a link the
page keeps something only once you tap [**Keep**](#from-the-share-sheet).

It also keeps itself, some 13 MB, to start without a connection, and the
ground, the airspace and the places your routes asked for, until you clear the
browser's data for the site. Safari clears all of this after a week without a
visit. SkyDemon still has your aircraft and routes, but not what you entered here:
[back it up](#aircraft). Once you enter something the page asks the browser to keep
its data, and Firefox passes that question on to you.

What it sends, and to whom:

- **Import latest SimBrief plan** sends SimBrief your SimBrief user.
- **Plan in SimBrief** opens SimBrief's page with the flight in its address:
  the route, its altitude and departure, the callsign, people, baggage and
  fuel, and the aircraft with its registration or, for one you saved in
  SimBrief, by its ID there, which holds your pilot ID.
- **File on VATSIM** opens VATSIM's form with the flight in its address: the
  route, its altitude, departure and times, and the aircraft with its
  registration, equipment and Mode S address, not who is aboard.
- **Open in Navigraph Charts** opens Charts with the route in its address,
  with its altitude and first alternate.
- **AIP** opens the airfield's page of DFS, which then sees which one it is.
- **Send as a link** and **Copy the link** send nothing themselves: the
  [link](#send-it-as-a-link) goes where you send it, with who is aboard, that
  of the route alone without.
- **The forecast** is [Open-Meteo](https://open-meteo.com)'s. It gets your
  airfields and alternates, to a tenth of a degree (up to 4 NM off), so **it
  can tell which airfields they are**, and places near your routes, to half a
  degree (up to 20 NM off), the altitudes and the hours. Not your file, your
  other points or your aircraft. It may keep such requests in its logs for 90
  days.
- **Find destinations** asks Open-Meteo in the same way: for where you leave
  from, the airfields in reach and places on the ways there, and the hours.
- **The METARs and TAFs**, with a forecast, are
  [metars.eu](https://metars.eu/)'s. It gets the **codes of your airfields and
  alternates**, of airports near them and near the
  [alternates nearby](#alternates-nearby) and, within 3 hours of the flight,
  **of airports near your route**, 20 at most, so it can tell about where the
  flight goes. It says that it keeps such requests in its logs, with the browser
  and the time.
- **The chart** comes from the server of
  [open flightmaps](https://www.openflightmaps.org/)
  (`nwy-tiles-api.prod.newaydata.com`), for each flight you open, without a
  tap. It sees **which part of the chart you look at, so about where the flight
  goes**.
- **Rain** loads the radar's pictures from the Deutscher Wetterdienst
  (`maps.dwd.de`) as you open the large map, until you switch it off there. It
  sees **which area the map has, so about where the flight goes**.
- **GAFOR** loads one file from GitHub (`raw.githubusercontent.com`) as you open
  the large map, until you switch it off there. It is the same for everyone, and
  tells nothing of your flight.
- **Get NOTAMs** sends EasyVFR (`dynam.easyvfr.stream`) the points of the route
  and the alternate, to some 10 m, and the day, not your file, your altitude or
  your aircraft. Once you are signed in, the page sends them **without a tap**
  for each flight you open, until you sign out. EasyVFR knows **who you are**,
  by your account. You sign in on its own page, `auth.easyvfr.app`.

Each of them sees your IP address, as every website does, and so does GitHub,
which serves the page. Of a flight GitHub can tell the part of the world, 20°
by 20°, as the page loads the [ground](#the-highest-ground) there. What a link
brings stands behind its `#`, which a browser sends to nobody.

The forecast is first asked for as you tap **Add forecast**. After that the
page asks Open-Meteo and metars.eu [by itself, too](rules.md#the-web-planner),
for the flight you look at and the others of its trip. Turn off **Always add
the forecast**, or tap **Forget everything**, and it waits for your tap again.
See also the [privacy policy](../README.md#privacy-policy).

## How the figures are made

They are for comparing, not for flying: SkyDemon's own figures decide. The
exact rules are in [The web planner](rules.md#the-web-planner).

- **Time and fuel** are your SkyDemon aircraft's, or
  [a ready-made one's](#without-skydemon), by its rates, speeds and burns, from the takeoff to 1,000 ft above the destination, without the
  circuit. At first no wind is counted, so compare the times with each other
  rather than with SkyDemon's.
- **The wind** on the way is that of the American GFS model. At an airfield
  the finest model there counts, and the page names it. SkyDemon, SimBrief and
  MSFS have winds of their own.
- **Airspace is only a hint**, see [Airspace](#airspace) and
  [NOTAMs](#notams). That an altitude is in the list doesn't say it is allowed
  or safe.

Whose data it is stands at the foot of a flight, under **Sources**, with the
licences, which [NOTICE.md](../NOTICE.md#third-party-files) has, too.
