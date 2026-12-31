# Flight plans for VATSIM and MSFS

How the route you last saved in SkyDemon on this PC becomes a flight
plan: filled in on VATSIM's form, copied as an ICAO flight plan for IVAO
and other networks, and saved for MSFS's World Map. The
same plan opens [SimBrief's dispatch page](simbrief.md#planning-in-simbrief);
which names its points go by is in
[Which name goes where](names.md#which-name-goes-where).

[The planner in the browser](web.md#file-it) fills in VATSIM's form and copies
an ICAO flight plan, too, without the app.

- [Filing on VATSIM](#filing-on-vatsim)
- [Filing on IVAO and other networks](#filing-on-ivao-and-other-networks)
- [Flight plans for MSFS](#flight-plans-for-msfs)
- [VFR with BeyondATC](#vfr-with-beyondatc)

## Filing on VATSIM

VATSIM takes flight plans on its website only.

1. Click **File on VATSIM…** in the tray menu, or tap **File on VATSIM**
   in the EFB app: its flight plan form opens in your usual browser,
   filled in with the route. In VR, take the headset off for it. Of a file of
   [several routes](routes.md#routes-with-several-landings), pick the
   route as for [SimBrief's page](simbrief.md#planning-in-simbrief).
2. Log in there if asked, check the plan, change what you like and press
   File.
3. Your pilot client, e.g. vPilot, finds the plan when you connect.

The form has the callsign, the aircraft and its equipment from your
SkyDemon aircraft, the route's rules, aerodromes, alternate, points and
level, its highest leg's where none is at that, the cruise speed from its
cruise profile, the time by that and by its climb and descent, the
endurance by the cruise's burn, and its departure time. The route has DCT
between its points, no airways, SID or STAR: file
[a plan imported from SimBrief](simbrief.md#importing-from-simbrief) with
SimBrief's own prefile. The aircraft needs a registration of at most 7
characters without its dash, for the callsign.

The exact rules: [VATSIM's form](rules.md#vatsims-form).

## Filing on IVAO and other networks

**Copy ICAO flight plan** puts the plan of [VATSIM's form](#filing-on-vatsim)
on the clipboard as an ICAO flight plan message, the text that starts
with `(FPL-`, for any site that takes one.

1. Click **Copy ICAO flight plan** in the tray menu. Of a file of
   [several routes](routes.md#routes-with-several-landings), pick the
   route. The box says what was copied and what is missing.
2. Paste it on the network's site: on IVAO's, choose **File a Flight
   Plan**, then **Import from ICAO FPL**.
3. Type in the persons on board and the endurance, which an ICAO message
   doesn't hold; the box names the endurance. Check the plan and file it.

An aircraft SkyDemonConnect doesn't find leaves placeholders in the
message, e.g. `ZZZZ` for its type: the box names them, correct them on
the site. Unless the route has a departure time ahead, the time off blocks
is some 15 minutes after the click: copy it again if you file later.

The exact rules: [The ICAO flight plan](rules.md#the-icao-flight-plan).

## Flight plans for MSFS

**Save route for MSFS** saves the route as a flight plan for MSFS, a
`.pln` file, for aircraft that neither the route plugin nor the EFB app
reach, e.g. with avionics that only take the sim's flight plan.

1. Click **Save route for MSFS** in the tray menu. The box says which
   file it saved, in `SkyDemonConnect\Flight plans` in your Documents
   folder, and **Yes** opens that folder.
2. In MSFS's World Map, before the flight, load that file.

Until you started a flight in MSFS once, the plan has no sim airports,
which the box says: save it again then. So too once the route's points
got their names, e.g. the first time a country is flown in. Delete the
plans you no longer need.

The exact rules: [MSFS's flight plans](rules.md#msfss-flight-plans).

## VFR with BeyondATC

BeyondATC needs a flight plan for a VFR flight too, and takes it from a
file, SimBrief or MSFS's World Map, see
[its wiki](https://wiki.beyondatc.net/vfr/setting-up/). From SkyDemon,
the file is the shortest way:

1. Click **Save route for MSFS** in the tray menu, as for
   [MSFS](#flight-plans-for-msfs). If the box says that the plan has no
   sim airports, save it again once you started a flight: BeyondATC may
   not know the departure and the destination without them.
2. In BeyondATC's main menu, select VFR, choose the file import and pick
   that `.pln` file.

Or generate the plan [in SimBrief](simbrief.md#planning-in-simbrief),
check that its flight rules are VFR, and choose SimBrief in BeyondATC.

BeyondATC's wiki says that it takes `.pln` files, but SkyDemonConnect's
are untried in it, so check the departure and the destination it shows.
Don't count on it knowing the points between, e.g. reporting points: the
wiki says that VFR doesn't use routes yet, nor binds you to the plan. The
wiki has VFR guides for the United States, the United Kingdom and
Australia so far.
