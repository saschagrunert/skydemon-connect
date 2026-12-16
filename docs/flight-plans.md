# Flight plans for VATSIM and MSFS

How the route you last saved in SkyDemon on this PC becomes a flight
plan: filled in on VATSIM's form, and saved for MSFS's World Map. The
same plan opens [SimBrief's dispatch page](simbrief.md#planning-in-simbrief);
how the route gets into the avionics is in [SkyDemon routes](routes.md),
and which names its points go by in
[Which name goes where](names.md#which-name-goes-where). See also the
[README](../README.md) and the [reference](reference.md).

- [Filing on VATSIM](#filing-on-vatsim)
- [Flight plans for MSFS](#flight-plans-for-msfs)

## Filing on VATSIM

VATSIM takes flight plans on its website only.

1. Click **File on VATSIM…** in the tray menu, or tap **File on VATSIM**
   in the EFB app: its flight plan form opens in the PC's default
   browser, filled in with the route last saved. The EFB app only asks
   SkyDemonConnect to open the form, on the PC, and says so at once: in
   VR, take the headset off for it. Of a plan with several landings,
   the form has the route handed out, or another you pick: in the tray,
   **File on VATSIM** is then a submenu of the file's routes, and the
   EFB app has a row of them below its buttons, as for
   [SimBrief's page](simbrief.md#planning-in-simbrief).
2. Log in there if asked, check the plan, change what you like and press
   File.
3. Your pilot client, e.g. vPilot, finds the plan when you connect.

A second tap within 5 seconds doesn't open the same form again, nor
does one while it is still being opened. Within the 5 seconds, a tap
for another route of the file opens it. One being opened for over 2
minutes, e.g. as Windows never came back from starting the browser, no
longer holds up the next. Any MSFS package can ask as the EFB app does,
so the EFB app opens each form 20 times an hour at most; the tray's
aren't counted. A web page in a browser can't make SkyDemonConnect open
anything, and it only ever opens VATSIM's form and [SimBrief's dispatch page](simbrief.md#planning-in-simbrief).

The plan comes from the route and its aircraft, as set up in SkyDemon:

- **Callsign:** the registration without its dash, e.g. DEXXX, also as
  REG/.
- **Aircraft:** the type, and the wake category by the maximum takeoff
  mass: L up to 7000 kg, M below 136000 kg, H from there. The equipment
  and the transponder are as SkyDemon has them, with S added where it
  lists VHF, VOR and ILS (V, O and L). PBN/, COM/ and NAV/ are filled in,
  and the Mode S address goes in CODE/.
- **Rules:** the route's; the type of flight is G.
- **Departure and destination:** the ICAO code
  [openAIP](names.md#names-from-openaip) has for SkyDemon's first and last
  aerodrome, else the ICAO code of the sim's airport at it, found as for
  the G1000, see
  [How points are matched and named](names.md#how-points-are-matched-and-named),
  but the nearest one with a code of 4 letters, which may be one of
  the sim's own, also before openAIP's names came. Without either, e.g.
  for a strip, or before MSFS ever answered, it is ZZZZ. The position
  then goes in DEP/ or DEST/ and, as the form has no field for these, in
  the remarks. The sim's list of airports is kept in
  `%LOCALAPPDATA%\SkyDemonConnect` (`airports.gz`, a few hundred KB), so a
  plan filed at the desk, with MSFS closed, gets the codes of the last
  session.
- **Off blocks:** the route's departure time, as SkyDemon saves it, e.g.
  SimBrief's off-block time of a plan imported, if it is at least 15
  minutes and at most a day from now; else 15 minutes from now, rounded
  up to 5 minutes. In UTC, with its date as DOF/.
- **Speed and level:** the cruising speed is the profile's true airspeed
  at the route's level; an indicated one is made true by 2 % per 1000 ft.
  The level is the route's, or for a route without one, its highest
  leg's.
- **Route:** DCT and each point between the departure and the
  destination, DCT between them. A point
  [openAIP](names.md#names-from-openaip) knows as an airport with an ICAO
  code or as a VOR or NDB with an identifier goes by that code, e.g.
  `EDKB` or `NVO`, if it is 2 to 5 letters and digits starting with a
  letter, and so does a point that is
  [the sim's](names.md#names-from-the-sims-navigation-data) IFR waypoint
  of five letters, e.g. `UMVEG`, or its VOR or NDB of two or three, by
  the same radii as the G1000 loads it as that one. Any other point goes
  as its position to the minute, e.g.
  `5122N01156E`: a reporting point or a strip without an ICAO code,
  whose idents in the G1000 are made up from their names, a navaid of a
  1-character identifier, a waypoint of the sim's with digits, e.g. a
  terminal one, and any point without a name of these or before its
  names came. ICAO's item 15 takes a significant point's coded
  designator, of 2 to 5 characters, e.g. a navaid's or a named
  waypoint's, or its position; an aerodrome's ICAO code is no
  significant point, but VATSIM's form takes it, so SkyDemonConnect puts
  it there. The sim's idents of airports never go in the route: some,
  e.g. of strips, aren't official. The codes may come after the route, e.g. the
  first time a country is flown in: **File on VATSIM** again then opens
  the form with them, even within the 5 seconds in which a second tap
  doesn't open the same form again.
- **Times:** the enroute time is the legs' at the profile's true airspeeds,
  without wind, which SkyDemon doesn't save with a route. The endurance is
  the fuel planned, after the taxi fuel and without the aircraft's
  unusable fuel, at the cruise burn, as the EFB app shows it.

No alternate is set. A route whose aircraft isn't in it nor in SkyDemon's
`Aircraft` folder leaves the type, the equipment, the speed and the times
for you to fill in. The aircraft needs a registration of at most 7
characters without its dash, for the callsign, and a route with more than
about 100 points is too long for the form's link, as one with more than
about 90 is for [SimBrief's](simbrief.md#planning-in-simbrief), whose link has the
positions to the second: SkyDemonConnect says so instead of opening it.

## Flight plans for MSFS

**Save route for MSFS** in the tray menu saves the route last saved in
SkyDemon as a flight plan for MSFS, a `.pln` file, which MSFS's World Map
loads: for aircraft that neither the route plugin nor the EFB app reach,
e.g. with avionics that only take the sim's flight plan, which they get
as the flight starts.

1. Click **Save route for MSFS** in the tray menu. The box says which
   file it saved, and offers to open its folder: **Yes** opens it in
   Explorer.
2. In MSFS's World Map, before the flight, load that file.

The plans go into `SkyDemonConnect\Flight plans` in your Documents folder,
made at the first click, named as the route, e.g.
`Padova - TrevisoS.Angelo.pln`, or `Plan (route 2 of 3).pln` for one of
a plan with [several landings](routes.md#routes-with-several-landings). A file is
never replaced: where one of that name holds another plan, e.g. of the
route before it was changed, or one saved there in MSFS, the plan goes
into `Padova - TrevisoS.Angelo (2).pln`, and so on; the same plan again is
the file that holds it already, so clicking twice makes no copy. Delete
the ones you no longer need; after 99 of a route's name, the box says to.
A route's name Windows keeps for a device, e.g. `CON`, gets a `_` before
it, and a long one is cut. The log says which file it was and which
points are airports and user waypoints.

The plan holds:

- the route's rules, VFR or IFR, and its level as the cruising altitude,
  else its highest leg's, in feet, also for a flight level;
- each aerodrome as the sim's airport, by its code, where the sim has
  one, found as for the G1000, see
  [How points are matched and named](names.md#how-points-are-matched-and-named),
  en route at the altitude of the leg to it. Only the sim's list of
  airports, kept once MSFS gave it, see
  [VATSIM's form](#filing-on-vatsim), makes it the sim's:
  before, an aerodrome is a user waypoint, as below, e.g. `EDKB` by
  [openAIP's](names.md#names-from-openaip) code, so that the plan never
  names an airport the sim lacks. The box then says so: start a flight
  in MSFS once, then click **Save route for MSFS** again;
- every other point as a user waypoint at its position, at the altitude
  of the leg to it, named as the G1000 names its user waypoints: by the
  ident of its name from openAIP, the sim's waypoints, VORs and NDBs,
  GeoNames or your user waypoints in SkyDemon, e.g. `E`, `NVO` or
  `UMVEG`, with a digit added where another point
  has it already, e.g. `E2`, but never another point's own ident nor
  to an ident with a digit, see
  [Names from openAIP](names.md#names-from-openaip), and, in the plan
  only, not in the G1000, where an airport of the plan has it, e.g.
  `EDKB2`; else by its kind, e.g. `VRP01`, `AD01` for an aerodrome the
  sim has no airport for, or `TWN01`;
- the departure and the destination at 0 ft: for an airport the sim
  takes its own elevation; a user waypoint there is written at 0 ft.

Navaids and reporting points are user waypoints too, also where the sim
has them: a navaid or a waypoint of the sim's goes in a plan by its ident
and its ICAO region, and MSFS 2024 fails a plan with one it can't find.
SkyDemonConnect has the region of the sim's lists, but a plan saved with
those kept from an earlier session, e.g. before a navigation data
update, could name one the sim no longer has, so the plan never names
one. So a VOR is a user waypoint named as its identifier, e.g. `NVO`,
right at the VOR, and an IFR waypoint one named as it, e.g. `UMVEG`,
and the numbers,
e.g. `VRP02`, may differ from the G1000's, where the sim's own waypoints
take none. A route starting or ending elsewhere than at an airport the
sim has starts or ends at a user waypoint: the plan's departure or
destination is then that user waypoint, by its name, e.g. `USR01`, and
its position at 0 ft.

The plan has the names as they are at the click: one made before
openAIP's names came, e.g. the first time a country is flown in, has
`VRP01` and the like; click again once they came, which saves a new file.
`-no-route` turns Save route for MSFS off.
