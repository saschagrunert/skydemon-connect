# The planner in the browser

**[saschagrunert.de/skydemon-connect](https://saschagrunert.de/skydemon-connect/)**
compares your SkyDemon routes: what another altitude, power, route or
aircraft takes in time, fuel and money. It runs in the browser of a PC, a
tablet or a phone, needs neither SkyDemonConnect nor MSFS, and there is
nothing to install. Without a file at hand, **Try it with an example**
shows what it does.

You need a connection the first time you open it. From then on it also starts
without one, in the same browser: only SimBrief, the forecast and the weather
need one each time. It takes a browser of 2024 or newer; on an iPhone or iPad,
iOS 16 or iPadOS 16 is enough. Where something doesn't work,
[report it](https://github.com/saschagrunert/skydemon-connect/issues/new?template=planner.yml).

<p>
<img src="images/web/compare-1440.png" width="720"
alt="The planner on a PC, 1440 px wide: the route EDKB-EDFE at 6,500 ft in
place of 4,500 ft, with its time and cost, the fuel left at landing, how
much of it is above the minimum, and the takeoff weight; the flight drawn
over time with its climb, cruise and descent, the hills below it, and a row for each
altitude from 2,500 to 7,500 ft with its time, its fuel, its cost and how
much more or less that is; on the right the buttons Plan in SimBrief and
Save for SkyDemon, and the card Weight and balance: what the takeoff weight
is made of, and the takeoff, the landing and no fuel in the aircraft's
envelope, each with its weight">
</p>

- [Your first comparison](#your-first-comparison)
- [Open a route](#open-a-route), [names of waypoints](#names-of-waypoints),
  [from the share sheet](#from-the-share-sheet),
  [a quick flight](#a-quick-flight)
- [Compare](#compare): [forecast](#forecast), [night](#night),
  [what changed](#what-changed),
  [trips and the way back](#trips-and-the-way-back),
  [the highest ground](#the-highest-ground), [the map](#the-map), [cost](#cost)
- [Fuel and reserves](#fuel-and-reserves)
- [Weight and balance](#weight-and-balance):
  [change the loading](#change-the-loading)
- [Takeoff and landing](#takeoff-and-landing):
  [METAR and TAF](#metar-and-taf), [weather minima](#weather-minima),
  [crosswind limit](#crosswind-limit)
- [Take it along](#take-it-along): [open in SkyDemon](#open-in-skydemon),
  [send it as a link](#send-it-as-a-link), [file it](#file-it)
- [Aircraft](#aircraft)
- [What stays on your device](#what-stays-on-your-device)
- [How the figures are made](#how-the-figures-are-made)

## Your first comparison

1. In SkyDemon, save a route. On a tablet or phone, choose **Route**,
   **Share**, and save the file.
2. Open [the planner](https://saschagrunert.de/skydemon-connect/), tap **Open
   SkyDemon files** and pick the route. While the planner still loads,
   the page says how much of it came.
3. Tap another **Altitude** or **Power** above the drawing: each row says how
   much time, fuel and money it takes more or less.
4. Tap **Add forecast** to count the wind.
5. Tap **Save for SkyDemon** and open the file in SkyDemon, to fly it that way.
   An iPhone or iPad needs [a shortcut](#open-in-skydemon) for that, once.

## Open a route

- **Open SkyDemon files** takes routes and aircraft, `.flightplan` and
  `.aircraft` files, one or several, and the `.gpx` of a route for the
  [names of its waypoints](#names-of-waypoints).
  - On a PC they are in the folder `SkyDemon` in Documents. You can also
    drop them on the page.
  - On a tablet or phone, choose **Route**, **Share** in SkyDemon, or
    **Send by Email** on Android, save the file, and open it here. An
    aircraft shared by itself, as an `.aircraft` file, opens as well. An
    iPhone or iPad can do it [in one tap](#from-the-share-sheet).
  - To change the route, do so in SkyDemon and open the file here again.
    Under the same name it takes the place of the one before, and what you
    picked stays. **Keep both** brings the older one back, to compare them.
    Fuel, people and baggage you can [change here](#change-the-loading).
- **Import latest SimBrief plan** asks SimBrief for the plan you
  generated last, by your username or pilot ID. If that fails, the page
  has a link to the plan, to save it and open it as a file.

Your last five flights then stay on the start page, **Flights** on a tablet
or phone, also after you closed the tab: one tap opens one as you left it,
with the aircraft and all else you picked. What was open together, a trip or
several routes to compare, is one of them. The day is that of the file, when SkyDemon saved it or
SimBrief made the plan, and stands above the route, too, unless it is
today: what you changed in SkyDemon since isn't in it, so open the file
again. Then it takes the place of the one before here, too.
**Forget** deletes one from this device, not from SkyDemon.

<p align="center">
<img src="images/web/flights-1440.png" width="800"
alt="The start page with the last flights: there and back in a Diamond
DA40D, two routes of the same flight, and a SimBrief plan, each with its
aircraft, its day and Forget, and beside them the ways to open more">
</p>

A SimBrief plan is for the simulator only, as SimBrief itself is. The
page says so with the plan and with every file made of it. SimBrief's own
time and fuel stand above the drawing: they have its wind and its aircraft
in them, the page's have yours, e.g.
`SimBrief plans 176 NM, 1 h 20 min and 11.2 gal, with its wind`.

The page counts the way of the plan's SID and STAR, too: in the distance, the
time, the fuel, the wind and the cost. Their points stand under **Legs** on a
dashed line, below the name and the runway, e.g.
`SID LAVAA5 to BBBBB, runway 10R`, and as small rings in the drawing. The file
for SkyDemon and all others leave these points out, as
[you load both in the avionics](simbrief.md#the-sid-and-the-star). So SkyDemon
counts a shorter way: a note says by how much.

Where SimBrief changes the altitude on the way, so does the route. The
table **Legs** has for each point the altitude of the leg to it, the length
of that leg, and **Over**: how long after the takeoff you are over the point,
e.g. `+17 min`, as in the [pilot log](efb.md#the-pilot-log) of the EFB app.
An altitude is grey where the leg before has the same. The departure, which
no leg leads to, has its elevation there, in grey too, and the destination
its own below the last altitude, each where it is known. With a small slope
before the altitude the climb or descent to it begins at the start of that
leg. Without, it is done by then, if the leg before is long enough.

For time, fuel and weight the page needs your aircraft. A route shared
from a tablet brings it along. One saved on the PC often only names it,
and a SimBrief plan never has it: open its file once, from SkyDemon's
folder `Aircraft` on a PC or shared from a tablet or phone, and the page
keeps it. Until then you can count the flight with another aircraft the
page has.

### Names of waypoints

A `.flightplan` has the route with its aircraft, but of its waypoints only
the positions: the page numbers those it has no name for. To see their
names, which is optional:

1. In SkyDemon, export the route as `.flightplan`.
2. Export the same route as GPX, too. SkyDemon exports only the route that
   is selected: with several routes in the file, select each one and export
   it.
3. Open the files here, together or one after the other, the `.gpx` also
   with **Open the .gpx** below the legs.

The `.gpx` only adds the names: it is no route to open by itself. The page
keeps them for later routes over the same waypoints. The route's `.fpl` or
`.gfp` does as well, but without the names of VFR reporting points,
airfields without a code, towns and your own waypoints; SkyDemon's `.gpx`
of your user waypoints names these alone. A plan imported from SimBrief
brings its names itself, and later routes have them, too. Another program's
GPX names only what has no name otherwise.

### From the share sheet

On an iPhone or iPad, SkyDemon's **Share** can open the route here directly,
with the names of its waypoints. iOS lists no web page there, so the app
Shortcuts, which is Apple's own, hands it over. It takes iOS or iPadOS 16.4,
and this once:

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
   7. **Open URLs**, with the variable **URL** alone. With the address right in
      this action, iOS cuts some routes short.

From then on: **Route**, **Share** in SkyDemon, then your shortcut. It opens
the page in Safari, also where you have the page on the Home Screen: what
that one keeps is its own. The files are in the address behind the `#`, which
a browser doesn't send, and the page takes them out of it as it opens them.
Safari's history may still have that address.

Anybody can make such a link. So **the page keeps nothing of a link's tab
until you tap Keep** at its top: neither the flight, its aircraft and the
names of its waypoints, nor what you pick or enter there. All of it stays as
long as the tab is open, also when the page loads anew. **Keep** keeps it all,
as you see it in the tab, and the page says before if that replaces something
you have. A route you had before opens with what you picked for it then, and
with the other flights of its trip. Where something is open in the tab already,
the page asks before it opens a link in its place, and in the tab of a link
also before it opens one of your last flights.

### A quick flight

To see about how long a flight takes and what it costs before you plan it,
type the codes of its two airfields on the start page, e.g. `EDKB` and
`EDFE`, and tap **Quick flight**. It is there once the page has an aircraft
of yours, from a file you opened before. With several, pick one below the
fields; at first it is that of the flight you used last.

It opens as any flight, with the aircraft's usual fuel and loads in SkyDemon
and the power you picked last for it, and stays among your last flights as
`direct line`.

**It is the straight line between the two, and nobody looked at its
airspace**: the real way is longer where it leads around some. The page says
so with the flight, also to whoever gets it [as a link](#send-it-as-a-link).

Its altitude is the lowest VFR cruising level of the direction (odd thousands
and 500 ft to the east, even ones to the west) that is 1,000 ft above the
highest ground within 5 NM and 2,000 ft above the airfields, as far as the
aircraft's ceiling allows. The direction is the true track: nearly north or
south, the magnetic track may ask for the other level. Pick another under
**Altitude**, and plan the route itself in SkyDemon.

## Compare

Pick **Altitude**, **Power**, **Route** or **Aircraft** above the
drawing: each row is the flight with that choice, with its time, its fuel,
its [cost](#cost) and how they differ from the plan. Tap a row to take it.
The legs, the fuel and the weight follow. A route of several altitudes
keeps its steps: **Altitude** moves all of them together, **+1,000 ft** is
every leg 1,000 ft higher, and **Steps** is as planned. Below each stand
the lowest and the highest altitude. A flight planned at a flight level
moves by 2,000 ft. A choice is left out where a leg would be above the
aircraft's ceiling or, moved down, less than 1,000 ft above the higher
airfield. Another aircraft flies with its own usual fuel, and the page says
how much that is. A power the route names and its aircraft doesn't have is
taken as the one of the same percentage, else as the aircraft's usual one,
and then the page says so.

Below the flight's line stand the hills on its way, and a choice that is low
above them has a mark, see [the highest ground](#the-highest-ground). Behind it
the sky is blue at [night](#night), and with a forecast has its
[clouds](#clouds-and-0-c).

Where there is no room for rows, as on a phone, each choice is a key. Beside
the plan's own time and fuel the others have only how much more or less they
take, green where that is less. **least fuel** and **quickest** mark the best
of them, where nothing is wrong with it and it isn't low above the ground.

Below the route's name stand the takeoff and the landing in UTC, each behind
its sign, an arrow up from the ground or down to it: the landing is later by
the time shown, so it moves with what you pick and with the wind. Where the
line has no room for it, as with a large text on a phone, the landing is left
out. It isn't there for a SimBrief plan either, which has the time off the
blocks, not that of the takeoff. A route without a time has neither until you
add a forecast.

On paper, with your browser's **Print**, a flight mostly fits on one sheet,
with its date and when the forecast was got, e.g.
`20 Jun 2026, forecast got 13:42Z`.

**Slide along the drawing**, or move the mouse over it, to read the time,
the altitude, the fuel left and the distance to go at that spot. On a phone
the bar below it does the same, and says what the climb, cruise or descent
there burns, e.g. **Cruise 2.6 gal** in 9 min, at 15.1 gal/h.

A SimBrief plan names no power: it gets the one you last picked under
**Power** for that aircraft, and the page says so where SimBrief's figures
mean another; else the one closest to SimBrief's airspeed and burn. A pick
you take back doesn't count unless you saved it for SkyDemon. SkyDemon's
routes keep their power, and so does an open SimBrief plan until the page is
loaded again.

Four marks say how it is, by their shape as well as by their colour:

- **A green tick** is on what is within its limits, as far as the page knows
  it.
- **A red cross in a ring** is on what is wrong: fuel that doesn't last or is
  [below the minimum](#fuel-and-reserves), a weight over the maximum, a
  balance outside of its limits, a runway that is too short, and an altitude
  no higher than the ground near the way.
- **An amber triangle** is on what to look at: fuel for less than 30 minutes
  after the landing, a balance that depends on the tanks, a runway that is
  tight, a tailwind of 5 kt or more there, too much crosswind, and an altitude
  less than 1,000 ft above the ground near the way.
- **A ring** is on what the page doesn't know, or has taken for granted.

On a tablet or phone four tiles below the three numbers have these marks for
the **Fuel**, the **Balance** and the **Runways**, each with what is to spare,
and the **Weather** at the airfields. A tap on one opens its card or its part
further down, which has the rest. The cards are short there: a tap on a
card's name opens it, and one on **Not checked** what the figures leave out.

### Forecast

**Add forecast** counts the flight in what is forecast for its
departure: the wind, and at the airfields the gusts, the temperature, the
pressure and the rain, see [the runways](#takeoff-and-landing). The line
beside it says what that is, e.g. "20 kt tailwind, takeoff at 15 °C, QNH
1018". A headwind costs time and fuel, a tailwind saves both, and
another altitude may have another wind. Each row then says how much of
it is with the flight or against it, on average in level flight, and the
drawing has arrows, to the left for a headwind. The line below the points
has the wind of each leg at its altitude, as far as there is room, e.g.
`270°/25`, 25 kt from 270° true. Its arrow is turned as the wind blows onto
the flight, which goes to the right: one that points up is from the right.
At both ends stands the wind at the ground, e.g. `280°/12 G20`, with gusts
of 20 kt. A tap on **Forecast** names the weather models behind it, and
takes another departure, the newest forecast, or goes back to still air. The
forecasts reach a week ahead. The flights of a trip get their wind together:
where it is too strong for one, the trip has no total, and says which flight
that is.

From the first forecast you added on, each flight you open on that
device gets its own by itself, also after another route or departure,
and a newer one when you come back to the page after 6 hours or more,
but not in the 6 hours after its departure: a flight on its way keeps
the one it is flown by. The figures are in still air until it is here,
and paler so long. To turn that off, tap **Forecast** and then **Always
add the forecast**, or **Turn off** at the foot of the **Aircraft**
page: it stays off until you turn it on again, in either place. A flight
you put back to still air gets none by itself, nor does the example. Where
none comes, the figures stay as they are, and the line says why, or how
old the last one is, with **Try again**: the page doesn't go on asking.

<p>
<img src="images/web/wind-1440.png" width="720"
alt="The planner with the forecast: arrows beside the flight's line show
the tailwind at each altitude, more of it higher up, grey bands the clouds and a
dotted line where it is 0 °C, and each row says how many knots the wind is, with
its time and fuel">
</p>

### Night

A VFR flight that takes off or lands between sunset and sunrise says so
beside a ring, also below the time in **Forecast**, e.g.
`Lands 14 min after sunset at EDFE (19:38Z)`. Where some of the flight is at
night, it adds that this needs a flight plan in Europe. By the rules it does
if you leave the vicinity of the airfield, and night is from the end of the
evening's civil twilight, in Germany 30 to 60 minutes after sunset, to the
beginning of the morning's.

In the drawing of any flight with a time the sky is blue from sunset to
sunrise, darker at night, with a line at each of the two, e.g.
`Sunset 19:43Z`: where you are by then, not at an airfield.

### Clouds and 0 °C

With a forecast the drawing has, on the way as you get there:

- **Grey bands** where more than about half of the sky has clouds.
- **A dotted line** at `0 °C`: above it clouds and rain can put ice on the
  aircraft.
- **A small cloud** at each airfield whose METAR or TAF that
  [counts](#metar-and-taf) has a ceiling, its base at the lowest of them.
  One higher than the drawing isn't shown.

**It is a hint, not a check.** The bands are those of one model, GFS, by its
humidity every 700 ft low down and in larger steps higher up, and for places half
a degree apart: a low ceiling, or a shower, may well be missing. A sky without
any isn't one without clouds, and for a trip over too many such places the page
doesn't ask for them.

### What changed

Where you open a file here again, or one of your last flights, or a newer
forecast comes, a line at the figures says what is different since, e.g.
`Since 09:10Z +4 min −2.5 L left`: the time and the fuel, what is loaded, the
altitude, the distance, the runways, and weather that is below
[your minima](#weather-minima) now or was before. Less than 2 minutes or 2 L
isn't said. While you try another altitude or power it is hidden, and **OK**
takes it away.

### Trips and the way back

To compare routes, open several between the same two airfields, the next one
with **Add a route or aircraft** beside the question. Routes that follow
each other are added up as a trip, one a file flies twice with both its
numbers, e.g. **1, 3**. The trip's totals, **Both:** for two flights, stand
above the drawing, on a phone below it. **Close this route**, at the legs,
takes one of several away.

**Add the way back**, at the legs, adds the flight in the other direction as
the next one of the trip: the points and altitudes of the route you see in
reverse order, in the same aircraft with the same people, baggage and fuel,
half an hour after the landing. Flight levels go up by FL10, as the other
direction has others, or down by FL10 where the aircraft doesn't get there or
a VFR flight would come above FL100. Altitudes in feet stay, but that of a
[direct line](#a-quick-flight) you didn't change: its way back gets the level
of its own direction, if the page knew the ground when it made the line. A
SID, a STAR and an alternate are left out. The page says what it did. From
then on it is a flight of its own: pick what you like, take it along, or close
it.

<p>
<img src="images/web/phone-390.png" width="300"
alt="The planner on a phone: three routes from EDKB to EDFE compared, via
SGB, via KOBLN and via GIESN, each with its distance, time, fuel and cost,
the flight drawn above the hills on its way, and the way back as the second flight of a trip">
</p>

### The highest ground

The drawing has the ground as hills below the flight's line: at each place of
the way the highest within 5 NM of it, and `▲ 2,900 ft` at the highest of
all. Nearer to the two airfields it is only what is nearer to you than they are.

What of it is less than 1,000 ft below the altitude of the leg is amber, and
red where it is as high as that or higher. Only then the page also says how low
you are, e.g. `400 ft below the highest ground within 5 NM.`, for a route of
several altitudes with the leg where that is the least. The altitudes to pick
from have a triangle or a cross in a ring for the same.

**It is a hint, not a check**: that nothing is marked doesn't make an altitude
safe, and obstacles stay among what is `Not checked`, as the terrain does as
long as the page has no ground. Look at the chart.

- **Masts, wind turbines and cables** mostly aren't in the data. It has the
  ground with its woods and larger buildings, as it was measured from 2010
  to 2015.
- **In the climb and the descent** the flight's own line is amber where it is
  less than 1,000 ft above the hills, and red where it is below them. Near the
  airfields you are always low: that begins 1,000 ft above them, and amber is only
  for what is higher than half of your height above the airfield. The words, the
  colours of the hills and the marks of the altitudes go by the altitudes of the
  legs alone, or by how high the flight gets where that is lower.
- **The hills are what is beside you, too**, not only what you fly over: one
  drawn above the line may be 5 NM to the side.
- **Flight levels** are taken as altitudes. With a QNH below 1013 you
  are lower than that, about 30 ft for each hPa, and in cold air lower still,
  also at an altitude.
- 1,000 ft is only where the page draws its line. In the mountains, in wind and
  by the rules you may need more.
- The figure is rather too high than too low. The world is cut into cells of 3 by
  about 2 NM in Central Europe. Each counts by its highest place, rounded up
  to 100 ft, as soon as a part of it is within 5 NM. A sharp summit alone can be
  higher than the data has it, by up to a few hundred feet.

The page loads the ground for the part of the world you fly in, about
46 KB for Central Europe, and keeps it to start without a connection. Where that
doesn't come, the drawing has no hills, and neither has a way longer than
12,000 NM: no two places are that far apart.

### The map

<p>
<img src="images/web/map-1440.png" width="720"
alt="The map: the route from EDKB to EDFE via SGB in blue, those via KOBLN and
via GIESN in grey, over the hills of the Westerwald and the Taunus, with a scale
of 50 NM, and the chart off">
</p>

Above the legs is a small map, north up. The route picked is blue, the flight's
other routes are grey: tap one to pick it. What the drawing reads out, or the leg
you point at, has a dot on it.

Around the routes are other airfields, those with weather reports with their code,
and each with its runways' directions. The greyer the ground, the higher it is
among what the map shows. Blue is the sea, or land below its level.

Without the chart it is for a first look, and made of what the page has: **no
airspace, no towns, no borders**, and coasts only as fine as the
[ground's cells](#the-highest-ground), so a small island may be missing, and
lakes are. On a flight across an ocean it may have no ground, as that would be
too much to load. It isn't printed.

Tap the map, or the arrows on it, to open it as large as the screen. There you
move it with a finger or the mouse, and look closer with two fingers, the wheel,
**+** and **−**, or the keys: the arrows, + and −.

**Chart**, on both, puts the aeronautical chart of
[open flightmaps](https://www.openflightmaps.org/) below your routes, with
airspace, frequencies, reporting points and towns. It is on from the start, and
once you turn it off it stays off on this device until you turn it on again.

- It covers [much of Europe](https://www.openflightmaps.org/), and a few regions
  elsewhere. Where it has nothing, or without a connection, you see the map as it
  is without it.
- The longer the flight, the smaller it is: its words need the large map, and
  you look closer there. On a phone the small map has it up to some 350 NM, for
  0.3 to 3 MB to load.
- It is to look at: **the planner still checks no airspace**, and open flightmaps
  says that its data isn't for navigating. **Report a mistake**, below the large
  map, is its own form for that.

### Cost

A flight costs what your aircraft has as its hourly cost in SkyDemon, for
the flight time shown: no taxi or block time is added. Where that is
without fuel, what the flight uses comes on top, with the taxi fuel, but
without reserves.

- **Change**, on the card **Cost** or under **Aircraft**, takes a rate of
  your own, whether fuel is in it, and else what a litre or a US gallon
  costs. The price counts for every aircraft with that kind of fuel.
  **Use SkyDemon's** goes back to its rate.
- SkyDemon's files name no currency, so the page starts with the one of
  your time zone, where it knows it. Another one is only another sign:
  nothing is converted.
- An aircraft without a rate shows no cost, also beside others that have
  one: enter a rate under **Aircraft**.

Your rates and prices stay in this browser. The files the page saves have
SkyDemon's.

## Fuel and reserves

Below what is left at the landing, or on the tile **Fuel**, stands how far
that is above or below the minimum: the fuel the flight needs with its
reserves. The card **Fuel** says what it covers, and has the lines of
SkyDemon's "Minimum Fuel", from the taxi fuel to the final reserve, but none
that is 0.

- Fuel that doesn't last to the destination is **short** first, with how
  far it gets. What the reserves lack stands below that.
- The reserves are those your aircraft has in SkyDemon. Where it has
  neither a holding time nor a final reserve there, the page says **no
  reserve set** instead of calling the fuel enough.
- The alternate is the first of the route in SkyDemon. It stands above the
  aircraft, with how far on from the destination it is and the time and
  fuel to it. The flight there counts with its climb, which SkyDemon
  leaves out: so with an alternate the page mostly wants more fuel than
  SkyDemon does. **without alternate** tells that its place can't be read,
  so the way there isn't counted.
- A later flight of a trip is counted with the fuel its own file has
  aboard, as if you refuel to that. The card says how it is **without
  refuelling**, with what the flight before leaves, and the trip's line
  names one or two flights that are below the minimum that way, and counts
  more of them. Where that fuel doesn't even last to the destination, the
  card says **short for the trip**.
- A SimBrief plan has reserves of its own, so nothing is said of them for
  it. Its alternate has SimBrief's own time and fuel, unless you pick
  another aircraft than the plan's.
- **without SID/STAR** tells that the way of these isn't counted: with a file
  made of a SimBrief plan for IFR, which lacks it, and with a plan that
  doesn't tell their points. Where it is only one of them, it reads
  **without SID** or **without STAR**.
- **without climb** tells that the aircraft has no climb figures in
  SkyDemon. Its flight, and the way to the alternate, take more fuel than the
  page counts.
- Where the route has no fuel, nobody has said what is aboard. The page
  counts with the aircraft's usual fuel, or, without that, with full tanks,
  and says so: **with usual fuel**, **with full tanks**, until you
  [say what is in them](#change-the-loading).
- Where the wind is too strong to reach the alternate, nothing is said of
  the reserves either.
- In **Compare** a red mark is on a choice below the minimum. A ring
  marks one the page knows less of than of the others, so that it isn't
  taken for the better one, e.g. a route **without alternate**. Where there
  is no room for that, it is **unclear**.

## Weight and balance

Below the takeoff weight, or on the tile **Balance**, stands whether the
flight is within the balance limits of the aircraft. The card **Weight and
balance** has what the weight is made of, up to the maximum, and the envelope
of the limits: in it are the takeoff, the landing and the aircraft without
fuel, each with its weight, and how far it is to the nearer limit, or how far
beyond it. What is over a limit stands first on the card, with a red mark.

- To check the arms against SkyDemon's, tap the envelope, point at it with
  the mouse or go to it with the Tab key: the three then show their arms
  instead of their weights.
- **Checked** are the forward and the aft limit and the weight, from the
  takeoff to the landing. Past that, the page tells with how much fuel left
  the flight would get outside: think of it before you fly on to another
  airfield.
- **Not checked** are arms across the aircraft.
- All tanks are counted as used alike. Where it matters which one you use
  first, the page says so.
- Where SkyDemon lacks something for it, as the limits or an arm, the page
  says **Balance not checked**, and what is missing.
- Limits that end below the aircraft's maximum weight count as well: the
  page then says at which weight they do.
- A later flight of a trip is weighed and balanced with the fuel of its own
  file, too. The card then says how it is **without refuelling**: it may be
  the heavier one that way, e.g. after a start with full tanks. The trip's
  line tells of the flights that are too heavy or outside of their limits as
  it does of those short of fuel: **check loading** is both weight and
  balance. Which tank the fuel left is in goes by what was used since the first
  flight.

It goes by the limits and the arms your aircraft has in SkyDemon, so it is
as right as they are. It is no replacement for the aircraft's own handbook.

### Change the loading

**Change**, on the cards **Fuel** and **Weight and balance**, opens the fuel
in the tanks and the weight on each seat and in each baggage area. The fuel
above the minimum, the takeoff weight and the balance follow as you type. The
flight itself changes once you tap **Apply**.

- **Minimum needed** fills in what the flight needs with its reserves, with
  the fuel in the tanks that can't be used, and **Full tanks** all they hold.
  **Up to max. weight** is there where full tanks are too heavy: the most fuel
  these people and this baggage leave room for.
- Too heavy, it says what helps: with how much fuel the flight fits, and how
  far that is above the minimum, or, where not even the minimum fits, how much
  people and baggage have to lose.
- The main tanks are filled first, then the others, the left one as the right
  one. Fill them the same way in the simulator.
- **Save for SkyDemon** writes what you entered into the new file, and **Plan
  in SimBrief**, a link you send and the way back take it along. **As in
  SkyDemon** and **Back to the plan** undo it.
- Another aircraft you pick gets the people and the baggage on its own seats,
  and its usual fuel.
- A SimBrief plan has its people and fuel from SimBrief: change them there.
  Empty weight, limits and arms are the aircraft's: change them in SkyDemon.

## Takeoff and landing

Below the legs stands, for the takeoff, the landing and the alternate, how
much runway the flight needs to or from 50 ft, and how much is **left** or
**too short**. A line above the drawing has what is left at each, e.g.
`290 m left at EDKB, 520 m at EDFE`, or which one is too short or tight, and
leads there; on a tablet or phone the tile **Runways** has the least of them. A
ring before it marks what isn't sure, as long as the wind or
the temperature isn't known, rain is forecast but the figures are for a dry
runway, or an airfield isn't checked. All runways are drawn to one scale, as
you fly them, from the left to the right. One of more than 2,000 m that is
also much longer than you need has a **break** before its far end. Arrows are
before a displaced threshold: you may take off from there, but not land
there.

<p>
<img src="images/web/runways-1440.png" width="720"
alt="Runway 29 of EDKB, 800 m long, with what the takeoff needs of it on the
ground and in the air, 130 m left and an amber triangle; below it the landing on
runway 26 of EDFE, from its displaced threshold on, with more than 500 m left;
under each a compass with the runway, the aircraft and the wind, its words,
and the METAR and the TAF of the airport beside the airfield">
</p>

- **Tight**, with an amber triangle, is a runway that is long enough, but has
  less left than is **advised**: a third more for a takeoff, 43 % more for a
  landing. The hatching ends where that does.
- With a forecast a small compass, north up, has the runway as it lies, the
  aircraft on it and the wind. Beside it stands e.g. **280° 12 kt**, gusts
  20, 12 kt headwind, 2 from the left, 3 in gusts, and by which weather model
  that is, e.g. ICON-D2. Directions are true, as in a METAR: a runway's
  number and what a tower says are magnetic. Gusts are told from 5 kt above
  the wind on. The figures count the wind, not the gusts. A tailwind
  has an amber triangle from 5 kt on; the figures count less of it, too.
- **Runway 29** opens the runways of the airfield, each with its headwind and
  its crosswind, and the **best** in this wind marked, to take another one, to
  set its condition, from dry to snow, and to see line by line how its
  figure comes about. Above the runways stands why the page took this one,
  where there is a reason. The forecast, the TAF or the METAR may say that rain
  or snow falls, but the runway's condition is yours to set: until then the
  figures are for a dry one, and the page says so.
- **Enter another one**, there, is for a runway that isn't listed or that
  is shorter than listed. It counts for each flight from or to there. A
  displaced threshold listed for its number still counts for the landing. One
  listed as snow or ice stays without a figure, until you pick another
  surface.
- A flight later in a trip may weigh more **without refuelling** than in its
  own file: then that counts, and the page says so.
- **Your own figures** takes the distances of your aircraft's handbook, for
  aircraft the page has none of, and in place of one it has. The page
  **Aircraft** has them, too, under **Takeoff and landing**.
- The runways are OurAirports', which lacks some values: a displaced
  threshold it lacks counts as none, see
  [what isn't counted](distances.md#what-isnt-counted), and a direction it
  lacks is worked out from the runway's number and the variation of others
  nearby. Check them in the AIP.
- Before **Add forecast** it counts without a wind, and shows what 15 to 30 °C
  need, e.g. **needs 530–590 m**: what is left is that of 30 °C, which is
  more than on most days. The forecast brings the temperature and the
  pressure, too, and then it is one figure.

What counts, and by which handbooks:
[Takeoff and landing distances](distances.md). It is a guide: your handbook
and the AIP decide.

### METAR and TAF

- Below the compass stand the **METAR** and the **TAF** in plain words, for
  a flight in a forecast: the METAR where it takes off within 3 hours, the
  TAF up to 30 hours ahead, as far as it reaches. An airfield without its own
  shows those of the nearest airport within 30 NM that has some, e.g.
  `Cologne Bonn (EDDK), 6 NM away`. Of the TAF only what applies as you are
  there is said, and what is only for a time by itself, e.g.
  `At times 250° 25 kt, gusts 40, 3 km, thunderstorm with rain`. Clouds are
  above the airport, not above sea level. `Not measured: weather, CB` is of an
  automatic station, which sees neither rain nor thunderclouds. A word the
  page doesn't know stands there as it was sent.
  - **A tap on them** opens the texts as sent. The parts of the TAF that apply
    then have a bar beside them.
  - Where the page is just at them as they come, it says
    **Show METAR and TAF**: they would move what you look at.
- **The worst counts.** Of the forecast, the TAF and the METAR each runway
  takes the wind that leaves it the least headwind or the most tailwind, and
  of the METAR also a higher temperature or a lower pressure. So no figure is
  better than by the forecast alone. Beside the compass stands whose wind it
  is, e.g. `TAF EDDF`, and below it
  `Worse than ICON-D2's 270° 12 kt` where it needs more. With a tailwind on
  every runway, as two of them are against each other, stands there e.g.
  `Opposite to the METAR's 110° 12 kt`.
  - A METAR counts within 90 minutes of the takeoff or landing. One of
    another airport, and its TAF, count where that is within 15 NM and 500 ft
    of the airfield's elevation; else they are shown, `not counted`.
  - What is only for a time isn't counted, but told where it needs more, e.g.
    `For a time it may need 740 m, by the TAF`. A wind from any side counts as
    none.
  - The time, the fuel, the altitudes and the drawing go by the forecast
    alone, but for the small [clouds](#clouds-and-0-c) at the airfields.

### Weather minima

Where the ceiling or the visibility at an airfield is below your minima, an
amber triangle says so there, e.g. `ceiling 900 ft, below your 1,500 ft`, and a
line above the drawing names the airfield; on a tablet or phone the tile
**Weather** has the triangle, too. Type them in under **Your own figures**
of a runway, as **Lowest ceiling** and **Least visibility**: they are for all
your aircraft. Without your own, a VFR flight has 1,500 ft and 5 km, what a
control zone takes, and one by IFR has none. A thunderstorm is always marked,
also one at a station that isn't counted.

- The METAR and the TAF that [count](#metar-and-taf) are compared, at the time
  you are there, and the lowest is told. What is only `for a time` says so.
- A ceiling is the lowest broken or overcast layer, or the vertical visibility.
  It is above the station: where your airfield lies higher, it is taken as that
  much lower. A report has to name only the clouds below 5,000 ft: with a
  minimum of yours above that, the ceiling is known only where a report names
  one, or a clear sky, and not by `CAVOK` or a few clouds below.
- **It never says that you can go**: the station may be some miles away, the
  simulator may have other weather, and none is marked on the way.

### Crosswind limit

**Most crosswind**, under **Your own figures** of a runway, is your own limit,
or the one demonstrated in the handbook: where the crosswind or its gusts are
over it, an amber triangle and e.g. `over your 15 kt` say so, and in the
runways to pick from each of those has it. Each of the forecast, the TAF and the
METAR that counts is compared, not only the wind of the figures, e.g. `METAR
EDDK: 14 kt from the right, 21 in gusts, over your 12 kt`. Of a wind that
varies, e.g. `250V330`, it is the most across between the two. What is only
for a time is told where the others are within it, e.g. `For a time crosswind
may be over your 12 kt, by the TAF`. The runway taken stays the same. Without
a limit nothing is marked.

## Take it along

- **Plan in SimBrief** opens SimBrief's page with the route, the altitude
  and the aircraft you picked, as
  [the app does](simbrief.md#planning-in-simbrief). Nothing is planned
  until you generate it there. SimBrief gets the changes of altitude, also
  as you moved them, where all are to flight levels and the first leg is at
  the route's own, or at the highest where no leg is at the route's own,
  else that one altitude for all of the route, and no departure in the past:
  where that isn't as you planned, the page says what SimBrief gets, of the
  altitude once you opened it. An airfield on the way goes by its position,
  and so does a radio aid, unless a [file or a plan](#names-of-waypoints)
  you opened names it: SimBrief refuses a route with a name it doesn't know.
- **Save for SkyDemon** saves the route with what you picked as a file, with
  the [loading](#change-the-loading) you entered. It is a new one: your own
  file stays as it is. On a PC, open it from Downloads in SkyDemon. On an
  iPhone or iPad, the share sheet opens: choose
  [your shortcut to SkyDemon](#open-in-skydemon) there. A browser that shares
  no files saves it instead: tap it in Downloads, then the share icon, and
  choose SkyDemon. On an Android tablet or phone, tap it in Downloads.
  SkyDemon doesn't have a way back you added, or a quick flight, until you
  save it and open it there.

Where a phone has both ways side by side, they are called **To SimBrief**
and **Save file**. Once you used one, its button has a tick and the time: a tap
does it again.

**Send or file**, on a PC below these, on a tablet or phone at the foot of the
page, has the [link](#send-it-as-a-link) and the [flight plan](#file-it).

### Open in SkyDemon

On an iPhone or iPad, the share sheet of a web page doesn't list SkyDemon.
A shortcut of your own puts it there, which takes this once:

1. In the app Shortcuts, tap **+** and name the new shortcut, e.g.
   `Open in SkyDemon`. In its details, **ⓘ**, turn on **Show in Share Sheet**.
2. In **Receive**, at its top, pick **Files** alone.
3. Add the action **Open File**, not **Open App**: its file is the **Shortcut
   Input**, its app **SkyDemon**.

From then on: **Save file** here, then your shortcut.

### Send it as a link

**Send as a link**, or **Copy the link**, makes a link that holds the flight
as you picked it: open it on your PC, or give it to another pilot. It opens
in the planner of whoever has it, with the names of the waypoints and with the
aircraft, where you have that open or kept. Nothing of it is kept there
[until they tap **Keep**](#from-the-share-sheet). The forecast isn't in it:
that is got anew there. Nor are the aircraft's checklists, which can be most of
a file: who has the aircraft open or kept has them again. An iPhone or iPad
opens such a link from iOS or iPadOS 16.4 on.

**Whoever has the link sees who is aboard:** the names and the weights in the
route, and the aircraft's registration. The page lists them above the button.
To send a flight without them, change them first, [here](#change-the-loading)
or in SkyDemon. Nothing is uploaded, so a link can't be taken back either. It
is long, some 2,000 characters for the example: an app that cuts it breaks it,
and the page then says so. Safari on an iPhone cuts a link pasted as an address
after 8,192 characters, which takes a very long route.

### File it

- **File on VATSIM** opens VATSIM's form, filled in with the flight as you
  picked it, also with a way back. Log in there, check it, and press File.
- **Copy the ICAO flight plan** copies the same as an ICAO message, for
  [IVAO and other networks](flight-plans.md#filing-on-ivao-and-other-networks).
  Type in the endurance and the people aboard there: the button names them once
  you tapped it.

Both have the time in the air the page shows, and leave when the forecast is
for, or when the route does, but not in the past nor, without a forecast,
more than a day ahead: then it is in some 15 minutes. They need the aircraft's
registration, for the callsign, of at most 7 characters without its dash. A
route that SkyDemon has as VFR and IFR is written as IFR, and the page says
`Not known: flight rules Y or Z (I)`: which of the two it is, the route doesn't
tell. Not so one made of a SimBrief plan, as long as its file's name has
`SimBrief` in it: that is IFR. What the form has otherwise is in
[Filing on VATSIM](flight-plans.md#filing-on-vatsim).

## Aircraft

**Aircraft** shows what your aircraft does, by its values in SkyDemon: a
line for each power, with the true airspeed, the burn, what 100 NM take and
what full tanks last for, then the climb from sea level and the descent back
to it, the ceiling and the best glide. All of it is for one altitude: step
it by 1,000 ft with **−** and **+**, or tap it to pick any other. What
SkyDemon doesn't have is said where it counts, also a power left out as it
lacks an airspeed or a burn, and full tanks that alone are too heavy.
Below stand its fuel and reserves as they are set in SkyDemon, what an hour
[costs](#cost), its weights, and the envelope of its balance limits. With
a flight open it starts at the flight's altitude, or at the one you picked
on Plan, moved with the steps where it has some, and marks its power.

**Compared with** puts one of two beside it:

- **Another of your aircraft**, at the same altitude, with what it does
  more or less at each value. **Power** steps both: the second one takes
  its power of the same percentage, else the one at the same place from its
  slowest to its fastest at sea level. One that doesn't climb as high says
  so.
- **SimBrief's plan**, first what differs, to copy SkyDemon's values over.
  The power is the one the next flight made of the plan gets. An airspeed
  or a burn in cruise within 3 % counts as about the same: SimBrief has one
  model of the type, no field for its airspeed, and one fuel factor for all
  altitudes.

For an aircraft SkyDemon doesn't have yet, a SimBrief plan makes a starter
one, for the simulator, with a list of what you have to add. On a PC, put
it into SkyDemon's folder `Aircraft` and start SkyDemon again. A tablet
gets it from there: **Save to Cloud** in the aircraft library on the PC,
then **Load from Cloud** on the tablet.

<p>
<img src="images/web/aircraft-1440.png" width="720"
alt="The planner's page Aircraft: the values of a Diamond DA40D in SkyDemon
beside those of a SimBrief plan, first the five that differ, then what it
does at 4,500 ft with each of its three powers; on the right each value to
copy into SimBrief">
</p>

## What stays on your device

Your files are read in the browser and not uploaded. The page has no
account, no cookies and no statistics. It keeps in this browser, until you
choose to forget it there, all at once with **Forget everything** at the foot
of the page **Aircraft**, and from the tab of a link only once you tap
[**Keep**](#from-the-share-sheet):

- your last five flights, each with its files whole, so with the names and
  weights of the people in them, or, in a SimBrief plan, your name and pilot
  ID, and with what you picked and the figures you saw last: until you tap
  **Forget** beside it on the start page, or newer ones take its place,
- the aircraft you opened, for the next time,
- the names of waypoints in the files and SimBrief plans you opened, with
  their positions, likewise,
- the distances, crosswind limits, weather minima, runways, hourly rates and
  fuel prices you entered, the currency, and the power you picked last for each
  aircraft, likewise,
- your SimBrief user, while **Remember it on this device** is ticked, as
  it is at first; else only until you close the tab,
- whether each flight gets its forecast by itself, and whether the maps have the
  chart, likewise,
- what is open, and the forecasts, METARs and TAFs you got for it, until you
  close the tab.

It also keeps itself, some 13 MB, to start without a connection, and the
ground and the places your routes asked for, a few MB more. That stays until
you clear the browser's data for the site.

Safari, the browser of iPhones and iPads, clears this after a week without
a visit. SkyDemon still has your aircraft, and a route you share again
brings its aircraft along.

It sends something to SimBrief and VATSIM only as you tap, to Open-Meteo and
metars.eu first as you tap, then by itself, too, and to open flightmaps by
itself until you turn that off:

- **Import latest SimBrief plan** sends your SimBrief user.
- **Plan in SimBrief** opens SimBrief's page with the flight in its
  address: the route, its altitude and departure, the callsign, people,
  baggage and fuel, and the aircraft with its registration or, for one you
  saved in SimBrief, by its ID there, which holds your pilot ID.
- **File on VATSIM** opens VATSIM's form with the flight in its address: the
  route, its altitude, departure and times, and the aircraft with its
  registration, equipment and Mode S address, not who is aboard.
- **Send as a link** and **Copy the link** send nothing themselves: the
  [link](#send-it-as-a-link) goes where you send it, with who is aboard.
- **Add forecast**, **Get this forecast**, **Get the newest** and **Try
  again** ask [Open-Meteo](https://open-meteo.com) for the wind, the clouds and
  the height of 0 °C, and for the air at the ground for the takeoff and the
  landing. It gets your airfields
  and alternates, to a tenth of a degree (up to 4 NM off), so **it can tell
  which airfields they are**, and places near your routes, to half a degree
  (up to 20 NM off), the altitudes and the hours. Not your file, your other
  points or your aircraft. It sees your IP address and may keep such requests
  in its logs for 90 days.
- With such a forecast, for a flight within the next 30 hours, the page asks
  [metars.eu](https://metars.eu/) for the METARs and TAFs. It gets the
  **codes of your airfields and alternates**, and of airports near them,
  three stations for each at most, and nothing else of the flight. It sees
  your IP address, and says that it keeps such requests in its logs, with
  the browser and the time. The page asks for none again within 10 minutes.
- After your first **Add forecast** on a device the page asks Open-Meteo the
  same by itself, for the flight you look at and the others of its trip:
  when it has no forecast, when its route, departure or trip changes to one
  its forecast isn't for, and when you come back to one that is 6 hours old.
  Where none came it doesn't ask for the same again within 6 hours, unless
  there was no connection, or you left or reloaded the page meanwhile.
  METARs and TAFs it asks for with each, and again as you go on once they
  are 10 and 30 minutes old. It begins none while the page is hidden, and
  none any more once you turn off **Always add the forecast**. **Forget
  everything** turns it off, too: then it waits for your tap again.
- The page loads the pictures of [the chart](#the-map) from the server of
  [open flightmaps](https://www.openflightmaps.org/)
  (`nwy-tiles-api.prod.newaydata.com`), for the map of each flight you open and
  for where you look on the large one, without a tap. It sees your IP address
  and **which part of the chart you look at, so about where the flight goes**,
  and nothing else of it. Turn off **Chart** on the map and nothing is asked
  there any more. **Forget everything** forgets that, too: with the next flight
  you open it is on, as at first.

GitHub serves the page and so sees your IP address, as every website
does, and SimBrief and VATSIM see it as you go there. Of a flight GitHub can
tell the part of the world, 20° by 20°, as the page loads the
[ground](#the-highest-ground) there. See also the
[privacy policy](../README.md#privacy-policy).

## How the figures are made

They are for comparing, not for flying: SkyDemon's own figures decide.

- **Wind.** At first none is counted, so compare the times with each other
  rather than with SkyDemon's. With **Add forecast** they have that of
  the American GFS model for the departure, at the nearest half degree. A
  wind from the side costs a little, too. At an airfield the finest model
  that reaches it at that hour counts: in Central Europe the DWD's ICON-D2,
  in cells of 2 km and for 48 hours, in all of Europe its ICON-EU, 6.5 km and
  5 days, then ECMWF's IFS, 9 km, then GFS, 13 km. The page names the one it
  took. Where none of them came, GFS at the nearest half degree counts there,
  too, and the page says so. SkyDemon, SimBrief and MSFS have winds of their
  own.
- **Climb, cruise and descent** are your SkyDemon aircraft's: its rates,
  speeds and burns, and its cruise profile at the altitude. An aircraft
  without climb figures is flown without a climb, and the page says so.
- The flight ends 1,000 ft above the destination: the circuit isn't
  counted.
- **Fuel** is what is usable of the route's fuel, less SkyDemon's taxi fuel
  for the aircraft. The flight starts at the takeoff with the rest.
- **The minimum** is the sum of these, to compare with the usable fuel:
  - **Taxi** and **Landing** are the aircraft's amounts, **Trip** is the
    flight as above, and **Contingency** the aircraft's part of the trip
    alone.
  - **Diversion** is a flight of its own to 1,000 ft above the alternate,
    at the alternate's altitude in SkyDemon or else the route's, as picked.
    SkyDemon counts all of it as cruise. It is in the forecast wind where
    that has all of it, else in still air, and the page says so.
  - **Holding** and **Final reserve** are the aircraft's minutes at the
    burn of its first power, as in SkyDemon, with the most that burns up
    to the altitudes flown.
- **Cost** is the hourly rate for the time shown, and for a rate without
  fuel also the taxi and trip fuel at your price. In the wind the time and
  the fuel are those in the wind.
- **Weight and balance** are the aircraft's with the route's loads, against
  its own limits, see [above](#weight-and-balance).
- **Takeoff and landing** are your aircraft's by its handbook or your own
  figures, see [Takeoff and landing distances](distances.md).
- **Sunset and sunrise** are worked out on your device for each airfield, for
  a level horizon, good to a minute or two. The takeoff is that shown, and
  the landing is so long after it as the time shown. A SimBrief plan has the
  time off blocks, so it lands `at least` so long after sunset, and up to
  half an hour of taxiing counts for whether some of it is at night. The
  drawing has them for each minute, where the flight is by then.
- **The performance on Aircraft** is counted as a flight is. Full tanks
  start at sea level with all that is usable less the taxi fuel, climb,
  cruise until the rest is what the descent takes, and descend to sea level.
  100 NM are flown in cruise alone. The payload is what is left to the
  maximum weight with full tanks, for the pilot and all else aboard. The
  fastest is the highest true airspeed of any power at a full 1,000 ft up to
  the ceiling. Beyond the altitudes SkyDemon has for a power, the nearest of
  them counts: one that begins at 10,000 ft is no slower below. The page
  says so above the highest, and more than 1,000 ft below the lowest.
  Without a ceiling the climb rate at sea level counts all the way up: the
  climb takes longer than that.
- **The flight levels of a way back** are moved without looking at its track
  or a country's rule: whatever these are, the opposite direction has the
  other levels. Look at airspace, airways and terrain yourself.
- **The highest ground** is that of Copernicus DEM GLO-90, see
  [what it doesn't tell](#the-highest-ground). No altitude is left out by it.
- Airspace isn't looked at, nor other weather than the wind,
  and for the takeoff and the landing the temperature, the pressure and the
  rain: visibility, clouds and thunderstorms the METAR and the TAF tell, and
  clouds the drawing shows, but nothing is counted by them. That an altitude is in the list doesn't say it
  is allowed or safe, nor that steps made for an airspace or a mountain
  still fit it once they are moved.

Waypoints are called as in the files and SimBrief plans you
[opened](#names-of-waypoints). Else the names of airfields and radio aids
come from [OurAirports](https://ourairports.com), those of towns, of 500
people or more, from [GeoNames](https://www.geonames.org), each as of the
day the page was last published. An alternate without a name is called by
the town it is near, or by its position where there is none. Other points
keep a number, with the nearest town beside it where the page has loaded
the towns' names, which it does only for a route with a town or such an
alternate. These are © GeoNames, under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The wind, the clouds
and the height of 0 °C are
[weather data by Open-Meteo.com](https://open-meteo.com/), under the same
licence. METARs and TAFs are those of NOAA's Aviation Weather Center, by
[metars.eu](https://metars.eu/), which says that they aren't for operational
flight use: get your briefing where you always do. The chart is that of the
[open flightmaps association](https://www.openflightmaps.org/), under its
General Users' License, with the ground of © OpenStreetMap contributors and
NASA's elevations. The ground without it is made of Copernicus
DEM, whose notice is among the page's
[licences](../NOTICE.md#third-party-files).
