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

## Thresholds

The values the rules go by, each with what it decides and the constant
that holds it. The JavaScript files are in `internal/plugin/src`, the Go
files in `internal`.

| Value                  | Decides                                                                                                                                                            | In the code                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| 5 NM                   | at the route's start; which route counts; moved; the airport named and set up without a route                                                                      | `NEAR_START_M` (`shared/constants.js`), `NearStartNM` (`routeserver/choose.go`)                                                 |
| 1 NM                   | a route starts where the flight flown began, so a turnaround doesn't set it up (5 NM for the route the avionics took last); SimBrief's alternate is still withheld | `TOOK_OFF_M`, `NEAR_START_M` (`shared/constants.js`), `alternateEndsM` (`simbrief/record.go`)                                   |
| 30 kt                  | taxiing or standing below it on the ground; flown from it off the ground; a takeoff from it                                                                        | `TAXI_KT`, `TAKEOFF_KT` (`shared/constants.js`), `TaxiKnots` (`position/position.go`)                                           |
| 50 ft above the ground | the aircraft flies from it, also slower (helicopters), for the block times and the turnarounds: their takeoffs, also a hot turnaround's, and the landings          | `TAKEOFF_AGL_FT` (`shared/constants.js`)                                                                                        |
| 5 kt                   | taxiing out from it: the cockpit set-up sets nothing, the EFB app checks the fuel and payload                                                                      | `TAXI_OUT_KT` (`shared/constants.js`)                                                                                           |
| 3 kt; 1 kt for 5 s     | moving off above it; on blocks below it                                                                                                                            | `MOVING_KT`, `STANDING_KT`, `STAND_S` (`shared/constants.js`)                                                                   |
| 2 min                  | a hot turnaround                                                                                                                                                   | `TURNAROUND_S` (`shared/constants.js`)                                                                                          |
| 30 s, 5 min            | a turnaround without engines seen running: with the parking brake set, without                                                                                     | `PARKED_S`, `STILL_S` (`shared/constants.js`)                                                                                   |
| 20 s                   | on the ground below 30 kt at the next route's start before a file of several routes goes on to it                                                                  | `stopFor` (`routeserver/choose.go`)                                                                                             |
| 10 min                 | the longest pause that stops those 20 s                                                                                                                            | `maxPause` (`feed/flight.go`)                                                                                                   |
| 10 V for 5 s           | the avionics have power: the cockpit set-up starts                                                                                                                 | `AP_POWER_V`, `SETUP_POWER_MS` (`shared/constants.js`)                                                                          |
| 2 s, 10 s, 60 s        | the cockpit set-up reads back; reads again; reads the radios again                                                                                                 | `AP_VERIFY_MS`, `SETUP_RECHECK_MS`, `SETUP_LATE_RECHECK_MS` (`shared/constants.js`)                                             |
| 30 NM                  | the arrival presets; the nearest METAR on the EFB app's page; how far out traffic is asked of MSFS                                                                 | `ARRIVAL_PRESET_NM` (`shared/constants.js`), `NEAREST_METAR_M` (`efb/constants.js`), `trafficRadiusM` (`simconnect/traffic.go`) |
| 12 s, 6 s              | how long the MFD shows a text; how long at least before the next                                                                                                   | `MESSAGE_MS`, `MESSAGE_HOLD_MS` (`route-plugin/constants.js`)                                                                   |
| 3 requests             | failed in a row before the MFD and the EFB app say SkyDemonConnect isn't answering                                                                                 | `DOWN_POLLS` (`shared/constants.js`)                                                                                            |
| 12 h                   | a SimBrief plan older than this, unless planned ahead, gets a warning                                                                                              | `staleAfter` (`simbriefimport/text.go`)                                                                                         |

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
[How the route gets there](routes.md#how-the-route-gets-there). The EFB
app and the route plugins (G1000, G3000, G3X Touch) decide by these
rules, but they differ in rules 4.1, 4.3 and 4.4.

1. As MSFS starts a flight on the ground, its first route doesn't count if
   it was saved before MSFS started the flight and the aircraft, not flown yet,
   is more than 5 NM from its first point. Otherwise it counts, whatever
   its age.
2. As MSFS starts a flight in the air, the newest route counts. One saved
   before the flight still isn't loaded or sent by itself, see
   [Saved before the flight](routes.md#saved-before-the-flight).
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

9. At a hot turnaround, a route that counts and that the avionics don't
   hold yet is asked about by the G1000, the G3000 and the G3X Touch,
   unless loaded or answered at the stand and not saved again since;
   the EFB app offers it with a notification, unless it sent it.

Where no route counts, as the newest doesn't or none is saved:

10. Nothing is loaded, sent or set up for the newest route. The cockpit
    set-up sets up the airport where the aircraft stands instead, on the
    ground, see [Without a route](cockpit-setup.md#without-a-route).
11. The pilot log names the flight by the nearest airports MSFS has
    within 5 NM of where the aircraft stood as this was decided (at a hot turnaround, the
    stand's) and, once landed, of the touchdown, `no airport` for none.
    It notes the [block times](efb.md#the-block-times) only.
12. The fuel and payload are the aircraft's own, in US gallons, without
    SkyDemon's plan, the mass in red above the maximum. There is no
    **Load fuel and payload** and no check
    [before takeoff](efb.md#before-takeoff).
13. METARs go to SkyDemon only for the airports near the aircraft, see
    [Weather](reference.md#weather). The
    [arrival presets](cockpit-setup.md#arrival-presets) preset nothing.
14. In a turnaround or at a hot turnaround, a notification to tap
    **Send to avionics** for the newest route is taken back.
15. After a turnaround, the route just flown stays shown, with its pilot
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
