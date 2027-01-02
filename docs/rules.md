# The exact rules

The [message list](troubleshooting.md#the-message-list) explains each
text.

- [Words used on this page](#words-used-on-this-page)
- Flight and routes: [which route counts](#which-route-counts),
  [several landings](#routes-with-several-landings),
  [loading and sending](#loading-and-sending), [altitudes](#altitudes)
- Avionics: [the avionics](#the-avionics),
  [TDS GTNXi's files](#the-tds-gtnxis-files)
- EFB page: [the page](#the-efb-apps-page),
  [pilot log](#the-pilot-log), [block times](#the-block-times),
  [flight summed up](#the-flight-summed-up), [stars](#the-stars),
  [fuel and payload](#fuel-and-payload), [before takeoff](#before-takeoff),
  [Create SkyDemon aircraft](#create-skydemon-aircraft)
- [The web planner](#the-web-planner)
- Cockpit set-up: [when](#when-the-cockpit-is-set-up),
  [what](#what-the-cockpit-set-up-sets),
  [fuel totalizer](#the-fuel-totalizer), [COM](#com-radios),
  [NAV, ADF, heading](#nav-adf-heading-and-course),
  [altimeter](#the-altimeter), [autopilot](#the-autopilots-altitude),
  [transponder](#the-transponder), [heading bug](#the-heading-bug),
  [arrival presets](#arrival-presets), [next call](#the-next-call)
- SimBrief and plans: [import](#simbriefs-import),
  [files](#simbriefs-files), [Plan in SimBrief](#plan-in-simbrief),
  [VATSIM](#vatsims-form), [ICAO flight plan](#the-icao-flight-plan),
  [MSFS's flight plans](#msfss-flight-plans)
- Names: [in order](#names-of-the-routes-points),
  [matched](#points-matched-to-the-sims),
  [openAIP](#openaips-names), [openAIP's FIS](#openaips-fis-of-an-airport),
  [the sim's](#the-sims-names), [GeoNames](#geonames-towns),
  [user waypoints](#your-user-waypoints-names)
- Tray and settings: [tray and log](#the-tray-and-the-log),
  [start](#start-with-msfs-and-windows),
  [traffic](#traffic-and-gdl90),
  [settings file](#the-settings-file), [updates](#updates),
  [log lines](#the-log-line-by-line)

## Words used on this page

<!-- shared/helpers.js, cockpit.js, blocks.js; feed/flight.go;
efb/sender-routes.js, sender.js; route-plugin/plugin-offers.js -->

- the newest route: SkyDemonConnect hands it out: of the file last
  saved in SkyDemon on this PC, the one [Routes with several
  landings](#routes-with-several-landings) picks
- at the route's start: on the ground, slower than 30 kt, within 5 NM of the
  route's first point
- at the route's end: within 5 NM of its destination or, unless at its
  start, its first alternate
- flown: off the ground from 30 kt, since the flight began or the last
  turnaround
- a flight: begins as MSFS starts one, also with **Restart flight**; MSFS's
  menus and loading end it; a pause or MSFS 2024's Esc menu doesn't. New
  block times start too at engine starts after a stop, a new pilot log at
  the route's start; both at a hot turnaround. "Saved before the flight"
  means before MSFS started it
- on blocks: standing below 1 kt for 5 s after a landing
- a turnaround: on blocks with every engine stopped. With no engine seen
  running in the flight, e.g. an electric aircraft or glider: standing still
  30 s with the parking brake set, or 5 min without
- a hot turnaround: on blocks 2 min or more with an engine running, then a
  takeoff, which begins the next flight
- moved: on the ground, not flown since, over 5 NM from where it was last
  decided which route counts, e.g. by slew or MSFS's airport selection

## Which route counts

<!-- efb/sender.js, sender-routes.js, sender-sends.js; shared/helpers.js,
requests.js; route-plugin/plugin-offers.js -->

The route that counts is loaded, sent, set up and shown as the pilot
log. The EFB app and route plugins decide alike but for rule 4.2.

1. As MSFS starts a flight on the ground, its first route counts unless
   saved before the flight with the aircraft, not flown yet, over 5 NM
   from its first point.
2. As MSFS starts a flight in the air, the newest route counts, but one
   saved before the flight isn't loaded or sent by itself.
3. Any other route counts as it becomes the newest. In flight, while it
   starts [at the end](#words-used-on-this-page) of the one flown, where
   you haven't taken off yet, the pilot log stays with that until you load
   or send the newest, or land there.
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
5. A turnaround decides again, once: the newest route counts
   only within 5 NM of its first point, whatever its age, or if you
   loaded or sent it as in rule 4.1 since the landing.
6. So does a hot turnaround: the newest counts only if its first point is
   within 5 NM of where the aircraft took off from the stand, not of a touch
   and go since, or it was saved after that takeoff, or loaded or sent as in
   rule 4.1 since the landing before it.
7. A move decides again where the aircraft stands, as in
   rule 5, but only what you loaded or sent since counts.
8. Nothing is decided until the routes are read and the aircraft placed.

Where no route counts:

9. Nothing is loaded, sent or set up for the newest route; the airport the
   aircraft stands at is, by rule 23 of
   [When the cockpit is set up](#when-the-cockpit-is-set-up).
10. The pilot log names the flight by the nearest airports MSFS has,
    those with a runway first, within 5 NM of where the aircraft stood as
    this was decided (at a hot turnaround, the stand's) and, once landed,
    of the touchdown, `no airport` for none and `…` while MSFS hasn't
    answered, with the [block times](#the-block-times) only.
11. The fuel and payload are the aircraft's own, in US gallons,
    without **Load fuel and payload** or the check
    [before takeoff](#before-takeoff).
12. [METARs](#traffic-and-gdl90) go to SkyDemon only for airports
    near the aircraft, without [arrival presets](#arrival-presets).
13. After a turnaround, the route just flown, also one made in flight,
    stays shown with its pilot log, fuel and payload until the next
    takeoff or another newest route; then the log names the flight by the
    stand's airport. One never loaded or sent, from an airfield where you
    didn't take off, wasn't flown if you flew there with another loaded.
14. On the ground, not flown yet, within 5 NM of the newest's destination,
    not its start, the EFB app says so, amber where it counts and was
    saved during the flight; not of one flown there, picked, loaded or
    sent, nor if another from there, not flown, counted before.

## Routes with several landings

<!-- routeserver/choose.go, files.go, pick.go; feed/flight.go;
route-plugin/plugin.js, plans.js -->

Guide: [Routes with several landings](routes.md#routes-with-several-landings).
Here [flown](#words-used-on-this-page) counts since the route was handed
out.

Which route it hands out:

1. In SkyDemon's order: at first, the first that starts
   where the aircraft is, else the one selected in SkyDemon as you saved
   the file.
2. Another route only [at its start](#words-used-on-this-page); in
   flight, elsewhere and in MSFS's menus the route handed out stays. A
   flight started anew in MSFS counts as not flown yet; one resumed from
   the pause menu doesn't.
3. There, the route handed out stays at its own start until flown.
4. Else the first route after it that starts there: at B the route from
   B, after circuits at A a route from A. Once the one handed out was
   flown, only after 20 unbroken seconds on the ground there below 30
   kt. After the selected one, flown from elsewhere, an earlier one
   there goes first.
5. Else, once flown, it stays, also back at A after a round trip.
6. Else the first route that starts there.

After SkyDemonConnect started anew:

7. It hands out the route of the file the avionics or the EFB app hold,
   the first to tell deciding, in flight, or on the ground at its
   start or end, going on from its end at once by rule 4 or 6.
8. No route then counts as flown: the avionics ask before they load the
   next route over a flight plan you changed in flight, and a held route
   that starts there too, e.g. a circuit, stays until flown again.

When you save the file again:

9. The route handed out stays in flight, also paused, and on the ground
   at its start, or at its end once flown.
10. It is found by its start and points, else start and destination, else
    start, also with routes added or removed before it.
11. Else the file starts over, by rules 1 to 6, by the aircraft's last
    position.

The rest:

12. An alternate is no route nor a point of one; changed alone, the route is
    the same.
13. An unreadable route, e.g. without points yet, is left out; others keep
    their numbers.
14. The route plugins load the next route by rule 4 by themselves at its
    start, also over the route just flown with procedures, activated legs,
    holds and Direct-Tos added in flight.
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
2. A route only naming its aircraft gets that of the name and registration
   from SkyDemon's `Aircraft` folder, beside the nearest folder named
   `Routes` that the routes folder is in, else beside it.
3. A route or aircraft unreadable a moment, e.g. while SkyDemon writes
   it, is read again for 30 seconds, the route before staying meanwhile;
   one whose aircraft stays unreadable goes without it.
4. The last saved deleted, the one before is the newest.
5. A route dated ahead of this PC's clock, e.g. synced from
   another PC, counts as saved when SkyDemonConnect first
   saw it; first seen over 2 minutes ahead as it starts, as the oldest.

How the plugins get it:

6. At `http://127.0.0.1:49080/route`, for this PC only.
7. They take none from another program in its place, nor from an older
   SkyDemonConnect that can't prove its answer, see
   [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-route-server).

The plugin, the route plugin with the EFB app:

8. SkyDemonConnect installs it as the package `skydemon-connect-plugin`
   in each MSFS 2024's Community folder, but not over another package of
   that name or a link. MSFS loads it at its next start.
9. It is updated where its files or version changed, as SkyDemonConnect
   starts without MSFS or MSFS closes. If that fails, which the log and a
   balloon say, it waits for the next.
10. A newer plugin, e.g. of another copy sharing the folder, stays; one
    whose [update failed](#updates) is replaced.

With SkyDemon routes off, in **Settings…** from the next start, or by
`-no-route`:

11. No route is handed out, nor written for the GTN; the EFB app says so,
    without the buttons needing one, its import and **Create SkyDemon
    aircraft**. The tray's import still works.
12. The plugin isn't installed or updated. One there stays, saying so.

In the avionics, for a route that counts:

13. [At its start](#words-used-on-this-page), the route plugins load it
    over their own flight plan, also the EFB's one
    they load as a flight starts, once settled, or one another tool
    loaded before it; over another's they ask.
14. A route saved during the flight, elsewhere or in flight, the route
    plugins ask about, **LOAD** or **KEEP**, and the EFB app notifies once.
    Once at its start on the ground before the aircraft has flown, it goes
    by itself, a question still open closed first; loaded with **LOAD**
    before, it only sets up; answered with **KEEP**, it is asked about
    again.
15. A route saved before the flight goes only at its start on the ground
    before the aircraft has flown, not by landing there.
16. At a hot turnaround, a route that counts and that the avionics don't
    hold yet is asked about by the route plugins, unless loaded or
    answered at the stand and not saved again since; without one,
    the EFB app offers it with a notification,
    unless it sent it.
17. **Load in the G1000** in the EFB app loads the newest route
    anywhere, as **LOAD** does, whatever was answered before; over
    another tool's flight plan they still ask. A tap waits a minute at
    most.

## Altitudes

<!-- route-plugin/levels.js, plugin-loads.js, avionics.js, constants.js;
shared/helpers.js highest -->

Guide: [Altitudes](routes.md#altitudes). In the G1000 and the G3000:

1. Each point is crossed at the altitude of the leg starting there; a leg
   without an altitude keeps the one before.
2. Where SkyDemon plans the change only after the point, e.g. a climb
   airspace allows only there, it is crossed at the altitude of the leg
   ending there. An altitude between two points is on none.
3. The destination, if the sim's airport, is crossed at its
   circuit altitude where below the last leg's: its elevation plus
   1000 ft, rounded up to 100 ft, never a flight level. Any other altitude
   is a flight level where its leg's is one.
4. VNAV plans one descent, from the top: the last point reached
   climbing. The top gets its altitude, and so does each point after it
   crossed lower than the one before, where that altitude is reached.
5. Points before the top get their altitudes as climbs, which the avionics
   keep but neither show nor fly.
6. A point before the top crossed lower than one before it gets none;
   the MFD's `without 3 altitudes` counts them, with those the flight
   plan has no point for.
7. A point of the descent too close to the next lower altitude for a
   descent of at most 5° gets none, for the descent to start before it;
   the one before is checked likewise.

## The avionics

<!-- route-plugin; efb/sender-routes.js; shared/setup-steps.js kasKnob -->

Guide: [The route in the avionics](avionics.md).

The G1000, the G3000 and the G3X Touch:

1. Where the plugin can't tell its avionics, the EFB app sends the
   routes as to others.
2. They ask once the avionics' own question is closed. Closing ours is
   **KEEP**, not with the G1000's CLR, which loads nothing.
3. A load that fails, or takes over a minute, is tried once more; then,
   or where they can't ask, the EFB app sends it only with **Send to
   avionics**. One not asked about still loads in a turnaround over
   their own plan. One of too many points isn't tried again. A question
   not shown is asked again at once, then every minute.
4. The MFD names a route by its ends if the sim has both, else its file.
5. Without power, the G3000 and G3X Touch empty their flight plan. The
   route loads again by rule 13 or 15 of
   [Loading and sending](#loading-and-sending), also one not asked about,
   without a second set-up, but after the EFB app's; not after **KEEP**
   or your deleting the plan. An open question is asked again.
6. In flight they keep an active Direct-To to a point ahead still in the
   route, the G1000 and the G3000 also one never in the flight plan, the
   G3X Touch none to the first point without a course; else they fly the
   nearest leg.

The EFB app, for other avionics:

7. Where the sim, still loading, lacks the route's airports, it sends the
   route once found, if still at its start.

In Black Square's Bonanza:

8. Where MSFS's event leaves the KAS 297B altitude selector unchanged,
   the cockpit set-up turns its knobs, its line ending in
   `(KAS 297B, by its knob)`.

## The TDS GTNXi's files

<!-- gtn/gtn.go, waypoints.go -->

Guide: [The TDS GTNXi](avionics.md#the-tds-gtnxi).

The flight plan, `%PROGRAMDATA%\TDS\GTNXi\FPL\SKYDEMON.gfp`:

1. It is the newest route, written while SkyDemonConnect is connected to
   MSFS, and again as a route is saved or its points' names come.
2. An airport in MSFS's last list goes by its code, any other by position.
3. A point that is the sim's waypoint, VOR or NDB goes by its ident at
   the sim's position, so the GTN shows its own, e.g. `MIKE 3 (VP047)`;
   no other name does, as one the GTN's data lacks fails the import.

The user waypoints, `%PROGRAMDATA%\TDS\GTNXi\user.wpt`:

4. Any other point goes by position, which the GTN names after a user
   waypoint there, else `USRnnn`. So the file has one at each, named as for
   [MSFS's flight plans](#msfss-flight-plans), with the comment `SDC` and
   the point's name in capitals, cut to 25 characters.
5. With several landings it holds every route's points; a name taken gets
   another, e.g. `E2`.
6. It is written once openAIP's, the sim's and GeoNames' names came, or
   after a minute.
7. The GTN keeps what it imported, which SkyDemonConnect can't read or
   delete, and names a plan's point after its user waypoint within about 0.5
   NM.
8. SkyDemonConnect never replaces or deletes a `user.wpt` that isn't
   its own, each comment starting with `SDC`: it writes no names.
   For a route of airports only, it deletes its own.

Both files:

9. SkyDemonConnect writes neither where a folder on the way is a link,
   nor, run as administrator, into a folder other users may change, see
   [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#the-gtns-folders);
   the log and a balloon say so, as for a write that fails twice.

## The EFB app's page

<!-- efb/sender.js phaseNow; efb/steps.js, pages.js, view.js,
sender-routes.js, opener.js, notices.js, window.js; efbwindow;
cmd/skydemon-connect/efbwindow*.go, skydemon.go -->

Guide: [The EFB app](efb.md).

1. The page opens at **Plan**; at **Cockpit** once the newest route
   counts and the aircraft stands at its start, a route was sent, or the
   cockpit was set up for one; at **Flight** once an engine ran for 5
   seconds with a route, nothing left to set up, or the aircraft moved
   off blocks or has flown. It never goes back before the flight ends,
   also in a turnaround. A tab tapped stays until the next of them, once a
   flight each.
2. The steps **Route**, **At its start**, **Battery**, **Avionics** and
   **Cockpit set** show while the set-up waits for them, the last three
   alone for an airport, with **Fuel, payload** once these load without
   power. For a route at its start not while the avionics ask whether to
   load it; for one from elsewhere the airport's stay, the question on
   the Route card alone. They show again while a set-up after another,
   or the fuel and payload left for the turnaround, wait for power. The
   battery is on from 10 V on its main bus, the avionics as in
   [When the cockpit is set up](#when-the-cockpit-is-set-up).
3. Each notice shows once, also after the app reloads.
4. The status line is amber where something is wrong; of values not taken only
   for 5 minutes, and from the takeoff on only its mark. In the air it shows
   while something is wrong or asks for you. The most urgent comes first: in
   flight too little fuel at the destination or the alternate, by
   [rule 4 there](#the-pilot-log), with a notification once a flight for each,
   and once more without usable fuel; that SkyDemonConnect isn't answering; on
   the ground, until the takeoff, that the aircraft weighs more than its
   maximum; before the engines run the worst of the plan, by the same rules as
   the cards, in red on every page, only of a route that counts: no usable
   fuel at the destination, a takeoff weight above the maximum, the takeoff or
   the landing at the destination too short, the balance outside; else in
   amber on the page **Plan**, also of the alternate and the crosswind; what
   differs before takeoff. By [rules 16 to 18 there](#the-pilot-log) the
   altimeter, the METAR and the crosswind come right after the fuel in flight,
   the crosswind with an engine running also before the takeoff, but not over
   what there is still to do. No card repeats what the line says of the route.
   It says `avionics off` before the flight after 10 seconds without power,
   sooner without the route. From rule 1's **Flight** to the takeoff it tells
   of a SkyDemon on this PC that hasn't listened on its last UDP port for a
   minute; a flight without it forgets that.
5. [A window in the PC's browser](efb.md#a-window-in-the-pcs-browser)
   shows what the EFB app hands over each second, only while one is open,
   its page asking within 5 seconds; after 10 seconds without, it says
   so. Of two tablets it shows the first.
6. A click there is one tap on that tablet, none where what its button
   was for changed since, or the app, e.g. paused, doesn't fetch it in 5
   seconds.
7. Chrome, Edge, Brave, Vivaldi and Opera open it alone, with a profile
   in `%LOCALAPPDATA%\SkyDemonConnect\EFB window`; others, and run as
   administrator, as any link. A port in use is tried every 30 seconds.
8. **Open the EFB page when MSFS starts** opens it once each run,
   unless one is open or MSFS started over 5 minutes before.
9. Where that window shows it alone, it closes with MSFS, not with
   SkyDemonConnect.
10. There alone it has a pin, unless loaded anew in full screen (F11).
    It keeps all such windows on top, and shows what Windows tells.
    `efb-window-pin.txt` in `%LOCALAPPDATA%\SkyDemonConnect` keeps it.

## The pilot log

<!-- efb/html.js, route.js, tuning.js, tracker.js, climb.js, plan-log.js,
planned-way.js, weather.js, minima.js, runway.js, tanks.js, constants.js,
approach.js, descent.js, sun.js, trip.js;
route-plugin/avionics-plan.js, approach.js -->

Guide: [The pilot log](efb.md#the-pilot-log).

1. A leg's true airspeed is the cruise profile's at its altitude, an indicated
   one made true by 2 % per 1000 ft; its time and fuel are in still air, with
   the climb from the departure's elevation, descent to 1000 ft above the
   destination's and changes of altitude, an elevation MSFS lacks as 0: each
   as cruise where SkyDemon lacks its rate, speed or burn. With them, a leg
   without an altitude keeps the one before. The track is magnetic, `°T` in
   the heading where not all are, those with an `M`. In flight the leg flown
   is by the ground speed and the fuel flow now, in a turn onto it with the
   wind on its track; each after by the wind now, at least at 30 kt, and the
   true airspeed and burn last held level for 3 minutes, else planned, else
   now. Climbs, to the ceiling, and descents SkyDemon has count as planned,
   from the altitude now; others by the airspeed and burn now. Level below the
   altitude planned, the climb to it counts ever less. The trip is drawn by
   the same: by the altimeter, MSFS's true altitude where 2000 ft off, to a
   flight level by standard pressure, as the leg's within 250 ft. Within 30 NM
   of its end, until 35, a trip of 40 or more is drawn from there. The wind's
   arrows are by the track, below 20 kt by the heading.
2. Points keep their names in the G1000.
3. Tapped, an airport shows whom you call, by rules 1 to 7 of
   [COM radios](#com-radios), at the start its Departure, unless
   VFR, elsewhere the [presets'](#arrival-presets) Approach, and its
   ATIS, AWOS or ASOS: also by itself from engine start to takeoff and
   within 30 NM of the end, or diverting, until
   [summed up](#the-flight-summed-up). An ATIS tapped goes to COM2, else
   COM1. Only a set-up anew or the presets set over one tapped, also
   flip-flopped. A button says which radio has its frequency, `ACT` before
   `STBY`, COM1 before COM2, looked up each second.
4. The fuel planned to remain is after the taxi fuel, in red below 0, the
   unusable included, as on board. The fuel left at the destination is in
   amber below the aircraft's reserve, SkyDemon's holding time and final
   reserve together, at least 30 minutes, at the cruise burn planned, plus the
   unusable fuel, unless MSFS's newer fuel system counts usable fuel alone; in
   red at or below that; only with a burn planned, airborne, without unlimited
   fuel, once so for a minute. Likewise the first alternate; the way there has
   the climb to its level, the descent and the cruise held or planned,
   whichever burns more; on **Plan** as planned. It is **Next**, also in the
   log, on the last leg once the way there, less the destination's, fell by 7
   NM, until it rose as much or you track to a nearer destination or approach
   point. Change tanks: of the two largest, alike, of one engine, no DA40 NG's
   or TDI's, the one that fell alone for a minute holds 30 minutes' average
   burn less.

How it follows the flight:

5. It stays on the first leg until takeoff. After a landing, an engine
   started over 5 NM from the start leaves the log as flown. A point is
   passed within 0.5 NM, beyond it along the leg, or, after a turn within 2
   NM, 3 NM on along the next leg; its time is when nearest, none where
   never within 2 NM.
6. Over 2 NM off the leg, or turned back for 3 NM short of its point, it
   goes on to a later one once tracked along within 1 NM for 3 NM;
   before you reached the route it passes a point beyond it only within 5 NM.
7. The GPS's next waypoint, changed to a later point of the route, moves
   it to the leg there once that is ahead, within 90° of the track or
   2 NM; after a Direct-To only one point on.
8. It never goes back. A route saved again in flight keeps the takeoff
   and the times passed up to the first point changed, and the leg flown
   where that point comes after it, unless turned back so. A landing
   within 5 NM of the destination is the ATA there, and named, unless on
   another airport's runway.
9. Changed in a route plugin's avionics, or flown by a Direct-To, their flight
   plan is the log's until the next load, or 60 seconds without word of it,
   with their next point, back a leg too. Left out: a missed approach and,
   unless flown to, airports put before an approach. Past a Direct-To off the
   route, or with none of its points but the start, the log is the route's.
   Where they stay at a point passed, e.g. suspended, the log goes on along
   the next leg, but not from a hold or a procedure turn, until they fly to
   another point, you are before it again, or turn round. A chart's limits are
   to 10 ft; none at a runway, a missed approach point or a visual approach's.
10. The METAR: the start's until takeoff, the destination's, diverting
    the alternate's, else the one nearest it, else you; those near you looked
    up every minute from engine start, also without GDL90, and each
    [hand-over](#traffic-and-gdl90). Its wind favours, from 5 kt, not
    variable, the runway with most headwind, none over a tenth shorter, past
    its threshold, than one within 3 kt and 25%, nor closed, on water or below
    150 m. An approach loaded, not circling, sets the landing's until you pick
    one; planned, 5 kt of tailwind are in amber.
11. The approach's card shows airborne within 30 NM of its final approach fix,
    else its airport. It tells of a CDI not, as needed, on GPS or a NAV
    radio with its station: in amber from 2 NM of that fix, so for 3
    seconds; not once right past it, climbed over 300 ft, landed, on
    the missed approach, for an NDB's, with a G3X Touch, nor without that
    fix. Past it, once so near, the trip leads down to the runway, if any,
    with its glidepath's rate from 30 kt, until such a climb, missed
    approach or landing. With none told by the avionics it is an ILS or a
    localizer of the destination, else the alternate, by MSFS's data,
    airborne within 30 NM: one on a NAV radio, active or standby, first the
    runway's shown, then the one most ahead; on none, unless VFR, the runway's
    shown.
12. Where no route plugin loads the routes, the log has SimBrief's SID and
    STAR, at most 24 points each, that join the route within 1 NM. Next is
    the one the GPS names, one passed only if ahead. Those not flown go
    once it names another fix for 10 seconds, or none while you are over
    5 NM off them for a minute, until flown to.
13. The last descent, of 500 ft or more, is called from two minutes to 30
    seconds before it begins as drawn, and once more when due for a minute:
    each once a flight to the same place, flying level, not past the final
    approach fix, in the last mile, nor where it takes more than the drawing
    tells. An unknown elevation leaves out the rate.
14. The sun at the landing is of the ETA, by the sim's UTC and date, at the
    destination or, diverting, the alternate: its upper limb at the sea's
    horizon, good to two minutes. Night is the sun 6° below it. Amber is for a
    VFR route alone, not where it was night at the start at the takeoff.
15. The cruise beside the plan is the one held for 3 minutes, its airspeed and
    flow as now, beside the profile's at that altitude: in amber from 10 %
    more flow on, until below 8 %.

What the weather warns of, in amber:

16. Your **Most crosswind** is compared with the card's wind, and of a METAR's
    also its gusts and, where it varies, e.g. `250V330`, the most across
    between the two; all of one from any side counts. Only more than it is
    told: before the takeoff of the start, then within 30 NM of the destination
    or the alternate of where you land.
17. The altimeter is told in flight within 30 NM there, where the first one,
    as MSFS has it, is 2 hPa or more off that METAR's QNH, in the field's unit;
    one at 1013.25 hPa only from 5,000 ft above the field down, and on a leg
    planned at a flight level only more than 250 ft below that.
18. A ceiling below 1,500 ft or a visibility below 5 km is told in flight on a
    VFR route, of the destination, diverting the alternate. The ceiling is the
    lowest broken or overcast layer, or the vertical visibility, above the
    station. Another station's METAR counts within 15 NM, a trend not. An
    alternate is `fine` only where its METAR has both.

## The block times

<!-- shared/blocks.js Blocks -->

Guide: [The block times](efb.md#the-block-times).

1. A flight started in the air has no times to its takeoff; on the
   runway, engine running, no engine start or off blocks; at parking, off
   blocks counts.
2. Without an engine, no start, stop or off blocks; after a turnaround the
   next flight starts at takeoff.
3. Setting the sim's clock moves these and points' times.
4. A COWS DA40 NG's engine runs by its own RPM. Where MSFS has no fuel
   flow of a COWS DA40, its G1000's counts.
5. A takeoff that never got 50 ft up and was down again within a minute is
   none once you slow below 30 kt: the flight's is the next.
6. With the tablet first opened in the air, the takeoff's time is the one
   SkyDemonConnect saw on the PC, if it did, later by any active pause since,
   without engine start and off blocks.

## The flight summed up

<!-- efb/measured.js, cruise-before.js, taxi-in.js, touchdown.js, final.js,
final-drawing.js, takeoff.js, pages.js;
aircraft/measured.go -->

Guide: [The flight summed up](efb.md#the-flight-summed-up).

1. It comes 5 s after the last touchdown, once below 30 kt, until the
   [block times](#the-block-times) start anew.
2. The plan is the pilot log's total, with the taxi fuel where off blocks
   was seen, of the route taken off with; only over 0 NM, flown from start
   to destination, without another takeoff or touch and go.
3. A time difference from 2 minutes on splits into whole minutes adding
   up: wind, by true airspeed and ground speed; the way and climb, from
   150 ft/min, against the plan's; an active pause; else speed.
4. The fuel used is from engine start, after a hot turnaround from
   moving off, to engine stop; none with fuel added or taken out. With the
   tablet first opened in the air, there is neither that nor a distance.
5. The cruise's fuel is what the tanks lost, none over twice or under half
   the fuel flow. An altitude's longest stretch counts, without an active
   pause in it, beside a plan the longest alone, with what to type into
   SkyDemon from 3 % off in speed or 5 % in burn, unless tanks and fuel flow
   differ by over 10 %. For the profile planned with, over 5 % off in burn,
   stands the aircraft's one within 10 % and at most half as far off, its
   airspeed no farther; of burns within 2 %, the nearer airspeed's. Unlimited
   fuel leaves out fuel used and cruise.
6. **Next** is the route the page has, once you landed at the
   [end](#words-used-on-this-page) of the one flown, within 5 NM of its
   start: of a file, by [rule 4](#routes-with-several-landings).
7. The cruise is kept by the aircraft's sim name, the 50
   measured last, 8 altitudes each, newer, then longer first.
8. A bounce has its hardest rate, its first touchdown's speed, wind and
   place, else a later's: MSFS's, to 10 m from the displaced threshold,
   within 60 m of a runway of the nearest airport, by your track, from
   20 kt. Its drawing has the figures told before it.
9. Above it, until a turnaround, takeoff or move, stand its airport's
   frequencies, no Approach beside a Tower, also after an EFB reload.
10. It replaces its route's pilot log, unless that has the avionics'
    flight plan or SimBrief's SID or STAR, or no points.
11. The [stars](#the-stars) go by figures as shown. A bounce is a touch from
    20 ft/min after 0.8 s airborne, or from 60 ft/min 1.5 to 4.5 s after the
    last. Water and helicopters have neither touchdown zone nor centre line.
12. Needles count drawing a straight way to the runway at the angle told, else
    MSFS's ILS data or the GPS's angle. A dot is 0.35° of the path, by eye ½°
    or 15 ft, and a quarter of the localizer. The final begins after 5 s
    unseen or a turn of 45°; by eye 20°, above 500 ft, or 200 ft after a turn.
13. The takeoff is the first since the block times began that got 50 ft up. Its
    roll begins at the last 10 kt or less, or where it turned onto the runway;
    the centre line counts from 30 kt. It rotates where the nose is 2° above its
    lowest in the roll, flaps set or up as it lifts off.
14. New block times make the flight summed up an earlier one: the latest 5
    stay, with the pilot log as of the landing, until MSFS's flight ends or
    restarts. Looking back ends with new block times, a takeoff or a landing.
15. A file's route is `Flown` once you landed at its
    [end](#words-used-on-this-page) following it and slowed down to taxi,
    also as the file is saved again with the same route in its place.
16. [The cruise you flew before](efb.md#the-cruise-you-flew-before) is the one
    kept nearest to the route's cruising altitude, within 2000 ft, its speed
    and its flow each within a factor of 1.5 of the profile's there. The fuel
    left by it scales the profile's speeds and burns alike at every altitude;
    climb and descent stay as planned.

### The stars

| Takeoff                                                        | Stars it costs  |
| -------------------------------------------------------------- | --------------- |
| `well left of centre`, `well right of centre`                  | 1               |
| `rotated … early`, or `lifted off`, over 5 kt                  | 1, over 10 kt 2 |
| `rotated … late`, over 10 kt, or `lifted off`, over 15 kt      | 1               |
| `settled back once`, or more often                             | 1               |
| `sank after the lift-off`, by 10 ft, before 100 ft             | 1               |
| `… left of the runway's track`, below 500 ft, over 10° for 3 s | 1, over 20° 2   |

| Landing                                             | Stars it costs |
| --------------------------------------------------- | -------------- |
| `Very soft`, up to 100 ft/min, `Soft`, up to 200    | none           |
| `Firm`                                              | 1              |
| `Hard`, over 300 ft/min                             | 2              |
| `Too hard`, over 500 ft/min                         | 3              |
| `bounced once`, or more often                       | 1 more         |
| `past the touchdown zone`, `short of the threshold` | 1 more         |
| `well left of centre`, `well right of centre`       | 1 more         |

| Approach, most of the time                | Stars it costs           |
| ----------------------------------------- | ------------------------ |
| within ½ dot, by eye ¼°                   | none                     |
| within 1 dot, by eye ½°                   | 1                        |
| farther off, for over a tenth of the time | 2                        |
| farther off, for over a third of it       | 3                        |
| at full deflection for 5 seconds          | 2, below 1,000 ft 3 or 4 |
| `… kt fast`, over 5 kt                    | 1 more, over 15 kt 2     |
| `… kt slow`, over 5 kt                    | 1 more, over 10 kt 2     |

A dot is half the needle's full deflection. The 4 is for one farther off for
over a third of the time, too. One star is always left. The stars at the top
are the mean of the three, in half stars, but at most one more than the worst
of them.

How an approach is told, by the first that holds:

- **ILS**: a NAV radio received the runway's localizer and glideslope. Where
  MSFS's glideslope crosses the threshold too high, up to 60 m, all from the
  usual path up to the needle is right.
- **GPS approach**, e.g. an LPV: the GPS led to the runway. Without a
  glidepath your own steady descent is the measure.
- **By eye**: the one straight way down nearest to yours is the measure, 2.7°
  to 6° steep, which ends between the threshold and the marks to aim at, some
  300 m on, on a short runway nearer. `to the threshold` says it ended there.

What of it counts:

- The worse of the two sides, the course down to 200 ft and the path to 100
  ft.
- An ILS or a GPS approach from where you were established, at the latest from
  1,000 ft, below which it counts twice.
- By eye from where you were on your path, at most 3 NM out and at the latest
  from 500 ft, a shorter final from where you were straight, e.g.
  `from 300 ft`; low counts twice.
- The speed is the mean from 100 to 50 ft over the threshold, against the
  [handbook's](distances.md#the-speeds) for your weight. Half of the headwind,
  up to 10 kt, may come on top. With less than full flaps, or without the
  handbook's, it is told but costs none.
- No stars where it can't be told: straight for less than the last 200 ft, in
  a helicopter or a glider, or not seen whole, e.g. after a slew.

The takeoff:

- Its speeds are measured against the range of the
  [handbook's](distances.md#the-handbooks), for your weight and with the flaps
  up or set; without them none costs. Only one of them costs, too early first:
  on a hard runway by the nose, on soft ground by the lift-off.
- Off the centre line is the farthest in the roll, by the landing's limits.
  The track is over the ground.
- No stars in a helicopter or a glider, from no runway MSFS knows, or with a
  slew.

The landing:

- The touchdown zone is the first third of the runway past its threshold, at
  most 900 m. On a short runway it is 300 m, but no more than half of it, and
  always as far as the calculated figures have you in the air.
- Well off the centre is where you first touched down more than a quarter of
  the runway's width beside its centre line, and more than 5 m: 11 m on one 45
  m wide.
- A crosswind of 12 kt or more is told, e.g. `Soft in 15 kt of crosswind`, but
  neither it nor your airspeed costs a star.
- The rate is, of a bounce, that of the hardest touch, the airspeed and the
  wind as you first touched down.
- Where the runway isn't known the place isn't judged, nor on water or for a
  helicopter, nor the centre line without the runway's width. Without a rate
  there are no stars.

## Fuel and payload

<!-- shared/loads.js; efb/loader.js, loads.js, html.js, sender-sends.js,
balance.js; internal/balance; shared/constants.js -->

Guide: [Fuel and payload](efb.md#fuel-and-payload).

1. All fuel planned goes into the main and centre tanks first, then
   auxiliary, tip and external, each group by capacity. MSFS 2024's
   modular fuel system doesn't say which tank is which: all share it.
2. A plan over what the tanks hold by up to the SkyDemon aircraft's unusable
   fuel fills them, as does fuel by weight they hold by SkyDemon's density
   where the sim's fuel is lighter.
3. A SkyDemon aircraft with several tanks puts each tank's fuel into the
   sim's tanks of its name, main, centre, aux, tip or external, left or
   right, what they don't hold into the others. A name of no kind, a kind
   the sim lacks, or tanks it doesn't name make all go by rule 1, but for one
   made with [Create SkyDemon aircraft](#create-skydemon-aircraft).
4. The fuel of a route whose aircraft is neither in it nor in SkyDemon's
   `Aircraft` folder, litres or kg, is assumed litres.
   Else fuel shows in the aircraft's unit in SkyDemon, by volume with the
   sim's US gallons.
5. Each payload goes onto its kind's station, by whole words of their
   names: pilot, front seat, rear seats left and right, baggage; one named
   as a station onto that. A row planned as one splits over its two.
6. A station without planned payload keeps the aircraft's own, e.g. a
   default copilot, but one beside a row planned as one is emptied. All fuel
   or payload 0 plans none.
7. After a load the app reads back what the aircraft took: some, e.g. by
   their tablet, keep theirs.
8. The takeoff weight is SkyDemon's aircraft's empty weight, payload and
   fuel less the taxi fuel, in red above the maximum, left out with either
   not planned or fuel of unknown weight. The endurance is at cruise burn,
   without taxi and unusable fuel.
9. Changing only the fuel or payload in SkyDemon leaves the avionics'
   flight plan alone. Saved again changed after the set-up, they load
   again by rules 11 and 12 where the EFB app did it, at the route's
   start before the aircraft has flown or in a
   [turnaround](#words-used-on-this-page) after one there.
10. `the aircraft differs` where SkyDemon's aircraft's empty weight, maximum
    or envelope's highest weight differs by over 2 % from the sim's empty and
    maximum gross weight, or its tanks' capacity, known of each, from
    anything between the sim's usable fuel and all its tanks hold.

Loaded by the cockpit set-up:

11. The set-up loads them as **Load fuel and payload** does, with their
    switch on, the engines off and, but in a glider, the parking brake
    set, or once set before an engine runs, not fuel in assumed litres;
    their line says why not. That needs no avionics' power, and until
    then a route saved with others loads again.
12. It loads none where you changed any of them since the last of these
    in this flight: a route's set-up, not the airport's alone, a load of
    the app's, or a landing; also back to the aircraft's own. Nor
    after a route plugin's set-up, which leaves the app no record before
    a landing, until the app loads them itself, e.g. with **Load**.
13. The app's own, from its first such set-up, load or landing in a
    flight until a restart, is what it put in or found, fuel burnt or
    taken out with an engine running, or gone with them off no faster
    than an APU burns it, 3 gal a minute; yours, any other change, also
    by the aircraft itself. But one within 8 seconds of the battery or
    avionics switched before the set-up is the aircraft's: they load
    once more, the engines off, as any not taken yet. Fuel moved between
    tanks isn't seen.
14. With **Refuel at stops** off, a set-up after a landing in this flight,
    without a move since, loads the payload alone. A change of the fuel
    isn't yours by rule 12 then. **Load** still loads both.

The balance planned:

15. It is the route in its SkyDemon aircraft's envelope, takeoff to
    landing, by SkyDemon's arms and limits, in still air, all tanks used
    alike: red outside, amber where the tanks' order, or flying on, takes it
    there. No envelope, no card; lacking another figure, **Tanks and seats**
    says why.

## Before takeoff

<!-- efb/sender-sends.js checkTaxi, recheckTaxi, taxiText; efb/loads.js
taxiCheck -->

Guide: [Before takeoff](efb.md#before-takeoff).

1. At the route's start, before the aircraft has flown, the app checks
   as **Flight** opens with an engine running, and, notifying only of
   what's new, as it taxies out, over 5 kt, or hovers: once a flight,
   turnaround and move.
2. They differ by over 2 %, the fuel less up to the taxi fuel planned, the
   payload on the stations the plan loads, together; not fuel in assumed
   litres.
3. Loaded after that, or saved again with others, the line goes, as at the
   takeoff, or says what differs, without notifying; not after changes in
   MSFS's settings.
4. Fuel kept by rule 14 of [Fuel and payload](#fuel-and-payload) differs
   only where less than planned leaves under the aircraft's reserve, see
   [The pilot log](#the-pilot-log), at the alternate, else the
   destination, or where more takes the aircraft, less the taxi fuel,
   over the lower of SkyDemon's and the sim's maximum; by rule 2 where
   the burn or the mass isn't known. The balance is still told as planned.
5. With just what is planned aboard, the line tells a balance planned
   outside, by rule 15 of [Fuel and payload](#fuel-and-payload), without
   **Load**.

## Create SkyDemon aircraft

<!-- efb/creator.js; internal/aircraft; routeserver/formopen,
aircraft.go -->

Guide: [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft).

1. It names the file as SkyDemon does, e.g.
   `Test Trainer 172 (D-EXXX).aircraft`, never over a file but as
   `… (D-EXXX) 2.aircraft` and so on, and writes into no linked folder.
   Another tap within 5 seconds makes none.
2. With a SimBrief user set, each tap asks for your latest plan, at most 6
   times an hour, else without equipment. Where its aircraft has the sim's
   ICAO type and registration, dashes aside, its equipment goes in: items
   10a and 10b, PBN codes and Mode S address.
3. Its cruise profile is the [cruise measured](#the-flight-summed-up),
   `MSFS measured`, else the sim's design cruise, `MSFS estimate`.

## The web planner

<!-- webplan; web/page; web/draw -->

Guide: [The planner in the browser](web.md).

What it compares:

1. A choice is left out where a leg would be above the aircraft's ceiling or,
   moved down, less than 1,000 ft above the higher airfield. Altitudes move by
   1,000 ft, a flight planned at a flight level by 2,000 ft.
2. A power the aircraft doesn't have is the one of the same percentage, else
   its usual one. A SimBrief plan gets the one last picked for the aircraft,
   one taken back only if saved for SkyDemon, else the closest to SimBrief's
   airspeed and burn.
3. A later flight of a trip has its own file's fuel, as if refuelled to that,
   and is told where it is short, too heavy or out of its limits **without
   refuelling**. Its runways count the heavier of the two.
4. The way back's flight levels go up by FL10, or down where the aircraft
   doesn't get there or a VFR flight would come above FL100. Altitudes in feet
   stay, but those of a direct line not changed get the level of their
   direction, where the ground was known. It has no SID, STAR or alternate.
5. A route typed or pasted without altitudes is at the lowest VFR cruising
   level of the true track, odd thousands and 500 ft to the east, even ones to
   the west, 1,000 ft above the highest ground or obstacle within 5 NM and
   2,000 ft above the airfields, as far as the ceiling allows: each leg above
   its own highest, the lower airfield and the one it starts or ends at. It
   climbs before a higher leg and descends after it, but not for less than
   20 NM between two higher ones.
6. **Since** tells changes from 2 minutes or 2 L on.

What it counts:

7. The flight goes from the takeoff to 1,000 ft above the destination, by the
   SkyDemon aircraft's rates, speeds, burns and its cruise profile at the
   altitude; without climb figures it has no climb, without a ceiling the
   climb rate at sea level all the way up. With a slope before an altitude the
   change to it begins at the start of that leg, without one it is done by
   then, if the leg before is long enough.
8. The fuel is what is usable of the route's, less the aircraft's taxi fuel;
   without any, the aircraft's usual fuel, else full tanks.
9. The minimum is the sum of the aircraft's taxi and landing fuel, the trip,
   its contingency as a part of the trip alone, the diversion, and the
   aircraft's holding and final reserve at the burn of its first power, the
   most up to the altitudes flown. The diversion goes to 1,000 ft above the
   first alternate, at its altitude in SkyDemon, else the route's as picked,
   in the forecast wind where that has all of it, else in still air. Where the
   wind is too strong for it nothing is said of the reserves. Beside it what is
   left is held against the final reserve of EASA's AMC1 NCO.OP.125(b), 30
   minutes for VFR by day, 45 by IFR, also in part, and where any of the flight
   is at night, each at the burn of the cruise, which is more than that of
   holding.
10. On **Aircraft**, full tanks last through climb, cruise and descent from
    and to sea level, and 100 NM are cruise alone. Beyond the altitudes
    SkyDemon has for a power the nearest counts. An airspeed or a burn in cruise
    within 3 % of a SimBrief plan's is about the same.
11. Sunset and sunrise are good to a minute or two. Night is from the end of
    the evening's civil twilight to the beginning of the morning's. A SimBrief
    plan has the time off blocks: it lands `at least` so long after sunset,
    and up to half an hour of taxiing counts for the night.

The forecast:

12. On the way it is GFS's for the departure, at the nearest half degree, its
    clouds by the humidity, every 700 ft low down and in larger steps higher
    up. At an airfield it is of the finest model that reaches it at that hour:
    ICON-D2, in Central Europe, 2 km and 48 hours; ICON-EU, in Europe, 6.5 km
    and 5 days; IFS, 9 km; GFS, 13 km, else as on the way, as the page says.
    The departures beside each other are yours, the route's own and the whole
    hours around it that it covers, for a trip all of it: 4 to 6 of them, none
    within half an hour of yours, 2 of them earlier. The strip of an airfield's
    hours begins now, but ends at least 6 hours after the one you are there,
    as far as the forecast goes. Each hour is of the finest model that has it:
    the more of the low clouds at its two ends, the rain and the strongest gust
    in it, and fog and thunderstorms by the weather codes 45 and 48, and from 95
    on. They make the ring of a departure where no report tells the weather, fog
    and low cloud only against a minimum, and low cloud from 94 % on.
13. After your first **Add forecast** the page asks by itself: for a flight
    without one, for a route, departure or trip changed to one it isn't for,
    and for one 6 hours old, as you come back or as the page stays in front, but
    not in the 6 hours after the departure. Where none came, not again within
    6 hours, unless there was no connection or the page was left or reloaded.
    METARs and TAFs come with each, and again after 10 and 30 minutes as you go
    on. It begins none while the page is hidden.
14. A METAR counts within 90 minutes of the takeoff or landing. One of another
    airport, and its TAF, count within 15 NM and 500 ft of the airfield's
    elevation. A wind from any side counts as none, and gusts are told from 5
    kt above the wind on. On the way, for an aircraft that is known, the METAR
    counts as it is now, where you pass within 3 hours: that of the airport
    nearest to the route on each 30 NM of it, or a tenth of a longer one,
    within 20 NM of the route and beyond 15 NM of the flight's airfields. Where
    that has none the next one is asked. What a TAF has only for a time isn't
    counted, but told where the runway needs more for it.
15. A ceiling is the lowest broken or overcast layer, or the vertical
    visibility, above the station: where the airfield lies higher, that much
    lower. A report has to name only the clouds below 5,000 ft: a minimum
    above that is compared only where it names a ceiling or a clear sky, not
    with `CAVOK` or a few clouds.
16. The crosswind limit is compared with the forecast, the TAF and the METAR
    that count, and with their gusts; of a wind that varies, e.g. `250V330`,
    with the most across between the two. The other models are never counted.
    Their range, without gusts, is told from 5 kt between the least and the most
    on, a crosswind of theirs over the limit, with gusts, where none that counts
    is, and another runway where they have 5 kt more from ahead on it. None of it
    is told once a METAR counts at the airfield.

The ground:

17. It is Copernicus DEM GLO-90's, in cells of 3 by about 2 NM in Central
    Europe. Each counts by its highest place, rounded up to 100 ft, as soon as
    a part of it is within 5 NM, near an airfield only what is nearer to you
    than that is. A way longer than 12,000 NM has none. Obstacles, those of
    DFS's data set for Germany, count by their tops in the same way, in cells of
    a hundredth of a degree, about 0.6 by 0.4 NM. The least altitude of a leg is
    1,000 ft above the highest of both, rounded up to 100 ft.
18. The words, the hills' colours and the marks of the altitudes go by the
    altitudes of the legs, or how high the flight gets where that is lower. The
    line itself is amber less than 1,000 ft above the ground and red below it,
    without the obstacles, but begins 1,000 ft above the airfields, amber there
    only for what is higher than half of your height above the airfield. More
    than 5 NM of red in the climb or in the descent are said above the drawing,
    unless the altitude itself is too low.

A point to put into a route:

19. It is found by its code first, then by its whole name, then by the start of
    its code, of its name or of a later word in it. In each of these three
    airfields without runways come last, and what the route has before them. Of
    the others found by a start, those that make the way at most 50 NM longer
    than the nearest of them does come first. Among these, and among the rest,
    radio aids not known to be in service come last, and the start of the code
    counts before that of the name, and that before a later word's. Of those
    alike the shorter way is first, that of an airfield found by its name taken
    as 5 NM shorter, as a radio aid beside it may have that name, too. About 50
    airports have their German name, too, e.g. `Köln` or `Prag`, and an umlaut
    may be typed as in `Koeln` or as in `Koln`. The whole name of a radio aid
    not known to be in service counts as the start of it. The code of an
    airfield is as a whole name of its reporting points, and with one of
    theirs, e.g. `E EDFE`, as their code. Many share the code of a reporting
    point, or one of two letters of a radio aid: where such a point makes the
    way over 50 NM longer, its code counts as the start of one.
20. Five are offered, none of which makes the way over 500 NM longer. It goes
    in where the way gets least longer, at the altitude of the leg there. On
    the map one dragged goes to the nearest point up to 24 px from the finger,
    or 12 px from the mouse, but to no airfield without runways, nor to a
    waypoint of instrument flight.

A route typed or pasted:

21. A word is a position, a code, or a whole name, also of up to three words.
    Of those alike airfields without runways come last. Then a reporting point
    for an airfield in the text is before other points, and one for other
    airfields behind them. Then the shorter way counts: from the point before,
    with what it adds from there to the destination, as in rule 19. One that
    adds over 500 NM is none. The two ends are airfields where there are some
    of that code, unless it is over 500 NM from the other end and the word is the
    name of an airfield that isn't. One of that name is before a radio aid, too.
    Between the ends the name of a radio aid within 2 NM of an airfield that has
    it in its name is that airfield's. Of a word being typed, from two
    characters of a code or three of a name on, four at most are suggested that
    the text is read with then: as the first point airfields first, then those
    that add at most 500 NM, then by rule 19, with the way from the point
    before, and what it adds from there. Of those further off only codes are.
    Near is, for the first point, what is near the departure of the last flight
    open, else the last airfield of the files you opened before. Without any come
    first the airfields of the country your clock is set to, then those within 500 NM
    of its middle, then all others, in each of these two airports likely to have
    a METAR before the rest.
22. What looks like an airway, e.g. `Z850`, is none but for a reporting point of
    an airfield in the text. `DCT`, `VFR`, `IFR`, speeds and the runway behind
    an airfield are passed over.
23. An altitude, e.g. `N0110A045` or `TAU/N0110F065`, is that of the legs behind
    it, the first also that of those before. One in metres isn't read.

NOTAMs:

24. They are asked for along the legs, 5 NM to each side, and 5 NM around the
    alternate: for what is left of today, in UTC, or for the whole days of a
    flight on another day, seven at most. A departure that is over counts as
    today's. Signed in, the page asks by itself once you have looked at a flight
    for a second: for each route and day once in 6 hours, but again after no
    connection, or once EasyVFR takes more. It begins none while it is hidden,
    nor for the example.
25. None is left out but the lists of NOTAM numbers. Where EasyVFR says that
    its answer isn't whole, or one can't be read, the page says that some are
    missing.
26. One stands with each of your airfields it names, else **On the way**, or
    with **Airfields you pass** where it is for an aerodrome alone or its Q-code
    begins with `QF` or `QM`, unless an airfield of yours has no code. Apart are
    those for IFR only, unless a part of your route is IFR, and those that begin
    1,000 ft or more above your highest altitude, for a flight level also above
    where it really is, see 54. Neither these nor those you pass have a triangle.
    Of more than eight on the way without one they are sorted by the subject of
    their Q-code: `QR`, `QW`, `QOB` and `QOL`, `QA`, radio and services (`QC`,
    `QG`, `QI`, `QN`, `QS`), airfields (`QF`, `QL`, `QM`), and others.
27. The triangle goes by the NOTAM's Q-code: at your airfields `QFALC`, `QFAAU`,
    `QFALV`, `QFALN`, `QFAAH` and `QFAAP`, `QMRLC` and `QMRAU`, `QFULC` and
    `QFUAU`; anywhere `QRRCA` and `QRDCA`, and all of `QRP` and `QRT` but those
    that end or cancel one. So a runway closed has it also where it is only one
    of two. **May be closed** goes by the text, e.g. `AD CLSD`, of any NOTAM of
    your airfield, or `CLSD` alone in one of its hours or of who may use it. What
    is or may be closed as you are there is also told at the top of the flight
    and at the runway, but not a runway closed by a NOTAM that names only others
    there than the one you take, nor `QFALV` for a flight by IFR.
28. An open ring stands for the triangle where it holds neither as you take off
    or land there, nor, on the way, in between, an hour sooner or later. Its
    schedule counts where that is but the same times each day, e.g.
    `2200-0345`. With any other, at the alternate, for a flight that is over or
    of a time nobody knows, and with today's NOTAMs for another day, it keeps
    the triangle.
29. An area is drawn of those EasyVFR has one for as a graphical NOTAM or one of
    an airspace, and of the Q-codes `QR` and `QW`, but for those that end or
    cancel one, and those for IFR only as in 26. Where EasyVFR has but the
    circle of the Q-line, it is dashed, and none at all with a radius over 30
    NM. The map has none that is apart, see 26.
30. In the drawing an area goes from limit to limit as an airspace does, or from
    the ground, or without an end, where that limit isn't given. It is amber
    where the flight is in it and the NOTAM has the triangle, not the ring.
    Without that only the large profile has it. Holes in an area count as part
    of it there.

The airspace:

31. It is openAIP's, below FL195: prohibited, restricted and danger areas,
    classes A to D, control zones, RMZ, TMZ and areas reserved at times. Class
    E to G, sectors, gliders' or parachutists' own areas and limits to flying
    over nature reserves are left out. One only by NOTAM is in it, and says
    so, and the outline of one reserved at times is dashed.
32. A limit above the ground is above the highest place of the cell below the
    way, see 17, and one as a flight level is that altitude at 1013 hPa, or as
    54 has it, also for a flight at altitudes. At a limit the flight isn't in
    it, and less than 100 m of the way don't count.
33. There is a letter for what the flight is in on its way, climb and descent
    included, but for what reaches down to the ground around its own
    airfields. A flight by IFR gets none.
34. A place has data where openAIP has any airspace within a degree of it. A
    way longer than 12,000 NM has none.

The legs, alternates nearby, links, the rain and the backup:

35. A station of the flight information service is that of openAIP's sector the
    leg is in, at its altitude above the sea. One of less than 3 NM of the
    flight is left out. `No FIS known` stands where the flight leaves those
    openAIP has for at least 10 NM.
36. An alternate nearby is none of the military airfields, as far as their names
    tell, nor of the private airstrips in the United States, and for a flight by
    IFR a larger airport. Its runway counts as dry, without a wind and as on a
    hot day. Without figures for the aircraft the page says how long the runway
    is, at least as long as the shorter one of the departure and the
    destination. An amber triangle is for too little fuel, or less runway than
    advised. Its weather is that of one station, the nearest with reports that
    counts there by rule 14, as you would get there straight from the
    destination, up to 30 hours ahead. It counts in no figure.
37. A link holds the flight's files with their waypoints' names, and the
    aircraft where that is open or kept, without its checklists, and no forecast.
    One from the tray has the checklists, unless they make it too long.
    Of a trip too long for one link, over 8,192 characters, only the flight
    shown is sent, and the page says so.
38. **Rain** is there from 2 hours before the flight leaves until half an
    hour after it would land, where some of its way is between 46° and 55.9° north and 3.6° and 16.5°
    east. It has the newest radar, 6 to 11 minutes old, those of the hour before
    and the DWD's forecast for 2 hours, 5 minutes apart. What the radars don't
    see is grey.
39. A link of the route alone has each point by the code or the name that any
    other page reads as the same one, else by its position, and the altitudes as
    a flight plan has them, e.g. `#route=EDKB/N0110A045_TAU/N0110A065_EDFE`.
40. A backup is a zip of the aircraft kept, as `.aircraft` files, and of
    `figures.json` with what you entered. Restored, each aircraft, airfield and
    kind of fuel of it takes the place of the same one here, the power you picked
    last does not.

The GAFOR, which is calculated, not the official one:

41. It is made of the newest run of the DWD's model ICON-D2, every 3 hours, whose
    cells are some 2 km wide, in periods of 2 hours that begin at even hours UTC.
    Of a period count its start, its middle and its end.
    It has a switch where some of the flight's way is between 45.7° and 55.2°
    north and 5.5° and 17.3° east, and is on by itself, until it is switched off,
    for a flight that isn't all IFR, leaves within 42 hours and would land no more
    than half an hour ago. For another it can be switched on, for that map alone.
42. The ceiling is the lowest height where clouds cover more than half of the
    sky, above the reference altitude of the area or route, rounded down to
    100 ft. The model has no visibility: it is worked out from the humidity, the
    fog, the rain and the snow near the ground, as far as 10 km.
43. Of an area count the ceiling and the visibility that three quarters of its
    cells reach, each by itself. Of a route count those that half of the cells
    within 2.2 NM reach, where it is worst along the way. Ground above the
    reference altitude is left out, as its summits are in clouds more often.
44. The classes are those of each country, as the legend has them. Of the
    weather the worst counts that a tenth of the cells have: isolated is less
    than half, occasional up to three quarters, widespread more.
45. Against the DWD's own GAFOR of one day in January, 204 periods of areas,
    two thirds had the same class, and 95 % one no further than the next.

Which areas are active:

46. With EasyVFR Live the page asks along with the NOTAMs, see 24, for the
    prohibited, restricted, danger and reserved areas (TRA and TSA) below FL195
    that the legs go through, not for those around the alternate: from the start
    of the day, or an hour before that of a later one, until 12 hours after its
    end.
47. One is active where a time EasyVFR has for it is at most an hour from when
    the flight is there, at the levels of that time where it has its own. It is
    not where EasyVFR says so, where it has other times alone, or where a NOTAM
    takes it back for all of that. Else it may be: without an exact answer, past
    a NOTAM's estimated end, or outside the time asked for. Where nobody knows
    when the flight is there, all times asked for count.
48. The list has none that begins 1,000 ft or more above your highest altitude.
    The triangle and the ring are for those you are in at yours.
49. In the drawing an area of openAIP's is the same as one of EasyVFR's where
    both begin and end within 0.5 NM of each other on the way, with limits
    within 100 ft. Several alike aren't active only where none is. A prohibited
    area keeps its mark. An active danger or reserved area is amber. An active one
    that openAIP doesn't have there is drawn, too, where the flight is in it. For IFR none stands out, and routes compared
    with each other are marked without it, as only the one picked is asked for.

What there is to know of an airfield:

50. Its hours are DFS's, for Germany. Of several that are of one time the
    shortest counts, as that of a part of a day beside one of all of it. They are
    those of the day in UTC on which the flight is there, without a forecast by
    the route's own time. Summer time is Europe's, sunset and sunrise are the
    airfield's, and holidays are those of all of Germany: a state's own count as
    any other day.
51. Outside of them is an amber triangle where the airfield opens at some time of
    that season without asking, or where it is closed. None is told as closed
    whose notes speak of PPR at other times. One that always wants to be asked
    has an open ring. Hours that DFS has only in words are `Hours in the AIP`.
52. Without DFS's hours PPR is openAIP's, as are fuel, circuits, parachutes and
    winches. Avgas will do for an aircraft that burns mogas, but not the other way
    round, and Jet A or A-1 for a diesel. Of circuits only those on the right are
    told, as that on the left is the usual one, and openAIP has neither for most of
    Europe. Runway lights are those of OurAirports and openAIP, which lack some.
53. Less runway than OurAirports has counts where at least 10 m less is declared,
    the takeoff run or the landing distance available: by DFS, and where it has
    nothing by openAIP, for a runway of about the same length. A runway of your own
    counts as you typed it in. In Germany a runway has DFS's number, where that
    is at most one off OurAirports', by the nearest length and grass only for
    grass, and an airfield without a runway of OurAirports' has DFS's.

Heights, weather and mountains, with a forecast:

54. A flight level is higher or lower than it says by what the standard
    atmosphere has between 1013 hPa and the lowest QNH along the flight, in
    whole hPa, some 28 ft for each, rounded to 50 ft. It is one for all of the
    flight. So the ground, the airspace and the drawing have it, and likewise
    the limits of airspace and NOTAMs that are flight levels. Time, fuel and
    wind are those of the level itself.
55. A flight is in clouds where a pressure level near its altitude has clouds
    over half of the sky, as the grey bands. They are icy from 0 °C to 10,000 ft
    above that height. Clouds alone have no sign for a flight by IFR.
56. Showers are those of the model's weather codes 80 to 82, 85 and 86, at any
    altitude. They count as thunderstorms with a CAPE of 1,000 J/kg or more, as
    do the codes from 95 on. An altitude has the sign of the worst:
    thunderstorms, ice, showers, clouds. At the line stretches less than 56 px
    apart share one.
57. Names of mountains and passes are GeoNames', from 200 m up. A mountain is
    named up to 8 NM from the way, as the ground of 17 is of cells of 3 NM,
    where it is within 300 ft of the highest ground there: the highest of each 2
    NM. A pass is up to 1 NM from the way, of each 2 NM the one of most names.

Where to fly to by the weather:

58. An airfield is asked about where the aircraft gets there in 60 to 115 % of
    the time in still air, and where a paved runway is as long as advised to
    land on and to take off from, dry, without a wind and on a hot day. Without
    figures for the aircraft it is as long as the longest of the departure, or
    2,000 m. Left out are closed and military airfields, as 36 has them, and
    those in Belarus, Russia and Ukraine, unless you leave from there.
59. Of these up to 39 are asked about, each as far as possible from the others.
    With the forecast wind a flight may take no longer than you say, each way,
    and the longer of the two at least two thirds of it.
    Takeoff is today or on the three days after, by UTC, the flight back up to 7
    days from now. Later than those days its forecast counts as well, but is
    marked as uncertain.
60. What counts at the airfield is the weather as you land, and as you leave
    again, of all models that have it there, at home the weather as you land
    there, and on the way the wind and the sky of GFS alone. Each has points
    against it, the fewest come first: 100 for a thunderstorm or freezing rain,
    80 for fog, 60 for a crosswind over your limit, a runway too short or an
    airfield closed then, 50 for snow, up to 40 each for low clouds and rain, 40
    for less fuel left than your reserves or the final reserve of 9, 30 in the
    dark, 25 for a tight runway, 5 for PPR, 5 where you have to refuel there for
    the way back, and some for each knot across over 8 and of gusts over 20. On
    the way it is 60 for a thunderstorm, up to 30 for low clouds, 10 for fog, and
    30 where the ground takes the flight above 10,000 ft. A flight that takes less
    than the time you have gets up to 30. A runway counts as wet in rain of 0.1 mm
    an hour and more, while the flight's page counts it dry until you pick wet.
    One within 25 NM of a better one gets 25, once, and one with a runway of 3,000
    m or more 20, as large airports seldom want small aircraft.
61. Its marks have a ring where a model alone says so, a red dot for a runway too
    short, and an amber triangle for a crosswind over your limit, a tight runway,
    too little fuel, refuelling there, or an airfield that is closed then. What
    is so at home after every flight is said once, above them all. METARs, TAFs
    and your minima count once you open one.
62. What was found stays, in the aircraft it was looked for in, until 30 minutes
    past the time you leave, or until its weather is 6 hours old.

## When the cockpit is set up

<!-- shared/cockpit.js, power.js, set-again.js, setup-routes.js;
efb/sender-sends.js, sender-routes.js; route-plugin/plugin-offers.js -->

Guide: [When it sets up](cockpit-setup.md#when-it-sets-up).

Who sets up, and when:

1. Only what loads or sends the route sets up the cockpit for it: a route
   plugin, else the EFB app, also one the plugin failed to load for good.
2. It sets up once a flight, at the route's start before the aircraft
   has flown, not taxiing (faster than 5 kt), with the switch on; else it
   waits, also after **LOAD** or **Send to avionics** in the air or
   elsewhere.
3. It waits, but for the fuel and payload, for the avionics' power to
   last 5 seconds, as booting radios may restore their frequencies,
   unless on as the flight started. They have power once their bus has
   10 V, or their circuit is on, or, where neither had power yet in the
   flight, the main bus has 10 V with the avionics master on.
4. A waiting route waits on while SkyDemonConnect doesn't answer, still
   reads the routes or can't. It is forgotten once another is newest, none
   is saved, SkyDemon routes are off or the flight is left; newest again in
   that flight, it waits again, unless another was set up meanwhile; after
   another, a route plugin loads it anew instead. Once one loads the routes,
   the EFB app forgets it.
5. A route loaded or sent before MSFS found all its points is loaded or
   sent again once it has, at its start, unless its flight plan was
   changed, and sets up with its VORs and NDBs, without those never found.

What stays yours:

6. Each is set over what the aircraft held, also by you or the booting
   avionics; but see [The transponder](#the-transponder) and rule 12 of
   [Fuel and payload](#fuel-and-payload).
7. After it nothing is set again in the flight, also with the route loaded
   or sent again or one from elsewhere, but by rules 8 to 25, the
   [arrival presets](#arrival-presets), [the next call](#the-next-call) and
   for [the heading bug](#the-heading-bug).
8. After a move, where a set-up ran over 5 NM away, the new place sets up
   once, as at a start, also for a route that starts where the flight began
   or one saved in flight, not sent yet. Where none ran, one waiting waits
   on.

Read back and read again:

9. Each value is read back 2 seconds after it was set, the autopilot's
   altitude after its last [step](#the-autopilots-altitude), the fuel and
   payload after they went in.
10. Unchanged then, it isn't taken; rounded to the aircraft's steps, taken
    so; at another value, changed meanwhile.
11. 10 seconds after the last read back, each is read again; one not as set
    is set again, once, where rules 2 and 3 still let it, but not over a code
    [The transponder](#the-transponder) leaves or a
    [frequency tapped](#the-pilot-log), and read again 10 seconds later.
12. About 60 seconds after the read back, each radio's frequency is read
    again: one back at the aircraft's own, also where you put it back, is
    set again as in rule 11; one you tuned or flipped since stays. The
    altitude a G3000 or G3X Touch put to 0 as its power came back is set
    again.

Changed at the start:

13. The route saved again, or another from the same start, before the
    aircraft has flown, sets again what it changed, also COM1 between VFR
    and IFR and the COM frequencies where MSFS's airport data changed; not
    the QNH; the fuel and payload by rule 9 of
    [Fuel and payload](#fuel-and-payload).
14. Each goes in only where the aircraft still holds the set-up's, or, not
    set, what it held at the last read back; else it stays, and its line
    says why. What the starting avionics changed isn't yours.
15. It waits as the set-up does, until the aircraft has flown, and reads
    back and again after 10 seconds, not 60.

Anew with a tap, in the EFB app:

16. **Set up the cockpit now**, and **Send to avionics** or **Send
    again** once the avionics have the route, set it all up anew, see
    [Anew with a tap](cockpit-setup.md#anew-with-a-tap).
17. Until it sets, what was set up stays, and for good should the
    aircraft taxi, leave the start or fly, the switch go off or another
    route come (rule 13). A route from there takes a waiting airport's
    place. A tap in flight, or away from the start after a set-up, only
    sends the route.

A turnaround:

18. Each landing starts the set-up over below 30 kt. In the
    [turnaround](#words-used-on-this-page) the newest route at its start
    sets up as at a flight's, once, also one saved in flight.
19. Then, and after a move, the route plugins set it up by their load
    where the flight plan is still that, else load it or ask as at a
    flight's start, but ask again about one answered with **KEEP**; the
    EFB app sets up one it sent, else sends it, unless given up by the
    plugin.
20. A route that comes as the aircraft taxies in, or stands with an
    engine running, waits for the turnaround, or, should it fly first, the
    next one at its start. A tap sets it up at once; the turnaround still
    loads or sends it, once, and its fuel and payload.
21. A route never sets up by itself where it starts within 1 NM of where
    the aircraft first took off since the flight began, its last
    turnaround or a hot turnaround's takeoff, e.g. a circuit, nor the
    route the avionics took last within 5 NM; only with a tap. Not so the
    next route of a plan with several landings where the avionics took the
    one flown.
22. What fuel and payload you changed starts anew at the landing: a refuel
    there is yours.

Without a route:

23. Where no route counts, or the avionics left it out after a landing,
    e.g. with **KEEP**, MSFS's nearest airport within 5 NM, one with a
    runway first, sets up as a VFR route's departure, the altimeter and
    COM radios alone, by rules 2, 3 and 6 to 12: at a flight's start,
    after a move and, by rule 25, once a turnaround. A route plugin does
    it, else the EFB app; never with SkyDemon routes off.
24. A route that counts later, e.g. with a tap or saved at the stand, sets
    up at its start; what you changed of the airport's stays, as by rule 14,
    but not what rules 11 and 12 set again. With **LOAD** or a tap
    elsewhere, the airport still sets up first.
25. In a turnaround the airport sets up only with: a tap; a route loaded
    or sent there; one rule 21 leaves alone, saved or picked since the
    landing, or new since the takeoff, not taken by the avionics and
    ending elsewhere; or the avionics' power, by rule 3, after they were
    off there, also from before: their bus below 1 V and their circuit off,
    but not while cranking: the main bus at 1 to 10 V, their master on.

## What the cockpit set-up sets

<!-- shared/setup-steps.js; efb/pages.js setupCells;
route-plugin/message.js -->

Guide: [What it sets](cockpit-setup.md#what-it-sets).

1. The MFD's line names the transponder, also one not taken, only where all
   else fits in full, shortens its parts to fit 75 characters, then leaves
   the last out as `…`, but names what else wasn't taken.
2. What the EFB app set up shows until another route comes or the flight
   ends; a route plugin's, after the avionics' name and when first had,
   until the flight ends or its next.

## The fuel totalizer

<!-- shared/cockpit.js CockpitSetup.setTotalizer; route-plugin/avionics.js,
fuel-watch.js -->

1. A route plugin's set-up sets the fuel totalizer once the fuel was loaded
   and taken, or in the tanks already: fuel remaining to that on board, used
   to 0.
2. The G1000's counts all the tanks hold, the others' the usable fuel. The
   G3000's fuel on board for its weights goes with it, at 6.7 lb a gallon.
3. The route plugin sets it so by itself on the ground with every engine
   off, a few seconds after the fuel on board changed by over 0.2 gal, but
   not as slowly as an APU burns it; and once where it starts at none, also
   in the air, as the G3000's, after each power-on, and G3X Touch's do.
4. Else never in the air or with an engine running: a flight restarted so
   keeps the last one's figures.

## COM radios

<!-- shared/setup-steps.js, frequencies.js; shared/cockpit.js
airportAgain -->

The frequencies are MSFS's of the airport at the route's first point, the
first of a kind. COM1's active goes to the first of these, of rules 4 to 7
only one:

1. its Delivery;
2. its Apron, as at EDDM: a Ground MSFS's data names `APRON`, but not
   `GROUND/APRON`, the Ground;
3. its Ground;
4. its Tower;
5. its CTAF, else Unicom, the first that isn't a FIS;
6. its Radio (rule 11);
7. its Multicom, else its first CTAF or Unicom, e.g. a UK AFIS.

Of a VFR route, or none, at a field with neither Tower nor Ground,
Delivery comes last, also after rule 8's.

COM1's standby:

8. The next of these on another frequency; after them, with one of rules 4
   to 7, whom you call outside the zone: VFR, FIS, Approach, Departure
   radar, Center; IFR or mixed, Departure radar, Approach, Center, FIS;
   then CTAF, Unicom and Multicom.
9. Without one on another frequency, the FIS is
   [openAIP's](#openaips-fis-of-an-airport), with a key.

What counts as a FIS, and as the field's Radio:

10. A FIS is a frequency named with `INFORMATION`, but no ATIS, AWOS or
    ASOS, or an FSS not named `RADIO`; not the field's Radio, nor, without a
    Tower, an FSS named after the field, unless as an FIR's. Behind one on
    COM1's active, the next goes on standby.
11. The field's Radio, e.g. a German field's "Radio" or "Info", is an FSS
    named after the field, at one without a Tower and without a CTAF or
    Unicom but a FIS of another name. A US field, by MSFS's region K, P, TJ
    or TI, has none: its FSS is Flight Service.
12. An FSS is named after the field where each word but its kind, e.g.
    `INFO`, is in the airport's name or city; one named as an FIR's by the
    airport's name alone, and where that has several words by one after its
    first.

COM2 and more:

13. COM2 goes by the departure's ATIS, told apart by name: of two or more,
    the departure ATIS, else the first not named an arrival's, else the
    arrival ATIS, on standby one on another frequency, the arrival ATIS
    first; of one, else an AWOS, else an ASOS, it, on standby guard, 121.500;
    without these or an airport, guard, and the standby stays.
14. The summary names the actives by kind: `COM TWR/GUARD`.
15. Each radio's receive is turned on, never off; the mic stays.
16. Values tuning the same are one frequency.
17. A start's airport missed is looked for by its code, then within 1 NM,
    else only guard.

## NAV, ADF, heading and course

<!-- shared/setup-steps.js navaidSteps, courseSteps; shared/courses.js,
frequencies.js -->

1. NAV1 and NAV2 leapfrog the route's first three VORs, NAV1's flip-flop
   tuning the next past the first; the MFD shows the actives' idents. A side
   without one stays.
2. Without a tunable VOR, the line says why of two of the route's radio
   aids, numbered from the departure.
3. The heading bug goes to the first leg's magnetic course, by MSFS's
   variation; lined up, it and NAV1's course go as in
   [The heading bug](#the-heading-bug).
4. Each NAV radio's course goes to that of the route's leg to its active's
   VOR, by the station's declination, else MSFS's variation; without a VOR,
   the first leg's. One not the bug's is on the EFB app alone.
5. A first leg without length sets neither bug nor course.
6. ADF standby: the route's first NDB.

## The altimeter

<!-- shared/setup-steps.js qnhSteps; shared/constants.js
INHG_PREFIXES, INHG_AREAS -->

1. It goes to QNH, MSFS's sea-level pressure there, rounded down, from 900
   to 1100 hPa.
2. In inHg, to 0.01, at a field of the USA and its territories, the
   Marshall Islands, Micronesia, Palau, Canada, Mexico, Japan, Belize and
   the Bahamas, by its ICAO code, else MSFS's region, else its place; else
   in whole hPa. An altimeter in the other unit shows its nearest.
3. It goes in by MSFS's B key, which takes it off STD where the aircraft
   does, then exactly. One left on STD isn't taken,
   `(the altimeter is on STD)`, but where the QNH reads as 1013 hPa or
   29.92 inHg; the G3000 keeps it as its first PFD's preselected setting.
4. It is read back from the first altimeter. Others get the exact value,
   the COWS DA40's standby from 28 to 31.5 inHg.

## The autopilot's altitude

<!-- shared/setup-steps.js altitudeSteps; shared/cockpit.js
CockpitSetup.altInitialized; shared/constants.js AP_ALT_EVENT -->

1. The preselector goes to the route's altitude, to 100 ft, a flight level
   as its feet: VFR the first leg's altitude, else the route's; IFR,
   also SkyDemon's IFR+VFR, its filed level, else as VFR.
2. Not without a route's altitude or an autopilot, or with altitude hold
   engaged.
3. The G3X Touch's autopilot, and the G1000 NXi's in most aircraft, take
   MSFS's event as a step, and get it again until they hold it; two in a
   row that didn't move it, it isn't taken.
4. A G1000 NXi's, G3000's or G3X Touch's altitude select not initialised
   yet shows none on the PFD and arms no capture. Still so once set, it isn't
   taken, `(no altitude selected on the avionics)`.

## The transponder

<!-- shared/setup-steps.js transponderSteps; shared/constants.js
VFR_CODES, FREE_CODES -->

1. A VFR route's code is by the departure's ICAO code, else MSFS's region:
   1200 for C and the FAA's K, PA, PF, PO, PP, PH, PG, TJ and TI, 7000 for E,
   L, GC and GE; elsewhere none. Its mode stays.
2. Only over 1200, 7000, 2000, 2200 or 0000: any other, maybe ATC's, stays,
   also one dialled within the next 10 seconds.
3. Once a flight, before its first landing, and anew after a
   [move](#words-used-on-this-page), not as the route changes, in a
   turnaround or with a later tap.

## The heading bug

<!-- shared/heading-bug.js, runways.js; route-plugin/approach.js finalOf;
efb/course.js -->

Guide: [The heading bug](cockpit-setup.md#the-heading-bug).

1. Switched on, 5 seconds into avionics power, it goes, once each, to the
   lined-up runway's magnetic heading and, by a route plugin alone, to the
   loaded approach's final course, a back course's as flown.
2. Lined up: within 10° of a runway, on its width, or within 60 m where MSFS
   has you on one, standing 3 seconds or from 30 kt; after a landing once
   off it. Whichever sets up the cockpit does it, also with that off.
3. On final: 5 seconds within 15° and 0.5 NM of its course, from 5 NM before
   the final approach fix, below 5,000 ft above ground, not climbing.
   Broken off, 1 NM or 90° off, the next counts anew.
4. Only once HDG mode, also the flight director's, is off; at takeoff not
   over one turned on the ground.
5. Read back as a preset, once.
6. Without a route plugin NAV1's course goes too, and from 400 ft above
   ground, the CDI on GPS, once to each GPS leg's desired track, also in HDG
   mode or on a VOR.
7. That track counts 8 seconds steady within 5° of the course between its
   points; else that course, 5 seconds flown; else, not in holds, the
   track, 20 seconds steady and flown. Arcs have none.
8. A course you turned stays for the leg, two in a row on GPS for the
   flight; any in OBS mode, in flight with a localizer received or tuned
   since takeoff, and lined up with the CDI on NAV1, receiving or on a VOR
   of the route or tapped. So does the runway's, until the GPS's leg changes,
   where that held at the takeoff leads back to within 3 NM of it.
9. CDI 3 seconds off GPS in flight, a course so set goes once to the set-up
   route's leg to NAV1's VOR, or the [next one's](#the-next-call); not past
   it, nor where the GPS's leads to or from it over 5° off. Back on GPS, the
   leg's.

## Arrival presets

<!-- shared/cockpit.js CockpitSetup.arrive; shared/arrival.js -->

Guide: [Arrival presets](cockpit-setup.md#arrival-presets).

1. They come in flight, with the switch on, within 30 NM of the route's
   last point, an aerodrome MSFS knows, and nearer it than the departure;
   not of a route that ends within 1 NM of its start.
2. Once a destination in a flight, anew after a turnaround or hot
   turnaround, also one reached before; a route saved again in flight with
   another presets that.
3. The one that sets up the cockpit presets them, for the route
   SkyDemonConnect serves, also where the avionics kept their own, e.g.
   after **KEEP**, but one you picked, or that starts at the end of the one
   flown, only once loaded or sent, until then the one before.
4. COM1's standby goes to the first of Approach, Tower, rules 5 to 7 of [COM
   radios](#com-radios), MSFS's FIS and openAIP's; of a VFR route to a field
   with neither Tower nor Ground, rules 5 to 7 go first. COM2's goes to the
   ATIS named an arrival's, else one named neither, else a departure's, else
   AWOS, else ASOS.
5. One on either radio isn't preset. A standby holding the other
   of the two stays: its own goes on the other radio's.
6. MSFS's METAR's QNH is told, in the field's unit, never set.
7. A preset unchanged 2 seconds later isn't taken, nor set again.

## The next call

<!-- shared/next-call.js, next-vor.js, standby.js -->

Guides: [The next call](cockpit-setup.md#the-next-call),
[next VOR](cockpit-setup.md#the-next-vor).

1. With its switch on, 10 seconds after you or an ATC program changed
   COM1's active to one of the field's, the next call's goes on standby, up
   to a minute later without an answer; not if flipped back. Whichever sets
   up the cockpit does it, also with that off.
2. Until 5 NM from the route's start: Delivery, Apron, Ground, one of
   rules 4 to 7 of [COM radios](#com-radios), then rules 8 and 9's outside
   the zone; without a route, the airport set up alone, as VFR.
3. From where the [arrival presets](#arrival-presets) come to the
   turnaround: the destination's Approach, Tower, Ground, Apron; without a
   Tower, Approach and its own station.
4. Within 30 NM of the alternate, its, unless the active is the
   destination's: once within 5 NM of the destination, the nearer's first;
   before, nearer it than both ends, or, being the start, 5 NM back
   towards it.
5. A route back to its start follows rule 3 once 5 NM away, else ends
   at the Tower.
6. One lacking or on the same frequency is skipped; one on a COM radio
   isn't set.
7. A standby tuned or tapped stays, also flipped to and back, or found on
   a reload in flight; not one as at power-on, the former active or its own.
8. Each goes in once a flight and field, is read back as a preset, and
   ends the set-up's reads again there.
9. In flight the next VOR goes on NAV1's standby likewise, once next for
   10 seconds: along the avionics' flight plan, else the pilot log; with
   NAV1 flipped to one, that after it.
10. None with an approach loaded, or NAV1 on a localizer you tuned or receive,
    nor one a NAV radio has; it waits while a localizer or rule 7 holds the
    standby.

## SimBrief's import

<!-- simbrief; simbriefimport/import.go, auto.go, text.go, ask.go -->

Guide: [Importing from SimBrief](simbrief.md#importing-from-simbrief).
The EFB app imports 6 times an hour at most.

- Points: the navlog's between departure and destination, without the tops
  of climb and descent. An IFR plan leaves out the SID's but its last and
  the STAR's, where the navlog names them; a VFR plan keeps all
- Level: the cruise altitude, in feet where the ICAO route says so, e.g.
  `N0100A045`, else a flight level above the departure's transition
  altitude, and from FL180; changes by rule 14
- Rules: IFR as SkyDemon's IFR+VFR, which keeps its VFR charts; the forms
  and MSFS's plans take that as IFR
- Departure time: the off-block time, `sched_out`, else the takeoff time, in
  UTC

1. The aircraft is the one in SkyDemon's `Aircraft` folder with
   SimBrief's registration, whatever its dashes; of several, that of the
   plan's ICAO type, else the only one of its model; then those within
   3 % of your saved SimBrief airframe's maximum takeoff weight, if the
   others' are 3 % further off; then your newest route's, of your 50
   newest, else the first by name; of none, e.g. SimBrief's own
   airframes, the only one of the plan's type. The text says where it
   may not be yours, or is 5 % off that weight or, not below its
   profile's levels, 20 % off that airframe's cruise airspeed.
2. One model has the same three digits or more, e.g. T182 and C182, or
   one maker and two or more of one within the other's, e.g.
   `Beechcraft Bonanza G36` and BE36; a name's avionics or engine power
   make none.
3. The cruise profile is the newest route's with the aircraft, of your
   50 newest; else, of those within 6 % of SimBrief's airspeed at the
   route's level, the closest to its burn, else airspeed; else the first.
4. The block fuel, `plan_ramp`, goes in by the fuel's usual density,
   e.g. 0.84 kg/L for diesel, or by weight, plus the aircraft's unusable
   fuel, as SimBrief plans usable fuel: main tanks, then centre, aux, tip,
   external, others, each to capacity; more is left out.
5. Passengers, `pax_count` of `pax_weight`, sit front first, those beyond
   the seats on the last. Where SimBrief's empty weight, `oew`, is 50 kg or
   more above SkyDemon's, it holds the crew, and they sit besides the
   pilot; else the first is the pilot. Without any the pilot keeps
   SkyDemon's weight.
6. Bags and freight, `cargo`, fill the baggage points in turn, up to any
   limit. Other loading points, and fuel or payload not in kg or lb, keep
   SkyDemon's defaults. The text says where the takeoff weight, by rule 8
   of [Fuel and payload](#fuel-and-payload), is then over 5 kg above the
   aircraft's maximum, its unusable fuel, which its empty weight may hold,
   and what SimBrief's `taxi` fuel is above SkyDemon's.
7. SimBrief's first alternate is the route's, at its cruise altitude there,
   else the route's; the block fuel has its fuel. The EFB app's page **Plan**
   has the SID and STAR, their ends and `plan_rwy`, on the file's first IFR
   route with the plan's ends, within 1 NM, and below each the avionics', once
   loaded.
8. A warning comes first, the plan still saved, where SimBrief made it
   over 12 hours ago, unless planned ahead: at most 36 ago, off blocks at
   most 36 ahead or 2 past; or where the aircraft stands in MSFS over 5 NM
   from the departure.
9. Where you changed `SimBrief.flightplan`, the same plan again, by SimBrief's
   ID and time, makes it ask: the EFB app's card keeps yours after about 2
   minutes. A newer plan replaces it, once yours is kept as
   `SimBrief (your changes).flightplan`, numbered beside earlier ones: of 5
   such copies you didn't save since, the oldest makes room. Where none can be
   written, nothing is saved. The copy is no newest route until you save it. A
   route the file held before the plan is told once SkyDemon saves it over the
   plan. Importing again replaces it unasked where a copy is kept.
10. Imports log SimBrief's values, `simbrief: plan … as read: …`, never your
    user.
11. With **Import new SimBrief plans** on, SkyDemonConnect asks for the
    latest plan every minute while MSFS runs, not in flight
    nor from 30 kt on the ground, every 5 minutes without; from 30
    seconds after it or MSFS started or you landed; never twice
    within a minute, also over a restart. Your import goes first.
12. After a failure it waits a minute, each further one twice as long, at
    most an hour, or 5 minutes for a plan that can't be saved; an hour
    after a refusal, a 401, 403, 429, unknown user or other error, also of
    your import, or its `Retry-After`, a day at most.
13. It imports a plan made after the latest seen, unless too old by rule
    8, you saved a route in SkyDemon since, or it has the ends of a
    route **Plan in SimBrief** opened in the 12 hours before, an end
    without an ICAO code being any, until you import one. One left out
    counts as seen; one from over 5 NM from the aircraft in MSFS waits.
14. Changes of altitude are the ICAO route's, e.g. `NVO/N0135F070`, and
    `stepclimb_string`'s, which must agree; where not both have any, the
    navlog must fit. Each begins at its point; one on the SID at its
    last fix, none on the STAR. If any can't be read or placed, all are
    left out; the text says so.

## SimBrief's files

<!-- simbriefimport/config.go, airframes.go, auto.go, notefile.go;
simbrief/record.go -->

In `%LOCALAPPDATA%\SkyDemonConnect` unless said:

- `simbrief-user.txt`: your SimBrief username or pilot ID
  ([Settings](reference.md#settings)); changes apply at once
- `SimBrief.flightplan`, in SkyDemon's Routes folder: the last plan, its
  routes named by their ends, e.g. `EDDK-EDLN`
- `SimBrief (your changes).flightplan`, numbered, there: your changed route
- `simbrief-written.json`: the last 20 files written, with a checksum: one
  unchanged isn't your route; a plan's SID, STAR and payload, and what
  it replaced
- `simbrief-airframes.json`: your SimBrief airframes, 20 at most, your
  latest plan's units, and a hash of your SimBrief user
- `simbrief-seen.json`: when the latest plan seen was made and SimBrief
  asked last, the last 20 routes Plan in SimBrief opened, and the hash

## Plan in SimBrief

<!-- forms/simbrief.go; simbrief/passengers.go Aboard;
simbriefimport/airframes.go -->

Guide: [Planning in SimBrief](simbrief.md#planning-in-simbrief). From
SkyDemon's route, what it doesn't have left out:

- `orig`, `dest`, `altn`: as on [VATSIM's form](#vatsims-form), not ZZZZ
- `type`, `reg`: rules 1 and 2
- `callsign`: the registration without dashes, 7 characters at most
- `pax`: everyone aboard, the pilot too, rule 4
- `minfob`: the usable fuel's weight; SimBrief adds up to it
- `cargo`: what the baggage points hold
- `units`: as your latest SimBrief plan, else `LBS` for fuel in pounds or an
  N registration, else `KGS`; weights in thousands
- `fl`, `flightrules`: VATSIM's form's level in feet; VFR or IFR
- `date`, `deph`, `depm`: off-block time, as on VATSIM's form
- `route`: VATSIM's form's route, positions to the second or `VP205`

1. Your newest SimBrief airframe of SkyDemon's registration and model
   goes by its Internal ID as `type`, without `reg`; SimBrief's own by
   type with `reg`; else SkyDemon's of both.
2. `reg` goes in capitals with dashes, at most 7 letters and digits, not
   where another model's airframe has it.
3. A link too long leaves out the changes of altitude, then fuel and
   baggage, then the alternate; beyond about 90 points no page opens.
4. Where the airframe's empty weight, as imported, holds the crew, the
   pilot isn't counted; alone they get one passenger. SimBrief likely adds
   its airframe's bags: set 0.
5. The route has its changes of altitude, e.g. `NVO/F070`, all to flight
   levels at points it names, where the first leg is at `fl`, else
   none.

## VATSIM's form

<!-- forms/vatsim.go; webplan/eet.go, flightplan.go; routeserver/formopen -->

Guide: [Filing on VATSIM](flight-plans.md#filing-on-vatsim).

From SkyDemon's route and aircraft:

- Callsign: the registration without dashes, e.g. DEXXX, also as REG/
- Aircraft: the type, ZZZZ with TYP/ for no ICAO designator, and with the
  aircraft's name there where the type itself is ZZZZ; the wake category L
  up to 7,000 kg maximum takeoff mass, M below 136,000 kg, H
- Equipment: SkyDemon's, and its transponder, with S added where it lists
  V, O and L; PBN/, NAV/, COM/, and the Mode S address as CODE/
- Rules: the route's; the type of flight G
- Departure, destination: openAIP's ICAO code of the first or last
  aerodrome, else the sim's nearest airport's of four letters; else ZZZZ
  with DEP/ or DEST/
- Alternate: the route's first, if any, coded as the destination, with
  ALTN/
- Off blocks: the route's departure if 15 minutes to a day ahead, else in
  15 minutes, rounded up to 5; in UTC, with DOF/
- Speed and level: the profile's true airspeed at the route's level where a
  leg has it, else at its highest leg's
- Route: DCT between points named as in [Which name goes
  where](names.md#which-name-goes-where), else positions to the minute
- EET and endurance: the pilot log's time, elevations as 0, legs without
  altitude as the one before; the fuel planned less taxi and unusable fuel,
  at the cruise burn

1. It doesn't open without a registration, for a callsign over 7
   characters, nor beyond about 100 points.
2. An aircraft neither in the route nor in SkyDemon's `Aircraft` folder
   leaves type, equipment, speed and times empty.
3. Filed with MSFS closed, it has the last session's airport codes.
4. A second tap within 5 seconds, or while it still opens, 2 minutes at
   most, opens neither the form nor SimBrief's page again, but once
   corrected in SkyDemon, for another route, or with the points' codes
   come.
5. [In the web planner](web.md#file-it) it has what is picked there, the EET
   the page shows, in the wind of a forecast, and is off blocks when that is
   for, also more than a day ahead. A radio aid is named only as by a file or
   SimBrief plan opened there. Beyond some 100 points it first goes without
   its alternate, which the page says, then there is none.

## The ICAO flight plan

<!-- routeserver/icaoplan.go; forms/vatsim.go Message, Missing;
cmd/skydemon-connect/icaoplan.go; win/clipboard_windows.go -->

Guide: [Filing on IVAO and other
networks](flight-plans.md#filing-on-ivao-and-other-networks).

1. It has what [VATSIM's form](#vatsims-form) has, as ICAO's message
   writes it: items 7 to 10, 13, 15, 16 and 18, in ICAO's order.
2. The level of a VFR flight is `VFR`, without its altitude.
3. Without the persons on board and the endurance: they are item 19,
   which the message doesn't have.
4. What isn't known has a placeholder, which the box names: type `ZZZZ`,
   wake category `L`, equipment `N`, speed `N0000`, level `A000`, flight
   time `0000`.
5. As VATSIM's form, not without a registration, nor for a callsign over 7
   characters; but of any number of points, and as often as you click.
6. It goes to the clipboard alone, in place of what that held; the log
   says only from where to where.

## MSFS's flight plans

<!-- routeserver/msfs.go MSFSPlan; pln/pln.go, save.go;
cmd/skydemon-connect/msfs.go -->

Guide: [Flight plans for MSFS](flight-plans.md#flight-plans-for-msfs).

1. It saves the route handed out as e.g.
   `Padova - TrevisoS.Angelo.pln`, or `Plan (route 2 of 3).pln` of a
   file of several, never over another plan, but as `… (2).pln` and on;
   the same plan again is the file that holds it.
2. It has the route's rules, VATSIM's form's level in feet, each point
   at its leg's altitude, departure and destination at 0 ft.
3. An aerodrome is the sim's airport by its code, once MSFS gave its
   airports; until then a user waypoint.
4. Every other point is one, also the sim's navaids and waypoints, as MSFS
   2024 fails a plan with one it can't find, named as in
   [Which name goes where](names.md#which-name-goes-where).
5. Names are the click's, before openAIP's e.g. `VRP01`.

## Names of the route's points

<!-- route/route.go Namer, countries.go; routeserver/names.go;
ident/ident.go; route-plugin/users.js; efb/sender.js -->

Guide: [Names of the route's points](names.md).

1. Each point is named by the first source that can: your user waypoints,
   openAIP, the sim's waypoints, VORs and NDBs, GeoNames. Your user
   waypoints name only the points SkyDemon has as yours, GeoNames only
   towns, and neither kind is looked up in openAIP or the sim's.
2. A name is one line, up to 40 characters. Its ident has up to 5 letters and
   digits: the ICAO code, the navaid's identifier, or the name made short,
   e.g. `NOVEMBER 1` becomes `N1`, `Mühlwiese` `MUHLW`.
3. Names never make the route a new one. The route plugins keep the
   idents they first got for a route while it stays the same in the
   flight, the EFB app while it stays the newest: they may differ.

## Points matched to the sim's

<!-- shared/facilities.js, constants.js; position/airport.go;
simfixes/namer.go match, twinOf; route-plugin/users.js;
routeserver/noairfield.go -->

Guide: [How points are matched and named](names.md#how-points-are-matched-and-named).

1. An aerodrome is the sim's nearest airport within 1 NM whose code is
   only letters and digits; where the nearest has another code, e.g. a
   heliport's `DE-0123`, only within 500 m of it.
2. A radio aid is the sim's nearest VOR or NDB within 0.25 NM; any other
   point the sim's nearest waypoint, VOR or NDB within 0.1 NM. Waypoints are
   IFR, terminal, RNAV and VFR; VORs include DMEs and TACANs, not ILSs or
   VOTs. Within 10 m, a VOR goes before an NDB, for others a waypoint before
   both.
3. Towns and your user waypoints are never matched.
4. Every other point is a user waypoint at its position, named by its
   ident, a digit added where two would be the same, e.g. the second
   `ECHO` as `E3` beside `ECHO 2`; an ident with a digit gets none, a
   second `TOWER 12` is named by its kind.
5. A nameless point is named by its kind, numbered from 01 along
   the route, after 99 with letters, `0A` to `ZZ`; `NAV` is also a radio
   aid whose search failed, `WPT` also a point on the same navaid or
   waypoint as the point before. User waypoints you made in the G1000
   stay.
6. Where MSFS, e.g. still loading, doesn't answer a point's search within 10
   seconds, the point stays a user waypoint for now, after two such also the
   later ones, and the MFD says how many aren't found. Once they are, it is
   loaded or sent again by rule 5 of
   [When the cockpit is set up](#when-the-cockpit-is-set-up).
7. You are told of an aerodrome at a start, destination or alternate
   without airport or heliport within 2 NM, once per file saved in the
   last hour.

## openAIP's names

<!-- cmd/skydemon-connect/openaip.go; openaip/names.go, countries.go,
cache.go, client.go -->

Guide: [Names from openAIP](names.md#names-from-openaip).

1. The key is `OPENAIP_API_KEY`, else the first line of `openaip-key.txt`
   not blank. More than one word is none, as a balloon says.
2. A point's countries are those of the sim's airports within 30 km of
   it, and of the nearest within 300 km, by their ICAO codes, e.g. `ED`
   and `ET` Germany. A territory, e.g. Jersey, adds its country.
3. Of a route in more than 10 countries, only those of the most points
   are asked for; the log names the rest. None until MSFS gave
   its airports.
4. openAIP's nearest item is taken: the airport within 1 NM of an
   aerodrome, the VOR or NDB within 0.25 NM of a radio aid, the
   reporting point within 300 m of one, and within 100 m of a point of
   no known type. A reporting point's name has its airport's code, e.g.
   `ECHO (EDXY)`.
5. openAIP's answers, from `api.core.openaip.net`, are kept in
   `%LOCALAPPDATA%\SkyDemonConnect\openaip`, fetched again after 28
   days, an AIRAC cycle, and deleted after 90.
6. After openAIP refused the key, it isn't asked for an hour; a balloon says so,
   once until the key is saved again.

## openAIP's FIS of an airport

<!-- openaip/fis.go, sector.go; routeserver/fis.go; efb/fis.js;
shared/constants.js FIS_MS -->

Guide: [The FIS of an airport](names.md#the-fis-of-an-airport).

1. The cockpit set-up asks for it by rule 9 of [COM radios](#com-radios)
   and waits up to 8 seconds.
2. It asks openAIP for all FIS sectors of the airport's countries, by
   its ICAO code and by rule 2 of [openAIP's names](#openaips-names).
3. Of the sectors over the airport that begin at GND, or at most 1000 ft
   above the airport or 3000 ft above the sea, the lowest is taken, of
   several the smallest; its primary frequency, else its first a COM
   radio tunes; named as the frequency, e.g. `MUENCHEN INFORMATION`,
   else as the sector.
4. Sectors are kept as the names are. A country taking over 5 seconds is
   there the next time.
5. Without a key, an answer or a sector over the airport, or with
   SkyDemon routes off, there is none.
6. In flight the EFB app asks for that, in that order, at the aircraft's
   altitude: again 10 NM on, 1000 ft up or down, or as far as the
   nearest edge or limit of one was, every 2 minutes at most. The FIS
   shown stays up to 20 NM on.

## The sim's names

<!-- simfixes/namer.go, store.go; shared/names.js -->

Guide: [Names from the sim's navigation data](names.md#names-from-the-sims-navigation-data).

1. On connecting MSFS is asked for all waypoints, VORs and NDBs.
2. Name and ident are the sim's ident. A waypoint's ident of five letters,
   and a VOR's or NDB's of two or three, go to VATSIM and SimBrief, one like
   `VP205` to SimBrief only.
3. Of the sim's VOR or NDB without openAIP's name of the same ident, the
   pilot log shows MSFS's name of the station below its ident, e.g.
   `RODING` below `RDG`, and the cockpit set-up's NAV and ADF lines after
   it, cut at 20 characters; the MFD's line has the ident alone.
4. The lists are kept in `%LOCALAPPDATA%\SkyDemonConnect\fixes` and name a
   route until the session's replace them. With MSFS connected but none
   kept, names wait up to a minute.

## GeoNames' towns

<!-- places/town.go, places.go; geonames/namer.go, client.go, cache.go;
cmd/skydemon-connect/towns.go; webplan/towns.go -->

Guide: [Town names from GeoNames](names.md#town-names-from-geonames).

1. A town is named by a GeoNames populated place within 1 km, from its
   country's list where kept, else, and [in the web planner](web.md) always,
   from `places.bin.gz`.
2. The nearest counts, but an administrative seat within 50 m of it, or a
   capital's, state's or district's at most 150 m farther, is the town; of a
   part of a place, such a seat within 1 km.
3. The ident is made as by rule 2 of
   [Names of the route's points](#names-of-the-routes-points), without
   spelled letters. VATSIM's form and SimBrief's page keep the town's
   coordinates.
4. A town's country is that of the nearest bundled place within 50 km;
   where one of another country is less than 3 km farther, both. Of at
   most 10 countries, those of the most towns, GeoNames' list is
   fetched and kept in `%LOCALAPPDATA%\SkyDemonConnect\geonames` as by
   rule 5 of [openAIP's names](#openaips-names).

## Your user waypoints' names

<!-- userwaypoints/userwaypoints.go, namer.go -->

Guide: [Names of your user waypoints](names.md#names-of-your-user-waypoints).

1. SkyDemonConnect reads each `*.userwaypoints.gpx` of SkyDemon's
   `Waypoints` folder, up to 16 of 8 MiB each, as it starts and as one
   changes; one it couldn't, e.g. online-only while offline, again later,
   its last reading kept.
2. With `-routes`, that is the one beside the nearest `Routes` folder
   the given one is in, else beside it.
3. A point SkyDemon saved as your user waypoint gets the name of the
   nearest within 25 m.
4. The ident is the waypoint's identifier in capitals, where that has up to
   5 letters and digits, else one made short of it or the name. VATSIM's
   form and SimBrief's page keep the point's coordinates.

## The tray and the log

<!-- tray; cmd/skydemon-connect; targets; notice; logfile;
simconnect/messages.go -->

Guide: [Settings, tray and options](reference.md#tray-icon).

1. Of many UDP addresses the menu lists some, failing first.
2. The icon turns red when sending fails to every address, or every one
   you named but `127.0.0.1`, or whose name isn't found for 30 seconds;
   not for `auto`'s broadcasts alone.
3. The menu names the route as the MFD, one just saved as it next opens.
4. A line why the routes don't reach the avionics stays; a balloon tells it
   once.
5. Greyed out: **File on VATSIM…**, **Copy ICAO flight plan**, **Plan in
   SimBrief…**, **Save route for MSFS**, **Open in Navigraph Charts…** and
   **Open in the planner…** with the routes off; **Open
   log** where no folder for the log was writable; **Check for updates
   now** with updates off, in a development build, with the settings file
   unreadable, or by rule 7 of [Updates](#updates). Without a route they say so once clicked.
6. Run as administrator, it opens browser and files without those rights.
7. While MSFS runs, a balloon also tells of routes not served, answers that
   can't be proven, or a new plugin MSFS hasn't loaded.
8. What isn't told before it quits, the log says; what stays true, e.g. an
   imported plan, is kept in
   `%LOCALAPPDATA%\SkyDemonConnect\notices-kept.json` and told at the next
   start within 24 hours.

The log:

9. It is next to the exe, but in `%LOCALAPPDATA%\SkyDemonConnect` where
   the exe's folder is read-only, a link or another user's, or, run as
   administrator, one others may change, e.g. under `C:\Program Files`.
10. A copy whose log is in use, e.g. by a copy in another Windows
    session, logs in `%LOCALAPPDATA%\SkyDemonConnect`, its first lines
    naming the file; that in use too, none, as with `-console`.
11. The log stops at 32 MiB.
12. A run's, crashed or ended in Task Manager, stays as
    `SkyDemonConnect.crash.log`, as a balloon says.
13. One copy runs per Windows session. A copy MSFS starts waits
    up to 23 seconds for one still ending; with MSFS run as administrator,
    it first asks one that isn't to quit, then waits up to 30 seconds for
    it. Any other start waits up to 3 seconds, none while the other's
    tray icon shows.
14. A copy MSFS or Windows at logon starts that finds another running, or
    MSFS's that can't start, says why in `SkyDemonConnect.other.log`,
    beside the log; any other says one runs.

## Start with MSFS and Windows

<!-- cmd/skydemon-connect msfsstart.go, startoptions.go, logonstart.go;
exexml -->

Guide: [Start with MSFS](reference.md#start-with-msfs) and
[Start with Windows](reference.md#start-with-windows).

1. The entry in `exe.xml` has `-auto` alone, Windows' `-logon` alone.
   Ticking either saves this copy's options as settings where not the
   defaults, unless the settings file can't be read.
2. Others, e.g. `-demo` or `-console`, are never saved.
3. Start with MSFS is ticked only for an entry of this copy, of `-auto`
   alone, with its options saved; else the window says it is set up
   differently. Start with Windows stays ticked meanwhile, the window
   saying it runs this copy without them.
4. Start with MSFS is greyed out without an MSFS 2024, also one never
   started. Where one's `exe.xml` can't be changed, e.g.
   read-only, a box says which it changed, which not, and why.
5. If `exe.xml` can't hold the exe's path, a box says to move it.
6. MSFS's copy exits as MSFS or its SimConnect session ends; restarted
   from the settings window, only as the session does.
7. Start with Windows is the value `SkyDemonConnect` in
   `HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run`,
   greyed out in a copy run as administrator as another Windows user.
8. Ticking either warns where
   [others may change](reference.md#run-as-administrator) the exe or its
   folder, or that gets tidied up, e.g. Downloads.

## Traffic and GDL90

<!-- simconnect/traffic.go; feed/feed.go, gdl90.go, weather.go; gdl90;
geoid; fisb; efb/weather.js, constants.js -->

Guide: [Traffic](reference.md#traffic),
[GDL90](reference.md#gdl90) and [Weather](reference.md#weather).

1. Of over 50 aircraft the airborne go first, then those moving, then
   the parked, each nearest first.
2. GDL90 alone carries the kind: a helicopter is a rotorcraft, one below
   15,500 lb without an engine a glider, the others by maximum gross
   weight light, small, large or heavy, light where MSFS doesn't tell.
3. The label is the flight ID where MSFS gives the airline as a 3-letter
   ICAO code and a flight number, at most 8 characters;
   else the ATC ID, mostly the registration; else `T` and its made-up
   ICAO address. GDL90 sends its letters and digits, upper case.
4. An aircraft MSFS keeps in place, at once in a pause, else after
   2 seconds, is sent there at 0 kt.
5. GDL90's altitudes are pressure altitudes, at 29.92 inHg (1013 hPa).
   Yours also goes as MSL plus EGM96's geoid, the WGS-84 height
   SkyDemon expects. X-Plane's are MSL.
6. An address you give port 4000 gets the ForeFlight messages, no GDL90.
7. The log says `gdl90: GDL90 on port 4000 to …`, or `gdl90: GDL90 off`, as
   that changes.

Weather:

8. The EFB app looks METARs up in MSFS in a flight while GDL90 is sent
   (rule 6), also with SkyDemon routes off. It hands over those of the
   route's aerodromes and alternates and up to 10 stations within
   50 NM, at the 50 nearest airports with a hard runway and the 50
   nearest with a tower, 30 lookups at most.
9. Every 5 minutes, and as route or flight changes.
10. SkyDemonConnect keeps each station's latest 2 hours, the newest 30.
11. Each goes as a FIS-B text report, from a ground station at its
    airport, if found in MSFS, else from one station for the flight,
    where the aircraft was as the first went; one whose METARs are
    dropped, all as a new flight begins, SkyDemon shows as out of reach.

## The settings file

<!-- settingsfile; cmd/skydemon-connect settings*.go; targets -->

Guide: [Settings](reference.md#settings).

1. `settings.txt` holds the options Start with MSFS saves, one a line
   without the dash, in any case, e.g. `UDP=auto`: `-udp`, `-no-xatt`,
   `-no-traffic`, `-no-gdl90`, `-no-route`, `-routes`, `-name`,
   `-efb-window`, `-no-simbrief-auto` and `-updates`. Lines starting
   with `#` are comments.
2. A wrong line is left out: a balloon and the window say so, the log
   why (`settings:`). A file none of whose lines reads isn't written over.
3. A file that can't be read, e.g. open elsewhere, or over 64 KB isn't
   used, as the window and a balloon say; until then, updates aren't checked
   or installed without `-updates`.
4. The SimBrief user, the openAIP key and the cockpit set-up's switches
   are in `simbrief-user.txt`, `openaip-key.txt`,
   `cockpit-setup.txt`, `cockpit-loads.txt`, `cockpit-refuel.txt`,
   `cockpit-next.txt` and `cockpit-bug.txt` (`off` while off) beside it, each on its first line not
   blank. One that can't be read leaves its field empty, or its switch off
   until it can.
5. A change by hand applies at the next start, `updates=` at the next check.
   In the window, the SimBrief user, new SimBrief plans, the channel,
   traffic, GDL90, the EFB page's window and **Tablet address** apply at
   once, the openAIP key with the routes on; the rest from the next start,
   which the tray offers, with this one's options, but not for the openAIP
   key alone.
6. A Routes folder not answering at once, e.g. on a server off, is taken
   unchecked.
7. `auto` covers every network adapter with IPv4 and broadcast, also
   Hyper-V's or WSL's, public Wi-Fi, and VPNs that look like Ethernet to
   Windows; not dial-up or tunnels.

## Updates

<!-- appupdate; update; cmd/skydemon-connect updates.go -->

Guide: [Updates](reference.md#updates).

1. It checks as it starts, MSFS's copy a minute later, and every six hours.
2. A newer version is extracted into `SkyDemonConnect-update` next to
   the exe, also in flight, and installed once MSFS is closed: a copy you
   started restarts with its options; one MSFS started installs as MSFS
   quits.
3. A download not installed, e.g. quit in flight, installs at the next start
   if that check finds the same release, else is deleted.
4. The new version updates the plugin at once. A copy in a console doesn't
   update itself, one flying the demo doesn't install.
5. Files replaced are kept, e.g. as `SkyDemonConnect.exe.old`, until the new
   version runs. If installing fails, they are put back, and a copy you
   started restarts.
6. Should the new version not start within a minute, or, started by
   MSFS, crash three starts in a row before its tray icon shows, the old
   one is put back, with its plugin, the new one tried again only by
   **Check for updates now**.
7. A copy doesn't update itself where its exe isn't named
   `SkyDemonConnect.exe`, or it runs as administrator in a folder others
   may change; nor, until it starts again, where it can't write to its
   folder, e.g. below `C:\Program Files`.

## The log, line by line

<!-- routeserver efb.go, server.go, setup.go, names.go; openaip/fis.go;
openaip, simfixes, userwaypoints namer.go; efb/tracker.js;
efb/weather.js -->

Guide: [Log](reference.md#log) and
[the message list](troubleshooting.md#in-the-log). Your
profile's folder is `%USERPROFILE%`.

The cockpit set-up:

1. What the EFB app's set-up shows, as it changes, its lines between bars
   (`|`), e.g.
   `route: the EFB's cockpit set-up: … | For EDSB-EDDS: sent by itself at its start | Power: …`:
   `For …:` is the route waiting and why; `Power: …` MSFS's power
   signals, `Power after 30 s: …` still waiting;
   `nothing set after the landing, …` why it waits for the next flight.
2. A route plugin's: `route: the G1000 set up the cockpit; …`.
3. `route: the EFB is in its flight 2, counted since the EFB app started`.
4. `route: the EFB's cockpit set-up: EDDM's frequencies in the sim: …`.
5. Read again, what changed, e.g.
   `COM1 went back to 124.850 …, not set again: taxiing`.
6. How a value was set, or what the aircraft holds instead, once, e.g.
   `route: the G1000's cockpit set-up: ALT 4500, the aircraft holds: …`.
7. `route: FIS of EDMK (…) from openAIP (www.openaip.net): …`,
   or `… from openAIP: none, …` and why, e.g.
   `openAIP's FIS sectors of DE aren't fetched yet`; in flight
   `FIS of the aircraft in flight`.

The EFB app's requests:

8. `route: the EFB hasn't asked for the route for 30s`,
   then `asks again, after 1m36s without`: between flights, or the flight
   taken for left; `after 30s without` again and again: it counts
   SkyDemonConnect as down.
9. `route: "EDSB-EDDS", 12 points, for the EFB`, new to it, or
   `route: no route for the EFB: …` and why; so for a route plugin,
   whose `route: the G1000 on "EDSB-EDDS": …` says what it did.

The pilot log:

10. Each change of leg, with why, e.g.
    `route: the EFB's pilot log: on the leg to OSMOX (passed LOMED at 08:02Z)`,
    `untimed at 2.6 NM` for one never within 2 NM until then, with the
    nearest; else `took off`, `joined it` (along a later leg),
    `by the GPS's next waypoint`, `picked anew in the air, …` (a new route)
    or `landed near it`.
11. `route: the EFB reads the GPS's waypoints: from LOMED to OSMOX`:
    `from none to none` throughout, the avionics don't give them.
    `route: the G1000's flight plan differs from the route: …`: the log
    follows that, until it `no longer follows` it.
    `route: the EFB's pilot log: leaves out SimBrief's SID …`: [why](#the-pilot-log).

The METARs near the aircraft:

12. `gdl90: weather: lookups: route: EDAQ none; nearby, nearest first: EDDP EDAC's METAR, …; stopped: time up, of 42 found within 50 NM`.
    Of each airport: `own METAR`; `EDAC's METAR`, MSFS's answer from
    nearby, sent as EDAC's; `none`; `unusable METAR`; `failed (…)`;
    `(by its tower)`, not found by its runways; `(not located)`.
    `route:` names the route's aerodromes without their own; the end why
    they stopped and which search failed.

SimBrief:

13. What the import did and why, e.g.
    `simbrief: plan … not replaced, as the pilot answered: …`.

<a id="names-in-the-log"></a>The names of the route's points:

14. At the start, whether each source is on, else why.
15. Each point named and how far from SkyDemon's, e.g.
    `route: point 8 (ReportingPoint) is the sim's waypoint "UMVEG" (LO), 12 m away`.
16. Once every source answered, once a route, each point without a name
    gets the nearest of openAIP's data kept and the sim's within 5 km,
    `route: point 6 (Unknown) has no name: …`.

MSFS and its scripts:

17. `simconnect: connected to "SunRise" …`: MSFS's version.
18. `route: the G1000's error: …`: the route plugin's or EFB app's, each
    once;
    `route: the EFB app didn't start in MSFS: …`, or `the route plugin`:
    it does nothing until MSFS restarts.
