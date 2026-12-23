# The exact rules

For the curious and support. You don't need it to fly: the guide pages
say what to do, the [message list](troubleshooting.md#the-message-list)
what each text means. Each rule is one numbered line or table row, in
the words of [the words table](#words-used-on-this-page); a comment
names its code.

- [Thresholds](#thresholds), [words used on this page](#words-used-on-this-page)
- Flight and routes: [which route counts](#which-route-counts),
  [several landings](#routes-with-several-landings),
  [loading and sending](#loading-and-sending), [altitudes](#altitudes)
- Avionics: [the avionics](#the-avionics),
  [the TDS GTNXi's files](#the-tds-gtnxis-files)
- EFB page: [the page](#the-efb-apps-page),
  [the pilot log](#the-pilot-log), [block times](#the-block-times),
  [flight summed up](#the-flight-summed-up),
  [fuel and payload](#fuel-and-payload), [before takeoff](#before-takeoff),
  [Create SkyDemon aircraft](#create-skydemon-aircraft)
- Cockpit set-up: [when](#when-the-cockpit-is-set-up),
  [what](#what-the-cockpit-set-up-sets),
  [fuel totalizer](#the-fuel-totalizer), [COM](#com-radios),
  [NAV, ADF, heading](#nav-adf-heading-and-course),
  [altimeter](#the-altimeter), [autopilot](#the-autopilots-altitude),
  [transponder](#the-transponder),
  [arrival presets](#arrival-presets)
- SimBrief and plans: [import](#simbriefs-import),
  [files](#simbriefs-files), [Plan in SimBrief](#plan-in-simbrief),
  [VATSIM](#vatsims-form),
  [MSFS's flight plans](#msfss-flight-plans)
- Names: [in order](#names-of-the-routes-points),
  [matched to the sim's](#points-matched-to-the-sims),
  [openAIP](#openaips-names), [openAIP's FIS](#openaips-fis-of-an-airport),
  [the sim's](#the-sims-names), [GeoNames](#geonames-towns),
  [user waypoints](#your-user-waypoints-names)
- Tray and settings: [tray and log](#the-tray-and-the-log),
  [start with MSFS or Windows](#start-with-msfs-and-windows),
  [traffic and GDL90](#traffic-and-gdl90),
  [settings file](#the-settings-file), [updates](#updates),
  [the log, line by line](#the-log-line-by-line)

## Thresholds

The values most rules go by, and what each decides.

| Value                            | Decides                                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1 NM                           | any other point is the sim's                                                                                                                                            |
| 0.25 NM                          | a radio aid is the sim's or openAIP's                                                                                                                                   |
| 0.5 NM                           | the pilot log passes a point                                                                                                                                            |
| 1 NM                             | an aerodrome is the sim's or openAIP's; a route from where the flight began; a circuit; SimBrief's alternate; the departure looked for again; the pilot log's later leg |
| 2 NM                             | the pilot log: off the leg, near a point, the GPS's waypoint ahead                                                                                                      |
| 3 NM                             | the pilot log: on along a leg                                                                                                                                           |
| 5 NM                             | at the route's start; which route counts; moved; the airport without a route; the route the avionics took last; the pilot log; a SimBrief plan's departure              |
| 30 NM                            | the arrival presets; the nearest METAR; traffic                                                                                                                         |
| 50 NM                            | the METARs near the aircraft                                                                                                                                            |
| 25 m                             | a point is your user waypoint                                                                                                                                           |
| 5 km                             | the log's nearest points of a point without a name                                                                                                                      |
| 50 ft above the ground           | takeoffs and landings, also slower                                                                                                                                      |
| 100 ft, 250 ft, 1000 ft          | the circuit and the autopilot's altitude; a FIS sector's lower limit above the airport; the FIS in flight; a cruise measured, level (100 ft), apart (250 ft)            |
| 3000 ft                          | a FIS sector's lower limit above the sea                                                                                                                                |
| 5°                               | the steepest descent                                                                                                                                                    |
| 60°, 90°                         | the pilot log: a leg tracked along; the GPS's waypoint ahead                                                                                                            |
| 1 kt for 5 s                     | on blocks                                                                                                                                                               |
| 3 kt                             | moving off                                                                                                                                                              |
| 5 kt                             | taxiing out                                                                                                                                                             |
| 30 kt                            | taxiing; flown; a takeoff                                                                                                                                               |
| 2 % per 1000 ft                  | an indicated airspeed made true                                                                                                                                         |
| 2 s                              | the cockpit set-up reads back; a tapped frequency too                                                                                                                   |
| 5 s                              | a second tap; a country's FIS sectors                                                                                                                                   |
| 6 s, 12 s                        | an MFD text shows at least; at most                                                                                                                                     |
| 8 s                              | the set-up waits for openAIP's FIS                                                                                                                                      |
| 10 s                             | the set-up reads again; the sim's search for a point; a tapped frequency's result shows                                                                                 |
| 20 s                             | the next route of several                                                                                                                                               |
| 30 s                             | a turnaround without engines, brake set; a start waits for a copy asked to quit; a route kept while the newest can't be read                                            |
| 1 min                            | the radios read again; a load fails; names wait for MSFS; the nearest METAR, and METARs where none went, looked up; a copy MSFS started checks for updates              |
| every minute                     | a question that can't be shown, asked again                                                                                                                             |
| 2 min                            | a hot turnaround; a difference split; a route dated ahead; the EFB app's SimBrief question, a form opening; the FIS in flight                                           |
| 5 min                            | a turnaround without engines or brake; METARs looked up; VATSIM's off-block time rounded; a cruise measured; the EFB page opened with MSFS                              |
| 15 min                           | VATSIM's off-block time ahead at least                                                                                                                                  |
| 30 min                           | the nearest METAR kept; the fuel at the destination                                                                                                                     |
| 1 hour                           | openAIP after it refused the key                                                                                                                                        |
| 2 h                              | a station's METAR kept; a SimBrief plan past its off-block time                                                                                                         |
| 6 h                              | the update checks                                                                                                                                                       |
| 12 h, 36 h                       | a SimBrief plan's age; planned ahead                                                                                                                                    |
| 24 h                             | the notices kept; VATSIM's off-block time ahead at most                                                                                                                 |
| 28 days, 90 days                 | openAIP's and GeoNames' files fetched again; deleted                                                                                                                    |
| 10 V for 5 s                     | the avionics have power                                                                                                                                                 |
| 900 to 1100 hPa                  | the QNH set                                                                                                                                                             |
| 0.2 gal, 1 gal                   | a change that sets the fuel totalizer, fuel added; fuel taken out                                                                                                       |
| 3 gal a minute                   | fuel burnt with the engines off                                                                                                                                         |
| 6.7 lb a gallon                  | the G3000's fuel on board                                                                                                                                               |
| 2 %                              | the aircraft differ; before takeoff                                                                                                                                     |
| 3 %, 10 %                        | a steady cruise: true airspeed; fuel flow                                                                                                                               |
| 50 kg                            | SimBrief's empty weight holds the crew                                                                                                                                  |
| 7,000 kg, 136,000 kg             | VATSIM's wake category                                                                                                                                                  |
| 15,500 lb, 75,000 lb, 300,000 lb | a target's kind over GDL90                                                                                                                                              |
| 2 points                         | the sim's searches failed                                                                                                                                               |
| 10 countries                     | a route's names                                                                                                                                                         |
| 50                               | the traffic sent; routes read for the cruise profile; the aircraft whose cruise is kept                                                                                 |
| 99                               | copies of a SimBrief route; MSFS flight plans                                                                                                                           |
| 5, 7, 8, 20, 40 characters       | an ident; a VATSIM callsign; a traffic label; a station's name; a name                                                                                                  |
| 4 KB                             | the notices kept; the SimBrief user's, key's and switch's files                                                                                                         |

## Words used on this page

<!-- shared/helpers.js, cockpit.js, blocks.js; feed/flight.go;
efb/sender-routes.js, sender.js; route-plugin/plugin-offers.js -->

| Word                 | Means                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the newest route     | the route SkyDemonConnect hands out: of the file last saved in SkyDemon on this PC, the one [Routes with several landings](#routes-with-several-landings) picks                                                                                                                                                                                                                                                       |
| at the route's start | on the ground, slower than 30 kt, within 5 NM of the route's first point                                                                                                                                                                                                                                                                                                                                              |
| flown                | off the ground at 30 kt or more, since the flight began or since the last turnaround                                                                                                                                                                                                                                                                                                                                  |
| a flight             | begins as MSFS starts one, also with **Restart flight**; MSFS's menus and loading end it; a pause doesn't, nor does MSFS 2024's Esc menu. New block times start too at engine starts after a stop, a new pilot log at the route's start; both at a hot turnaround; rules 5 and 6 of [Which route counts](#which-route-counts) decide its route. "Saved before the flight" always means before MSFS started the flight |
| on blocks            | standing below 1 kt for 5 s after a landing                                                                                                                                                                                                                                                                                                                                                                           |
| a turnaround         | on blocks with every engine stopped. Of an aircraft whose engines were never seen running in the flight, e.g. an electric one or a glider: standing still 30 s with the parking brake set, or 5 min without                                                                                                                                                                                                           |
| a hot turnaround     | on blocks 2 min or more with an engine running, then a takeoff, which begins the next flight                                                                                                                                                                                                                                                                                                                          |
| moved                | on the ground, not flown since, more than 5 NM from where it was last decided which route counts, e.g. by slew or MSFS's airport selection                                                                                                                                                                                                                                                                            |

## Which route counts

<!-- efb/sender.js, sender-routes.js, sender-sends.js; shared/helpers.js,
requests.js; route-plugin/plugin-offers.js -->

The route that counts for a flight is the one loaded, sent, set up and
shown as its pilot log; [Loading and sending](#loading-and-sending) says
when it goes by itself. The EFB app and the route plugins decide alike
but for rule 4.2.

1. As MSFS starts a flight on the ground, its first route doesn't count if
   it was saved before the flight and the aircraft, not flown yet, is
   more than 5 NM from its first point. Otherwise it counts.
2. As MSFS starts a flight in the air, the newest route counts, but one
   saved before the flight isn't loaded or sent by itself.
3. Any other route counts as it becomes the newest. In flight, while it
   starts at the destination of the route flown, where you haven't taken
   off yet, the pilot log stays with that one until you load or send the
   newest, or land there.
4. A route that doesn't count does from then on, also as others come and
   go, once:
   1. **Send to avionics** is tapped for it in the EFB app, or **Load in
      the G1000** where a route plugin loads the routes, or **LOAD** in
      the avionics to a question still open;
   2. it is saved again in SkyDemon, then offered as one saved during the
      flight, by a route plugin also where it loaded it before, by the
      EFB app not where it sent it;
   3. the aircraft is at its start before it has flown, also after a
      turnaround or a move;
   4. rule 5, 6 or 7 decides again, and it counts there.
5. In a turnaround it is decided again, once, for the next flight: the
   newest route counts only if the aircraft is within 5 NM of its first
   point, whatever its age, or you loaded or sent it as in rule 4.1 since
   the landing.
6. At a hot turnaround it is decided again: the newest route counts only
   if its first point is within 5 NM of where the aircraft took off from
   the stand, not of a touch and go since, or it was saved after that
   takeoff, or loaded or sent as in rule 4.1 since the landing before it.
7. After a move it is decided again where the aircraft stands, as in
   rule 5, but only what you loaded or sent since the move counts.
8. Nothing is decided until SkyDemonConnect answers with the routes read
   and MSFS has placed the aircraft.

Where no route counts:

9. Nothing is loaded, sent or set up for the newest route; the cockpit
   set-up sets up the airport where the aircraft stands, by rule 23 of
   [When the cockpit is set up](#when-the-cockpit-is-set-up).
10. The pilot log names the flight by the nearest airports MSFS has
    within 5 NM of where the aircraft stood as this was decided (at a
    hot turnaround, the stand's) and, once landed, of the touchdown,
    `no airport` for none, with the [block times](#the-block-times)
    only.
11. The fuel and payload are the aircraft's own, in US gallons; there is
    no **Load fuel and payload** and no check
    [before takeoff](#before-takeoff).
12. [METARs](#traffic-and-gdl90) go to SkyDemon only for the airports
    near the aircraft; there are no [arrival presets](#arrival-presets).
13. After a turnaround, the route just flown, also one made in flight,
    stays shown with its pilot log, fuel and payload until the next
    takeoff or another newest route; then the log names the flight by the
    stand's airport. One never loaded or sent, from an airfield where you
    didn't take off, wasn't flown if you flew there with another loaded.
14. On the ground, not flown yet, within 5 NM of the newest route's end,
    not its start, the EFB app says so, amber where it counts and was
    saved during the flight; not of one flown there, picked, loaded or
    sent, nor if another from there, not flown, counted before.

## Routes with several landings

<!-- routeserver/choose.go, files.go, pick.go; simbrief/record.go;
feed/flight.go; route-plugin/plugin.js, plans.js -->

Guide: [Routes with several landings](routes.md#routes-with-several-landings).
Here a route is flown once the aircraft was off the ground at 30 kt or
more since that route was handed out.

Which route it hands out, by where the aircraft is in MSFS:

1. At first, the file's first route.
2. Another route only on the ground, slower than 30 kt, within 5 NM of
   a route's start; in flight, elsewhere and in MSFS's menus the route
   handed out stays. A flight started anew in MSFS counts as not flown
   yet; one resumed from the pause menu doesn't.
3. There, the route handed out stays at its own start until it has been
   flown: while you taxi out, or in a flight started again there.
4. Else the first route after it that starts there: at B the route from
   B, after circuits at A a route from A. Once the route handed out has
   been flown, only after 20 seconds on the ground there below 30 kt
   without a break.
5. Else, once flown, the route stays, also back at A after a round trip.
6. Else the first route that starts there.

After SkyDemonConnect started anew:

7. It hands out the route of the file the avionics or the EFB app hold,
   the first to tell deciding, in flight, or on the ground at its
   start or end, going on from its end at once by rule 4 or 6.
8. No route then counts as flown: the avionics ask before they load the
   next route over a flight plan you changed in flight, and a held route
   that starts there too, e.g. a circuit, stays until flown again.

When you save the file again in SkyDemon:

9. The route handed out stays in flight, also paused, and on the ground
   at its start, or at its end once flown.
10. It is found by its start and points, else its start and destination,
    else its start, also with routes added or removed before it.
11. Else the file starts over, by rules 1 to 6, by the aircraft's last
    position.

The rest:

12. The alternate of a [SimBrief plan](simbrief.md#importing-from-simbrief),
    the first later route that starts and ends within 1 NM of where the
    alternate did as imported, is never handed out nor offered to pick,
    also after a restart or a save in SkyDemon, until its start or end is
    moved farther.
13. A route that can't be read, e.g. one without points yet, is left out;
    the others keep their numbers.
14. The G1000, the G3000 and the G3X Touch load the next route by rule 4
    by themselves at its start, also over the route just flown with
    procedures, activated legs, holds and Direct-Tos added in flight.
    Any other change to it, e.g. a waypoint or another destination,
    makes them ask, as do the route flown saved again changed and a next
    route that isn't the one right after it.

Picked with **Route for the avionics** (tray) or **Use this route** (EFB
app):

15. It stays handed out until flown to its end, for the 20 seconds of
    rule 4 or a new flight there, you pick another or save the file
    again, or another is the newest. After a restart, rule 7 counts.
16. The avionics and the EFB app take it as saved then, also the one
    handed out already, whatever you answered: loaded or sent by itself
    at its start, else asked about or offered. One still in the avionics
    stays; one the EFB app sent last takes **Send again**.

## Loading and sending

<!-- routeserver, flightplan, plugin; shared/requests.js;
route-plugin/plugin-offers.js, plugin.js; efb/sender-routes.js,
sender-sends.js -->

Guide: [How the route gets there](routes.md#how-the-route-gets-there).

The route SkyDemonConnect hands out:

1. It is of the `.flightplan` file saved last, by its modification time,
   in `SkyDemon\Routes` in your Documents folder, or the folder
   **Routes folder** in **Settings…** or `-routes` names, also in its
   folders up to two levels down.
2. A route that only names its aircraft, as most do, gets that of the
   name and registration from SkyDemon's `Aircraft` folder, beside
   the nearest folder named `Routes` that the routes folder is in, else
   beside it.
3. A route or aircraft that can't be read for a moment, e.g. while
   SkyDemon writes it, is read again, the route before staying
   meanwhile, for 30 seconds at most; a route whose aircraft can't be
   read goes without it.
4. Deleting the route saved last makes the one before it the newest.
5. A route dated ahead of this PC's clock, e.g. synced by OneDrive from
   another PC, counts as saved when SkyDemonConnect first
   saw it; first seen more than 2 minutes ahead as it starts, as older
   than any other: save it again in SkyDemon on this PC.

How the plugins get it:

6. SkyDemonConnect hands it out on `http://127.0.0.1:49080/route`, to
   this PC only.
7. They take none from another program in its place, nor from an older
   SkyDemonConnect that can't prove its answer is its own, see
   [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-route-server).

The plugin, the route plugin with the EFB app:

8. SkyDemonConnect installs it as the package `skydemon-connect-plugin`
   in the Community folder of each MSFS 2024 installation, but leaves
   another package of that name, or a link to one, alone; the log's
   `route: MSFS plugin …` lines say what it did. MSFS loads it at its
   next start; installed while MSFS runs, the tray menu says so until
   then.
9. After an update of SkyDemonConnect, it is updated where its files or
   version changed, only while MSFS is closed: as SkyDemonConnect starts
   or as MSFS closes. Quit while MSFS runs, or failing, which the log
   and a balloon say, it waits for the next such time. Meanwhile the MFD
   and EFB app say what to do.
10. A newer SkyDemonConnect's plugin, e.g. of another copy sharing the
    packages folder, is left alone; one whose
    [update failed](#updates) is replaced.

With SkyDemon routes off, in **Settings…** from the next start, or with
`-no-route` for one start:

11. No route is handed out: the avionics, the GTN, the EFB app, VATSIM's
    form, Plan in SimBrief and Save route for MSFS get none, and the EFB
    app says so, without their buttons, its import and **Create SkyDemon
    aircraft**. The tray's import still works.
12. The plugin isn't installed or updated. One installed stays,
    saying the routes are off.

In the avionics, for a route that counts, once MSFS has placed the
aircraft:

13. [At its start](#words-used-on-this-page), the G1000, the G3000 and
    the G3X Touch load it over their own flight plan, also the EFB's one
    they load as a flight starts, once settled, or one another tool
    loaded before it; over another's they ask.
14. A route saved during the flight, elsewhere or in flight, the route
    plugins ask about, **LOAD** or **KEEP**, and the EFB app notifies
    once. Once the aircraft gets to its start on the ground before it has
    flown, it goes by itself, a question still open closed first; loaded
    with **LOAD** before, it only sets up; answered with **KEEP**, it is
    asked about again.
15. A route saved before the flight goes only once the aircraft gets to
    its start on the ground before it has flown, not by landing there.
16. At a hot turnaround, a route that counts and that the avionics don't
    hold yet is asked about by the G1000, the G3000 and the G3X Touch,
    unless loaded or answered at the stand and not saved again since;
    where no route plugin loads the routes, the EFB app offers it with a
    notification, unless it sent it.
17. **Load in the G1000** in the EFB app loads the newest route
    anywhere, as **LOAD** does, whatever was answered before; over
    another tool's flight plan they still ask. A tap waits a minute at
    most.

## Altitudes

<!-- route-plugin/levels.js, plugin-loads.js, avionics.js, constants.js;
shared/helpers.js highest -->

Guide: [Altitudes](routes.md#altitudes). In the G1000 and the G3000:

1. Each point is crossed at the altitude of the leg that starts there; a
   leg without an altitude keeps the one before.
2. Where SkyDemon plans the change only after the point, e.g. a climb
   that airspace only allows after it, it is crossed at the altitude of
   the leg that ends there. An altitude between two points is on none.
3. The destination, if it is one of the sim's airports, is crossed at its
   circuit altitude where that is below the last leg's: its elevation
   plus 1000 ft, rounded up to 100 ft, never a flight level. Any other
   altitude is a flight level where its leg's is one.
4. VNAV plans one descent, from the top: the last point reached
   climbing. The top gets its altitude, and so does each point after it
   crossed lower than the one before, where that altitude is reached.
5. The points before the top get their altitudes as climbs, which the
   avionics keep but neither show nor fly.
6. A point before the top crossed lower than one before it gets none;
   the MFD's `without 3 altitudes` counts them, with those the flight
   plan has no point for.
7. A point of the descent too close to the next lower altitude for a
   descent of at most 5° gets none, for the descent to start before it;
   the point before it is then checked the same way.

## The avionics

<!-- route-plugin; efb/sender-routes.js; shared/setup-steps.js kasKnob -->

Guide: [The route in the avionics](avionics.md).

The G1000, the G3000 and the G3X Touch:

1. Where the plugin can't tell its avionics, e.g. after an update of
   MSFS, the EFB app sends the routes as to others.
2. They ask once the avionics' own question is closed. Closing ours is
   **KEEP** in the G3000 and the G3X Touch; closing the G1000's with CLR
   loads nothing, but isn't.
3. A load that fails, or takes over a minute, is tried once more; then,
   or where they can't ask at all, the EFB app sends it only with **Send
   to avionics**. One of too many points isn't tried again. A question
   that can't be shown is asked again at once, then every minute.
4. The MFD names a route by its departure and destination where the sim
   has both, else by its file, as the EFB app does.
5. The G3000 and the G3X Touch empty their flight plan as their power
   goes off. The route then loads again by rule 13 or 15 of
   [Loading and sending](#loading-and-sending), without a second
   set-up; not after **KEEP** or your deleting the plan. A question open
   then is asked again.

The EFB app, for other avionics:

6. Where the sim, still loading, doesn't find the route's airports, it
   sends the route once found, if still at its start.

In Black Square's Bonanza, told by its title:

7. Where MSFS's event leaves the KAS 297B altitude selector unchanged,
   the cockpit set-up turns its knobs, its line ending in
   `(KAS 297B, by its knob)`.

## The TDS GTNXi's files

<!-- gtn/gtn.go, waypoints.go -->

Guide: [The TDS GTNXi](avionics.md#the-tds-gtnxi), which
name each point gets in
[Which name goes where](names.md#which-name-goes-where).

The flight plan, `%PROGRAMDATA%\TDS\GTNXi\FPL\SKYDEMON.gfp`:

1. It is the newest route, written while SkyDemonConnect is connected to
   MSFS, and again as a route is saved or its points' names come.
2. An airport the sim has goes by its code, from MSFS's list of every
   airport, the last one until MSFS sends it; without, by position.
3. A point that is the sim's waypoint, VOR or NDB goes by its ident at
   the sim's position, so the GTN shows its own, e.g. `MIKE 3 (VP047)`;
   no other name does, as one the GTN's data lacks fails the whole
   import. An ident isn't checked against that data: one it lacks may
   fail the import too, or be a point far away. The log says which went
   by ident.

The user waypoints, `%PROGRAMDATA%\TDS\GTNXi\user.wpt`:

4. Every other point goes by its position, which the GTN names after a
   user waypoint there, else `USRnnn`. So the file has one at each,
   named as for [MSFS's flight plans](#msfss-flight-plans), with the
   comment `SDC` and the point's name in capitals, cut to 25 characters,
   e.g. `SDC ECHO EDXY`.
5. With several landings it holds every route's points but SimBrief's
   alternate; a name used already gets another, e.g. `E2`.
6. It is written once the names from openAIP, the sim and GeoNames came,
   or after a minute without them; then the tray says it is ready.
7. The GTN keeps what it imported, which SkyDemonConnect can neither
   read nor delete, and names a plan's point after a user waypoint it
   holds within about 0.5 NM.
8. SkyDemonConnect never replaces or deletes a `user.wpt` that isn't
   its own, each comment starting with `SDC`: it then writes no names,
   and the tray warns once. For a route of airports only, it deletes its
   own.

Both files:

9. SkyDemonConnect writes neither where a folder on the way is a link,
   nor, run as administrator or not knowing whether it is, into a folder
   other users may change, see
   [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-gtns-folders);
   the log and a balloon say so, as for a write that fails twice.

## The EFB app's page

<!-- efb/sender.js phaseNow; efb/steps.js, pages.js, view.js,
sender-routes.js, opener.js, notices.js, window.js; efbwindow;
cmd/skydemon-connect/efbwindow*.go -->

Guide: [The EFB app](efb.md).

1. The page opens at **Plan**; at **Cockpit** once the newest route
   counts and the aircraft stands at its start, a route was sent, or the
   cockpit was set up for one, also by a route plugin; at **Flight** once
   the aircraft moved off blocks or has flown. It never goes back before
   the flight ends, also in a turnaround. A tab tapped stays until the
   next of them or the next off blocks.
2. The steps **Route**, **At its start**, **Battery**, **Avionics** and
   **Cockpit set** show while the set-up waits for them, the last three
   alone where it waits to set up an airport. For a route at its start
   not while the avionics ask whether to load it; for one from elsewhere
   the airport's stay, the question on the Route card alone. They show
   again while a set-up after another, e.g. with a tap, or the fuel and
   payload left for the turnaround, wait for power. The battery is on
   from 10 V on its main bus, the avionics as in
   [When the cockpit is set up](#when-the-cockpit-is-set-up).
3. Each of SkyDemonConnect's notices is shown once, also should the app
   load anew.
4. The status line is amber where something is wrong, of values not
   taken only its dot from the takeoff until the turnaround's set-up.
5. [A window in the PC's browser](efb.md#a-window-in-the-pcs-browser)
   shows what the EFB app hands over each second, only while one is open,
   its page asking within 5 seconds; after 10 seconds without, it says
   so. Of two tablets it shows the first.
6. A click on a button there is one tap on that tablet. It does nothing
   where what the button was shown for, e.g. the route, is another by
   then, nor where the app, e.g. paused, doesn't fetch it within 5
   seconds.
7. Chrome, Edge, Brave, Vivaldi and Opera open it alone, with a profile
   in `%LOCALAPPDATA%\SkyDemonConnect\EFB window`; other browsers, and
   run as administrator, as any link. A port in use is tried again every
   30 seconds.
8. **Open the EFB page when MSFS starts** opens it once in each run of
   MSFS, seconds after SkyDemonConnect connects, unless one is open
   already or MSFS started over 5 minutes before.
9. Where that window shows it alone, it closes with MSFS, but not once
   SkyDemonConnect quit.

## The pilot log

<!-- efb/html.js, route.js, tuning.js, tracker.js, weather.js,
constants.js -->

Guide: [The pilot log](efb.md#the-pilot-log).

1. A leg's true airspeed is the cruise profile's at its altitude, an
   indicated one made true by 2 % per 1000 ft; its time and fuel are in
   still air. The track is magnetic, `°T` in the heading where not every
   track is, those then with an `M`.
2. A point keeps the name it has as loaded in the G1000.
3. Tapped, an airport shows its tower's frequency, else its
   [Radio](#com-radios) where it has no CTAF or Unicom, else its CTAF,
   Unicom or Multicom, as `AFIS` or `RADIO` where its name says so; then
   its ATIS, else AWOS, else ASOS, and elevation. A frequency
   listed twice shows by its [8.33 kHz channel](#com-radios).
   Tapped, a COM one goes on COM1's standby, a VOR's on NAV1's, read
   back after 2 seconds. Also flip-flopped, only a set-up anew or the
   [arrival presets](#arrival-presets) set over it: not its reads again,
   another route, nor a route's after the airport's alone.
4. The fuel planned to remain is after the taxi fuel, in red below 0,
   the unusable fuel included, as in the fuel on board. The fuel left at
   the destination is in amber below 30 minutes at the cruise burn
   planned, at the route's level, plus the unusable fuel, in red at or
   below that; only with a burn planned, in the air, without unlimited
   fuel, once it was so for a minute, which a climb of 150 ft/min or
   more counts back, until enough for 2 minutes more.

How it follows the flight:

5. On the ground it stays on the first leg until the takeoff. Where you
   start an engine again after a landing, over 5 NM from the route's
   start, the log stays as flown until then. A point is passed within
   0.5 NM, beyond it along the leg, or, after a turn within 2 NM, 3 NM on
   along the next leg; its time is when you came nearest, none where
   never within 2 NM.
6. More than 2 NM off the leg, it goes on to a later one once tracked
   along within 1 NM for 3 NM; before you first reached the route, e.g.
   on a SID, it passes a point beyond it only within 5 NM.
7. The GPS's next waypoint, changed to a later point of the route, moves
   it to the leg there once that is ahead, within 90° of the track or
   2 NM; after a Direct-To only one point on.
8. It never goes back. A route saved again in flight keeps the takeoff
   and the times passed up to the first point changed. Landed within
   5 NM of the destination, the landing is the ATA there, and the page
   names it.
9. The METAR nearest the aircraft and, from where the
   [arrival presets](#arrival-presets) come, the one nearest the
   destination are looked up every minute from the engine start on, also
   with GDL90 off, and taken from each [hand-over](#traffic-and-gdl90).

## The block times

<!-- shared/blocks.js Blocks -->

Guide: [The block times](efb.md#the-block-times).

1. A flight started in the air has no takeoff or times before it.
   Started on the runway with the engine running, it has no engine start
   or off blocks; at parking, off blocks counts.
2. An aircraft without an engine, e.g. a glider, has no engine start or
   stop nor off blocks; after a turnaround its next flight's times start
   at the takeoff.
3. When you set the sim's clock, the block times and those of the points
   passed move with it.
4. A COWS DA40 NG's engine runs by its own RPM. Where MSFS has no fuel
   flow of a COWS DA40, its G1000's counts.

## The flight summed up

<!-- efb/measured.js, pages.js; aircraft/measured.go -->

Guide: [The flight summed up](efb.md#the-flight-summed-up).

1. It comes 5 s after the last touchdown, once below 30 kt, until the
   [block times](#the-block-times) start anew.
2. The plan is the pilot log's total, with the taxi fuel where off
   blocks was seen, of the route taken off with; only if over 0 NM,
   flown from start to destination, without another takeoff, also of a
   touch and go.
3. The difference in time, from 2 minutes on, is split into whole minutes
   that add up: wind, by true airspeed and ground speed; the way, against
   the plan's distance; climb, at 150 ft/min or more; an active pause; the
   rest is speed.
4. The fuel used is from the engine start, after a hot turnaround from
   moving off, to the engine stop; none where fuel was added or taken out.
5. The cruise's fuel is what the tanks lost; none is measured where that
   is over twice or under half the engines' fuel flow. An altitude's
   longest stretch counts; beside a plan only the longest of all shows,
   with what to type into SkyDemon from 3 % off in speed or 5 % in burn,
   but not where tanks and fuel flow differ by over 10 %. Unlimited fuel
   leaves out the fuel used and the cruise.
6. **Next** is the route the page has, once it starts within 5 NM and
   isn't the one flown, never after landing elsewhere: of a file, by
   [rule 4](#routes-with-several-landings).
7. The cruise is kept by the aircraft's name in the sim, 8 altitudes at
   most, newer, then longer ones first, in
   `%LOCALAPPDATA%\SkyDemonConnect\measured.json`.

## Fuel and payload

<!-- shared/loads.js; efb/loader.js, loads.js, html.js, sender-sends.js;
shared/constants.js -->

Guide: [Fuel and payload](efb.md#fuel-and-payload).

1. The fuel planned, all tanks together, goes into the main and centre
   tanks first, then the auxiliary, the tip and the external ones, each
   group by the tanks' capacity. MSFS 2024's modular fuel system doesn't
   say which tank is which: it is spread over all.
2. A plan of up to the SkyDemon aircraft's unusable fuel more than the
   tanks hold fills them, as does fuel by mass they hold by SkyDemon's
   density where the sim's fuel is lighter.
3. A SkyDemon aircraft with several tanks puts each tank's fuel into the
   sim's tanks of its name, main, centre, aux, tip or external, left or
   right, what they don't hold into the others. A name of no kind, e.g.
   "Ferry Tank", a kind the sim lacks, or tanks the sim doesn't name make
   all go by total, as rule 1, but for an aircraft made with
   [Create SkyDemon aircraft](#create-skydemon-aircraft).
4. The fuel of a route whose aircraft is neither in it nor in SkyDemon's
   `Aircraft` folder, litres or kg, is assumed litres.
   Else fuel shows in the aircraft's unit in SkyDemon, by volume with the
   sim's US gallons, e.g. `25.0 imp gal (30.0 US gal)`.
5. Each payload goes onto the station of its kind, by whole words of
   their names: pilot, front seat, rear seats left and right, baggage. A
   row planned as one, e.g. "Row 2", is split over its two stations;
   payloads named as the aircraft's stations go onto those.
6. A station the plan puts nothing on keeps the aircraft's own payload,
   e.g. a default copilot; a seat beside a row planned as one is
   emptied.
7. After a load the app reads back what the aircraft took: some, e.g.
   with their own tablet, keep theirs.
8. The takeoff mass is SkyDemon's aircraft's empty weight, the payload
   and the fuel less the taxi fuel, in red above the maximum, left out
   for fuel of no known mass. The endurance is at the cruise burn, after
   the taxi fuel, without the unusable fuel.
9. Changing only the fuel or payload in SkyDemon leaves the avionics'
   flight plan alone. Saved again changed after the set-up, they are
   loaded again by rules 11 and 12 where the EFB app set up the cockpit,
   at the route's start before the aircraft has flown or in a
   [turnaround](#words-used-on-this-page) after the set-up there.
10. `the aircraft differs` where SkyDemon's aircraft's empty weight,
    maximum mass or the highest mass of its envelope differs by more
    than 2 % from the sim's empty weight and maximum gross weight, or
    its tanks' capacity from anything between the sim's usable fuel and
    all its tanks hold.

Loaded by the cockpit set-up:

11. The set-up loads them as **Load fuel and payload** does, with their
    switch on, the engines off and, but in a glider, the parking brake
    set, or once it is set before an engine runs, not fuel in assumed
    litres; their line says why not.
12. It loads none where you changed any of them since the last of these
    in this flight: a route's set-up, not the airport's alone, a load of
    the app's, or a landing; also back to what the aircraft held. Nor
    after a route plugin's set-up, which leaves the app no record before
    a landing, until the app loads them itself, e.g. with **Load**.
13. The app's own, from its first such set-up, load or landing in a
    flight until a restart, is what it put in or found, fuel burnt or
    taken out with an engine running, and fuel gone with the engines off
    no faster than an APU burns it, 3 gal a minute; yours, any other
    change, also by the aircraft itself. Fuel moved between tanks isn't
    seen.

## Before takeoff

<!-- efb/sender-sends.js checkTaxi, recheckTaxi, taxiText; efb/loads.js
taxiCheck -->

Guide: [Before takeoff](efb.md#before-takeoff).

1. The app checks as the aircraft taxies out from the route's start,
   faster than 5 kt, or hovers there, before it has flown: once a flight,
   and again after each turnaround and move, not as it taxies in.
2. They differ by more than 2 %, the fuel less up to the taxi fuel
   planned, the payload on the stations the plan loads, together. Fuel
   in assumed litres isn't compared, nor where no route counts.
3. Loaded after that, or the route saved again with others, the line
   goes, or says what differs then, without another notification. What
   you change in MSFS's own settings isn't followed. It goes with the
   takeoff.

## Create SkyDemon aircraft

<!-- efb/creator.js; internal/aircraft; routeserver/formopen,
aircraft.go -->

Guide: [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft).

1. It names the file as SkyDemon does, e.g.
   `Test Trainer 172 (D-EXXX).aircraft`, never over a file but as
   `… (D-EXXX) 2.aircraft` and so on, and writes into no folder that is a
   link. A second tap within 5 seconds makes no second file.
2. With a SimBrief user set up, each tap asks SimBrief for your latest
   plan, 6 times an hour at most: beyond, the file has no equipment.
   Only where the plan's aircraft is the sim's, of the same ICAO type
   and registration whatever its dashes, its equipment goes in: items
   10a and 10b, PBN codes and Mode S address.
3. Its cruise profile is the [cruise measured](#the-flight-summed-up),
   `MSFS measured`, else the sim's design cruise, `MSFS estimate`.

## When the cockpit is set up

<!-- shared/cockpit.js, power.js, set-again.js, setup-routes.js;
efb/sender-sends.js, sender-routes.js; route-plugin/plugin-offers.js -->

Guide: [When it sets up](cockpit-setup.md#when-it-sets-up).

Who sets up, and when:

1. Only the one that loads or sends the route sets up the cockpit for
   it: a route plugin that loads it, by itself or with **LOAD**; else
   the EFB app as it sends it, also one the plugin failed to load for
   good.
2. It sets up once a flight, at the route's start before the aircraft
   has flown, not taxiing (faster than 5 kt), with the switch on; never
   in the air or away from the start, also with **LOAD** or **Send to
   avionics** there. Until then it waits.
3. It waits for the avionics' power to last 5 seconds, as booting radios
   may restore their own frequencies, unless it was on as the flight
   started. They have power once their bus has 10 V, or the avionics
   circuit is on, or, where neither had power yet in the flight, the
   main bus has 10 V with the avionics master switch on.
4. A waiting route waits on while SkyDemonConnect doesn't answer, still
   reads the routes or can't read them. It is forgotten once another
   route is the newest, none is saved any more, SkyDemon routes are off
   or the flight is left; the newest again in that flight, it waits
   again, unless another route was set up meanwhile,
   `armed again after …` in [the log](#the-log-line-by-line); after
   another route, a route plugin loads it anew instead. Once a route
   plugin loads the routes, the EFB app forgets it.
5. A route loaded or sent before MSFS found all its points is loaded or
   sent again once it has, at its start on the ground, unless its flight
   plan was changed, and sets up with its VORs and NDBs; never found, it
   sets up without them.

What stays yours:

6. Each value is set over what the aircraft held, also what you or the
   booting avionics set before the set-up, which can't be told apart;
   but see [The transponder](#the-transponder) and rule 12 of [Fuel and
   payload](#fuel-and-payload).
7. After it nothing is set again in the flight, also when the route is
   loaded or sent again or one from elsewhere comes, but by rules 8 to
   24 and the [arrival presets](#arrival-presets).
8. After a move, where a set-up ran more than 5 NM away, the new place
   sets up once, as at a start, also for a route that starts where the
   flight flown began or one saved in flight, not sent yet. Where none
   ran, one still waiting waits on.

Read back and read again:

9. Each value is read back 2 seconds after it was set: the autopilot's
   altitude after its last [step](#the-autopilots-altitude), the fuel
   and payload after they went in.
10. Unchanged then, it is not taken; rounded to the aircraft's steps,
    e.g. 121.855 to 121.850 with 25 kHz channels, it is taken so; at
    another value, it was changed meanwhile.
11. 10 seconds after the last read back, each value is read again; one
    no longer as set, not taken or changed meanwhile is set again, once,
    where rules 2 and 3 still let it, but not over a code
    [The transponder](#the-transponder) leaves or a frequency tapped,
    see [The pilot log](#the-pilot-log), and read again 10 seconds
    later.
12. About 60 seconds after the read back, each radio's frequency is read
    once more, as a GTN 650 may boot until then: one back at the
    aircraft's own, also where you put it back, is set again as in rule
    11; one you tuned or flipped since stays yours. The altitude a G3000
    or G3X Touch put to 0 as its power came back is set again, too.

Changed at the start:

13. The route saved again, or another from the same start, before the
    aircraft has flown, sets again what it changed, also COM1 where it
    changed between VFR and IFR and the COM frequencies where MSFS's
    airport data changed; not the QNH; the fuel and payload by rule 9 of
    [Fuel and payload](#fuel-and-payload).
14. Each goes in only where the aircraft still holds what the set-up put
    there, or, of a side it didn't set, what it held at the last read
    back; else it stays, and its line says why. What the avionics
    changed as they started isn't yours.
15. With something to set, it waits as the set-up does, until the
    aircraft has flown, and reads back and again 10 seconds later, not
    after 60.

Anew with a tap, in the EFB app:

16. **Set up the cockpit now**, and **Send to avionics** or **Send
    again** once the avionics have the route, set up all of it anew as
    [Anew with a tap](cockpit-setup.md#anew-with-a-tap) says.
17. Until it sets, what was set up stays, and for good should the
    aircraft taxi, leave the start or fly, the switch go off or another
    route come (rule 13). Where the airport alone waits, a route from
    there takes its place. A tap in flight, or away from the start after
    a set-up, only sends the route.

A turnaround:

18. Each landing starts the set-up over once the aircraft slowed below
    30 kt. In the [turnaround](#words-used-on-this-page) the newest route at
    its start sets up as at a flight's start, once, also one saved in
    flight.
19. Then, and after a move, the route plugins set it up by their load
    where the flight plan is still that load, else load it or ask as at a
    flight's start, but ask again about one you answered with **KEEP**;
    the EFB app sets up one it sent, else sends it.
20. A route that comes as the aircraft taxies in, or stands with an
    engine running, waits for the turnaround, or, should the aircraft fly
    first, the next one at its start. A tap sets it up at once; the
    turnaround still loads or sends it, once, and its fuel and payload.
21. A route never sets up by itself where it starts within 1 NM of where
    the aircraft first took off since the flight began, its last
    turnaround or a hot turnaround's takeoff, e.g. a circuit, nor the
    route the avionics took last within 5 NM; only a tap does. Neither
    holds for the next route of a plan with several landings where the
    avionics took the one flown.
22. What counts as fuel and payload you changed starts anew at the
    landing: a refuel at the stand is yours.

Without a route:

23. Where no route counts, the airport where the aircraft stands, the
    nearest MSFS has within 5 NM, sets up as a VFR route's departure: the
    altimeter and the COM radios, set up by the route plugin where it
    loads the routes, else the EFB app, by rules 2, 3 and 6 to 12, at a
    flight's start, in each turnaround and after a move; never with
    SkyDemon routes off.
24. A route that counts later, e.g. with a tap or saved at the stand,
    sets up at its start; what you changed of the airport's set-up stays,
    as by rule 14, but not what rules 11 and 12 set again. Loaded or sent
    with a tap elsewhere, the airport still sets up first.

## What the cockpit set-up sets

<!-- shared/setup-steps.js; efb/pages.js setupCells;
route-plugin/message.js -->

Guide: [What it sets](cockpit-setup.md#what-it-sets).

1. The MFD's line names the transponder, also one not taken, only where
   all else fits in full, shortens its parts to fit 75 characters, then
   leaves the last out as `…`, but names what else wasn't taken; the EFB
   app shows each value of its own set-up, a route plugin's as the MFD,
   with the time, and below a tap, e.g.
   `COM1 Delivery 121.855: EDDP's, of the sim's airport data`.
2. What the EFB app set up stays shown until another route comes or the
   flight ends. A route plugin's shows after the avionics' name, at the
   time the app first had it, until the flight ends or the plugin sets up
   again.

## The fuel totalizer

<!-- shared/cockpit.js CockpitSetup.setTotalizer; route-plugin/avionics.js,
fuel-watch.js -->

1. The set-up of the G1000, the G3000 or the G3X Touch sets its fuel
   totalizer once the fuel was loaded and taken, also where the tanks
   held it already: the fuel remaining to the fuel on board, the fuel
   used to 0.
2. The G1000's counts all the tanks hold; the G3000's and the G3X
   Touch's the usable fuel. The G3000's fuel on board for its weights is
   set with it, at 6.7 lb a gallon.
3. The route plugin sets it so by itself on the ground with every engine
   off, a few seconds after the fuel on board changed by more than
   0.2 gal, e.g. by a fuel truck, but not as slowly as an APU burns it;
   and once where the totalizer starts at none, also in the air, as the
   G3000's and the G3X Touch's do, the G3000's after each power-on.
4. Else never in the air or with an engine running: a flight MSFS
   restarted so keeps the figures of the flight before.

## COM radios

<!-- shared/setup-steps.js, frequencies.js; shared/cockpit.js
airportAgain -->

The frequencies are of MSFS's data of the airport at the route's first
point, of several of a kind the first; the log lists them all.
COM1's active goes to the first it has, of rules 4 to 7 only one:

1. its Delivery;
2. its Apron, as at EDDM: a Ground MSFS's data names `APRON`, but not
   `GROUND/APRON`, which is the Ground;
3. its Ground;
4. its Tower;
5. its CTAF, else Unicom, the first that isn't a FIS;
6. its Radio (rule 11);
7. its Multicom, else its first CTAF or Unicom, e.g. a UK AFIS.

Of a VFR route, or none, at a field with neither Tower nor Ground,
Delivery comes last, also after rule 8's.

COM1's standby:

8. The next of these on another frequency. After those, where it has one
   of rules 4 to 7, whom you call outside the zone: of a VFR route its
   FIS, Approach, Departure radar, Center; of an IFR or mixed route its
   Departure radar, Approach, Center, FIS; then its CTAF, Unicom and
   Multicom.
9. Where MSFS's data has none but on COM1's active, the FIS is
   openAIP's, with an openAIP key, see
   [openAIP's FIS of an airport](#openaips-fis-of-an-airport).

What counts as a FIS, and as the field's Radio:

10. A FIS is a frequency MSFS's data names with `INFORMATION`, but no
    ATIS, AWOS or ASOS, or one of the kind FSS not named `RADIO`; not the
    field's Radio, nor, at a field without a Tower, an FSS named after the
    field, unless named as an FIR's, e.g. `MILANO INFORMATION` at LIMB.
    Behind one on COM1's active, e.g. a UK AFIS, the next goes on standby.
11. The field's Radio, as MSFS's data has a German field's "Radio" or
    "Info", is an FSS named after the field, at a field without a Tower
    and without a CTAF or Unicom but a FIS of another name, e.g. at
    EDMK, `KEMPTEN-DURACH`, the FSS `KEMPTEN`. A US field, by MSFS's
    region K, P, TJ or TI, has none: its FSS is Flight Service.
12. An FSS is named after the field where each word but its kind, e.g.
    `INFO`, is in the airport's name or city in MSFS's data; one named as
    an FIR's by the airport's name alone, and where that has several words
    by one after its first, e.g. `LETNANY INFORMATION` at Praha Letňany.

COM2, and the rest:

13. COM2 goes by the departure's ATIS, told apart by their names, e.g.
    `ATIS DEP` or `ARR ATIS`:

    | MSFS's data                          | COM2's active                                                                    | COM2's standby                                            |
    | ------------------------------------ | -------------------------------------------------------------------------------- | --------------------------------------------------------- |
    | two ATIS or more                     | the departure ATIS, else the first not named an arrival's, else the arrival ATIS | another ATIS on another frequency, the arrival ATIS first |
    | one ATIS, else an AWOS, else an ASOS | it                                                                               | guard, 121.500                                            |
    | none of these, or no airport         | guard                                                                            | stays as it is                                            |

14. The summary names the actives by their kind, e.g. `COM TWR/GUARD`.
15. Each radio's receive is turned on where the audio panel shows it off,
    also of the radio you transmit on, never off; the mic stays.
16. Values that tune the same are one frequency, e.g. 135.150 and its
    8.33 kHz channel 135.155; one MSFS's data lists as both goes on as
    the channel, e.g. EDAQ's Tower.
17. Where the route's lookup found no airport at its start, it is looked
    for again by its code, then within 1 NM, else only guard is set.

## NAV, ADF, heading and course

<!-- shared/setup-steps.js navaidSteps, courseSteps; shared/courses.js,
frequencies.js -->

1. NAV1 and NAV2 leapfrog the route's first three VORs, so that NAV1's
   flip-flop past the first tunes the next, each line with the station's
   name, see [The sim's names](#the-sims-names), e.g.
   `NAV1 114.70 RDG (RODING): the route's first VOR`; the MFD shows the
   actives' idents. A side without its VOR stays.
2. Where no radio aid of the route is a VOR to tune, the line says why of
   two of them, by their number from the departure, e.g.
   `NAV not set: point 12 RDG: loaded as a user waypoint`; without radio
   aids, `no VOR on the route`.
3. The heading bug goes to the first leg's true course less MSFS's
   magnetic variation there, `Heading bug not set: no autopilot`
   without one.
4. Each NAV radio's course goes to the course in to the VOR on its
   active, on the route's leg to it, by the station's own declination,
   else MSFS's variation; without a VOR, the first leg's. One other than
   the heading bug's is on the EFB app's page, not on the MFD.
5. A first leg of no length sets neither:
   `Heading and course not set: a first leg of no length`.
6. The ADF's standby goes to the route's first NDB, else
   `ADF not set: no NDB on the route`.

## The altimeter

<!-- shared/setup-steps.js qnhSteps and the rest; shared/constants.js
INHG_PREFIXES, INHG_AREAS -->

1. The altimeter goes to QNH, MSFS's sea-level pressure there, at which
   it shows the field's elevation, rounded down as ICAO rounds a QNH,
   e.g. 1018.6 hPa as 1018, then set to exactly that. Not below 900 or
   above 1100 hPa.
2. It is in inHg, to 0.01, at a field of the USA and its territories, the
   Marshall Islands, Micronesia, Palau, Canada, Mexico, Japan, Belize and
   the Bahamas, told by its ICAO code, the route's where MSFS hasn't
   found it, else MSFS's region of it, else its place; else in whole hPa.
   An altimeter in the other unit shows its nearest, e.g. 1018 hPa as
   30.06 inHg.
3. It goes in by MSFS's B key, which takes the altimeter off STD where
   the aircraft does, then by the exact value. One left on STD isn't
   taken, `(the altimeter is on STD)`, but where the QNH reads as
   1013 hPa or 29.92 inHg; the G3000 keeps the QNH as its first PFD's
   preselected setting then.
4. It is read back from the first altimeter; one that took the B key but
   not the exact value holds the sim's pressure, as its line says. A
   second PFD's or standby altimeter gets the exact value too; the COWS
   DA40's standby one to 0.01 inHg, from 28 to 31.5.

## The autopilot's altitude

<!-- shared/setup-steps.js altitudeSteps and the rest; shared/cockpit.js
CockpitSetup.altInitialized; shared/constants.js AP_ALT_EVENT -->

1. The preselector goes to the route's altitude, rounded to 100 ft, a
   flight level as its feet, e.g. FL65 as 6500 ft: of a VFR route the
   first leg's altitude, else the route's; of an IFR route, also
   SkyDemon's IFR+VFR, its filed level, else as a VFR route.
2. Not tried for a route without an altitude,
   `no altitude in the route`, without an autopilot, or with an altitude
   hold engaged,
   `Autopilot altitude not set: altitude hold on`. Black Square's
   Bonanza's KAS 297B is set by its knob, see
   [The avionics](#the-avionics).
3. The G3X Touch's autopilot, and the G1000 NXi's unless the aircraft
   sets `alt-sel-compat` to false or announces a KAP 140, take MSFS's
   event as a step towards it, and get it again until they hold it; two
   in a row that didn't move it, it is not taken.
4. The altitude select of a G1000 NXi, G3000 or G3X Touch may not be
   initialised yet: the PFD shows none selected and the autopilot arms
   no capture. Where it holds the altitude already, e.g. of a flight
   before, the route plugin sends 100 ft above first. Still not
   initialised, it is not taken, `(no altitude selected on the avionics)`.

## The transponder

<!-- shared/setup-steps.js transponderSteps; shared/constants.js
VFR_CODES, FREE_CODES -->

1. Of a VFR route, the code goes to the VFR one by the departure's ICAO
   code, else MSFS's region: 1200 for C and the FAA's K, PA, PF, PO, PP,
   PH, PG, TJ and TI, 7000 for E, L, GC and GE; elsewhere
   `Transponder not set: no VFR code known for FACT`. Its mode stays.
2. Only over 1200, 7000, 2000, 2200 or 0000: any other
   `stays, not set to 7000: ATC may have assigned it`, also one dialled
   within the next 10 seconds.
3. Once a flight, before its first landing, not as the route changes,
   and anew after a [move](#words-used-on-this-page). In a turnaround or
   with a later tap:
   `Transponder not set: it is set only once, before the first takeoff`.

## Arrival presets

<!-- shared/cockpit.js CockpitSetup.arrive; shared/arrival.js -->

Guide: [Arrival presets](cockpit-setup.md#arrival-presets).

1. They come in flight, with the switch on, within 30 NM of the route's
   last point, an aerodrome MSFS knows, and nearer it than the
   departure; never for a route that ends within 1 NM of its start.
2. Once a destination in a flight, anew after a turnaround or a hot
   turnaround, also one reached before; a route saved again in flight
   with another destination presets that one.
3. The one that sets up the cockpit presets them, for the route
   SkyDemonConnect serves, also where the avionics kept their own, e.g.
   after **KEEP**, but for one you picked, or that starts at the
   destination of the one flown, only once loaded or sent, until then for
   the route before; SimBrief's alternate only where it is flown.
4. COM1's standby goes to the first of the Approach, the Tower, rules 5 to
   7 of [COM radios](#com-radios), MSFS's FIS and openAIP's; of a VFR
   route to a field with neither Tower nor Ground, rules 5 to 7 go first.
   COM2's goes to the ATIS named an arrival's, else one named neither,
   else a departure one, else the AWOS, else the ASOS.
5. A frequency on either radio already, active or standby, isn't
   preset. A standby that holds the other of the two stays: the one for
   it goes on the other radio's standby.
6. The QNH, where MSFS has a METAR there, is told, in the field's unit,
   never set.
7. A preset unchanged 2 seconds later is not taken and not set again.

## SimBrief's import

<!-- simbrief; simbriefimport/import.go, text.go, ask.go -->

Guide: [Importing from SimBrief](simbrief.md#importing-from-simbrief), what
goes to SimBrief in
[What SkyDemonConnect exposes](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#what-skydemonconnect-exposes).
The tray's and the EFB app's imports run one at a time, the EFB app's 6
times an hour at most.

| Part           | From SimBrief's plan                                                                                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Points         | the navlog's, between the departure and the destination, without the top of climb and of descent. An IFR plan leaves out the SID's but its last and all the STAR's, where the navlog names them; a VFR plan keeps all |
| Level          | the cruise altitude, in feet where the ICAO route says so, e.g. `N0100A045`, else a flight level above the departure's transition altitude, and from FL180                                                            |
| Rules          | IFR as SkyDemon's IFR+VFR, which keeps its VFR charts; the forms and MSFS's flight plans take that as IFR                                                                                                             |
| Departure time | the off-block time, `sched_out`, else the takeoff time, in UTC                                                                                                                                                        |

1. The aircraft is the one in SkyDemon's `Aircraft` folder with the
   registration of SimBrief's airframe, whatever its dashes; of several,
   the one of the plan's ICAO type, else the only one of its model, else
   the first by file name; of none, e.g. for SimBrief's own airframes,
   the only one of the plan's type. The text says where it may not be
   yours.
2. One model has the same three digits or more, e.g. a T182 and a C182,
   or one maker and two digits or more of one within the other's, e.g.
   a `Beechcraft Bonanza G36` and a BE36; a name's avionics or engine
   power make none.
3. The cruise profile is the one your newest route with that aircraft
   names, of your 50 newest; else the one closest to SimBrief's cruise
   airspeed at the route's level; else the aircraft's first.
4. The block fuel, `plan_ramp`, goes in by the fuel's usual density,
   e.g. 0.72 kg/L for avgas, or by mass, plus the aircraft's unusable
   fuel, as SimBrief plans usable fuel: the main tanks first, then the
   centre, aux, tip and external ones, then the rest, each up to its
   capacity; more than all hold is left out.
5. The passengers, `pax_count` of `pax_weight`, sit front first. Where
   SimBrief's empty weight, `oew`, is 50 kg or more above SkyDemon's,
   it holds the crew, and they sit besides the pilot; else the first is
   the pilot. Without passengers the pilot keeps SkyDemon's weight.
   Those beyond the seats sit on the last one.
6. The bags and freight, `cargo`, go onto the baggage points, the first
   taking all, up to any limit SkyDemon sets. The other loading points,
   and fuel or payload the plan doesn't give in kg or lb, keep
   SkyDemon's defaults.
7. SimBrief's first alternate is the file's second route, from the
   destination, with the route's payload and the fuel on landing,
   `plan_landing`; it is never handed out, by rule 12 of
   [Routes with several landings](#routes-with-several-landings).
8. A warning comes first, the plan saved all the same, where SimBrief
   made it more than 12 hours ago, unless planned ahead: at most 36
   hours ago, with its off-block time at most 36 hours ahead or 2 hours
   past; or where the aircraft stands in MSFS more than 5 NM from the
   departure.
9. Where you changed `SimBrief.flightplan` in SkyDemon, the same plan
   again, by SimBrief's ID and time, makes it ask: the EFB app's card
   keeps yours after about 2 minutes. A newer plan replaces it, once
   your route is kept as `SimBrief (your changes).flightplan`, over an
   older copy of its own, else numbered; where none can be written,
   nothing is saved. The copy is no newest route until you save it in
   SkyDemon.
10. Each import logs SimBrief's values as read,
    `simbrief: plan … as read: …`, never your SimBrief user.

## SimBrief's files

<!-- simbriefimport/config.go, airframes.go, airframesfile.go;
simbrief/record.go -->

In `%LOCALAPPDATA%\SkyDemonConnect` unless said:

| File                                                      | Holds                                                                                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `simbrief-user.txt`                                       | your SimBrief username or pilot ID, see [Settings](reference.md#settings); a change applies at once                                 |
| `SimBrief.flightplan`, in SkyDemon's Routes folder        | the plan imported last, its routes named e.g. `SimBrief EDDK-EDLN` until the first starts or ends 1 NM off                          |
| `SimBrief (your changes).flightplan`, numbered, there too | your changed route, kept as a newer plan replaced it                                                                                |
| `simbrief-written.json`                                   | the last 20 files SkyDemonConnect wrote, with a checksum and the alternate's points: one unchanged since is its own, not your route |
| `simbrief-airframes.json`                                 | for Plan in SimBrief, your SimBrief airframes, 20 at most, and your latest plan's units, with a hash of your SimBrief user          |

## Plan in SimBrief

<!-- forms/simbrief.go; simbrief/passengers.go Aboard;
simbriefimport/airframes.go -->

Guide: [Planning in SimBrief](simbrief.md#planning-in-simbrief),
what the browser sends in [The route server](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-route-server).
What the route doesn't have is left out.

| Field                  | From SkyDemon's route                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `orig`, `dest`         | as on [VATSIM's form](#vatsims-form), not ZZZZ                                                                               |
| `type`, `reg`          | rules 1 and 2                                                                                                                |
| `callsign`             | the registration without its dashes, of 7 characters at most                                                                 |
| `pax`                  | everyone aboard, the pilot too, see rule 4                                                                                   |
| `minfob`               | the usable fuel the tanks hold, as a weight; SimBrief adds up to it                                                          |
| `cargo`                | what the baggage points hold                                                                                                 |
| `units`                | as your latest SimBrief plan, else `LBS` for fuel shown in pounds or an N registration, else `KGS`; the weights in thousands |
| `fl`, `flightrules`    | the cruising altitude in feet; VFR or IFR                                                                                    |
| `date`, `deph`, `depm` | the off-block time, in UTC, as on VATSIM's form                                                                              |
| `route`                | VATSIM's form's route, the positions to the second                                                                           |

1. Given `reg`, SimBrief loads your airframe of that registration over
   the link's values. So your SimBrief airframe of SkyDemon's
   registration and model, the newest of the plans fetched, goes by its
   Internal ID as `type`, without `reg`; one of SimBrief's own airframes
   by SimBrief's type with `reg`; else SkyDemon's type and registration.
2. `reg` goes in capitals with its dashes, of at most 7 letters and
   digits, and not where you saved an airframe of another model with it.
3. A link too long leaves out the fuel and the baggage; with more than
   about 90 points no page opens.
4. Where the airframe's empty weight, as imported before, holds the
   crew, the pilot isn't counted; a pilot alone gets one passenger.
   SimBrief likely adds its airframe's bags to the baggage: set them to
   0 there.

## VATSIM's form

<!-- forms/vatsim.go; routeserver/formopen -->

Guide: [Filing on VATSIM](flight-plans.md#filing-on-vatsim).

| Field                  | From SkyDemon's route and aircraft                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Callsign               | the registration without its dashes, e.g. DEXXX, also as REG/                                                                               |
| Aircraft               | the type, ZZZZ with TYP/ for one that is no ICAO designator; the wake category L up to 7,000 kg maximum takeoff mass, M below 136,000 kg, H |
| Equipment              | SkyDemon's, and its transponder, with S added where it lists V, O and L; PBN/, NAV/, COM/, and the Mode S address as CODE/                  |
| Rules                  | the route's; the type of flight G                                                                                                           |
| Departure, destination | openAIP's ICAO code of the first or last aerodrome, else that of the sim's nearest airport with four letters; else ZZZZ with DEP/ or DEST/  |
| Off blocks             | the route's departure time if 15 minutes to a day ahead, else 15 minutes from now, rounded up to 5 minutes; in UTC, with DOF/               |
| Speed and level        | the profile's true airspeed at the route's level, else at its highest leg's                                                                 |
| Route                  | DCT between points named as in [Which name goes where](names.md#which-name-goes-where), else positions to the minute                        |
| EET and endurance      | the legs' times in still air; the fuel planned less the taxi and the unusable fuel, at the cruise burn                                      |

1. It doesn't open without a registration, for a callsign over 7
   characters, nor for more than about 100 points.
2. An aircraft neither in the route nor in SkyDemon's `Aircraft` folder
   leaves the type, the equipment, the speed and the times empty.
3. A plan filed with MSFS closed has the last session's airport codes.
4. A second tap within 5 seconds, or while it still opens, doesn't
   open the same form again, nor SimBrief's page; one corrected in
   SkyDemon, for another route of the file, or once the points' codes
   came, does.

## MSFS's flight plans

<!-- routeserver/msfs.go MSFSPlan; pln/pln.go, save.go;
cmd/skydemon-connect/msfs.go -->

Guide: [Flight plans for MSFS](flight-plans.md#flight-plans-for-msfs).

1. It saves the route handed out as e.g.
   `Padova - TrevisoS.Angelo.pln`, or `Plan (route 2 of 3).pln` of a
   file of several, never over another plan, but as `… (2).pln` and on;
   the same plan again is the file that holds it.
2. It has the route's rules and level, else its highest leg's, in feet,
   each point at the altitude of the leg to it, the departure and the
   destination at 0 ft.
3. An aerodrome is the sim's airport by its code, once MSFS gave its
   airports; until then a user waypoint, which the box says.
4. Every other point is a user waypoint, also a navaid or waypoint of
   the sim's, as MSFS 2024 fails a plan with one it can't find, named
   as in [Which name goes where](names.md#which-name-goes-where).
5. The names are those of the click, before openAIP's came `VRP01` and
   the like; a later click saves a new file.

## Names of the route's points

<!-- route/route.go Namer, countries.go; routeserver/names.go;
ident/ident.go; route-plugin/users.js; efb/sender.js -->

Guide: [Names of the route's points](names.md).

1. Each point gets the name of the first source that has one: your user
   waypoints, openAIP, the sim's waypoints, VORs and NDBs, GeoNames. Your
   user waypoints name only the points SkyDemon has as yours, GeoNames
   only towns, and neither kind is looked up in openAIP or the sim's.
2. A name is one line, 40 characters at most. Its ident has up to 5
   letters and digits: the ICAO code, the navaid's identifier, or the
   name made short, e.g. `NOVEMBER 1` becomes `N1`, `Mühlwiese` `MUHLW`.
3. Names never make the route a new one. The route plugins keep the
   idents they first got for a route while it stays the same in the
   flight, the EFB app while it stays the newest: they may differ.

## Points matched to the sim's

<!-- shared/facilities.js, constants.js; position/airport.go;
simfixes/namer.go match, twinOf; route-plugin/users.js -->

Guide: [How points are matched and named](names.md#how-points-are-matched-and-named).
The route plugins match so as they load a route, and SkyDemonConnect for
the outputs it writes, e.g. the GTN's plan.

1. An aerodrome is the sim's nearest airport within 1 NM whose code is
   only letters and digits; where the sim's nearest airport has another
   code, e.g. a heliport's `DE-0123`, only within 500 m of it.
2. A radio aid is the sim's nearest VOR or NDB within 0.25 NM (463 m);
   any other point the sim's nearest waypoint, VOR or NDB within 0.1 NM
   (185 m). The waypoints are IFR, terminal, RNAV and VFR ones; the VORs
   include DMEs and TACANs, not ILSs or VOTs. Within 10 m, a VOR goes
   before an NDB, and for other points a waypoint before both.
3. A town and your user waypoint are never matched. Runways, circuits
   and procedures aren't carried over.
4. Every other point is a user waypoint at its position, named by its
   ident, with a digit added where two would be the same, e.g. the
   second `ECHO` as `E3` beside `ECHO 2`; an ident with a digit gets
   none, a second `TOWER 12` is named by its kind.
5. A point without a name is named by its kind, numbered from 01 along
   the route, after 99 with letters, `0A` to `ZZ`; `NAV` is also a radio
   aid whose search failed, `WPT` also a point on the same navaid or
   waypoint as the point before. User waypoints you made in the G1000
   stay.
6. Where MSFS doesn't answer the search for a point within 10 seconds,
   e.g. still loading its data, the point stays a user waypoint for now,
   after two such also the later ones, and the MFD says how many aren't
   found. Once they are, it is loaded or sent again by rule 5 of
   [When the cockpit is set up](#when-the-cockpit-is-set-up).

## openAIP's names

<!-- cmd/skydemon-connect/openaip.go; openaip/names.go, countries.go,
cache.go, client.go -->

Guide: [Names from openAIP](names.md#names-from-openaip).

1. The key is `OPENAIP_API_KEY`, if set, else the first line of
   `openaip-key.txt` not blank. More than one word is none: a balloon
   says so.
2. A point's countries are those of the sim's airports within 30 km of
   it, and of the nearest within 300 km, by their ICAO codes, e.g. `ED`
   and `ET` Germany. A territory, e.g. Jersey, adds its country.
3. Of a route in more than 10 countries, only those of the most points
   are asked for; the log names the rest. Until MSFS gave its airports
   once, there are no names.
4. openAIP's nearest item is taken: the airport within 1 NM of an
   aerodrome, the VOR or NDB within 0.25 NM of a radio aid, the
   reporting point within 300 m of one, and within 100 m of a point of
   no known type. A reporting point's name has its airport's code, e.g.
   `ECHO (EDXY)`. The codes and identifiers, not the idents made short,
   go in VATSIM's form and SimBrief's page.
5. openAIP's server `api.core.openaip.net` gets the key in a header.
   Its answers are kept in `%LOCALAPPDATA%\SkyDemonConnect\openaip`, by
   kind and country, used offline too, fetched again after 28 days, an
   AIRAC cycle, and deleted after 90.
6. After openAIP refused the key, nothing is asked for an hour, and a
   balloon says so, once until the key is saved again.

## openAIP's FIS of an airport

<!-- openaip/fis.go, sector.go; routeserver/fis.go; efb/fis.js;
shared/constants.js FIS_MS -->

Guide: [The FIS of an airport](names.md#the-fis-of-an-airport),
its log lines in [the log, line by line](#the-log-line-by-line).

1. The cockpit set-up asks for it by rule 9 of [COM radios](#com-radios),
   on this PC only, see
   [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-route-server),
   and waits up to 8 seconds.
2. It asks openAIP for all FIS sectors of the airport's countries, by
   its ICAO code and by rule 2 of [openAIP's names](#openaips-names).
3. Of the sectors over the airport that begin at GND, or at most 1000 ft
   above the airport or 3000 ft above the sea, the lowest is taken, of
   several the smallest; its primary frequency, else its first a COM
   radio tunes; named as the frequency, e.g. `MUENCHEN INFORMATION`,
   else as the sector.
4. The sectors are kept as the names are, e.g. `airspaces_DE.json.gz`. A
   country that takes over 5 seconds is there the next time.
5. Without a key, an answer or a sector over the airport, or with
   SkyDemon routes off, there is none.
6. In flight the EFB app asks for that, in that order, at the aircraft's
   altitude: again 10 NM on, 1000 ft up or down, or as far as the
   nearest edge or limit of one was, every 2 minutes at most. Without an
   answer it asks once more after 30 seconds; the FIS shown stays up to
   20 NM on.

## The sim's names

<!-- simfixes/namer.go, store.go; shared/names.js -->

Guide: [Names from the sim's navigation data](names.md#names-from-the-sims-navigation-data).

1. SkyDemonConnect asks MSFS for all its waypoints, VORs and NDBs as it
   connects, and again as a flight starts where MSFS gave only part.
2. Its name and ident are the sim's ident. A waypoint's ident of five
   letters, and a VOR's or NDB's of two or three, go in VATSIM's form and
   SimBrief's page; one with digits doesn't.
3. Of the sim's VOR or NDB without openAIP's name of the same ident, the
   pilot log shows MSFS's name of the station below its ident, e.g.
   `RODING` below `RDG`, and the cockpit set-up's NAV and ADF lines after
   it, cut at 20 characters; the MFD's line has the ident alone.
4. The lists are kept in `%LOCALAPPDATA%\SkyDemonConnect\fixes` and name
   a route until MSFS's own of the session came, which replace them.
   With MSFS connected but no lists kept, the names wait for MSFS's up
   to a minute; the log tells how many came.

## GeoNames' towns

<!-- geonames/namer.go, client.go, cache.go; places/places.go;
cmd/skydemon-connect/towns.go -->

Guide: [Town names from GeoNames](names.md#town-names-from-geonames).

1. A town gets the name of a GeoNames populated place within 1 km, from
   its country's list where that is kept, else from `places.bin.gz`,
   made of GeoNames' `cities500`, which ships with the release.
2. The nearest place is taken, but an administrative seat within 50 m
   of it, or a capital's, a state's or a district's seat at most 150 m
   farther, is the town; of a part of a place, such a seat within 1 km.
3. The ident is made as by rule 2 of
   [Names of the route's points](#names-of-the-routes-points), without
   spelled letters. It is no official code: VATSIM's form and SimBrief's
   page keep the town's coordinates.
4. A town's country is that of the nearest bundled place within 50 km;
   where one of another country is less than 3 km farther, both. Of at
   most 10 countries, those of the most towns, GeoNames' list is
   fetched, e.g. `AT.zip` from `https://download.geonames.org/export/dump/`,
   and kept in `%LOCALAPPDATA%\SkyDemonConnect\geonames` as openAIP's
   answers are, see rule 5 of [openAIP's names](#openaips-names).

## Your user waypoints' names

<!-- userwaypoints/userwaypoints.go, namer.go -->

Guide: [Names of your user waypoints](names.md#names-of-your-user-waypoints).

1. SkyDemonConnect reads each `*.userwaypoints.gpx` of SkyDemon's
   `Waypoints` folder, up to 16 of 8 MiB each, as it starts and as one
   is saved, added or deleted; one it couldn't read, e.g. an online-only
   OneDrive file while offline, again later, going by what it read of it
   last.
2. With `-routes`, that is the one beside the nearest `Routes` folder
   the given one is in, else beside it.
3. A point SkyDemon saved as your user waypoint gets the name of the
   nearest within 25 m; other points don't, also right at one.
4. The ident is the waypoint's identifier in capitals, where that has up
   to 5 letters and digits, else one made short of the identifier or the
   name, e.g. `Test 1` becomes `TEST1`. VATSIM's form and SimBrief's page
   keep the point's coordinates.

## The tray and the log

<!-- tray; cmd/skydemon-connect; targets; notice; logfile;
simconnect/messages.go -->

Guide: [Settings, tray and options](reference.md#tray-icon).

1. Of many UDP addresses the menu lists some, the failing ones first.
2. The icon turns red when sending fails to every address, or to every
   one you named but `127.0.0.1`, or whose name isn't found for 30
   seconds; not for `auto`'s broadcasts alone.
3. The route is named as the MFD names it, as looked up last: one saved
   a moment ago shows the next time the menu opens.
4. A line why the routes don't reach the avionics stays while that
   lasts; a balloon tells it once as it starts.
5. Greyed out: **File on VATSIM…**, **Plan in SimBrief…** and **Save
   route for MSFS** with the routes off; **Open log** where no folder
   for the log was writable; **Check for updates now** with updates off,
   in a development build, while the settings file can't be read, or by
   rule 7 of
   [Updates](#updates). Without a route the three say so once clicked.
6. Run as administrator, it opens the browser, the log and the settings
   file without administrator rights.
7. While MSFS runs, a balloon also tells what the EFB app can't get, as
   the routes aren't served, their answers can't be proven, or MSFS
   hasn't loaded the plugin just installed.
8. What isn't told before it quits, the log says; what stays true, e.g.
   a plan imported, is kept in
   `%LOCALAPPDATA%\SkyDemonConnect\notices-kept.json`, up to 4 KB, and
   told at the next start within 24 hours.
9. In an active pause the position sent stands still.

The log:

10. It is next to the exe, but in `%LOCALAPPDATA%\SkyDemonConnect` where
    the exe's folder is read-only, a link or another user's, or, run as
    administrator, one others may change, e.g. under `C:\Program Files`.
11. A copy whose log is in use, e.g. by a copy in another Windows
    session, logs in `%LOCALAPPDATA%\SkyDemonConnect`, its first lines
    naming the file; where that is in use too, none, as with `-console`.
12. The log stops at 32 MiB.
13. The log of a run that crashed or was ended in Task Manager is kept as
    `SkyDemonConnect.crash.log`, and a balloon says so.
14. Only one copy runs at a time in a Windows session. A copy MSFS
    starts waits up to 23 seconds for one still ending; with MSFS run as
    administrator, it first asks one that isn't to quit, then waits up to
    30 seconds for it. Any other start waits up to 3 seconds, not at all
    while the other's tray icon shows.
15. A copy MSFS or Windows at logon starts that finds another still
    running, or that MSFS starts and can't start, says why in
    `SkyDemonConnect.other.log`, next to the log; any other says that
    SkyDemonConnect already runs.

## Start with MSFS and Windows

<!-- cmd/skydemon-connect msfsstart.go, startoptions.go, logonstart.go;
exexml -->

Guide: [Start with MSFS](reference.md#start-with-msfs) and
[Start with Windows](reference.md#start-with-windows).

1. The entry in `exe.xml` has `-auto` alone, the one Windows starts
   `-logon` alone. Ticking either saves this copy's options as settings
   where they differ from the defaults. While the settings file can't be
   read, ticking saves nothing.
2. Other options, e.g. `-demo` or `-console`, are for one start, never
   saved.
3. Start with MSFS is ticked only for an entry of this copy, of `-auto`
   alone, with its options saved; else the window says it is set up
   differently. Start with Windows stays ticked meanwhile, the window
   saying it runs this copy without them.
4. Start with MSFS is greyed out where no MSFS 2024 was found, also one
   never started. Where one install's `exe.xml` can't be changed, e.g.
   read-only, a box says which it changed, which not, and why.
5. Where `exe.xml` can't hold the exe's path, a box says to move the
   exe.
6. MSFS's copy exits as MSFS or MSFS's SimConnect session ends;
   restarted from the settings window, only as the session ends.
7. Start with Windows is the value `SkyDemonConnect` in
   `HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run`,
   greyed out in a copy run as administrator as another Windows user.
8. Ticking either warns where other users may change the exe or its
   folder, see [Run as administrator](reference.md#run-as-administrator),
   or where that gets tidied up, e.g. Downloads.

## Traffic and GDL90

<!-- simconnect/traffic.go; feed/feed.go, gdl90.go, weather.go; gdl90;
fisb; efb/weather.js, constants.js -->

Guide: [Traffic](reference.md#traffic),
[GDL90](reference.md#gdl90) and [Weather](reference.md#weather).

1. Of more than 50 aircraft, the airborne ones go first, then those
   moving on the ground, then the parked ones, each nearest first.
2. GDL90 alone carries the kind: a helicopter is a rotorcraft, one below
   15,500 lb without an engine a glider, the others by their maximum
   gross weight light, small, large or heavy, light where MSFS doesn't
   tell.
3. The label is the flight ID where MSFS gives the airline as a 3-letter
   ICAO code and a flight number, at most 8 characters, e.g. `EZY45AB`;
   else the ATC ID, mostly the registration; else `T` and its made-up
   ICAO address. GDL90 sends it upper case, letters and digits only.
4. An aircraft MSFS keeps in place, at once in a pause, else after
   2 seconds, is sent there at a speed of 0.
5. With traffic off in the settings, MSFS isn't asked for it.
   `-test-traffic`'s replaces MSFS's.
6. An address you give port 4000 gets no GDL90, as the ForeFlight
   messages go there.
7. GDL90's altitudes are pressure altitudes, at 29.92 inHg (1013 hPa),
   for an EFB to place flight-level airspace right; X-Plane's are MSL.
8. The log says `gdl90: GDL90 on port 4000 to …`, as that changes, or
   `gdl90: GDL90 off`.

Weather:

9. The EFB app looks METARs up in MSFS in a flight while GDL90 is on, to
   an address not given port 4000, also with SkyDemon routes off. It
   hands over those of the route's aerodromes, of a SimBrief plan's
   alternate, and of up to 10 stations at the 50 nearest airports with a
   hard runway within 50 NM, 30 lookups at most.
10. It looks them up every 5 minutes, as the route or the flight changes,
    and a minute later where none went.
11. SkyDemonConnect keeps each station's latest 2 hours, of that flight
    and SimConnect session, 30 at most, the oldest going first.
12. Each goes as a FIS-B text report, from a ground station at its
    airport, where the EFB app found it in MSFS, else from one station
    for the flight, where the aircraft was as the first such went; one
    whose METARs are dropped, all as a new flight begins, SkyDemon shows
    as out of reach. The log says which go from where.

## The settings file

<!-- settingsfile; cmd/skydemon-connect settings*.go; targets -->

Guide: [Settings](reference.md#settings).

1. `settings.txt` holds the options Start with MSFS saves, one a line
   without the dash, in any case, e.g. `UDP=auto`: `-udp`, `-no-xatt`,
   `-no-traffic`, `-no-gdl90`, `-no-route`, `-routes`, `-name`,
   `-efb-window` and `-updates`. Lines starting with `#` are comments.
2. A wrong line is left out: a balloon and the window say so, the log
   why (`settings:`). A file none of whose lines reads isn't written over.
3. A file that can't be read, e.g. open in another program, or is over
   64 KB, isn't used, as the window and a balloon say; until then,
   updates aren't checked or installed without `-updates` given.
4. The SimBrief user, the openAIP key and the EFB app's switches of the
   cockpit set-up are in `simbrief-user.txt`, `openaip-key.txt`,
   `cockpit-setup.txt` and `cockpit-loads.txt` (`off` while off) beside
   it, each on its first line not blank, in any encoding of Notepad's.
   One that can't be read leaves its field empty, or its switch off
   until it can be.
5. A change by hand applies from the next start, but `updates=` at the
   next check. In the window, the SimBrief user, the channel, traffic,
   GDL90, the EFB page's window and **Tablet address** apply at once,
   the openAIP key with the routes on; the rest from the next start,
   which the tray offers at once, with the options of this one, but not
   for the openAIP key alone.
6. A Routes folder that doesn't answer at once, e.g. on a server off, is
   taken unchecked, as the balloon says.
7. Greyed out also: **Send traffic** with `-test-traffic`.
8. `auto` covers every network adapter with IPv4 and broadcast, also
   e.g. Hyper-V's or WSL's, public Wi-Fi, and VPNs whose adapter looks
   like Ethernet to Windows; not dial-up or tunnel adapters.

## Updates

<!-- appupdate; update; cmd/skydemon-connect updates.go -->

Guide: [Updates](reference.md#updates); the download's checks are in
[SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#updates).

1. It checks as it starts and every six hours; a copy MSFS started,
   which installs only as MSFS closes, a minute after it starts.
2. A newer version is extracted into `SkyDemonConnect-update` next to
   the exe, also in flight, and installed only while MSFS isn't running:
   a copy you started quits once MSFS is closed and starts the new
   version with the same options; one MSFS started installs as it quits
   with MSFS.
3. A download not installed, e.g. as SkyDemonConnect was quit in flight,
   is installed at the next start if that check finds the same release,
   else deleted.
4. The new version updates the plugin at once. A copy in a console window
   doesn't update itself, and one flying the demo doesn't install.
5. The files replaced are kept, e.g. as `SkyDemonConnect.exe.old`, until
   the new version runs. If installing fails, they are put back: a copy
   you started starts again, one MSFS started is the old version at
   MSFS's next start.
6. Should the new version not start within a minute, or, started by
   MSFS, crash three starts in a row before its tray icon shows, the old
   one is put back, with its plugin, and that version tried again only by
   **Check for updates now**.
7. A copy doesn't update itself where its exe isn't named
   `SkyDemonConnect.exe`, or it runs as administrator in a folder others
   may change; nor, until it starts again, where it can't write to its
   folder, e.g. below `C:\Program Files`.

## The log, line by line

<!-- routeserver efb.go, server.go, setup.go, names.go; openaip/fis.go;
openaip, simfixes, userwaypoints namer.go; efb/tracker.js;
efb/weather.js -->

Guide: [Log](reference.md#log); the lines a pilot looks at are in
[the message list](troubleshooting.md#in-the-log).

The cockpit set-up:

1. What the EFB app's set-up shows goes to the log with its next request
   for the route, as it changes, its lines between bars (`|`), e.g.
   `route: the EFB's cockpit set-up: Cockpit set-up waits for the avionics' power | For EDSB-EDDS: sent by itself at its start | Power: …`:
   `For …:` is the route waiting and why, e.g.
   `armed again after another route came`; `Power: …` MSFS's power
   signals, `Power after 30 s: …` still waiting.
2. A route plugin's goes so too, e.g.
   `route: the G1000 set up the cockpit; the EFB app shows what it did: Cockpit set: … | …`;
   `route: the G1000's cockpit set-up, checked again: Cockpit set: … | …`
   is its values read again.
3. `route: the EFB is in its flight 2, counted since the EFB app started`:
   a new number is a new flight.
4. `route: the EFB's cockpit set-up: EDDM's frequencies in the sim: Clearance DELIVERY 121.730, Ground APRON 121.705, …`:
   COM1 and COM2 are [picked from them](#com-radios).
5. Read again, a line says what changed, e.g.
   `COM1 went back to 124.850 after it was set, not set again: taxiing`.
6. How a value was set, and what the aircraft holds of one not taken,
   goes on a line of its own, once, e.g.
   `route: the G1000's cockpit set-up: ALT 4500, the aircraft holds: indicated altitude 1203 ft, AUTOPILOT ALTITUDE LOCK VAR:1 2000 ft, …`.
7. `route: FIS of EDMK (47.8190, 10.3510) from openAIP (www.openaip.net): MUENCHEN INFORMATION 126.950, of its FIS sector "FIS MUENCHEN", GND to FL 100`,
   or `route: FIS of EDMK (…) from openAIP: none, …` and why, e.g.
   `openAIP's FIS sectors of DE aren't fetched yet`, which come for the
   next time; in flight `FIS of the aircraft in flight`.

The EFB app's requests:

8. `route: the EFB hasn't asked for the route for 30s`,
   `route: the EFB asks again, after 1m36s without`: between flights, or
   the flight taken for left; `after 30s without` again and again: it
   counts SkyDemonConnect as down.
9. `route: "EDSB-EDDS", 12 points, for the EFB`, new to it, or
   `route: no route for the EFB: …` and why; so for a route plugin,
   whose `route: the G1000 on "EDSB-EDDS": …` says what it did with it.

The pilot log:

10. Each change of the leg flown, with why, e.g.
    `route: the EFB's pilot log: on the leg to OSMOX (passed LOMED at 08:02Z)`,
    `untimed` for a point never within 2 NM; else `took off`,
    `joined it` (along a later leg), `by the GPS's next waypoint`,
    `picked anew in the air, 0.4 NM off it, track 199° true` (a route new
    to it in the air) or `landed near it`.
11. `route: the EFB reads the GPS's waypoints: from LOMED to OSMOX`:
    `from none to none` throughout, the avionics don't give them, e.g.
    the TDS GTNXi.

The METARs near the aircraft:

12. `gdl90: weather: lookups: route: EDAQ none; nearby, nearest first: EDDP EDAC's METAR, EDBM none, …; stopped: time up, of 42 found within 50 NM`.
    Of each airport: `own METAR`; `EDAC's METAR`, sent as EDAC's, as MSFS
    answers with a station nearby; `none`; `unusable METAR`;
    `failed (…)`; `(not located)`.
    `route:` names the route's aerodromes without one of their own; the
    end says why the lookups stopped.

SimBrief:

13. What the import did with a plan, and why, e.g.
    `simbrief: plan … not replaced, as the pilot answered: …`.

<a id="names-in-the-log"></a>The names of the route's points:

14. As SkyDemonConnect starts, each source says whether it is on, or why
    not.
15. Each point named, with how far it was from SkyDemon's, e.g.
    `route: point 8 (ReportingPoint) is the sim's waypoint "UMVEG" (LO), 12 m away`.
16. Once every source answered, once a route, each point left without a
    name gets the nearest of openAIP's data kept and of the sim's within
    5 km, `route: point 6 (Unknown) has no name: …`.

MSFS and its scripts:

17. `simconnect: connected to "SunRise" 12.2, build 282174.999`: MSFS's
    version.
18. `route: the G1000's error: …`: an error of the route plugin or the
    EFB app, each once, without your user name;
    `route: the EFB app didn't start in MSFS: …`, or `the route plugin`:
    it does nothing until MSFS restarts.
