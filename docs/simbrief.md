# SimBrief

How a SimBrief plan becomes a SkyDemon route, and how the route you last
saved in SkyDemon on this PC opens SimBrief's dispatch page. Filing on
VATSIM is in [Flight plans for VATSIM and MSFS](flight-plans.md), how
the route gets into the avionics in [SkyDemon routes](routes.md). See
also the [README](../README.md) and the [reference](reference.md).

- [Importing from SimBrief](#importing-from-simbrief):
  [new plans by themselves](#new-plans-by-themselves),
  [checking it is the right plan](#checking-it-is-the-right-plan) and
  [what SkyDemonConnect read of the plan](#what-skydemonconnect-read-of-the-plan)
- [Planning in SimBrief](#planning-in-simbrief)

## Importing from SimBrief

**Import latest SimBrief plan** in the tray menu, or in the EFB app,
fetches the flight plan you last generated in SimBrief and saves it as
a SkyDemon route, for a flight planned in SimBrief, e.g. IFR, to fly
with SkyDemon.

1. Once: choose **Settings…** in the tray menu and type your SimBrief
   username, or your numeric SimBrief pilot ID, in **SimBrief user**. The EFB
   app's [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft) uses it
   too, for the aircraft's equipment.
2. Click **Import latest SimBrief plan** in the tray menu, or tap it in
   the EFB app's card **Plan**. A balloon, or a box where the text doesn't
   fit one whole or starts with a warning, or the card, says which plan
   it saved and how long ago SimBrief made it, e.g.
   `Saved SimBrief's plan EDDK-EDLN, made 3 hours ago, as SimBrief.flightplan`,
   the SID and STAR it left out, its alternate, and, with SkyDemon routes
   on, that it is now the route the avionics and the EFB app get; the EFB
   app shows it at once.
3. Open it in SkyDemon, from its Routes folder.

The EFB app's import is the tray's: one runs at a time, either asked
for meanwhile says that your latest plan is being imported, and the card
says the same texts as the tray. It needs SkyDemon routes on: with them
off, the card says so, and the tray's still works. Any MSFS package can
ask as the EFB app does, so SkyDemonConnect takes one request every 5
seconds and 20 an hour at most.

The user applies at once. SkyDemonConnect saves it alone in
`%LOCALAPPDATA%\SkyDemonConnect\simbrief-user.txt`, which you may also
write yourself, e.g. with Notepad, the user on its first line that isn't
blank. There is no option for it, as for the openAIP key. Nothing else is
needed: SimBrief's fetcher is public and takes no key.

Each click or tap asks SimBrief, at `www.simbrief.com`, for your latest
plan: the username or pilot ID goes to SimBrief, with SkyDemonConnect's
version as the user agent, the plan comes back. Nothing else is sent,
here, on the EFB app's [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft),
which takes the plan's equipment, and as SkyDemonConnect looks for
[new plans by itself](#new-plans-by-themselves). The log says that it
asked for your SimBrief user's plan, not the username. The EFB app is
told no folder by a path that holds your Windows user name: Documents is
`Documents`, and SkyDemonConnect's own folder and your profile are named
as `%LOCALAPPDATA%\SkyDemonConnect` and `%USERPROFILE%`.

The plan goes into SkyDemon's Routes folder, `SkyDemon\Routes` in your
Documents folder or the one `-routes` names, also with `-no-route`, as
`SimBrief.flightplan`, always the same file, as the GTN's `SKYDEMON`:
each import, yours or [by itself](#new-plans-by-themselves), replaces
it, written whole before it takes the name. To keep a plan, save it in
SkyDemon under another name (**Save As**): changes you save into
`SimBrief.flightplan` itself are replaced by the next SimBrief plan
imported, which keeps them as `SimBrief (your changes).flightplan`
first; importing the same plan again asks first, see
[New plans by themselves](#new-plans-by-themselves). Its routes are
named after the plan's airports, e.g. `SimBrief EDDK-EDLN` in the EFB
app and SkyDemonConnect's log, as SkyDemonConnect noted them as it wrote
the file. The file has the shape
of SkyDemon's own routes, with nothing of SkyDemonConnect's in it. The
`SimBrief <departure>-<destination>.flightplan` files, e.g.
`SimBrief EDDK-EDLN.flightplan`, that earlier versions wrote are yours
now: SkyDemonConnect leaves them as they are, so delete them in
SkyDemon or Explorer if you don't need them.

SkyDemonConnect notes the files it wrote (the last 20, fewer of plans
with long alternates, as it keeps the note within 64 KiB), with a
checksum of each and the points of its alternate, in
`%LOCALAPPDATA%\SkyDemonConnect\simbrief-written.json`: a file of those
unchanged since is its own, not a route you saved, which counts for
[new plans by themselves](#new-plans-by-themselves) and for the cruise
profile. Once you save `SimBrief.flightplan` in SkyDemon, it is your
route, until the next import. A balloon, or a box where the text doesn't
fit one whole or starts with a warning, or the EFB app's card, says that
it saved the file, or why it didn't, which the tray says in a box: no
SimBrief user set up in **Settings…**, SimBrief not knowing the user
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
- SimBrief's cruise altitude for every leg, as the route's level: in
  feet where the plan's ICAO route says so, e.g. `N0100A045`; else a
  flight level above the departure's transition altitude, as SimBrief
  gives it, and from 18,000 ft (FL180) on; without the transition
  altitude, a flight level where the ICAO route says so, e.g.
  `N0110F100` for FL100, and from FL180 on, else in feet;
- the rules: an IFR plan as SkyDemon's IFR+VFR, so that SkyDemon keeps
  its VFR charts, and VFR as VFR. SkyDemonConnect itself takes IFR+VFR as
  IFR, for VATSIM's form, SimBrief's page and MSFS's flight plan, as
  SkyDemon's own routes of those rules;
- the aircraft of SkyDemon's `Aircraft` folder with the registration of
  SimBrief's airframe, whatever its dashes and case. Of none with it, as
  for SimBrief's default airframes, which have registrations of their
  own, e.g. N040SB, the only aircraft of the airframe's type itself, not
  of its model, and the box says so; else none: pick your aircraft in
  SkyDemon then, and save the route there: the alternate stays one the
  avionics don't get, see below. The log names the aircraft taken and
  why. Of several with it, e.g. one for each aircraft MSFS has of it:
  - the one whose type is the airframe's ICAO type, e.g. C182, whatever
    its case; of several, the first by its file's name, which the box
    says, e.g.
    `The route has SkyDemon's Cessna 182, the first of its 2 aircraft of D-EGRU of type C182: pick yours in SkyDemon if it isn't.`;
  - else the only one of its model, by its type or its name. One model
    has the same three digits or more, e.g. a T182 for a C182. Or it is
    of one maker, by the first letter, with two digits or more of one
    within the other's, e.g. a `Cessna T182T` for a C82T, or a
    `Beechcraft Bonanza G36` for a BE36. A name's maker is that of its
    first word or of its word with the digits: a
    `Piper PA-31 Navajo Chieftain` is no C310. So a T182 is no C82T by
    its type, of another first letter, but by a name such as
    `Cessna T182T`. A name's avionics make no model: three digits or
    more after a G, e.g. G1000, nor digits after a GTN or GNS, e.g.
    GTN 650, nor an engine's power, e.g. 180 hp. Never a BE36 for a C182,
    nor a PA20 for a BE20. The log says why, e.g.
    `aircraft "Cessna T182T" (D-EGRU), T182 like the plan's C182, of 2 with D-EGRU`;
  - else the first by its file's name, which the box says, e.g.
    `The route has SkyDemon's Beechcraft Bonanza, the first of its 2 aircraft of D-EGRU, as none is of type C182: pick yours in SkyDemon if it isn't.`;
- with that aircraft, the cruise profile of the newest route you saved
  in SkyDemon's Routes folder with it, by its name and registration, as
  SkyDemon tells its aircraft apart, that names one of its profiles, by
  the files' times, the way you plan, e.g.
  `Cruise profile: 75 % (25/2500), 125 kt at 6,000 ft, as your newest route with Diamond DA40D (D-EXXX)`.
  SkyDemonConnect reads only the start of your 50 newest routes, for
  their aircraft and cruise profile, not those OneDrive keeps in the
  cloud only, which it would have to download, and leaves out
  `SimBrief.flightplan` as it wrote it, as for
  [new plans](#new-plans-by-themselves); the log names the route. Without
  one, the profile whose true airspeed at the route's level is closest
  to SimBrief's planned cruise airspeed, of two as close the first, e.g.
  `Cruise profile: 65 % (23/2300), 118 kt at 6,000 ft, closest to SimBrief's 124 kt`.
  A profile's airspeed is its own between its levels, the lowest's below
  and the highest's above them, an indicated one made true by 2 % per
  1000 ft, as for the EFB app's pilot log. The box, or the EFB app's
  card, and the log say which. Without either, the route names none:
  SkyDemonConnect and the EFB app then take the aircraft's first
  profile, as SkyDemon seems to, and the box says so where the aircraft
  has more than one;
- with that aircraft, SimBrief's block fuel and payload as the route's
  weight and balance, each of the aircraft's loading points in its
  order, and the planned fuel of its first tank, as SkyDemon saves a
  route. Where the tanks hold different amounts, how SkyDemon takes a
  planned fuel of the first alone isn't confirmed, and the log says so:
  `simbrief: the route's weight and balance: the tanks hold different amounts, so PlannedFuel is the first tank's, …`.
  So the EFB
  app's [Load](efb.md#fuel-and-payload) and the
  [cockpit set-up](cockpit-setup.md#fuel-and-payload) have them
  at once. Change them in SkyDemon and save the route there as ever.
  SimBrief's fuel and weights are in its plan's units, kg or lb, and
  SkyDemonConnect takes them so:
  - the block fuel, `plan_ramp`, in litres by the density of the
    aircraft's fuel, e.g. 0.72 kg/L for avgas, or in kg for an aircraft
    whose fuel SkyDemon measures by mass. It goes into the tanks by their
    names, the main tanks first, then the center, aux, tip and external
    ones, then the others, those of a kind by their capacity, each up to
    it, its unusable fuel among it, as SkyDemon's own full tanks hold
    it, then those of the kind without a capacity, alike, which take all
    that is left. SimBrief's fuel is usable fuel, while SkyDemon's tanks
    hold their unusable fuel too, so that of the aircraft's tanks goes in
    on top, and SkyDemon's endurance is SimBrief's, e.g.
    `108 kg (150 L) plus its 11.4 L unusable`. More than the tanks hold
    is left out, and the box says so, e.g.
    `SimBrief's fuel is more than the tanks hold: they are full, 200 L.`;
  - the passengers, `pax_count` of `pax_weight` each, onto the seats,
    told apart by their names as for
    [Planning in SimBrief](#planning-in-simbrief), the front ones first,
    a row of seats as many as it seats. Whether the pilot is one of them
    depends on SimBrief's empty weight, `oew`, against the empty weight
    of SkyDemon's aircraft:
    - SimBrief's 50 kg or more heavier: it holds the crew, so the
      passengers are besides the pilot, whose seat keeps the pilot's
      weight SkyDemon has, e.g. `2 passengers of 80 kg besides the pilot`.
      Of a front row the pilot sits in, that is the row's weight less
      those it seats besides the pilot, of 79 kg each, as for
      [Planning in SimBrief](#planning-in-simbrief). An empty weight that
      holds two crew is taken so too: the second isn't on a seat, so
      add them in SkyDemon. Changing the empty weight of SkyDemon's
      aircraft so that it is 50 kg or more below SimBrief's, or no
      longer, switches between this and the next;
    - else, as SimBrief's GA airframes have it, its empty weight is
      without the pilot, and the first passenger is the pilot, on the
      pilot's seat at SimBrief's weight, the others on the other seats,
      e.g. `1 passenger of 80 kg, the pilot` or
      `3 passengers of 80 kg, the pilot among them`: so the seats and
      baggage hold SimBrief's payload. A plan without passengers leaves
      the pilot's seat at SkyDemon's weight, as a flight needs a pilot,
      and the box says so; so it does where SimBrief's plan, or
      SkyDemon's aircraft, gives no empty weight, which is taken so too.

    Passengers left over sit on the last seat, the pilot's without
    another, so that the route's mass stays SimBrief's for SkyDemon's
    weight and balance, and the box says so; without seats they are
    left out, which it says too;

  - the bags and freight, `cargo`, onto the baggage points in their
    order, the first taking all of it, as SkyDemon's aircraft have no
    limit for their loading points (one SkyDemon may keep as a point's
    `Capacity` is taken, but isn't known). More than the points hold
    goes onto the last, and the box says so; without a baggage point it
    is left out, which it says too;
  - any other loading point keeps SkyDemon's default.

  The box and the log say what was taken, in SimBrief's units and in
  those SkyDemon shows the aircraft's fuel in, e.g.
  `Fuel and payload from SimBrief: 108 kg (150 L), 2 passengers of 80 kg, the pilot among them, 30 kg of baggage.`
  Where SimBrief's plan doesn't give the fuel or the payload, gives them
  in units other than kg or lb, or its payload isn't its passengers and
  cargo, or the fuel can't be loaded, e.g. of no known density, that
  part is SkyDemon's default, as for a route planned there from scratch,
  and the box says so, e.g.
  `Payload: SkyDemon's defaults, as SimBrief's plan gives no payload.`
  Without the aircraft, the route has no weight and balance;

- SimBrief's off-block time, the Departure its plan shows, else its
  planned takeoff time, as the route's departure time, as SkyDemon saves
  it, in UTC, as SkyDemon shows it; the alternate's route has none.

SimBrief's alternate, if the plan has one, is a second route in the same
file, from the destination to the alternate, as SkyDemon saves a plan of
several flights (see [Routes with several landings](routes.md#routes-with-several-landings)):
by SimBrief's points to the alternate, the STAR's and SID's left out as
for the route itself, at SimBrief's cruise altitude to the alternate,
else the highest of those points, a flight level above the
destination's transition altitude, or from 18,000 ft on, with the
route's rules. With
SkyDemon's aircraft it has the route's payload, and SimBrief's fuel on
landing at the destination, `plan_landing`, loaded as the block fuel
is, else, without it, the block fuel, which the box says. Its cruise
profile is the route's, or, where that
has no airspeed at the alternate's level, the one closest to SimBrief's
cruise airspeed there. The box names it, e.g.
`The alternate EDDL is its second route, from EDLN.`, or says why it is
left out, e.g. without a position. Of several alternates, the first is
taken.

The alternate is in the file for SkyDemon, and the EFB app counts it,
e.g. `Route 1 of 2`, but the avionics get only the route itself:
SkyDemonConnect keeps the alternate out of the avionics even after
landing at the destination or starting a flight there. It recognises
the alternate by its start and end in `simbrief-written.json`. If
another program holds that file open, SkyDemonConnect keeps the route
it served from the file, or else serves only the first route under the
file's name, and keeps trying to read the record.
A missing or damaged file leaves the alternate an ordinary route until
the record is restored. SkyDemonConnect checks for that change even
if you haven't saved the route again. It still recognises the alternate
when you save the file in SkyDemon,
e.g. with your aircraft picked, another payload or the route itself
changed, also as SkyDemon moves the alternate's points to its own
positions of them, or with a point added between; the log says so:
`route: … route 2 is SimBrief's alternate, as imported: never served by itself`.
Once you move the start or the end of the alternate's route more than
1 NM in SkyDemon, it is a route of several as any, see
[Routes with several landings](routes.md#routes-with-several-landings),
as it is in a copy you save under another name. An alternate that is
the departure, e.g. EDDK to EDLN with the alternate EDDK, stays
withheld while it still ends at EDDK, so to fly back, save the return
route in a file of its own.

The route saved is then the newest one, so SkyDemonConnect hands it to the
route plugin, the EFB app and the GTN like any route saved in SkyDemon. If
another tool, e.g. Navigraph's plugin for the G1000, already loaded
SimBrief's plan there, the MFD asks before replacing it, also at the
route's start unless the tool loaded it as the flight started: answer
**KEEP**. A SimBrief plan imported in MSFS's own EFB is the plan the G1000
loads from the EFB as the flight starts: at the route's start it is
replaced without asking. `-no-route` turns the routes off, for the
avionics, not the import, which only needs SkyDemon's Routes folder.

### New plans by themselves

While SkyDemonConnect runs with a SimBrief user set up, it imports a new
plan of yours by itself, as **Import latest SimBrief plan** does, so that
a plan you generate in SimBrief is in SkyDemon without a click, also one
you generated before starting MSFS; not one made from your SkyDemon
route by [Plan in SimBrief](#planning-in-simbrief), which stays in
SimBrief, see below. **Import new SimBrief plans** in
**Settings…** turns it off and on, at once; while off, the settings file
has `no-simbrief-auto=true`.

It asks SimBrief for your latest plan at once as it starts, and as MSFS
connects, then every minute while MSFS is connected, and every 5 minutes
without it, e.g. while you plan with SkyDemon open, as each request
fetches the whole plan; and every 30 seconds for 30 minutes after
**Plan in SimBrief** opened SimBrief's page, from the tray or the EFB
app, and for 2 minutes after the EFB app first asks in a flight.
**Check SimBrief now** in the tray menu asks at once, and a balloon
says what it found, e.g.
`No new SimBrief plan: your latest, EDDK-EDLN, made 3 hours ago, was looked at before.`,
also that a plan waits, isn't new, or that `SimBrief.flightplan` keeps
your changes; with **Import new SimBrief plans** off, it imports your
latest plan as **Import latest SimBrief plan** does. It asks once at a
time, and after a request that failed, e.g. offline, waits longer each
time, from a minute up to an hour, until **Plan in SimBrief**, a
SimBrief user changed, **Import new SimBrief plans** ticked again, MSFS
connecting or **Check SimBrief now**. SimBrief having no plan yet is no
failure. Where SimBrief doesn't know your SimBrief user or refuses it, a
warning balloon, `SimBrief plans not imported`, says why, once for each
user and reason, until a request gets through or the SimBrief user
changes or is removed. The log says nothing of a look that finds the
plan seen last again.

It notes the plan seen last, by SimBrief's ID of it, when SimBrief made
it and a hash of your SimBrief user, in
`%LOCALAPPDATA%\SkyDemonConnect\simbrief-seen.json`, also of
an import of yours. While that file is there but can't be read, e.g. as
another program has it open, it imports none by itself, which a warning
balloon, `SimBrief plans not imported`, says once, tries again as after a
failed request, and adds what it notes meanwhile once it can; a damaged
one it begins anew. It imports a plan once it is saved, by these rules:

- Only a plan SimBrief made after the plan seen last, at most 12 hours
  ago, is imported, or, planned ahead, e.g. the evening before, one made
  at most 36 hours ago whose off-block time (SimBrief's `sched_out`,
  else its takeoff time) is at most 36 hours ahead or passed at most 2
  hours ago:
  the log says why, e.g.
  `simbrief: a new plan … made 13 hours ago, its off-block time 09:00Z still ahead: importing it by itself`.
  One SimBrief made before you last saved a route in
  SkyDemon's Routes folder, by the file's time, isn't, so that your
  route stays the newest. The files SkyDemonConnect wrote don't count,
  unless you saved over them in SkyDemon: `SimBrief.flightplan` saved
  there counts as your route, so a plan made before that isn't imported,
  but one made after replaces it. A plan SimBrief dates more than 5
  minutes ahead of the PC's clock counts as made now, which the log
  says; the 12 and 36 hours, and the 2 hours after the off-block time,
  are 5 minutes more.
- A plan made from your SkyDemon route by **Plan in SimBrief**, from the
  tray or the EFB app, isn't imported by itself: it stays in SimBrief
  only, e.g. for BeyondATC or Navigraph Charts, which read SimBrief's
  plan, and your route stays the newest, which the avionics and the EFB
  app get. Such a plan has the departure and the destination SimBrief's
  page was given, whatever its aircraft, and SimBrief made it after the
  page opened, or up to 5 minutes before by SimBrief's clock, and at most
  12 hours after. Each plan left so starts those 12 hours anew, from when
  SimBrief made it, or from its off-block time if later: so a plan
  generated again in the morning for one made the evening before, e.g.
  for fresh weather, stays in SimBrief too. The hours count by when
  SimBrief made the plan, not when SkyDemonConnect looks, so a plan made
  from the page the evening before stays in SimBrief also when looked at
  in the morning. A plan of another departure or destination, e.g.
  changed in SimBrief, of another SimBrief user than the one set up as
  the page opened, or of a route whose departure or destination has no
  ICAO code, which SimBrief isn't given, is imported as usual, by these
  rules. SkyDemonConnect notes each route the page opened with, its
  departure and destination, when the page opened and a hash of your
  SimBrief user, in `simbrief-seen.json` too, so that this holds after a
  restart,
  also for a route sent before another, e.g. EDDK-EDLN generated again
  after **Plan in SimBrief** for the way back: it keeps those of the last
  48 hours, from the page or the last plan left, 20 at most. Such a plan
  is then seen, and told once: in an information balloon, not a warning,
  or, while MSFS runs, the EFB app's notification, and on its card
  **Plan**, e.g.
  `SimBrief's plan EDDK-EDLN, made from your SkyDemon route, wasn't imported: your route stays. Import latest SimBrief plan brings it in.`,
  which **Check SimBrief now** says again while the plan is at most 12
  hours old, or planned ahead; the log says so too
  (`simbrief: plan … not imported by itself: made from the route sent to SimBrief's page at 10:05Z, …`).
  A balloon or notification not shown yet as SkyDemonConnect quits isn't
  kept for the next start: the log has it.
  A newer plan made from it, e.g. generated again with more fuel, is told
  anew. **Import latest SimBrief plan** imports it, as any plan, and so
  does **Check SimBrief now** with **Import new SimBrief plans** off.
  Once you import such a plan yourself, it is your newest route: later
  plans of that route are imported as any new plan, until you use
  **Plan in SimBrief** again; the log says so
  (`simbrief: plan … imported, so later plans of the route sent at 10:05Z are imported as any new plan`).
- The same rules apply without a plan seen before, as at the first
  start, after the SimBrief user changed, also while SkyDemonConnect
  didn't run (the plan seen last is then another user's), and once
  **Import new SimBrief plans** is ticked again: a plan you generated
  before starting SkyDemonConnect, e.g. on your phone, is imported.
- In flight, or while the aircraft moves on the ground at 30 kt or more,
  e.g. taking off or landing, a new plan waits, which the log says once
  (`simbrief: plan … waits for the end of the flight`), and is imported
  once the aircraft is on the ground below that, e.g. taxiing in, or the
  flight ended, e.g. in MSFS's menu or closed, if it is still your
  latest: a plan that waits is looked at again every 30 seconds, without
  asking SimBrief, by the same rules. A newer one made meanwhile takes
  its place. In flight counts only once MSFS placed the aircraft: as it
  loads a flight, it reports a position in the air that stands still,
  which isn't a flight yet. Until MSFS tells of the flight and placed
  the aircraft, e.g. as it loads the flight, or connects after a
  restart of SkyDemonConnect in flight, a plan waits too, which the log
  says once (`simbrief: plan … waits until the aircraft is placed`), up
  to 2 minutes without a flight, e.g. in MSFS's menu. So does a plan its
  first look finds before MSFS connected, up to 30 seconds after the
  start, as the log and **Check SimBrief now** say
  (`… waits up to 30 seconds for MSFS to connect`): a SkyDemonConnect
  started in flight doesn't import mid-air. A
  flight that starts on the ground at an airport, the aircraft standing
  or taxiing, imports it at once.
- An import of yours, from the tray or the EFB app, goes first: it ends
  a look of SkyDemonConnect's running and imports your latest plan, as
  always. A new plan SkyDemonConnect couldn't save, e.g. as Controlled
  folder access blocks the write, is tried again as a failed request
  is, waiting longer each time, and a warning balloon,
  `SimBrief plan not imported`, says why once for the plan,
  `Couldn't save the plan to SkyDemon's Routes folder: …`, or, where
  Controlled folder access may have blocked it, `Couldn't save the plan.`
  and how to allow SkyDemonConnect, until it is saved, imported
  otherwise, e.g. from the tray, or the SimBrief user changes or is
  removed. So is one found while `simbrief-written.json` is there but
  can't be read, e.g. as another program has it open, as
  SkyDemonConnect can't tell then whether you changed
  `SimBrief.flightplan`. Without the Routes folder, e.g. before you
  saved a route in SkyDemon, a new plan is tried again at each look,
  without waiting longer and without a balloon: the log says so once,
  and **Check SimBrief now** says how to make the folder, or that it
  can't be read, e.g. denied.
- SkyDemonConnect doesn't save the plan `SimBrief.flightplan` holds
  already again, by SimBrief's ID of it and when SimBrief made it, once
  you changed that file since, e.g. saved it in SkyDemon with another
  level: yours is kept, which the log says once for the plan while
  SkyDemonConnect runs
  (`simbrief: SimBrief.flightplan keeps the changes to plan …`), and
  **Check SimBrief now** says, e.g.
  `SimBrief.flightplan keeps your changes: SimBrief's plan LOWI-LIPB is imported again only when you generate a new one in SimBrief.`
  **Import latest SimBrief plan** asks instead, in a box with **Yes** and
  **No** in the tray, on the card **Plan** in the EFB app, e.g.
  `SimBrief's plan LOWI-LIPB is already imported as SimBrief.flightplan, and you changed it in SkyDemon since (e.g. fuel or payload). Replace it with SimBrief's plan?`
  Replacing it saves SimBrief's plan as an import does, its fuel and
  payload too, your changed route kept first as a copy, as below, and
  the log says it was your answer
  (`simbrief: plan … replaced SimBrief.flightplan, as the pilot answered`).
  **No**, the box's default, **Keep mine**, or no answer in the EFB app
  within about 2 minutes keeps yours, which the log says; the tray's box
  waits for your answer. A newer plan seen meanwhile, e.g. imported by
  SkyDemonConnect, or the SimBrief user changed, replaces nothing:
  import again. Nor does **Yes** while another import runs, e.g. the EFB
  app's, which the box after says: import again once it is done. With
  **Import new SimBrief plans** off, **Check SimBrief now** doesn't ask:
  it keeps yours and says so.
- A newer plan from SimBrief replaces the file, as ever, also once you
  changed it, by itself or by an import of yours, which doesn't ask, but
  SkyDemonConnect first keeps your changed route as
  `SimBrief (your changes).flightplan` in the same folder, written as
  `SimBrief.flightplan` is, and the log, the balloon or the card say so,
  e.g.
  `Saved SimBrief's new plan EDDK-EDLN as SimBrief.flightplan. Your changed route is kept as SimBrief (your changes).flightplan.`
  It replaces an older copy of its own. If you edited the copy, another
  file has that name or the copy is only in the cloud, SkyDemonConnect
  tries `SimBrief (your changes 2).flightplan` and so on, up to 99.
  With all 99 taken it replaces the oldest local copy. If no copy
  is available locally, the import stops. The copy keeps the time you
  saved your route, capped at two seconds before the import so a clock
  that's ahead can't make it the newest route.
  SkyDemonConnect notes the copy as its own file, as `SimBrief.flightplan`: so
  it isn't your newest route, neither for the avionics and the EFB app,
  which get SimBrief's new plan, nor for the next plan, which it doesn't
  hold up, until you save it in SkyDemon. A route another program, e.g.
  SkyDemon, holds open for a moment is read again for about a second, as
  is `simbrief-written.json`. If that file is missing, damaged or has no
  entry for the route, e.g. after syncing routes to another PC, the route
  is kept too. Until you close it, SkyDemonConnect remembers the
  checksum of its last import. It skips the copy if the route still
  matches, even if it couldn't write the record. If SkyDemonConnect
  can't write the copy or still can't read the route or the record, it
  stops the import and warns you, e.g.
  `Couldn't keep your changes, so SimBrief's plan isn't saved: …`, or,
  where Controlled folder access may have blocked it,
  `Couldn't keep your changes.` and how to allow SkyDemonConnect.

It saves as **Import latest SimBrief plan** does, into
`SimBrief.flightplan`. A balloon says so, e.g.
`Saved SimBrief's new plan EDDK-EDLN as SimBrief.flightplan.`; while MSFS
runs, a notification of the EFB app does instead. That, a plan made from
your route left in SimBrief, see above, and the warnings of a plan it
couldn't import, are all its own looks tell: that a plan waits, isn't
new, or that yours is kept, only the log says, and **Check SimBrief
now**. The EFB app's card **Plan** says, for 30 minutes, what
was saved, after `New in SimBrief:`. The log says so (`simbrief:
imported plan … by itself as …`), or why a plan isn't imported, e.g.
`not imported: a route saved since is newer`.

### Checking it is the right plan

The plan is saved, but the box, or the EFB app's card, starts with a
warning, e.g.
`Check it is the plan you want: it is more than 12 hours old.`, when:

- SimBrief made it more than 12 hours ago, by the PC's clock, as a plan
  for another day may be the latest one in SimBrief, but not one
  SkyDemonConnect imports by itself as planned ahead, see
  [New plans by themselves](#new-plans-by-themselves): made at most 36
  hours ago, its off-block time at most 36 hours ahead or passed at most
  2 hours ago, e.g. planned the evening before; or
- the aircraft stands on the ground in MSFS more than 5 NM from its
  departure, as SkyDemonConnect has it from MSFS, e.g.
  `the aircraft is on the ground 42 NM from EDDK, its departure`: not in
  flight, nor without MSFS or a flight.

The log has the warning too. A plan made ahead of the PC's clock counts
as made just now.

### What SkyDemonConnect read of the plan

Some of SimBrief's values, the fuel and the weights, the cruise
airspeed, the times, the procedures and the alternate, are read as
SimBrief's documentation and other tools show them, not yet checked
against every plan. So that you can compare them with SimBrief's own
plan, each import writes one line to the log (**Open log**), e.g.:

```text
simbrief: plan 100002 as read: initial_altitude 33000 ft, atc level -, trans_alt 18000 ft, cruise_tas 448 kt; time_generated 1795000000 (2026-11-18 11:06Z); sched_out 1795003000, sched_off 1795003600 (2026-11-18 11:56Z); SID ALPHA2 runway 16R, STAR DELTA3 via DELTA; alternate KCCC, cruise_altitude 9000 ft, 3 fixes, STAR HOTEL1 via GOLFF; units lbs; fuel plan_ramp 500, plan_landing 220 (in units); weights oew 2400, pax_count 3, pax_weight 190, cargo 60, payload 630 (in units)
```

It names SimBrief's fields as SimBrief's plan has them: the cruise
altitude and the departure's transition altitude in feet, the cruise's
true airspeed in knots, when SimBrief made the plan and the off-block
and takeoff times it plans, with the route's departure time of them, in
UTC, the SID with its runway, the STAR with the point it is joined at,
the alternate, and then the units of the fuel and the weights, the
block fuel and the fuel on landing, the aircraft's empty weight, the
passengers, each one's weight, the bags and freight and the payload,
`-` for what the plan doesn't give. `atc level` is SkyDemonConnect's
name for the level the plan's ICAO route starts with, e.g. `F100` or
`A045`. It never names your SimBrief user. If a value differs from
SimBrief's plan, please
[report it](https://github.com/saschagrunert/skydemon-connect/issues/new/choose)
with the line.

## Planning in SimBrief

1. Click **Plan in SimBrief…** in the tray menu, or tap **Plan in
   SimBrief** in the EFB app, next to File on VATSIM: SimBrief's dispatch
   page opens in the PC's default browser, filled in with the same plan
   as [VATSIM's form](flight-plans.md#filing-on-vatsim).
2. Sign in to your own SimBrief (Navigraph) account there if asked, check
   the plan and press Generate.

Of a file of several routes, one for each flight of a plan with
[several landings](routes.md#routes-with-several-landings), the page is
filled in with the route handed out, unless you pick another: so you can
plan the second flight, e.g. for BeyondATC, before you fly the first,
wherever the aircraft stands. In the tray menu, **Plan in SimBrief** is
then a submenu of the file's routes, e.g.
`Route 1: EDMK-EDNV (handed out)` and `Route 2: EDNV-EDMK`; in the EFB
app, a row of them below its buttons, e.g. **1 EDMK-EDNV** and
**2 EDNV-EDMK**, picks the route **Plan in SimBrief** and **File on
VATSIM** open with, the route handed out at first, see
[The EFB app](efb.md#what-the-page-shows). The page then has that
route's points, altitude, rules, passengers, fuel, baggage and departure
time; the avionics, the EFB app's route and the GTN keep the route
handed out. SimBrief's alternate as imported isn't offered, as it is
never planned by itself; the log says which route opened, e.g.
`route: SimBrief's dispatch page opened for the tray, route 2 of 3 (EDNV-EDMK)`.

The plan is in the page's link, so the browser sends it to
SimBrief, Navigraph's service, as it opens the page, as it sends VATSIM's
to VATSIM; nothing is planned until you press Generate. Navigraph Charts
then imports the plan from SimBrief (Flights → Import from SimBrief).

The plan generated then stays in SimBrief only, e.g. for BeyondATC or
Navigraph Charts, which read SimBrief's plan: SkyDemonConnect doesn't
import it by itself, so that your SkyDemon route stays the one the
avionics and the EFB app get, but tells you once that it didn't. That
is a plan of the departure and destination of the route the page was
filled in with, also one you picked, of your SimBrief
user, generated within 12 hours of the page opening, or of the last
such plan, of a route with an ICAO code at both ends, see
[New plans by themselves](#new-plans-by-themselves). To fly
SimBrief's plan instead, import it by hand, with **Import latest
SimBrief plan**. One whose departure or destination you changed in
SimBrief is imported by itself as any new plan.

The link gives SimBrief:

- the departure and the destination, as ICAO codes, left out for ZZZZ;
- the aircraft, as `type`, by what SkyDemonConnect knows of your
  SimBrief airframe of the registration of SkyDemon's aircraft, see
  below: your own airframe saved in SimBrief, by its Internal ID, e.g.
  `type=123456_1582090020`, without the registration; else SimBrief's
  type of it, e.g. `type=C182`, with the registration as `reg`; with
  neither of the type or model of SkyDemon's aircraft, the aircraft's
  ICAO type, left out without one, so SimBrief asks, and the
  registration. The registration, e.g. `D-EXXX`, is left out unless it
  is letters and digits, at most 7, with at most two dashes between
  them, and where you saved an airframe of another model with it, which
  `reg` would select, see below;
- the callsign, e.g. `DEXXX`, the registration without its dashes, also
  where the registration isn't sent, left out without a registration or
  for one over 7 characters, which SimBrief doesn't need: you can type
  one in there;
- the passengers, as `pax`: everyone the route's weight and balance in
  SkyDemon seats, the pilot among them, as SimBrief's GA airframes count
  the pilot as a passenger, so a solo flight is `pax=1`; without anyone
  in the pilot's seat, those besides. The seats are told apart by their
  names as the EFB app's [Load](efb.md#fuel-and-payload) does: the
  pilot's is one named so, e.g. `Pilot`, else a front row the pilot sits
  in, e.g. `Front seats`, else the first front seat, else the first
  seat. A seat holding 1
  kg or more is one; a row of seats, e.g. `Rear seats`, as many as its
  weight is of SimBrief's 79 kg, at least one and no more than it seats;
  the front row the pilot sits in, the pilot and those besides, a second
  person only over 138 kg, so that a heavy pilot alone isn't two. Left
  out for a route without seats. The
  [import](#importing-from-simbrief) reads it back so, but of an
  airframe whose empty weight holds the crew it takes `pax` as besides
  the pilot, so a plan made there and imported has one passenger more;
- the fuel at the start, as `minfob`, the least fuel on board at the
  gate, with `minfob_units=wgt`, a weight: what the tanks of the route's
  weight and balance in SkyDemon hold together, as the EFB app's
  [Load](efb.md#fuel-and-payload) loads it, less the aircraft's
  unusable fuel, as SimBrief plans usable fuel. Its weight is by the
  density of the aircraft's fuel, e.g. 0.72 kg/L for avgas and 0.80 kg/L
  for Jet A, or as SkyDemon has it for an aircraft whose fuel it
  measures by mass.
  SimBrief adds fuel up to it, but keeps its own plan where that is
  more, e.g. for its reserves. Left out without fuel, or with no more
  than the unusable fuel, for an aircraft the route only refers to and
  that isn't found, whose fuel may be kg, and for fuel in litres of no
  known density;
- the baggage, as `cargo`: what the route's weight and balance has on
  its baggage points, told apart by their names as for the passengers,
  e.g. `Baggage`, not a load of no kind. SimBrief likely takes it as
  freight and adds the bags of its airframe, a weight for each
  passenger, on top, as its API documentation's "Freight Added" and the
  airframe's bag weight suggest, which isn't confirmed. Left out at 0 or
  without one;
- the cruising altitude in feet, also for a flight level;
- the rules, VFR or IFR, as `flightrules`, which SimBrief's public
  documentation doesn't list, but the page takes, unless `reg` selects
  an airframe whose own rules win;
- the off-block date and time, in UTC, as for VATSIM, also the next day
  past midnight UTC;
- the same points as VATSIM's route, without its leading DCT and with
  positions to the second, e.g. `503338N0071029E`: two points in the
  same minute but not the same second are both kept, where VATSIM's
  route keeps one.

Given `reg`, SimBrief's page selects your airframe saved there of that
registration and loads its own options over the link's: its flight
rules, e.g. IFR for a VFR route, and its altitude, passengers and block
fuel, which then read AUTO. So SkyDemonConnect names your airframe by
its Internal ID instead, as SimBrief's API documentation has it for
airframes saved, which the page takes as the type: it selects your
airframe and keeps the link's values, and even sets the type of flight
to General Aviation. Where your latest SimBrief plan of the
registration's aircraft was on SimBrief's own airframe of a type, not
on one you saved, the link sends SimBrief's type, e.g. `C182` for
SkyDemon's `T182`, which SimBrief doesn't know, and the registration,
so that SimBrief's plan has it, not that of SimBrief's airframe. Of no
airframe you saved with it, the registration likely only fills in the
field, which isn't verified. Where SkyDemonConnect knows an airframe
you saved with the registration, of another model, e.g. a BE36 for a
C182 route, it leaves `reg` out, as `reg` would select that one, with
its type and options, and SimBrief's plan then has the registration of
SimBrief's airframe: change it there.

It learns them from your latest SimBrief plan, each time it fetches it,
which needs a SimBrief user set up: as it looks for new plans by
itself, with **Import latest SimBrief plan** or with **Check SimBrief
now**. It reads the plan's aircraft: its Internal ID, e.g.
`123456_1582090020`, your pilot ID, an underscore and a number, for an
airframe you saved, as the plan's `is_custom` of `1` tells, SimBrief's
type of it, its ICAO type and the
registration, which SimBrief keeps without dashes, so `DEXXX` is
SkyDemon's `D-EXXX`. It keeps them, the latest plan's for each
registration and model, so a BE36 and a C182 of one registration are
both kept, and a plan on SimBrief's own airframe doesn't replace one
you saved of its model, which `reg` would select, 20 at most, those seen last, with a hash of your SimBrief
user, in `%LOCALAPPDATA%\SkyDemonConnect\simbrief-airframes.json`, so
that they hold after a restart; another SimBrief user's aren't used.
The hash only tells users apart: the IDs hold your pilot ID. An
airframe you gave another registration is named for the newest plan's
only. An ID that isn't digits, an underscore and digits counts as none.
Where the file is there but can't be read for a moment, e.g. while a
virus scanner has it open, it is read again later, not replaced. Generate
a plan in SimBrief once with your airframe, and have it fetched, so
that the page names it from then on. An airframe you deleted in
SimBrief stays named until a newer plan of it is fetched: SimBrief's
API documentation says SimBrief then answers "Unknown Aircraft".

The page names the newest airframe of the registration that is of the
type or model of SkyDemon's aircraft, by SimBrief's type or the ICAO
type, as the [import](#importing-from-simbrief) tells models apart,
e.g. a C182 for a T182, or any for an aircraft of no type. Where none
is, and where it knows none for the registration, e.g. before your
first SimBrief plan with it, the link sends the type and the
registration, as before, the registration left out for an airframe you
saved of another model, see above, and SimBrief may load your
airframe's options over the link's: check the rules, the altitude, the
passengers and the fuel there. The log says how each page named the aircraft, e.g.
`route: SimBrief's dispatch page: your airframe D-EXXX from SimBrief, by its ID`,
`route: SimBrief's dispatch page: SimBrief's type C182 and the registration D-EXXX, as your latest SimBrief plan of it was on SimBrief's own airframe`,
`route: SimBrief's dispatch page: D-EXXX's type BE36 and registration, as your SimBrief plan of it was on SimBrief's own airframe of another type, a C182: SimBrief may load your airframe's options over the link's`,
`route: SimBrief's dispatch page: D-EXXX's type C182, without the registration, which would select your saved airframe of it, a BE36, and load its options over the link's`
or
`route: SimBrief's dispatch page: D-EXXX's type T182 and registration: SimBrief may load your airframe's options over the link's`.

The fuel and the baggage go in the units of your latest SimBrief plan,
as SkyDemonConnect last fetched it since it started, to import it or to
look for a new one, with `units=LBS` or `units=KGS`, which also sets the
units of SimBrief's new plan. While it has fetched none since it
started, the link sends kg, so SimBrief's new plan is in kg too: without
a SimBrief user, or with **Import new SimBrief plans** off and neither
**Import latest SimBrief plan** nor **Check SimBrief now**, which then
imports your latest plan too, used since. With a SimBrief
user and **Import new SimBrief plans** on, it fetches your latest plan
as it starts, see [New plans by themselves](#new-plans-by-themselves).
A plan whose units can't be read goes as kg as well, as does one of
another SimBrief user than the one set up now. SimBrief takes
them in thousands of the units, to 3 decimals, so to the whole kg or lb,
e.g. `units=KGS&minfob=0.197&minfob_units=wgt&cargo=0.012` for 197 kg of
fuel and 12 kg of baggage. One that rounds to nothing is left out, and
`units` without either. Where the fuel and the baggage would make the
link too long, for a route of many points, they are left out, their
`units` too, so that the page opens with the route, and the log says
`route: SimBrief's dispatch page: the fuel and the baggage are left out, as the route has too many points for them as well`.

A plan made so and [imported](#importing-from-simbrief) has SkyDemon's
fuel again, the unusable fuel on top, to the kg or lb, unless SimBrief
planned more. Its baggage is SimBrief's cargo, which the import reads as
the bags and the freight together, which isn't confirmed either: where
SimBrief adds the bags of its airframe for each passenger, as is likely,
they come back with SkyDemon's baggage. Set the bag weight of the
SimBrief airframe to 0 for SkyDemon's baggage alone.

`reg`, `pax` and `cargo`, "Cargo Weight", are the names SimBrief's
Dispatch Redirect Guide on Navigraph's forum gives for this page;
`minfob`, "Block Fuel", is only in SimBrief's API documentation there.
SimBrief's staff confirmed on the forum that `minfob` is the least fuel
on board at the gate, in thousands of the units, e.g.
`units=KGS&minfob=9.259` for 9,259 kg. That `cargo`, which the API
documentation calls "Freight Added", is in thousands of the units too is
very likely, though not said outright for it: the documentation has,
contrary to its other parameters, only the airframe data's weights in
thousands of pounds; the staff's answer has only those to keep and "the
other ones" to convert; and the request it called correct has
`units=KGS&cargo=0.698`. Tried on the page: without `reg` selecting an
airframe, it takes `fl`, `pax`, `minfob` and `flightrules`; whether it
takes `cargo`, and what it plans for no passengers, which SimBrief's
forum reports may be a random load, isn't verified: check them on the
page. SimBrief takes the fuel as a minimum
at the gate and may plan more. It plans the rest itself, e.g.
the alternate, the fuel beyond SkyDemon's and the speed, and may change
the altitude, e.g. 2300 ft to 3500 ft. Its own prefile on VATSIM
takes its plan's values, with the equipment and the registration of
SimBrief's airframe for the type and the points without DCT between
them. To file on VATSIM, use **File on VATSIM**: it takes
the equipment and the registration of SkyDemon's aircraft, SkyDemon's
times, the fuel's endurance and the altitude. Plan in SimBrief is for
SimBrief's plan and Navigraph Charts; a SimBrief airframe set up for the
aircraft makes SimBrief's own prefile closer. A second tap within 5
seconds doesn't open the same page again, and the EFB app opens it 20
times an hour at most, as for VATSIM's form.
