# SimBrief

How a SimBrief plan becomes a SkyDemon route, and how the route you last
saved in SkyDemon on this PC opens SimBrief's dispatch page. Filing on
VATSIM is in [Flight plans for VATSIM and MSFS](flight-plans.md), how
the route gets into the avionics in [SkyDemon routes](routes.md). See
also the [README](../README.md) and the [reference](reference.md).

- [Importing from SimBrief](#importing-from-simbrief):
  [checking it is the right plan](#checking-it-is-the-right-plan) and
  [what SkyDemonConnect read of the plan](#what-skydemonconnect-read-of-the-plan)
- [Planning in SimBrief](#planning-in-simbrief)

## Importing from SimBrief

**Import latest SimBrief plan** in the tray menu, or in the EFB app,
fetches the flight plan you last generated in SimBrief and saves it as
a SkyDemon route, for a flight planned in SimBrief, e.g. IFR, to fly
with SkyDemon.

1. Once: choose **Settings → SimBrief user…** in the tray menu and type
   your SimBrief username, or your numeric SimBrief pilot ID. The EFB
   app's [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft) uses it
   too, for the aircraft's equipment.
2. Click **Import latest SimBrief plan** in the tray menu, or tap it in
   the EFB app's card **Plan**. A box, or the card, says which plan it saved
   and how long ago SimBrief made it, e.g.
   `Saved SimBrief's plan EDDK–EDLN, made 3 hours ago, as SimBrief EDDK-EDLN.flightplan`,
   the SID and STAR it left out, its alternate, how the fuel and payload
   went in, and, with SkyDemon routes on, that it is now the route the
   avionics and the EFB app get; the EFB app shows it at once.
3. Open it in SkyDemon, from its Routes folder.

The EFB app's import is the tray's: one runs at a time, either asked
for meanwhile says that your latest plan is being imported, and the card
says the same texts as the box. It needs SkyDemon routes on: with them
off, the card says so, and the tray's still works. Any MSFS package can
ask as the EFB app does, so SkyDemonConnect takes one request every 5
seconds and 20 an hour at most.

The user applies at once. SkyDemonConnect saves it alone in
`%LOCALAPPDATA%\SkyDemonConnect\simbrief-user.txt`, which you may also
write yourself, e.g. with Notepad, the user on its first line that isn't
blank. There is no option for it, as for the openAIP key. Nothing else is
needed: SimBrief's fetcher is public and takes no key.

Each click or tap asks SimBrief, at `www.simbrief.com`, for your latest
plan: the username or pilot ID goes to SimBrief, the plan comes back.
Nothing else is sent, and nothing is sent without a click or a tap, here
or on the EFB app's [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft),
which takes the plan's equipment. The log says that it asked for your
SimBrief user's plan, not the username. The EFB app is told no folder by
a path that holds your Windows user name: Documents is `Documents`, and
SkyDemonConnect's own folder and your profile are named as
`%LOCALAPPDATA%\SkyDemonConnect` and `%USERPROFILE%`.

The plan goes into SkyDemon's Routes folder, `SkyDemon\Routes` in your
Documents folder or the one `-routes` names, also with `-no-route`, as
`SimBrief <departure>-<destination>.flightplan`, e.g.
`SimBrief EDDK-EDLN.flightplan`. The file has the shape of SkyDemon's
own routes, with nothing of SkyDemonConnect's in it. SkyDemonConnect
notes the last 20 files it wrote (fewer of plans with long alternates,
as it keeps the note within 64 KiB), with a checksum of each and the
points of its alternate, in
`%LOCALAPPDATA%\SkyDemonConnect\simbrief-written.json`, and replaces
only one of those, unchanged since. Any other file of that name, e.g.
one saved in SkyDemon since, is never replaced: the plan then goes into
`SimBrief EDDK-EDLN (2).flightplan`, and so on. A box, or the EFB app's
card, says which file it was, or why there is none: no SimBrief user set
up in **Settings → SimBrief user…**, SimBrief not knowing the user
(check it there) or having no plan for it, no connection to SimBrief, or
no Routes folder (save a route in SkyDemon once).

The route holds:

- the departure, SimBrief's navlog's points and the destination, without
  the top of climb and of descent, as SkyDemon's aerodromes, radio aids,
  e.g. VORs, and other points, by their positions. Of an IFR plan, the
  SID's points are left out but its last, where the route goes on, and
  all the STAR's, as SkyDemon plans no procedures and the avionics add
  them when you load them: the point before the STAR's, where it starts,
  stays. SimBrief's navlog tells them by its flags and by the SID's or
  STAR's name it reaches a point by, also where it flags neither the
  SID's last point nor the STAR's start. A SID or STAR the navlog
  doesn't name, reached direct, keeps its points, as the avionics can't
  load it by its name. The box says which they were, e.g.
  `SID LAVAA5 (runway 10R), STAR HELNS5 via SEA`, the runway SimBrief
  planned and the point the STAR starts at, as far as the plan tells
  them, also of a SID straight into a STAR, which starts at the SID's
  last point. A VFR plan keeps every point;
- SimBrief's cruise altitude for every leg, as the route's level: a
  flight level at or above the departure's transition altitude, as
  SimBrief gives it, or without one from 18,000 ft, else in feet;
- the rules: an IFR plan as SkyDemon's IFR+VFR, so that SkyDemon keeps
  its VFR charts, and VFR as VFR. SkyDemonConnect itself takes IFR+VFR as
  IFR, for VATSIM's form, SimBrief's page and MSFS's flight plan, as
  SkyDemon's own routes of those rules;
- the aircraft of SkyDemon's `Aircraft` folder with the registration of
  SimBrief's airframe, whatever its dashes, else none: SimBrief's
  default airframes have registrations of their own, e.g. N040SB, so pick
  your aircraft in SkyDemon then, and save the route there: the alternate
  stays one the avionics don't get, see below;
- with that aircraft, SimBrief's fuel and payload as the route's weight
  and balance, which the EFB app's Load then puts into the aircraft, see
  [Fuel and payload](efb.md#fuel-and-payload);
- with that aircraft, the cruise profile whose true airspeed at the
  route's level is closest to SimBrief's planned cruise airspeed, of two
  as close the first. A profile's airspeed is its own between its
  levels, the lowest's below and the highest's above them, an indicated
  one made true by 2 % per 1000 ft, as for the EFB app's pilot log. The
  box, or the EFB app's card, and the log say which, e.g.
  `Cruise profile: 75 % (25/2500), 125 kt at 6,000 ft against SimBrief's 124 kt`.
  Without SimBrief's airspeed, the route names none: SkyDemonConnect and
  the EFB app then take the aircraft's first profile, as SkyDemon seems
  to, and the box says so where the aircraft has more than one.

The fuel and payload go in as follows, each loading point of the
aircraft in its order, and the box says what went in and what didn't:

- SimBrief's block fuel goes into the tanks, by the words of their names
  as Load tells them apart, e.g. `Main Tanks`, `L_Main` or `Main1` as
  mains: the mains first, then the centre, the auxiliary, the tip and the
  external tanks, then the others, the tanks of a kind by their usable
  fuel, each filled up to it, its capacity less its unusable fuel, as
  SkyDemon loads it. It is in litres at the usual density of the
  aircraft's fuel, e.g. 0.84 kg per litre for a diesel, which the box
  names, e.g. `SimBrief's 100 kg as 119 L at 0.84 kg/L`, or in kg for an
  aircraft whose fuel is by mass, and the first tank's fuel is the
  route's planned fuel, as SkyDemon saves it. What doesn't fit is told,
  not loaded; for a fuel of no known density none is.
- Each of SimBrief's passengers, at SimBrief's weight, takes a seat, a
  front one or the co-pilot's first, then in the aircraft's order, never
  the pilot's: SimBrief counts the crew in the empty weight, so the
  pilot's seat keeps SkyDemon's default, as do loading points of no kind,
  e.g. an avionics bay. The seats are told apart by their names as the
  EFB app's Load tells them: the pilot's is one named so, e.g. `Pilot` or
  `Pilot (Right Front)`, else a front row the pilot sits in, e.g. `Front
seats` or `Pilot and co-pilot`, which passengers then add to, else the
  first row's left seat, e.g. `Row 1 Left`. Without one, the first front
  seat, else the first seat, e.g. `Left Seat`, keeps its weight as the
  pilot's, and the box says so. A pilot's seat that holds nothing, e.g.
  of an aircraft made by Create SkyDemon aircraft of an empty sim, is
  told too: set your weight in SkyDemon. Seats left are empty; passengers without
  a seat are told.
- SimBrief's cargo, its bags and freight, goes into the first baggage
  point, other baggage points empty; without one, it is told.

Without SimBrief's fuel, or its payload, those keep SkyDemon's defaults,
and the box says so: nothing is made up. So they do where SimBrief's
payload isn't its passengers and cargo, as a check that they were read
right.

SimBrief's alternate, if the plan has one, is a second route in the same
file, from the destination to the alternate, as SkyDemon saves a plan of
several flights (see [Routes with several landings](routes.md#routes-with-several-landings)):
by SimBrief's points to the alternate, the STAR's and SID's left out as
for the route itself, at SimBrief's cruise altitude to the alternate,
else the highest of those points, a flight level at or above the
destination's transition altitude, with the route's rules. With
SkyDemon's aircraft its cruise profile is the route's, or, where that
has no airspeed at the alternate's level, the one closest to SimBrief's
cruise airspeed there, and its weight and balance is the route's
payload and the fuel SimBrief plans to be left on landing, or without
that, the tanks as SkyDemon fills them. The box names it, e.g.
`The alternate EDDL is its second route, from EDLN.`, or says why it is
left out, e.g. without a position. Of several alternates, the first is
taken.

The alternate is in the file for SkyDemon, and the EFB app counts it,
e.g. `Route 1 of 2`, but the avionics get only the route itself:
SkyDemonConnect never hands out the alternate's route by itself, not
after landing at the destination, nor for a flight started there, so
nothing done at a route's start happens there for it. It tells the
alternate by its points, which `simbrief-written.json` notes for the
file, so it stays so when you save the file in SkyDemon, e.g. with your
aircraft picked, another payload or the route itself changed; the log
says so:
`route: … route 2 is SimBrief's alternate, as imported: never served by itself`.
Once you move, add or remove a point of the alternate's route in
SkyDemon, it is a route of several as any, see
[Routes with several landings](routes.md#routes-with-several-landings).

The route saved is then the newest one, so SkyDemonConnect hands it to the
route plugin, the EFB app and the GTN like any route saved in SkyDemon. If
another tool, e.g. Navigraph's plugin for the G1000, already loaded
SimBrief's plan there, the MFD asks before replacing it, also at the
route's start unless the tool loaded it as the flight started: answer
**KEEP**. A SimBrief plan imported in MSFS's own EFB is the plan the G1000
loads from the EFB as the flight starts: at the route's start it is
replaced without asking. `-no-route` turns the routes off, for the
avionics, not the import, which only needs SkyDemon's Routes folder.

### Checking it is the right plan

The plan is saved, but the box, or the EFB app's card, starts with a
warning, e.g.
`Check it is the plan you want: it is more than 12 hours old.`, when:

- SimBrief made it more than 12 hours ago, by the PC's clock, as a plan
  for another day may be the latest one in SimBrief; or
- the aircraft stands on the ground in MSFS more than 5 NM from its
  departure, as SkyDemonConnect has it from MSFS, e.g.
  `the aircraft is on the ground 42.3 NM from EDDK, its departure`: not in
  flight, nor without MSFS or a flight.

The log has the warning too. A plan made ahead of the PC's clock counts
as made just now.

### What SkyDemonConnect read of the plan

Some of SimBrief's values, the fuel, the payload, the cruise airspeed,
the procedures and the alternate, are read as SimBrief's documentation
and other tools show them, not yet checked against every plan. So that
you can compare them with SimBrief's own plan, each import writes one
line to the log (**Open log**), e.g.:

```text
simbrief: plan 100002 as read: units lbs; fuel plan_ramp 500, plan_landing 220 (in units); weights pax_count 3, pax_weight 190, cargo 60, payload 630 (in units); initial_altitude 33000 ft, trans_alt 18000 ft, cruise_tas 448 kt; time_generated 1795000000 (2026-11-18 11:06Z); SID ALPHA2 runway 16R, STAR DELTA3 via DELTA; alternate KCCC, cruise_altitude 9000 ft, 3 fixes, STAR HOTEL1 via GOLFF
```

It names SimBrief's fields as SimBrief's plan has them: the weights'
units (`kgs` or `lbs`), the block fuel and the fuel on landing, the
passengers, each one's weight, the cargo and the payload, all in
those units, the cruise altitude and the departure's transition
altitude in feet, the cruise's true airspeed in knots, when SimBrief
made the plan, in UTC, the SID with its runway, the STAR with the
point it is joined at, and the alternate, `-` for what the plan
doesn't give. It never names your SimBrief user. If a value differs
from SimBrief's plan, please
[report it](https://github.com/saschagrunert/skydemon-connect/issues/new/choose)
with the line.

## Planning in SimBrief

1. Click **Plan in SimBrief…** in the tray menu, or tap **Plan in
   SimBrief** in the EFB app, next to File on VATSIM: SimBrief's dispatch
   page opens in the PC's default browser, filled in with the same plan
   as [VATSIM's form](flight-plans.md#filing-on-vatsim).
2. Sign in to your own SimBrief (Navigraph) account there if asked, check
   the plan and press Generate.

The plan is in the page's link, so the browser sends it to
SimBrief, Navigraph's service, as it opens the page, as it sends VATSIM's
to VATSIM; nothing is planned until you press Generate. Navigraph Charts
then imports the plan from SimBrief (Flights → Import from SimBrief).

The link gives SimBrief:

- the departure and the destination, as ICAO codes, left out for ZZZZ;
- the aircraft's ICAO type, left out without one: SimBrief then asks;
- the registration of SkyDemon's aircraft, as `reg`, e.g. `D-EXXX`: left
  out unless it is letters and digits, at most 7, with at most two dashes
  between them;
- the callsign, left out without a registration or for one over 7
  characters, which SimBrief doesn't need: you can type one in there;
- the passengers, as `pax`: those the route's weight and balance in
  SkyDemon seats besides the pilot, also none, told apart by the seats'
  names as the [import](#importing-from-simbrief) does. A seat holding 1
  kg or more is one; a row of seats, e.g. `Rear seats`, as many as its
  weight is of SimBrief's 79 kg, at least one and no more than it seats;
  the front row the pilot sits in, those besides the pilot, a second
  person only over 138 kg, so that a heavy pilot alone isn't two. Left
  out for a route without seats;
- the cruising altitude in feet, also for a flight level;
- the rules, VFR or IFR, as `flightrules`, which SimBrief's public
  documentation doesn't list: whether it takes them isn't verified, so
  check them on the page;
- the off-block date and time, in UTC, as for VATSIM, also the next day
  past midnight UTC;
- the same points as VATSIM's route, without its leading DCT and with
  positions to the second, e.g. `503338N0071029E`: two points in the
  same minute but not the same second are both kept, where VATSIM's
  route keeps one.

`reg` and `pax` are the names SimBrief's API documentation gives;
whether the dispatch page takes the registration over the airframe's,
and what it plans for no passengers, which SimBrief's forum reports may
be a random load, isn't verified: check both on the page. The cargo,
SkyDemon's baggage, isn't given: SimBrief's documentation shows it as
e.g. `5.0`, which may be thousands of kg or pounds, but which isn't
verified, and a wrong unit would be a thousand times off. SimBrief plans
the rest itself, e.g. the alternate, the fuel and the speed, and may
change the altitude, e.g. 2300 ft to 3500 ft. Its own prefile on VATSIM
takes its plan's values, with the equipment and the registration of
SimBrief's airframe for the type and the points without DCT between
them. To file on VATSIM, use **File on VATSIM**: it takes
the equipment and the registration of SkyDemon's aircraft, SkyDemon's
times, the fuel's endurance and the altitude. Plan in SimBrief is for
SimBrief's plan and Navigraph Charts; a SimBrief airframe set up for the
aircraft makes SimBrief's own prefile closer. A second tap within 5
seconds doesn't open the same page again, as for VATSIM's form.
