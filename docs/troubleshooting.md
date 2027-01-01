# Troubleshooting

**Open log** in the tray menu shows where positions go and what happened
with MSFS; [Log](reference.md#log) says which files to attach when you
[report a problem](https://github.com/saschagrunert/skydemon-connect/issues/new/choose).

- [Common problems](#common-problems) and [by feature](#by-feature)
- [The message list](#the-message-list), by where a text shows:
  [the MFD](#on-the-mfd), [the EFB app's page](#on-the-efb-apps-page),
  [its window](#in-the-efb-pages-window),
  [the tray icon and menu](#in-the-tray-icon-and-menu),
  [balloons and the tray's boxes](#in-balloons-and-the-trays-boxes),
  [the settings window](#in-the-settings-window),
  [the log](#in-the-log) and
  [the planner's page](#on-the-planners-page)

## Common problems

- **I don't see the tray icon:** Windows 11 hides new icons at first.
  Click ^ at the right of the taskbar; to keep it in view, drag it from
  there onto the taskbar.
- **Windows warns of the exe, or it disappeared:** it isn't signed, so
  SmartScreen asks first, and an antivirus may quarantine it, see
  [Windows warnings](install.md#windows-warnings) and
  [Where to put it](install.md#where-to-put-it).
- **The icon is green, but SkyDemon shows no position:** in SkyDemon,
  choose **Go Flying → Connect to X-Plane**, on each device. Close any
  other simulator bridge, so that SkyDemon gets one feed only. A firewall
  in other security software, e.g. an antivirus suite, may block what
  SkyDemonConnect sends: allow `SkyDemonConnect.exe` there. With several
  addresses in **Tablet address**, this PC gets nothing unless
  `127.0.0.1` is one of them.
- **The tablet gets nothing:** it must be on the same network as the PC,
  not a guest Wi-Fi, and without a VPN in the way. On an iPad or iPhone,
  SkyDemon needs the local network: in Settings → Privacy & Security →
  Local Network, turn SkyDemon on. Some routers don't pass broadcasts to
  Wi-Fi: send to the tablet directly, see
  [Tablets and phones](../README.md#tablets-and-phones). With a **Tablet
  address** set, compare it with the one its Wi-Fi settings show now: the
  router may have given it another.
- **The G1000, G3000 or G3X Touch doesn't get the route:** if MSFS
  hasn't restarted since SkyDemonConnect first started, or runs in Safe
  Mode after a crash, restart it once. A route saved in SkyDemon on this
  PC loads by itself
  [at its start](routes.md#at-the-routes-start), in an aircraft of
  [Which aircraft get the route?](../README.md#which-aircraft-get-the-route);
  elsewhere, one [saved before the flight](routes.md#saved-before-the-flight)
  needs a tap on **Load in the G1000** in the EFB app. The tray menu says
  why the routes don't reach the avionics, and **Open log**'s `route:`
  lines what happened.
- **I missed a balloon:** see
  [Balloons and notices](reference.md#balloons-and-notices); **Open log**
  has what they told.
- **I missed the MFD's message:** each shows for up to 12 seconds, at
  least 6 before the next, also while the display is still off. The tray
  menu says what became of the route, e.g. `Route: EDDP-EDAC, loaded`,
  and the EFB app's page **Cockpit** what was set. **Open log** has
  SkyDemonConnect's side.
- **The route's points are `VRP01`, `WPT01` and the like:** they get
  names with an [openAIP key](names.md#names-from-openaip) of your own,
  in **Settings…**. Without one, only the sim's waypoints, VORs and NDBs,
  towns and your own user waypoints have names.
- **The icon stays grey in a flight:** grey means that it waits for
  MSFS 2024, which isn't running, still loads or is in its menu. Once the
  flight runs it turns green by itself; if not, see **Open log**.
- **The icon is red, with a cross:** hover over it for the problem, see
  [the tray icon and menu](#in-the-tray-icon-and-menu).
- **The cockpit, or one radio, wasn't set:** the EFB app's page
  **Cockpit** says why: the step it still waits for, e.g. the avionics
  to turn on; in amber what the aircraft didn't take, to set yourself;
  and, all of it below **All it set, and why**, what it didn't set,
  e.g. as MSFS's data of the field has no such frequency. By itself it
  sets up once a flight, on the ground at the route's start, see [When
  it sets up](cockpit-setup.md#when-it-sets-up), with the
  [switch](cockpit-setup.md#the-switch) on; to have it done again,
  stand still and tap **Set up the cockpit now**. What is set, and
  when not: [What it sets](cockpit-setup.md#what-it-sets).
- **The cockpit was set up wrongly:** the EFB app's page **Cockpit**
  says what was set and from where: set it yourself, and report it; the
  [switch](cockpit-setup.md#the-switch) there turns the set-up off.

## By feature

- **The EFB app isn't there:** if MSFS hasn't restarted since
  SkyDemonConnect first started, restart it once. On the EFB it is the
  app **SkyDemonConnect**, in every aircraft; with SkyDemon routes off it
  isn't installed. In Safe Mode, which MSFS offers after a crash, MSFS
  loads no add-ons: quit it and start it normally. See
  [The EFB app](efb.md#the-efb-app).
- **The EFB page doesn't open as MSFS starts:** with **Open the EFB page
  when MSFS starts** ticked in **Settings…**, it comes only as MSFS
  starts: not again once you closed it, nor where SkyDemonConnect started
  minutes after MSFS. Click **Open the EFB page in a window** in the tray
  menu. If it never comes, the log's `window:` lines say why.
- **The wrong route of a plan with several landings:** the tray menu
  says which is handed out; pick another one there, under **Route for the
  avionics**, or on the EFB app's page **Plan**, with **Use this route**,
  see [Routes with several landings](routes.md#routes-with-several-landings).
- **The GTN doesn't list SKYDEMON, importing it fails, or points show
  as `USRnnn`:** see [the TDS GTNXi](avionics.md#the-tds-gtnxi).
- **Load fuel and payload did nothing, or loaded `by total`:** some
  aircraft keep their own, e.g. on their own tablet: load it there. With
  MSFS 2024's modular fuel system the fuel goes in by total, but for a
  SkyDemon aircraft made with
  [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft). See
  [Fuel and payload](efb.md#fuel-and-payload).
- **An update doesn't install:** it installs only while MSFS isn't
  running; see
  [When an update doesn't work](reference.md#when-an-update-doesnt-work).
- **SkyDemon shows no METARs, or no traffic symbols:** choose **GDL90
  Compatible** in SkyDemon's **Go Flying**, and for the METARs turn on
  the bulletins, see [Weather](reference.md#weather); why an airport
  nearby has none is in the log's `gdl90: weather: lookups:` line, see
  [the log, line by line](rules.md#the-log-line-by-line).
- **A SimBrief plan doesn't come in by itself:** check in **Settings…**
  that your **SimBrief user** is set and **Import new SimBrief plans**
  ticked. In flight it waits, and after errors it can take an hour. One
  you made from your SkyDemon route, or before you last saved a route in
  SkyDemon, stays in SimBrief, and one from another airport than you
  stand at in MSFS waits: the log's `simbrief: new plan` lines say so.
  **Import latest SimBrief plan** brings it in, see
  [New plans by themselves](simbrief.md#new-plans-by-themselves).
- **The map still jumps:** another simulator bridge still runs, or the
  tablet gets the positions twice, see
  [Sending to a tablet](reference.md#sending-to-a-tablet).
- **MSFS starts it, but it doesn't run:** e.g. with the exe still in the
  zip or another copy still running, it writes why to
  `SkyDemonConnect.other.log` where the [log](reference.md#log) goes.
  For another copy, quit it (its tray icon, or its console window), then
  start MSFS again.
  [Why](rules.md#the-tray-and-the-log)

## The message list

Each text the app shows, quoted only here, a long one cut with `…`: what
it means, what to do, and Why, a link to its rule. The MFD (on the G3000
the GTC, on the G3X Touch its display) shows its texts after
`SkyDemonConnect: `, with the route's name, e.g. `EDDP-EDAC`.

### On the MFD

With the EFB app's words in brackets, where they differ.

- `EDDP-EDAC loaded` (EFB: `The G1000: EDDP-EDAC loaded`, and, e.g.
  while it loads, `The G1000 loads SkyDemon's routes in this aircraft`),
  `SkyDemonConnect is back: SkyDemon routes load again`

  Nothing to do.

- **LOAD** or **KEEP** (EFB:
  `The G1000 asks whether to load EDDP-EDAC: answer LOAD or KEEP on the MFD`,
  `EDDP-EDAC not loaded yet: first answer the G1000's own question on the MFD`,
  `EDDP-EDAC not loaded: you chose KEEP or closed the question. To load it, tap Load in the G1000`)

  **LOAD** replaces the flight plan, **KEEP** leaves it. After **KEEP**,
  tap **Load in the G1000** in the EFB app to load it after all, or get
  to its start before you have flown to be asked again. If you closed
  the G1000's question with CLR, it loads there by itself, without
  asking. [Why](rules.md#the-avionics)

- `EDDP-EDAC loaded; 2 points not found yet, retrying`

  MSFS still loads its data: at the route's start it loads again once
  they are found. Without `retrying` it doesn't, e.g. as the aircraft
  moved off first: tap **Load again in the G1000** on the EFB app's
  page **Cockpit**. [Why](rules.md#points-matched-to-the-sims)

- `EDDP-EDAC loaded without 3 altitudes`

  E.g. a descent before the last climb, which VNAV doesn't fly: check the
  flight plan. [Why](rules.md#altitudes)

- `EDDP-EDAC not loaded: saved before flight, 42 NM away`, then
  `To load EDDP-EDAC, tap Load in the EFB`;
  `EDDP-EDAC not loaded: the aircraft moved off first`, then the same (EFB:
  `EDDP-EDAC not loaded: saved before this flight, starts 42 NM away. To load it, tap Load in the G1000`)

  Do so on the [EFB app's page](efb.md#cockpit).
  [Why](rules.md#loading-and-sending)

- EFB:
  `EDDP-EDAC no longer loaded: the G3000 emptied its flight plan as its power went off. To load it, tap Load in the G3000`

  Do so once the avionics are on again, or get to the route's start
  before you have flown: it loads there by itself.
  [Why](rules.md#the-avionics)

- `No route for this flight: EDDP-EDAC starts 42 NM away` (EFB:
  `No route for this flight: your newest, EDDP-EDAC, starts 42 NM away`,
  `The G1000 has no route for this flight: …`);
  after a [hot turnaround](rules.md#words-used-on-this-page)
  `No route for this flight: EDDP-EDAC, 42 NM from takeoff` (EFB:
  `No route for this flight: your newest, EDDP-EDAC, starts 42 NM from where you took off`);
  the EFB app adds `To use it, tap Load in the G1000` where a route
  plugin loads the routes

  Tap that button or **Send to avionics** in the EFB app, see
  [A flight without a route](efb.md#a-flight-without-a-route).
  [Why](rules.md#which-route-counts)

- EFB:
  `EDDP-EDAC ends here. To fly it from here, reverse it in SkyDemon and save it`

  You are at the route's destination, not its start: do so, or plan the
  next route. In amber, you saved it for this flight, so start and
  destination may be swapped. To load it all the same, tap **Send to
  avionics** or **Load in the G1000**. [Why](rules.md#which-route-counts)

- `EDDP-EDAC flown. Next: save a route in SkyDemon` (EFB:
  `EDDP-EDAC flown. For the next flight, save its route in SkyDemon`)

  Do so, once you want to fly on. [Why](rules.md#which-route-counts)

- `EDDP-EDAC not loaded (G1000 refused it), trying again`,
  `EDDP-EDAC not offered (…), trying again` (EFB too)

  It tries again by itself. [Why](rules.md#the-avionics)

- `EDDP-EDAC not loaded (…)`, then
  `To load EDDP-EDAC, tap Send to avionics in the EFB` (EFB:
  `EDDP-EDAC not loaded (…): tap Send to avionics`)

  Tap **Send to avionics** in the EFB app.
  [Why](rules.md#the-avionics)

- `EDDP-EDAC not offered: tap Send to avionics in the EFB` (EFB:
  `EDDP-EDAC not offered (…): tap Send to avionics`)

  The plugin can't ask in these avionics: saving it again doesn't help.
  Not tapped, a route saved in flight loads by itself once you shut down
  at its start, unless you changed the flight plan or it came with
  **Send to avionics**: then tap it again.
  [Why](rules.md#the-avionics)

- `EDDP-EDAC has too many points for the G1000` (EFB:
  `EDDP-EDAC not loaded: too many points for the G1000. Split it in SkyDemon`)

  Split the route in SkyDemon.

- `Cockpit set: ALT 5500, HDG/CRS 075, QNH 1018, COM DEL/ATIS, NAV SGB/KBO`, with
  `FUEL/PAYLOAD`, short `LOAD`, for the fuel and payload, `PAYLOAD`
  where it leaves the fuel out (EFB:
  `Cockpit set 14:32Z`, with its values below, and
  `Route loaded, cockpit set 14:32Z`; a route plugin's `The G1000: Cockpit set 14:32Z: …`)

  Change what you want; the EFB app lists what was set and why not
  the rest. [Why](rules.md#what-the-cockpit-set-up-sets)

- `Cockpit set: ALT 5500, HDG 075; not taken: COM1, ADF`,
  `Cockpit set-up not taken: …` (EFB:
  `This aircraft didn't take all of the cockpit set-up`, `Cockpit set 14:32Z`,
  `Cockpit set-up 14:32Z`, `Set by hand, not taken by this aircraft:`)

  The aircraft didn't take those, also when set again: set them
  yourself. From the takeoff on only the line's mark is amber, and five
  minutes after you could first see it, the line says what became of the
  route again. The EFB app's page **Cockpit** goes on saying which and
  why, e.g.
  `COM1 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own`,
  `…, not set again: the avionics' power is off or just came`.
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set: …; not taken: ALT` (EFB:
  `Autopilot altitude 5,000 ft not taken by this aircraft`)

  Set the autopilot's altitude yourself.
  [Why](rules.md#the-autopilots-altitude)

- `Cockpit set: …; not taken: XPDR` (EFB:
  `Transponder 7000 not taken by this aircraft`)

  Some add-ons' transponders take no code from outside: dial it in. The
  MFD names it only where all else fits.
  [Why](rules.md#the-transponder)

- `Transponder not set: it is set only once, before the first takeoff`,
  `… no VFR code known for FACT`,
  `Transponder 4512 stays, not set to 7000: ATC may have assigned it`,
  `Transponder 7000: changed to 4512 meanwhile`, on the page **Cockpit**
  after `Not the transponder` or `Not set:`

  Dial in your code where it isn't the right one.
  [Why](rules.md#the-transponder)

- `Cockpit set: …; not taken: QNH` (EFB:
  `Altimeter QNH 1018 hPa not taken by this aircraft (the altimeter is on STD)`)

  Push the BARO knob to leave STD. [Why](rules.md#the-altimeter)

- `Cockpit set again: ALT FL110`, `Cockpit set again: nothing set` (EFB:
  `Cockpit set again 14:40Z (the route changed)`,
  `Cockpit set again 14:40Z (changed in the sim)`)

  The route was saved again, or another from there loaded or sent: what
  it changed is set again, what you changed stays, and so does what the
  route has none of now, as **All it set, and why** says, e.g.
  `ALT 4500 stays: no altitude on the route now`: set it yourself. The
  EFB app's page marks each value set again with `changed`, and lists
  what was set the first time below `Set before:`.
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Arrival EDDP: STBY APP 120.855, ATIS 126.405, QNH 1012` (EFB:
  `Arrival EDDP: COM1 standby Approach 120.855, COM2 standby arrival ATIS 126.405, QNH 1012`),
  with `TUNED APP 120.855` (EFB: `Approach 120.855 on COM1 already`) or
  `; not taken: COM2 STBY` (EFB:
  `COM2 standby ATIS 126.405 not taken by this aircraft`)

  Flip-flop when it is time and set the QNH; set one not taken yourself.
  [Why](rules.md#arrival-presets)

- `Next call: STBY TWR 118.300` (EFB:
  `Next call: COM1 standby Tower 118.300`), or
  `Next call: TWR 118.300; not taken: COM1 STBY` (EFB:
  `Next call: COM1 standby Tower 118.300 not taken by this aircraft`)

  Flip-flop when it is time; tune one not taken yourself. To have none
  set, turn off **Next frequency on standby** below the last line of the
  EFB app's page **Cockpit**. [Why](rules.md#the-next-call)

- `Next VOR: STBY RDG 114.70` (EFB: `Next VOR: NAV1 standby 114.70 RDG`), or
  `Next VOR: RDG 114.70; not taken: NAV1 STBY` (EFB:
  `Next VOR: NAV1 standby 114.70 RDG not taken by this aircraft`)

  The same with the next VOR along the pilot log. Where your standby or a
  localizer kept one out, the log says so, e.g.
  `Next VOR: not 114.70 RDG: NAV1 standby 116.90 is the pilot's`.
  [Why](cockpit-setup.md#the-next-vor)

- `Heading bug 247°, runway 25`, `Heading bug 259°, final of ILS 26`, or
  `Heading bug 247° not taken by this aircraft`; without a route plugin also
  `Heading bug and course 247°, runway 25`,
  `NAV1 course 155°, leg to OSMOX: it follows the GPS's legs`

  Set as you lined up or were established on final, for **HDG** to fly on
  straight ahead, and the course for an HSI, from the first leg on to each of
  the GPS's while the CDI is on GPS; turn one not taken yourself. To have
  none set, turn off **Heading bug and course** below the last line of the
  EFB app's page **Cockpit**.
  [Why](rules.md#the-heading-bug)

- `SkyDemonConnect isn't answering: start it, and tick Start with MSFS`

  Do so, the tick in its **Settings…**. If you can't find the exe, see
  [Where to put it](install.md#where-to-put-it).

- `SkyDemonConnect answers with an error: see SkyDemonConnect.log`,
  `SkyDemon's Routes folder can't be read: see the log`,
  `the route saved last can't be read: see the log`,
  `SkyDemonConnect's route can't be read`

  See **Open log**, save the route again, and report it if that fails.

- `Another program or an older SkyDemonConnect answers: routes not taken`

  Update or quit that copy, e.g. another Windows user's; to go back to an
  older version, delete the plugin's folder with MSFS and SkyDemonConnect
  closed. [Why](rules.md#loading-and-sending)

- `SkyDemon's routes are still being read`

  Wait, e.g. for OneDrive. [Why](rules.md#which-route-counts)

- `SkyDemon routes are off: tick them in Settings and restart`,
  `SkyDemon routes are off: it was started with -no-route` (EFB:
  `SkyDemon routes are off: tick them in SkyDemonConnect's Settings, then restart it`,
  `SkyDemon routes are off: SkyDemonConnect was started with -no-route`,
  `Off while SkyDemon routes are off`)

  Tick **SkyDemon routes** in **Settings…**, or start without
  `-no-route`. [Why](rules.md#loading-and-sending)

- `no Documents folder: set the Routes folder, then restart` (tray menu:
  `SkyDemon routes aren't served: no Documents folder`; balloon:
  `SkyDemon routes aren't served: Windows doesn't tell SkyDemonConnect where your Documents folder is, …`),
  `SkyDemon's Routes folder not found`

  Set **Routes folder** in **Settings…** (or `-routes`) right, or empty
  it for SkyDemon's own, then restart SkyDemonConnect.

- `SkyDemonConnect was updated: restart MSFS to update its plugin`,
  `SkyDemonConnect was updated: quit MSFS to update its plugin`,
  `SkyDemonConnect was updated: see its tray menu to update its plugin`
  (EFB: `… its EFB app as well`)

  Do so; for the tray menu, see
  [its plugin lines](#in-the-tray-icon-and-menu).
  [Why](rules.md#loading-and-sending)

### On the EFB app's page

Its status line, pages and own notifications; SkyDemonConnect's notices
it shows too are under [balloons](#in-balloons-and-the-trays-boxes). Left
out are headings, values and hints that need nothing done, e.g. `Landed at EDFE`,
`Nothing else known` and `Tap a point for its details, a frequency to tune it`.
[Its window in the browser](#in-the-efb-pages-window) has its own.

- `Flight started: asking SkyDemonConnect for the route`,
  `Not sent yet: waiting for the aircraft's position`,
  `Not sent yet: waiting to see whether the avionics load it by themselves`,
  `Sending to the avionics…`, `Being created on the PC`,
  `Being loaded again, as changed in SkyDemon`,
  `Importing your latest SimBrief plan on the PC…`,
  `Replacing it with SimBrief's plan on the PC…`, `Keeping yours…`,
  `Opening it in SkyDemon on the PC…`,
  `Cockpit set-up waits for the avionics' power to last`,
  `Cockpit set-up started: the avionics' power lasted, setting up`,
  `Cockpit set-up waits for the avionics' power, to set again what the route changed`,
  `Cockpit set-up started, to set again what the route changed`,
  `Cockpit set-up has yet to load the fuel and payload`

  Under way: the line then says how it went.

- `Turn on the battery`, `Turn on the avionics or start the engine`,
  `Turn on the avionics`, `Stop to have the cockpit set` or `Go to EDDP`
  (status line: what became of the route, or `Not at the route's start`);
  while the line tells something more urgent, the card with the steps has
  also `Now turn on the avionics` and `Stop the aircraft`

  The next step to a set cockpit: do so, and the cockpit is set by
  itself; the avionics may wait until the engine runs. [Why](rules.md#when-the-cockpit-is-set-up)

- `Set the parking brake too, before the engine start: the fuel and payload load then`

  Do so: with an engine running the set-up loads none.
  [Why](rules.md#fuel-and-payload)

- `Loading the fuel and payload`, with
  `This takes a few seconds and needs no power`

  Wait with the engine start until they are loaded.
  [Why](rules.md#fuel-and-payload)

- `The fuel and payload are loaded by themselves once the avionics have power`,
  `Fuel and payload loaded in 3 seconds`,
  `Loading the fuel and payload`

  You set the cockpit with a tap after the landing, with the engine
  running: turn on the battery and the avionics, and they are loaded.
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Avionics are starting`, `Cockpit set in 3 seconds`,
  `Setting the cockpit`; `Will be set`, `Will be set for EDDP`,
  `Will be set again`,
  `Also the COM radios for EDDP and the NAV radios for the route`,
  `The QNH and the COM radios`, `Will be loaded with the cockpit set-up`,
  `Not set yet`

  Nothing to do: the page then says `Route loaded, cockpit set 14:32Z`,
  `Loaded with the cockpit set-up`.

- `Payload loaded with the cockpit set-up, the fuel aboard stays`,
  `The payload will be loaded with the cockpit set-up, the fuel aboard stays`,
  `The fuel aboard stays: Refuel at stops is off`,
  `fuel 75.7 L (20.0 gal), kept: Refuel at stops is off`,
  `SkyDemon's fuel changed: not loaded, Refuel at stops is off`

  At a stop with that [switch](cockpit-setup.md#the-switch) off, the fuel is
  left to you: tap **Load fuel and payload** for the fuel planned.
  [Why](rules.md#fuel-and-payload)

- `Cockpit set 14:32Z, avionics off`, before the flight

  Nothing to do: what was set stays, and nothing is set twice. Once the
  avionics are on, the page says again that the route is loaded.

- `On already? Then this aircraft doesn't tell the app that it has power, so the app can't set the cockpit: set it by hand`

  Do so if the battery and the avionics are on, and report the aircraft.
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Change people, baggage or fuel in SkyDemon, then save the route again.`,
  with `Outside` or `Balance 9 mm too far aft`

  The aircraft leaves its weight and balance envelope as planned: do so.
  [What the card shows](efb.md#the-balance-as-planned)

- `At worst, by tank`, `It depends on which tank is used first.`; in the
  status line before the engine start
  `Balance: 4 mm too far aft at worst, by tank`

  Used in another order than all alike, the tanks take the aircraft out of
  its limits: choose the first one by that, or load otherwise.

- `With less than 96 L left`, `Too far aft`; in the status line before the
  engine start `Balance: too far aft with less than 96 L left`

  You land within the limits as planned. Don't fly on with less fuel than
  that. With `96 L usable left` add the unusable fuel to compare it with the
  pilot log and the fuel on board, which include it.

- `Arms and limits as SkyDemon has them, the fuel taken from all tanks alike, in still air.`,
  `Arms across the aircraft aren't checked.`

  What the balance is worked out with: compare it with the flight manual.

- `Balance not checked: no arm for Rear Seats.`, or for another reason

  SkyDemon's aircraft lacks what the balance needs, or has it wrong: correct
  it there, by the flight manual, then save the route again.

- `Balance not checked: SimBrief doesn't say where people and baggage are.`,
  `Balance not checked: nobody knows where Dog goes in this aircraft.`

  The aircraft has too few places for them, or none: set who and what is
  where in the route's weight and balance in SkyDemon, then save the route
  again.

- `The aircraft differs from SkyDemon's`

  Tap it: the seats, tanks or weights of the two aircraft differ, e.g. a
  profile made for another variant. Check the load.
  [Why](rules.md#fuel-and-payload)

- `No SkyDemon route on this PC yet: save one in SkyDemon on the PC`,
  `No route yet`

  Do so.

- `New route: the avionics still have the old one`, `New route: not in the avionics yet`,
  `Route picked: the avionics still have the old one`,
  `Not sent yet: EDDP-EDAC starts near where the aircraft took off. Tap Send to avionics to load it`,
  `Not sent: it starts 42 NM away`,
  `Not sent: the aircraft moved off first. Tap Send to avionics to load it`,
  `Not sent: you have already flown. Tap Send to avionics to load it`,
  `New SkyDemon route EDDP-EDAC: open SkyDemonConnect and tap Send to avionics to load it`
  (notification)

  Tap **Send to avionics**, or keep the flight plan.
  [Why](rules.md#loading-and-sending)

- `Next route ready: it is sent once you shut down at its start. To fly it now, tap Send to avionics`

  Nothing to do: the pilot log stays with the route you fly until you land.
  [Why](rules.md#which-route-counts)

- `No route for this flight: your newest, EDDP-EDAC, starts near here, but this flight began elsewhere. To use it, tap Load in the G1000`

  Do so, or park there and shut down. [Why](rules.md#which-route-counts)

- `Fuel on board 10.0 gal`, `Weight now 871 kg`, `of 1,111 kg`; in place of
  the route's name `EDDS (no route)`, `EDDS → EDMA (no route)`,
  `EDDS → no airport (no route)`

  Nothing to do: no route counts for the flight.
  [Why](rules.md#which-route-counts)

- `Asking the G1000 to load EDDP-EDAC…`,
  `Asking the G1000 to set up the cockpit…`

  It does within a few seconds, and the page says so. If nothing
  comes, tap again.

- `The G1000 wasn't asked to load EDDP-EDAC (…)`,
  `The G1000 wasn't asked to set up the cockpit (…)`, e.g.
  `no avionics ask for routes now`,
  `another route is the newest by now: tap again`

  Tap again, once the avionics are on.

- `Handed to the avionics at 14:05Z`

  Check the flight plan.

- `Handed to SkyDemon on the PC: its window may be behind MSFS.`

  Switch to SkyDemon. If it shows another route, open
  `SimBrief.flightplan` there.

- `Not sent (…)`, `Not created (…)`, `Not loaded (…)`, `Not imported (…)`,
  `Not answered (…)`, `Not opened (…)`, `Not changed (…)`, `Route 3: not handed out (…)`

  Why, e.g. `SkyDemonConnect didn't answer`; **Open log** has its side.
  Tap again once it is fixed.

- `Cockpit set-up waits for the avionics' power`, with `Power: …`, e.g.
  `Power: avionics bus 0 V, avionics circuit off, main bus 24 V, avionics master off, general panel on`,
  and after 30 seconds `Power after 30 s: …`, below **What it waits for**

  Turn on the battery and the avionics. An aircraft whose signals tell
  no power isn't set up: set it yourself, and report it.
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set-up waits for the next flight`, below it
  `Save its route in SkyDemon, or turn the avionics off and on`, with them
  off `Save its route in SkyDemon, or turn the avionics on`

  You landed and shut down, and no next route starts there, or you
  answered it with **KEEP**: your radios and the altimeter stay as they
  are until you do either or tap **Set up the cockpit now**, see
  [Without a route](cockpit-setup.md#without-a-route).
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit not set up: …`, `Not loaded by the cockpit set-up: …`, e.g.
  `the set-up is off`, `not at the route's start`, `the aircraft is rolling`,
  `taxiing`,
  `waiting until the aircraft is parked with the engine stopped`,
  `waiting until the aircraft is parked for 30 s with the parking brake set, or for 5 min`,
  `the aircraft has flown`

  It sets up once that ends; once flown, after a
  [turnaround](cockpit-setup.md#a-turnaround).
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Not loaded by the cockpit set-up: Leipzig - Leipzig starts near where the aircraft took off. Tap Set up the cockpit now to set it up`,
  `Cockpit left as it is: Leipzig - Leipzig starts near where the aircraft took off. Tap Set up the cockpit now to set it up` (route plugin's: after `The G1000: `)

  Back where it took off, e.g. after circuits: tap **Set up the cockpit
  now** to set it up. Taxiing and in flight, where the page can't have
  that button, the text ends before it.
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit not set up: no airport where the aircraft stands`,
  `Cockpit not set up: the sim didn't answer the search for an airport`,
  ending `not asked again after 3 tries`

  No route counts, and MSFS has no airport within 5 NM, or didn't
  answer. [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set 14:32Z`, and below **All it set, and why**
  `For EDDS, without a route: your newest route starts 120 NM away`,
  `For EDDS, without a route: no SkyDemon route on this PC`,
  `For EDDS, without a route: after the landing, the avionics on again`,
  `For EDDS, without a route: set up anew with a tap` or, with a route too,
  `… set up with a tap at 14:32:10Z`

  No route counts, or you tapped away from its start: the airport was
  set up, see [Without a route](cockpit-setup.md#without-a-route).
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set 14:32Z, for the route before`

  Another route came since, e.g. loaded in flight: the cockpit wasn't set
  for it. It is at that route's start, or with a tap on **Set up the
  cockpit now** once there. [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit not set up anew: …`, after a tap (on the MFD too, there also
  `Cockpit not set up: taxiing`), `Cockpit not set up (MSFS didn't answer)`,
  `Cockpit not set up (MSFS error …)`

  What was set up stays, and nothing waits: tap **Set up the cockpit
  now** again, once the aircraft has stopped at the route's start.
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set-up forgot EDSB-EDDS: …`,
  `Not loaded by the cockpit set-up: it forgot …`,
  `Cockpit set-up aborted: the flight was left before it read back`,
  with `it set nothing, so it tries again`

  Where another route came, none was saved any more or SkyDemon routes
  are off, it sets up once the route is the newest again; where a route
  plugin loads the routes, that sets up; one that set nothing tries
  again; else set it yourself.
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Cockpit set-up is off`, `Not loaded by the cockpit set-up`,
  `Not loaded by the cockpit set-up: the route was kept out of the G1000`,
  `Fuel and payload not loaded: …`, e.g.
  `Fuel and payload not loaded: the parking brake is off`,
  `Fuel and payload not loaded: you changed them since (fuel 25.0 gal, was 39.7 gal)`
  or `…: left to you, as their switch is off`,
  `…: the app was loading them just then, so what it put in stays`,
  `…: you may have changed them since the last set-up, so they stay`;
  `Fuel and payload only partly loaded: …`, in the status line without
  what the aircraft holds, `Fuel not loaded: its unit unknown, …`,
  `Loads at EDKB · 5.6 NM away`, `Loads at the route's start · 5.6 NM away`,
  `The G1000 loads them at the route's start`,
  `The cockpit set-up won't load them: the engines run` or
  `Not the fuel and payload: the engines run`

  Set the parking brake, which loads them while the engines are off, tap
  **Load fuel and payload**, stop the engines before the set-up, load a
  route you kept out of the avionics, keep the aircraft's, or let the
  set-up load them, with
  [their switch](cockpit-setup.md#the-switch) on.
  [Why](rules.md#fuel-and-payload)

- `Not set: … fuel and payload (none in the route)`, or only
  `fuel (none in the route)` or `payload (none in the route)`

  The route's weight and balance is 0 in SkyDemon, so the aircraft keeps
  its own. Fill it in there and save the route, or set them yourself.
  [Why](rules.md#fuel-and-payload)

- `Fuel and payload loaded again at 14:40Z, changed in SkyDemon: fuel 140.0 L (37.0 gal); payload on 3 stations`

  The route was saved again with another load before the flight.
  [Why](rules.md#fuel-and-payload)

- `Fuel and payload only partly loaded again at …`,
  `Fuel and payload not loaded again (…)`,
  `SkyDemon's fuel and payload changed: not loaded again, you changed them since (fuel 25.0 gal, was 20.0 gal)`
  or `… not loaded again, the aircraft isn't parked at the route's start`,
  `SkyDemon's fuel and payload changed since the set-up`

  Tap **Load fuel and payload**, or keep yours.
  [Why](rules.md#fuel-and-payload)

- `The aircraft now weighs 1,121 kg, 79 kg below maximum`, `at maximum`,
  `22 kg above maximum`; `Takeoff weight 22 kg above maximum`,
  `Weight now 22 kg above maximum`

  Above it, in red, take some fuel or payload out, of the route in SkyDemon.
  [Why](rules.md#fuel-and-payload)

- `Less than 45 min of usable fuel left at EDFE`,
  `No usable fuel left at EDFE` (notification: the same, once a flight each)

  With the wind now you reach the destination, or the alternate, with too
  little: land on the way for fuel, or burn less. The minutes are your
  aircraft's holding time and final reserve in SkyDemon, at least 30. On the
  page **Plan**, and before the engine start, it is as planned: take more
  fuel. [Why](rules.md#the-pilot-log)

- `EDKB runway 29: 90 m too short`, `EDKB runway 29: tight, 70 m left`, in
  the status line before the engine start

  Tap it for the runway and how much it needs: take less, another runway or
  another field. [Takeoff and landing distances](distances.md)
  [Why](rules.md#the-pilot-log)

- `MSFS: unlimited fuel is on`, below the fuel on board

  The tanks stay full, whatever you burn. Turn it off in MSFS's
  assistance options for the fuel used and the cruise measured.
  [Why](rules.md#the-flight-summed-up)

- `Change tanks: left 11.0, right 15.5 gal`

  The tank in use holds half an hour's fuel less than the other: turn the
  fuel selector to the fuller one. If it never comes in an aircraft
  without a setting for both, send the [log](reference.md#log): its line
  `… fuel: in 60 s: FUEL LEFT …` says what MSFS told of the tanks.
  [Why](rules.md#the-pilot-log)

- `Fuel 80.0 L, planned 120.0 L`, `Payload 160 kg, planned 240 kg`
  (notification: `Before takeoff: …`)

  Checked once an engine runs and the cockpit is set, and as you taxi
  out: tap **Load fuel and payload**, or change the route's.
  [Why](rules.md#before-takeoff)

- `Fuel 30.3 L, planned 113.6 L: only 15.3 L left at EDFE`,
  `…: not enough to EDFE`, `…: 1,179 kg, over the 1,157 kg allowed`
  (notification: `Before takeoff: …`)

  The fuel kept at a stop is too little for the leg with the aircraft's
  reserve, or too heavy: tap **Load fuel and payload**, or refuel or drain by hand.
  [Why](rules.md#before-takeoff)

- `Balance 9 mm too far aft after 2:25 h`,
  `Balance 40 kg too heavy from takeoff on` (notification:
  `Before takeoff: …`)

  The route's fuel and payload are aboard, but take the aircraft out of its
  limits: change people, baggage or fuel in SkyDemon, then save the route
  again. [What the card shows](efb.md#the-balance-as-planned)

- `SkyDemon isn't connected: Go Flying, Connect to X-Plane`,
  `SkyDemon isn't connected: Go Flying, GDL90 Compatible`

  SkyDemon runs on this PC, but gets no position: connect it as the line
  says, the way it was connected last, and the line goes within seconds.
  Leave it if you fly with SkyDemon on a tablet: it goes with the takeoff
  and stays away until you connect SkyDemon on this PC again.
  [Why](rules.md#the-efb-apps-page)

- `Fuel and payload can only be loaded on the ground`,
  `This aircraft has no tanks or seats to load SkyDemon's into`

  Land first; for the second, load it the aircraft's own way.
  [Why](rules.md#fuel-and-payload)

- `Loaded at 14:40Z: only part of the fuel, the aircraft may manage its fuel itself; …`
  or `… only part of the fuel, its tanks are full`, with
  `Aboard 37.9 L of 140.0 L planned`;
  `… more fuel than planned, the aircraft may manage its fuel itself; …`, with
  `Aboard 199.9 L, planned 140.0 L`; in the log
  `the aircraft holds 37.9 L (10.0 gal) of fuel, not the 140.0 L (37.0 gal) set: …`

  The aircraft didn't take it as set: load the rest, or take out what is too
  much, its own way, e.g. on its own tablet.
  [Why](rules.md#fuel-and-payload)

- `Loaded at 14:40Z: …; no seat for Dog`,
  `fuel not loaded: no tanks found`; `no such seat`, `no such tank` or
  `no tanks found` below **Tanks and seats**

  The aircraft has none of that kind, so loading again changes nothing:
  load it the aircraft's own way, or change the route's loads in
  SkyDemon. [Why](rules.md#fuel-and-payload)

- `STBY 1`, `ACT 2` on the edge of a frequency's button; below one you tapped
  `COM1 standby 121.855 (taken as 121.850)`, `COM1 121.855, flipped by you`,
  `COM1 standby 118.755: changed to 121.500 meanwhile`,
  `COM1 standby 118.755 not taken: tune it on the radio`,
  `This aircraft has no COM1`; for an ATIS `COM2 …`, for a VOR `NAV1 …`

  COM1 or NAV1 has it on standby, or COM2 or NAV2 as the active one. Flip-flop
  when it is time; tune one not taken, or changed, yourself.
  [Why](rules.md#the-pilot-log)

- `Wind favours RWY 26: ↓ 9 → 4 kt, 1,400 m asphalt`, below the
  METAR of the field you land at

  Worked out of that METAR and MSFS's runways; the ATIS or the tower may
  have another one in use. [Why](rules.md#the-pilot-log)

- `FIS 126.950`, below the log `FIS: Muenchen Information`

  Whom to call where you fly: tap it for COM1's standby.
  [Why](rules.md#openaips-fis-of-an-airport)

- `Created on the PC at 14:02Z: see the file there`,
  `Created a moment ago: see the file on the PC` (the balloon
  `Saved …. Click to show it in Explorer; close SkyDemon, then copy it into its Aircraft folder.`)

  Copy that file into SkyDemon. [Why](rules.md#create-skydemon-aircraft)

- `Landed at EDFE` without **Fuel used**

  Fuel was added or taken out between engine start and stop, MSFS's
  unlimited fuel was on, or the flight began in the air.
  [Why](rules.md#the-flight-summed-up)

- No `Approach` and its stars above the landing's

  It couldn't be told: straight only below 200 ft, not seen whole, or to no
  runway MSFS knows. The log's `approach to RWY …` says what was seen of it,
  e.g. the needles of an ILS.
  [How it is told](rules.md#the-stars)

- No `Takeoff` and its stars above the approach's

  It couldn't be told: from no runway MSFS knows, in a helicopter or a glider,
  or with a slew. The log's `takeoff: …` says what was seen of it.
  [What costs a star](rules.md#the-stars)

- `Straight` for the takeoff, without `on speed` and `handbook …`

  SkyDemonConnect has no speed to rotate at from your aircraft's handbook, or
  none with the flaps as you had them or above its last weight: yours are shown,
  but cost no star. [Which it has](distances.md#the-handbooks)

- `Rotated 12 kt early`, though you rotated on speed

  It is told by the nose coming up by 2°, as MSFS doesn't say it. The log's
  `takeoff: …` has the nose and the airspeed of the last seconds before the
  lift-off. [What costs a star](rules.md#the-stars)

- `By eye, …` or `GPS approach 26, …`, though you flew an ILS

  No NAV radio of the sim's had both needles on the way in, e.g. as add-on
  avionics tune their own, or the CDI was on GPS. The log's
  `approach to RWY …` says what they received.
  [How it is told](rules.md#the-stars)

- A landing without its runway and `280 m past the threshold`

  MSFS noted no place for it, or none on a runway it knows, e.g. as add-on
  scenery has another: the log's `touchdown: …` says which.
  [Why](rules.md#the-flight-summed-up)

- `Soft, well left of centre`, though you were on the centre line

  Add-on scenery draws the runway beside where MSFS's data has it: each landing
  there is as far off. The log's `touchdown: …` says how far, and how wide the
  runway is.
  [What costs a star](rules.md#the-stars)

- The landing has another rate than the log's last `touchdown: …`

  The aircraft touched down more than once: the page has the hardest rate
  and the first place, the log up to three touches.
  [Why](rules.md#the-flight-summed-up)

- `Firm, bounced once`, `Hard, past the touchdown zone`,
  `ILS 26, a bit low at the end`, `By eye, flat at 2.1°`,
  `Settled back once`, `14° left of the runway's track`, beside the stars

  Why your landing, approach or takeoff has fewer than five.
  [What costs a star](rules.md#the-stars)

- `Needs 150 ft/min to 1,400 ft at EDFE`, on the final approach

  The avionics don't tell that you are past the final approach fix, e.g.
  vectored without activating the leg to it: fly the glidepath, not this
  rate. From the fix on it says e.g. `3.0° takes 640 ft/min`.
  [Why](efb.md#the-trip-from-the-side)

- `What the tanks lost: the fuel flow says 32.3 L (8.5 gal)`,
  `By the tanks: the fuel flow says 26.0 L/h (6.9 gal/h)`

  MSFS's aircraft burns another amount than its gauge shows: plan with
  the tanks'. [Why](rules.md#the-flight-summed-up)

- `To plan with it, type 109 kt TAS and 33.3 L/h at 4,500 ft into SkyDemon's cruise profile Normal`

  Do so if you fly it that way again.
  [Why](rules.md#the-flight-summed-up)

- `You flew at about 75 % (25/2500), planned with 65 % (23/2300). …`,
  `You flew about as with Fast, planned with Normal. …`

  Your burn fits another of the aircraft's cruise profiles: pick that one in
  SkyDemon next time. Only what `To plan with it, type …` says after it goes
  into that one, nothing after
  `Plan with the one flown: its figures fit, nothing to type`.
  [Why](rules.md#the-flight-summed-up)

- `Hold: time not counted`, `Procedure turn: time not counted`,
  `Vectors: counted as a straight line`, above
  `Avionics' flight plan 89 NM`, `SkyDemon's plan 75 NM`

  Add the time and fuel yourself: the ETAs and the fuel left ahead are
  without. [Why](efb.md#the-avionics-flight-plan)

- `SID TESTA1N to TESTA · runway 29 · SimBrief plan · GPS from RW11 to TESTU`

  Check the runway in the avionics: they fly from another than SimBrief
  planned. [Why](efb.md#the-sid-and-the-star-without-the-avionics-plan)

- `STAR TESTO2B · SimBrief plan, not followed · GPS to TESTI`,
  `SID TESTA1N · SimBrief plan, not followed after XX512`

  Nothing to do where you were cleared for another. Else fly to the next
  point of it in the avionics: the log then has its points again.
  [Why](efb.md#the-sid-and-the-star-without-the-avionics-plan)

- `With the SimBrief plan's SID and STAR 92 NM`, `SkyDemon's plan 75 NM`

  Nothing to do: the ETAs and the fuel left count the longer way, the fuel
  planned doesn't.
  [Why](efb.md#the-sid-and-the-star-without-the-avionics-plan)

- `Set the parking brake and stop the engine: the cockpit, fuel and payload are then set`,
  `… it is then sent`, `… it is then loaded`, `… the G1000 then asks whether to load it`;
  `Set the parking brake and stand for 30 seconds: …`, below
  `Next: EDFE-EDKB`

  Do so to go on with the next route.
  [Why](rules.md#when-the-cockpit-is-set-up)

- `Cruise measured in your flights: 4,500 ft: 115 kt true, 31.8 L/h (8.4 gal/h), over 33 min`

  The cruise profile of the aircraft created: check it against the
  handbook. [Why](rules.md#create-skydemon-aircraft)

- `Nothing from SimBrief: it is asked no more than 6 times an hour for aircraft, so create this one again after 14:32Z for its equipment.`

  Do so, or type the equipment in SkyDemon.
  [Why](rules.md#create-skydemon-aircraft)

- `No more than 6 imports an hour from the EFB app: tap again after 14:32Z, or click Import latest SimBrief plan in the tray menu on the PC now.`

  Do as it says. [Why](rules.md#simbriefs-import)

- `Not answered in time: yours is kept.`

  Tap **Import latest SimBrief plan** to be asked again.
  [Why](rules.md#simbriefs-import)

- `No distances known for a …: enter your own`

  There is no handbook's figure for the aircraft: tap **Your own
  distances**. [Which are known](distances.md#the-handbooks)

- `No figure`, with e.g. `Above the handbook's table: 1,500 kg`,
  `Tailwind beyond the handbook` or `4.7 % up: too steep for a figure`

  Take another runway or less weight, or look it up yourself.
  [Why](distances.md#what-counts)

- `Needs 530–590 of 800 m`, with `temperature not known, 15 to 30 °C counted`

  No station near enough tells one. The drawing and what is left are of
  30 °C. [Why](distances.md#what-counts)

- `Couldn't keep your own distances in %LOCALAPPDATA%\SkyDemonConnect.`

  See the log for why. The page tries again each minute.

- `Own distances changed too often in the last hour: try again later.`

  Do so: what you tapped stays on the page, and is kept then.

- `VATSIM: opened in your usual browser at 14:05Z; log in there, check the plan and file it`,
  `SimBrief, route 2: opened in your usual browser at 14:05Z; …`

  Do so, see [Filing on VATSIM](flight-plans.md#filing-on-vatsim) and
  [Planning in SimBrief](simbrief.md#planning-in-simbrief).

- `VATSIM, route 3: not opened (not in the file saved last, of 2 routes)`,
  `… (the route file changed, pick the route again)`,
  `Route 3: not handed out (the route file changed, …)` (the tray's box:
  `No flight plan for VATSIM: route 3: …`, `No plan for SimBrief: route 2: …`,
  `Route not handed out: …`)

  The file changed: pick a route it has. Why:
  [the forms](rules.md#vatsims-form),
  [the route handed out](rules.md#routes-with-several-landings)

- `… (can't be read: see the log)`

  See **Open log**.

### In the EFB page's window

[In the PC's browser](efb.md#a-window-in-the-pcs-browser), above the page,
which is grey while it is an old one, or, of a click, below it, with the
name of what you clicked:

- `Waiting for the EFB app in MSFS…`, `On its way to MSFS…`

  Nothing to do.

- `Not done: Keep mine. The EFB app in MSFS didn't take your tap, e.g. as the sim is paused, loading or closed. Tap again.`

  Do so once the sim runs. What you clicked won't be done by itself later.
  [Why](rules.md#the-efb-apps-page)

- `Not done: Set up the cockpit now. The page changed as you tapped. Look at it again, then tap.`

  Another route came or something else on the page is another now: nothing
  was done. Click again if you still want it.

- `Not done: File on VATSIM. The page is an old one, as its top says. Tap again once it is back.`

  Do as the line above the page says.

- `Nobody told whether it was done: Send to avionics. Check it before you tap again.`

  Look at the page, or in the cockpit: it may have been done.

- `Not done: Keep this window on top. SkyDemonConnect couldn't change this window: see Open log in its tray menu.`,
  `Not done: No longer keep this window on top. …`

  The log's `window:` lines say why. Click the pin again; if it stays,
  close the window and open it from the tray menu.
  [Why](rules.md#the-efb-apps-page)

- `Nothing from the EFB app in MSFS yet. With a flight loaded, the page comes by itself within half a minute. …`

  Start MSFS and load a flight; if the page doesn't come, open the EFB tablet in the cockpit once. The
  EFB app must be there, see [By feature](#by-feature).
  [Why](rules.md#the-efb-apps-page)

- `Restart MSFS once: it loads SkyDemonConnect's EFB app only as it starts.`

  Do so.

- `The EFB app in MSFS can't hand its page over: SkyDemonConnect's tray menu says why.`

  Do as its line there needs, see
  [In the tray icon and menu](#in-the-tray-icon-and-menu).

- `The EFB app in MSFS is of another version of SkyDemonConnect, and isn't updated while SkyDemon routes are off: tick them in SkyDemonConnect's Settings, restart it, then MSFS.`

  Do so, or start without `-no-route`; afterwards you may turn them off
  again. [Why](rules.md#loading-and-sending)

- `The EFB app in MSFS is of another version of SkyDemonConnect: restart MSFS.`

  Do so: MSFS runs the one from before an update. If it comes back, see
  the plugin's lines [in the tray menu](#in-the-tray-icon-and-menu).

- `SkyDemonConnect isn't answering. Start it: the page then goes on by itself.`

  Do so, on this PC; if its tray icon is there, quit it first.

- `SkyDemonConnect's page doesn't open from another page: type http://localhost:49081/ in the address bar`

  Do so, or open it from the tray menu: a link on a website doesn't open
  it, so that no website can place its buttons under your click.

- `This page can't be shown. Load it again with F5.`

  Do so; if it comes back, please report it.

### In the tray icon and menu

The icon, red, names the problem after `Error: ` as you hover over it;
a menu line says why the routes don't reach the avionics while it lasts.

- `Route: EDDP-EDAC, loaded`, `Route: EDDP-EDAC, asks LOAD or KEEP`,
  `Route: EDDP-EDAC, not loaded`

  What the G1000, the G3000 or the G3X Touch did with it: the EFB app
  says why and what to do.

- `SimConnect.dll not found: keep it next to SkyDemonConnect.exe, as in the zip`

  Don't run the exe in the zip.

- `SimConnect.dll can't be loaded: install the Microsoft Visual C++ runtime (vc_redist.x64.exe)`,
  `SimConnect.dll can't be loaded, see the log`

  Install the
  [Visual C++ runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe);
  **Open log** says why.

- `SimConnect.dll is not the 64-bit one from the MSFS 2024 SDK`,
  `SimConnect.dll lacks functions: use the one from the MSFS 2024 SDK`

  Use the one from the zip.

- `SimConnect.dll blocked, e.g. by Smart App Control: see Help in the tray menu (Windows warnings)`

  See [Windows warnings](install.md#windows-warnings).

- `SimConnect.dll's folder isn't yours alone: move the app, see Help in the tray menu (Where to put it)`

  Run as administrator, it loads no DLL others could swap: see
  [Run as administrator](reference.md#run-as-administrator).

- `MSFS runs as administrator: tick Start with MSFS and restart MSFS`

  Do so. [Why](rules.md#start-with-msfs-and-windows)

- `UDP: sending to 192.168.1.23 fails, see the log`,
  `UDP: sending to the targets you named fails, see the log`,
  `UDP: sending to every target fails, see the log`

  The tablet is off or elsewhere, has another address now (compare
  **Tablet address** with its Wi-Fi settings), or a firewall or VPN
  blocks it: allow `SkyDemonConnect.exe`. The menu marks it `(failing)`.
  [Why](rules.md#the-tray-and-the-log)

- `UDP: ipad.local not found, see the log`,
  `UDP: no target host name resolves, see the log`

  The tablet is off or elsewhere, or its name is wrong: type its IP
  address in **Tablet address**, see
  [Sending to a tablet](reference.md#sending-to-a-tablet). The menu marks
  the name `(not found)`. [Why](rules.md#the-tray-and-the-log)

- `Restart MSFS once: it loads the plugin only as it starts`,
  `Restart MSFS once: it loads SkyDemonConnect's route plugin and EFB app only when it starts.`
  (a balloon)

  Do so: until then neither the avionics nor the EFB app have the route.
  [Why](rules.md#loading-and-sending)

- `MSFS plugin not installed: see Open log` (the balloon
  `SkyDemonConnect couldn't install its MSFS plugin: the avionics and the EFB app get no routes. …`),
  `MSFS plugin not installed: no MSFS 2024 found`

  Start MSFS 2024 once as this Windows user and close it again:
  SkyDemonConnect then installs its plugin. If not, check that you may
  write to the folder of the log's `route: MSFS plugin:` line (see
  [Windows warnings](install.md#windows-warnings)), then start
  SkyDemonConnect again. [Why](rules.md#loading-and-sending)

- `MSFS plugin not installed: another is in its place`

  Delete that `skydemon-connect-plugin` with MSFS closed, then start
  SkyDemonConnect again.

- `MSFS plugin not updated: others may change Community` (the balloon
  `Run as administrator, SkyDemonConnect doesn't install or update its MSFS plugin: others may replace the Community folder. …`),
  `MSFS plugin not checked: others may move a folder above it` (the
  balloon
  `Run as administrator, SkyDemonConnect doesn't look in the Community folder: others may move a folder above it, past a link. …`)

  Start SkyDemonConnect once yourself with MSFS closed, see
  [Run as administrator](reference.md#run-as-administrator). The second
  comes back until you remove other users' rights on the folder the log
  names. [Why](rules.md#loading-and-sending)

- `Routes not served: 127.0.0.1:49080 in use`,
  `Route not served: EDDP-EDAC` (the balloon `SkyDemon routes not served`,
  `Another program uses the routes' port, 127.0.0.1:49080, e.g. another copy of SkyDemonConnect of another Windows user, …`)

  Quit another Windows user's SkyDemonConnect, or, where Windows reserves
  the port (`netsh int ipv4 show excludedportrange protocol=tcp`), run
  `net stop winnat` and `net start winnat` as administrator. It takes
  the port once it is free. [Why](rules.md#loading-and-sending)

- `Routes not served: couldn't serve on 127.0.0.1:49080` (the balloon
  `SkyDemon routes aren't served: SkyDemonConnect couldn't serve on 127.0.0.1:49080, so the avionics and the EFB app get nothing from it. See Open log in the tray menu.`)

  See **Open log**, e.g. for security software.

- `File on VATSIM (SkyDemon routes are off)`, so **Copy ICAO flight plan**,
  **Plan in SimBrief** and **Save route for MSFS**

  Turn SkyDemon routes on. [Why](rules.md#the-tray-and-the-log)

- `Open log (can't save a log file)`,
  `Can't save a log file in the exe's folder or in %LOCALAPPDATA%\SkyDemonConnect.`

  See [Where to put it](install.md#where-to-put-it).
  [Why](rules.md#the-tray-and-the-log)

### In balloons and the tray's boxes

The EFB app shows most of them too.

- `Updated to v1.2.0 (Releases).`,
  `SkyDemonConnect v1.2.0 is downloaded: it installs once MSFS is closed.`,
  `SkyDemonConnect v1.2.0 is downloaded: it installs by itself once MSFS isn't running.`,
  `SkyDemonConnect v1.2.0 is up to date (Releases).`,
  `SkyDemonConnect v1.2.1 is newer than v1.2.0, the latest of Releases: it updates once a newer one comes.`,
  `There is no build of main to update to yet.`,
  `Couldn't check for updates: …`, `… has no SHA256SUMS.sig yet`

  Nothing to do. [Why](rules.md#updates)

- `SkyDemonConnect's MSFS plugin couldn't be updated after MSFS closed: …`

  Quit SkyDemonConnect and start it again while MSFS is closed; if it
  comes back, **Open log**'s `route: MSFS plugin` lines say why.
  [Why](rules.md#loading-and-sending)

- `Couldn't read the key of SkyDemonConnect's MSFS plugin: …`

  Restart MSFS if the avionics or the EFB app don't take the routes. If
  it comes back, something holds the plugin's files, e.g. a virus
  scanner: see **Open log**. [Why](rules.md#loading-and-sending)

- `Restart MSFS once, for the route plugin and the EFB app. In SkyDemon: …`

  The welcome while MSFS runs: restart it, then connect SkyDemon so once.
  `To have MSFS start SkyDemonConnect, click here and tick Start with MSFS.`
  is up to you. [Why](rules.md#loading-and-sending)

- `In SkyDemon: Go Flying → Connect to X-Plane. …`, with
  `MSFS can start SkyDemonConnect: click here for Settings… (or the tray menu, ^ if hidden) and tick Start with MSFS.`
  or
  `MSFS starts SkyDemonConnect too: Start with MSFS is ticked in Settings…`

  The welcome: connect SkyDemon so once.

- `From the next MSFS start, MSFS launches it and it quits when MSFS closes. …`,
  `MSFS no longer launches SkyDemonConnect.`

  You ticked or unticked **Start with MSFS**: leave the exe where it is.
  [Why](rules.md#start-with-msfs-and-windows)

- `MSFS starts SkyDemonConnect from the next start on, from Downloads. …`,
  `SkyDemonConnect starts with Windows now, from Downloads. If that folder is tidied up, …`

  Move SkyDemonConnect's folder, see
  [Where to put it](install.md#where-to-put-it), start it from there and
  tick it again. [Why](rules.md#start-with-msfs-and-windows)

- `MSFS 2024 not found (Microsoft Store or Steam). Start MSFS once, …`

  Do so, as the same Windows user, then tick **Start with MSFS** again.

- `SkyDemon's routes aren't ready yet; try again in a moment.`,
  `VATSIM's flight plan form was opened a moment ago, from the EFB or here. If it didn't come up, try again in a few seconds.`,
  `Couldn't open VATSIM's flight plan form in the browser.`

  Click again; look behind MSFS for the browser first.

- `Another program uses the port of the EFB page's window, localhost:49081, so it can't open. …`,
  also as MSFS starts, with **Open the EFB page when MSFS starts**

  Quit it: SkyDemonConnect takes the port within half a minute, then
  click **Open the EFB page in a window** again. Where Windows reserves
  the port, see `Routes not served` [above](#in-the-tray-icon-and-menu).
  [Why](rules.md#the-efb-apps-page)

- `The EFB page's window can't open. See Open log in the tray menu.`,
  `The EFB page's window isn't ready yet; try again in a moment.`

  Try again; if it stays, the log's `window:` lines say why.

- `Couldn't open the browser. The EFB page is at http://localhost:49081/`

  Type that address into a browser on this PC.

- `Couldn't open the browser. The help is at …`

  Open that address yourself.

- `SkyDemonConnect doesn't install the update, as its signature is wrong: …`

  Please report it, see
  [SECURITY.md](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md).

- `The update to v1.2.0 couldn't be put in place, e.g. as a virus scanner held a file, …`,
  `Installing v1.2.0 was cut short, e.g. as Windows shut down, so v1.1.0 stays for now; …`,
  `The update to v1.2.0 didn't work, and some of its files are in use, e.g. by a virus scanner: …`,
  `The update to v1.2.0 didn't work, so v1.1.0 stays; … says why.`

  It is tried again, or a newer one; restart Windows if it stays. If
  `SkyDemonConnect.other.log` next to the log names an option, quit
  SkyDemonConnect, take the option out of its shortcut, start it again
  and click **Check for updates now**. [Why](rules.md#updates)

- `Updates wait: SkyDemonConnect-update.json next to SkyDemonConnect.exe can't be read. If no update runs, delete it.`,
  `Updates can't be installed: SkyDemonConnect can't write to its folder. …`

  Do as it says. [Why](rules.md#updates)

- `Updates wait because the settings file couldn't be read.`

  Close the program that has `settings.txt` open, or make it smaller:
  updates go on once it can be read. [Why](rules.md#the-settings-file)

- `openAIP refused the API key, …: the routes' points don't get openAIP's names. Check the key in Settings… in the tray menu.`,
  `The openAIP key in … isn't an API key: the routes' points don't get openAIP's names. …`,
  `… Fix or remove the variable: it goes before the key in Settings… in the tray menu.`

  Copy the key from **API Clients** on openaip.net into **openAIP key**,
  or fix `OPENAIP_API_KEY`. [Why](rules.md#openaips-names)

- `MSFS has no airfield at the destination, the nearest is EDST, 4.2 NM`,
  so also `at the start`, `at an alternate` and `at the start of route 2`

  Also on the EFB app's page **Plan**. There may be nothing to land on:
  plan to another, e.g. the nearest, if it isn't a heliport, or get the
  airfield as an add-on; the line goes once MSFS runs with it.
  [Why](rules.md#points-matched-to-the-sims)

- `Saved SimBrief's plan EDDK-EDLN, made 3 hours ago, as SimBrief.flightplan in SkyDemon's Routes folder: open it in SkyDemon.`,
  on the EFB app's page `SimBrief EDDK-EDLN imported, made 3 hours ago.`, then what it took, e.g. `SID LAVAA5 via AAAAA to BBBBB (runway 10R), STAR HELNS5 via SEA to CCCCC.`,
  `SimBrief plans 176 NM with the SID and STAR, the route has 151 NM.`,
  `Altitudes: FL60, FL70 from NVO, FL80 from SGB.`,
  `Cruise profile: 75 % (25/2500), 125 kt at 6,000 ft, as your newest route with Diamond DA40D (D-EXXX).`
  or `… closest to SimBrief's 120 kt and 5 US gal/h.`,
  `Fuel and payload from SimBrief: 108 kg (150 L), 2 passengers of 80 kg, the pilot among them, 30 kg of baggage.`,
  `SimBrief's alternate EDDL is set as the route's alternate.` or
  `The alternate EDDL is left out: no valid position.`,
  `It is now the route the avionics and the EFB app get.`

  Open it in SkyDemon and check what it names. The EFB app's page **Plan**
  shows the fuel, the alternate and
  [the SID and the STAR](simbrief.md#the-sid-and-the-star) with the route, so
  its text has only what to check. [Why](rules.md#simbriefs-import)

- `SimBrief's changes of altitude are left out, as it isn't clear where on the way one is (NVO): set them in SkyDemon.`,
  or as `one can't be read (…)`,
  `they begin at another altitude than the plan`,
  `its route and its step climbs have different ones` or
  `its navlog is at other altitudes`

  The route is at the plan's first altitude all the way: set the others
  on its legs in SkyDemon. Also on the web planner. The balloon of a plan
  that came in by itself leaves out why:
  `SimBrief's changes of altitude are left out: set them in SkyDemon.` If SimBrief's own
  plan has them right, please report it with the log's line
  `simbrief: plan … as read: …`.
  [Why](rules.md#simbriefs-import)

- `Check it is the plan you want: …`, e.g.
  `the aircraft is on the ground 42 NM from EDDK, its departure`

  It is old or departs elsewhere: check it.
  [Why](rules.md#simbriefs-import)

- `The route has SkyDemon's Cessna 182, the first of its 2 aircraft of D-EXXA of type C182: pick yours in SkyDemon if it isn't.`,
  `… of its 2 aircraft of D-EXXA of type C182 the one your newest route has: …`,
  `… its only aircraft of D-EXXA of type C182 whose maximum takeoff weight fits SimBrief's.`,
  `… of its 2 aircraft of D-EXXA of type C182 whose maximum takeoff weight fits SimBrief's the one your newest route has: …`,
  `SimBrief plans with 1,400 kg maximum takeoff weight, your Cessna 182 in SkyDemon has 1,300 kg: check the aircraft.`,
  `SimBrief plans with 180 kt cruise airspeed, the closest of your Cessna 182 in SkyDemon is 140 kt: check the aircraft.`,
  `… its only aircraft of D-EXXA, of type C182, not SimBrief's TBM9: …`,
  `… No aircraft of its registration in SkyDemon: pick the aircraft in SkyDemon.`,
  `Payload: SkyDemon's defaults, as SimBrief's plan gives no payload.`,
  `Fuel: SkyDemon's default, as SimBrief's plan gives no block fuel.`,
  `SimBrief's fuel is more than the tanks hold: they are full, 200 L.`,
  `SimBrief's baggage is more than the baggage points hold: …`,
  `SkyDemon's aircraft has no seats: the passengers are left out.`,
  `1 passenger of SimBrief's has no seat in SkyDemon's aircraft: the weight is on Baggage.`,
  `SkyDemon's aircraft has no baggage loading point: the baggage is left out.`,
  `Fuel and payload: SkyDemon's defaults, as SimBrief's plan gives neither.`
  or `… gives them in units that can't be read.`,
  `SimBrief's plan gives no cruise airspeed, so the route names no cruise profile: …`

  Check the aircraft, its weights, cruise profile and load in SkyDemon.
  Where the maximum takeoff weight picks the wrong aircraft, or yours in
  SkyDemon is right, correct it in the airframe you saved in SimBrief.
  [Why](rules.md#simbriefs-import)

- `Takeoff weight 1,340 kg, your Diamond DA40D may have 1,150 kg: change the load.`
  or `… change the load or the aircraft.`

  The plan is saved, but too heavy for your SkyDemon aircraft: take less
  fuel, baggage or people in SimBrief and import again, or in SkyDemon.
  With `or the aircraft`, it may not be the one you fly, or isn't like the
  airframe you saved in SimBrief: pick yours in SkyDemon if it isn't. If
  the maximum or the empty weight is wrong, correct it in SkyDemon's
  aircraft. [Why](rules.md#simbriefs-import)

- `SimBrief's plan has no one aboard: the pilot's seat keeps SkyDemon's weight.`,
  `SimBrief's plan gives no empty weight: its first passenger is taken as the pilot.`
  or `SkyDemon's aircraft has no empty weight: SimBrief's first passenger is taken as the pilot.`,
  `SkyDemon's aircraft has no seat named the pilot's: Front left is taken as the pilot's.`,
  `SkyDemon's default has no pilot in Pilot: set your weight in SkyDemon.`,
  `The pilot's seat, Pilot, holds 160 kg: set your weight in SkyDemon.`

  Check who sits where in SkyDemon's weight and balance.
  [Why](rules.md#simbriefs-import)

- `SimBrief has no flight plan for your SimBrief user yet: generate one there first.`,
  `SimBrief doesn't know your SimBrief user: check the username or pilot ID in Settings… in the tray menu.`,
  `No SimBrief user set up: type it in Settings… in the tray menu.`,
  `Couldn't reach SimBrief: check the internet connection, then try again.`,
  `SkyDemon's Routes folder isn't there: … Save a route in SkyDemon once, or set the Routes folder in Settings… in the tray menu and restart SkyDemonConnect.`

  Do so, then try again.

- `Couldn't get your latest plan from SimBrief: …`,
  `Couldn't read your SimBrief user: …`,
  `No SimBrief user can be set up: Windows gives SkyDemonConnect no folder for its settings (%LOCALAPPDATA%).`

  It names the error: try again later, type the user in **Settings…**
  anew, or see **Open log**.

- `Your new SimBrief plan EDDK-EDLN is saved as SimBrief.flightplan: open it in SkyDemon.`

  It came in by itself: check it in SkyDemon.
  [Why](simbrief.md#new-plans-by-themselves)

- `SimBrief's plan EDDK-EDLN, made from your SkyDemon route, isn't imported: your route stays. Import latest SimBrief plan brings it in.`

  Nothing to do, unless you want SimBrief's route instead.
  [Why](simbrief.md#new-plans-by-themselves)

- `New SimBrief plans not imported` (the balloon's title), and why, as
  for an import, or
  `SkyDemon's Routes folder isn't there or can't be read. Save a route in SkyDemon once, or set the folder in Settings… in the tray menu and restart SkyDemonConnect. Import latest SimBrief plan then brings the plan in.`

  Do as it says there, then use **Import latest SimBrief plan**. If
  SimBrief blocks it, untick **Import new SimBrief plans** in
  **Settings…**.
  [Why](simbrief.md#new-plans-by-themselves)

- `SkyDemon saved EDDK-EDLN over your SimBrief plan EDDK-EDLE. Close it in SkyDemon, then import again.`,
  also with `an older route`, as `SimBrief plan saved over` (the title)

  Also on the EFB app's page **Plan**. SkyDemon had the file of the plan
  open with the route it held before. Do as it says; to fly the old
  route, save it under another name (**Save As**).
  [Why](rules.md#simbriefs-import)

- `SimBrief's plan … is already imported as SimBrief.flightplan, and you changed it in SkyDemon since (e.g. fuel or payload). Replace it with SimBrief's plan?`,
  `SimBrief.flightplan holds an older route, which SkyDemon saved over your SimBrief plan EDDK-EDLE. Replace it with SimBrief's plan?`;
  on the EFB app's page `You changed the imported plan in SkyDemon. Replace it?`,
  `SkyDemon saved an older route over the imported plan. Replace it?`

  **Replace with SimBrief's plan** (**Yes**) or **Keep mine** (**No**).
  [Why](rules.md#simbriefs-import)

- `… click here to open it in SkyDemon.`, `Open it in SkyDemon now?`

  Click the balloon, or **Yes**. Without it,
  [Windows opens the file with another program](simbrief.md#importing-from-simbrief).

- `Couldn't open SimBrief.flightplan: open it in SkyDemon yourself, from its Routes folder.`,
  `SkyDemon was opened too often in the last hour: open the plan there yourself`,
  `Not opened in flight, as SkyDemon would take the focus from MSFS.`

  Do so; in flight, try again once landed. **Open log** says why.

- `The question is no longer open, so nothing is replaced: import again.`,
  `Your latest SimBrief plan is being imported, so nothing is replaced: import again once it is done.`

  Import again.

- `… Your changed route is kept as SimBrief (your changes).flightplan.`

  Open it in SkyDemon to fly yours. [Why](rules.md#simbriefs-import)

- `Couldn't save the plan.`, `Couldn't keep your changes.`, then
  `Windows Security's Controlled folder access may have blocked it: …`

  Allow it in Controlled folder access, see
  [Windows warnings](install.md#windows-warnings), then import again.
  [Why](rules.md#simbriefs-import)

- `Couldn't save the plan to SkyDemon's Routes folder: …`,
  `Couldn't keep your changes, so SimBrief's plan isn't saved: …`

  See the error, e.g. close another program that has the file open, or
  let it be written again where it is read-only. Then import again.

- `SimBrief.flightplan keeps your changes: SimBrief's plan LOWI-LIPB isn't imported again, only a new one you generate there.`,
  `SimBrief.flightplan keeps the older route: SimBrief's plan LOWI-LIPB isn't imported again, only a new one you generate there.`;
  on the EFB app's page `Yours is kept.`

  Nothing to do: only a new plan you generate at SimBrief is imported. Import
  again to be asked again. [Why](rules.md#simbriefs-import)

- `SkyDemonConnect stopped unexpectedly` (the balloon's title),
  `SkyDemonConnect stopped unexpectedly in an earlier run. Unless the PC crashed or you ended it yourself, please report it with SkyDemonConnect.crash.log, next to SkyDemonConnect.log.`
  (or `… SkyDemonConnect.previous.log, next to SkyDemonConnect.log; the next start renames it SkyDemonConnect.previous-2.log.`)

  Nothing to do after a power cut, a blue screen or an end in Task
  Manager. Else please
  [report it](https://github.com/saschagrunert/skydemon-connect/issues/new/choose)
  with that file. [Why](rules.md#the-tray-and-the-log)

- `Not used in settings.txt: udp, line 2. Correct it with Open settings file in Settings…; Open log says why.`,
  `settings.txt couldn't be read, so this start uses the defaults: see Open log.`

  Correct the option, or line, it names, one option a line, e.g.
  `udp=127.0.0.1,192.168.1.23`, and start SkyDemonConnect again.
  [Why](rules.md#the-settings-file)

- `SkyDemonConnect doesn't write the GTN's flight plan: a folder in %PROGRAMDATA%\TDS\GTNXi is a link, …`,
  `Run as administrator, SkyDemonConnect doesn't write the GTN's flight plan, as other users may replace its folder. …`,
  `SkyDemonConnect doesn't write the GTN's flight plan: it can't tell whether the folders in %PROGRAMDATA%\TDS\GTNXi are safe to write to. …`,
  `The GTN's flight plan … belongs to another user of the PC, so the GTN may load their route: …`,
  `Writing the GTN flight plan keeps failing, so the GTN may not get the route: SkyDemonConnect tries again, less often. …`

  Do as it says. [Why](rules.md#the-tds-gtnxis-files)

- `C:\ProgramData\TDS\GTNXi\user.wpt isn't one SkyDemonConnect wrote for you, e.g. your own user waypoints, so the GTN names the route's points USRnnn. …`

  For the points' names in the GTN, move that file elsewhere and restart
  MSFS. To keep the waypoints in it, leave it: the route is the same.
  [Why](rules.md#the-tds-gtnxis-files)

- `From the next start of SkyDemonConnect: … Restart SkyDemonConnect now? SkyDemon loses the position for some seconds.`

  **Yes** applies the change now; in flight, choose **No** and restart
  it later. [Why](rules.md#the-settings-file)

- `SkyDemonConnect couldn't restart: start it yourself.`

  Do so; an antivirus may block it, see
  [Windows warnings](install.md#windows-warnings).

- `SkyDemonConnect is running from inside the zip or a temporary folder. …`

  Extract the zip, see [Where to put it](install.md#where-to-put-it).

- `unknown option -…` or `-… needs a value`, and so for each wrong
  option, with
  `SkyDemonConnect didn't start: take the option out, or correct it, in the shortcut's Target or where you typed it.`
  or, started by MSFS,
  `MSFS couldn't start SkyDemonConnect with this option of its entry in exe.xml. To mend it, start SkyDemonConnect yourself and tick Start with MSFS in Settings… of its tray menu.`

  Do as it says. Ticking it replaces the entry: set the other options it
  had in **Settings…**. The options are in
  [Options](reference.md#options). The options gone after v0.10.0, `-com`
  and `-baud`, do nothing, but for a line in the log; an empty `-udp` is
  `auto`.
  [Why](rules.md#the-tray-and-the-log)

- `SkyDemonConnect is already running. Its icon is in the system tray (click ^ if it is hidden).`,
  `SkyDemonConnect is already running; quit it to start it with these options. …`,
  `SkyDemonConnect is already running, but without a tray icon, e.g. in a console window, …`,
  `SkyDemonConnect v1.1.0 didn't start: process 1234 installs v1.2.0 right now. Start it again once that is done.`

  Use the copy running, or quit it first; for the last, wait a moment.
  [Why](rules.md#the-tray-and-the-log)

- `No flight plan for VATSIM: SkyDemon's aircraft has no registration for the callsign`,
  `… makes a callsign longer than the 7 characters of a flight plan`,
  `… the route has too many points for VATSIM's form`,
  `No plan for SimBrief: the route has too many points for SimBrief's dispatch page`,
  `No ICAO flight plan: …`

  Set the registration in SkyDemon, or split the route.
  [Why](rules.md#vatsims-form)

- `Copied the ICAO flight plan of …, … to …, off blocks at …. Paste it on your network's site, check it and file it there.`,
  with
  `SkyDemon doesn't tell the …: correct what stands in for it there.` and
  `It holds neither the persons on board nor the endurance (…): type them in there.`

  Do so, see
  [Filing on IVAO and other networks](flight-plans.md#filing-on-ivao-and-other-networks).
  [Why](rules.md#the-icao-flight-plan)

- `Couldn't copy the ICAO flight plan: another program is using the clipboard.`

  Click again; if it stays, quit clipboard managers and remote desktops.

- `Saved … in …: load it in MSFS's World Map.`, with
  `Its aerodromes are user waypoints until MSFS gives its airports: start a flight in MSFS once, then click Save route for MSFS again.`;
  `No flight plan for MSFS: …`, `Couldn't save the flight plan for MSFS: …`

  Do as it says; after 99 plans of a name, delete old ones in
  `SkyDemonConnect\Flight plans`. [Why](rules.md#msfss-flight-plans)

### In the settings window

A field or item greyed out says why, also in the tray menu.

- `updates are off`

  Set **Channel** to **Releases** or **Unstable**.

- `can't read the settings file`, at the top
  `The settings file isn't used: it can't be read, see the log.` or
  `The settings file isn't used: it is over 64 KB.`

  Correct `settings.txt` in Notepad, or delete it.
  [Why](rules.md#the-settings-file)

- `Not used in settings.txt: udp, line 2.`, at the top

  Correct the option, or line, it names with **Open settings file**; the
  log's `settings:` lines say why. [Why](rules.md#the-settings-file)

- `Only the tablet gets the position, not this PC: put 127.0.0.1, before its address.`

  Do so in **Tablet address** if SkyDemon runs on this PC too, e.g.
  `127.0.0.1,192.168.1.23`; else leave it.
  [Why](reference.md#sending-to-a-tablet)

- `development build`

  A copy built by hand never updates: use a release.

- `its program file isn't named SkyDemonConnect.exe`

  Rename it back. [Why](rules.md#updates)

- `other users of this PC may change its folder` (the balloon
  `Other users of this PC may change SkyDemonConnect's folder, and it runs as administrator: updates are off, and the log is in %LOCALAPPDATA%\SkyDemonConnect. Move the folder into your profile.`;
  the box
  `SkyDemonConnect starts with MSFS now, but other users of this PC may change it or its folder. …`
  or
  `SkyDemonConnect starts with Windows now, but other users of this PC may change it or its folder, …`),
  `its folder can't be written to`

  Move the folder into your profile, see
  [Run as administrator](reference.md#run-as-administrator).
  [Why](rules.md#updates)

- `can't find its own program file`

  Start `SkyDemonConnect.exe` again from its folder.

- `MSFS 2024 not found: start it once first`

  Do so, then open **Settings…** again.
  [Why](rules.md#start-with-msfs-and-windows)

- `-udp given at start`, and so for each option

  It goes first: start without it. [Why](rules.md#the-settings-file)

- `set in MSFS's entry: tick Start with MSFS`, then
  `saved: applies at MSFS's next start`

  Tick it, then restart MSFS. [Why](rules.md#start-with-msfs-and-windows)

- `OPENAIP_API_KEY is set, and goes before the openAIP key here.`

  Remove that variable from Windows to use the key you type.
  [Why](rules.md#openaips-names)

- `can't read simbrief-user.txt: see the log`, so `openaip-key.txt`

  Type it again. [Why](rules.md#the-settings-file)

- `Start with MSFS is set up differently: tick it to set it up for this copy.`,
  `Start with Windows runs another copy: tick it to run this one.`,
  `Start with Windows is turned off in Task Manager: tick it to turn it on.`,
  `Start with Windows runs this copy without the options it was started with: untick it and save, then tick it again, to save them as settings.`

  Do so, or leave it. [Why](rules.md#start-with-msfs-and-windows)

### In the log

What each line means is in
[The log, line by line](rules.md#the-log-line-by-line).

- `route: the G3000's hooks: dialog open (openPopup), …: found`

  As each starts, the avionics and the EFB app say whether they found
  what an update of MSFS may change: report one `not found`.

- `route: the G1000's error: …`,
  `route: the EFB app didn't start in MSFS: …`,
  `route: the route plugin didn't start in MSFS: …`

  An error of SkyDemonConnect's own in MSFS, mostly after an update of
  MSFS: report it, with the log, whose line `simconnect: connected to …`
  has MSFS's version and build.

- `route: the G1000's flight plan differs from the route: the pilot log follows it`,
  `route: the pilot log no longer follows the G1000's flight plan`

  Nothing to do: you changed the flight plan there, or loaded a route
  since. [Why](efb.md#the-avionics-flight-plan)

- `route: the EFB's pilot log: leaves out SimBrief's SID TESTA1N: the GPS flies to XX710`,
  `route: the EFB's pilot log: leaves out SimBrief's STAR …: flown elsewhere`,
  `route: the EFB's pilot log: has SimBrief's SID TESTA1N again`

  Nothing to do where you flew another one. If you flew this one, please
  report it with the log.
  [Why](efb.md#the-sid-and-the-star-without-the-avionics-plan)

- `skydemon: SkyDemon.exe listens on UDP port 49002`,
  `skydemon: SkyDemon.exe doesn't listen on UDP port 49002 or 4000 …`,
  `skydemon: flown without SkyDemon: not told of until it listens`,
  `skydemon: no SkyDemon runs on this PC`

  Whether the SkyDemon on this PC is connected, for the EFB app's page.
  Report the last while SkyDemon runs, or the first while it isn't
  connected.

- `route: the EFB's cockpit set-up: …`, `gdl90: weather: lookups: …`

  What the cockpit set-up did; why an airport nearby has no METAR.

- `aircraft: measured the cruise of "…": 4,500 ft: …`,
  `aircraft: the cruise measured of "…" isn't kept: …`,
  `aircraft: without the cruise measured: …`,
  `aircraft: measured.json is none of SkyDemonConnect's, so it is noted anew: …`

  The cruise of your flight, kept for **Create SkyDemon aircraft**. Where
  another program holds `measured.json`, the EFB app tries again for 10
  minutes; a file changed by hand so that it doesn't read starts anew.
  [Why](rules.md#the-flight-summed-up)

- `distances: takeoff at EDDP 26, 800 m, asphalt, level: needs 520 m, 280 m left`,
  `distances: your own for "…": takeoff 660 m, landing the handbook's`

  What the EFB app said of a runway, and what you entered.
  [Why](distances.md)

- `distances: your own for "…" aren't kept: …`,
  `distances: without your own: distances.json: …`,
  `distances: distances.json is none of SkyDemonConnect's, so it is noted anew: …`

  Another program may hold `distances.json`: the EFB app tries again each
  minute. A file changed by hand so that it doesn't read starts anew:
  enter yours again.

- `distances: no request for distances: …; the next ones for a minute aren't logged`

  Report it.

### On the planner's page

What [the planner in the browser](web.md) tells beside a flight's
figures. How they are made is in
[How the figures are made](web.md#how-the-figures-are-made).

- `This aircraft has no climb and descent figures in SkyDemon, so all of the way is counted as cruise. The flight takes more time and fuel.`,
  `This aircraft has no climb figures in SkyDemon, so its climb isn't counted. The flight takes more time and fuel.`,
  `This aircraft has no descent figures in SkyDemon, so cruise is counted up to the destination.`

  Give the aircraft its climb and descent in SkyDemon, by its handbook,
  save the route and open it again.

- `This aircraft has no ceiling in SkyDemon, so its climb rate at sea level is counted all the way up. The climb takes longer.`

  Set the aircraft's service ceiling in SkyDemon, save the route and open
  it again.

- `The route has no fuel. Counted with SkyDemon's usual fuel for this aircraft, 110.0 L.`,
  `The route has no fuel and no loads. Counted with full tanks, 148.0 L, and its usual loads.`,
  `The route has no people or baggage. Counted with SkyDemon's usual loads for this aircraft.`

  Set the fuel and the loads in the route's weight and balance in
  SkyDemon, and open it again.

- `Counted with SkyDemon's usual loads for this aircraft, not with SimBrief's.`

  The aircraft SimBrief planned with isn't open here, so its people and
  baggage have no places. Open its `.aircraft` file to count with them.

- `This aircraft has no place for Row 1 Left and Row 1 Right: their weight is on Front Passenger.`

  The aircraft picked has fewer seats than the route has people, or no
  place for baggage. Their weight counts, but not everybody can fly in it.

- `SkyDemon has no fuel for this aircraft, neither in the route nor in its tanks, so what is left isn't known.`

  Set the fuel in the route's weight and balance in SkyDemon, or the
  capacity of the aircraft's tanks, and open it again.

- `The elevation of the departure isn't known, so the climb is counted from sea level.`,
  `The elevation of the destination isn't known, so the descent is counted to 1,000 ft above sea level.`,
  `The elevations of both airfields aren't known, so the climb and the descent are counted from and to sea level.`

  The page has no airfield there. From a high one, the climb is shorter
  than counted.

- `Lands 51 min after sunset at EDFE (19:38Z). In Europe, VFR at night needs a flight plan.`

  Some of the flight is after the evening's civil twilight, or before the
  morning's. File a flight plan if you leave the vicinity of the airfield,
  or take off earlier.

- `The names and elevations of airfields are missing.`

  The page couldn't load its list of airfields. Tap **Load them again**:
  until then climb and descent are counted from and to sea level.

- `The planner didn't start. An extension of your browser may stop it. Open the page in another browser, or turn the extension off, then reload.`,
  `What you tap on this page doesn't get there.`

  Do so. Below the first stands what is known of the reason, e.g. a file
  that didn't come. If it stays in a browser without extensions,
  [report it](https://github.com/saschagrunert/skydemon-connect/issues/new?template=planner.yml)
  with that.

- `Something on this page went wrong (…).`

  An error of the page's own. Tap **Reload the page**: what you have open
  stays open. **Report it** opens the form for it: add the words in the
  brackets and what you did before.

- `There is a new version of this page.`

  A file of the version you have open isn't online any more. Tap **Reload
  the page**: what you have open stays open.

- `This browser can't run the planner.`

  It needs a browser of 2024 or newer, on an iPhone or iPad iOS 16 or
  iPadOS 16.

- `This tab is from a link and isn't kept.`,
  `Keep also replaces your … with what is in this tab.`,
  `Your oldest flights give way: …`,
  `Keep has no room for … of this tab.`,
  `Keep also takes its names of waypoints for all your routes.`

  Closing the tab loses what is in it. Tap **Keep** to have it among your
  last flights: [a link](web.md#from-the-share-sheet) keeps nothing by
  itself. The others say what that takes or changes of yours: a route or an
  aircraft the tab has another version of, the last flights there is no room
  for beside its own, and what waypoints are called. Nor does it keep more
  than five flights of the tab. To keep all as it is, don't tap **Keep**.
  The button waits while the page still opens the tab. Where the line changes
  as you tap it, another tab kept something meanwhile: read it, and tap again.

- `A link brings EDFE-EDKB. Open it in place of what is open here?`,
  `Open EDKB-EDFE in place of what is open here?`,
  `What is open here isn't kept on this device.`

  **Open** closes what is open in this tab. Your last flights stay on the
  start page. Where the page says the last as well, what is open would be
  lost: tap **Not now**, and **Keep** first, or open the other in a new tab.

- `This browser didn't keep it.`,
  `It may have no room left, or keep nothing in a private window. It is open until you close the tab.`

  You tapped **Keep** in the tab of a link. Nothing of yours has changed. In a
  private window, open the link in another one. Else make room, e.g. forget a
  flight on the start page, and tap **Keep** again.

- `This browser didn't keep the aircraft.`,
  `This browser didn't keep the names of waypoints.`,
  `This browser didn't keep what you entered.`,
  `It may have no room left. Tap Keep to try again.`

  You tapped **Keep** in the tab of a link, and the browser kept the tab's
  flights, but not all else. What it didn't keep is still in the tab: make
  room, and tap **Keep** again before you close it.

- `The files in this link can't be read.`,
  `No files came with this link.`,
  `This browser can't open the files in a link.`

  The first: it was cut short or changed on its way, as some apps do with a
  long link. If your own shortcut made it, check that it has all steps, [as
  here](web.md#from-the-share-sheet). Else have the link sent again another
  way, e.g. in a mail. The second: nothing stands behind its
  `#open=`. The third: that takes iOS or iPadOS 16.4 or newer. In any case you
  can save the files from SkyDemon's **Share** and open them with **Open
  SkyDemon files**.

- `Open-Meteo can't be reached from this page. It may be down, or a blocker in this browser keeps the page from it.`,
  `Open-Meteo doesn't answer.`,
  `Open-Meteo takes no more requests from this connection for now. Try again later.`,
  `This page has asked for many forecasts within the hour. It asks for this one at a tap.`

  No forecast came, and the figures stay as they are. Allow
  `api.open-meteo.com` in an ad blocker, or tap **Try again** later:
  others in your network may have used up what it gives away in an hour or
  a day.

- `The airfields' own forecast didn't come.`

  The wind and the air at the runways are those of the GFS model at a place up
  to 20 NM off. Tap **Forecast** and then **Get the newest** to ask again.

- `No METAR or TAF came`, `No other METAR or TAF came`

  metars.eu has none within 30 NM of your airfields, or can't be reached: all
  else is as without them. Allow `metars.eu` in an ad blocker, and tap
  **Forecast** and then **Get the newest** after 10 minutes, as the page asks
  for none before. None are shown for a flight later than some 30 hours
  ahead, nor before a forecast was added, nor is a METAR for a takeoff more
  than 3 hours away.

- `The forecast doesn't cover all of this flight now. The figures are in still air.`

  A route opened later goes elsewhere. Tap **Add forecast** again.

- `The route has no altitude. Counted at 4,500 ft.`

  Pick one under **Altitude**, or set it in SkyDemon.

- `1,500 ft on the first leg is less than 1,000 ft above the departure.`,
  `1,500 ft on the last leg is less than 1,000 ft above the destination.`,
  `The way is too short to get down to 1,000 ft above the destination.`,
  `14,500 ft is above this aircraft's ceiling of 13,900 ft in SkyDemon.`

  Check the altitude, or the aircraft's ceiling in SkyDemon. For the
  terrain on the way the page has [a hint](web.md#the-highest-ground).

- `The way at 9,500 ft is too short to get that high: the flight gets up to about 5,300 ft.`,
  `The way at 2,500 ft is too short to get that low: the flight gets down to about 5,900 ft.`

  The time and the fuel are of the flight as far as it gets. Plan these
  legs at an altitude nearer to the ones beside them, or pick one for all
  under **Altitude**.

- `The elevation of the alternate isn't known, so the descent there is counted to 1,000 ft above sea level.`

  The page has no airfield there. To a high one, the descent is shorter
  than counted.

- `1,500 ft on the way to the alternate is less than 1,000 ft above the destination.`,
  `1,500 ft on the way to the alternate is less than 1,000 ft above it.`,
  `The way to the alternate is too short to get down to 1,000 ft above it.`,
  `The flight to the alternate doesn't get up to 1,000 ft above it.`,
  `14,500 ft on the way to the alternate is above this aircraft's ceiling of 13,900 ft in SkyDemon.`

  Check the alternate's altitude, or the aircraft's ceiling in SkyDemon.
  An alternate without an altitude of its own goes with the one under
  **Altitude**. The page doesn't know the terrain on the way.

- `The alternate is the destination itself, so no fuel is counted to fly to another airfield.`

  Pick another alternate in SkyDemon, save the route and open it again.

- `The route has 2 alternates, but only the way to EDFM, the first, is counted.`,
  `The alternate of the route can't be read, so the way to it isn't counted.`,
  `Another alternate of the route can't be read, so the way to it isn't counted.`

  Set the alternate you mean in SkyDemon, as the only one, save the route
  and open it again.

- `The wind on the way to the alternate is too strong, so the fuel the flight needs isn't counted.`

  It leaves 10 kt or less over the ground, or blows faster across the track
  than the aircraft flies. Pick another altitude or alternate.

- `A route of this file is left out, as it can't be flown: …`,
  `2 routes of this file are left out, as they can't be flown: …`

  Open the file in SkyDemon, check the route named there and save it again.

- `The route is planned with the power "65 %", which the aircraft doesn't have: "Normal" is taken instead.`

  The cruise profile was renamed or removed: pick the one you fly under
  **Power**. With another power or aircraft picked, the page doesn't tell
  it.

- `SimBrief planned it for D-EXXX of type DA40. Open your aircraft from SkyDemon to see time and fuel.`,
  `SimBrief planned it for D-EXXX of type DA40, which none of your aircraft here is. Open its file to see time and fuel.`

  Open the `.aircraft` file, or a route planned with that aircraft.

- `Your Diamond DA40D (D-EXXX), as your only aircraft of type DA40: SimBrief planned it for D-EYYY of type DA40.`,
  `Your Cessna 172 (D-EXXX) has SimBrief's registration, but is of type C172, not DA40.`,
  `Your Diamond DA40D (D-EXXX), of your 2 aircraft with the registration D-EXXX the one whose maximum weight fits SimBrief's.`,
  `…the one closest to SimBrief's type DA40.`, `…the first of 2 of type DA40.`

  Which of your aircraft the plan is flown with. If it is the wrong one,
  pick another under **Aircraft**.

- `SimBrief's plan gives no cruise airspeed, so your aircraft's first cruise profile is taken.`

  Pick the one you fly under **Power**.

- `SimBrief's SID LAVAA5 and STAR HELNS5 are counted here. Load them in the avionics: SkyDemon's route is without them, so 12 NM shorter.`,
  `SimBrief's SID …: the way of the SID isn't counted here, as the plan doesn't tell its points. Load both in the avionics.`
  or
  `SimBrief's SID … isn't counted here, as the plan doesn't tell its points. Load it in the avionics.`,
  `Altitudes: FL60, FL70 from NVO, FL80 from SGB.`,
  `SimBrief's alternate EDFM is the route's alternate.`,
  `The alternate EDFM is left out: …`

  Load the SID and the STAR in the avionics, by
  [their points](simbrief.md#the-sid-and-the-star): the page has these under
  **Legs**. SkyDemon's own distance, time and fuel are without them. An
  alternate left out you can add in SkyDemon.

- `This route was made of a SimBrief plan: if that had a SID or a STAR, their way isn't in it.`

  So the time and the fuel, and the fuel left at the landing, are without
  that way. Import the plan itself to see which SID and STAR it has.

- `Added FL10 higher than the way there, for the other direction.`,
  `Added FL10 lower than the way there, for the other direction: check it against the ground.`,
  `Added at the flight levels of the way there: those for the other direction are too high or too low.`,
  `Added at the altitudes of the way there: check that they suit this direction.`,
  `Added without the SID and STAR of the way there.`

  What [a way back you added](web.md#compare) has otherwise than the way
  there, also once you picked another altitude: `…, without its SID, STAR and alternate`
  names what was left out. Pick another under **Altitude**, or change it in
  SkyDemon.

- `Direct line: airspace isn't checked.`

  [A quick flight](web.md#a-quick-flight) is the straight line between its
  airfields. Plan the way around airspace in SkyDemon, save the route, and
  open it here.

- `No airfield EDXX`

  No airfield in the page's data has that code. It takes the code
  [OurAirports](https://ourairports.com) has for the airfield, which for a
  small one may be another than SkyDemon's.

- `The way there has other people, baggage or fuel by now. To have them here, too, close this flight and add it again.`

  You opened the way there again after you added its way back, which keeps
  what it was made with.

- `SimBrief made this plan more than 12 hours ago: check that it is the one you fly.`

  If not, generate a new one in SimBrief and import it again.
