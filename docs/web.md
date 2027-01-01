# The planner in the browser

**[saschagrunert.de/skydemon-connect](https://saschagrunert.de/skydemon-connect/)**
compares your SkyDemon routes: what another altitude, power, route, aircraft
or departure takes in time, fuel and money. It runs in the browser of a PC, a tablet or a
phone and needs neither SkyDemonConnect nor MSFS. Without a file at hand,
**Try it with an example** shows what it does.

After your first visit it also starts without a connection: only SimBrief, the
forecast and the weather need one each time. It takes a browser of 2024 or
newer; on an iPhone or iPad, iOS 16 or iPadOS 16 is enough. Where something
doesn't work,
[report it](https://github.com/saschagrunert/skydemon-connect/issues/new?template=planner.yml).

<p>
<img src="images/web/compare-1440.png" width="720"
alt="The planner on a PC: the route EDKB-EDFE with its time, cost, fuel and
takeoff weight, the flight drawn above the hills, a row for each altitude
with how much more or less it takes, and the weight and balance">
</p>

- [Your first comparison](#your-first-comparison)
- [Open a route](#open-a-route), [names of waypoints](#names-of-waypoints),
  [from the share sheet](#from-the-share-sheet),
  [type or paste a route](#type-or-paste-a-route),
  [change the route](#change-the-route)
- [Compare](#compare): [forecast](#forecast),
  [when to leave](#when-to-leave), [night](#night),
  [across a border](#across-a-border), [clouds and 0 °C](#clouds-and-0-c),
  [what changed](#what-changed),
  [trips and the way back](#trips-and-the-way-back),
  [the highest ground](#the-highest-ground), [the map](#the-map),
  [cost](#cost)
- [Fuel and reserves](#fuel-and-reserves)
- [Weight and balance](#weight-and-balance):
  [change the loading](#change-the-loading)
- [Takeoff and landing](#takeoff-and-landing):
  [METAR and TAF](#metar-and-taf), [weather minima](#weather-minima),
  [crosswind limit](#crosswind-limit)
- [NOTAMs](#notams)
- [Take it along](#take-it-along): [open in SkyDemon](#open-in-skydemon),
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

A route you changed in SkyDemon takes the place of the one before when you open
its file here again, and what you picked stays. **Keep both** brings the older
one back, to compare them. You can also change
[the route](#change-the-route) and [the loading](#change-the-loading) here.

Your last five flights stay on the start page, **Flights** on a tablet or
phone: one tap opens one as you left it. The day beside it is that of the
file: what you changed in SkyDemon since isn't in it, so open the file again.
**Forget** deletes one from this device, not from SkyDemon.

<p align="center">
<img src="images/web/flights-1440.png" width="800"
alt="The start page with the last flights, each with its aircraft, its day and
Forget, and beside them the ways to open more">
</p>

For time, fuel and weight the page needs your aircraft. A route shared from a
tablet brings it along. One saved on the PC often only names it, and a
SimBrief plan never has it: open its file once, from SkyDemon's folder
`Aircraft` on a PC or shared from a tablet or phone, and the page keeps it.

Under **Legs** stand each point's altitude, below it the least one by
[the ground](#the-highest-ground) near the leg, e.g. `≥ 2,900`, the length of
the leg to it and **Over**: how long after the takeoff you are there, e.g. `+17 min`, as in the
[pilot log](efb.md#the-pilot-log) of the EFB app.

Whom to call stands between them: the frequencies of the two airfields, and on
a VFR flight each station of the flight information service (FIS) where it
begins, e.g. "Langen Information 125.100 after 12 NM", by the sector the leg is
in at its altitude above the sea. Both are openAIP's, which has no such sectors of many
countries, e.g. Austria, the Netherlands and the United Kingdom: then nothing
stands there, or "No FIS known" where the flight leaves those it has. A sector
of less than 3 NM of the flight is left out. They aren't for navigation, and on
VATSIM the stations online differ.

**A SimBrief plan** is for the simulator only. Its own time and fuel stand
above the drawing, with its wind and its aircraft; the page's have yours. The
way of its SID and STAR counts here, and their points stand under **Legs** on
a dashed line. The file for SkyDemon leaves them out, as
[you load both in the avionics](simbrief.md#the-sid-and-the-star).

### Names of waypoints

A `.flightplan` has only the positions of its waypoints. The page names the
airfields, radio aids, reporting points and towns among them by itself, and
numbers the others. To see all names, as SkyDemon has them, which is optional:

1. In SkyDemon, export the route as `.flightplan`.
2. Export the same route as GPX, too. With several routes in the file, select
   each one and export it.
3. Open the files here, together or one after the other.

The `.gpx` only adds the names, which the page keeps for later routes over the
same waypoints. The route's `.fpl` or `.gfp` does as well, but without the
names of VFR reporting points, airfields without a code, towns and your own
waypoints. SkyDemon's `.gpx` of your user waypoints names these alone. A
SimBrief plan brings its names itself.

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
browser doesn't send, and the page takes them out of it as it opens them.
Safari's history may still have that address.

Anybody can make such a link. So **the page keeps nothing of a link's tab
until you tap Keep** at its top, neither the flight nor what you pick or enter
there. All of it stays as long as the tab is open, and the page says before if
**Keep** replaces something you have. It also asks before a link takes the
place of what is open.

### Type or paste a route

To see about how long a flight takes and what it costs before you plan it,
type its two airfields on the start page, e.g. `EDKB EDFE`, and tap **Plan
route**. The same field takes a whole route, typed or copied from elsewhere,
e.g. Navigraph Charts or a flight plan: `EDKB TAU EDFE`, `EDKB DCT
503338N0071029E DCT EDFE`, or the whole message from `(FPL` on. It is there
once the page has an aircraft of yours, from a file you opened before. With
several, pick one below the field.

It opens with the aircraft's usual fuel and loads in SkyDemon and the power
you picked last for it, each leg at the
[lowest VFR cruising level](rules.md#the-web-planner) that is high enough above
the ground near it. An altitude in the text, e.g. `N0110A045`, is taken from
there on instead.

- As you type it suggests the points a word may become, those near the last one
  first, each with the way from there. Tap one, or pick it with the arrow keys
  and Enter.
- It knows airfields and radio aids by code or name, reporting points as on the
  chart, e.g. `E` or `N1`, positions, and the points that files you opened have
  names for. Of several with one code it takes
  [the one on the way](rules.md#the-web-planner), and of reporting points those
  for an airfield in the text first: `EDKB TAU E EDFE` is by the E of EDFE. What
  it read stands below the field.
- It knows no airways, SIDs or STARs. Of the waypoints of instrument flight it
  knows those of Germany, e.g. `TAKOR`, and those in files you opened, e.g. a
  GPX. Each word it doesn't know stands below the field, and is left out. The
  first and the last place have to be known.

**Check its airspace** in SkyDemon: [what the page knows of it](#airspace) is a
hint. Two airfields alone are the straight line between them, and the real way
is longer where it leads around some. Put points into it
[here](#change-the-route), or plan the route itself in SkyDemon.

### Change the route

**Change**, at the legs, opens the points of the route, with the altitude of
each leg between them. What the changes add in distance, time and fuel stands
above, in still air.

- **Add a point** by a code, e.g. `TAU`, by a name, e.g. `Siegerland`, or by a
  position, e.g. `503338N0071029E` or `50.5605, 7.1747`. It knows airfields,
  radio aids, reporting points and the waypoints of instrument flight of Germany,
  and the points that files you opened have names for. An airfield's code finds
  its reporting points, too, and `E EDFE` its E alone. Each one found says how
  much longer the way gets, and goes in where that is least.
- Drag a point to another place by its grip, or with the mouse anywhere on it.
  A tap on the grip has ways up and down instead. The cross removes a point.
  The altitudes stay with the legs.
- **On the map** has the same there: drag a point, or a leg to put a point in.
  It goes to the airfield, the radio aid or the reporting point below it, else
  to that position. Tap a point to remove it. **List** goes back.
- An altitude is in feet, e.g. `4500`, or a flight level, e.g. `FL95` or `95`.
  An empty one is that of the leg before.
- **Undo** takes back one step after the other, and **Close** all of them.

**Apply** adds the changed route beside yours, as another **Route** to
[compare](#compare). Yours stays as it is. **Save for SkyDemon**, **Plan in
SimBrief** and links take the changed one along while it is picked, and **Close
this route** removes it.

**Check the airspace of a changed route** in SkyDemon: [what the page knows of
it](#airspace) is a hint.
The two airfields stay, as to others it is another flight. A SimBrief plan you
change there.

## Compare

Pick **Altitude**, **Power**, **Route** or **Aircraft** above the drawing:
each row is the flight with that choice, with its time, its fuel, its
[cost](#cost) and how they differ from the plan. Tap a row to take it: the
legs, the fuel and the weight follow. On a phone each choice is a key, and
**least fuel** and **quickest** mark the best of them.

- A route of several altitudes keeps its steps: **+1,000 ft** is every leg
  1,000 ft higher, and **Steps** is as planned.
- Another aircraft flies with its own usual fuel, and the page says how much
  that is.
- A SimBrief plan names no power: it gets the one you last picked for that
  aircraft, else the one closest to SimBrief's airspeed and burn.

**Slide along the drawing**, or move the mouse over it, to read the time, the
altitude, the fuel left and the distance to go at that spot.

Below the route's name stand the takeoff and the landing in UTC. With your
browser's **Print** a flight mostly fits on one sheet.

Four marks say how it is:

- **A green tick**: within its limits, as far as the page knows them.
- **A red cross in a ring**: wrong, e.g. fuel
  [below the minimum](#fuel-and-reserves), too heavy, a runway too short, an
  altitude no higher than the ground near the way.
- **An amber triangle**: look at it, e.g. a runway that is tight, a tailwind
  of 5 kt or more there, an altitude less than 1,000 ft above the ground near
  the way.
- **A ring**: the page doesn't know it, or has taken it for granted.

On a tablet or phone four tiles have these marks, for the **Fuel**, the
**Balance**, the **Runways** and the **Weather**. Tap one for its card, and
**Not checked** for what the figures leave out.

### Forecast

**Add forecast** counts the flight in what is forecast for its departure, up
to a week ahead: the wind on the way, and at the airfields the gusts, the
temperature, the pressure and the rain, see
[the runways](#takeoff-and-landing). Each row then says how much of the wind
is with the flight or against it. Below the points stands the wind of each
leg, e.g. `270°/25`, 25 kt from 270° true. Its arrow blows onto the flight,
which goes to the right.

Tap **Forecast** for the weather models behind it, another departure or the
newest forecast, or to go back to still air.

From the first one you added on, each flight you open on that device gets its
forecast by itself, and a newer one when you come back after 6 hours or more.
To turn that off, tap **Forecast** and then **Always add the forecast**, or
**Turn off** at the foot of the **Aircraft** page. Where none comes, the line
says why, with **Try again**.

<p>
<img src="images/web/wind-1440.png" width="720"
alt="The planner with the forecast: arrows for the tailwind at each altitude,
grey bands for the clouds, a dotted line at 0 °C, and the wind in each row">
</p>

### When to leave

With a forecast there is one question more, **Departure**: the hours around
yours beside each other, all in that forecast, each with its wind, time and
fuel. Tap one to leave then. The way back, and what else follows in a trip,
moves with it.

An hour is marked where the crosswind is over your limit, a runway is too
short or tight in its wind, or the weather is below your
[minima](#weather-minima), and with a ring where a VFR flight takes off or
lands after sunset. A flight whose own time is past has the next one it can
leave at among them.

For any other time tap the one below the name of the flight, or **Forecast**:
**−** and **+** move it by 5 minutes.

### Night

A VFR flight that takes off or lands between sunset and sunrise says so, e.g.
`Lands 14 min after sunset at EDFE (19:38Z)`. Where some of it is at night, it
adds that this needs a flight plan in Europe: by the rules, if you leave the
vicinity of the airfield. In the drawing the sky is blue from sunset to
sunrise, darker at night.

### Across a border

A VFR flight that lands in another country, or goes by an airfield there, says
so: `Crosses into Austria: this needs a flight plan, unless the countries' AIPs
say otherwise.` Some countries of the Schengen area let VFR flights between
them go without one, others don't, and it takes all the countries on the way:
look it up in the AIP of each, mostly in ENR 1.10. A flight that only crosses
the corner of another country isn't told.

### Clouds and 0 °C

With a forecast the drawing has, on the way as you get there:

- **Grey bands** where more than about half of the sky has clouds.
- **A dotted line** at `0 °C`, on a phone only in the
  [large profile](#airspace): above it clouds and rain can put ice on the
  aircraft.
- **A small cloud** at each airfield whose METAR or TAF that
  [counts](#metar-and-taf) has a ceiling, its base at the lowest of them.

**It is a hint, not a check.** The bands are one coarse model's: a low
ceiling, or a shower, may well be missing.

### What changed

Where you open a file here again, or one of your last flights, or a newer
forecast comes, a line says what is different since, e.g.
`Since 09:10Z +4 min −2.5 L left`. **OK** takes it away.

### Trips and the way back

To compare routes, open several between the same two airfields, the next one
with **Add a route or aircraft**. Routes that follow each other are added up
as a trip, with its totals above the drawing, on a phone below it. **Close
this route**, at the legs, takes one away.

**Add the way back**, at the legs, adds the flight in the other direction: the
same points and altitudes in reverse order, in the same aircraft with the same
loads and fuel, half an hour after the landing. Flight levels move
[by FL10](rules.md#the-web-planner), without a look at airspace or ground: the
page says what it did. A SID, a STAR and an alternate are left out. From then
on it is a flight of its own.

<p>
<img src="images/web/phone-390.png" width="300"
alt="The planner on a phone: three routes from EDKB to EDFE compared, the
flight drawn above the hills, and the way back as the second flight of a trip">
</p>

### The highest ground

The drawing has the ground as hills below the flight's line: at each place of
the way the highest within 5 NM of it, so also what is beside you, and
`▲ 2,900 ft` at the highest of all, on a phone only in the
[large profile](#airspace). Wind turbines, masts and other obstacles in Germany
stand on them with a dotted edge, with `Λ 3,100 ft` where the highest is one.
What is less than 1,000 ft below the altitude of the leg is amber, and red where
it is as high as that or higher. The altitudes to pick from have a triangle or a
cross in a ring for the same.

At the **Legs**, `≥ 2,900` below an altitude is 1,000 ft above the highest
ground or obstacle of that leg, amber where you plan to be lower.

**It is a hint, not a check**: that nothing is marked doesn't make an altitude
safe, and `≥` is no minimum safe altitude. Look at the chart.

- **Obstacles** are only those the German air navigation service, DFS, lists:
  few lower than 100 m, and none outside Germany. Of cables it has hardly any.
- **A sharp summit** can be a few hundred feet higher than the data has it.
- **Flight levels** are taken as altitudes. With a QNH below 1013 you are
  lower than that, about 30 ft for each hPa, and in cold air lower still, also
  at an altitude.
- **1,000 ft** is only where the page draws its line. In the mountains, in
  wind and by the rules you may need more.

### Airspace

<p>
<img src="images/web/profile-1440.png" width="720"
alt="The profile opened large: the flight from EDKB to EDFE from the side, over
hills, through a made-up class D airspace and below one of class C, each with
its name and limits">
</p>

The drawing has the airspace on the way as boxes, each from its lower to its
upper limit. What the flight goes through and a VFR flight needs a clearance
for stands out in amber, and in red what it has to stay out of: a prohibited
area, or class A. On a phone these are the only boxes. The altitudes to pick
from have its letter, the strictest of all: **P**, **R**, **A**, **B**, **C**,
**CTR** or **D**. None has one for the control zone it starts or lands in, nor
for a flight by IFR.

The arrows in the corner open the profile as large as the screen, with all
boxes, their names and limits, and the wind of the [forecast](#forecast). Drag
it, or look closer with two fingers, the wheel or **+**. There are also danger
areas and areas reserved at times, dashed.

**It is a hint, not a check**: that an altitude has no letter doesn't make it
free. Look at the chart and the [NOTAMs](#notams).

- **When an airspace is active** isn't told, nor what a NOTAM changes: get the
  [NOTAMs](#notams), whose areas are drawn, too.
- **Flight levels** are taken as altitudes, as for the
  [ground](#the-highest-ground).
- **The data is openAIP's**, made by its community, and up to two weeks old. The
  large profile is hatched where it has none around, and the page says
  `Not checked: airspace`. [The exact rules](rules.md#the-web-planner) say
  which there is.

### The map

<p>
<img src="images/web/map-1440.png" width="720"
alt="The map: the route from EDKB to EDFE via SGB in blue, two others in grey,
over the hills between them, before the chart is there">
</p>

Above the legs is a small map, north up. The route picked is blue, the
flight's other routes are grey: tap one to pick it. Tap the map, or the arrows
on it, to open it as large as the screen. **Change** there
[changes the route](#change-the-route) on it.

Below your routes is the aeronautical chart of
[open flightmaps](https://www.openflightmaps.org/), with airspace,
frequencies, reporting points and towns. It covers much of Europe and a few
regions elsewhere. Its words need the large map, looked at closely.

- **Its data isn't for navigating**, as open flightmaps says, and isn't what
  the planner goes by for the [airspace](#airspace) in the drawing. **Report a
  mistake**, below the large map, is its own form for that.
- Where there is no chart, the map has the ground, the sea and the airfields with
  their runways' directions, but no airspace, no towns and no lakes.

### Cost

A flight costs what your aircraft has as its hourly cost in SkyDemon, for the
flight time shown, without taxi or block time. Where that is without fuel,
what the flight uses comes on top.

- **Change**, on the card **Cost** or under **Aircraft**, takes a rate of your
  own, whether fuel is in it, and else what a litre or a US gallon costs. An
  aircraft without a rate shows no cost.
- SkyDemon's files name no currency, so the page starts with the one of your
  time zone. Another one is only another sign: nothing is converted.

Your rates and prices stay in this browser. The files the page saves have
SkyDemon's.

## Fuel and reserves

Below what is left at the landing, or on the tile **Fuel**, stands how far
that is above or below the minimum: the fuel the flight needs with its
reserves, line by line on the card **Fuel**, as SkyDemon's "Minimum Fuel".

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

The way to the alternate, the first of the route in SkyDemon, counts with its
climb, which SkyDemon leaves out: so with an alternate the page mostly wants
more fuel than SkyDemon does. A SimBrief plan has reserves of its own, so
nothing is said of them for it.

### Alternates nearby

Where no alternate is planned, the card **Fuel** has up to three airfields
within 50 NM of the destination where your aircraft can land: which way and
how far each is, the fuel above the minimum with it as the alternate, e.g.
`+25.2 L`, and the runway left. An amber triangle marks too little fuel, or
less runway than advised.

- They are ideas: weather, airspace, opening hours and whether you may land
  there aren't checked. Military airfields are left out as far as their names
  tell, as are private airstrips in the United States. A flight by IFR gets
  only larger airports.
- Runways count as dry and without a wind, as on a hot day. Without figures for
  your aircraft stands how long the runway is, at least as long as the shorter
  one of your departure and your destination.
- None counts in the flight's fuel, and no file has it: plan the one you take in
  SkyDemon.

## Weight and balance

Below the takeoff weight, or on the tile **Balance**, stands whether the
flight is within the balance limits of the aircraft, from the takeoff to the
landing. The card **Weight and balance** has what the weight is made of and
the envelope of the limits, with the takeoff, the landing and the aircraft
without fuel in it. What is over a limit stands first, with a red mark.

- To check the arms against SkyDemon's, tap the envelope, or point at it.
- The page also tells with how much fuel left the flight would get outside:
  think of it before you fly on to another airfield.
- **Not checked** are arms across the aircraft. All tanks are counted as used
  alike: where it matters which one you use first, the page says so.
- **Balance not checked** stands where SkyDemon lacks something for it, with
  what is missing.
- **check loading**, on a trip's line, is a flight that is too heavy or
  outside of its limits, also **without refuelling**.

It goes by the limits and the arms your aircraft has in SkyDemon, so it is as
right as they are. It is no replacement for the aircraft's own handbook.

### Change the loading

**Change**, on the cards **Fuel** and **Weight and balance**, opens the fuel
in the tanks and the weight on each seat and in each baggage area. The figures
follow as you type, and the flight changes once you tap **Apply**.

- **Minimum needed** fills in what the flight needs with its reserves, and
  **Full tanks** all they hold. **Up to max. weight** is the most fuel these
  people and this baggage leave room for. Too heavy, it says what helps.
- An amount can have a unit of its own, e.g. `40 L` or `180 lb`: it is
  converted to the one beside the field. One the page can't convert is
  refused.
- The main tanks are filled first, then the others, left as right. Fill them
  the same way in the simulator.
- **Save for SkyDemon**, **Plan in SimBrief**, a link you send and the way
  back take the loading along. **As in SkyDemon** and **Back to the plan**
  undo it.
- A SimBrief plan has its people and fuel from SimBrief: change them there.
  Empty weight, limits and arms are the aircraft's: change them in SkyDemon.

## Takeoff and landing

Below the legs stands, for the takeoff, the landing and the alternate, how
much runway the flight needs to or from 50 ft, and how much is **left** or
**too short**. A line above the drawing, or the tile **Runways**, has what is
left. A ring before it marks what isn't sure, e.g. as the wind isn't known
yet.

<p>
<img src="images/web/runways-1440.png" width="720"
alt="Runway 29 of EDKB with what the takeoff needs of it, 130 m left and an
amber triangle; below it the landing on runway 26 of EDFE, more than 500 m
left; under each a compass with the wind, and the METAR and the TAF">
</p>

- **Tight**, with an amber triangle, is a runway that is long enough, but has
  less left than is **advised**: a third more for a takeoff, 43 % more for a
  landing. The hatching ends where that does.
- With a forecast a small compass, north up, has the runway, the aircraft and
  the wind. Directions are true, as in a METAR: a runway's number and what a
  tower says are magnetic. The figures count the wind, not the gusts.
- **Tap the runway**, e.g. **Runway 29**, to take another one, the **best** in
  this wind marked, to set its condition, from dry to snow, and to see line by
  line how its figure comes about. Until you set the condition the figures are
  for a dry one, also where rain is forecast.
- **Enter another one**, there, is for a runway that isn't listed or that is
  shorter than listed.
- **Your own figures** takes the distances of your aircraft's handbook, for
  aircraft the page has none of, and in place of one it has.
- The runways are OurAirports', which lacks some values, see
  [what isn't counted](distances.md#what-isnt-counted). Check them in the AIP.
- Before **Add forecast** it counts without a wind, and shows what 15 to 30 °C
  need, e.g. **needs 530–590 m**: what is left is that of 30 °C.

What counts, and by which handbooks:
[Takeoff and landing distances](distances.md). It is a guide: your handbook
and the AIP decide.

### METAR and TAF

Below the compass stand the **METAR** and the **TAF** in plain words, for a
flight in a forecast: the METAR where it takes off within 3 hours, the TAF up
to 30 hours ahead. An airfield without its own shows those of the nearest
airport within 30 NM that has some. Of the TAF only what applies as you are
there is said. **A tap on them** opens the texts as sent.

**The worst counts.** Of the forecast, the TAF and the METAR each runway takes
the wind that leaves it the least headwind or the most tailwind, and of the
METAR also a higher temperature or a lower pressure. So no figure is better
than by the forecast alone. Beside the compass stands whose wind it is, e.g.
`TAF EDDF`. A station too far off or too much higher or lower is shown, but
`not counted`. What is only for a time isn't counted either, but told where it
needs more, e.g. `For a time it may need 740 m, by the TAF`.

The time, the fuel and the altitudes go by the forecast alone.

### Weather minima

Where the ceiling or the visibility at an airfield is below your minima as you
are there, by the METAR and the TAF that [count](#metar-and-taf), an amber
triangle says so, e.g. `ceiling 900 ft, below your 1,500 ft`. A thunderstorm
is always marked.

Type them in under **Your own figures** of a runway, as **Lowest ceiling** and
**Least visibility**: they are for all your aircraft. Without your own, a VFR
flight has 1,500 ft and 5 km, what a control zone takes, and one by IFR has
none.

**It never says that you can go**: the station may be some miles away, and the
simulator may have other weather.

### Weather on the way

With a forecast, for the next 3 hours of a flight, [the map](#the-map) has the
METARs of airports near your route:

- **An amber triangle** is one below [your minima](#weather-minima), or with a
  thunderstorm. An airfield of the flight has one beside it, too.
- **A dot** is one with nothing below them, **a ring** one that doesn't say.

The line below the map names the first to look at, e.g.
`EDDS on the way: ceiling 900 ft`. Tap it for all of them, or tap one on the
large map.

**It is a hint, not a check**: between two airports it may be worse, and a
ceiling is above the ground there, not above you. Which airports are asked:
[the rules](rules.md#the-web-planner).

### Crosswind limit

**Most crosswind**, under **Your own figures** of a runway, is your own limit,
or the one demonstrated in the handbook: where the crosswind or its gusts are
over it, an amber triangle and e.g. `over your 15 kt` say so. Without a limit
nothing is marked. The runway taken stays the same.

## NOTAMs

**Get NOTAMs**, below the runways, lists the real NOTAMs of the flight, from
[NOTAMbriefing.com](https://notambriefing.com) by EasyVFR: you sign in there
with a free EasyVFR account and come back to your flight. From then on each
flight you open gets its own **by itself**, and newer ones when you come back
after 6 hours or more, until you **sign out** below them.

- They are sorted by your **airfields**, **On the way**, **Airfields you pass**
  and **Above you, or for IFR only**. Tap a line to read them. Of many on the way
  those to look at first stand, and the rest is sorted by what it is about, e.g.
  **Obstacles**.
- An **amber triangle** is a NOTAM to look at first: an airfield or runway that
  is or may be closed, no fuel, or an active restricted or danger area. With an
  **open ring** it doesn't hold while you are there. A NOTAM without either may
  matter as much.
- The **areas** of those about airspace are on the map, and in the drawing from
  their lower to their upper limit: amber where there is a triangle in the list,
  in the drawing only if you fly through. A dashed circle is only about where
  one is, often larger than that. Tap an area on the large map to read its
  NOTAM.
- They are those within 5 NM of the route and of the alternate, for the day of
  the flight. A free account has **today's** alone, as UTC has it: for another
  day the page shows these and says so.

**The simulator doesn't know them**: a runway closed there is open in MSFS. And
it is no official briefing: for a real flight get yours where you always do.

## Take it along

- **Plan in SimBrief** opens SimBrief's page with the route, the altitude and
  the aircraft you picked, as
  [the app does](simbrief.md#planning-in-simbrief). Nothing is planned until
  you generate it there. Where SimBrief can't take the altitudes or the
  departure as you planned them, the page says what it gets.
- **Save for SkyDemon** saves the route with what you picked as a new file:
  your own stays as it is. On a PC or an Android tablet or phone, open it from
  Downloads in SkyDemon. On an iPhone or iPad, the share sheet opens: choose
  [your shortcut to SkyDemon](#open-in-skydemon) there.
- **Send or file**, below these or at the foot of the page, has the
  [link](#send-it-as-a-link), the [flight plan](#file-it) and the
  [route for Navigraph Charts](#in-navigraph-charts).

On a phone the first two are called **To SimBrief** and **Save file**. Once
you used one, its button has a tick and the time: a tap does it again.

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
as you picked it: open it on your PC, or give it to another pilot. It opens in
the planner of whoever has it, with the names of the waypoints and with the
aircraft, where you have that open or kept. Of a trip it holds all flights, and
opens on the one you sent it from; other flights never go along. Nothing of it
is kept there [until they tap **Keep**](#from-the-share-sheet). The forecast
and the aircraft's checklists aren't in it. An iPhone or iPad opens such a link
from iOS or iPadOS 16.4 on.

**Whoever has the link sees who is aboard:** the names and the weights in the
route, and the aircraft's registration. The page lists them above the button.
To send a flight without them, change them first, [here](#change-the-loading)
or in SkyDemon. Nothing is uploaded, so a link can't be taken back either. It
is long, some 2,000 characters for the example: an app that cuts it breaks it,
and the page then says so. Of a trip too long for one link, over 8,192
characters, only the flight shown is sent: the page says that above the button.

### File it

- **File on VATSIM** opens VATSIM's form, filled in with the flight as you
  picked it, also with a way back: of a trip the one shown. Log in there, check
  it, and press File.
- **Copy the ICAO flight plan** copies the same as an ICAO message, for
  [IVAO and other networks](flight-plans.md#filing-on-ivao-and-other-networks).
  Type in the endurance and the people aboard there: the button names them
  once you tapped it.

Both need the aircraft's registration, for the callsign. A route that SkyDemon
has as VFR and IFR is written as IFR: whether it is Y or Z the route doesn't
tell, and the page says so. What the form has otherwise is in
[Filing on VATSIM](flight-plans.md#filing-on-vatsim), when it leaves in
[the exact rules](rules.md#vatsims-form).

### In Navigraph Charts

**Open in Navigraph Charts** makes a flight of the route there, VFR or IFR, with
its altitude and its first alternate. On a phone or tablet it opens Charts' app,
on a PC Charts in the browser. Where the app doesn't open, e.g. as you don't have
it, a line below the button has the browser. You have to be signed in to Charts.

Airfields, radio aids and fixes go by their codes. Your reporting points, towns
and own waypoints are positions there, without their names: tap one in Charts to
keep it as a user waypoint with a name. So are NDBs outside Germany and closed
VORs, unless a file from SkyDemon or a SimBrief plan you opened names them.
Charts wants a code at both ends: the page says where one has none.

## Aircraft

**Aircraft** shows what your aircraft does at one altitude, by its values in
SkyDemon: a line for each power, with the true airspeed, the burn, what 100 NM
take and what full tanks last for, then the climb, the descent, the ceiling
and the best glide. Step the altitude with **−** and **+**, or tap it. Below
stand its fuel and reserves, what an hour [costs](#cost), its weights, and the
envelope of its balance limits.

**Compared with** puts one of two beside it:

- **Another of your aircraft**, with what it does more or less at each value.
- **SimBrief's plan**, first what differs, to copy SkyDemon's values over. An
  airspeed or a burn in cruise within 3 % counts as about the same.

For an aircraft SkyDemon doesn't have yet, a SimBrief plan makes a starter
one, for the simulator, with a list of what you have to add. On a PC, put it
into SkyDemon's folder `Aircraft` and start SkyDemon again. A tablet gets it
from there: **Save to Cloud** in the aircraft library on the PC, then **Load
from Cloud** on the tablet.

<p>
<img src="images/web/aircraft-1440.png" width="720"
alt="The planner's page Aircraft: the values of a Diamond DA40D in SkyDemon
beside those of a SimBrief plan, first the five that differ">
</p>

## What stays on your device

Your files are read in the browser and not uploaded. The page has no account of
its own, no cookies and no statistics. It keeps in this browser:

- your last five flights, each with its files whole, so with the names and
  weights of the people in them, or, in a SimBrief plan, your name and pilot
  ID, and with what you picked and the figures you saw last,
- the aircraft you opened, and the names and positions of waypoints in the
  files and SimBrief plans you opened,
- the distances, crosswind limits, weather minima, runways, hourly rates, fuel
  prices and currency you entered, and the power you picked last for each
  aircraft,
- your SimBrief user, while **Remember it on this device** is ticked, as it is
  at first; else only until you close the tab,
- whether each flight gets its forecast by itself,
- your sign-in with EasyVFR, not its password, until you tap **Sign out of
  EasyVFR**; the NOTAMs themselves are never kept,
- what is open, and the forecasts, METARs and TAFs you got for it, until you
  close the tab.

**Forget everything**, at the foot of the page **Aircraft**, deletes it all at
once, and **Forget** on the start page one flight. From the tab of a link the
page keeps something only once you tap [**Keep**](#from-the-share-sheet).

It also keeps itself, some 13 MB, to start without a connection, and the
ground, the airspace and the places your routes asked for, a few MB more, until you clear
the browser's data for the site. Safari clears all of this after a week
without a visit. SkyDemon still has your aircraft and routes.

What it sends, and to whom:

- **Import latest SimBrief plan** sends SimBrief your SimBrief user.
- **Plan in SimBrief** opens SimBrief's page with the flight in its address:
  the route, its altitude and departure, the callsign, people, baggage and
  fuel, and the aircraft with its registration or, for one you saved in
  SimBrief, by its ID there, which holds your pilot ID.
- **File on VATSIM** opens VATSIM's form with the flight in its address: the
  route, its altitude, departure and times, and the aircraft with its
  registration, equipment and Mode S address, not who is aboard.
- **Open in Navigraph Charts** opens Charts' app or page with the route in its
  address, with its altitude and first alternate.
- **Send as a link** and **Copy the link** send nothing themselves: the
  [link](#send-it-as-a-link) goes where you send it, with who is aboard.
- **The forecast** asks [Open-Meteo](https://open-meteo.com) for the wind, the
  clouds and the height of 0 °C, and for the air at the ground for the takeoff
  and the landing. It gets your airfields and alternates, to a tenth of a
  degree (up to 4 NM off), so **it can tell which airfields they are**, and
  places near your routes, to half a degree (up to 20 NM off), the altitudes
  and the hours. Not your file, your other points or your aircraft. It sees
  your IP address and may keep such requests in its logs for 90 days.
- **The METARs and TAFs**, with a forecast, for a flight within the next 30
  hours, are [metars.eu](https://metars.eu/)'s. It gets the **codes of your
  airfields and alternates**, and of airports near them, three stations for
  each at most, and, within 3 hours of it, **of airports near your route**, 20
  at most, so it can tell about where the flight goes. It gets nothing else of
  the flight. It sees your IP address, and
  says that it keeps such requests in its logs, with the browser and the time.
- **The chart** comes from the server of
  [open flightmaps](https://www.openflightmaps.org/)
  (`nwy-tiles-api.prod.newaydata.com`), for the [map](#the-map) of each flight
  you open and for where you look on the large one, without a tap. It sees
  your IP address and **which part of the chart you look at, so about where
  the flight goes**, and nothing else of it.
- **Get NOTAMs** sends EasyVFR (`dynam.easyvfr.stream`) the points of the route
  and the alternate, to some 10 m, and the day, not your file, your altitude or
  your aircraft. Once you are signed in, the page sends them **without a tap**
  for each flight you open, until you sign out. EasyVFR knows **who you are**,
  by your account, and sees your IP address. You sign in on its own page,
  `auth.easyvfr.app`.

The forecast is first asked for as you tap **Add forecast**. After that the
page asks Open-Meteo and metars.eu [by itself, too](rules.md#the-web-planner),
for the flight you look at and the others of its trip, but not while the page
is hidden. Turn off **Always add the forecast**, or tap **Forget everything**,
and it waits for your tap again.

GitHub serves the page and so sees your IP address, as every website does, and
SimBrief, VATSIM and EasyVFR see it as you go there. Of a flight GitHub can tell
the part of the world, 20° by 20°, as the page loads the
[ground](#the-highest-ground) there. See also the [privacy
policy](../README.md#privacy-policy).

## How the figures are made

They are for comparing, not for flying: SkyDemon's own figures decide. The
exact rules are in [The web planner](rules.md#the-web-planner).

- **Time and fuel** are your SkyDemon aircraft's, by its rates, speeds and
  burns, from the takeoff to 1,000 ft above the destination, without the
  circuit. At first no wind is counted, so compare the times with each other
  rather than with SkyDemon's.
- **The wind** on the way is that of the American GFS model. At an airfield
  the finest model there counts, and the page names it. SkyDemon, SimBrief and
  MSFS have winds of their own.
- **Airspace is only a hint**, see [Airspace](#airspace) and
  [NOTAMs](#notams), and of the weather on the way no figure counts more than
  the wind. That an altitude is in the list doesn't say it is allowed or safe.

**Sources**, at the foot of a flight, names whose its data is.

Waypoints are called as in the files and SimBrief plans you
[opened](#names-of-waypoints). Else the names of airfields and radio aids come
from [OurAirports](https://ourairports.com), those of reporting points and newer
radio aids, as the frequencies, from [openAIP](https://www.openaip.net),
© openAIP, under
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), those of
Germany's radio aids and waypoints of instrument flight from
[DFS](https://aip.dfs.de/datasets/), © DFS Deutsche Flugsicherung GmbH, under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and those of
towns from [GeoNames](https://www.geonames.org), © GeoNames, under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Germany's obstacles
are DFS's, too. The wind, the
clouds and the height of 0 °C are
[weather data by Open-Meteo.com](https://open-meteo.com/), under the same
licence. METARs and TAFs are those of NOAA's Aviation Weather Center, by
[metars.eu](https://metars.eu/), which says that they aren't for operational
flight use: get your briefing where you always do. NOTAMs are © EasyVFR, by
[NOTAMbriefing.com](https://notambriefing.com). The chart is that of the
[open flightmaps association](https://www.openflightmaps.org/), under its
General Users' License, with the ground of © OpenStreetMap contributors and
NASA's elevations. The airspace in the drawing is © [openAIP](https://www.openaip.net),
under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). The
ground without the chart is made of Copernicus DEM, whose
notice is among the page's [licences](../NOTICE.md#third-party-files).
