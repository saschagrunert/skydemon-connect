# The exact rules

This page is the exact behaviour of SkyDemonConnect, for the curious and
for support. You don't need it to fly: the guide pages say what to do,
e.g. [SkyDemon routes](routes.md) and [the EFB app](efb.md), and the
[message list](troubleshooting.md#what-the-mfd-and-the-efb-app-say) what
each text means and what to do about it. Each rule is one numbered line
or table row, in the words of [the words table](#words-used-on-this-page),
and each section names the code that holds it in a comment. See also the
[README](../README.md).

- [Thresholds](#thresholds)
- [Words used on this page](#words-used-on-this-page)
- [Which route counts](#which-route-counts)
- [Routes with several landings](#routes-with-several-landings)
- [Loading and sending](#loading-and-sending)
- [Altitudes](#altitudes)
- [The avionics](#the-avionics)
- [The TDS GTNXi's files](#the-tds-gtnxis-files)
- [The EFB app's page](#the-efb-apps-page)
- [The pilot log](#the-pilot-log)
- [The block times](#the-block-times)
- [Fuel and payload](#fuel-and-payload)
- [Before takeoff](#before-takeoff)
- [Create SkyDemon aircraft](#create-skydemon-aircraft)
- [When the cockpit is set up](#when-the-cockpit-is-set-up)

## Thresholds

The values the rules go by, each with what it decides and the constant
that holds it. The JavaScript files are in `internal/plugin/src`, the Go
files in `internal`.

| Value                  | Decides                                                                                                                                                            | In the code                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| 5 NM                   | at the route's start; which route counts; moved; the airport named and set up without a route; the pilot log's landing near the destination                        | `NEAR_START_M` (`shared/constants.js`), `NearStartNM` (`routeserver/choose.go`)                                                 |
| 1 NM                   | a route starts where the flight flown began, so a turnaround doesn't set it up (5 NM for the route the avionics took last); SimBrief's alternate is still withheld | `TOOK_OFF_M`, `NEAR_START_M` (`shared/constants.js`), `alternateEndsM` (`simbrief/record.go`)                                   |
| 30 kt                  | taxiing or standing below it on the ground; flown from it off the ground; a takeoff from it                                                                        | `TAXI_KT`, `TAKEOFF_KT` (`shared/constants.js`), `TaxiKnots` (`position/position.go`)                                           |
| 50 ft above the ground | the aircraft flies from it, also slower (helicopters), for the block times and the turnarounds: their takeoffs, also a hot turnaround's, and the landings          | `TAKEOFF_AGL_FT` (`shared/constants.js`)                                                                                        |
| 5 kt                   | taxiing out from it: the cockpit set-up sets nothing, the EFB app checks the fuel and payload                                                                      | `TAXI_OUT_KT` (`shared/constants.js`)                                                                                           |
| 3 kt; 1 kt for 5 s     | moving off above it; on blocks below it                                                                                                                            | `MOVING_KT`, `STANDING_KT`, `STAND_S` (`shared/constants.js`)                                                                   |
| 2 min                  | a hot turnaround; how far ahead of the PC's clock a route counts as saved now, also as SkyDemonConnect starts                                                      | `TURNAROUND_S` (`shared/constants.js`), `aheadTolerance` (`routeserver/ahead.go`)                                               |
| 30 s, 5 min            | a turnaround without engines seen running: with the parking brake set, without                                                                                     | `PARKED_S`, `STILL_S` (`shared/constants.js`)                                                                                   |
| 20 s                   | on the ground below 30 kt at the next route's start before a file of several routes goes on to it                                                                  | `stopFor` (`routeserver/choose.go`)                                                                                             |
| 10 min                 | the longest pause that stops those 20 s                                                                                                                            | `maxPause` (`feed/flight.go`)                                                                                                   |
| 10 V for 5 s           | the avionics have power: the cockpit set-up starts                                                                                                                 | `AP_POWER_V`, `SETUP_POWER_MS` (`shared/constants.js`)                                                                          |
| 2 s, 10 s, 60 s        | the cockpit set-up reads back; reads again; reads the radios again                                                                                                 | `AP_VERIFY_MS`, `SETUP_RECHECK_MS`, `SETUP_LATE_RECHECK_MS` (`shared/constants.js`)                                             |
| 30 NM                  | the arrival presets; the nearest METAR on the EFB app's page; how far out traffic is asked of MSFS                                                                 | `ARRIVAL_PRESET_NM` (`shared/constants.js`), `NEAREST_METAR_M` (`efb/constants.js`), `trafficRadiusM` (`simconnect/traffic.go`) |
| 12 s, 6 s              | how long the MFD shows a text; how long at least before the next                                                                                                   | `MESSAGE_MS`, `MESSAGE_HOLD_MS` (`route-plugin/constants.js`)                                                                   |
| 3 requests             | failed in a row before the MFD and the EFB app say SkyDemonConnect isn't answering                                                                                 | `DOWN_POLLS` (`shared/constants.js`)                                                                                            |
| 12 h                   | a SimBrief plan older than this, unless planned ahead, gets a warning                                                                                              | `staleAfter` (`simbriefimport/text.go`)                                                                                         |
| 3 s, 30 s              | the route plugin and the EFB app ask for the route; from 3 failed requests in a row on                                                                             | `POLL_MS`, `RETRY_MS` (`shared/constants.js`)                                                                                   |
| 30 s                   | the route handed out before stays while the newest can't be read                                                                                                   | `heldFor` (`routeserver/source.go`)                                                                                             |
| 10 s                   | a read of the routes still running is logged                                                                                                                       | `slowLook` (`routeserver/look.go`)                                                                                              |
| 10 tries               | an update of the plugin that failed this often waits for the next start                                                                                            | `defaultTries` (`plugin/upkeep.go`)                                                                                             |
| 1000 ft, 100 ft        | the destination's circuit altitude: above its elevation, rounded up to                                                                                             | `CIRCUIT_FT`, `ROUND_FT` (`route-plugin/constants.js`)                                                                          |
| 5°                     | the steepest descent to the next lower altitude in the G1000's and the G3000's flight plan                                                                         | `MAX_DESCENT_DEG` (`route-plugin/constants.js`)                                                                                 |
| 1 min                  | a load the G1000, the G3000 or the G3X Touch hasn't finished fails                                                                                                 | `LOAD_MS` (`route-plugin/constants.js`)                                                                                         |
| 1 min                  | the GTN's user waypoints wait this long at most for their names                                                                                                    | `maxNamesWait` (`gtn/waypoints.go`)                                                                                             |
| 15 s                   | after the flight's start, the EFB app's first request for the route                                                                                                | `AFTER_START_MS` (`efb/constants.js`)                                                                                           |
| 0.5 NM, 2 NM, 3 NM     | the pilot log passes a point within it; after a turn within it; once on along the next leg                                                                         | `PASS_NM`, `NEAR_NM`, `AWAY_NM` (`efb/constants.js`)                                                                            |
| 1 NM for 3 NM          | more than 2 NM off the leg flown, the pilot log joins a later leg tracked along so                                                                                 | `SAME_LEG_NM`, `AWAY_NM` (`efb/constants.js`)                                                                                   |
| 5 NM                   | the pilot log: off every leg; until the route is reached, past a point within it                                                                                   | `OFF_ROUTE_NM` (`efb/constants.js`)                                                                                             |
| 90°, 60°               | the GPS's next waypoint ahead within it; a route picked up in the air starts on, and joins a later, leg tracked within it                                          | `AHEAD_DEG`, `LEG_TRACK_DEG` (`efb/constants.js`)                                                                               |
| 1 min, 30 min          | the nearest METAR looked up; kept                                                                                                                                  | `NEAREST_METAR_MS`, `NEAREST_KEEP_MS` (`efb/constants.js`)                                                                      |
| 2 % per 1000 ft        | an indicated airspeed made true                                                                                                                                    | `TAS_PER_FOOT` (`efb/constants.js`)                                                                                             |
| 2 %                    | SkyDemon's aircraft and the sim's differ; the fuel and payload differ before takeoff                                                                               | `CHECK_TOLERANCE` (`shared/constants.js`)                                                                                       |
| 5 s                    | a second tap on Create SkyDemon aircraft makes no file                                                                                                             | `CREATE_AGAIN_MS` (`efb/constants.js`), `OpenEvery` (`routeserver/formopen`)                                                    |

## Words used on this page

<!-- shared/helpers.js atStart, nearStart, flying, flightSeen;
shared/cockpit.js CockpitSetup.flown; shared/blocks.js Blocks;
feed/flight.go; efb/sender-routes.js pollOnce; efb/sender.js
movedOnGround; route-plugin/plugin-offers.js movedOnGround -->

| Word                 | Means                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the newest route     | the route SkyDemonConnect hands out: of the file last saved in SkyDemon on this PC, the one [Routes with several landings](#routes-with-several-landings) picks                                                                                                                                                                                                                                                                                                     |
| at the route's start | on the ground, slower than 30 kt, within 5 NM of the route's first point                                                                                                                                                                                                                                                                                                                                                                                            |
| flown                | off the ground at 30 kt or more, since the flight began or since the last turnaround                                                                                                                                                                                                                                                                                                                                                                                |
| a flight             | begins as MSFS starts one, also with **Restart flight**; MSFS's menus and loading end it; a pause doesn't, nor does MSFS 2024's Esc menu. New block times and a new pilot log, the next flight's, start too at an engine start after an engine stop, e.g. after a turnaround, and at a hot turnaround's takeoff: rules 5 and 6 of [Which route counts](#which-route-counts) decide its route. "Saved before the flight" always means before MSFS started the flight |
| on blocks            | standing below 1 kt for 5 s after a landing                                                                                                                                                                                                                                                                                                                                                                                                                         |
| a turnaround         | on blocks with every engine stopped. Of an aircraft whose engines were never seen running in the flight, e.g. an electric one or a glider: standing still 30 s with the parking brake set, or 5 min without                                                                                                                                                                                                                                                         |
| a hot turnaround     | on blocks 2 min or more with an engine running, then a takeoff: the takeoff begins the next flight, with new block times and a new pilot log                                                                                                                                                                                                                                                                                                                        |
| moved                | on the ground, not flown since, more than 5 NM from where it was last decided which route counts, e.g. by slew or MSFS's airport selection: far beyond any taxi                                                                                                                                                                                                                                                                                                     |

## Which route counts

<!-- efb/sender.js countRoute, decide, counted, flightName, shows,
dropFlown; efb/sender-routes.js pollOnce (turnaround), update,
decideMoved, decideLifted, notOffered; efb/sender-sends.js sendNewest,
send; shared/helpers.js startsElsewhere, savedSince, noneKind;
shared/requests.js savedBefore; route-plugin/plugin-offers.js pollOnce,
decideMoved, decideLifted, noRoute, offer (the same for the route
plugins) -->

The route that counts for a flight is the one loaded, sent, set up and
shown as its pilot log; when it is loaded or sent by itself is in
[Loading and sending](#loading-and-sending). The EFB
app and the route plugins (G1000, G3000, G3X Touch) decide by these
rules, but they differ in rules 4.1, 4.3 and 4.4.

1. As MSFS starts a flight on the ground, its first route doesn't count if
   it was saved before MSFS started the flight and the aircraft, not flown yet,
   is more than 5 NM from its first point. Otherwise it counts, whatever
   its age.
2. As MSFS starts a flight in the air, the newest route counts. One saved
   before the flight still isn't loaded or sent by itself, see
   [Loading and sending](#loading-and-sending).
3. Any route but the flight's first counts as it becomes the newest,
   e.g. one saved or imported during the flight.
4. A route that doesn't count counts from then on, also as another
   route comes and goes, as soon as:
   1. it is saved again in SkyDemon, even unchanged: it is offered then
      as a route saved during the flight, by a route plugin also where
      it loaded it before, by the EFB app not where it sent it before;
   2. **Send to avionics** is tapped for it, which the EFB app has only
      where no route plugin loads the routes;
   3. in the EFB app, the aircraft is at its start before it has flown,
      also after a turnaround or a move;
   4. in a route plugin, the aircraft is at its start before it has
      flown since MSFS started the flight, and before any move: so not
      after a turnaround or a move;
   5. rule 5, 6 or 7 decides again, and it counts there.
5. In a turnaround it is decided again, once, for the next flight: the
   newest route counts only if the aircraft is within 5 NM of its first
   point, whatever its age. What counted before is forgotten, so the
   route just flown doesn't count unless it starts there too, as a
   circuit does.
6. At a hot turnaround it is decided again, for the flight that took
   off: the newest route counts only if its first point is within 5 NM
   of where the aircraft took off from the stand, not where it lifted
   off since, e.g. in a touch and go, or if it was saved after that
   takeoff.
7. After a move:
   1. it is decided again where the aircraft now stands, as in rule 5;
   2. the new place is a start as any for the cockpit set-up, also for a
      route that starts where the flight flown began, or one saved in
      flight and not sent yet.
8. Nothing is decided:
   1. while SkyDemonConnect doesn't answer;
   2. while it is still reading SkyDemon's routes;
   3. while it can't read them, e.g. as the Routes folder isn't found,
      or can't read the newest;
   4. before MSFS has placed the aircraft.

   The first answer that tells decides, also for rules 6 and 7.

Where no route counts, as the newest doesn't or none is saved:

9. Nothing is loaded, sent or set up for the newest route. The cockpit
   set-up sets up the airport where the aircraft stands instead, on the
   ground, see rule 25 of
   [When the cockpit is set up](#when-the-cockpit-is-set-up).
10. The pilot log names the flight by the nearest airports MSFS has
    within 5 NM of where the aircraft stood as this was decided (at a hot turnaround, the
    stand's) and, once landed, of the touchdown, `no airport` for none.
    It notes the [block times](#the-block-times) only.
11. The fuel and payload are the aircraft's own, in US gallons, without
    SkyDemon's plan, the mass in red above the maximum. There is no
    **Load fuel and payload** and no check
    [before takeoff](#before-takeoff).
12. METARs go to SkyDemon only for the airports near the aircraft, see
    [Weather](reference.md#weather). The
    [arrival presets](cockpit-setup.md#arrival-presets) preset nothing.
13. In a turnaround or at a hot turnaround, a notification to tap
    **Send to avionics** for the newest route is taken back.
14. After a turnaround, the route just flown stays shown, with its pilot
    log and its fuel and payload, until the next takeoff or until
    another route is the newest; then the pilot log names the flight by
    the stand's airport. So it is also for a route made in flight, e.g.
    a diversion.

## Routes with several landings

<!-- routeserver/choose.go choose, laterRoute, source.adopt, deciding,
heldAtStart, heldAtEnd, source.first, savedAgain, onGroundAgain,
startOver, like; routeserver/files.go (routes left out, withheld);
simbrief/record.go withheld; feed/flight.go (the 20 s, pauses);
route-plugin/plugin.js flownBefore; route-plugin/plans.js
routeSignature, sameRoute -->

What you see is in
[Routes with several landings](routes.md#routes-with-several-landings).
In this section a route is flown once the aircraft was
off the ground at 30 kt or more since that route was handed out.

Which route it hands out, by where the aircraft is in MSFS:

1. At first, the file's first route.
2. Only on the ground, slower than 30 kt, within 5 NM of a route's start
   is another route handed out. In flight, elsewhere, and without a
   flight, e.g. in MSFS's menus, the route handed out stays. A flight
   started anew in MSFS, after its main menu or loading, counts as not
   flown yet; one resumed from the pause menu doesn't.
3. There, the route handed out stays at its own start until it has been
   flown: while you taxi out, or in a flight started again there.
4. Else it is the first route after it that starts there: landed at B,
   the route from B. So a round trip goes on to its second route at B,
   and circuits from A back to A go on to a route from A after them.
   Once the route handed out has been flown, only after the aircraft has
   stayed on the ground there below 30 kt for 20 seconds without a
   break, as it does taxiing off the runway; until then the route flown
   stays.
5. Else, once flown, the route stays: landed back at A at the end of a
   round trip, the first route isn't handed out again while you taxi in.
6. Else it is the first route that starts there, e.g. for a new flight
   started at an earlier route's start.

The 20 seconds:

7. They are the sim's: they run slower at a slower simulation rate.
   They don't run while MSFS says it is paused, also in the active
   pause, as long as the aircraft doesn't move, for up to 10 minutes of
   a pause. MSFS 2024's Esc menu ends no flight, see
   [MSFS's menus and pause](reference.md#msfs-menus-and-pause).
8. So after a touch and go, a bounced landing or a go-around after
   touching down, the route flown stays, everywhere, and so it does
   after a stop and go below 30 kt shorter than 20 seconds. Most take
   longer, and count as a stop.

After SkyDemonConnect started anew, e.g. after it crashed, while the
avionics or the EFB app hold a route of the file:

9. Started in flight, it hands out the route they hold
   (`route: route 2 of 3 of Plan.flightplan, as the G1000 holds it, started in flight`),
   also where you save the file again right after. The first of them to
   hold a route of the file decides, once.
10. Started on the ground where the route they hold starts, it hands out
    that one, also where an earlier route starts there too, e.g. a
    flight from A after circuits at A
    (`route: route 2 of 2 of Plan.flightplan, as the G1000 holds it, at its start`),
    even where the EFB app or other avionics ask first, holding no route
    or the first one.
11. Started on the ground where the route they hold ends, e.g. back at A
    on the second route of a plan from A to B, back to A and on to C:
    1. it hands out that one first
       (`route: route 2 of 3 of Plan.flightplan, as the G1000 holds it, at its end`);
    2. then at once the next route after it that starts there, by rule
       4, not the first again;
    3. where no route after it starts there, the first route that starts
       there, by rule 6: back at A after a round trip of two routes, the
       first again, which the avionics load over the one flown;
    4. where none starts there, the route they hold stays.
12. After such a start no route counts as flown:
    1. so the avionics ask before they load that next route over a
       flight plan you changed in flight, also with a procedure alone;
    2. and where the route they hold starts there too, e.g. a circuit or
       a hop of less than 5 NM, it stays until flown again, by rule 3:
       the next one doesn't come by itself, so save the plan again in
       SkyDemon without it.
13. On the ground, what they hold counts only where the file's first
    route starts there, or no route does. Where a later route starts
    there and the first doesn't, it hands out the first of those at
    once, by rule 4: back at B on the third route of a plan from A to B,
    on to C, back to B and on to D, the second again.

When you save the file again in SkyDemon:

14. The route handed out before stays, as without the save, while the
    aircraft is in flight, also with MSFS paused; on the ground at that
    route's start, e.g. a flight from A after circuits at A, changed
    there; or at that route's end once flown, e.g. back at A after a
    round trip, from where rule 4 still goes on to the next route.
15. SkyDemonConnect finds that route in the new file by its start and
    points, else by its start and destination, else by its start alone,
    also when routes before it were added or removed; of two as like it,
    the one nearer its place in the file, e.g. of identical circuits.
16. In any other case the file starts over as at first, by rules 1 to 6:
    on the ground at once by the aircraft's last position, also while
    paused. So does a new file. A failed read of the file, e.g. while
    SkyDemon saves it, changes nothing.

The rest:

17. The alternate of a [SimBrief plan](simbrief.md#importing-from-simbrief),
    a later route of the file that starts and ends within 1 NM of where
    the alternate did as imported, is never handed out by these rules,
    nor after SkyDemonConnect started anew, also once the file is saved
    in SkyDemon, until its start or end is moved farther.
18. A route of the file that can't be read, e.g. one without points yet,
    is left out, and the log says so; the others are still handed out,
    by their numbers in the file.
19. To the G1000, the G3000 and the G3X Touch the next route, handed out
    by rule 4 after the one flown, is a new one: on the ground at its
    start they load it by themselves, as any route, also over the route
    just flown, as that flight is over, with what you did to it in
    flight:
    1. a departure, arrival or approach added or changed, also its
       runway or vectors to final;
    2. a leg activated;
    3. a Direct-To, on the G3X Touch only to a point of the flight plan
       (one elsewhere replaces its flight plan);
    4. a hold at one of its points;
    5. the legs the G1000 changes with them, e.g. the destination it adds
       before an approach loaded in flight, or the route's first or last
       point a procedure starts or ends at.
20. Any other change to that flight plan, e.g. a waypoint or an airway
    added or removed, another destination, the plan inverted, or a
    flight plan you already entered for the next flight, makes them ask,
    as for a first route. So they ask, too, where the route flown was
    saved again changed, or the next route isn't the one right after it
    in the file.
21. A plan for MSFS has the route's number in its name, e.g.
    `Plan (route 2 of 3).pln`.

## Loading and sending

<!-- routeserver/files.go newest, loadLocked; flightplan/folders.go
WalkRoutes, besideRoutes; flightplan/aircraftfile.go findAircraft;
routeserver/look.go look, replaced; routeserver/source.go heldFor;
routeserver/ahead.go; routeserver/server.go Addr; shared/requests.js
updatedText; shared/constants.js POLL_MS, RETRY_MS; plugin/plugin.go
Install; plugin/upkeep.go; route-plugin/plugin-offers.js offer, recheck,
decideLifted, dealtAtStand; route-plugin/plugin.js foreignPlan,
ownSettled;
efb/sender-routes.js pollOnce, decideLifted; efb/sender-sends.js offer,
recheck -->

What you see is in
[How the route gets there](routes.md#how-the-route-gets-there). Whether
a route is loaded, sent and set up at all is decided by
[Which route counts](#which-route-counts); these rules say when and how.

The route SkyDemonConnect hands out:

1. It is of the `.flightplan` file saved last, by its modification time,
   in `SkyDemon\Routes` in your Documents folder, or in the folder
   **Routes folder** in **Settings…** or `-routes` names, also in the
   folders in it up to two levels down.
2. Of a file of several routes, it is the one
   [Routes with several landings](#routes-with-several-landings) picks.
3. A route that only names its aircraft, as most do, gets it from
   SkyDemon's `Aircraft` folder, beside the nearest folder named `Routes`
   that the routes folder is in, else beside it: the aircraft of that
   name and registration, in any file there. It is read again when the aircraft
   is changed or added.
4. A route that can't be read, e.g. as SkyDemon is still writing it or
   another program holds it, is read again a few seconds later; the
   route handed out before stays for 30 seconds meanwhile, also while
   the Routes folder can't be read for a moment.
5. A route whose aircraft can't be read is handed out without it, the
   log saying that the aircraft wasn't found, and the aircraft is read
   again a few seconds later.
6. Deleting the route saved last makes the one saved before it the
   newest.
7. A read that hangs, e.g. of a file OneDrive is still downloading,
   holds up no answer for long: the route read before is handed out
   until it ends, and after 10 seconds the log says what is
   still being read.
8. A route dated ahead of this PC's clock, e.g. saved on a PC whose clock
   is ahead and synced by OneDrive, counts as saved when SkyDemonConnect
   first saw it, kept in
   `%LOCALAPPDATA%\SkyDemonConnect\routes-dated-ahead.json`; the log says
   so. Up to 2 minutes ahead it counts so also as SkyDemonConnect
   starts; further ahead, found as it starts and not in that file, it
   counts as older than any other route.
9. If a route counts as older than it should, save it again in SkyDemon
   on this PC.

How the plugins get it:

10. SkyDemonConnect hands out the route on `http://127.0.0.1:49080/route`,
    to this PC only, so the firewall doesn't ask. If another program, or
    Windows, e.g. for Hyper-V, holds the port, the log and a balloon say
    so, see
    [The routes' port is in use](troubleshooting.md#the-routes-port-is-in-use).
11. The route plugin asks for it every 3 seconds, the EFB app every
    3 seconds while in a flight, both every 30 seconds from 3 failed
    requests in a row on.
12. They take no route from another program answering in its place, nor
    from an older SkyDemonConnect that can't prove its answer is its
    own, and say so, see
    [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-route-server).

The plugin, the route plugin with the EFB app:

13. SkyDemonConnect installs it as the package `skydemon-connect-plugin`
    in the Community folder of each MSFS 2024 installation, found
    through MSFS's `UserCfg.opt`, but leaves another package of that
    name, or a link to one, alone. The log's `route: MSFS plugin …`
    lines say what it did.
14. MSFS loads it at its next start. Installed while MSFS runs, a balloon
    at the tray icon says to restart MSFS once, as neither is loaded yet.
15. After an update of SkyDemonConnect, the plugin is updated where its
    files or its version changed, but only while MSFS is closed: as
    SkyDemonConnect starts, or as MSFS closes, which it looks for every
    second, also for a restart of MSFS right away.
16. Until then, where its files changed, the MFD and the EFB app say to
    quit MSFS; where a copy run as administrator refused the update, to
    see the tray menu, which says why; where MSFS still runs an older
    plugin once the new one is installed, to restart MSFS.
17. If you quit SkyDemonConnect while MSFS runs, or the update fails 10
    times, which the log and a balloon say, the update waits until
    SkyDemonConnect next runs and MSFS is closed or closes.
18. A plugin of a newer SkyDemonConnect, e.g. of another copy sharing the
    packages folder, is left alone. The log says so and what to do, and
    the MFD and the EFB app don't ask to restart MSFS.

With SkyDemon routes off, in **Settings…** from the next start, or with
`-no-route` for one start:

19. SkyDemonConnect hands out no route: the avionics, the GTN, the EFB
    app, VATSIM's form, Plan in SimBrief and Save route for MSFS get
    none, and the EFB app's Create SkyDemon aircraft, File on VATSIM,
    Plan in SimBrief and Import latest SimBrief plan say that the routes
    are off. The tray's import from SimBrief still works.
20. It no longer installs or updates the plugin. One already installed
    stays: the MFD and the EFB app say that the routes are off, rather
    than that SkyDemonConnect isn't answering.

In the avionics, for a route that counts, once MSFS has placed the
aircraft (rule 8.4 of [Which route counts](#which-route-counts)):

21. [At its start](#words-used-on-this-page), the G1000, the G3000 and
    the G3X Touch:
    1. load it by themselves over their own flight plan;
    2. take as their own the EFB's flight plan they load as a flight
       starts, also a restarted one: the one they hold once that load
       has settled, also one another tool loaded before it;
    3. ask over another's, e.g. one typed in, changed since, or loaded
       by another tool after the flight started.
22. At its start, where no route plugin loads the routes, the EFB app
    sends it by itself to the avionics that take routes from it.
23. Elsewhere and in flight, the route plugins ask about a route saved
    during the flight, **LOAD** or **KEEP**, and don't load it by
    themselves later. The EFB app says it isn't sent and notifies once,
    and sends it by itself should the aircraft get to its start on the
    ground before it has flown.
24. Away from its start, on the ground or in the air, a route saved
    before the flight is neither loaded, sent nor offered, except as
    rule 26 says: the route plugins say so on the MFD once, the EFB app
    on its page, with the distance as it changes.
25. It is loaded or sent by itself once the aircraft gets to its start on
    the ground before it has flown, but landing there doesn't.
26. At a hot turnaround, a route that counts and that the avionics don't
    hold yet, e.g. one saved before the flight that waited for its start,
    is asked about by the G1000, the G3000 and the G3X Touch, unless
    loaded or answered at the stand and not saved again since; where no
    route plugin loads the routes, the EFB app offers it with a
    notification, unless it sent it.

## Altitudes

<!-- route-plugin/levels.js crossings, levelConstraints, setLevels;
route-plugin/plugin-loads.js finishLoad; route-plugin/avionics.js
altitudes; route-plugin/constants.js CIRCUIT_FT, ROUND_FT,
MAX_DESCENT_DEG; shared/helpers.js highest -->

What you see is in [Altitudes](routes.md#altitudes). In the G1000 and
the G3000:

1. Each point is crossed at the altitude of the leg that starts there,
   climbing or descending to it before; a leg without an altitude keeps
   the one before.
2. Where SkyDemon plans the change only after the point, e.g. with a
   climb that airspace only allows after it, it is crossed at the
   altitude of the leg that ends there instead. An altitude between two
   points, such as of a leg flown higher than both its ends, is on no
   point.
3. The destination, if it is one of the sim's airports, is crossed at its
   circuit altitude when that is below the last leg's altitude: its
   elevation plus 1000 ft, rounded up to 100 ft, an altitude, never a
   flight level. An airport whose circuit altitude isn't below gets
   none. Any other altitude is set as a
   flight level where a leg of that altitude is one.
4. VNAV plans one descent, from the top: the last point reached
   climbing. The top gets its altitude, and so does each point after it
   that is crossed lower than the one before, where that altitude is
   reached.
5. The points before the top get their altitudes as climbs, which the
   avionics keep but neither show nor fly.
6. A point before the top crossed lower than one before it, of a
   descent before the last climb, gets none; the MFD's "without N
   altitudes" counts them, with those the flight plan has no point for.
7. A point of the descent too close to the next lower altitude for a
   descent of at most 5° from it gets none, so that the descent can start
   before it, e.g. the top with the destination's circuit altitude right
   behind it. The point before it is then checked the same way.

The others are in [Altitudes](routes.md#altitudes):

8. A [flight plan for MSFS](flight-plans.md#flight-plans-for-msfs) has
   the altitudes of the route's legs.

## The avionics

<!-- route-plugin/avionics.js avionicsOf, dialogAsker;
route-plugin/plugin.js;
route-plugin/plugin-offers.js answered, ask, because, nameOf;
route-plugin/plugin-loads.js (retry, tooMany); route-plugin/constants.js
LOAD_MS; efb/sender-routes.js resend; shared/setup-steps.js kasKnob;
shared/constants.js KAS_TITLE -->

What you see is in [The route in the avionics](avionics.md). When they
load, ask or send is in [Loading and sending](#loading-and-sending).

The G1000, the G3000 and the G3X Touch:

1. Where the plugin can't tell which avionics it runs in, e.g. after an
   update of MSFS changed them, it loads no route, and the EFB app sends
   the routes as to other avionics.
2. While the avionics' dialog holds a question of their own, they ask
   once it is closed. A route saved while they ask takes the question
   over: only the answer about the newest counts. Closing the dialog of
   the G3000 or the G3X Touch counts as **KEEP**; closing the G1000's
   with CLR loads nothing and isn't taken as **KEEP**, so that a
   turnaround at the route's start then loads it by itself instead of
   asking.
3. A load that fails, or isn't done within a minute, is tried once more.
   Failing again, it waits until the route is saved again, and the EFB
   app sends it with **Send to avionics**, not by itself. A route with
   too many points for the avionics isn't tried again.
4. The MFD names a route by its departure and destination where the sim
   has both airports, else by its file's name, as the EFB app does.
5. Where no route is saved on this PC, also as SkyDemon's own Routes
   folder isn't there, the MFD doesn't say so.

The EFB app, for other avionics:

6. Where the sim doesn't find the route's airports yet, e.g. as it still
   loads, it sends the route once they are found, if the aircraft is
   still at its start.

In Black Square's Bonanza, told by its title, not yet confirmed in the
sim:

7. The KAS 297B altitude selector doesn't take MSFS's event for the
   autopilot's altitude. Where the event left it unchanged, the cockpit
   set-up turns its knobs instead. It is read back as any value, its line
   ending in `(KAS 297B, by its knob)`.

## The TDS GTNXi's files

<!-- gtn/gtn.go Writer, SetFileRoute, writePlan, checkDir; gtn/waypoints.go
FileWaypoints, ours, keeps; gtn/fallback.go -->

What you do is in [The TDS GTNXi](avionics.md#the-tds-gtnxi), which
name each point gets in
[Which name goes where](names.md#which-name-goes-where).

The flight plan, `%PROGRAMDATA%\TDS\GTNXi\FPL\SKYDEMON.gfp`:

1. It is the newest route, written while SkyDemonConnect is connected to
   MSFS, and again as a route is saved or its points' names come.
2. An airport the sim has goes by its code, from MSFS's list of every
   airport; until MSFS has sent it, the plan has no codes, and is written
   again with them.
3. A point that is the sim's waypoint, VOR or NDB goes by its ident at
   the sim's position, so the GTN shows its own, e.g. `MIKE 3 (VP047)`.
   A name from openAIP, GeoNames or your user waypoints, one of a kind
   numbered, e.g. `VRP01`, and an ident of more than 5 capitals and
   digits never do: one the GTN's data lacks fails the whole import.
   That the GTN's data, maybe of another date than MSFS's, has the sim's
   idents is assumed, not checked: lacking one, the import may fail, or
   the GTN may take its own point of that ident far away. The log says
   which went by ident, e.g.
   `route: "…" for the GTN as SKYDEMON, with the airports LOWI, LOWZ; 2 points by ident (UMVEG, VP047); 3 by position`.

The user waypoints, `%PROGRAMDATA%\TDS\GTNXi\user.wpt`:

4. Every other point goes by its position, which the GTN names after a
   user waypoint there, else one of its own, `USRnnn`. So the file has
   one at each such point, named as in
   [MSFS's flight plans](flight-plans.md#flight-plans-for-msfs), with
   the comment `SDC` and the point's name in capitals, cut to 25
   characters, e.g. `SDC ECHO EDXY`, else its name on the GTN, e.g.
   `SDC VRP01`. The log says how many it wrote, or that it kept the file
   (`route: GTN user waypoints: …`).
5. Of a plan with several landings it holds every route's points but
   SimBrief's alternate; a name used already gets another, e.g. `E2`.
   The routes not handed out yet have only the names that come as the
   file is read, e.g. towns, not openAIP's.
6. It is written once the names from openAIP, the sim and GeoNames came,
   or after a minute without those that didn't: then the tray says it is
   ready. An aerodrome the sim has no airport for gets one only once
   MSFS's whole list of airports came.
7. The GTN keeps what it imported, which SkyDemonConnect can neither
   read nor delete. It renames a name it holds already, and names a
   plan's point after a user waypoint it holds within about half a
   nautical mile; a plan imported before the user waypoints gets
   `USRnnn`, which a later import reuses.
8. SkyDemonConnect never replaces or deletes a `user.wpt` that isn't
   its own, all lines as it writes them, each comment starting with
   `SDC`: it then writes no names, and the tray warns once. For a route
   of airports only, it deletes its own.

Both files:

9. SkyDemonConnect writes neither where a folder on the way is a link,
   nor, run as administrator or where it can't tell whether it is, into
   a folder other users may change, see
   [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-gtns-folders).
   The log and a balloon say so. A write that fails otherwise, e.g.
   while the GTN holds the file, is tried again; failing again, a
   balloon says so. Each is told once until a write works.

## The EFB app's page

<!-- efb/sender.js phaseNow; efb/view.js arrange; efb/sender-routes.js
(failed requests); efb/opener.js; efb/notices.js -->

What you see is in [The EFB app](efb.md).

1. The page shows "before the flight" until, in this flight, a route was
   sent, the cockpit was set up for a route, also by a route plugin, not
   for the airport alone, or the aircraft moved off blocks or has flown;
   then "from the route's start on" until the flight ends.
2. Each of SkyDemonConnect's notices is shown once, also should the app
   load anew; a warning stays until dismissed. What can't reach the app,
   as the routes aren't served, the tray tells at once.

## The pilot log

<!-- efb/html.js namesEnds, routeSummaryHtml; efb/route.js trueAirspeed,
towerText; efb/tracker.js; efb/weather.js (the nearest METAR);
efb/constants.js -->

What you see is in [The pilot log](efb.md#the-pilot-log).

1. The route's line leaves out the first and last point where the name,
   after a leading `SimBrief `, is no more than their idents, e.g.
   `EDDK-EDLN · FL55 · fuel 120.0 L`, or a round trip's one, e.g.
   `EDDK`. Any other keeps them, e.g. `EDLN-EDDK` flown from EDDK, or
   `EDDK local`.
2. A leg's true airspeed is the cruise profile's at its altitude, an
   indicated one made true by 2 % per 1000 ft; its time and fuel are in
   still air. The track is magnetic, `°T` in the heading where not every
   track is.
3. A point keeps the name it has as loaded in the G1000, e.g. `VRP01`,
   also after a Direct-To renamed it there.
4. Below an airport are its tower's frequency, e.g. `TWR 118.750`, else
   its [Radio](cockpit-setup.md#what-counts-as-the-fields-radio) where it
   has no CTAF or Unicom of its own, else its CTAF, Unicom or Multicom,
   as `AFIS` or `RADIO` where its name says so, e.g. `RADIO 124.005`;
   then its ATIS and elevation. A frequency listed twice shows by its
   [8.33 kHz channel](cockpit-setup.md#one-frequency-listed-twice-at-25-and-833-khz),
   e.g. EDAQ's `TWR 135.155`.
5. The fuel planned to remain is after the taxi fuel, in red below 0,
   with the unusable fuel in it, as in the fuel on board in flight.

How it follows the flight:

6. On the ground it stays on the first leg until the takeoff, the
   start's ATD only within 5 NM of it. A point is passed once the
   aircraft is within 0.5 NM of it, or beyond it along the leg, or, after
   a turn within 2 NM of it, 3 NM on along the next leg; its time is when
   the aircraft came nearest, and one never come within 2 NM of, e.g.
   after a Direct-To, has none.
7. More than 2 NM off the leg, it goes on to a later leg once the
   aircraft tracked along it within 1 NM for 3 NM, which an orbit never
   does. Until the aircraft first reached the route, e.g. on a SID, it
   passes a point beyond it only within 5 NM of it, or once tracking
   towards the next for 3 NM. A route new to the page in the air starts
   at the leg to the GPS's next waypoint as rule 8 takes it, else at its
   nearest leg, at the first more than 5 NM off every leg.
8. The GPS's next waypoint, changed to a later point of the route by its
   ident or name, moves it to the leg to that point once that is ahead,
   within 90° of the track or 2 NM, only where the GPS's last waypoint
   is the point before it; where that is none of the route's, or none,
   e.g. after a Direct-To, only one point on, or to a leg within
   5 NM. A waypoint the route hasn't, e.g. of an approach, leaves it to
   rules 6 and 7.
9. It never goes back. Landed within 5 NM of the destination, once it
   was farther in that flight, it is on the last leg, and the landing is
   the ATA there; a landing elsewhere off the last leg gets none.
10. The log on the PC says each change of the leg flown and why, see
    [Pilot log lines](troubleshooting.md#pilot-log-lines).
11. The nearest METAR is looked up every minute from the engine start
    on, also with GDL90 off, and taken from each
    [hand-over](reference.md#weather) too; each station's latest is kept
    30 minutes, and goes nowhere else. The line names the station by its
    airport where MSFS has its name, and reads `SPECI` for a special
    report.

## The block times

<!-- shared/blocks.js Blocks -->

What you see is in [The block times](efb.md#the-block-times); when they
start anew is in [a flight](#words-used-on-this-page).

1. A flight started in the air has no takeoff or times before it.
   Started on the runway with the engine running, it has no engine start
   or off blocks; at parking with it running, off blocks counts.
2. An aircraft without an engine, e.g. a glider, has no engine start or
   stop and no off blocks, so its flights in one session share one set
   of times.

## Fuel and payload

<!-- shared/loads.js loadPlan; efb/loader.js; efb/loads.js
aircraftCheck; efb/html.js (the fuel and payload line);
efb/sender-sends.js; shared/constants.js LEGACY_TANKS, TANK_KINDS,
CHECK_TOLERANCE -->

What you see is in [Fuel and payload](efb.md#fuel-and-payload), when the
cockpit set-up loads them in
[its Fuel and payload](cockpit-setup.md#fuel-and-payload).

1. The fuel planned, all tanks together, goes into the main and centre
   tanks first, then the auxiliary, the tip and the external ones, each
   group by the tanks' capacity, up to what they hold. With MSFS 2024's
   modular fuel system, which doesn't say which tank is which, it is
   spread over all.
2. A plan of more than the tanks hold by no more than the SkyDemon
   aircraft's unusable fuel fills them, e.g.
   `fuel 87.0 gal, full: SkyDemon's 92.0 gal less its 5.0 gal unusable`,
   as does fuel by mass they hold by SkyDemon's density where the sim's
   fuel is lighter.
3. A SkyDemon aircraft with several tanks puts each tank's fuel into the
   sim's tanks of its name, main, centre, aux, tip or external, left or
   right, and what they don't hold into the others; what no tank has
   room for isn't loaded. A name of no kind,
   e.g. "Ferry Tank", a kind the sim lacks, or tanks the sim doesn't name
   make all go "by total", as rule 1, except for an aircraft made with
   [Create SkyDemon aircraft](#create-skydemon-aircraft).
4. A route whose aircraft isn't in it nor in SkyDemon's `Aircraft` folder
   doesn't say whether its fuel is litres or kg: it is assumed litres.
   Else fuel shows in the aircraft's unit in SkyDemon, by volume with the
   sim's US gallons after each load, the fuel on board and the burns,
   e.g. `30.0 gal`, `25.0 imp gal (30.0 US gal)`, `120.5 L (31.8 gal)`,
   `86.0 kg` or `190.0 lb`; the one-line summaries and the before-takeoff
   warning have none.
5. Each payload goes onto the station of its kind, by whole words of
   their names: pilot, front seat, rear seats left and right, baggage. A
   row planned as one, e.g. "Front seats", "Crew" or "Row 2", is split
   evenly over its two stations. Payloads all named as the aircraft's
   stations, as Create SkyDemon aircraft names them, go onto those.
6. A station the plan puts nothing on keeps the aircraft's own payload,
   e.g. a default copilot of 170 lb, listed with its weight; a seat
   beside a row planned as one is emptied.
7. After a load the app reads back what the aircraft took: some, e.g.
   with their own tablet for fuel and payload, keep theirs, which the
   page says.
8. The takeoff mass is SkyDemon's aircraft's empty weight, the payload
   and the fuel less the taxi fuel, e.g.
   `Fuel 301.0 L · Payload 418 kg · TOW 1,720 / 1,828 kg`, in red above
   the maximum, left out for fuel of no known mass, e.g. assumed litres.
   The endurance is at the cruise burn, after the taxi fuel, without the
   unusable fuel.
9. Changing only the fuel or payload in SkyDemon leaves the flight plan
   in the avionics alone, and a set-up still waiting for power takes the
   latest. Saved again with other fuel or payload after the set-up,
   they are loaded again at the route's start, only before the aircraft
   has flown or in a [turnaround](cockpit-setup.md#a-turnaround) after
   the set-up there, with the set-up on, the engines off and the parking
   brake set, where the EFB app set up the cockpit, not a route plugin,
   and where you changed none of them since, see
   [Fuel and payload you changed](cockpit-setup.md#fuel-and-payload-you-changed).

Where the aircraft differ, which the line says as `the aircraft differs`:

10. Compared are SkyDemon's aircraft's empty weight, maximum mass and
    the highest mass of its envelope, against the sim's empty weight and
    maximum gross weight, and its tanks' capacity against the sim's,
    which agrees anywhere from its usable fuel to all it holds.
11. Within 2 % counts as the same. Fuel by mass is compared by the usual
    density of the aircraft's fuel, e.g. 0.84 kg/L for diesel. Lever arms
    and the centre of gravity aren't compared: they are from different
    datums.

## Before takeoff

<!-- efb/sender-sends.js checkTaxi, recheckTaxi, taxiText; efb/loads.js
taxiCheck -->

What you see is in [Before takeoff](efb.md#before-takeoff).

1. The app checks as the aircraft taxies out from the route's start,
   faster than 5 kt, before it has flown: once a flight, and once more
   after each turnaround and after a move, not as it taxies in.
2. They differ by more than 2 %, the fuel less up to the taxi fuel
   planned, which may be burnt by then, the payload on the stations the
   plan loads, together. Fuel in assumed litres isn't compared, nor
   where no route counts.
3. Loaded after that, or the route saved again with others, the line
   goes, or says what differs then, without another notification. What
   you change in MSFS's own fuel and payload settings isn't followed. It
   goes with the takeoff.

## Create SkyDemon aircraft

<!-- efb/creator.js; internal/aircraft; routeserver/formopen OpenEvery;
routeserver/aircraft.go makeEvery, makesPerHour -->

What you do is in
[Create SkyDemon aircraft](efb.md#create-skydemon-aircraft); the page
lists what came from where, and the defaults where the sim says nothing.

1. It names the file as SkyDemon does,
   `<name> (<registration>).aircraft`, e.g.
   `Test Trainer 172 (D-EXXX).aircraft`, never over a file but as
   `… (D-EXXX) 2.aircraft` and so on, and writes into no folder that is a
   link.
2. A second tap within 5 seconds makes no second file; another aircraft
   is made only 2 seconds after the last, 30 an hour at most.
3. With a SimBrief user set up, each tap asks SimBrief for your latest
   plan, as the import does. Only where the plan's aircraft is the
   sim's, of the same ICAO type and registration whatever its dashes,
   e.g. DEXXX for D-EXXX, its equipment goes in: items 10a, e.g.
   `BDFGLORVY` of SimBrief's `SBDFGRY`, and 10b, the PBN codes and the
   Mode S address.

## When the cockpit is set up

<!-- shared/cockpit.js CockpitSetup: set, setUp, heldUp, whyNot,
watchPower, forget, rearm, moved, flown, afterLanding, flewFrom,
rearms, anew, giveUp, tryAgain, again, recheck, airport; shared/power.js;
shared/set-again.js; shared/setup-routes.js savedAgain, airportRoute;
efb/sender-sends.js setUpAirport, sendNewest, turnaroundRearm;
efb/sender-routes.js keepSetup; route-plugin/plugin-offers.js dropSetup -->

What you see is in [When it sets up](cockpit-setup.md#when-it-sets-up),
what it sets in [What it sets](cockpit-setup.md#what-it-sets).

Who sets up, and when:

1. The one that loads or sends the route sets up the cockpit for it, and
   only that one: a route plugin as it loads it at its start, by itself
   or with **LOAD** over another flight plan there; else the EFB app as
   it sends it, also a route the plugin failed to load for good.
2. It sets up once a flight, at the route's start before the aircraft
   has flown, not taxiing (faster than 5 kt), with the switch on; never
   in the air or away from the start, also with **LOAD** or **Send to
   avionics** there. Until then it waits, e.g. as MSFS still places the
   aircraft, and sets up as that ends, but not once the aircraft has
   flown, until a turnaround.
3. It waits for the avionics' power to last 5 seconds, as the radios may
   restore frequencies of their own as they boot, but not where it was
   on as the flight started. They have power once their bus has 10 V,
   or the avionics circuit is on, or, where neither had power yet in
   the flight, the main bus has 10 V with the avionics master switch on.
4. The EFB app forgets a route waiting while it isn't the newest, or
   SkyDemonConnect answers without one or doesn't answer, and waits
   again once it is the newest again, in that flight; once a route
   plugin loads the routes, for good. A route plugin keeps it waiting,
   and sets up, while SkyDemonConnect doesn't answer or answers without
   one; it forgets it as it offers another route, and sets it up by
   loading it anew once it is offered again. Both forget it as the
   flight is left.
5. A route loaded or sent before MSFS found all its points is loaded or
   sent again once it has, which sets up with its VORs and NDBs; never
   found, it sets up without them.

What stays yours:

6. Each value is set over what the aircraft held, also over what you
   or the booting avionics set before the set-up, which can't be told
   apart; but see
   [Fuel and payload you changed](cockpit-setup.md#fuel-and-payload-you-changed).
7. After it nothing is set again in the flight, also when the route is
   loaded or sent again or another comes, but by rules 8 to 26 and the
   [arrival presets](cockpit-setup.md#arrival-presets).
8. After a move, where a set-up ran, the new place sets up once, as at
   a start (rule 7.2 of [Which route counts](#which-route-counts)), but
   not where it ran within 5 NM; a route sent before the move sets up
   there without being sent again. Where none ran, a route's set-up
   still waiting waits on, and one of the airport alone is forgotten.

Read back and read again:

9. Each value is read back 2 seconds after it was set: the autopilot's
   altitude after its last [step](cockpit-setup.md#by-steps), the fuel
   and payload after they went in.
10. Unchanged then, it is not taken. Rounded to the aircraft's steps,
    e.g. 121.855 to 121.850 on a radio of 25 kHz channels, it is taken
    as it has it, `(taken as 121.850)`. At another value, it was changed
    meanwhile, e.g. `COM1 Delivery 121.730: changed to 121.900 meanwhile`.
11. 10 seconds after the last read back, each value is read again. One
    no longer as set, not taken or changed meanwhile is set again, once,
    where rule 2 still lets it, and read again 10 seconds later, see
    [the log](troubleshooting.md#the-cockpit-set-up-in-the-log). Changed
    or not taken again, it is not taken.
12. About 60 seconds after the read back, each radio's frequency is read
    once more, as a GTN 650 may finish booting only then. One back at
    the aircraft's own, held before the set-up or put back since, is set
    again as in rule 11; one you tuned or flipped stays yours. Until
    then, about a minute after the set-up, a frequency you set back to
    what the radio held before may be set again.

Saved again in SkyDemon:

13. The same route, by its name and number in the file, saved again
    from the same start before the aircraft has flown, sets again what it
    changed: also the NAV radios a route of fewer VORs left alone, COM1's
    standby where the route changed between VFR and IFR, and the COM
    frequencies where MSFS's airport data changed since, e.g.
    `COM2 standby guard 121.500, changed in the sim`; not the QNH; the
    fuel and payload by rule 9 of [Fuel and payload](#fuel-and-payload).
14. Each goes in only where the aircraft still holds what the set-up put
    there, or, of a side it didn't set, what it held at the last read
    back; else it stays, and its line says why, e.g.
    `ALT 9000 stays, not set to 11000: you changed it after the set-up`.
    The NAV sides of VORs no longer on the route stay as they are; a
    course to such a VOR stays while its radio is on it, else it goes to
    the new leg, and one to a new VOR goes in only with its radio on it.
15. It waits as the set-up does, also for the set-up to have run, is
    given up once the aircraft has flown, and reads back and once more
    10 seconds later, not after 60.

Anew with a tap, in the EFB app:

16. **Send to avionics** or **Send again** sends the route and, once the
    avionics have it, sets up all of it anew, with the switch on, at the
    route's start, not taxiing, before the aircraft has flown or in a
    turnaround, waiting for the avionics' power at most; the fuel and
    payload only with the engines off and the parking brake set. Where
    nothing was set up yet in the flight, it sets up as at the start,
    e.g. `For EDSB-EDDS: sent with a tap`. Where a route plugin loads the
    routes, the app has neither.
17. Until it sets, what was set up stays; should the aircraft taxi,
    leave the start or fly first, the switch go off, SkyDemonConnect
    lose the route or another route come, it stays for good. A tap in
    flight, or away from the start after a set-up, only sends the route.
18. It reads back and again by rules 9 to 12.

A turnaround:

19. Each landing starts the set-up over once the aircraft slowed below
    30 kt, so a touch and go or a bounce changes nothing. In the
    [turnaround](#words-used-on-this-page) the newest route at its start
    sets up as at a flight's start, once, also one saved in flight, its
    lines saying e.g.
    `For Leipzig - Altenburg: after the landing at EDDP, on blocks with the engine stopped`.
20. The G1000, the G3000 and the G3X Touch set it up by their load where
    their flight plan is still that load, else load it or ask as at a
    flight's start; one answered with **KEEP**, or no, they ask about
    again. The EFB app sets up one it sent, else sends it.
21. A route that comes as the aircraft taxies in, or stands with an
    engine running, waits for the turnaround, or, should the aircraft fly
    first, e.g. a stop and go, the next one at its start.
22. A route never sets up by itself where it starts within 1 NM of
    where the aircraft first took off since the flight began, its last
    turnaround or a hot turnaround's takeoff, e.g. a circuit or a return
    to the departure, also one loaded or sent in flight; nor the route
    the avionics took last within 5 NM, as a large airport's runway may
    lie that far from its point. In the EFB app only a tap sets it up;
    where a route plugin loads the routes, nothing does.
23. Rule 22 spares the next route of a plan with several landings, also
    from the same airfield, where the avionics took the one flown.
24. The record of the fuel and payload you changed starts anew at the
    landing: a change before it, e.g. of the payload before the takeoff,
    is no longer yours, one after it is, e.g. a refuel at the stand,
    also with the engine running.

Without a route:

25. Where no route counts, by rule 9 of
    [Which route counts](#which-route-counts), the airport where the
    aircraft stands, the nearest MSFS has within 5 NM, sets up as a VFR
    route's departure: the altimeter and the COM radios; nothing of a
    route's. The route plugin sets it up where it loads the routes, else
    the EFB app, by rules 2, 3 and 6 to 12, at a flight's start, in each
    turnaround, also back at the departure, and after a move; the EFB
    app's waits on with or without an answer from SkyDemonConnect; never
    with SkyDemon routes off.
26. **Send to avionics** sends the route and sets up the airport anew;
    the route counts from then on and sets up at its own start, before
    the aircraft has flown, all of a route's. A route saved or imported
    at the stand sets up there. Of what the airport's set-up set, what
    you changed since stays, as by rule 14.
