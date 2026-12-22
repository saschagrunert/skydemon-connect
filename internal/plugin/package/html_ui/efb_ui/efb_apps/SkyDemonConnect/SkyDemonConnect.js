/**
 * SkyDemonConnect's EFB app.
 *
 * Every few seconds it asks SkyDemonConnect on this PC for the route last
 * saved in SkyDemon, and shows it: the aircraft, the legs with their
 * altitudes, tracks and distances, and the fuel and payload planned.
 *
 * It sends the route to the avionics as the EFB's Send to Avionics does,
 * the fallback for avionics without a plugin of their own, such as the
 * GNS 430 and 530 of MSFS 2024: on the ground near its start right away,
 * otherwise, if saved during the flight, when the pilot taps Send. In an
 * aircraft whose G1000, G3000 or G3X Touch runs SkyDemonConnect's route
 * plugin, which loads routes itself, the G1000's and the G3000's with
 * their altitudes, it sends nothing.
 *
 * On the ground, Load puts SkyDemon's fuel and payload into the aircraft:
 * the fuel spread over its tanks by their capacity, each payload onto the
 * aircraft's station of the same kind, e.g. the pilot's seat.
 *
 * File on VATSIM asks SkyDemonConnect to open VATSIM's flight plan form,
 * filled in with the route, in the browser on the PC, and Plan in SimBrief
 * SimBrief's dispatch page, for the pilot's own SimBrief account.
 *
 * Create SkyDemon aircraft asks SkyDemonConnect to make a starter SkyDemon
 * aircraft of the aircraft in the sim, of its SimVars, in SkyDemonConnect's
 * own folder on the PC.
 *
 * Import latest SimBrief plan asks SkyDemonConnect to save the pilot's
 * latest SimBrief plan as a SkyDemon route on the PC, as its tray does,
 * which then comes here as the newest route.
 *
 * Use this route asks SkyDemonConnect to hand out another route of the
 * newest file, picked in the row of them, which then comes here too.
 *
 * Plain JavaScript like the route plugin: it uses the avionics framework
 * and the app registry the EFB already loaded (window.msfssdk,
 * window.EFB_API), so it needs no build. The EFB loads it as
 * efb_apps/<name>/<name>.js.
 */
(function () {
  "use strict";

  const sdk = window.msfssdk;
  const efb = window.EFB_API;
  if (!sdk || !sdk.DisplayComponent || !efb || typeof efb.use !== "function") {
    console.error("[SkyDemonConnect] no EFB, app not loaded");
    return;
  }

  // ---- shared: constants ----
  // Those of the parts the route plugin and the EFB app share, see
  // internal/plugin/src.

  // SkyDemonConnect writes the ID of these files here when it installs
  // them, and says when it installed others since MSFS started.
  const PLUGIN_ID = "@SKYDEMON_CONNECT_PLUGIN_ID@";
  const PLUGIN_HEADER = "Skydemonconnect-Plugin";
  // The header says this in place of an ID while an update of these files
  // waits for MSFS to close: a restart may come too soon for it. And this
  // while SkyDemonConnect, run as administrator, refuses the update, which
  // quitting MSFS doesn't change: its tray menu tells why, and its balloon
  // what to do.
  const PLUGIN_UPDATING = "updating";
  const PLUGIN_REFUSED = "refused";
  // Set in answers to the EFB app while the route plugin asks for routes:
  // in this aircraft then, as only one sim runs. It names the avionics the
  // plugin runs in, "1" for the G1000, see the EFB's avionicsLoading, and
  // the proof of an answer is of it, as of PLUGIN_HEADER: see proofOf.
  const G1000_HEADER = "Skydemonconnect-G1000";
  const POLL_MS = 3000;
  // Failed connections are costly for the sim's browser engine: ask less
  // often while SkyDemonConnect isn't running, from DOWN_POLLS failed
  // requests in a row on, when the MFD and the EFB app say so too. One or
  // two, e.g. as the instrument stalled, change nothing: see pollFailed.
  const RETRY_MS = 30000;
  const DOWN_POLLS = 3;
  // A request SkyDemonConnect doesn't answer fails after this.
  const FETCH_MS = 10000;
  // Where SkyDemonConnect tells openAIP's FIS at an airport whose data in
  // the sim has none, see openaipFis, and how long the cockpit set-up
  // waits for it at most: SkyDemonConnect answers within 5 s.
  const FIS_URL = "http://127.0.0.1:49080/fis";
  const FIS_MS = 8000;
  const METERS_PER_NM = 1852;
  const METERS_PER_FT = 0.3048;
  const EARTH_RADIUS_M = 6371008.8;
  // SkyDemon's aerodrome positions and the sim's differ by a few hundred
  // metres. position.AerodromeMatchM, as contract_internal_test.go checks.
  const AERODROME_MATCH_M = 1 * METERS_PER_NM;
  // How far an airport may be from the sim's nearest airport whose code
  // isn't one, e.g. a heliport's DE-0123, to be taken for SkyDemon's
  // aerodrome there: a helipad on the airfield, not a hospital's pad
  // near it. position.HelipadM, as contract_internal_test.go checks.
  const HELIPAD_M = 500;
  // A radio aid's and the sim's position agree closer, and every other
  // point is a waypoint only where it was placed on one: an IFR waypoint,
  // or a VFR reporting point the sim knows, published to the second.
  const NAVAID_MATCH_M = 0.25 * METERS_PER_NM;
  const FIX_MATCH_M = 0.1 * METERS_PER_NM;
  // Navaids and waypoints are looked for this far, so that the log tells
  // how far off the nearest one was, to tune the radii above.
  const FIX_SEARCH_M = 0.5 * METERS_PER_NM;
  // Of the navaids and waypoints within their radius the nearest is the
  // point's, unless one of a kind ranked before it is at most this much
  // farther: the sim's VOR and a waypoint on it may differ by a little.
  const FIX_TIE_M = 10;
  // A navaid or waypoint lookup the sim doesn't answer fails after this,
  // rather than hold up every one after it; an airport's after
  // AIRPORT_SEARCH_MS, as the sim may still load its data as a flight
  // starts, and the route can't do without its airports.
  const SEARCH_MS = 10000;
  const AIRPORT_SEARCH_MS = 60000;
  // The cockpit set-up looks for the airport at the route's start again
  // for at most this long, where the lookup as the route came found
  // none: see CockpitSetup.withDeparture.
  const SETUP_LOOKUP_MS = 20000;
  // After this many navaid or waypoint lookups of a route without an
  // answer, its later points aren't looked for.
  const MAX_TIMEOUTS = 2;
  // On the ground this close to its start, a route is loaded, or sent,
  // without asking.
  const NEAR_START_M = 5 * METERS_PER_NM;
  // A route starting this close to where the flight flown took off,
  // about an airfield's size, starts there, as the route flown: no
  // turnaround sets it up, see CockpitSetup.flewFrom. Not one from an
  // airfield a few NM away. The route the avionics took last is the
  // route flown within NEAR_START_M instead. A large airport's runway
  // may lie farther than this from the aerodrome's position.
  const TOOK_OFF_M = METERS_PER_NM;
  // The sim reports an aircraft without a position, e.g. one still being
  // placed as a flight starts, at 0°/0°: closer than this to it in both is
  // none, as position.NullIsland has it, which contract_internal_test.go
  // checks.
  const NULL_ISLAND_DEG = 1e-4;
  // Below this ground speed an aircraft on the ground taxis or stands,
  // rather than taking off, landing or touching and going, and from it
  // one off the ground flies, rather than being set down as a flight
  // starts: position.TaxiKnots, as contract_internal_test.go checks.
  const TAXI_KT = 30;
  // The cockpit set-up sets the autopilot's altitude preselector to whole
  // AP_STEP_FT, see CockpitSetup, and reads back what it set AP_VERIFY_MS
  // later: the altitude taken if within half a step, as an autopilot of
  // its own steps may round it. A key event fails after AP_SET_MS, should
  // the sim not answer it.
  const AP_STEP_FT = 100;
  const AP_VERIFY_MS = 2000;
  const AP_SET_MS = 10000;
  // The set-up reads each value back AP_VERIFY_MS after its own set
  // ended: those ended within this of a read back's start, well within
  // AP_VERIFY_MS, share it, see readBacks.
  const AP_READ_JOIN_MS = 250;
  // This long after the read back, the cockpit set-up reads each value it
  // set once more: an aircraft whose radios boot slower than the
  // avionics' power lasts, e.g. a TDS GTN, may put back its own a moment
  // later. One put back is set again, once, and read once more this long
  // after. So it does once more, of the radios' frequencies taken by
  // then, SETUP_LATE_RECHECK_MS after the read back: a GTN 650 may finish
  // booting, and put back its own, only after the first, within about a
  // minute of the set-up.
  const SETUP_RECHECK_MS = 10000;
  const SETUP_LATE_RECHECK_MS = 60000;
  // The preselector of index 1, which the key event sets without one.
  const AP_ALTITUDE = "AUTOPILOT ALTITUDE LOCK VAR:1";
  // The preselector's key event, see altitudeSet. Some autopilots take
  // it as one step towards the altitude: the G1000 NXi's, unless its
  // panel.xml sets alt-sel-compat="false" or it announces a KAP 140, and
  // the G3X Touch's, by 1000 ft where more than 999 ft away, else 100 ft,
  // in metres, as the G1000 NXi's PFD may show the altitude, by 500 and
  // 50 m; the first from the indicated altitude, while their selector
  // isn't set since they loaded. After a step they drop another until
  // they see the step's change, at most 250 ms.
  const AP_ALT_EVENT = "K:AP_ALT_VAR_SET_ENGLISH";
  // The cockpit set-up reads the preselector at once after its key event,
  // and, where not as set, ALT_READS times more, ALT_WAIT_MS apart, for an
  // aircraft slow to show it, and so that the next comes after a step's
  // lock: one that moved it, but not as set, gets it again, see
  // altitudeSet, at most as often as the thousands between the altitude
  // and what the first left, and ALT_SETS_MORE more, ALT_SETS_MAX in all.
  const ALT_READS = 3;
  const ALT_WAIT_MS = 500;
  const ALT_SETS_MORE = 12;
  const ALT_SETS_MAX = 60;
  // Black Square's Bonanza's KAS 297B altitude selector doesn't take the
  // preselector's key event: the cockpit set-up turns its knob instead,
  // by the aircraft's H events, see kasKnob, which it acts on only in
  // that aircraft, whose TITLE matches each of KAS_TITLE, UNCONFIRMED:
  // its circuit, KAS_CIRCUIT, of other aircraft too, and a missing
  // L:var, KAS_TEST, reading 0, tell no aircraft; and only while that
  // circuit is on and the self-test off. It turns at most KAS_MAX_TURNS
  // clicks, KAS_TURN_MS apart, for the gauge to keep up.
  const KAS_TITLE = [/black\s*_?square/i, /bonanza/i];
  const KAS_CIRCUIT = "CIRCUIT ON:61";
  const KAS_TEST = "L:var_AutopilotTest";
  const KAS_TURN_MS = 50;
  const KAS_MAX_TURNS = 50;
  // What the line of the autopilot's altitude adds, set by the knob.
  const KAS_BY_KNOB = " (KAS 297B, by its knob)";
  // The avionics have power, and with them the autopilot and the radios,
  // from this voltage of their bus on, as a 12 V system's battery has it.
  const AP_POWER_V = 10;
  // Cold and dark, once the avionics' power lasted this long, the cockpit
  // set-up sets them, see watchPower.
  const SETUP_POWER_MS = 5000;
  // Faster than this on the ground at the route's start, the aircraft
  // taxies out: the cockpit set-up sets nothing then, and the EFB app
  // checks the fuel and payload, see checkTaxi.
  const TAXI_OUT_KT = 5;
  // How far apart, in degrees of latitude and longitude, the starts of the
  // route set up and one that comes after it may be and still be the
  // same, see sameStart: some 100 m.
  const START_SAME_DEG = 0.001;
  // What a cockpit set-up did goes to SkyDemonConnect, the route plugin's
  // for the EFB app's page, the EFB app's own for the log, in at most
  // this many characters, UTF-16 code units, see setupDoneText: each of
  // 3 bytes at most in UTF-8, within what SkyDemonConnect takes,
  // routeserver's MaxSetupDone, as contract_internal_test.go checks.
  const SETUP_DONE_MAX = 1500;
  // The departure's frequencies in the sim go to SkyDemonConnect for the
  // log, see frequencyList, in at most this many characters, counted as
  // SETUP_DONE_MAX's are, within routeserver's MaxFreqs.
  const FREQS_MAX = 1000;
  // What the cockpit set-up logged of how it set the cockpit goes to
  // SkyDemonConnect for the log, see setupNote, in at most this many
  // characters, counted as SETUP_DONE_MAX's are, within routeserver's
  // MaxNotes.
  const SETUP_NOTES_MAX = 1000;
  // Waiting for the avionics' power this long, the cockpit set-up logs
  // what the aircraft's power signals say, see powerSignals: an aircraft
  // of its own electrical system may not tell its avionics' power by
  // MSFS's.
  const SETUP_SIGNALS_MS = 30000;
  // The frequencies the radios tune, in MHz, the ADF's in kHz: the
  // cockpit set-up tunes no other. One read back this close to what was
  // set was taken: the sim may keep a frequency of 8.33 kHz spacing as
  // its channel's.
  const COM_MIN_MHZ = 118;
  const COM_MAX_MHZ = 137;
  const NAV_MIN_MHZ = 108;
  const NAV_MAX_MHZ = 118;
  const ADF_MIN_KHZ = 190;
  const ADF_MAX_KHZ = 1750;
  const FREQ_TOLERANCE_MHZ = 0.004;
  const ADF_TOLERANCE_KHZ = 0.25;
  // Two COM values this close, in MHz, by the frequencies they tune, see
  // comFrequency, are the same frequency: the nearest two channels are
  // 8.33 kHz apart.
  const COM_SAME_MHZ = 0.0005;
  // The guard frequency, the emergency one, in MHz: COM2's standby where
  // the departure has no second ATIS, its active where it has neither an
  // ATIS nor an AWOS or ASOS, or without a known departure airport, see
  // frequencySteps.
  const GUARD_MHZ = 121.5;
  // The code a VFR flight squawks without one from ATC, by the start of
  // its departure's ICAO code, or of its region in the sim, see
  // transponderSteps: the USA's, with Alaska's, Hawaii's, Guam's, Puerto
  // Rico's and the US Virgin Islands', see INHG_PREFIXES, not its other
  // islands', Canada's and Europe's. The codes elsewhere aren't checked, so
  // none is set.
  /** @type {[string, number][]} */
  const VFR_CODES = [
    ["K", 1200],
    ["PA", 1200],
    ["PF", 1200],
    ["PO", 1200],
    ["PP", 1200],
    ["PH", 1200],
    ["PG", 1200],
    ["TJ", 1200],
    ["TI", 1200],
    ["C", 1200],
    ["E", 7000],
    ["L", 7000],
  ];
  // The codes that no ATC assigned, which the set-up sets its own over,
  // never over another: the VFR ones, 2000, an IFR flight's without one,
  // and 2200 and 0000, as an aircraft may start with.
  const FREE_CODES = [1200, 7000, 2000, 2200, 0];
  // The transponder's name on the MFD's line and in what wasn't taken, see
  // setupSummary.
  const XPDR_GROUP = "XPDR";
  // An altimeter read back this close to the QNH set, in hPa, took it:
  // half of 0.01 inHg, so that the avionics, in either unit, show it as
  // told, see qnhSteps.
  const QNH_TOLERANCE_HPA = 0.17;
  // The cockpit set-up sets a QNH from this to this, in hPa, never one
  // outside: see qnhSteps.
  const QNH_MIN_HPA = 900;
  const QNH_MAX_HPA = 1100;
  // The starts of the ICAO codes, and of the sim's regions, of the
  // airports whose QNH is given in inHg, the rest's in hPa, see qnhInHg:
  // the USA's, of the FAA's AIP, also Alaska's (PA, PF, PO, PP),
  // Hawaii's, Guam's and the Northern Marianas', the US Pacific islands',
  // the Marshall Islands', Micronesia's and Palau's, Puerto Rico's and
  // the US Virgin Islands'; Canada's; Mexico's; Japan's, also Okinawa's.
  // Belize's, by its AIP, and the Bahamas', whose METARs give inHg alone,
  // UNCONFIRMED by its AIP. Not Kiribati's (PL, PC), nor South Korea's,
  // whose AIP gives hPa, as do the rest of Central America's. In
  // full, the US fields of a prefix shared with others: American Samoa's,
  // NS as Samoa's, and Palmyra's, PL as Kiribati's.
  const INHG_PREFIXES = [
    "K",
    "PA",
    "PF",
    "PO",
    "PP",
    "PH",
    "PG",
    "PJ",
    "PM",
    "PW",
    "PK",
    "PT",
    "C",
    "TJ",
    "TI",
    "MM",
    "RJ",
    "RO",
    "MZ",
    "MY",
    "NSTU",
    "NSFQ",
    "NSAS",
    "PLPA",
  ];
  // The altimeters but the first that the cockpit set-up looks at, by
  // their index in the sim, see qnhOthers.
  const ALTIMETERS = [2, 3, 4];
  // Where an airport of no ICAO code, nor region in the sim, gives its QNH
  // in inHg, see qnhInHg, as [south, north, west, east] in degrees: the
  // USA with Alaska, and Canada, but for its far north-east, beside
  // Greenland, whose airports have ICAO codes; Mexico; Hawaii; and Puerto
  // Rico with the US Virgin Islands.
  const INHG_AREAS = [
    [24.4, 60, -180, -52],
    [60, 84, -168.5, -74],
    [18, 24.4, -118, -87],
    [18.5, 22.5, -161, -154.5],
    [17.6, 18.6, -68, -64.5],
  ];
  // The L:vars that hold whether an altimeter, from the first, is on STD,
  // as MSFS's own gauges and WT's G3000 keep it, and the first's
  // preselected setting then, in sixteenths of a hPa, as WT's G3000 keeps
  // it, and the standard pressure in hPa, which one on STD shows: see
  // baroStd and qnhSet. An altimeter on STD gets BARO_WAIT_MS to take
  // BAROMETRIC, see qnhSet.
  const BARO_STD_VARS = [1, 2, 3, 4].map(
    (n) => "L:XMLVAR_Baro" + n + "_ForcedToSTD",
  );
  const BARO_PRESELECT_VAR = "L:XMLVAR_Baro1_SavedPressure";
  const STD_HPA = 1013.25;
  const BARO_WAIT_MS = 500;
  // The MFD shows the cockpit set-up's summary in a line of 75 characters
  // at most, after "SkyDemonConnect: ".
  const SETUP_SUMMARY_MAX = 58;
  // How the route plugin's cockpit set-up starts what it did once it set
  // again what the route, saved again or another from the same start,
  // changed, and the line of its arrival presets: SkyDemonConnect's log
  // tells them by these, its routeserver.SetAgainHead and ArrivalHead, as
  // contract_internal_test.go checks.
  const SET_AGAIN_HEAD = "Cockpit set again";
  const ARRIVAL_HEAD = "Arrival ";
  // Why the cockpit set-up sets up with a tap on the EFB app's button,
  // SET_UP_NOW, before the time of the tap, see tapWhy: another set-up by
  // it, also where it sets the same, see routeserver.SetupTapped.
  const SET_UP_NOW = "Set up the cockpit now";
  const SET_UP_TAPPED = "set up with a tap at ";
  // What the set-up's state adds where it leaves a route alone, as that
  // starts where the flight just flown began, see CockpitSetup.heldUp.
  const SET_UP_FLOWN_TEXT = ". Tap " + SET_UP_NOW + " to set it up";
  // What a cockpit set-up says while it waits for the avionics' power,
  // and once it runs, the EFB app's own or a route plugin's, and how it
  // tells that it is yet to set again what the route changed, or to load
  // the fuel and payload, see CockpitSetup.pending: the EFB app's page
  // tells its steps by them.
  const SETUP_WAITS_TEXT = "Cockpit set-up waits for the avionics' power";
  const SETUP_RUNS_TEXT = "Cockpit set-up started";
  const AGAIN_YET_TEXT = "to set again what the route changed";
  const LOADS_YET_TEXT = "to load the fuel and payload";
  // How the line of the fuel and payload loaded starts, see loadedLine,
  // by which the EFB app's page tells them.
  const LOADED_LINE_START = "Fuel and payload, SkyDemon's: ";
  // What the EFB app has a route plugin do with a tap, see
  // routeserver.AskPluginPath: load the newest route, or set up the
  // cockpit.
  const DO_LOAD = "load";
  const DO_SETUP = "setup";
  // How the line of a value set again ends, see CockpitSetup.again, but of
  // one the sim's airport data changed.
  const CHANGED_WITH_ROUTE = ", changed with the route";
  // How a note for SkyDemonConnect's log starts that says which hooks
  // into the avionics or the EFB a script found, see keepHooks, rather
  // than what the cockpit set-up did: its routeserver.HooksNote, as
  // contract_internal_test.go checks.
  const HOOKS_NOTE = "hooks: ";
  // The fuel and payload go into the aircraft as loadPlan has them, for
  // the EFB app's Load and the cockpit set-up. A tank's name, as
  // SkyDemonConnect tells fuel by without the aircraft's tanks, of
  // flightplan.FuelWords, as contract_internal_test.go checks: never a
  // seat.
  const TANK_NAME =
    /fuel|tank|avgas|mogas|kraftstoff|treibstoff|carburant|combustible|brandstof/;
  // How long the sim may take to set the fuel or payload of a tank or a
  // station, taken as not set after it.
  const SET_MS = 10000;
  const LITRES_PER_GALLON = 3.785411784;
  const LITRES_PER_IMPERIAL_GALLON = 4.54609;
  const POUNDS_PER_KG = 2.20462262;
  // Fuel by mass, without the aircraft's fuel weight: Jet A's.
  const DEFAULT_LBS_PER_GALLON = 6.7;
  // What the aircraft holds may differ from what was set by this little.
  const FUEL_TOLERANCE_GAL = 0.2;
  // Fuel of less than this is none: what a tank's capacity rounded to
  // cents of a litre, as a SkyDemon aircraft keeps it, or a division
  // leaves, e.g. 0.0009 gal of 40 gal as 151.42 L. A tank with no more
  // is empty, and a load's tanks not holding that much more spill none.
  const TINY_GAL = 0.01;
  const PAYLOAD_TOLERANCE_LBS = 1;
  // SkyDemon's aircraft and the sim's differ by more than this part of the
  // larger mass or fuel capacity to be told apart, also for full tanks,
  // see fullTanks: by less, e.g. an empty weight with or without the oil
  // and the unusable fuel, a few kg of 800, or pounds and gallons
  // rounded, they are the same; a profile of another variant differs by
  // more, e.g. a maximum mass of 1280 kg for 1200 kg, 6 %.
  const CHECK_TOLERANCE = 0.02;
  // Fuel the engines off may burn in a minute of sim time, as an APU
  // does: gone faster, it was taken out, see CockpitSetup.lookLoads.
  const LOADS_BURN_GAL_MIN = 3;
  // The tanks of the legacy fuel system in the groups they are filled in,
  // the mains and centers first, each group by capacity, and how many of
  // the modular one's are looked at, which says nothing of their kind.
  const LEGACY_TANKS = [
    ["LEFT MAIN", "RIGHT MAIN", "CENTER", "CENTER2", "CENTER3"],
    ["LEFT AUX", "RIGHT AUX"],
    ["LEFT TIP", "RIGHT TIP"],
    ["EXTERNAL1", "EXTERNAL2"],
  ];
  const MAX_FUELSYSTEM_TANKS = 20;
  // The kinds of tank, by the words of a name: a SkyDemon fuel load's,
  // e.g. "Main Tanks", and a legacy tank's, e.g. "Left main tank", see
  // tankKinds. "Main" is the mains only, not the centers; the modular
  // fuel system's "Tank 3" is of none, as MSFS has no simvar of its
  // tanks' names.
  const TANK_KINDS = {
    main: /\bmains?\b/,
    center: /\b(cent(er|re)s?|ctr)\b/,
    aux: /\baux\w*\b/,
    tip: /\b(wing ?)?tips?\b/,
    external: /\b(ext|externals?|drop)\b/,
  };
  // A SkyDemon aircraft's loading point's name as SkyDemonConnect makes
  // it, see loadingPointName: at most this many characters, without those of
  // these spans of codes, aircraft.Invisible's, as
  // aircraft_internal_test.go checks.
  const MAX_POINT_NAME = 40;
  const INVISIBLE_SPANS = [
    [0x0000, 0x001f],
    [0x007f, 0x009f],
    [0x00ad, 0x00ad],
    [0x061c, 0x061c],
    [0x180e, 0x180e],
    [0x200b, 0x200f],
    [0x202a, 0x202e],
    [0x2060, 0x206f],
    [0xfeff, 0xfeff],
    [0xfff9, 0xffff],
    [0xe0000, 0xe007f],
  ];
  // The most engines whose fuel flow is summed, and payload stations
  // SkyDemonConnect takes for an aircraft it makes, as aircraft.Parse
  // does, and the cockpit set-up looks at.
  const MAX_ENGINES = 16;
  const MAX_STATIONS = 50;
  // In flight this close to the route's destination, in NM, a few minutes
  // before arrival, the cockpit set-up puts the destination's frequencies
  // on the COM radios' standby: see CockpitSetup.arrive.
  const ARRIVAL_PRESET_NM = 30;
  // The arrival presets try a destination this often at most where its
  // lookup fails, e.g. as the sim doesn't answer: see CockpitSetup.arrive.
  // So does the set-up without a route its search for the airport where
  // the aircraft stands, see CockpitSetup.airportRetry.
  const ARRIVAL_TRIES = 3;
  // The hPa of one inHg, for a METAR's altimeter setting in inHg alone,
  // see metarQnh.
  const HPA_PER_INHG = 33.8639;
  // The block times, see Blocks: taxiing starts above this ground speed,
  // the aircraft stands below it, for STAND_S to be on blocks.
  const MOVING_KT = 3;
  const STANDING_KT = 1;
  const STAND_S = 5;
  // Moving off after standing this long on blocks, the engines running,
  // may be taxiing out for the next flight, which its takeoff then starts,
  // or on after a long stop while taxiing in, e.g. at a runway crossing.
  const TURNAROUND_S = 120;
  // Of an aircraft whose engines tell nothing, e.g. an electric one, on
  // blocks this long still with the parking brake set, or STILL_S
  // without, is a turnaround, see Blocks.stillStand: not a stop at a
  // holding point.
  const PARKED_S = 30;
  const STILL_S = 300;
  // A takeoff counts once off the ground at TAXI_KT, or TAKEOFF_AGL_FT
  // high, not when the aircraft only settles as a flight starts:
  // helicopters climb before speeding up.
  const TAKEOFF_KT = TAXI_KT;
  const TAKEOFF_AGL_FT = 50;
  const SECONDS_PER_DAY = 86400;
  // The sim's UTC that went on by this much more or less than the sim's
  // time, in seconds, since the look before, was set: see
  // Blocks.followClock.
  const CLOCK_SET_S = 5;
  // ---- end shared: constants ----

  const ROUTE_URL =
    "http://127.0.0.1:49080/route?client=efb&plugin=" + queryValue(PLUGIN_ID);
  // A POST there, with the header, opens VATSIM's flight plan form, or
  // SimBrief's dispatch page, filled in with the route, in the PC's
  // browser. Web pages can't send it.
  const VATSIM_URL = "http://127.0.0.1:49080/vatsim";
  const SIMBRIEF_URL = "http://127.0.0.1:49080/simbrief";
  const FILE_HEADER = "Skydemonconnect-File";
  // ROUTE_PARAM, in such a POST, names the route of a file of several the
  // form is filled in with, by its number from 1, see FileOpener.pick:
  // without it, the route SkyDemonConnect hands out. MAX_ROUTE is the
  // highest it takes. REVISION_PARAM identifies the save the pilot saw.
  const ROUTE_PARAM = "route";
  const REVISION_PARAM = "revision";
  const MAX_ROUTE = 999;
  // A POST there, with the header, ROUTE_PARAM and REVISION_PARAM, has
  // SkyDemonConnect hand out that route of the file, to the avionics and
  // here, see FileOpener.use.
  const PICK_URL = "http://127.0.0.1:49080/pick-route";
  // A POST there, with the header, DO_PARAM and, for DO_LOAD, the route's
  // ID as WANTED_ID_PARAM, has the avionics' route plugin load the route or
  // set up the cockpit, see PluginAsker, which says so for ASKED_MS at
  // most: the plugin asks SkyDemonConnect every POLL_MS.
  const ASK_URL = "http://127.0.0.1:49080/ask-plugin";
  const DO_PARAM = "do";
  const WANTED_ID_PARAM = "id";
  const ASKED_MS = 15000;
  // Asked twice within this, SkyDemonConnect refuses the second.
  const ASK_EVERY_MS = 1000;
  // A POST there, with the header and the sim's aircraft as JSON, makes a
  // SkyDemon aircraft of it on the PC.
  const AIRCRAFT_URL = "http://127.0.0.1:49080/aircraft";
  // A POST there, with the header and the cruise measured as JSON, has
  // SkyDemonConnect keep it for the aircraft it makes, see LevelKeeper,
  // which waits KEEP_MS for an answer, and asks again every KEEP_RETRY_MS
  // without one, KEEP_TRIES times at most.
  const MEASURED_URL = "http://127.0.0.1:49080/measured";
  const KEEP_MS = 10000;
  const KEEP_RETRY_MS = 60000;
  const KEEP_TRIES = 10;
  // A POST there, with the header and without a body, imports the
  // pilot's latest SimBrief plan into SkyDemon's routes on the PC, as the
  // tray's Import latest SimBrief plan does.
  const IMPORT_URL = "http://127.0.0.1:49080/simbrief-import";
  // A POST there, with the header, ASK_PARAM the question's ID and
  // REPLACE_PARAM 1 or 0, answers an import's question, whether to replace
  // the pilot's changes to the plan SimBrief.flightplan holds already.
  const ANSWER_URL = "http://127.0.0.1:49080/simbrief-answer";
  const ASK_PARAM = "ask";
  const REPLACE_PARAM = "replace";
  // A POST there, with the header and without a body, turns the cockpit
  // set-up on, with SETUP_PARAM 1, or off, with 0, see CockpitSwitch, or
  // the fuel and payload in it, with SETUP_LOADS_PARAM alike:
  // SkyDemonConnect keeps both, and tells them with each answer.
  const SETUP_URL = "http://127.0.0.1:49080/cockpit-setup";
  const SETUP_PARAM = "on";
  const SETUP_LOADS_PARAM = "loads";
  // A POST there, with the header and the sim's METARs as JSON, hands them
  // to SkyDemonConnect, which sends them on with GDL90 while it says it
  // wants them, see SimWeather: MAX_METARS at most, each of MAX_METAR_TEXT
  // characters at most, as routeserver.MaxMETARs and fisb.MaxText take
  // them, as contract_internal_test.go checks. WEATHER_SET_PARAM names
  // the weather set they were looked up for, see SimWeather.handOver, and
  // WEATHER_NOTES_PARAM how the lookups went, for SkyDemonConnect's log,
  // WEATHER_NOTES_MAX characters at most, see roundNotes, as
  // weatherpost.MaxNotes takes them.
  const WEATHER_URL = "http://127.0.0.1:49080/weather";
  const WEATHER_SET_PARAM = "set";
  const WEATHER_NOTES_PARAM = "notes";
  const WEATHER_NOTES_MAX = 1000;
  const MAX_METARS = 30;
  const MAX_METAR_TEXT = 400;
  // The METARs are handed over every WEATHER_MS, and as the route or the
  // flight changes, WEATHER_RETRY_MS after a hand-over that failed: of the
  // route's aerodromes, of its alternate's, and of up to WEATHER_NEAR
  // stations, looked up at the airports nearest the aircraft within
  // WEATHER_NEAR_M, 50 NM, of the WEATHER_SEARCH nearest the sim's search
  // finds, the WEATHER_LOOKUPS nearest of those looked up at most; the
  // METARs of a hand-over are looked up for WEATHER_ROUND_MS at most.
  const WEATHER_MS = 300000;
  const WEATHER_RETRY_MS = 60000;
  // What the 429 of METARs handed over too often in the last hour says,
  // routeserver.ErrTooManyWeather's text; any other 429 is of one too
  // soon after the last.
  const TOO_MANY_METARS =
    "too many METARs handed over in the last hour: try again later";
  const WEATHER_NEAR = 10;
  const WEATHER_NEAR_M = 50 * METERS_PER_NM;
  const WEATHER_SEARCH = 50;
  const WEATHER_LOOKUPS = 30;
  const WEATHER_ROUND_MS = 60000;
  // The least of the round left for the search nearby: one that has no
  // answer within what is left fails, and a search session, which the
  // SDK can't end, would go with it.
  const WEATHER_NEARBY_MIN_MS = 1000;
  // The page's line of the nearest METAR, see SimWeather.nearest: of a
  // station within NEAREST_METAR_M, 30 NM, of those the hand-overs and
  // its own lookups found, which look up the METARs of up to NEAREST_NEAR
  // stations at the airports nearest the aircraft, of the NEAREST_LOOKUPS
  // nearest looked up at most, every NEAREST_METAR_MS, for
  // NEAREST_ROUND_MS at most, while the engines run. Each is kept
  // for NEAREST_KEEP_MS, NEAREST_KEPT at most; its text on the page
  // NEAREST_METAR_TEXT characters at most.
  const NEAREST_METAR_M = 30 * METERS_PER_NM;
  const NEAREST_METAR_MS = 60000;
  const NEAREST_NEAR = 3;
  const NEAREST_LOOKUPS = 15;
  const NEAREST_ROUND_MS = 20000;
  const NEAREST_KEEP_MS = 1800000;
  const NEAREST_KEPT = 30;
  const NEAREST_METAR_TEXT = 200;
  // What the 429 of a page being opened says, routeserver.ErrBeingOpened's
  // text, and of one opened a moment ago, ErrJustOpened's; any other 429
  // says why itself, e.g. that it was opened too often in the last hour.
  const BEING_OPENED = "being opened";
  const JUST_OPENED = "just opened";
  // What the 429 of an aircraft being made says, routeserver's
  // ErrBeingCreated's text, and of one made a moment ago, ErrJustCreated's;
  // any other 429 says why itself, e.g. that one was asked a moment ago.
  const BEING_CREATED = "being created";
  const JUST_CREATED = "just created";
  const BASE_URL = "coui://html_ui/efb_ui/efb_apps/SkyDemonConnect";
  // The route plugin asks for the first time 8 s after the flight has
  // started: the EFB waits longer, as contract_internal_test.go checks, so
  // as not to send a route the avionics are about to load.
  const AFTER_START_MS = 15000;
  // How long the route stays the route plugin's after an answer that no
  // longer says that it loads the routes, as SkyDemonConnect may have
  // just started again: until the plugin's next request, POLL_MS after
  // its last answer and NAME_MS more where it waited for a route's name,
  // and the app's own POLL_MS that tells it, as contract_internal_test.go
  // checks. Not a request of the plugin's that waited FETCH_MS for an
  // answer, nor an instrument that stalled: the app then takes over, see
  // Sender.update. Where the plugin stopped, the app takes over this much
  // after the first such answer, with its poll after.
  const PLUGIN_HOLD_MS = 11000;
  // What the page says meanwhile.
  const STARTED_TEXT = "Flight started: asking SkyDemonConnect for the route";
  // What the page says while the newest route is being sent, from its
  // lookup, which may take a minute or more, until the avionics took it.
  const SENDING_TEXT = "Sending to the avionics…";
  // What the page says of a route not sent, where nothing else is said.
  const NOT_SENT_TEXT = "Not sent to the avionics yet";
  // What the page says of a route saved during the flight, offered.
  const OFFERED_TEXT =
    "Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan";
  // Of the one the pilot picked of its file, see FileOpener.use.
  const PICKED_TEXT =
    "Not sent: the route you picked. Tap Send to avionics to replace the flight plan";
  // Why the cockpit set-up sets up a route sent with a tap on Send, for
  // the log and its state, see Sender.send.
  const TAPPED_WHY = "sent with a tap";
  // What a route plugin's cockpit set-up did changes as it reads its
  // values again: SETUP_LATE_RECHECK_MS after its read back at the
  // latest, SETUP_RECHECK_MS more where it set one again, and the
  // requests that tell it take a few seconds more. Its MFD's line changed
  // later than this, in seconds of the sim's time, is another set-up's,
  // see Sender.takeSetup. The reads again wait in real time, as
  // routeserver.SetupReadAgain counts it, this in the sim's: in a sim run
  // faster than real time, a late read again may be taken here for
  // another set-up, at its own time.
  const READ_AGAIN_S = 120;
  // What the line of a value read back off says in what a route plugin's
  // cockpit set-up did, as only a read again changes such a line: one not
  // taken, one changed meanwhile, one changed since, set again or not. As
  // routeserver.ReadBackOff, which contract_internal_test.go checks.
  const READ_BACK_OFF =
    /not taken| meanwhile| after it changed to | went back to /;
  // How long a request to open VATSIM's or SimBrief's page on the PC may
  // take: SkyDemonConnect answers once the browser started, which may take
  // long on a busy PC, and takes a form as being opened for as long, see
  // routeserver.OpeningFor, as contract_internal_test.go checks.
  const OPEN_MS = 120000;
  // How long making a SkyDemon aircraft may take: SkyDemonConnect asks
  // SimBrief, within routeserver.AircraftWait, which this is longer than,
  // as contract_internal_test.go checks. A tap within CREATE_AGAIN_MS of
  // one that made it does nothing, as SkyDemonConnect makes the same
  // aircraft once per formopen.OpenEvery, as contract_internal_test.go
  // checks.
  const AIRCRAFT_MS = 60000;
  const CREATE_AGAIN_MS = 5000;
  // What the page says of a tap on Load while the fuel and payload are
  // loaded again by themselves, as changed in SkyDemon.
  const LOADING_AGAIN_TEXT = "Being loaded again, as changed in SkyDemon";
  // Why the page offers Load where the set-up loaded a route's fuel and
  // payload that were changed since, see Sender.loadNeeded.
  const LOADS_CHANGED_TEXT =
    "SkyDemon's fuel and payload changed since the set-up";
  // How long importing the latest SimBrief plan may take: SkyDemonConnect
  // asks SimBrief and saves the route, within routeserver.ImportWait,
  // which this is longer than, as contract_internal_test.go checks.
  const IMPORT_MS = 90000;
  // How long the card asks an import's question: a little less than
  // routeserver.AnswerWait, within which SkyDemonConnect takes the answer,
  // so that a tap at the end still reaches it in time, as
  // contract_internal_test.go checks; not answered, the pilot's is kept.
  const ANSWER_MS = 110000;
  // A route whose facilities the sim didn't all find, as a search failed,
  // is looked up again after this, not with every answer, and after twice
  // as long with each failure again, up to LOOKUP_RETRY_MAX_MS.
  const LOOKUP_RETRY_MS = 30000;
  const LOOKUP_RETRY_MAX_MS = 300000;
  const NOTIFY_MS = 8000;
  // The title of SkyDemonConnect's warnings, see PcNotices.
  const NOTICE_TITLE = "SkyDemonConnect";
  // How long after loading the fuel and payload they are read back.
  const VERIFY_MS = 1000;
  // A send the avionics don't take in this fails, so that the sends
  // after it run.
  const SEND_MS = 60000;
  // How often the live log and the block times look at the aircraft.
  const TICK_MS = 1000;
  // A press is over after this at the latest, should the EFB tell neither
  // its end nor a click: the pages change by themselves only after it, see
  // SkyDemonConnectView.arrange. Long, as a finger may rest or drag the
  // page for seconds.
  const PRESS_MS = 10000;
  // The FIS where the aircraft flies, see FlightFis: asked for again
  // FIS_MOVED_M, 10 NM, or FIS_CLIMBED_FT on, every FIS_ASK_MS at most, 30
  // times an hour, of the 60 places routeserver's fisPerHour takes; once
  // FIS_RETRY_MS after a request without an answer, so 48 times at worst.
  // Without an answer the FIS found stays up to FIS_KEEP_M, 20 NM, on.
  const FIS_MOVED_M = 10 * METERS_PER_NM;
  const FIS_CLIMBED_FT = 1000;
  const FIS_ASK_MS = 120000;
  const FIS_RETRY_MS = 30000;
  const FIS_KEEP_M = 2 * FIS_MOVED_M;
  // How long the page says what a tap on a frequency did, see Tuner.
  const TUNED_SHOWN_MS = 10000;
  // The page's text is FONT_PX in a window of about 530 px, as narrow as
  // the EFB's may be, and larger in a wider one, a px for every
  // PX_PER_FONT_PX of its width, up to FONT_MAX_PX: as large as the EFB's
  // own text on its tablet, whose app area is 936 px wide, in portrait,
  // see SkyDemonConnectView.measure. The rest of STYLE's text is in em of
  // it.
  const FONT_PX = 24;
  const FONT_MAX_PX = 28;
  const PX_PER_FONT_PX = 33;
  // From this width of the app's area on, in px, the pages have two
  // columns, see SkyDemonConnectView.arrange: each as wide as the one
  // column of a window of about 530 px, with the margins between and
  // around them, see STYLE, at FONT_MAX_PX, which the text is from about
  // 910 px on. The tablet's portrait area has one. It is looked at again
  // at most every MEASURE_MS while shown, as the EFB's window may be
  // resized, and as the window or the EFB's panel says it was.
  const WIDE_PX = 1140;
  const MEASURE_MS = 1000;
  // Below this ground speed no times are worked out.
  const MIN_LIVE_KT = 30;
  // How quickly the fuel flow shown follows the engines': per second.
  const FLOW_SMOOTHING = 0.1;
  // A point counts as passed this close; after an early turn, once the
  // aircraft came within NEAR_NM of it and has since moved AWAY_NM on
  // along the next leg, within TRACK_DEG of its track, from where it came
  // nearest, more than an orbit or a hold short of it covers, e.g. turned
  // back short of the far point of an out-and-back; or, within NEAR_NM
  // too, once it is NEXT_LEG_NM nearer to the next leg than to its own.
  // It was passed when it came nearest, if within NEAR_NM.
  const PASS_NM = 0.5;
  const NEAR_NM = 2;
  const AWAY_NM = 3;
  const NEXT_LEG_NM = 0.5;
  const TRACK_DEG = 45;
  // A route picked up in the air starts on the one of the legs within
  // SAME_LEG_NM of the nearest whose track is within LEG_TRACK_DEG of the
  // aircraft's, else on the first of them, e.g. the first leg, not the
  // last, just after the takeoff of a round trip. Farther than NEAR_NM
  // from the leg flown, e.g. after a direct-to, the aircraft joins a later
  // leg it tracks along so, within SAME_LEG_NM, once it did for AWAY_NM:
  // an orbit, which sweeps every track, never does.
  const SAME_LEG_NM = 1;
  const LEG_TRACK_DEG = 60;
  // Farther than this from every leg, e.g. flying a SID or vectors, the
  // aircraft is off the route: a route picked up in the air there starts
  // at its first leg, and until the aircraft reached the route a point
  // counts as flown past, beyond it along its leg, only within this of
  // it, or tracking towards the next point, e.g. after a Direct-To, so
  // that a position far off, e.g. on a SID, passes none. The GPS's next
  // waypoint far along the route, without its last one before it, counts
  // only within this of its leg.
  const OFF_ROUTE_NM = 5;
  // The GPS's next waypoint moves the leg flown to it only once it is
  // within this of the aircraft's track, ahead of it, see Tracker.follow.
  const AHEAD_DEG = 90;
  // What the pilot log's last change of the leg flown says, for the log
  // on the PC, at most this many characters, see Tracker.note, and the
  // idents of the GPS's waypoints, see Tracker.gps: routeserver's MaxLeg
  // and MaxGPSIdent take them, as contract_internal_test.go checks.
  const LEG_NOTE_MAX = 300;
  const GPS_IDENT_MAX = 12;
  // Without the sim's track, the one moved along over this distance.
  const MOTION_NM = 0.1;
  // An indicated airspeed is made true by this much per foot of altitude,
  // the usual 2 % per 1000 ft, as for VATSIM's form, which
  // contract.test.js checks.
  const TAS_PER_FOOT = 0.02 / 1000;
  // What the EFB app measures of a flight, see Measured. Fuel on board that
  // falls at once by more than FUEL_DROP_GAL and FUEL_DROP_FLOW times what
  // the engines burn meanwhile was taken out, not burnt.
  const FUEL_DROP_GAL = 1;
  const FUEL_DROP_FLOW = 10;
  // Cruise is gathered by minutes of CRUISE_MINUTE_S of the sim's time,
  // none across a gap longer than CRUISE_GAP_S between two looks: level
  // within STEADY_FT, the next one's true airspeed and fuel flow within
  // these shares of those before. It is measured from CRUISE_MIN_S on.
  const CRUISE_MINUTE_S = 60;
  const CRUISE_GAP_S = 30;
  const CRUISE_MIN_S = 300;
  const STEADY_FT = 100;
  const STEADY_TAS = 0.03;
  const STEADY_FLOW = 0.1;
  // Fuel the tanks lost that is off by more than this factor from what the
  // engines' fuel flow says isn't the burn, and from FLOW_OFF of it on the
  // page says what the flow says.
  const FLOW_FACTOR = 2;
  const FLOW_OFF = 0.1;
  // Altitudes this close count as one, the longest measured, and a flight
  // has this many at most, as many as SkyDemonConnect takes, see
  // aircraft.MaxLevels: contract_internal_test.go checks both.
  const LEVEL_APART_FT = 250;
  const MAX_LEVELS = 8;
  // The flight is summed up this long after it landed at the earliest, so
  // that the last touchdown of a bounce counts.
  const LANDED_S = 5;
  // How much of the strings an aircraft made of the sim's sends, in
  // characters: SkyDemonConnect cuts them shorter.
  const MAX_SENT_TEXT = 200;
  // The version of the EFB API this app follows: 1.0.3's App.
  const EFB_API_VERSION = "1.0.3";

  /**
   * The rhumb line from one point to the next, as SkyDemon's legs are:
   * { nm, track }, the track true, in degrees.
   */
  function rhumbLine(a, b) {
    const rad = Math.PI / 180;
    const phi1 = a.lat * rad;
    const phi2 = b.lat * rad;
    const dPhi = phi2 - phi1;
    let dLambda = (b.lon - a.lon) * rad;
    if (Math.abs(dLambda) > Math.PI) {
      dLambda -= Math.sign(dLambda) * 2 * Math.PI;
    }
    const dPsi = Math.log(
      Math.tan(Math.PI / 4 + phi2 / 2) / Math.tan(Math.PI / 4 + phi1 / 2),
    );
    const q = Math.abs(dPsi) > 1e-12 ? dPhi / dPsi : Math.cos(phi1);
    const m = Math.sqrt(dPhi * dPhi + q * q * dLambda * dLambda);
    const track = (Math.atan2(dLambda, dPsi) / rad + 360) % 360;
    return { nm: (m * EARTH_RADIUS_M) / METERS_PER_NM, track };
  }

  /** A true track as magnetic where the sim knows the variation, 1 to 360. */
  function magnetic(track, lat, lon) {
    let out = track;
    let mag = false;
    if (sdk.MagVar && typeof sdk.MagVar.get === "function") {
      const v = sdk.MagVar.get(lat, lon);
      if (Number.isFinite(v)) {
        out = track - v;
        mag = true;
      }
    }
    const deg = Math.round((out + 360) % 360);
    return { deg: deg === 0 ? 360 : deg, mag };
  }

  /** A position as SkyDemon's user waypoints show: N5122.8 E01156.5. */
  function position(p) {
    const part = (v, pos, neg, digits) => {
      // In tenths of minutes first, so that 59.96' becomes the next degree.
      const tenths = Math.round(Math.abs(v) * 600);
      const deg = Math.floor(tenths / 600);
      const min = ((tenths - deg * 600) / 10).toFixed(1);
      return (
        (v >= 0 || tenths === 0 ? pos : neg) +
        String(deg).padStart(digits, "0") +
        min.padStart(4, "0")
      );
    };
    return part(p.lat, "N", "S", 2) + " " + part(p.lon, "E", "W", 3);
  }

  // ---- shared: requests ----
  /** An error's message, without the "Error: " of its text. */
  function errorText(e) {
    return (e && e.message) || String(e);
  }

  /** An error whose message is for pilots: see pilotText. */
  function pilotError(text) {
    const e = new Error(text);
    e.forPilot = true;
    return e;
  }

  /**
   * What pilots are told of an error: its message if made for them, see
   * pilotError, else late for one without an answer in time, else other.
   * The details of those go to the console.
   */
  function pilotText(e, other, late) {
    if (e && e.forPilot) {
      return e.message;
    }
    console.error("[SkyDemonConnect] " + errorText(e));
    return e && e.timedOut ? late : other;
  }

  /**
   * promise, rejected after ms if not settled by then, calling late first
   * if given.
   */
  function within(promise, ms, late) {
    let timer;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        if (late) {
          late();
        }
        const e = new Error("no answer in " + ms / 1000 + " s");
        e.timedOut = true;
        reject(e);
      }, ms);
    });
    return Promise.race([promise, timeout]).then(
      (v) => {
        clearTimeout(timer);
        return v;
      },
      (e) => {
        clearTimeout(timer);
        throw e;
      },
    );
  }

  /**
   * fetch with options, not cached, as { ok, status, headers, text, upTo,
   * discard }: the answer fails after ms, FETCH_MS unless given, and so does
   * reading its body with text, or upTo, see bodyUpTo, after as long
   * again. Either aborts the request then where the sim's browser engine
   * can, so that one that hangs doesn't stop the polls or keep its
   * connection open. discard lets go of a body that isn't read, for the
   * same reason.
   */
  function fetchWithin(url, options, ms = FETCH_MS) {
    const abort =
      typeof AbortController === "function" ? new AbortController() : null;
    const init = Object.assign({ cache: "no-store" }, options);
    if (abort) {
      init.signal = abort.signal;
    }
    const stop = () => abort && abort.abort();
    return within(fetch(url, init), ms, stop).then((resp) => ({
      ok: resp.ok,
      status: resp.status,
      headers: resp.headers,
      text: () => within(resp.text(), ms, stop),
      upTo: (max) => within(bodyUpTo(resp, max), ms, stop),
      discard: () => {
        if (resp.body && typeof resp.body.cancel === "function") {
          Promise.resolve(resp.body.cancel()).catch(() => {});
        } else {
          stop();
        }
      },
    }));
  }

  /**
   * Whether a route was saved before the flight started, at startedAt in
   * milliseconds since 1970, as its savedAt says. Without, as from an older
   * SkyDemonConnect, first says: whether it is the first route seen.
   */
  function savedBefore(route, startedAt, first) {
    return typeof route.savedAt === "number" && route.savedAt > 0
      ? route.savedAt < startedAt
      : first;
  }

  // What the MFD and the EFB app say while SkyDemonConnect doesn't answer,
  // as when it doesn't run or can't listen, or answers with an error. Most
  // pilots need to start it, and Start with MSFS then starts it from the
  // next time on. With SkyDemon routes off, it answers why it has no route
  // instead.
  const NO_ANSWER_TEXT =
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS";
  const ERROR_ANSWER_TEXT =
    "SkyDemonConnect answers with an error: see SkyDemonConnect.log";

  /**
   * The route of an answer of SkyDemonConnect's, ok or 404, as fetchWithin
   * gives it, with its body, as text: { route, reason, setup, loads,
   * setupDone, setupState, routeState, routeText, routeChosen, notices,
   * simFlight, weather, wanted, version }, route null for a 404, reason
   * then why, "" for none saved yet, also from an older SkyDemonConnect,
   * which says none; setup whether the cockpit set-up is on, as it is
   * unless the answer says it's off, also from an older one; loads alike
   * whether it loads the fuel and payload; setupDone, for the EFB app,
   * what the route plugin's set-up did, also with a 404, "" for nothing,
   * see CockpitSetup, and setupState what it does meanwhile or has yet to
   * do, see CockpitSetup.pending, e.g. that it waits for the avionics'
   * power, "" for nothing; routeState, for the EFB
   * app, what the route plugin did with the route, see pluginRouteText,
   * and routeText what the MFD said of it, "" for nothing, also without a
   * route, and routeChosen whether the pilot had it load the route, see
   * SkyDemonConnectRoutePlugin.chose; notices, for the EFB app, what
   * SkyDemonConnect tells the pilot, see noticesOf, none for none;
   * simFlight, the flight the sim runs, see simFlightOf, null for none,
   * also from an older SkyDemonConnect; weather, for the EFB app, the set
   * of the sim's METARs SkyDemonConnect wants, see weatherSetOf and
   * SimWeather, 0 while it wants none; wanted, for the route plugin, what
   * the pilot tapped for it on the EFB app's page, see wantedOf, null for
   * nothing; version, SkyDemonConnect's, e.g. "v0.9.1-31-gbcaddc6", "" for
   * none. A route that can't be read throws, also JSON that isn't one, of
   * two points or more, which the scripts would otherwise fail on at each
   * answer, unsaid.
   */
  function routeOf(resp, body) {
    if (resp.ok) {
      const route = JSON.parse(body);
      if (
        !route ||
        typeof route !== "object" ||
        !Array.isArray(route.points) ||
        route.points.length < 2
      ) {
        throw new Error("not a route of two points or more");
      }
      return {
        route,
        reason: "",
        setup: route.cockpitSetup !== false,
        loads: route.cockpitLoads !== false,
        setupDone: textOf(route.cockpitSetupDone),
        setupState: textOf(route.cockpitSetupState),
        routeState: textOf(route.routeState),
        routeText: textOf(route.routeText),
        routeChosen: route.routeChosen === true,
        notices: noticesOf(route.notices),
        simFlight: simFlightOf(route.simFlight),
        weather: weatherSetOf(route.gdl90Weather),
        wanted: wantedOf(route.wanted),
        version: textOf(route.version),
      };
    }
    let reason = "";
    let setup = true;
    let loads = true;
    let setupDone = "";
    let setupState = "";
    /** @type {ServerNotice[]} */
    let notices = [];
    /** @type {number | null} */
    let simFlight = null;
    let weather = 0;
    /** @type {ServerWanted | null} */
    let wanted = null;
    let version = "";
    try {
      const why = JSON.parse(body);
      if (why && typeof why.reason === "string") {
        reason = why.reason;
      }
      setup = !why || why.cockpitSetup !== false;
      loads = !why || why.cockpitLoads !== false;
      if (why) {
        setupDone = textOf(why.cockpitSetupDone);
        setupState = textOf(why.cockpitSetupState);
        notices = noticesOf(why.notices);
        simFlight = simFlightOf(why.simFlight);
        weather = weatherSetOf(why.gdl90Weather);
        wanted = wantedOf(why.wanted);
        version = textOf(why.version);
      }
    } catch (e) {
      console.log("[SkyDemonConnect] no reason: " + errorText(e));
    }
    return {
      route: null,
      reason,
      setup,
      loads,
      setupDone,
      setupState,
      routeState: "",
      routeText: "",
      notices,
      simFlight,
      weather,
      wanted,
      version,
    };
  }

  /**
   * v, an answer's wanted, what the pilot has the route plugin do from the
   * EFB app's page: null for nothing, or none it knows.
   * @param {any} v
   * @returns {ServerWanted | null}
   */
  function wantedOf(v) {
    return v && (v.do === DO_LOAD || v.do === DO_SETUP)
      ? { do: v.do, route: textOf(v.route) }
      : null;
  }

  /**
   * v, an answer's simFlight, the flight the sim runs as SkyDemonConnect
   * counts them, one more with each it starts running, also one MSFS
   * restarted, which passes no menu: null for none, as while none runs,
   * or one that isn't a whole number above 0.
   * @param {unknown} v
   * @returns {number | null}
   */
  function simFlightOf(v) {
    return Number.isInteger(v) && /** @type {number} */ (v) > 0
      ? /** @type {number} */ (v)
      : null;
  }

  /**
   * Whether the sim restarted the flight, by simFlight, an answer's, see
   * simFlightOf, and seen, the last seen in this flight, null for none:
   * a higher one, not the first seen, nor one without, nor a lower or
   * the same one, of a new session with MSFS, which counts from 1 again,
   * e.g. of a SkyDemonConnect started anew.
   * @param {number | null} seen
   * @param {number | null} simFlight
   */
  function simRestarted(seen, simFlight) {
    return seen !== null && simFlight !== null && simFlight > seen;
  }

  /**
   * v, an answer's gdl90Weather, the set of the sim's METARs
   * SkyDemonConnect keeps while it wants them, one more each time it
   * dropped them all: 0, wanted none, for one that isn't a whole number
   * above 0.
   * @param {unknown} v
   */
  function weatherSetOf(v) {
    return Number.isInteger(v) && /** @type {number} */ (v) > 0
      ? /** @type {number} */ (v)
      : 0;
  }

  /** v if a string, else "". */
  function textOf(v) {
    return typeof v === "string" ? v : "";
  }

  /**
   * v, an answer's notices, as [{ id, text, warning }], those that are
   * one, of a whole id above 0, a text and whether it warns: none if v
   * isn't a list.
   * @param {unknown} v
   * @returns {ServerNotice[]}
   */
  function noticesOf(v) {
    if (!Array.isArray(v)) {
      return [];
    }
    /** @type {ServerNotice[]} */
    const out = [];
    for (const n of v) {
      if (!n || typeof n !== "object") {
        continue;
      }
      const { id, text, warning } =
        /** @type {{ id?: unknown, text?: unknown, warning?: unknown }} */ (n);
      if (
        Number.isInteger(id) &&
        /** @type {number} */ (id) > 0 &&
        typeof text === "string" &&
        text !== ""
      ) {
        out.push({
          id: /** @type {number} */ (id),
          text,
          warning: warning === true,
        });
      }
    }
    return out;
  }

  /**
   * What to say of an answer, as fetchWithin gives it, of a
   * SkyDemonConnect that installed other files than these since MSFS
   * started, what of them, e.g. "plugin", to be updated: "" for none, also
   * without an ID, e.g. for a linked package. While an update waits for
   * MSFS to close, a restart may come too soon for it: quitting doesn't.
   * Neither does where SkyDemonConnect, run as administrator, refuses it:
   * its tray menu tells why, and its balloon what to do.
   */
  function updatedText(resp, what) {
    const installed = resp.headers.get(PLUGIN_HEADER);
    if (!installed || installed === PLUGIN_ID) {
      return "";
    }
    let todo = "restart MSFS";
    if (installed === PLUGIN_UPDATING) {
      todo = "quit MSFS";
    } else if (installed === PLUGIN_REFUSED) {
      todo = "see its tray menu";
    }
    return "SkyDemonConnect was updated: " + todo + " to update its " + what;
  }

  // SkyDemonConnect writes its token here when it installs the package,
  // and proves with each answer that it is the copy that did, and that the
  // answer is as it sent it: with the HMAC, keyed with the token, of the
  // request, with the nonce it carries, and of the answer, see proofOf, in
  // this header. Another program listening on its port, e.g. while it
  // doesn't run, can't, also not with a proof SkyDemonConnect gave it for
  // the request, which is of SkyDemonConnect's answer only. Its answers are
  // refused, as are those of a SkyDemonConnect from before the token,
  // which proves nothing, e.g. one run again after an update, which leaves
  // the newer package alone, and from before the proof was of the answer,
  // whose proof is of the nonce only. Left as it is, in a package
  // SkyDemonConnect didn't install, e.g. a linked one, nothing is checked.
  const TOKEN = "@SKYDEMON_CONNECT_TOKEN@";
  const PROOF_HEADER = "Skydemonconnect-Proof";
  const NONCE_PARAM = "nonce";
  // A proof as SkyDemonConnect sends it: an HMAC-SHA256 in hex.
  const PROOF_FORM = /^[0-9a-f]{64}$/;
  // The longest body of an answer whose proof is checked, in bytes:
  // routeserver.MaxProven, which SkyDemonConnect never exceeds, far more
  // than a route's. Another program's longer one, which would hold up the
  // sim while it is read and hashed, isn't.
  const MAX_PROVEN = 262144;
  const NOT_OURS_TEXT =
    "Another program or an older SkyDemonConnect answers: routes not taken";

  // SHA-256's round constants.
  const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  /** x rotated right by n bits, of 32. */
  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  /**
   * The SHA-256 of bytes, an array or a typed array of numbers from 0 to
   * 255, as an array of 32 of them: the sim's browser engine may have no
   * crypto.subtle. In typed arrays and plain variables, as each answer is
   * hashed, also in an engine without a JIT.
   */
  function sha256(bytes) {
    const h = new Int32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
      0x1f83d9ab, 0x5be0cd19,
    ]);
    // Padded to whole blocks of 64 bytes, its length in bits at the end,
    // in 8 bytes, of which the upper 4 are 0 for any text here.
    const n = bytes.length;
    const m = new Uint8Array(Math.ceil((n + 9) / 64) * 64);
    m.set(bytes);
    m[n] = 0x80;
    const bits = n * 8;
    m[m.length - 4] = bits >>> 24;
    m[m.length - 3] = (bits >>> 16) & 0xff;
    m[m.length - 2] = (bits >>> 8) & 0xff;
    m[m.length - 1] = bits & 0xff;
    const w = new Int32Array(64);
    for (let at = 0; at < m.length; at += 64) {
      for (let i = 0; i < 16; i++) {
        const j = at + i * 4;
        w[i] = (m[j] << 24) | (m[j + 1] << 16) | (m[j + 2] << 8) | m[j + 3];
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let a = h[0];
      let b = h[1];
      let c = h[2];
      let d = h[3];
      let e = h[4];
      let f = h[5];
      let g = h[6];
      let k = h[7];
      for (let i = 0; i < 64; i++) {
        const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (k + s1 + ch + SHA256_K[i] + w[i]) | 0;
        const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        k = g;
        g = f;
        f = e;
        e = (d + t1) | 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + s0 + maj) | 0;
      }
      h[0] += a;
      h[1] += b;
      h[2] += c;
      h[3] += d;
      h[4] += e;
      h[5] += f;
      h[6] += g;
      h[7] += k;
    }
    const out = [];
    for (let i = 0; i < 8; i++) {
      const x = h[i];
      out.push(x >>> 24, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff);
    }
    return out;
  }

  /**
   * The bytes of text in UTF-8, as SkyDemonConnect sends answers, and of
   * tokens and nonces, which are ASCII. Text decoded from UTF-8 has no
   * lone surrogate, which this would encode as a character of its own.
   */
  function utf8Bytes(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      // A pair of surrogates is one character above 0xffff.
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
        const low = s.charCodeAt(i + 1);
        if (low >= 0xdc00 && low < 0xe000) {
          c = 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00);
          i++;
        }
      }
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >>> 6), 0x80 | (c & 0x3f));
      } else if (c < 0x10000) {
        out.push(0xe0 | (c >>> 12), 0x80 | ((c >>> 6) & 0x3f));
        out.push(0x80 | (c & 0x3f));
      } else {
        out.push(0xf0 | (c >>> 18), 0x80 | ((c >>> 12) & 0x3f));
        out.push(0x80 | ((c >>> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  /**
   * bytes, an array of numbers from 0 to 255, decoded from UTF-8 as text,
   * as SkyDemonConnect sends it: a byte that starts no character, or one
   * cut short, becomes U+FFFD.
   */
  function utf8Text(bytes) {
    const units = [];
    const more = (i) => i < bytes.length && (bytes[i] & 0xc0) === 0x80;
    let i = 0;
    while (i < bytes.length) {
      const b = bytes[i];
      let c = b;
      let n = 1;
      if (b >= 0xc2 && b < 0xe0 && more(i + 1)) {
        c = ((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
        n = 2;
      } else if (b >= 0xe0 && b < 0xf0 && more(i + 1) && more(i + 2)) {
        c = ((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6);
        c |= bytes[i + 2] & 0x3f;
        n = c < 0x800 || (c >= 0xd800 && c < 0xe000) ? 0 : 3;
      } else if (b >= 0xf0 && b < 0xf5 && more(i + 1) && more(i + 2)) {
        c = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12);
        c |= ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
        n = more(i + 3) && c >= 0x10000 && c <= 0x10ffff ? 4 : 0;
      } else if (b >= 0x80) {
        n = 0;
      }
      if (n === 0) {
        c = 0xfffd;
        n = 1;
      }
      i += n;
      if (c > 0xffff) {
        c -= 0x10000;
        units.push(0xd800 | (c >>> 10), 0xdc00 | (c & 0x3ff));
      } else {
        units.push(c);
      }
    }
    let text = "";
    for (let at = 0; at < units.length; at += 4096) {
      text += String.fromCharCode.apply(null, units.slice(at, at + 4096));
    }
    return text;
  }

  /** bytes, an array or a typed array, in lowercase hex. */
  function hex(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
      out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    }
    return out;
  }

  /** The HMAC-SHA256 of the text msg, keyed with key, in hex. */
  function hmacSha256(key, msg) {
    let k = utf8Bytes(key);
    if (k.length > 64) {
      k = sha256(k);
    }
    while (k.length < 64) {
      k.push(0);
    }
    const inner = sha256(k.map((b) => b ^ 0x36).concat(utf8Bytes(msg)));
    return hex(sha256(k.map((b) => b ^ 0x5c).concat(inner)));
  }

  /**
   * A nonce for a request: 16 random bytes in hex, from the sim's crypto
   * where it has one.
   */
  function newNonce() {
    const bytes = [];
    const c = window.crypto;
    if (c && typeof c.getRandomValues === "function") {
      const a = new Uint8Array(16);
      c.getRandomValues(a);
      a.forEach((b) => bytes.push(b));
    } else {
      for (let i = 0; i < 16; i++) {
        bytes.push(Math.floor(Math.random() * 256));
      }
    }
    return hex(bytes);
  }

  /**
   * s, as a string, with each lone surrogate U+FFFD, as a browser
   * encodes it in a URL, and encodeURIComponent throws on it; a pair of
   * them is one character. Of no constant, as queryValue, which calls it,
   * makes the constants' URLs before this part's constants are.
   */
  function wellFormed(s) {
    return String(s).replace(
      /[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g,
      (c) => (c.length === 2 ? c : "\ufffd"),
    );
  }

  /**
   * s as a value of a URL's query: each character but RFC 3986's
   * unreserved ones percent-encoded, also the ! ' ( ) * that
   * encodeURIComponent leaves, of which the sim's browser engine encodes
   * at least ' itself, a lone surrogate as U+FFFD. A request it changed
   * so would name another target than the one hashed, see sentAs, and
   * fail its proof.
   */
  function queryValue(s) {
    return encodeURIComponent(wellFormed(s)).replace(
      /[!'()*]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
  }

  // What the sim's browser engine, Coherent GT, may percent-encode, or
  // drop, of an http:// URL's path and query, as the WHATWG URL parser
  // does: control characters, the space, " ' < > and those beyond ASCII,
  // a pair of surrogates one character, and \ ^ ` { | }, which it may
  // leave. Encoded, each stays so: none is unreserved, which a parser may
  // decode again.
  const ENCODED_BY_ENGINE =
    /[\ud800-\udbff][\udc00-\udfff]|[^\x21-\x7e]|["'<>\\^`{|}]/g;

  /**
   * url, an http:// one, as the sim's browser engine sends it, without a
   * fragment, which isn't sent, and with each character the engine may
   * encode, see ENCODED_BY_ENGINE, percent-encoded in UTF-8, a lone
   * surrogate as U+FFFD: what it is asked for is then the target hashed,
   * see targetOf, also of a text no query value encoded so, see
   * queryValue.
   */
  function sentAs(url) {
    const at = url.indexOf("#");
    const whole = wellFormed(at < 0 ? url : url.slice(0, at));
    const target = targetOf(whole);
    return (
      whole.slice(0, whole.length - target.length) +
      target.replace(ENCODED_BY_ENGINE, (c) =>
        utf8Bytes(c)
          .map((b) => "%" + (b < 16 ? "0" : "") + b.toString(16).toUpperCase())
          .join(""),
      )
    );
  }

  /** url with nonce as its query parameter NONCE_PARAM. */
  function withNonce(url, nonce) {
    return url + (url.indexOf("?") < 0 ? "?" : "&") + NONCE_PARAM + "=" + nonce;
  }

  /**
   * The target of url, an http:// one, as its request names it: its path
   * and query.
   */
  function targetOf(url) {
    return url.replace(/^[a-z]+:\/\/[^/?]*/, "");
  }

  /**
   * The proof of an answer, keyed with key, as routeserver.Proof makes it:
   * the HMAC-SHA256 of the request's method and target, the answer's
   * status, its headers PLUGIN_HEADER and G1000_HEADER, "" without, and
   * the SHA-256 of its body, bytes, see bodyUpTo, in hex, a line each.
   */
  function proofOf(key, method, target, resp, bytes) {
    const lines = [method, target, String(resp.status)];
    for (const name of [PLUGIN_HEADER, G1000_HEADER]) {
      lines.push(resp.headers.get(name) || "");
    }
    lines.push(hex(sha256(bytes)));
    return hmacSha256(key, lines.join("\n"));
  }

  /**
   * The body of resp, a fetch's answer, as { text, bytes }, the bytes an
   * array or a typed array, or null once it is longer than max bytes.
   * Where the sim's browser engine streams the body, it stops reading
   * there; else it reads it whole, as text, which only an answer that told
   * a length of at most max may be read with, see mayBeProven, and encodes
   * it again.
   */
  async function bodyUpTo(resp, max) {
    const reader =
      resp.body && typeof resp.body.getReader === "function"
        ? resp.body.getReader()
        : null;
    if (!reader) {
      const text = await resp.text();
      const bytes = utf8Bytes(text);
      return bytes.length > max ? null : { text, bytes };
    }
    // The chunks, put together once all are read.
    const chunks = [];
    let length = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        const bytes = new Uint8Array(length);
        let at = 0;
        for (const c of chunks) {
          bytes.set(c, at);
          at += c.length;
        }
        return { text: utf8Text(bytes), bytes };
      }
      if (length + chunk.value.length > max) {
        Promise.resolve(reader.cancel()).catch(() => {});
        return null;
      }
      chunks.push(chunk.value);
      length += chunk.value.length;
    }
  }

  /** Whether no token was installed, see TOKEN: nothing is checked. */
  function tokenless() {
    return TOKEN === "@SKYDEMON_CONNECT_" + "TOKEN@";
  }

  /**
   * Whether resp, as fetchWithin gives it, may be SkyDemonConnect's, so
   * that its body is read: with a proof of the form SkyDemonConnect sends
   * and, but for a 204, which has no body, the length of its body, at
   * most MAX_PROVEN, as SkyDemonConnect always tells it.
   */
  function mayBeProven(resp) {
    const proof = resp.headers.get(PROOF_HEADER);
    if (!proof || !PROOF_FORM.test(proof)) {
      return false;
    }
    const length = resp.headers.get("Content-Length");
    return (
      resp.status === 204 ||
      (!!length && /^[0-9]+$/.test(length) && Number(length) <= MAX_PROVEN)
    );
  }

  /**
   * Whether resp, as fetchWithin gives it, with the bytes of its body, is
   * SkyDemonConnect's answer, as it sent it, to the request of method to
   * target, see TOKEN.
   */
  function proven(resp, bytes, method, target) {
    return (
      resp.headers.get(PROOF_HEADER) ===
      proofOf(TOKEN, method, target, resp, bytes)
    );
  }

  /**
   * fetchWithin of url with a nonce, as sentAs has it, with options and
   * ms, its body read as text: { resp, body, proven }, proven whether it
   * is SkyDemonConnect's answer, as it sent it, see proven: always
   * without a token installed. Of one that can't be, see mayBeProven, no
   * body is read, but discarded, and of one longer than MAX_PROVEN no
   * more than that: its body is "". It fails as fetchWithin does, also as
   * the body is read.
   */
  async function fetchProven(url, options, ms) {
    const target = sentAs(withNonce(url, newNonce()));
    const resp = await fetchWithin(target, options, ms);
    if (tokenless()) {
      return { resp, body: await resp.text(), proven: true };
    }
    if (!mayBeProven(resp)) {
      resp.discard();
      return { resp, body: "", proven: false };
    }
    const read = await resp.upTo(MAX_PROVEN);
    if (!read) {
      return { resp, body: "", proven: false };
    }
    const method = (options && options.method) || "GET";
    return {
      resp,
      body: read.text,
      proven: proven(resp, read.bytes, method, targetOf(target)),
    };
  }

  /**
   * Asks SkyDemonConnect at url, with a nonce: { resp, body }, its answer,
   * ok or 404, with its body as text, else { e, text }, what failed and
   * what to say, as when it doesn't answer, answers with an error or
   * without its proof, as another program or a SkyDemonConnect from
   * before the token does, whose answer is never taken.
   */
  async function askServer(url) {
    let asked;
    try {
      asked = await fetchProven(url);
    } catch (e) {
      return { e, text: NO_ANSWER_TEXT };
    }
    const resp = asked.resp;
    if (!asked.proven) {
      return {
        e: new Error(
          "HTTP " + resp.status + " without SkyDemonConnect's proof",
        ),
        text: NOT_OURS_TEXT,
      };
    }
    if (resp.status !== 404 && !resp.ok) {
      return { e: new Error("HTTP " + resp.status), text: ERROR_ANSWER_TEXT };
    }
    return { resp, body: asked.body };
  }
  // ---- end shared: requests ----

  /**
   * The avionics whose route plugin loads the routes, as SkyDemonConnect's
   * header names them, e.g. the G3000, the G1000 for "1"; "" for none.
   */
  function avionicsLoading(header) {
    if (!header) {
      return "";
    }
    return header === "1" ? "G1000" : String(header);
  }

  // Where the avionics ask LOAD or KEEP, but for the MFD.
  const ASKED_ON = { G3000: "the left GTC", "G3X Touch": "its display" };

  // What the route plugin did with a route it won't load by itself where
  // the aircraft is, see pluginRouteText.
  const LEFT_STATES = ["kept", "old", "none", "emptied"];

  /**
   * What the page says of what the route plugin of avionics did with
   * route, called name, by its state, as routeserver.RouteStates has them,
   * and what the MFD said of it, text, with what to do: "" for no state,
   * e.g. while it loads the route or of an older plugin, or one unknown,
   * and for one it failed to load for good, for which the server doesn't
   * name the avionics: see Sender.pluginRoute.
   * @param {string} avionics
   * @param {string} state
   * @param {string} text
   * @param {ServerRoute} route
   * @param {string} name
   */
  function pluginRouteText(avionics, state, text, route, name) {
    const on = ASKED_ON[avionics] || "the MFD";
    switch (state) {
      case "loaded":
        return "The " + avionics + ": " + (text || name + " loaded");
      case "asked":
        return (
          "The " +
          avionics +
          " asks whether to load " +
          name +
          ": answer LOAD or KEEP on " +
          on
        );
      case "busy":
        return (
          name +
          " not loaded yet: first answer the " +
          avionics +
          "'s own question on " +
          on
        );
      case "unasked":
        return (text || name + " not offered") + ", trying again";
      case "kept":
        return (
          name +
          " not loaded: you chose KEEP or closed the question. To load it, tap Load in the " +
          avionics
        );
      case "emptied":
        return (
          name +
          " no longer loaded: the " +
          avionics +
          " emptied its flight plan as its power went off. To load it, tap Load in the " +
          avionics
        );
      case "old":
        return (
          name +
          " not loaded: saved before this flight, " +
          startText(route) +
          ". To load it, tap Load in the " +
          avionics
        );
      case "none":
        return (
          "The " +
          avionics +
          " has no route for this flight: your newest, " +
          name +
          ", " +
          startText(route) +
          ". To use it, tap Load in the " +
          avionics
        );
      case "tooMany":
        return (
          name +
          " not loaded: too many points for the " +
          avionics +
          ". Split it in SkyDemon"
        );
    }
    return "";
  }

  // ---- shared: helpers ----
  // The route plugin and the EFB app share these, as the requests and
  // facilities, see internal/plugin/src.

  /** s as text of HTML, its markup characters escaped. */
  function escapeHtml(s) {
    return String(s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * The sim's game states: the framework doesn't export them, the sim has
   * them as a global, e.g. GameState.ingame. Undefined without either.
   */
  function gameStates() {
    if (sdk.GameState) {
      return sdk.GameState;
    }
    return typeof GameState !== "undefined" ? GameState : undefined;
  }

  /** The game states G of no flight: the main menu, loading and briefing. */
  function awayStates(G) {
    return [G.mainmenu, G.loading, G.briefing].filter((s) => s !== undefined);
  }

  /**
   * Whether a flight runs: not in one of awayStates, as the EFB runs in
   * the menus too. Any other state, e.g. none, as the EFB's page may
   * have, or should a pause be one, keeps the flight going, as does a sim
   * whose state can't be told.
   */
  function inFlight() {
    const G = gameStates();
    const state = sdk.GameStateProvider && G && sdk.GameStateProvider.get();
    if (!state || typeof state.get !== "function") {
      return true;
    }
    return !awayStates(G).includes(state.get());
  }

  function onGround() {
    return SimVar.GetSimVarValue("SIM ON GROUND", "bool") !== 0;
  }

  /**
   * Whether the sim has the aircraft's position: on the globe, and not at
   * 0°/0°, see NULL_ISLAND_DEG. Without, how far away a route starts
   * says nothing.
   */
  function positionKnown() {
    return onGlobe(planePosition());
  }

  /**
   * Whether p, { lat, lon }, is a position the sim has: on the globe, and
   * not at 0°/0°, see positionKnown.
   */
  function onGlobe(p) {
    const lat = Math.abs(p.lat);
    const lon = Math.abs(p.lon);
    // NaN fails every comparison: asked for what is valid.
    return (
      lat <= 90 &&
      lon <= 180 &&
      (lat >= NULL_ISLAND_DEG || lon >= NULL_ISLAND_DEG)
    );
  }

  /**
   * How far the aircraft is from the start of a route, in meters.
   * @param {ServerRoute} route
   */
  function distanceFromStart(route) {
    const start = route.points[0];
    const at = planePosition();
    return distanceM(at.lat, at.lon, start.lat, start.lon);
  }

  function groundSpeedKt() {
    return SimVar.GetSimVarValue("GROUND VELOCITY", "knots");
  }

  /**
   * Whether the aircraft flies: off the ground at TAXI_KT or more, as
   * SkyDemonConnect's flight has it.
   */
  function flying() {
    return !onGround() && groundSpeedKt() >= TAXI_KT;
  }

  /**
   * What flightSeen tells of a flight: whether the aircraft flew, and
   * where it flies, null where it doesn't.
   * @typedef {{ flew: boolean, at: { lat: number, lon: number } | null }} FlightSeen
   */

  /**
   * Nothing seen of a flight yet: see flightSeen.
   * @returns {FlightSeen}
   */
  function notFlown() {
    return { flew: false, at: null };
  }

  /**
   * What was seen of the flight, seen as before, with the aircraft as it
   * is now: { flew, at }, at where it flies, see flying, null where it
   * doesn't or without its position. It flew once it flies at two looks
   * in a row, moved between them: the sim may still have a state from
   * before the flight as it starts, in the air, but that doesn't move.
   * @param {FlightSeen} seen
   * @returns {FlightSeen}
   */
  function flightSeen(seen) {
    const at = flying() && positionKnown() ? planePosition() : null;
    const before = seen.at;
    return {
      flew:
        seen.flew ||
        (!!before && !!at && (at.lat !== before.lat || at.lon !== before.lon)),
      at,
    };
  }

  /** The aircraft's position, { lat, lon }. */
  function planePosition() {
    return {
      lat: SimVar.GetSimVarValue("PLANE LATITUDE", "degrees"),
      lon: SimVar.GetSimVarValue("PLANE LONGITUDE", "degrees"),
    };
  }

  /**
   * Whether the aircraft is within NEAR_START_M of a route's start.
   * @param {ServerRoute} route
   */
  function nearStart(route) {
    return distanceFromStart(route) <= NEAR_START_M;
  }

  /**
   * Whether the aircraft is on the ground near the start of a route,
   * slower than TAXI_KT: not on a takeoff or landing run, nor touching
   * and going.
   * @param {ServerRoute} route
   */
  function atStart(route) {
    return onGround() && groundSpeedKt() < TAXI_KT && nearStart(route);
  }

  /**
   * What an answer of SkyDemonConnect's without a route tells of a
   * flight without one, by its reason, see routeOf: "none", none saved
   * yet, "", as SkyDemonConnect says it; "off", SkyDemon routes turned off in
   * SkyDemonConnect, whose reason says so, when the cockpit set-up
   * without a route doesn't run, as its switch can't be turned then;
   * "wait" for any other, e.g. the first look at the routes not ended,
   * or the route saved last unreadable: nothing is decided then.
   * @param {string} reason
   */
  function noneKind(reason) {
    if (reason === "") {
      return "none";
    }
    return reason.startsWith("SkyDemon routes are off") ? "off" : "wait";
  }

  /**
   * How far m metres are, in NM, as the texts say it: to a tenth below
   * 10 NM, so that 5.4 NM doesn't read as within NEAR_START_M, else
   * whole, e.g. "5.4" or "120". Just beyond NEAR_START_M it rounds up,
   * e.g. 5.02 NM as "5.1", never "5.0", which would read as within it.
   * @param {number} m
   */
  function nmText(m) {
    const nm = m / METERS_PER_NM;
    let tenths = Math.round(nm * 10) / 10;
    if (m > NEAR_START_M && tenths * METERS_PER_NM <= NEAR_START_M) {
      tenths = Math.ceil(nm * 10 + 1e-9) / 10;
    }
    return tenths < 10 ? tenths.toFixed(1) : String(Math.round(nm));
  }

  /**
   * How far away route starts, in NM, see nmText, or, with from, where
   * the aircraft took off, how far from there, as that decided it, not
   * from where the aircraft is, which may be near the route's start by
   * then.
   * @param {ServerRoute} route
   * @param {{ lat: number, lon: number } | null} [from]
   */
  function startNm(route, from) {
    const start = route.points[0];
    return nmText(
      from
        ? distanceM(from.lat, from.lon, start.lat, start.lon)
        : distanceFromStart(route),
    );
  }

  /**
   * Whether route was saved since liftedAt, by Date.now, the takeoff after
   * a long stand on blocks with the engines running: in the flight that
   * took off then, as both the route plugin and the EFB app decide it.
   * Not one without savedAt, of an older SkyDemonConnect, nor one dated
   * ahead of the PC's clock, either of which may be the route just flown.
   * @param {ServerRoute} route
   * @param {number} liftedAt
   */
  function savedSince(route, liftedAt) {
    return (
      typeof route.savedAt === "number" &&
      route.savedAt > liftedAt &&
      route.savedAt <= Date.now()
    );
  }

  /**
   * Whether route, the newest as it comes, is no route for the flight:
   * saved before the flight, see savedBefore, at startedAt, first as
   * there, while the aircraft stands on the ground at the flight's start,
   * not flown yet, as seen tells, see flightSeen, farther than
   * NEAR_START_M from its start, the start test the sends and the
   * cockpit set-up go by, see nearStart: e.g. the last flight's route of
   * another airport. Its start alone tells, not its age. Not without the
   * aircraft's position, see positionKnown.
   * @param {ServerRoute} route
   * @param {FlightSeen} seen
   */
  function startsElsewhere(route, startedAt, first, seen) {
    return (
      !seen.flew &&
      onGround() &&
      positionKnown() &&
      savedBefore(route, startedAt, first) &&
      !nearStart(route)
    );
  }

  /**
   * Where the sim has the aircraft, for the log: its position, whether on
   * the ground, and its ground speed.
   */
  function whereText() {
    const at = (name) =>
      Number(SimVar.GetSimVarValue(name, "degrees")).toFixed(4);
    return (
      "at " +
      at("PLANE LATITUDE") +
      ", " +
      at("PLANE LONGITUDE") +
      (onGround() ? " on the ground, " : " in the air, ") +
      Math.round(groundSpeedKt()) +
      " kt"
    );
  }

  /**
   * The highest level of the route's legs: its cruise altitude, as
   * { feet, flightLevel }. The route's own only without any, as a leg
   * without its own already has it.
   * @param {ServerRoute} route
   */
  function highest(route) {
    /** @type {ServerPoint | null} */
    let top = null;
    for (const p of route.points) {
      if ((p.levelFt || 0) > (top ? top.levelFt : 0)) {
        top = p;
      }
    }
    return top
      ? { feet: top.levelFt, flightLevel: !!top.flightLevel }
      : { feet: route.levelFt || 0, flightLevel: !!route.flightLevel };
  }

  /**
   * An altitude for the avionics, null without: feet, or as a flight level
   * with flightLevel, which the avionics take as a level, e.g. 55 for FL55,
   * not as feet.
   * @returns {FlightPlanRouteAltitude | null}
   */
  function altitude(feet, flightLevel) {
    if (!(feet > 0)) {
      return null;
    }
    return flightLevel
      ? {
          __Type: "JS_FlightAltitude",
          altitude: Math.round(feet / 100),
          isFlightLevel: true,
        }
      : { __Type: "JS_FlightAltitude", altitude: feet, isFlightLevel: false };
  }

  /**
   * An empty route of the framework's FlightPlanRouteUtils with route's
   * header, as the EFB app sends routes and the route plugin's v2 loads
   * them, as the EFB does: departure and destination the airports'
   * facilities given, none for one not given, the cruise altitude the
   * route's highest level, see highest, unless it has none, and whether
   * it is VFR. The route loaders read neither altitude nor VFR now.
   * @param {ServerRoute} route
   */
  function routeHeader(route, departure, destination) {
    const r = sdk.FlightPlanRouteUtils.emptyRoute();
    if (departure) {
      r.departureAirport = departure.icaoStruct;
    }
    if (destination) {
      r.destinationAirport = destination.icaoStruct;
    }
    const cruise = highest(route);
    const cruiseAltitude = altitude(cruise.feet, cruise.flightLevel);
    if (cruiseAltitude) {
      r.cruiseAltitude = cruiseAltitude;
    }
    r.isVfr = !!route.vfr;
    return r;
  }

  /**
   * An airport's elevation in feet, or NaN: the highest of its own and its
   * runways', as older facilities have none of their own, and one missing
   * may be 0.
   */
  function elevationFt(airport) {
    const meters = (airport.runways || [])
      .map((rwy) => rwy.elevation)
      .concat(airport.altitude)
      .filter((m) => Number.isFinite(m));
    // Whole feet: a round elevation in meters comes back a little above it,
    // which would round the circuit altitude up a step.
    return meters.length > 0
      ? Math.round(Math.max(...meters) / METERS_PER_FT)
      : NaN;
  }

  /**
   * 4300 as 4,300, whole: the sim's browser engine may know no locales.
   * Anything but a number, as from another program than SkyDemonConnect,
   * is NaN, never HTML.
   */
  function thousands(v) {
    return String(Math.round(Number(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  /** A level as SkyDemon shows it: 4,500 ft, or FL55. */
  function levelText(feet, flightLevel) {
    return flightLevel
      ? "FL" + Math.round(feet / 100)
      : thousands(Math.round(feet)) + " ft";
  }

  /**
   * Which of hooks the scripts found, said once as an instrument or the
   * EFB app starts: those found, then each not found, with what is done
   * without it, e.g. "dialog open (openPopup): found; pane wanted
   * (desiredDisplayPane): not found, with no pane selected, one dialog
   * for both panes".
   * @param {Hook[]} hooks
   */
  function hooksText(hooks) {
    const found = hooks.filter((h) => h.found).map((h) => h.name);
    const parts = found.length > 0 ? [found.join(", ") + ": found"] : [];
    for (const h of hooks) {
      if (!h.found) {
        parts.push(h.name + ": not found, " + h.without);
      }
    }
    return parts.join("; ");
  }

  /**
   * The console's line of hooksText, of what, e.g. the G3000.
   * @param {string} what
   * @param {Hook[]} hooks
   */
  function hooksLine(what, hooks) {
    return "[SkyDemonConnect] " + what + " hooks: " + hooksText(hooks);
  }

  /**
   * Keeps hooksText for SkyDemonConnect's log, as a note of its own, see
   * HOOKS_NOTE, which goes with the next request answered: see
   * keepNotes.
   * @param {Hook[]} hooks
   */
  function keepHooks(hooks) {
    keepNotes([HOOKS_NOTE + hooksText(hooks)], false);
  }
  // ---- end shared: helpers ----

  // ---- shared: facilities ----
  // The route plugin and the EFB app share these, down to facilitiesOf,
  // each with its own facility loader: the two are loaded by different
  // instruments, which share no code, and so each script has a copy, made
  // of the same file, see internal/plugin/src.

  /** The distance between two positions in meters, on a great circle. */
  function distanceM(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  // Newer frameworks give a facility's ICAO as an IcaoValue, its
  // icaoStruct, and deprecate its V1 string, icao: type, region (2),
  // airport (4), ident (5). The scripts take the value where there is one,
  // and the string of older frameworks else.

  /**
   * fac's IcaoValue, null without one, as of an older framework: a value
   * is the sim's, of its type JS_ICAO.
   * @returns {import("@microsoft/msfs-sdk").IcaoValue | null}
   */
  function icaoValueOf(fac) {
    const v = fac && fac.icaoStruct;
    return v && v.__Type === "JS_ICAO" ? v : null;
  }

  // Whether icaoOf logged a value without a V1 string: once is enough.
  let icaoFailed = false;

  /**
   * fac's V1 ICAO string, which keys it, also in the avionics' own lists:
   * of its IcaoValue where it has one and the framework can tell it, else
   * its icao, also where the value has none, e.g. of an airport ident of
   * more than 4 characters, for which valueToStringV1 throws.
   */
  function icaoOf(fac) {
    const v = icaoValueOf(fac);
    if (v && sdk.ICAO && typeof sdk.ICAO.valueToStringV1 === "function") {
      try {
        return sdk.ICAO.valueToStringV1(v);
      } catch (e) {
        if (!icaoFailed) {
          icaoFailed = true;
          console.log(
            "[SkyDemonConnect] an ICAO by its string: " + errorText(e),
          );
        }
        return fac.icao;
      }
    }
    return fac.icao;
  }

  /** The ident of a facility: see icaoValueOf. */
  function ident(fac) {
    const v = icaoValueOf(fac);
    return v ? v.ident.trim() : fac.icao.substring(7).trim();
  }

  /** What keys icao, an ICAO string or an IcaoValue, in a search's found. */
  function icaoKey(icao) {
    return typeof icao === "string"
      ? icao
      : [icao.type, icao.region, icao.airport, icao.ident].join("|");
  }

  /**
   * Whether loader's searches give IcaoValues, as newer frameworks have
   * them in place of the V1 strings they deprecate, with tryGetFacility
   * to look them up: see facility.
   * @param {FacilityLoader} loader
   */
  function searchesValues(loader) {
    return (
      typeof loader.startNearestSearchSessionWithIcaoStructs === "function" &&
      typeof loader.tryGetFacility === "function"
    );
  }

  /**
   * What facilitiesOf found of a route's points.
   * @typedef {{ facs: any[], idents: (string | null)[], named: boolean[], failed: number }} FacilitiesFound
   */

  /**
   * A facility of the sim's found near a position, and how far it is, in
   * metres.
   * @typedef {{ fac: any, m: number }} Near
   */

  // The sim's nearest-facility searches, one for each kind, made once and
  // kept: each search reports only what changed since its last one, so
  // what it found is kept too: { session, found }, found the ICAOs, ICAO
  // strings or IcaoValues, see searchesValues, by icaoKey.
  /** @type {Map<unknown, { loader: FacilityLoader, session: NearestSearchSession, found: Map<string, unknown> }>} */
  const searches = new Map();
  // searchQueue runs them one after the other, a search's found being
  // its last one's. searchGeneration counts the failed ones: a lookup
  // still running after it failed by its time keeps the session it starts
  // to itself.
  let searchQueue = Promise.resolve();
  let searchGeneration = 0;

  /**
   * The sim's facility of a kind nearest to p within m metres, as
   * { fac, m } with its distance, or null. A lookup the sim doesn't answer
   * fails after limitMs, with timedOut set, so that the ones after it run:
   * see within; one still queued at end, by Date.now, if given, isn't
   * started, as none waits for it, see nearestAirport. fresh: in a new
   * session, which the searches after it keep, see searchNearest.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {boolean} [fresh]
   * @param {number} [end]
   * @returns {Promise<Near | null>}
   */
  function nearestFacility(
    loader,
    p,
    searchType,
    facilityType,
    m,
    limitMs,
    fresh,
    end,
  ) {
    const next = searchQueue.then(() => {
      const left =
        end === undefined ? limitMs : Math.min(limitMs, end - Date.now());
      if (left <= 0) {
        throw new Error("not searched, its time was up");
      }
      return within(
        searchNearest(loader, p, searchType, facilityType, m, fresh),
        left,
      ).catch((e) => {
        // A search that failed may be off: the next one starts anew.
        searchGeneration++;
        searches.delete(searchType);
        throw e;
      });
    });
    searchQueue = next.catch(() => {});
    return next;
  }

  // The intersection types a search finds: those of the Garmin SDK's map
  // waypoints, RNAV ones among them, e.g. ADMUM, and VFR ones, e.g. the
  // VFR reporting points the sim knows, which a search without a filter
  // left out. Not the Vor and NDB types: those are the twins of each VOR
  // and NDB, which would take the place of the navaid itself.
  const INTERSECTION_TYPES = [
    "None",
    "Named",
    "Unnamed",
    "Offroute",
    "IAF",
    "FAF",
    "RNAV",
    "VFR",
  ];

  /** The bits of the values that names have in values, an SDK's enum. */
  function flagsOf(values, names) {
    let mask = 0;
    for (const name of names) {
      if (typeof values[name] === "number") {
        mask |= 1 << values[name];
      }
    }
    return mask;
  }

  // Whether a filter that failed was logged: once is enough.
  let filterFailed = false;

  /**
   * Lets an intersection search session find the INTERSECTION_TYPES the
   * SDK names, terminal waypoints too. A session without the filter, of
   * an older SDK, or whose filter throws, searches without one.
   */
  function allIntersections(session) {
    const types = sdk.IntersectionType;
    if (!types || typeof session.setIntersectionFilter !== "function") {
      return;
    }
    try {
      session.setIntersectionFilter(flagsOf(types, INTERSECTION_TYPES), true);
    } catch (e) {
      if (!filterFailed) {
        filterFailed = true;
        console.error(
          "[SkyDemonConnect] no waypoint filter, RNAV and VFR waypoints " +
            "may be missed: " +
            errorText(e),
        );
      }
    }
  }

  // The VOR classes and types a search finds: those of the SDK's own
  // filter, NearestVorSearchSession.Defaults, and Unknown, which it leaves
  // out, so that a radio aid on a VOR of either isn't left a user
  // waypoint; the SDK sets no filter on a new session, so what the sim's
  // search finds without one it doesn't say. Not an ILS or a VOT, which
  // is no radio aid of SkyDemon's. A DME alone and a TACAN, as before:
  // the cockpit set-up says why it doesn't tune them, see vorMiss.
  const VOR_CLASSES = ["Unknown", "Terminal", "LowAlt", "HighAlt"];
  const VOR_TYPES = ["Unknown", "VOR", "VORDME", "DME", "TACAN", "VORTAC"];

  // Whether a VOR filter that failed was logged: once is enough.
  let vorFilterFailed = false;

  /**
   * Lets a VOR search session find the VOR_CLASSES and VOR_TYPES the SDK
   * names. A session without the filter, of an older SDK, or whose filter
   * throws, searches without one.
   */
  function allVors(session) {
    const classes = sdk.VorClass;
    const types = sdk.VorType;
    if (!classes || !types || typeof session.setVorFilter !== "function") {
      return;
    }
    try {
      session.setVorFilter(
        flagsOf(classes, VOR_CLASSES),
        flagsOf(types, VOR_TYPES),
      );
    } catch (e) {
      if (!vorFilterFailed) {
        vorFilterFailed = true;
        console.error(
          "[SkyDemonConnect] no VOR filter, VORs of an unknown class or " +
            "type may be missed: " +
            errorText(e),
        );
      }
    }
  }

  /**
   * The search of nearestFacility, in the sim's session for searchType,
   * which is kept for the searches after it; fresh, in a new one, as the
   * one kept may answer nothing new where it should, e.g. right after
   * the sim loaded a flight. The one it replaces is never released, as
   * the framework has no way to: a fresh one is started once per attempt
   * of the cockpit set-up at most, see airportAgain.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {boolean} [fresh]
   * @returns {Promise<Near | null>}
   */
  async function searchNearest(loader, p, searchType, facilityType, m, fresh) {
    const started = searchGeneration;
    let search = fresh ? undefined : searches.get(searchType);
    if (!search || search.loader !== loader) {
      search = {
        loader,
        session: await (searchesValues(loader)
          ? loader.startNearestSearchSessionWithIcaoStructs(searchType)
          : loader.startNearestSearchSession(searchType)),
        found: new Map(),
      };
      if (searchType === sdk.FacilitySearchType.Intersection) {
        allIntersections(search.session);
      } else if (searchType === sdk.FacilitySearchType.Vor) {
        allVors(search.session);
      }
      if (started === searchGeneration) {
        searches.set(searchType, search);
      }
    }
    const diff = await search.session.searchNearest(p.lat, p.lon, m, 5);
    for (const icao of diff.removed || []) {
      search.found.delete(icaoKey(icao));
    }
    for (const icao of diff.added || []) {
      search.found.set(icaoKey(icao), icao);
    }

    /** @type {Near | null} */
    let nearest = null;
    /** @type {Near | null} */
    let best = null;
    for (const icao of search.found.values()) {
      const fac = await facility(loader, facilityType, icao);
      const d = fac ? distanceM(p.lat, p.lon, fac.lat, fac.lon) : Infinity;
      if (d > m) {
        continue;
      }
      if (!nearest || d < nearest.m) {
        nearest = { fac, m: d };
      }
      if (matchable(fac, facilityType) && (!best || d < best.m)) {
        best = { fac, m: d };
      }
    }

    return onAirfield(nearest, best);
  }

  // An airport's code that SkyDemonConnect takes, as position.IsIdent
  // does: 1 to 9 letters and digits. A heliport's such as DE-0123 next
  // to an airport leaves the airport the match, as in the GTN's plan.
  const AIRPORT_IDENT = /^[A-Z0-9]{1,9}$/;

  /**
   * Whether fac, of facilityType, may be matched: any but an airport, and
   * an airport of AIRPORT_IDENT.
   */
  function matchable(fac, facilityType) {
    return (
      facilityType !== sdk.FacilityType.Airport ||
      AIRPORT_IDENT.test(ident(fac))
    );
  }

  /**
   * best, the nearest facility found that may be matched, unless the
   * nearest of all, e.g. a heliport's DE-0123, may not and best is
   * farther than HELIPAD_M from it: a helipad on an airfield is the
   * airfield, a hospital's pad near it isn't, as position.NearestAirport
   * has it. Each as { fac, m }, or null.
   * @param {Near | null} nearest
   * @param {Near | null} best
   */
  function onAirfield(nearest, best) {
    if (
      !best ||
      !nearest ||
      nearest === best ||
      distanceM(nearest.fac.lat, nearest.fac.lon, best.fac.lat, best.fac.lon) <=
        HELIPAD_M
    ) {
      return best;
    }
    return null;
  }

  /**
   * The sim's facility of an ICAO, an ICAO string or an IcaoValue, null
   * where it has none. Newer loaders say so with tryGetFacility, which
   * throws for other failures only, and takes an IcaoValue. getFacility,
   * of older ones, takes a string and throws for both alike: null then
   * for navaids and waypoints, which can do without, but not for an
   * airport, whose lookup fails then. flags, if given, are the data of
   * an airport to load, see AirportFacilityDataFlags, of tryGetFacility
   * only: all by default.
   * @param {FacilityLoader} loader
   * @param {number} [flags]
   */
  function facility(loader, type, icao, flags) {
    const ICAO = sdk.ICAO;
    if (typeof loader.tryGetFacility === "function") {
      if (typeof icao !== "string") {
        return loader.tryGetFacility(type, icao, flags);
      }
      if (ICAO && typeof ICAO.stringV1ToValue === "function") {
        return loader.tryGetFacility(type, ICAO.stringV1ToValue(icao), flags);
      }
    }
    // A value, of a loader without tryGetFacility, by its string, which
    // a framework without ICAO can't tell: none then, as one not found.
    let text = icao;
    if (typeof icao !== "string") {
      text =
        ICAO && typeof ICAO.valueToStringV1 === "function"
          ? ICAO.valueToStringV1(icao)
          : null;
    }
    const found =
      text === null
        ? Promise.reject(new Error("no ICAO string of " + icaoKey(icao)))
        : loader.getFacility(type, text);
    return found.catch((e) => {
      if (type === sdk.FacilityType.Airport) {
        throw e;
      }
      return null;
    });
  }

  /**
   * The sim's airport nearest to p within AERODROME_MATCH_M whose code is
   * of AIRPORT_IDENT, or null; fresh: searched in a new session, see
   * searchNearest. Fails after AIRPORT_SEARCH_MS without an answer, or
   * after limitMs, if given, from now, the time the searches before it
   * take counted too: not started once that is up.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {boolean} [fresh]
   * @param {number} [limitMs]
   */
  async function nearestAirport(loader, p, fresh, limitMs) {
    const end = limitMs === undefined ? undefined : Date.now() + limitMs;
    const search = nearestFacility(
      loader,
      p,
      sdk.FacilitySearchType.Airport,
      sdk.FacilityType.Airport,
      AERODROME_MATCH_M,
      AIRPORT_SEARCH_MS,
      fresh,
      end,
    );
    // Failed by its limit, the time the search left counted too: said as
    // the limit, whichever timer came first.
    const near = await (limitMs === undefined
      ? search
      : within(search, limitMs).catch((e) => {
          if (!e || !e.timedOut) {
            throw e;
          }
          const late = new Error("no answer in " + limitMs / 1000 + " s");
          late.timedOut = true;
          throw late;
        }));
    return near ? near.fac : null;
  }

  /**
   * The sim's airport where the aircraft stands, for the cockpit set-up
   * without a route, see CockpitSetup.airport: nearest to it within m,
   * NEAR_START_M by default, the start test's radius, see nearStart, of a
   * code of AIRPORT_IDENT, as nearestAirport finds the airport at a
   * route's start, in a new search session unless kept, which the EFB
   * app's names of a flight without a route search in, see
   * Sender.nameFrom; null without. Nearest to at instead, where given,
   * e.g. where the aircraft lifted off. Fails after limitMs without an
   * answer.
   * @param {FacilityLoader} loader
   * @param {number} limitMs
   * @param {number} [m]
   * @param {boolean} [kept]
   * @param {{ lat: number, lon: number }} [at]
   */
  async function airportHere(
    loader,
    limitMs,
    m = NEAR_START_M,
    kept = false,
    at = planePosition(),
  ) {
    const near = await nearestFacility(
      loader,
      at,
      sdk.FacilitySearchType.Airport,
      sdk.FacilityType.Airport,
      m,
      limitMs,
      !kept,
    );
    return near ? near.fac : null;
  }

  /**
   * The ICAO of the sim's airport of code, as facility takes it: an
   * IcaoValue where the framework makes them, else its V1 string. An
   * airport's has neither region nor airport.
   */
  function airportIcao(code) {
    const ICAO = sdk.ICAO;
    return ICAO && typeof ICAO.value === "function"
      ? ICAO.value("A", "", "", code)
      : "A" + " ".repeat(6) + code.padEnd(5);
  }

  /**
   * The sim's airport of code, the one SkyDemonConnect found among the
   * sim's airports at p, an aerodrome, see ServerRoute.airports, where it
   * lies within AERODROME_MATCH_M of p, else null, also without a code:
   * for where nearestAirport found none, as its search may right after
   * the sim loaded a flight. Fails after limitMs without an answer,
   * SEARCH_MS by default.
   * @param {FacilityLoader} loader
   * @param {ServerPoint} p
   * @param {string | undefined} code
   * @param {number} [limitMs]
   */
  async function airportByCode(loader, p, code, limitMs = SEARCH_MS) {
    if (typeof code !== "string" || !AIRPORT_IDENT.test(code)) {
      return null;
    }
    const fac = await within(
      // An older loader's way of saying it has none: see facility.
      facility(loader, sdk.FacilityType.Airport, airportIcao(code)).catch(
        () => null,
      ),
      limitMs,
    );
    return fac &&
      ident(fac) === code &&
      distanceM(p.lat, p.lon, fac.lat, fac.lon) <= AERODROME_MATCH_M
      ? fac
      : null;
  }

  /**
   * The sim's airport at p, an aerodrome, see nearestAirport, else the
   * one of code, its code, see airportByCode. One whose lookup by its
   * code got no answer counts in look.failed, as a navaid whose search
   * failed: the sim may still load its data, and the route is looked up
   * again. One the sim says it has no airport of the code for is none,
   * as one without a code, e.g. a glider site: SkyDemonConnect's list
   * may be one kept from before, e.g. with an add-on's airport since
   * removed. Logged where the search found none, as point n, its number
   * on the route from 1, as SkyDemonConnect's log counts them.
   * @param {FacilityLoader} loader
   * @param {ServerPoint} p
   * @param {string | undefined} code
   * @param {number} n
   */
  async function airportAt(loader, p, code, n, look) {
    const near = await nearestAirport(loader, p);
    if (near || !code) {
      return near;
    }
    const what =
      "[SkyDemonConnect] point " +
      n +
      " (" +
      p.type +
      "): no airport within " +
      AERODROME_MATCH_M / METERS_PER_NM +
      " NM by the sim's search, ";
    try {
      const fac = await airportByCode(loader, p, code);
      if (fac) {
        console.log(what + ident(fac) + " by its code");
        return fac;
      }
      console.log(what + "nor " + code + " by its code");
    } catch (e) {
      console.error(
        what + "no answer for " + code + " by its code: " + errorText(e),
      );
      if (e && e.timedOut) {
        look.failed++;
      }
    }
    return null;
  }

  /**
   * The sim's airport at p, an aerodrome, looked up again, as the lookup
   * as its route came found none, e.g. as the sim still loaded the
   * flight: by code, its code, if any, see airportByCode, else by a
   * search in a new session, see nearestAirport, both within about
   * limitMs in all, so that a lookup that takes long still says which
   * got no answer. As { fac, how }, how saying how it was found, else why
   * none was, e.g. "none within 1 NM of it, nor EDDP by its code". Never
   * fails.
   * @param {FacilityLoader} loader
   * @param {ServerPoint} p
   * @param {string | undefined} code
   * @param {number} limitMs
   * @returns {Promise<{ fac: any, how: string }>}
   */
  async function airportAgain(loader, p, code, limitMs) {
    const end = Date.now() + limitMs;
    const radius = AERODROME_MATCH_M / METERS_PER_NM + " NM";
    let byCode = code ? ", nor " + code + " by its code" : "";
    try {
      const fac = await airportByCode(
        loader,
        p,
        code,
        Math.min(SEARCH_MS, limitMs),
      );
      if (fac) {
        return { fac, how: "by its code" };
      }
    } catch (e) {
      byCode = ", nor an answer for " + code + " by its code: " + errorText(e);
    }
    let near = "none within " + radius + " of it";
    try {
      const fac = await nearestAirport(
        loader,
        p,
        true,
        // In whole seconds, as its failure says them, at least one.
        Math.max(1, Math.floor((end - Date.now()) / 1000)) * 1000,
      );
      if (fac) {
        return { fac, how: "by a search within " + radius };
      }
    } catch (e) {
      near = "no answer to a search within " + radius + ": " + errorText(e);
    }
    return { fac: null, how: near + byCode };
  }

  /**
   * The navaid or waypoint a point is, of those found near it, each
   * { m, rank, within }: the nearest within its own radius, unless one
   * ranked before it is at most FIX_TIE_M farther. null without one
   * within.
   */
  function pickFix(found) {
    const within = found.filter((f) => f.within);
    if (within.length === 0) {
      return null;
    }
    const nearest = Math.min(...within.map((f) => f.m));
    return within
      .filter((f) => f.m <= nearest + FIX_TIE_M)
      .sort((a, b) => a.rank - b.rank || a.m - b.m)[0];
  }

  /**
   * Whether the route's point p is a radio aid, a VOR or NDB in SkyDemon.
   * @param {ServerPoint} p
   */
  function isRadioAid(p) {
    return String(p.type || "").toLowerCase() === "radioaid";
  }

  // SkyDemon's kinds of point that are the pilot's own: a town, and one
  // of the pilot's user waypoints in SkyDemon, which its route file has
  // by position alone. They are never matched to the sim's facilities,
  // see nearestFix, and stay user waypoints of their own kind.
  const OWN_TYPES = new Set(["town", "userwaypoint"]);

  /**
   * The sim's navaid or waypoint at a point that is no aerodrome, or null:
   * for a radio aid a VOR or NDB within NAVAID_MATCH_M, ranked so; for any
   * other point, e.g. a reporting point, a waypoint, VOR or NDB within
   * FIX_MATCH_M, ranked so. See pickFix. A point of OWN_TYPES, e.g. a
   * town, is never looked for: it stays the pilot's point, a user waypoint
   * at its position, whatever the sim has there.
   *
   * look is what the lookup of the whole route has seen: before, the
   * facility at the point before, the airport or the navaid or waypoint
   * matched, also one left a user waypoint; failed, how many points have
   * none as a search failed, also those not looked for, and timeouts, how
   * many had no answer, after MAX_TIMEOUTS of which the points after it
   * aren't looked for. A point that matches the same facility as the
   * point before stays a user waypoint, as the avionics would make one leg
   * of the two, and sets same: a run of points on one fix gives the fix
   * once. It logs which it found, or the nearest one too far off, to tune
   * the radii, as point n, see airportAt.
   * @param {FacilityLoader} loader
   * @param {ServerPoint} p
   * @param {number} n
   */
  async function nearestFix(loader, p, n, look) {
    const what = "[SkyDemonConnect] point " + n + " (" + p.type + "): ";
    const before = look.before;
    look.before = null;
    if (OWN_TYPES.has(String(p.type || "").toLowerCase())) {
      console.log(what + "the pilot's own, not looked for: user waypoint");
      return null;
    }
    const S = sdk.FacilitySearchType;
    const T = sdk.FacilityType;
    /** @type {[unknown, unknown, number, string][]} */
    const kinds = isRadioAid(p)
      ? [
          [S.Vor, T.VOR, NAVAID_MATCH_M, "VOR"],
          [S.Ndb, T.NDB, NAVAID_MATCH_M, "NDB"],
        ]
      : [
          [S.Intersection, T.Intersection, FIX_MATCH_M, "waypoint"],
          [S.Vor, T.VOR, FIX_MATCH_M, "VOR"],
          [S.Ndb, T.NDB, FIX_MATCH_M, "NDB"],
        ];
    const text = (f) =>
      ident(f.fac) + " (" + f.kind + ") at " + Math.round(f.m) + " m";
    if (look.timeouts >= MAX_TIMEOUTS) {
      look.failed++;
      console.log(what + "not looked for, the sim's navigation data is off");
      return null;
    }

    const found = [];
    try {
      for (const [rank, [search, type, m, kind]] of kinds.entries()) {
        const near = await nearestFacility(
          loader,
          p,
          search,
          type,
          FIX_SEARCH_M,
          SEARCH_MS,
        );
        if (near) {
          found.push({
            fac: near.fac,
            m: near.m,
            kind,
            rank,
            within: near.m <= m,
          });
        }
      }
    } catch (e) {
      look.failed++;
      if (e && e.timedOut) {
        look.timeouts++;
      }
      console.error(what + "no navaid search: " + errorText(e));
      return null;
    }

    const fix = pickFix(found);
    if (!fix) {
      const miss = found.sort((a, b) => a.m - b.m)[0];
      console.log(
        what +
          "no navaid or waypoint" +
          (miss
            ? ", the nearest " + text(miss)
            : " within " + FIX_SEARCH_M + " m"),
      );
      return null;
    }
    look.before = fix.fac;
    if (before && icaoOf(before) === icaoOf(fix.fac)) {
      look.same = true;
      console.log(what + text(fix) + ", as the point before: user waypoint");
      return null;
    }
    console.log(what + text(fix));
    return fix.fac;
  }

  // SkyDemon's route file names no points, it has only their position and
  // what each is. One the sim has no facility for becomes a user waypoint
  // named by that: a prefix of its kind and a number of two characters,
  // counted by kind along the route, so that the ident fits the ICAO
  // string's five. VRP is a reporting point, AD an aerodrome the sim has
  // no airport for, e.g. a glider site, NAV a radio aid it has no VOR or
  // NDB for, TWN a point SkyDemon has on a town, USR one of the pilot's
  // own user waypoints in SkyDemon not named from its Waypoints folder,
  // WPT any other point, and one on the same facility as the point
  // before: see nearestFix.
  const USER_PREFIXES = {
    reportingpoint: "VRP",
    radioaid: "NAV",
    town: "TWN",
    userwaypoint: "USR",
  };
  const USER_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  // 01 to 99, then the 1196 pairs of base 36 digits with a letter: as
  // many of each kind as the 1295 of two base 36 digits.
  const MAX_USER = 99 + 10 * 26 + 26 * 36;

  /**
   * The prefix of a point's user waypoint, see USER_PREFIXES; same: it is
   * on the facility of the point before.
   */
  function userPrefix(p, same) {
    if (same) {
      return "WPT";
    }
    if (p.aerodrome) {
      return "AD";
    }
    return USER_PREFIXES[String(p.type || "").toLowerCase()] || "WPT";
  }

  /**
   * The number of the nth user waypoint of a kind, from 1: 01 to 99, then
   * the pairs of base 36 digits with a letter in order, 0A to 0Z, 1A to
   * 9Z, A0 to ZZ, which no decimal one is. null after MAX_USER.
   */
  function userNumber(n) {
    if (n <= 99) {
      return String(n).padStart(2, "0");
    }
    if (n > MAX_USER) {
      return null;
    }
    // 26 with a letter last for each decimal digit first, then 36 each.
    const k = n - 100;
    const first =
      k < 260 ? Math.floor(k / 26) : 10 + Math.floor((k - 260) / 36);
    const last = k < 260 ? 10 + (k % 26) : (k - 260) % 36;
    return USER_DIGITS[first] + USER_DIGITS[last];
  }

  // An ident SkyDemonConnect made from openAIP's name of the point,
  // GeoNames' of a town, or the pilot's of a user waypoint in SkyDemon,
  // see docs/names.md, as the ICAO string's five characters take it.
  const NAMED_IDENT = /^[A-Z0-9]{1,5}$/;

  /**
   * The ident of a user waypoint of a point that openAIP, GeoNames for a
   * town, or SkyDemon's user waypoints for one of them, names ident: it,
   * unless used already, else it with a digit 2 to 9 added, cut to five
   * characters, e.g. E2; null when none is free or ident is none. An
   * ident with a digit gets none added: TOW12 would become TOW13, which
   * reads as another point, TOWER 13, and AUT2A AUT22.
   */
  function namedIdent(ident, used) {
    if (typeof ident !== "string" || !NAMED_IDENT.test(ident)) {
      return null;
    }
    if (!used.has(ident)) {
      return ident;
    }
    if (/[0-9]/.test(ident)) {
      return null;
    }
    for (let d = 2; d <= 9; d++) {
      const id = ident.substring(0, 4) + d;
      if (!used.has(id)) {
        return id;
      }
    }
    return null;
  }

  /**
   * The idents of the user waypoints of a route's points with a prefix,
   * see userPrefix, that the name of each in names gives, see namedIdent,
   * else null: unique. Each point's own ident goes first, the digits
   * after, so that one added never takes another point's own: ECHO,
   * ECHO and ECHO 2 are E, E3 and E2, not E, E2 and E22. The .pln's
   * namedIdents in pln.go does the same, as user-idents.json checks.
   */
  function namedIdents(prefixes, names) {
    const used = new Set();
    const ids = prefixes.map(() => null);
    for (const own of [true, false]) {
      prefixes.forEach((prefix, i) => {
        if (!prefix || !names || ids[i]) {
          return;
        }
        const id = namedIdent(names[i], used);
        if (id && (!own || id === names[i])) {
          ids[i] = id;
          used.add(id);
        }
      });
    }
    return ids;
  }

  /**
   * The idents of the user waypoints of a route's points by the prefix of
   * each, see userPrefix, null for a point without one: the ident of its
   * name in names, see namedIdents, else numbered by kind along the route,
   * past those taken. Unique; null for one of a kind after MAX_USER. As
   * { idents, named }, named whether a name gave each.
   */
  function userIdents(prefixes, names) {
    const named = namedIdents(prefixes, names);
    const used = new Set(named.filter(Boolean));
    const counts = new Map();
    const idents = prefixes.map((prefix, i) => {
      if (!prefix || named[i]) {
        return named[i];
      }
      let n = counts.get(prefix) || 0;
      let id;
      do {
        n++;
        const number = userNumber(n);
        id = number === null ? null : prefix + number;
      } while (id !== null && used.has(id));
      counts.set(prefix, n);
      return id;
    });
    return { idents, named: named.map(Boolean) };
  }

  /**
   * The sim's facility at each of the route's points, else null: the
   * airport of an aerodrome, else a navaid or waypoint, see nearestFix;
   * the ident of the user waypoint of each without, see userIdents, by
   * the points' names in names, else their own; whether a name gave it,
   * see namedIdents; and how many points have none as a navaid or
   * waypoint search failed, or an airport SkyDemonConnect has wasn't
   * found, see airportAt: { facs, idents, named, failed }.
   * @param {FacilityLoader} loader
   * @param {ServerRoute} route
   * @param {(string | undefined)[] | null} [names]
   * @returns {Promise<FacilitiesFound>}
   */
  async function facilitiesOf(loader, route, names) {
    const look = { before: null, same: false, failed: 0, timeouts: 0 };
    const codes = route.airports || [];
    const facs = [];
    const prefixes = [];
    for (const [index, p] of route.points.entries()) {
      look.same = false;
      const fac = p.aerodrome
        ? await airportAt(loader, p, codes[index], index + 1, look)
        : await nearestFix(loader, p, index + 1, look);
      if (p.aerodrome) {
        look.before = fac;
      }
      facs.push(fac);
      prefixes.push(fac ? null : userPrefix(p, look.same));
    }
    const { idents, named } = userIdents(prefixes, names || pointNames(route));
    return { facs, idents, named, failed: look.failed };
  }

  /**
   * The names of a route's points, which name their user waypoints, see
   * namedIdent. Names may come after the route's first answer without
   * making it another route: its user waypoints keep the idents of the
   * names it first came with.
   * @param {ServerRoute} route
   */
  function pointNames(route) {
    return route.points.map((p) => p.ident);
  }
  // ---- end shared: facilities ----

  // The fields of SkyDemonConnect's answer that are of the answer, not of
  // the route, which change from answer to answer, e.g. what the route
  // plugin's set-up says while it waits for the avionics' power: see
  // routeKey.
  const ANSWER_FIELDS = [
    "cockpitSetup",
    "cockpitLoads",
    "cockpitSetupDone",
    "cockpitSetupState",
    "routeState",
    "routeText",
    "routeChosen",
    "notices",
    "simFlight",
    "gdl90Weather",
    "wanted",
    "alternates",
    "formRoutes",
    "formRevision",
    "version",
  ];

  /**
   * What tells route from another as the page shows it: route without
   * ANSWER_FIELDS, as JSON, "" for none. Copied by JSON, which reads
   * every key, not by listing them, as the contract's test has it.
   * @param {ServerRoute | null} route
   */
  function routeKey(route) {
    if (!route) {
      return "";
    }
    /** @type {Record<string, unknown>} */
    const own = JSON.parse(JSON.stringify(route));
    for (const field of ANSWER_FIELDS) {
      delete own[field];
    }
    return JSON.stringify(own);
  }

  /**
   * The highest level of the route's legs, in feet: see highest.
   * @param {ServerRoute} route
   */
  function highestLevel(route) {
    return highest(route).feet;
  }

  /**
   * The route as the EFB sends routes to the avionics, as the G1000
   * plugin's v2 builds it: SkyDemon saves positions only. A first or last
   * point that is an airport becomes the departure or the destination,
   * every other airport, navaid or waypoint found that one, every other
   * point a position, named by its ident in idents as the G1000's user
   * waypoint is, for avionics that name theirs by it: see facilitiesOf.
   * @param {ServerRoute} route
   */
  function avionicsRoute(route, facs, idents) {
    const R = sdk.FlightPlanRouteUtils;
    let first = 0;
    let last = route.points.length - 1;
    let departure = null;
    let destination = null;
    if (route.points[first].aerodrome && facs[first]) {
      departure = facs[first];
      first++;
    }
    if (last >= first && route.points[last].aerodrome && facs[last]) {
      destination = facs[last];
      last--;
    }
    const r = routeHeader(route, departure, destination);

    for (let i = first; i <= last; i++) {
      const leg = R.emptyEnrouteLeg();
      if (facs[i]) {
        leg.fixIcao = facs[i].icaoStruct;
      } else {
        leg.hasLatLon = true;
        leg.lat = route.points[i].lat;
        leg.lon = route.points[i].lon;
        leg.name = (idents && idents[i]) || "";
      }
      r.enroute.push(leg);
    }

    return r;
  }

  /**
   * The cruise profile's { kt, burn } at a level, between its entries:
   * null without the profile.
   */
  function cruiseAt(perf, levelFt) {
    const e = ((perf && perf.entries) || [])
      .slice()
      .sort((a, b) => a.levelFt - b.levelFt);
    if (e.length === 0) {
      return null;
    }
    if (levelFt <= e[0].levelFt) {
      return e[0];
    }
    for (let i = 1; i < e.length; i++) {
      if (levelFt <= e[i].levelFt) {
        const a = e[i - 1];
        const b = e[i];
        const f = (levelFt - a.levelFt) / (b.levelFt - a.levelFt);
        return {
          kt: a.kt + f * (b.kt - a.kt),
          burn: a.burn + f * (b.burn - a.burn),
        };
      }
    }
    return e[e.length - 1];
  }

  /**
   * The route's planned level: its own, else its highest.
   * @param {ServerRoute} route
   */
  function plannedLevel(route) {
    return route.levelFt || highestLevel(route);
  }

  /**
   * Whether the route's planned level is a flight level.
   * @param {ServerRoute} route
   */
  function plannedFlightLevel(route) {
    return route.levelFt > 0 ? !!route.flightLevel : highest(route).flightLevel;
  }

  /**
   * The true airspeed of a cruise at a level: the profile's, or its
   * indicated one made true, see TAS_PER_FOOT. 0 without.
   */
  function trueAirspeed(perf, cruise, levelFt) {
    if (!cruise || !(cruise.kt > 0)) {
      return 0;
    }
    return perf.trueAirspeed
      ? cruise.kt
      : cruise.kt * (1 + TAS_PER_FOOT * Math.max(levelFt, 0));
  }

  /**
   * An airport's frequency of a pilot log: its tower's as TWR, else the
   * one for an aerodrome without, radio, its Radio as the cockpit set-up
   * tunes it, only without a CTAF or Unicom of its own, see fieldFss,
   * else its CTAF, else its Unicom, else its Multicom, by its name AFIS
   * or RADIO, else by its kind, e.g. CTAF, a Radio's RADIO: "" without.
   * @param {any[]} freqs
   * @param {{ mhz: number, name: string } | null} radio
   */
  function towerText(freqs, radio) {
    const tower = freqs.find((f) => f.type === FREQUENCY.Tower);
    if (tower) {
      return "TWR " + comText(tower.freqMHz);
    }
    /** @type {[(x: any) => boolean, string][]} */
    const kinds = [
      [
        (x) =>
          !!radio &&
          x.type === FREQUENCY.FSS &&
          String(x.name || "") === radio.name &&
          x.freqMHz === radio.mhz,
        "RADIO",
      ],
      [(x) => x.type === FREQUENCY.CTAF, "CTAF"],
      [(x) => x.type === FREQUENCY.Unicom, "UNICOM"],
      [(x) => x.type === FREQUENCY.Multicom, "MULTICOM"],
    ];
    for (const [is, kind] of kinds) {
      const f = freqs.find(is);
      if (f) {
        const name = String(f.name || "").toUpperCase();
        const label = /AFIS|INFO/.test(name)
          ? "AFIS"
          : /RADIO/.test(name)
            ? "RADIO"
            : kind;
        return label + " " + comText(f.freqMHz);
      }
    }
    return "";
  }

  /**
   * What a pilot log shows of a facility below its ident: a VOR's or an
   * NDB's frequency, an airport's tower or AFIS, see towerText, e.g.
   * EDMK's Radio "RADIO 124.005", and its ATIS, else AWOS, else ASOS,
   * frequencies and its elevation, "" for any other.
   */
  function facilityInfo(fac) {
    const value = icaoValueOf(fac);
    const kind = value ? value.type : fac.icao.charAt(0);
    if (kind === "V" && fac.freqMHz > 0) {
      return navText(fac.freqMHz);
    }
    // An NDB's is in kHz, whatever its name says.
    if (kind === "N" && fac.freqMHz > 0) {
      return Math.round(fac.freqMHz * 10) / 10 + " kHz";
    }
    if (kind !== "A") {
      return "";
    }
    // Each by its published channel, see publishedChannel: EDAQ's Tower
    // 135.150 as its FSS's 135.155.
    const all = (fac.frequencies || []).filter(
      (f) => f && typeof f.freqMHz === "number" && f.freqMHz > 0,
    );
    const values = all.map((f) => f.freqMHz);
    const freqs = all.map((f) =>
      Object.assign({}, f, { freqMHz: publishedChannel(f.freqMHz, values) }),
    );
    // Its recorded weather, as the cockpit set-up tunes it on COM2.
    /** @type {[number, string][]} */
    const kinds = [
      [FREQUENCY.ATIS, "ATIS"],
      [FREQUENCY.AWOS, "AWOS"],
      [FREQUENCY.ASOS, "ASOS"],
    ];
    const weather = kinds
      .map(([type, kind]) => {
        const f = freqs.find((x) => x.type === type);
        return f ? kind + " " + comText(f.freqMHz) : "";
      })
      .find(Boolean);
    const elevation = elevationFt(fac);
    return [
      towerText(freqs, fieldFss(fac)),
      weather,
      Number.isFinite(elevation) ? thousands(elevation) + " ft" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  /**
   * A route's name in the app's messages, see routeName, by facs, the
   * sim's facilities at its points, see facilitiesOf: DEP-DEST where its
   * first and last point are aerodromes the sim has.
   * @param {ServerRoute} route
   */
  function routeNameOf(route, facs) {
    const last = route.points.length - 1;
    return last > 0 &&
      route.points[0].aerodrome &&
      route.points[last].aerodrome &&
      facs
      ? routeName(route, facs[0], facs[last])
      : route.name;
  }

  /**
   * What the page says of a route saved before the flight, away from its
   * start.
   * @param {ServerRoute} route
   */
  function awayText(route) {
    return (
      "Not sent: it starts " + nmText(distanceFromStart(route)) + " NM away"
    );
  }

  /**
   * How far away route starts, for the page and the log, e.g.
   * "starts 120 NM away", or, with from, see startNm, "starts 40 NM from
   * where you took off". The MFD's line has only room for less.
   * @param {ServerRoute} route
   * @param {{ lat: number, lon: number } | null} [from]
   */
  function startText(route, from) {
    return (
      "starts " +
      startNm(route, from) +
      " NM " +
      (from ? "from where you took off" : "away")
    );
  }

  /**
   * What the page says of the newest route as no route for this flight,
   * see startsElsewhere, by its name, e.g. "No route for this flight:
   * your newest, EDDS-EDDP, starts 120 NM away". With from, where the
   * aircraft took off, decided so after a stand on blocks, how far from
   * there it starts, see startText.
   * @param {ServerRoute} route
   * @param {string} name
   * @param {{ lat: number, lon: number } | null} [from]
   */
  function noRouteText(route, name, from) {
    return (
      "No route for this flight: your newest, " +
      name +
      ", " +
      startText(route, from)
    );
  }

  /**
   * What the page says as SkyDemonConnect answers without a route: why,
   * reason, where it says, else that none was saved yet. Also where a
   * route plugin loads the routes, as it has none to load either.
   * @param {string} reason
   */
  function noRouteYetText(reason) {
    return reason
      ? "SkyDemonConnect: " + reason
      : "No SkyDemon route on this PC yet: save one in SkyDemon on the PC";
  }

  // ---- shared: names ----
  /**
   * A route's name on the MFD and in the EFB app's messages: DEP-DEST by
   * the sim's airports at its first and last point where both are, else
   * the name of its file.
   * @param {ServerRoute} route
   */
  function routeName(route, departure, destination) {
    return departure && destination
      ? ident(departure) + "-" + ident(destination)
      : route.name;
  }

  /** n of a thing, e.g. 1 point or 3 points. */
  function count(n, thing) {
    return n + " " + thing + (n === 1 ? "" : "s");
  }

  /**
   * That MSFS didn't find n points of a route yet, kept as user waypoints
   * or positions at their place, see facilitiesOf: 2 points not found yet,
   * or with bare, after a count of points, 2 not found yet.
   */
  function notFoundText(n, bare) {
    return (bare ? String(n) : count(n, "point")) + " not found yet";
  }

  /** Whether names or idents a and b are the same, trimmed, of any case. */
  function sameText(a, b) {
    const norm = (n) =>
      String(n || "")
        .trim()
        .toUpperCase();
    return norm(a) === norm(b);
  }

  /** Whether fac is the sim's VOR or NDB. */
  function navaidOf(fac) {
    const type = icaoType(fac);
    return !!fac && (type === "V" || type === "N");
  }

  /**
   * The name of fac, the sim's VOR or NDB, as its facility has it, e.g.
   * RODING of RDG: on one line, in the sim's own case, translated where
   * it is a key of the sim's texts, "TT:…", as the avionics show it; ""
   * for any other facility, none, a key without a text, and the ident
   * again, e.g. an NDB named DR. A key is no name also where the sim's
   * Utils, which translates it, isn't there, as it may not be in the EFB
   * app's instrument: SkyDemonConnect has no name of it either, as MSFS's
   * list of its VORs and NDBs, which names the points, has their idents
   * only, see docs/names.md.
   */
  function navaidName(fac) {
    if (!navaidOf(fac)) {
      return "";
    }
    const name = simText(fac.name);
    return sameText(name, ident(fac)) ? "" : name;
  }

  /**
   * A text of a facility of the sim's, e.g. its name, on one line, in
   * the sim's own case, translated where it is a key of the sim's texts,
   * "TT:…"; "" for none, and for a key without a text, also where the
   * sim's Utils, which translates it, isn't there, as it may not be in
   * the EFB app's instrument.
   */
  function simText(raw) {
    let text = String(raw || "");
    if (text.startsWith("TT:")) {
      text =
        typeof Utils !== "undefined" && typeof Utils.Translate === "function"
          ? String(Utils.Translate(text) || "")
          : "";
    }
    text = text.replace(/\s+/g, " ").trim();
    return text.startsWith("TT:") ? "" : text;
  }

  /**
   * The name in full of the station fac, the sim's VOR or NDB at p, a
   * point of a route: the name SkyDemonConnect gave p, e.g. openAIP's,
   * where it names p by fac's ident, so that one of another station there
   * isn't taken as fac's, or p has no ident, as a route of SkyDemon's own
   * names its points, else MSFS's of fac, see navaidName; the first
   * that isn't the ident again, "" without. The sim's name of p is its
   * ident, so that MSFS's goes in its place.
   * @param {ServerPoint | undefined} p
   */
  function navaidFullName(p, fac) {
    const id = ident(fac);
    const own =
      p && (!p.ident || sameText(p.ident, id)) ? String(p.name || "") : "";
    return [own, navaidName(fac)].find((n) => n && !sameText(n, id)) || "";
  }

  // The most characters of a station's name in the cockpit set-up's lines,
  // see navaidText: their text for SkyDemonConnect drops the lines that
  // don't fit, see setupDoneText, and the NAV and ADF lines come late.
  const STATION_NAME_MAX = 20;

  /**
   * The VOR or NDB fac, the sim's facility of one of the points of w's
   * route, as the cockpit set-up's lines name it: by its ident, and its
   * name in full, see navaidFullName, e.g. "RDG (RODING)", one longer than
   * STATION_NAME_MAX cut with an ellipsis; its ident alone without, e.g.
   * "DR". The MFD's line keeps the ident.
   * @param {SetupFor} w
   */
  function navaidText(w, fac) {
    const id = ident(fac);
    const at = w.fixes.indexOf(fac);
    const p = at >= 0 ? w.route.points[at + 1] : undefined;
    let name = navaidFullName(p, fac);
    if (name.length > STATION_NAME_MAX) {
      name = name.substring(0, STATION_NAME_MAX - 1).replace(/\s+$/, "") + "…";
    }
    return name ? id + " (" + name + ")" : id;
  }
  // ---- end shared: names ----

  // ---- shared: power ----
  // The SimVars that tell the avionics' power, see avionicsPowered, with
  // their units and their names in powerSummary, which powerSignal reads
  // them by, and the general panel's circuit, which only powerSignals and
  // powerSummary tell: it has power with the battery, before the avionics
  // do.
  const POWER_SIGNALS = [
    ["ELECTRICAL AVIONICS BUS VOLTAGE", "volts", "avionics bus"],
    ["CIRCUIT AVIONICS ON", "bool", "avionics circuit"],
    ["ELECTRICAL MAIN BUS VOLTAGE", "volts", "main bus"],
    ["AVIONICS MASTER SWITCH:1", "bool", "avionics master"],
    ["CIRCUIT GENERAL PANEL ON", "bool", "general panel"],
  ];

  // What counts as the avionics' power, see avionicsPowered, for the log.
  const POWER_RULE =
    "powered from the avionics bus at " +
    AP_POWER_V +
    " V, the avionics circuit on, or, where neither had power yet, the main bus at " +
    AP_POWER_V +
    " V with the avionics master switch on";

  /**
   * Whether the avionics, and with them the autopilot and the radios,
   * have power: by their bus's voltage, or the avionics circuit,
   * whichever the aircraft's electrical system has, else by the main
   * bus's voltage with the avionics master switch on, for an aircraft
   * whose own electrical system fills neither, as far as seen: not once
   * either had power in this flight, busSeen, see avionicsBusSeen, e.g.
   * as its avionics bus is off by a switch or breaker of its own.
   * Without, they may drop the key events.
   * @param {boolean} busSeen
   */
  function avionicsPowered(busSeen) {
    return (
      powerSignal("avionics bus") >= AP_POWER_V ||
      !!powerSignal("avionics circuit") ||
      (!busSeen &&
        powerSignal("main bus") >= AP_POWER_V &&
        !!powerSignal("avionics master"))
    );
  }

  /**
   * Whether the aircraft's own electrical system fills the avionics bus
   * or circuit: either has power now, the bus 1 V or more.
   */
  function avionicsBusSeen() {
    return (
      powerSignal("avionics bus") >= 1 || !!powerSignal("avionics circuit")
    );
  }

  /**
   * The SimVar of POWER_SIGNALS named label there, in its unit, now: a
   * switch or circuit 1 while on. NaN where the sim gives none.
   * @param {string} label
   */
  function powerSignal(label) {
    for (const [name, unit, l] of POWER_SIGNALS) {
      if (l === label) {
        return Number(SimVar.GetSimVarValue(name, unit));
      }
    }
    return NaN;
  }

  /**
   * What the SimVars of POWER_SIGNALS say, as text for the log, e.g.
   * "ELECTRICAL AVIONICS BUS VOLTAGE 0 V, CIRCUIT AVIONICS ON 0, …":
   * what an aircraft whose avionics never count as powered fills.
   */
  function powerSignals() {
    return POWER_SIGNALS.map(([name, unit]) => {
      const v = Number(SimVar.GetSimVarValue(name, unit));
      const shown = Number.isFinite(v) ? String(Math.round(v * 10) / 10) : "?";
      return name + " " + shown + (unit === "volts" ? " V" : "");
    }).join(", ");
  }

  /**
   * What the SimVars of POWER_SIGNALS say, short, for the page and the
   * log while the cockpit set-up waits for the avionics' power: a
   * voltage in whole volts, a switch or circuit on or off, e.g.
   * "avionics bus 0 V, avionics circuit off, main bus 24 V, …"; and key,
   * which changes only as a voltage reaches 1 V or AP_POWER_V, or falls
   * below, or a switch or circuit turns, so that a voltage wavering by a
   * little says nothing new: { text, key }.
   */
  function powerSummary() {
    const text = [];
    let key = "";
    for (const [name, unit, label] of POWER_SIGNALS) {
      const v = Number(SimVar.GetSimVarValue(name, unit));
      if (!Number.isFinite(v)) {
        text.push(label + " ?");
        key += "?";
      } else if (unit === "volts") {
        text.push(label + " " + Math.round(v) + " V");
        key += v >= AP_POWER_V ? "2" : v >= 1 ? "1" : "0";
      } else {
        text.push(label + (v ? " on" : " off"));
        key += v ? "1" : "0";
      }
    }
    return { text: text.join(", "), key };
  }
  // ---- end shared: power ----

  // ---- shared: courses ----
  /**
   * The level of a route's first leg, { feet, flightLevel }, else the
   * route's own, null without either. SkyDemonConnect already gives a
   * leg without a level of its own the route's: this is for one without
   * any.
   * @param {ServerRoute} route
   */
  function firstLegLevel(route) {
    const leg = route.points[1];
    if (leg && leg.levelFt > 0) {
      return { feet: leg.levelFt, flightLevel: !!leg.flightLevel };
    }
    return route.levelFt > 0
      ? { feet: route.levelFt, flightLevel: !!route.flightLevel }
      : null;
  }

  /** deg as a heading from 0 up to 360. */
  function heading360(deg) {
    return ((deg % 360) + 360) % 360;
  }

  /**
   * The course of a route's first leg, as the heading bug and the course
   * selectors take it: { magnetic, course, variation }, magnetic in whole
   * degrees, 1 to 360, course the leg's true one, the initial one of its
   * great circle, and variation the sim's magnetic variation where the
   * aircraft is, at the route's start, east positive, as the framework's
   * MagVar has it, from -180 to 180. null for a leg of no length.
   * @param {ServerRoute} route
   */
  function firstLegCourse(route) {
    const a = route.points[0];
    const b = route.points[1];
    if (!a || !b || distanceM(a.lat, a.lon, b.lat, b.lon) < 1) {
      return null;
    }
    return magneticCourse(initialCourse(a, b), simVariation());
  }

  /**
   * The sim's magnetic variation where the aircraft is, east positive,
   * from -180 to 180.
   */
  function simVariation() {
    // The sim may give a west variation as one of up to 360, e.g. 357.
    return (
      heading360(
        (Number(SimVar.GetSimVarValue("MAGVAR", "degrees")) || 0) + 180,
      ) - 180
    );
  }

  /**
   * The course of the leg of w's route to fac, a VOR of w.fixes, as a
   * NAV radio's course selector takes it to fly it to the VOR: as
   * firstLegCourse's, course the course in to the VOR, that at the VOR
   * of the great circle from the point before, and variation the
   * station's declination, else the framework's MagVar at the VOR, else
   * the sim's where the aircraft is. null for a leg of no length, or a
   * VOR not on the route.
   * @param {SetupFor} w
   * @param {any} fac
   */
  function vorLegCourse(w, fac) {
    const at = w.fixes.indexOf(fac);
    const a = at >= 0 ? w.route.points[at] : undefined;
    const b = at >= 0 ? w.route.points[at + 1] : undefined;
    if (!a || !b || distanceM(a.lat, a.lon, b.lat, b.lon) < 1) {
      return null;
    }
    // The station's own declination, which its radials go by, west
    // positive as WT's FacilityUtils.getMagVar takes it, maybe of up to
    // 360; else the framework's variation there; else the sim's.
    const own =
      typeof fac.magneticVariation === "number" ? fac.magneticVariation : NaN;
    const v = Number.isFinite(own)
      ? -own
      : sdk.MagVar && typeof sdk.MagVar.get === "function"
        ? Number(sdk.MagVar.get(b.lat, b.lon))
        : NaN;
    const variation = Number.isFinite(v)
      ? heading360(v + 180) - 180
      : simVariation();
    return magneticCourse(heading360(initialCourse(b, a) + 180), variation);
  }

  /** The initial true course of the great circle from a to b, 0 to 360. */
  function initialCourse(a, b) {
    const rad = Math.PI / 180;
    const dLon = (b.lon - a.lon) * rad;
    return heading360(
      Math.atan2(
        Math.sin(dLon) * Math.cos(b.lat * rad),
        Math.cos(a.lat * rad) * Math.sin(b.lat * rad) -
          Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dLon),
      ) / rad,
    );
  }

  /**
   * course, true, with variation, east positive, as firstLegCourse gives
   * them: { magnetic, course, variation }.
   */
  function magneticCourse(course, variation) {
    const magnetic = Math.round(heading360(course - variation)) || 360;
    return { magnetic, course, variation };
  }

  /** A heading in whole degrees as the avionics show it: 075. */
  function degreesText(deg) {
    return String(Math.round(deg)).padStart(3, "0");
  }

  /** A magnetic variation, east positive, as text: 3° E, 2° W, 0°. */
  function variationText(deg) {
    const n = Math.round(Math.abs(deg));
    return n === 0 ? "0°" : n + "° " + (deg > 0 ? "E" : "W");
  }
  // ---- end shared: courses ----

  // ---- shared: frequencies ----
  /**
   * The ICAO type of a facility, by its IcaoValue, else by its ICAO
   * string's first character: "V" for a VOR, "N" for an NDB, "A" for an
   * airport.
   */
  function icaoType(fac) {
    const v = icaoValueOf(fac);
    return v ? String(v.type) : String((fac && fac.icao) || "").charAt(0);
  }

  // The VorTypes without a VOR to tune, by what they are: a DME alone, a
  // TACAN and an ILS.
  const NO_VOR_TYPES = new Map([
    [3, "a DME"],
    [4, "a TACAN"],
    [6, "an ILS"],
  ]);

  /**
   * Whether fac, the facility of a route's point, is a VOR the NAV radios
   * tune, on a frequency of theirs.
   */
  function tunableVor(fac) {
    const f = fac ? Number(fac.freqMHz) : NaN;
    return (
      icaoType(fac) === "V" &&
      f >= NAV_MIN_MHZ &&
      f < NAV_MAX_MHZ &&
      !NO_VOR_TYPES.has(fac.type)
    );
  }

  /**
   * Why the route's point p, its nth, a radio aid, gives the NAV radios
   * no VOR, fac the sim's facility of it, null for none, e.g. as the
   * sim's search found no VOR or NDB there, or didn't answer: "point 12
   * RDG: " and "loaded as a user waypoint", "a TACAN, no VOR", "no
   * frequency" or "frequency 114700, not a NAV one", as read, to 3
   * decimals; "" for a VOR to tune,
   * or an NDB, which is the ADF's. n counts from 1, as SkyDemonConnect's
   * log and the plugin's own do, see nearestFix, from the departure. The
   * point is named by the sim's ident, else by its own for the avionics,
   * ServerPoint's ident, if any: its name comes with it, or not at all.
   * @param {ServerPoint} p
   */
  function vorMiss(p, n, fac) {
    const type = fac ? icaoType(fac) : "U";
    if (type === "N" || tunableVor(fac)) {
      return "";
    }
    const id = type === "V" ? ident(fac) : p.ident;
    const point = "point " + n + (id ? " " + id : "") + ": ";
    if (!fac) {
      return point + "loaded as a user waypoint";
    }
    // A radio aid's facility is a VOR or an NDB: another type would be
    // icaoType's misreading of it, said as the type it read.
    if (type !== "V") {
      return point + "no VOR (ICAO type " + JSON.stringify(type) + ")";
    }
    if (NO_VOR_TYPES.has(fac.type)) {
      return point + NO_VOR_TYPES.get(fac.type) + ", no VOR";
    }
    const f = Number(fac.freqMHz);
    return Number.isFinite(f) && f > 0
      ? point + "frequency " + Number(f.toFixed(3)) + ", not a NAV one"
      : point + "no frequency";
  }

  // How many radio aids noVorText tells of, the line kept short: the
  // set-up's text for SkyDemonConnect ends at the first line that
  // doesn't fit, see setupDoneText.
  const NO_VOR_MAX = 2;

  /**
   * Why route has no VOR the NAV radios tune, fixes the sim's facilities
   * of its points after the first, see SetupFor: why each of its radio
   * aids after the first gives none, see vorMiss, up to NO_VOR_MAX of
   * them, and how many more, else "no VOR on the route".
   * @param {ServerRoute} route
   * @param {any[]} fixes
   */
  function noVorText(route, fixes) {
    const why = [];
    route.points.forEach((p, i) => {
      // The route plugin's fixes end before an airport at the end.
      if (i === 0 || i > fixes.length || !isRadioAid(p)) {
        return;
      }
      const miss = vorMiss(p, i + 1, fixes[i - 1]);
      if (miss) {
        why.push(miss);
      }
    });
    if (why.length === 0) {
      return "no VOR on the route";
    }
    const more = why.length - NO_VOR_MAX;
    return (
      why.slice(0, NO_VOR_MAX).join("; ") +
      (more > 0 ? "; and " + count(more, "more radio aid") : "")
    );
  }

  /**
   * Whether fac, the facility of a route's point, is an NDB the ADF
   * tunes: an NDB's freqMHz is in kHz.
   */
  function tunableNdb(fac) {
    const f = fac ? Number(fac.freqMHz) : NaN;
    return icaoType(fac) === "N" && f >= ADF_MIN_KHZ && f <= ADF_MAX_KHZ;
  }

  /**
   * The VORs and NDBs of fixes, the facilities of a route's points after
   * the first, null for none, in their order, each once: { vors, ndbs }.
   */
  function routeNavaids(fixes) {
    const vors = [];
    const ndbs = [];
    const seen = new Set();
    for (const fac of fixes) {
      const kind = tunableVor(fac) ? vors : tunableNdb(fac) ? ndbs : null;
      if (kind && !seen.has(icaoOf(fac))) {
        seen.add(icaoOf(fac));
        kind.push(fac);
      }
    }
    return { vors, ndbs };
  }

  // The kinds of an airport's frequencies, FacilityFrequencyType's,
  // should an older framework not export them.
  const FREQUENCY =
    sdk.FacilityFrequencyType ||
    /** @type {typeof sdk.FacilityFrequencyType} */ ({
      ATIS: 1,
      Multicom: 2,
      Unicom: 3,
      CTAF: 4,
      Ground: 5,
      Tower: 6,
      Clearance: 7,
      Approach: 8,
      Departure: 9,
      Center: 10,
      FSS: 11,
      AWOS: 12,
      ASOS: 13,
    });

  /**
   * The frequency in MHz that mhz, a COM radio's value, tunes, by how
   * 8.33 kHz channels are named: in each block of 25 kHz, from B, the
   * 25 kHz channel B and the 8.33 kHz channels B+5, B+10 and B+15 tune
   * B, B, B+8.33 and B+16.67, e.g. 135.155 tunes 135.150, 132.130
   * 132.125 and 135.160 135.1583. Any other value, e.g. B+20, which
   * names no channel, tunes itself.
   * @param {number} mhz
   */
  function comFrequency(mhz) {
    const khz = Math.round(mhz * 1000);
    const off = khz % 25;
    const tunes = [0, 0, 25 / 3, 50 / 3][off / 5];
    return Math.abs(mhz * 1000 - khz) < 0.01 && tunes !== undefined
      ? (khz - off + tunes) / 1000
      : mhz;
  }

  /**
   * Whether a and b, COM radios' values, are the same frequency: they
   * tune the same, see comFrequency, e.g. 135.150 and the 8.33 kHz
   * channel 135.155, but not 135.160.
   * @param {number} a
   * @param {number} b
   */
  function sameComFrequency(a, b) {
    return Math.abs(comFrequency(a) - comFrequency(b)) < COM_SAME_MHZ;
  }

  /**
   * Whether mhz, a COM radio's value, is on the 25 kHz grid: one of 8.33
   * kHz spacing is not, e.g. 135.155 or 135.160.
   * @param {number} mhz
   */
  function onComGrid(mhz) {
    return Math.abs(mhz * 40 - Math.round(mhz * 40)) < 0.0004;
  }

  /**
   * The value of mhz, one of an airport's frequencies, of all, the
   * values of all of them, as the station publishes it: where the sim's
   * data lists it twice, on the 25 kHz grid and as an 8.33 kHz channel
   * of the same frequency, see sameComFrequency, as at EDAQ its Tower
   * 135.150 and its FSS 135.155, the channel's, 135.155; else mhz.
   * @param {number} mhz
   * @param {number[]} all
   */
  function publishedChannel(mhz, all) {
    const channel = onComGrid(mhz)
      ? all.find((m) => !onComGrid(m) && sameComFrequency(m, mhz))
      : undefined;
    return channel === undefined ? mhz : channel;
  }

  /**
   * The frequencies of airport, a facility of the sim's, of a kind, see
   * FREQUENCY, of any without type, that the COM radios tune, in the
   * sim's order: { mhz, name, type }, name the sim's, e.g. "ATIS DEP",
   * "" without; none without the airport's frequencies. mhz is the
   * published channel, see publishedChannel, of those the radios tune:
   * EDAQ's Tower 135.150 is 135.155.
   * @param {any} airport
   * @param {number} [type]
   */
  function airportFrequencies(airport, type) {
    /** @type {{ mhz: number, name: string, type: number }[]} */
    const all = [];
    for (const f of (airport && airport.frequencies) || []) {
      const mhz = Number(f && f.freqMHz);
      if (f && mhz >= COM_MIN_MHZ && mhz < COM_MAX_MHZ) {
        all.push({ mhz, name: String(f.name || ""), type: f.type });
      }
    }
    const values = all.map((f) => f.mhz);
    return all
      .filter((f) => type === undefined || f.type === type)
      .map((f) => Object.assign(f, { mhz: publishedChannel(f.mhz, values) }));
  }

  /**
   * The first frequency of airport of a kind, see airportFrequencies, in
   * MHz: NaN without one.
   */
  function airportFrequency(airport, type) {
    const f = airportFrequencies(airport, type)[0];
    return f ? f.mhz : NaN;
  }

  /**
   * What the sim's data has of airport's frequencies, for the log: e.g.
   * "EDDM's frequencies in the sim: Clearance DELIVERY 121.730, Ground
   * APRON 121.705, Tower TOWER N 118.705", each by its kind as
   * FacilityFrequencyType names it, the sim's name, if any, and its
   * frequency, of all the COM radios tune, in the sim's order, at most
   * FREQS_MAX characters, those that don't fit counted, e.g. "and 4
   * more"; without any, e.g. "EDXY has no COM frequencies in the sim";
   * "" without airport. It tells what the set-up picks from, see
   * departureCalls and departureAtis.
   */
  function frequencyList(airport) {
    const kinds = /** @type {Record<string, unknown>} */ (
      /** @type {unknown} */ (FREQUENCY)
    );
    /** @type {string[]} */
    const all = [];
    for (const f of (airport && airport.frequencies) || []) {
      const mhz = Number(f && f.freqMHz);
      if (!f || !(mhz >= COM_MIN_MHZ && mhz < COM_MAX_MHZ)) {
        continue;
      }
      const kind =
        Object.keys(kinds).find((k) => kinds[k] === f.type) || "type " + f.type;
      const name = String(f.name || "").trim();
      all.push(kind + (name ? " " + name : "") + " " + comText(mhz));
    }
    if (!airport) {
      return "";
    }
    if (all.length === 0) {
      return ident(airport) + " has no COM frequencies in the sim";
    }
    const head = ident(airport) + "'s frequencies in the sim: ";
    // Room for the count of those left out, e.g. ", and 99 more".
    const room = FREQS_MAX - 16;
    let text = head;
    let n = 0;
    for (const f of all) {
      const next = text + (n > 0 ? ", " : "") + f;
      if (next.length > room) {
        break;
      }
      text = next;
      n++;
    }
    return n < all.length ? text + ", and " + (all.length - n) + " more" : text;
  }

  /** A COM frequency as the radios show it: 121.855. */
  function comText(mhz) {
    return mhz.toFixed(3);
  }

  /** A NAV frequency as the radios show it: 115.00. */
  function navText(mhz) {
    return mhz.toFixed(2);
  }

  /** An ADF frequency in kHz as the radios show it: 340, or 340.5. */
  function adfText(khz) {
    return Number.isInteger(khz) ? String(khz) : khz.toFixed(1);
  }

  /** n, whole, as BCD32, its decimal digits as hex digits. */
  function bcd32(n) {
    return parseInt(String(Math.round(n)), 16);
  }
  // ---- end shared: frequencies ----

  // ---- shared: setup-vars ----
  /**
   * How many of a thing of the sim's count, at most max, 0 for none or
   * one the sim can't tell: a loop over them ends however many it says.
   * read is SimVar.GetSimVarValue, or the Tracker's.
   * @param {string} name
   * @param {number} max
   * @param {(name: string, unit: string) => any} [read]
   */
  function simCount(name, max, read) {
    const v = read
      ? read(name, "number")
      : SimVar.GetSimVarValue(name, "number");
    const n = Math.round(Number(v));
    return n > 0 ? Math.min(n, max) : 0;
  }

  /**
   * Whether the aircraft's engines all stand still, at least the first
   * looked at, as the live log does.
   */
  function enginesOff() {
    const n = Math.max(1, simCount("NUMBER OF ENGINES", MAX_ENGINES));
    for (let i = 1; i <= n; i++) {
      if (SimVar.GetSimVarValue("ENG COMBUSTION:" + i, "bool")) {
        return false;
      }
    }
    return true;
  }

  /**
   * The fuel and payload the aircraft holds: all tanks together, and the
   * payload of each station and all together, see LoadsHeld.
   * @returns {LoadsHeld}
   */
  function loadsHeld() {
    const n = simCount("PAYLOAD STATION COUNT", MAX_STATIONS);
    /** @type {number[]} */
    const stations = [];
    for (let i = 1; i <= n; i++) {
      stations.push(
        Number(
          SimVar.GetSimVarValue("PAYLOAD STATION WEIGHT:" + i, "pounds"),
        ) || 0,
      );
    }
    const lbs = stations.reduce((a, b) => a + b, 0);
    return { gallons: fuelTotal(), lbs, stations };
  }

  /** The fuel the aircraft holds, all tanks together, in gallons, now. */
  function fuelTotal() {
    return Number(SimVar.GetSimVarValue("FUEL TOTAL QUANTITY", "gallons")) || 0;
  }

  /**
   * The sim's time, in seconds, which stands still while it is paused and
   * runs with its rate; NaN where it can't be read.
   */
  function simTime() {
    return Number(SimVar.GetSimVarValue("E:SIMULATION TIME", "seconds"));
  }

  // The values the cockpit set-up sets, as the sim has them, by their key.
  // Read back within tolerance of what was set, a value was taken. Of a
  // bool: fallback, the SimVar read where name's can't be. A COM radio's
  // receive is its audio panel's button, COM RECEIVE EX1: the mic on a
  // radio needn't turn its button on, so one transmitting with its button
  // off reads off, as a GMA 340 reads it. Where EX1 can't be read, it is
  // COM RECEIVE, which reads on also while the radio transmits: there,
  // the mic's radio reads on.
  const SETUP_VARS = {
    alt: { name: AP_ALTITUDE, unit: "feet", tolerance: AP_STEP_FT / 2 },
    hdg: {
      name: "AUTOPILOT HEADING LOCK DIR:1",
      unit: "degrees",
      tolerance: 0.5,
    },
    crs1: { name: "NAV OBS:1", unit: "degrees", tolerance: 0.5 },
    crs2: { name: "NAV OBS:2", unit: "degrees", tolerance: 0.5 },
    com1: {
      name: "COM ACTIVE FREQUENCY:1",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    com1s: {
      name: "COM STANDBY FREQUENCY:1",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    com2: {
      name: "COM ACTIVE FREQUENCY:2",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    com2s: {
      name: "COM STANDBY FREQUENCY:2",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    com1rx: {
      name: "COM RECEIVE EX1:1",
      fallback: "COM RECEIVE:1",
      unit: "bool",
      tolerance: 0.5,
    },
    com2rx: {
      name: "COM RECEIVE EX1:2",
      fallback: "COM RECEIVE:2",
      unit: "bool",
      tolerance: 0.5,
    },
    nav1: {
      name: "NAV ACTIVE FREQUENCY:1",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    nav1s: {
      name: "NAV STANDBY FREQUENCY:1",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    nav2: {
      name: "NAV ACTIVE FREQUENCY:2",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    nav2s: {
      name: "NAV STANDBY FREQUENCY:2",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    adfs: {
      name: "ADF STANDBY FREQUENCY:1",
      unit: "KHz",
      tolerance: ADF_TOLERANCE_KHZ,
    },
    qnh: {
      name: "KOHLSMAN SETTING MB:1",
      unit: "millibars",
      tolerance: QNH_TOLERANCE_HPA,
    },
    // Its four digits as a number, e.g. 7000.
    xpdr: { name: "TRANSPONDER CODE:1", unit: "number", tolerance: 0.5 },
  };

  // The other side of a radio of SETUP_VARS' key, its standby of an
  // active, its active of a standby: a key of SETUP_VARS, else the
  // SimVar, in the key's unit.
  const RADIO_SIDES = {
    com1: "com1s",
    com1s: "com1",
    com2: "com2s",
    com2s: "com2",
    nav1: "nav1s",
    nav1s: "nav1",
    nav2: "nav2s",
    nav2s: "nav2",
    adfs: "ADF ACTIVE FREQUENCY:1",
  };

  // What the pilot tapped on the EFB app's page into a standby, by key, in
  // MHz, each 0 without one since the last set-up began to set: last, and
  // before it, active, on the radio's active as the last was tapped, as
  // the pilot had flipped it there. The radio holds no other tapped since,
  // however it is flipped. L:vars, which the avionics' route plugin reads
  // too, whose set-up reads its radios again, see CockpitSetup.takeOwn.
  /** @type {Record<string, { last: string, active: string }>} */
  const TAPPED_VARS = {
    com1s: {
      last: "L:SKYDEMONCONNECT_TAPPED_COM1",
      active: "L:SKYDEMONCONNECT_TAPPED_COM1_ACTIVE",
    },
    nav1s: {
      last: "L:SKYDEMONCONNECT_TAPPED_NAV1",
      active: "L:SKYDEMONCONNECT_TAPPED_NAV1_ACTIVE",
    },
  };

  /**
   * The value of the other side of the radio of SETUP_VARS' key now, see
   * RADIO_SIDES, in the key's unit; undefined for a key of none.
   * @param {string} key
   * @returns {number | undefined}
   */
  function radioSide(key) {
    /** @type {string | undefined} */
    const side = /** @type {Record<string, string>} */ (RADIO_SIDES)[key];
    if (!side) {
      return undefined;
    }
    return side in SETUP_VARS
      ? setupVar(side)
      : Number(SimVar.GetSimVarValue(side, SETUP_VARS[key].unit));
  }

  /**
   * How the cockpit set-up waits to read back what it set, its steps,
   * see SetupStep, and its load: a function that waits for p, a set, and
   * then AP_VERIFY_MS, after its own set ended, not after the slowest's,
   * e.g. the autopilot's altitude's steps, see altitudeSet, so that a
   * radio is read before a GTN still booting puts back its own, which
   * the recheck then tells, and a load ends whatever the steps take, see
   * CockpitSetup.inFlight. Sets that end within AP_READ_JOIN_MS of a
   * wait's start, shorter than the wait, share it. Fails as p does,
   * without the wait.
   * @returns {<T>(p: Promise<T>) => Promise<T>}
   */
  function readBacks() {
    /** @type {{ at: number, done: Promise<unknown> } | null} */
    let wait = null;
    return async (p) => {
      const v = await p;
      const at = Date.now();
      if (!wait || at - wait.at > AP_READ_JOIN_MS) {
        wait = { at, done: sleep(AP_VERIFY_MS) };
      }
      await wait.done;
      return v;
    };
  }

  /**
   * Sets steps, see SetupStep, each by its set while live, and reads each
   * back after its own, by after, see readBacks: what each read, its
   * value and its radio's other side, see radioSide, in their order. Each
   * fails as its set does.
   * @param {SetupStep[]} steps
   * @param {() => boolean} live
   * @param {ReturnType<typeof readBacks>} after
   * @returns {Promise<{ got: number, side: number | undefined }>[]}
   */
  function setAndRead(steps, live, after) {
    return steps.map((s) =>
      after(s.set(live)).then(() => ({
        got: setupVar(s.key),
        side: radioSide(s.key),
      })),
    );
  }

  /** The value of SETUP_VARS' key in the sim now. */
  function setupVar(key) {
    /** @type {{ name: string, unit: string, fallback?: string }} */
    const v = SETUP_VARS[key];
    let got = SimVar.GetSimVarValue(v.name, v.unit);
    if (v.fallback && (got === null || got === undefined || isNaN(got))) {
      got = SimVar.GetSimVarValue(v.fallback, v.unit);
    }
    return Number(got);
  }

  /**
   * Whether a and b, values of SETUP_VARS' key, are the same, closer than
   * its tolerance: an angle also across 360.
   */
  function sameSetupVar(key, a, b) {
    const v = SETUP_VARS[key];
    const d = Math.abs(a - b);
    return (v.unit === "degrees" ? Math.min(d, 360 - d) : d) < v.tolerance;
  }

  // The coarser steps, by unit, an aircraft may round a frequency to, and
  // how far that may be off what was set: a radio of 25 kHz channels takes
  // an 8.33 kHz one's 121.855 as 121.850, an ADF of whole kHz 340.5 as
  // 340 or 341, an altimeter of whole hPa 29.93 inHg, 1013.56 hPa, as
  // 1013 or 1014. The altitude, the heading and the courses are set in its steps
  // already.
  /** @type {Record<string, { step: number, near: number }>} */
  const SETUP_STEPS = {
    MHz: { step: 0.025, near: 0.0126 },
    KHz: { step: 1, near: 1 },
    millibars: { step: 1, near: 1 },
  };

  /**
   * Whether got, read back of SETUP_VARS' key, is want rounded by the
   * aircraft to its coarser steps, see SETUP_STEPS: on one, and the one
   * nearest want, which itself is off them. A value off those steps,
   * e.g. one 8.33 kHz channel on, is the pilot's, and one a step away
   * from want, on them, not taken.
   * @param {string} key
   * @param {number} got
   * @param {number} want
   */
  function roundedSetupVar(key, got, want) {
    const s = SETUP_STEPS[SETUP_VARS[key].unit];
    if (!s || Math.abs(got - want) >= s.near) {
      return false;
    }
    const onStep = (/** @type {number} */ v) =>
      Math.abs(v / s.step - Math.round(v / s.step)) < 0.01;
    return onStep(got) && !onStep(want);
  }

  /**
   * Whether got, of the radio of SETUP_VARS' key, is one of taps, what the
   * pilot tapped, also as the aircraft rounded it.
   * @param {string} key
   * @param {number | undefined} got
   * @param {number[]} taps
   */
  function isTapped(key, got, taps) {
    return (
      got !== undefined &&
      taps.some(
        (v) => sameSetupVar(key, got, v) || roundedSetupVar(key, got, v),
      )
    );
  }

  /**
   * A value of SETUP_VARS' key as the page says it, e.g. "121.850", a
   * NAV radio's "115.00".
   */
  function setupVarText(key, value) {
    const unit = SETUP_VARS[key].unit;
    if (unit === "MHz") {
      // A NAV frequency as the NAV lines say it, see navText.
      return value.toFixed(/^nav/.test(key) ? 2 : 3);
    }
    if (unit === "KHz") {
      return value.toFixed(1);
    }
    if (unit === "degrees") {
      return String(Math.round(heading360(value)) || 360).padStart(3, "0");
    }
    if (unit === "bool") {
      return value ? "on" : "off";
    }
    if (key === "xpdr") {
      return codeText(value);
    }
    return String(Math.round(value));
  }

  /**
   * A value of step s as the page says it, see setupVarText: the QNH's by
   * its own text, in the unit it is told in, e.g. "29.92 inHg".
   * @param {SetupStep} s
   * @param {number} value
   */
  function stepText(s, value) {
    return s.key === "qnh" ? s.text(value) : setupVarText(s.key, value);
  }
  // ---- end shared: setup-vars ----

  // ---- shared: setup-routes ----
  /**
   * Whether route starts where was, the route set up, does: that route
   * saved again in SkyDemon, or another from there, e.g. to another
   * destination, for which the cockpit is set again, see
   * CockpitSetup.again. Not the airport alone, see airportRoute.
   * @param {ServerRoute} route
   * @param {ServerRoute | null} was
   */
  function sameStart(route, was) {
    if (!was || airportOnly(route)) {
      return false;
    }
    const a = route.points[0];
    const b = was.points[0];
    return (
      !!a &&
      !!b &&
      Math.abs(a.lat - b.lat) < START_SAME_DEG &&
      Math.abs(a.lon - b.lon) < START_SAME_DEG
    );
  }

  /**
   * How the aircraft stands in a turnaround, by blocks, see Blocks.ground:
   * "parked with the engine stopped", the engines of an aircraft with
   * more; of one whose engines were never seen running, e.g. an electric
   * one or a glider, as Blocks.stillStand takes it.
   * @param {Blocks} blocks
   */
  function turnaroundText(blocks) {
    if (!blocks.ran) {
      return (
        "parked for " +
        PARKED_S +
        " s with the parking brake set, or for " +
        STILL_S / 60 +
        " min"
      );
    }
    const n = simCount("NUMBER OF ENGINES", MAX_ENGINES);
    return "parked with the engine" + (n > 1 ? "s" : "") + " stopped";
  }

  /**
   * Why the cockpit set-up sets up for route in a turnaround, see
   * CockpitSetup.flown, for the log and its state, see armedLine, e.g.
   * "after the landing at EDDP, parked with the engine stopped": at
   * the route's start, by the sim's code of its airport, else its
   * ident, if any, but not for the airport alone, whose name says it;
   * how is how the aircraft stands, see turnaroundText.
   * @param {ServerRoute} route
   * @param {string} how
   */
  function turnaroundWhy(route, how) {
    const at = airportOnly(route)
      ? ""
      : (route.airports || [])[0] || route.points[0].ident || "";
    return "after the landing" + (at ? " at " + at : "") + ", " + how;
  }

  /**
   * Why the cockpit set-up sets up with a tap on the EFB app's Set up the
   * cockpit now, with the sim's UTC of the tap, to the second, which tells
   * one tap's from another's: "set up with a tap at 14:32:10Z".
   */
  function tapWhy() {
    const t = Math.floor(
      Number(SimVar.GetSimVarValue("E:ZULU TIME", "seconds")) || 0,
    );
    const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
    return (
      SET_UP_TAPPED +
      two(Math.floor(t / 3600) % 24) +
      ":" +
      two(Math.floor(t / 60) % 60) +
      ":" +
      two(t % 60) +
      "Z"
    );
  }

  // The ID of the route the cockpit set-up sets up without a route, see
  // airportRoute, before the airport's code: SkyDemonConnect's routes'
  // IDs are hex, never this.
  const AIRPORT_ROUTE = "airport:";

  /**
   * The route the cockpit set-up sets up for where no route counts for
   * the flight, see CockpitSetup.airport: of fac alone, the sim's
   * airport where the aircraft stands, its one point, named e.g. "EDDS,
   * without a route"; VFR, as a flight without a route most likely is,
   * so that COM1's standby, after the field's own frequencies, is its
   * FIS first, see departureCalls; no level, nor loads. Its start is the airport, which the set-up's start
   * test goes by, see whyNot.
   * @returns {ServerRoute}
   */
  function airportRoute(fac) {
    const code = ident(fac);
    return {
      id: AIRPORT_ROUTE + code,
      name: code + ", without a route",
      routeNumber: 0,
      routeCount: 0,
      follows: "",
      points: [
        {
          lat: fac.lat,
          lon: fac.lon,
          levelFt: 0,
          flightLevel: false,
          levelAtEnd: false,
          aerodrome: true,
          type: "Aerodrome",
          ident: code,
        },
      ],
      airports: [code],
      savedAt: 0,
      levelFt: 0,
      flightLevel: false,
      vfr: true,
      aircraft: { name: "", registration: "" },
      loads: [],
      fuelUnit: "",
      fuelShown: "",
      fuelUnitAssumed: false,
      performance: null,
      profile: null,
      cockpitSetup: true,
      cockpitLoads: true,
    };
  }

  /**
   * Whether route is one of airportRoute's, the airport alone, not a
   * route of SkyDemon's.
   * @param {ServerRoute | null | undefined} route
   */
  function airportOnly(route) {
    return !!route && route.id.startsWith(AIRPORT_ROUTE);
  }
  // ---- end shared: setup-routes ----

  // ---- shared: cockpit ----
  /**
   * What the cockpit set-up tells the pilot of route: summary, one line
   * of what it set and of what the aircraft didn't take, for the MFD, ""
   * where it set nothing and nothing failed; lines, all it did, set or
   * not, with where each value came from, and why one wasn't set, for the
   * EFB app's page and the log; ok while the aircraft took all it set;
   * parts and failed, the summary's, see setupSummary, for the EFB app's
   * page, which has room for all of it; later, what to tell instead once
   * a value it set changed after its read back, or one not taken at first
   * was set again, see recheck, null where none did: never fails. Its
   * own later is what the set-up's late read again tells after it.
   * again: it set again what the route, saved again in SkyDemon or another
   * from the same start, changed, see CockpitSetup.again; sim, where all
   * its summary names, set or not taken, is of the COM radios, whose
   * frequencies the sim's airport data changed, see simOnly; late: it
   * loaded the fuel and payload the set-up left out, whose lines it has
   * all the same, see CockpitSetup.loadLate.
   * @typedef {{ summary: string, lines: string[], ok: boolean, route: ServerRoute, parts: [string, string][], failed: string[], later: Promise<SetupTold | null>, again?: boolean, sim?: boolean, late?: boolean }} SetupTold
   */

  /**
   * What the cockpit set-up, or a set again, last put in the aircraft:
   * its steps, by key, as read back, the airport at its start; before,
   * the values of SETUP_VARS right before the set-up, by key; alone, it
   * set up the airport alone, see airportRoute; told, what a set again
   * last said stays, by step key, see sayStays; reread, its first read
   * again read the values, and settled, its late one is over, see
   * CockpitSetup.wentBack.
   * @typedef {{ steps: Map<string, SetupStep>, departure: any, vfr: boolean, before: Record<string, number>, alone: boolean, told: Map<string, string>, reread: boolean, settled: boolean }} SetupApplied
   */

  /**
   * Whether the aircraft has flown, as the cockpit set-up takes it, see
   * CockpitSetup.flown: false before it has flown in the flight, and again
   * from a turnaround on, until it flies again; on the ground after a
   * landing before the turnaround, why the set-up waits; else true.
   * @typedef {boolean | string} SetupFlew
   */

  /**
   * A route for the cockpit set-up, with the sim's facilities of its
   * points: departure, the airport at its first point, null without, and
   * fixes, those of the points after it, null for none; noDeparture, why a
   * route that starts at an aerodrome has no departure, once looked up
   * again, see CockpitSetup.withDeparture; renew, of a route sent with a
   * tap on Send after a set-up in the flight, see CockpitSetup.anew;
   * plugin, sent with a tap after a route plugin's set-up while the app
   * had no record of the fuel and payload, see CockpitSetup.loads; turned,
   * its set-up's why tells of the turnaround it sets up in, see
   * turnaroundWhy; tapped, sent or set up with a tap, see anew; still, the
   * aircraft stood still since, so that it doesn't wait for a turnaround,
   * see heldUp; afterAirport, a route's after a set-up of the airport
   * alone, see set; why, why it is set up, see armedLine; fis, the
   * departure's FIS of openAIP's, see CockpitSetup.withFis, null for none.
   * @typedef {{ route: ServerRoute, departure: any, fixes: any[], noDeparture?: string, renew?: SetupRenew, plugin?: boolean, turned?: boolean, tapped?: boolean, still?: boolean, afterAirport?: boolean, why?: string, fis?: { mhz: number, what: string, part: string, name: string, from: string } | null }} SetupFor
   */

  /**
   * A cockpit set-up to start over with a tap on Send, see
   * CockpitSetup.anew: told, that its wait for the avionics' power was
   * logged.
   * @typedef {{ told?: boolean }} SetupRenew
   */

  /**
   * The fuel and payload the aircraft holds, see loadsHeld: gallons, all
   * tanks together, lbs, all stations together, and stations, the
   * payload of each, by its index.
   * @typedef {{ gallons: number, lbs: number, stations: number[] }} LoadsHeld
   */

  /**
   * The fuel and payload the app followed since it last set up or loaded
   * them, see CockpitSetup.loads: as it left them, the fuel less what
   * burnt since, see CockpitSetup.lookLoads; ran, the engines ran at the
   * last look; at, the sim time of the last look, in seconds; own, what
   * the pilot changed, null for nothing: now, what the aircraft held as
   * it was first seen, was, the record then, or now null where a route
   * plugin's set-up left no record of them.
   * @typedef {LoadsHeld & { ran: boolean, at: number, own: { now: LoadsHeld | null, was: LoadsHeld | null } | null }} LoadsRecord
   */

  /**
   * The avionics' fuel totalizer, which the cockpit set-up sets once it
   * loaded the fuel, see CockpitSetup.totalizer: name, of the avionics,
   * e.g. "G1000"; gallons(), the fuel on board as the avionics count it,
   * e.g. all of it or the usable, in US gallons, which what names, e.g.
   * "the usable fuel on board"; set(gallons), sets its fuel remaining,
   * and returns what it set, e.g. "fuel totalizer", or the G3000's
   * "fuel totalizer and fuel on board".
   * @typedef {{ name: string, gallons: () => number, what: string, set: (gallons: number) => string }} FuelTotalizer
   */

  /**
   * A value the cockpit set-up sets: key, of SETUP_VARS; want, as read
   * back; set, how it is set, e.g. by a key event, see keySetter, which
   * never fails; group, the part of the summary it is in, part what it
   * adds there; label, its name as not taken there; keeper, what of the
   * aircraft holds it, e.g. "radio", for a value that went back, see
   * recheck; what, the value as the lines name it, e.g. "COM1 Delivery
   * 121.730", text, how they say a value of it, e.g. "121.730"; line,
   * what the page says once it was taken, notTaken once it wasn't.
   * result: "set", "not" or "" for changed meanwhile, once read back,
   * see readStep; got, what was read back, shown, the line said of it
   * since, and back, what the aircraft put back, or held as one not
   * taken at first, once set again, see recheck; byKnob: a KAS 297B's
   * knob clicked to set it, stepped: its key event's steps moved it but
   * stopped short, near: the nearest its steps reach, taken as want, see
   * altitudeSet, or the sim's sea-level pressure of the QNH's, see
   * qnhSteps, and inHg, the QNH told in inHg, unselected: the avionics'
   * altitude select still not initialised after it, see altitudeNudged.
   * side: what the other side of its radio held at the read back, of a
   * set-up and of a set again, see radioSide, which the pilot's flip is
   * told by, see radioFlipped, and a set again a fresh side's change by.
   * over: whether it is set over a value, any without, e.g. not over a
   * code ATC assigned, see transponderSteps.
   * @typedef {{ key: string, want: number, set: (live: () => boolean) => Promise<unknown>, group: string, part: string, label: string, keeper: string, what: string, text: (v: number) => string, line: string, notTaken: string, result?: string, got?: number, shown?: string, back?: number, byKnob?: boolean, stepped?: boolean, near?: number, inHg?: boolean, unselected?: boolean, side?: number, follows?: { key: string, vor: string }, over?: (v: number) => boolean }} SetupStep
   */

  /**
   * A route whose set-up waits until the airport's alone has run, see
   * CockpitSetup.airportFirst, by what set was called with, and tap, its
   * tap, see CockpitSetup.anew.
   * @typedef {{ route: ServerRoute, departure: any, fixes: any[], current: () => boolean, why?: string, tap: { id: string, renew: SetupRenew, anew: boolean, plugin: boolean } | null }} SetupBehind
   */

  /**
   * What a set-up decided to set, see CockpitSetup.decide: w, the route
   * with its departure; now, what the aircraft held right before, by key;
   * alone, w is an airport alone, see airportOnly; steps, what it sets,
   * and skipped, the lines of what not; own, what the pilot changed since
   * the airport's set-up, see CockpitSetup.keepOwn; plan, the fuel and
   * payload to load, null for none.
   * @typedef {{ w: SetupFor, now: Record<string, number>, alone: boolean, steps: SetupStep[], skipped: string[], own: { lines: string[], steps: SetupStep[] }, plan: ReturnType<typeof loadsPlan> }} SetupDecided
   */

  // What a set again waits for as the avionics' power doesn't last yet, for
  // the log, see CockpitSetup.again.
  const AGAIN_NO_POWER = "for the avionics' power to last";

  /**
   * Sets up the cockpit for a route at its start, as the route plugin
   * loads it by itself there, or the EFB app sends it so: the fuel and
   * payload, the COM radios to the departure's ATIS and the frequencies
   * the pilot calls first there, see comSteps, the NAV radios to the
   * route's first VORs, see navaidSteps, the ADF's standby to its first
   * NDB, the heading bug to the first leg's course, the course selectors
   * to the course in to their VORs, see courseSteps, the altimeter to
   * QNH, and the autopilot's altitude to its level. Once a flight, so
   * that what the pilot sets after it stays, e.g. a clearance, also with
   * a route saved anew, but anew once the pilot sends the route with a
   * tap, see anew; only on the ground at the start, before the
   * aircraft has flown, or in a turnaround after a landing, on blocks
   * with every engine stopped, which starts it over, see flown, and
   * while on: the switch on the EFB app's page,
   * which SkyDemonConnect keeps and tells with each answer. Each value
   * is set whatever the aircraft held, also one the pilot set before,
   * e.g. while the route waited for the switch, the start or the end of
   * a taxi, or in a flight started with the avionics on: in the seconds
   * after the avionics' power came, the aircraft changes its own as it
   * boots, e.g. a GTN restoring its frequencies, which can't be told
   * from the pilot's. One whose radio or data is missing is left out,
   * said in its line. Without power for the
   * avionics yet, as cold and dark, the route waits for it to last, see
   * tick and watchPower. What it set is read back, and twice more a
   * while later, see recheck, each of which sets again, once, what didn't
   * stay or wasn't taken: one the pilot sets after the last stays. Each
   * step it takes is in state, which SkyDemonConnect logs as it changes:
   * never one that no longer holds. The fuel loaded sets the avionics'
   * fuel totalizer too, where it has one, see setTotalizer.
   */
  class CockpitSetup {
    /**
     * @param {() => FacilityLoader | null} [facLoader] the sim's facility
     * loader, null without one yet, to look the departure up again by:
     * see withDeparture.
     */
    constructor(facLoader) {
      this.facLoader = facLoader || (() => null);
      // fisAt: openAIP's FIS at an airport, see openaipFis, a test's.
      this.fisAt = openaipFis;
      // on: the switch, as SkyDemonConnect's last answer had it, loadsOn
      // the fuel and payload's own. The rest is the flight's, see reset,
      // set here too for their types.
      this.on = true;
      this.loadsOn = true;
      // looking: a set-up looks for its departure, see setUp.
      this.looking = false;
      /** @type {{ for: SetupFor, why: string } | null} */
      this.parked = null;
      /** @type {SetupBehind | null} */
      this.behind = null;
      this.generation = 0;
      this.polls = 0;
      this.waitedAt = 0;
      this.signals = "";
      this.state = "";
      this.done = false;
      this.why = "";
      /** @type {boolean | null} */
      this.powered = null;
      this.stable = false;
      this.busSeen = false;
      this.poweredAtStart = false;
      this.power = { text: "", key: "" };
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.stableTimer = null;
      /** @type {SetupFor | null} */
      this.waiting = null;
      /** @type {{ w: SetupFor, current: () => boolean } | null} */
      this.againFor = null;
      this.againSeq = 0;
      /** @type {{ id: string, renew: SetupRenew, anew: boolean, plugin: boolean } | null} */
      this.tap = null;
      /** @type {SetupFor | null} */
      this.lookingAnew = null;
      // onNotAnew: told why a set-up to start over with a tap gave up,
      // see giveUp, e.g. "taxiing"; the EFB app's Sender notifies.
      /** @type {(why: string) => void} */
      this.onNotAnew = (why) =>
        console.log("[SkyDemonConnect] Cockpit not set up anew: " + why);
      // loading: the EFB app's load running, with Load or a load again,
      // until its read back ended, null without, also in a route plugin:
      // a set-up waits for it, and the record isn't followed meanwhile,
      // see loadsLanded and lookLoads.
      /** @type {() => Promise<unknown> | null} */
      this.loading = () => null;
      // The EFB app forgets its previous load as this one goes in.
      /** @type {() => void} */
      this.onLoad = () => {};
      // totalizer: the avionics' fuel totalizer, null without, as in the
      // EFB app, see setTotalizer; a route plugin gives its avionics'.
      /** @type {() => FuelTotalizer | null} */
      this.totalizer = () => null;
      // altInitialized: whether the avionics' altitude select is
      // initialised, see altitudeSet, null where that can't be told, as
      // in the EFB app; a route plugin gives its avionics'.
      /** @type {() => boolean | null} */
      this.altInitialized = () => null;
      /** @type {{ done: Promise<unknown>, end: () => void } | null} */
      this.putting = null;
      this.reset();
    }

    /**
     * Forgets the route waiting, for the avionics' power or another
     * reason, if it is route's, or any with none, and what it waited for,
     * see why, but what was set up; a set again waiting, see againFor,
     * too, if it is route's, or any with none. With why, why it is
     * forgotten, e.g. "the flight was left", state says so and the log
     * too, else state goes; park keeps it to be set up again once that
     * ends, see rearm, but not one sent with a tap to start over a set-up
     * it would keep, see keepsEarlier: that one gives up, see giveUp, as
     * nothing checks the aircraft meanwhile.
     * @param {ServerRoute | null} [route]
     * @param {string} [why]
     * @param {boolean} [park]
     */
    forget(route, why, park) {
      // A set again waiting is forgotten too: another route may take
      // over. One queued or running only gives up for another route, see
      // set, as each route comes here first, also one saved again.
      const a = this.againFor;
      if (a && (!route || a.w.route.id === route.id)) {
        this.dropAgain();
      }
      if (this.behind && (!route || this.behind.route.id === route.id)) {
        this.behind = null;
      }
      const w = this.waiting;
      if (!w || (route && w.route.id !== route.id)) {
        return;
      }
      if (park && why && w.renew && this.keepsEarlier()) {
        this.parked = null;
        this.giveUp(w, why);
        return;
      }
      this.waiting = null;
      this.why = "";
      this.parked = park && why ? { for: w, why } : null;
      if (why) {
        console.log(
          "[SkyDemonConnect] cockpit set-up for " +
            w.route.name +
            " forgotten: " +
            why +
            (park ? "; armed again once it is the route again" : ""),
        );
      }
      if (!this.done) {
        this.state = why
          ? "Cockpit set-up forgot " + w.route.name + ": " + why
          : "";
      }
    }

    /**
     * Sets up again for the route parked, see forget, once route, the
     * newest, is it again, nothing set up in this flight, or it was sent
     * with a tap on Send to start over, see anew, and none waits:
     * said in the log and state, see armedLine and keep.
     * @param {ServerRoute | null} route
     */
    rearm(route) {
      const p = this.parked;
      if (!p || this.waiting || (this.routeRan() && !p.for.renew) || !route) {
        return;
      }
      if (route.id !== p.for.route.id) {
        return;
      }
      this.parked = null;
      const why = "armed again after " + p.why;
      this.waiting = Object.assign({}, p.for, { route, why });
      console.log(
        "[SkyDemonConnect] cockpit set-up for " + route.name + ": " + why,
      );
    }

    /**
     * Keeps the set-up waiting by SkyDemonConnect's last answer, its
     * route, null for none, and reason, why, see noneKind: also while it
     * doesn't answer or tells nothing yet, so that the cockpit is set up
     * all the same. Forgotten once another route is the newest, none is
     * saved any more or SkyDemon routes are off, and set up again once
     * the route is the newest again, see rearm. The airport alone waits
     * on with or without a route, but for routes off, after which it is
     * looked for again, see airportRetry: only a route's own set-up takes
     * its place, see set.
     * @param {ServerRoute | null} route
     * @param {string} reason
     */
    keep(route, reason) {
      const w = this.waiting;
      if (!w) {
        this.rearm(route);
        return;
      }
      const alone = airportOnly(w.route);
      const kind = route ? "" : noneKind(reason);
      let why = "";
      if (kind === "off") {
        why = "SkyDemon routes were off";
        if (alone) {
          // As if its search went unanswered, see airportRetry.
          this.airportFails = 1;
        }
      } else if (kind === "none" && !alone) {
        why = "no route was saved any more";
      } else if (route && route.id !== w.route.id && !alone) {
        why = "another route came";
      }
      if (why) {
        this.forget(null, why, !alone);
      }
    }

    /**
     * The line of state that tells w's route and why it is set up, e.g.
     * "For SimBrief EDSB-EDDS: sent by itself at its start", "" without.
     * @param {SetupFor | null} w
     */
    armedLine(w) {
      return w && w.why ? "\nFor " + w.route.name + ": " + w.why : "";
    }

    /** Starts over, for a new flight. */
    reset() {
      // over: done, tried or given up in this flight. stable: the
      // avionics' power lasted, see watchPower, false while they have
      // none; busSeen: the avionics bus or circuit had power, see
      // avionicsPowered; loads: the fuel and payload the app followed
      // since it last set up or loaded them in this flight, see
      // LoadsRecord, null before: taken by a set-up that loads none
      // where there is none yet, and at the end of each load, see
      // takeLoads, followed by lookLoads. polls counts the
      // flight's polls; stableTimer is the timer that tells once the
      // avionics' power lasted, null without. waiting: the route to
      // set up for once the avionics have power, null without; told: a
      // wait for power was logged in this flight, since waitedAt, by
      // Date.now, and signals: its power signals, see powerSignals, as
      // logged after SETUP_SIGNALS_MS, "" before.
      // state: what it does or did, as text, its first line a summary,
      // for the page and SkyDemonConnect's log, "" before it waits or
      // tells anything, see attempt; done: that state is what it set up,
      // see setupDoneText, not why it waits or didn't; why: why the route
      // waiting isn't set up now, e.g. "taxiing", "" while it waits for
      // the avionics' power or none waits.
      // generation counts the flights, and the set-ups started over, see
      // startOver, or by a route's after the airport's, see setUp, so that
      // a set-up of the flight before, or one started over, says nothing
      // more; parked: a route forgotten for a reason that may end,
      // { for, why }, see forget and rearm, null without, as a new flight
      // sends its route anew; behind: the route
      // that waits until the airport's set-up has run, see airportFirst,
      // null without; powered whether the avionics had power at the last
      // look, null before, and power what their power signals said as
      // their key last changed, see powerSummary.
      // applied: what the set-up, or a set again, last put in the
      // aircraft, null before; setupRoute: the route set up, or the one of
      // the same start since, null before; ranRoute: the one of them whose
      // set-up or set again ran, null before, see dropAgain; againFor: a
      // set again waiting for the set-up to have run, the switch, the
      // start, the end of a taxi or power, null without, againWhy what it last
      // waited for; againRun: the set again running, which the next waits
      // for; againSeq counts the flights and the routes that took over,
      // see forgetAgain, so that a set again queued or running then gives
      // up. See again. latest: what the set-up, or a set again, last told,
      // see attempt, null before: only its recheck tells, see recheck.
      // freqs: the departure's frequencies in the sim, as the set-up
      // looked them up, see frequencyList, for SkyDemonConnect's log, ""
      // before.
      /** @type {SetupTold | null} */
      this.latest = null;
      // toldLast: what the pilot was told last, latest or its read again's,
      // see tellRecheck; lateLoads: the route set up with a tap after a
      // landing before its turnaround, without its fuel and payload, and
      // whether it is the newest, null without, see loadLate.
      /** @type {SetupTold | null} */
      this.toldLast = null;
      this.freqs = "";
      // With its type here, though clear has it too.
      /** @type {ServerRoute | null} */
      this.setupRoute = null;
      // againSets: the lines of what the set again waiting for the
      // avionics' power, or running since, sets, none without, see again
      // and pending. dark: what the aircraft held at the last look
      // without that power, since a set-up, null once it lasted, and booted
      // what the avionics changed of it as they started, by key, see
      // noteBooted.
      /** @type {Promise<unknown>} */
      this.againRun = Promise.resolve();
      /** @type {Record<string, number> | null} */
      this.dark = null;
      /** @type {Map<string, { at: number, was: number }>} */
      this.booted = new Map();
      // landing: the landing, as Blocks counts them, the set-up started
      // over after, see flown, 0 before one; turnedAt: the landing whose
      // turnaround it took, see flown, and rearmedAt the one whose newest
      // route was looked at, see rearms, 0 before; legFrom: where the
      // flight flown to that landing began, the first takeoff of
      // Blocks.takeoffs from legStart on, or from Blocks.flightTakeoff,
      // whichever is later, none for a flight started in the air, see
      // flewFrom, and legRoute the ID of the route flown to that landing,
      // see afterLanding, "" for none; flying: the ID of the route the
      // avionics took last, see flies, "" for none; legStart, the next
      // flight's first; turnText: how the aircraft stands in the
      // turnaround, see turnaroundText, as of the last look after a
      // landing, "" before; movedFor: the landing after which the
      // aircraft moved on the ground since, see moved, 0 before.
      this.landing = 0;
      this.movedFor = 0;
      /** @type {string} */
      this.turnText = "";
      this.turnedAt = 0;
      this.rearmedAt = 0;
      /** @type {{ lat: number, lon: number }[]} */
      this.legFrom = [];
      this.legRoute = "";
      this.flying = "";
      /** @type {number} */
      this.legStart = 0;
      this.powered = null;
      this.power = { text: "", key: "" };
      // over: a set-up ran in this flight, or since it started over;
      // overAt: where the aircraft stood as it started, see moved.
      /** @type {{ lat: number, lon: number } | null} */
      this.overAt = null;
      this.stable = false;
      this.busSeen = false;
      this.flightStarts();
      /** @type {LoadsRecord | null} */
      this.loads = null;
      // loadsRun counts the set-up's loads that ended: unlike loads, the
      // record, which is taken without one too.
      /** @type {number} */
      this.loadsRun = 0;
      // putting: the set-up's load in flight, from its sends until its
      // read back ended, see putLoadsIn, with done, which resolves then,
      // and end, which resolves it, null without: the record isn't
      // followed meanwhile, and a set-up waits for it, see loadsLanded.
      // One of the flight before ends at once.
      if (this.putting) {
        this.putting.end();
      }
      /** @type {{ done: Promise<unknown>, end: () => void } | null} */
      this.putting = null;
      // tap: the tap on Send to take in by the next set of its route,
      // see anew, null without; lookingAnew: the route waiting whose
      // set-up to start over looks for its departure, see setUp, null
      // without.
      // ownHeld: what the aircraft held, by key, right before the
      // flight's first set-up that set it, never replaced, also not by a
      // set-up started over, see startOver; ownBack: the values it put back,
      // or held as one not taken at first, after it was set, by key, all
      // the flight's: the late read again tells the aircraft's own by
      // them, see recheckPass. tapped: the frequencies the pilot tapped
      // since the last set-up began to set, by key, see takeOwn.
      /** @type {Map<string, number[]>} */
      this.tapped = new Map();
      this.polls = 0;
      this.unpowered();
      this.clear();
      // arrivals: the destinations whose arrival presets were taken on in
      // this flight, until its turnaround, see nextFlight, by arrivalKey,
      // arrivalFails how often each failed, arrivalFor the ID of the
      // route they were last asked for, "" before, and arrivalRoute that
      // route, null before: see arrive and arrivalOf.
      /** @type {Set<string>} */
      this.arrivals = new Set();
      /** @type {Map<string, number>} */
      this.arrivalFails = new Map();
      this.arrivalFor = "";
      /** @type {ServerRoute | null} */
      this.arrivalRoute = null;
      // airportAt: the landing, as landing counts them, 0 for the
      // flight's start, whose turnaround the airport where the aircraft
      // stands was looked for in, to set up without a route, see airport,
      // -1 for none yet; airportFails: its searches in a row there that
      // the sim didn't answer, 1 too where it was forgotten as SkyDemon
      // routes went off, see keep, airportWhy why the last was asked, and
      // airportSearch the search running, null without, see airport;
      // turnLooked: the landing whose turnaround was looked at, see
      // turnaroundNew, 0 before.
      this.airportAt = -1;
      /** @type {number} */
      this.airportFails = 0;
      this.airportWhy = "";
      /** @type {object | null} */
      this.airportSearch = null;
      this.turnLooked = 0;
    }

    /**
     * Whether the aircraft stands in a turnaround not looked at yet, see
     * flown, by blocks: true once a turnaround, at its first call there,
     * so that the caller decides then whether a route counts at the
     * stand, see airport. Call it after flown.
     * @param {Blocks} blocks
     */
    turnaroundNew(blocks) {
      const g = blocks.ground;
      if (
        !g ||
        this.landing === 0 ||
        g.landing !== this.landing ||
        this.turnedAt !== g.landing ||
        this.turnLooked === g.landing
      ) {
        return false;
      }
      this.turnLooked = g.landing;
      return true;
    }

    /**
     * Whether the turnaround after the last landing is yet to be decided,
     * see turnaroundNew. Call it after flown.
     */
    turnaroundDue() {
      return this.turnLooked !== this.landing;
    }

    /**
     * Starts the set-up over as the aircraft moved on the ground, without
     * having flown, farther than NEAR_START_M from where the caller last
     * decided which route counts, e.g. as MSFS put it at another airport
     * within the flight: where a set-up ran, as after a landing, see
     * afterLanding, so that the new place sets up once, as at a start,
     * but not where it ran here already, as it waited for this place and
     * the caller tells of the move only after it, see overAt;
     * else a route's set-up waiting waits on as usual, but one of the
     * airport alone, of the place left, is forgotten. Either way the
     * airport where the aircraft stands now may set up without a route,
     * see airport. After a landing, the flight flown to it ends for the
     * set-up: where it began is a start as any, see flewFrom, and what
     * sets up is no longer said to be after the landing, see
     * noteTurnaround. Returns whether the caller is to have it set up the
     * route at its start there anew: as it started over, or none ran or
     * waits, e.g. as the avionics were off at the place left.
     */
    moved() {
      this.airportAt = -1;
      this.legFrom = [];
      this.movedFor = this.landing;
      if (this.over) {
        const at = this.overAt;
        const here = planePosition();
        if (
          at &&
          distanceM(at.lat, at.lon, here.lat, here.lon) <= NEAR_START_M
        ) {
          return false;
        }
        this.afterLanding(true);
        return true;
      }
      if (this.waiting && airportOnly(this.waiting.route)) {
        this.forget(this.waiting.route, "the aircraft moved");
      }
      return !this.waiting;
    }

    /**
     * Whether a route's set-up ran in this flight, see over: not one of
     * the airport alone, see airportRoute, after which a route still sets
     * up, see set.
     */
    routeRan() {
      return this.over && !airportOnly(this.setupRoute);
    }

    /**
     * Whether airport would look for the airport where the aircraft
     * stands now, by flew and tapped as there: so that a caller asks
     * only then. Also again where the sim didn't answer its search there,
     * see airportRetry. Tapped, also after a landing before the
     * turnaround, e.g. with the engine running, see heldUp.
     * @param {SetupFlew} flew
     * @param {boolean} [tapped]
     */
    airportDue(flew, tapped) {
      return (
        (flew === false || (!!tapped && flew !== true)) &&
        !this.looking &&
        onGround() &&
        positionKnown() &&
        (!!tapped ||
          (!this.over &&
            !this.waiting &&
            (this.airportAt !== this.landing || !!this.airportRetry())))
      );
    }

    /**
     * Why the airport where the aircraft stands is to be looked for
     * again, see airport, as the sim didn't answer its search there, as
     * it may while it still loads the flight: ARRIVAL_TRIES times at
     * most, not while one runs; or as it was forgotten while it waited,
     * as SkyDemon routes went off, see keep. "" where it isn't.
     */
    airportRetry() {
      return this.airportAt === this.landing &&
        this.airportFails > 0 &&
        this.airportFails < ARRIVAL_TRIES &&
        !this.airportSearch
        ? this.airportWhy
        : "";
    }

    /**
     * Sets up the cockpit without a route, as no route counts for the
     * flight, e.g. the newest starts elsewhere, see startsElsewhere, or
     * none was saved: for the airport where the aircraft stands, see
     * airportHere and airportRoute, its QNH and COM radios, as a route's
     * set-up sets them at its departure, see attempt, nothing of a
     * route's. Once at the flight's start on the ground before the
     * aircraft has flown, as flew tells, see flown, and once in each
     * turnaround, or after a move on the ground, see moved; not once a
     * set-up ran or waits there; tapped, with a tap on the EFB app's Send
     * or Set up the cockpit now, anew, see anew, also after one. It waits,
     * sets, reads back and reads again as a route's set-up does, see set;
     * why tells why, for the log and state, see armedLine. Without an
     * airport there, state says so, and where the sim didn't answer the
     * search, that, as it is asked again then, see airportRetry, up to
     * ARRIVAL_TRIES times in all, the last saying so, as does one tapped
     * after it. Returns what to tell, see attempt.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @param {string} why
     * @param {boolean} [tapped]
     * @returns {Promise<SetupTold | null>}
     */
    async airport(current, flew, why, tapped) {
      const loader = this.facLoader();
      if (!this.airportDue(flew, tapped) || !loader) {
        return null;
      }
      if (this.airportAt !== this.landing) {
        this.airportFails = 0;
      }
      this.airportAt = this.landing;
      this.airportWhy = why;
      const search = {};
      this.airportSearch = search;
      const generation = this.generation;
      const radius = NEAR_START_M / METERS_PER_NM + " NM";
      let fac = null;
      let how = "none within " + radius + " of the aircraft";
      let answered = true;
      try {
        fac = await airportHere(loader, SETUP_LOOKUP_MS);
      } catch (e) {
        answered = false;
        how = "no answer to a search within " + radius + ": " + errorText(e);
      } finally {
        if (this.airportSearch === search) {
          this.airportSearch = null;
        }
      }
      if (generation !== this.generation || !current()) {
        return null;
      }
      this.airportFails = answered ? 0 : this.airportFails + 1;
      if (!fac) {
        // The last try says so, as it isn't asked again by itself, see
        // airportRetry, and so does one tapped after it, see airportDue,
        // with its count.
        const last = !answered && this.airportFails >= ARRIVAL_TRIES;
        const not = answered
          ? "Cockpit not set up: no airport where the aircraft stands"
          : "Cockpit not set up: the sim didn't answer the search for an airport" +
            (last
              ? ", not asked again after " + this.airportFails + " tries"
              : "");
        if (last) {
          console.error("[SkyDemonConnect] " + not + ", " + how);
        } else {
          console.log("[SkyDemonConnect] " + not + ", " + how);
        }
        if (!this.done && !this.waiting) {
          this.state = not + "\nWithout a route: " + how;
        }
        return null;
      }
      const route = airportRoute(fac);
      if (tapped) {
        this.anew(route, false, !!this.over);
      }
      return this.set(route, fac, [], current, flew, why);
    }

    /**
     * Take the newest loads while waiting, e.g. for power, or for the
     * turnaround, see loadLate. A change to those alone keeps the ID, so
     * no new send or load arms the set-up.
     * @param {ServerRoute | null} route
     */
    refreshWaiting(route) {
      if (route && this.waiting && this.waiting.route.id === route.id) {
        this.waiting.route = route;
      }
      if (route && this.behind && this.behind.route.id === route.id) {
        this.behind.route = route;
      }
      const l = this.lateLoads;
      const set = this.setupRoute;
      if (l && route) {
        l.newest = !!set && set.id === route.id;
        l.route = l.newest ? route : l.route;
      }
    }

    /**
     * Takes in a tap on Send of route, see the EFB app's Sender.sendNow,
     * for its next set, see set: its fuel and payload load by the record
     * as it is then, see loads and loadsPlan, nothing of them taken at
     * the tap. With plugin, tapped after a route plugin's set-up while
     * the app has no record, they don't load, see setUp. With ran, as a
     * set-up ran in this flight, the app's own or a route plugin's, that
     * set-up starts over, but only once it can set: see setUp and
     * startOver. Until then what was set up stays, also its read again,
     * and, should the aircraft taxi, be away from the route's start, have
     * flown or the set-up be turned off before, it stays for good: see
     * giveUp.
     * @param {ServerRoute} route
     * @param {boolean} plugin
     * @param {boolean} ran
     */
    anew(route, plugin, ran) {
      const w = this.waiting;
      const earlier = (this.tap && this.tap.renew) || (w && w.renew);
      this.tap = {
        id: route.id,
        renew: earlier || {},
        anew: ran,
        plugin: plugin || !!(this.tap && this.tap.plugin) || !!(w && w.plugin),
      };
    }

    /**
     * Whether the aircraft has flown, as the set-up takes it, see
     * SetupFlew, by seen, the flight as flightSeen tells it, and blocks,
     * its block times, see Blocks: a turnaround, on blocks after a
     * landing with every engine stopped, is a new start, as the flight's
     * is, until the aircraft flies again: the newest route sets up then
     * at its start, by the same rules, once. Each landing after the
     * aircraft has flown starts the set-up over, once, see afterLanding,
     * as the aircraft slowed after it to taxiing, see Landed.stayed, not
     * at a touch and go or a bounce, which flies on as before, so that a
     * route that comes on the ground after it, e.g. the next of a plan
     * with several landings, sent or loaded as the aircraft taxies in,
     * waits for the turnaround, see setUp. Called with each poll, and as
     * a route comes, before the set-up is told whether it flew.
     * @param {FlightSeen} seen
     * @param {Blocks} blocks
     * @returns {SetupFlew}
     */
    flown(seen, blocks) {
      if (!seen.flew) {
        return false;
      }
      const g = blocks.ground;
      if (!g || !g.stayed) {
        return true;
      }
      if (g.landing !== this.landing) {
        this.landing = g.landing;
        this.afterLanding();
      }
      this.turnText = turnaroundText(blocks);
      // The flight flown ends at the turnaround: a takeoff after it is the
      // next's, as is one after a long stand on blocks with the engines
      // running, see Blocks.flightTakeoff.
      if (this.turnedAt !== g.landing) {
        const from = Math.max(this.legStart, blocks.flightTakeoff);
        this.legFrom = blocks.takeoffs.slice(from, from + 1);
      }
      if (!g.turned) {
        return "waiting until the aircraft is " + this.turnText;
      }
      if (this.turnedAt !== g.landing) {
        this.turnedAt = g.landing;
        this.legStart = blocks.takeoffs.length;
        this.nextFlight();
      }
      return false;
    }

    /**
     * Starts the next flight for the arrival presets, see arrive, at a
     * turnaround, see flown, or a takeoff after a long stand on blocks
     * with the engines running, see Blocks.flightTakeoff: its
     * destination is preset anew, also one reached before in this
     * flight of the sim's. Not at a landing alone, e.g. a touch and go,
     * after which the flight goes on.
     */
    nextFlight() {
      this.arrivals = new Set();
      this.arrivalFails = new Map();
      this.arrivalFor = "";
      this.arrivalRoute = null;
    }

    /**
     * The route whose destination the arrival presets are for, route
     * being the newest: route, but the one before it while the pilot
     * picked route and the avionics hold another, see flies, e.g. the way
     * back picked on the way out, until they took it.
     * @param {ServerRoute} route
     */
    arrivalOf(route) {
      const before = this.arrivalRoute;
      if (
        !before ||
        !route.picked ||
        !this.flying ||
        this.flying === route.id
      ) {
        this.arrivalRoute = route;
      }
      return this.arrivalRoute || route;
    }

    /**
     * Notes route as the one the avionics took last in the flight, sent
     * with a tap on the EFB app's Send or by itself, or loaded: the route
     * flown to the next landing, see afterLanding, e.g. circuits sent in
     * flight, not the one set up at its start, so that the next route of
     * a plan handed out after it sets up, see flewFrom. It stays the
     * avionics' route after the landing, until another. flewFrom tells
     * the route flown by its ID too.
     * @param {ServerRoute} route
     */
    flies(route) {
      this.flying = route.id;
    }

    /**
     * Whether route starts where the flight flown to the landing began, its
     * first takeoff, see legFrom, within TOOK_OFF_M, e.g. a circuit's,
     * or the route back to the departure after a touch and go at the
     * destination: the route flown, which no turnaround sets up again,
     * whether or not it was set up at its start. The route the avionics
     * took last, see legRoute, is told by its ID within NEAR_START_M of
     * that takeoff. A large airport's runway may lie farther than
     * TOOK_OFF_M from the aerodrome's position, where the route starts.
     * Not the next route from an airfield near the departure, e.g. after
     * a hop of a few NM, which the avionics take after the landing, nor
     * once the aircraft moved on the ground since, see moved, nor the
     * next route of a plan with several landings that SkyDemonConnect
     * hands out after the one flown to the landing, see legRoute, also
     * from the same airfield, e.g. after circuits. The airport alone,
     * see airportRoute, sets up all the same, see heldUp.
     * @param {ServerRoute} route
     */
    flewFrom(route) {
      if (route.follows && route.follows === this.legRoute) {
        return false;
      }
      const within = route.id === this.legRoute ? NEAR_START_M : TOOK_OFF_M;
      const start = route.points[0];
      return this.legFrom.some(
        (p) => distanceM(p.lat, p.lon, start.lat, start.lon) <= within,
      );
    }

    /**
     * Whether the set-up started over after a landing, see flown, and the
     * aircraft is still on the ground since, by blocks, see Blocks.ground,
     * with nothing set up since: what it said or did before is of the
     * route flown. Not in flight after a touch and go.
     * @param {Blocks} blocks
     */
    startedOver(blocks) {
      const g = blocks.ground;
      return (
        !!g && this.landing > 0 && g.landing === this.landing && !this.over
      );
    }

    /**
     * Whether route, the newest, is to be set up now in the turnaround,
     * see flown, by blocks, though it came before it, e.g. saved in
     * SkyDemon in the air for the next flight, or given up as the aircraft
     * flew once more after a landing: at its start, not one from where
     * the flight flown began, see flewFrom, where no route was set up since
     * and none waits, but the airport alone, nor busy, the caller about to
     * set it up itself. One set up, or waiting to be, with a tap before the
     * turnaround, see heldUp, is still to be sent or loaded where the
     * avionics don't hold it, as held says, which sets nothing up again,
     * see set. Looked at once a turnaround, see turnedAt, the first time a
     * route is there to look at.
     * @param {Blocks} blocks
     * @param {ServerRoute | null} route
     * @param {boolean} busy
     * @param {boolean} held
     */
    rearms(blocks, route, busy, held) {
      const g = blocks.ground;
      if (
        !route ||
        !g ||
        g.landing !== this.landing ||
        this.turnedAt !== g.landing ||
        this.rearmedAt === g.landing
      ) {
        return false;
      }
      this.rearmedAt = g.landing;
      const w = this.waiting;
      return (
        !busy &&
        (w && !airportOnly(w.route)
          ? !!w.tapped && !held
          : !this.routeRan() || !held) &&
        !this.flewFrom(route) &&
        atStart(route)
      );
    }

    /**
     * Starts the set-up over after a landing, see flown, for the next
     * route, as at the flight's start: what was set up, or set again,
     * what waited, was parked or tapped, and what the aircraft held as its
     * own, see ownHeld, are forgotten, as by reset, as the avionics may
     * boot anew in the turnaround; a set-up of the flight before, or its
     * read again, gives up, see generation. The record of the fuel and
     * payload, see loads, is taken anew of what the aircraft holds, see
     * takeLoads, also after a flight without one, e.g. without a route, so
     * that a change of the pilot's in the flight before, e.g. of the
     * payload before its takeoff, doesn't hold the next flight's load
     * back, but one after the landing, e.g. a refuel at the stand, does;
     * not while a load is in flight, whose end takes it, nor, without
     * one, after a move on the ground, see moved, whose new place may
     * come with loads of its own. The avionics' power as watched stays
     * the flight's, and the arrival presets until its turnaround, see
     * nextFlight. Nothing waits for the route just flown, whose ID is
     * kept, see legRoute: that of the route the avionics took last, see
     * flies, as each route is sent or loaded before it sets up.
     * @param {boolean} [moved]
     */
    afterLanding(moved) {
      if ((this.loads || !moved) && !this.inFlight()) {
        this.takeLoads();
      }
      this.legRoute = this.flying;
      this.clear();
    }

    /**
     * Forgets the set-up of the flight before, for a new flight or after
     * a landing, by the fields both clear: see reset for what each is, and
     * afterLanding for why.
     */
    clear() {
      this.generation++;
      this.over = false;
      this.looking = false;
      this.lookingAnew = null;
      /** @type {SetupApplied | null} */
      this.applied = null;
      /** @type {{ route: ServerRoute, newest: boolean } | null} */
      this.lateLoads = null;
      /** @type {ServerRoute | null} */
      this.ranRoute = null;
      this.forgetAgain();
      this.againWhy = "";
      this.waiting = null;
      this.parked = null;
      this.behind = null;
      this.tap = null;
      /** @type {Map<string, number>} */
      this.ownHeld = new Map();
      /** @type {Map<string, number[]>} */
      this.ownBack = new Map();
      this.told = false;
      this.waitedAt = 0;
      this.signals = "";
      this.state = "";
      this.done = false;
      this.why = "";
    }

    /**
     * Starts the set-up over in this flight for a route sent with a tap
     * on Send, see anew, right before it sets, see setUp: what was set
     * up, or set again, is forgotten, as by reset, so that it sets
     * everything again, as at the route's start; one running, or its read
     * again, gives up, as does one looking for its departure, which may
     * have been the flight's first. The fuel and payload load by the
     * record, see loads, which stays.
     * The avionics' power as watched, the arrival presets, and what the
     * aircraft holds as its own, see ownHeld and ownBack, stay the
     * flight's.
     */
    startOver() {
      this.generation++;
      this.looking = false;
      this.applied = null;
      this.latest = null;
      this.againFor = null;
      this.againSets = [];
      this.againWhy = "";
    }

    /**
     * Takes what the aircraft holds as the record of the fuel and
     * payload, see loads, nothing of it the pilot's, and returns it.
     * @returns {LoadsRecord}
     */
    takeLoads() {
      /** @type {LoadsRecord} */
      const r = Object.assign(loadsHeld(), {
        ran: !enginesOff(),
        at: simTime(),
        own: null,
      });
      this.loads = r;
      return r;
    }

    /**
     * Whether a load is in flight, see putting and loading, until its
     * read back ended.
     */
    inFlight() {
      return !!this.putting || !!this.loading();
    }

    /**
     * Marks the set-up's load in flight, see putting, as it sends it, and
     * returns what ends it once its read back ended, or where it was
     * started over before: the record is then what the aircraft holds,
     * see takeLoads, whatever it took, but not in a flight after it.
     * @returns {() => void}
     */
    putLoadsIn() {
      this.onLoad();
      /** @type {() => void} */
      let end = () => {};
      const done = new Promise((resolve) => {
        end = () => resolve(undefined);
      });
      const p = { done, end };
      this.putting = p;
      return () => {
        if (this.putting === p) {
          this.putting = null;
          this.loadsRun++;
          this.takeLoads();
        }
        p.end();
      };
    }

    /**
     * Waits for the loads in flight, see inFlight, at most SET_MS and
     * AP_VERIFY_MS, null for none: whether one still runs then.
     * @returns {Promise<boolean> | null}
     */
    loadsLanded() {
      /** @type {Promise<unknown>[]} */
      const waits = [];
      if (this.putting) {
        waits.push(this.putting.done);
      }
      const loading = this.loading();
      if (loading) {
        waits.push(loading.catch(() => {}));
      }
      if (waits.length === 0) {
        return null;
      }
      /** @type {any} */
      let timer = null;
      const out = new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), SET_MS + AP_VERIFY_MS);
      });
      return Promise.race([Promise.all(waits).then(() => false), out]).then(
        (late) => {
          clearTimeout(timer);
          return !!late && this.inFlight();
        },
      );
    }

    /**
     * Follows the record of the fuel and payload, see loads, with what
     * the aircraft holds now, also while the pilot's change is marked:
     * not without one, nor while a load is in flight, see inFlight. A
     * payload changed at any station, fuel added, or fuel gone with the
     * engines off at the look before faster than LOADS_BURN_GAL_MIN a
     * minute of sim time, is the pilot's, marked once, see LoadsRecord;
     * fuel gone with the engines running at the look before, or slower
     * with them off, as an APU burns it, burnt: the record follows it.
     * Stations added or gone are the aircraft's, taken as they are.
     */
    lookLoads() {
      const r = this.loads;
      if (!r || this.inFlight()) {
        return;
      }
      const now = loadsHeld();
      const running = !enginesOff();
      const at = simTime();
      const mark = () => {
        if (!r.own) {
          r.own = {
            now,
            was: { gallons: r.gallons, lbs: r.lbs, stations: r.stations },
          };
        }
      };
      // The stations both have: the pilot's where changed. Others, added
      // or gone, e.g. as the aircraft changed its layout, the aircraft's,
      // taken as they are.
      const shared = Math.min(now.stations.length, r.stations.length);
      for (let i = 0; i < shared; i++) {
        if (Math.abs(now.stations[i] - r.stations[i]) > PAYLOAD_TOLERANCE_LBS) {
          mark();
        }
      }
      if (now.stations.length !== r.stations.length) {
        r.stations = r.stations
          .slice(0, shared)
          .concat(now.stations.slice(shared));
        r.lbs = r.stations.reduce((a, b) => a + b, 0);
      }
      // Fuel gone since the look before: with the engines running then,
      // burnt, followed; else only as much as an APU burns in the sim
      // time since, also where they started meanwhile, the rest carried
      // to the next look: more than the tolerance is the pilot's.
      const gone = r.gallons - now.gallons;
      if (gone < -FUEL_TOLERANCE_GAL) {
        mark();
      } else if (gone > 0 && r.ran) {
        r.gallons = now.gallons;
      } else if (gone > 0) {
        const minutes =
          Number.isFinite(at) && Number.isFinite(r.at)
            ? Math.max(0, at - r.at) / 60
            : 0;
        r.gallons -= Math.min(gone, LOADS_BURN_GAL_MIN * minutes);
        if (r.gallons - now.gallons > FUEL_TOLERANCE_GAL) {
          mark();
        }
      }
      r.ran = running;
      r.at = at;
    }

    /**
     * Whether a set-up to start over with a tap, see anew, has one before
     * it to keep, should it not get to set, see giveUp: the app's own,
     * which set up in this flight, see applied, or, where that never
     * started, a route plugin's. Not while the app's own sets and has set
     * nothing yet: the tap's then sets up as at the start.
     */
    keepsEarlier() {
      return !!this.applied || !this.over;
    }

    /**
     * Gives up the set-up of w, the route waiting, to start over with a
     * tap on Send, see anew, as why, e.g. "taxiing", says: what was set up
     * stays, and so does state; onNotAnew is told, unless silent, as a
     * tap after it told why already.
     * @param {SetupFor} w
     * @param {string} why
     * @param {boolean} [silent]
     */
    giveUp(w, why, silent) {
      if (this.waiting === w) {
        this.waiting = null;
      }
      this.why = "";
      console.log(
        "[SkyDemonConnect] cockpit set-up for " +
          w.route.name +
          " not started over: " +
          why +
          "; what was set up stays",
      );
      if (!silent) {
        this.onNotAnew(why);
      }
    }

    /**
     * Logs once that w, the route waiting, sent with a tap on Send after
     * a set-up, waits for the avionics' power to start over, see setUp:
     * state still tells what was set up.
     * @param {SetupFor} w
     */
    waitAnew(w) {
      const r = w.renew;
      if (r && !r.told) {
        r.told = true;
        console.log(
          "[SkyDemonConnect] cockpit set-up for " +
            w.route.name +
            " waits for the avionics' power to start over; what was set up stays until then",
        );
      }
    }

    /**
     * What it is yet to do beside what a set-up did, "" for nothing: with
     * a tap, that it waits for the avionics' power to start over, see
     * waitAnew, or does; that one after it waits for their power, e.g. a
     * route's after the airport's alone, see set, or runs; that a set
     * again does, see again, with the lines of what it sets; and that it
     * loads the fuel and payload left out before the turnaround, see
     * loadLate, there once the avionics have power. For the EFB app's
     * page.
     */
    pending() {
      const waits = () =>
        SETUP_WAITS_TEXT + (this.powered ? " to last" : "") + ", ";
      const w = this.waiting;
      if (w && w.renew && w.renew.told) {
        return waits() + "to start over" + this.armedLine(w);
      }
      if (!this.done) {
        return this.state.startsWith(SETUP_RUNS_TEXT) ||
          this.state.startsWith(SETUP_WAITS_TEXT)
          ? this.state
          : "";
      }
      const l = this.lateLoads;
      const loads =
        !!l && l.newest && this.loadsOn && (l.route.loads || []).length > 0;
      const a = this.againFor;
      if (this.againSets.length > 0 && !(a && this.whyNot(a.w.route))) {
        return setupDoneText({
          summary:
            (a ? waits() : SETUP_RUNS_TEXT + ", ") +
            AGAIN_YET_TEXT +
            (loads ? " and " + LOADS_YET_TEXT : ""),
          lines: this.againSets,
        });
      }
      if (!l || !loads) {
        return "";
      }
      return this.turnedAt === this.landing &&
        !this.stable &&
        !this.whyNot(l.route)
        ? waits() + LOADS_YET_TEXT
        : "Cockpit set-up has yet " + LOADS_YET_TEXT;
    }

    /**
     * w, the route waiting, sent with a tap on Send, see anew, with its
     * departure, see withDeparture, and returns it, once it is still the
     * route waiting and can set: else null. Looked up before the set-up
     * starts over, see startOver, so that what was set up stays should
     * the aircraft taxi meanwhile, see giveUp: where nothing was set up
     * yet, it waits as at the start, see setUp. A tap meanwhile takes
     * its place.
     * @param {SetupFor} w
     * @param {() => boolean} current
     * @returns {Promise<SetupFor | null>}
     */
    async lookAnew(w, current) {
      this.lookingAnew = w;
      const found = await this.withDeparture(w);
      // A load in flight ends first, before what was set up is
      // forgotten, see loadsLanded: should the aircraft taxi meanwhile,
      // it stays, as below.
      const waited = this.loadsLanded();
      const stillLoads = waited ? await waited : false;
      if (this.lookingAnew === w) {
        this.lookingAnew = null;
      }
      // Forgotten meanwhile, which forget logs, or the flight left.
      if (this.waiting !== w || !current()) {
        if (this.waiting && this.waiting.renew && current()) {
          this.supersededLog(w);
        }
        return null;
      }
      const keep = !!w.renew && this.keepsEarlier();
      const late = this.whyNot(w.route);
      if (late && keep) {
        this.giveUp(w, late);
        return null;
      }
      if (late) {
        console.log(
          "[SkyDemonConnect] cockpit not set up: " +
            late +
            ", as it looked for the departure; it set nothing, so it tries again",
        );
        this.why = late;
        this.state = "Cockpit not set up: " + late + this.armedLine(w);
        this.done = false;
        return null;
      }
      if (stillLoads) {
        this.loadsLateLog();
      }
      return found;
    }

    /** Logs that a set-up loads none, as a load still runs after its wait. */
    loadsLateLog() {
      console.log(
        "[SkyDemonConnect] cockpit set-up: a load still runs after " +
          (SET_MS + AP_VERIFY_MS) / 1000 +
          " s, so it loads none",
      );
    }

    /**
     * Notes whether the avionics have power as the flight starts, see
     * watchPower: still on at its first poll, they weren't just turned
     * on. With reset, and again by a route plugin, whose first flight's
     * reset comes as the instrument loads, before the flight starts.
     */
    flightStarts() {
      this.poweredAtStart =
        typeof SimVar !== "undefined" && avionicsPowered(false);
    }

    /**
     * Sets up for route, just loaded or sent, with the sim's facilities
     * of its points, see SetupFor, and returns what to tell the pilot,
     * see attempt.
     * @param {ServerRoute} route
     * @param {any} departure
     * @param {any[]} fixes
     * why tells why it is set up, e.g. "sent by itself at its start",
     * which the log and state say, see armedLine.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @param {string} [why]
     * @returns {Promise<SetupTold | null>}
     */
    set(route, departure, fixes, current, flew, why) {
      // Sent with a tap on Send, see anew: of another route, the tap is
      // forgotten.
      const tap =
        this.tap && this.tap.id === route.id
          ? this.tap
          : this.waitingTap(route);
      this.tap = null;
      if (this.airportFirst(route, flew)) {
        this.behind = { route, departure, fixes, current, why, tap };
        return Promise.resolve(null);
      }
      if (!airportOnly(route)) {
        this.behind = null;
      }
      // None set up in this flight yet: as at the start.
      const renew = tap && tap.anew ? tap.renew : null;
      const plugin = !!tap && tap.plugin;
      // Once a flight: what the pilot set since stays, but what the
      // route, saved again or another from the same start, changed, see
      // again, and all with a tap. While a set-up looks for its
      // departure, it gives way to this one: see setUp.
      // After a set-up of the airport alone, see airport, a route sets
      // up as at the start, but what the pilot changed since stays, see
      // keepOwn: also where one of a route started since and gave way as
      // it looked for its departure, or stopped then, as it set nothing.
      const onAirport = this.over && airportOnly(this.setupRoute);
      const afterAirport =
        !airportOnly(route) &&
        (onAirport || (!!this.applied && this.applied.alone));
      if (
        this.over &&
        !this.looking &&
        !renew &&
        !(onAirport && afterAirport)
      ) {
        if (this.setupRoute && route.id === this.setupRoute.id) {
          // The same route again, e.g. sent once more: what waits stays.
          return Promise.resolve(null);
        }
        if (!sameStart(route, this.setupRoute)) {
          // From another start: a set again waiting is not of it.
          this.forgetAgain();
          return Promise.resolve(null);
        }
        // A tap's of the route before, still looking for its departure,
        // would set that one over this one: it gives up, as with the next
        // poll, see keep.
        const tapped = this.waiting;
        if (
          tapped &&
          tapped.renew &&
          tapped.route.id !== route.id &&
          !airportOnly(tapped.route)
        ) {
          this.giveUp(tapped, "another route came");
        }
        this.setupRoute = route;
        this.againFor = { w: { route, departure, fixes }, current };
        this.againSets = [];
        return this.tryAgain(flew);
      }
      /** @type {SetupFor} */
      const w = renew
        ? { route, departure, fixes, renew }
        : { route, departure, fixes };
      if (plugin) {
        w.plugin = true;
      }
      if (tap) {
        w.tapped = true;
        w.still = true;
      }
      if (afterAirport && !renew) {
        w.afterAirport = true;
      }
      this.waiting = w;
      this.parked = null;
      if (why) {
        w.why = why;
        console.log(
          "[SkyDemonConnect] cockpit set-up for " + route.name + ": " + why,
        );
      }
      return this.attempt(current, flew);
    }

    /**
     * The tap which waits to start the set-up over, for route, null for
     * none: its own, as it comes once more, e.g. loaded again after the
     * avionics emptied their flight plan with their power, or that of the
     * airport alone, see airport: a route that comes from where the
     * aircraft stands takes the airport's place, as it does without a
     * tap, and all of it is set up anew as the pilot tapped for.
     * @param {ServerRoute} route
     */
    waitingTap(route) {
      const w = this.waiting;
      if (!w || !w.renew) {
        return null;
      }
      const same = w.route.id === route.id;
      return same ||
        (airportOnly(w.route) && !airportOnly(route) && nearStart(route))
        ? {
            id: route.id,
            renew: same ? w.renew : {},
            anew: true,
            plugin: !!w.plugin,
          }
        : null;
    }

    /**
     * Whether the airport's set-up alone, see airport, is still to run
     * where the aircraft stands, before it has flown, as flew tells, while
     * route starts elsewhere, e.g. one loaded with a tap cold and dark: it
     * goes first, as route's only waits for its start, see behind.
     * @param {ServerRoute} route
     * @param {SetupFlew} flew
     */
    airportFirst(route, flew) {
      const w = this.waiting;
      return (
        flew === false &&
        !airportOnly(route) &&
        positionKnown() &&
        !nearStart(route) &&
        (!!this.airportSearch ||
          (!!w && airportOnly(w.route)) ||
          (this.looking && airportOnly(this.setupRoute)))
      );
    }

    /**
     * Sets up for the route that waited until the airport's set-up has
     * run, see airportFirst, once it has, or the aircraft is near the
     * route's start: null while it waits, or for none.
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null> | null}
     */
    takeBehind(flew) {
      const b = this.behind;
      if (!b || this.airportFirst(b.route, flew)) {
        return null;
      }
      this.tap = b.tap;
      return this.set(b.route, b.departure, b.fixes, b.current, flew, b.why);
    }

    /**
     * With each poll of a flight: watches the avionics' power, see
     * watchPower, and sets up for the route waiting for it, if it has
     * come, see attempt, also one behind the airport's, see takeBehind,
     * else sets again, see tryAgain, or loads the fuel and payload left
     * out, see loadLate.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    tick(current, flew) {
      this.polls++;
      this.watchPower(this.polls === 1 && this.poweredAtStart);
      return (this.takeBehind(flew) || this.attempt(current, flew))
        .then((told) => told || this.tryAgain(flew))
        .then((told) => told || this.loadLate(current, flew));
    }

    /**
     * Loads the fuel and payload of the route set up with a tap after a
     * landing before its turnaround, see heldUp, which loaded none, e.g.
     * as the engine ran, see lateLoads: once in that turnaround, where and
     * as its set-up would then, see whyNot, watchPower and decideLoads,
     * while the route is the newest. Returns what to tell in place of what
     * the set-up told, null for nothing new.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    async loadLate(current, flew) {
      const l = this.lateLoads;
      const base = this.toldLast;
      if (
        !l ||
        !l.newest ||
        flew !== false ||
        !this.done ||
        !base ||
        this.whyNot(l.route) ||
        this.inFlight() ||
        !this.watchPower()
      ) {
        return null;
      }
      const generation = this.generation;
      /** @type {string[]} */
      const skipped = [];
      const w = { route: l.route, departure: null, fixes: [] };
      const plan = this.decideLoads(w, w, skipped);
      const load = plan ? this.sendLoad(plan, readBacks()) : null;
      try {
        if (load) {
          await load.sent;
        }
      } finally {
        // Until then still to come, see pending; a set-up since has its own.
        if (this.lateLoads === l) {
          this.lateLoads = null;
        }
      }
      if (generation !== this.generation || !current()) {
        return null;
      }
      const line = load && load.back.line;
      const loads = this.loadLines(plan, line);
      const news = loads.lines
        .concat(skipped)
        .filter((n) => !base.lines.includes(n));
      if (news.length === 0) {
        return null;
      }
      for (const n of news) {
        console[loads.bad.includes(n) ? "error" : "log"](
          "[SkyDemonConnect] cockpit set-up: " + n,
        );
      }
      const failed = base.failed.concat(line && !line.ok ? ["LOAD"] : []);
      const parts = base.parts.concat(
        summaryParts([], !!line && line.ok, l.route),
      );
      /** @type {SetupTold} */
      const told = Object.assign({}, base, {
        summary: setupSummary(parts, failed, base.again),
        lines: base.lines
          .filter((b) => !b.startsWith("Fuel and payload not loaded: "))
          .concat(news),
        ok: failed.length === 0,
        route: l.route,
        parts,
        failed,
        later: Promise.resolve(null),
        sim: false,
        late: true,
      });
      this.state = setupDoneText(told);
      this.latest = told;
      this.toldLast = told;
      return told;
    }

    /**
     * Forgets the set again waiting, see againFor, and has one queued or
     * running give up, see againSeq: another route took over, see set.
     */
    forgetAgain() {
      this.dropAgain();
      this.againSeq++;
    }

    /**
     * Drops the set again waiting, see againFor, or one that gave up: the
     * route set up is again the one before it, see ranRoute, so that its
     * own, should it come back, sets again what it changes, see set.
     */
    dropAgain() {
      this.againFor = null;
      /** @type {string[]} */
      this.againSets = [];
      this.setupRoute = this.ranRoute;
    }

    /**
     * Sets again for the route waiting to, see againFor, once the set-up
     * has run, the switch is on and the aircraft at the route's start,
     * not taxiing, as the set-up waits, see whyNot, after the set again
     * running, if any; and, where it has something to set, once the
     * avionics' power lasted, see again; given up once flown. With each
     * poll, see tick, and as the route comes, see set. Returns what to
     * tell, see again.
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    tryAgain(flew) {
      const p = this.againFor;
      if (!p) {
        return Promise.resolve(null);
      }
      const what =
        "[SkyDemonConnect] cockpit set-up for " +
        p.w.route.name +
        ", as the route changed: ";
      if (flew === true) {
        this.againFor = null;
        this.againSets = [];
        console.log(what + "not set again, the aircraft has flown");
        return Promise.resolve(null);
      }
      // Nor while it still reads back what it set, after one of the
      // airport alone, whose values applied still has.
      const why =
        !this.applied || this.applied.alone
          ? "the set-up hasn't run yet"
          : this.whyNot(p.w.route) ||
            (this.againSets.length > 0 && !this.watchPower()
              ? AGAIN_NO_POWER
              : "");
      if (why) {
        if (why !== this.againWhy) {
          this.againWhy = why;
          console.log(what + "waits, " + why);
        }
        return Promise.resolve(null);
      }
      this.againFor = null;
      this.againWhy = "";
      const seq = this.againSeq;
      const run = this.againRun
        .then(() => this.again(p.w, p.current, seq))
        .then((told) => {
          // Told by now, or nothing to: but while it waits.
          if (!this.againFor) {
            this.againSets = [];
          }
          return told;
        });
      this.againRun = run;
      return run;
    }

    /**
     * Whether the avionics' power is stable: from the flight's first
     * poll, first, on, as it was on already as the flight started, see
     * poweredAtStart, else once it lasted SETUP_POWER_MS, by a timer.
     * Cold and dark, as they boot, the radios may restore frequencies of
     * their own over what was set: also where they were turned on just
     * before the first poll. Power lost waits anew. Each change of the
     * power is logged, see notePower. What the aircraft holds without
     * it, after a set-up, is kept in dark, by which what the avionics
     * change until it lasted is told, see noteBooted.
     * @param {boolean} [first]
     */
    watchPower(first) {
      const had = this.powered;
      if (!this.notePower()) {
        if (had) {
          // Also where it came, but went before it lasted.
          this.noteBooted();
        }
        this.unpowered();
        this.stable = false;
        this.dark = this.applied ? this.asBooted(this.values()) : null;
        return false;
      }
      if (this.stable) {
        return true;
      }
      if (first) {
        this.stable = true;
        return true;
      }
      this.noteBooted();
      if (this.stableTimer === null) {
        this.stableTimer = setTimeout(() => {
          this.stableTimer = null;
          if (!avionicsPowered(this.busSeen)) {
            return;
          }
          this.stable = true;
          this.noteBooted();
          this.dark = null;
          console.log(
            "[SkyDemonConnect] the avionics' power lasted " +
              SETUP_POWER_MS / 1000 +
              " s",
          );
        }, SETUP_POWER_MS);
      }
      return false;
    }

    /**
     * Notes in booted, until the avionics' power lasted, what they changed
     * since the last look without it, see dark: as they start, the radios
     * may restore frequencies of their own, which the pilot didn't change
     * after the set-up. One the pilot changes in those seconds can't be
     * told apart, as before a set-up.
     */
    noteBooted() {
      const dark = this.dark;
      if (!dark) {
        return;
      }
      this.booted = new Map();
      for (const [key, at] of Object.entries(this.values())) {
        if (!sameSetupVar(key, at, dark[key])) {
          this.booted.set(key, { at, was: dark[key] });
        }
      }
    }

    /**
     * now, what the aircraft holds, by key, but where it still has what
     * the avionics changed as they started, see noteBooted, what it held
     * before: by which what the pilot changed since a set-up is told.
     * @param {Record<string, number>} now
     */
    asBooted(now) {
      const out = Object.assign({}, now);
      for (const [key, { at, was }] of this.booted) {
        if (sameSetupVar(key, now[key], at)) {
          out[key] = was;
        }
      }
      return out;
    }

    /**
     * Notes whether the avionics have power now, see avionicsPowered, and
     * returns it: logged, with the power signals, see powerSummary, as it
     * changes, and as first seen in a flight; power, kept, as the signals'
     * key changes.
     */
    notePower() {
      this.busSeen = this.busSeen || avionicsBusSeen();
      const powered = avionicsPowered(this.busSeen);
      const now = powerSummary();
      if (now.key !== this.power.key) {
        this.power = now;
      }
      if (powered !== this.powered) {
        this.powered = powered;
        console.log(
          "[SkyDemonConnect] the avionics' power is " +
            (powered ? "on" : "off") +
            ": " +
            this.power.text,
        );
      }
      return powered;
    }

    /** Forgets the avionics' power: see watchPower. */
    unpowered() {
      if (this.stableTimer !== null) {
        clearTimeout(this.stableTimer);
        this.stableTimer = null;
      }
    }

    /** The values of SETUP_VARS by key, in the sim now. */
    values() {
      /** @type {Record<string, number>} */
      const out = {};
      for (const key of Object.keys(SETUP_VARS)) {
        out[key] = setupVar(key);
      }
      return out;
    }

    /**
     * Sets up for the route waiting and returns what to tell the pilot,
     * null for nothing: each value by its key event, as MSFS's standard
     * input sets it, the fuel and payload as the EFB app's Load puts
     * them, whatever the aircraft held, all read back AP_VERIFY_MS later.
     * One read back neither as set nor unchanged was changed meanwhile,
     * see readStep: its line says so, and the recheck sets it again, as
     * one not taken, see recheck.
     * Not while the aircraft taxies, faster than TAXI_OUT_KT, nor away
     * from the route's start, nor while it is off: the route waits then,
     * tried again with each poll, see tick, the reason in state, also on
     * the ground after a landing until the turnaround; given up once
     * flown. flew tells whether the aircraft has flown in this flight, see
     * SetupFlew, current whether the flight it was for still runs.
     * One that fails says so in state, in the flight it was for, and
     * rejects: it isn't left saying it sets up.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    async attempt(current, flew) {
      const generation = this.generation;
      try {
        return await this.setUp(current, flew);
      } catch (e) {
        if (generation === this.generation) {
          this.state = "Cockpit not set up: " + errorText(e);
          this.done = false;
        }
        throw e;
      }
    }

    /**
     * attempt, without its failure said.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    async setUp(current, flew) {
      const w = this.waiting;
      // Once a flight, but a tap's, see anew, while it doesn't look for
      // its departure yet.
      if (
        !w ||
        (this.over &&
          !w.renew &&
          !(w.afterAirport && airportOnly(this.setupRoute))) ||
        this.lookingAnew === w
      ) {
        return null;
      }
      // A tap's after a set-up waits only for the avionics' power: else
      // what was set up stays.
      const keep = !!w.renew && this.keepsEarlier();
      if (this.heldUp(w, flew, keep)) {
        return null;
      }
      this.noteTurnaround(w);
      if (!this.watchPower()) {
        if (keep) {
          this.waitAnew(w);
        } else {
          this.waitForPower();
        }
        return null;
      }
      /** @type {SetupFor | null} */
      let found = null;
      // Taken now: a set-up that gives way meanwhile drops it, see looked.
      const renew = w.renew;
      if (renew) {
        // What was set up stays until it can set, see startOver.
        found = await this.lookAnew(w, current);
        if (!found) {
          return null;
        }
        this.startOver();
      } else if (w.afterAirport) {
        // The airport's set-up, and its reads again, give up: this one's
        // values go in over them. What it set, see applied, stays for
        // keepOwn.
        this.generation++;
      }
      const generation = this.generation;
      this.over = true;
      this.overAt = positionKnown() ? planePosition() : null;
      this.waiting = null;
      this.setupRoute = w.route;
      this.ranRoute = w.route;
      const started =
        SETUP_RUNS_TEXT + ": the avionics' power lasted, setting up";
      console.log("[SkyDemonConnect] " + started);
      this.state = started + this.armedLine(w);
      this.done = false;
      if (!found) {
        // Set meanwhile, a newer route waits instead, see set.
        this.looking = true;
        found = await this.withDeparture(w);
        // A load in flight ends first: the app's Load or load again, or
        // the load of a set-up before, see putting, as it still looks, so
        // that a tap meanwhile takes over as below. What the aircraft
        // holds then is what it compares with, see lookLoads. A tap's
        // waits before it starts over, see lookAnew.
        const waited = this.loadsLanded();
        const stillLoads = waited ? await waited : false;
        if (!this.looked(w, current, generation)) {
          return null;
        }
        if (stillLoads) {
          this.loadsLateLog();
        }
      }
      // What the aircraft held right before: a value read back as it was
      // is not taken, see recheck too.
      const now = this.values();
      // After the airport's alone, a tap since stays, see keepOwn.
      if (!w.afterAirport) {
        this.forgetTaps();
      }
      const d = this.decide(w, found, now);
      const { steps, plan } = d;

      // The set-up runs while its flight does: once it started, a route
      // that comes isn't set up in this flight, see set.
      const live = () => generation === this.generation && current();
      // Each read back after its own set, see readBacks.
      const after = readBacks();
      const reading = setAndRead(steps, live, after);
      /** @type {Promise<unknown>[]} */
      const sends = reading.slice();
      const load = plan ? this.sendLoad(plan, after) : null;
      if (load) {
        sends.push(load.sent);
      }
      /** @type {{ got: number, side: number | undefined }[]} */
      let reads;
      try {
        await Promise.all(sends);
        reads = await Promise.all(reading);
        // Also with nothing to read back: a flight left meanwhile, as the
        // sim may be out of it for a moment, may have read the aircraft
        // as having nothing to set, so it tries again, see aborted.
        if (sends.length === 0) {
          await sleep(AP_VERIFY_MS);
        }
      } finally {
        // Its load ended, also where started over meanwhile or failed:
        // what the aircraft holds is the record, see takeLoads.
        if (load) {
          load.end();
        }
      }
      // Started over meanwhile, see startOver: the set-up after tells.
      if (generation !== this.generation && current()) {
        this.supersededLog(w);
        return null;
      }
      if (!current()) {
        this.aborted(w, generation, sends.length === 0);
        return null;
      }
      const line = load && load.back.line;
      const told = this.tellSetUp(d, reads, line);
      const loaded = !!line && line.ok;
      told.later = this.recheck(told, steps, loaded, current, generation, true);
      return told;
    }

    /**
     * Whether something holds up the set-up of w, the route waiting, now,
     * see attempt, by flew: said in the log and state, or, where keep, of
     * a tap's whose set-up before stays, see keepsEarlier, it gives up.
     * @param {SetupFor} w
     * @param {SetupFlew} flew
     * @param {boolean} keep
     */
    heldUp(w, flew, keep) {
      // After a landing, why it waits for the turnaround, see flown, once
      // nothing else holds it up; never for a route from where the flight
      // flown began, see flewFrom, but with a tap, or the airport alone,
      // which sets up in each turnaround, also back at the departure. With
      // a tap it waits for none, e.g. as the engine runs on for the next
      // flight, while the aircraft stands still from the tap on: once it
      // moves, as on its way in, the turnaround sets it up.
      if (w.still && this.whyNot(w.route)) {
        w.still = false;
      }
      const untilTurnaround = typeof flew === "string" && !w.still ? flew : "";
      // Not with the set-up off, which whyNot says, as a tap sets
      // nothing up then.
      const flownFrom =
        this.on &&
        this.landing > 0 &&
        !w.tapped &&
        !w.renew &&
        !airportOnly(w.route) &&
        this.flewFrom(w.route)
          ? w.route.name + " starts near where the aircraft took off"
          : "";
      if (keep) {
        const not =
          flew === true
            ? "the aircraft has flown"
            : this.whyNot(w.route) || untilTurnaround;
        if (not) {
          this.giveUp(w, not);
          return true;
        }
      }
      const why =
        flew === true
          ? "the aircraft has flown"
          : flownFrom || this.whyNot(w.route) || untilTurnaround;
      if (why !== this.why && why) {
        console.log("[SkyDemonConnect] cockpit not set up: " + why);
      }
      this.why = why;
      if (!why) {
        return false;
      }
      // A route from where the flight flown began is left alone on
      // purpose: said so, and, in the EFB app, that a tap sets it up all
      // the same, see SET_UP_FLOWN_TEXT.
      this.state =
        (why === flownFrom
          ? "Cockpit left as it is: " + why + SET_UP_FLOWN_TEXT
          : "Cockpit not set up: " + why) + this.armedLine(w);
      this.done = false;
      // Tried again with each poll, see tick, should the reason go,
      // e.g. the switch turned on, the aircraft settled at the start
      // as the flight starts or stopped taxiing, or stood on blocks
      // after a landing with every engine stopped: not once flown.
      if (flew === true || flownFrom) {
        this.waiting = null;
      }
      return true;
    }

    /**
     * Notes that w, the route waiting, sets up in a turnaround, see flown
     * and turnaroundWhy: said once, also while it waits for the avionics'
     * power; not once the aircraft moved on the ground since the landing,
     * see moved, where it sets up as at a start, nor with a tap before the
     * turnaround, see heldUp.
     * @param {SetupFor} w
     */
    noteTurnaround(w) {
      const landed =
        this.landing > 0 &&
        this.movedFor !== this.landing &&
        this.turnedAt === this.landing;
      if (landed && !w.turned && !w.renew) {
        w.turned = true;
        const turned = turnaroundWhy(w.route, this.turnText);
        w.why = turned;
        console.log(
          "[SkyDemonConnect] cockpit set-up for " +
            w.route.name +
            ": " +
            turned,
        );
      }
    }

    /**
     * Whether the set-up of w, begun in the flight of generation, see
     * setUp, still sets once it looked for its departure, which ends
     * here: where not, why is logged, and in state, see aborted and
     * stopped.
     * @param {SetupFor} w
     * @param {() => boolean} current
     * @param {number} generation
     */
    looked(w, current, generation) {
      // A flight left meanwhile reset it, and its next set-up may look.
      if (generation === this.generation) {
        this.looking = false;
      } else if (current()) {
        // Started over meanwhile, see startOver: the set-up after sets.
        this.supersededLog(w);
        return false;
      }
      if (!current()) {
        this.aborted(w, generation, true);
        return false;
      }
      // The lookup may have taken a while: not once the set-up was
      // turned off, the aircraft left the start or taxies, or a route
      // came, e.g. the same, sent again once its points were found.
      // Set meanwhile, see set, though cleared by setUp.
      const again = this.waiting;
      if (again && again.renew) {
        // Sent with a tap meanwhile: that one sets, see startOver, as
        // the flight's first, as this one set nothing.
        this.supersededLog(w);
        this.over = false;
        delete again.renew;
        return false;
      }
      let late = this.whyNot(w.route);
      if (again) {
        late =
          again.route.id === w.route.id
            ? "the route came again"
            : "a newer route came";
      }
      if (late) {
        this.stopped(w, generation, late);
        return false;
      }
      return true;
    }

    /**
     * Decides what the set-up of w sets, see SetupDecided, found being w
     * with its departure, by now, what the aircraft holds, and takes the
     * record of the fuel and payload, see loads, where there is none yet.
     * @param {SetupFor} w
     * @param {SetupFor} found
     * @param {Record<string, number>} now
     * @returns {SetupDecided}
     */
    decide(w, found, now) {
      /** @type {string[]} */
      const skipped = [];
      /** @type {SetupStep[]} */
      const steps = [];
      // The airport alone, see airport: its QNH and COM radios, nothing
      // of a route's.
      const alone = airportOnly(w.route);
      if (alone) {
        skipped.push(
          "Autopilot altitude, heading bug, courses, NAV, ADF and transponder not set, fuel and payload not loaded: no route",
        );
      } else {
        altitudeSteps(found, steps, skipped, () => this.altInitialized());
        courseSteps(found, steps, skipped);
      }
      qnhSteps(found, steps, skipped);
      // What the set-up picks the radios' frequencies from, for the log.
      this.freqs = frequencyList(found.departure);
      comSteps(found, steps, skipped);
      if (!alone) {
        navaidSteps(found, steps, skipped);
        transponderSteps(found, steps, skipped, this.transponderDone());
      }
      // What the pilot changed since the set-up of the airport alone.
      const own = w.afterAirport
        ? this.keepOwn(steps, now)
        : { lines: [], steps: [] };
      const plan = this.decideLoads(w, found, skipped);
      // With a tap before the turnaround, which loads them then.
      this.lateLoads =
        !alone && !plan && this.landing > 0 && this.turnedAt !== this.landing
          ? { route: w.route, newest: true }
          : null;

      // What the aircraft held right before the flight's first set-up of
      // each, see ownHeld: of a set-up started over, the one before's.
      for (const s of steps) {
        if (!this.ownHeld.has(s.key)) {
          this.ownHeld.set(s.key, now[s.key]);
        }
      }
      return { w: found, now, alone, steps, skipped, own, plan };
    }

    /**
     * Whether a set-up no longer sets the transponder: once in the flight,
     * not in a turnaround, see transponderSteps.
     */
    transponderDone() {
      return (
        this.ownHeld.has("xpdr") ||
        (this.landing > 0 && this.movedFor !== this.landing)
      );
    }

    /**
     * The fuel and payload the set-up of w loads, see loadsPlan, found
     * and skipped as decide has them, null for none.
     * @param {SetupFor} w
     * @param {SetupFor} found
     * @param {string[]} skipped
     * @returns {ReturnType<typeof loadsPlan>}
     */
    decideLoads(w, found, skipped) {
      const alone = airportOnly(w.route);
      /** @type {ReturnType<typeof loadsPlan>} */
      let plan = null;
      // Tapped after a route plugin's set-up, with no record: what the
      // aircraft holds is the pilot's, see LoadsRecord.
      if (w.plugin && !this.loads) {
        this.takeLoads().own = { now: null, was: null };
      }
      this.lookLoads();
      // The airport alone has nothing to load.
      if (!alone && !this.loadsOn && (w.route.loads || []).length > 0) {
        skipped.push("Fuel and payload not loaded: " + LOADS_OFF_WHY);
      } else if (!alone && this.inFlight()) {
        // Its own read back would see these as the pilot's change.
        skipped.push("Fuel and payload not loaded: " + LOAD_RUNS_WHY);
      } else if (!alone) {
        plan = loadsPlan(found, this.loads, skipped);
      }
      // The flight's first set-up that loads none: what the aircraft
      // holds is the record from now on, also with the engines running;
      // not mid-load, whose end takes it. Not the airport's alone, which
      // has nothing of them: the route's after it takes it.
      if (!alone && !plan && !this.loads && !this.inFlight()) {
        this.takeLoads();
      }
      return plan;
    }

    /**
     * Puts plan's fuel and payload in, see putLoadsIn and putLoads, and
     * reads them back by after, see readBacks: sent, which ends then, or
     * fails as the load does; end, which ends the load for the record;
     * back, its line the load's once read back, null before.
     * @param {NonNullable<ReturnType<typeof loadsPlan>>} plan
     * @param {ReturnType<typeof readBacks>} after
     */
    sendLoad(plan, after) {
      /** @type {{ line: ReturnType<typeof loadedLine> | null }} */
      const back = { line: null };
      const end = this.putLoadsIn();
      const sent = after(putLoads(plan))
        .then(end, (e) => {
          end();
          throw e;
        })
        .then(() => {
          back.line = loadedLine(plan);
        });
      return { sent, end, back };
    }

    /**
     * Tells what a set-up did, as d decided it, by reads, what each of
     * its steps read back, and load, its load's line, null without: in
     * the log and state, and returns it for the pilot, see attempt. Sets
     * the avionics' fuel totalizer too, see setTotalizer, and notes what
     * was applied.
     * @param {SetupDecided} d
     * @param {{ got: number, side: number | undefined }[]} reads
     * @param {ReturnType<typeof loadedLine> | null} load
     * @returns {SetupTold}
     */
    tellSetUp(d, reads, load) {
      const { steps, own } = d;
      const route = d.w.route;
      /** @type {string[]} */
      const lines = [];
      /** @type {string[]} */
      const failed = [];
      // The lines of what the aircraft didn't take, logged as errors.
      const bad = new Set();
      for (const [i, s] of steps.entries()) {
        const r = reads[i];
        const line = readStep(s, d.now, r.got);
        s.side = r.side;
        if (s.result === "not") {
          failed.push(s.label);
          bad.add(line);
        }
        if (line) {
          lines.push(line);
        }
      }
      const loads = this.loadLines(d.plan, load);
      lines.push(...loads.lines);
      loads.bad.forEach((line) => bad.add(line));
      if (load && !load.ok) {
        failed.push("LOAD");
      }
      const loaded = !!load && load.ok;
      // For the airport alone, which and why first, e.g. "For EDDS,
      // without a route: your newest route starts 120 NM away". With a tap
      // of its own, that and when, which tells it from the one before.
      const head =
        d.alone || (d.w.why || "").startsWith(SET_UP_TAPPED)
          ? [this.armedLine(d.w).slice(1)].filter(Boolean)
          : [];
      const all = head.concat(lines, own.lines, d.skipped);
      for (const line of all) {
        console[bad.has(line) ? "error" : "log"](
          "[SkyDemonConnect] cockpit set-up: " + line,
        );
      }
      const parts = summaryParts(steps, loaded, route);
      /** @type {SetupTold} */
      const told = {
        summary: setupSummary(parts, failed),
        lines: all,
        ok: failed.length === 0,
        route,
        parts,
        failed,
        later: Promise.resolve(null),
      };
      this.state = setupDoneText(told);
      this.done = true;
      this.latest = told;
      this.toldLast = told;
      this.applied = {
        steps: new Map(steps.concat(own.steps).map((st) => [st.key, st])),
        departure: d.w.departure,
        vfr: !!route.vfr,
        before: d.now,
        alone: d.alone,
        told: new Map(),
        reread: false,
        settled: false,
      };
      // The aircraft's own from before it are none since.
      this.booted = new Map();
      return told;
    }

    /**
     * The lines of a load of plan, whose line, once read back, is load,
     * see loadedLine, null without one: its own and, for fuel loaded and
     * taken, that of the avionics' fuel totalizer, which it sets then, see
     * setTotalizer: with each load of a set-up, not of a set again nor of
     * a read again, which load none. bad are those to log as errors.
     * @param {ReturnType<typeof loadsPlan>} plan
     * @param {ReturnType<typeof loadedLine> | null} load
     * @returns {{ lines: string[], bad: string[] }}
     */
    loadLines(plan, load) {
      if (!plan || !load) {
        return { lines: [], bad: [] };
      }
      const own = { line: load.line, ok: load.ok };
      const totalizer = load.fuel ? this.setTotalizer(plan) : null;
      const all = totalizer ? [own, totalizer] : [own];
      return {
        lines: all.map((l) => l.line),
        bad: all.filter((l) => !l.ok).map((l) => l.line),
      };
    }

    /**
     * Takes out of steps, a route's set-up's after a set-up of the airport
     * alone, see set, those the pilot changed since that set-up, of what
     * applied has of it: what the aircraft holds now, now, then stays, as
     * a route saved again keeps it, see again, and so does one it didn't
     * take, which the aircraft may have changed itself. Not one still as
     * set before the avionics started, see asBooted, nor one that went
     * back, see wentBack, nor one that holds what the route's sets
     * already, nor one the airport's didn't set, which is the route's own,
     * but what the pilot tapped since, see holdsTap. Returns their lines,
     * e.g. "COM1 121.900 stays, not set to 121.855: you changed it after
     * the set-up", and their steps, as kept, see again, for applied.
     * @param {SetupStep[]} steps
     * @param {Record<string, number>} now
     * @returns {{ lines: string[], steps: SetupStep[] }}
     */
    keepOwn(steps, now) {
      /** @type {{ lines: string[], steps: SetupStep[] }} */
      const out = { lines: [], steps: [] };
      const a = this.applied;
      if (!a) {
        return out;
      }
      const booted = this.asBooted(now);
      for (const st of steps.slice()) {
        const was = a.steps.get(st.key);
        const held = now[st.key];
        const tapped = this.holdsTap(st.key, held);
        if (
          sameSetupVar(st.key, held, st.want) ||
          (!tapped &&
            (!was ||
              (was.result !== "kept" &&
                ([held, booted[st.key]].some(
                  (v) => stillSet(was, v) || takenLine(was, v),
                ) ||
                  this.wentBack(a, was, held)))))
        ) {
          continue;
        }
        steps.splice(steps.indexOf(st), 1);
        out.lines.push(
          staysLine(st, held, changedSince(tapped ? undefined : was)),
        );
        out.steps.push(Object.assign({}, was || st, { result: "kept" }));
      }
      return out;
    }

    /**
     * Whether held, what the aircraft holds now of was, a step of a's, is
     * to be set again, as a's reads again would have done, see
     * recheckPass, had they not given up for the route's set-up: any
     * value until the first of them, then a radio's own that it put back,
     * until the last is over; not a radio flipped.
     * @param {SetupApplied} a
     * @param {SetupStep} was
     * @param {number} held
     */
    wentBack(a, was, held) {
      const side = /** @type {Record<string, string>} */ (RADIO_SIDES)[was.key];
      return (
        !radioFlipped(was, a.steps.get(side)) &&
        (!a.reread || (!a.settled && !!side && this.isOwn(was.key, held)))
      );
    }

    /**
     * Whether got, of SETUP_VARS' key, is the aircraft's own: what it held
     * right before the flight's first set-up, see ownHeld, or what it put
     * back, or held as one not taken at first, in the flight, see ownBack.
     * @param {string} key
     * @param {number} got
     */
    isOwn(key, got) {
      const held = this.ownHeld.get(key);
      return (this.ownBack.get(key) || [])
        .concat(held === undefined ? [] : held)
        .some((v) => sameSetupVar(key, got, v));
    }

    /**
     * Takes want, tuned now into the radio of SETUP_VARS' key by a tap of
     * the pilot's on the EFB app's page, see its Tuner, for the pilot's
     * own, as a set again keeps it, see again: this set-up's, by a set
     * again or a read again, leaves it for the flight. Not where the
     * set-up set the same, or nothing there. A read again also leaves the
     * radio flipped to it, see holdsTap, and so does a route plugin's,
     * told by TAPPED_VARS, whose set-up clears them: what was tapped
     * before it is no more the pilot's here either. Returns what takes all
     * that back, for one the aircraft didn't take.
     * @param {string} key
     * @param {number} want
     * @returns {() => void}
     */
    takeOwn(key, want) {
      const { last } = TAPPED_VARS[key];
      const told = Number(SimVar.GetSimVarValue(last, "number")) > 0;
      const taps = (told && this.tapsOf(key)) || [];
      taps.push(want);
      this.tapped.set(key, taps);
      this.tellTaps(key, taps);
      const a = this.applied;
      const was = a && a.steps.get(key);
      let back = () => {};
      if (
        a &&
        was &&
        was.result !== "kept" &&
        !sameSetupVar(key, want, was.want)
      ) {
        const kept = Object.assign({}, was, { result: "kept" });
        a.steps.set(key, kept);
        back = () => {
          if (a.steps.get(key) === kept) {
            a.steps.set(key, was);
          }
        };
      }
      return () => {
        taps.splice(taps.indexOf(want), 1);
        this.tellTaps(key, taps);
        back();
      };
    }

    /**
     * Tells a route plugin which of taps, the ones of SETUP_VARS' key, the
     * radio may hold now, see TAPPED_VARS.
     * @param {string} key
     * @param {number[]} taps
     */
    tellTaps(key, taps) {
      const { last, active } = TAPPED_VARS[key];
      const there = radioSide(key);
      sendKey(last, "number", taps[taps.length - 1] || 0);
      sendKey(active, "number", isTapped(key, there, taps) ? there : 0);
    }

    /** Forgets what the pilot tapped before a set-up, see takeOwn. */
    forgetTaps() {
      this.tapped = new Map();
      for (const { last, active } of Object.values(TAPPED_VARS)) {
        for (const name of [last, active]) {
          if (Number(SimVar.GetSimVarValue(name, "number")) > 0) {
            sendKey(name, "number", 0);
          }
        }
      }
    }

    /**
     * What the pilot tapped into the radio of SETUP_VARS' key since the
     * last set-up began to set, see takeOwn: undefined for none. In the
     * route plugin, those of TAPPED_VARS alone.
     * @param {string} key
     * @returns {number[] | undefined}
     */
    tapsOf(key) {
      const own = this.tapped.get(key);
      const vars = TAPPED_VARS[key];
      if (own || !vars) {
        return own;
      }
      const told = [vars.last, vars.active]
        .map((name) => Number(SimVar.GetSimVarValue(name, "number")))
        .filter((v) => v > 0);
      return told.length > 0 ? told : undefined;
    }

    /**
     * Whether the radio of SETUP_VARS' key, at got, holds what the pilot
     * tapped into its standby, see takeOwn, also as the aircraft rounded
     * it: there, or flipped to its active, whose both sides are the
     * pilot's then.
     * @param {string} key
     * @param {number} got
     */
    holdsTap(key, got) {
      const side = /** @type {Record<string, string>} */ (RADIO_SIDES)[key];
      const own = this.tapsOf(key);
      const taps = own || this.tapsOf(side) || [];
      return (
        isTapped(key, got, taps) ||
        (!!own && isTapped(key, radioSide(key), taps))
      );
    }

    /**
     * Sets the avionics' fuel totalizer, see totalizer, to the fuel on
     * board as they count it, read now, once the set-up loaded plan's
     * fuel and read it back as taken, also where the tanks held it
     * already: it may count otherwise, e.g. the G1000's took a drop of a
     * load before for fuel used, or kept the flight before's. Returns its
     * line, in the unit the route shows fuel in, as the fuel's line, e.g.
     * { line: "G1000 fuel totalizer set to 66.0 gal: the fuel on board",
     * ok: true }, or "G3000 …: the usable fuel on board", or, not ok, why
     * it wasn't set, logged as an error; null for nothing, without such
     * avionics. Its failure to set is said, not thrown.
     * @param {NonNullable<ReturnType<typeof loadPlan>>} plan
     * @returns {{ line: string, ok: boolean } | null}
     */
    setTotalizer(plan) {
      const fuel = plan.fuel;
      const t = fuel ? this.totalizer() : null;
      if (!t || !fuel) {
        return null;
      }
      try {
        const now = t.gallons();
        const set = t.set(now);
        return {
          line:
            t.name +
            " " +
            set +
            " set to " +
            fuelText(now, fuel.shown, fuel.lbsPerGallon, true) +
            ": " +
            t.what,
          ok: true,
        };
      } catch (e) {
        return {
          line: t.name + " fuel totalizer not set: " + errorText(e),
          ok: false,
        };
      }
    }

    /**
     * Sets again, by itself, what w's route, the route set up saved again
     * or another from the same start, see sameStart, changed of what the
     * set-up put in the aircraft, see applied: the autopilot's altitude
     * of a new level, the heading and courses of a new first leg, the
     * NAV radios of new VORs, the ADF's standby of a new first NDB, and
     * a NAV radio's course of a new VOR or leg to it, with the radio on
     * that VOR; the NAV sides of VORs the route lost stay, and so do a
     * course to one with its radio still on it, and the altitude or the
     * ADF's standby of a route without either now; not QNH, nor the
     * fuel and payload, which the EFB app loads again, see its
     * Sender.resync; nor the COM frequencies of a departure found only
     * since, but those its airport's data in the sim changed, or the
     * route's rules, VFR or not, see departureCalls, with a radio's other
     * side the set-up didn't set. Also one the aircraft
     * didn't take. Only where the aircraft still holds what was put in,
     * or, of one not taken, what was last read, see stillSet: a value
     * the pilot changed since, after the set-up, stays for the flight,
     * which its line says once, but not one the avionics changed as they
     * started since, see noteBooted. Run by tryAgain, as the set-up would
     * set at all; with something to set and the avionics' power not
     * lasting, see watchPower, it waits for that, see againSets; read
     * back, and once more a while later, see recheck, which
     * leaves what this set, or kept, to it. Once for each save. Returns
     * what to tell, null for nothing, e.g. nothing changed, the flight
     * left, or another route took over, see forgetAgain. Never fails.
     * @param {SetupFor} w
     * @param {() => boolean} current
     * @param {number} seq againSeq as it was queued: forgotten since, it
     * gives up.
     * @returns {Promise<SetupTold | null>}
     */
    async again(w, current, seq) {
      const generation = this.generation;
      const what =
        "[SkyDemonConnect] cockpit set-up for " +
        w.route.name +
        ", as the route changed: ";
      try {
        const a = this.applied;
        if (
          !a ||
          seq !== this.againSeq ||
          generation !== this.generation ||
          !current()
        ) {
          return null;
        }
        const found = await this.withDeparture(
          Object.assign({}, w, { departure: w.departure || a.departure }),
        );
        if (
          seq !== this.againSeq ||
          generation !== this.generation ||
          !current() ||
          !this.applied
        ) {
          return null;
        }
        // The lookup may have taken a while: the aircraft may taxi now,
        // or the switch be off. Given up then, as the pilot moves on.
        const not = this.whyNot(w.route);
        if (not) {
          console.log(what + "not set again, " + not);
          if (this.setupRoute === w.route) {
            this.dropAgain();
          }
          return null;
        }
        const applied = this.applied;
        const now = this.values();
        const decided = (/** @type {SetupApplied} */ by) =>
          decideAgain(
            found,
            by,
            now,
            this.asBooted(now),
            () => this.altInitialized(),
            (key) => this.holdsTap(key, now[key]),
          );
        if (!this.watchPower()) {
          // Only tried, on a copy, as it is decided anew then.
          const tried = decided(
            Object.assign({}, applied, { steps: new Map(applied.steps) }),
          );
          if (tried.steps.length > 0) {
            // Not where another route has come since, which waits itself.
            if (this.setupRoute === w.route) {
              this.againFor = { w: found, current };
              this.againSets = tried.steps.map((st) => st.line);
              this.againWhy = AGAIN_NO_POWER;
              console.log(what + "waits, " + AGAIN_NO_POWER);
            }
            return null;
          }
        }
        this.ranRoute = w.route;
        const { steps, kept } = decided(applied);
        if (steps.length === 0 && kept.length === 0) {
          console.log(what + "nothing it set up changed");
          return null;
        }
        // What a set again after this one compares with, and what the
        // recheck of the set-up before leaves alone, see recheck.
        for (const st of steps) {
          applied.steps.set(st.key, st);
          this.booted.delete(st.key);
        }
        const live = () =>
          seq === this.againSeq && generation === this.generation && current();
        // Each read back after its own set, see readBacks.
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (generation !== this.generation || !current()) {
          return null;
        }
        const told = this.tellAgain(w.route, steps, kept, now, reads);
        told.later = this.recheck(told, steps, false, current, generation);
        return told;
      } catch (e) {
        console.error(what + "not set again: " + errorText(e));
        return null;
      }
    }

    /**
     * Tells what a set again of route did, see again, by reads, what each
     * of steps read back, now being what the aircraft held before, and
     * kept, the lines of what stayed: in the log and state, and returns
     * it for the pilot.
     * @param {ServerRoute} route
     * @param {SetupStep[]} steps
     * @param {string[]} kept
     * @param {Record<string, number>} now
     * @param {{ got: number, side: number | undefined }[]} reads
     * @returns {SetupTold}
     */
    tellAgain(route, steps, kept, now, reads) {
      /** @type {string[]} */
      const lines = [];
      /** @type {string[]} */
      const failed = [];
      for (const [i, st] of steps.entries()) {
        const line = readStep(st, now, reads[i].got);
        // What a fresh side of a set again after this one compares
        // with, as attempt's.
        st.side = reads[i].side;
        if (st.result === "not") {
          failed.push(st.label);
        }
        if (line) {
          lines.push(line);
          console[st.result === "not" ? "error" : "log"](
            "[SkyDemonConnect] cockpit set-up: " + line,
          );
        }
      }
      for (const line of kept) {
        lines.push(line);
        console.log("[SkyDemonConnect] cockpit set-up: " + line);
      }
      const parts = summaryParts(steps, false, route);
      /** @type {SetupTold} */
      const told = {
        summary: setupSummary(parts, failed, true),
        lines,
        ok: failed.length === 0,
        route,
        parts,
        failed,
        later: Promise.resolve(null),
        again: true,
        sim: simOnly(parts, failed, lines),
      };
      this.state = setupDoneText(told);
      this.done = true;
      this.latest = told;
      this.toldLast = told;
      return told;
    }

    /**
     * w, with the airport at its route's start looked up again where it
     * has none though the route starts at an aerodrome, see airportAgain:
     * the lookup as the route came may have found none as the sim still
     * loaded the flight. How it was found is logged; without, why not is
     * in noDeparture, for the line of the COM radios. At most
     * SETUP_LOOKUP_MS, without a facility loader not at all. With the
     * departure's FIS of openAIP's, see withFis. Never fails.
     * @param {SetupFor} w
     * @returns {Promise<SetupFor>}
     */
    async withDeparture(w) {
      return this.withFis(await this.departureAgain(w));
    }

    /**
     * w, with fis, its departure's FIS of openAIP's, see openaipFis,
     * where it would go on COM1's standby, see wantsOpenaipFis, of an
     * aircraft with a COM1, null for none; else, or with fis asked for
     * already, w as it is. At most FIS_MS. Never fails.
     * @param {SetupFor} w
     * @returns {Promise<SetupFor>}
     */
    async withFis(w) {
      if (
        !w.departure ||
        w.fis !== undefined ||
        !SimVar.GetSimVarValue("COM AVAILABLE:1", "bool") ||
        !wantsOpenaipFis(w.departure, !!w.route.vfr)
      ) {
        return w;
      }
      return Object.assign({}, w, { fis: await this.fisAt(w.departure) });
    }

    /**
     * withDeparture, without the FIS.
     * @param {SetupFor} w
     * @returns {Promise<SetupFor>}
     */
    async departureAgain(w) {
      const p = w.route.points[0];
      if (w.departure || !p || !p.aerodrome) {
        return w;
      }
      const loader = this.facLoader();
      if (!loader) {
        return w;
      }
      const found = await airportAgain(
        loader,
        p,
        (w.route.airports || [])[0],
        SETUP_LOOKUP_MS,
      );
      const what =
        "[SkyDemonConnect] cockpit set-up: no airport at the route's start" +
        " as it came, ";
      if (!found.fac) {
        console.log(what + "nor now: " + found.how);
        return Object.assign({}, w, { noDeparture: found.how });
      }
      console.log(what + ident(found.fac) + " found now, " + found.how);
      return Object.assign({}, w, { departure: found.fac });
    }

    /**
     * Why the cockpit isn't set up for route now, as attempt and recheck
     * tell it, "" where it is: not while the set-up is off, nor away
     * from the route's start, nor at it on the ground at TAXI_KT or
     * more, e.g. on the takeoff run, nor while the aircraft taxies,
     * faster than TAXI_OUT_KT.
     * @param {ServerRoute} route
     */
    whyNot(route) {
      if (!this.on) {
        return "the set-up is off";
      }
      if (!atStart(route)) {
        return nearStart(route) && onGround()
          ? "the aircraft is rolling"
          : "not at the route's start";
      }
      return groundSpeedKt() > TAXI_OUT_KT ? "taxiing" : "";
    }

    /**
     * Why a tap on the EFB app's Set up the cockpit now sets nothing up
     * now, by flew, see SetupFlew, "" where it does: only on the ground,
     * standing still, before the aircraft has flown or after a landing,
     * there also before the turnaround, e.g. with the engine running.
     * @param {SetupFlew} flew
     */
    whyNoTap(flew) {
      if (!this.on) {
        return "the set-up is off";
      }
      if (flew === true) {
        return "the aircraft has flown";
      }
      if (!onGround()) {
        return "not on the ground";
      }
      if (!positionKnown()) {
        return "no position of the aircraft yet";
      }
      return groundSpeedKt() > TAXI_OUT_KT ? "taxiing" : "";
    }

    /**
     * Reads each value of steps that told, see attempt, has as set once
     * more, SETUP_RECHECK_MS after its read back, and returns what to tell
     * instead where one changed, null where none did, nor once its
     * flight was left, as current tells, or the set-up started over, see
     * startOver, as generation tells: an aircraft
     * whose radios boot slower than the avionics' power lasts, e.g. a TDS
     * GTN, may put back its own frequency a moment after the sim's radio
     * took what was set, also another than it held before, e.g. one it
     * stored. How, see recheckPass. With late, as for the set-up, not a
     * set again, each frequency taken by then is read once more about
     * SETUP_LATE_RECHECK_MS after the read back, see recheckPass, as a
     * GTN may finish booting only after the first: what that tells is
     * the later of what this returns, or, where the first told nothing,
     * what it returns. None after it. loaded: the fuel and payload were.
     * Never fails.
     * @param {SetupTold} told
     * @param {SetupStep[]} steps
     * @param {boolean} loaded
     * @param {() => boolean} current
     * @param {number} generation
     * @param {boolean} [late]
     * @returns {Promise<SetupTold | null>}
     */
    async recheck(told, steps, loaded, current, generation, late) {
      const applied = this.applied;
      const first = await this.recheckPass(
        told,
        told,
        steps,
        false,
        loaded,
        current,
        generation,
        SETUP_RECHECK_MS,
      );
      if (!first || !late) {
        return first && first.later;
      }
      /** @type {(base: SetupTold) => Promise<SetupTold | null>} */
      const lastly = (base) =>
        this.recheckPass(
          told,
          base,
          steps,
          true,
          loaded,
          current,
          generation,
          Math.max(0, SETUP_LATE_RECHECK_MS - first.waited),
        ).then((r) => {
          // See wentBack.
          if (applied && generation === this.generation) {
            applied.settled = true;
          }
          return r && r.later;
        });
      if (first.later) {
        first.later.later = lastly(first.later);
        return first.later;
      }
      return lastly(told);
    }

    /**
     * A read again of recheck, wait after the last, of each value of
     * steps that told has as set, and, but late, of each not taken at
     * the read back, or changed meanwhile, see readStep. Late, it reads
     * only the radios' frequencies, which a booting GTN puts back, and
     * sets again only one back at the aircraft's own, what it held right
     * before the set-up or put back since: that far after the set-up,
     * another may be the pilot's, as is a radio flipped, whose sides
     * swapped what was set, or held; both are left alone, only logged,
     * and so is one not set again, e.g. taxiing. Else, any value no
     * longer as set is set again, once, while the set-up is on and the
     * aircraft at the route's start, not taxiing, and read once more
     * SETUP_RECHECK_MS later: taken then, its line says so; changed
     * again, or not set again, it is not taken, logged as an error:
     * within the seconds of the set-up, the aircraft's own can't be told
     * from the pilot's. So is, by the same rules, each value not taken at
     * the read back, or changed meanwhile, e.g. by a GTN still booting:
     * as set by now, it is taken; else set again, once, and read once
     * more: taken then, its line says so; else it is not taken, its
     * notTaken line, or where the KAS 297B's knob left it between, a line
     * saying so. Not set again, its line stays. One a set again set
     * since, see again, is left to it. The summary and state follow, of
     * base's lines, what was told last, unless a set again told since
     * told, see latest: then what this did is only logged. Returns later,
     * what to tell instead, null for nothing, and waited, how long it
     * waited; null once the flight was left or the set-up started over,
     * see startOver, or where there is nothing to read. Never fails.
     * @param {SetupTold} told
     * @param {SetupTold} base
     * @param {SetupStep[]} steps
     * @param {boolean} late
     * @param {boolean} loaded
     * @param {() => boolean} current
     * @param {number} generation
     * @param {number} wait
     * @returns {Promise<{ later: SetupTold | null, waited: number } | null>}
     */
    async recheckPass(
      told,
      base,
      steps,
      late,
      loaded,
      current,
      generation,
      wait,
    ) {
      const set = steps.filter(
        (s) =>
          s.result === "set" &&
          (!late || ["MHz", "KHz"].includes(SETUP_VARS[s.key].unit)),
      );
      // Not taken at the read back, or changed meanwhile, see readStep.
      const missed = late
        ? []
        : steps.filter((s) => s.result === "not" || s.result === "");
      if (set.length === 0 && missed.length === 0) {
        return null;
      }
      try {
        const pass = new RecheckPass(
          this,
          base,
          steps,
          late,
          current,
          generation,
        );
        await sleep(wait);
        let waited = wait;
        if (!pass.still()) {
          return null;
        }
        // Set again only as the set-up would set at all, see attempt.
        const not =
          this.whyNot(told.route) ||
          (this.watchPower() ? "" : "the avionics' power is off or just came");
        const again = set
          .filter((s) => pass.readSet(s, not))
          .concat(missed.filter((s) => pass.readMissed(s, not)));
        if (this.applied) {
          // See wentBack.
          this.applied.reread = true;
        }

        if (again.length > 0) {
          // Not once a set again took it over, e.g. the KAS 297B's knob
          // still turning. How long it took counts as waited, in whole
          // seconds as the sleeps go, so that the late read again comes
          // about SETUP_LATE_RECHECK_MS after the read back.
          const setAt = Date.now();
          await Promise.all(
            again.map((s) => s.set(() => !pass.replaced(s) && pass.live())),
          );
          waited += Math.floor((Date.now() - setAt) / 1000) * 1000;
          await sleep(SETUP_RECHECK_MS);
          waited += SETUP_RECHECK_MS;
          if (!pass.still()) {
            return null;
          }
          for (const s of again) {
            if (pass.replaced(s)) {
              continue;
            }
            if (missed.includes(s)) {
              pass.readMissedAgain(s);
            } else {
              pass.readSetAgain(s);
            }
          }
        }
        const later = pass.changed
          ? this.tellRecheck(told, pass, loaded)
          : null;
        return { later, waited };
      } catch (e) {
        console.error(
          "[SkyDemonConnect] cockpit set-up: not read again: " + errorText(e),
        );
        return null;
      }
    }

    /**
     * What to tell instead of told, as pass, a read again of it, see
     * recheckPass, said something: in state too; null, only logged, where
     * a set again told since.
     * @param {SetupTold} told
     * @param {RecheckPass} pass
     * @param {boolean} loaded
     * @returns {SetupTold | null}
     */
    tellRecheck(told, pass, loaded) {
      if (this.latest !== told) {
        // A set again told since: its summary and state stand, not
        // this one's, of values it replaced.
        console.log(
          "[SkyDemonConnect] cockpit set-up: read again, not shown: set again since",
        );
        return null;
      }
      const { steps, lines, generation } = pass;
      const parts = summaryParts(steps, loaded, told.route);
      // In the steps' order, as attempt has them, the fuel and payload's
      // last.
      const failed = steps
        .filter((s) => s.result === "not")
        .map((s) => s.label)
        .concat(told.failed.includes("LOAD") ? ["LOAD"] : []);
      /** @type {SetupTold} */
      const later = {
        summary: setupSummary(parts, failed, told.again),
        lines,
        ok: failed.length === 0,
        route: told.route,
        parts,
        failed,
        later: Promise.resolve(null),
        again: told.again,
        sim: simOnly(parts, failed, lines),
      };
      if (generation === this.generation && this.done) {
        this.state = setupDoneText(later);
        this.toldLast = later;
      }
      return later;
    }

    /**
     * Notes that a set-up for w was left before its read back, as its
     * flight was, see attempt, the flight's generation: logged, and in
     * state while that flight runs. Where it set nothing, none, it waits
     * again in that flight, tried with the next poll, see tick; else not,
     * so that nothing is set twice. A new flight sets up anew.
     * @param {SetupFor} w
     * @param {number} generation
     * @param {boolean} none
     */
    aborted(w, generation, none) {
      const same = generation === this.generation;
      const again = same && none && !this.waiting;
      const text =
        "Cockpit set-up aborted: the flight was left before it read back" +
        (again ? "; it set nothing, so it tries again" : "");
      console.log("[SkyDemonConnect] " + text);
      if (!same) {
        return;
      }
      this.state = text + this.armedLine(w);
      this.done = false;
      if (again) {
        this.over = false;
        this.waiting = w;
      }
    }

    /**
     * Notes that a set-up for w stopped as it looked for its departure,
     * see setUp, why saying why, e.g. "taxiing" or "a newer route came",
     * in the flight of generation: logged, and in state. It set nothing,
     * so it waits again, tried with the next poll, see tick, or the newer
     * route does.
     * @param {SetupFor} w
     * @param {number} generation
     * @param {string} why
     */
    stopped(w, generation, why) {
      if (generation !== this.generation) {
        return;
      }
      this.over = false;
      if (!this.waiting) {
        this.waiting = w;
      }
      this.why = why;
      console.log(
        "[SkyDemonConnect] cockpit not set up: " +
          why +
          ", as it looked for the departure; it set nothing, so it tries again",
      );
      this.state = "Cockpit not set up: " + why + this.armedLine(this.waiting);
      this.done = false;
    }

    /**
     * Logs that the set-up for w gave way, as it started over meanwhile,
     * see startOver, or is about to, as sent with a tap: the set-up after
     * it sets and tells.
     * @param {SetupFor} w
     */
    supersededLog(w) {
      console.log(
        "[SkyDemonConnect] cockpit set-up for " +
          w.route.name +
          " gave way: it started over",
      );
    }

    /**
     * Notes that it waits for the avionics' power, see attempt, or, with
     * power, for it to last, in state with the power signals, see
     * powerSummary: logged once a flight, and once more with the power
     * signals, see powerSignals, after SETUP_SIGNALS_MS.
     */
    waitForPower() {
      const waits = SETUP_WAITS_TEXT;
      if (!this.told) {
        this.told = true;
        this.waitedAt = Date.now();
        console.log("[SkyDemonConnect] " + waits);
      } else if (
        this.signals === "" &&
        Date.now() - this.waitedAt >= SETUP_SIGNALS_MS
      ) {
        this.signals =
          "Power after " +
          SETUP_SIGNALS_MS / 1000 +
          " s: " +
          powerSignals() +
          "; " +
          POWER_RULE;
        console.log("[SkyDemonConnect] " + waits + ": " + this.signals);
      }
      this.state =
        (this.powered ? waits + " to last" : waits) +
        this.armedLine(this.waiting) +
        "\nPower: " +
        this.power.text +
        (this.signals ? "\n" + this.signals : "");
      this.done = false;
    }

    /**
     * Presets the COM radios' standby for the arrival at route's
     * destination, its last point, an aerodrome, a few minutes before it:
     * COM1's to the first frequency called inbound, COM2's to the ATIS,
     * see arrivalSteps, never an active frequency, nor one the COM radios
     * hold already, an active or a standby, which it tells; tells the
     * destination's QNH of the sim's METAR there, if the framework gives
     * one, never set. In flight, as the aircraft comes within
     * ARRIVAL_PRESET_NM of it and nearer it than the route's departure, so
     * not right after takeoff, never for a circuit, a destination within
     * AERODROME_MATCH_M of the departure; while the set-up is on, once a
     * destination in a flight, up to its turnaround or a takeoff after a
     * long stand on blocks with the engines running, see arrivals and
     * nextFlight: a route saved again in flight with another destination
     * presets it in turn. The destination is looked up as the departure
     * is, by its code, then by a search, see airportAgain; none found,
     * nothing is preset. Where its data in the sim has nothing to call,
     * nor a FIS, openAIP's FIS is asked for, see openaipFis. One that
     * didn't get to set, as the switch was turned off, the aircraft
     * landed, the flight was left or a newer route came meanwhile, see
     * arrivalFor, tries again with a later poll, and so does one whose
     * lookup failed, ARRIVAL_TRIES times at most. Once it set, never again
     * in that flight. What it set is read back AP_VERIFY_MS later, taken
     * or not, but not set again; said only in the flight it was for. Its
     * line, e.g. "Arrival EDDP: COM1 standby Approach 120.855, COM2
     * standby ATIS 126.405, QNH 1012", is logged and goes into state, see
     * withArrival. With each poll, of newest, the route SkyDemonConnect
     * serves, or the one before it, see arrivalOf, by the one of the EFB
     * app and the route plugin that sets up the cockpit; current tells
     * whether the flight it was for still runs. Returns what to tell, null
     * for nothing. Never fails.
     * @param {ServerRoute} newest
     * @param {() => boolean} current
     * @returns {Promise<ArrivalTold | null>}
     */
    async arrive(newest, current) {
      const route = this.arrivalOf(newest);
      this.arrivalFor = route.id;
      const last = route.points.length - 1;
      const dest = route.points[last];
      if (
        !this.on ||
        last < 1 ||
        !dest.aerodrome ||
        onGround() ||
        !positionKnown()
      ) {
        return null;
      }
      // Not right after takeoff: nearer the destination than the
      // departure, and never on a circuit, back at the departure.
      const at = planePosition();
      const start = route.points[0];
      const toDest = distanceM(at.lat, at.lon, dest.lat, dest.lon);
      if (
        toDest > ARRIVAL_PRESET_NM * METERS_PER_NM ||
        toDest >= distanceM(at.lat, at.lon, start.lat, start.lon) ||
        distanceM(start.lat, start.lon, dest.lat, dest.lon) <= AERODROME_MATCH_M
      ) {
        return null;
      }
      const code = (route.airports || [])[last] || undefined;
      const key = arrivalKey(dest);
      const loader = this.facLoader();
      // The flight's, as the next has its own: see reset and nextFlight.
      const arrivals = this.arrivals;
      const fails = this.arrivalFails;
      if (arrivals.has(key) || !loader) {
        return null;
      }
      arrivals.add(key);
      const generation = this.generation;
      const live = () =>
        generation === this.generation &&
        this.arrivalFor === route.id &&
        current();
      const what = "[SkyDemonConnect] arrival presets for " + route.name + ": ";
      let sent = false;
      // Not preset, why, for a later poll to try again; failed, as a
      // lookup failed, ARRIVAL_TRIES times at most.
      const again = (/** @type {string} */ why, failed = false) => {
        const n = (fails.get(key) || 0) + (failed ? 1 : 0);
        fails.set(key, n);
        if (n >= ARRIVAL_TRIES) {
          console.error(
            what + "not preset, " + why + ": not tried again after " + n,
          );
          return null;
        }
        arrivals.delete(key);
        console.log(what + "not preset, " + why + ": tried again");
        return null;
      };
      try {
        const found = await airportAgain(loader, dest, code, SETUP_LOOKUP_MS);
        if (!live()) {
          return again("the flight was left or a newer route came");
        }
        if (!found.fac) {
          const why =
            "no airport at the route's destination in the sim: " + found.how;
          // One the sim didn't answer for may yet be found.
          if (/no answer/.test(found.how)) {
            return again(why, true);
          }
          console.log(what + why);
          return null;
        }
        const name = ident(found.fac);
        const vfr = !!route.vfr;
        console.log(what + frequencyList(found.fac));
        // openAIP's FIS only where the airport has none of its own, nor
        // another to call, see arrivalCall.
        const fis =
          SimVar.GetSimVarValue("COM AVAILABLE:1", "bool") &&
          !arrivalCall(found.fac, vfr, null)
            ? await this.fisAt(found.fac)
            : null;
        const qnh = metarQnh(
          await destinationMetar(loader, found.fac),
          inHgAt(name, found.fac, found.fac),
        );
        // The lookups may have taken a while.
        if (!live()) {
          return again("the flight was left or a newer route came");
        }
        if (!this.on || onGround()) {
          return again(!this.on ? "the set-up is off" : "on the ground");
        }
        const now = this.values();
        /** @type {SetupStep[]} */
        const steps = [];
        /** @type {string[]} */
        const skipped = [];
        const items = arrivalSteps(found.fac, vfr, steps, skipped, now, fis);
        const tuned = /** @type {ArrivalTuned[]} */ (
          items.map((i) => i.tuned).filter(Boolean)
        );
        for (const line of skipped) {
          console.log(what + line);
        }
        if (steps.length === 0 && tuned.length === 0 && !qnh) {
          console.log(what + name + ": nothing to preset");
          return null;
        }
        // Set from here on, never again: said in its flight only.
        sent = true;
        // Each read back after its own set, see readBacks.
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (generation !== this.generation || !current()) {
          return null;
        }
        const lines = new Map(
          steps.map((s, i) => [s, readStep(s, now, reads[i].got)]),
        );
        // In the arrival's order, COM1's call first.
        const parts = items.map((i) =>
          i.step ? String(lines.get(i.step)) : String(i.tuned && i.tuned.line),
        );
        if (qnh) {
          parts.push("QNH " + qnh);
        }
        // As the set-up counts them: one changed meanwhile isn't "not".
        const ok = !steps.some((s) => s.result === "not");
        const line = ARRIVAL_HEAD + name + ": " + parts.join(", ");
        console[ok ? "log" : "error"](
          "[SkyDemonConnect] cockpit set-up: " + line,
        );
        this.state = withArrival(
          this.state.split("\n"),
          line,
          SETUP_DONE_MAX,
        ).join("\n");
        return { line, summary: arrivalSummary(name, steps, tuned, qnh), ok };
      } catch (e) {
        if (sent) {
          console.error(what + "not said: " + errorText(e));
          return null;
        }
        return again(errorText(e), true);
      }
    }
  }
  // ---- end shared: cockpit ----

  // ---- shared: set-again ----
  /**
   * What a set again, see CockpitSetup.again, decides from and decided:
   * applied, what the set-up, or a set again, last put in the aircraft;
   * had, its steps as before this set again, not of a side kept here; now,
   * what the aircraft holds, by key, and held, the same but for what the
   * avionics changed as they started, see CockpitSetup.asBooted; tapped,
   * whether that is what the pilot tapped there, see
   * CockpitSetup.holdsTap; all, the steps of the route as it is now;
   * rules, its rules changed, VFR or not; steps, those to set again; kept,
   * the lines of what stays; said, what stays of the route's changes, by
   * step key, see sayStays.
   * @typedef {{ applied: SetupApplied, had: Map<string, SetupStep>, now: Record<string, number>, held: Record<string, number>, tapped: (key: string) => boolean, all: SetupStep[], rules: boolean, steps: SetupStep[], kept: string[], said: Map<string, string> }} SetAgain
   */

  /**
   * Decides what a set again sets, and what stays, see SetAgain, for
   * found, the route as it is now with its departure, by applied, whose
   * rules are the route's from now on, and which keeps what stays as the
   * pilot's, now, held and tapped. See altitudeSet for initialized.
   * @param {SetupFor} found
   * @param {SetupApplied} applied
   * @param {Record<string, number>} now
   * @param {Record<string, number>} held
   * @param {() => boolean | null} initialized
   * @param {(key: string) => boolean} tapped
   * @returns {SetAgain}
   */
  function decideAgain(found, applied, now, held, initialized, tapped) {
    const all = stepsAgain(found, applied, initialized);
    // The COM frequencies changed in the sim's airport data, as the route
    // starts where the one set up did, see sameStart, at the same airport;
    // but COM1's with the route where its rules changed, VFR or not,
    // which order them, see departureCalls.
    const vfr = !!found.route.vfr;
    const rules = vfr !== applied.vfr;
    applied.vfr = vfr;
    /** @type {SetAgain} */
    const a = {
      applied,
      had: new Map(applied.steps),
      now,
      held,
      tapped,
      all,
      rules,
      steps: [],
      kept: [],
      said: new Map(),
    };
    const fresh = changedAgain(a);
    goneAgain(a);
    lostAgain(a, found.route);
    freshAgain(a, fresh);
    coursesAgain(a);
    // A later save says what stays only where that changed; a stay that
    // ended and comes back is said again.
    applied.told = a.said;
    return a;
  }

  /**
   * Notes that what step key sets stays for fact, e.g. "on SPR", as the
   * route changed, and says so with line, in a's kept, but
   * not where the set again before said it of the same: a save that
   * changes nothing the set-up uses then sets nothing, see
   * CockpitSetup.again.
   * @param {SetAgain} a
   * @param {string} key
   * @param {string} fact
   * @param {string} line
   */
  function sayStays(a, key, fact, line) {
    a.said.set(key, fact);
    if (a.applied.told.get(key) !== fact) {
      a.kept.push(line);
    }
  }

  /**
   * The steps of found, the route as it is now, see decideAgain, as the
   * set-up's, but the QNH's, and guard alone of the COM radios' where
   * applied has no departure.
   * @param {SetupFor} found
   * @param {SetupApplied} applied
   * @param {() => boolean | null} initialized
   */
  function stepsAgain(found, applied, initialized) {
    /** @type {string[]} */
    const skipped = [];
    /** @type {SetupStep[]} */
    const all = [];
    altitudeSteps(found, all, skipped, initialized);
    courseSteps(found, all, skipped);
    // Without the departure at the set-up, which set only guard of its
    // frequencies, see frequencySteps, they stay as they are: one found
    // since is no change in SkyDemon.
    comSteps(
      applied.departure
        ? found
        : Object.assign({}, found, { departure: null, noDeparture: "" }),
      all,
      skipped,
    );
    navaidSteps(found, all, skipped);
    return all;
  }

  /**
   * Has a set st again, its lines saying where it changed.
   * @param {SetAgain} a
   * @param {SetupStep} st
   */
  function setStepAgain(a, st) {
    const by =
      st.group === "COM" && !(a.rules && ["com1", "com1s"].includes(st.key))
        ? ", changed in the sim"
        : CHANGED_WITH_ROUTE;
    st.line += by;
    st.notTaken += by;
    a.steps.push(st);
  }

  /**
   * Whether the aircraft holds what st sets already, any step's, e.g. a
   * radio the pilot flipped: as set, not said to stay. Also rounded, see
   * roundedSetupVar, but only by a radio seen to round: one whose step of
   * either side, of the set-up or a set again, read back what was set
   * rounded so; one of 8.33 kHz channels holds the pilot's 121.850 as
   * theirs, not as 121.855.
   * @param {SetAgain} a
   * @param {SetupStep} st
   */
  function heldAlready(a, st) {
    return (
      sameSetupVar(st.key, a.now[st.key], st.want) ||
      (roundedSetupVar(st.key, a.now[st.key], st.want) &&
        [st.key, /** @type {Record<string, string>} */ (RADIO_SIDES)[st.key]]
          .map((k) => a.applied.steps.get(k || ""))
          .some(
            (w) =>
              !!w &&
              w.got !== undefined &&
              roundedSetupVar(w.key, w.got, w.want),
          ))
    );
  }

  /**
   * Whether the pilot left key alone: is tells what it was left at, which
   * the aircraft holds now, also as the avionics put it back over the
   * pilot's as they started, or held before they changed it, see SetAgain.
   * @param {SetAgain} a
   * @param {string} key
   * @param {(value: number) => boolean} is
   */
  function untouched(a, key, is) {
    return is(a.now[key]) || is(a.held[key]);
  }

  /**
   * The line of st, not set as what the aircraft holds, held, stays, why
   * saying why, e.g. "COM1 121.900 stays, not set to 121.855: you changed
   * it after the set-up".
   * @param {SetupStep} st
   * @param {number} held
   * @param {string} why
   */
  function staysLine(st, held, why) {
    return (
      st.label +
      " " +
      stepText(st, held) +
      " stays, not set to " +
      stepText(st, st.want) +
      ": " +
      why
    );
  }

  /**
   * Why a value changed since was, the step that set it, stays, for
   * staysLine. One the aircraft never took may have been changed by it,
   * e.g. a GTN still booting, not by the pilot: said neutrally. Without
   * was, one the pilot tapped, see CockpitSetup.holdsTap.
   * @param {SetupStep} [was]
   */
  function changedSince(was) {
    return !was || was.result === "set"
      ? "you changed it after the set-up"
      : "changed after the set-up";
  }

  /**
   * Has a set again each step applied has with another value, but one the
   * pilot changed since, or a course whose radio is still on the VOR the
   * route lost, which stay. Returns the steps applied has none of, for
   * freshAgain.
   * @param {SetAgain} a
   */
  function changedAgain(a) {
    /** @type {SetupStep[]} */
    const fresh = [];
    const { applied, had, now } = a;
    for (const st of a.all) {
      const was = applied.steps.get(st.key);
      if (!was) {
        fresh.push(st);
        continue;
      }
      // Also one not taken, or changed meanwhile, see readStep: the
      // recheck leaves it to this one, which sets the new value.
      if (was.result === "kept" || sameSetupVar(st.key, st.want, was.want)) {
        continue;
      }
      const tapped = a.tapped(st.key);
      const still = untouched(a, st.key, (v) => stillSet(was, v));
      if ((tapped || !still) && !heldAlready(a, st)) {
        a.kept.push(
          staysLine(st, now[st.key], changedSince(tapped ? undefined : was)),
        );
        // The pilot's for the flight: neither a set again after this one
        // nor the set-up's read again sets it, see recheck.
        applied.steps.set(st.key, Object.assign({}, was, { result: "kept" }));
        continue;
      }
      // A course to a VOR the route no longer has, see courseSteps, stays
      // while its radio is still on that VOR.
      const radio = was.follows && !st.follows && had.get(was.follows.key);
      if (
        was.follows &&
        radio &&
        sameSetupVar(radio.key, now[radio.key], radio.want) &&
        !heldAlready(a, st)
      ) {
        sayStays(
          a,
          st.key,
          "on " + was.follows.vor,
          st.label +
            " " +
            stepText(st, now[st.key]) +
            " stays: " +
            radio.label +
            " still on " +
            was.follows.vor +
            ", no " +
            NTH_VOR[Number(radio.key.charAt(3)) - 1] +
            " VOR on the route now",
        );
        continue;
      }
      setStepAgain(a, st);
    }
    return fresh;
  }

  /**
   * The NAV radios' sides of VORs the route no longer has stay as they
   * are, said once, in a's kept: not again by later saves, see sayStays.
   * @param {SetAgain} a
   */
  function goneAgain(a) {
    const gone = Array.from(a.had.values())
      .filter(
        (st) => st.group === "NAV" && !a.all.some((s) => s.key === st.key),
      )
      .filter((st) => {
        const told = a.applied.told.get(st.key) === "gone";
        a.said.set(st.key, "gone");
        return !told;
      })
      .map((st) => st.label);
    if (gone.length > 0) {
      a.kept.push(
        gone.slice(0, -1).join(", ") +
          (gone.length > 1 ? " and " : "") +
          gone[gone.length - 1] +
          (gone.length > 1
            ? " stay as they are: their VORs no longer on the route"
            : " stays as it is: its VOR no longer on the route"),
      );
    }
  }

  /**
   * The autopilot's altitude and the ADF's standby the set-up put in stay
   * where route has none now, e.g. another from there: said once, in a's
   * kept, see sayStays, as they are of the route before. Not one the pilot
   * changed since, nor an altitude left out for another reason, e.g. an
   * altitude hold on.
   * @param {SetAgain} a
   * @param {ServerRoute} route
   */
  function lostAgain(a, route) {
    const lost = (/** @type {string} */ key, /** @type {string} */ what) => {
      const was = a.had.get(key);
      const held = a.now[key];
      if (was && was.result === "set" && stillSet(was, held)) {
        sayStays(
          a,
          key,
          "gone",
          was.label +
            " " +
            stepText(was, held) +
            " stays: no " +
            what +
            " on the route now",
        );
      }
    };
    if (!firstLegLevel(route)) {
      lost("alt", "altitude");
    }
    if (!a.all.some((st) => st.key === "adfs")) {
      lost("adfs", "NDB");
    }
  }

  /**
   * Has a set those of fresh, the steps applied has none of, that go in. A
   * radio's side the set-up didn't set goes in with its other side set
   * again, e.g. COM2's standby to guard as an ATIS came on its active,
   * where it still reads as at that side's last read back, see SetupStep's
   * side, or already as wanted: else changed since, maybe by the pilot,
   * which stays. A NAV side goes in by itself, a VOR the route has now,
   * e.g. NAV2's of a route of one VOR saved with three: where its radio's
   * other side was set, as it read then, else as right before the set-up.
   * @param {SetAgain} a
   * @param {SetupStep[]} fresh
   */
  function freshAgain(a, fresh) {
    const { applied, now } = a;
    const setAgain = new Map(a.steps.map((st) => [st.key, st]));
    for (const st of fresh) {
      const side =
        /** @type {Record<string, string>} */ (RADIO_SIDES)[st.key] || "";
      const nav = st.group === "NAV";
      const was = (setAgain.has(side) || nav) && a.had.get(side);
      if (!was && !nav) {
        continue;
      }
      const held = was ? was.side : applied.before[st.key];
      if (
        (a.tapped(st.key) ||
          held === undefined ||
          !untouched(a, st.key, (v) => sameSetupVar(st.key, v, held))) &&
        !heldAlready(a, st)
      ) {
        a.kept.push(staysLine(st, now[st.key], "changed after the set-up"));
        applied.steps.set(st.key, Object.assign({}, st, { result: "kept" }));
        continue;
      }
      setStepAgain(a, st);
    }
  }

  /**
   * A NAV radio's course to its VOR, see courseSteps, is set again only
   * where the radio is on that VOR, set again or already: else it stays as
   * it is, for the VOR the radio has, and a's steps lose it.
   * @param {SetAgain} a
   */
  function coursesAgain(a) {
    const { now, steps } = a;
    const on = (/** @type {string} */ key) =>
      a.all.some(
        (st) =>
          st.key === key &&
          (steps.includes(st) || sameSetupVar(key, now[key], st.want)),
      );
    for (const st of steps.slice()) {
      if (st.follows && !on(st.follows.key) && !heldAlready(a, st)) {
        steps.splice(steps.indexOf(st), 1);
        sayStays(
          a,
          st.key,
          "off " + st.follows.vor + " " + st.want,
          staysLine(
            st,
            now[st.key],
            st.follows.key.toUpperCase() + " isn't on " + st.follows.vor,
          ),
        );
      }
    }
  }
  // ---- end shared: set-again ----

  // ---- shared: recheck ----
  /**
   * A read again of what a set-up, or a set again, set, see
   * CockpitSetup.recheckPass, which times it and sets again: it reads each
   * step and says what became of it. lines are base's, what was told last,
   * with what it says in place of each step's line; changed, it said
   * something.
   */
  class RecheckPass {
    /**
     * @param {CockpitSetup} setup
     * @param {SetupTold} base
     * @param {SetupStep[]} steps
     * @param {boolean} late
     * @param {() => boolean} current
     * @param {number} generation
     */
    constructor(setup, base, steps, late, current, generation) {
      this.setup = setup;
      this.lines = base.lines.slice();
      this.steps = steps;
      this.late = late;
      this.current = current;
      this.generation = generation;
      this.changed = false;
    }

    /**
     * Says line of s, in place of the one shown of it, logged as an error
     * with bad.
     * @param {SetupStep} s
     * @param {string} line
     * @param {boolean} bad
     */
    say(s, line, bad) {
      this.changed = true;
      const i = this.lines.indexOf(/** @type {string} */ (s.shown));
      if (i >= 0) {
        this.lines[i] = line;
      } else {
        this.lines.push(line);
      }
      s.shown = line;
      console[bad ? "error" : "log"](
        "[SkyDemonConnect] cockpit set-up: " + line,
      );
    }

    /**
     * Whether the flight is still the one set up, and the set-up not
     * started over.
     */
    live() {
      return this.generation === this.setup.generation && this.current();
    }

    /** Whether it is live, see live, logged where not. */
    still() {
      if (this.live()) {
        return true;
      }
      // A set-up started over, see startOver, in the same flight.
      console.log(
        "[SkyDemonConnect] cockpit set-up: not read again" +
          (this.current() ? ": set up anew" : ", the flight was left"),
      );
      return false;
    }

    /**
     * Whether s was set since by a set again, see CockpitSetup.again: its
     * own, not this one's.
     * @param {SetupStep} s
     */
    replaced(s) {
      const applied = this.setup.applied;
      return !!applied && applied.steps.get(s.key) !== s;
    }

    /**
     * Whether got, of s, stays: as s isn't set over it, see SetupStep's
     * over, or as the pilot tapped it, see CockpitSetup.holdsTap: logged.
     * @param {SetupStep} s
     * @param {number} got
     */
    keeps(s, got) {
      if ((!s.over || s.over(got)) && !this.setup.holdsTap(s.key, got)) {
        return false;
      }
      console.log(
        "[SkyDemonConnect] cockpit set-up: " +
          s.label +
          " changed to " +
          stepText(s, got) +
          " after it was set: left as it is",
      );
      return true;
    }

    /**
     * Whether s's radio was flipped, see radioFlipped.
     * @param {SetupStep} s
     */
    flipped(s) {
      const side = /** @type {Record<string, string>} */ (RADIO_SIDES)[s.key];
      const applied = this.setup.applied;
      return radioFlipped(
        s,
        (applied && applied.steps.get(side)) ||
          this.steps.find((st) => st.key === side),
      );
    }

    /**
     * Notes got, of s, as what the aircraft put back, see CockpitSetup.isOwn.
     * @param {SetupStep} s
     * @param {number} got
     */
    putBack(s, got) {
      const back = this.setup.ownBack;
      s.back = got;
      back.set(s.key, (back.get(s.key) || []).concat(got));
    }

    /**
     * Reads s, as set at the read back, again, and returns whether to set
     * it again, as it went back; not, why nothing is set now, "" where it
     * is.
     * @param {SetupStep} s
     * @param {string} not
     */
    readSet(s, not) {
      const got = setupVar(s.key);
      if (this.replaced(s) || stillSet(s, got) || this.keeps(s, got)) {
        return false;
      }
      if (this.late && this.leftLate(s, got, not)) {
        return false;
      }
      const taken = not && takenLine(s, got);
      if (taken) {
        // As taken, if not as read back, e.g. the sim's pressure of the
        // pilot's B key, where the QNH is that rounded down.
        s.got = got;
        this.say(s, taken, false);
        return false;
      }
      const went =
        s.label + " went back to " + stepText(s, got) + " after it was set";
      if (not) {
        s.result = "not";
        // What a set again compares with, see CockpitSetup.again.
        s.got = got;
        this.say(s, went + ", not set again: " + not + heldNote(s), true);
        return false;
      }
      this.putBack(s, got);
      console.log("[SkyDemonConnect] cockpit set-up: " + went + ": set again");
      return true;
    }

    /**
     * Whether the late read again leaves s, at got, alone, only logged: a
     * radio flipped, a value not the aircraft's own, or any where nothing
     * is set now, not saying why, see readSet.
     * @param {SetupStep} s
     * @param {number} got
     * @param {string} not
     */
    leftLate(s, got, not) {
      const what = "[SkyDemonConnect] cockpit set-up: " + s.label;
      const text = stepText(s, got);
      if (this.flipped(s)) {
        console.log(
          what +
            " at " +
            text +
            ", flipped after it was set: left as the pilot's",
        );
        return true;
      }
      if (!this.setup.isOwn(s.key, got)) {
        // Neither the aircraft's before nor one it put back: maybe the
        // pilot's, tuned since, so not set again, nor said.
        console.log(
          what +
            " changed to " +
            text +
            " after it was set, not set again: not the aircraft's own, maybe the pilot's",
        );
        return true;
      }
      if (not) {
        // As the pilot may have changed it: not said as not taken.
        console.log(
          what +
            " went back to " +
            text +
            " after it was set, not set again: " +
            not,
        );
        return true;
      }
      return false;
    }

    /**
     * Reads s, not taken at the read back, or changed meanwhile, again,
     * and returns whether to set it again, not as readSet's.
     * @param {SetupStep} s
     * @param {string} not
     */
    readMissed(s, not) {
      if (this.replaced(s)) {
        return false;
      }
      const got = setupVar(s.key);
      const taken = takenLine(s, got);
      if (taken) {
        // Shown late, as the aircraft took it slowly.
        s.result = "set";
        s.got = got;
        this.say(s, taken, false);
        return false;
      }
      if (this.keeps(s, got)) {
        return false;
      }
      console.log(
        "[SkyDemonConnect] cockpit set-up: " +
          s.label +
          " at " +
          stepText(s, got) +
          ", not taken at first: " +
          (not ? "not set again, " + not : "set again"),
      );
      if (not) {
        return false;
      }
      this.putBack(s, got);
      return true;
    }

    /**
     * Reads s, which went back and was set again, see readSet, once more,
     * and says whether it is taken now.
     * @param {SetupStep} s
     */
    readSetAgain(s) {
      const got = setupVar(s.key);
      const back = stepText(s, /** @type {number} */ (s.back));
      const now = takenLine(s, got);
      if (now || stillSet(s, got)) {
        // Of the last set again only, e.g. the first read again's. As the
        // aircraft took it now, e.g. rounded, see takenLine, not as shown
        // before, e.g. changed meanwhile: also in the summary.
        s.got = got;
        const why = " (set again after it changed to " + back + ")";
        this.say(s, knobLine(s, now || s.line, why), false);
        return;
      }
      if (this.keeps(s, got)) {
        return;
      }
      const between = leftBetween(s, got);
      s.result = "not";
      s.got = got;
      if (between) {
        this.say(
          s,
          s.label +
            " went back to " +
            back +
            " after it was set; set again, " +
            between +
            heldNote(s),
          true,
        );
        return;
      }
      this.say(
        s,
        s.label +
          " went back to " +
          stepText(s, got) +
          " after it was set, also when set again: the aircraft's " +
          s.keeper +
          " keeps its own" +
          heldNote(s),
        true,
      );
    }

    /**
     * Reads s, not taken at first and set again, see readMissed, once
     * more, and says whether it is taken now.
     * @param {SetupStep} s
     */
    readMissedAgain(s) {
      const got = setupVar(s.key);
      const taken = takenLine(s, got);
      if (taken) {
        s.result = "set";
        s.got = got;
        const why = " (set again after the aircraft didn't take it at first)";
        this.say(s, knobLine(s, taken, why), false);
        return;
      }
      if (this.keeps(s, got)) {
        return;
      }
      const between = leftBetween(s, got);
      s.result = "not";
      s.got = got;
      if (between) {
        this.say(
          s,
          s.label + " not taken at first; set again, " + between + heldNote(s),
          true,
        );
        return;
      }
      // Said once, as at the read back, where it was not taken, with or
      // without heldNote's after it.
      if (!(s.shown || "").startsWith(s.notTaken)) {
        this.say(s, s.notTaken + heldNote(s), true);
      }
    }
  }

  /**
   * Whether s's radio holds what was set, but flipped: the other side
   * holds what s set, also as the aircraft rounded it, see stillSet, and s
   * what was there: where the set-up, or a set again since, set that side
   * too, by other, its step, what it set, else what that side held at the
   * read back, see SetupStep's side, which it must have changed from
   * since. The pilot's, as a GTN restoring its own doesn't.
   * @param {SetupStep} s
   * @param {SetupStep | undefined} other
   */
  function radioFlipped(s, other) {
    const there = radioSide(s.key);
    if (there === undefined || !stillSet(s, there)) {
      return false;
    }
    if (other) {
      return stillSet(other, setupVar(s.key));
    }
    return (
      s.side !== undefined &&
      !sameSetupVar(s.key, there, s.side) &&
      sameSetupVar(s.key, setupVar(s.key), s.side)
    );
  }

  /**
   * line, of step s taken once set again, with why, and that the KAS
   * 297B's knob set it, unless line says so.
   * @param {SetupStep} s
   * @param {string} line
   * @param {string} why
   */
  function knobLine(s, line, why) {
    return (
      line + why + (s.byKnob && !line.includes(KAS_BY_KNOB) ? KAS_BY_KNOB : "")
    );
  }

  /**
   * What left step s, set again, between what the aircraft put back and
   * what was wanted, at got, for its line: the KAS 297B's knob, or the key
   * event's steps. Not taken, see readStep. "" where neither did.
   * @param {SetupStep} s
   * @param {number} got
   */
  function leftBetween(s, got) {
    if (
      !(s.byKnob || s.stepped) ||
      sameSetupVar(s.key, got, /** @type {number} */ (s.back))
    ) {
      return "";
    }
    return (
      (s.byKnob
        ? "the KAS 297B's knob left it at "
        : "its key event's steps left it at ") +
      stepText(s, got) +
      ": not taken"
    );
  }
  // ---- end shared: recheck ----

  // ---- shared: setup-steps ----
  /**
   * The altimeter to QNH, the sim's sea-level pressure, which has the
   * altimeter read the field's elevation in the sim, rounded down, as
   * ICAO rounds a QNH, in the unit the departure, w's, gives it in, see
   * qnhInHg: to whole hPa, or to 0.01 inHg. Set by qnhSet to exactly
   * that, in sixteenths of a hPa, so that the display, the read back and
   * the line show the same: a display of the other unit shows its
   * nearest. Read back from the first altimeter's setting: not without
   * one, nor without the pressure, nor outside QNH_MIN_HPA to
   * QNH_MAX_HPA. An altimeter left on STD, see stdHeld, is read back as
   * not taken: WT's G3000 with its baro preselect takes BAROMETRIC as
   * the preselected QNH and stays on STD; heldNote's line says so. See
   * CockpitSetup.attempt for steps and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function qnhSteps(w, steps, skipped) {
    const hpa = Number(
      SimVar.GetSimVarValue("SEA LEVEL PRESSURE", "millibars"),
    );
    if (!Number.isFinite(setupVar("qnh")) || !(setupVar("qnh") > 0)) {
      skipped.push("QNH not set: no altimeter in the sim");
      return;
    }
    if (!(hpa > 0)) {
      skipped.push("QNH not set: no sea-level pressure from the sim");
      return;
    }
    const inHg = qnhInHg(w);
    const shown = qnhDown(inHg ? hpa / HPA_PER_INHG : hpa, inHg);
    const unit = inHg ? " inHg" : " hPa";
    // In hPa, as the altimeter's setting is read.
    const set = Number(shown) * (inHg ? HPA_PER_INHG : 1);
    if (set < QNH_MIN_HPA || set > QNH_MAX_HPA) {
      skipped.push(
        "QNH not set: the sim's sea-level pressure of " +
          shown +
          unit +
          " is out of range",
      );
      return;
    }
    // In sixteenths of a hPa, as KOHLSMAN_SET takes it.
    const raw = Math.round(set * 16);
    // In the unit it is given in alone, also in the lines and the summary.
    const what = "QNH " + shown + unit;
    steps.push({
      key: "qnh",
      want: raw / 16,
      set: (live) => qnhSet(raw, hpa, live),
      // As BAROMETRIC sets it, where the aircraft takes no KOHLSMAN_SET.
      near: hpa,
      inHg,
      group: "QNH",
      part: shown,
      label: "QNH",
      keeper: "altimeter",
      what: "Altimeter " + what,
      // Read back, as the avionics show it, to the nearest.
      text: (v) => qnhNumber(v, inHg) + unit,
      line: "Altimeter set to " + what + ": the sim's sea-level pressure",
      notTaken: "Altimeter " + what + " not taken by this aircraft",
    });
  }

  /**
   * Whether the QNH at the start of w's route is given in inHg, see
   * INHG_PREFIXES: by the ICAO code of its departure, or, where the sim
   * hasn't found it, of the route's own for it, else, of an ident that
   * isn't one, e.g. a US field's "1G4", by the departure's region in the
   * sim, and without one, as the sim may have for an airport, UNCONFIRMED,
   * by its place, see INHG_AREAS. Of no airport, in hPa.
   * @param {SetupFor} w
   */
  function qnhInHg(w) {
    const fac = w.departure;
    const start = w.route.points[0];
    if (!fac && !(start && start.aerodrome)) {
      return false;
    }
    const code = fac
      ? ident(fac)
      : (w.route.airports || [])[0] || start.ident || "";
    return inHgAt(code, fac, fac || start);
  }

  /**
   * Whether an airport gives its QNH in inHg, see qnhInHg: of code, else
   * of the region of fac, the sim's, null for none, else at place.
   * @param {string} code
   * @param {any} fac
   * @param {{ lat: number, lon: number }} place
   */
  function inHgAt(code, fac, place) {
    const of = icaoOrRegion(code, fac);
    if (of) {
      return INHG_PREFIXES.some((p) => of.startsWith(p));
    }
    const { lat, lon } = place;
    return INHG_AREAS.some(
      ([south, north, west, east]) =>
        lat >= south && lat <= north && lon >= west && lon <= east,
    );
  }

  /**
   * code, an airport's, where it is an ICAO one, else the region of fac,
   * the sim's airport, null for none, e.g. "K5" of the US field "1G4": ""
   * without either.
   * @param {string} code
   * @param {any} fac
   */
  function icaoOrRegion(code, fac) {
    return /^[A-Z]{4}$/.test(code)
      ? code
      : String((fac && fac.region) || "").trim();
  }

  /**
   * hpa, a QNH in hPa, as an altimeter shows it, to the nearest: in inHg
   * to 0.01, e.g. "29.92", else in whole hPa, e.g. "1013".
   * @param {number} hpa
   * @param {boolean} inHg
   */
  function qnhNumber(hpa, inHg) {
    return inHg ? (hpa / HPA_PER_INHG).toFixed(2) : String(Math.round(hpa));
  }

  /**
   * value, a QNH in inHg or hPa, rounded down to 0.01 inHg or whole hPa,
   * as text: a hair below a step, as the sim's value may read, as that
   * step, in inHg by more, as the sim's hPa of one inHg and HPA_PER_INHG
   * differ in the 5th decimal.
   * @param {number} value
   * @param {boolean} inHg
   */
  function qnhDown(value, inHg) {
    return inHg
      ? (Math.floor(value * 100 + 0.05) / 100).toFixed(2)
      : String(Math.floor(value + 0.001));
  }

  /**
   * Sets the first altimeter to raw, in sixteenths of a hPa, see
   * qnhSteps: by BAROMETRIC, as MSFS's B key, which takes an altimeter off
   * STD where the aircraft does, e.g. WT's G1000 NXi below 18,000 ft, and
   * sets it to the sim's sea-level pressure, hpa, then by KOHLSMAN_SET to
   * raw itself, as WT's G1000 NXi sets its own, then the other altimeters,
   * see qnhOthers. Not where BAROMETRIC was refused; without an answer in
   * time, which the sim may have taken, while live. Nor KOHLSMAN_SET
   * while the altimeter is on STD, see baroStd, BARO_WAIT_MS after
   * BAROMETRIC: WT's G3000 would pass it, of no altimeter's index, to the
   * sim's altimeter on STD. With its baro
   * preselect, it keeps BAROMETRIC as the preselected setting instead,
   * which is set to raw then, in BARO_PRESELECT_VAR, as WT's G3000 sets
   * it of a KOHLSMAN_SET on STD: the first PFD's, of the first
   * altimeter, not a second PFD's. Nothing after the wait once live
   * tells the set-up ended, e.g. started over. Never fails, see sendKey.
   * @param {number} raw
   * @param {number} hpa
   * @param {() => boolean} live
   * @returns {Promise<boolean | "late">}
   */
  async function qnhSet(raw, hpa, live) {
    const sent = await sendKey("K:BAROMETRIC", "number", 0);
    if (!sent || (sent === "late" && !live())) {
      return sent;
    }
    let std = baroStd(hpa);
    if (std) {
      await sleep(BARO_WAIT_MS);
      if (!live()) {
        return false;
      }
      std = baroStd(hpa);
    }
    const set = await sendKey(
      std ? BARO_PRESELECT_VAR : "K:KOHLSMAN_SET",
      "number",
      raw,
    );
    await qnhOthers(raw, hpa, live, std);
    return set;
  }

  /**
   * Sets the altimeters but the first, e.g. a second PFD's or the standby
   * one, to raw, see qnhSet, where they hold hpa, as BAROMETRIC set them,
   * BARO_WAIT_MS later, for the sim to have what it set: as KOHLSMAN_SET,
   * sent without an altimeter's index, set only the first, which the SDK
   * doesn't tell, UNCONFIRMED in the sim, or, with std, as the first is on
   * STD, wasn't sent. Each by a KOHLSMAN_SET of its index, see triggerKey.
   * Not where the first didn't take it and holds hpa too, so that all
   * show the same, nor one that holds another setting, the pilot's, or is
   * on STD. Never fails.
   * @param {number} raw
   * @param {number} hpa
   * @param {() => boolean} live
   * @param {boolean} std
   */
  async function qnhOthers(raw, hpa, live, std) {
    if (!ALTIMETERS.some((n) => altimeterHpa(n) > 0)) {
      return;
    }
    await sleep(BARO_WAIT_MS);
    const left = (/** @type {number} */ n) => {
      const held = altimeterHpa(n);
      return (
        sameSetupVar("qnh", held, hpa) && !sameSetupVar("qnh", held, raw / 16)
      );
    };
    if (!live() || (!std && left(1))) {
      return;
    }
    await Promise.all(
      ALTIMETERS.filter((n) => left(n) && !baroStd(hpa, n)).map((n) =>
        triggerKey("KOHLSMAN_SET", raw, n),
      ),
    );
  }

  /** The setting of altimeter n, from 1, in hPa. */
  function altimeterHpa(n) {
    return Number(
      SimVar.GetSimVarValue("KOHLSMAN SETTING MB:" + n, "millibars"),
    );
  }

  /**
   * Whether altimeter n, the first without, is on STD: by BARO_STD_VARS,
   * the L:vars MSFS's own gauges and WT's G3000 keep it in, with the
   * altimeter at STD_HPA, so that the L:var left on by another aircraft,
   * which MSFS keeps until it restarts, doesn't count where this one is
   * off it: nor where it is nearer hpa, the sim's sea-level pressure,
   * which BAROMETRIC set it to. The G1000 NXi keeps its own, and takes
   * BAROMETRIC below 18,000 ft off STD, by WT's source, UNCONFIRMED in
   * the sim.
   * @param {number} hpa
   * @param {number} [n]
   */
  function baroStd(hpa, n) {
    const held = altimeterHpa(n || 1);
    return (
      !!Number(SimVar.GetSimVarValue(BARO_STD_VARS[(n || 1) - 1], "bool")) &&
      sameSetupVar("qnh", held, STD_HPA) &&
      Math.abs(held - STD_HPA) <= Math.abs(held - hpa)
    );
  }

  /**
   * Whether step s is the QNH's and the first altimeter is on STD, see
   * qnhSteps and baroStd, not at s's QNH: not where the QNH reads as
   * STD_HPA in its unit, e.g. 1013 hPa, 1013.25 hPa rounded down, or
   * 29.92 inHg, which the altimeter on STD shows, see takenLine.
   * @param {SetupStep} s
   */
  function stdHeld(s) {
    return qnhOnStd(s) && s.text(s.want) !== s.text(STD_HPA);
  }

  /**
   * Whether step s is the QNH's and the first altimeter is on STD.
   * @param {SetupStep} s
   */
  function qnhOnStd(s) {
    return s.key === "qnh" && baroStd(/** @type {number} */ (s.near));
  }

  /**
   * The autopilot's altitude preselector to the level of a VFR route's
   * first leg, or to an IFR route's filed level, the route's own, to
   * whole AP_STEP_FT, a flight level as its feet: by the preselector's
   * key event, of index 1 without one, which most autopilots take as a
   * set, some as a step towards it, sent again then, else by a KAS
   * 297B's knob, see altitudeSet.
   * Not while an altitude hold is engaged, nor without an autopilot. See
   * CockpitSetup.attempt for steps and skipped, and altitudeSet for
   * initialized.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   * @param {() => boolean | null} initialized
   */
  function altitudeSteps(w, steps, skipped, initialized) {
    // An IFR route, also SkyDemon's IFR+VFR, Mixed, which SkyDemonConnect
    // serves as IFR, is filed at the route's level, its cruise, whatever
    // its first leg: its legs at that level say "MSL", which
    // SkyDemonConnect serves as the route's. ATC may clear lower at
    // first; the pilot sets that after the set-up.
    const filed = !w.route.vfr && w.route.levelFt > 0;
    const level = filed
      ? { feet: w.route.levelFt, flightLevel: !!w.route.flightLevel }
      : firstLegLevel(w.route);
    let why = "";
    if (!level) {
      why = "no altitude in the route";
    } else if (!SimVar.GetSimVarValue("AUTOPILOT AVAILABLE", "bool")) {
      why = "no autopilot";
    } else if (SimVar.GetSimVarValue("AUTOPILOT ALTITUDE LOCK", "bool")) {
      why = "altitude hold on";
    }
    if (why || !level) {
      skipped.push("Autopilot altitude not set: " + why);
      return;
    }
    const feet = Math.round(level.feet / AP_STEP_FT) * AP_STEP_FT;
    const text = levelText(feet, level.flightLevel);
    /** @type {SetupStep} */
    const step = {
      key: "alt",
      want: feet,
      set: (live) => altitudeSet(step, live, initialized),
      group: "ALT",
      part: level.flightLevel ? "FL" + Math.round(feet / 100) : String(feet),
      label: "ALT",
      keeper: "autopilot",
      what: "Autopilot altitude " + text,
      text: (v) => levelText(v, level.flightLevel),
      line:
        "Autopilot altitude " +
        text +
        (filed ? ": the route's filed level" : ": the route's first leg"),
      notTaken: "Autopilot altitude " + text + " not taken by this aircraft",
    };
    steps.push(step);
  }

  /**
   * Sets the altitude preselector to step's want by its key event, read
   * back at once and, where not as set, ALT_READS times more, ALT_WAIT_MS
   * apart, see altitudeRead. One that moved it, but not to want, as an
   * autopilot that takes the key event as one step towards it does, see
   * AP_ALT_EVENT, its first maybe away from want, gets it again, and so
   * on; one that didn't move it once more, as a key event the aircraft
   * dropped may. It stops as set; once live doesn't tell the set-up
   * still runs; at a key event refused or without an answer, see
   * sendKey; at a second in a row that didn't move it; and after as many
   * as the thousands between want and what the first left, and
   * ALT_SETS_MORE more, ALT_SETS_MAX at most. Back at a value it had, as
   * steps coarser than want's tolerance go back and forth around it,
   * e.g. the G1000 NXi's of 50 m, it stops at the nearer of the last
   * two, sent once more where it isn't there, which marks step near,
   * taken as the aircraft has it, see takenLine; where those two aren't
   * either side of want, it stops short. One that stopped short of want
   * after it moved it, but for the set-up's end, marks step stepped,
   * read back as not taken, see readStep and CockpitSetup.recheck. Logs
   * what it sent where it sent more than one, or stopped after a move,
   * as an error where it stopped short. Where the key event left the
   * preselector as it was, the knob of Black Square's Bonanza's KAS 297B,
   * which doesn't take it, see kasKnob, while the aircraft is that
   * Bonanza, see kasOn. A knob that may have clicked marks step byKnob,
   * so that one that left it between, neither as it was nor as wanted,
   * is read back as not taken, see readStep and CockpitSetup.recheck;
   * only one that changed the preselector, as first set, is told in
   * step's lines. The knob stops once live doesn't tell the set-up still
   * runs. Where initialized tells that the avionics' altitude select
   * isn't initialised yet, see CockpitSetup.altInitialized, and the
   * preselector holds want already, WT's AltitudeSelectManager would
   * ignore the key event and stay so, showing no altitude: it is sent
   * want + AP_STEP_FT first, which one that takes a set as a step takes
   * as one from the indicated altitude, read back as each is, then want
   * as above, and its state is read back after, see altitudeNudged.
   * Never fails: what it did is read back.
   * @param {SetupStep} step
   * @param {() => boolean} live
   * @param {() => boolean | null} initialized
   */
  async function altitudeSet(step, live, initialized) {
    // Of this set only: set again, see recheck, the key event may take.
    step.byKnob = false;
    step.near = undefined;
    step.unselected = false;
    const held = setupVar("alt");
    const nudge =
      live() && initialized() === false && sameSetupVar("alt", held, step.want);
    if (nudge) {
      await sendKey(AP_ALT_EVENT, "number", step.want + AP_STEP_FT);
      // Read back, also so that the next comes after a step's lock.
      await altitudeRead(held, step.want + AP_STEP_FT, live);
      altitudeNudgeLog(held, step.want + AP_STEP_FT);
    }
    // After the nudge, which the log says first, the steps from there.
    const from = setupVar("alt");
    // What each key event that moved it left, to tell one it had.
    /** @type {number[]} */
    const seen = [];
    let sends = 0;
    let moves = 0;
    let still = 0;
    let most = 0;
    let why = "";
    let note = "";
    let ended = false;
    let knob = NaN;
    for (;;) {
      const before = setupVar("alt");
      const took = await sendKey(AP_ALT_EVENT, "number", step.want);
      sends++;
      const now = await altitudeRead(before, step.want, live);
      if (sameSetupVar("alt", now, step.want)) {
        break;
      }
      if (sends === 1) {
        const gap = Math.abs(step.want - now);
        most = Math.min(
          ALT_SETS_MAX,
          (Number.isFinite(gap) ? Math.ceil(gap / 1000) : 0) + ALT_SETS_MORE,
        );
      }
      // Not a value read as none, NaN.
      const moved = Number.isFinite(now) && !sameSetupVar("alt", now, before);
      const back = moved && seen.some((v) => sameSetupVar("alt", v, now));
      const last = seen[seen.length - 1];
      if (moved) {
        moves++;
        still = 0;
        seen.push(now);
      } else if (Number.isFinite(now) && live() && kasOn()) {
        knob = now;
        break;
      }
      if (!live()) {
        ended = true;
        why = "stopped, the set-up ended";
      } else if (took === "late") {
        why = "stopped, one got no answer";
      } else if (!took) {
        why = "stopped, one was refused";
      } else if (!moved && ++still > 1) {
        why = "stopped, 2 in a row didn't move it";
      } else if (back) {
        const near =
          Math.abs(last - step.want) < Math.abs(now - step.want) ? last : now;
        if ((last - step.want) * (now - step.want) < 0) {
          if (!sameSetupVar("alt", near, now)) {
            await sendKey(AP_ALT_EVENT, "number", step.want);
            sends++;
            await altitudeRead(now, step.want, live);
          }
          if (sameSetupVar("alt", setupVar("alt"), near)) {
            step.near = near;
            note = "the nearest of its steps to " + step.want;
            break;
          }
        }
        why = "stopped, it went back and forth";
      } else if (sends >= most) {
        why = "stopped, " + most + " sent";
      }
      if (why) {
        break;
      }
    }
    // Short but for the set-up's end, e.g. a tap's set-up taking over.
    const short = !!why && !ended;
    step.stepped = short && moves > 0;
    if (sends > 1 || (why && moves > 0)) {
      altitudeLog(from, sends, moves, why || note, short);
    }
    if (Number.isFinite(knob)) {
      await altitudeKnob(step, knob, live);
    }
    if (nudge) {
      await altitudeNudged(step, live, initialized);
    }
  }

  /**
   * Logs that altitudeSet sent sent first, as the avionics' altitude
   * select wasn't initialised at held, e.g. "ALT 3000 not initialised by
   * the avionics: sent 3100 first, ALT now 700".
   * @param {number} held
   * @param {number} sent
   */
  function altitudeNudgeLog(held, sent) {
    setupNote(
      "ALT " +
        Math.round(held) +
        " not initialised by the avionics: sent " +
        sent +
        " first, ALT now " +
        Math.round(setupVar("alt")),
    );
  }

  /**
   * Reads back whether the avionics' altitude select is initialised
   * after altitudeSet sent want + AP_STEP_FT, then want: once more
   * ALT_WAIT_MS later where not yet, as another of the avionics'
   * instruments may hold it and tell it a moment later. One still not
   * initialised marks step unselected, read back as not taken, see
   * readStep: the PFD shows no altitude, and the autopilot arms no
   * altitude capture. Logs it, as an error where so, e.g. "ALT 3000,
   * initialised by the avionics now".
   * @param {SetupStep} step
   * @param {() => boolean} live
   * @param {() => boolean | null} initialized
   */
  async function altitudeNudged(step, live, initialized) {
    if (initialized() === false && live()) {
      await sleep(ALT_WAIT_MS);
    }
    step.unselected = initialized() === false;
    setupNote(
      "ALT " +
        Math.round(setupVar("alt")) +
        (step.unselected
          ? ", still not initialised by the avionics"
          : ", initialised by the avionics now"),
      step.unselected,
    );
  }

  /**
   * The preselector, read at once after its key event, and, where neither
   * as want nor moved from before, ALT_READS times more, ALT_WAIT_MS
   * apart, see altitudeSet: once moved, not at once, so that the next key
   * event comes no sooner. Not once live doesn't tell the set-up still
   * runs.
   * @param {number} before
   * @param {number} want
   * @param {() => boolean} live
   */
  async function altitudeRead(before, want, live) {
    let now = setupVar("alt");
    for (
      let i = 0;
      i < ALT_READS && !sameSetupVar("alt", now, want) && live();
      i++
    ) {
      await sleep(ALT_WAIT_MS);
      now = setupVar("alt");
      if (!sameSetupVar("alt", now, before)) {
        break;
      }
    }
    return now;
  }

  /**
   * Logs what altitudeSet sent, of the preselector at from first, sends
   * key events, moves of which moved it, and why it stopped, as an error
   * where short, e.g. "ALT 700 stepped by K:AP_ALT_VAR_SET_ENGLISH: 11 x,
   * ALT now 4500".
   * @param {number} from
   * @param {number} sends
   * @param {number} moves
   * @param {string} why
   * @param {boolean} short
   */
  function altitudeLog(from, sends, moves, why, short) {
    setupNote(
      "ALT " +
        Math.round(from) +
        (moves > 0 ? " stepped by " : " unchanged by ") +
        AP_ALT_EVENT +
        ": " +
        sends +
        " x, ALT now " +
        Math.round(setupVar("alt")) +
        (why ? ": " + why : ""),
      short,
    );
  }

  /**
   * Sets the altitude preselector to step's want by the KAS 297B's knob,
   * from now, which the key event left as it was, see altitudeSet.
   * @param {SetupStep} step
   * @param {number} now
   * @param {() => boolean} live
   */
  async function altitudeKnob(step, now, live) {
    step.byKnob = (await kasKnob(now, step.want, live)) > 0;
    // Once read back, recheck says what it set again: see it.
    if (
      step.byKnob &&
      step.result === undefined &&
      !sameSetupVar("alt", setupVar("alt"), now) &&
      !step.line.endsWith(KAS_BY_KNOB)
    ) {
      step.line += KAS_BY_KNOB;
      step.notTaken += KAS_BY_KNOB;
    }
  }

  /**
   * What the aircraft holds of its autopilot's altitude, for the log,
   * see heldNote: the indicated altitude, the preselectors of index 1 to
   * 3, the slot the autopilot uses, and whether it and its altitude hold
   * are on. One that takes the key event as a step, e.g. the C182T's
   * G1000 NXi, which stepped to 700 ft of 4,500, is sent it again, see
   * altitudeSet; why another didn't take it, or changed what it set, is
   * UNCONFIRMED: these tell it.
   */
  function altitudeHeld() {
    const number = (name, unit) => {
      const v = Number(SimVar.GetSimVarValue(name, unit));
      return Number.isFinite(v) ? String(Math.round(v)) : "none";
    };
    const feet = (name) => number(name, "feet") + " ft";
    const on = (name) => (SimVar.GetSimVarValue(name, "bool") ? "on" : "off");
    // The preselectors of the other indexes, as AP_ALTITUDE's is named.
    const other = (/** @type {number} */ i) =>
      AP_ALTITUDE.replace(/\d+$/, String(i));
    return (
      "indicated altitude " +
      feet("INDICATED ALTITUDE") +
      ", " +
      AP_ALTITUDE +
      " " +
      feet(AP_ALTITUDE) +
      ", :2 " +
      feet(other(2)) +
      ", :3 " +
      feet(other(3)) +
      ", slot " +
      number("AUTOPILOT ALTITUDE SLOT INDEX", "number") +
      ", autopilot " +
      on("AUTOPILOT MASTER") +
      ", altitude hold " +
      on("AUTOPILOT ALTITUDE LOCK")
    );
  }

  /**
   * What the line of step s adds where it wasn't taken, or changed
   * meanwhile: for the autopilot's altitude, ALT_UNSELECTED in
   * parentheses where the avionics' altitude select is still not
   * initialised, see altitudeNudged; for the QNH, QNH_STD in
   * parentheses where the altimeter is on STD, see stdHeld; else "". For
   * the autopilot's altitude, logs what the aircraft holds of it, see
   * altitudeHeld and setupNote, as an error where not taken, e.g. "ALT
   * 4500, the aircraft holds: indicated altitude 1203 ft, ...": the line
   * stays short.
   * @param {SetupStep} s
   */
  function heldNote(s) {
    if (s.key === "qnh") {
      return stdHeld(s) ? " (" + QNH_STD + ")" : "";
    }
    if (s.key !== "alt") {
      return "";
    }
    setupNote(
      "ALT " + Math.round(s.want) + ", the aircraft holds: " + altitudeHeld(),
      s.result === "not",
    );
    return s.unselected ? " (" + ALT_UNSELECTED + ")" : "";
  }

  // What heldNote adds of an altitude select still not initialised, see
  // altitudeNudged.
  const ALT_UNSELECTED = "no altitude selected on the avionics";

  // What heldNote adds of an altimeter on STD, see stdHeld.
  const QNH_STD = "the altimeter is on STD";

  /**
   * Whether the KAS 297B's knob is acted on: the aircraft is Black
   * Square's Bonanza, by its TITLE, see KAS_TITLE, the KAS 297B's circuit
   * on, its self-test off.
   */
  function kasOn() {
    return (
      KAS_TITLE.every((re) => re.test(simString("TITLE"))) &&
      !!SimVar.GetSimVarValue(KAS_CIRCUIT, "bool") &&
      !SimVar.GetSimVarValue(KAS_TEST, "bool")
    );
  }

  /**
   * Turns the KAS 297B's knob from the altitude selected, from, to to,
   * both in feet, by the aircraft's H events: the outer knob in 1000 ft,
   * the inner in 100 ft, the hundreds within the thousand from has, so
   * that none crosses a thousand, whether the selector carries it or
   * not. The thousands are read back first, ALT_WAIT_MS after their last
   * click, the hundreds turned only where the selector moved by them: one
   * that keeps its selection elsewhere gets no more. Stops once live
   * doesn't tell the set-up still runs, and at a click without an
   * answer, see sendKey: each after it would wait as long, and the read
   * back of all the set-up set with it. Logs what it sent and what the
   * selector then has. None where it would take more than KAS_MAX_TURNS
   * clicks. Returns the clicks it may have made: those the sim answered,
   * and one without an answer in time, which it may still take. Never
   * fails.
   * @param {number} from
   * @param {number} to
   * @param {() => boolean} live
   */
  async function kasKnob(from, to, live) {
    const a = Math.round(from / AP_STEP_FT) * AP_STEP_FT;
    const b = Math.round(to / AP_STEP_FT) * AP_STEP_FT;
    const thousands = Math.floor(b / 1000) - Math.floor(a / 1000);
    const hundreds = Math.round(
      (b - Math.floor(b / 1000) * 1000 - (a - Math.floor(a / 1000) * 1000)) /
        100,
    );
    /** @type {[string, number][]} */
    const turns = [
      ["1000", thousands],
      ["100", hundreds],
    ];
    const sent = [];
    if (Math.abs(thousands) + Math.abs(hundreds) > KAS_MAX_TURNS) {
      kasLog(
        "knob not turned from " +
          a +
          " to " +
          b +
          ": more than " +
          KAS_MAX_TURNS +
          " clicks",
        true,
      );
      return 0;
    }
    let why = "";
    let clicks = 0;
    for (const [size, n] of turns) {
      if (n === 0) {
        continue;
      }
      const event = "H:kas297b_" + size + (n > 0 ? "_INC" : "_DEC");
      let i = 0;
      while (i < Math.abs(n) && !why) {
        if (!live()) {
          why = "stopped, the set-up ended";
        } else {
          const took = await sendKey(event, "number", 0);
          if (took === "late") {
            clicks++;
            why = "stopped, a click got no answer";
          } else if (!took) {
            why = "stopped, a click was refused";
          }
        }
        if (!why) {
          i++;
          await sleep(KAS_TURN_MS);
        }
      }
      sent.push(i + " x " + event);
      clicks += i;
      if (why) {
        break;
      }
      if (size !== "1000") {
        continue;
      }
      // As slow to show as the key event may be, see altitudeSet.
      await sleep(ALT_WAIT_MS);
      if (!sameSetupVar("alt", setupVar("alt"), a + n * 1000)) {
        why =
          "the selector didn't move by " + n * 1000 + " ft: no hundreds turned";
        break;
      }
    }
    kasLog(
      "ALT " +
        Math.round(from) +
        " unchanged by " +
        AP_ALT_EVENT +
        ", its knob turned " +
        sent.join(", ") +
        (why ? ", " + why : "") +
        ": ALT now " +
        Math.round(setupVar("alt")),
      why !== "",
    );
    return clicks;
  }

  /** Logs text of the KAS 297B's knob, as an error with bad. */
  function kasLog(text, bad) {
    setupNote("KAS 297B: " + text, bad);
  }

  /**
   * The heading bug, with an autopilot, to the first leg's magnetic
   * course, and the course selector of each NAV radio the aircraft has
   * to the course in to the VOR its active tunes, see navaidSteps, NAV1's
   * the route's first, NAV2's its second, on the leg to it, see
   * vorLegCourse, else to the first leg's: in the summary as CRS1 or
   * CRS2 where it differs from that, see summaryParts. See
   * CockpitSetup.attempt for steps and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function courseSteps(w, steps, skipped) {
    const c = firstLegCourse(w.route);
    if (!c) {
      skipped.push("Heading and course not set: a first leg of no length");
      return;
    }
    /** @type {(key: string, event: string, label: string, what: string, part: string, keeper: string, course: NonNullable<typeof c>, leg: string) => SetupStep} */
    const add = (key, event, label, what, part, keeper, course, leg) => {
      const deg = degreesText(course.magnetic) + "°";
      const own = course.magnetic !== c.magnetic;
      /** @type {SetupStep} */
      const step = {
        key,
        want: course.magnetic,
        set: keySetter(event, "number", course.magnetic),
        group: own ? label : "HDG",
        part: own ? label : part,
        label,
        keeper,
        what: what + " " + deg,
        text: (v) => setupVarText(key, v) + "°",
        line:
          what +
          " " +
          deg +
          ": " +
          leg +
          " magnetic course, " +
          degreesText(course.course) +
          "° true, variation " +
          variationText(course.variation),
        notTaken: what + " " + deg + " not taken by this aircraft",
      };
      steps.push(step);
      return step;
    };
    const first = "the first leg's";
    if (SimVar.GetSimVarValue("AUTOPILOT AVAILABLE", "bool")) {
      add(
        "hdg",
        "K:HEADING_BUG_SET",
        "HDG",
        "Heading bug",
        "HDG",
        "autopilot",
        c,
        first,
      );
    } else {
      skipped.push("Heading bug not set: no autopilot");
    }
    const navs = [1, 2].filter(
      (n) => !!SimVar.GetSimVarValue("NAV AVAILABLE:" + n, "bool"),
    );
    const { vors } = routeNavaids(w.fixes);
    for (const n of navs) {
      const vor = vors[n - 1];
      const to = vor ? vorLegCourse(w, vor) : null;
      const step = add(
        "crs" + n,
        "K:VOR" + n + "_SET",
        "CRS" + n,
        "NAV" + n + " course",
        "CRS",
        "NAV radio",
        to || c,
        to ? "the leg to " + ident(vor) + "'s" : first,
      );
      // Set again only with its radio on that VOR, see again.
      if (to) {
        step.follows = { key: "nav" + n, vor: ident(vor) };
      }
    }
    if (navs.length === 0) {
      skipped.push("Course not set: no NAV radio");
    } else if (navs[0] === 2) {
      skipped.push("NAV1 course not set: no NAV1");
    }
  }

  /**
   * The COM radios' frequencies, see frequencySteps, then each radio's
   * receive on, also without a departure, so that the pilot hears both:
   * by COM1_RECEIVE_SELECT and COM2_RECEIVE_SELECT, sent only where it
   * reads off, also on the mic's radio, read as an audio panel's
   * buttons, see SETUP_VARS, and read back so. A receive is never turned
   * off, nor the transmitter changed: that stays the pilot's. A radio
   * the aircraft lacks is left out. See CockpitSetup.attempt for steps
   * and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function comSteps(w, steps, skipped) {
    frequencySteps(w, steps, skipped);
    for (const n of [1, 2]) {
      if (!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool")) {
        continue;
      }
      const key = "com" + n + "rx";
      const what = "COM" + n + " receive on";
      steps.push({
        key,
        want: 1,
        // Only where it reads off, as a GMA 340's button sends it: an
        // aircraft may take the event as a toggle. On already, it is
        // taken as it is, see readStep.
        set: () =>
          sameSetupVar(key, setupVar(key), 1)
            ? Promise.resolve(true)
            : sendKey("K:COM" + n + "_RECEIVE_SELECT", "number", 1),
        group: "COM",
        part: "",
        label: "COM" + n + " RX",
        keeper: "audio panel",
        what,
        text: (v) => setupVarText(key, v),
        line: what,
        notTaken: what + " not taken by this aircraft",
      });
    }
  }

  /**
   * COM2 to the departure's ATIS, its standby to another of a different
   * frequency, see departureAtis, else to the guard frequency, GUARD_MHZ;
   * COM1 to the first frequency the pilot calls there, its standby to
   * the next, see departureCalls: of the sim's airport data, of the
   * airport at the route's first point, an aerodrome, else none, skipped
   * saying why, see SetupFor.noDeparture. Without an ATIS, or an AWOS or
   * ASOS in its place, or without
   * that airport, COM2's active goes to guard instead, its standby
   * stays as it is, also where it reads guard already. COM1's standby
   * without a next stays as it is. A radio the aircraft lacks is left
   * out. See CockpitSetup.attempt for steps and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function frequencySteps(w, steps, skipped) {
    const airport = w.departure;
    if (!airport) {
      skipped.push(
        "COM frequencies of the departure not set: no airport at the route's start in the sim" +
          (w.noDeparture ? ": " + w.noDeparture : ""),
      );
    }
    const of = airport ? ident(airport) + "'s, of the sim's airport data" : "";
    // from: where the frequency came from, as its line says it, "" for
    // none of the airport's data.
    /** @type {(key: string, event: string, mhz: number, label: string, what: string, part: string, from?: string) => void} */
    const com = (key, event, mhz, label, what, part, from = of) => {
      steps.push({
        key,
        want: mhz,
        set: keySetter(event, "Hz", Math.round(mhz * 1000) * 1000),
        group: "COM",
        part,
        label,
        keeper: "radio",
        what: what + " " + comText(mhz),
        text: comText,
        line: what + " " + comText(mhz) + (from ? ": " + from : ""),
        notTaken: what + " " + comText(mhz) + " not taken by this aircraft",
      });
    };
    const has = (n) => !!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool");

    // A standby has no part in the summary, which stays short.
    const atis = airport ? departureAtis(airport) : null;
    if (!has(2)) {
      skipped.push("COM2 not set: no COM2");
    } else if (!atis) {
      // Without one to listen to, guard on the active, which the
      // pilot hears, not of the airport's data: the standby stays.
      com(
        "com2",
        "K:COM2_RADIO_SET_HZ",
        GUARD_MHZ,
        "COM2",
        "COM2 guard",
        "GUARD",
        "",
      );
      if (airport) {
        skipped.push("COM2 standby not set: no ATIS in the sim's airport data");
      }
    } else {
      const a = atis.active;
      com(
        "com2",
        "K:COM2_RADIO_SET_HZ",
        a.mhz,
        "COM2",
        "COM2 " + a.what,
        a.part,
      );
      // Without a second ATIS, guard: not of the airport's data.
      const s = atis.standby;
      com(
        "com2s",
        "K:COM2_STBY_RADIO_SET_HZ",
        s ? s.mhz : GUARD_MHZ,
        "COM2 STBY",
        "COM2 standby " + (s ? s.what : "guard"),
        "",
        s ? of : "",
      );
    }

    if (!airport) {
      return;
    }
    const calls = departureCalls(airport, !!w.route.vfr, w.fis || null);
    // A FIS or the field's FSS by its name, e.g. "EPZG's POZNAN
    // INFORMATION, of the sim's airport data", or openAIP's FIS, with
    // openAIP's credit, e.g. "MUENCHEN INFORMATION, of openAIP
    // (www.openaip.net), CC BY-NC 4.0".
    const named = (/** @type {{ name: string, from?: string }} */ f) => {
      if (f.from === OPENAIP) {
        return (f.name ? f.name + ", " : "") + OPENAIP_CREDIT;
      }
      return f.name
        ? ident(airport) + "'s " + f.name + ", of the sim's airport data"
        : of;
    };
    if (!has(1)) {
      skipped.push("COM1 not set: no COM1");
    } else if (!calls) {
      skipped.push(
        "COM1 not set: no Delivery, Ground, Tower, CTAF, Unicom or Multicom in the sim's airport data",
      );
    } else {
      const a = calls.active;
      com(
        "com1",
        "K:COM_RADIO_SET_HZ",
        a.mhz,
        "COM1",
        "COM1 " + a.what,
        a.part,
        named(a),
      );
      const b = calls.standby;
      if (b) {
        com(
          "com1s",
          "K:COM_STBY_RADIO_SET_HZ",
          b.mhz,
          "COM1 STBY",
          "COM1 standby " + b.what,
          "",
          named(b),
        );
      }
    }
  }

  /**
   * The flight information service of airport, its FIS, for COM1's
   * standby, see departureCalls: each of its frequencies the COM radios
   * tune, see airportFrequencies, in the sim's order, named with the
   * whole word "INFORMATION", e.g. EPZG's Unicom "POZNAN INFORMATION",
   * but a recorded one, an ATIS, AWOS or ASOS, or of the kind FSS, but a
   * US one named "RADIO", e.g. "MCALESTER RADIO", which isn't a FIS:
   * { mhz, what, part, name }, name the sim's, "" without. A field's own
   * station named "INFO", e.g. "Ingolstadt Info", isn't one; a UK one
   * named "INFORMATION", e.g. "WELLESBOURNE INFORMATION", is, so that
   * where it is the active the next is tried, e.g. "LONDON INFORMATION".
   * Nor is the field's Radio, see fieldFss, nor, at a field without a
   * Tower, an FSS named after the field but not as an FIR's, see fssRank
   * and fisNamed, also beside its CTAF; beside a Tower it isn't the
   * field's own.
   * @param {any} airport
   */
  function fisFrequencies(airport) {
    const own = fieldFss(airport);
    const tower = airportFrequency(airport, FREQUENCY.Tower) > 0;
    return airportFrequencies(airport)
      .filter(
        (f) =>
          isFis(f) &&
          !(own && f.mhz === own.mhz && f.name === own.name) &&
          (tower || fisNamed(airport, f) || fssRank(airport, f) === 0),
      )
      .map((f) => ({ mhz: f.mhz, what: "FIS", part: "", name: f.name.trim() }));
  }

  // Where a FIS came from that isn't of the sim's airport data, see
  // openaipFis, and how a line says it, with openAIP's credit, as the
  // pilot log's names have it, and an arrival's, as one of its parts.
  const OPENAIP = "openAIP";
  const OPENAIP_CREDIT = "of openAIP (www.openaip.net), CC BY-NC 4.0";
  const OPENAIP_PART = "of openAIP (www.openaip.net, CC BY-NC 4.0)";

  /**
   * The FIS of openAIP's at airport, the sim's facility, as
   * SkyDemonConnect tells it, see askFis, by the airport's position and
   * code: { mhz, what, part, name, from }, what "FIS", part "", name the
   * FIS's, e.g. "MUENCHEN INFORMATION", else its sector's, from OPENAIP;
   * null without one, as with openAIP off or without a key in
   * SkyDemonConnect, without an answer within FIS_MS, or one that isn't
   * SkyDemonConnect's, as from an older one: logged, with why.
   * Never fails.
   * @param {any} airport
   * @returns {Promise<{ mhz: number, what: string, part: string, name: string, from: string } | null>}
   */
  async function openaipFis(airport) {
    const code = ident(airport);
    const fis = await askFis(code, airport, "&icao=" + queryValue(code));
    return (
      (fis && {
        mhz: fis.mhz,
        what: "FIS",
        part: "",
        name: fis.name,
        from: OPENAIP,
      }) ||
      null
    );
  }

  /**
   * The FIS of openAIP's that SkyDemonConnect answers at p, see FIS_URL,
   * asked with more, the query's rest: { mhz, name, edgeNm, limitFt },
   * name the FIS's, else its sector's, edgeNm how far, and limitFt how
   * far up or down, its answer says another may begin, 0 without; null
   * where it answers that there is none, undefined without an answer of
   * its, see openaipFis: logged as that of of.
   * @param {string} of
   * @param {{ lat: number, lon: number }} p
   * @param {string} more
   * @returns {Promise<{ mhz: number, name: string, edgeNm: number, limitFt: number } | null | undefined>}
   */
  async function askFis(of, p, more) {
    const what = "[SkyDemonConnect] FIS of " + of + " of openAIP: ";
    const lat = Number(p.lat);
    const lon = Number(p.lon);
    if (!isFinite(lat) || !isFinite(lon)) {
      return null;
    }
    try {
      const asked = await fetchProven(
        FIS_URL + "?lat=" + lat.toFixed(5) + "&lon=" + lon.toFixed(5) + more,
        undefined,
        FIS_MS,
      );
      if (!asked.proven || !asked.resp.ok) {
        console.log(
          what +
            "none, HTTP " +
            asked.resp.status +
            (asked.proven ? "" : " without SkyDemonConnect's proof"),
        );
        return undefined;
      }
      const v = JSON.parse(asked.body) || {};
      const mhz = Number(v.mhz);
      if (!(mhz >= COM_MIN_MHZ && mhz < COM_MAX_MHZ)) {
        console.log(what + "none, " + (textOf(v.reason) || "none told"));
        return null;
      }
      const name = (textOf(v.name) || textOf(v.sector)).trim();
      console.log(what + comText(mhz) + (name ? " " + name : ""));
      return {
        mhz,
        name,
        edgeNm: Number(v.edgeNm) || 0,
        limitFt: Number(v.limitFt) || 0,
      };
    } catch (e) {
      console.log(what + "none, " + errorText(e));
      return undefined;
    }
  }

  /**
   * Whether a FIS of openAIP's would go on COM1's standby at airport, see
   * departureCalls, of a VFR route, vfr: at one whose own data in the
   * sim has no FIS but on COM1's active, see fisFrequencies, where it
   * would be the next called once out of the zone, so that it is asked
   * for only then.
   * @param {any} airport
   * @param {boolean} vfr
   */
  function wantsOpenaipFis(airport, vfr) {
    // A stand-in of no frequency, which none is the same as.
    const probe = { mhz: NaN, what: "FIS", part: "", name: "", from: OPENAIP };
    const calls = departureCalls(airport, vfr, probe);
    return !!calls && calls.standby === probe;
  }

  // The words of a station's name that tell its kind, not its place, see
  // fssRank: "KEMPTEN RADIO" is Kempten's.
  const STATION_WORDS = ["RADIO", "INFO", "INFORMATION", "AFIS", "FIS"];

  // Words of an airport's name that don't tell its place, see nameRank.
  const FIELD_WORDS = [
    "AERODROME",
    "AERODROMO",
    "AEROPORT",
    "AEROPORTO",
    "AEROPUERTO",
    "AIRFIELD",
    "AIRPARK",
    "AIRPORT",
    "FIELD",
    "FLUGHAFEN",
    "FLUGPLATZ",
    "INTERNATIONAL",
    "INTL",
    "MUNICIPAL",
    "REGIONAL",
  ];

  /**
   * The words of text, upper case, of letters and digits, the letters
   * without their accents, e.g. "MUNCHEN" of "München", also of one
   * decomposed, or with umlauts spelt out, e.g. "MUENCHEN"; ß is SS, Æ
   * AE, Ł L, Ø O and Đ D.
   * @param {string} text
   * @param {boolean} umlauts
   */
  function textWords(text, umlauts) {
    let upper = text.normalize("NFC").toUpperCase();
    if (umlauts) {
      upper = upper.replace(/Ä/g, "AE").replace(/Ö/g, "OE").replace(/Ü/g, "UE");
    }
    return upper
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/Æ/g, "AE")
      .replace(/Ł/g, "L")
      .replace(/Ø/g, "O")
      .replace(/Đ/g, "D")
      .split(/[^A-Z0-9]+/)
      .filter((w) => !!w);
  }

  /**
   * The start of the ICAO code of airport's country, e.g. "ED", by its
   * region in the sim, without one by its ident, "" without either.
   * @param {any} airport
   */
  function countryOf(airport) {
    return (
      String(airport.region || "").trim() ||
      (airport.icaoStruct || airport.icao ? ident(airport) : "")
    ).toUpperCase();
  }

  /**
   * Whether f, a station of airport, is named as an FIR's FIS may be,
   * after the FIR's city, e.g. "PRAHA INFORMATION": with the word
   * INFORMATION or FIS, or INFO, e.g. France's "LYON INFO", but not AFIS,
   * an aerodrome's always. Not at a German field, whose own "Info" is,
   * nor at a UK one, whose own AFIS is an "Information", as only London's
   * and Scottish are an FIR's there. A Canadian "RADIO" is too, e.g. the
   * flight information centre's "EDMONTON RADIO".
   * @param {any} airport
   * @param {{ name: string }} f
   */
  function fisNamed(airport, f) {
    const country = countryOf(airport);
    const words = textWords(f.name, false);
    const has = (/** @type {string[]} */ ...any) =>
      words.some((w) => any.includes(w));
    if (/^EG/.test(country)) {
      return has("INFORMATION", "INFO", "FIS") && has("LONDON", "SCOTTISH");
    }
    return (
      has("INFORMATION", "FIS") ||
      (has("INFO") && !/^E[DT]/.test(country)) ||
      (has("RADIO") && /^C/.test(country))
    );
  }

  /**
   * Whether airport is a US field, where an FSS is Flight Service,
   * whatever its name, never the field's own: by its region, the sim's,
   * K, P, TJ or TI, e.g. "K4", "PA" or "TJ" of Puerto Rico; without one by
   * its ident, of 4 characters and the same letters, e.g. KMLC or TJSJ. A
   * US field's ident of 3 characters, the FAA's, e.g. "K3A", is one
   * only by its region: without, it could be any country's.
   * @param {any} airport
   */
  function usField(airport) {
    const region = String(airport.region || "").trim();
    if (region) {
      return /^([KP]|T[JI])/i.test(region);
    }
    const id = airport.icaoStruct || airport.icao ? ident(airport) : "";
    return /^([KP][A-Z0-9]{3}|T[JI][A-Z0-9]{2})$/.test(id);
  }

  /**
   * How well f, of airportFrequencies, an FSS of airport, is named after
   * it, as the field's own station, see fieldFss and nameRank: 0 for not,
   * as at a US field, see usField.
   * @param {any} airport
   * @param {{ name: string, type: number }} f
   */
  function fssRank(airport, f) {
    return f.type !== FREQUENCY.FSS || usField(airport)
      ? 0
      : nameRank(airport, f);
  }

  /**
   * How well f, a station of airport, is named after it: 0 for not, else
   * from 1, the best. Named after it, the words of its name, see
   * textWords, but single letters, e.g. of "A/G", and those of its kind,
   * STATION_WORDS, are all words of the airport's name, but FIELD_WORDS,
   * or of its city, as the sim's facility has them, see simText, with or
   * without umlauts, and at least one. One named as an FIR's, see
   * fisNamed, is by the name only, and of a name of several words by one
   * after the first, which may be the FIR's city, whatever the sim has as
   * the field's: e.g. "LETNANY INFORMATION" at PRAHA LETNANY, but not
   * "PRAHA INFORMATION", nor "LONDON INFORMATION" at Elstree, in London.
   * E.g. "KEMPTEN" at EDMK, "KEMPTEN-DURACH", the field's "Kempten Radio"
   * as MSFS has it, or "INGOLSTADT INFO". One named as an FIR's ranks
   * after one that isn't, then by a word after the first, one that isn't
   * the city's before another. A name or city that is a key of the sim's
   * texts counts only where the sim's Utils translates it, which it may
   * not in the EFB app's instrument.
   * @param {any} airport
   * @param {{ name: string }} f
   */
  function nameRank(airport, f) {
    const plain = textWords(f.name, false);
    const umlauts = textWords(f.name, true);
    const fis = fisNamed(airport, f);
    // The words of text in both spellings, each in order.
    const spelt = (/** @type {string} */ text) =>
      [false, true].map((u) =>
        textWords(text, u).filter(
          (w) => w.length > 1 && !FIELD_WORDS.includes(w),
        ),
      );
    const names = spelt(simText(airport.name));
    const name = new Set(names[0].concat(names[1]));
    const first = names.map((n) => n[0]);
    const later = new Set([...name].filter((w) => !first.includes(w)));
    // The city alone, not its state after it, whose words are many
    // fields', e.g. "Alma, Quebec": each may be a key of the sim's texts,
    // as may both in one.
    const town = simText(String(airport.city || "").split(",")[0]);
    const cities = spelt(town.split(",")[0]);
    const city = new Set(cities[0].concat(cities[1]));
    // Both spellings of each word, at the same place of either.
    const words = plain
      .map((w, i) => [w, umlauts[i]])
      .filter(([w]) => w.length > 1 && !STATION_WORDS.includes(w));
    const some = (/** @type {(w: string) => boolean} */ is) =>
      words.some((pair) => pair.some(is));
    if (
      words.length === 0 ||
      !words.every((pair) =>
        pair.some((w) => name.has(w) || (!fis && city.has(w))),
      ) ||
      (fis && names[0].length > 1 && !some((w) => later.has(w)))
    ) {
      return 0;
    }
    const place = some((w) => later.has(w) && !city.has(w))
      ? 1
      : some((w) => later.has(w))
        ? 2
        : 3;
    return (fis ? 3 : 0) + place;
  }

  /**
   * The FSS of airport that is the field's own station, its Radio, for
   * COM1 as its CTAF or Unicom would be, see departureCalls and
   * arrivalCall, and for a pilot log, see facilityInfo: at a field
   * without a Tower, CTAF or Unicom, but one that is a FIS not named
   * after the field, see isFis and nameRank, e.g. a Unicom "LANGEN
   * INFORMATION", of the FSS of airportFrequencies named after it, see
   * fssRank, the best, the first of those. It goes before such a CTAF or
   * Unicom, which is the FIS behind it, see fisFrequencies. One of
   * another name, e.g. "LANGEN INFORMATION", stays a FIS, see isFis.
   * { mhz, name, type }, of airportFrequencies; null without.
   * @param {any} airport
   */
  function fieldFss(airport) {
    if (
      airportFrequency(airport, FREQUENCY.Tower) > 0 ||
      [FREQUENCY.CTAF, FREQUENCY.Unicom].some((type) =>
        airportFrequencies(airport, type).some(
          (f) => !isFis(f) || nameRank(airport, f) > 0,
        ),
      )
    ) {
      return null;
    }
    /** @type {{ mhz: number, name: string, type: number } | null} */
    let best = null;
    let bestRank = 0;
    for (const f of airportFrequencies(airport, FREQUENCY.FSS)) {
      const rank = fssRank(airport, f);
      if (rank > 0 && (!best || rank < bestRank)) {
        best = f;
        bestRank = rank;
      }
    }
    return best;
  }

  // The kinds of a field's own station but its Radio, see fieldStation:
  // each its type, as the lines say it and as the summary does.
  /** @type {[number, string, string][]} */
  const FIELD_KINDS = [
    [FREQUENCY.CTAF, "CTAF", "CTAF"],
    [FREQUENCY.Unicom, "Unicom", "UNICOM"],
    [FREQUENCY.Multicom, "Multicom", "MULTICOM"],
  ];

  /**
   * The own station of airport, a field without a Tower, for COM1, see
   * departureCalls and arrivalCall: its FSS named after it, e.g. EDMK's
   * "KEMPTEN", as the sim's data has a German field's "Radio" or "Info",
   * where it has no CTAF or Unicom but another's FIS, see fieldFss; else
   * of its CTAFs, then Unicoms, then Multicoms the first that isn't a FIS,
   * e.g. "XYZ RADIO" listed after "POZNAN INFORMATION", else the first,
   * e.g. a UK AFIS's "WELLESBOURNE INFORMATION": { mhz, what, part, name },
   * as departureCalls has them; null without.
   * @param {any} airport
   */
  function fieldStation(airport) {
    const fss = fieldFss(airport);
    if (fss) {
      const name = fss.name.trim();
      return { mhz: fss.mhz, what: "Radio", part: "RADIO", name };
    }
    /** @type {{ mhz: number, what: string, part: string, name: string }[]} */
    const fis = [];
    for (const [type, what, part] of FIELD_KINDS) {
      for (const f of airportFrequencies(airport, type)) {
        const station = { mhz: f.mhz, what, part, name: "" };
        if (!isFis(f)) {
          return station;
        }
        fis.push(station);
      }
    }
    return fis[0] || null;
  }

  /**
   * Whether airport has neither a Tower nor a Ground, nor an Apron: a VFR
   * pilot there calls its own station, see fieldStation, not its Delivery,
   * which clears IFR flights, nor inbound the Approach first.
   * @param {any} airport
   */
  function fieldAlone(airport) {
    return ![FREQUENCY.Tower, FREQUENCY.Ground].some(
      (type) => airportFrequency(airport, type) > 0,
    );
  }

  /**
   * Whether f, of airportFrequencies, is a FIS, see fisFrequencies.
   * @param {{ name: string, type: number }} f
   */
  function isFis(f) {
    const word = (/** @type {string} */ w) =>
      new RegExp("(^|[^A-Z])" + w + "([^A-Z]|$)").test(f.name.toUpperCase());
    return word("INFORMATION")
      ? ![FREQUENCY.ATIS, FREQUENCY.AWOS, FREQUENCY.ASOS].includes(f.type)
      : f.type === FREQUENCY.FSS && !word("RADIO");
  }

  /**
   * The kind of an ATIS by name, the sim's, by whole words: "departure",
   * e.g. "ATIS DEP" or "DEPARTURES ATIS", "arrival", e.g. "ARR ATIS",
   * "" for neither, e.g. "ATIS"; one of both, e.g. "ARR/DEP ATIS", is
   * first's.
   * @param {string} name
   * @param {"departure" | "arrival"} first
   */
  function atisKind(name, first) {
    const n = name.toUpperCase();
    const dep = /(^|[^A-Z])DEP(ARTURES?)?([^A-Z]|$)/.test(n);
    const arr = /(^|[^A-Z])ARR(IVALS?)?([^A-Z]|$)/.test(n);
    if (dep && arr) {
      return first;
    }
    return dep ? "departure" : arr ? "arrival" : "";
  }

  /**
   * The recorded weather of airport, a field without an ATIS, as many US
   * ones, for COM2 in its place: its AWOS, else its ASOS, the first, of
   * airportFrequencies: { mhz, what, part }, as departureAtis has them;
   * null without one.
   * @param {any} airport
   */
  function weatherStation(airport) {
    /** @type {[number, string][]} */
    const kinds = [
      [FREQUENCY.AWOS, "AWOS"],
      [FREQUENCY.ASOS, "ASOS"],
    ];
    for (const [type, what] of kinds) {
      const mhz = airportFrequency(airport, type);
      if (mhz > 0) {
        return { mhz, what, part: what };
      }
    }
    return null;
  }

  /**
   * The ATIS of airport for COM2, of airportFrequencies: { active,
   * standby }, each { mhz, what, part }, what as the lines say it, e.g.
   * "departure ATIS", part as the summary does; without one its AWOS or
   * ASOS alone, see weatherStation, null without. active is its departure
   * ATIS, else the first not named an arrival's, else its arrival ATIS;
   * standby another ATIS of a different frequency, see
   * sameComFrequency, its arrival ATIS first, then one of neither, then
   * another departure ATIS, null without. Which is which only the sim's
   * name of each tells, e.g. "ATIS DEP", "DEPARTURES ATIS" or "ARR
   * ATIS", by whole words: a name of neither, e.g. "ATIS", is neither.
   */
  function departureAtis(airport) {
    const all = airportFrequencies(airport, FREQUENCY.ATIS).map((f) => {
      const kind = atisKind(f.name, "departure");
      const what = kind ? kind + " ATIS" : "ATIS";
      return { mhz: f.mhz, kind, what, part: "ATIS" };
    });
    /** @type {(list: typeof all, kinds: string[]) => (typeof all)[0] | null} */
    const pick = (list, kinds) => {
      for (const kind of kinds) {
        const f = list.find((x) => x.kind === kind);
        if (f) {
          return f;
        }
      }
      return null;
    };
    const active = pick(all, ["departure", "", "arrival"]);
    if (!active) {
      const weather = weatherStation(airport);
      return weather && { active: weather, standby: null };
    }
    const others = all.filter((f) => !sameComFrequency(f.mhz, active.mhz));
    return { active, standby: pick(others, ["arrival", "", "departure"]) };
  }

  /**
   * The frequencies of airport the pilot calls first as they leave it,
   * for COM1: { active, standby }, each { mhz, what, part, name }, what
   * as the lines say it, part as the summary does, name the sim's of a
   * FIS or of the field's FSS, see fisFrequencies and fieldFss, else "";
   * null without one to go active. In the order called, each the first
   * of its kind: its Delivery, its Apron, its Ground, its Tower, else, at
   * a field without one, its own station, see fieldStation. Of a VFR
   * route, vfr, at a field of that alone, see fieldAlone, its Delivery
   * comes last, also on standby. active is the first of them; standby the
   * first of another frequency, see sameComFrequency, of those after it,
   * then, at an airport with a Tower or a station of its own only, of a
   * VFR route, of its FIS, each in the sim's order, its Approach, its
   * Departure radar and its Center, else of its Departure radar, its
   * Approach, its Center and its FIS, then of its CTAF, its Unicom and its
   * Multicom, as at EPZG, a Tower with POZNAN INFORMATION, a FIS, for the
   * area beyond it; null without. Its FIS is openaip, of
   * openAIP's, see openaipFis, where its own data in the sim has none, as
   * at EDMK, whose FSS KEMPTEN is its Radio, or none but on the active's
   * frequency, null without. An Apron, as
   * at EDDM or EDDB, is a Ground the sim names so, e.g. "APRON" or
   * "MUNCHEN APRON", by whole words, but not also Ground, e.g.
   * "GROUND/APRON", which is the Ground: called before the Ground, as it
   * hands over to it. A US
   * "RAMP" isn't one: ramp control is the airport's, not ATC's, and
   * rarely a GA pilot's first call.
   */
  function departureCalls(airport, vfr, openaip) {
    /** @type {(kinds: [number, string, string?][]) => { mhz: number, what: string, part: string, name: string, from?: string } | undefined} */
    const first = (kinds) =>
      kinds
        .map(([type, what, part]) => ({
          mhz: airportFrequency(airport, type),
          what,
          part: part || "",
          name: "",
        }))
        .find((f) => f.mhz > 0);
    const field =
      first([[FREQUENCY.Tower, "Tower", "TWR"]]) || fieldStation(airport);
    const grounds = airportFrequencies(airport, FREQUENCY.Ground);
    const isApron = (/** @type {{ name: string }} */ f) => {
      const name = f.name.toUpperCase();
      return (
        /(^|[^A-Z])APRON([^A-Z]|$)/.test(name) &&
        !/(^|[^A-Z])GROUND([^A-Z]|$)/.test(name)
      );
    };
    const apron = grounds.find(isApron);
    const ground = grounds.find((f) => !isApron(f));
    const delivery = first([[FREQUENCY.Clearance, "Delivery", "DEL"]]);
    const last = vfr && !!field && fieldAlone(airport);
    const calls = [
      last ? undefined : delivery,
      apron && { mhz: apron.mhz, what: "Apron", part: "APRON", name: "" },
      ground && { mhz: ground.mhz, what: "Ground", part: "GND", name: "" },
      field,
    ].filter((f) => !!f);
    const active = calls[0];
    if (!active) {
      return null;
    }
    const next = calls.slice(1);
    // Who the pilot calls once out of the zone, at an airport with a
    // Tower or a station of its own only: VFR, the FIS first; else the
    // radar; then, behind the Tower, the CTAF, Unicom or Multicom, or
    // behind the one the other.
    if (field) {
      const dep = first([[FREQUENCY.Departure, "Departure"]]);
      const app = first([[FREQUENCY.Approach, "Approach"]]);
      const center = first([[FREQUENCY.Center, "Center"]]);
      // The sim's FIS on the active's frequency, e.g. a UK AFIS named
      // INFORMATION, isn't one to go on standby.
      const own = fisFrequencies(airport).filter(
        (f) => !sameComFrequency(f.mhz, active.mhz),
      );
      const fis = own.length > 0 ? own : openaip ? [openaip] : [];
      for (const after of (vfr
        ? [...fis, app, dep, center]
        : [dep, app, center, ...fis]
      ).concat(
        FIELD_KINDS.map((f) => first([f])),
        last ? delivery : undefined,
      )) {
        if (after) {
          next.push(after);
        }
      }
    }
    // Delivery on Ground's frequency, or Ground on the Tower's, is one:
    // the next of another. So is an Apron on the Ground's, and EDAQ's
    // FSS OPPIN 135.155 beside its Tower 135.150, the same frequency.
    const standby = next.find((f) => !sameComFrequency(f.mhz, active.mhz));
    return { active, standby: standby || null };
  }

  // Each side of the NAV radios the set-up tunes, leapfrogging the
  // route's VORs: [radio, standby, which VOR, from 0], NAV1 to the first
  // and on standby the second, which NAV2 has active, its standby the
  // third, so that a flip-flop of NAV1 tunes the next.
  /** @type {[number, boolean, number][]} */
  const NAV_SIDES = [
    [1, false, 0],
    [1, true, 1],
    [2, false, 1],
    [2, true, 2],
  ];

  // The VORs of the route by their order, as the NAV lines say it.
  const NTH_VOR = ["first", "second", "third"];

  /**
   * The NAV radios to the route's first VORs, see NAV_SIDES: NAV1's
   * active frequency to its first VOR, its standby to its second, NAV2's
   * active to its second, its standby to its third; and the ADF's
   * standby to its first NDB, of each radio the aircraft has. A side
   * without a VOR, of fewer, stays as it is, which skipped says, e.g.
   * "NAV1 standby and NAV2 not set: no second VOR on the route". The
   * summary has the actives' idents. See CockpitSetup.attempt for steps
   * and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function navaidSteps(w, steps, skipped) {
    const { vors, ndbs } = routeNavaids(w.fixes);
    if (vors.length === 0) {
      skipped.push("NAV not set: " + noVorText(w.route, w.fixes));
    } else {
      // The sides without a VOR, by which VOR they lack.
      /** @type {Map<number, string[]>} */
      const without = new Map();
      for (const [n, standby, i] of NAV_SIDES) {
        if (!SimVar.GetSimVarValue("NAV AVAILABLE:" + n, "bool")) {
          if (!standby) {
            skipped.push("NAV" + n + " not set: no NAV" + n);
          }
          continue;
        }
        const name = "NAV" + n + (standby ? " standby" : "");
        const fac = vors[i];
        if (!fac) {
          // A standby whose active has none goes unsaid, as its radio.
          if (!standby || vors[i - 1]) {
            without.set(i, (without.get(i) || []).concat(name));
          }
          continue;
        }
        const mhz = Math.round(Number(fac.freqMHz) * 100) / 100;
        const what = name + " " + navText(mhz) + " " + navaidText(w, fac);
        steps.push({
          key: "nav" + n + (standby ? "s" : ""),
          want: mhz,
          set: keySetter(
            "K:NAV" + n + (standby ? "_STBY_SET_HZ" : "_RADIO_SET_HZ"),
            "Hz",
            Math.round(mhz * 100) * 10000,
          ),
          group: "NAV",
          // A standby has no part in the summary, which stays short.
          part: standby ? "" : ident(fac),
          label: "NAV" + n + (standby ? " STBY" : ""),
          keeper: "radio",
          what,
          text: navText,
          line: what + ": the route's " + NTH_VOR[i] + " VOR",
          notTaken: what + " not taken by this aircraft",
        });
      }
      for (const [i, names] of without) {
        skipped.push(
          names.join(" and ") +
            " not set: no " +
            NTH_VOR[i] +
            " VOR on the route",
        );
      }
    }

    const ndb = ndbs[0];
    if (!ndb) {
      skipped.push("ADF not set: no NDB on the route");
      return;
    }
    if (!SimVar.GetSimVarValue("ADF AVAILABLE:1", "bool")) {
      skipped.push("ADF not set: no ADF");
      return;
    }
    const khz = Math.round(Number(ndb.freqMHz) * 10) / 10;
    const what = "ADF standby " + adfText(khz) + " " + navaidText(w, ndb);
    steps.push({
      key: "adfs",
      want: khz,
      set: keySetter("K:ADF_STBY_SET", "number", bcd32(khz * 1000)),
      group: "ADF",
      part: ident(ndb),
      label: "ADF",
      keeper: "radio",
      what,
      text: adfText,
      line: what + ": the route's first NDB",
      notTaken: what + " not taken by this aircraft",
    });
  }

  /** A transponder's code as it shows it, e.g. "0021". */
  function codeText(code) {
    return String(Math.round(code)).padStart(4, "0");
  }

  /**
   * The transponder of a VFR route to the VFR code where it starts, see
   * VFR_CODES, by the ICAO code of its departure, else the departure's
   * region in the sim: elsewhere it stays. Never over a code ATC may have
   * assigned, see FREE_CODES, nor with again, once a set-up of this flight
   * set it or the aircraft has landed. Its mode stays as it is, as the
   * avionics and ATC programs switch it. Nothing is said of an IFR route,
   * whose code ATC assigns, nor without a transponder. See
   * CockpitSetup.attempt for steps and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   * @param {boolean} again
   */
  function transponderSteps(w, steps, skipped, again) {
    if (
      !w.route.vfr ||
      !SimVar.GetSimVarValue("TRANSPONDER AVAILABLE", "bool")
    ) {
      return;
    }
    if (again) {
      skipped.push(
        "Transponder not set: it is set only once, before the first takeoff",
      );
      return;
    }
    const fac = w.departure;
    const of = icaoOrRegion(
      fac ? ident(fac) : (w.route.airports || [])[0] || "",
      fac,
    );
    const known = VFR_CODES.find(([start]) => of.startsWith(start));
    if (!known) {
      skipped.push(
        "Transponder not set: no VFR code known for " +
          (fac ? ident(fac) : "the route's start"),
      );
      return;
    }
    const code = known[1];
    const text = codeText(code);
    const held = setupVar("xpdr");
    if (!freeCode(held)) {
      skipped.push(
        "Transponder " +
          codeText(held) +
          " stays, not set to " +
          text +
          ": ATC may have assigned it",
      );
      return;
    }
    const what = "Transponder " + text;
    steps.push({
      key: "xpdr",
      want: code,
      // As the framework sets it: BCD16, its digits as hex digits.
      set: keySetter("K:1:XPNDR_SET", "Frequency BCD16", bcd32(code)),
      group: XPDR_GROUP,
      part: text,
      label: XPDR_GROUP,
      keeper: "transponder",
      what,
      text: codeText,
      line: what + ": the VFR code" + (fac ? " at " + ident(fac) : ""),
      notTaken: what + " not taken by this aircraft",
      over: freeCode,
    });
  }

  /** Whether code, a transponder's, is one no ATC assigned: FREE_CODES. */
  function freeCode(code) {
    return FREE_CODES.includes(Math.round(code));
  }

  /**
   * Why the fuel and payload of a record the pilot changed, see
   * LoadsRecord, stay: where a route plugin's set-up left none, so; else
   * the change, as it shows now, or as it was first seen, see loadsChange.
   * @param {LoadsRecord} record
   * @param {ServerRoute} route
   */
  function ownWhy(record, route) {
    const own = record.own;
    if (!own || !own.now) {
      return NO_RECORD_WHY;
    }
    const change =
      loadsChange(loadsHeld(), record, route) ||
      (own.was ? loadsChange(own.now, own.was, route) : "") ||
      "payload moved between stations";
    return "you changed them since (" + change + ")";
  }

  /**
   * Why a cockpit set-up doesn't load route's fuel and payload as the
   * aircraft stands now, "" where nothing keeps it from it, see loadsPlan.
   * @param {ServerRoute} route
   * @param {LoadsRecord | null} record
   */
  function loadsHeldUp(route, record) {
    if ((route.loads || []).length === 0) {
      return "none in the route";
    }
    if (!enginesOff()) {
      return "the engines run";
    }
    if (!SimVar.GetSimVarValue("BRAKE PARKING POSITION", "bool")) {
      return "the parking brake is off";
    }
    return record && record.own ? ownWhy(record, route) : "";
  }

  /**
   * The route's fuel and payload as the EFB app's Load puts them, see
   * loadPlan, null where they aren't loaded, which skipped says: only
   * with the engines off and the parking brake set, in an aircraft with
   * tanks or seats for them, the fuel only of a known unit; with record,
   * the app's of this flight, see CockpitSetup.loads, not where the pilot
   * changed them since, see ownWhy.
   * @param {SetupFor} w
   * @param {LoadsRecord | null} record
   * @param {string[]} skipped
   */
  function loadsPlan(w, record, skipped) {
    let why = loadsHeldUp(w.route, record);
    /** @type {ReturnType<typeof loadPlan> | null} */
    let plan = null;
    if (!why) {
      try {
        const all = loadPlan(w.route);
        // Fuel in assumed litres may be kg: the payload goes alone.
        const assumed = !!all.fuel && all.fuel.assumed;
        if (assumed) {
          skipped.push("Fuel not loaded: its unit unknown, " + ASSUMED_TEXT);
        }
        plan = assumed
          ? Object.assign({}, all, { fuel: null, noTanks: false })
          : all;
        if (!plan.fuel && plan.stations.length === 0) {
          why = assumed ? "" : "no tanks or seats for SkyDemon's";
          plan = null;
        }
      } catch (e) {
        console.error("[SkyDemonConnect] fuel and payload: " + errorText(e));
        why = "the aircraft can't be read";
      }
    }
    if (why) {
      skipped.push("Fuel and payload not loaded: " + why);
      return null;
    }
    return plan;
  }

  /**
   * Sends a key event, at most AP_SET_MS, and tells whether the sim took
   * it: true, false where it refused, "late" without an answer in time,
   * which it may still take. Its SetSimVarValue answers with a promise,
   * also when it refuses or takes long, which is logged. Never fails:
   * what it did is read back.
   * @returns {Promise<boolean | "late">}
   */
  function sendKey(event, unit, value) {
    return within(
      Promise.resolve().then(() => SimVar.SetSimVarValue(event, unit, value)),
      AP_SET_MS,
    ).then(
      () => true,
      (e) => {
        console.error("[SkyDemonConnect] " + event + ": " + errorText(e));
        return e && e.timedOut ? "late" : false;
      },
    );
  }

  // Once the sim takes key events of triggerKey.
  /** @type {Promise<void> | null} */
  let keyEvents = null;

  /**
   * Sends a key event of two values, value and index, e.g. an altimeter's,
   * which SetSimVarValue can't send: as WT's KeyEventManager does, whose
   * view listener it needs, made once, but not past the avionics' own
   * handling of it. At most AP_SET_MS. Never fails, as sendKey:
   * UNCONFIRMED in the sim.
   * @param {string} event
   * @param {number} value
   * @param {number} index
   */
  function triggerKey(event, value, index) {
    keyEvents =
      keyEvents ||
      new Promise((resolve) => {
        RegisterViewListener("JS_LISTENER_KEYEVENT", () => resolve());
      });
    return within(
      keyEvents.then(() =>
        Coherent.call("TRIGGER_KEY_EVENT", event, false, value, index, 0),
      ),
      AP_SET_MS,
    ).then(
      () => true,
      (e) => {
        console.error(
          "[SkyDemonConnect] " + event + " of " + index + ": " + errorText(e),
        );
        return false;
      },
    );
  }

  /**
   * How a SetupStep is set by a key event, see sendKey: a function that
   * sends it, which never fails.
   * @param {string} event
   * @param {string} unit
   * @param {number} value
   * @returns {() => Promise<boolean | "late">}
   */
  function keySetter(event, unit, value) {
    return () => sendKey(event, unit, value);
  }

  /**
   * Reads step s back, see CockpitSetup.setUp, before being what the
   * aircraft held right before the set-up, by key, and returns the line
   * to tell of it. s.got: the value read; s.result: "set", also where the
   * aircraft rounded it to its own steps, see takenLine; "not" where it
   * is as before, or where a KAS 297B's knob turned it, or the key
   * event's steps moved it, but not to want, see altitudeSet, or left
   * the avionics' altitude select not initialised, see altitudeNudged,
   * or the QNH's with the altimeter on STD, see stdHeld; else "",
   * changed meanwhile, e.g. by a GTN that booted and put back a
   * frequency it stored, its line saying so. s.shown is the line, with
   * heldNote's after it where not taken, or changed meanwhile. Each not
   * set is set again by the recheck, see CockpitSetup.recheck. got, what
   * was read, see readBacks, else what the aircraft holds now.
   * @param {SetupStep} s
   * @param {Record<string, number>} before
   * @param {number} [got]
   */
  function readStep(s, before, got) {
    if (got === undefined) {
      got = setupVar(s.key);
    }
    s.got = got;
    const taken = takenLine(s, got);
    if (taken) {
      s.result = "set";
    } else if (
      s.byKnob ||
      s.stepped ||
      s.unselected ||
      stdHeld(s) ||
      sameSetupVar(s.key, got, before[s.key])
    ) {
      s.result = "not";
    } else {
      s.result = "";
    }
    s.shown =
      taken ||
      (s.result === "not" ? s.notTaken : meanwhileLine(s, got)) + heldNote(s);
    return s.shown;
  }

  /**
   * The line of step s, see readStep, where got, the value read, is as
   * set: also where the aircraft rounded it to its own steps, the one
   * nearest to what was set, then as it has it, e.g. "COM1 Delivery
   * 121.855: EDDP's, of the sim's airport data (taken as 121.850)", or
   * an autopilot's altitude its steps went back and forth around, at the
   * nearer of them, see altitudeSet; "" where it isn't, where the
   * avionics' altitude select isn't initialised, see altitudeNudged, or
   * where the altimeter is on STD, see stdHeld; one on STD whose QNH
   * reads as the standard pressure is as set. Also where the aircraft had
   * that one already: taken, as it has it.
   * @param {SetupStep} s
   * @param {number} got
   */
  function takenLine(s, got) {
    if (s.unselected || stdHeld(s)) {
      return "";
    }
    if (sameSetupVar(s.key, got, s.want) || qnhShown(s, got) || qnhOnStd(s)) {
      return s.line;
    }
    if (
      roundedSetupVar(s.key, got, s.want) ||
      (s.near !== undefined &&
        (sameSetupVar(s.key, got, s.near) ||
          roundedSetupVar(s.key, got, s.near)))
    ) {
      // Shown as set, e.g. a QNH of the sim's pressure in the same hPa.
      return stepText(s, got) === stepText(s, s.want)
        ? s.line
        : s.line + " (taken as " + stepText(s, got) + ")";
    }
    return "";
  }

  /**
   * Whether step s is the QNH's and got, an altimeter's setting, shows it
   * as told, e.g. of one that keeps 0.01 inHg rounded down.
   * @param {SetupStep} s
   * @param {number} got
   */
  function qnhShown(s, got) {
    return s.key === "qnh" && s.text(got) === s.text(s.want);
  }

  /**
   * The line of step s, see readStep, changed meanwhile to got, neither
   * as set nor as before, e.g. "COM1 Delivery 121.730: changed to
   * 121.900 meanwhile": within the set-up's seconds, the aircraft's own,
   * e.g. a frequency a GTN stored, can't be told from the pilot's.
   * @param {SetupStep} s
   * @param {number} got
   */
  function meanwhileLine(s, got) {
    return s.what + ": changed to " + s.text(got) + " meanwhile";
  }

  /**
   * Whether got, a value of step s read again, see CockpitSetup.recheck,
   * is still as set: as wanted, as read back, or rounded by the aircraft
   * to its own steps, see readStep.
   * @param {SetupStep} s
   * @param {number} got
   */
  function stillSet(s, got) {
    return (
      sameSetupVar(s.key, got, s.want) ||
      sameSetupVar(s.key, got, /** @type {number} */ (s.got)) ||
      roundedSetupVar(s.key, got, s.want) ||
      qnhShown(s, got)
    );
  }

  /**
   * What the set-up says of plan's fuel and payload, put in and read
   * back, see loadedParts: { line, ok, fuel }, ok where all of it was
   * taken, fuel where its fuel was.
   * @param {ReturnType<typeof loadPlan>} plan
   */
  function loadedLine(plan) {
    const read = loadedParts(plan);
    const line =
      (read.ok ? LOADED_LINE_START : "Fuel and payload only partly loaded: ") +
      read.parts.join("; ");
    return { line, ok: read.ok, fuel: read.fuel };
  }

  /**
   * What changed of the fuel and payload, before and now, as loadsHeld
   * has them, beyond what the aircraft may differ by, the fuel in the unit
   * route shows it in, see shownUnit, e.g. "fuel 75.0 gal, was 60.0 gal;
   * payload 87 kg, was 82 kg"; "" for nothing.
   * @param {{ gallons: number, lbs: number }} now
   * @param {{ gallons: number, lbs: number }} before
   * @param {ServerRoute} route
   */
  function loadsChange(now, before, route) {
    const out = [];
    if (Math.abs(now.gallons - before.gallons) > FUEL_TOLERANCE_GAL) {
      const unit = shownUnit(route);
      const lbsPerGallon =
        unit === "kg" || unit === "lb"
          ? SimVar.GetSimVarValue("FUEL WEIGHT PER GALLON", "pounds")
          : 0;
      out.push(
        "fuel " +
          fuelText(now.gallons, unit, lbsPerGallon, false) +
          ", was " +
          fuelText(before.gallons, unit, lbsPerGallon, false),
      );
    }
    if (Math.abs(now.lbs - before.lbs) > PAYLOAD_TOLERANCE_LBS) {
      // In kg, as every other payload shown, whole, but to a tenth where
      // the whole kg are the same: the payload may change by less than
      // one.
      const a = now.lbs / POUNDS_PER_KG;
      const b = before.lbs / POUNDS_PER_KG;
      const kg = (v) =>
        Math.round(a) !== Math.round(b) ? thousands(v) : tenthText(v);
      out.push("payload " + kg(a) + " kg, was " + kg(b) + " kg");
    }
    return out.join("; ");
  }

  /**
   * The summary's parts of the steps set, by their group in the order of
   * the steps, COM1's before COM2's, and of the fuel and payload, if
   * loaded: [name, value], e.g. ["ALT", "5500"], ["HDG/CRS", "075"],
   * ["CRS2", "120"], a NAV radio's own course, see courseSteps, ["COM",
   * "DEL/ATIS"], ["NAV", "INN/LEG"], the NAV radios' actives.
   * @param {SetupStep[]} steps
   * @param {boolean} loaded
   * @param {ServerRoute} route
   * @returns {[string, string][]}
   */
  function summaryParts(steps, loaded, route) {
    /** @type {[string, string][]} */
    const out = [];
    const set = steps.filter((s) => s.result === "set");
    const alt = set.find((s) => s.group === "ALT");
    if (alt) {
      out.push(["ALT", alt.part]);
    }
    const course = set.filter((s) => s.group === "HDG");
    // A NAV radio's own course, to its VOR, see courseSteps: the other
    // radio's then by its label, e.g. "HDG/CRS2" beside CRS1's.
    const own = set.filter((s) => /^CRS\d$/.test(s.group));
    if (course.length > 0) {
      const names = course
        .map((s) => (own.length > 0 && s.part === "CRS" ? s.label : s.part))
        .filter((p, i, all) => all.indexOf(p) === i);
      out.push([names.join("/"), degreesText(course[0].want)]);
    }
    for (const s of own) {
      out.push([s.part, degreesText(s.want)]);
    }
    const qnh = set.find((s) => s.group === "QNH");
    if (qnh) {
      // What the altimeter holds, as it shows it, e.g. one that took
      // BAROMETRIC alone.
      out.push([
        "QNH",
        qnh.got === undefined ? qnh.part : qnhNumber(qnh.got, !!qnh.inHg),
      ]);
    }
    // COM1's part first, as the pilot reads the radios, though COM2 is
    // set first, see frequencySteps: by radio, else in step order.
    /** @param {SetupStep} s */
    const radio = (s) => (s.group === "COM" ? Number(s.key.charAt(3)) : 0);
    for (const group of ["COM", "NAV", "ADF", XPDR_GROUP]) {
      const parts = set
        .filter((s) => s.group === group && s.part)
        .map((s, i) => ({ s, i }))
        .sort((a, b) => radio(a.s) - radio(b.s) || a.i - b.i)
        .map(({ s }) => s.part);
      if (parts.length > 0) {
        out.push([group, parts.join("/")]);
      }
    }
    if (loaded) {
      out.push([skipsFuel(route) ? "PAYLOAD" : "FUEL/PAYLOAD", ""]);
    }
    return out;
  }

  /**
   * Whether a set again's summary, of parts, see summaryParts, and
   * failed, by label, names something, and all of it of the COM radios,
   * whose frequencies the sim's airport data changed, as none of its
   * lines says it changed with the route, e.g. COM1's standby as the
   * route's rules did: its status line says so, the EFB app's of a
   * route plugin's by its MFD's line and lines the same, see
   * pluginSetupText.
   * @param {[string, string][]} parts
   * @param {string[]} failed
   * @param {string[]} lines
   */
  function simOnly(parts, failed, lines) {
    const names = parts.map(([name]) => name).concat(failed);
    return (
      names.length > 0 &&
      names.every((n) => /^COM/.test(n)) &&
      !lines.some((l) => l.includes(CHANGED_WITH_ROUTE))
    );
  }

  /**
   * The MFD's line of what the cockpit set-up set, its parts as
   * summaryParts has them, and of what the aircraft didn't take, failed,
   * by label: at most SETUP_SUMMARY_MAX characters, the parts shortened
   * one by one as needed, from the last, the radios' and the loads'
   * first, then the heading's and the autopilot's, then left out from the
   * last, "…" in their place, so that what wasn't taken is named; where
   * that is too long even without them, the line of all the parts
   * shortened is cut, as a last resort;
   * e.g. "Cockpit set: ALT 5500, HDG/CRS 075, COM DEL/ATIS, NAV INN". The
   * transponder is named only where everything else fits in full, as the
   * radios' parts matter more: the EFB app shows it anyway. "" for
   * nothing. With again, of a set again, see CockpitSetup.again,
   * e.g. "Cockpit set again: ALT FL110", or "Cockpit set again; not
   * taken: ALT", or "Cockpit set again: nothing set" for nothing. A NAV
   * radio's own course, e.g. CRS2, which the EFB app's status line has,
   * isn't on it, but where it is all that was set.
   * @param {[string, string][]} all
   * @param {string[]} failed
   * @param {boolean} [again]
   */
  function setupSummary(all, failed, again) {
    const others = all.filter(([name]) => !/^CRS\d$/.test(name));
    const parts = others.length > 0 ? others : all;
    if (parts.length === 0 && failed.length === 0) {
      // A set again that kept only the pilot's values: its lines say so.
      return again ? SET_AGAIN_HEAD + ": nothing set" : "";
    }
    const notTaken = failed.length > 0 ? "not taken: " + failed.join(", ") : "";
    const head = again ? SET_AGAIN_HEAD : "Cockpit set";
    /**
     * @param {Set<number>} short the parts shown without their value
     * @param {number} n how many of them are shown, "…" for the others
     */
    const text = (short, n) => {
      const shown = parts.slice(0, n).map(([name, value], i) => {
        if (name === "FUEL/PAYLOAD") {
          return short.has(i) ? "LOAD" : name;
        }
        return value && !short.has(i) ? name + " " + value : name;
      });
      if (n < parts.length) {
        shown.push("…");
      }
      if (shown.length === 0) {
        return again ? head + "; " + notTaken : "Cockpit set-up " + notTaken;
      }
      return head + ": " + shown.join(", ") + (notTaken ? "; " + notTaken : "");
    };
    // The transponder last of all: with its code, without, else not named.
    const xpdr = parts.findIndex(([name]) => name === XPDR_GROUP);
    for (const line of [new Set(), new Set([xpdr])].map((s) =>
      text(s, parts.length),
    )) {
      if (line.length <= SETUP_SUMMARY_MAX) {
        return line;
      }
    }
    if (xpdr >= 0 || failed.includes(XPDR_GROUP)) {
      return setupSummary(
        parts.filter(([name]) => name !== XPDR_GROUP),
        failed.filter((label) => label !== XPDR_GROUP),
        again,
      );
    }
    // From the last part: the autopilot's and the heading's come first,
    // and what they set matters most.
    const order = parts.map((p, i) => parts.length - 1 - i);
    const short = new Set();
    for (const i of order.concat([-1])) {
      const line = text(short, parts.length);
      if (line.length <= SETUP_SUMMARY_MAX) {
        return line;
      }
      short.add(i);
    }
    // Then the parts from the last, so that what wasn't taken stays.
    for (let n = parts.length - 1; n >= 0; n--) {
      const line = text(short, n);
      if (line.length <= SETUP_SUMMARY_MAX) {
        return line;
      }
    }
    return text(short, parts.length).slice(0, SETUP_SUMMARY_MAX - 1) + "…";
  }

  /**
   * What the cockpit set-up told, as one text for SkyDemonConnect: the
   * route plugin's, to hand on to the EFB app, the EFB app's own, for the
   * log: its summary, if any, and its lines, a line each, in their order,
   * whole lines up to SETUP_DONE_MAX characters, those of the fuel and
   * payload first, which the EFB app's Load goes by, then the others up
   * to the first that doesn't fit.
   * @param {{ summary: string, lines: string[] }} told
   */
  function setupDoneText(told) {
    const head = told.summary || "Cockpit set-up";
    let used = head.length;
    /** @type {boolean[]} */
    const keep = told.lines.map(() => false);
    const add = (/** @type {number} */ i) => {
      const n = 1 + told.lines[i].length;
      if (used + n > SETUP_DONE_MAX) {
        return false;
      }
      used += n;
      keep[i] = true;
      return true;
    };
    told.lines.forEach((line, i) => {
      if (/^Fuel /.test(line)) {
        add(i);
      }
    });
    for (let i = 0; i < told.lines.length; i++) {
      if (!/^Fuel /.test(told.lines[i]) && !add(i)) {
        break;
      }
    }
    return [head].concat(told.lines.filter((l, i) => keep[i])).join("\n");
  }

  /**
   * Calls fn with each read again of told that told something, see
   * CockpitSetup.recheck, in turn as each comes, with the one before it,
   * as the route plugin and the EFB app say them. A failure of fn is
   * logged, after what, not left unhandled, and the read again after it
   * still comes.
   * @param {SetupTold} told
   * @param {(later: SetupTold, was: SetupTold) => void} fn
   * @param {string} what
   */
  function eachLater(told, fn, what) {
    /** @type {(was: SetupTold) => void} */
    const follow = (was) => {
      was.later
        .then((later) => {
          if (!later) {
            return;
          }
          follow(later);
          fn(later, was);
        })
        .catch((e) => {
          console.error("[SkyDemonConnect] " + what + ": " + errorText(e));
        });
    };
    follow(told);
  }

  // What the cockpit set-up logged of how it set the cockpit that hasn't
  // gone to SkyDemonConnect yet, a line each, oldest first: see
  // setupNote.
  /** @type {string[]} */
  const setupNotes = [];

  /**
   * Logs text, of how the cockpit set-up set the cockpit, as an error
   * with bad, e.g. how it stepped the autopilot's altitude, and keeps it
   * for SkyDemonConnect's log, see takeNotes, which the instrument's
   * console, MSFS's developer mode's, has else only.
   * @param {string} text
   * @param {boolean} [bad]
   */
  function setupNote(text, bad) {
    console[bad ? "error" : "log"]("[SkyDemonConnect] cockpit set-up: " + text);
    keepNotes([text], false);
  }

  /**
   * The notes kept for SkyDemonConnect, see setupNote, as they go with a
   * request, and kept no more: see keepNotes for one that wasn't
   * answered.
   */
  function takeNotes() {
    return setupNotes.splice(0, setupNotes.length);
  }

  /**
   * Keeps notes for SkyDemonConnect, before those kept with first, else
   * after them: in all, the newest whole lines of at most SETUP_NOTES_MAX
   * characters, a line each, see notesQuery, one longer cut short.
   * @param {string[]} notes
   * @param {boolean} first
   */
  function keepNotes(notes, first) {
    const cut = notes.map((n) => n.slice(0, SETUP_NOTES_MAX));
    if (first) {
      setupNotes.unshift(...cut);
    } else {
      setupNotes.push(...cut);
    }
    while (setupNotes.join("\n").length > SETUP_NOTES_MAX) {
      setupNotes.shift();
    }
  }

  /**
   * The query parameter of notes, see takeNotes, which SkyDemonConnect
   * logs a line each: "" for none.
   * @param {string[]} notes
   */
  function notesQuery(notes) {
    return notes.length > 0 ? "&notes=" + queryValue(notes.join("\n")) : "";
  }
  // ---- end shared: setup-steps ----

  // ---- shared: arrival ----
  /**
   * What the arrival presets tell, see CockpitSetup.arrive: line, all of
   * it, for the EFB's notification, the page and the log; summary, for
   * the MFD, see arrivalSummary; ok where the aircraft took all it set,
   * as the set-up counts it, see readStep.
   * @typedef {{ line: string, summary: string, ok: boolean }} ArrivalTold
   */

  /**
   * What keys a route's destination, its last point p, for the arrival
   * presets once a destination: its position alone, never the sim's
   * code of it, which SkyDemonConnect may serve with one answer and not
   * with another, e.g. before MSFS gave it its airports.
   * @param {ServerPoint} p
   */
  function arrivalKey(p) {
    return p.lat.toFixed(3) + "," + p.lon.toFixed(3);
  }

  /**
   * The sim's METAR at airport, by loader's getMetar, within SEARCH_MS:
   * null where the framework has none, or gives none, which is logged.
   * Never fails.
   * @param {FacilityLoader} loader
   * @param {any} airport
   */
  async function destinationMetar(loader, airport) {
    if (typeof loader.getMetar !== "function") {
      return null;
    }
    try {
      const metar = await within(
        Promise.resolve().then(() => loader.getMetar(airport)),
        SEARCH_MS,
      );
      return metar || null;
    } catch (e) {
      console.error(
        "[SkyDemonConnect] no METAR of " + ident(airport) + ": " + errorText(e),
      );
      return null;
    }
  }

  /**
   * The COM radios' standby for the arrival at airport, the route's
   * destination in the sim, see CockpitSetup.arrive: COM1's to the first
   * frequency called inbound, see arrivalCall, COM2's to its ATIS for
   * arrivals, see arrivalAtis. Only standby: the active frequencies stay
   * as they are, for the pilot to flip-flop. A radio the aircraft lacks,
   * or the airport's frequency of it, is left out, which skipped says.
   * One the COM radios hold already, an active or a standby, see
   * comTuned, by now, what the aircraft holds, is left out too, told as
   * tuned, see ArrivalTuned, e.g. after ATC handed the aircraft to the
   * Approach; and a standby that holds the other of the two, also of a
   * radio the aircraft lacks, is never set, so that what the pilot set
   * for the next call stays: the one for it goes on the other radio's
   * standby then, whose own is tuned,
   * e.g. the ATIS on COM1's with the Approach on COM2's, else it is
   * left out, which skipped says. Returns the arrival's parts, COM1's
   * call first, each a step, pushed to steps, or tuned; a step's line is
   * the arrival's part of it, e.g. "COM1 standby Approach 120.855". The
   * call is openaip, openAIP's FIS, see openaipFis, where the airport's
   * data in the sim has neither a call nor a FIS, null without. vfr: the
   * route's rules, which order the calls.
   * @param {any} airport
   * @param {boolean} vfr
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   * @param {Record<string, number>} now
   * @param {{ mhz: number } | null} [openaip]
   * @returns {{ step?: SetupStep, tuned?: ArrivalTuned }[]}
   */
  function arrivalSteps(airport, vfr, steps, skipped, now, openaip) {
    const has = (/** @type {number} */ n) =>
      !!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool");
    /** @type {{ n: number, f: { mhz: number, what: string, part: string, of?: string } }[]} */
    const wants = [];
    const call = arrivalCall(airport, vfr, openaip || null);
    const atis = arrivalAtis(airport);
    // Both, also for a radio the aircraft lacks, as a standby that holds
    // either stays; the ATIS once, where it is the call's frequency too.
    const both = [call, atis].filter(
      (f, i) => f && !(i === 1 && call && sameComFrequency(f.mhz, call.mhz)),
    );
    if (!has(1)) {
      skipped.push("COM1 standby not preset: no COM1");
    } else if (!call) {
      skipped.push(
        "COM1 standby not preset: no Approach, Tower, CTAF, Unicom, Multicom or FIS in the sim's airport data, nor openAIP's FIS",
      );
    } else {
      wants.push({ n: 1, f: call });
    }
    if (!has(2)) {
      skipped.push("COM2 standby not preset: no COM2");
    } else if (!atis) {
      skipped.push(
        "COM2 standby not preset: no ATIS in the sim's airport data",
      );
    } else if (both.includes(atis)) {
      wants.push({ n: 2, f: atis });
    } else {
      skipped.push(
        "COM2 standby not preset: the " +
          atis.part +
          " is on the call's frequency",
      );
    }
    // The one of both radio n's standby holds, if any.
    const holds = (/** @type {number} */ n) => {
      const got = Number(now["com" + n + "s"]);
      return has(n) && got > 0
        ? both.find((f) => !!f && sameComFrequency(got, f.mhz))
        : undefined;
    };
    /** @type {{ step?: SetupStep, tuned?: ArrivalTuned }[]} */
    const items = [];
    for (const { n, f } of wants) {
      // A FIS's lines say where it came from, with openAIP's credit.
      const from = f.of ? " " + f.of : "";
      const on = comTuned(f.mhz, now, has);
      if (on) {
        // As the radio shows it, where that differs, e.g. a 25 kHz
        // radio's 120.850 for the channel 120.855.
        const as =
          Math.abs(on.got - f.mhz) < COM_SAME_MHZ
            ? ""
            : " (as " + comText(on.got) + ")";
        items.push({
          tuned: {
            line:
              f.what +
              " " +
              comText(f.mhz) +
              from +
              " on " +
              on.radio +
              " already" +
              as,
            part: f.part,
            mhz: f.mhz,
          },
        });
        continue;
      }
      const held = holds(n);
      const other = 3 - n;
      const to = !held ? n : has(other) && !holds(other) ? other : 0;
      if (held && !to) {
        skipped.push(
          "COM" +
            n +
            " standby not preset with " +
            f.what +
            " " +
            comText(f.mhz) +
            from +
            ": it holds the " +
            held.what +
            " " +
            comText(held.mhz),
        );
        continue;
      }
      const what = "COM" + to + " standby " + f.what + " " + comText(f.mhz);
      const step = {
        key: "com" + to + "s",
        want: f.mhz,
        set: keySetter(
          to === 1 ? "K:COM_STBY_RADIO_SET_HZ" : "K:COM2_STBY_RADIO_SET_HZ",
          "Hz",
          Math.round(f.mhz * 1000) * 1000,
        ),
        group: "ARR",
        part: f.part,
        label: "COM" + to + " STBY",
        keeper: "radio",
        what,
        text: comText,
        line: what + from,
        notTaken: what + " not taken by this aircraft",
      };
      steps.push(step);
      items.push({ step });
    }
    return items;
  }

  /**
   * Where mhz, an arrival frequency, is on the COM radios already, by
   * now, what the aircraft holds, see CockpitSetup.values: { radio, got },
   * radio "COM1" or "COM2", an active, before "COM1 standby" or "COM2
   * standby", got what it holds, the same frequency, see
   * sameComFrequency, e.g. 135.150 for the channel 135.155; null where
   * none holds it. Only a radio the aircraft has, by has.
   * @param {number} mhz
   * @param {Record<string, number>} now
   * @param {(n: number) => boolean} has
   */
  function comTuned(mhz, now, has) {
    for (const [key, n, side] of /** @type {[string, number, string][]} */ ([
      ["com1", 1, ""],
      ["com2", 2, ""],
      ["com1s", 1, " standby"],
      ["com2s", 2, " standby"],
    ])) {
      const got = Number(now[key]);
      if (has(n) && got > 0 && sameComFrequency(got, mhz)) {
        return { radio: "COM" + n + side, got };
      }
    }
    return null;
  }

  /**
   * An arrival frequency the COM radios hold already, see arrivalSteps:
   * line, as the arrival's line says it, e.g. "Approach 120.855 on COM1
   * already", or "Approach 120.855 on COM2 already (as 120.850)"; part,
   * as the MFD's line names it, e.g. "APP", and mhz, see arrivalSummary.
   * @typedef {{ line: string, part: string, mhz: number }} ArrivalTuned
   */

  /**
   * The frequency of airport the pilot calls first inbound, for COM1's
   * standby: its Approach, the arrival radar, else its Tower, each the
   * first of its kind of airportFrequencies, else its own station, see
   * fieldStation, which of a VFR route, vfr, goes before the Approach at
   * a field of that alone, see fieldAlone, as the pilot tells the traffic
   * there; else its FIS, see fisFrequencies, the first, else openaip,
   * openAIP's, see openaipFis, null for none:
   * { mhz, what, part, of }, what as the lines say it, part as the MFD's
   * line does, of, of a FIS, where it came from, as its line says it,
   * e.g. "of the sim's airport data"; null without.
   * @param {any} airport
   * @param {boolean} vfr
   * @param {{ mhz: number } | null} [openaip]
   * @returns {{ mhz: number, what: string, part: string, of?: string } | null}
   */
  function arrivalCall(airport, vfr, openaip) {
    const station = fieldStation(airport);
    if (station && vfr && fieldAlone(airport)) {
      return station;
    }
    const approach = airportFrequency(airport, FREQUENCY.Approach);
    if (approach > 0) {
      return { mhz: approach, what: "Approach", part: "APP" };
    }
    const tower = airportFrequency(airport, FREQUENCY.Tower);
    if (tower > 0) {
      return { mhz: tower, what: "Tower", part: "TWR" };
    }
    if (station) {
      return station;
    }
    const own = fisFrequencies(airport)[0];
    if (own) {
      return {
        mhz: own.mhz,
        what: "FIS",
        part: "FIS",
        of: "of the sim's airport data",
      };
    }
    return openaip
      ? { mhz: openaip.mhz, what: "FIS", part: "FIS", of: OPENAIP_PART }
      : null;
  }

  /**
   * The ATIS of airport for arrivals, for COM2's standby, of
   * airportFrequencies: one the sim names an arrival's, else one of
   * neither, else a departure's, each the first, see atisKind, one of
   * both, e.g. "ARR/DEP ATIS", an arrival's: { mhz, what, part }, what
   * as the lines say it, e.g. "arrival ATIS"; without one its AWOS or
   * ASOS, see weatherStation, null without.
   */
  function arrivalAtis(airport) {
    const all = airportFrequencies(airport, FREQUENCY.ATIS).map((f) => {
      const kind = atisKind(f.name, "arrival");
      return { mhz: f.mhz, kind, what: kind ? kind + " ATIS" : "ATIS" };
    });
    for (const kind of ["arrival", "", "departure"]) {
      const f = all.find((x) => x.kind === kind);
      if (f) {
        return { mhz: f.mhz, what: f.what, part: "ATIS" };
      }
    }
    return weatherStation(airport);
  }

  /**
   * The destination's QNH of metar, the sim's METAR there, see
   * FacilityLoader.getMetar, as qnhSteps tells the departure's: rounded
   * down, in inHg to 0.01, e.g. "29.93", or in whole hPa, e.g. "1012", by
   * its altimeter setting in that unit, else in the other; "" without
   * either, or without metar.
   * @param {{ altimeterQ?: number, altimeterA?: number } | null | undefined} metar
   * @param {boolean} inHg
   */
  function metarQnh(metar, inHg) {
    const q = Number(metar && metar.altimeterQ) || 0;
    const a = Number(metar && metar.altimeterA) || 0;
    const value = inHg ? a || q / HPA_PER_INHG : q || a * HPA_PER_INHG;
    if (!(value > 0)) {
      return "";
    }
    return qnhDown(value, inHg);
  }

  /**
   * The MFD's line of the arrival presets at the airport named name, of
   * steps, read back, see readStep, tuned, the frequencies the COM
   * radios held already, see arrivalSteps, and qnh, the destination's,
   * see metarQnh: e.g. "Arrival EDDP: STBY APP 120.855, ATIS 126.405,
   * QNH 1012", "Arrival EDDP: STBY ATIS 126.405, TUNED APP 120.855", or
   * "Arrival EDDP: STBY APP 120.855; not taken: COM2 STBY"; at most
   * SETUP_SUMMARY_MAX characters, without the frequencies tuned already,
   * then without any, where it would be longer, cut as a last resort.
   * @param {string} name
   * @param {SetupStep[]} steps
   * @param {ArrivalTuned[]} tuned
   * @param {string} qnh
   */
  function arrivalSummary(name, steps, tuned, qnh) {
    const set = steps.filter((s) => s.result === "set");
    // As the set-up counts them: one changed meanwhile isn't "not".
    const failed = steps.filter((s) => s.result === "not").map((s) => s.label);
    /**
     * @param {boolean} full with the frequencies set
     * @param {boolean} fullTuned with those tuned already
     */
    const text = (full, fullTuned) => {
      const parts = set.map((s) =>
        full ? s.part + " " + s.text(s.want) : s.part,
      );
      const held = tuned.map((t) =>
        fullTuned ? t.part + " " + comText(t.mhz) : t.part,
      );
      const all = (parts.length > 0 ? ["STBY " + parts.join(", ")] : [])
        .concat(held.length > 0 ? ["TUNED " + held.join(", ")] : [])
        .concat(qnh ? ["QNH " + qnh] : []);
      return (
        ARRIVAL_HEAD +
        name +
        (all.length > 0 ? ": " + all.join(", ") : "") +
        (failed.length > 0 ? "; not taken: " + failed.join(", ") : "")
      );
    };
    // Those tuned already lose theirs first: the pilot has them.
    for (const [full, fullTuned] of [
      [true, true],
      [true, false],
      [false, false],
    ]) {
      const line = text(full, fullTuned);
      if (line.length <= SETUP_SUMMARY_MAX) {
        return line;
      }
    }
    return text(false, false).slice(0, SETUP_SUMMARY_MAX - 1) + "…";
  }

  /**
   * lines, of what a cockpit set-up does or did, with line, of the
   * arrival presets, see CockpitSetup.arrive, last, in place of one
   * before: without empty lines. With max, as one text, see
   * setupDoneText, at most max characters, the lines before it left out
   * from the last but the first, the summary.
   * @param {string[]} lines
   * @param {string} line
   * @param {number} [max]
   */
  function withArrival(lines, line, max) {
    const out = lines.filter((l) => l !== "" && !l.startsWith(ARRIVAL_HEAD));
    const size = () => out.join("\n").length + 1 + line.length;
    while (max && out.length > 1 && size() > max) {
      out.pop();
    }
    return out.concat([line]);
  }
  // ---- end shared: arrival ----

  /**
   * The legs as the page lists them, with the time and fuel each takes in
   * still air at the profile's true airspeed, kt, null without, and the
   * totals: { from, fromName, fromPos, fromInfo, legs, nm, sec, fuel },
   * the totals' null unless every leg has one. Each point is named by its
   * facility, with what facilityInfo shows of it in fromInfo or toInfo,
   * else by its ident in idents, as the G1000 names its user waypoint,
   * with its position in fromPos or toPos, else by its position alone:
   * see facilitiesOf. idents are those of the route's first answer, kept
   * for its ID as the G1000 keeps its own, also when names come later.
   * fromName and toName are openAIP's, GeoNames' or SkyDemon's name of
   * the point in full, as the route has them now, else that of the sim's
   * VOR or NDB it is, see fullName; "" without.
   * @param {ServerRoute} route
   * @param {any[]} facs
   * @param {(string | null)[] | null} [idents]
   */
  function legsOf(route, facs, idents) {
    const user = (i) => (!facs[i] && idents && idents[i]) || null;
    const name = (i) =>
      facs[i] ? ident(facs[i]) : user(i) || position(route.points[i]);
    const pos = (i) => (user(i) ? position(route.points[i]) : "");
    const info = (i) => (facs[i] ? facilityInfo(facs[i]) : "");
    const full = (i) => fullName(route.points[i], facs[i]);
    const legs = [];
    let nm = 0;
    /** @type {number | null} */
    let sec = 0;
    /** @type {number | null} */
    let fuel = 0;
    for (let i = 1; i < route.points.length; i++) {
      const from = route.points[i - 1];
      const to = route.points[i];
      const line = rhumbLine(from, to);
      nm += line.nm;
      const levelFt = to.levelFt || 0;
      const cruise = cruiseAt(route.performance, levelFt);
      const tas = trueAirspeed(route.performance, cruise, levelFt);
      const legSec = tas > 0 ? (line.nm / tas) * 3600 : null;
      const legFuel =
        legSec !== null && cruise.burn > 0
          ? (cruise.burn * legSec) / 3600
          : null;
      sec = sec !== null && legSec !== null ? sec + legSec : null;
      fuel = fuel !== null && legFuel !== null ? fuel + legFuel : null;
      legs.push({
        to: name(i),
        toName: full(i),
        toPos: pos(i),
        toInfo: info(i),
        levelFt,
        flightLevel: !!to.flightLevel,
        track: magnetic(line.track, from.lat, from.lon),
        nm: line.nm,
        kt: tas,
        sec: legSec,
        fuel: legFuel,
      });
    }
    return {
      from: name(0),
      fromName: full(0),
      fromPos: pos(0),
      fromInfo: info(0),
      legs,
      nm,
      sec: legs.length > 0 ? sec : null,
      fuel: legs.length > 0 ? fuel : null,
    };
  }

  /**
   * A route's point p in full, fac the sim's facility of it, if any: the
   * name SkyDemonConnect gave it, of openAIP, GeoNames or SkyDemon's user
   * waypoints, else that of the sim's VOR or NDB it is, see navaidName,
   * else the sim's ident it is named by, if any; "" without. Of a radio
   * aid at the sim's VOR or NDB, the station's, see navaidFullName, as the
   * cockpit set-up's lines name it: not openAIP's of another station.
   * @param {ServerPoint} p
   */
  function fullName(p, fac) {
    const name = String(p.name || "");
    const sim = p.nameFrom === "sim" ? name : "";
    if (String(p.type || "").toLowerCase() === "radioaid" && navaidOf(fac)) {
      return navaidFullName(p, fac) || sim;
    }
    return (p.nameFrom !== "sim" && name) || navaidName(fac) || name;
  }

  // ---- shared: loads ----
  // How SkyDemon's fuel and payload go into the aircraft: the EFB app's
  // Load puts them there, and so does the cockpit set-up at the route's
  // start, the route plugin's or the EFB app's, see CockpitSetup.

  /** The sim's simvar of a string, "" without one. */
  function simString(name) {
    const v = SimVar.GetSimVarValue(name, "string");
    return typeof v === "string" ? v : "";
  }

  /**
   * The aircraft's fuel tanks with their capacity in gallons, of the fuel
   * system it uses, in groups filled one after the other:
   * [[{ simvar, capacity }]].
   */
  function simTanks() {
    if (SimVar.GetSimVarValue("NEW FUEL SYSTEM", "bool")) {
      const all = [];
      for (let i = 1; i <= MAX_FUELSYSTEM_TANKS; i++) {
        const capacity = SimVar.GetSimVarValue(
          "FUELSYSTEM TANK CAPACITY:" + i,
          "gallons",
        );
        if (capacity > 0) {
          all.push({ simvar: "FUELSYSTEM TANK QUANTITY:" + i, capacity });
        }
      }
      return [all];
    }
    return LEGACY_TANKS.map((group) => {
      const out = [];
      for (const tank of group) {
        const capacity = SimVar.GetSimVarValue(
          "FUEL TANK " + tank + " CAPACITY",
          "gallons",
        );
        if (capacity > 0) {
          out.push({ simvar: "FUEL TANK " + tank + " QUANTITY", capacity });
        }
      }
      return out;
    });
  }

  /**
   * Fuel into groups of tanks, each group full before the next, within a
   * group by the tanks' capacity: [{ simvar, gallons }], every tank.
   */
  function fillTanks(groups, gallons) {
    const out = [];
    let left = gallons;
    for (const group of groups) {
      const capacity = group.reduce((s, t) => s + t.capacity, 0);
      const into = Math.min(left, capacity);
      left -= into;
      for (const t of group) {
        out.push({
          simvar: t.simvar,
          gallons: capacity > 0 ? (into * t.capacity) / capacity : 0,
        });
      }
    }
    return out;
  }

  /** A payload station's name as the sim shows it, from its config's. */
  function stationName(raw) {
    if (
      raw.startsWith("TT:") &&
      typeof Utils !== "undefined" &&
      typeof Utils.Translate === "function"
    ) {
      const t = Utils.Translate(raw);
      if (t && t !== raw) {
        return t;
      }
    }
    const words = raw
      .replace(/^TT:MENU\.PAYLOAD\./i, "")
      .replace(/[._]+/g, " ")
      .trim()
      .toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  /**
   * A tank's name of the simvar of its quantity, as simTanks has it:
   * "Left main tank" of the legacy fuel system's FUEL TANK LEFT MAIN
   * QUANTITY, "Tank 3" of the modular one's FUELSYSTEM TANK QUANTITY:3,
   * which says nothing of its kind.
   */
  function tankName(simvar) {
    const n = /:(\d+)$/.exec(simvar);
    if (n) {
      return "Tank " + n[1];
    }
    const words = simvar
      .replace(/^FUEL TANK /, "")
      .replace(/ QUANTITY$/, "")
      .toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1) + " tank";
  }

  /**
   * A loading point's name of name, as aircraft.PointNames makes it: what
   * INVISIBLE_SPANS has, and a lone surrogate, which SkyDemonConnect gets
   * as U+FFFD, as a space, the spaces single, none at either end, at most
   * MAX_POINT_NAME characters.
   */
  function loadingPointName(name) {
    const chars = Array.from(name, (c) => {
      const code = c.codePointAt(0);
      const lone = c.length === 1 && code >= 0xd800 && code <= 0xdfff;
      return lone || INVISIBLE_SPANS.some((s) => code >= s[0] && code <= s[1])
        ? " "
        : c;
    });
    return cutName(chars.join("").replace(/\s+/g, " ").trim(), MAX_POINT_NAME);
  }

  /** name of at most n characters, without a space at its end. */
  function cutName(name, n) {
    const chars = Array.from(name);
    return chars.length > n ? chars.slice(0, n).join("").trim() : name;
  }

  /**
   * The names of the loading points of tanks and stations, by their
   * names, as aircraft.PointNames makes them, as SkyDemonConnect names a
   * SkyDemon aircraft's of the sim's: { tanks, stations }, each as
   * loadingPointName makes it, "Tank 1" or "Station 2" for one without, by its
   * number, each once, the tanks first: one named as one before gets " 2",
   * " 3" and so on, its name cut to fit MAX_POINT_NAME with it.
   */
  function loadingPointNames(tanks, stations) {
    const taken = new Set();
    const named = (raw, kind, i) => {
      const n = loadingPointName(raw) || kind + " " + (i + 1);
      let out = n;
      for (let k = 2; taken.has(out); k++) {
        const suffix = " " + k;
        out = cutName(n, MAX_POINT_NAME - suffix.length) + suffix;
      }
      taken.add(out);
      return out;
    };
    return {
      tanks: tanks.map((t, i) => named(t, "Tank", i)),
      stations: stations.map((s, i) => named(s, "Station", i)),
    };
  }

  // The first row of seats, e.g. "Row 1" or "1st row", in a name as
  // kindOf and rowOf have it.
  const FIRST_ROW = /\b(row ?1|1st row|first row)\b/;

  /**
   * A station's or a load's name as kindOf and the others have it: in
   * lower case, its punctuation as spaces, one between words and one at
   * either end, so that words are told apart, e.g. "aft" not in
   * "aircraft", "pilot" not in "autopilot"; a number apart from the word
   * before, e.g. "seat 1" of "Seat1".
   */
  function seatWords(name) {
    return (
      " " +
      name
        .toLowerCase()
        .replace(/([a-z])(\d)/g, "$1 $2")
        .replace(/[._\-:&+/,()]+/g, " ")
        .replace(/\s+/g, " ")
        .trim() +
      " "
    );
  }

  /**
   * What kind of seat or hold a name is: pilot, front, rear-left,
   * rear-right, rear, passenger, baggage, or null. The first row, e.g.
   * "Row 1", is the front one, its left seat the pilot's, as in most
   * aircraft, unless behind: the names it is among, of the aircraft's
   * stations or SkyDemon's loads, have the pilot or the front seats
   * apart, as SkyDemon's DA40 has "Pilot", "Front Passenger" and "Row 1
   * Left", the row behind them; see frontApart. A pilot is the pilot's
   * also on the right, e.g. "Pilot (Right Front)", as in helicopters,
   * whose pilot sits right: the station is told by its name, and left or
   * right only matters for rows. A hook, sling or hoist is no hold.
   */
  function kindOf(name, behind) {
    const n = seatWords(name);
    if (TANK_NAME.test(n) || /\b(hook|sling|hoist)\b/.test(n)) {
      return null;
    }
    if (
      /\b(bags?|baggage|luggage|cargo|freight|hold|storage|nose cone)\b/.test(n)
    ) {
      return "baggage";
    }
    if (/\b(co ?pilot|first officer)\b/.test(n)) {
      return "front";
    }
    if (/\b(pilots?|captain)\b/.test(n)) {
      return "pilot";
    }
    if (/\bfront\b/.test(n)) {
      return "front";
    }
    const left = /\b(left|l)\b/.test(n);
    const right = /\b(right|r)\b/.test(n);
    if (!behind && FIRST_ROW.test(n)) {
      return left ? "pilot" : "front";
    }
    if (/\b(rear|rows?|back|aft|middle|bench)\b/.test(n)) {
      return left ? "rear-left" : right ? "rear-right" : "rear";
    }
    if (/\b(pass\w*|pax|seats?|jump ?seats?|occupants?)\b/.test(n)) {
      return "passenger";
    }
    return null;
  }

  /**
   * Whether names, of the aircraft's stations or SkyDemon's loads, have a
   * pilot's or a front seat's apart from the rows: see kindOf.
   */
  function frontApart(names) {
    return names.some((n) => {
      const kind = kindOf(n, true);
      return kind === "pilot" || kind === "front";
    });
  }

  /**
   * The row of seats a payload is for, as SkyDemon may plan a row as one:
   * "front" for the pilot and the seat beside, "rear" for the seats behind,
   * else null. A seat of its own isn't one, e.g. "Pilot" or "Row 1 Left";
   * two of them are, e.g. "Pilot & Instructor", "Pilots" or "Seats 1 & 2",
   * the first two the front ones. The first row is the front one unless
   * behind: see kindOf.
   */
  function rowOf(name, behind) {
    const n = seatWords(name);
    if (
      TANK_NAME.test(n) ||
      /\b(bags?|baggage|luggage|cargo|freight)\b/.test(n) ||
      /\b(left|l|right|r)\b/.test(n)
    ) {
      return null;
    }
    const seats = seatNumbers(name);
    if (seats.length >= 2) {
      return Math.min.apply(null, seats) <= 2 ? "front" : "rear";
    }
    // The pilot with another: "Pilot & passenger", "Pilot and co-pilot".
    const others = n.replace(/\bpilot\b/, "");
    if (
      (others !== n &&
        /\b(pass\w*|pax|co ?pilot|front|instructor|student|occupants?)\b/.test(
          others,
        )) ||
      /\b(pilots|crew)\b/.test(n) ||
      /\bfront (seats?|row|bench|passengers|occupants)\b/.test(n) ||
      (!behind && FIRST_ROW.test(n))
    ) {
      return "front";
    }
    if (
      /\b(rear|back|aft|middle) (seats|row|bench|passengers|occupants)\b/.test(
        n,
      ) ||
      /\b(row ?\d+|\d+[a-z]{2} row|row)( (seats|passengers|occupants))? $/.test(
        n,
      ) ||
      /\bbench\b/.test(n)
    ) {
      return "rear";
    }
    return null;
  }

  /** The number of the row a name has, e.g. 2 of "Row 2", else null. */
  function rowNumber(name) {
    const n = seatWords(name);
    const m = /\brow ?(\d+)\b/.exec(n) || /\b(\d+)[a-z]{2} row\b/.exec(n);
    return m ? Number(m[1]) : null;
  }

  /**
   * The numbers of the seats a name has, e.g. [1, 2] of "Seats 1 & 2" or
   * [3] of "Seat 3", else [].
   */
  function seatNumbers(name) {
    const m = /\bseats? (\d+(?: (?:and )?\d+)*) /.exec(seatWords(name));
    return m ? m[1].split(/ (?:and )?/).map(Number) : [];
  }

  // The kinds of station each row is split over, one station of each
  // entry, the first kind found: the pilot and the seat beside, else any
  // passenger's, or the two seats of a first row; behind, left and right,
  // else two rear ones.
  const ROW_KINDS = {
    front: [
      ["pilot", "front"],
      ["front", "passenger"],
    ],
    rear: [["rear-left"], ["rear-right"], ["rear"], ["rear"]],
  };

  /**
   * The free stations of the row of a load named name, one of each of
   * ROW_KINDS, those of the row it numbers first, e.g. Row 2's for "Row
   * 2", or the seats it numbers, e.g. "Seat 1" and "Seat 2" for "Seats 1
   * & 2": [] if fewer than two, as a row on one station is no row.
   */
  function rowStations(sim, row, name) {
    const free = sim.filter((x) => x.from.length === 0);
    const seats = seatNumbers(name);
    const numbered = [];
    for (const n of seats) {
      const s = free.find((x) => x.seat === n && !numbered.includes(x));
      if (s) {
        numbered.push(s);
      }
    }
    if (seats.length >= 2 && numbered.length === seats.length) {
      return numbered;
    }
    const number = rowNumber(name);
    const out = [];
    for (const kinds of ROW_KINDS[row]) {
      for (const kind of kinds) {
        const fits = (x) => x.kind === kind && !out.includes(x);
        const s =
          (number !== null && free.find((x) => fits(x) && x.row === number)) ||
          free.find(fits);
        if (s) {
          out.push(s);
          break;
        }
      }
      // A front row whose pilot's seat is taken, e.g. by a load "Pilot",
      // is the seat beside only: never one behind, e.g. "Passenger 3".
      if (row === "front" && (out.length === 0 || out[0].kind !== "pilot")) {
        break;
      }
    }
    return out.length >= 2 ? out.slice(0, 2) : [];
  }

  // The seats of each row that a load of the row empties: see rowPartners.
  const ROW_SEATS = {
    front: ["pilot", "front"],
    rear: ["rear-left", "rear-right", "rear"],
  };

  /**
   * The free stations of the row that a load of it, see rowOf, went onto,
   * placed: the seats beside, which the aircraft may hold an occupant of
   * its own on by default, e.g. a C172's pilot of 170 lb, which a row
   * planned as one replaces. Of the same row number where placed has
   * one; without, only the front row's, as the rear may be many rows.
   */
  function rowPartners(sim, row, placed) {
    const numbers = placed.map((s) => s.row).filter((r) => r !== null);
    if (numbers.length === 0 && row !== "front") {
      return [];
    }
    return sim.filter(
      (s) =>
        s.from.length === 0 &&
        ROW_SEATS[row].includes(s.kind) &&
        (numbers.length === 0 || numbers.includes(s.row)),
    );
  }

  // Where each kind goes, best first: the pilot onto a first row's seat in
  // an aircraft without a pilot's station, else the first seat of any
  // passenger's, e.g. "Seat 1" or "Left Seat"; a passenger last onto the
  // pilot's, e.g. "Row 1 Left" where no pilot is planned.
  const KIND_FALLBACK = {
    pilot: ["pilot", "front", "passenger"],
    front: ["front", "passenger", "pilot"],
    "rear-left": ["rear-left", "rear", "passenger"],
    "rear-right": ["rear-right", "rear", "passenger"],
    rear: ["rear", "rear-left", "rear-right", "passenger"],
    passenger: [
      "passenger",
      "front",
      "rear",
      "rear-left",
      "rear-right",
      "pilot",
    ],
    baggage: ["baggage"],
  };

  /**
   * A fuel amount of route's aircraft profile, in its fuel unit, as
   * gallons, a volume, as the aircraft check compares the fuel capacity,
   * see fuelCapacityText, and fullTanks the tanks: kg by SkyDemon's
   * density of its fuel, the profile's fuelKgPerL, as the sim's fuel
   * weight may be another fuel's, e.g. Jet A's for a diesel; without
   * one, by lbsPerGallon, see gallonsOf.
   * @param {number} amount
   * @param {ServerRoute} route
   * @param {number} lbsPerGallon
   */
  function profileGallons(amount, route, lbsPerGallon) {
    const density = route.profile ? Number(route.profile.fuelKgPerL) : NaN;
    if (route.fuelUnit === "kg" && density > 0) {
      return amount / density / LITRES_PER_GALLON;
    }
    return gallonsOf(amount, route.fuelUnit, lbsPerGallon);
  }

  /**
   * A fuel amount in unit, a route's fuel unit, "L" or "kg", as gallons,
   * the kg by lbsPerGallon, the aircraft's fuel weight, else Jet A's.
   */
  function gallonsOf(amount, unit, lbsPerGallon) {
    if (unit === "kg") {
      return (
        (amount * POUNDS_PER_KG) /
        (lbsPerGallon > 0 ? lbsPerGallon : DEFAULT_LBS_PER_GALLON)
      );
    }
    return amount / LITRES_PER_GALLON;
  }

  /**
   * Gallons as an amount in unit, a route's fuel unit or the unit it shows
   * fuel in, see shownUnit, the kg and lb by lbsPerGallon, as gallonsOf:
   * the reverse of gallonsOf.
   */
  function fuelIn(gallons, unit, lbsPerGallon) {
    const perGallon = lbsPerGallon > 0 ? lbsPerGallon : DEFAULT_LBS_PER_GALLON;
    switch (unit) {
      case "kg":
        return (gallons * perGallon) / POUNDS_PER_KG;
      case "lb":
        return gallons * perGallon;
      case "USG":
        return gallons;
      case "IG":
        return (gallons * LITRES_PER_GALLON) / LITRES_PER_IMPERIAL_GALLON;
      default:
        return gallons * LITRES_PER_GALLON;
    }
  }

  // What one of a route's fuel unit, of its amounts, is in each unit fuel
  // may be shown in, by the route's fuelShown: by volume or by mass, as
  // the unit, never across.
  const SHOWN_PER_UNIT = {
    L: { L: 1, USG: 1 / LITRES_PER_GALLON, IG: 1 / LITRES_PER_IMPERIAL_GALLON },
    kg: { kg: 1, lb: POUNDS_PER_KG },
  };

  /**
   * The unit a route shows its fuel in, SkyDemon's of its aircraft: "L",
   * "USG" or "IG" of fuel in litres, "kg" or "lb" of fuel in kg; its fuel
   * unit for any other, e.g. from an older SkyDemonConnect, which sends
   * none.
   * @param {ServerRoute} route
   */
  function shownUnit(route) {
    const unit = route.fuelUnit === "kg" ? "kg" : "L";
    const shown = String(route.fuelShown || "");
    return Object.prototype.hasOwnProperty.call(SHOWN_PER_UNIT[unit], shown)
      ? shown
      : unit;
  }

  /**
   * An amount of a route's fuel, in its fuel unit, in the unit it shows
   * fuel in, see shownUnit.
   * @param {ServerRoute} route
   */
  function shownAmount(amount, route) {
    const unit = route.fuelUnit === "kg" ? "kg" : "L";
    return amount * SHOWN_PER_UNIT[unit][shownUnit(route)];
  }

  /**
   * A fuel unit, a route's or one it shows fuel in, as the page shows it:
   * gal for US gallons, imp gal for imperial ones, kg, lb, else L.
   */
  function fuelUnitText(unit) {
    switch (unit) {
      case "kg":
      case "lb":
        return unit;
      case "USG":
        return "gal";
      case "IG":
        return "imp gal";
      default:
        return "L";
    }
  }

  /**
   * v to a tenth, with the thousands apart, see thousands, as every
   * amount of fuel shown: 1,250.0. Anything but a number is NaN, never
   * HTML.
   */
  function tenthText(v) {
    return Number(v)
      .toFixed(1)
      .replace(/^(-?)(\d+)/, (m, sign, whole) => sign + thousands(whole));
  }

  /**
   * An amount of fuel, as text, in unit, see fuelUnitText, with the notes
   * given in parentheses after it: 120.5 L (31.8 gal).
   */
  function withFuelUnit(text, unit, notes) {
    return (
      text +
      " " +
      fuelUnitText(unit) +
      (notes.length > 0 ? " (" + notes.join(", ") + ")" : "")
    );
  }

  /**
   * Gallons as the note after fuel shown in unit: none where it is shown
   * in gallons, US gal after imperial ones, else gal, as the sim has
   * them: 31.8 gal. per is "/h" of a burn, else "".
   */
  function gallonsNote(gallons, unit, per) {
    if (unit === "USG") {
      return [];
    }
    return [tenthText(gallons) + (unit === "IG" ? " US gal" : " gal") + per];
  }

  /**
   * Gallons as text in unit, see fuelIn, to a tenth, e.g. 120.5 L, with
   * the gallons after it with withGallons, see gallonsNote: 120.5 L (31.8
   * gal).
   */
  function fuelText(gallons, unit, lbsPerGallon, withGallons) {
    return withFuelUnit(
      tenthText(fuelIn(gallons, unit, lbsPerGallon)),
      unit,
      withGallons ? gallonsNote(gallons, unit, "") : [],
    );
  }

  /**
   * The fuel a route plans, all tanks together, in its unit: null without.
   * @param {ServerRoute} route
   */
  function plannedFuel(route) {
    const fuel = (route.loads || []).filter((l) => l.fuel);
    return fuel.length > 0
      ? fuel.reduce((sum, l) => sum + Number(l.amount), 0)
      : null;
  }

  /**
   * How SkyDemon's fuel and payload go into the aircraft:
   * - fuel: { gallons, volume, capacity, skyDemon, unusable,
   *   unusableShown, kgPerL, tanks: [{ simvar, gallons }], byName,
   *   unmatched, unnamed, assumed, unit, shown, lbsPerGallon }, null
   *   without fuel planned or tanks, volume the gallons planned as a
   *   volume, skyDemon and unusable those of its profile's capacity and
   *   unusable fuel, 0 without, see profileGallons, unusableShown the
   *   profile's unusable fuel in the unit shown, see shownAmount, kgPerL
   *   its fuel's density, 0 without, byName, unmatched and unnamed as
   *   fuelByName has them, assumed as assumedLitres, unit the route's,
   *   shown the unit it shows fuel in, see shownUnit, and lbsPerGallon
   *   the aircraft's;
   * - noTanks: whether fuel is planned but the aircraft has no tanks;
   * - stations: [{ index, name, kg, from: [load names] }];
   * - unplaced: payloads with no station of their kind;
   * - others: [{ index, name, kg }], the stations none of the plan goes
   *   onto with a payload of the aircraft's own, e.g. a copilot of 170 lb
   *   by default, kept as it is.
   * @param {ServerRoute} route
   */
  function loadPlan(route) {
    const payloads = (route.loads || []).filter((l) => !l.fuel);
    return Object.assign(fuelPlan(route), stationPlan(payloads));
  }

  /**
   * What a name says of the tanks it is, see TANK_KINDS: { kinds, side },
   * e.g. ["main"] of "Main Tanks" or "Left main tank", side "left" or
   * "right" of a name of one side only, e.g. "Left Main" or "L Tank",
   * else null.
   */
  function tankKinds(name) {
    const n = seatWords(name);
    const left = /\b(left|l|lh)\b/.test(n);
    const right = /\b(right|r|rh)\b/.test(n);
    return {
      kinds: Object.keys(TANK_KINDS).filter((k) => TANK_KINDS[k].test(n)),
      side: left === right ? null : left ? "left" : "right",
    };
  }

  /**
   * The tanks, of fuelByName's, a fuel load of name goes into: those of
   * its kinds, of its side where they have one, e.g. LEFT MAIN of "Left
   * Main" but CENTER of "Left Center"; of a name of a side only, e.g.
   * "Left Tank", that side's; else none.
   */
  function tanksOf(name, tanks) {
    const want = tankKinds(name);
    if (want.kinds.length === 0) {
      return want.side === null
        ? []
        : tanks.filter((t) => t.side === want.side);
    }
    return tanks.filter(
      (t) =>
        t.kinds.some((k) => want.kinds.includes(k)) &&
        (want.side === null || t.side === null || t.side === want.side),
    );
  }

  /**
   * SkyDemon's fuel loads, [{ name, amount, gallons }], the amount in the
   * route's unit, into the tanks of their names, groups simTanks', where
   * it plans more than one, as for an aircraft with mains and tips,
   * rather than all together into the groups in turn: { tanks: [{ simvar,
   * gallons }], every tank as fillTanks has them, byName: [{ name,
   * amount, gallons, tanks: [simvar], over, spilled }] }, over the
   * gallons more than its tanks hold, none below TINY_GAL, spilled the
   * part of it that went into the others, as fillTanks fills them, once
   * every load is in its own; the rest no tank holds. A route of an
   * aircraft made of the sim's, see loadingPointNames, whose every load
   * names a tank and every tank has one, goes tank by tank; any other by
   * the kinds and sides of the names, see tanksOf. Each load fills its
   * tanks as fillTanks does, group by group, e.g. a "Left Tank" the left
   * main before the left tip, within a group by what they still hold,
   * i.e. by their capacity unless another load shares one, the loads of
   * fewer tanks first. Where a load with fuel has no tanks, e.g.
   * "Auxiliary" in an aircraft without, none goes by name, so that no
   * fuel is lost: { unmatched: [names], unnamed }, each name once,
   * unnamed whether no tank has a kind, as the modular fuel system's
   * have none.
   */
  function fuelByName(loads, groups) {
    const all = [];
    const byGroup = groups.map((group) =>
      group.map((t) => {
        const tank = Object.assign(tankKinds(tankName(t.simvar)), {
          simvar: t.simvar,
          capacity: t.capacity,
          gallons: 0,
        });
        all.push(tank);
        return tank;
      }),
    );
    // gallons into tanks, of all, as fillTanks fills their groups, each
    // tank's capacity the room it still has: what went in.
    const fill = (tanks, gallons) => {
      const subsets = byGroup.map((g) => g.filter((t) => tanks.includes(t)));
      const into = fillTanks(
        subsets.map((g) =>
          g.map((t) => ({
            simvar: t.simvar,
            capacity: Math.max(0, t.capacity - t.gallons),
          })),
        ),
        gallons,
      );
      let placed = 0;
      subsets
        .reduce((flat, g) => flat.concat(g), [])
        .forEach((t, i) => {
          t.gallons += into[i].gallons;
          placed += into[i].gallons;
        });
      return placed;
    };
    const points = loadingPointNames(
      all.map((t) => tankName(t.simvar)),
      [],
    ).tanks;
    const names = new Set(loads.map((l) => l.name));
    const own =
      loads.every((l) => points.includes(l.name)) &&
      points.every((p) => names.has(p));
    const placed = loads.map((l) => ({
      name: l.name,
      amount: l.amount,
      gallons: l.gallons,
      tanks: own
        ? all.filter((t, i) => points[i] === l.name)
        : tanksOf(l.name, all),
      over: 0,
      spilled: 0,
    }));
    const unmatched = placed
      .filter((p) => p.gallons > 0 && p.tanks.length === 0)
      .map((p) => p.name);
    if (unmatched.length > 0) {
      return {
        unmatched: Array.from(new Set(unmatched)),
        unnamed: all.every((t) => t.kinds.length === 0),
      };
    }
    // The loads of fewer tanks first, e.g. "Left Main" before "Mains",
    // else in SkyDemon's order, so that the profile's order doesn't
    // matter. No stable sort in the sim's ES2017.
    const order = placed
      .map((p, i) => ({ p, i }))
      .sort((a, b) => a.p.tanks.length - b.p.tanks.length || a.i - b.i)
      .map((x) => x.p);
    for (const p of order) {
      const over = p.gallons - fill(p.tanks, p.gallons);
      p.over = over >= TINY_GAL ? over : 0;
    }
    for (const p of order) {
      p.spilled = fill(all, p.over);
    }
    return {
      tanks: all.map((t) => ({ simvar: t.simvar, gallons: t.gallons })),
      byName: placed.map((p) => ({
        name: p.name,
        amount: p.amount,
        gallons: p.gallons,
        tanks: p.tanks.map((t) => t.simvar),
        over: p.over,
        spilled: p.spilled,
      })),
    };
  }

  /**
   * The fuel and noTanks of a route's loadPlan.
   * @param {ServerRoute} route
   */
  function fuelPlan(route) {
    const amount = plannedFuel(route);
    if (amount === null) {
      return { fuel: null, noTanks: false };
    }
    const lbsPerGallon = SimVar.GetSimVarValue(
      "FUEL WEIGHT PER GALLON",
      "pounds",
    );
    const gallons = gallonsOf(amount, route.fuelUnit, lbsPerGallon);
    const groups = simTanks();
    // No flat(): the sim's engine is ES2017.
    const capacity = groups.reduce(
      (sum, group) => group.reduce((s, t) => s + t.capacity, sum),
      0,
    );
    if (!(capacity > 0)) {
      return { fuel: null, noTanks: true };
    }
    // Each load in its own amount, as SkyDemon saves each tank's.
    // Some, as plannedFuel found fuel in them.
    const loads = (route.loads || [])
      .filter((l) => l.fuel)
      .map((l) => {
        const amount = Number(l.amount) || 0;
        return {
          name: l.name,
          amount,
          gallons: gallonsOf(amount, route.fuelUnit, lbsPerGallon),
        };
      });
    const named = loads.length > 1 ? fuelByName(loads, groups) : {};
    // The profile's, in its unit, and as gallons as the aircraft check has
    // them.
    const own = (name) => {
      const v = (route.profile && Number(route.profile[name])) || 0;
      return v > 0 ? v : 0;
    };
    const profile = (name) => profileGallons(own(name), route, lbsPerGallon);
    return {
      fuel: {
        gallons,
        volume: profileGallons(amount, route, lbsPerGallon),
        capacity,
        skyDemon: profile("fuelCapacity"),
        unusable: profile("fuelUnusable"),
        unusableShown: shownAmount(own("fuelUnusable"), route),
        kgPerL: own("fuelKgPerL"),
        tanks: named.tanks || fillTanks(groups, gallons),
        byName: named.byName || null,
        unmatched: named.unmatched || [],
        unnamed: !!named.unnamed,
        assumed: assumedLitres(route),
        unit: route.fuelUnit,
        shown: shownUnit(route),
        lbsPerGallon,
      },
      noTanks: false,
    };
  }

  /**
   * The stations, unplaced and others of a loadPlan of payloads, a
   * route's loads but its fuel.
   */
  function stationPlan(payloads) {
    const stations = simCount("PAYLOAD STATION COUNT", MAX_STATIONS);
    const sim = [];
    for (let i = 1; i <= stations; i++) {
      const raw = simString("PAYLOAD STATION NAME:" + i);
      sim.push({ index: i, raw, name: stationName(raw), kg: 0, from: [] });
    }
    const behind = frontApart(
      sim.map((s) => s.raw).concat(sim.map((s) => s.name)),
    );
    for (const s of sim) {
      s.kind = kindOf(s.raw, behind) || kindOf(s.name, behind);
      const row = rowNumber(s.raw);
      s.row = row !== null ? row : rowNumber(s.name);
      const seats = seatNumbers(s.raw).concat(seatNumbers(s.name));
      s.seat = seats.length > 0 ? seats[0] : null;
    }
    const loadsBehind = frontApart(payloads.map((l) => l.name));
    // Each station's name as a SkyDemon aircraft made of the sim's names
    // its loading point, see loadingPointNames, after the tanks'. Where every
    // load is named so and every station has a load of its name, the
    // aircraft was made of this one: each goes onto the station of its name
    // first, as kinds and rows may tell them otherwise, e.g. "Row 3" as the
    // rear row of "Row 2". An aircraft of SkyDemon's own whose loads only
    // happen to be named as some stations, e.g. "Rear seats" of two, goes
    // by kind and row as before.
    const tanks = [];
    for (const group of simTanks()) {
      for (const t of group) {
        tanks.push(tankName(t.simvar));
      }
    }
    const points = loadingPointNames(
      tanks,
      sim.map((s) => s.name),
    ).stations;
    sim.forEach((s, i) => {
      s.point = points[i];
    });
    const loadNames = new Set(payloads.map((l) => l.name));
    const ownNames =
      payloads.every((l) => sim.some((s) => s.point === l.name)) &&
      sim.every((s) => loadNames.has(s.point));

    const unplaced = [];
    // The rows planned as one, as { row, name, placed }: see rowPartners.
    const rows = [];
    for (const load of payloads) {
      // A number, also should the route have none.
      const amount = Number(load.amount) || 0;
      const own = ownNames
        ? sim.find((s) => s.from.length === 0 && s.point === load.name)
        : null;
      if (own) {
        own.kg += amount;
        own.from.push(load.name);
        continue;
      }
      // A row of seats, split evenly over the row's stations.
      const row = rowOf(load.name, loadsBehind);
      const seats = row ? rowStations(sim, row, load.name) : [];
      if (seats.length > 0) {
        for (const s of seats) {
          s.kg += amount / seats.length;
          s.from.push(load.name);
        }
        rows.push({ row, name: load.name, placed: seats });
        continue;
      }

      const kind = kindOf(load.name, loadsBehind);
      const order = kind ? KIND_FALLBACK[kind] : [];
      // A station of its own first, else one shared.
      /** @type {(typeof sim)[number] | null | undefined} */
      let station = null;
      for (const k of order) {
        station = sim.find((s) => s.kind === k && s.from.length === 0);
        if (station) {
          break;
        }
      }
      if (!station) {
        for (const k of order) {
          station = sim.find((s) => s.kind === k);
          if (station) {
            break;
          }
        }
      }
      // Else the free station of its very name, as a SkyDemon aircraft
      // made of the sim's has them, also one of no kind, e.g. "Station 3".
      if (!station) {
        station =
          sim.find((s) => s.from.length === 0 && s.point === load.name) || null;
      }
      if (!station) {
        if (amount > 0) {
          unplaced.push(load.name);
        }
        continue;
      }
      station.kg += amount;
      station.from.push(load.name);
      if (row) {
        rows.push({ row, name: load.name, placed: [station] });
      }
    }
    // Once all are placed, the seats beside a row's are emptied, of
    // nothing of the plan: see rowPartners.
    for (const r of rows) {
      for (const s of rowPartners(sim, r.row, r.placed)) {
        s.from.push(r.name);
      }
    }

    const others = [];
    for (const s of sim.filter((x) => x.from.length === 0)) {
      const lbs = SimVar.GetSimVarValue(
        "PAYLOAD STATION WEIGHT:" + s.index,
        "pounds",
      );
      if (lbs > PAYLOAD_TOLERANCE_LBS) {
        others.push({ index: s.index, name: s.name, kg: lbs / POUNDS_PER_KG });
      }
    }

    return {
      stations: sim
        .filter((s) => s.from.length > 0)
        .map((s) => ({ index: s.index, name: s.name, kg: s.kg, from: s.from })),
      unplaced,
      others,
    };
  }

  /**
   * Whether fuel, of a loadPlan, filled its tanks with what they don't
   * take of it, up to its unusable fuel, where the sim's tanks hold
   * SkyDemon's usable fuel to all of it, all as volumes, as the aircraft
   * check has them, see fuelCapacityText and profileGallons: the sim's
   * tanks may hold the usable fuel only, SkyDemon's all of it, e.g. the
   * C182T's 87 gal of SkyDemon's 92 gal, 5 gal unusable. Such full tanks
   * are as planned; those of a smaller aircraft than SkyDemon's aren't.
   * The tanks must also have spilled some of the sim's gallons: else the
   * volumes differ only by the two densities, e.g. kg of Jet by
   * SkyDemon's 0.80 kg/L and the sim's 6.7 lb/gal, of tanks filled in
   * part.
   */
  function fullTanks(fuel) {
    const placed = fuel.tanks.reduce((sum, t) => sum + t.gallons, 0);
    const left = fuel.volume - placed;
    return (
      capacityAgrees(fuel) &&
      fuel.gallons - placed > FUEL_TOLERANCE_GAL &&
      left > FUEL_TOLERANCE_GAL &&
      left <= fuel.unusable + FUEL_TOLERANCE_GAL
    );
  }

  /**
   * Whether the sim's tanks, of fuel of a loadPlan, hold SkyDemon's usable
   * fuel to all of it, as volumes, as the aircraft check has them, see
   * fuelCapacityText: false without SkyDemon's capacity.
   */
  function capacityAgrees(fuel) {
    return (
      fuel.skyDemon > 0 &&
      fuel.capacity >=
        (fuel.skyDemon - fuel.unusable) * (1 - CHECK_TOLERANCE) &&
      fuel.capacity <= fuel.skyDemon * (1 + CHECK_TOLERANCE)
    );
  }

  /**
   * Whether fuel, of a loadPlan, by mass, fills its tanks with some of the
   * sim's gallons left over, yet fits them as a volume, by SkyDemon's
   * density of its fuel, see profileGallons, as the aircraft check has
   * them: the sim's fuel is the lighter, e.g. Jet A's 6.7 lb/gal for
   * SkyDemon's diesel of 0.84 kg/L. Such full tanks hold all SkyDemon
   * plans, where they agree with its capacity, see capacityAgrees, and it
   * plans no more than that; fullTanks those that hold all but some of
   * its unusable fuel.
   */
  function fitsTanks(fuel) {
    const placed = fuel.tanks.reduce((sum, t) => sum + t.gallons, 0);
    return (
      capacityAgrees(fuel) &&
      fuel.gallons - placed > FUEL_TOLERANCE_GAL &&
      fuel.volume <= placed + FUEL_TOLERANCE_GAL &&
      fuel.volume <= fuel.skyDemon + FUEL_TOLERANCE_GAL
    );
  }

  /**
   * Whether the fuel is taken as litres for want of the aircraft, which the
   * route only refers to: it may be kg.
   * @param {ServerRoute} route
   */
  function assumedLitres(route) {
    return !!route.fuelUnitAssumed && route.fuelUnit !== "kg";
  }

  /**
   * Whether the set-up or a load again leaves out the planned fuel, see
   * loadsPlan. Only Load itself puts in fuel of an unknown unit.
   * @param {ServerRoute} route
   */
  function skipsFuel(route) {
    return assumedLitres(route) && plannedFuel(route) !== null;
  }

  // Said where the EFB app loaded, with Load or a load again of a route
  // saved again, as a set-up was to load.
  const LOAD_RUNS_WHY =
    "the app was loading them just then, so what it put in stays";
  // Why a set-up, or a load again, after a route plugin's set-up, which
  // left the app no record of the fuel and payload, loads none, see
  // CockpitSetup.loads.
  const NO_RECORD_WHY =
    "you may have changed them since the last set-up, so they stay";

  // Why a set-up, or a load again, loads none while the pilot has the fuel
  // and payload's own switch off, see CockpitSetup.loadsOn.
  const LOADS_OFF_WHY = "left to you, as their switch is off";

  // Said where the fuel unit is a guess.
  const ASSUMED_TEXT =
    "assumed litres: the aircraft is neither in the route nor in SkyDemon's Aircraft folder";

  /** The stations of a plan's others, as text: Copilot 77 kg, … */
  function othersText(others) {
    return others.map((s) => s.name + " " + thousands(s.kg) + " kg").join(", ");
  }

  /**
   * Puts plan, of loadPlan, into the aircraft: the fuel into its tanks,
   * the payload onto its stations. The sim's SetSimVarValue answers with
   * a promise, also when it refuses or takes long: each is logged, and
   * what the aircraft holds is read back all the same, see loadedParts,
   * as some may be set. Never fails.
   */
  async function putLoads(plan) {
    const sets = [];
    const set = (name, unit, value) => {
      sets.push(
        within(
          Promise.resolve().then(() =>
            SimVar.SetSimVarValue(name, unit, value),
          ),
          SET_MS,
        ).catch((e) => {
          console.error(
            "[SkyDemonConnect] " + name + " not set: " + errorText(e),
          );
        }),
      );
    };
    if (plan.fuel) {
      for (const t of plan.fuel.tanks) {
        set(t.simvar, "gallons", t.gallons);
      }
    }
    for (const s of plan.stations) {
      set("PAYLOAD STATION WEIGHT:" + s.index, "pounds", s.kg * POUNDS_PER_KG);
    }
    await Promise.all(sets);
  }

  /**
   * What putting plan into the aircraft did, read back from it:
   * { parts, ok, fuel }, parts what it holds now, as plain text, fuel
   * whether its tanks hold plan's fuel as set. Some aircraft keep their
   * own fuel or payload and take none.
   */
  function loadedParts(plan) {
    const out = [];
    let ok = true;
    let fuelTaken = false;

    if (plan.fuel) {
      let held = 0;
      let set = 0;
      for (const t of plan.fuel.tanks) {
        held += SimVar.GetSimVarValue(t.simvar, "gallons");
        set += t.gallons;
      }
      // In the unit the route shows fuel in, as planned.
      const fuel = (gallons) =>
        fuelText(gallons, plan.fuel.shown, plan.fuel.lbsPerGallon, true);
      fuelTaken = Math.abs(held - set) <= FUEL_TOLERANCE_GAL;
      if (!fuelTaken) {
        ok = false;
        out.push(
          "the aircraft holds " +
            fuel(held) +
            " of fuel, not the " +
            fuel(set) +
            " set: it may manage its fuel itself",
        );
      } else if (fullTanks(plan.fuel) || fitsTanks(plan.fuel)) {
        // SkyDemon's by its own figures, by mass with their volumes, by its
        // density, after them: the volumes add up, the kg of the two
        // densities may not.
        const shown = plan.fuel.shown;
        const skyDemons = (amount, gallons) =>
          withFuelUnit(
            tenthText(amount),
            shown,
            plan.fuel.unit === "kg" ? gallonsNote(gallons, shown, "") : [],
          );
        const planned = fuelIn(
          plan.fuel.gallons,
          shown,
          plan.fuel.lbsPerGallon,
        );
        const unusable = skyDemons(plan.fuel.unusableShown, plan.fuel.unusable);
        // All of SkyDemon's fuel where the tanks hold it as a volume;
        // else its less its unusable fuel where that is what they hold;
        // else, short of SkyDemon's full, more than they hold by no more
        // than it.
        let why;
        if (fitsTanks(plan.fuel)) {
          why =
            "SkyDemon's " +
            withFuelUnit(tenthText(planned), shown, []) +
            " is " +
            tenthText(plan.fuel.volume) +
            " gal by its " +
            plan.fuel.kgPerL.toFixed(2) +
            " kg/L";
        } else if (
          Math.abs(plan.fuel.volume - plan.fuel.unusable - set) <=
          FUEL_TOLERANCE_GAL
        ) {
          why =
            "SkyDemon's " +
            skyDemons(planned, plan.fuel.volume) +
            " less its " +
            unusable +
            " unusable";
        } else {
          why =
            "SkyDemon's " +
            skyDemons(planned, plan.fuel.volume) +
            ", more than they hold by no more than its " +
            unusable +
            " unusable";
        }
        out.push("fuel " + fuel(set) + ", full: " + why);
      } else if (plan.fuel.gallons > plan.fuel.capacity + FUEL_TOLERANCE_GAL) {
        ok = false;
        out.push(
          "fuel " +
            fuel(set) +
            ", all its tanks hold, not the " +
            fuel(plan.fuel.gallons) +
            " planned",
        );
      } else {
        out.push("fuel " + fuel(set));
      }
      if (plan.fuel.assumed) {
        out.push("fuel " + ASSUMED_TEXT);
      }
    } else if (plan.noTanks) {
      ok = false;
      out.push("fuel not loaded: no tanks found");
    }

    const missed = plan.stations.filter(
      (s) =>
        Math.abs(
          SimVar.GetSimVarValue("PAYLOAD STATION WEIGHT:" + s.index, "pounds") -
            s.kg * POUNDS_PER_KG,
        ) > PAYLOAD_TOLERANCE_LBS,
    );
    if (missed.length > 0 || plan.unplaced.length > 0) {
      ok = false;
    }
    if (plan.stations.length > 0) {
      const n = plan.stations.length;
      out.push(
        missed.length === 0
          ? "payload on " + n + (n === 1 ? " station" : " stations")
          : "payload not taken by " + missed.map((s) => s.name).join(", "),
      );
    }
    if (plan.unplaced.length > 0) {
      out.push("no seat for " + plan.unplaced.join(", "));
    }
    if (plan.others.length > 0) {
      out.push(
        "the aircraft's own payload kept, not in the plan: " +
          othersText(plan.others),
      );
    }
    return { parts: out, ok, fuel: fuelTaken };
  }
  // ---- end shared: loads ----

  // ---- Fuel and payload: the app's checks ------------------------------

  /**
   * The fuel a route plans for taxiing, in its unit: 0 without.
   * @param {ServerRoute} route
   */
  function taxiFuel(route) {
    return (route.performance && Number(route.performance.taxiFuel)) || 0;
  }

  /**
   * The unusable fuel of a route's aircraft, in its unit, which its fuel
   * planned holds: 0 without.
   * @param {ServerRoute} route
   */
  function unusableFuel(route) {
    return (route.profile && Number(route.profile.fuelUnusable)) || 0;
  }

  /**
   * How long the fuel planned, less the taxi fuel and the unusable fuel,
   * lasts at the cruise burn of the planned level, in seconds: null
   * without a burn or more fuel than those. As VATSIM's form has it, see
   * vatsim.go's endurance, which contract.test.js checks.
   * @param {ServerRoute} route
   */
  function enduranceOf(route) {
    const amount = plannedFuel(route);
    const cruise = cruiseAt(route.performance, plannedLevel(route));
    const left = Number(amount) - taxiFuel(route) - unusableFuel(route);
    if (amount === null || !cruise || !(cruise.burn > 0) || !(left > 0)) {
      return null;
    }
    return (left / cruise.burn) * 3600;
  }

  /**
   * Whether SkyDemon's mass or fuel capacity a and the sim's b differ by
   * more than CHECK_TOLERANCE.
   */
  function differ(a, b) {
    return Math.abs(a - b) > CHECK_TOLERANCE * Math.max(a, b);
  }

  /** A mass in kg as text, whole, its thousands grouped: 1,157 kg. */
  function kgText(kg) {
    return thousands(kg) + " kg";
  }

  /**
   * Where SkyDemon's aircraft, the route's, and the sim's differ, as plain
   * text, [] where they agree: the empty weight, the maximum mass and the
   * envelope's highest, and the fuel capacity, each only where both say
   * one. The loading points and stations aren't, as the page's fuel and
   * payload show which go where; nor are lever arms: SkyDemon's and the
   * sim's datums differ.
   * @param {ServerRoute} route
   */
  function aircraftCheck(route) {
    const out = [];
    /** @type {Partial<ServerProfile>} */
    const p = route.profile || {};
    const kg = (name) => SimVar.GetSimVarValue(name, "pounds") / POUNDS_PER_KG;

    const empty = kg("EMPTY WEIGHT");
    const emptyKg = Number(p.emptyKg);
    if (emptyKg > 0 && empty > 0 && differ(emptyKg, empty)) {
      out.push(
        "SkyDemon's empty weight " +
          kgText(emptyKg) +
          ", the sim's " +
          kgText(empty),
      );
    }

    const max = kg("MAX GROSS WEIGHT");
    const maxKg = Number(p.maxKg);
    const envelopeKg = Number(p.envelopeMaxKg);
    const maxDiffers = maxKg > 0 && max > 0 && differ(maxKg, max);
    if (maxDiffers) {
      out.push(
        "SkyDemon's maximum mass " +
          kgText(maxKg) +
          ", the sim's " +
          kgText(max),
      );
    }
    // Unless the maximum mass said as much.
    if (
      envelopeKg > 0 &&
      max > 0 &&
      differ(envelopeKg, max) &&
      !(maxDiffers && !differ(envelopeKg, maxKg))
    ) {
      out.push(
        "SkyDemon's envelope up to " +
          kgText(envelopeKg) +
          ", the sim's maximum mass " +
          kgText(max),
      );
    }

    const fuel = fuelCapacityText(route, p);
    if (fuel) {
      out.push(fuel);
    }
    return out;
  }

  /**
   * Where SkyDemon's fuel capacity, of its profile p, and the sim's tanks
   * differ, as text, else "". They are compared as volumes: fuel by mass by
   * SkyDemon's density of its fuel, both sides, as the sim's fuel weight
   * may be another fuel's, e.g. Jet A's for a diesel. The sim's capacity
   * may count the unusable fuel or not: it agrees anywhere from SkyDemon's
   * usable fuel to all its tanks hold. Fuel in assumed litres, see
   * assumedLitres, isn't compared: it may be kg.
   * @param {ServerRoute} route
   */
  function fuelCapacityText(route, p) {
    const capacity = Number(p.fuelCapacity);
    const byMass = fuelUnitText(route.fuelUnit) === "kg";
    const density = Number(p.fuelKgPerL);
    if (!(capacity > 0) || (byMass && !(density > 0)) || assumedLitres(route)) {
      return "";
    }
    const gallons = simTanks().reduce(
      (sum, group) => group.reduce((s, t) => s + t.capacity, sum),
      0,
    );
    if (!(gallons > 0)) {
      return "";
    }
    // In litres, and SkyDemon's in its unit, as fullTanks has them.
    const toLitres = profileGallons(1, route, NaN) * LITRES_PER_GALLON;
    const litres = gallons * LITRES_PER_GALLON;
    // No more than the capacity, as SkyDemonConnect sends it.
    const usable = capacity - (Number(p.fuelUnusable) || 0);
    if (
      litres >= usable * toLitres * (1 - CHECK_TOLERANCE) &&
      litres <= capacity * toLitres * (1 + CHECK_TOLERANCE)
    ) {
      return "";
    }
    // In the unit the route shows fuel in, the sim's with its gallons.
    const shown = shownUnit(route);
    const sims = gallonsNote(gallons, shown, "");
    return (
      "SkyDemon's fuel capacity " +
      withFuelUnit(
        shownAmountText(capacity, route),
        shown,
        usable < capacity ? [shownAmountText(usable, route) + " usable"] : [],
      ) +
      ", the sim's " +
      withFuelUnit(
        tenthText(shownAmount(litres / toLitres, route)),
        shown,
        sims,
      )
    );
  }

  /**
   * Where the fuel and payload the aircraft holds clearly differ from
   * plan's, route's as safeLoadPlan has it, as plain text, [] where they
   * agree: the fuel in plan's tanks against the fuel planned, up to what
   * they hold, of which up to the taxi fuel planned may be burnt by now,
   * and the payload on plan's stations against SkyDemon's, each told
   * apart as the aircraft check does, see differ. Fuel in assumed litres,
   * see assumedLitres, isn't compared: it may be kg.
   * @param {ServerRoute} route
   */
  function taxiCheck(route, plan) {
    const out = [];
    const fuel = plan.fuel;
    if (fuel && !fuel.assumed) {
      const held = fuel.tanks.reduce(
        (sum, t) => sum + Number(SimVar.GetSimVarValue(t.simvar, "gallons")),
        0,
      );
      const planned = Math.min(fuel.gallons, fuel.capacity);
      const low = Math.max(
        planned - gallonsOf(taxiFuel(route), fuel.unit, fuel.lbsPerGallon),
        0,
      );
      const text = (gallons) =>
        fuelText(gallons, fuel.shown, fuel.lbsPerGallon, false);
      if (
        !(held >= low && held <= planned) &&
        differ(low, held) &&
        differ(planned, held)
      ) {
        out.push(
          "the aircraft holds " +
            text(held) +
            " of fuel, SkyDemon plans " +
            text(planned),
        );
      }
    }
    if (plan.stations.length > 0) {
      let planned = 0;
      let held = 0;
      for (const s of plan.stations) {
        planned += s.kg;
        held +=
          Number(
            SimVar.GetSimVarValue(
              "PAYLOAD STATION WEIGHT:" + s.index,
              "pounds",
            ),
          ) / POUNDS_PER_KG;
      }
      if (differ(planned, held)) {
        out.push(
          "payload " + kgText(held) + ", SkyDemon plans " + kgText(planned),
        );
      }
    }
    return out;
  }

  /**
   * loadPlan, or nothing to load where the aircraft can't tell, as the page
   * shows it: with differences, where SkyDemon's aircraft and the sim's
   * differ, see aircraftCheck, [] where it can't tell. quiet: failures
   * aren't logged.
   * @param {ServerRoute} route
   * @param {boolean} [quiet]
   */
  function safeLoadPlan(route, quiet) {
    let plan;
    try {
      plan = loadPlan(route);
    } catch (e) {
      if (!quiet) {
        console.error("[SkyDemonConnect] fuel and payload: " + errorText(e));
      }
      plan = {
        fuel: null,
        noTanks: false,
        stations: [],
        unplaced: [],
        others: [],
      };
    }
    try {
      plan.differences = aircraftCheck(route);
    } catch (e) {
      if (!quiet) {
        console.error("[SkyDemonConnect] aircraft check: " + errorText(e));
      }
      plan.differences = [];
    }
    return plan;
  }

  // ---- shared: blocks ----
  // The block times of a flight, as the EFB app's pilot log shows them,
  // and the turnaround they tell, by which the cockpit set-up of the route
  // plugin and of the EFB app sets up anew for the next route, see
  // CockpitSetup.flown.

  /**
   * The block times of a flight, the sim's UTC in seconds of the day,
   * each null until then.
   * @typedef {{ engineStart: number | null, offBlocks: number | null, takeoff: number | null, landing: number | null, onBlocks: number | null, engineStop: number | null }} BlockTimes
   */

  /**
   * No block times yet: the sim's UTC in seconds of the day, null until
   * then.
   * @returns {BlockTimes}
   */
  function noTimes() {
    return {
      engineStart: null,
      offBlocks: null,
      takeoff: null,
      landing: null,
      onBlocks: null,
      engineStop: null,
    };
  }

  /**
   * Where the aircraft stands after a landing, see Blocks.ground: landing
   * counts the landing, see Blocks.landings; stayed, that it slowed on the
   * ground since to taxiing, below TAXI_KT, as a touch and go or a bounce
   * doesn't; turned, that it stood on blocks since, with every engine
   * stopped: a turnaround.
   * @typedef {{ landing: number, stayed: boolean, turned: boolean }} Landed
   */

  /**
   * Notes the block times of a flight as the aircraft changes, at each
   * look, see look: when its engines started, it left the blocks, took
   * off, landed, stood on blocks and stopped its engines; an engine start
   * after an engine stop or on blocks starts them anew, for the next
   * flight, as does a takeoff after a long stand on blocks with the
   * engines running, see TURNAROUND_S, and restarted is told so, held for
   * the latter. And, from each landing on until the aircraft flies again,
   * whether it has stood on blocks with every engine stopped since, a
   * turnaround, see ground, and where it took off, see takeoffs: not
   * started anew with the times, see forgetLegs. As the pilot sets the
   * sim's time of day, the times noted move with it, see followClock. The
   * EFB app's pilot log looks every second, see Tracker. A route plugin
   * looks as often, by a timer of its own, see its watchBlocks. read is
   * SimVar.GetSimVarValue, or one for tests.
   */
  class Blocks {
    /**
     * @param {(name: string, unit: string) => any} read
     * @param {(held: boolean) => void} [restarted]
     */
    constructor(read, restarted) {
      this.read = read;
      this.restarted = restarted || (() => {});
      this.reset();
    }

    /** For a new flight. */
    reset() {
      // prev is the last look's { running, onGround }, null before one.
      /** @type {{ running: boolean, onGround: boolean } | null} */
      this.prev = null;
      // runwayStart: the flight started on a runway with its engines
      // running, as MSFS starts one ready for takeoff, told on its first
      // look on the ground, also after settling onto it; null until then.
      /** @type {boolean | null} */
      this.runwayStart = null;
      // clock is the sim's UTC and time as of the last look, null before
      // one, and clockSet by how much the UTC was set since the look
      // before that, 0 as a rule: see followClock.
      /** @type {{ zulu: number, sim: number } | null} */
      this.clock = null;
      this.clockSet = 0;
      this.forgetLegs();
      this.restart();
    }

    /**
     * Forgets the landings, the takeoffs and the turnaround, as for a new
     * flight, see reset, but keeps the block times: as MSFS restarts the
     * flight, whose pilot log goes on, see Sender.startFlight.
     */
    forgetLegs() {
      // landings counts the flight's landings, and ground is where the
      // aircraft stands after the last, null before one and once it flies
      // again, see Landed: kept as the times start anew for the next
      // flight, see restart.
      /** @type {number} */
      this.landings = 0;
      /** @type {Landed | null} */
      this.ground = null;
      // takeoffs: where the aircraft left the ground, in order, for each
      // lift-off it flew after, also of a touch and go, see liftOff, the
      // last one's position, null once taken; ran: an engine was seen
      // running in the flight, see blockTimes. stillSince: when the
      // aircraft, on the ground after the last landing, came to stand,
      // null while it moves, on blocks for the turnaround once it stood
      // for STAND_S, see standing: as the block times' onBlocks, but
      // apart from them, so that an engine stopped and started again as
      // it taxies in, which starts the times anew, see restart, doesn't
      // lose the turnaround. Kept with ground.
      /** @type {{ lat: number, lon: number }[]} */
      this.takeoffs = [];
      /** @type {{ lat: number, lon: number } | null} */
      this.liftOff = null;
      this.ran = false;
      /** @type {number | null} */
      this.stillSince = null;
      // flightTakeoff: the index in takeoffs of the takeoff that started
      // the flight flown now after a long stand on blocks with the engines
      // running, see TURNAROUND_S, 0 before one: the flight flown now
      // begins there, not at an earlier takeoff, see CockpitSetup.flown.
      /** @type {number} */
      this.flightTakeoff = 0;
    }

    /** For a new flight, also one after another in the same session. */
    restart() {
      this.stopSince = null;
      // nextOffBlocks is when the aircraft moved off after a long stand on
      // blocks, the engines running, the next flight's off blocks if it
      // takes off: see TURNAROUND_S.
      this.nextOffBlocks = null;
      // airborneSince is when the aircraft left the ground last; lifted,
      // that it stayed up long enough to have moved off, see blockTimes;
      // flown, whether it flew since, as fast or high as for a takeoff.
      // airStart: the flight started in the air, flown without a lift-off
      // seen, so that none after it is its takeoff. lastLook is where the
      // aircraft was at the last look, and whether off the ground as fast
      // or high as for a takeoff, { at, up }, null before: see flies.
      this.airborneSince = null;
      this.lifted = false;
      this.flown = false;
      this.airStart = false;
      /** @type {{ at: { lat: number, lon: number }, up: boolean } | null} */
      this.lastLook = null;
      /** @type {BlockTimes} */
      this.times = noTimes();
    }

    /**
     * Whether an engine runs, of the aircraft's, at least the first, and
     * their fuel flow together, in gallons an hour: { running, flow }.
     */
    engines() {
      const read = this.read;
      const n = Math.max(1, simCount("NUMBER OF ENGINES", MAX_ENGINES, read));
      let running = false;
      let flow = 0;
      for (let i = 1; i <= n; i++) {
        running = running || read("ENG COMBUSTION:" + i, "bool") !== 0;
        flow += read("ENG FUEL FLOW GPH:" + i, "gallons per hour");
      }
      return { running, flow };
    }

    /**
     * Looks at the aircraft, as of zulu, the sim's UTC in seconds of the
     * day, gs its ground speed, agl its height above the ground, 0 on it,
     * and whether an engine runs: notes the block times, see blockTimes,
     * and returns whether it landed.
     * @param {number} zulu
     * @param {number} gs
     * @param {number} agl
     * @param {boolean} onGround
     * @param {boolean} running
     */
    look(zulu, gs, agl, onGround, running) {
      this.followClock(zulu);
      // A sim without the SimVar says null: no runway.
      if (this.runwayStart === null && onGround) {
        this.runwayStart = running && this.read("ON ANY RUNWAY", "bool") > 0;
      }
      const landed = this.blockTimes(zulu, gs, agl, onGround, running);
      this.prev = { running, onGround };
      return landed;
    }

    /**
     * Moves the times noted with the sim's UTC, zulu, as the pilot sets
     * the sim's time of day, e.g. to fly into the sunset: so the time
     * from each to now stays what the flight took, and a short stop is no
     * turnaround. It was set where it went on by CLOCK_SET_S more or less
     * than the sim's time since the look before, see simTime. UNCONFIRMED
     * in the sim: that setting the time of day moves the UTC alone, and
     * that a pause and the sim's rate change both alike. Where the sim's
     * time can't be read, 0 or NaN, or went back, nothing moves. clockSet
     * is by how much, in seconds up to a day, for the times noted
     * elsewhere, see Tracker.tick.
     * @param {number} zulu
     */
    followClock(zulu) {
      const sim = Number(this.read("E:SIMULATION TIME", "seconds"));
      const before = this.clock;
      this.clock = { zulu, sim };
      this.clockSet = 0;
      if (!before || !(before.sim > 0 && sim >= before.sim)) {
        return;
      }
      const by = timeOfDay(zulu - before.zulu - (sim - before.sim));
      if (!(by >= CLOCK_SET_S && by <= SECONDS_PER_DAY - CLOCK_SET_S)) {
        return;
      }
      this.clockSet = by;
      const t = this.times;
      const names = /** @type {(keyof BlockTimes)[]} */ (Object.keys(t));
      for (const name of names) {
        t[name] = withClock(t[name], by);
      }
      this.stopSince = withClock(this.stopSince, by);
      this.nextOffBlocks = withClock(this.nextOffBlocks, by);
      this.airborneSince = withClock(this.airborneSince, by);
      this.stillSince = withClock(this.stillSince, by);
    }

    /** look, of the sim as it is now. */
    lookNow() {
      const read = this.read;
      const onGround = read("SIM ON GROUND", "bool") !== 0;
      return this.look(
        read("E:ZULU TIME", "seconds"),
        read("GROUND VELOCITY", "knots"),
        onGround ? 0 : read("PLANE ALT ABOVE GROUND", "feet"),
        onGround,
        this.engines().running,
      );
    }

    /**
     * Whether the aircraft flies, off the ground as fast or high as for a
     * takeoff, moved since the look before, and as fast as for a takeoff
     * or off the ground so at that look too, as a helicopter lifting off
     * straight up: as a flight starts, the sim may have it in the air for
     * a moment, high above terrain not loaded yet, but standing, which
     * would be a takeoff and a landing at the start, as flightSeen tells
     * a flight. A flight started in the air flies from its second look.
     * Where the sim has no position, e.g. 0°/0° before it placed the
     * aircraft, it doesn't look: moving from there would be flying.
     */
    flies(gs, agl, onGround) {
      const up = !onGround && (gs >= TAKEOFF_KT || agl >= TAKEOFF_AGL_FT);
      const at = {
        lat: this.read("PLANE LATITUDE", "degrees"),
        lon: this.read("PLANE LONGITUDE", "degrees"),
      };
      if (!onGlobe(at)) {
        this.lastLook = null;
        return false;
      }
      const before = this.lastLook;
      this.lastLook = { at, up };
      return (
        up &&
        !!before &&
        (gs >= TAKEOFF_KT || before.up) &&
        (at.lat !== before.at.lat || at.lon !== before.at.lon)
      );
    }

    /**
     * Notes the block times as the aircraft changes, see look, and
     * returns whether it landed.
     */
    blockTimes(zulu, gs, agl, onGround, running) {
      const prev = this.prev;
      const flies = this.flies(gs, agl, onGround);

      if (prev && !prev.running && running) {
        // After an engine stop or on blocks, as for another flight in the
        // same session: its own times, and its own pilot log.
        if (this.times.engineStop !== null || this.times.onBlocks !== null) {
          this.restart();
          this.restarted(false);
        }
        if (this.times.engineStart === null) {
          this.times.engineStart = zulu;
        }
      }
      let t = this.times;
      if (onGround && gs > MOVING_KT) {
        this.movedOff(zulu, running);
      }

      if (prev && prev.onGround && !onGround) {
        this.airborneSince = zulu;
        this.lifted = false;
        this.liftOff = {
          lat: this.read("PLANE LATITUDE", "degrees"),
          lon: this.read("PLANE LONGITUDE", "degrees"),
        };
      }
      // Lifting off is moving off, at airborneSince, as a helicopter may
      // without taxiing, once the aircraft flies, see flies, or stayed up
      // for STAND_S: not as the sim's ground flag drops for a moment, e.g.
      // as it settles or as the flight starts. The stand before then
      // ends, also as one on blocks for a turnaround, see below, and the
      // next starts as it stands again.
      const since = this.airborneSince;
      if (
        !onGround &&
        since !== null &&
        !this.lifted &&
        (flies || secondsBetween(since, zulu) >= STAND_S)
      ) {
        this.lifted = true;
        this.movedOff(since, running);
        if (this.turnaround(since, running)) {
          this.nextOffBlocks = since;
        }
        this.stopSince = null;
      }
      if (onGround) {
        this.airborneSince = null;
      } else if (flies) {
        this.flown = true;
        // Flies again: the stand after the landing, if any, is over.
        this.ground = null;
        if (this.liftOff) {
          this.takeoffs.push(this.liftOff);
          this.liftOff = null;
        }
        if (this.airborneSince === null && t.takeoff === null) {
          this.airStart = true;
        }
        if (this.airborneSince !== null && this.nextOffBlocks !== null) {
          // The next flight, the engines kept running since the last: its
          // own times, and its own pilot log.
          const off = this.nextOffBlocks;
          this.restart();
          this.airborneSince = since;
          this.lifted = true;
          this.flown = true;
          this.flightTakeoff = this.takeoffs.length - 1;
          this.restarted(true);
          t = this.times;
          t.offBlocks = off;
        }
        if (this.airborneSince !== null) {
          // Not after a landing of a flight started in the air, e.g. a
          // bounce or a touch and go: its takeoff came before it.
          if (t.takeoff === null && !this.airStart) {
            t.takeoff = this.airborneSince;
          }
          // A touch and go, a bounce: the landing is the next one.
          t.landing = null;
          t.onBlocks = null;
          t.engineStop = null;
        }
      }
      // Also without a takeoff, for a flight started in the air.
      const landed = !!prev && !prev.onGround && onGround && this.flown;
      if (landed) {
        t.landing = zulu;
        this.landings++;
        this.ground = { landing: this.landings, stayed: false, turned: false };
        this.stillSince = null;
      }
      if (onGround) {
        this.flown = false;
      }

      if (t.landing !== null && onGround) {
        if (gs < STANDING_KT) {
          if (this.stopSince === null) {
            this.stopSince = zulu;
          }
          if (
            t.onBlocks === null &&
            secondsBetween(this.stopSince, zulu) >= STAND_S
          ) {
            t.onBlocks = this.stopSince;
          }
        } else if (gs > MOVING_KT || t.onBlocks === null) {
          // Only a stop for taxiing, unless the next takeoff tells that a
          // long one was a turnaround: off blocks is then when the
          // aircraft moved off after the last such stand, see turnaround,
          // not after a shorter stop since, e.g. a run-up.
          if (this.turnaround(zulu, running)) {
            this.nextOffBlocks = zulu;
          }
          this.stopSince = null;
          t.onBlocks = null;
        }
        if (prev && prev.running && !running) {
          t.engineStop = zulu;
        } else if (running) {
          t.engineStop = null;
        }
      }
      // On blocks with every engine stopped: a turnaround, until it flies
      // again, also once an engine starts since, for the next flight. Of
      // an aircraft whose engines were never seen running in the flight,
      // e.g. an electric one MSFS shows none of, or a glider, that tells
      // nothing: once it stood still for PARKED_S with its parking brake
      // set, or for STILL_S without, see stillStand. On blocks, as the
      // block times have it, but by stillSince, see forgetLegs.
      this.ran = this.ran || running;
      const g = this.ground;
      if (g && onGround) {
        if (gs < TAXI_KT) {
          g.stayed = true;
        }
        if (gs < STANDING_KT) {
          if (this.stillSince === null) {
            this.stillSince = zulu;
          }
        } else if (gs > MOVING_KT || this.standing(zulu) < STAND_S) {
          this.stillSince = null;
        }
        if (
          !g.turned &&
          this.standing(zulu) >= STAND_S &&
          !running &&
          (this.ran || this.stillStand(zulu))
        ) {
          g.turned = true;
        }
      }
      return landed;
    }

    /**
     * How long the aircraft has stood still after the last landing, see
     * stillSince, at zulu, in seconds: -1 while it moves.
     * @param {number} zulu
     */
    standing(zulu) {
      return this.stillSince === null
        ? -1
        : secondsBetween(this.stillSince, zulu);
    }

    /**
     * Notes off blocks at at, the aircraft moving off, taxiing or lifting
     * off, see blockTimes. Started on the runway with the engines running,
     * only after an engine start seen: the takeoff roll would be. At
     * parking, also with them running, as MSFS starts one ready to taxi.
     * Not after a landing or as it lands, as for a flight started in the
     * air.
     */
    movedOff(at, running) {
      const t = this.times;
      if (
        running &&
        (t.engineStart !== null || this.runwayStart === false) &&
        t.offBlocks === null &&
        t.takeoff === null &&
        t.landing === null &&
        !this.flown
      ) {
        t.offBlocks = at;
      }
    }

    /**
     * Whether the aircraft, on blocks, stands as for a turnaround where its
     * engines tell nothing, see blockTimes, at zulu: still for PARKED_S
     * with its parking brake set, or for STILL_S without, as a Velis
     * parked without it; not a stop at a holding point, as a short one
     * with the brake set, or a long one without.
     * @param {number} zulu
     */
    stillStand(zulu) {
      const s = this.standing(zulu);
      return (
        s >= STILL_S ||
        (s >= PARKED_S && this.read("BRAKE PARKING POSITION", "bool") > 0)
      );
    }

    /**
     * Whether the aircraft moving off at zulu may be off blocks for the
     * next flight: on blocks after a stand of TURNAROUND_S, the engines
     * running. Not a shorter stop after such a stand, e.g. a run-up at
     * the holding point, which leaves off blocks where it was.
     */
    turnaround(zulu, running) {
      return (
        this.times.onBlocks !== null &&
        running &&
        this.stopSince !== null &&
        secondsBetween(this.stopSince, zulu) >= TURNAROUND_S
      );
    }
  }

  /** sec, in seconds, as a UTC time of day, from 0 up to a day. */
  function timeOfDay(sec) {
    return ((sec % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY;
  }

  /**
   * at, a UTC time of day noted, once the sim's was set by by, null
   * without: see Blocks.followClock.
   * @param {number | null} at
   * @param {number} by
   */
  function withClock(at, by) {
    return at === null ? null : timeOfDay(at + by);
  }

  /**
   * Seconds from one UTC time of day to another, over midnight too. To
   * one less than CLOCK_SET_S before it, it is 0, not nearly a day: the
   * sim's UTC may go back so little unnoticed, see Blocks.followClock.
   */
  function secondsBetween(from, to) {
    const s = timeOfDay(to - from);
    return s > SECONDS_PER_DAY - CLOCK_SET_S ? 0 : s;
  }
  // ---- end shared: blocks ----

  function uuid() {
    if (sdk.UUID && typeof sdk.UUID.GenerateUuid === "function") {
      return sdk.UUID.GenerateUuid();
    }
    return "skydemon-connect-" + Date.now() + "-" + Math.random();
  }

  /** The sim's UTC, as the rest of the page shows times: 14:32Z. */
  function zuluNow() {
    return zuluText(SimVar.GetSimVarValue("E:ZULU TIME", "seconds"));
  }

  /**
   * How far a point ahead is, and the times and fuel there, see
   * Tracker.ahead: along the route from the aircraft, nm, in seconds, eta
   * the sim's UTC, fuel in gallons, each of these null where not known.
   * @typedef {{ nm: number, ete: number | null, eta: number | null, fuel: number | null }} Ahead
   */

  /**
   * The FIS of openAIP's sector around the aircraft: its frequency, MHz,
   * and its name, e.g. "MUENCHEN INFORMATION", "" without.
   * @typedef {{ mhz: number, name: string }} AreaFis
   */

  /**
   * What the page shows of the flight as it goes, see Tracker.tick.
   * metar is the nearest METAR, which Sender.tick adds, see
   * SimWeather.nearest, null or none for none, and so fis, the FIS where
   * the aircraft flies, see FlightFis.
   * @typedef {{ gs: number, fob: number, flow: number, lbsPerGallon: number, wind: { dir: number, kt: number }, heading: { deg: number, mag: boolean } | null, routeId: string | null, legIndex: number | null, at: (Ahead | null)[], passed: (number | null)[], metar?: NearestMETAR | null, fis?: AreaFis | null }} Live
   */

  /**
   * Follows the flight, each tick: where along the route the aircraft is,
   * with what ground speed and fuel, when it passed each point, and when
   * its engines started, it left the blocks, took off, landed, stood and
   * stopped its engines, see Blocks. read is SimVar.GetSimVarValue, or one
   * for tests.
   */
  class Tracker {
    constructor(read) {
      this.read = read;
      // blocks tells the block times, and starts the route followed anew
      // with them, for the next flight: see restartRoute, but one just
      // flown only at its start or the takeoff, see kept. heldRestarts
      // counts the next flights that took off after a long stand on
      // blocks with the engines running, see Blocks.nextOffBlocks, of
      // which the Sender decides anew which route counts: see
      // Sender.heldTurnaround.
      this.heldRestarts = 0;
      // flowNow is the engines' fuel flow as of the last tick, in gallons
      // an hour, and flow that smoothed.
      this.flowNow = 0;
      this.blocks = new Blocks(read, (held) => {
        if (!held && this.routeId !== null && this.landedOn === this.routeId) {
          this.kept = true;
          return;
        }
        this.restartRoute();
        this.heldStart = held;
        if (held) {
          this.heldRestarts++;
        }
      });
      this.reset();
    }

    /** For a new flight. */
    reset() {
      this.blocks.reset();
      this.restartRoute();
      this.flow = null;
    }

    /** For a new flight, also one after another in the same session. */
    restart() {
      this.blocks.restart();
      this.restartRoute();
    }

    /** The block times of the flight, see Blocks. */
    get times() {
      return this.blocks.times;
    }

    /**
     * Follows a route anew, for a new flight, see restart, also as the
     * block times start anew for the next, see Blocks.
     */
    restartRoute() {
      this.routeId = null;
      // points are the points of the route followed, by which another is
      // told to go on as it did: see newRoute.
      /** @type {{ lat: number, lon: number }[]} */
      this.points = [];
      // legIndex is the leg flown, by the point it goes to; holding, that
      // it is the first one until the takeoff: see follow.
      this.legIndex = null;
      this.holding = false;
      // passed holds the sim's UTC when the aircraft passed each point of
      // the route followed, null where it didn't, or wasn't seen to: the
      // start's is the takeoff.
      /** @type {(number | null)[]} */
      this.passed = [];
      // closest holds, by index, the nearest the aircraft came to each
      // point from the end of the leg flown on, since it is flown,
      // { nm, at, zulu }, at where and when: see pastLeg. joining is the
      // later leg the aircraft tracks along, { k, at }, k the point it
      // goes to, at where it began to: see laterLeg. aiming is where the
      // aircraft began to track towards the point after the leg flown's,
      // null while it doesn't: see pastLeg. leftEnd: it was more than
      // OFF_ROUTE_NM from the destination since it flew the route, so that
      // a landing near it is its ATA, not a bounce or a circuit at the
      // start of a round trip: see follow. reached: it tracked along the
      // route, not only crossed it, so that a point is passed beyond it
      // however far off, e.g. deviating around weather, but not on a SID
      // off it, alongFrom where it began to, null while it doesn't: see
      // reach and pastLeg.
      /** @type {{ nm: number, at: { lat: number, lon: number }, zulu: number }[]} */
      this.closest = [];
      this.joining = null;
      /** @type {{ lat: number, lon: number } | null} */
      this.aiming = null;
      this.leftEnd = false;
      this.reached = false;
      /** @type {{ lat: number, lon: number } | null} */
      this.alongFrom = null;
      // untracked: the leg was picked up in the air without a track, when
      // timed points had their time already, of the route before; from is
      // the first leg it may be, after those points: see newRoute.
      this.untracked = false;
      this.timed = 0;
      this.from = 1;
      // heldStart: the next flight, which took off after a long stand on
      // blocks with the engines running, see Blocks.nextOffBlocks, starts
      // its route at its first leg.
      this.heldStart = false;
      // motion is where the track moved along was taken last, { at,
      // track }: see trackOf.
      this.motion = null;
      // landedOn is the route followed as the aircraft last landed, whose
      // destination's ATA that landing is: see tick.
      this.landedOn = null;
      // kept: the route followed is the one just flown, whose log stays as
      // it was flown though the block times started anew: see endKept.
      this.kept = false;
      // gps is what the sim's GPS has as its last and next waypoints,
      // { prev, next }, their idents, "" without, as of the last tick;
      // gpsSeen the next one the leg flown was last looked at by, null
      // before: see follow. names are the route's points' names as the
      // avionics have them, see tick, null without.
      /** @type {{ prev: string, next: string }} */
      this.gps = { prev: "", next: "" };
      /** @type {string[] | null} */
      this.names = null;
      /** @type {string | null} */
      this.gpsSeen = null;
      // note says the last change of the leg flown, and why, for the log
      // on the PC, "" before: see noteLeg.
      this.note = "";
    }

    /**
     * Looks at the aircraft: returns { live, times }. live is null before
     * the engines run, else { gs, fob, flow, lbsPerGallon, wind, heading,
     * routeId, legIndex, at, passed }: the fuel in gallons, lbsPerGallon
     * the fuel's weight, wind the sim's, { dir, kt }, dir true and from
     * where, heading the one to steer on the leg flown with that wind, as
     * magnetic gives it, null without a route or too slow, routeId the
     * route followed, null without, at how far each point from the leg
     * flown on is, and the times and fuel there, see ahead, and passed
     * see restart; no way on, at, along a route just flown, see kept.
     * Times are in seconds. names are the route's
     * points' names as the page and the avionics have them, e.g. VRP01
     * for a user waypoint, see legsOf, null without: the GPS's waypoints
     * are named so, see namedAs.
     * @param {ServerRoute | null} route
     * @param {string[] | null} [names]
     * @returns {{ live: Live | null, times: BlockTimes }}
     */
    tick(route, names) {
      const read = this.read;
      const zulu = read("E:ZULU TIME", "seconds");
      const gs = read("GROUND VELOCITY", "knots");
      const onGround = read("SIM ON GROUND", "bool") !== 0;
      const { running, flow } = this.blocks.engines();
      this.flowNow = flow;
      this.flow =
        this.flow === null || !running
          ? flow
          : this.flow + FLOW_SMOOTHING * (flow - this.flow);

      const agl = onGround ? 0 : read("PLANE ALT ABOVE GROUND", "feet");
      if (this.blocks.look(zulu, gs, agl, onGround, running)) {
        this.landedOn = this.routeId;
      }
      // Follow and predict from the same fix. Without one keep the leg
      // and the times passed, but show no estimates from 0°/0°.
      const ac = {
        lat: read("PLANE LATITUDE", "degrees"),
        lon: read("PLANE LONGITUDE", "degrees"),
      };
      const located = onGlobe(ac);
      this.endKept(route, located ? ac : null);
      // The points' times move with the block times.
      const set = this.blocks.clockSet;
      if (set) {
        this.passed = this.passed.map((at) => withClock(at, set));
        this.closest.forEach((c) => (c.zulu = timeOfDay(c.zulu + set)));
      }

      const t = this.times;
      this.gps = {
        prev: gpsIdent(read("GPS WP PREV ID", "string")),
        next: gpsIdent(read("GPS WP NEXT ID", "string")),
      };
      this.names = names || null;
      // Also before the engines run, e.g. in a glider, whose takeoff is
      // the start's ATD as any: see follow.
      const following = !!route && route.points.length >= 2;
      if (following && located) {
        this.follow(route, zulu, onGround, ac);
      }
      const kept = this.kept && following && this.routeId === route.id;
      if (!running && t.takeoff === null && t.landing === null && !kept) {
        return { live: null, times: t };
      }

      const fob = read("FUEL TOTAL QUANTITY", "gallons");
      /** @type {Live} */
      const live = {
        gs,
        fob,
        flow: this.flow,
        lbsPerGallon: read("FUEL WEIGHT PER GALLON", "pounds"),
        wind: {
          dir: read("AMBIENT WIND DIRECTION", "degrees"),
          kt: read("AMBIENT WIND VELOCITY", "knots"),
        },
        heading: null,
        routeId: null,
        legIndex: null,
        at: [],
        passed: [],
      };
      // Not before the route was followed where the sim had the aircraft's
      // position, see follow.
      if (following && this.routeId === route.id && this.legIndex !== null) {
        live.routeId = route.id;
        live.legIndex = this.legIndex;
        const from = route.points[this.legIndex - 1];
        live.heading = headingFor(
          rhumbLine(from, route.points[this.legIndex]).track,
          live.wind,
          read("AIRSPEED TRUE", "knots"),
          from,
        );
        if (located && !kept) {
          live.at = this.ahead(route, zulu, gs, fob, ac);
        }
        // The destination's ATA is the landing on the last leg, which
        // the leg flown never moves past: on this route, not one of the
        // route before, e.g. at the start of a direct route after it.
        const last = route.points.length - 1;
        if (this.legIndex === last && this.landedOn === route.id && !kept) {
          this.passed[last] = t.landing;
        }
        live.passed = this.passed.slice();
      }
      return { live, times: t };
    }

    /**
     * Finds the leg flown, noting the points it moved past at zulu. A
     * route new to it on the ground, as the next flight takes off, or
     * before the aircraft was seen flying, e.g. in the air as a flight
     * starts, starts at its first leg, and stays there until the takeoff,
     * wherever the aircraft taxis, e.g. near the last leg of a round trip;
     * one new to it in the air, or flown without a takeoff seen, by the
     * GPS's next waypoint, see pick, else at its nearest leg, see
     * nearestLeg. From there on it goes one leg after the other, at most
     * one a tick, see pastLeg, so that a route that comes back near one of
     * its earlier legs, e.g. a figure of eight, goes on along the route;
     * or, off the leg flown, to a later leg it joins, see laterLeg; or to
     * the leg to the GPS's next waypoint as that changes to a later point
     * of the route ahead, see gpsPoints; or, landed near the destination
     * once it left it, e.g. after a STAR and an approach off the route, to
     * the last leg. It never goes back, nor does a route saved again in
     * the air, see newRoute.
     * A point is timed when the aircraft came nearest to it, if within
     * NEAR_NM, else not, as not flown: one left out by a direct-to, or the
     * start but for a takeoff near it. Where the sim has no position,
     * e.g. 0°/0° as the flight starts, nothing changes.
     * @param {ServerRoute} route
     */
    follow(route, zulu, onGround, ac) {
      const pts = route.points;
      if (this.routeId !== route.id) {
        this.newRoute(route, onGround);
      }
      this.heldStart = false;
      if (this.kept) {
        return;
      }

      const track = this.trackOf(ac);
      if (this.holding) {
        this.legIndex = 1;
        if (onGround || !this.blocks.flown) {
          return;
        }
        this.holding = false;
        // The GPS's next waypoint as the aircraft took off counts as seen:
        // only a change of it moves the leg flown on.
        this.gpsSeen = this.gps.next;
        const since = this.blocks.airborneSince;
        if (since !== null) {
          const start = pts[0];
          this.passed[0] =
            distanceM(ac.lat, ac.lon, start.lat, start.lon) <= NEAR_START_M
              ? since
              : null;
          this.noteLeg(route, 1, "took off", 0);
        } else {
          // Flown without a takeoff seen, e.g. started in the air: the leg
          // picked where it flies.
          this.legIndex = null;
        }
      }
      // Picked without a track, as the aircraft hadn't moved yet: again
      // once it has one, unless it passed a point since.
      if (
        this.legIndex === null ||
        (this.untracked &&
          Number.isFinite(track) &&
          this.passed.filter((t) => t !== null).length === this.timed)
      ) {
        this.pick(route, ac, track);
        // Those from it on are ahead, also a destination the route before
        // was past.
        const leg = this.legIndex;
        this.passed = this.passed.map((t, k) => (k < leg ? t : null));
        this.timed = this.passed.filter((t) => t !== null).length;
      }
      const i = this.legIndex;
      for (let k = i; k < pts.length; k++) {
        const nm = rhumbLine(ac, pts[k]).nm;
        if (!this.closest[k] || nm < this.closest[k].nm) {
          this.closest[k] = { nm, at: ac, zulu };
        }
      }
      const last = pts.length - 1;
      const end = pts[last];
      if (
        !onGround &&
        distanceM(ac.lat, ac.lon, end.lat, end.lon) >
          OFF_ROUTE_NM * METERS_PER_NM
      ) {
        this.leftEnd = true;
      }
      if (!this.reached) {
        this.reach(route, ac, track);
      }

      // The GPS's next waypoint changed to a later point of the route:
      // on the leg to it, as the avionics fly it, once it is ahead of the
      // aircraft, see gpsPoints. Not to one before the leg flown, e.g. a
      // STAR's or a missed approach's fix named as an earlier point, nor
      // while it stays the same, e.g. not sequenced.
      const next = this.gps.next;
      if (next !== this.gpsSeen) {
        const k = gpsPoints(route, this.names, this.gps, i, ac)[0];
        if (k === undefined || k === i) {
          this.gpsSeen = next;
        } else if (this.gpsTakes(route, k, i, ac, track)) {
          this.gpsSeen = next;
          this.onTo(route, k, "by the GPS's next waypoint");
          return;
        }
      }

      // Landed near the destination, off the route, e.g. after a STAR
      // and an approach the route hasn't: its ATA is the landing. Not
      // before the aircraft left it, e.g. at the start of a round trip.
      if (
        onGround &&
        i < last &&
        this.leftEnd &&
        this.landedOn === route.id &&
        this.times.landing !== null &&
        distanceM(ac.lat, ac.lon, end.lat, end.lon) <= NEAR_START_M
      ) {
        this.onTo(route, last, "landed near it");
        return;
      }

      if (toLeg(ac, pts[i - 1], pts[i]).nm > NEAR_NM) {
        const later = laterLeg(route, ac, i, track);
        if (later === null || !this.joining || this.joining.k !== later) {
          this.joining = later === null ? null : { k: later, at: ac };
        } else if (rhumbLine(this.joining.at, ac).nm >= AWAY_NM) {
          this.onTo(route, later, "joined it");
          return;
        }
      } else {
        this.joining = null;
      }
      // Tracking towards the point after the leg flown's, e.g. after a
      // Direct-To to it, see pastLeg: its track passes within
      // OFF_ROUTE_NM of it, ahead.
      if (i < last && aimsAt(ac, track, pts[i + 1])) {
        this.aiming = this.aiming || ac;
      } else {
        this.aiming = null;
      }
      const far =
        this.reached ||
        (!!this.aiming && rhumbLine(this.aiming, ac).nm >= AWAY_NM);
      if (i < last && pastLeg(ac, route, i, this.closest[i], far)) {
        this.onTo(route, i + 1, "passed");
      }
    }

    /**
     * Starts to follow route, new to it, see follow. In the air, where all
     * its points are the route's before, e.g. saved again with another
     * altitude, it goes on as that did; else the points both start with
     * that the aircraft passed stay passed, with their times.
     * @param {ServerRoute} route
     */
    newRoute(route, onGround) {
      const pts = route.points;
      const holding = onGround || this.heldStart || !this.blocks.flown;
      const before = holding || this.holding ? [] : this.points;
      // same is how many points both start with.
      let same = 0;
      while (
        same < Math.min(before.length, pts.length) &&
        before[same].lat === pts[same].lat &&
        before[same].lon === pts[same].lon
      ) {
        same++;
      }
      this.routeId = route.id;
      if (same === pts.length && same === before.length) {
        return;
      }
      const passed = this.passed;
      this.from = Math.max(
        1,
        Math.min(this.legIndex || 1, same, pts.length - 1),
      );
      this.points = pts;
      this.legIndex = null;
      this.closest = [];
      this.joining = null;
      this.aiming = null;
      this.leftEnd = false;
      this.reached = false;
      this.alongFrom = null;
      this.untracked = false;
      this.kept = false;
      this.gpsSeen = null;
      this.holding = holding;
      this.passed = pts.map((_, k) => (k < same ? passed[k] : null));
      if (holding) {
        this.note =
          "on the first leg, to " +
          pointName(route, this.names, 1) +
          ", until the takeoff";
      }
    }

    /**
     * Ends the log of the route just flown, kept as the engines started
     * again, see kept, route being the one to follow, null without, and ac
     * where the aircraft is, null where not known: once it stands at the
     * route's start, to fly it again, or flies, the route then followed
     * from its first leg on.
     * @param {ServerRoute | null} route
     * @param {{ lat: number, lon: number } | null} ac
     */
    endKept(route, ac) {
      if (!this.kept) {
        return;
      }
      const again = !!route && route.id === this.routeId;
      const start = again ? route.points[0] : null;
      const flies = this.blocks.flown;
      if (
        flies ||
        (ac &&
          start &&
          distanceM(ac.lat, ac.lon, start.lat, start.lon) <= NEAR_START_M)
      ) {
        this.restartRoute();
        this.heldStart = flies && again;
      }
    }

    /**
     * Picks the leg flown in the air at ac, with the aircraft's true
     * track: the leg to the GPS's next waypoint where it is a point of
     * the route ahead of the aircraft, see gpsPoints, the one nearest
     * along the route to the nearest leg where it is named twice, else
     * the nearest, see nearestLeg; none before leg from.
     * @param {ServerRoute} route
     */
    pick(route, ac, track) {
      const pts = route.points;
      const from = this.from;
      const i = Math.max(from, nearestLeg(route, ac, track));
      const byGps = gpsPoints(route, this.names, this.gps, from, ac).filter(
        (k) => this.gpsTakes(route, k, i, ac, track),
      );
      if (byGps.length > 0) {
        const k = byGps.reduce((a, b) =>
          Math.abs(b - i) < Math.abs(a - i) ? b : a,
        );
        this.gpsSeen = this.gps.next;
        this.legIndex = k;
        this.untracked = false;
        const why = "picked anew in the air by the GPS's next waypoint";
        this.noteLeg(route, k, why, k);
        return;
      }
      this.legIndex = i;
      this.untracked = !Number.isFinite(track);
      const off = Math.min(
        ...pts.slice(1).map((p, j) => toLeg(ac, pts[j], p).nm),
      );
      const where =
        off > OFF_ROUTE_NM
          ? off.toFixed(1) +
            " NM off the route, so the " +
            (from > 1 ? "leg after the last point passed" : "first leg") +
            " until the aircraft reaches the route"
          : toLeg(ac, pts[i - 1], pts[i]).nm.toFixed(1) + " NM off it";
      const onTrack = Number.isFinite(track)
        ? "track " + Math.round(track) + "° true"
        : "no track yet";
      this.noteLeg(
        route,
        i,
        "picked anew in the air, " + where + ", " + onTrack,
        i,
      );
    }

    /**
     * Notes whether the aircraft at ac, on its true track, has reached
     * route: tracked along the leg flown or a later one, within NEAR_NM
     * and TRACK_DEG of it, for AWAY_NM, more than OFF_ROUTE_NM from the
     * start, not only crossed it, e.g. on a SID: see reached.
     * @param {ServerRoute} route
     */
    reach(route, ac, track) {
      const pts = route.points;
      const i = this.legIndex;
      const on =
        Number.isFinite(track) &&
        distanceM(ac.lat, ac.lon, pts[0].lat, pts[0].lon) >
          OFF_ROUTE_NM * METERS_PER_NM &&
        pts
          .slice(i)
          .some(
            (p, j) =>
              toLeg(ac, pts[i + j - 1], p).nm <= NEAR_NM &&
              degreesApart(rhumbLine(pts[i + j - 1], p).track, track) <=
                TRACK_DEG,
          );
      if (!on) {
        this.alongFrom = null;
      } else if (!this.alongFrom) {
        this.alongFrom = ac;
      } else if (rhumbLine(this.alongFrom, ac).nm >= AWAY_NM) {
        this.reached = true;
      }
    }

    /**
     * Whether the leg flown goes to point k of route, the GPS's next
     * waypoint, see gpsPoints, from leg i, the aircraft at ac on its true
     * track: k ahead, see ahead; and, where the GPS's last waypoint isn't
     * the point before k, as it names no point of the route or none,
     * e.g. after a Direct-To, k the point of leg i or the next, or its leg
     * within OFF_ROUTE_NM, so that a plan of the departure and the
     * destination alone isn't the leg to the destination far from it.
     * @param {ServerRoute} route
     */
    gpsTakes(route, k, i, ac, track) {
      const pts = route.points;
      return (
        ahead(ac, track, pts[k]) &&
        (namedAs(route, this.names, k - 1, this.gps.prev) ||
          k <= i + 1 ||
          toLeg(ac, pts[k - 1], pts[k]).nm <= OFF_ROUTE_NM)
      );
    }

    /**
     * Goes on to leg k of route, why, timing the points from the leg
     * flown's to the one before k as the aircraft came near them, see
     * follow: those it didn't, left out, keep none.
     * @param {ServerRoute} route
     */
    onTo(route, k, why) {
      const from = this.legIndex;
      for (let j = from; j < k; j++) {
        const near = this.closest[j];
        this.passed[j] = near && near.nm <= NEAR_NM ? near.zulu : null;
      }
      this.legIndex = k;
      this.closest = [];
      this.joining = null;
      this.aiming = null;
      this.noteLeg(route, k, why, from);
    }

    /**
     * Notes, for the log on the PC, that the leg flown is the one to point
     * k of route, why, with the points from from before it as timed, at
     * most LEG_NOTE_MAX characters, e.g. "on the leg to OSMOX (passed
     * LOMED at 08:02Z)".
     * @param {ServerRoute} route
     */
    noteLeg(route, k, why, from) {
      const points = [];
      for (let j = from; j < k; j++) {
        const t = this.passed[j];
        points.push(
          pointName(route, this.names, j) +
            (t !== null ? " at " + zuluText(t) : " untimed"),
        );
      }
      let said = why;
      if (why === "passed") {
        said += " " + points.join(", ");
      } else if (points.length > 0) {
        said += "; " + points.join(", ");
      }
      this.note = (
        "on the leg to " +
        pointName(route, this.names, k) +
        " (" +
        said +
        ")"
      ).slice(0, LEG_NOTE_MAX);
    }

    /**
     * The aircraft's true track at ac: the sim's, else the one it moved
     * along over the last MOTION_NM, NaN before.
     */
    trackOf(ac) {
      const sim = this.read("GPS GROUND TRUE TRACK", "degrees");
      const moved = this.motion ? rhumbLine(this.motion.at, ac) : null;
      if (!moved) {
        this.motion = { at: ac, track: NaN };
      } else if (moved.nm >= MOTION_NM) {
        this.motion = { at: ac, track: moved.track };
      }
      return Number.isFinite(sim) ? sim : this.motion.track;
    }

    /**
     * How far each point from the leg flown on is, and the times and fuel
     * there, see Ahead.
     * @param {ServerRoute} route
     */
    ahead(route, zulu, gs, fob, ac) {
      /** @type {(Ahead | null)[]} */
      const at = route.points.map(() => null);
      let nm = 0;
      for (let i = this.legIndex; i < route.points.length; i++) {
        nm +=
          i === this.legIndex
            ? rhumbLine(ac, route.points[i]).nm
            : rhumbLine(route.points[i - 1], route.points[i]).nm;
        if (gs < MIN_LIVE_KT) {
          at[i] = { nm, ete: null, eta: null, fuel: null };
          continue;
        }
        const ete = (nm / gs) * 3600;
        at[i] = {
          nm,
          ete,
          eta: (zulu + ete) % SECONDS_PER_DAY,
          fuel: this.flow > 0 ? fob - (this.flow * ete) / 3600 : null,
        };
      }
      return at;
    }
  }

  /** The difference of two directions in degrees, 0 to 180. */
  function degreesApart(a, b) {
    const d = Math.abs((((a - b) % 360) + 360) % 360);
    return d > 180 ? 360 - d : d;
  }

  /**
   * The leg a route picked up in the air at p starts on, by the point it
   * goes to: of those within SAME_LEG_NM of the one nearest to p, the one
   * whose track is nearest to the aircraft's true track, if within
   * LEG_TRACK_DEG, e.g. the last leg of a round trip on final, else the
   * first. Farther than OFF_ROUTE_NM from every leg, off the route, e.g.
   * on a SID, the first leg, until the aircraft reaches the route.
   * @param {ServerRoute} route
   */
  function nearestLeg(route, p, track) {
    const pts = route.points;
    const nm = [];
    for (let i = 1; i < pts.length; i++) {
      nm.push(toLeg(p, pts[i - 1], pts[i]).nm);
    }
    const nearest = Math.min(...nm);
    if (!(nearest <= OFF_ROUTE_NM)) {
      return 1;
    }
    let best = 1 + nm.findIndex((d) => d <= nearest + SAME_LEG_NM);
    let bestDeg = LEG_TRACK_DEG;
    if (Number.isFinite(track)) {
      nm.forEach((d, k) => {
        const deg = degreesApart(rhumbLine(pts[k], pts[k + 1]).track, track);
        if (d <= nearest + SAME_LEG_NM && deg < bestDeg) {
          best = k + 1;
          bestDeg = deg;
        }
      });
    }
    return best;
  }

  /**
   * The first leg after leg i of a route within SAME_LEG_NM of p whose
   * track is within LEG_TRACK_DEG of the aircraft's, by the point it goes
   * to, null without: one joined, e.g. after a direct-to.
   * @param {ServerRoute} route
   */
  function laterLeg(route, p, i, track) {
    const pts = route.points;
    for (let k = i + 1; k < pts.length; k++) {
      if (
        toLeg(p, pts[k - 1], pts[k]).nm <= SAME_LEG_NM &&
        degreesApart(rhumbLine(pts[k - 1], pts[k]).track, track) <=
          LEG_TRACK_DEG
      ) {
        return k;
      }
    }
    return null;
  }

  /**
   * Whether p is past the end of leg i of a route, which isn't its last,
   * near the nearest it came to it, { nm, at }: beyond it along the leg
   * and within OFF_ROUTE_NM of it, or farther, far, once the aircraft
   * reached the route or tracked towards the next point for AWAY_NM, see
   * aimsAt, e.g. after a Direct-To to it; within PASS_NM of it; or, after
   * an early turn, gone on along the next leg from near it, or clearly
   * nearer to the next leg: see PASS_NM.
   * @param {ServerRoute} route
   */
  function pastLeg(p, route, i, near, far) {
    const pts = route.points;
    const nm = rhumbLine(p, pts[i]).nm;
    const leg = toLeg(p, pts[i - 1], pts[i]);
    if ((leg.along >= 1 && (nm <= OFF_ROUTE_NM || far)) || nm <= PASS_NM) {
      return true;
    }
    if (near.nm > NEAR_NM) {
      return false;
    }
    const track = rhumbLine(pts[i], pts[i + 1]).track;
    const gone = rhumbLine(near.at, p);
    if (
      nm > near.nm + PASS_NM &&
      gone.nm > AWAY_NM &&
      degreesApart(gone.track, track) <= TRACK_DEG
    ) {
      return true;
    }
    const next = toLeg(p, pts[i], pts[i + 1]);
    return nm <= NEAR_NM && next.along > 0 && next.nm < leg.nm - NEXT_LEG_NM;
  }

  /**
   * The points of a route from point from on, not its start, that the
   * GPS's waypoints, gps, { prev, next }, fly to, by index, in order:
   * those named as next whose point before is named as prev, unless prev
   * names no point of the route, e.g. after a Direct-To or on a SID, or
   * is "", see Tracker.gpsTakes, so that a plan of the departure and the
   * destination alone isn't the leg to the destination; none for next
   * "", nor for the route's start again, e.g. of a round trip, while the
   * aircraft at p is near it, where the GPS may name the departure
   * aerodrome. names, see namedAs.
   * @param {ServerRoute} route
   * @param {string[] | null} names
   */
  function gpsPoints(route, names, gps, from, p) {
    const pts = route.points;
    const start = pts[0];
    if (
      !gps.next ||
      (namedAs(route, names, 0, gps.next) &&
        distanceM(p.lat, p.lon, start.lat, start.lon) <= NEAR_START_M)
    ) {
      return [];
    }
    const prevOn =
      !!gps.prev && pts.some((_, k) => namedAs(route, names, k, gps.prev));
    const ks = [];
    for (let k = Math.max(1, from); k < pts.length; k++) {
      if (
        namedAs(route, names, k, gps.next) &&
        (!prevOn || namedAs(route, names, k - 1, gps.prev))
      ) {
        ks.push(k);
      }
    }
    return ks;
  }

  /**
   * Whether the aircraft at p tracks towards point on its true track:
   * ahead of it, the track passing within OFF_ROUTE_NM of it, not, e.g.,
   * along the route farther off.
   */
  function aimsAt(p, track, point) {
    if (!Number.isFinite(track)) {
      return false;
    }
    const to = rhumbLine(p, point);
    const deg = degreesApart(to.track, track);
    return deg < 90 && to.nm * Math.sin(deg * (Math.PI / 180)) <= OFF_ROUTE_NM;
  }

  /**
   * Whether point is ahead of the aircraft at p on its true track: within
   * AHEAD_DEG of it, or within NEAR_NM, or without a track.
   */
  function ahead(p, track, point) {
    const to = rhumbLine(p, point);
    return (
      !Number.isFinite(track) ||
      to.nm <= NEAR_NM ||
      degreesApart(to.track, track) <= AHEAD_DEG
    );
  }

  /**
   * Whether point k of a route has ident, in capitals, as its ident, its
   * name, or its name in names, as the avionics have it, e.g. VRP01 for a
   * user waypoint, see Tracker.tick: never "".
   * @param {ServerRoute} route
   * @param {string[] | null} names
   */
  function namedAs(route, names, k, ident) {
    const point = route.points[k];
    return (
      !!ident &&
      [point.ident, point.name, names && names[k]].some(
        (n) => typeof n === "string" && n.trim().toUpperCase() === ident,
      )
    );
  }

  // What the sim gives for a GPS waypoint without a GPS plan, not a
  // waypoint: "0", or with the TDS GTNXi once the avionics are on, "PPOS"
  // for the last and "GARMIN" for the next.
  const NO_GPS_IDENTS = new Set(["0", "PPOS", "GARMIN"]);

  /**
   * A GPS waypoint's ident, a string SimVar, trimmed, in capitals: "" for
   * none, also for one of NO_GPS_IDENTS.
   */
  function gpsIdent(v) {
    const ident = typeof v === "string" ? v.trim().toUpperCase() : "";
    return NO_GPS_IDENTS.has(ident) ? "" : ident;
  }

  /**
   * Point k of a route as the log on the PC names it: by its ident, else
   * as the avionics have it, see namedAs, else its name, else its
   * position.
   * @param {ServerRoute} route
   * @param {string[] | null} names
   */
  function pointName(route, names, k) {
    const point = route.points[k];
    return String(
      point.ident || (names && names[k]) || point.name || position(point),
    );
  }

  /**
   * The heading to steer for a true track with wind, { dir, kt }, at a
   * true airspeed, near p, as magnetic gives it: null too slow for one,
   * below MIN_LIVE_KT, or where the wind is too strong to hold the track.
   */
  function headingFor(track, wind, tas, p) {
    if (!(tas >= MIN_LIVE_KT)) {
      return null;
    }
    const rad = Math.PI / 180;
    const kt = wind && wind.kt > 0 ? wind.kt : 0;
    const sin = (kt * Math.sin((wind.dir - track) * rad)) / tas;
    if (Math.abs(sin) > 1) {
      return null;
    }
    return magnetic(track + Math.asin(sin) / rad, p.lat, p.lon);
  }

  /**
   * Where a position is to a leg from a to b, flat over the leg's length:
   * { nm, along }, its distance to the leg and how far along it, 0 at a,
   * 1 at b.
   */
  function toLeg(p, a, b) {
    const k = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
    const bx = lonApart(a.lon, b.lon) * k;
    const by = b.lat - a.lat;
    const px = lonApart(a.lon, p.lon) * k;
    const py = p.lat - a.lat;
    const len2 = bx * bx + by * by;
    const along = len2 > 0 ? (px * bx + py * by) / len2 : 1;
    const t = Math.max(0, Math.min(1, along));
    const dx = px - t * bx;
    const dy = py - t * by;
    return { nm: Math.sqrt(dx * dx + dy * dy) * 60, along };
  }

  /**
   * Degrees of longitude from a to b, east positive, the short way, as
   * rhumbLine goes: over 180° too.
   */
  function lonApart(a, b) {
    const d = (b - a) % 360;
    return d > 180 ? d - 360 : d < -180 ? d + 360 : d;
  }

  // What pilots are told of a failure of the app's own code, rather than
  // of MSFS's, whose details go to the console.
  const OWN_ERROR_TEXT = "an error of this app";

  /** e, marked as a failure of the app's own code: see OWN_ERROR_TEXT. */
  function ownError(e) {
    const out = e && typeof e === "object" ? e : new Error(String(e));
    out.own = true;
    return out;
  }

  // What pilots are told when reading the aircraft's tanks, stations or
  // weights failed: MSFS's SimVars, or the app's code working on them.
  const READ_ERROR_TEXT = "the aircraft can't be read";

  /** What fn returns, a failure of it marked as one reading the aircraft. */
  function reading(fn) {
    try {
      return fn();
    } catch (e) {
      const out = e && typeof e === "object" ? e : new Error(String(e));
      out.reading = true;
      throw out;
    }
  }

  /**
   * A Sender's facs before a lookup: the sim's facilities at a route's
   * points, by its ID, by the names of its points it first came with,
   * see pointNames, looked up again from retryAt on if not 0, waitMs
   * after the failure before; result is found's once there.
   * @typedef {{ id: string | null, names: (string | undefined)[] | null, found: Promise<FacilitiesFound> | null, retryAt: number, waitMs: number, result: FacilitiesFound | null }} RouteFacilities
   */

  /**
   * No facilities looked up yet: see RouteFacilities.
   * @returns {RouteFacilities}
   */
  function noFacilities() {
    return {
      id: null,
      names: null,
      found: null,
      retryAt: 0,
      waitMs: 0,
      result: null,
    };
  }

  /**
   * SkyDemonConnect's answer to a POST to url, of body, without one for
   * undefined, within ms: its status, and its text, as it is and trimmed,
   * said. Only one proven to be SkyDemonConnect's: another is an error
   * for the pilot, logged by what, the console's name of the request. It
   * throws as fetchWithin does without an answer.
   * @param {string} url
   * @param {string} what
   * @param {number} ms
   * @param {string} [body]
   */
  async function postProven(url, what, ms, body) {
    /** @type {RequestInit} */
    const options = { method: "POST", headers: { [FILE_HEADER]: "1" } };
    if (body !== undefined) {
      options.body = body;
    }
    const asked = await fetchProven(url, options, ms);
    const status = asked.resp.status;
    if (!asked.proven) {
      console.error(
        "[SkyDemonConnect] " +
          what +
          ": HTTP " +
          status +
          " without SkyDemonConnect's proof",
      );
      throw pilotError("another program or an older SkyDemonConnect answers");
    }
    return {
      status,
      ok: asked.resp.ok,
      body: asked.body,
      said: asked.body.trim(),
    };
  }

  /**
   * The error for the pilot of an answer of postProven's that refuses,
   * why as SkyDemonConnect says it, logged by what.
   * @param {{ status: number, said: string }} answer
   * @param {string} what
   */
  function refusedError(answer, what) {
    console.error("[SkyDemonConnect] " + what + ": HTTP " + answer.status);
    return pilotError(answer.said || "SkyDemonConnect refused it");
  }

  /**
   * The JSON of an answer of postProven's: an error for the pilot, where
   * it can't be read, logged by what, or isn't what valid takes.
   * @param {{ body: string }} answer
   * @param {string} what
   * @param {(v: any) => boolean} [valid]
   * @returns {any}
   */
  function answerJson(answer, what, valid) {
    let v;
    try {
      v = JSON.parse(answer.body);
    } catch (e) {
      console.error("[SkyDemonConnect] " + what + ": " + errorText(e));
      throw pilotError("SkyDemonConnect's answer can't be read");
    }
    if (valid && !valid(v)) {
      throw pilotError("SkyDemonConnect's answer can't be read");
    }
    return v;
  }

  /**
   * Asks SkyDemonConnect to open VATSIM's flight plan form or SimBrief's
   * dispatch page, filled in with the newest route, in the PC's browser,
   * or to hand out another route of its file, and says what happened, for
   * the app's page.
   */
  class FileOpener {
    /** @param {() => void} handedOut called once another is, see use */
    constructor(handedOut) {
      this.handedOut = handedOut;
      // canFile: a route to open them with; status says what happened
      // when one was opened. id identifies both the route handed out and
      // the save its other routes belong to. opening holds pending requests
      // by URL and id.
      this.canFile = sdk.Subject.create(false);
      this.status = sdk.Subject.create("");
      this.id = null;
      this.opening = new Map();
      // routes are those of the route's file they can be filled in with,
      // see formRoutesOf, none for a file of one, and picked the number
      // of the one they open with, the route handed out, served, until
      // the pilot picks another, chosen, null for none: see pick. file
      // tells the file they are of, see fileKey.
      /** @type {Subject<ServerFormRoute[]>} */
      this.routes = sdk.Subject.create([]);
      this.picked = sdk.Subject.create(0);
      this.served = 0;
      /** @type {number | null} */
      this.chosen = null;
      this.routesKey = "";
      this.file = "";
      this.revision = "";
      // canUse: the one picked isn't the one handed out, so that it can
      // be, see use, and using is the request to, null without.
      this.canUse = sdk.Subject.create(false);
      /** @type {Promise<void> | null} */
      this.using = null;
      // stale is the status that says that the save asked of is no longer
      // the newest, "" without: it stays as the newest comes, see askToUse.
      this.stale = "";
    }

    /**
     * Takes in the newest route, null without: what VATSIM's form or
     * SimBrief did is of the route it opened with. A route picked stays
     * while its file stays, see fileKey, also as another of it is handed
     * out, e.g. after a landing; a file saved anew, or another, picks
     * none, so that the route handed out opens, as does the one picked
     * handed out as the pilot wanted, see use, so that the forms follow
     * it, and what comes after it.
     * @param {ServerRoute | null} route
     */
    takeIn(route) {
      this.canFile.set(!!route);
      const routes = route ? formRoutesOf(route.formRoutes) : [];
      this.revision = route ? textOf(route.formRevision) : "";
      const file = route ? fileKey(route, routes) : "";
      // A save can change only the flight picked for a form. The ID
      // of the route handed out then stays the same.
      const id = route ? route.id + ":" + file : null;
      if (id !== this.id) {
        this.id = id;
        if (this.status.get() !== this.stale) {
          this.status.set("");
        }
        this.stale = "";
      }
      const key = JSON.stringify(routes);
      if (key !== this.routesKey) {
        this.routesKey = key;
        this.routes.set(routes);
      }
      this.served = route ? route.routeNumber : 0;
      if (
        file !== this.file ||
        (route && route.picked && this.chosen === this.served)
      ) {
        this.file = file;
        this.chosen = null;
      }
      this.showPicked();
    }

    /**
     * Picks the route numbered number of those the forms can be filled in
     * with, see routes, for the next tap on File on VATSIM or Plan in
     * SimBrief; one the file hasn't, nothing. The route handed out picks
     * none: they follow it then, as it changes, e.g. after a landing.
     */
    pick(number) {
      if (this.routes.get().some((r) => r.number === number)) {
        this.chosen = number === this.served ? null : number;
        this.showPicked();
      }
    }

    /** Sets picked and canUse: see the constructor. */
    showPicked() {
      const routes = this.routes.get();
      const picked =
        routes.length === 0
          ? 0
          : this.chosen !== null
            ? this.chosen
            : this.served;
      this.picked.set(picked);
      this.canUse.set(picked > 0 && picked !== this.served);
    }

    /**
     * Asks SkyDemonConnect to hand out the route picked, in place of the
     * one it does, until that is flown: the avionics' route plugin, or
     * this app, then takes it as one saved in SkyDemon now, see
     * routeserver.Server.PickRoute. Its next answer tells it, asked for at
     * once: see takeIn. Nothing while a tap before still asks, or where
     * the route picked is the one handed out.
     */
    use() {
      if (this.using || !this.canUse.get()) {
        return this.using;
      }
      const done = () => {
        this.using = null;
      };
      this.using = this.askToUse().then(done, done);
      return this.using;
    }

    /**
     * use's request, also when it gets no answer: why not, unless another
     * answer has the route meanwhile, as only this one's was lost.
     */
    async askToUse() {
      const number = this.picked.get();
      const { url } = this.forPicked(PICK_URL, "");
      const name = "Route " + number;
      const id = this.id;
      let changed = false;
      this.status.set("");
      try {
        const answer = await postProven(url, name, FETCH_MS);
        if (!answer.ok) {
          changed = answer.status === 409;
          throw refusedError(
            Object.assign({}, answer, { said: reasonOf(answer, number) }),
            name,
          );
        }
      } catch (e) {
        if (this.served !== number) {
          this.status.set(
            name +
              ": not handed out (" +
              pilotText(
                e,
                "SkyDemonConnect didn't answer",
                "no answer in " + FETCH_MS / 1000 + " s",
              ) +
              ")",
          );
          // The file saved again, which the next answer tells, unless one
          // did already.
          this.stale = changed && this.id === id ? this.status.get() : "";
        }
      }
      // Also after a failure: another save may be why, or only the answer
      // was lost.
      this.handedOut();
    }

    /**
     * Send the highlighted route with its file revision, even when
     * following the aircraft. A landing between polls mustn't open a
     * different route from the one named in the status.
     */
    forPicked(url, name) {
      const number = this.picked.get();
      if (number > 0 && number <= MAX_ROUTE && this.revision) {
        url +=
          "?" +
          ROUTE_PARAM +
          "=" +
          number +
          "&" +
          REVISION_PARAM +
          "=" +
          queryValue(this.revision);
      }
      return {
        url,
        name: number > 0 ? name + ", route " + number : name,
        number,
      };
    }

    /**
     * Asks SkyDemonConnect to open VATSIM's flight plan form, filled in
     * with the newest route, in the PC's browser: VATSIM has no way to
     * file from here, the pilot logs in there and files.
     */
    fileOnVatsim() {
      return this.openOnPc(
        VATSIM_URL,
        "VATSIM",
        "log in there, check the plan and file it",
      );
    }

    /**
     * Asks SkyDemonConnect to open SimBrief's dispatch page, filled in
     * with the newest route, in the PC's browser: the pilot signs in to
     * their own SimBrief account there and presses Generate.
     */
    planInSimBrief() {
      return this.openOnPc(
        SIMBRIEF_URL,
        "SimBrief",
        "sign in there, check the plan and press Generate",
      );
    }

    /**
     * Asks SkyDemonConnect, at url, to open name's page in the PC's
     * browser, and says what happened in status, by name, then what
     * the pilot does there, of the route picked, see forPicked. A tap
     * while it asks for the same route asks nothing more; one for a newer
     * route, or another picked, asks, its answer saying what happened,
     * e.g. that the page is being opened.
     */
    openOnPc(form, what, then) {
      const { url, name, number } = this.forPicked(form, what);
      const key = url + " " + this.id;
      const running = this.opening.get(key);
      if (running) {
        return running;
      }
      const done = () => {
        this.opening.delete(key);
      };
      const opening = this.askToOpen(url, name, then, number).then(done, done);
      this.opening.set(key, opening);
      return opening;
    }

    /**
     * openOnPc's request, also when it gets no answer: see fetchWithin.
     * number is the route picked, see forPicked, 0 for none: name says
     * it already, so SkyDemonConnect's reason, e.g. "route 2: not in the
     * file saved last, of 1 route", goes without it.
     */
    async askToOpen(url, name, then, number) {
      // A result for a route since replaced isn't this one's.
      const id = this.id;
      const say = (text) => {
        if (this.id === id) {
          this.status.set(name + ": " + text);
        }
      };
      say("opening on the PC…");
      try {
        const answer = await postProven(url, name, OPEN_MS);
        // Being opened, or just opened, by a tap before or the tray.
        if (answer.status === 429 && answer.said === BEING_OPENED) {
          say("being opened in the PC's browser");
          return;
        }
        if (answer.status === 429 && answer.said === JUST_OPENED) {
          say(
            "opened a moment ago on the PC; if it didn't come up, try" +
              " again in a few seconds",
          );
          return;
        }
        if (!answer.ok) {
          // SkyDemonConnect says why, e.g. "no route saved yet", or that
          // it was opened too often in the last hour.
          throw refusedError(
            Object.assign({}, answer, { said: reasonOf(answer, number) }),
            name,
          );
        }
        say("opened in the PC's browser at " + zuluNow() + "; " + then);
      } catch (e) {
        say(
          "not opened (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " +
                OPEN_MS / 60000 +
                " minutes; if it didn't come up, try again",
            ) +
            ")",
        );
      }
    }
  }

  /**
   * Why SkyDemonConnect refused what answer is of, without its "route 2
   * of 3: " of the route numbered number, 0 for none, as what the app says
   * names it already.
   * @param {{ said: string }} answer
   * @param {number} number
   */
  function reasonOf(answer, number) {
    const said = answer.said || "";
    return number > 0
      ? said.replace(new RegExp("^route " + number + "(?: of \\d+)?: "), "")
      : said;
  }

  /**
   * What tells the file of route, of routes, as formRoutesOf has them,
   * from another, also from itself saved anew: its formRevision, which
   * comes with the routes; a file of one route has neither, and its save
   * time tells it. Keep the pick as airport names arrive, but reset it
   * when the set of available routes changes.
   * @param {ServerRoute} route
   * @param {ServerFormRoute[]} routes
   */
  function fileKey(route, routes) {
    const revision = textOf(route.formRevision) || route.savedAt;
    return revision + ":" + routes.map((r) => r.number).join(",");
  }

  /**
   * v, an answer's routes of its file for the forms, see FileOpener, as
   * { number, name }, those of a whole number from 1 to MAX_ROUTE, each
   * once, with a name, "" for none: none for fewer than two, or for v
   * that isn't a list, e.g. from an older SkyDemonConnect, which sends
   * none.
   * @param {unknown} v
   * @returns {ServerFormRoute[]}
   */
  function formRoutesOf(v) {
    if (!Array.isArray(v)) {
      return [];
    }
    /** @type {ServerFormRoute[]} */
    const out = [];
    for (const r of v) {
      const number = r && typeof r === "object" ? r.number : null;
      if (
        Number.isInteger(number) &&
        number >= 1 &&
        number <= MAX_ROUTE &&
        !out.some((o) => o.number === number)
      ) {
        out.push({ number, name: textOf(r.name) });
      }
    }
    return out.length > 1 ? out : [];
  }

  /**
   * What a route plugin tells, as the last answer had it, as text: by
   * DO_LOAD of the route, by DO_SETUP of the cockpit set-up, see
   * Sender.toldByPlugin.
   * @typedef {{ load: string, setup: string }} ToldByPlugin
   */

  /**
   * Has the route plugin of the avionics do what the pilot taps on the
   * app's page, load the newest route or set up the cockpit: SkyDemonConnect
   * hands it on with the plugin's next request, see
   * routeserver.AskPluginPath.
   */
  class PluginAsker {
    /** @param {(text: string) => void} failed called with why not */
    constructor(failed) {
      this.failed = failed;
      // running are the taps still asking, by what they ask and the
      // route's ID, see ask.
      /** @type {Map<string, Promise<boolean>>} */
      this.running = new Map();
      // asked is what the page says of the last tap of each kind, by
      // DO_LOAD and DO_SETUP, until the plugin tells something else than
      // before it, told, or ASKED_MS after it at until: see saying. Kept
      // until then all the same, taken, as the other's is told by it.
      /** @type {Map<string, { text: string, told: ToldByPlugin, until: number, taken: boolean }>} */
      this.asked = new Map();
    }

    /**
     * What the page says while the plugin was asked to do what, and tells
     * the same as before, told, see Sender.toldByPlugin: "" once it took
     * the tap, or without one. A tap is taken once anything it tells
     * changed; of two within ASKED_MS, whichever it takes first, each by
     * its own, as what the one changed says nothing of the other.
     * @param {string} what
     * @param {ToldByPlugin} told
     */
    saying(what, told) {
      for (const [of, a] of this.asked) {
        if (Date.now() >= a.until) {
          this.asked.delete(of);
        }
      }
      const both = this.asked.size > 1;
      for (const [of, a] of this.asked) {
        const changed = (kind) => told[kind] !== a.told[kind];
        if (changed(of) || (!both && Object.keys(told).some(changed))) {
          a.taken = true;
        }
        a.told = told;
      }
      const asked = this.asked.get(what);
      return asked && !asked.taken ? asked.text : "";
    }

    /**
     * Forgets the taps, as another flight starts: one not asked yet isn't
     * any more.
     */
    forget() {
      this.asked = new Map();
      this.running = new Map();
    }

    /**
     * Asks avionics to do what, one of DO_LOAD and DO_SETUP, of the route
     * of ID id, "" for none; text says so on the page, e.g. "load
     * EDKB-EDFE", told what the plugin tells before it. Nothing while the
     * same tap still asks; another is asked after it, ASK_EVERY_MS later.
     * Returns whether SkyDemonConnect took this one.
     * @param {string} avionics
     * @param {string} what
     * @param {string} id
     * @param {string} text
     * @param {ToldByPlugin} told
     */
    ask(avionics, what, id, text, told) {
      const running = this.running;
      const key = what + "\n" + id;
      const same = running.get(key);
      if (same) {
        return same;
      }
      const others = [...running.values()];
      this.asked.set(what, {
        text: "Asking the " + avionics + " to " + text + "…",
        told,
        until: Date.now() + ASKED_MS,
        taken: false,
      });
      const post = () => this.post(avionics, what, id, text);
      const asking = (
        others.length === 0
          ? post()
          : Promise.all(others)
              .then(() => sleep(ASK_EVERY_MS))
              .then(() => this.running === running && post())
      ).then((asked) => {
        running.delete(key);
        return asked;
      });
      running.set(key, asking);
      return asking;
    }

    /** ask's request, also when it gets no answer. */
    async post(avionics, what, id, text) {
      const said = this.asked.get(what);
      try {
        const answer = await postProven(
          ASK_URL +
            "?" +
            DO_PARAM +
            "=" +
            what +
            (id ? "&" + WANTED_ID_PARAM + "=" + queryValue(id) : ""),
          text,
          FETCH_MS,
        );
        if (!answer.ok) {
          throw refusedError(answer, text);
        }
        return true;
      } catch (e) {
        // Not what the page says of another tap since.
        if (this.asked.get(what) === said) {
          this.asked.delete(what);
        }
        this.failed(
          "The " +
            avionics +
            " wasn't asked to " +
            text +
            " (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " + FETCH_MS / 1000 + " s",
            ) +
            ")",
        );
        return false;
      }
    }
  }

  // ---- Create SkyDemon aircraft ------------------------------------------

  /** A SimVar's number, 0 for none, below 0 or not finite. */
  function simNumber(name, unit) {
    const v = Number(SimVar.GetSimVarValue(name, unit));
    return isFinite(v) && v > 0 ? v : 0;
  }

  /** A SimVar's text as sent to SkyDemonConnect, MAX_SENT_TEXT of it. */
  function sentText(name) {
    return Array.from(simString(name)).slice(0, MAX_SENT_TEXT).join("");
  }

  /**
   * The aircraft loaded in the sim, as SkyDemonConnect makes a SkyDemon
   * aircraft of it, aircraft.Sim's JSON: its title, registration (ATC
   * ID) and ATC model, masses, engine type, fuel, the tanks of the fuel
   * system in use with their capacity, the payload stations with their
   * weights now, the tanks and stations by their loading points' names,
   * see loadingPointNames, and its design speeds, cruise altitude and fuel flow
   * at cruise, of all engines. The sim's units: pounds, gallons, knots
   * and feet; a number it doesn't give is 0.
   * @returns {SimAircraft}
   */
  function simAircraft() {
    const engines = Math.min(
      Math.round(simNumber("NUMBER OF ENGINES", "number")),
      MAX_ENGINES,
    );
    let flow = 0;
    for (let i = 1; i <= engines; i++) {
      flow += simNumber("ESTIMATED FUEL FLOW:" + i, "pounds per hour");
    }
    const tanks = [];
    for (const group of simTanks()) {
      for (const t of group) {
        tanks.push({ name: tankName(t.simvar), gal: t.capacity });
      }
    }
    const capacity = tanks.reduce((sum, t) => sum + t.gal, 0);
    const stations = [];
    const count = Math.min(
      Math.round(simNumber("PAYLOAD STATION COUNT", "number")),
      MAX_STATIONS,
    );
    for (let i = 1; i <= count; i++) {
      stations.push({
        name: stationName(simString("PAYLOAD STATION NAME:" + i)),
        lbs: simNumber("PAYLOAD STATION WEIGHT:" + i, "pounds"),
      });
    }
    const names = loadingPointNames(
      tanks.map((t) => t.name),
      stations.map((s) => s.name),
    );
    tanks.forEach((t, i) => {
      t.name = names.tanks[i];
    });
    stations.forEach((s, i) => {
      s.name = names.stations[i];
    });
    // 0 piston, 1 jet, 2 none, 3 helicopter turbine, 4 unsupported, 5
    // turboprop, 6 electric in MSFS 2024: any other is taken as
    // unsupported.
    const type = Number(SimVar.GetSimVarValue("ENGINE TYPE", "enum"));
    return {
      title: sentText("TITLE"),
      atcId: sentText("ATC ID"),
      atcModel: sentText("ATC MODEL"),
      emptyLbs: simNumber("EMPTY WEIGHT", "pounds"),
      maxGrossLbs: simNumber("MAX GROSS WEIGHT", "pounds"),
      engineType: Number.isInteger(type) && type >= 0 && type <= 6 ? type : 4,
      fuelLbsPerGal: simNumber("FUEL WEIGHT PER GALLON", "pounds"),
      // No more than the tanks taken hold.
      unusableGal: Math.min(
        simNumber("UNUSABLE FUEL TOTAL QUANTITY", "gallons"),
        capacity,
      ),
      tanks,
      stations,
      climbKt: simNumber("DESIGN SPEED CLIMB", "knots"),
      cruiseKt: simNumber("DESIGN SPEED VC", "knots"),
      cruiseAltFt: simNumber("DESIGN CRUISE ALT", "feet"),
      fuelFlowPph: flow,
    };
  }

  /**
   * Asks SkyDemonConnect to make a SkyDemon aircraft of the aircraft in
   * the sim, and says how it went: status what happened, result what it
   * made, as SkyDemonConnect tells it, aircraft.Result's JSON, null
   * without.
   */
  class AircraftCreator {
    constructor() {
      this.status = sdk.Subject.create("");
      /** @type {Subject<AircraftResult | null>} */
      this.result = sdk.Subject.create(null);
      // running is the request running, null without; madeAt when one
      // last made an aircraft, in milliseconds since 1970, and madeText
      // what the page said of it.
      this.running = null;
      this.madeAt = 0;
      this.madeText = "";
    }

    /**
     * Asks SkyDemonConnect to make the aircraft, unless a tap before is
     * asking, or made it within CREATE_AGAIN_MS: a second tap asks
     * nothing, and then says when it was made, so that the tap shows it
     * was taken.
     */
    create() {
      if (this.running) {
        return this.running;
      }
      if (Date.now() - this.madeAt < CREATE_AGAIN_MS) {
        this.status.set(this.madeText + ": see the file there");
        return Promise.resolve();
      }
      const done = () => {
        this.running = null;
      };
      this.running = this.ask().then(done, done);
      return this.running;
    }

    /** create's request, also when it gets no answer: see fetchWithin. */
    async ask() {
      this.result.set(null);
      this.status.set("Creating the SkyDemon aircraft on the PC…");
      try {
        // Read before asking: a failure is the aircraft's, not the PC's.
        const body = reading(() => JSON.stringify(simAircraft()));
        const what = "aircraft";
        const answer = await postProven(AIRCRAFT_URL, what, AIRCRAFT_MS, body);
        if (answer.status === 429 && answer.said === BEING_CREATED) {
          this.status.set("Being created on the PC");
          return;
        }
        if (answer.status === 429 && answer.said === JUST_CREATED) {
          this.status.set("Created a moment ago: see the file on the PC");
          return;
        }
        if (!answer.ok) {
          // SkyDemonConnect says why, e.g. that the sim gives no
          // registration.
          throw refusedError(answer, what);
        }
        const made = answerJson(answer, what);
        this.result.set(made);
        this.madeAt = Date.now();
        this.madeText = "Created on the PC at " + zuluNow();
        this.status.set(this.madeText);
      } catch (e) {
        this.status.set(
          "Not created (" +
            pilotText(
              e,
              e && e.reading
                ? READ_ERROR_TEXT
                : "SkyDemonConnect didn't answer",
              "no answer in " + AIRCRAFT_MS / 1000 + " s",
            ) +
            ")",
        );
      }
    }
  }

  // ---- Measured in flight ------------------------------------------------

  /**
   * What a stretch of steady cruise measured, see Measured.gather: altFt
   * the altitude indicated, to 100 ft, kt the true airspeed, kias the
   * indicated one, gph the fuel burnt in gallons an hour, by what the
   * tanks lost, flowGph the engines' fuel flow meanwhile, 0 without, and
   * minutes how long it took.
   * @typedef {{ altFt: number, kt: number, kias: number, gph: number, flowGph: number, minutes: number }} CruiseLevel
   */

  /**
   * What was planned for the flight flown: its time in seconds and its
   * fuel in the route's unit, each null where not known.
   * @typedef {{ sec: number | null, fuel: number | null }} FlightPlanned
   */

  /**
   * The flight after its landing, as the page sums it up, see landedHtml:
   * planned what the route planned, null unless it was flown, see
   * Measured.arrived; fuelGal the fuel used, null until the engines
   * stop, and where it isn't known; touchdownFpm the rate of descent at
   * the last touchdown, null without; levels the cruise measured; route
   * the one planned is of, else the route followed last, null without one,
   * for its units and its cruise profile; lbsPerGallon the fuel's weight.
   * @typedef {{ planned: FlightPlanned | null, fuelGal: number | null, touchdownFpm: number | null, levels: CruiseLevel[], route: ServerRoute | null, lbsPerGallon: number }} Flown
   */

  /**
   * The fuel on board watched from fob on, in gallons: used is what the
   * engines burnt since, unless changed: fuel was added, or taken out at
   * once.
   */
  class FuelWatch {
    /** @param {number} fob */
    constructor(fob) {
      this.start = fob;
      this.last = fob;
      this.low = fob;
      this.changed = false;
    }

    /**
     * Looks at the fuel on board, fob, sec seconds after the look before,
     * with the engines' flow together in gallons an hour.
     * @param {number} fob
     * @param {number} flow
     * @param {number} sec
     */
    look(fob, flow, sec) {
      const burnt = (flow * sec) / 3600;
      if (
        !Number.isFinite(fob) ||
        fob > this.low + FUEL_TOLERANCE_GAL ||
        this.last - fob > FUEL_DROP_GAL + FUEL_DROP_FLOW * burnt
      ) {
        this.changed = true;
      }
      this.last = fob;
      this.low = Math.min(this.low, fob);
    }

    get used() {
      return this.start - this.last;
    }
  }

  /**
   * A minute of a flight, gathered as the seconds pass: the sums of each
   * figure by the seconds it held, and its lowest and highest altitude.
   */
  class CruiseMinute {
    /** @param {number} fob the fuel on board as it starts */
    constructor(fob) {
      this.fuel = new FuelWatch(fob);
      this.sec = 0;
      this.sums = { alt: 0, tas: 0, ias: 0, flow: 0 };
      this.lowest = Infinity;
      this.highest = -Infinity;
    }

    /** Whether the aircraft held its altitude and nobody changed its fuel. */
    get level() {
      return (
        !this.fuel.changed &&
        this.highest - this.lowest <= 2 * STEADY_FT &&
        this.sums.tas / this.sec >= MIN_LIVE_KT
      );
    }
  }

  /**
   * What the EFB app measures of a flight, in one place, for the flight's
   * summary and the cruise measured: looked at each second after the
   * Tracker, by whose block times a flight starts, lands and ends. It only
   * reads the sim. read is SimVar.GetSimVarValue, or one for tests.
   *
   * The cruise comes from stretches of level flight: minutes of the sim's
   * time, each at one altitude within STEADY_FT, one after the other,
   * whose altitude, true airspeed and fuel flow stay those of the stretch
   * so far. The first of another starts the next stretch. One of
   * CRUISE_MIN_S or more is measured. The climb isn't: its rate hangs on
   * the weight, the power, the speed flown and the air's own rise and
   * fall, none of which a flight holds for long. The levels measured go to
   * SkyDemonConnect once landed, see LevelKeeper.
   */
  class Measured {
    /** @param {(name: string, unit: string) => any} read */
    constructor(read) {
      this.read = read;
      /** @type {Subject<Flown | null>} */
      this.flown = sdk.Subject.create(null);
      /** @type {BlockTimes | null} */
      this.times = null;
      this.startOver();
      // nextFuel watches the fuel since the aircraft moved off for what may
      // be its next flight, at nextFrom, see Blocks.nextOffBlocks.
      /** @type {FuelWatch | null} */
      this.nextFuel = null;
      /** @type {number | null} */
      this.nextFrom = null;
      // touchedBefore is what the sim's note of the last touchdown held in the
      // air, null before that: still of an earlier one, see touchdown.
      /** @type {number | null} */
      this.touchedBefore = null;
      this.keeper = new LevelKeeper();
    }

    /** For a new flight, as its block times start over. */
    startOver() {
      // fuel watches the fuel since the first look with an engine running.
      /** @type {FuelWatch | null} */
      this.fuel = null;
      // last is the look before, null before one; minute the one being
      // gathered; stretch the minutes before it that go together, and
      // levels what the stretches measured.
      /** @type {{ zulu: number, fob: number } | null} */
      this.last = null;
      /** @type {CruiseMinute | null} */
      this.minute = null;
      /** @type {CruiseStretch | null} */
      this.stretch = null;
      /** @type {CruiseStretch[]} */
      this.stretches = [];
      // details is the route followed in the air last, as the page has it.
      /** @type {RouteDetails | null} */
      this.details = null;
      // taken is the one the flight took off with, at its start: still it
      // as another is saved or picked in the air, e.g. the way back.
      /** @type {RouteDetails | null} */
      this.taken = null;
      // landed: it touched down, and more: it climbed away again after
      // that, e.g. after a touch and go, so that this flight is more than
      // a single route's.
      this.landed = false;
      this.more = false;
      this.flown.set(null);
    }

    /**
     * Looks at the aircraft, right after tracker did, with d, the route
     * the page shows as this flight's, null without.
     * @param {Tracker} tracker
     * @param {RouteDetails | null} d
     */
    tick(tracker, d) {
      const blocks = tracker.blocks;
      const t = tracker.times;
      if (!blocks.prev || !blocks.clock) {
        return;
      }
      const { running, onGround } = blocks.prev;
      const zulu = blocks.clock.zulu;
      const fob = this.read("FUEL TOTAL QUANTITY", "gallons");
      // As the pilot sets the sim's clock, the times noted move with it,
      // as the block times do: only what the flight took counts.
      const set = blocks.clockSet;
      if (set) {
        this.nextFrom = withClock(this.nextFrom, set);
        if (this.last) {
          this.last.zulu = timeOfDay(this.last.zulu + set);
        }
      }
      const held = this.nextFuel;
      if (t !== this.times) {
        this.times = t;
        this.startOver();
        // Taken off again with the engines kept running: from where the
        // aircraft moved off, as the block times.
        if (t.takeoff !== null && held) {
          this.fuel = held;
        }
      }
      const before = this.last;
      const sec = before ? secondsBetween(before.zulu, zulu) : 0;
      if (this.fuel && t.engineStop === null) {
        this.fuel.look(fob, tracker.flowNow, sec);
      } else if (!this.fuel && running) {
        this.fuel = new FuelWatch(fob);
      }
      if (blocks.nextOffBlocks === null) {
        this.nextFuel = null;
      } else if (held && this.nextFrom === blocks.nextOffBlocks) {
        held.look(fob, tracker.flowNow, sec);
      } else {
        this.nextFuel = new FuelWatch(fob);
      }
      this.nextFrom = blocks.nextOffBlocks;

      const flying = !onGround && running && blocks.flown;
      if (flying && d && tracker.routeId === d.route.id) {
        this.details = d;
        // Not another that keeps its takeoff, see Tracker.newRoute.
        const other = !!this.taken && this.taken.route.id !== d.route.id;
        if (!other && t.takeoff !== null && tracker.passed[0] === t.takeoff) {
          this.taken = d;
        }
      }
      this.landed = this.landed || t.landing !== null;
      // Not in a bounce, whose touchdown before it may be the last noted.
      if (
        !onGround &&
        this.read("PLANE ALT ABOVE GROUND", "feet") >= TAKEOFF_AGL_FT
      ) {
        this.touchedBefore = this.touchdownFps();
        this.more = this.landed;
      }
      if (!flying || !before || sec > CRUISE_GAP_S) {
        this.endStretch();
      } else if (sec > 0) {
        this.gather(before.fob, fob, tracker.flowNow, sec);
      }
      this.last = { zulu, fob };
      this.sumUp(tracker, zulu);
      this.keeper.tick();
    }

    /**
     * Adds the sec seconds since the look before to the minute, its fuel
     * on board from to fob.
     */
    gather(from, fob, flow, sec) {
      const read = this.read;
      const m = this.minute || new CruiseMinute(from);
      this.minute = m;
      const alt = read("INDICATED ALTITUDE", "feet");
      m.fuel.look(fob, flow, sec);
      m.sec += sec;
      m.sums.alt += alt * sec;
      m.sums.tas += read("AIRSPEED TRUE", "knots") * sec;
      m.sums.ias += read("AIRSPEED INDICATED", "knots") * sec;
      m.sums.flow += flow * sec;
      m.lowest = Math.min(m.lowest, alt);
      m.highest = Math.max(m.highest, alt);
      if (m.sec < CRUISE_MINUTE_S) {
        return;
      }
      this.minute = null;
      if (!m.level) {
        this.stretch = null;
      } else if (this.stretch && this.stretch.takes(m)) {
        this.stretch.add(m);
      } else {
        this.stretch = new CruiseStretch(m);
      }
      const s = this.stretch;
      if (s && s.sec >= CRUISE_MIN_S && !this.stretches.includes(s)) {
        this.stretches.push(s);
      }
    }

    /** The cruise ends here: what was gathered of a minute doesn't count. */
    endStretch() {
      this.minute = null;
      this.stretch = null;
    }

    /**
     * Sums up the flight once it landed for good, see Landed.stayed, not
     * at a touch and go, and the fuel used once its engines stopped, and
     * forgets it as the aircraft flies again.
     * @param {Tracker} tracker
     * @param {number} zulu
     */
    sumUp(tracker, zulu) {
      const t = tracker.times;
      const was = this.flown.get();
      if (t.landing === null) {
        this.flown.set(null);
        return;
      }
      if (!was) {
        const ground = tracker.blocks.ground;
        if (
          ground &&
          ground.stayed &&
          secondsBetween(t.landing, zulu) >= LANDED_S
        ) {
          const levels = this.levels();
          this.keeper.keep(levels);
          const d = this.arrived(tracker);
          this.flown.set({
            planned: d && plannedFor(d, t),
            fuelGal: null,
            touchdownFpm: this.touchdown(),
            levels,
            route: (d || this.details || { route: null }).route,
            lbsPerGallon: this.read("FUEL WEIGHT PER GALLON", "pounds"),
          });
        }
        return;
      }
      if (was.fuelGal === null && t.engineStop !== null) {
        const fuel = this.fuel;
        if (t.takeoff !== null && fuel && !fuel.changed && fuel.used > 0) {
          this.flown.set(Object.assign({}, was, { fuelGal: fuel.used }));
        }
      }
    }

    /**
     * The route the flight was flown by, see taken, null unless from its
     * start to its destination, where the aircraft landed: its start being
     * the flight's own takeoff, and the aircraft not having climbed away
     * from another landing, see more, at a touch and go or after a stop too
     * short for block times of its own, see TURNAROUND_S: the flight is
     * longer than it then. The leg flown tells that it was flown to its
     * end; once another came in the air, only where that isn't its start
     * too.
     * @param {Tracker} tracker
     * @returns {RouteDetails | null}
     */
    arrived(tracker) {
      const d = this.taken;
      if (!d || !d.legs || this.more) {
        return null;
      }
      const pts = d.route.points;
      const end = pts[pts.length - 1];
      const off = distanceM(
        this.read("PLANE LATITUDE", "degrees"),
        this.read("PLANE LONGITUDE", "degrees"),
        end.lat,
        end.lon,
      );
      const toEnd =
        tracker.routeId === d.route.id
          ? tracker.legIndex === pts.length - 1
          : distanceM(pts[0].lat, pts[0].lon, end.lat, end.lon) > NEAR_START_M;
      return toEnd && off <= NEAR_START_M ? d : null;
    }

    /**
     * The rate of descent at the last touchdown, in feet a minute, by the
     * sim's own note of it: null where it has none, or still an earlier
     * one's, e.g. as MSFS moved the aircraft to the ground. UNCONFIRMED in
     * the sim: its sign, left out here, and that it is there within
     * LANDED_S.
     */
    touchdown() {
      const fps = this.touchdownFps();
      const fpm = Math.abs(fps) * 60;
      return fps !== this.touchedBefore && fpm >= 1 && fpm < Infinity
        ? fpm
        : null;
    }

    /** The sim's note of the last touchdown, in feet a second. */
    touchdownFps() {
      return Number(
        this.read("PLANE TOUCHDOWN NORMAL VELOCITY", "feet per second"),
      );
    }

    /**
     * The cruise measured, by altitude: at altitudes within LEVEL_APART_FT
     * of each other the one of the longest stretch, and of more than
     * MAX_LEVELS those.
     * @returns {CruiseLevel[]}
     */
    levels() {
      /** @type {CruiseLevel[]} */
      const out = [];
      this.stretches
        .map((s) => s.measured())
        .filter((l) => l !== null)
        .sort((a, b) => b.minutes - a.minutes)
        .forEach((l) => {
          if (out.every((o) => Math.abs(o.altFt - l.altFt) > LEVEL_APART_FT)) {
            out.push(l);
          }
        });
      return out.slice(0, MAX_LEVELS).sort((a, b) => a.altFt - b.altFt);
    }
  }

  /**
   * What d's route planned for the flight of block times t: the pilot
   * log's totals, in still air, the fuel with the taxi fuel where the
   * aircraft taxied out.
   * @param {RouteDetails} d
   * @param {BlockTimes} t
   * @returns {FlightPlanned}
   */
  function plannedFor(d, t) {
    const fuel = d.legs.fuel;
    const taxi = t.offBlocks === null ? 0 : taxiFuel(d.route);
    return { sec: d.legs.sec, fuel: fuel === null ? null : fuel + taxi };
  }

  /** Minutes of cruise that go together, see Measured, from the first on. */
  class CruiseStretch {
    /** @param {CruiseMinute} first */
    constructor(first) {
      this.sec = 0;
      this.used = 0;
      this.sums = { alt: 0, tas: 0, ias: 0, flow: 0 };
      this.add(first);
    }

    /** Whether m goes on as the stretch so far. */
    takes(m) {
      const mean = (of, name) => of.sums[name] / of.sec;
      const near = (name, share) =>
        Math.abs(mean(m, name) - mean(this, name)) <= share * mean(this, name);
      return (
        Math.abs(mean(m, "alt") - mean(this, "alt")) <= STEADY_FT &&
        near("tas", STEADY_TAS) &&
        near("flow", STEADY_FLOW)
      );
    }

    /** @param {CruiseMinute} m */
    add(m) {
      this.sec += m.sec;
      this.used += m.fuel.used;
      for (const name of Object.keys(this.sums)) {
        this.sums[name] += m.sums[name];
      }
    }

    /**
     * What the stretch measured: null below sea level, which SkyDemon has
     * no level for, and where the tanks lost nothing, e.g.
     * with unlimited fuel, or not what the engines' fuel flow says, by
     * more than FLOW_FACTOR.
     * @returns {CruiseLevel | null}
     */
    measured() {
      const mean = (name) => this.sums[name] / this.sec;
      const gph = (this.used / this.sec) * 3600;
      const flowGph = mean("flow");
      const altFt = Math.round(mean("alt") / 100) * 100;
      if (
        !(altFt >= 0) ||
        !(gph > 0) ||
        (flowGph > 0 &&
          (gph > flowGph * FLOW_FACTOR || gph * FLOW_FACTOR < flowGph))
      ) {
        return null;
      }
      return {
        altFt,
        kt: mean("tas"),
        kias: mean("ias"),
        gph,
        flowGph,
        minutes: Math.floor(this.sec / 60),
      };
    }
  }

  /**
   * Hands the cruise measured to SkyDemonConnect, which keeps it for
   * Create SkyDemon aircraft, see MEASURED_URL: once per landing, and again
   * every KEEP_RETRY_MS while it doesn't answer, KEEP_TRIES times at most.
   * The page doesn't wait for it.
   */
  class LevelKeeper {
    constructor() {
      // body is what is yet to be taken, null without; running: it is
      // being asked; tries how often it was, and at when it may be again,
      // in milliseconds since 1970.
      /** @type {string | null} */
      this.body = null;
      this.running = false;
      this.tries = 0;
      this.at = 0;
    }

    /**
     * levels of the aircraft in the sim to be kept, instead of any before.
     * @param {CruiseLevel[]} levels
     */
    keep(levels) {
      if (levels.length === 0) {
        return;
      }
      /** @type {MeasuredCruise} */
      const post = {
        title: sentText("TITLE"),
        levels: levels.map((l) => ({
          altFt: l.altFt,
          kt: l.kt,
          gph: l.gph,
          minutes: l.minutes,
        })),
      };
      this.body = JSON.stringify(post);
      this.tries = 0;
      this.at = 0;
    }

    /** Asks SkyDemonConnect, where it is time to. */
    tick() {
      if (this.body !== null && !this.running && Date.now() >= this.at) {
        this.running = true;
        this.at = Date.now() + KEEP_RETRY_MS;
        this.tries++;
        this.ask(this.body).then(() => {
          this.running = false;
        });
      }
    }

    /** tick's request, which never throws. */
    async ask(body) {
      let again = true;
      try {
        const answer = await postProven(
          MEASURED_URL,
          "measured",
          KEEP_MS,
          body,
        );
        // Any other refusal stays one, e.g. an older SkyDemonConnect's.
        again = answer.status === 429 || answer.status === 503;
        if (!answer.ok) {
          throw refusedError(answer, "measured");
        }
      } catch (e) {
        console.log(
          "[SkyDemonConnect] the cruise measured wasn't kept on the PC: " +
            errorText(e),
        );
      }
      // Not one measured since.
      if (this.body === body && (!again || this.tries >= KEEP_TRIES)) {
        this.body = null;
      }
    }
  }

  // ---- Import latest SimBrief plan ---------------------------------------

  /**
   * text as a sentence of its own: its first letter capital, a full stop
   * at its end, e.g. SkyDemonConnect's "asked a moment ago: try again in
   * a few seconds".
   */
  function sentence(text) {
    const s = text.trim().replace(/\.$/, "");
    return s.charAt(0).toUpperCase() + s.slice(1) + ".";
  }

  // What the card says of a question not answered within ANSWER_MS.
  const NOT_ANSWERED_TEXT = "Not answered in time: yours is kept.";

  /**
   * Asks SkyDemonConnect to import the pilot's latest SimBrief plan into
   * SkyDemon's routes on the PC, as its tray's Import latest SimBrief plan
   * does, and says how it went in status: what SkyDemonConnect says, the
   * tray's texts, e.g. which file it saved, or that no SimBrief user is
   * set up in its Settings. A plan saved is the newest route: imported
   * is called then, to ask for it at once. Where the pilot changed the
   * plan SimBrief.flightplan holds already, SkyDemonConnect asks whether
   * to replace it instead: question holds its ID while the card asks, for
   * ANSWER_MS, see answer.
   */
  class SimBriefImporter {
    /** @param {() => void} imported */
    constructor(imported) {
      this.status = sdk.Subject.create("");
      /** @type {Subject<string>} */
      this.question = sdk.Subject.create("");
      this.imported = imported;
      // running is the request running, null without; askTimer ends the
      // question after ANSWER_MS, null without, also once it ran out while
      // an answer asked, see send; and busy is whether the last answer was
      // refused as too soon or while another import runs, see send.
      this.running = null;
      /** @type {any} */
      this.askTimer = null;
      this.busy = false;
    }

    /** Asks SkyDemonConnect to import, unless a tap before is asking. */
    import() {
      return this.alone(() => this.ask());
    }

    /**
     * Answers the question asked, replace or keep the pilot's, unless a
     * tap before is asking, or none is asked.
     * @param {boolean} replace
     */
    answer(replace) {
      const ask = this.question.get();
      if (!ask) {
        return this.running || Promise.resolve();
      }
      return this.alone(() => this.send(ask, replace));
    }

    /** Runs request, unless one runs: that one's then. */
    alone(request) {
      if (this.running) {
        return this.running;
      }
      const done = () => {
        this.running = null;
      };
      this.running = request().then(done, done);
      return this.running;
    }

    /** Ends the question asked, if any. */
    endQuestion() {
      if (this.askTimer !== null) {
        clearTimeout(this.askTimer);
        this.askTimer = null;
      }
      this.question.set("");
    }

    /** import's request, also when it gets no answer: see fetchWithin. */
    async ask() {
      this.endQuestion();
      this.status.set("Importing your latest SimBrief plan on the PC…");
      const done = await this.post(IMPORT_URL, "import", "Not imported");
      if (!done) {
        return;
      }
      this.status.set(done.text);
      if (!done.ask) {
        this.imported();
        return;
      }
      this.question.set(done.ask);
      this.askTimer = setTimeout(() => {
        this.askTimer = null;
        // An answer asking says its own, see send.
        if (!this.running) {
          this.question.set("");
          this.status.set(NOT_ANSWERED_TEXT);
        }
      }, ANSWER_MS);
    }

    /**
     * answer's request, of the question ask: a plan saved is the newest
     * route, as import's. The question stays while it asks, and after a
     * refusal as too soon or while another import runs, see busy, so that
     * a tap again answers it, unless its ANSWER_MS ran out meanwhile,
     * which is then said; else it goes.
     * @param {string} ask
     * @param {boolean} replace
     */
    async send(ask, replace) {
      this.status.set(
        replace
          ? "Replacing it with SimBrief's plan on the PC…"
          : "Keeping yours…",
      );
      const done = await this.post(
        ANSWER_URL +
          "?" +
          ASK_PARAM +
          "=" +
          queryValue(ask) +
          "&" +
          REPLACE_PARAM +
          "=" +
          (replace ? "1" : "0"),
        "answer",
        "Not answered",
      );
      if (this.busy && this.askTimer === null) {
        this.endQuestion();
        this.status.set(NOT_ANSWERED_TEXT);
        return;
      }
      if (!this.busy) {
        this.endQuestion();
      }
      if (!done) {
        return;
      }
      this.status.set(done.text);
      if (replace) {
        this.imported();
      }
    }

    /**
     * SkyDemonConnect's answer to a POST to url, for what, the console's
     * name of it, null for none, then said in status: why not, as
     * SkyDemonConnect says it, or why there is no answer, after failed.
     * @param {string} url
     * @param {string} what
     * @param {string} failed
     * @returns {Promise<ImportResult | null>}
     */
    async post(url, what, failed) {
      this.busy = false;
      try {
        const answer = await postProven(url, what, IMPORT_MS);
        if (!answer.ok) {
          // SkyDemonConnect says why, e.g. that no SimBrief user is set
          // up, that one is being imported, or that the routes are off.
          const refused = refusedError(answer, what);
          this.busy = answer.status === 429;
          if (!answer.said) {
            throw refused;
          }
          this.status.set(sentence(answer.said));
          return null;
        }
        return answerJson(
          answer,
          what,
          (v) =>
            !!v &&
            typeof v.text === "string" &&
            !!v.text &&
            (v.ask === undefined || (typeof v.ask === "string" && !!v.ask)),
        );
      } catch (e) {
        this.status.set(
          failed +
            " (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " + IMPORT_MS / 1000 + " s",
            ) +
            ")",
        );
        return null;
      }
    }
  }

  // ---- SkyDemonConnect's notices -----------------------------------------

  /**
   * Shows what SkyDemonConnect tells the pilot while MSFS runs, in place
   * of its tray's balloons, as its answers for the route carry it, see
   * noticesOf: each new one once, as a notification, news for a while, a
   * warning until dismissed, under NOTICE_TITLE. SkyDemonConnect is told
   * the highest ID up to which all were shown, see query, and drops those:
   * so each is shown once, also should the app load anew. One that can't
   * be shown, e.g. without the EFB's notifications, isn't tried again,
   * nor told as shown, nor any after it: the tray tells them once MSFS
   * closes.
   */
  class PcNotices {
    /** @param {(text: string, style: string, title?: string) => unknown} notify */
    constructor(notify) {
      this.notify = notify;
      // seen is the highest ID up to which all were shown, 0 for none;
      // tried those shown or that couldn't be, and shown those shown,
      // above seen.
      this.seen = 0;
      /** @type {Set<number>} */
      this.tried = new Set();
      /** @type {Set<number>} */
      this.shown = new Set();
    }

    /**
     * Shows the notices of an answer not tried yet, the oldest first, and
     * returns whether it showed one.
     * @param {ServerNotice[]} notices
     */
    takeIn(notices) {
      let showed = false;
      let all = true;
      const fresh = notices
        .filter((n) => n.id > this.seen)
        .sort((a, b) => a.id - b.id);
      for (const n of fresh) {
        if (!this.tried.has(n.id)) {
          this.tried.add(n.id);
          const ok = n.warning
            ? this.notify(n.text, "warning", NOTICE_TITLE)
            : this.notify(n.text, "info");
          if (ok) {
            this.shown.add(n.id);
            showed = true;
          }
        }
        all = all && this.shown.has(n.id);
        if (all) {
          this.seen = n.id;
        }
      }
      return showed;
    }

    /**
     * What a poll tells SkyDemonConnect of the notices shown, see
     * routeUrl: seen, "" before one was shown.
     */
    query() {
      return this.seen > 0 ? "&seen=" + queryValue(String(this.seen)) : "";
    }
  }

  // ---- The cockpit set-up's switch ---------------------------------------

  /**
   * A switch of the cockpit set-up on the app's page, of the set-up or,
   * with loads, of the fuel and payload in it, which SkyDemonConnect keeps
   * across flights, for the route plugin too, see CockpitSetup: on as its
   * answers tell it, see takeIn, until a tap turns it over with a POST to
   * SETUP_URL, see toggle. status says what failed, "" while nothing did;
   * changed is called with the switch as SkyDemonConnect then has it.
   */
  class CockpitSwitch {
    /**
     * @param {(on: boolean) => void} changed
     * @param {boolean} [loads]
     */
    constructor(changed, loads) {
      this.param = loads ? SETUP_LOADS_PARAM : SETUP_PARAM;
      this.what = loads
        ? "fuel and payload in the cockpit set-up"
        : "cockpit set-up";
      /** @type {(done: SetupResult) => boolean} */
      this.isOn = (done) => (loads ? done.cockpitLoads : done.cockpitSetup);
      this.on = sdk.Subject.create(true);
      this.status = sdk.Subject.create("");
      this.changed = changed;
      // running is the request running, null without. version counts
      // the taps' requests done, see takeIn.
      /** @type {Promise<void> | null} */
      this.running = null;
      this.version = 0;
    }

    /**
     * Takes the switch as an answer of SkyDemonConnect's has it, to a
     * request asked at version, see version: not of one asked before a
     * tap's request was done, nor while one runs, as SkyDemonConnect may
     * have answered it before the tap.
     */
    takeIn(on, version) {
      if (!this.running && version === this.version && on !== this.on.get()) {
        this.on.set(on);
      }
    }

    /** Turns the switch over, unless a tap before is still asking. */
    toggle() {
      if (this.running) {
        return this.running;
      }
      const done = () => {
        this.running = null;
        this.version++;
      };
      this.running = this.ask(!this.on.get()).then(done, done);
      return this.running;
    }

    /**
     * toggle's request to turn the switch on or off: "Not changed" only
     * where the request failed, not for a fault of the page's as it takes
     * the change, which is logged.
     */
    async ask(on) {
      this.status.set("");
      const what = this.what;
      let now;
      try {
        const answer = await postProven(
          SETUP_URL + "?" + this.param + "=" + (on ? "1" : "0"),
          what,
          FETCH_MS,
        );
        if (!answer.ok) {
          // SkyDemonConnect says why, e.g. that its folder can't be
          // written, or that the routes are off.
          throw refusedError(answer, what);
        }
        now = this.isOn(
          answerJson(
            answer,
            what,
            (v) => !!v && typeof this.isOn(v) === "boolean",
          ),
        );
      } catch (e) {
        this.status.set(
          "Not changed (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " + FETCH_MS / 1000 + " s",
            ) +
            ")",
        );
        return;
      }
      console.log("[SkyDemonConnect] " + what + (now ? " on" : " off"));
      try {
        this.on.set(now);
        this.changed(now);
      } catch (e) {
        console.error(
          "[SkyDemonConnect] " +
            what +
            (now ? " on" : " off") +
            ", not shown: " +
            errorText(e),
        );
      }
    }
  }

  // ---- A tap on a frequency ----------------------------------------------

  // The standby radios a tap on a frequency of the page tunes, by the
  // attribute's word, see freqsHtml: a voice frequency COM1's, a VOR's
  // NAV1's, never an active one, so that nothing changes under the pilot.
  // The events and their Hz as the cockpit set-up's, see comSteps.
  /** @type {Record<string, { key: string, event: string, available: string, radio: string, min: number, max: number, text: (mhz: number) => string }>} */
  const TAPPED_RADIOS = {
    com: {
      key: "com1s",
      event: "K:COM_STBY_RADIO_SET_HZ",
      available: "COM AVAILABLE:1",
      radio: "COM1",
      min: COM_MIN_MHZ,
      max: COM_MAX_MHZ,
      text: comText,
    },
    nav: {
      key: "nav1s",
      event: "K:NAV1_STBY_SET_HZ",
      available: "NAV AVAILABLE:1",
      radio: "NAV1",
      min: NAV_MIN_MHZ,
      max: NAV_MAX_MHZ,
      text: navText,
    },
  };

  /**
   * What the last tap on a frequency did: of, the frequency, as freqsHtml
   * names it, e.g. "com 118.755"; text, what to say of it; warn, whether
   * the aircraft didn't take it.
   * @typedef {{ of: string, text: string, warn: boolean }} Tuned
   */

  /**
   * Tunes a frequency tapped on the page, see freqsHtml, into the standby
   * of COM1 or NAV1, see TAPPED_RADIOS, reads it back, and says so in
   * tuned for TUNED_SHOWN_MS, null else. The newest tap's is said.
   */
  class Tuner {
    /**
     * @param {CockpitSetup} setup the app's, whose read again and set
     * again leave what the pilot tapped, see CockpitSetup.takeOwn.
     */
    constructor(setup) {
      this.setup = setup;
      /** @type {Subject<Tuned | null>} */
      this.tuned = sdk.Subject.create(null);
      // taps counts the taps, and newest is each radio's last, by key.
      this.taps = 0;
      /** @type {Map<string, number>} */
      this.newest = new Map();
    }

    /**
     * Tunes of, the frequency tapped, e.g. "com 118.755". Never fails.
     * @param {string} of
     */
    async tune(of) {
      const [kind, value] = of.split(" ");
      const r = TAPPED_RADIOS[kind];
      const mhz = Number(value);
      if (!r || !(mhz >= r.min && mhz < r.max)) {
        return;
      }
      const tap = ++this.taps;
      this.newest.set(r.key, tap);
      /** @type {(text: string, warn: boolean) => void} */
      const say = (text, warn) => {
        console[warn ? "error" : "log"]("[SkyDemonConnect] tapped: " + text);
        if (tap === this.taps) {
          this.tuned.set({ of, text, warn });
          setTimeout(() => {
            if (tap === this.taps) {
              this.tuned.set(null);
            }
          }, TUNED_SHOWN_MS);
        }
      };
      const what = r.radio + " standby " + r.text(mhz);
      const notTaken = what + " not taken: tune it on the radio";
      try {
        if (!SimVar.GetSimVarValue(r.available, "bool")) {
          say("This aircraft has no " + r.radio, true);
          return;
        }
        this.tuned.set({ of, text: what + "…", warn: false });
        /** @type {SetupStep} */
        const s = {
          key: r.key,
          want: mhz,
          // In whole kHz, as the set-up's.
          set: keySetter(r.event, "Hz", Math.round(mhz * 1000) * 1000),
          group: "",
          part: "",
          label: r.radio + " STBY",
          keeper: "radio",
          what,
          text: r.text,
          line: what,
          notTaken,
        };
        const before = { [r.key]: setupVar(r.key) };
        const active = radioSide(r.key);
        const giveBack = this.setup.takeOwn(r.key, mhz);
        const [read] = setAndRead([s], () => true, readBacks());
        const { got, side } = await read;
        if (
          !stillSet(s, got) &&
          side !== undefined &&
          stillSet(s, side) &&
          side !== active
        ) {
          say(r.radio + " " + r.text(mhz) + ", flipped by you", false);
          return;
        }
        const text = readStep(s, before, got);
        if (s.result === "not") {
          giveBack();
        }
        if (tap !== this.newest.get(r.key)) {
          // The radio holds the next one by now, whatever it took.
          console.log(
            "[SkyDemonConnect] tapped: " + what + ", replaced by the next tap",
          );
          return;
        }
        say(text, s.result !== "set");
      } catch (e) {
        console.error("[SkyDemonConnect] tapped: " + errorText(e));
        say(notTaken, true);
      }
    }
  }

  // ---- The FIS where the aircraft flies ----------------------------------

  /**
   * Whom to call where the aircraft flies, for the page, see
   * fisHtml: the FIS of openAIP's sector there, as SkyDemonConnect
   * answers it, see askFis, asked for in flight only, every FIS_ASK_MS at
   * most: again once the aircraft moved FIS_MOVED_M, or FIS_CLIMBED_FT up
   * or down, or as far as the nearest edge or limit of a sector was, as it
   * may be in another sector then; without one, e.g. without an openAIP key,
   * every FIS_ASK_MS. A request without an answer, e.g. as SkyDemonConnect
   * starts again, is sent once more after FIS_RETRY_MS, and the FIS found
   * stays meanwhile, up to FIS_KEEP_M from where it was. None until it is
   * answered, on the ground, and where the last answer had none. Never
   * fails.
   */
  class FlightFis {
    constructor() {
      // asked is where the FIS found was asked for, { lat, lon, ft, m,
      // upFt }, m how far, and upFt how far up or down, until it is asked
      // for again, null for none found;
      // askedAt when it last was, null for never in this flight, of the
      // app's flight; retried: it is, or was, sent once more after one
      // without an answer; and asking counts the asks.
      /** @type {{ lat: number, lon: number, ft: number, m: number, upFt: number } | null} */
      this.asked = null;
      /** @type {number | null} */
      this.askedAt = null;
      this.retried = false;
      this.flight = 0;
      this.asking = 0;
      /** @type {AreaFis | null} */
      this.fis = null;
    }

    /**
     * The FIS for the aircraft at p, ft above the sea, in flight or not,
     * in flight, the app's, asked for again where it is time: null for
     * none.
     * @param {{ lat: number, lon: number }} p
     * @param {number} ft
     * @param {boolean} aloft
     * @param {number} flight
     * @returns {AreaFis | null}
     */
    here(p, ft, aloft, flight) {
      if (flight !== this.flight) {
        this.flight = flight;
        this.asking++;
        this.fis = null;
        this.asked = null;
        this.askedAt = null;
        this.retried = false;
      }
      if (!aloft || !onGlobe(p) || !Number.isFinite(ft)) {
        return null;
      }
      const now = Date.now();
      const a = this.asked;
      if (
        (this.askedAt === null || now - this.askedAt >= FIS_ASK_MS) &&
        (!a ||
          distanceM(p.lat, p.lon, a.lat, a.lon) >= a.m ||
          Math.abs(ft - a.ft) >= a.upFt)
      ) {
        this.askedAt = now;
        this.ask(p, ft, now);
      }
      return this.fis;
    }

    /** Asks for the FIS at p, ft above the sea, at now, see here. */
    async ask(p, ft, now) {
      const n = ++this.asking;
      const found = await askFis(
        "the aircraft in flight",
        p,
        "&alt=" + Math.round(ft),
      );
      if (n !== this.asking) {
        return;
      }
      if (found === undefined) {
        this.retried = !this.retried;
        if (this.retried) {
          this.askedAt = now - FIS_ASK_MS + FIS_RETRY_MS;
        }
        const a = this.asked;
        if (a && distanceM(p.lat, p.lon, a.lat, a.lon) > FIS_KEEP_M) {
          this.fis = null;
          this.asked = null;
        }
        return;
      }
      this.retried = false;
      this.fis = found && { mhz: found.mhz, name: found.name };
      this.asked = found && {
        lat: p.lat,
        lon: p.lon,
        ft,
        m: Math.min(FIS_MOVED_M, found.edgeNm * METERS_PER_NM),
        upFt: Math.min(FIS_CLIMBED_FT, found.limitFt),
      };
    }
  }

  // ---- The sim's METARs, for GDL90 ---------------------------------------

  // A station's code, as SkyDemonConnect takes it, see fisb.NewMETAR: 4
  // letters and digits, with a letter.
  const STATION = /^(?=[0-9]*[A-Z])[A-Z0-9]{4}$/;

  /**
   * Hands SkyDemonConnect the sim's METARs while it wants them, as its
   * answers tell, see tick, which it sends on with GDL90 as FIS-B: of the
   * route's aerodromes, of its alternate's, and of up to WEATHER_NEAR
   * stations, looked up at the airports nearest the aircraft within
   * WEATHER_NEAR_M, see lookUpNear, each by the station its METAR names,
   * with where its airport lies, see place, MAX_METARS at most, with the
   * sim's flight they are of; every WEATHER_MS, and as the route or the
   * flight changes, WEATHER_RETRY_MS later again where they didn't go, also
   * as they came too soon after the last, WEATHER_MS later where
   * SkyDemonConnect took too many in the last hour, TOO_MANY_METARS.
   * Keeps those it placed for the page's line of the nearest METAR, see
   * nearest, and looks up those of the airports nearest the aircraft
   * itself every NEAREST_METAR_MS for it, also while SkyDemonConnect
   * wants none, see gather. loader is the sim's facility loader, made
   * later. Never fails.
   * @param {() => FacilityLoader} loader
   */
  class SimWeather {
    constructor(loader) {
      this.loader = loader;
      // key is what the METARs were last handed over for, of the set, the
      // flights and the route, its alternates and airports, which come
      // once SkyDemonConnect has the sim's airports, at, null for none,
      // also once they didn't go;
      // running the hand-over running, null without; retryAt when one
      // may run again after one that failed, 0 for at once.
      /** @type {string | null} */
      this.key = null;
      this.at = 0;
      this.retryAt = 0;
      /** @type {Promise<void> | null} */
      this.running = null;
      // flight is the app's flight the positions below are of; session
      // and found the search, each search reporting what changed since
      // its last, found the ICAOs it found, by icaoKey, each with where
      // its airport lies, null until looked up, see nearby; places where
      // the airports of stations lie, by their codes, as found, see
      // place. The SDK has no way to end a search session, each kept for
      // good: one goes on across flights, a new one only where a search
      // failed.
      /** @type {number | null} */
      this.flight = null;
      /** @type {NearestSearchSession | null} */
      this.session = null;
      /** @type {Map<string, NearAirport>} */
      this.found = new Map();
      /** @type {Map<string, AirportPlace>} */
      this.places = new Map();
      // kept are the METARs looked up in this flight that were placed,
      // for the page's line of the nearest, see keep, keptAt when they
      // were last looked up, 0 for never, also by a lookup that found
      // none, or failed. searchFailed: the search nearby failed last,
      // see nearby and gather.
      /** @type {KeptMETAR[]} */
      this.kept = [];
      this.keptAt = 0;
      this.searchFailed = false;
      // noneAt is when the notes of a hand-over without METARs last went,
      // see tellNone, 0 for never, and noneOf the set and the sim's
      // flight they went for; nearNoted the notes of gatherNear logged
      // last, but for the count found, see FOUND_COUNT.
      this.noneAt = 0;
      this.noneOf = "";
      this.nearNoted = "";
    }

    /**
     * Starts flight, the app's, where it is another: where the airports
     * lie is looked up anew in each, and the METARs kept are dropped.
     * @param {number} flight
     */
    forFlight(flight) {
      if (flight === this.flight) {
        return;
      }
      this.flight = flight;
      for (const a of this.found.values()) {
        a.at = null;
      }
      this.places.clear();
      this.kept = [];
      this.keptAt = 0;
    }

    /**
     * Hands over the METARs, with an answer of SkyDemonConnect's whose
     * set, see weatherSetOf, says whether it wants them, 0 for not, and
     * changes as it dropped those it kept, of route, null for none, in the
     * app's flight, and simFlight, the sim's, as the answer tells it,
     * null for none: unless they went for the same within WEATHER_MS,
     * while a hand-over runs, or before retryAt, which an answer that
     * doesn't want them ends. Returns that hand-over, null for none.
     * @param {number} set
     * @param {ServerRoute | null} route
     * @param {number} flight
     * @param {number | null} simFlight
     */
    tick(set, route, flight, simFlight) {
      if (set === 0 || simFlight === null) {
        this.key = null;
        this.retryAt = 0;
        return null;
      }
      const key = JSON.stringify([
        set,
        flight,
        simFlight,
        route ? route.id : "",
        (route && route.alternates) || [],
        (route && route.airports) || [],
      ]);
      if (
        this.running ||
        Date.now() < this.retryAt ||
        (key === this.key && Date.now() - this.at < WEATHER_MS)
      ) {
        return null;
      }
      this.forFlight(flight);
      this.key = key;
      this.at = Date.now();
      const done = () => {
        this.running = null;
      };
      this.running = this.handOver(route, flight, simFlight, set).then(
        done,
        done,
      );
      return this.running;
    }

    /**
     * Looks up the METARs of route and nearby, keeps them for the app's
     * flight, see keep, and posts them, of simFlight: where that fails, also where it found none, e.g. as the
     * sim's weather isn't loaded yet, or the answer isn't
     * SkyDemonConnect's, they go again after retryAt. How the lookups
     * went, see roundNotes, goes with them, for SkyDemonConnect's log,
     * which tells it as it changes, also without METARs, see tellNone.
     * @param {ServerRoute | null} route
     * @param {number} flight
     * @param {number} simFlight
     * @param {number} set The weather set at the start of the lookup,
     * so a late answer cannot enter another session's flight of the same
     * number.
     */
    async handOver(route, flight, simFlight, set) {
      let tooMany = false;
      try {
        const { metars, notes } = await this.collect(route);
        this.keep(metars, flight);
        if (metars.length === 0) {
          this.key = null;
          this.retryAt = Date.now() + WEATHER_RETRY_MS;
          console.log("[SkyDemonConnect] weather: no METAR of the sim's");
          await this.tellNone(set, simFlight, notes);
          return;
        }
        const asked = await postMETARs(set, simFlight, metars, notes);
        // The sim reconnected during the lookup. The next poll has
        // the new weather set, so it can start a fresh lookup at once.
        if (asked.resp.status === 409) {
          this.key = null;
          this.retryAt = 0;
          return;
        }
        tooMany =
          asked.resp.status === 429 && asked.body.trim() === TOO_MANY_METARS;
        if (!asked.resp.ok) {
          throw new Error(
            "HTTP " + asked.resp.status + " " + asked.body.trim(),
          );
        }
        console.log(
          "[SkyDemonConnect] weather: " + metars.map((m) => m.ident).join(", "),
        );
        this.retryAt = 0;
      } catch (e) {
        this.key = null;
        this.retryAt = Date.now() + (tooMany ? WEATHER_MS : WEATHER_RETRY_MS);
        console.error("[SkyDemonConnect] weather: " + errorText(e));
      }
    }

    /**
     * Posts notes, how the lookups of a hand-over that found no METAR
     * went, see roundNotes, without METARs, of simFlight and set, for
     * SkyDemonConnect's log, as that tells why: once every WEATHER_MS at
     * most, see noneAt, as the hand-over goes again every
     * WEATHER_RETRY_MS, and SkyDemonConnect takes a few an hour, but at
     * once for another set or flight of the sim's, whose first it logs
     * anew. Where that fails, it is logged, but a 409 of a set that
     * changed meanwhile, and the hand-over's retry stays as it is.
     * @param {number} set
     * @param {number} simFlight
     * @param {string} notes
     */
    async tellNone(set, simFlight, notes) {
      const of = set + " " + simFlight;
      if (of === this.noneOf && Date.now() - this.noneAt < WEATHER_MS) {
        return;
      }
      this.noneAt = Date.now();
      this.noneOf = of;
      try {
        const asked = await postMETARs(set, simFlight, [], notes);
        if (!asked.resp.ok && asked.resp.status !== 409) {
          throw new Error(
            "HTTP " + asked.resp.status + " " + asked.body.trim(),
          );
        }
      } catch (e) {
        console.error("[SkyDemonConnect] weather: notes: " + errorText(e));
      }
    }

    /**
     * The METARs of route's aerodromes, then of its alternate's, see
     * ServerRoute.alternates, then of the airports nearby, see lookUp,
     * looked up for WEATHER_ROUND_MS at most, then placed, see place:
     * those that failed are logged, in one line. With them, how the
     * lookups went, see roundNotes.
     * @param {ServerRoute | null} route
     * @returns {Promise<{ metars: SimMETAR[], notes: string }>}
     */
    async collect(route) {
      const loader = this.loader();
      /** @type {string[]} */
      const idents = [];
      for (const [i, p] of route ? route.points.entries() : []) {
        const code = (route && route.airports && route.airports[i]) || p.ident;
        if (p.aerodrome && code && !idents.includes(code)) {
          idents.push(code);
        }
      }
      for (const code of (route && route.alternates) || []) {
        if (AIRPORT_IDENT.test(code) && !idents.includes(code)) {
          idents.push(code);
        }
      }
      const round = newRound(WEATHER_ROUND_MS);
      /** @type {SimMETAR[]} */
      const out = [];
      await this.lookUp(loader, idents, out, round);
      await this.place(loader, out, round);
      if (round.failed.length > 0) {
        console.log(
          "[SkyDemonConnect] weather: no METAR of " +
            round.failed.join(", ") +
            ": " +
            round.why,
        );
      }
      return { metars: out, notes: roundNotes(round) };
    }

    /**
     * Places each METAR of out where its station's airport lies, see
     * SimMETAR: of places, by its code, else looked up, see airportPlace,
     * all at once, in what is left of round, SEARCH_MS at most, none once
     * it is over, and kept in places. So SkyDemonConnect sends each from a
     * ground station there, which SkyDemon shows, and those not placed,
     * which are logged, in one line, but where quiet, from the flight's;
     * those are looked up again the next time.
     * @param {FacilityLoader} loader
     * @param {SimMETAR[]} out
     * @param {METARRound} round
     * @param {boolean} [quiet]
     */
    async place(loader, out, round, quiet) {
      const left = Math.min(SEARCH_MS, round.end - Date.now());
      const missing = out.filter((m) => !this.places.has(m.ident));
      if (left > 0) {
        await Promise.all(
          missing.map(async (m) => {
            const at = await airportPlace(loader, airportIcao(m.ident), left);
            if (at) {
              this.places.set(m.ident, at);
            }
          }),
        );
      }
      /** @type {string[]} */
      const unplaced = [];
      for (const m of out) {
        const at = this.places.get(m.ident);
        if (at) {
          m.lat = at.lat;
          m.lon = at.lon;
        } else {
          unplaced.push(m.ident);
        }
      }
      if (unplaced.length > 0 && !quiet) {
        console.log(
          "[SkyDemonConnect] weather: no position of " +
            unplaced.join(", ") +
            (left > 0 ? "" : ": no time left") +
            ", from the flight's ground station",
        );
      }
    }

    /**
     * Adds to out the METARs of the airports of idents, then of the
     * airports nearby, nearest first, see nearby, as addMETAR adds them:
     * of the WEATHER_NEAR nearest of those whose METAR is of a station not
     * yet among them, of the WEATHER_LOOKUPS nearest looked up at most, as
     * most small airfields have none; none looked up, nor searched for,
     * once round is over. round notes how each went, see roundNotes: of
     * the airports of idents, those without a METAR of their own.
     * @param {FacilityLoader} loader
     * @param {string[]} idents
     * @param {SimMETAR[]} out
     * @param {METARRound} round
     */
    async lookUp(loader, idents, out, round) {
      for (const code of idents) {
        round.stop = stopText(out, round);
        if (round.stop) {
          return;
        }
        const got = await addMETAR(out, loader, code, round);
        if (got.what !== OWN_METAR) {
          round.route.push(code + " " + got.what);
        }
      }
      round.stop = stopText(out, round);
      if (round.stop) {
        return;
      }
      await lookUpNear(
        loader,
        await this.nearby(loader, round),
        idents,
        out,
        round,
        WEATHER_NEAR,
        WEATHER_LOOKUPS,
      );
    }

    /**
     * Keeps the METARs of out that were placed, see place, for the page's
     * line of the nearest, see nearest, with their stations' names, of
     * the app's flight, none of another, should a lookup end in the
     * next, which neither lets begin while it runs: each in place of the one of its station kept, the
     * others kept on, but those older than NEAREST_KEEP_MS, and, beyond
     * NEAREST_KEPT, the farthest from the aircraft, or without its
     * position, the oldest. So a lookup that found fewer, or none, drops
     * none found before.
     * @param {SimMETAR[]} out
     * @param {number} flight
     */
    keep(out, flight) {
      if (flight !== this.flight) {
        return;
      }
      const now = Date.now();
      /** @type {Map<string, KeptMETAR>} */
      const kept = new Map();
      for (const k of this.kept) {
        if (now - k.seen < NEAREST_KEEP_MS) {
          kept.set(k.ident, k);
        }
      }
      for (const m of out) {
        const at = this.places.get(m.ident);
        if (at) {
          kept.set(m.ident, {
            ident: m.ident,
            name: at.name,
            text: m.text,
            lat: at.lat,
            lon: at.lon,
            seen: now,
          });
        }
      }
      let all = Array.from(kept.values());
      if (all.length > NEAREST_KEPT) {
        const p = planePosition();
        /** @type {(k: KeptMETAR) => number} */
        const far = onGlobe(p)
          ? (k) => distanceM(p.lat, p.lon, k.lat, k.lon)
          : (k) => now - k.seen;
        all = all
          .map((k) => ({ k, far: far(k) }))
          .sort((a, b) => a.far - b.far)
          .slice(0, NEAREST_KEPT)
          .map((x) => x.k);
      }
      this.kept = all;
      this.keptAt = now;
    }

    /**
     * Looks up the METARs of the airports nearest the aircraft for the
     * page's line of the nearest, see nearest, in the app's flight: every
     * NEAREST_METAR_MS since they were last looked up, also by a
     * hand-over, see keep, WEATHER_MS after a search nearby that failed;
     * not while a hand-over runs, nor while one of these does, which tick
     * waits for, and only then of another flight, see forFlight, as tick
     * does, so that neither writes into the next what it found in the
     * last. Returns that lookup, null for none. Never fails, and never
     * posts them to SkyDemonConnect.
     * @param {number} flight
     */
    gather(flight) {
      if (this.running) {
        return null;
      }
      this.forFlight(flight);
      const every = this.searchFailed ? WEATHER_MS : NEAREST_METAR_MS;
      if (Date.now() - this.keptAt < every) {
        return null;
      }
      // Also where it fails: again a minute later, not with each tick.
      this.keptAt = Date.now();
      const done = () => {
        this.running = null;
      };
      this.running = this.gatherNear(flight)
        .catch((e) => {
          console.error("[SkyDemonConnect] nearest METAR: " + errorText(e));
        })
        .then(done);
      return this.running;
    }

    /**
     * The METARs of up to NEAREST_NEAR stations, looked up at the airports
     * nearest the aircraft, see nearby, each station once, see addMETAR, of
     * the NEAREST_LOOKUPS nearest looked up at most, as most small
     * airfields have none, for NEAREST_ROUND_MS at most, placed, see place,
     * and kept for flight: those that failed, or weren't placed, left out,
     * unlogged, as this runs every NEAREST_METAR_MS, as is a search that
     * failed as the last did. How the lookups went, see roundNotes, is
     * logged as it changes but for the count found, see FOUND_COUNT, which
     * changes as the aircraft flies, nearly each round, and is logged only
     * with another change; to the console only: it goes to SkyDemonConnect
     * with no request, which a hand-over's notes, of the same airports and
     * more, do while it wants the METARs.
     * @param {number} flight
     */
    async gatherNear(flight) {
      const loader = this.loader();
      const round = newRound(NEAREST_ROUND_MS);
      /** @type {SimMETAR[]} */
      const out = [];
      await lookUpNear(
        loader,
        await this.nearby(loader, round, true),
        [],
        out,
        round,
        NEAREST_NEAR,
        NEAREST_LOOKUPS,
      );
      await this.place(loader, out, round, true);
      this.keep(out, flight);
      const notes = roundNotes(round);
      const noted = notes.replace(FOUND_COUNT, "");
      if (noted !== this.nearNoted) {
        this.nearNoted = noted;
        console.log("[SkyDemonConnect] nearest METAR: lookups: " + notes);
      }
    }

    /**
     * The METAR kept, see keep, of the station nearest p, the aircraft's
     * position, within NEAREST_METAR_M, with how far it is, in metres:
     * null without one, kept for NEAREST_KEEP_MS at most, or without p,
     * see onGlobe.
     * @param {{ lat: number, lon: number }} p
     * @returns {NearestMETAR | null}
     */
    nearest(p) {
      if (!onGlobe(p)) {
        return null;
      }
      // Not one kept longer than NEAREST_KEEP_MS, as keep drops them:
      // with the engines off no lookup runs, which would.
      const now = Date.now();
      /** @type {NearestMETAR | null} */
      let best = null;
      for (const k of this.kept) {
        if (now - k.seen >= NEAREST_KEEP_MS) {
          continue;
        }
        const m = distanceM(p.lat, p.lon, k.lat, k.lon);
        if (m <= NEAREST_METAR_M && (!best || m < best.m)) {
          best = { ident: k.ident, name: k.name, text: k.text, m };
        }
      }
      return best;
    }

    /**
     * The codes of the airports nearest the aircraft within
     * WEATHER_NEAR_M, nearest first, of AIRPORT_IDENT: the WEATHER_SEARCH
     * nearest of those nearClasses lets the sim's search find, by a search
     * kept, each by where its airport lies, looked up once a flight,
     * those whose lookup failed last, in the order found; where each lies
     * goes to places too, by its code. The search and the lookups each
     * within what is left of round, SEARCH_MS at most; none with less
     * than WEATHER_NEARBY_MIN_MS left, before the search's start or after
     * it, which keeps it for the next round. None where the search fails,
     * which is logged, but where quiet as it failed the last time too,
     * see searchFailed. round notes how many it found, those not located,
     * and why it searched none, see roundNotes.
     * @param {FacilityLoader} loader
     * @param {METARRound} round
     * @param {boolean} [quiet]
     * @returns {Promise<string[]>}
     */
    async nearby(loader, round, quiet) {
      const p = planePosition();
      if (!onGlobe(p)) {
        round.stop = "no search nearby: no position of the aircraft";
        return [];
      }
      const left = () =>
        Math.max(0, Math.min(SEARCH_MS, round.end - Date.now()));
      if (left() < WEATHER_NEARBY_MIN_MS) {
        round.stop = "no search nearby: time up";
        return [];
      }
      try {
        let session = this.session;
        if (!session) {
          session = /** @type {NearestSearchSession} */ (
            await within(
              Promise.resolve(
                searchesValues(loader)
                  ? loader.startNearestSearchSessionWithIcaoStructs(
                      sdk.FacilitySearchType.Airport,
                    )
                  : loader.startNearestSearchSession(
                      sdk.FacilitySearchType.Airport,
                    ),
              ),
              left(),
            )
          );
          nearClasses(session);
          this.session = session;
        }
        // Kept for the next round: too little time left for its search.
        if (left() < WEATHER_NEARBY_MIN_MS) {
          round.stop = "no search nearby: time up";
          return [];
        }
        const diff = await within(
          session.searchNearest(p.lat, p.lon, WEATHER_NEAR_M, WEATHER_SEARCH),
          left(),
        );
        for (const icao of diff.removed || []) {
          this.found.delete(icaoKey(icao));
        }
        for (const icao of diff.added || []) {
          const key = icaoKey(icao);
          if (!this.found.has(key)) {
            this.found.set(key, { icao, at: null });
          }
        }
        this.searchFailed = false;
      } catch (e) {
        this.session = null;
        this.found.clear();
        if (!quiet || !this.searchFailed) {
          console.error(
            "[SkyDemonConnect] weather: no airports nearby: " + errorText(e),
          );
        }
        this.searchFailed = true;
        round.stop = "no search nearby: failed (" + whyText(e) + ")";
        return [];
      }
      const found = Array.from(this.found.values());
      const ms = left();
      if (ms > 0) {
        await Promise.all(
          found.filter((a) => !a.at).map((a) => locate(loader, a, ms)),
        );
      }
      for (const a of found) {
        if (a.at) {
          this.places.set(icaoIdent(a.icao), a.at);
        }
      }
      const near = found
        .map((a) => ({
          code: icaoIdent(a.icao),
          m: a.at ? distanceM(p.lat, p.lon, a.at.lat, a.at.lon) : Infinity,
        }))
        .filter((a) => AIRPORT_IDENT.test(a.code))
        .sort((a, b) => a.m - b.m);
      round.found = near.length;
      for (const a of near) {
        if (a.m === Infinity) {
          round.unlocated.add(a.code);
        }
      }
      return near.map((a) => a.code);
    }
  }

  /**
   * Where an airport lies, in degrees, north and east positive, and its
   * name, as the sim has it, see simText, "" for none.
   * @typedef {{ lat: number, lon: number, name: string }} AirportPlace
   */

  /**
   * An airport the weather's search found, by its ICAO, a V1 string or an
   * IcaoValue, and where it lies, null until looked up.
   * @typedef {{ icao: unknown, at: AirportPlace | null }} NearAirport
   */

  /**
   * A METAR kept for the page's line of the nearest, see SimWeather.keep:
   * its station, the name of the station's airport, "" for none, its
   * text, where the airport lies, and when it was looked up, by
   * Date.now.
   * @typedef {{ ident: string, name: string, text: string, lat: number, lon: number, seen: number }} KeptMETAR
   */

  /**
   * The METAR of the station nearest the aircraft, see
   * SimWeather.nearest: its station, the name of its airport, "" for
   * none, its text, and how far it is, in metres.
   * @typedef {{ ident: string, name: string, text: string, m: number }} NearestMETAR
   */

  // The runway surfaces the SDK counts as hard, see RunwayUtils, but
  // Paint, whose bit, 32, no mask of the sim's has.
  const HARD_SURFACES = [
    "Asphalt",
    "Bituminous",
    "Brick",
    "Concrete",
    "Ice",
    "Macadam",
    "Planks",
    "SteelMats",
    "Tarmac",
    "Urban",
  ];

  // Whether nearClasses failed: once in the log is enough.
  let classesFailed = false;

  /**
   * Lets the weather's nearest-airport search session find only airports
   * with a runway of HARD_SURFACES, by its extended filter, not closed
   * ones, private ones too, e.g. military, which may have a METAR, but
   * not grass, gravel or water runways only, nor heliports, which hardly
   * ever have one: so the WEATHER_SEARCH nearest reach farther. Without
   * the extended filter, of an older SDK, or where it throws, by the
   * airports' classes: those with a hard runway, not private ones, which
   * may have any. A session without either, or where both throw,
   * searches airports of any kind.
   */
  function nearClasses(session) {
    const s = /** @type {any} */ (session);
    const surfaces = sdk.RunwaySurfaceType;
    const classes = sdk.AirportClass;
    let hard = false;
    if (surfaces && typeof s.setExtendedAirportFilters === "function") {
      let mask = 0;
      for (const name of HARD_SURFACES) {
        mask |= 1 << surfaces[name];
      }
      // Any approach, towered or not, as the SDK's defaults, and any
      // runway's length.
      hard = filterNear(() =>
        s.setExtendedAirportFilters(mask, 0x7fffffff, 3, 0),
      );
    }
    if (classes && typeof s.setAirportFilter === "function") {
      const mask =
        (1 << classes.HardSurface) | (hard ? 1 << classes.Private : 0);
      filterNear(() => s.setAirportFilter(false, mask));
    }
  }

  /**
   * Sets a filter of nearClasses by set: whether it did, the first that
   * throws logged.
   * @param {() => void} set
   */
  function filterNear(set) {
    try {
      set();
      return true;
    } catch (e) {
      if (!classesFailed) {
        classesFailed = true;
        console.error(
          "[SkyDemonConnect] weather: an airport filter failed, the " +
            "nearest airports searched may be of any kind: " +
            errorText(e),
        );
      }
      return false;
    }
  }

  /**
   * Looks up where a, an airport the weather's search found, lies, by its
   * facility of the sim's, its data beyond that left out, within ms: a
   * stays not known where that fails, last, see nearby, and is looked up
   * again the next time.
   * @param {FacilityLoader} loader
   * @param {NearAirport} a
   * @param {number} ms
   */
  async function locate(loader, a, ms) {
    a.at = await airportPlace(loader, a.icao, ms);
  }

  /**
   * Where the airport of icao, a V1 string or an IcaoValue, lies, and its
   * name, by its facility of the sim's, its data beyond that left out,
   * within ms: null where that fails, or it lies nowhere on the globe,
   * see onGlobe.
   * @param {FacilityLoader} loader
   * @param {unknown} icao
   * @param {number} ms
   * @returns {Promise<AirportPlace | null>}
   */
  async function airportPlace(loader, icao, ms) {
    const flags = sdk.AirportFacilityDataFlags;
    const fac = await within(
      Promise.resolve().then(() =>
        facility(
          loader,
          sdk.FacilityType.Airport,
          icao,
          flags ? flags.Minimal : undefined,
        ),
      ),
      ms,
    ).catch(() => null);
    return fac && onGlobe(fac)
      ? { lat: fac.lat, lon: fac.lon, name: simText(fac.name) }
      : null;
  }

  /**
   * The ident of an airport's ICAO, as the weather's search finds it: of
   * a V1 string, type, region and airport, 7 characters, before it, or of
   * an IcaoValue.
   */
  function icaoIdent(icao) {
    return typeof icao === "string"
      ? icao.substring(7).trim()
      : String((icao && /** @type {any} */ (icao).ident) || "").trim();
  }

  /**
   * Posts metars, the sim's, of simFlight, to SkyDemonConnect, as looked
   * up for set, see SimWeather.handOver, with notes, how the lookups went,
   * see roundNotes, as WEATHER_NOTES_PARAM, for its log: its answer, of
   * fetchProven, which fails without SkyDemonConnect's proof.
   * @param {number} set
   * @param {number} simFlight
   * @param {SimMETAR[]} metars
   * @param {string} notes
   */
  async function postMETARs(set, simFlight, metars, notes) {
    const tell = notes
      ? "&" + WEATHER_NOTES_PARAM + "=" + queryValue(notes)
      : "";
    const asked = await fetchProven(
      WEATHER_URL + "?" + WEATHER_SET_PARAM + "=" + set + tell,
      {
        method: "POST",
        headers: { [FILE_HEADER]: "1" },
        body: JSON.stringify({ metars, simFlight }),
      },
      FETCH_MS,
    );
    if (!asked.proven) {
      throw new Error(
        "HTTP " + asked.resp.status + " without SkyDemonConnect's proof",
      );
    }
    return asked;
  }

  /**
   * A round of lookups of METARs: until end, by Date.now, with the codes
   * of those that failed, and why the first did; and for roundNotes, how
   * each went, see addMETAR, of the route's airports without a METAR of
   * their own, route, and of those nearby, near, nearest first, as code
   * and outcome, e.g. "EDDP EDAC's METAR"; how many airports the search
   * nearby found, null before it, those it found not located, see
   * SimWeather.nearby, those of them not looked up, left, and where the
   * lookups stopped, "" while they go on.
   * @typedef {{ end: number, failed: string[], why: string, route: string[], near: string[], found: number | null, unlocated: Set<string>, left: string[], stop: string }} METARRound
   */

  /**
   * A new round of lookups, for ms from now, see METARRound.
   * @param {number} ms
   * @returns {METARRound}
   */
  function newRound(ms) {
    return {
      end: Date.now() + ms,
      failed: [],
      why: "",
      route: [],
      near: [],
      found: null,
      unlocated: new Set(),
      left: [],
      stop: "",
    };
  }

  /**
   * Looks up the METARs of codes, the airports nearby, nearest first,
   * see SimWeather.nearby, but those of skip, into out, as addMETAR adds
   * them: until near were added, lookups looked up, out holds
   * MAX_METARS or round is over, which round notes, as it does how each
   * went, see roundNotes.
   * @param {FacilityLoader} loader
   * @param {string[]} codes
   * @param {string[]} skip
   * @param {SimMETAR[]} out
   * @param {METARRound} round
   * @param {number} near
   * @param {number} lookups
   */
  async function lookUpNear(loader, codes, skip, out, round, near, lookups) {
    let added = 0;
    let looked = 0;
    for (const [i, code] of codes.entries()) {
      round.stop =
        added >= near
          ? "stopped at " + near + " METARs nearby"
          : looked >= lookups
            ? "stopped after " + lookups + " lookups"
            : stopText(out, round);
      if (round.stop) {
        round.left = codes
          .slice(i)
          .filter((c) => round.unlocated.has(c) && !skip.includes(c));
        return;
      }
      if (skip.includes(code)) {
        continue;
      }
      looked++;
      const got = await addMETAR(out, loader, code, round);
      if (got.added) {
        added++;
      }
      round.near.push(
        code +
          " " +
          got.what +
          (round.unlocated.has(code) ? " (not located)" : ""),
      );
    }
    round.stop = round.stop || "all looked up";
  }

  /**
   * Why lookups of round stop as out is: it holds MAX_METARS, or round
   * is over; "" while they go on.
   * @param {SimMETAR[]} out
   * @param {METARRound} round
   */
  function stopText(out, round) {
    if (out.length >= MAX_METARS) {
      return "stopped at " + MAX_METARS + " METARs";
    }
    return Date.now() >= round.end ? "stopped: time up" : "";
  }

  /**
   * How the lookups of round went, for SkyDemonConnect's log, see
   * SimWeather.handOver, of codes and the outcomes of addMETAR only,
   * never a METAR's text, WEATHER_NOTES_MAX characters at most, those
   * nearby farthest left out first, counted, e.g. "nearby, nearest
   * first: EDDP EDAC's METAR, EDAQ none; stopped after 30 lookups, of
   * 42 found within 50 NM; not located in time: EDYY".
   * @param {METARRound} round
   */
  function roundNotes(round) {
    const head =
      round.route.length > 0 ? "route: " + round.route.join(", ") + "; " : "";
    const radius =
      " found within " + Math.round(WEATHER_NEAR_M / METERS_PER_NM) + " NM";
    const tail =
      "; " +
      (round.found === null
        ? round.stop
        : round.found === 0
          ? "none" + radius
          : round.stop + ", of " + round.found + radius) +
      (round.left.length > 0
        ? "; not located in time: " + round.left.join(", ")
        : "");
    const near = round.near.slice();
    let more = 0;
    for (;;) {
      const text =
        head +
        "nearby, nearest first: " +
        (near.length > 0 ? near.join(", ") : "none looked up") +
        (more > 0 ? ", and " + more + " more" : "") +
        tail;
      if (text.length <= WEATHER_NOTES_MAX || near.length === 0) {
        return text.slice(0, WEATHER_NOTES_MAX);
      }
      near.pop();
      more++;
    }
  }

  // How many airports the search found, in roundNotes, e.g. ", of 42
  // found within 50 NM", which gatherNear leaves out of the comparison,
  // as SkyDemonConnect's foundCount does of a hand-over's notes.
  const FOUND_COUNT = /, of \d+ found within \d+ NM/;

  // addMETAR's outcome of an airport's own METAR, see roundNotes.
  const OWN_METAR = "own METAR";

  /**
   * Why a lookup failed, for roundNotes: one without an answer in time
   * as such, else its error's text, 40 characters at most, so that
   * neither changes with the time it took.
   * @param {unknown} e
   */
  function whyText(e) {
    return e && /** @type {any} */ (e).timedOut
      ? "no answer in time"
      : errorText(e).slice(0, 40) || "no reason given";
  }

  /**
   * Adds to out the sim's METAR of the airport of code, see metarText, as
   * { ident, text }, of a STATION, of printable ASCII, MAX_METAR_TEXT
   * characters at most, unless out has one of its station: returns
   * whether it did, and how the lookup went, for roundNotes: OWN_METAR,
   * the airport's own, also one out had; "EDAC's METAR", another
   * station's, as MSFS gives where it has none of the airport's own, e.g.
   * with a weather injector that injects some stations only, also one
   * out had; "none"; "unusable METAR", e.g. of no STATION; or "failed
   * (why)", see whyText. Where its airport lies goes with it later, see
   * SimWeather.place.
   * @param {SimMETAR[]} out
   * @param {FacilityLoader} loader
   * @param {string} code
   * @param {METARRound} round
   * @returns {Promise<{ added: boolean, what: string }>}
   */
  async function addMETAR(out, loader, code, round) {
    const { text, why } = await metarText(loader, code, round);
    if (why) {
      return { added: false, what: "failed (" + why + ")" };
    }
    if (text === "") {
      return { added: false, what: "none" };
    }
    const station = text.replace(/^(METAR|SPECI) +/, "").split(" ")[0];
    if (
      !STATION.test(station) ||
      text.length > MAX_METAR_TEXT ||
      !/^[\x20-\x7E]+$/.test(text)
    ) {
      return { added: false, what: "unusable METAR" };
    }
    const added = !out.some((m) => m.ident === station);
    if (added) {
      out.push({ ident: station, text });
    }
    return {
      added,
      what: station === code ? OWN_METAR : station + "'s METAR",
    };
  }

  /**
   * The sim's METAR of the airport of code, by loader's getMetar, as its
   * text, on one line, within SEARCH_MS and before round ends: "" where it
   * has none, or fails, which round notes, with why, see whyText.
   * @param {FacilityLoader} loader
   * @param {string} code
   * @param {METARRound} round
   * @returns {Promise<{ text: string, why: string }>}
   */
  async function metarText(loader, code, round) {
    try {
      const metar = await within(
        Promise.resolve().then(() => loader.getMetar(code)),
        Math.min(SEARCH_MS, round.end - Date.now()),
      );
      const text =
        metar && typeof metar.metarString === "string"
          ? metar.metarString.replace(/\s+/g, " ").trim()
          : "";
      return { text, why: "" };
    } catch (e) {
      round.failed.push(code);
      round.why = round.why || errorText(e);
      return { text: "", why: whyText(e) };
    }
  }

  /**
   * A route's fuel and payload, as one text to tell them by: see
   * Loader.putIn.
   * @param {ServerRoute} route
   */
  function loadsKey(route) {
    return JSON.stringify([
      route.loads || [],
      route.fuelUnit || "",
      assumedLitres(route),
    ]);
  }

  /**
   * The route and its loads for Sender.resync. Its ID alone stays the
   * same when only the fuel or payload changed, see routeserver.routeID.
   * @param {ServerRoute} route
   */
  function resyncKey(route) {
    return route.id + ":" + loadsKey(route);
  }

  /**
   * Loads a route's fuel and payload into the aircraft, reads back what it
   * holds and says so, with what the aircraft weighs since, for the app's
   * page. nameOf names a route, notify shows a notification, see
   * Sender.notify, flight is the flight of now, see Sender.flight, and
   * took is told once a load that sent anything ended in its flight, read
   * back or not, see CockpitSetup.takeLoads.
   */
  class Loader {
    constructor(nameOf, notify, flight, took) {
      this.nameOf = nameOf;
      this.notify = notify;
      this.flight = flight;
      /** @type {() => void} */
      this.took = took || (() => {});
      this.status = sdk.Subject.create("");
      // mass: what the aircraft weighs now, see totalMass, read each
      // second while weighing: from a load read back until what loading
      // said goes, or the flight; null else.
      /** @type {Subject<{ kg: number, maxKg: number } | null>} */
      this.mass = sdk.Subject.create(null);
      this.weighing = false;
      // weighFailed: a read of the mass failed while weighing, logged once.
      this.weighFailed = false;
      // loading is the load running, until its read back ended, null
      // without. putIn is what the app last put into the aircraft in
      // this flight, all of it, by Load, a load again or the cockpit
      // set-up, { key, leg }, the route's fuel and payload, see loadsKey,
      // and the leg, see legs: null for nothing, see Sender.resync and
      // holds. runs counts the loads that ended.
      /** @type {Promise<unknown> | null} */
      this.loading = null;
      /** @type {{ key: string, leg: number } | null} */
      this.putIn = null;
      /** @type {number} */
      this.runs = 0;
      // legs is how many legs the aircraft has flown in this flight.
      /** @type {() => number} */
      this.legs = () => 0;
      // saidLeg is legs as it last said something, see say.
      this.saidLeg = 0;
      // again: the load running is a load again, see loadAgain.
      this.again = false;
    }

    /**
     * Notes that the aircraft took all of route's fuel and payload, see
     * putIn.
     * @param {ServerRoute} route
     */
    tookAll(route) {
      this.putIn = { key: loadsKey(route), leg: this.legs() };
    }

    /**
     * Whether the app put route's fuel and payload in last, see putIn,
     * since the aircraft last took off: not for a leg before.
     * @param {ServerRoute} route
     */
    holds(route) {
      const put = this.putIn;
      return !!put && put.key === loadsKey(route) && this.putSince();
    }

    /**
     * Whether the app put a route's fuel and payload in, see putIn, since
     * the aircraft last took off.
     */
    putSince() {
      return !!this.putIn && this.putIn.leg === this.legs();
    }

    /**
     * Loads route's fuel and payload into flight, as Load does, unless a
     * load still runs: a tap while it loads loads nothing more, and, while
     * a load again runs, which says nothing until it is done, says so.
     * route is null without one the page shows.
     * @param {ServerRoute | null} route
     */
    loadNewest(route, flight) {
      if (route && this.loading && this.again) {
        this.say(LOADING_AGAIN_TEXT);
      }
      if (!route || this.loading) {
        return this.loading || Promise.resolve();
      }
      this.say("Loading…");
      const done = () => {
        this.loading = null;
      };
      const loading = this.loadNow(route, flight).then(done, done);
      this.loading = loading;
      return loading;
    }

    /**
     * Loads route's fuel and payload into flight, the one it is for.
     * @param {ServerRoute} route
     */
    async loadNow(route, flight) {
      if (!onGround()) {
        this.say("Fuel and payload can only be loaded on the ground");
        return;
      }

      // Sent anything: what the aircraft holds once it ended is the
      // record, see took.
      let sent = false;
      try {
        const plan = reading(() => loadPlan(route));
        if (!plan.fuel && plan.stations.length === 0) {
          this.say(
            "This aircraft has no tanks or seats to load SkyDemon's into",
          );
          return;
        }

        // MSFS's refusals are logged, and what the aircraft holds read
        // back all the same: see putLoads.
        sent = true;
        // A partial write also changes what the aircraft holds.
        this.putIn = null;
        await putLoads(plan);

        await sleep(VERIFY_MS);
        if (this.flight() !== flight) {
          this.say("");
          return;
        }
        const loaded = reading(() => loadedText(plan));
        const name = this.nameOf(route);
        this.say(loaded.text, true);
        if (loaded.ok) {
          this.tookAll(route);
        }
        this.notify(
          loaded.ok
            ? "Fuel and payload of " + name + " loaded"
            : "Fuel and payload of " + name + " only partly loaded",
          loaded.ok ? "success" : "warning",
        );
      } catch (e) {
        // MSFS's refusals are logged by set and read back: what failed is
        // reading the aircraft, the plan and what it holds now, or else
        // the app's own code.
        const why = pilotText(
          e,
          e && e.reading ? READ_ERROR_TEXT : OWN_ERROR_TEXT,
          "MSFS didn't answer",
        );
        this.say("Not loaded (" + why + ")");
        this.notify("Fuel and payload not loaded (" + why + ")", "error");
      } finally {
        if (sent && this.flight() === flight) {
          this.runs++;
          this.took();
        }
      }
    }

    /**
     * Loads plan, of route, into flight again, by itself, as route came
     * with other fuel and payload, see Sender.resync, unless a load runs:
     * says so, as Load does, and returns what it did, "" for nothing.
     * Never fails.
     * @param {ServerRoute} route
     * @param {ReturnType<typeof loadPlan>} plan
     * @param {number} flight
     * @returns {Promise<string>}
     */
    loadAgain(route, plan, flight) {
      if (this.loading) {
        return Promise.resolve("");
      }
      // It sends at once: what the aircraft holds once it ended is the
      // record, see took, in its flight.
      const run = (async () => {
        // A partial write also changes what the aircraft holds.
        this.putIn = null;
        await putLoads(plan);
        await sleep(VERIFY_MS);
        if (this.flight() !== flight) {
          return "";
        }
        const loaded = reading(() => loadedParts(plan));
        const all = loaded.ok && !skipsFuel(route);
        const text =
          (all
            ? "Fuel and payload loaded again at "
            : "Fuel and payload only partly loaded again at ") +
          zuluNow() +
          ", changed in SkyDemon: " +
          loaded.parts.join("; ");
        this.say(text, true);
        if (all) {
          this.tookAll(route);
        }
        console[all ? "log" : "error"]("[SkyDemonConnect] " + text);
        this.notify(
          "Fuel and payload of " +
            this.nameOf(route) +
            (all ? " loaded again" : " only partly loaded again") +
            ", changed in SkyDemon",
          all ? "success" : "warning",
        );
        return text;
      })().catch((e) => {
        // Logged by pilotText, as by Load, with what it means below.
        const text =
          "Fuel and payload not loaded again (" +
          pilotText(
            e,
            e && e.reading ? READ_ERROR_TEXT : OWN_ERROR_TEXT,
            "MSFS didn't answer",
          ) +
          ")";
        console.error("[SkyDemonConnect] " + text);
        // A tap on Load meanwhile was told it loads again: it didn't.
        if (this.status.get() === LOADING_AGAIN_TEXT) {
          this.say(text);
        }
        return "";
      });
      const done = () => {
        if (this.flight() === flight) {
          this.runs++;
          this.took();
        }
        this.loading = null;
        this.again = false;
        // Nor stays it told once the flight was left meanwhile.
        if (this.status.get() === LOADING_AGAIN_TEXT) {
          this.say("");
        }
      };
      this.again = true;
      this.loading = run.then(done, done);
      return run;
    }

    /**
     * Says what loading did, and, if weigh, below it what the aircraft
     * weighs now, as long as it says so.
     */
    say(text, weigh) {
      this.saidLeg = this.legs();
      this.status.set(text);
      this.weighing = !!weigh;
      this.weighFailed = false;
      this.weigh();
    }

    /**
     * Shows what the aircraft weighs now while weighing, in a flight, see
     * mass: null else, also where the sim says nothing or fails, which is
     * logged once a load, as it is read each second, and never in Load's
     * way.
     */
    weigh() {
      /** @type {{ kg: number, maxKg: number } | null} */
      let mass = null;
      try {
        mass = this.weighing && inFlight() ? totalMass() : null;
      } catch (e) {
        this.weighError(e);
      }
      // Its showing can fail too, which mustn't make a load seem refused.
      try {
        if (JSON.stringify(mass) !== JSON.stringify(this.mass.get())) {
          this.mass.set(mass);
        }
      } catch (e) {
        this.weighError(e);
      }
    }

    /** Logs e, a failure of weigh, once a load. */
    weighError(e) {
      if (!this.weighFailed) {
        this.weighFailed = true;
        console.error("[SkyDemonConnect] mass: " + errorText(e));
      }
    }

    /** Stops weighing, what loading said staying: see weigh. */
    stopWeighing() {
      this.weighing = false;
      this.weigh();
    }
  }

  // ---- The steps to a set cockpit ---------------------------------------

  // Why a cockpit set-up doesn't set up that being at the route's start,
  // standing, ends, see CockpitSetup.whyNot: any other reason stays.
  const NOT_AT_START =
    /^Cockpit not set up: (?:not at the route's start|the aircraft is rolling|taxiing)/;

  /**
   * Whether state, what a cockpit set-up does, see Sender.setupState,
   * tells that it waits for the avionics' power, or runs.
   * @param {string} state
   */
  function setsUp(state) {
    return state.includes(SETUP_WAITS_TEXT) || state.includes(SETUP_RUNS_TEXT);
  }

  // The line of a cockpit set-up's state, or of what it did, that tells
  // that it is of an airport alone, and of which, see
  // CockpitSetup.armedLine and airportRoute.
  const AIRPORT_ALONE = /^For ([^,\n]+), without a route: /m;

  /**
   * The steps to a cockpit set up, as the page shows them, see stepsHtml:
   * steps, each with its label and whether it is done, at, the index of
   * the one to do now, short, what to do in a few words, title and text,
   * the same in full, lasted, while the last step is the one to do now,
   * for how many of SETUP_POWER_MS's seconds the avionics have had power,
   * else null, stuck, whether the battery or the avionics have been waited
   * for so long that the aircraft may not tell of its power, away, whether
   * the aircraft isn't at the route's start, airport, the one that is set
   * up alone, "" for a route, and noLoads, why the set-up of a route
   * wouldn't load its fuel and payload now, see loadsHeldUp, "" where it
   * would, or for none to load; again, whether it is to set again what
   * the route changed alone, see CockpitSetup.pending; loads, whether the
   * fuel and payload are all that is left to do, see
   * CockpitSetup.loadLate; code, the
   * transponder's now, by which it would set that or not, and coded,
   * whether it won't, whatever that is, see CockpitSetup.transponderDone.
   * @typedef {{ steps: { label: string, done: boolean }[], at: number, short: string, title: string, text: string, lasted: number | null, stuck: boolean, away: boolean, airport: string, noLoads: string, again: boolean, loads: boolean, code: number, coded: boolean }} StepsShown
   */

  /**
   * What the steps are told from, see SetupSteps.look: state, what the
   * cockpit set-up does, see Sender.setupState; route, whether a route
   * counts for the flight, from, the name of its start, "" for none,
   * atStart, whether the aircraft is there, moving, whether it taxies
   * there, and noLoads, code and coded, see StepsShown.
   * @typedef {{ state: string, route: boolean, from: string, atStart: boolean, moving: boolean, noLoads: string, code: number, coded: boolean }} StepsOf
   */

  /**
   * Tells what a cockpit set-up still waits for, by the aircraft's own
   * signals, see avionicsPowered: only for the page, the set-up itself
   * waits by CockpitSetup.watchPower. A flight at a time.
   */
  class SetupSteps {
    constructor() {
      this.restart();
    }

    /** For a new flight. */
    restart() {
      // busSeen: the avionics' bus or circuit had power in this flight,
      // see avionicsPowered; since, when they got power, by Date.now, 0
      // while they have none, looked, whether that was looked at before:
      // on already as the flight starts, their power has lasted.
      this.busSeen = false;
      /** @type {number} */
      this.since = 0;
      this.looked = false;
      // waits is the step waited for, and waitsSince since when.
      this.waits = "";
      /** @type {number} */
      this.waitsSince = 0;
    }

    /** Looks at the avionics' power, each second of a flight. */
    lookPower() {
      this.busSeen = this.busSeen || avionicsBusSeen();
      if (!avionicsPowered(this.busSeen)) {
        this.since = 0;
      } else if (this.since === 0) {
        this.since = this.looked ? Date.now() : Date.now() - SETUP_POWER_MS;
      }
      this.looked = true;
    }

    /**
     * The steps of w, null where the set-up waits for none of them: it
     * has another reason, which its state says, or no route and no
     * airport to set up for. After lookPower.
     * @param {StepsOf} w
     * @returns {StepsShown | null}
     */
    look(w) {
      const waits = w.state.includes(SETUP_WAITS_TEXT);
      const runs = w.state.includes(SETUP_RUNS_TEXT);
      const again = w.state.includes(AGAIN_YET_TEXT);
      const loads = w.state.includes(LOADS_YET_TEXT);
      const state = w.state.replace(/^The .*?: (?=Cockpit )/, "");
      const alone = AIRPORT_ALONE.exec(w.state);
      const route = w.route && !alone;
      const none = !route && !waits && !runs;
      if (
        none ||
        (/^Cockpit (?:not set up|left as it is)/.test(state) &&
          !NOT_AT_START.test(state))
      ) {
        this.waits = "";
        return null;
      }
      const powered = this.since > 0 || runs;
      const steps = [
        {
          label: "Battery",
          done: powered || powerSignal("main bus") >= AP_POWER_V,
        },
        { label: "Avionics", done: powered },
        {
          label: loads && !again ? "Fuel, payload" : "Cockpit set",
          done: false,
        },
      ];
      // The airport's alone, without a route, has the last three.
      if (route) {
        steps.unshift(
          { label: "Route", done: true },
          {
            label: "At its start",
            done: (w.atStart && !w.moving) || waits || runs,
          },
        );
      }
      // The last is never done here: the set-up then tells what it did.
      const at = steps.findIndex((s) => !s.done);
      const label = steps[at].label;
      if (label !== this.waits) {
        this.waits = label;
        this.waitsSince = Date.now();
      }
      // Not on the way to the start, though the avionics are on.
      const lasted =
        at < steps.length - 1
          ? null
          : runs
            ? SETUP_POWER_MS
            : Math.min(Math.max(Date.now() - this.since, 0), SETUP_POWER_MS);
      const away = label === "At its start" && !w.atStart;
      return Object.assign(
        {
          steps,
          at,
          lasted: lasted !== null ? Math.floor(lasted / 1000) : null,
          stuck:
            (label === "Battery" || label === "Avionics") &&
            Date.now() - this.waitsSince >= SETUP_SIGNALS_MS,
          away,
          airport: alone ? alone[1] : "",
          // One that sets again loads none but those left out before.
          noLoads: route && !away && (!again || loads) ? w.noLoads : "",
          again,
          loads: loads && !again,
          code: w.code,
          coded: w.coded,
        },
        whatToDo(label, w.from, away, lasted, runs, loads && !again),
      );
    }
  }

  /**
   * What the page says of the step label, see StepsShown: from, the
   * route's start, away, lasted, runs and loads as SetupSteps.look has
   * them.
   * @param {string} label
   * @param {string} from
   * @param {boolean} away
   * @param {number | null} lasted
   * @param {boolean} runs
   * @param {boolean} loads
   * @returns {{ short: string, title: string, text: string }}
   */
  function whatToDo(label, from, away, lasted, runs, loads) {
    if (label === "At its start" && !away) {
      return {
        short: "Stop to have the cockpit set",
        title: "Stop the aircraft",
        text: "The cockpit is set by itself once it stands still here",
      };
    }
    if (label === "At its start") {
      return {
        short: "Not at the route's start",
        title: "Go to " + (from || "the route's start"),
        text: "The cockpit is set by itself once the aircraft stands there",
      };
    }
    if (label === "Battery") {
      return {
        short: "Turn on the battery",
        title: "Turn on the battery",
        text: loads
          ? "The fuel and payload are loaded by themselves once the avionics have power"
          : "The cockpit is set by itself once the avionics have power",
      };
    }
    if (label === "Avionics") {
      return {
        short: "Turn on the avionics",
        title: "Now turn on the avionics",
        text: "The battery is on, but the avionics have no power yet",
      };
    }
    const left = Math.ceil((SETUP_POWER_MS - Number(lasted)) / 1000);
    if (runs || left <= 0) {
      const now = loads
        ? "Loading the fuel and payload"
        : "Setting the cockpit";
      return {
        short: now,
        title: now,
        text: "The avionics have power: this takes a few seconds",
      };
    }
    return {
      short: "Avionics are starting",
      title: "Avionics are starting",
      text:
        (loads
          ? "The fuel and payload are loaded in "
          : "The cockpit is set in ") +
        left +
        (left === 1 ? " second" : " seconds") +
        ", once their power has lasted",
    };
  }

  /**
   * The newest route as the page shows it: its legs, see legsOf, and its
   * fuel and payload as they would go into the aircraft, see
   * safeLoadPlan.
   * @typedef {{ route: ServerRoute, legs: ReturnType<typeof legsOf>, plan: ReturnType<typeof safeLoadPlan> }} RouteDetails
   */

  /**
   * What the page shows by the flight, see Sender.refreshPage: phase,
   * "plan", "cockpit" or "flight", by the page that fits it, see
   * Sender.phaseNow; send, whether it offers Send to avionics, see
   * Sender.sendNeeded; setUp, whether it offers Set
   * up the cockpit now, see Sender.setUpNeeded; load, why it offers Load
   * fuel and payload, null while it doesn't, see Sender.loadNeeded; later,
   * what loads them by itself, "" for nothing, see Sender.loadsLater;
   * asked, whether the avionics wait for the pilot, see Sender.pilotAsked;
   * asks, what the page says of a tap on Set up the cockpit now, and
   * loading, whether it says so of one on Load in the avionics, see
   * Sender.asking; of, what the set-up shown is of, see Sender.setupOf,
   * and told, whether it counts, see Sender.setUpSaid; missed, whether
   * load warns, see Sender.loadsMissed; flight, the flight it is of, see
   * Sender.flight.
   * @typedef {{ phase: string, send: boolean, setUp: boolean, load: string | null, later: string, asked: boolean, asks: string, loading: boolean, of: string, told: boolean, missed: boolean, flight: number }} PageState
   */

  /**
   * What the page shows before a flight, see PageState.
   * @returns {PageState}
   */
  function firstPage() {
    return {
      phase: "plan",
      send: false,
      setUp: false,
      load: null,
      later: "",
      asked: false,
      asks: "",
      loading: false,
      of: "",
      told: false,
      missed: false,
      flight: 0,
    };
  }

  /**
   * Asks SkyDemonConnect for routes, sends them to the avionics and loads
   * their fuel and payload. What it knows is for the app's page.
   */
  class Sender {
    constructor(bus, notifications) {
      this.facLoader = new sdk.FacilityLoader(
        sdk.FacilityRepository.getRepository(bus),
      );
      this.notifications = notifications || null;
      // status says what happened to the route in the avionics.
      this.status = sdk.Subject.create("Waiting for the flight to start");
      this.canSend = sdk.Subject.create(false);
      // canSetUp: whether a tap on Set up the cockpit now sets it up, see
      // canSetUpNow, with flewSeen, whether the aircraft has flown as of
      // the last poll, see setupFlew; asker has a route plugin do it, or
      // load the route.
      this.canSetUp = sdk.Subject.create(false);
      /** @type {SetupFlew} */
      this.flewSeen = false;
      this.asker = new PluginAsker((text) => this.notify(text, "error"));
      // sent: whether the newest route went to the avionics.
      this.sent = sdk.Subject.create(false);
      // details: the newest route as the page shows it, null without.
      /** @type {Subject<RouteDetails | null>} */
      this.details = sdk.Subject.create(null);
      this.canLoad = sdk.Subject.create(false);
      // loader loads the fuel and payload, and says how it went in
      // loadStatus, and what the aircraft weighs then in mass.
      // What the aircraft holds once a load ended is the cockpit set-up's
      // record of the fuel and payload, see CockpitSetup.loads.
      this.loader = new Loader(
        (route) => this.nameOf(route),
        (text, style) => this.notify(text, style),
        () => this.flight,
        () => this.setup.takeLoads(),
      );
      this.loader.legs = () => this.tracker.blocks.takeoffs.length;
      this.loadStatus = this.loader.status;
      this.mass = this.loader.mass;
      // files opens VATSIM's form or SimBrief's page: canFile, whether
      // there is a route to open them with, and fileStatus, what happened;
      // of a file of several, fileRoutes are its routes they can be filled
      // in with, and filePicked the number of the one they open with,
      // canUse whether that isn't the one handed out: once it is, see
      // useFileRoute, the route is asked for at once.
      this.files = new FileOpener(() => this.pollNow());
      this.canFile = this.files.canFile;
      this.fileStatus = this.files.status;
      this.fileRoutes = this.files.routes;
      this.filePicked = this.files.picked;
      this.canUse = this.files.canUse;
      // creator makes a SkyDemon aircraft of the sim's on the PC: what
      // happened in createStatus, what it made in created.
      this.creator = new AircraftCreator();
      this.createStatus = this.creator.status;
      this.created = this.creator.result;
      // importer imports the latest SimBrief plan on the PC, and says how
      // it went in importStatus, or asks importQuestion; the route saved is
      // asked for at once.
      this.importer = new SimBriefImporter(() => this.pollNow());
      this.importStatus = this.importer.status;
      this.importQuestion = this.importer.question;
      // weather hands SkyDemonConnect the sim's METARs, for GDL90, while
      // its answers say it wants them, see pollOnce, and keeps the
      // nearest for the Flight page, see tick.
      this.weather = new SimWeather(() => this.facLoader);
      // flightFis is the FIS where the aircraft flies, for the page Flight.
      this.flightFis = new FlightFis();
      // connectVersion is SkyDemonConnect's version, as its answer read
      // last tells it, for the page, "" for none, also once it is down.
      this.connectVersion = sdk.Subject.create("");
      // notices shows what SkyDemonConnect tells the pilot while MSFS
      // runs, as notifications.
      this.notices = new PcNotices((text, style, title) =>
        this.notify(text, style, title),
      );
      // live and times: the tracker's, live null when there is nothing.
      this.tracker = new Tracker((name, unit) =>
        SimVar.GetSimVarValue(name, unit),
      );
      /** @type {Subject<Live | null>} */
      this.live = sdk.Subject.create(null);
      this.times = sdk.Subject.create(this.tracker.times);
      // measured sums up the flight after its landing, and flown is that,
      // null before.
      this.measured = new Measured(this.tracker.read);
      this.flown = this.measured.flown;
      this.tracking = false;
      this.timesShown = "";
      // route is the newest route, lastId the one last sent or offered.
      /** @type {ServerRoute | null} */
      this.route = null;
      this.lastId = null;
      // sentId is the route last sent to the avionics, and pending the
      // send queued last, { id, auto, said, status }, until it is done,
      // null without: auto while it goes by itself, until a tap on Send
      // makes it the pilot's, see sendNewest; said and status what the
      // page said before it.
      this.sentId = null;
      this.pending = null;
      // resendId is the route sent by itself with positions for navaids
      // and waypoints not found, sent once more when they are, and
      // setupHeld its cockpit set-up held back until then, see sendNow:
      // { id, result }, the lookup's result it was sent with, null
      // without.
      this.resendId = null;
      /** @type {{ id: string, result: FacilitiesFound | null } | null} */
      this.setupHeld = null;
      // setup sets up the cockpit for setupFor, the route of the last
      // send, by itself at its start or with a tap on Send, which sets up
      // anew, see setUp and setUpAnew. setupStatus says how it went and
      // when, see setupText, and setupLines all it did, of the route
      // setupShownFor while that is the newest, or, setupByPlugin, what
      // the route plugin's did, see takeSetup; setupWarn: the aircraft
      // didn't take some of it, see showSetup. setupSwitch is the page's
      // switch, which SkyDemonConnect keeps, see CockpitSwitch.
      this.setup = new CockpitSetup(() => this.facLoader);
      // tuner tunes a frequency tapped on the page, and says how it went
      // in tuned.
      this.tuner = new Tuner(this.setup);
      this.tuned = this.tuner.tuned;
      // Why a tap on Send didn't set up anew, once its set-up waited.
      this.setup.onNotAnew = (why) => this.sayNotAnew(why);
      // Load, or a load again, running: a set-up waits for it.
      this.setup.loading = () => this.loader.loading;
      // Even a partial load by the set-up replaces the previous one.
      this.setup.onLoad = () => {
        this.loader.putIn = null;
      };
      /** @type {string | null} */
      this.setupFor = null;
      // setupWhy: why setupFor is set up, for the log, see send.
      this.setupWhy = "";
      this.setupStatus = sdk.Subject.create("");
      /** @type {Subject<string[]>} */
      this.setupLines = sdk.Subject.create(/** @type {string[]} */ ([]));
      /** @type {string | null} */
      this.setupShownFor = null;
      this.setupByPlugin = false;
      this.setupWarn = false;
      // setupEarlier: what the set-up before a set again shown did, and
      // the sets again since, line by line: that one tells only what
      // changed, see earlierLines. setupLanding: the landing, as
      // CockpitSetup.landing counts them, after which the set-up shown
      // ran, 0 before one, see setupPast. setUpLoads: the route whose
      // fuel and payload it was to load, null where that isn't known:
      // with a route plugin the newest as its set-up was first seen, see
      // takeSetup. setupWas: what was shown last, that the set-up of the
      // route of ID of did, null of a route plugin's, to be shown again,
      // see setUpAlready, null before.
      /** @type {string[]} */
      this.setupEarlier = [];
      this.setupLanding = 0;
      /** @type {ServerRoute | null} */
      this.setUpLoads = null;
      /** @type {{ summary: string, lines: string[], warn: boolean, earlier: string[], of: string | null } | null} */
      this.setupWas = null;
      // setupState is what a cockpit set-up does while it hasn't said
      // what it did, or why it didn't set up, its first line a summary,
      // "" for nothing: the app's own, see CockpitSetup.state, or the
      // route plugin's, pluginState, see showSetupState.
      this.setupState = sdk.Subject.create("");
      this.pluginState = "";
      // pluginRoute is what the route plugin did with the newest route,
      // as the last answer told it, see pluginRouteText.
      this.pluginRoute = { state: "", text: "", chosen: false };
      // resyncFor is the resyncKey of the route and loads looked at to
      // load again, see resync, and resyncWhy why they weren't, "" for
      // nothing to say; loadReport what that did, for the log, see
      // routeUrl.
      /** @type {string | null} */
      this.resyncFor = null;
      this.resyncWhy = "";
      this.loadReport = "";
      // setupDone is what the route plugin's set-up did, as last seen in
      // an answer, "" once an answer said nothing of it, and setupDoneAt
      // when that set-up was first seen, in seconds of the sim's UTC,
      // also once it read its values again, see takeSetup.
      // pluginFor is the ID of the route that set-up counts for, see
      // countsForNewest, null where that isn't known, and pluginEarlier
      // its setupEarlier.
      this.setupDone = "";
      this.setupDoneAt = 0;
      /** @type {string | null} */
      this.pluginFor = null;
      /** @type {string[]} */
      this.pluginEarlier = [];
      // arrivalSaid is the line of the arrival presets last notified in
      // this flight, the app's own or a route plugin's, "" for none: see
      // sayArrival and notifyArrival.
      this.arrivalSaid = "";
      // setupsRunning counts the app's own set-ups tried that haven't
      // said yet how they went, see saySetup: one may have put its values
      // and loads in, not yet read back.
      this.setupsRunning = 0;
      // Turned on, the set-up of a route waiting for it tries at once,
      // see CockpitSetup.attempt, in a flight only.
      // loadsSwitch turns the fuel and payload in it on or off: what was
      // set up stays as it is.
      this.loadsSwitch = new CockpitSwitch((on) => {
        this.setup.loadsOn = on;
        this.refreshPage();
      }, true);
      this.setupSwitch = new CockpitSwitch((on) => {
        this.setup.on = on;
        if (
          on &&
          this.setup.waiting &&
          !this.avionics &&
          !this.away &&
          inFlight()
        ) {
          const flight = this.flight;
          this.saySetup(
            this.setup.attempt(
              () => this.flight === flight && inFlight(),
              this.setupFlew(),
            ),
          );
        }
        this.refreshPage();
      });
      // taxiChecked: the fuel and payload were checked before takeoff in
      // this flight, or since the set-up started over after a landing,
      // taxiLanding, see CockpitSetup.landing, and taxiStatus says what
      // differed, see checkTaxi; taxiOf: what was checked last, see
      // taxiNow, null before.
      this.taxiChecked = false;
      /** @type {string | null} */
      this.taxiOf = null;
      // pluginLoads: what a route plugin's cockpit set-up last said it
      // loaded, of the fuel and payload, "" for nothing.
      this.pluginLoads = "";
      this.taxiLanding = 0;
      // loadTurn: the landing whose turnaround was looked at to drop what
      // Load said, see dropLoadSaid.
      this.loadTurn = 0;
      this.taxiStatus = sdk.Subject.create("");
      // A route saved before the flight, by its savedAt, is often an old
      // one, for another airport: only sent near its start. startedAt is
      // when the flight started; first, that no route was seen yet,
      // tells without savedAt.
      this.startedAt = Date.now();
      this.first = true;
      // waiting: the newest route, offered, waits for the aircraft's
      // position, or, start, for the aircraft at its start, or, saved
      // before the flight, for its next save, { first, position, start,
      // savedBefore, notify, flown }, first as offer had it, notify while
      // the pilot is yet to be told to tap Send to avionics, again once
      // that notification was withdrawn, see offerAgain, flown once it
      // flew while waiting for its start, see pollOnce; null when it
      // doesn't: see recheck.
      // seen: whether the aircraft has flown in this flight, see
      // flightSeen, which ends a wait for its start, as the set-up takes
      // it, see setupFlew.
      /** @type {{ first: boolean, position?: boolean, start?: boolean, savedBefore?: boolean, notify?: boolean, flown?: boolean } | null} */
      this.waiting = null;
      this.seen = notFlown();
      // elsewhere is the ID of the newest route as it came while it is no
      // route for this flight, see decide and countRoute, null while it
      // is one, or none; decidedFor, the route that was decided on, null
      // for none. aircraft: what the aircraft holds while no route
      // counts, its fuel and mass, see ownLoads, null else.
      /** @type {string | null} */
      this.elsewhere = null;
      // elsewhereFrom: where the aircraft took off, where elsewhere was
      // decided so after a stand on blocks, see decide, null else: the
      // page tells how far from there it starts, see noRouteText.
      /** @type {{ lat: number, lon: number } | null} */
      this.elsewhereFrom = null;
      /** @type {string | null} */
      this.decidedFor = null;
      // firstFor: the flight's first route, by its ID, and whether it
      // came first, see savedBefore, null before one came.
      /** @type {{ id: string, first: boolean } | null} */
      this.firstFor = null;
      // decidedPos: where that was decided last, see decide, null before;
      // noneHere: no route then, none saved; elsewhereSaved: the savedAt
      // of elsewhere then, which counts once saved again. fromAirport and
      // toAirport name the flight without a route, see flightName, null
      // while not known; landedFor: the landing, as Blocks counts them,
      // toAirport is of; nameSeq counts the names started, see nameFrom.
      /** @type {{ lat: number, lon: number } | null} */
      this.decidedPos = null;
      this.noneHere = false;
      this.elsewhereSaved = 0;
      // sendTapped: the ID of the route last sent with a tap, and the
      // landing it was then, as Blocks counts them, null for none and once
      // the aircraft moved on the ground: see chose. pluginChose: the ID of
      // the route that counts as the route plugin tells so, see
      // followPlugin, null without.
      /** @type {{ id: string, landing: number } | null} */
      this.sendTapped = null;
      /** @type {string | null} */
      this.pluginChose = null;
      /** @type {string | null} */
      this.fromAirport = null;
      /** @type {string | null} */
      this.toAirport = null;
      this.landedFor = 0;
      this.nameSeq = 0;
      // keptFlown: the route flown, which the page still shows after a
      // turnaround where it doesn't count for what is flown next, see
      // shows, { id, takeoffs }, takeoffs as Blocks counted them then,
      // null without; reason: why the last answer had no route, or what the
      // page says while SkyDemonConnect is down, see noneKind.
      /** @type {{ id: string, takeoffs: number } | null} */
      this.keptFlown = null;
      // movedSetUp: a set-up done before a move on the ground started
      // over, see CockpitSetup.moved, and the route sent before is to
      // set up at its start where the aircraft is now, see pollOnce;
      // turnSetUp: so is the route sent before, no route for the flight
      // as decided in a turnaround, see turnedElsewhere, once it counts
      // at its start before the aircraft has flown; movePending: the
      // move is decided with the next answer that tells, see
      // decideMoved. startSetUp: the ID of a route sent with a tap
      // away from its start, as no route for the flight, whose set-up
      // comes at its start, see sendNow, null without. countedRoutes:
      // the savedAt of each route that came to count in this flight, by
      // ID, e.g. with a tap, which a newer route coming and going doesn't
      // undo, see decide; a move or a turnaround forgets them. heldSeen:
      // the tracker's heldRestarts taken, see heldTurnaround;
      // liftPending: one is decided with the next answer that tells;
      // liftedAt: when it took off, by Date.now, 0 before, see decide.
      this.movedSetUp = false;
      this.turnSetUp = false;
      this.movePending = false;
      this.heldSeen = 0;
      this.liftPending = false;
      /** @type {number} */
      this.liftedAt = 0;
      /** @type {string | null} */
      this.startSetUp = null;
      /** @type {Map<string, number>} */
      this.countedRoutes = new Map();
      this.reason = "";
      // noRoute: the flight's name, see flightName, while no route counts
      // for it, "" else, for the page.
      this.noRoute = sdk.Subject.create("");
      /** @type {Subject<OwnLoads | null>} */
      this.aircraft = sdk.Subject.create(/** @type {OwnLoads | null} */ (null));
      // avionics is the name of the avionics whose route plugin loads the
      // routes, e.g. the G1000, false without; pluginHad, the ID of the
      // last route it had in this flight, null without, see decideMoved.
      this.avionics = false;
      /** @type {string | null} */
      this.pluginHad = null;
      // failures counts the requests in a row SkyDemonConnect didn't
      // answer, or answered with an error, see pollFailed; failing is
      // what the page says once it is down, null while it answers.
      this.failures = 0;
      this.failing = null;
      // unreadable: SkyDemonConnect's last answer couldn't be read, which
      // offers nothing to do with the route until one can, and is logged
      // once until then, see pollOnce.
      this.unreadable = false;
      // pollTimer is the next poll's timer, null without; polling while a
      // poll asks, and pollAgain when pollNow asked meanwhile.
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.pollTimer = null;
      this.polling = false;
      this.pollAgain = false;
      // settleUntil: after SkyDemonConnect was back, a route plugin that
      // was down too asks again only RETRY_MS after its last request
      // failed, which may have taken FETCH_MS, and POLL_MS more to be
      // sure; until then no route goes out by itself, so as not to send
      // one the avionics are about to load. The plugin has the same
      // RETRY_MS and FETCH_MS. Only after DOWN_POLLS - 1 failed in a row:
      // the plugin asks as often as the app, so it may have failed one
      // more, and asks less often from DOWN_POLLS on only. But after any
      // when they began with the flight's first request, failedFirst: the
      // plugin asks from its own AFTER_START_MS on, before the app, and
      // may have failed DOWN_POLLS times before the app's first request.
      // And after any while the route plugin loaded the routes, also while
      // the route is held for it: SkyDemonConnect may have quit again soon
      // after it started, the app answered once in between, which counts
      // its failures anew, and the plugin not, failed DOWN_POLLS in a row
      // across the two. And for PLUGIN_HOLD_MS after an answer that no
      // longer says that the route plugin loads the routes: SkyDemonConnect
      // may have just started again, without a request failed, and not
      // been asked by the plugin yet; 0 while the plugin loads them, see
      // pollOnce.
      // firstAsk: the next request is the flight's first.
      this.settleUntil = 0;
      this.failedFirst = false;
      this.firstAsk = true;
      this.warned = false;
      // offered is the permanent notification of a route to send, offering
      // the ID of the route it is about while it is being made.
      this.offered = null;
      this.offering = null;
      // said is what the page says of the newest route; sentSaid, what it
      // said of sentId as it was sent, and noneSaid, of one that is no
      // route for this flight, "" without: see sayCounts.
      this.said = "";
      this.sentSaid = "";
      this.noneSaid = "";
      // away: no flight runs, or it has only just started.
      this.away = true;
      // facs are the sim's facilities at the newest route's points: see
      // noFacilities.
      this.facs = noFacilities();
      // shown is the answer the details are of, shownLoads its loads.
      // showAgainAt, if not 0, is when the same answer is shown again, as
      // its lookup failed.
      /** @type {string | null} */
      this.shown = "";
      this.showAgainAt = 0;
      this.shownLoads = "";
      // sends run one after the other. A load of fuel and payload, while
      // loading, runs on its own: it needs no lookup, which a send may
      // wait a minute or more for.
      this.queue = Promise.resolve();
      // sending is done once the avionics are done with the last send,
      // at most after SEND_MS.
      this.sending = Promise.resolve();
      // flight counts the flights started and left, so that a send or
      // load goes only into the flight it was for; flights those
      // started, which SkyDemonConnect logs, see routeUrl.
      this.flight = 0;
      this.flights = 0;
      // simFlight is the sim's flight its answers told last in this
      // flight, null for none yet: one that changes is a flight MSFS
      // restarted, see pollOnce.
      /** @type {number | null} */
      this.simFlight = null;
      // steps: what a cockpit set-up still waits for, as setupSteps tells
      // it, null for none of its steps, see showSteps. page: what the
      // page shows by the flight, see refreshPage.
      this.setupSteps = new SetupSteps();
      /** @type {Subject<StepsShown | null>} */
      this.steps = sdk.Subject.create(/** @type {StepsShown | null} */ (null));
      /** @type {Subject<PageState>} */
      this.page = sdk.Subject.create(firstPage());
    }

    start() {
      this.poll();
      this.tick();
    }

    /**
     * The tracker, each second of a flight; each flight starts over. A
     * flight left ends here, see leaveFlight, also between two polls, which
     * come every RETRY_MS while SkyDemonConnect doesn't answer: a flight
     * restarted in between is a new one at the next poll all the same.
     */
    tick() {
      try {
        if (!inFlight()) {
          if (!this.away) {
            this.leaveFlight();
          }
          if (this.tracking) {
            this.tracking = false;
            this.live.set(null);
          }
        } else {
          if (!this.tracking) {
            this.tracking = true;
            this.tracker.reset();
          }
          // The route shown, whose legs the live log goes on: a newer
          // one once its own are. Its points named as the avionics have
          // them, by which the tracker knows the GPS's waypoints. None
          // that is no route for this flight, see countRoute: the block
          // times alone, as without a route.
          const shown = this.details.get();
          const d = shown && this.shows(shown.route) ? shown : null;
          const t = this.tracker.tick(
            d ? d.route : null,
            d && d.legs
              ? [d.legs.from].concat(d.legs.legs.map((l) => l.to))
              : null,
          );
          // Taken off after a long stand on blocks with the engines
          // running: the next flight, whose route is decided anew.
          if (this.tracker.heldRestarts !== this.heldSeen) {
            this.heldSeen = this.tracker.heldRestarts;
            this.heldTurnaround();
          }
          // The nearest METAR for the Flight page, of those kept, looked
          // up again every minute meanwhile: none before the engines run,
          // as the live log. And the FIS where the aircraft flies.
          if (t.live) {
            this.weather.gather(this.flight);
            t.live.metar = this.weather.nearest(planePosition());
            t.live.fis = this.flightFis.here(
              planePosition(),
              SimVar.GetSimVarValue("PLANE ALTITUDE", "feet"),
              !onGround(),
              this.flight,
            );
          }
          this.live.set(t.live);
          // A copy when they changed, so that a change is one.
          const times = JSON.stringify(t.times);
          if (times !== this.timesShown) {
            this.timesShown = times;
            this.times.set(Object.assign({}, t.times));
          }
          this.checkTaxi();
          this.dropLoadSaid();
          this.nameLanding();
          this.measured.tick(this.tracker, d);
        }
      } catch (e) {
        console.error("[SkyDemonConnect] live log: " + errorText(e));
      }
      try {
        // What the aircraft holds while no route counts, as it changes.
        const own = this.noRoute.get() !== "" && inFlight() ? ownLoads() : null;
        if (JSON.stringify(own) !== JSON.stringify(this.aircraft.get())) {
          this.aircraft.set(own);
        }
      } catch (e) {
        console.error(
          "[SkyDemonConnect] the aircraft's loads: " + errorText(e),
        );
      }
      try {
        // After a load, what the aircraft weighs as it changes, e.g. as
        // fuel burns: it never throws.
        this.weigh();
        // A subscriber of the page's may throw: the tick goes on all the
        // same, else the live log, the block times and the taxi check
        // would stop for good.
        this.refreshPage();
      } catch (e) {
        console.error("[SkyDemonConnect] page: " + errorText(e));
      } finally {
        setTimeout(() => this.tick(), TICK_MS);
      }
    }

    /**
     * Works out anew what the page shows by the flight, see PageState, and
     * sets it where it changed, with what a cockpit set-up does, see
     * showSetupState, and waits for, see showSteps: each second, see
     * tick, and as a route, a send, the cockpit set-up or its switch
     * change.
     */
    refreshPage() {
      this.showSetupState();
      this.dropFlown();
      const name = this.flightName();
      if (name !== this.noRoute.get()) {
        this.noRoute.set(name);
      }
      this.canSetUp.set(this.canSetUpNow());
      this.showSteps();
      const was = this.page.get();
      /** @type {PageState} */
      const now = {
        phase: this.phaseNow(was),
        send: this.sendNeeded(),
        setUp: this.setUpNeeded(),
        load: this.loadNeeded(),
        later: this.loadsLater(),
        asked: this.pilotAsked(),
        asks: this.asking(DO_SETUP),
        loading: this.asking(DO_LOAD) !== "",
        of: this.setupOf(),
        told: this.setUpSaid() !== "",
        missed: false,
        flight: this.flight,
      };
      now.missed = this.loadsMissed(now.load);
      if (JSON.stringify(now) !== JSON.stringify(was)) {
        this.page.set(now);
      }
    }

    /**
     * The flight's phase, by the page that fits it, was the one before:
     * "plan" between flights, and as one starts; "cockpit" from the
     * route's start on, once its set-up waits for power there, or a route
     * was sent in this flight, by itself or with a tap, or the cockpit
     * set up, also by a route plugin; "flight" once the aircraft moved off
     * blocks or has flown, as flightSeen tells, not by a state the sim may
     * still have from before the flight. Never back in the same flight,
     * so that the page changes by itself twice a flight at most.
     * @param {PageState} was
     */
    phaseNow(was) {
      if (this.away) {
        return "plan";
      }
      const before = was.flight === this.flight ? was.phase : "plan";
      if (
        before === "flight" ||
        this.seen.flew ||
        this.times.get().offBlocks !== null
      ) {
        return "flight";
      }
      const steps = this.steps.get();
      const route = this.route;
      // Not by the set-up of the airport alone, see CockpitSetup.airport:
      // without a route, the Plan page stays.
      const setUp = this.setUpSaid() !== "" && this.setupOf() !== "airport";
      return before === "cockpit" ||
        this.sentId !== null ||
        setUp ||
        (!!steps && !!route && this.counts(route) && atStart(route))
        ? "cockpit"
        : "plan";
    }

    /**
     * Whether the page needs Send to avionics, which it shows filled, also
     * on the Plan page, with what the Route card says: for the newest
     * route while it can send it, see canSend, unless it was sent in this
     * flight or is being sent. E.g. one saved during the flight, or away
     * from its start, or one a route plugin gave up on, or whose send
     * failed. With a route plugin, it loads the route instead, see
     * sendNewest: where the plugin left it, see LEFT_STATES, or as no
     * route for this flight.
     */
    sendNeeded() {
      const route = this.route;
      if (this.avionics) {
        return (
          !!route &&
          this.canSend.get() &&
          !this.asking(DO_LOAD) &&
          (LEFT_STATES.includes(this.pluginRoute.state) ||
            (!this.counts(route) && this.pluginRoute.state !== "asked"))
        );
      }
      return (
        !!route &&
        this.canSend.get() &&
        route.id !== this.sentId &&
        !(this.pending && this.pending.id === route.id)
      );
    }

    /**
     * Whether the avionics wait for the pilot before their route plugin
     * loads the newest route: for an answer, or, of too many points, for
     * another route.
     */
    pilotAsked() {
      const state = this.pluginRoute.state;
      return (
        !!this.avionics &&
        !!this.route &&
        !this.asking(DO_LOAD) &&
        (state === "asked" ||
          (this.counts(this.route) &&
            (state === "busy" || state === "tooMany")))
      );
    }

    /**
     * What a cockpit set-up says it did, see setupStatus, "" for nothing:
     * nor where that is the line of the arrival presets alone, see
     * sayArrival, which set up no cockpit, or it was of the flight before,
     * see setupPast, or of another route, see setupOther.
     */
    setUpSaid() {
      const text = this.setupStatus.get();
      return text.startsWith(ARRIVAL_HEAD) ||
        this.setupPast() ||
        this.setupOther()
        ? ""
        : text;
    }

    /**
     * Whether the set-up shown, see setupStatus, is of the flight before:
     * it ran before a landing whose turnaround has come since, see
     * CockpitSetup.flown, from which on the cockpit is set up anew, also
     * for the same route.
     */
    setupPast() {
      return this.setupLanding < this.setup.turnedAt;
    }

    /**
     * Whether the set-up shown is a route plugin's for another route than
     * the newest, which counts for this flight, e.g. one loaded in
     * flight, see pluginFor: not one of an airport alone, which stays
     * until a route's replaces it, as the app's own, see update.
     */
    setupOther() {
      const route = this.route;
      return (
        this.setupByPlugin &&
        this.pluginFor !== null &&
        this.counts(route) &&
        !!route &&
        route.id !== this.pluginFor &&
        !this.ofAirport()
      );
    }

    /** Whether the set-up shown is of an airport alone. */
    ofAirport() {
      return (
        (this.setupShownFor || "").startsWith(AIRPORT_ROUTE) ||
        (this.setupByPlugin &&
          this.setupLines.get().some((l) => AIRPORT_ALONE.test(l)))
      );
    }

    /**
     * What the set-up shown is of, see setupStatus: "airport", the airport
     * alone; "route", the newest route, for this flight; "flown", the
     * route before, as the newest is none for this flight, or the flight
     * before, see setupPast; else "", e.g. without a route for a moment,
     * or of another route, or of a route plugin that gave up.
     */
    setupOf() {
      const route = this.route;
      if (this.setupPast()) {
        return "flown";
      }
      if (this.ofAirport()) {
        return "airport";
      }
      if (route && !this.counts(route)) {
        return "flown";
      }
      const id = this.setupByPlugin ? this.pluginFor : this.setupShownFor;
      return route &&
        id === route.id &&
        (!this.setupByPlugin || !!this.avionics)
        ? "route"
        : "";
    }

    /**
     * The line of the arrival presets, where the page shows nothing else
     * a set-up did, see setUpSaid: on its own, see sayArrival, or among
     * what a route plugin did for another route; "" for none, or of the
     * flight before.
     */
    arrivalAlone() {
      if (this.setupPast()) {
        return "";
      }
      const text = this.setupStatus.get();
      if (text.startsWith(ARRIVAL_HEAD)) {
        return text;
      }
      return this.setupOther()
        ? this.setupLines.get().find((l) => l.startsWith(ARRIVAL_HEAD)) || ""
        : "";
    }

    /**
     * That the cockpit was set up in this flight, but for the route before
     * the newest, "" where not: e.g. "Cockpit set 14:32Z, for the route
     * before".
     */
    setUpBefore() {
      const was = this.setupWas;
      if (!was || !this.route || this.setUpSaid() !== "" || this.setupPast()) {
        return "";
      }
      // The app's own, cleared as the newest came, see update, still done.
      const own =
        was.of !== null && !was.of.startsWith(AIRPORT_ROUTE) && this.setup.done;
      const head = /^.*?Cockpit set(?: again)? \d\d:\d\dZ/.exec(was.summary);
      return head && (own || this.setupOther())
        ? head[0] + ", for the route before"
        : "";
    }

    /**
     * Whether text, why the page offers Load fuel and payload, see
     * loadNeeded, null while it doesn't, is to warn: it tells that a
     * set-up left them out, or some of them, see missedLoads, of this
     * flight, before the aircraft has flown. After a landing the page
     * offers Load, but nothing went wrong, until a route's set-up in the
     * turnaround says so. Nor where a route plugin left the route out, as
     * the pilot chose.
     * @param {string | null} text
     */
    loadsMissed(text) {
      return (
        !!text &&
        missedLoads(text) &&
        !this.keptOut() &&
        this.flewSeen === false &&
        (this.setup.turnedAt === 0 ||
          (this.setUpSaid() !== "" && !this.ofAirport()))
      );
    }

    /** The text of the button that sends the route, or loads it. */
    sendText() {
      const again = this.sent.get();
      return this.avionics
        ? (again ? "Load again" : "Load") + " in the " + this.avionics
        : again
          ? "Send again"
          : "Send to avionics";
    }

    /**
     * Whether Set up the cockpit now sets it up now, see
     * CockpitSetup.whyNoTap and setUpNow: in a flight, once it is clear
     * whether a route plugin loads the routes and whether there is a
     * route, and not while a set-up of the app's own runs.
     */
    canSetUpNow() {
      return (
        !this.away &&
        inFlight() &&
        !this.firstAsk &&
        !this.unreadable &&
        this.failing === null &&
        Date.now() >= this.settleUntil &&
        (!!this.route || noneKind(this.reason) === "none") &&
        this.setupsRunning === 0 &&
        this.setup.whyNoTap(this.flewSeen) === ""
      );
    }

    /**
     * Whether the page needs Set up the cockpit now, which it shows as
     * its main button, and the status line says: where it sets it up, see
     * canSetUpNow, nothing was set up, and nothing will by itself for now:
     * after a landing, before the turnaround, e.g. with the engine
     * running, or for a route from where the flight flown began, see
     * CockpitSetup.heldUp.
     */
    setUpNeeded() {
      return (
        this.canSetUp.get() &&
        !this.asking(DO_SETUP) &&
        this.setUpSaid() === "" &&
        (typeof this.flewSeen === "string" ||
          this.setupState.get().includes(SET_UP_FLOWN_TEXT))
      );
    }

    /**
     * Whether route counts for this flight: any but the one that came
     * as no route for it, see countRoute, while it is that.
     * @param {ServerRoute | null} route
     */
    counts(route) {
      return !!route && route.id !== this.elsewhere;
    }

    /**
     * Decides whether route, the newest, counts for this flight, see
     * counts, with each answer, see update: the flight's first, once the
     * sim has the aircraft's position, see decide; any later one counts,
     * as one saved during the flight does. Without a route, the flight's
     * start is decided once. One that is none counts again once saved
     * again since, or once the aircraft is at its start before it has
     * flown, or since a turnaround, which sends or loads it, also once
     * sent, see send, or set up in a turnaround at its start, see
     * turnaroundRearm.
     * @param {ServerRoute | null} route
     */
    countRoute(route, first) {
      if (!route) {
        if (
          this.firstFor === null &&
          !this.noneHere &&
          noneKind(this.reason) !== "wait" &&
          positionKnown()
        ) {
          this.decide(null, "start");
        }
        return;
      }
      if (route.id !== this.decidedFor) {
        // The flight's first route, and first as it came, should the
        // position come later.
        if (!this.firstFor) {
          this.firstFor = { id: route.id, first };
        }
        if (!positionKnown()) {
          return;
        }
        this.decide(route, route.id === this.firstFor.id ? "start" : "later");
        return;
      }
      if (this.elsewhere !== route.id) {
        return;
      }
      // A file dated ahead of the PC clock can gain a save time when
      // the clock is corrected. Use it as the baseline for later saves.
      const saved = route.savedAt || 0;
      if (!this.elsewhereSaved) {
        this.elsewhereSaved = saved;
      }
      if (saved > this.elsewhereSaved) {
        // Saved later, not with the file's older time, as SkyDemonConnect
        // started again forgets a pick, see routeserver.Server.PickRoute.
        // Not sent: offered as new by update, as one saved during the
        // flight, see offer, rather than taken as the route last offered,
        // which nothing waits for any more.
        if (this.sentId !== route.id && !this.avionics) {
          this.lastId = null;
        }
        this.counted("saved again or at its start");
      } else if (this.setupFlew() === false && atStart(route)) {
        this.counted("saved again or at its start");
      }
    }

    /**
     * Whether the pilot sent route with a tap on Send, or had a route
     * plugin load it, as it tells, see its chose, since the last landing,
     * not before a move on the ground: then it counts wherever it starts,
     * also as a turnaround is decided after that, see decide.
     * @param {ServerRoute} route
     */
    chose(route) {
      const t = this.sendTapped;
      return (
        this.pluginRoute.chosen ||
        (!!t && t.id === route.id && t.landing === this.tracker.blocks.landings)
      );
    }

    /**
     * Notes that the pilot tapped Send for route, the newest: see chose.
     * @param {ServerRoute} route
     */
    tappedSend(route) {
      this.sendTapped = {
        id: route.id,
        landing: this.tracker.blocks.landings,
      };
    }

    /**
     * Has route, the newest, count, see counts, once the route plugin
     * tells that the pilot had it loaded, see chose, with LOAD or a tap on
     * the app's page, and not any more once it tells it as no route for
     * this flight after that, e.g. as the aircraft moved on the ground:
     * the plugin alone judges it, as it alone sees LOAD, and what came
     * before what.
     * @param {ServerRoute} route
     */
    followPlugin(route) {
      const { state, chosen } = this.pluginRoute;
      if (chosen) {
        if (!this.counts(route)) {
          this.pluginChose = route.id;
          this.counted("loaded by the pilot");
        }
      } else if (this.pluginChose === route.id && state === "none") {
        this.pluginChose = null;
        this.countedRoutes.delete(route.id);
        this.elsewhere = route.id;
        this.nameFrom();
      }
    }

    /**
     * Decides whether route, the newest, null for none, counts for this
     * flight where the aircraft stands now, see counts, by kind: "start",
     * the flight's first route at its start, none where it starts
     * elsewhere, see startsElsewhere; "here", in a turnaround, see
     * CockpitSetup.turnaroundNew, or after a move on the ground, see
     * decideMoved, none unless it starts here, see nearStart, whatever
     * its age; "lifted", after a takeoff from a long stand on blocks with
     * the engines running, see heldTurnaround, none unless it starts
     * within NEAR_START_M of where the aircraft took off from the stand,
     * see Blocks.flightTakeoff, or was saved since the takeoff, see
     * liftedAt, as decided only later, as "later" counts it; "later", a
     * route after the flight's first, which counts. One counted since,
     * see countedRoutes, counts, and one the pilot sent or had loaded, see
     * chose. Notes where, decidedPos, which a move on the ground is told
     * by, see movedOnGround, and, where none counts, names the flight by
     * the airport there, see nameFrom: "lifted", by the airport where the
     * aircraft took off from the stand, as it may be decided only later,
     * far from there, see heldTurnaround.
     * @param {ServerRoute | null} route
     * @param {string} kind
     */
    decide(route, kind) {
      this.decidedFor = route ? route.id : null;
      this.decidedPos = positionKnown() ? planePosition() : null;
      this.noneHere = !route;
      // The takeoff from the stand, not a lift-off since, e.g. of a touch
      // and go before an answer came: see Blocks.flightTakeoff.
      const blocks = this.tracker.blocks;
      const liftOff =
        kind === "lifted" ? blocks.takeoffs[blocks.flightTakeoff] : undefined;
      let none = false;
      if (route && kind === "here") {
        none = !nearStart(route);
      } else if (route && kind === "lifted") {
        const start = route.points[0];
        none =
          !this.savedSinceLift(route) &&
          (!liftOff ||
            distanceM(liftOff.lat, liftOff.lon, start.lat, start.lon) >
              NEAR_START_M);
      } else if (route && kind === "start") {
        none = startsElsewhere(
          route,
          this.startedAt,
          !!this.firstFor && this.firstFor.first,
          this.seen,
        );
      }
      if (
        route &&
        none &&
        this.countedRoutes.get(route.id) === (route.savedAt || 0)
      ) {
        none = false;
      }
      this.pluginChose = null;
      if (route && none && this.chose(route)) {
        none = false;
        this.pluginChose = this.pluginRoute.chosen ? route.id : null;
      }
      this.elsewhere = none && route ? route.id : null;
      this.elsewhereFrom = none && route && liftOff ? liftOff : null;
      this.elsewhereSaved = route ? route.savedAt || 0 : 0;
      if (route && none) {
        console.log(
          "[SkyDemonConnect] " +
            this.nameOf(route) +
            ": no route for this flight, it " +
            startText(route, this.elsewhereFrom),
        );
      }
      if (!route || none) {
        this.nameFrom(liftOff);
      }
    }

    /**
     * Whether route was saved since the takeoff after a long stand on
     * blocks with the engines running, see liftedAt and savedSince: in
     * the flight that took off then.
     * @param {ServerRoute} route
     */
    savedSinceLift(route) {
      return savedSince(route, this.liftedAt);
    }

    /**
     * Forgets where which route counts was last decided, see decidedPos,
     * once the aircraft has flown, as flew tells, see setupFlew: the next
     * decision is the turnaround's. With each poll, also while
     * SkyDemonConnect doesn't answer.
     * @param {SetupFlew} flew
     */
    forgetPlace(flew) {
      if (flew !== false) {
        this.decidedPos = null;
        this.movedSetUp = false;
        this.turnSetUp = false;
        this.startSetUp = null;
      }
      // Nor is a move before still decided, in the air.
      if (flew === true) {
        this.movePending = false;
      }
    }

    /**
     * Whether the aircraft moved on the ground since which route counts
     * was last decided, see decide, without having flown since, as flew
     * tells, see setupFlew: farther than NEAR_START_M from decidedPos,
     * which flying forgets, see forgetPlace, far beyond any taxi, e.g. as
     * MSFS put it at another airport, by slew or by its airport selection
     * within the flight. Never in the air, nor without the aircraft's
     * position.
     * @param {SetupFlew} flew
     */
    movedOnGround(flew) {
      const p = this.decidedPos;
      if (!p || flew !== false || !onGround() || !positionKnown()) {
        return false;
      }
      const at = planePosition();
      return distanceM(p.lat, p.lon, at.lat, at.lon) > NEAR_START_M;
    }

    /**
     * Names the flight without a route by the airport where the aircraft
     * stands, see airportHere, or nearest to at, where given, e.g. where
     * it lifted off, fromAirport, its code, "" for none, null while it is
     * looked up; its landing's airport, toAirport, starts over. See
     * flightName.
     * @param {{ lat: number, lon: number }} [at]
     */
    nameFrom(at) {
      const seq = ++this.nameSeq;
      this.fromAirport = null;
      this.toAirport = null;
      this.landedFor = this.tracker.blocks.landings;
      this.lookAirport(
        (code) => {
          if (this.nameSeq === seq) {
            this.fromAirport = code;
            this.refreshPage();
          }
        },
        NEAR_START_M,
        at,
      );
    }

    /**
     * Names the airport of the landing of a flight without a route, see
     * nameFrom, as the aircraft touched down: the sim's nearest within
     * NEAR_START_M of it, "" for none, as a big airport's runways end
     * some NM from where the sim has it. With each tick, once a
     * landing, as Blocks counts them.
     */
    nameLanding() {
      const landings = this.tracker.blocks.landings;
      if (landings === this.landedFor || !this.noRoute.get()) {
        return;
      }
      this.landedFor = landings;
      const seq = this.nameSeq;
      this.lookAirport((code) => {
        if (this.nameSeq === seq && this.landedFor === landings) {
          this.toAirport = code;
          this.refreshPage();
        }
      }, NEAR_START_M);
    }

    /**
     * Looks up the sim's airport nearest the aircraft within m, see
     * airportHere, or nearest to at, where given, in the search kept, and
     * hands its code to took, "" for none, also where the search fails,
     * which is logged.
     * @param {(code: string) => void} took
     * @param {number} m
     * @param {{ lat: number, lon: number }} [at]
     */
    lookAirport(took, m, at) {
      airportHere(this.facLoader, SEARCH_MS, m, true, at)
        .then(
          (fac) => took(fac ? ident(fac) : ""),
          (e) => {
            console.error(
              "[SkyDemonConnect] no airport where the aircraft stands: " +
                errorText(e),
            );
            took("");
          },
        )
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] the flight's airport not shown: " + errorText(e),
          );
        });
    }

    /**
     * The name of the flight while no route counts for it, see counts,
     * in the pilot log, by its airports, see nameFrom and nameLanding,
     * e.g. "EDDS (no route)", "EDDS → EDMA (no route)", "no airport" for
     * none, "…" while looked up; "" while a route counts, or while no
     * flight runs, or SkyDemonConnect doesn't answer, or before which
     * route counts was decided.
     */
    flightName() {
      // As decided, also while SkyDemonConnect doesn't answer; not while
      // the route flown before a turnaround is still shown, see
      // keptFlown.
      if (
        this.away ||
        this.keptFlown ||
        (this.elsewhere === null && !this.noneHere)
      ) {
        return "";
      }
      /** @type {(code: string | null) => string} */
      const name = (code) =>
        code === null ? "…" : code === "" ? "no airport" : code;
      return (
        name(this.fromAirport) +
        (this.toAirport === null ? "" : " → " + name(this.toAirport)) +
        " (no route)"
      );
    }

    /**
     * Whether the page shows route as this flight's, its pilot log and
     * its fuel and payload: where it counts, see counts, or it is the
     * route flown before a turnaround where it doesn't, until the next
     * takeoff or another route, see keptFlown.
     * @param {ServerRoute | null} route
     */
    shows(route) {
      return (
        this.counts(route) ||
        (!!route && !!this.keptFlown && route.id === this.keptFlown.id)
      );
    }

    /**
     * Forgets the route flown kept shown after a turnaround, see
     * keptFlown, once the aircraft took off again, or another route is
     * the newest.
     */
    dropFlown() {
      const k = this.keptFlown;
      if (
        k &&
        (this.tracker.blocks.takeoffs.length !== k.takeoffs ||
          (!!this.route && this.route.id !== k.id))
      ) {
        this.keptFlown = null;
      }
    }

    /**
     * The newest route counts for this flight from now on, see counts,
     * why for the log.
     * @param {string} why
     */
    counted(why) {
      if (this.elsewhere !== null) {
        console.log(
          "[SkyDemonConnect] the newest route counts for this flight: " + why,
        );
      }
      this.elsewhere = null;
      if (this.route) {
        this.countedRoutes.set(this.route.id, this.route.savedAt || 0);
      }
    }

    /**
     * Why the page needs Load fuel and payload, on the Cockpit page too,
     * null where it doesn't: where it can load, see showCanLoad,
     * and the aircraft holds other fuel or payload as it taxies out, see
     * checkTaxi, "" as their line says so, or the cockpit set-up is off,
     * or didn't load them, as its lines say, the app's own or a route
     * plugin's, or loaded others, as the route changed since, see
     * setUpHolds. Not while one will, see loadsLater, nor while the app's
     * own is about to or runs, see setupPending, nor once one loaded
     * them, nor once the app loaded the route's since, see Loader.holds,
     * nor once the aircraft has flown. "" too after a landing, where a
     * set-up before the flight left them out or loaded others: that is
     * over.
     */
    loadNeeded() {
      const route = this.route;
      // Once flown, nothing loads them by itself: not offered, though
      // on the Plan page, see SkyDemonConnectView.showFuel. Again from
      // the landing on, as the set-up sets up anew in a turnaround.
      if (
        !route ||
        !this.counts(route) ||
        !this.canLoad.get() ||
        this.setupFlew() === true
      ) {
        return null;
      }
      if (this.taxiStatus.get() !== "") {
        return "";
      }
      if (!this.setupSwitch.on.get()) {
        return "Cockpit set-up is off";
      }
      // About to set up anew, with a tap, or to load them in the
      // turnaround: not by what the set-up before said of them.
      if (this.setupPending(route) || this.loadsLater()) {
        return null;
      }
      if (this.toldLoads(route)) {
        // A set again tells nothing of them: the set-up before it does,
        // where it was of the same.
        const of = this.setUpLoads;
        const same = !!of && loadsKey(of) === loadsKey(route);
        const notIn = (/** @type {string[]} */ lines) =>
          lines.find((l) =>
            /^Fuel (?:and payload )?(?:not|only partly) loaded/.test(l),
          );
        const lines = this.setupLines.get();
        const not =
          notIn(lines) ||
          (same && !lines.some((l) => l.startsWith(LOADED_LINE_START))
            ? notIn(this.setupEarlier)
            : undefined);
        // But loaded since, by Load or again by itself, see resync.
        if (not && this.loader.holds(route)) {
          return null;
        }
        const landed = this.setupLanding !== this.setup.landing;
        if (not) {
          return landed ? "" : not;
        }
        if (this.setUpHolds(route)) {
          return null;
        }
        if (this.setUpLoaded() && !this.loader.holds(route)) {
          return landed ? "" : LOADS_CHANGED_TEXT;
        }
      }
      // Loaded since, by Load or again by itself, see resync.
      if (this.loader.holds(route)) {
        return null;
      }
      return this.notLoadedText(route);
    }

    /**
     * Whether what a set-up did tells of route's loads: a route plugin's
     * while it loads the routes, the app's own for this route. Not a
     * route plugin's that gave this one up, shown for the flight, of the
     * route it set up for, nor of another route, see setupOther, but one
     * from the same start with the same loads, nor of an airport alone,
     * which sets up also where the route starts elsewhere.
     * @param {ServerRoute} route
     */
    toldLoads(route) {
      const text = this.setupStatus.get();
      const of = this.setUpLoads;
      return (
        text !== "" &&
        !text.startsWith(ARRIVAL_HEAD) &&
        !this.setupPast() &&
        !this.ofAirport() &&
        (this.setupByPlugin
          ? !!this.avionics &&
            (!this.setupOther() ||
              (sameStart(route, of) &&
                !!of &&
                loadsKey(of) === loadsKey(route)))
          : this.setupShownFor === route.id &&
            (!this.setup.latest ||
              loadsKey(this.setup.latest.route) === loadsKey(route)))
      );
    }

    /**
     * Whether the set-up shown loaded fuel and payload, as its lines, or,
     * of a set again, those before it, say.
     */
    setUpLoaded() {
      return this.setupLines
        .get()
        .concat(this.setupEarlier)
        .some((l) => l.startsWith(LOADED_LINE_START));
    }

    /**
     * Whether the set-up shown loaded route's fuel and payload, and the
     * app put in no others since, see Loader.putIn: not where SkyDemon's
     * changed since.
     * @param {ServerRoute} route
     */
    setUpHolds(route) {
      const key = loadsKey(route);
      const put = this.loader.putIn;
      return (
        this.setUpLoaded() &&
        (!this.setUpLoads || loadsKey(this.setUpLoads) === key) &&
        (!put || put.key === key)
      );
    }

    /**
     * Whether the set-up shown, with a tap after a landing before the
     * turnaround, is yet to load the fuel and payload in that, which has
     * come, see CockpitSetup.loadLate.
     */
    loadsYet() {
      return (
        this.flewSeen === false &&
        this.setupState.get().includes(LOADS_YET_TEXT)
      );
    }

    /**
     * What the page says of the newest route's fuel and payload while a
     * cockpit set-up is still to load them, "" where none will: at its
     * start, while the set-up waits there, see showSteps, also to start
     * over after one that loaded others, or none, or is yet to load them,
     * see loadsYet, that it will, or why it wouldn't as the aircraft is
     * now, see loadsHeldUp; not while it only sets again what the route
     * changed; before, see setupLater.
     */
    loadsLater() {
      const route = this.route;
      if (
        !route ||
        !this.counts(route) ||
        (route.loads || []).length === 0 ||
        !this.setupSwitch.on.get() ||
        !this.loadsSwitch.on.get() ||
        this.setupFlew() === true ||
        (this.toldLoads(route) && this.setUpHolds(route)) ||
        this.loader.holds(route)
      ) {
        return "";
      }
      const steps = this.steps.get();
      if (
        (steps && !steps.airport && !steps.away && !steps.again) ||
        this.loadsYet()
      ) {
        const not = steps ? steps.noLoads : this.noLoads(route);
        return not
          ? "The cockpit set-up won't load them: " + not
          : "Will be loaded with the cockpit set-up";
      }
      return this.toldLoads(route) ? "" : this.setupLater(route);
    }

    /**
     * Why a cockpit set-up wouldn't load route's fuel and payload as the
     * aircraft is now, see loadsHeldUp, "" where it would, or for none to
     * load: a route plugin's record of them isn't known.
     * @param {ServerRoute} route
     */
    noLoads(route) {
      return this.loadsSwitch.on.get() && (route.loads || []).length > 0
        ? loadsHeldUp(route, this.avionics ? null : this.setup.loads)
        : "";
    }

    /**
     * Whether the route plugin left the newest route out at its start, see
     * LEFT_STATES, e.g. as the pilot answered KEEP there: its set-up loads
     * nothing of it. Not one the avionics emptied with their power, which
     * it loads again there, see refill in the plugin.
     */
    keptOut() {
      return (
        !!this.avionics &&
        !!this.route &&
        LEFT_STATES.includes(this.pluginRoute.state) &&
        this.pluginRoute.state !== "emptied" &&
        positionKnown() &&
        nearStart(this.route)
      );
    }

    /**
     * Why the cockpit set-up didn't load route's fuel and payload, as
     * loadNeeded says it, where nothing else does: the pilot has their
     * switch off; that the route was kept out of the avionics; why the app's own didn't set up, see CockpitSetup.state,
     * or didn't load them again, see resync; that it set up for an earlier
     * route.
     * @param {ServerRoute} route
     */
    notLoadedText(route) {
      const not = "Not loaded by the cockpit set-up";
      const s = this.setup;
      if (this.resyncWhy && this.resyncFor === resyncKey(route)) {
        return this.resyncWhy;
      }
      if (!s.loadsOn) {
        return not + ": " + LOADS_OFF_WHY;
      }
      if (this.keptOut()) {
        return not + ": the route was kept out of the " + this.avionics;
      }
      const w = s.waiting;
      if (
        !this.avionics &&
        s.state &&
        !s.done &&
        !(w && airportOnly(w.route))
      ) {
        return (
          not +
          ": " +
          s.state
            .split("\n")[0]
            .replace(/^Cockpit not set up: |^Cockpit left as it is: /, "")
            .replace(/^Cockpit set-up /, "it ")
        );
      }
      // Changed since, until the load again tells more, see resync.
      if (
        this.setupShownFor === route.id &&
        !this.setupPast() &&
        this.setUpLoaded() &&
        !this.setUpHolds(route)
      ) {
        return LOADS_CHANGED_TEXT;
      }
      if (!this.avionics && s.routeRan()) {
        return not + ": it set up for an earlier route in this flight";
      }
      return not;
    }

    /**
     * Shows what a cockpit set-up does, see setupState: the route
     * plugin's, after its avionics' name, while it loads the routes, else
     * the app's own: until it set up, see CockpitSetup.done, and what it
     * is yet to do after that, see CockpitSetup.pending.
     */
    showSetupState() {
      let text = "";
      if (this.avionics) {
        // Beside what it did for another route, only what it waits for.
        if (
          this.pluginState &&
          (!this.setupByPlugin ||
            this.setUpSaid() !== "" ||
            setsUp(this.pluginState))
        ) {
          text = "The " + this.avionics + ": " + this.pluginState;
        }
      } else if (this.setUpSaid() !== "" || this.setup.done) {
        // Also of a route since that waits to set again what it changed.
        text = this.setup.pending();
      } else {
        text = this.setup.state;
      }
      if (text !== this.setupState.get()) {
        this.setupState.set(text);
      }
    }

    /**
     * Shows the steps a cockpit set-up waits for, see SetupSteps, from the
     * flight's start until it set up, and again while it waits for power
     * to do so anew, or for a route after the airport alone, or to set
     * again what a route changed, or to load the fuel and payload left
     * out, see CockpitSetup.pending: none with its
     * switch off, once the aircraft has flown, before the turnaround after a
     * landing, or while SkyDemonConnect doesn't answer, nor, at its start,
     * for a route that waits for a tap on Send to avionics, or for the
     * avionics, which ask the pilot first or can't take it, see pilotAsked:
     * nothing is set up for it before. Nor while a route plugin that set up
     * for a route before has yet to tell that it loaded the newest, see
     * setupOther.
     */
    showSteps() {
      const was = this.steps.get();
      /** @type {StepsShown | null} */
      let steps = null;
      if (this.away) {
        this.setupSteps.restart();
      } else if (inFlight()) {
        this.setupSteps.lookPower();
        // Not one that starts where the flight flown began, which no
        // turnaround sets up, but the airport alone.
        const newest = this.route;
        const route =
          newest && this.counts(newest) && !this.setup.flewFrom(newest)
            ? newest
            : null;
        const at = !!route && atStart(route);
        const waits =
          this.sendNeeded() ||
          this.pilotAsked() ||
          (!!this.avionics &&
            (this.pluginRoute.state === "unasked" ||
              (this.setupOther() && this.pluginRoute.state !== "loaded")));
        const shown = this.details.get();
        const state = this.setupState.get();
        if (
          this.setupSwitch.on.get() &&
          this.failing === null &&
          !this.unreadable &&
          (this.setUpSaid() === "" || setsUp(state)) &&
          this.flewSeen === false &&
          !(at && waits)
        ) {
          steps = this.setupSteps.look({
            state,
            route: !!route,
            from:
              route && shown && shown.route.id === route.id && shown.legs
                ? shown.legs.from
                : "",
            atStart: at,
            moving: groundSpeedKt() > TAXI_OUT_KT,
            noLoads: route ? this.noLoads(route) : "",
            code: setupVar("xpdr"),
            // Not by the set-up that sets it just now.
            coded:
              was && state.includes(SETUP_RUNS_TEXT)
                ? was.coded
                : this.transponderDone(),
          });
        }
      }
      if (JSON.stringify(steps) !== JSON.stringify(was)) {
        this.steps.set(steps);
      }
    }

    /**
     * Whether a set-up of this flight no longer sets the transponder, see
     * CockpitSetup.transponderDone, which a route plugin's tells by the
     * lines of what it did.
     */
    transponderDone() {
      return (
        this.setup.transponderDone() ||
        (this.setupByPlugin &&
          this.setUpSaid() !== "" &&
          this.setupLines
            .get()
            .concat(this.setupEarlier)
            .some((l) =>
              /^Transponder (?:\d{4}(?! stays)|.* only once)/.test(l),
            ))
      );
    }

    /**
     * What a poll asks: ROUTE_URL, with what the app's own cockpit set-up
     * does or did, see CockpitSetup.state, and what loading again did,
     * see resync, at most SETUP_DONE_MAX characters, the departure's
     * frequencies in the sim, see CockpitSetup.freqs, the flights started,
     * see flights, and, in a flight, the pilot log's last change of the
     * leg flown, see Tracker.note, and the GPS's waypoints, see
     * Tracker.gps, which SkyDemonConnect logs as they change, see
     * routeserver.logEFB; notes, what the set-up logged of how it set the
     * cockpit, see setupNote, which it logs a line each; and the notices
     * shown, see PcNotices.query. First, the route decided on in this
     * flight, so that SkyDemonConnect started in flight hands it out, not
     * the first of its file.
     * @param {string[]} [notes]
     */
    routeUrl(notes) {
      // Whole lines, up to SETUP_DONE_MAX characters, what loading again
      // did kept, the set-up's last lines left out first.
      const tail =
        this.loadReport.length < SETUP_DONE_MAX ? this.loadReport : "";
      const room = SETUP_DONE_MAX - (tail ? tail.length + 1 : 0);
      let report = "";
      for (const line of this.setup.state.split("\n")) {
        if (line === "") {
          continue;
        }
        if (report.length + (report ? 1 : 0) + line.length > room) {
          break;
        }
        report += (report ? "\n" : "") + line;
      }
      if (tail) {
        report += (report ? "\n" : "") + tail;
      }
      return (
        ROUTE_URL +
        (this.decidedFor ? "&holds=" + queryValue(this.decidedFor) : "") +
        (report ? "&setup=" + queryValue(report) : "") +
        (this.setup.freqs ? "&freqs=" + queryValue(this.setup.freqs) : "") +
        (this.flights > 0 ? "&flight=" + this.flights : "") +
        this.trackerQuery() +
        notesQuery(notes || []) +
        this.notices.query()
      );
    }

    /**
     * What routeUrl tells of the pilot log in a flight, "" else: its last
     * change of the leg flown, and the idents of the GPS's last and next
     * waypoints, each at most GPS_IDENT_MAX characters, also without, so
     * that the log tells whether the avionics give them.
     */
    trackerQuery() {
      if (!this.tracking) {
        return "";
      }
      const t = this.tracker;
      return (
        (t.note ? "&leg=" + queryValue(t.note.slice(0, LEG_NOTE_MAX)) : "") +
        "&gpsPrev=" +
        queryValue(t.gps.prev.slice(0, GPS_IDENT_MAX)) +
        "&gpsNext=" +
        queryValue(t.gps.next.slice(0, GPS_IDENT_MAX))
      );
    }

    /**
     * What sets up the cockpit for route at its start, the aircraft not
     * flown yet, the set-up on, as loadsLater says it, "" for
     * nothing: the route plugin, e.g. "The G1000 loads them at the
     * route's start", where it loads the routes and didn't leave this one
     * out there, see keptOut, else the app's own, with how far away it
     * is. Away from it, whatever was set up in this flight before: once
     * the aircraft is there, it moved, which starts the set-up over, see
     * CockpitSetup.moved; not the route just flown, nor one of the flight
     * before, not decided on in this one yet. Near it, for a route it sends by itself there,
     * see recheck, or, sent already, sets up there, see setsUpThere.
     * @param {ServerRoute} route
     */
    setupLater(route) {
      if (this.avionics) {
        // Not for one that starts where the flight flown began, which no
        // turnaround sets up.
        return this.setup.flewFrom(route) || this.keptOut()
          ? ""
          : "The " + this.avionics + " loads them at the route's start";
      }
      // Near it, once a flight: set up for an earlier route, it loads none
      // again, as notLoadedText says.
      const w = this.waiting;
      const s = this.setup;
      if (
        positionKnown() &&
        ((!nearStart(route) &&
          this.decidedFor === route.id &&
          this.setupFlew() === false &&
          !s.flewFrom(route)) ||
          (!s.routeRan() &&
            ((w && w.start && route.id === this.lastId) ||
              this.setsUpThere(route) !== "")))
      ) {
        return (
          "The cockpit set-up loads them at the route's start (" +
          nmText(distanceFromStart(route)) +
          " NM away)"
        );
      }
      return "";
    }

    /**
     * Whether the app's own cockpit set-up is about to set up for route,
     * as it was sent, by itself at its start or with a tap, or runs:
     * while its send runs, while it waits to be sent again, see
     * setupHeld, while the set-up waits for the avionics' power, also to
     * set up anew after a set-up, see CockpitSetup.anew, not while it
     * waits for another reason, see CockpitSetup.why, and until it has
     * read back what it put in, see setupsRunning.
     * @param {ServerRoute} route
     */
    setupPending(route) {
      const s = this.setup;
      const p = this.pending;
      // Sent with a tap to set up anew, see CockpitSetup.anew.
      const tapped = !!s.waiting && !!s.waiting.renew;
      return (
        !this.avionics &&
        s.on &&
        (this.setupsRunning > 0 ||
          ((!s.routeRan() || tapped) &&
            ((!!p && p.id === route.id && this.setupFor === route.id) ||
              (!!this.setupHeld && this.setupHeld.id === route.id) ||
              (!!s.waiting && s.waiting.route.id === route.id && !s.why))))
      );
    }

    // ---- shared: poll ----
    /**
     * Asks for the route once, see pollOnce, whatever happens, and
     * returns when to ask again: POLL_MS after it failed, which is logged.
     * poll asks again and again.
     */
    async pollCaught() {
      try {
        return await this.pollOnce();
      } catch (e) {
        console.error("[SkyDemonConnect] poll: " + errorText(e));
        return POLL_MS;
      }
    }

    /**
     * Counts a request to url that SkyDemonConnect didn't answer, or
     * answered with an error, e, in this.failures, logged at the first in
     * a row, and returns whether SkyDemonConnect is down: from DOWN_POLLS
     * in a row on, from when on the poll asks every RETRY_MS, and says so.
     * Fewer change nothing: one, e.g. as the instrument stalled, mustn't
     * take the route away, nor make the plugin ask less often, which the
     * EFB app would take for the plugin gone, see routeserver.G1000Fresh.
     */
    pollFailed(e, url) {
      this.failures++;
      if (this.failures === 1) {
        console.log(
          "[SkyDemonConnect] no route from " + url + ": " + errorText(e),
        );
      }
      return this.failures >= DOWN_POLLS;
    }

    /**
     * Notes that SkyDemonConnect answered, logged after failed requests,
     * and returns how many failed in a row before.
     */
    pollAnswered() {
      const failures = this.failures;
      if (failures > 0) {
        console.log("[SkyDemonConnect] connected");
      }
      this.failures = 0;
      return failures;
    }

    /**
     * Logs what was decided for route, with where the aircraft is.
     * @param {ServerRoute} route
     */
    decided(route, what) {
      console.log(
        "[SkyDemonConnect] " +
          this.nameOf(route) +
          ": " +
          what +
          ", the aircraft " +
          whereText(),
      );
    }
    // ---- end shared: poll ----

    /**
     * Asks for the route, again and again, whatever happens: at once
     * again where pollNow asked meanwhile.
     */
    async poll() {
      this.pollTimer = null;
      this.polling = true;
      let next = await this.pollCaught();
      this.polling = false;
      if (this.pollAgain) {
        this.pollAgain = false;
        next = 0;
      }
      this.pollTimer = setTimeout(() => this.poll(), next);
    }

    /**
     * Asks for the route now, e.g. once the import saved one, rather than
     * at the next poll: right after the request running, if one runs, as
     * its answer may be from before. Nothing before poll started.
     */
    pollNow() {
      if (this.polling) {
        this.pollAgain = true;
      } else if (this.pollTimer !== null) {
        clearTimeout(this.pollTimer);
        this.poll();
      }
    }

    /** Asks for the route once, in a flight, and returns when to ask again. */
    async pollOnce() {
      if (!inFlight()) {
        if (!this.away) {
          this.leaveFlight();
        }
        return POLL_MS;
      }
      if (this.away) {
        this.startFlight();
        const started = this.flight;
        await sleep(AFTER_START_MS);
        // Left meanwhile, also to a flight started since: see tick.
        if (this.flight !== started || !inFlight()) {
          return POLL_MS;
        }
      }
      const flight = this.flight;
      this.seen = flightSeen(this.seen);
      // As the set-up takes it: after a landing, it starts over first.
      const flew = this.setupFlew();
      this.flewSeen = flew;
      // Also while SkyDemonConnect doesn't answer: a route waiting for its
      // start isn't sent once it answers again after a landing there, as
      // a turnaround since makes flew false again, see recheck.
      if (flew !== false && this.waiting && this.waiting.start) {
        this.waiting.flown = true;
      }
      // The record of the fuel and payload follows the aircraft, see
      // CockpitSetup.lookLoads, before the set-up's tick, which may
      // start a load.
      this.setup.lookLoads();
      // Flown: also while SkyDemonConnect doesn't answer, else its first
      // answer after a turnaround elsewhere would tell of a move.
      this.forgetPlace(flew);
      // The cockpit set-up, of a route waiting for the avionics' power,
      // see keepSetup.
      this.keepSetup();
      this.saySetup(
        this.setup.tick(() => this.flight === flight && inFlight(), flew),
      );

      // An answer to a request asked before a tap on the switch was done
      // doesn't take it back: see takeSetup.
      const switched = this.setupSwitch.version;
      const loadsSwitched = this.loadsSwitch.version;
      // What the set-up logged goes with it, kept for the next where
      // SkyDemonConnect doesn't answer: see setupNote.
      const notes = takeNotes();
      const asked = await askServer(this.routeUrl(notes));
      if (!asked.resp) {
        keepNotes(notes, true);
      }
      const firstAsk = this.firstAsk;
      this.firstAsk = false;
      // The flight was left meanwhile: the next poll says so.
      if (this.flight !== flight) {
        return POLL_MS;
      }
      if (!asked.resp) {
        return this.down(asked.e, asked.text, firstAsk);
      }
      const resp = asked.resp;

      this.failing = null;
      const failures = this.pollAnswered();
      if (
        failures >= DOWN_POLLS - 1 ||
        (failures > 0 && (this.failedFirst || !!this.avionics))
      ) {
        this.settleUntil = Date.now() + FETCH_MS + RETRY_MS + POLL_MS;
      }

      const updated = updatedText(resp, "EFB app as well");
      if (updated && !this.warned) {
        this.warned = true;
        this.notify(updated, "warning");
      }

      // 404: no route saved yet, or why there is none. An answer that
      // can't be read leaves the route as it is, so a send of it ending
      // meanwhile says so and a set-up waiting for it stays, but offers
      // nothing to do with it until the next that can: a tap would act on
      // the route before, which may no longer be the newest.
      let answer;
      try {
        answer = routeOf(resp, asked.body);
      } catch (e) {
        return this.unreadableAnswer(e);
      }
      this.unreadable = false;
      this.connectVersion.set(answer.version);
      // The flight was left meanwhile: the next poll says so.
      if (this.flight !== flight || !inFlight()) {
        return POLL_MS;
      }
      // MSFS restarted the flight, which passes no menu, loading or
      // briefing: it is left, as by tick, and the next poll starts a new
      // one, as one started through the menu, which takes the notices.
      if (simRestarted(this.simFlight, answer.simFlight)) {
        console.log(
          "[SkyDemonConnect] the sim restarted the flight, as its flight " +
            answer.simFlight +
            " after " +
            this.simFlight +
            ": a new flight",
        );
        this.leaveFlight();
        return 0;
      }
      if (answer.simFlight !== null) {
        this.simFlight = answer.simFlight;
      }
      // Told back at once, by a poll right after this one: shown only to
      // be told again, e.g. as the flight is left, it would show twice.
      if (this.notices.takeIn(answer.notices)) {
        this.pollNow();
      }
      const route = answer.route;
      const avionics = avionicsLoading(resp.headers.get(G1000_HEADER));
      // The route plugin loaded the routes until this answer, which no
      // longer says so: it may have stopped, or failed to load the route,
      // but SkyDemonConnect may also have just started again, not asked by
      // the plugin yet. So the route stays the plugin's for PLUGIN_HOLD_MS,
      // see update, and none goes out by itself, see settleUntil: held
      // once, from the first such answer, as settleUntil is 0 while the
      // plugin loads the routes.
      if (avionics) {
        this.settleUntil = 0;
      } else if (this.avionics && !this.settleUntil) {
        this.settleUntil = Date.now() + PLUGIN_HOLD_MS;
      }
      const settling = !avionics && Date.now() < this.settleUntil;
      const first = this.first;
      if (!settling) {
        this.first = false;
      }
      this.takeSetup(answer, avionics, switched, loadsSwitched);
      // Moved on the ground far beyond a taxi, not flown: as at a start,
      // the set-up starts over, and which route counts is decided anew
      // with the first answer that tells, see movePending and
      // decideMoved; where, at once, so that the move counts once.
      if (this.movedOnGround(flew)) {
        console.log(
          "[SkyDemonConnect] the aircraft moved on the ground, not flown," +
            " to " +
            whereText() +
            ": which route counts is decided anew there",
        );
        // A set-up done before the move starts over, see
        // CockpitSetup.moved: the route sent before sets up at its start
        // there, also once no longer settling, see movedSetUp, or after
        // another move, from a place where none ran.
        this.movedSetUp = this.setup.moved() || this.movedSetUp;
        this.turnSetUp = false;
        this.decidedPos = planePosition();
        this.movePending = true;
        this.countedRoutes.clear();
        this.sendTapped = null;
        // Told before the move: the next answer tells anew.
        this.pluginRoute.chosen = false;
        // The check before takeoff was of the place left.
        this.taxiChecked = false;
        this.taxiOf = null;
        this.taxiStatus.set("");
      }
      // Not SkyDemonConnect's: a fault of the page's.
      try {
        this.update(route, avionics, first, settling, answer.reason);
      } catch (e) {
        console.error("[SkyDemonConnect] route not shown: " + errorText(e));
        if (e && e.stack) {
          console.error(e.stack);
        }
      }
      // In the background: it never fails. Of the route only where it
      // counts for this flight, else of the airports nearby alone.
      this.weather.tick(
        answer.weather,
        this.counts(route) ? route : null,
        flight,
        answer.simFlight,
      );
      // The newest route in a turnaround, though it came before it, once
      // it is clear that no route plugin loads the routes.
      if (route && !avionics && !settling && !first) {
        this.turnaroundRearm(route, flight);
      }
      // A route sent before that counts at its start where the aircraft
      // is now: set up there, as at a start, once, see armSentAtStart.
      if (route && !avionics && !settling) {
        this.armSentAtStart(route, flight);
      }
      // In a turnaround, once: whether a route counts at the stand, see
      // decide, the airport where the aircraft stands set up where none
      // does.
      if (
        !settling &&
        (route || noneKind(answer.reason) !== "wait") &&
        this.setup.turnaroundNew(this.tracker.blocks)
      ) {
        // The route flown, shown as it counted: still shown, its pilot
        // log and its fuel and payload, until the next takeoff, see
        // keptFlown.
        const d = this.details.get();
        const flown =
          !!route && this.counts(route) && !!d && d.route.id === route.id;
        this.countedRoutes.clear();
        this.decide(route, "here");
        if (route && !this.counts(route)) {
          this.notOffered(route);
          if (flown) {
            this.keptFlown = {
              id: route.id,
              takeoffs: this.tracker.blocks.takeoffs.length,
            };
          }
          this.turnedElsewhere(route, first);
        } else if (route && !nearStart(route)) {
          // Sent with a tap, see chose: set up once at its start.
          this.turnedElsewhere(route, first);
        }
        if (
          !avionics &&
          (route
            ? !this.counts(route) || !nearStart(route)
            : noneKind(answer.reason) === "none")
        ) {
          this.setUpAirport(this.noRouteWhy(route));
        }
      }
      // As the set-up at the route's start, once it is clear that no
      // route plugin loads the routes, which presets them itself; only
      // for a route that counts for this flight.
      if (route && this.counts(route) && !avionics && !settling && !first) {
        this.sayArrival(
          this.setup.arrive(route, () => this.flight === flight && inFlight()),
          route.id,
        );
      }
      this.refreshPage();
      return POLL_MS;
    }

    /**
     * Keeps the app's own cockpit set-up waiting for its route, also
     * while SkyDemonConnect doesn't answer, see CockpitSetup.keep; not
     * once a route plugin loaded the routes, which sets up itself, also
     * should it then fail to load the route.
     */
    keepSetup() {
      if (this.avionics) {
        this.setup.parked = null;
        this.setup.lateLoads = null;
        this.setup.forget(null, "the " + this.avionics + " loads the routes");
        return;
      }
      this.setup.keep(this.route, this.reason);
    }

    /**
     * Ends the flight left, see tick and pollOnce: its sends and loads end at their
     * next step, and the page offers none until the next one starts.
     */
    leaveFlight() {
      this.away = true;
      this.flight++;
      // What loading said stays, but not the mass: the next flight's
      // aircraft may be another.
      this.loader.stopWeighing();
      // The next tick in a flight is the next flight's, see tick, also
      // should this one not have seen the flight left; the live log ends
      // with it.
      this.tracking = false;
      this.live.set(null);
      this.withdraw();
      // Nor does a route wait for its start or the aircraft's position:
      // the next flight's offer takes it anew, and whether it counts.
      this.waiting = null;
      this.elsewhere = null;
      this.decidedFor = null;
      this.sendTapped = null;
      this.pluginChose = null;
      this.firstFor = null;
      this.decidedPos = null;
      this.noneHere = false;
      this.keptFlown = null;
      this.liftPending = false;
      this.movedSetUp = false;
      this.turnSetUp = false;
      this.movePending = false;
      this.startSetUp = null;
      this.countedRoutes.clear();
      this.nameSeq++;
      this.canSend.set(false);
      this.canLoad.set(false);
      this.canFile.set(false);
      this.showSetup("", [], null);
      this.pluginState = "";
      // Nothing is set up between flights, see the switch in Sender: the
      // next sends its route anew, which sets up then, see offer. Nor is
      // a route sent again, or set up, as a lookup ends now: see resend.
      this.setup.forget(null, "the flight was left");
      this.resendId = null;
      this.setupHeld = null;
      this.taxiStatus.set("");
      this.sent.set(false);
      this.status.set("Waiting for the flight to start");
      // The next flight counts its failed requests anew, see startFlight,
      // and says so again should SkyDemonConnect still not answer: down
      // says a text only as it changes.
      this.failing = null;
      this.refreshPage();
    }

    /**
     * Starts a new flight, see pollOnce: a route saved before it is only
     * sent at its start. Its first request comes AFTER_START_MS later,
     * which the page says.
     */
    startFlight() {
      this.status.set(STARTED_TEXT);
      this.away = false;
      this.flight++;
      this.startedAt = Date.now();
      this.flights++;
      // Its own simFlight, see pollOnce: the first seen is no restart.
      this.simFlight = null;
      // The flight before's wait for a route plugin, and an answer that
      // couldn't be read, are of that flight: its own asks anew.
      this.settleUntil = 0;
      this.unreadable = false;
      this.first = true;
      this.firstAsk = true;
      // Failed requests of the flight before count for nothing: the route
      // plugin asks anew from its own AFTER_START_MS on too, not every
      // RETRY_MS, as it asks for nothing between flights.
      this.failures = 0;
      this.failedFirst = false;
      // The aircraft may be another: its answers say whether a route
      // plugin loads the routes.
      this.avionics = false;
      this.pluginHad = null;
      this.lastId = null;
      this.seen = notFlown();
      this.flewSeen = false;
      this.asker.forget();
      this.elsewhere = null;
      this.decidedFor = null;
      this.sendTapped = null;
      this.pluginChose = null;
      this.firstFor = null;
      this.decidedPos = null;
      this.noneHere = false;
      this.keptFlown = null;
      this.liftPending = false;
      this.movedSetUp = false;
      this.turnSetUp = false;
      this.movePending = false;
      this.heldSeen = this.tracker.heldRestarts;
      this.startSetUp = null;
      this.countedRoutes.clear();
      this.nameSeq++;
      this.fromAirport = null;
      this.toAirport = null;
      this.sentId = null;
      this.sentSaid = "";
      this.noneSaid = "";
      this.pending = null;
      this.resendId = null;
      this.setupHeld = null;
      this.setup.reset();
      this.setupSteps.restart();
      this.setupDone = "";
      this.pluginFor = null;
      this.pluginEarlier = [];
      this.setupLanding = 0;
      this.setUpLoads = null;
      this.setupWas = null;
      this.pluginState = "";
      this.arrivalSaid = "";
      this.setupsRunning = 0;
      this.resyncFor = null;
      this.resyncWhy = "";
      this.loadReport = "";
      this.loader.putIn = null;
      this.pluginLoads = "";
      // The block times start over, should no tick of this flight have
      // yet, see tick: the flight before's would tell the page it has
      // moved off blocks. Not once one has: it may have seen the engine
      // start. The landings, takeoffs and turnaround start over all the
      // same, as the set-up does, see CockpitSetup.flown: else, as MSFS
      // restarts the flight, the run before's would be this one's.
      if (!this.tracking) {
        this.tracker.reset();
        this.timesShown = JSON.stringify(this.tracker.times);
        this.times.set(Object.assign({}, this.tracker.times));
      } else {
        this.tracker.blocks.forgetLegs();
      }
      this.taxiChecked = false;
      this.taxiOf = null;
      this.taxiLanding = 0;
      this.loadTurn = 0;
      this.taxiStatus.set("");
      this.said = "";
      // Its aircraft may be another, with other tanks and stations, and
      // the sim's facilities are looked up anew, as by the names of now,
      // without the flight before's failures.
      this.shown = null;
      this.showAgainAt = 0;
      this.facs = noFacilities();
      this.sayLoad("");
      // The flight's sends wait only for the avionics to be done with the
      // last one's, should they still be: the others end at their next
      // step, see stillGoes.
      this.queue = this.sending;
      this.refreshPage();
    }

    /**
     * Notes an answer that can't be read, e why, see pollOnce, logged
     * once until one can, and returns when to ask again: the page says
     * so, and offers nothing to do with the route.
     */
    unreadableAnswer(e) {
      if (!this.unreadable) {
        console.error("[SkyDemonConnect] unreadable route: " + errorText(e));
      }
      this.unreadable = true;
      // Send to avionics goes, and with it the notification that says to
      // tap it, offered again once one can be read, see offerAgain.
      this.withdraw();
      this.canSend.set(false);
      this.canLoad.set(false);
      this.canFile.set(false);
      this.status.set("SkyDemonConnect's route can't be read");
      this.sent.set(false);
      this.refreshPage();
      return POLL_MS;
    }

    /**
     * Notes a request SkyDemonConnect didn't answer, or answered with an
     * error, e, see pollFailed, and returns when to ask again. Once it is
     * down, the route's buttons go, and the page says so as text, once
     * until it answers again or says another; the route shown stays, but
     * for the flight before's, and its version goes. Until then all
     * stays.
     * firstAsk: it was the flight's first request, see failedFirst.
     */
    down(e, text, firstAsk) {
      if (this.failures === 0) {
        this.failedFirst = !!firstAsk;
      }
      if (!this.pollFailed(e, ROUTE_URL)) {
        return POLL_MS;
      }
      if (this.failing !== text) {
        this.failing = text;
        this.route = null;
        // Tells nothing of whether a route is saved, see noneKind.
        this.reason = text;
        // Send to avionics goes, and with it the notification that says
        // to tap it, offered again once it answers, see offerAgain.
        this.withdraw();
        // The route shown stays, e.g. its pilot log in flight, but for
        // the flight before's, see startFlight: none was shown since.
        if (this.shown === null) {
          this.show(null);
        }
        this.canSend.set(false);
        this.canLoad.set(false);
        this.canFile.set(false);
        this.sent.set(false);
        this.connectVersion.set("");
        this.status.set(text);
        this.refreshPage();
      }
      return RETRY_MS;
    }

    /**
     * Takes in the answer to a poll: route null without one, reason then
     * why, if SkyDemonConnect says. While settling a new route is shown,
     * not yet offered.
     * @param {ServerRoute | null} route
     */
    update(route, avionics, first, settling, reason) {
      this.route = route;
      this.setup.refreshWaiting(route);
      this.reason = route ? "" : reason || "";
      // After a takeoff from a long stand on blocks with the engines
      // running, with the first answer that tells, see heldTurnaround.
      if (this.liftPending && (route || noneKind(this.reason) !== "wait")) {
        this.liftPending = false;
        this.decideLifted(route);
      }
      // After a move, with the first answer that tells, see decideMoved.
      if (this.movePending && (route || noneKind(this.reason) !== "wait")) {
        this.movePending = false;
        this.decideMoved(route, first);
      } else if (!this.movePending) {
        this.countRoute(route, first);
      }
      if (route) {
        this.followPlugin(route);
      }
      // What the app's own cockpit set-up said is of its route: it stays
      // until another comes, also through an answer without one, as the
      // set-up runs once a flight; leaveFlight clears it. One of the
      // airport alone stays until a route's replaces it, see saySetup.
      if (
        !this.setupByPlugin &&
        route &&
        route.id !== this.setupShownFor &&
        !(this.setupShownFor || "").startsWith(AIRPORT_ROUTE)
      ) {
        this.showSetup("", [], null);
      }
      this.show(route);
      this.showCanLoad();
      this.files.takeIn(route);
      if (route && this.counts(route) && !avionics) {
        this.resync(route);
      }
      // Without a route for this flight, the airport where the aircraft
      // stands sets up, once a flight, at its start, see
      // CockpitSetup.airport: by the route plugin where it loads the
      // routes. Without an answer's route only before any came in this
      // flight: one for a moment, e.g. as SkyDemonConnect reads the
      // route anew, isn't the flight's. So does it in a turnaround where
      // the flight flown began, e.g. after a circuit: the route counts,
      // but no turnaround sets it up again, see CockpitSetup.flewFrom.
      // Only with the aircraft at that route's start. At its
      // destination, the route flown starts where the flight flown
      // began too, and still counts as this runs. The turnaround
      // decides right after that it doesn't, see pollOnce, and sets up
      // the airport as the route starts elsewhere.
      if (
        !avionics &&
        !settling &&
        (route
          ? !this.counts(route) ||
            (nearStart(route) && this.setup.flewFrom(route))
          : this.noneHere && noneKind(this.reason) === "none")
      ) {
        this.setUpAirport(this.noRouteWhy(route));
      }

      if (avionics) {
        // The G1000, or other avionics, load this route, and the ones
        // after it.
        if (this.avionics !== avionics) {
          this.avionics = avionics;
          console.log(
            "[SkyDemonConnect] the " + avionics + " loads the routes",
          );
        }
        // What the page said is of the route before: shown again should
        // the route plugin give this one up, it would tell of another.
        if (route && route.id !== this.lastId) {
          this.lastId = route.id;
          this.said = "";
        }
        if (route) {
          this.pluginHad = route.id;
        }
        this.waiting = null;
        this.withdraw();
        const told = this.pluginRoute;
        // Its button loads it there, see sendNewest.
        this.canSend.set(!!route && told.state !== "tooMany");
        // Of a tap on Load: one on Set up the cockpit now says so in the
        // cockpit's place, see PageState.
        const asking = route && this.asking(DO_LOAD);
        const did =
          route &&
          pluginRouteText(
            avionics,
            told.state,
            told.text,
            route,
            this.nameOf(route),
          );
        this.sent.set(!!route && this.counts(route) && told.state === "loaded");
        // What the pilot tapped, until the plugin took it, see PluginAsker.
        // Its question first then, as it waits for the pilot. Else no route for
        // this flight, see countRoute: said, as the MFD says it, see
        // noneText. None at all: why, as without a route plugin. Else what
        // the route plugin did with it.
        this.status.set(
          !route
            ? noRouteYetText(reason)
            : asking ||
                (!this.counts(route) && told.state !== "asked"
                  ? this.noneText(route)
                  : did ||
                    "The " +
                      avionics +
                      " loads SkyDemon's routes in this aircraft"),
        );
        return;
      }
      // Held for the route plugin, see pollOnce: the page and the log
      // still have the route as its, with what the page said, until the
      // hold ends without it, but offer nothing to do with it.
      if (this.avionics && settling) {
        this.canSend.set(false);
        return;
      }
      // Gone, or failed to load this route for good: SkyDemonConnect then
      // leaves it to the app, see routeserver.FailedParam.
      if (this.avionics) {
        console.log(
          "[SkyDemonConnect] the " +
            this.avionics +
            " no longer loads the route: Send sends it",
        );
      }
      this.avionics = false;

      if (!route) {
        // Send to avionics is gone: so is the notification that says to
        // tap it, offered again should the route come back, see
        // offerAgain.
        this.withdraw();
        this.canSend.set(false);
        this.sent.set(false);
        this.status.set(noRouteYetText(reason));
        return;
      }

      this.canSend.set(true);
      this.sent.set(route.id === this.sentId);
      if (route.id === this.lastId) {
        // Again, e.g. after SkyDemonConnect was back, or the G1000 gone.
        // Or failed to load it, or can't ask, see pluginRoute.
        const { state, text } = this.pluginRoute;
        this.status.set(
          this.said ||
            (state === "failed" && text
              ? text + ": tap Send to avionics"
              : state === "unasked" && text
                ? text + ": tap Send to avionics"
                : NOT_SENT_TEXT),
        );
        // A resend its lookup was done for meanwhile goes now, and one
        // waiting, see offer, is taken again: see recheck; offered, its
        // notification comes again, should it have gone with the button.
        if (!settling) {
          this.resend(route);
          this.recheck(route);
          this.offerAgain(route);
        }
        // No route for this flight: how far away it starts, anew, as the
        // aircraft moves, e.g. after a move on the ground or in a
        // turnaround, where nothing waits to say it again.
        if (
          !this.counts(route) &&
          this.noneSaid !== "" &&
          this.said === this.noneSaid
        ) {
          this.sayNotSent(route);
        }
        this.sayCounts(route);
        return;
      }
      // No route for this flight after a takeoff from a stand on blocks,
      // see decideLifted, as the page says: not offered, as it doesn't
      // count, nor waited for; saved again, it does, see countRoute. Not
      // one that is none at the flight's start: offer has it wait for its
      // start, see recheck.
      if (this.elsewhere === route.id && this.elsewhereFrom) {
        this.lastId = route.id;
        this.withdraw();
        this.waiting = null;
        return;
      }
      if (settling) {
        this.withdraw();
        this.status.set(
          "Not sent yet: waiting to see whether the avionics load it by themselves",
        );
        return;
      }
      this.lastId = route.id;
      this.offer(route, first);
    }

    /**
     * Decides anew which route counts, see decide, as the aircraft moved
     * on the ground, see movedOnGround, with the first answer after it
     * that tells, see update: any route counts only where it starts
     * within NEAR_START_M of where the aircraft stands now, as in a
     * turnaround, or once saved again or sent with a tap since, see
     * countRoute and counted. One that is none is said so. One not sent
     * waits for its start again, also where the aircraft flew before the
     * move, as at a flight's start: see recheck, which sends it. Not one
     * a route plugin had, which may load it anew after the move: that one
     * takes Send, should the plugin have given it up.
     * @param {ServerRoute | null} route
     */
    decideMoved(route, first) {
      if (route && !this.firstFor) {
        this.firstFor = { id: route.id, first };
      }
      this.decide(route, "here");
      if (!route) {
        return;
      }
      if (!this.counts(route)) {
        this.sayNotSent(route);
      }
      const sending = !!this.pending && this.pending.id === route.id;
      const had = this.pluginHad === route.id;
      if (this.sentId !== route.id && !sending && !had) {
        const w = this.waiting;
        this.waiting = {
          first: w ? w.first : first,
          start: true,
          savedBefore: !!w && !!w.savedBefore,
        };
      }
    }

    /**
     * Why route, sent, sets up the cockpit once the aircraft is at its
     * start, see armSentAtStart: "move", "turnaround" or "tap", "" where
     * it doesn't.
     * @param {ServerRoute} route
     */
    setsUpThere(route) {
      if (this.sentId !== route.id) {
        return "";
      }
      return this.movedSetUp
        ? "move"
        : this.turnSetUp
          ? "turnaround"
          : this.startSetUp === route.id
            ? "tap"
            : "";
    }

    /**
     * Sets up route, the newest, sent before the move, see movedSetUp,
     * or before a turnaround where it didn't count, see turnSetUp, or
     * with a tap away from its start, see startSetUp, once it counts at
     * its start where the aircraft is now: as at a start, once, see
     * armAtStart.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    armSentAtStart(route, flight) {
      const kind = this.setsUpThere(route);
      if (!kind || !this.counts(route) || !atStart(route)) {
        return;
      }
      this.movedSetUp = false;
      this.turnSetUp = false;
      this.startSetUp = null;
      this.armAtStart(
        route,
        flight,
        kind === "tap" ? "at its start" : "after the " + kind,
        kind === "move"
          ? "sent before the aircraft moved"
          : kind === "turnaround"
            ? "sent before the turnaround"
            : TAPPED_WHY,
      );
    }

    /**
     * Has route, the newest, no route for this flight as a turnaround
     * decided, see decide, go by itself once it counts at its start
     * before the aircraft has flown since, see countRoute, as after a
     * move, see decideMoved: one not sent waits for its start, see
     * recheck, which sends it; one sent before sets up there, see
     * turnSetUp. Not one that starts where the flight flown began, see
     * CockpitSetup.flewFrom, e.g. a circuit, which only a tap sets up,
     * nor one being sent, nor one a route plugin had, which loads it.
     * @param {ServerRoute} route
     * @param {boolean} first
     */
    turnedElsewhere(route, first) {
      const sending = !!this.pending && this.pending.id === route.id;
      if (
        sending ||
        this.pluginHad === route.id ||
        this.setup.flewFrom(route)
      ) {
        return;
      }
      if (this.sentId === route.id) {
        this.turnSetUp = true;
        return;
      }
      const w = this.waiting;
      this.waiting = {
        first: w ? w.first : first,
        start: true,
        savedBefore: !!w && !!w.savedBefore,
      };
    }

    /**
     * Takes a takeoff after a long stand on blocks with the engines
     * running, which starts the block times and the pilot log anew for
     * the next flight, see Blocks.nextOffBlocks, as a turnaround, see
     * decideLifted: at once, or, while SkyDemonConnect doesn't answer or
     * tells nothing yet, with the first answer that tells, see update.
     */
    heldTurnaround() {
      if (this.away) {
        return;
      }
      this.liftPending = true;
      this.liftedAt = Date.now();
      this.setup.nextFlight();
      if (
        this.failing === null &&
        !this.unreadable &&
        (this.route || noneKind(this.reason) !== "wait")
      ) {
        this.liftPending = false;
        this.decideLifted(this.route);
      }
    }

    /**
     * Decides anew which route counts, see decide, for the next flight,
     * which took off after a long stand on blocks with the engines
     * running, see heldTurnaround: as in a turnaround, the newest route,
     * route, null for none, only where it starts where the aircraft took
     * off from the stand, see Blocks.flightTakeoff, not where it lifted
     * off since, or was saved since, else none, said so and its offer
     * taken back, see notOffered; the route flown no longer shown. One
     * that counts there but was never sent, e.g. one that waited for its
     * start, is offered with a notification, as one saved during the
     * flight, where no route plugin loads the routes.
     * Never a set-up, as it is in the air. A flight without a route is
     * named by the stand, the airport of the landing before, where the
     * flight before was one without a route too, else by the airport
     * where the aircraft took off from the stand, see decide.
     * @param {ServerRoute | null} route
     */
    decideLifted(route) {
      const stand = this.flightName() !== "" ? this.toAirport : null;
      this.countedRoutes.clear();
      this.keptFlown = null;
      this.decide(route, "lifted");
      // The tracker starts at the first leg only the route held as the
      // aircraft took off, that counts for the flight, while the aircraft
      // is still near where it lifted off: one that comes later, also one
      // saved since and decided only now, or one decided only once the
      // aircraft flew on, past its first point, is picked as any new in
      // the air, see Tracker.follow.
      const blocks = this.tracker.blocks;
      const liftOff = blocks.takeoffs[blocks.flightTakeoff];
      const here = positionKnown() ? planePosition() : null;
      const away =
        !liftOff ||
        !here ||
        distanceM(liftOff.lat, liftOff.lon, here.lat, here.lon) > NEAR_START_M;
      if (!route || !this.counts(route) || this.savedSinceLift(route) || away) {
        this.tracker.heldStart = false;
      }
      const engines = simCount("NUMBER OF ENGINES", MAX_ENGINES) > 1;
      console.log(
        "[SkyDemonConnect] taken off after a stand on blocks with the" +
          (engines ? " engines" : " engine") +
          " running, a new flight: " +
          (route && this.counts(route)
            ? this.nameOf(route) + " counts for it"
            : "no route for it"),
      );
      if (route && !this.counts(route)) {
        this.notOffered(route);
      } else if (
        route &&
        !this.avionics &&
        route.id === this.lastId &&
        this.sentId !== route.id &&
        !(this.pending && this.pending.id === route.id) &&
        !this.chose(route)
      ) {
        // Counts from where the aircraft took off, but never sent, e.g.
        // one that waited for its start: offered as one saved during the
        // flight, with one notification, not taken as new by update. One
        // that isn't the last taken in yet is offered there. One saved
        // again since the takeoff, unchanged, counts as one saved during
        // the flight, see decide, and is said to be one.
        this.withdraw();
        this.waiting = { first: false, start: false, notify: true };
        this.say(
          this.savedSinceLift(route)
            ? OFFERED_TEXT
            : "Not sent yet: " +
                this.nameOf(route) +
                " starts near where the aircraft took off. Tap Send to avionics to load it",
        );
        this.notifyOffer(route);
      }
      // Named by the stand at once, not by the search decide started.
      if (!this.counts(route) && stand !== null) {
        this.nameSeq++;
        this.fromAirport = stand;
      }
      this.refreshPage();
    }

    /**
     * Says that route, the newest, is no route for this flight, see
     * sayNotSent, as decided in a turnaround or after a takeoff from a
     * long stand on blocks, see decideLifted and pollOnce, and takes back
     * its offer: its notification to tap Send to avionics, and its wait,
     * see offer, as update does for a route decided so later. Not a wait
     * of one saved before the flight, which is offered once saved again,
     * see recheck.
     * @param {ServerRoute} route
     */
    notOffered(route) {
      this.withdraw();
      if (this.waiting && !this.waiting.savedBefore) {
        this.waiting = null;
      }
      this.sayNotSent(route);
    }

    /**
     * Why the cockpit set-up sets up the airport where the aircraft
     * stands, as no route counts, route the newest, null for none, or as
     * the one that counts starts where the flight flown began, see
     * CockpitSetup.flewFrom: for its lines, see CockpitSetup.airport.
     * @param {ServerRoute | null} route
     */
    noRouteWhy(route) {
      if (route && this.counts(route) && this.setup.flewFrom(route)) {
        return "your newest route starts where the aircraft took off";
      }
      if (route) {
        return (
          "your newest route starts " +
          nmText(distanceFromStart(route)) +
          " NM away"
        );
      }
      return "no SkyDemon route on this PC";
    }

    /**
     * Takes what an answer, of routeOf, says of the cockpit set-up: the
     * switch, unless the request was asked before a tap on it was done,
     * at switched, see CockpitSwitch.takeIn, that of the fuel and payload
     * alike, at loadsSwitched, and, while avionics, a route
     * plugin's name, load the routes, what its set-up did, its summary,
     * see pluginSetupText, at the time it was first seen, and its lines,
     * see setupText, shown until the flight ends or it starts over, else
     * what it does, see showSetupState; and what the plugin did with the
     * route, see pluginRoute.
     */
    takeSetup(answer, avionics, switched, loadsSwitched) {
      this.setupSwitch.takeIn(answer.setup, switched);
      this.setup.on = this.setupSwitch.on.get();
      this.loadsSwitch.takeIn(answer.loads, loadsSwitched);
      this.setup.loadsOn = this.loadsSwitch.on.get();
      this.pluginState = avionics ? answer.setupState || "" : "";
      this.pluginRoute = {
        state: answer.routeState || "",
        text: answer.routeText || "",
        chosen: !!answer.routeChosen,
      };
      if (avionics) {
        this.notifyArrival(
          answer.setupDone || answer.setupState || "",
          avionics,
        );
      }
      if (avionics && answer.setupDone) {
        // A change without an answer without it between is the same
        // set-up, its values read again, see CockpitSetup.recheck: at
        // the time it was first seen; but a set again, of a route saved
        // again, see CockpitSetup.again, at its own, as its line, the
        // MFD's, first comes or changes. So is another set-up, e.g. of
        // the airport alone after the landing, which may start and end
        // between two requests: its line changed, and so did another of
        // the lines both have, where neither the new nor the old one
        // says of a value read back off, see READ_BACK_OFF, as a read
        // again says a value anew only in place of its line, or after the
        // others, see RecheckPass.say, which a longer line may push out,
        // see setupDoneText; or once the reads again are over,
        // READ_AGAIN_S after the set-up.
        // One with a tap on Set up the cockpit now is another by the time
        // it tells, also where it set the same.
        const lines = answer.setupDone.split("\n");
        const was = this.setupDone.split("\n");
        const tapped = lines.find((l) => l.includes(SET_UP_TAPPED));
        const now = SimVar.GetSimVarValue("E:ZULU TIME", "seconds");
        const since =
          (now - this.setupDoneAt + SECONDS_PER_DAY) % SECONDS_PER_DAY;
        const again = lines[0].startsWith(SET_AGAIN_HEAD);
        const loads = (l) => l.startsWith(LOADED_LINE_START);
        // Whether it loaded the fuel and payload since the last answer,
        // also late, in the turnaround, see CockpitSetup.loadLate.
        let loaded = lines.some(loads) && !was.some(loads);
        if (
          !this.setupDone ||
          (tapped && !was.includes(tapped)) ||
          (lines[0] !== was[0] &&
            (again ||
              since >= READ_AGAIN_S ||
              lines
                .slice(1, was.length)
                .some(
                  (l, i) =>
                    l !== was[i + 1] &&
                    !READ_BACK_OFF.test(l) &&
                    !READ_BACK_OFF.test(was[i + 1]),
                )))
        ) {
          this.setupDoneAt = now;
          this.setupLanding = this.setup.landing;
          this.pluginFor = answer.route ? answer.route.id : null;
          // One that has all of the lines before it but that of the fuel
          // and payload, loaded since, see CockpitSetup.loadLate, is the
          // same set again.
          const goesOn =
            was[0].startsWith(SET_AGAIN_HEAD) &&
            was
              .slice(1)
              .every(
                (l) =>
                  lines.includes(l) ||
                  l.startsWith("Fuel and payload not loaded: "),
              );
          if (!again) {
            this.pluginEarlier = [];
            this.setUpLoads = answer.route;
            loaded = lines.some(loads);
          } else if (!goesOn) {
            this.pluginEarlier = this.pluginEarlier.concat(was.slice(1));
          }
        } else if (answer.route && this.countsForNewest(answer.route)) {
          this.pluginFor = answer.route.id;
        }
        // In place of what the app put in.
        if (loaded) {
          this.setUpLoads = answer.route;
          this.loader.putIn = null;
        }
        this.setupDone = answer.setupDone;
        // A set again loads none, and has no line of them.
        this.pluginLoads =
          lines.find((l) =>
            /^Fuel (?:and payload, SkyDemon's|(?:and payload )?only partly)/.test(
              l,
            ),
          ) || this.pluginLoads;
        this.showSetup(
          "The " +
            avionics +
            ": " +
            pluginSetupText(
              lines[0],
              zuluText(this.setupDoneAt),
              lines.slice(1),
            ),
          lines.slice(1),
          null,
          pluginSetupWarn(lines[0], lines.slice(1)),
          this.pluginEarlier,
        );
        this.setupByPlugin = true;
      } else if (avionics) {
        // Still loading the routes, but without what it did: it started
        // over, e.g. in a flight of its own, and sets up anew.
        this.setupDone = "";
        this.pluginEarlier = [];
        if (this.setupByPlugin) {
          this.showSetup("", [], null);
        }
      }
      // Else what the route plugin's did stays until the flight ends, see
      // leaveFlight, also once it no longer loads the routes, as it gave
      // up a route: the server then no longer says it.
    }

    /**
     * Whether the set-up a route plugin told, of the route of pluginFor,
     * counts for route, the newest, too, without having told of it: a
     * route saved again, or another from the same start, loaded there
     * before the aircraft has flown, changes nothing it set, see
     * CockpitSetup.again, which tells where it does, and before it that it
     * waits to, for power, see CockpitSetup.pending.
     * @param {ServerRoute} route
     */
    countsForNewest(route) {
      return (
        this.pluginFor === null ||
        (this.pluginRoute.state === "loaded" &&
          !this.pluginState.includes(AGAIN_YET_TEXT) &&
          this.setupFlew() === false &&
          sameStart(route, this.setUpLoads) &&
          this.setup.whyNot(route) === "")
      );
    }

    /**
     * Shows what a cockpit set-up did: its summary and its lines, of the
     * app's own for the route of ID shownFor, null for none; warn: the
     * aircraft didn't take some of it; earlier, of a set again, what was
     * set before it, see setupEarlier; of, the ID of the route set up,
     * where that is another, see setUpAlready.
     * @param {string} summary
     * @param {string[]} lines
     * @param {string | null} shownFor
     * @param {boolean} [warn]
     * @param {string[]} [earlier]
     * @param {string | null} [of]
     */
    showSetup(
      summary,
      lines,
      shownFor,
      warn = false,
      earlier = [],
      of = shownFor,
    ) {
      this.setupShownFor = shownFor;
      this.setupByPlugin = false;
      this.setupWarn = warn;
      this.setupEarlier = earlier;
      if (summary !== "" && !summary.startsWith(ARRIVAL_HEAD)) {
        this.setupWas = { summary, lines, warn, earlier, of };
      }
      this.setupStatus.set(summary);
      if (JSON.stringify(lines) !== JSON.stringify(this.setupLines.get())) {
        this.setupLines.set(lines);
      }
      this.refreshPage();
    }

    /**
     * Whether Load can load: on the ground, the newest route's loads, once
     * the page shows them, as the route shown may be an older one until
     * the sim found the newer one's facilities.
     */
    showCanLoad() {
      const d = this.details.get();
      const route = this.route;
      this.canLoad.set(
        !this.unreadable &&
          this.counts(route) &&
          !!route &&
          !!d &&
          resyncKey(d.route) === resyncKey(route) &&
          (d.route.loads || []).length > 0 &&
          onGround(),
      );
    }

    /**
     * Shows a route on the page when it changed, also its loads; the same
     * one's fuel and payload anew on the ground, see refreshPlan.
     * @param {ServerRoute | null} route
     */
    show(route) {
      const key = routeKey(route);
      const again = this.showAgainAt > 0 && Date.now() >= this.showAgainAt;
      if (key === this.shown && !again) {
        if (route && onGround()) {
          this.refreshPlan(true);
        }
        return;
      }
      this.shown = key;
      this.showAgainAt = 0;
      if (!route) {
        this.details.set(null);
        return;
      }

      // What was loaded no longer is what is planned.
      const loads = loadsKey(route);
      if (loads !== this.shownLoads) {
        this.shownLoads = loads;
        this.sayLoad("");
      }

      // The fuel and payload shown go into the aircraft of now at once, as
      // Load's do, e.g. another one in a new flight: the details shown
      // may wait a minute or more for the facilities of the route.
      this.refreshPlan();

      this.facilitiesFor(route)
        .then(({ facs, idents, failed }) => {
          // Not when a newer answer came meanwhile.
          if (this.shown === key) {
            this.details.set({
              route,
              legs: legsOf(route, facs, idents),
              plan: safeLoadPlan(route),
            });
            this.showCanLoad();
            this.refreshPage();
            if (failed) {
              this.showAgainAt = this.retryAt();
            }
          }
        })
        .catch((e) => {
          // Shown again once the lookup is tried again.
          if (this.shown === key) {
            this.showAgainAt = this.retryAt();
          }
          console.error("[SkyDemonConnect] route not shown: " + errorText(e));
        });
    }

    /**
     * Works out the fuel and payload shown anew, as they go into the
     * aircraft of now, as Load's do: with each answer on the ground, as
     * the aircraft's tanks and stations may change, e.g. in its Mass &
     * balance. quiet: a failure isn't logged again, as it was when the
     * route was first shown.
     */
    refreshPlan(quiet) {
      const d = this.details.get();
      if (!d) {
        return;
      }
      const plan = safeLoadPlan(d.route, quiet);
      if (JSON.stringify(plan) !== JSON.stringify(d.plan)) {
        this.details.set(Object.assign({}, d, { plan }));
      }
    }

    /**
     * The sim's facilities of a route, looked up once per route: see
     * facilitiesOf.
     * @param {ServerRoute} route
     * @param {boolean} [fresh]
     * @returns {Promise<FacilitiesFound>}
     */
    facilitiesFor(route, fresh) {
      const facs = this.facs;
      const same = facs.id === route.id;
      const again =
        same && facs.retryAt > 0 && (fresh || Date.now() >= facs.retryAt);
      if (!same || again) {
        // A failed lookup is tried again from its retryAt on, or right
        // away when fresh, as for Send: one that failed for an airport
        // fails, one that failed for a navaid or waypoint has user
        // waypoints there meanwhile. Its user waypoints keep the idents
        // of the first.
        const names = same ? facs.names : pointNames(route);
        const found = facilitiesOf(this.facLoader, route, names);
        /** @type {RouteFacilities} */
        const tried = {
          id: route.id,
          names,
          found,
          retryAt: 0,
          waitMs: same ? facs.waitMs : 0,
          result: null,
        };
        this.facs = tried;
        const later = () => {
          tried.waitMs =
            tried.waitMs > 0
              ? Math.min(tried.waitMs * 2, LOOKUP_RETRY_MAX_MS)
              : LOOKUP_RETRY_MS;
          tried.retryAt = Date.now() + tried.waitMs;
        };
        found
          .then((r) => {
            tried.result = r;
            if (r.failed) {
              later();
            }
            this.resend(route);
          }, later)
          .catch((e) => {
            console.error("[SkyDemonConnect] not sent again: " + errorText(e));
          });
      }
      // Set with its route's ID, above or before.
      return /** @type {Promise<FacilitiesFound>} */ (this.facs.found);
    }

    /**
     * A route's name, see routeNameOf, by its facilities once they are
     * known, else its file's.
     * @param {ServerRoute} route
     */
    nameOf(route) {
      const facs = this.facs;
      return routeNameOf(
        route,
        facs.id === route.id && facs.result ? facs.result.facs : null,
      );
    }

    /**
     * A route's name once its facilities are looked up: see nameOf.
     * @param {ServerRoute} route
     */
    named(route) {
      return this.facilitiesFor(route).then(
        () => this.nameOf(route),
        () => route.name,
      );
    }

    /**
     * Sends route once more when it was sent by itself with positions for
     * the navaids and waypoints not found, now found, or wasn't sent as
     * its lookup failed, now done, if it is still the newest and the
     * aircraft still at its start: see offer. Called once its lookup is
     * done, and with each answer after, as SkyDemonConnect may not have
     * answered then: without its answer, or with one that can't be read,
     * there is no newest route to tell by, and the resend waits for the
     * next that can. Not between flights, as a lookup ends after the
     * flight was left: the next sends anew.
     * @param {ServerRoute} route
     */
    resend(route) {
      if (this.away || !inFlight() || this.unreadable) {
        return;
      }
      const facs = this.facs;
      const held = this.setupHeld;
      // The cockpit set-up held back for the points not found, see
      // sendNow, once a lookup after it is done, by what it found.
      if (
        held &&
        held.id === route.id &&
        facs.id === route.id &&
        facs.result &&
        facs.result !== held.result
      ) {
        if (this.avionics) {
          // The route plugin sets up instead.
          this.setupHeld = null;
        } else if (this.route && this.route.id === route.id) {
          this.setupHeld = null;
          this.setUp(route, facs.result.facs, this.flight);
        }
        // Else, without a route just then, e.g. as SkyDemonConnect
        // answered without one, it stays held: the next answer with the
        // route calls this again, see update.
      }
      // A route not sent yet, as its lookup failed, goes with positions
      // for the points still not found; one sent with them only once
      // they are.
      if (
        this.resendId !== route.id ||
        !this.route ||
        facs.id !== route.id ||
        !facs.result ||
        (facs.result.failed > 0 && this.sentId === route.id)
      ) {
        return;
      }
      this.resendId = null;
      if (this.route.id === route.id && !this.avionics && atStart(route)) {
        console.log(
          "[SkyDemonConnect] " +
            this.nameOf(route) +
            (this.sentId === route.id
              ? " sent again with its points"
              : " sent, looked up again"),
        );
        this.send(
          route,
          true,
          this.sentId === route.id
            ? "sent by itself again with its points"
            : "sent by itself at its start, looked up again",
        );
      }
    }

    /** When the newest route's failed lookup is tried again. */
    retryAt() {
      return this.facs.retryAt || Date.now() + LOOKUP_RETRY_MS;
    }

    /**
     * Sends a new route near its start on the ground. Elsewhere it waits
     * for Send, and says so, also for a route saved before the flight:
     * see savedBefore. Without the aircraft's position yet, it waits for
     * it; until the aircraft has flown, one not sent waits for it at its
     * start, as the position the sim had at first may be one from before
     * the flight: see recheck.
     */
    offer(route, first) {
      const was = this.waiting;
      this.withdraw();
      this.waiting = null;

      // Picked again after another one that wasn't sent since: also at its
      // start, Send again sends it.
      if (route.picked && this.sentId === route.id) {
        this.decided(route, "picked, sent before");
        this.say(this.sentSaid);
        return;
      }

      if (!positionKnown()) {
        // E.g. as the flight is still being placed.
        this.decided(route, "not sent yet, no position");
        this.waiting = { first, position: true };
        this.say("Not sent yet: waiting for the aircraft's position");
        return;
      }

      if (atStart(route)) {
        this.decided(route, "sent by itself, at its start");
        let why = "sent by itself at its start";
        if (was && was.position) {
          why += ", once the sim had the aircraft's position";
        } else if (was && was.savedBefore) {
          why += ", saved again during the flight";
        }
        this.send(route, true, why);
        return;
      }

      if (savedBefore(route, this.startedAt, first)) {
        // Saved before the flight: likely one for another day, at the
        // flight's start on the ground no route for it, see countRoute.
        this.decided(route, "saved before the flight, not sent");
        this.waiting = { first, start: true, savedBefore: true };
        this.sayNotSent(route);
        return;
      }

      this.decided(route, "offered");
      this.waiting = { first, start: true, notify: true };
      this.say(route.picked ? PICKED_TEXT : OFFERED_TEXT);
      return this.notifyOffer(route);
    }

    /**
     * Notifies the pilot of route, offered, see offer, to tap Send to
     * avionics: by its name once its airports are known, unless withdrawn
     * by then. Permanent, until withdrawn, see withdraw. Once, also where
     * the EFB shows no notification: notified again only once withdrawn,
     * see offerAgain.
     * @param {ServerRoute} route
     */
    notifyOffer(route) {
      this.offering = route.id;
      return this.named(route)
        .then((name) => {
          if (this.offering === route.id) {
            this.offering = null;
            if (this.waiting) {
              this.waiting.notify = false;
            }
            this.offered = this.notify(
              "New SkyDemon route " +
                name +
                ": open SkyDemonConnect and tap Send to avionics to load it",
              "info",
              "SkyDemon route",
            );
          }
        })
        .catch((e) => {
          // A fault of the page's: logged, not left unhandled, as no
          // caller waits for it.
          console.error(
            "[SkyDemonConnect] new route not notified: " + errorText(e),
          );
        });
    }

    /**
     * Takes the newest route again, with each answer while it waits, see
     * offer: offered once the sim has the aircraft's position, or anew
     * once saved again during the flight; sent by itself once the
     * aircraft is on the ground at its start, unless it has flown since,
     * as the set-up takes it, see setupFlew, which ends that wait: since
     * the last turnaround, or, for a wait from before it, while it
     * waited, see pollOnce. Meanwhile the page says how far away one
     * saved before the flight starts.
     */
    recheck(route) {
      const w = this.waiting;
      if (!w || !positionKnown()) {
        return;
      }
      if (
        w.position ||
        (w.savedBefore && !savedBefore(route, this.startedAt, w.first))
      ) {
        this.offer(route, w.first);
        return;
      }
      // Not once the aircraft has flown: it would go as the aircraft
      // lands at its start.
      if (w.start && (w.flown || this.setupFlew() !== false)) {
        this.decided(route, "not sent by itself at its start, as flown since");
        // One saved before the flight is still offered once saved again.
        w.start = false;
      } else if (w.start && atStart(route)) {
        this.waiting = null;
        this.decided(route, "sent by itself, at its start now");
        this.withdraw();
        this.send(
          route,
          true,
          "sent by itself as the aircraft got to its start" +
            (w.savedBefore ? ", saved before the flight" : ""),
        );
        return;
      }
      if (w.savedBefore && !w.start && nearStart(route)) {
        // Not where it hasn't flown since a turnaround, as the set-up
        // takes it: a wait from before it stays where the route starts
        // where the flight flown began, which only a tap sends, see
        // turnedElsewhere.
        if (this.setupFlew() !== false) {
          this.say(
            "Not sent: you have already flown. Tap Send to avionics to load it",
          );
        }
      } else if (w.savedBefore) {
        this.sayNotSent(route);
      }
    }

    /**
     * Notifies the pilot again of route, offered, see offer, while it
     * still waits for a tap on Send to avionics: its notification was
     * withdrawn as the button went, see update and down, or withdrawn
     * before it was shown. Not while it is being notified, or was sent,
     * nor where none was shown to withdraw, see notifyOffer.
     * @param {ServerRoute} route
     */
    offerAgain(route) {
      const w = this.waiting;
      if (
        w &&
        w.notify &&
        this.sentId !== route.id &&
        !this.offered &&
        this.offering === null
      ) {
        this.notifyOffer(route);
      }
    }

    /**
     * Says of route what notSentText does, kept as noneSaid where it is
     * no route for this flight, until it counts again: see sayCounts.
     * @param {ServerRoute} route
     */
    sayNotSent(route) {
      this.say(this.notSentText(route));
      this.noneSaid = this.elsewhere === route.id ? this.said : "";
    }

    /**
     * Once route, the newest, said to be no route for this flight, see
     * sayNotSent, counts again, e.g. after a move on the ground back to
     * its start: says again that it was sent, where it was, or is being
     * sent, else that it wasn't.
     * @param {ServerRoute} route
     */
    sayCounts(route) {
      if (
        this.noneSaid === "" ||
        this.said !== this.noneSaid ||
        !this.counts(route)
      ) {
        return;
      }
      this.noneSaid = "";
      if (this.pending && this.pending.id === route.id) {
        this.say(SENDING_TEXT);
        return;
      }
      this.said = this.sentId === route.id ? this.sentSaid : "";
      this.status.set(this.said || NOT_SENT_TEXT);
    }

    /**
     * What the page says of route, saved before the flight, away from its
     * start: no route for this flight where it is none, see countRoute,
     * else how far away it starts, see awayText.
     * @param {ServerRoute} route
     */
    notSentText(route) {
      return this.elsewhere === route.id
        ? this.noneText(route)
        : awayText(route);
    }

    /**
     * What the page says of route, no route for this flight, see
     * countRoute: how far away it starts, see noRouteText. Where a route
     * plugin loads the routes, also what has it count: a tap on Load, see
     * sendNewest. Near its start, it says that the flight began elsewhere,
     * as the aircraft flew there since, not that it starts 0.0 NM away:
     * before the aircraft has flown, it counts there. True on the approach
     * there too.
     * @param {ServerRoute} route
     */
    noneText(route) {
      const name = this.nameOf(route);
      const text = noRouteText(route, name, this.elsewhereFrom);
      if (!this.avionics) {
        return text;
      }
      const load = ". To use it, tap Load in the " + this.avionics;
      return !this.elsewhereFrom && nearStart(route)
        ? "No route for this flight: your newest, " +
            name +
            ", starts near here, but this flight began elsewhere" +
            load
        : text + load;
    }

    /**
     * Sets up the cockpit without a route, for the airport where the
     * aircraft stands, see CockpitSetup.airport, why for its lines, as no
     * route counts for this flight: by itself once a flight at its start,
     * or, tapped, anew with a tap on Send, see sendNewest. Not where a
     * route plugin loads the routes, which sets up itself, nor between
     * flights.
     * @param {string} why
     * @param {boolean} [tapped]
     */
    setUpAirport(why, tapped) {
      const flew = this.setupFlew();
      if (
        this.avionics ||
        this.away ||
        !inFlight() ||
        !this.setup.airportDue(flew, tapped)
      ) {
        return;
      }
      const flight = this.flight;
      this.saySetup(
        this.setup.airport(
          () => this.flight === flight && inFlight(),
          flew,
          why,
          tapped,
        ),
      );
    }

    /**
     * Sends the newest route, as the page's Send button does, and sets up
     * the cockpit for it anew once sent, see sendNow. While a send of it
     * is queued, that one becomes the pilot's, see stillGoes, rather than
     * a second send, which would replace the flight plan again, and what
     * the pilot changed in it meanwhile; it sets up anew all the same.
     * Where a route plugin loads the routes, it has that load it, see
     * loadInAvionics.
     */
    sendNewest() {
      // Not while the button is gone, e.g. as SkyDemonConnect's answer
      // can't be read: the route kept may no longer be the newest.
      if (!this.route || this.unreadable || !this.canSend.get()) {
        return;
      }
      if (this.avionics) {
        return this.loadInAvionics(this.route, String(this.avionics));
      }
      this.withdraw();
      // A send of the pilot's needs none by itself after it, nor an
      // offer once the wait for a route plugin ends, see update: tapped
      // meanwhile, the route would go a second time, by itself.
      this.resendId = null;
      this.waiting = null;
      this.lastId = this.route.id;
      this.tappedSend(this.route);
      // No route for this flight until now, see countRoute: sent all the
      // same, it counts from now on, and the airport where the aircraft
      // stands sets up anew now, but not after a landing before the
      // turnaround, where it would take the place of the route's own
      // set-up, which comes at its start, see sendNow.
      if (!this.counts(this.route)) {
        this.counted("sent with a tap");
        if (this.setupFlew() === false) {
          this.setUpAirport("set up anew with a tap", true);
        }
        this.send(this.route, false, TAPPED_WHY, true);
        return;
      }
      if (this.pending && this.pending.id === this.route.id) {
        this.pending.auto = false;
        this.setupFor = this.route.id;
        this.setupWhy = TAPPED_WHY;
        console.log(
          "[SkyDemonConnect] " +
            this.route.name +
            " is being sent already, now as the pilot's",
        );
        return;
      }
      // After a landing, before the turnaround is decided, away from its
      // start: the airport sets up in that, as the route's own waits for
      // its start.
      this.setupFlew();
      this.send(
        this.route,
        false,
        "",
        this.setup.turnaroundDue() && !nearStart(this.route),
      );
    }

    /**
     * Has the route plugin of avionics load route, the newest, with a tap,
     * see SkyDemonConnectRoutePlugin.loadWanted: it counts for this flight
     * once the plugin tells that it took the tap, see followPlugin.
     * @param {ServerRoute} route
     * @param {string} avionics
     */
    loadInAvionics(route, avionics) {
      return this.askAvionics(
        avionics,
        DO_LOAD,
        route.id,
        "load " + this.nameOf(route),
      );
    }

    /**
     * Asks the route plugin of avionics, see PluginAsker.ask, and says so
     * on the page: of a load where it says what happened to the route, of
     * a set-up where it says what that did, see PageState.
     * @param {string} avionics
     * @param {string} what
     * @param {string} id
     * @param {string} text
     */
    askAvionics(avionics, what, id, text) {
      const asked = this.asker.ask(
        avionics,
        what,
        id,
        text,
        this.toldByPlugin(),
      );
      const loads = this.asking(DO_LOAD);
      if (loads) {
        this.status.set(loads);
      }
      this.refreshPage();
      return asked;
    }

    /**
     * What the page says while the route plugin was asked with a tap to do
     * what, DO_LOAD or DO_SETUP, see PluginAsker.saying, "" else.
     * @param {string} what
     */
    asking(what) {
      return this.asker.saying(what, this.toldByPlugin());
    }

    /**
     * What the route plugin tells, as the last answer had it, by which a
     * tap it took shows, see PluginAsker.saying.
     * @returns {ToldByPlugin}
     */
    toldByPlugin() {
      return {
        [DO_LOAD]: JSON.stringify(this.pluginRoute),
        [DO_SETUP]: JSON.stringify([this.pluginState, this.setupDone]),
      };
    }

    /**
     * Sets up the cockpit with a tap on Set up the cockpit now, where it
     * can, see canSetUpNow: by the route plugin where one loads the
     * routes, see its setUpWanted, else here alike: anew for the newest
     * route at its start, sent or not, see setUpAnew, after a landing also
     * one that counts only from the turnaround on, else for the airport
     * where the aircraft stands, see setUpAirport.
     */
    setUpNow() {
      if (!this.canSetUpNow()) {
        return;
      }
      if (this.avionics) {
        return this.askAvionics(
          String(this.avionics),
          DO_SETUP,
          "",
          "set up the cockpit",
        );
      }
      const route = this.route;
      const why = tapWhy();
      const counts =
        !!route && (this.counts(route) || typeof this.setupFlew() === "string");
      if (!route || !counts || !atStart(route)) {
        this.setUpAirport(why, true);
        return;
      }
      const flight = this.flight;
      this.setupFor = route.id;
      this.setupWhy = why;
      return this.facilitiesFor(route, true)
        .then(({ facs }) => {
          // Not over a newer route sent by itself meanwhile.
          if (
            this.flight === flight &&
            this.setupFor === route.id &&
            this.setUpAnew(route)
          ) {
            this.setUp(route, facs, flight);
          }
        })
        .catch((e) => {
          this.notify(
            "Cockpit not set up (" +
              pilotText(e, "MSFS error", "MSFS didn't answer") +
              ")",
            "error",
          );
        });
    }

    /**
     * Sends a route; auto: by itself, at its start, else with a tap on
     * Send, why saying why for the cockpit set-up, see setUp, which both
     * have once sent, see sendNow, but airport, tapped as no route for
     * the flight, or away from its start before a turnaround, which has
     * the airport set up instead, see sendNewest.
     * The page says so while it is the newest, until the send says how it
     * went; one that ends without, e.g. as a newer route came, leaves the
     * page as it was. A route sent counts for this flight, see counts.
     */
    send(route, auto, why, airport) {
      const flight = this.flight;
      if (this.route && this.route.id === route.id) {
        this.counted(auto ? "sent by itself" : "sent with a tap");
        // Its own send sets it up, see sendNow: not again after a move,
        // nor is it sent again at its start, see recheck, or as a lookup
        // that failed is done, see resend.
        this.movedSetUp = false;
        this.turnSetUp = false;
        this.waiting = null;
        if (this.resendId === route.id) {
          this.resendId = null;
        }
      }
      // What the page said before: of a send still queued, that one's,
      // not its "Sending…", which would stay with nothing queued.
      const before =
        this.pending && this.said === SENDING_TEXT
          ? this.pending
          : { said: this.said, status: this.status.get() };
      const pending = {
        id: route.id,
        auto: !!auto,
        said: before.said,
        status: before.status,
        airport: !!airport,
      };
      this.pending = pending;
      this.setupFor = route.id;
      this.setupWhy =
        why || (auto ? "sent by itself at its start" : TAPPED_WHY);
      if (this.route && this.route.id === route.id) {
        this.say(SENDING_TEXT);
        this.sent.set(false);
      }
      // Done either way: sendNow catches its errors.
      const done = () => {
        if (this.pending !== pending) {
          return;
        }
        this.pending = null;
        // Of the flight left, the page says what the next one says;
        // what the page said since, e.g. that the G1000 loads the
        // routes, stays.
        if (this.flight !== flight) {
          return;
        }
        if (this.said === SENDING_TEXT) {
          this.said = pending.said;
        }
        // Its dot too, as before, where it said nothing of its own.
        if (this.status.get() === SENDING_TEXT) {
          this.status.set(pending.status);
          this.sent.set(!!this.route && this.route.id === this.sentId);
        }
        this.refreshPage();
      };
      // A fault of the page's is logged: the queue goes on, so that the
      // next send still goes.
      this.queue = this.queue
        .then(() => this.sendNow(route, pending, flight))
        .then(done, done)
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] " +
              route.name +
              ": the page not updated after its send: " +
              errorText(e),
          );
        });
      // Send to avionics no longer needed meanwhile.
      this.refreshPage();
      return this.queue;
    }

    /**
     * Sends route into flight, the flight it was sent in: see stillGoes.
     * pending is its send, by itself while pending.auto, which a tap on
     * Send meanwhile clears: see sendNewest. Once sent, the cockpit is
     * set up for it, see setUp; with a tap, anew, see setUpAnew.
     */
    async sendNow(route, pending, flight) {
      const auto = pending.auto;
      try {
        if (!sdk.FlightPlanRouteManager) {
          throw pilotError("this sim's EFB can't send routes");
        }
        // The pilot's send looks a failed lookup up again at once; one by
        // itself takes the one just done, which a resend follows, so as
        // not to start another.
        const { facs, idents, failed } = await this.facilitiesFor(
          route,
          !auto,
        ).catch((e) => {
          // Made the pilot's meanwhile, see sendNewest: looked up again
          // at once, as the pilot's own send would have.
          if (auto && !pending.auto && this.flight === flight) {
            return this.facilitiesFor(route, true);
          }
          // E.g. no airport found while the sim still loads: sent by
          // itself once the lookup tried again is done, see resend.
          if (pending.auto && this.flight === flight) {
            this.resendId = route.id;
          }
          throw e;
        });
        if (!this.stillGoes(route, pending.auto, flight)) {
          return;
        }
        let sent;
        try {
          sent = avionicsRoute(route, facs, idents);
        } catch (e) {
          throw ownError(e);
        }
        const sending = within(
          sdk.FlightPlanRouteManager.getManager().then((manager) =>
            manager.sendRouteToAvionics(sent),
          ),
          SEND_MS,
        );
        this.sending = sending.catch(() => {});
        await sending;
        // Taken by the avionics only once the flight was left: of none.
        if (this.flight !== flight) {
          console.log(
            "[SkyDemonConnect] " + route.name + " sent, for the flight before",
          );
          return;
        }
        this.sentId = route.id;
        this.resendId = pending.auto && failed ? route.id : null;
        // E.g. circuits sent in flight: the route flown to the next landing.
        this.setup.flies(route);
        // Positions for the navaids and waypoints not found: Send again
        // looks them up again.
        // Handed over: whether the avionics load it is theirs to say.
        this.sentSaid =
          "Handed to the avionics at " +
          zuluNow() +
          (failed ? "; " + notFoundText(failed) + ", as positions" : "");
        const newest = this.route && this.route.id === route.id;
        if (newest) {
          this.sent.set(true);
          this.say(this.sentSaid);
        }
        this.notify(
          routeNameOf(route, facs) + " handed to the avionics",
          "success",
        );
        // Not once a route plugin loads the routes: it sets up then. One
        // sent with positions for the points not found yet is sent again
        // once they are, see resend: that send sets up the cockpit, by
        // the navaids among them, or, should the next lookup not find
        // them either, that lookup does. A tap sets up anew, where it can.
        // Tapped as no route for the flight, see sendNewest, away from
        // its start on the ground before the aircraft has flown: the
        // airport was set up anew; the route's own sets up at its start,
        // see startSetUp, keeping what the pilot changed since, see
        // CockpitSetup.keepOwn. At its start, or flown, as any tap.
        const atItsStart =
          !pending.airport || this.setupFlew() === true || atStart(route);
        if (this.setupFor === route.id && !this.avionics && !atItsStart) {
          this.startSetUp = route.id;
        }
        if (
          this.setupFor === route.id &&
          !this.avionics &&
          atItsStart &&
          (pending.auto || this.setUpAnew(route))
        ) {
          if (this.resendId === route.id) {
            this.setupHeld = { id: route.id, result: this.facs.result };
          } else {
            this.setupHeld = null;
            this.setUp(route, facs, flight);
          }
        }
      } catch (e) {
        const why = pilotText(
          e,
          e && e.own ? OWN_ERROR_TEXT : "MSFS error",
          "MSFS didn't answer",
        );
        if (this.flight !== flight) {
          console.log(
            "[SkyDemonConnect] " +
              route.name +
              " not sent, for the flight before: " +
              errorText(e),
          );
          return;
        }
        if (this.route && this.route.id === route.id) {
          this.say("Not sent (" + why + ")");
        }
        this.notify(this.nameOf(route) + " not sent (" + why + ")", "error");
        if (e && e.stack) {
          console.error(e.stack);
        }
      }
    }

    /**
     * Whether a send of route, its lookup done, still goes: in flight,
     * the flight it was sent in, as the lookup may have taken a minute or
     * more; by itself, auto, only while it is the newest, the G1000
     * doesn't load the routes and the aircraft is at its start. Without
     * SkyDemonConnect's answer meanwhile, or with one that can't be read,
     * one by itself waits for the next that can: see resend. Logs why not.
     */
    stillGoes(route, auto, flight) {
      let why = "";
      if (this.flight !== flight) {
        why = "it was for the flight before";
      } else if (auto && (!this.route || this.unreadable)) {
        this.resendId = route.id;
        return false;
      } else if (auto && this.route && this.route.id !== route.id) {
        why = "a newer route came";
      } else if (auto && this.avionics) {
        why = "the " + this.avionics + " loads the routes";
      } else if (auto && !atStart(route)) {
        why = "the aircraft left its start";
        // A resend of one sent with positions: the page still says so.
        // Also of one still there, but rolling for takeoff, see atStart.
        if (this.sentId !== route.id) {
          this.say(
            "Not sent: the aircraft moved off first. Tap Send to avionics to load it",
          );
        }
      }
      if (why) {
        console.log("[SkyDemonConnect] " + route.name + " not sent: " + why);
        return false;
      }
      return true;
    }

    /**
     * Has the app's own cockpit set-up start over for route, sent with a
     * tap on Send, see CockpitSetup.anew, and returns whether to set it
     * up: what a set-up set in this flight, the app's own or a route
     * plugin's, for this route or another, is set anew, everything, but
     * only where it can, on the ground at the route's start, not taxiing,
     * the switch on, before the aircraft has flown or in a turnaround
     * after a landing, see CockpitSetup.flown, waiting for the avionics'
     * power at most; else what was set up stays, also on the page, and a
     * notification says once why it wasn't set up anew, see
     * sayNotAnew, now or once the wait for the power ends. What was set
     * up stays until then too. Where none was set up in this flight yet,
     * it sets up as at the start, waiting for what it waits for. The fuel
     * and payload load by the record of them as its set-up runs, see
     * CockpitSetup.loads, nothing of them taken at the tap, so that the
     * pilot's own stay; not at all after a route plugin's set-up, which
     * left no record of them, until the app loads them.
     * @param {ServerRoute} route
     */
    setUpAnew(route) {
      const s = this.setup;
      const ran = s.over || this.setupDone !== "";
      // Flown, or away from its start after a set-up, e.g. a route saved
      // in flight, sent as the pilot does then: nothing to set up, only
      // logged, but a tap's set-up given up for it. With nothing set up
      // yet, away from the start it waits as at the start, see below.
      // In a turnaround, not flown, see CockpitSetup.flown.
      const flown = this.setupFlew() === true;
      const why = flown ? "the aircraft has flown" : s.whyNot(route);
      if (flown || (ran && s.on && !atStart(route))) {
        if (this.notAnew(why, ran)) {
          this.sayNotAnew(why);
        }
        return false;
      }
      if (why) {
        if (ran) {
          this.notAnew(why, ran);
          this.sayNotAnew(why);
        }
        return !ran;
      }
      // Set up already by a route plugin, which left no record of the
      // fuel and payload the pilot's could be told from, see
      // CockpitSetup.loads: they don't load, until the app puts them in.
      // Else its set-up loads them by the record as it is then.
      s.anew(route, this.setupDone !== "" && !s.loads, ran);
      this.setupHeld = null;
      return true;
    }

    /**
     * Logs that a tap on Send didn't set up the cockpit, anew where one
     * ran before, ran, for why, and gives up a tap's set-up that would
     * keep an earlier one, see CockpitSetup.keepsEarlier, waiting for the
     * avionics' power or about to, without telling: the caller tells, so
     * that it is said once, as that set-up would give up for the same
     * reason, see CockpitSetup.setUp. Returns whether one gave up. One
     * that keeps none waits on, as at the start.
     * @param {string} why
     * @param {boolean} ran
     */
    notAnew(why, ran) {
      const s = this.setup;
      console.log(
        "[SkyDemonConnect] " +
          (ran
            ? "cockpit set-up not started over with the tap: "
            : "cockpit not set up with the tap: ") +
          why,
      );
      if (!s.keepsEarlier()) {
        return false;
      }
      s.tap = null;
      const w = s.waiting;
      if (w && w.renew) {
        s.giveUp(w, why, true);
        return true;
      }
      return false;
    }

    /**
     * Tells why a tap on Send didn't set up the cockpit anew, see
     * setUpAnew: as a notification, but only in the log while the pilot
     * has the set-up off.
     * @param {string} why
     */
    sayNotAnew(why) {
      const text = "Cockpit not set up anew: " + why;
      if (!this.setup.on) {
        console.log("[SkyDemonConnect] " + text);
        return;
      }
      this.notify(text, "info");
    }

    /**
     * Sets up the cockpit for route, sent at its start into flight, with
     * facs, the sim's facilities of its points, see CockpitSetup, and
     * says so on the page. Not waited for: it reads back a moment later.
     * @param {ServerRoute} route
     * @param {any[]} facs
     */
    setUp(route, facs, flight) {
      // The loads may have changed while the send waited on the sim.
      const latest =
        this.route && this.route.id === route.id ? this.route : route;
      return this.saySetup(
        this.setup.set(
          latest,
          route.points[0].aerodrome ? facs[0] : null,
          facs.slice(1),
          () => this.flight === flight && inFlight(),
          this.setupFlew(),
          this.setupWhy || "sent by itself at its start",
        ),
      );
    }

    /**
     * Sets up route, the newest, in a turnaround, though it came before
     * it, see CockpitSetup.rearms: by the facilities it was sent with,
     * where it was sent, e.g. with a tap in flight, else sent by itself
     * at its start, which sets up then, but one set up with a tap before
     * it. Not one sent that the app's own set-up is about to set up, see
     * setupPending; pollOnce calls it only while no route plugin loads
     * the routes.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    turnaroundRearm(route, flight) {
      const held = this.sentId === route.id;
      const busy =
        (held && this.setupPending(route)) ||
        (!!this.pending && this.pending.id === route.id);
      if (!this.setup.rearms(this.tracker.blocks, route, busy, held)) {
        return;
      }
      this.armAtStart(
        route,
        flight,
        "in the turnaround",
        "sent before the turnaround",
      );
    }

    /**
     * Sets up route, the newest, at its start, as the set-up started
     * over, in a turnaround, see turnaroundRearm, or after a move on the
     * ground, see movedOnGround: by the facilities it was sent with, why
     * for the log, where it was sent, else sent by itself at its start,
     * which sets up then; where, e.g. "in the turnaround", for the log.
     * @param {ServerRoute} route
     * @param {number} flight
     * @param {string} where
     * @param {string} why
     */
    armAtStart(route, flight, where, why) {
      this.withdraw();
      this.waiting = null;
      if (this.sentId !== route.id) {
        this.decided(route, "sent by itself, at its start " + where);
        this.send(route, true, "sent by itself at its start");
        return;
      }
      this.decided(route, "set up " + where + ", as sent before");
      this.setupFor = route.id;
      this.setupWhy = why;
      this.facilitiesFor(route)
        .then(({ facs }) => {
          // Also while SkyDemonConnect doesn't answer, see
          // CockpitSetup.keep.
          const newest = this.route
            ? this.route.id === route.id
            : noneKind(this.reason) === "wait";
          if (this.flight === flight && newest) {
            this.setUp(route, facs, flight);
          }
        })
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] not set up in the turnaround: " + errorText(e),
          );
        });
    }

    /**
     * Whether the aircraft has flown, as the cockpit set-up takes it, see
     * CockpitSetup.flown: not again in a turnaround, by the pilot log's
     * block times.
     * @returns {SetupFlew}
     */
    setupFlew() {
      return this.setup.flown(this.seen, this.tracker.blocks);
    }

    /**
     * Shows what the cockpit set-up, trying, came to, if anything, while
     * its route is the newest, else only in the log: see CockpitSetup and
     * update. Until then, it counts as running, see setupsRunning. What
     * changed a while later, see CockpitSetup.recheck, shows in its
     * place, at the same time, while the page still shows it, at each of
     * its reads again.
     * @param {Promise<SetupTold | null>} trying
     */
    saySetup(trying) {
      // Counted for its flight only, as a new one counts anew.
      const flight = this.flight;
      this.setupsRunning++;
      // A fault of the page's is logged, not left unhandled.
      const done = () => {
        if (this.flight === flight) {
          this.setupsRunning--;
        }
        try {
          this.refreshPage();
        } catch (e) {
          console.error(
            "[SkyDemonConnect] the page not updated after the cockpit set-up: " +
              errorText(e),
          );
        }
      };
      return trying
        .then((told) => {
          if (this.flight !== flight) {
            return;
          }
          if (!told) {
            this.setUpAlready();
            return;
          }
          // A set again tells only what changed: what was set before it
          // stays shown; one that loaded the fuel and payload late, all
          // it told before.
          const was = this.setupWas;
          const earlier = !was
            ? []
            : told.late
              ? was.earlier
              : told.again
                ? was.earlier.concat(was.lines)
                : [];
          this.setupLanding = this.setup.landing;
          if (!told.again || told.late) {
            this.setUpLoads = told.route;
          }
          // Its route's fuel and payload are those to load again from,
          // see resync: not of a set again, which loads none, so that
          // they still load again.
          // Nor of the airport alone, which has none.
          if ((!told.again || told.late) && !airportOnly(told.route)) {
            this.resyncFor = resyncKey(told.route);
            this.resyncWhy = "";
          }
          if (told.parts.some(([name]) => name === "FUEL/PAYLOAD")) {
            this.loader.tookAll(told.route);
          }
          // Also without a route just then, e.g. as SkyDemonConnect
          // answered without one during the read back: a newer route
          // clears it, see update.
          const at = zuluNow();
          if (
            !this.route ||
            this.route.id === told.route.id ||
            airportOnly(told.route)
          ) {
            this.showSetup(
              setupText(told.parts, told.failed, at, told.again, told.sim),
              told.lines,
              told.route.id,
              told.failed.length > 0,
              earlier,
            );
          }
          // Each read again that told something, in turn; a fault of the
          // page's is logged.
          eachLater(
            told,
            (later) => {
              // Of what is shown, also for a newer route, see setUpAlready.
              const shown = this.setupWas;
              if (
                this.flight === flight &&
                !this.setupByPlugin &&
                this.setupStatus.get().startsWith("Cockpit ") &&
                shown &&
                shown.of === later.route.id
              ) {
                this.showSetup(
                  setupText(
                    later.parts,
                    later.failed,
                    at,
                    later.again,
                    later.sim,
                  ),
                  later.lines,
                  this.setupShownFor,
                  later.failed.length > 0,
                  earlier,
                  shown.of,
                );
              }
            },
            "cockpit set-up read again, not shown",
          );
        })
        .catch((e) => {
          // A set-up that failed says so in its state already, see
          // CockpitSetup.attempt; one shown that failed is set up.
          console.error(
            "[SkyDemonConnect] cockpit not set up, or not shown: " +
              errorText(e),
          );
        })
        .then(done);
    }

    /**
     * Shows what the app's own cockpit set-up did again, once the newest
     * route took its place on the page, see update, but changed nothing
     * the set-up set, see CockpitSetup.again, or is the one set up again:
     * the cockpit is set for it.
     */
    setUpAlready() {
      const was = this.setupWas;
      const ran = this.setup.ranRoute;
      const route = this.route;
      if (
        was &&
        was.of !== null &&
        ran &&
        route &&
        ran.id === route.id &&
        this.setup.done &&
        this.setupStatus.get() === ""
      ) {
        this.showSetup(
          was.summary,
          was.lines,
          route.id,
          was.warn,
          was.earlier,
          was.of,
        );
      }
    }

    /**
     * Tells what the app's own arrival presets for the route of ID
     * routeId, trying, came to, if anything, in the flight they were for,
     * see CockpitSetup.arrive: as an EFB notification, a warning where
     * the aircraft didn't take all, and as a line of what the set-up did,
     * amber then: last among its lines where the page shows them, else on
     * its own, also once a newer route, e.g. saved again in flight, took
     * the set-up's lines away.
     * @param {Promise<ArrivalTold | null>} trying
     * @param {string} routeId
     */
    sayArrival(trying, routeId) {
      const flight = this.flight;
      return trying
        .then((told) => {
          if (!told || this.flight !== flight) {
            return;
          }
          this.arrivalSaid = told.line;
          this.notify(told.line, told.ok ? "info" : "warning");
          if (this.setUpSaid() === "") {
            this.setupLanding = this.setup.landing;
            this.showSetup(told.line, [], routeId, !told.ok);
            return;
          }
          // Also after a route plugin's, which gave this route up.
          const byPlugin = this.setupByPlugin;
          this.showSetup(
            this.setupStatus.get(),
            withArrival(this.setupLines.get(), told.line),
            this.setupShownFor,
            this.setupWarn || !told.ok,
            this.setupEarlier,
            this.setupWas ? this.setupWas.of : null,
          );
          this.setupByPlugin = byPlugin;
        })
        .catch((e) => {
          // A fault of the page's: logged, not left unhandled.
          console.error(
            "[SkyDemonConnect] arrival presets not shown: " + errorText(e),
          );
        });
    }

    /**
     * Tells, as an EFB notification, the line of the arrival presets in
     * text, what a route plugin's set-up did or does as SkyDemonConnect
     * hands it on, see CockpitSetup.arrive, of the avionics named
     * avionics: once a line, see arrivalSaid, a warning where the aircraft
     * didn't take all of it.
     * @param {string} text
     * @param {string} avionics
     */
    notifyArrival(text, avionics) {
      const line = text.split("\n").find((l) => l.startsWith(ARRIVAL_HEAD));
      if (!line || line === this.arrivalSaid) {
        return;
      }
      this.arrivalSaid = line;
      this.notify(
        "The " + avionics + ": " + line,
        // As the set-up counts it: one changed meanwhile is no warning.
        / not taken /.test(line) ? "warning" : "info",
      );
    }

    /**
     * Loads route's fuel and payload by itself as it comes, the newest,
     * saved again in SkyDemon with others than those loaded in this
     * flight, by the cockpit set-up, Load or a load again before, see
     * Loader.putIn, or after a set-up that didn't load them: only on the
     * ground at the route's start before the aircraft has flown, or in a
     * turnaround, see CockpitSetup.flown, the set-up on, the engines off
     * and the parking brake set, and where the pilot changed none of them
     * since the app last set up or loaded them, as its record tells, see
     * CockpitSetup.loads and loadsPlan.
     * Once per route and set of loads; not while the set-up waits or runs, see
     * setupPending, nor while a load is in flight, which it tries again
     * after, nor before the set-up of a route has run in this flight,
     * which loads them itself then, or since the landing, see
     * CockpitSetup.flown, e.g. for one it leaves alone, see
     * CockpitSetup.flewFrom, but where the app's Load put them in since,
     * nor once it ran for this route. Why not, the line of the fuel and
     * payload says, see notLoadedText, and what it did goes to the log,
     * see loadReport.
     * @param {ServerRoute} route
     */
    resync(route) {
      const key = resyncKey(route);
      const put = this.loader.putIn;
      const s = this.setup;
      if (
        key === this.resyncFor ||
        !s.loads ||
        !(s.routeRan() || this.loader.putSince()) ||
        s.startedOver(this.tracker.blocks) ||
        s.inFlight() ||
        this.setupPending(route) ||
        (route.loads || []).length === 0
      ) {
        return;
      }
      this.resyncFor = key;
      this.resyncWhy = "";
      if (put && put.key === loadsKey(route)) {
        return;
      }
      /** @type {string} */
      let why;
      /** @type {string[]} */
      const skipped = [];
      /** @type {ReturnType<typeof loadPlan> | null} */
      let plan = null;
      if (!this.setupSwitch.on.get()) {
        why = "the cockpit set-up is off";
      } else if (!s.loadsOn) {
        why = LOADS_OFF_WHY;
      } else if (this.setupFlew() !== false || !atStart(route)) {
        why = "the aircraft isn't parked at the route's start";
      } else {
        s.lookLoads();
        plan = loadsPlan(
          { route, departure: null, fixes: [] },
          s.loads,
          skipped,
        );
        this.resyncWhy =
          skipped.find((l) => l.startsWith("Fuel not loaded: ")) || "";
        why = skipped
          .filter((l) => l.startsWith("Fuel and payload not loaded: "))
          .map((l) => l.slice("Fuel and payload not loaded: ".length))
          .join("; ");
      }
      if (!plan) {
        if (why) {
          this.resyncWhy =
            "SkyDemon's fuel and payload changed: not loaded again, " + why;
          this.loadReport = this.resyncWhy;
          console.log("[SkyDemonConnect] " + this.resyncWhy);
        }
        return;
      }
      const flight = this.flight;
      this.loader
        .loadAgain(route, plan, flight)
        .then((text) => {
          if (text && this.flight === flight) {
            this.loadReport = text;
            this.refreshPage();
          }
        })
        .catch((e) => {
          // A fault of the page's: logged, not left unhandled.
          console.error(
            "[SkyDemonConnect] fuel and payload loaded again, not shown: " +
              errorText(e),
          );
        });
    }

    /**
     * Turns the cockpit set-up on or off, as the page's switch does: see
     * CockpitSwitch.
     */
    toggleSetup() {
      return this.setupSwitch.toggle();
    }

    /** Turns the fuel and payload in the cockpit set-up on or off alike. */
    toggleLoads() {
      return this.loadsSwitch.toggle();
    }

    /**
     * Drops what Load said, once a turnaround, see CockpitSetup.flown,
     * where that was before the last takeoff: the next flight's fuel and
     * payload are yet to be loaded.
     */
    dropLoadSaid() {
      const turn = this.setup.turnedAt;
      if (this.loadTurn !== turn) {
        this.loadTurn = turn;
        if (this.loader.saidLeg !== this.loader.legs()) {
          this.sayLoad("");
        }
      }
    }

    /**
     * Checks the fuel and payload the aircraft holds against the newest
     * route's, as the page shows them, once a flight, as the aircraft
     * taxies out from its start, faster than TAXI_OUT_KT, before it has
     * flown, and once again for the next leg after each turnaround, see
     * CockpitSetup.flown, not as it taxies in: where they clearly differ,
     * see taxiCheck, the page says so and a notification warns. Whether
     * or not the cockpit set-up is on. Not before a route was shown in
     * this flight, see startFlight: the flight before's, still kept, may
     * be of another aircraft. A route that is no route for this flight,
     * see countRoute, starts elsewhere: never at its start here, before
     * it counts again. Not while a load is in flight, whose end it waits
     * for. Once checked, what the page says follows, see recheckTaxi.
     */
    checkTaxi() {
      const flew = this.setupFlew();
      // Started over after a landing: what the leg before's check said
      // goes with it.
      if (this.taxiLanding !== this.setup.landing) {
        this.taxiLanding = this.setup.landing;
        this.taxiChecked = false;
        this.taxiStatus.set("");
      }
      if (this.taxiChecked) {
        this.recheckTaxi(flew);
        return;
      }
      const d = this.details.get();
      if (
        this.away ||
        this.shown === null ||
        !d ||
        !this.route ||
        d.route.id !== this.route.id ||
        flew !== false ||
        !(groundSpeedKt() > TAXI_OUT_KT) ||
        !atStart(d.route) ||
        this.setup.inFlight()
      ) {
        return;
      }
      this.taxiChecked = true;
      this.taxiOf = this.taxiNow(d.route);
      const text = this.taxiText(d);
      if (text === null) {
        return;
      }
      if (text === "") {
        console.log(
          "[SkyDemonConnect] taxiing out: fuel and payload as planned",
        );
        return;
      }
      this.taxiStatus.set(text);
      this.notify(text, "warning");
    }

    /**
     * Checks the fuel and payload again, once checked as the aircraft
     * taxied out, see checkTaxi, after a load ended, also one only partly
     * taken, or as the route shown came with others, e.g. saved again in
     * SkyDemon with what the aircraft holds: what the page says is set
     * anew or goes, without another notification. Not by itself else, as
     * the fuel burns. Once the aircraft has flown, as flew tells, it
     * goes: there is no loading any more.
     * @param {SetupFlew} flew
     */
    recheckTaxi(flew) {
      if (flew !== false) {
        this.taxiStatus.set("");
        return;
      }
      const d = this.details.get();
      if (
        this.away ||
        this.shown === null ||
        !d ||
        !this.route ||
        d.route.id !== this.route.id ||
        this.setup.inFlight()
      ) {
        return;
      }
      const now = this.taxiNow(d.route);
      if (this.taxiOf === now) {
        return;
      }
      this.taxiOf = now;
      // Another route, of another start: the line was of the one before.
      const text =
        this.counts(d.route) && nearStart(d.route) ? this.taxiText(d) : "";
      if (text === null || text === this.taxiStatus.get()) {
        return;
      }
      this.taxiStatus.set(text);
      console.log(
        "[SkyDemonConnect] checked again before takeoff: " +
          (text || "fuel and payload as planned"),
      );
    }

    /**
     * What a check of the fuel and payload as the aircraft taxies out is
     * of, see recheckTaxi, as one text: how many loads of the app's own
     * ended, the start and the loads of route, not its other changes as
     * it is saved again, and what a route plugin's cockpit set-up last
     * loaded, see pluginLoads.
     * @param {ServerRoute} route
     */
    taxiNow(route) {
      const start = route.points[0];
      return JSON.stringify([
        this.setup.loadsRun + this.loader.runs,
        start ? [start.lat, start.lon] : null,
        loadsKey(route),
        this.pluginLoads,
      ]);
    }

    /**
     * What the page says of the fuel and payload as the aircraft taxies
     * out, of the details d, see taxiCheck: "" for as planned, null where
     * the check failed, which is logged.
     * @param {RouteDetails} d
     * @returns {string | null}
     */
    taxiText(d) {
      try {
        const found = taxiCheck(d.route, d.plan);
        return found.length === 0 ? "" : "Before takeoff: " + found.join("; ");
      } catch (e) {
        console.error(
          "[SkyDemonConnect] fuel and payload not checked: " + errorText(e),
        );
        return null;
      }
    }

    /** Opens VATSIM's flight plan form for the newest route: see FileOpener. */
    fileOnVatsim() {
      return this.files.fileOnVatsim();
    }

    /** Opens SimBrief's dispatch page for the newest route: see FileOpener. */
    planInSimBrief() {
      return this.files.planInSimBrief();
    }

    /**
     * Picks the route of the file numbered number for VATSIM's form,
     * SimBrief's page and useFileRoute: see FileOpener.pick.
     */
    pickFileRoute(number) {
      this.files.pick(number);
    }

    /**
     * Has SkyDemonConnect hand out the route picked in place of the one it
     * does: see FileOpener.use.
     */
    useFileRoute() {
      return this.files.use();
    }

    /**
     * Makes a SkyDemon aircraft of the sim's on the PC: see
     * AircraftCreator.
     */
    createAircraft() {
      return this.creator.create();
    }

    /**
     * Imports the latest SimBrief plan into SkyDemon's routes on the PC:
     * see SimBriefImporter.
     */
    importSimBrief() {
      return this.importer.import();
    }

    /**
     * Answers the question of the SimBrief import, replace the pilot's
     * changes with SimBrief's plan or keep them: see SimBriefImporter.
     * @param {boolean} replace
     */
    answerSimBrief(replace) {
      return this.importer.answer(replace);
    }

    /**
     * Loads the fuel and payload the page shows, of the newest route, as
     * Load does: see showCanLoad and Loader.
     */
    loadNewest() {
      const d = this.details.get();
      const route =
        d && this.route && resyncKey(d.route) === resyncKey(this.route)
          ? d.route
          : null;
      return this.loader.loadNewest(route, this.flight);
    }

    /** Says what loading did: see Loader.say. */
    sayLoad(text, weigh) {
      this.loader.say(text, weigh);
    }

    /** Shows what the aircraft weighs now: see Loader.weigh. */
    weigh() {
      this.loader.weigh();
    }

    /** Says what happened to the newest route. */
    say(text) {
      this.said = text;
      this.status.set(text);
    }

    /**
     * Shows a notification, permanent with a title, and returns it: null
     * without the EFB's notifications.
     */
    notify(text, style, title) {
      console[style === "error" || style === "warning" ? "error" : "log"](
        "[SkyDemonConnect] " + text,
      );
      if (!this.notifications) {
        return null;
      }

      const n = {
        uuid: uuid(),
        type: title ? "permanent" : "temporary",
        createdAt: new Date(),
        delayMs: NOTIFY_MS,
        description: text,
        style,
        icon: BASE_URL + "/icon.svg",
        hide: sdk.Subject.create(false),
      };
      if (title) {
        n.title = title;
        n.viewed = sdk.Subject.create(false);
      }

      try {
        this.notifications.addNotification(n);
      } catch (e) {
        console.error("[SkyDemonConnect] notification: " + errorText(e));
        return null;
      }
      return n;
    }

    /**
     * Takes back the notification of a route no longer to be sent, or not
     * yet: one still waiting is notified again, see offerAgain, where it
     * was shown.
     */
    withdraw() {
      const n = this.offered;
      if (n && this.waiting) {
        this.waiting.notify = true;
      }
      this.offered = null;
      this.offering = null;
      // Without the withdrawal, e.g. after an update of the EFB, it
      // stays, as said once as the app starts.
      if (
        n &&
        this.notifications &&
        typeof this.notifications.deletePermanentNotification === "function"
      ) {
        try {
          this.notifications.deletePermanentNotification(n);
        } catch (e) {
          console.error("[SkyDemonConnect] notification: " + errorText(e));
        }
      }
    }
  }

  /**
   * What loading did, read back from the aircraft, see loadedParts:
   * { text, ok }.
   */
  function loadedText(plan) {
    const loaded = loadedParts(plan);
    return {
      text: "Loaded at " + zuluNow() + ": " + loaded.parts.join("; "),
      ok: loaded.ok,
    };
  }

  // A non-breaking space, which the page's lines never break at.
  const NBSP = "\u00a0";

  // The units a number keeps on its line, see keepTogether.
  const UNITS =
    "L|kg|lb|gal|imp|US|h|min|NM|ft|kt|fpm|KIAS|TAS|true|plan|est|left|stations?|tanks?";

  /**
   * html, the page's, with no break in its text between a number and its
   * unit, e.g. "140 L", "(6 NM" or "130° true", nor inside "imp gal"
   * and "US gal", nor between a short name in capitals and its number,
   * e.g. "HDG 128°M" or "TOW 1,038"; its tags as they are. For the page
   * only: the same texts go plain to the MFD and the log.
   * @param {string} html
   */
  function keepTogether(html) {
    const unit = new RegExp("(\\d[°%]?) (?=(?:" + UNITS + ")\\b)", "g");
    return html
      .split(/(<[^>]*>)/)
      .map((part, i) =>
        i % 2 === 1
          ? part
          : part
              .replace(unit, "$1" + NBSP)
              .replace(/\b(imp|US) gal\b/g, "$1" + NBSP + "gal")
              .replace(/\b([A-Z][A-Za-z]{1,3}) (?=\d)/g, "$1" + NBSP),
      )
      .join("");
  }

  /**
   * parts, each HTML, as a list on the page, with " · " between them
   * where they share a line: each part goes to the next line whole,
   * unless wider than a line, and the dot before a line's first part is
   * hidden, so that no line starts or ends with one. Each part is an
   * inline block, sdc-part, the dot before it in its padding, sdc-sep;
   * the list's inner block starts one dot's width left of the list,
   * whose box hides what lies outside it, so that the dot before a
   * line's first part is out of sight, see STYLE. Copied, its text is the
   * parts with " · " between them.
   * "" without parts.
   * @param {string[]} parts
   */
  function listHtml(parts) {
    if (parts.length === 0) {
      return "";
    }
    const items = parts.map(
      (p, i) =>
        '<span class="sdc-part">' +
        (i > 0 ? '<span class="sdc-sep"> · </span>' : "") +
        p +
        "</span>",
    );
    return '<div class="sdc-dots"><div>' + items.join("") + "</div></div>";
  }

  /**
   * The lines of what a cockpit set-up did, see SetupTold, as HTML, each
   * escaped: from the route plugin, by way of SkyDemonConnect.
   * @param {string[]} lines
   */
  function setupHtml(lines) {
    return lines
      .map((l) => '<div class="sdc-dim">' + escapeHtml(l) + "</div>")
      .join("");
  }

  /**
   * What the app's own cockpit set-up did, at, e.g. 14:32Z, for the
   * status line, its parts and what the aircraft didn't take, failed,
   * as SetupTold has them, all of them, not shortened as for the MFD:
   * e.g. "Cockpit set 14:32Z: ALT 5500, HDG/CRS 075, COM DEL/ATIS, fuel
   * and payload"; with again, of a set again, see CockpitSetup.again,
   * e.g. "Cockpit set again 14:40Z (the route changed): ALT FL110",
   * with sim, of the sim's airport data alone, "(changed in the sim)".
   * @param {[string, string][]} parts
   * @param {string[]} failed
   * @param {string} at
   * @param {boolean} [again]
   * @param {boolean} [sim]
   */
  function setupText(parts, failed, at, again, sim) {
    if (again) {
      return setupText(parts, failed, at + againCause(sim)).replace(
        /^Cockpit set(?:-up)?/,
        SET_AGAIN_HEAD,
      );
    }
    const load = (name) => {
      if (name === "PAYLOAD") {
        return "payload";
      }
      return name === "FUEL/PAYLOAD" || name === "LOAD"
        ? "fuel and payload"
        : name;
    };
    const shown = parts.map(([name, value]) =>
      value ? name + " " + value : load(name),
    );
    const notTaken = failed.map(load).join(", ");
    if (shown.length === 0) {
      return (
        "Cockpit set-up " +
        at +
        ": " +
        (notTaken ? "not taken: " + notTaken : "nothing set")
      );
    }
    return (
      "Cockpit set " +
      at +
      ": " +
      shown.join(", ") +
      (notTaken ? "; not taken: " + notTaken : "")
    );
  }

  /**
   * Why a set again set again, as the status line says it, see
   * setupText: sim, of the sim's airport data alone.
   * @param {boolean} [sim]
   */
  function againCause(sim) {
    return sim ? " (changed in the sim)" : " (the route changed)";
  }

  /**
   * What a route plugin's cockpit set-up did, its MFD's line, summary,
   * see setupSummary, as the status line says it, seen at, e.g. 14:32Z:
   * as setupText, but of the parts the MFD's line kept, a set again of
   * the COM radios' alone, its "…" of parts left out besides, of the
   * sim's airport data, unless one of its lines says it changed with the
   * route, e.g. as its rules did.
   * @param {string} summary
   * @param {string} at
   * @param {string[]} [lines]
   */
  function pluginSetupText(summary, at, lines) {
    const load = (text) =>
      text
        .replace(/\b(?:FUEL\/PAYLOAD|LOAD)\b/g, "fuel and payload")
        .replace(/\bPAYLOAD\b/g, "payload");
    const set = "Cockpit set: ";
    const notTaken = "Cockpit set-up not taken: ";
    const again = SET_AGAIN_HEAD;
    if (summary.startsWith(again)) {
      // As simOnly has it, of the summary's names.
      const items = summary
        .slice(again.length)
        .split(/[:;,]/)
        .map((x) => x.replace(/^\s*(?:not taken\s*)?/, ""))
        .filter((x) => x);
      return pluginSetupText(
        summary
          .replace(
            new RegExp("^" + again + "; (?=not taken: )"),
            "Cockpit set-up ",
          )
          .replace(again, "Cockpit set"),
        at +
          againCause(
            items.length > 0 &&
              items.every((x) => /^COM/.test(x) || x === "…") &&
              !(lines || []).some((l) => l.includes(CHANGED_WITH_ROUTE)),
          ),
      ).replace(/^Cockpit set(?:-up)?/, again);
    }
    if (summary.startsWith(set)) {
      return "Cockpit set " + at + ": " + load(summary.slice(set.length));
    }
    if (summary.startsWith(notTaken)) {
      return (
        "Cockpit set-up " +
        at +
        ": not taken: " +
        load(summary.slice(notTaken.length))
      );
    }
    return "Cockpit set-up " + at + ": nothing set";
  }

  /**
   * Whether a route plugin's cockpit set-up, its MFD's line, summary, see
   * setupSummary, and its lines, tells that the aircraft didn't take some
   * of it: of its text, all SkyDemonConnect hands on, its lines too, as
   * the line may be cut short. The app's own set-up tells by its failed,
   * see SetupTold.
   * @param {string} summary
   * @param {string[]} lines
   */
  function pluginSetupWarn(summary, lines) {
    return summary.includes("not taken:") || lines.some(warnsLine);
  }

  /**
   * Whether l, a line of what a cockpit set-up did, tells of something
   * the aircraft didn't take.
   * @param {string} l
   */
  function warnsLine(l) {
    return (
      l.includes(" not taken by this aircraft") ||
      l.startsWith("Fuel and payload only partly loaded") ||
      // Gone back once read again, see CockpitSetup.recheck.
      l.includes(" after it was set, not set again: ") ||
      l.includes(" after it was set, also when set again: ") ||
      // Also with a note after it, see heldNote.
      /: not taken( \(|$)/.test(l)
    );
  }

  /**
   * Whether name is no more than a route's ends, from and to, as shown:
   * of any case, after a leading "SimBrief ", as SkyDemonConnect names
   * an imported SimBrief plan, it is from, a separator, -, –, —, →, >, _
   * or spaces, with spaces around it or not, and to, e.g. "EDKB-EDFE" or
   * "SimBrief EPZG – EPSC", or a round trip's from alone, e.g. "EDKB".
   * Each end is an ident of letters and digits, at least one a letter:
   * not a point by its position, see legsOf, nor one of digits only,
   * which a name has as a number.
   * @param {string} name
   * @param {string} from
   * @param {string} to
   */
  function namesEnds(name, from, to) {
    const f = from.toUpperCase();
    const t = to.toUpperCase();
    const ident = (/** @type {string} */ e) =>
      /^[A-Z0-9]+$/.test(e) && /[A-Z]/.test(e);
    if (!ident(f) || !ident(t)) {
      return false;
    }
    const text = String(name)
      .toUpperCase()
      .replace(/^SIMBRIEF /, "");
    if (f === t && text === f) {
      return true;
    }
    // The separator, empty where text is shorter than both: no match.
    const between = text.slice(f.length, text.length - t.length);
    return (
      text.startsWith(f) &&
      text.endsWith(t) &&
      /^( *[-–—→>_] *| +)$/.test(between)
    );
  }

  /**
   * What a route is besides its points, in one line, as HTML: which route
   * of its file it is, the aircraft and the rules. What it is planned
   * with is below that line, see profileHtml.
   * @param {RouteDetails} d
   */
  function aboutHtml(d) {
    const r = d.route;
    const a = r.aircraft || {};
    const about = [
      routeOfText(r),
      [a.name, a.registration].filter(Boolean).join(" "),
      r.vfr ? "VFR" : "IFR",
    ].filter(Boolean);
    return listHtml(about.map(escapeHtml));
  }

  /**
   * The mass a route plans to take off with, of SkyDemon's aircraft: its
   * empty weight, the payload and the fuel less the taxi fuel, in kg, and
   * its maximum mass, 0 without: { kg, maxKg }, null where the route has
   * no empty weight, or fuel of no known mass, as in assumed litres or
   * without a density.
   * @param {ServerRoute} route
   */
  function takeoffMass(route) {
    /** @type {Partial<ServerProfile>} */
    const p = route.profile || {};
    const empty = Number(p.emptyKg);
    if (!(empty > 0)) {
      return null;
    }
    const loads = route.loads || [];
    let kg = empty;
    for (const l of loads.filter((x) => !x.fuel)) {
      kg += Number(l.amount) || 0;
    }
    const fuel = plannedFuel(route);
    if (fuel !== null) {
      const perUnit =
        fuelUnitText(route.fuelUnit) === "kg" ? 1 : Number(p.fuelKgPerL);
      if (assumedLitres(route) || !(perUnit > 0)) {
        return null;
      }
      kg += Math.max(fuel - taxiFuel(route), 0) * perUnit;
    }
    const max = Number(p.maxKg);
    return { kg, maxKg: max > 0 ? max : 0 };
  }

  /**
   * The aircraft's mass of now, its fuel and payload with it, and its
   * maximum, from the sim, in whole kg: { kg, maxKg }, maxKg 0 without
   * one; null where the sim says none.
   */
  function totalMass() {
    const kg = (name) =>
      Number(SimVar.GetSimVarValue(name, "pounds")) / POUNDS_PER_KG;
    const total = kg("TOTAL WEIGHT");
    if (!(Number.isFinite(total) && total > 0)) {
      return null;
    }
    const max = kg("MAX GROSS WEIGHT");
    return {
      kg: Math.round(total),
      maxKg: Number.isFinite(max) && max > 0 ? Math.round(max) : 0,
    };
  }

  /**
   * What the aircraft holds, without SkyDemon's plan, as the page shows
   * it while no route counts for the flight, see Sender.countRoute:
   * gallons, its fuel on board, in US gallons, the sim's, NaN without;
   * mass, its mass of now, see totalMass.
   * @typedef {{ gallons: number, mass: { kg: number, maxKg: number } | null }} OwnLoads
   */

  /**
   * What the aircraft holds now, see OwnLoads, its fuel to a tenth of a
   * gallon.
   * @returns {OwnLoads}
   */
  function ownLoads() {
    const gallons = Number(
      SimVar.GetSimVarValue("FUEL TOTAL QUANTITY", "gallons"),
    );
    return {
      gallons:
        Number.isFinite(gallons) && gallons >= 0
          ? Math.round(gallons * 10) / 10
          : NaN,
      mass: totalMass(),
    };
  }

  /**
   * The line of the fuel and payload without SkyDemon's plan, of own,
   * see OwnLoads, e.g. "The aircraft's own: fuel 40.0 gal · 1,121 /
   * 1,200 kg", the mass in red above its maximum: "" without either.
   * @param {OwnLoads | null} own
   */
  function ownLoadsHtml(own) {
    if (!own) {
      return "";
    }
    const parts = [];
    if (Number.isFinite(own.gallons)) {
      parts.push("fuel " + tenthText(own.gallons) + " gal");
    }
    const m = own.mass;
    if (m) {
      const text =
        thousands(m.kg) +
        (m.maxKg > 0 ? " / " + thousands(m.maxKg) : "") +
        " kg";
      parts.push(
        m.maxKg > 0 && m.kg > m.maxKg
          ? '<span class="sdc-low">' + text + "</span>"
          : text,
      );
    }
    if (parts.length === 0) {
      return "";
    }
    parts[0] = "The aircraft's own: " + parts[0];
    return listHtml(parts);
  }

  /**
   * The aircraft's mass of now, see totalMass, as HTML, in red above its
   * maximum: "" without.
   */
  function massHtml(mass) {
    if (!mass) {
      return "";
    }
    const text =
      "The aircraft now weighs " +
      thousands(mass.kg) +
      (mass.maxKg > 0 ? " of " + thousands(mass.maxKg) : "") +
      " kg";
    return mass.maxKg > 0 && mass.kg > mass.maxKg
      ? '<span class="sdc-low">' + text + "</span>"
      : text;
  }

  /**
   * A payload's mass as SkyDemon shows it: whole, else to a tenth, with
   * the thousands apart, 1,250 or 82.5; NaN for anything but a number.
   * Fuel is to a tenth always, see shownAmountText.
   */
  function amountText(v) {
    const n = Number(v);
    return Number.isInteger(n) ? thousands(n) : tenthText(n);
  }

  /** A duration in seconds as 1:05, hours and minutes. */
  function duration(sec) {
    const min = Math.round(sec / 60);
    return Math.floor(min / 60) + ":" + String(min % 60).padStart(2, "0");
  }

  /** A UTC time of day in seconds as 14:32Z. */
  function zuluText(sec) {
    const min = Math.floor(sec / 60) % (SECONDS_PER_DAY / 60);
    return (
      String(Math.floor(min / 60)).padStart(2, "0") +
      ":" +
      String(min % 60).padStart(2, "0") +
      "Z"
    );
  }

  /**
   * An amount of route's fuel, in its fuel unit, as a number in the unit
   * it shows fuel in, see shownUnit, to a tenth, as every amount of fuel
   * shown: 30.0 gal, 120.0 L, 86.0 kg.
   * @param {ServerRoute} route
   */
  function shownAmountText(amount, route) {
    return tenthText(shownAmount(amount, route));
  }

  /**
   * An amount of route's fuel, in its fuel unit, as text in the unit it
   * shows fuel in, see shownAmountText, with the notes given: 120.5 L,
   * 30.0 gal.
   * @param {ServerRoute} route
   * @param {string[]} [notes]
   */
  function plannedText(amount, route, notes) {
    return withFuelUnit(
      shownAmountText(amount, route),
      shownUnit(route),
      notes || [],
    );
  }

  /**
   * A fuel burn per hour of route, in its fuel unit, as text in the unit
   * it shows fuel in, by volume with the gallons, see gallonsNote: 30.0
   * L/h (7.9 gal/h), 8.0 gal/h, 25.0 kg/h.
   * @param {ServerRoute} route
   */
  function burnText(burn, route) {
    const unit = shownUnit(route);
    const notes =
      route.fuelUnit === "kg"
        ? []
        : gallonsNote(gallonsOf(burn, "L", 0), unit, "/h");
    return (
      tenthText(shownAmount(burn, route)) +
      " " +
      fuelUnitText(unit) +
      "/h" +
      (notes.length > 0 ? " (" + notes.join(", ") + ")" : "")
    );
  }

  /**
   * The aircraft's performance planned with, as lines of HTML: "" without.
   * @param {ServerRoute} route
   */
  function profileHtml(route) {
    const p = route.performance;
    if (!p) {
      return "";
    }
    const lines = [];

    const level = plannedLevel(route);
    const cruise = cruiseAt(p, level);
    if (cruise && cruise.kt > 0) {
      lines.push(
        "Cruise " +
          escapeHtml(p.cruise || "") +
          ": " +
          Math.round(cruise.kt) +
          (p.trueAirspeed ? " kt TAS" : " KIAS") +
          (cruise.burn > 0 ? ", " + burnText(cruise.burn, route) : "") +
          (level > 0
            ? " at " + levelText(level, plannedFlightLevel(route))
            : ""),
      );
    }
    if (p.climbFpm > 0) {
      lines.push(
        "Climb " +
          Math.round(p.climbFpm) +
          " fpm" +
          (p.climbFpmCeiling > 0 && p.ceilingFt > 0
            ? " (" +
              Math.round(p.climbFpmCeiling) +
              " fpm at " +
              thousands(p.ceilingFt) +
              " ft)"
            : "") +
          (p.climbKias > 0 ? " at " + Math.round(p.climbKias) + " KIAS" : "") +
          (p.climbBurn > 0 ? ", " + burnText(p.climbBurn, route) : ""),
      );
    }
    if (p.descentFpm > 0) {
      lines.push(
        "Descent " +
          Math.round(p.descentFpm) +
          " fpm" +
          (p.descentKias > 0
            ? " at " + Math.round(p.descentKias) + " KIAS"
            : "") +
          (p.descentBurn > 0 ? ", " + burnText(p.descentBurn, route) : ""),
      );
    }

    return lines.map((l) => '<div class="sdc-dim">' + l + "</div>").join("");
  }

  /** Whether names a and b are the same, trimmed, of any case. */
  function sameName(a, b) {
    const norm = (n) => String(n || "").trim();
    return norm(a).toUpperCase() === norm(b).toUpperCase();
  }

  /**
   * A point's name, escaped, as HTML that may break after each "/", e.g.
   * "ZIELONA GORA/<wbr>BABIMOST", where it is wider than its line, see
   * listHtml: Chromium breaks at no "/" by itself, but within a word.
   */
  function nameHtml(name) {
    return escapeHtml(name).split("/").join("/<wbr>");
  }

  /** A cell's second line, as HTML, of html, the smaller one. */
  function below(html) {
    return '<div class="sdc-pos">' + html + "</div>";
  }

  /**
   * A leg's altitude in the log, under a heading in feet: a flight level,
   * e.g. FL55, else feet without their unit, e.g. 4,500.
   */
  function altText(feet, flightLevel) {
    return flightLevel ? levelText(feet, true) : thousands(Math.round(feet));
  }

  /**
   * A word after a fuel amount of the log, e.g. est, small: with a wide
   * one, e.g. 1,234.5, both fit the column.
   */
  function fuelWord(word) {
    return ' <span class="sdc-tag">' + word + "</span>";
  }

  /** A fuel amount of the log, red when below 0. */
  function fuelHtml(text, amount) {
    return amount < 0 ? '<span class="sdc-low">' + text + "</span>" : text;
  }

  /**
   * Which of its file's routes route is, e.g. Route 2 of 3, and whether
   * the pilot picked it, where the file holds several, one for each
   * flight of a plan with several landings: "" for one alone, also from
   * an older SkyDemonConnect, which says neither.
   * @param {ServerRoute} route
   */
  function routeOfText(route) {
    const n = route.routeNumber;
    const of = route.routeCount;
    return Number.isInteger(n) && Number.isInteger(of) && of > 1 && n >= 1
      ? "Route " + n + " of " + of + (route.picked ? ", picked by you" : "")
      : "";
  }

  /**
   * Whether live is a live log of route along its legs: one of the route
   * shown before stays for a tick.
   * @param {Live | null} live
   * @param {ServerRoute} route
   * @returns {live is Live & { legIndex: number }}
   */
  function logsLive(live, route) {
    return !!(live && live.legIndex !== null && live.routeId === route.id);
  }

  /**
   * A fuel unit, see fuelUnitText, as the pilot log's heading shows it:
   * "IG" for imperial gallons, as "imp gal" doesn't fit its column in a
   * window of about 530 px.
   */
  function headUnit(unit) {
    return unit === "IG" ? "IG" : fuelUnitText(unit);
  }

  /**
   * The fuel planned to be left at each point of d's route, its start
   * first, in the unit the route shows fuel in, see shownUnit: what it
   * takes, less the taxi fuel and each leg's; null where not known.
   * @param {RouteDetails} d
   * @returns {(number | null)[]}
   */
  function plannedLeft(d) {
    const r = d.route;
    const planned = plannedFuel(r);
    let left = planned !== null ? shownAmount(planned - taxiFuel(r), r) : null;
    const out = [left];
    for (const leg of d.legs.legs) {
      left =
        left !== null && leg.fuel !== null
          ? left - shownAmount(leg.fuel, r)
          : null;
      out.push(left);
    }
    return out.map((v) => (v !== null && Number.isFinite(v) ? v : null));
  }

  // The attribute of a row of routeHtml that tells its point, by its
  // number from the start, 0.
  const POINT_ATTR = "data-point";

  /**
   * The route's pilot log, as HTML, with the live log in flight: a row
   * for each point, with the altitude, track and distance of the leg to
   * it, when the aircraft is over it, and the fuel left there: before
   * the flight after how long, in still air, and as planned, in flight
   * the time there, how long to go and the fuel estimated above the
   * planned, and of each point behind when it was passed, the takeoff at
   * the start. The row of the point flown to is marked. A tap on a row,
   * see POINT_ATTR, opens below it what else the leg has, see
   * pointMoreHtml: open is the point it is of, null for none, and tuned
   * what the last tap on a frequency there did. The fuel in the unit the
   * route shows it in, see shownUnit; the units are in the headings.
   * @param {RouteDetails} d
   * @param {Live | null} live
   * @param {number | null} [open]
   * @param {Tuned | null} [tuned]
   */
  function routeHtml(d, live, open, tuned) {
    const r = d.route;
    const flying = logsLive(live, r);
    const unit = shownUnit(r);
    const legs = d.legs.legs;
    const left = plannedLeft(d);
    const allMagnetic = legs.every((leg) => leg.track.mag);
    const cell = (top, bottom) =>
      "<td>" + top + (bottom ? below(bottom) : "") + "</td>";
    const fuelCell = (i, est) => {
      const plan = left[i];
      const planned =
        plan !== null
          ? fuelHtml(tenthText(plan) + (flying ? fuelWord("plan") : ""), plan)
          : "";
      return est !== null
        ? cell(fuelHtml(tenthText(est) + fuelWord("est"), est), planned)
        : cell(planned, "");
    };
    const row = (i, cells) => {
      // The destination is of the last leg, which stays the one flown.
      const at = flying ? live.passed[i] : null;
      const passed =
        flying &&
        ((i > 0 && i < live.legIndex) || (at !== null && at !== undefined));
      const cls = passed
        ? "sdc-passed"
        : flying && i === live.legIndex
          ? "sdc-active"
          : "";
      return (
        '<tr class="sdc-leg' +
        (cls ? " " + cls : "") +
        '" ' +
        POINT_ATTR +
        '="' +
        i +
        '">' +
        cells +
        "</tr>" +
        (i === open
          ? '<tr class="sdc-more' +
            (cls ? " " + cls : "") +
            '"><td colspan="6">' +
            pointMoreHtml(d, i, tuned) +
            "</td></tr>"
          : "")
      );
    };

    const takeoff = flying ? live.passed[0] : null;
    let rows = row(
      0,
      pointCell(d.legs.from, d.legs.fromName, d.legs.fromInfo) +
        "<td></td>".repeat(3) +
        (takeoff !== null && takeoff !== undefined
          ? cell(zuluText(takeoff), "ATD")
          : cell("", "")) +
        fuelCell(0, null),
    );
    // After how long the aircraft is over each point, from the takeoff.
    /** @type {number | null} */
    let after = 0;
    legs.forEach((leg, n) => {
      const i = n + 1;
      after = after !== null && leg.sec !== null ? after + leg.sec : null;
      const at = flying ? live.at[i] : null;
      const ata = flying ? live.passed[i] : null;
      let over;
      if (at && at.eta !== null) {
        over = cell(zuluText(at.eta), at.ete !== null ? duration(at.ete) : "");
      } else if (
        flying &&
        (i < live.legIndex || (ata !== null && ata !== undefined))
      ) {
        // Not where it didn't come near it.
        over = cell(ata !== null && ata !== undefined ? zuluText(ata) : "", "");
      } else {
        over = cell(after !== null ? "+" + duration(after) : "", "");
      }
      rows += row(
        i,
        pointCell(leg.to, leg.toName, leg.toInfo) +
          cell(
            leg.levelFt > 0 ? altText(leg.levelFt, leg.flightLevel) : "",
            "",
          ) +
          cell(
            String(leg.track.deg).padStart(3, "0") +
              // Under a heading of true tracks, should some be magnetic.
              (!allMagnetic && leg.track.mag ? "M" : ""),
            "",
          ) +
          // A short one, e.g. onto a runway's extended centreline, to a
          // tenth.
          cell(leg.nm.toFixed(leg.nm < 0.5 ? 1 : 0), "") +
          over +
          fuelCell(
            i,
            live && at && at.fuel !== null
              ? fuelIn(at.fuel, unit, live.lbsPerGallon)
              : null,
          ),
      );
    });

    // Two lines to a heading, as to a cell, each naming the value on its
    // line in the cells below, its unit in parentheses, each line on one,
    // see sdc-heads. Its column's width by the class, see STYLE.
    const head = (column, top, bottom) =>
      '<td class="sdc-' +
      column +
      '">' +
      top +
      (bottom ? below(bottom) : "") +
      "</td>";
    const total = [d.legs.nm.toFixed(0) + " NM"];
    if (d.legs.sec !== null) {
      total.push(duration(d.legs.sec));
    }
    if (d.legs.fuel !== null) {
      total.push(plannedText(d.legs.fuel, r));
    }
    return (
      '<table class="sdc-legs"><tr class="sdc-dim sdc-heads">' +
      head("point", escapeHtml(r.name), "") +
      // The leg's altitude, to the point, not the one the G1000 crosses
      // the point at, see levelConstraints in the route plugin.
      head("alt", "ft", "") +
      head("trk", "Trk " + (allMagnetic ? "°M" : "°T"), "") +
      head("dist", "NM", "") +
      head("over", "Over", flying ? "To go" : "") +
      head(
        "fuel",
        "Fuel (" + headUnit(unit) + ")",
        flying ? "Est/plan" : "Plan",
      ) +
      "</tr>" +
      rows +
      '<tr class="sdc-total"><td colspan="6">' +
      listHtml(["Total " + total[0]].concat(total.slice(1))) +
      "</td></tr></table>" +
      '<div class="sdc-hint">Tap a point for its leg and frequencies, a frequency to tune it</div>' +
      creditsHtml(r.points)
    );
  }

  /**
   * The cell of a point in the pilot log, as HTML: its name, and below it
   * full, its name in full, see fullName, unless it is name, and of a VOR
   * or NDB, by info, see facilityInfo, its frequency.
   */
  function pointCell(name, full, info) {
    const parts = [];
    // Not the ident again, e.g. of the sim's waypoint OBOLA.
    if (full && !sameName(full, name)) {
      parts.push(nameHtml(full));
    }
    if (/^\d+(\.\d+)?( kHz)?$/.test(info)) {
      parts.push(escapeHtml(info));
    }
    return (
      '<td class="sdc-to">' +
      nameHtml(name) +
      (parts.length > 0 ? below(listHtml(parts)) : "") +
      "</td>"
    );
  }

  // The attribute of a frequency's button on the page, see freqHtml.
  const TUNE_ATTR = "data-tune";

  /**
   * The frequency of part, one of facilityInfo's, as Tuner.tune takes it:
   * "com 118.755" of "TWR 118.755", "nav 115.95" of a VOR's "115.95"; ""
   * where neither COM1 nor NAV1 tunes it, e.g. an NDB's, an elevation or
   * an ATIS on a VOR.
   * @param {string} part
   */
  function tunable(part) {
    const [, voice, vor] =
      /^(?:[A-Z]+ (\d{3}\.\d{3})|(\d{3}\.\d{2}))$/.exec(part) || [];
    const [kind, value] = voice ? ["com", voice] : ["nav", vor];
    const r = TAPPED_RADIOS[kind];
    const mhz = Number(value);
    return mhz >= r.min && mhz < r.max ? kind + " " + value : "";
  }

  /**
   * Frequencies to tap, as HTML: parts, each its frequency, see tunable,
   * and its text, escaped, e.g. "TWR 118.755", as buttons, which the
   * page's one listener takes, see tappedFrequency, and below them what
   * the last tap did, tuned, if on one of them; "" for none.
   * @param {{ of: string, text: string }[]} parts
   * @param {Tuned | null} [tuned]
   */
  function freqsHtml(parts, tuned) {
    if (parts.length === 0) {
      return "";
    }
    return (
      '<div class="sdc-buttons sdc-freqs">' +
      parts
        .map(
          (p) =>
            '<div class="sdc-button" ' +
            TUNE_ATTR +
            '="' +
            p.of +
            '">' +
            p.text +
            "</div>",
        )
        .join("") +
      "</div>" +
      (tuned && parts.some((p) => p.of === tuned.of)
        ? "<div" +
          (tuned.warn ? ' class="sdc-warn"' : "") +
          ">" +
          escapeHtml(tuned.text) +
          "</div>"
        : "")
    );
  }

  /**
   * The frequency of the button of freqsHtml el is, or is in, as
   * Tuner.tune takes it, "" for none.
   * @param {any} el
   */
  function tappedFrequency(el) {
    return tappedAttribute(el, TUNE_ATTR);
  }

  /**
   * What else the pilot log knows of point i of d's route and the leg to
   * it, as HTML, below its row: the leg's true airspeed, its time and
   * fuel in still air, the point's position, of one without a facility,
   * else its elevation and its frequencies, see facilityInfo, those to
   * tap in a row of their own, with what the last tap did, tuned, see
   * freqsHtml.
   * @param {RouteDetails} d
   * @param {number} i
   * @param {Tuned | null} [tuned]
   */
  function pointMoreHtml(d, i, tuned) {
    const leg = i > 0 ? d.legs.legs[i - 1] : null;
    const parts = [];
    if (leg && leg.kt > 0) {
      parts.push("TAS " + Math.round(leg.kt) + " kt");
    }
    if (leg && leg.sec !== null) {
      parts.push("leg " + duration(leg.sec));
    }
    if (leg && leg.fuel !== null) {
      parts.push(plannedText(leg.fuel, d.route));
    }
    const pos = leg ? leg.toPos : d.legs.fromPos;
    const info = leg ? leg.toInfo : d.legs.fromInfo;
    /** @type {{ of: string, text: string }[]} */
    const freqs = [];
    if (pos) {
      parts.push(escapeHtml(pos));
    } else if (info) {
      // Its parts, e.g. "TWR 118.755 · 189 ft", see facilityInfo.
      for (const part of info.split(" · ")) {
        const of = tunable(part);
        if (of) {
          freqs.push({ of, text: escapeHtml(part) });
        } else {
          parts.push(escapeHtml(part));
        }
      }
    }
    return listHtml(parts) + freqsHtml(freqs, tuned) || "Nothing else known";
  }

  // Whose names need no credit: a user waypoint's from SkyDemon, the
  // pilot's own, and the ident of the sim's waypoint, VOR or NDB a point
  // is, of the sim's navigation data.
  const UNCREDITED = new Set(["geonames", "skydemon", "sim"]);

  /**
   * The credits of the names of points shown, as HTML, as openAIP's and
   * GeoNames' data ask where it is shown: GeoNames' for a town's name from
   * it, none for a user waypoint's from SkyDemon nor the sim's fix's,
   * openAIP's for any other name; "" without names.
   */
  function creditsHtml(points) {
    const named = points.filter((p) => p.name);
    const geoNames = named.some((p) => p.nameFrom === "geonames");
    const openAIP = named.some((p) => !UNCREDITED.has(p.nameFrom));
    return (
      (openAIP
        ? '<div class="sdc-hint">Names: &copy; openAIP (www.openaip.net), CC BY-NC 4.0</div>'
        : "") +
      (geoNames
        ? '<div class="sdc-hint">Town names: &copy; GeoNames (geonames.org), CC BY 4.0</div>'
        : "")
    );
  }

  /**
   * metar, the nearest METAR, see SimWeather.nearest, as HTML: its
   * station, named by its airport, see airportName, and its distance, see
   * nmText, and below it its text, see metarBody, e.g. "METAR Memmingen
   * (EDJA), 14 NM" and "151150Z 04003KT 9999 FEW040 05/M01 Q1028", "METAR
   * EDJA, 14 NM" without a name, "SPECI …" for a special report; ""
   * without metar. Its text as the sim gives it, not kept together, see
   * keepTogether: it wraps where a line ends.
   * @param {NearestMETAR | null | undefined} metar
   */
  function metarHtml(metar) {
    if (!metar) {
      return "";
    }
    const name = airportName(metar.name, metar.ident);
    const kind = /^\s*SPECI\s/.test(String(metar.text || ""))
      ? "SPECI"
      : "METAR";
    const head =
      kind +
      " " +
      (name ? name + " (" + metar.ident + ")" : metar.ident) +
      ", " +
      nmText(metar.m) +
      " NM";
    return (
      '<div class="sdc-label">' +
      keepTogether(escapeHtml(head)) +
      "</div><div>" +
      escapeHtml(metarBody(metar.text, metar.ident)) +
      "</div>"
    );
  }

  /**
   * The FIS where the aircraft flies, fis, see FlightFis, as the HTML of
   * its card: openAIP's credit, a button to tap, e.g.
   * "126.950 Muenchen Information", see freqsHtml, and tuned, what the
   * last tap did; "" without one.
   * @param {AreaFis | null | undefined} fis
   * @param {Tuned | null} [tuned]
   */
  function fisHtml(fis, tuned) {
    if (!fis) {
      return "";
    }
    const mhz = comText(fis.mhz);
    const name = airportName(fis.name, "");
    return (
      '<div class="sdc-label">FIS here, &copy; openAIP (www.openaip.net),' +
      " CC BY-NC 4.0</div>" +
      freqsHtml(
        [
          {
            of: "com " + mhz,
            text: mhz + (name ? " " + escapeHtml(name) : ""),
          },
        ],
        tuned,
      )
    );
  }

  /**
   * text, a METAR of the sim's, as the page shows it, see
   * metarHtml: on one line, after its station, ident, which the line's
   * head names, without "METAR" or "SPECI" before it, which the line
   * starts with instead, see metarHtml, nor the "=" at its end;
   * NEAREST_METAR_TEXT characters at most, one longer cut after a word,
   * with " …" after it, within them. A text of another station keeps
   * its own.
   * @param {string} text
   * @param {string} ident
   */
  function metarBody(text, ident) {
    let body = String(text || "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(METAR|SPECI) /, "")
      .replace(/ ?=$/, "");
    if (ident && (body === ident || body.startsWith(ident + " "))) {
      body = body.substring(ident.length + 1);
    }
    if (body.length > NEAREST_METAR_TEXT) {
      const cut = body.substring(0, NEAREST_METAR_TEXT - 2);
      const word = cut.lastIndexOf(" ");
      body = (word > 0 ? cut.substring(0, word) : cut) + " …";
    }
    return body;
  }

  // The words of airports' names that stay in capitals, see
  // airportName: those of military fields, e.g. "Edwards AFB" or "RAF
  // Brize Norton". Not every short word without a vowel: "ST", "MT" and
  // "FT" are words.
  const NAME_ACRONYMS = new Set([
    "AAF",
    "AB",
    "AFB",
    "ANG",
    "ANGB",
    "ARB",
    "CFB",
    "JRB",
    "MCAF",
    "MCAS",
    "NAF",
    "NAS",
    "NAWS",
    "RAAF",
    "RAF",
    "RCAF",
    "RNAS",
    "USAF",
  ]);

  /**
   * name, the sim's of the airport of ident, as the page shows it: one in
   * capitals alone, as many of the sim's are, e.g. "MEMMINGEN ALLGAEU",
   * with each word's first letter a capital, the rest small, e.g.
   * "Memmingen Allgaeu", "Frankfurt/Main" or "O'Hare", but the lone "s"
   * after an apostrophe, e.g. "Pilot's", the letters after a digit, e.g.
   * "1st", and NAME_ACRONYMS, e.g. "Edwards AFB"; one with small letters
   * as it is; "" for none, and for the ident again.
   * @param {string} name
   * @param {string} ident
   */
  function airportName(name, ident) {
    const text = String(name || "").trim();
    if (!text || sameText(text, ident)) {
      return "";
    }
    if (text !== text.toUpperCase()) {
      return text;
    }
    // Runs of letters, and of what lies between them, which casing
    // leaves as they are.
    /** @type {string[]} */
    const runs = [];
    let letters = false;
    for (const c of text) {
      const letter = c.toLowerCase() !== c.toUpperCase();
      if (runs.length === 0 || letter !== letters) {
        runs.push("");
        letters = letter;
      }
      runs[runs.length - 1] += c;
    }
    return runs
      .map((run, i) => {
        const before = i > 0 ? runs[i - 1].slice(-1) : "";
        if (/[0-9]/.test(before) || (run === "S" && /['’]/.test(before))) {
          return run.toLowerCase();
        }
        if (NAME_ACRONYMS.has(run)) {
          return run;
        }
        const chars = Array.from(run.toLowerCase());
        return chars[0].toUpperCase() + chars.slice(1).join("");
      })
      .join("");
  }

  const TIME_NAMES = [
    ["engineStart", "Engine start"],
    ["offBlocks", "Off blocks"],
    ["takeoff", "Takeoff"],
    ["landing", "Landing"],
    ["onBlocks", "On blocks"],
    ["engineStop", "Engine stop"],
  ];

  /**
   * The block times known so far, and the flight and block time, as HTML,
   * see figuresHtml: "" before any.
   * @param {BlockTimes} t
   */
  function timesHtml(t) {
    /** @type {Figure[]} */
    const figures = [];
    for (const [k, label] of TIME_NAMES) {
      if (t[k] !== null) {
        figures.push({ label, value: zuluText(t[k]) });
      }
    }
    const span = (label, from, to) => {
      if (from !== null && to !== null) {
        figures.push({ label, value: duration(secondsBetween(from, to)) });
      }
    };
    span("Flight time", t.takeoff, t.landing);
    span("Block time", t.offBlocks, t.onBlocks);
    return figuresHtml(figures, "sdc-times");
  }

  /**
   * Where the fuel and payload go, as HTML, see fuelHeadHtml, with where
   * SkyDemon's aircraft and the sim's differ below: "" without any.
   * @param {RouteDetails} d
   */
  function loadsHtml(d) {
    const r = d.route;
    const loads = r.loads || [];
    const plan = d.plan;
    const differences = plan.differences || [];
    if (loads.length === 0 && differences.length === 0) {
      return "";
    }

    const amount = plannedFuel(r);
    let rows = "";
    if (amount !== null) {
      // A volume also as gallons, but in gallons; kg are gallons only by
      // the fuel's weight.
      const notes =
        r.fuelUnit === "kg"
          ? []
          : gallonsNote(gallonsOf(amount, "L", 0), shownUnit(r), "");
      if (assumedLitres(r)) {
        notes.push(ASSUMED_TEXT);
      }
      const planned = plannedText(amount, r, notes);
      rows +=
        "<tr><td>Fuel</td><td>" +
        planned +
        '</td><td class="sdc-dim">' +
        (plan.fuel
          ? "into " +
            plan.fuel.tanks.filter((t) => t.gallons >= TINY_GAL).length +
            " of " +
            plan.fuel.tanks.length +
            (plan.fuel.tanks.length === 1 ? " tank" : " tanks") +
            (plan.fuel.unmatched.length === 0
              ? ""
              : plan.fuel.unnamed
                ? " by total: the sim doesn't name its tanks"
                : " by total: no sim tanks for " +
                  plan.fuel.unmatched.map(escapeHtml).join(", "))
          : "no tanks found") +
        "</td></tr>";
      // At the cruise burn, without what taxiing takes and what is unusable.
      const cruise = cruiseAt(r.performance, plannedLevel(r));
      const taxi = taxiFuel(r);
      const unusable = unusableFuel(r);
      const lasts = enduranceOf(r);
      if (lasts !== null) {
        rows +=
          "<tr><td>Endurance</td><td>" +
          duration(lasts) +
          ' h</td><td class="sdc-dim">at ' +
          burnText(cruise.burn, r) +
          (taxi > 0 ? ", after " + plannedText(taxi, r) + " taxi fuel" : "") +
          (unusable > 0
            ? ", without " + plannedText(unusable, r) + " unusable"
            : "") +
          "</td></tr>";
      }
      for (const l of (plan.fuel && plan.fuel.byName) || []) {
        rows += fuelLoadRow(l, plan.fuel, r);
      }
    }
    for (const l of loads.filter((x) => !x.fuel)) {
      const stations = plan.stations.filter((s) => s.from.includes(l.name));
      rows +=
        "<tr><td>" +
        escapeHtml(l.name) +
        "</td><td>" +
        amountText(l.amount) +
        ' kg</td><td class="sdc-dim">' +
        (stations.length > 0
          ? "→ " + stations.map((s) => escapeHtml(s.name)).join(", ")
          : "no such seat") +
        "</td></tr>";
    }
    // What the plan leaves on the aircraft's other stations stays there.
    for (const s of plan.others || []) {
      rows +=
        "<tr><td>" +
        escapeHtml(s.name) +
        "</td><td>" +
        thousands(s.kg) +
        ' kg</td><td class="sdc-dim">the aircraft\'s own, not in the plan:' +
        " kept by Load fuel and payload</td></tr>";
    }

    return (
      (rows !== "" ? '<table class="sdc-loads">' + rows + "</table>" : "") +
      differencesHtml(differences)
    );
  }

  /**
   * A row of loadsHtml of a fuel load that went by name, l of fuel's
   * byName, see fuelByName: its amount, the tanks it went into, and what
   * they didn't hold, see overText, in the unit route shows fuel in.
   * @param {ServerRoute} route
   */
  function fuelLoadRow(l, fuel, route) {
    return (
      "<tr><td>" +
      escapeHtml(l.name) +
      "</td><td>" +
      plannedText(l.amount, route) +
      '</td><td class="sdc-dim">' +
      (l.tanks.length > 0
        ? "→ " + l.tanks.map((t) => escapeHtml(tankName(t))).join(", ")
        : "no such tank") +
      overText(l, fuel) +
      "</td></tr>"
    );
  }

  /**
   * What of a fuel load l of fuel's byName its tanks didn't hold, see
   * fuelByName, as fuelLoadRow says it: "" without; where it went into
   * the other tanks, and what none had room for, which isn't loaded,
   * unless the tanks are full with it of SkyDemon's unusable fuel, see
   * fullTanks, or hold all SkyDemon's as a volume, see fitsTanks.
   */
  function overText(l, fuel) {
    if (!(l.over > FUEL_TOLERANCE_GAL)) {
      return "";
    }
    const amount = (gallons) =>
      fuelText(gallons, fuel.shown, fuel.lbsPerGallon, false);
    const lost = l.over - l.spilled;
    const head = "; " + amount(l.over) + " more than they hold";
    if (!(lost > FUEL_TOLERANCE_GAL)) {
      return head + " into the other tanks";
    }
    let full = "";
    if (fullTanks(fuel)) {
      full = "full, SkyDemon counts the unusable fuel";
    } else if (fitsTanks(fuel)) {
      full = "full, they hold it as a volume by SkyDemon's density";
    }
    if (!(l.spilled > FUEL_TOLERANCE_GAL)) {
      return (
        head + (full ? ": " + full : ", not loaded: no other tank has room")
      );
    }
    return (
      head +
      ", " +
      amount(l.spilled) +
      " into the other tanks, " +
      amount(lost) +
      (full ? " more: " + full : " not loaded: no tank has room")
    );
  }

  /**
   * Where SkyDemon's aircraft and the sim's differ, as HTML, a line each:
   * "" where they agree.
   */
  function differencesHtml(differences) {
    if (differences.length === 0) {
      return "";
    }
    return (
      '<div class="sdc-check"><div class="sdc-dim">' +
      "SkyDemon's aircraft and the sim's differ:</div>" +
      differences
        .map((t) => '<div class="sdc-warn">' + escapeHtml(t) + "</div>")
        .join("") +
      "</div>"
    );
  }

  // The attribute of a button of fileRoutesHtml that tells its route.
  const ROUTE_ATTR = "data-route";

  /**
   * The row of the routes of a file of several VATSIM's form and
   * SimBrief's page can be filled in with, routes, as HTML: a button for
   * each, e.g. "1 EDMK-EDNV", or "Route 2" without a name, its number in
   * ROUTE_ATTR, the one picked, of that number, marked, and below it
   * whether it is the one SkyDemonConnect hands out, used, and that the
   * avionics have it, sent; "" for none.
   * @param {ServerFormRoute[]} routes
   * @param {number} picked
   * @param {number} used
   * @param {boolean} sent
   */
  function fileRoutesHtml(routes, picked, used, sent) {
    return routes
      .map(
        (r) =>
          '<div class="sdc-button sdc-route' +
          (r.number === picked ? " sdc-picked" : "") +
          '" ' +
          ROUTE_ATTR +
          '="' +
          r.number +
          '"><div class="sdc-name">' +
          escapeHtml(r.name ? r.number + " " + r.name : "Route " + r.number) +
          '</div><div class="sdc-hint">' +
          (r.number !== used
            ? "Not in use"
            : sent
              ? "In the avionics"
              : "For this flight") +
          "</div></div>",
      )
      .join("");
  }

  /**
   * The number the attribute attr has of the element el, or of one it is
   * in, e.g. of a button its text is tapped of, at least least, null for
   * none, e.g. between the buttons: see fileRoutesHtml and routeHtml.
   * @param {any} el
   * @param {string} attr
   * @param {number} least
   * @returns {number | null}
   */
  function tappedNumber(el, attr, least) {
    const text = tappedAttribute(el, attr);
    const n = text === "" ? NaN : Number(text);
    return Number.isInteger(n) && n >= least ? n : null;
  }

  /**
   * The attribute name of the nearest of el, an element or a text tapped,
   * and those it is in, that has it, "" for none.
   * @param {any} el
   * @param {string} name
   */
  function tappedAttribute(el, name) {
    for (let at = el; at; at = at.parentNode) {
      const value =
        typeof at.getAttribute === "function" ? at.getAttribute(name) : null;
      if (value) {
        return String(value);
      }
    }
    return "";
  }

  /**
   * What SkyDemonConnect made of the sim's aircraft, r, aircraft.Result's
   * JSON, as HTML: where the file is, how it gets into SkyDemon, and what
   * came from where, the handbook's part in the colour of a warning; ""
   * for none.
   * @param {AircraftResult | null} r
   */
  function createdHtml(r) {
    if (!r) {
      return "";
    }
    const line = (text, cls) =>
      "<div" +
      (cls ? ' class="' + cls + '"' : "") +
      ">" +
      escapeHtml(text) +
      "</div>";
    const list = (head, items) =>
      Array.isArray(items) && items.length > 0
        ? line(head + ": " + items.join("; ") + ".")
        : "";
    const skydemon = r.skydemonFolder
      ? "SkyDemon's Aircraft folder, " + r.skydemonFolder
      : "SkyDemon's Aircraft folder";
    return (
      '<div class="sdc-check">' +
      line("Saved as " + r.file + " in " + r.folder + ".") +
      line(
        "To use it, close SkyDemon on the PC, copy the file into " +
          skydemon +
          ", and open SkyDemon: check and complete it in its aircraft setup" +
          " before you plan with it.",
        "sdc-dim",
      ) +
      list("From the sim", r.fromSim) +
      (r.simBrief
        ? line("Nothing from SimBrief: " + r.simBrief + ".", "sdc-dim")
        : list("From SimBrief", r.fromSimBrief)) +
      list("Cruise measured in your flights", r.measured) +
      list("Defaults", r.defaults) +
      (Array.isArray(r.handbook) && r.handbook.length > 0
        ? line(
            "Fill in from the handbook before you plan with it: " +
              r.handbook.join("; ") +
              ".",
            "sdc-warn",
          )
        : "") +
      "</div>"
    );
  }

  const STYLE =
    // Clear of the EFB's bar of the clock above, which lies over the app,
    // with the margin of the page's first part after its style.
    // Its spaces are margins: Coherent GT, the EFB's, leaves out a flex
    // box's gap. Its text FONT_PX, larger in a wider window, which
    // SkyDemonConnectView.measure sets, see fontFor: the rest in em of
    // it, also the columns' least widths. A word wider than its line, e.g.
    // a file's path, wraps within, as the page doesn't scroll sideways.
    ".skydemon-connect { display: flex; flex-direction: column;" +
    " padding: 52px 24px 0; color: white; font-size: 24px;" +
    " overflow-y: auto; height: 100%; box-sizing: border-box;" +
    " word-wrap: break-word; }" +
    // As high as their content, to scroll: Coherent GT shrinks a column's
    // items to its height, below their content, which then lies over the
    // next.
    ".skydemon-connect > * { flex-shrink: 0; }" +
    // No wider than 1400 px, centred, as longer lines read badly.
    ".skydemon-connect .sdc-main { width: 100%; max-width: 1400px;" +
    " margin-left: auto; margin-right: auto; }" +
    // The tabs of the pages, the current one filled: 60 px high of the
    // text's 28, to tap in VR.
    ".skydemon-connect .sdc-nav { display: flex; margin-top: 12px;" +
    " padding: 6px; border-radius: 14px;" +
    " background: rgba(255, 255, 255, 0.08); }" +
    ".skydemon-connect .sdc-tab { flex: 1; padding: 0.4em 0;" +
    " border-radius: 10px; text-align: center; font-weight: bold;" +
    " line-height: 1.35em; color: #c3c9d4; }" +
    ".skydemon-connect .sdc-tab + .sdc-tab { margin-left: 8px; }" +
    ".skydemon-connect .sdc-tab.sdc-on { background: #0078c0;" +
    " color: white; }" +
    // The status line, on every page, to tap: its dot and text, and a time
    // or a step at its end; amber where something is wrong.
    ".skydemon-connect .sdc-status { display: flex; align-items: center;" +
    " min-height: 2.1em; box-sizing: border-box; margin: 10px 0 14px;" +
    " padding: 8px 14px; border-radius: 10px; }" +
    ".skydemon-connect .sdc-status.sdc-bad { background: #4a3c1c; }" +
    ".skydemon-connect .sdc-note { flex: none; margin-left: 16px;" +
    " color: #a0a8b8; font-size: 0.7857em; }" +
    // A page's parts in one column, or, from WIDE_PX on, in two of one
    // width, each as wide as the page's one column at about 530 px, see
    // WIDE_PX. The EFB's app area is of no fixed size: on its tablet 936
    // px wide and about 1370 px high, in portrait, in a window as narrow
    // as about 530 px, or wider.
    // Its parts are spaced below, not above, as any may be hidden: the
    // first shown then starts at the top.
    ".skydemon-connect .sdc-col > *, .skydemon-connect .sdc-steps-card {" +
    " margin-bottom: 20px; }" +
    ".skydemon-connect .sdc-wide .sdc-cols { display: flex;" +
    " align-items: flex-start; }" +
    ".skydemon-connect .sdc-wide .sdc-col { flex: 1; min-width: 17.5em; }" +
    ".skydemon-connect .sdc-wide .sdc-col + .sdc-col {" +
    " margin-left: 24px; }" +
    // The page's end clear of the EFB's buttons, which lie over the app:
    // an element, as an engine may leave a scrolling box's padding out at
    // its end.
    ".skydemon-connect .sdc-end { height: 92px; }" +
    // The sizes of text, of the page's 28 px on the tablet: a card's
    // title 36, a route's name 48, what flying needs most 46, a label 20,
    // a value 32, a hint 22.
    ".skydemon-connect .sdc-head { font-weight: bold; }" +
    ".skydemon-connect .sdc-title { font-size: 1.2857em; line-height: 1.2em;" +
    " font-weight: bold; }" +
    ".skydemon-connect .sdc-big { font-size: 1.7143em; line-height: 1.15em;" +
    " font-weight: bold; }" +
    ".skydemon-connect .sdc-label { color: #a0a8b8; font-size: 0.7143em; }" +
    ".skydemon-connect .sdc-dim { color: #a0a8b8; }" +
    // A short hint where a part says nothing else, smaller: a block of
    // its own lines, also as a line's text, which its line's larger text
    // would space out.
    ".skydemon-connect .sdc-hint { display: block; color: #a0a8b8;" +
    " font-size: 0.7857em; }" +
    ".skydemon-connect .sdc-name { font-weight: bold; }" +
    // Values, each below its name, with a note below, see figuresHtml:
    // spaced to the right and below, also as they wrap, the box as much
    // wider, and less below it.
    ".skydemon-connect .sdc-figures { display: flex; flex-wrap: wrap;" +
    " margin-right: -40px; margin-bottom: -16px; }" +
    ".skydemon-connect .sdc-label + .sdc-figures { margin-top: 14px; }" +
    ".skydemon-connect .sdc-figure { margin: 0 40px 16px 0; }" +
    ".skydemon-connect .sdc-value { font-size: 1.1429em; font-weight: bold; }" +
    // Those of the set-up in a grid of three; the live ones in pairs, see
    // pairsHtml, two beside each other or, in a narrow column, one above
    // the other, so that each value fits on its line: as large as the
    // text.
    ".skydemon-connect .sdc-three, .skydemon-connect .sdc-two {" +
    " margin-right: 0; }" +
    ".skydemon-connect .sdc-pairs { display: flex; flex-wrap: wrap;" +
    " margin-bottom: -16px; }" +
    ".skydemon-connect .sdc-pairs > .sdc-two { flex: 1 1 13em;" +
    " margin-bottom: 0; }" +
    ".skydemon-connect .sdc-three .sdc-figure { width: 33.33%;" +
    " box-sizing: border-box; margin-right: 0; padding-right: 12px; }" +
    ".skydemon-connect .sdc-two .sdc-figure { width: 50%;" +
    " box-sizing: border-box; margin-right: 0; padding-right: 8px; }" +
    ".skydemon-connect .sdc-two .sdc-value { white-space: nowrap; }" +
    ".skydemon-connect .sdc-three .sdc-value," +
    " .skydemon-connect .sdc-two .sdc-value { font-size: 1em; }" +
    ".skydemon-connect .sdc-times .sdc-value { font-size: 0.8571em;" +
    " font-weight: normal; }" +
    // Not set yet: what will be.
    ".skydemon-connect .sdc-coming .sdc-value { color: #a0a8b8; }" +
    // A list of parts with " · " between them, see listHtml: the dot,
    // in a box of 1 em, wider than " · " in most fonts, e.g. 0.85 em in
    // Inter, before each part but the first, in its padding, and
    // the list's inner block as much wider to the left, which hides the
    // dot before a line's first part. A part wider than a line wraps
    // within, also inside a word.
    ".skydemon-connect .sdc-dots { overflow: hidden; }" +
    ".skydemon-connect .sdc-dots > div { margin-left: -1em; }" +
    ".skydemon-connect .sdc-part { display: inline-block; max-width: 100%;" +
    " box-sizing: border-box; padding-left: 1em; vertical-align: top;" +
    " word-wrap: break-word; }" +
    ".skydemon-connect .sdc-sep { display: inline-block; width: 1em;" +
    " margin-left: -1em; text-align: center; white-space: pre; }" +
    // A card, its blocks 16 px apart, each spaced below, also the last,
    // which the card's padding there is less by; a heading closer to what
    // belongs to it.
    ".skydemon-connect .sdc-card { padding: 20px 24px 4px;" +
    " border-radius: 12px; background: rgba(255, 255, 255, 0.08); }" +
    ".skydemon-connect .sdc-card > * { margin-bottom: 16px; }" +
    ".skydemon-connect .sdc-card > .sdc-head { margin-bottom: 8px; }" +
    ".skydemon-connect .sdc-card > .sdc-figures { margin-bottom: 0; }" +
    // What stands beside the cards, without one, in line with their text.
    ".skydemon-connect .sdc-plain { padding: 0 24px; }" +
    // A line to tap, its triangle at its end, which points down while
    // what the line holds shows below it: drawn by borders, as the EFB's
    // font may lack one. Taps, not hovers: the EFB is also touched in VR.
    // The triangle beside the line's first line, also where it wraps: at
    // the middle of its capitals, as sdc-item's dot, its 18 px, or 12 px
    // open, centred there. With a padding, so that one line alone is 60
    // px high to tap on the tablet, which the margins take back.
    ".skydemon-connect .sdc-fold { display: flex; align-items: flex-start;" +
    " padding: 13px 0; }" +
    ".skydemon-connect .sdc-card > .sdc-fold { margin: -13px 0 3px; }" +
    ".skydemon-connect .sdc-fold > * + * { margin-left: 16px; }" +
    ".skydemon-connect .sdc-chevron { flex: none; width: 0; height: 0;" +
    " position: relative; top: 0.6em; margin-top: -9px;" +
    " border-top: 9px solid transparent; border-bottom: 9px solid transparent;" +
    " border-left: 12px solid #a0a8b8; }" +
    ".skydemon-connect .sdc-fold.open .sdc-chevron { margin-top: -6px;" +
    " border-left: 9px solid transparent; border-right: 9px solid transparent;" +
    " border-top: 12px solid #a0a8b8; border-bottom: 0; }" +
    ".skydemon-connect .sdc-status .sdc-chevron { top: 0; margin-top: 0;" +
    " margin-left: 16px; }" +
    ".skydemon-connect .sdc-grow { flex: 1; min-width: 0; }" +
    // A line after its dot, see markedHtml: drawn, as the EFB's font may
    // lack a check mark, its text right of it, so that its lines wrap
    // below its text: the dot placed in its padding, at the middle of its
    // first line's capitals.
    ".skydemon-connect .sdc-item { position: relative; padding-left: 28px; }" +
    ".skydemon-connect .sdc-mark { position: absolute; left: 0;" +
    " top: 0.6em; margin-top: -7px; width: 14px; height: 14px;" +
    " border-radius: 50%; background: #808898; }" +
    ".skydemon-connect .sdc-mark.ok { background: #30c060; }" +
    ".skydemon-connect .sdc-mark.warn { background: #ffc040; }" +
    ".skydemon-connect .sdc-mark.busy { background: #3aa0e0; }" +
    ".skydemon-connect .sdc-list > * + * { margin-top: 8px; }" +
    // The steps to a set cockpit, see stepsHtml: rings on a line, green
    // with a tick, drawn by two borders, where done, blue at the one to
    // do now.
    ".skydemon-connect .sdc-steps { display: flex; }" +
    ".skydemon-connect .sdc-step { flex: 1; min-width: 0;" +
    " text-align: center; }" +
    ".skydemon-connect .sdc-rings { display: flex; align-items: center; }" +
    ".skydemon-connect .sdc-line { flex: 1; height: 4px;" +
    " background: #5b6474; }" +
    ".skydemon-connect .sdc-line.sdc-done { background: #30c060; }" +
    ".skydemon-connect .sdc-line.sdc-none { background: none; }" +
    ".skydemon-connect .sdc-ring { flex: none; width: 52px; height: 52px;" +
    " box-sizing: border-box; border: 4px solid #5b6474;" +
    " border-radius: 50%; }" +
    ".skydemon-connect .sdc-step.sdc-done .sdc-ring {" +
    " border-color: #30c060; background: #30c060; }" +
    ".skydemon-connect .sdc-step.sdc-now .sdc-ring {" +
    " border-color: #3aa0e0; background: #1f4159; }" +
    ".skydemon-connect .sdc-tick { width: 10px; height: 20px;" +
    " margin: 7px 0 0 15px; border: solid #10301c; border-width: 0 5px 5px 0;" +
    " transform: rotate(45deg); }" +
    ".skydemon-connect .sdc-step .sdc-label { margin-top: 10px;" +
    " font-size: 0.7857em; }" +
    ".skydemon-connect .sdc-step.sdc-done .sdc-label { color: #c3c9d4; }" +
    ".skydemon-connect .sdc-step.sdc-now .sdc-label { color: white;" +
    " font-weight: bold; }" +
    ".skydemon-connect .sdc-seconds { display: flex; }" +
    ".skydemon-connect .sdc-second { flex: 1; height: 14px;" +
    " border-radius: 7px; background: #4a505c; }" +
    ".skydemon-connect .sdc-second + .sdc-second { margin-left: 8px; }" +
    ".skydemon-connect .sdc-second.sdc-on { background: #3aa0e0; }" +
    // Buttons, spaced below and to the right, also when they wrap, the row
    // as much wider: outlined, but for the one the page needs, sdc-needed,
    // which is filled. A button too wide for its row wraps its text, never
    // sticking out.
    ".skydemon-connect .sdc-buttons { display: flex; flex-wrap: wrap;" +
    " margin-right: -12px; }" +
    ".skydemon-connect .sdc-card > .sdc-buttons { margin-bottom: 4px; }" +
    ".skydemon-connect .sdc-button { flex: 1 1 auto; max-width: 100%;" +
    " box-sizing: border-box; margin: 0 12px 12px 0; padding: 10px 20px;" +
    " border: 2px solid #5b6474; border-radius: 10px;" +
    " text-align: center; }" +
    // One beside a card's head, see SkyDemonConnectView.split, or below it,
    // as wide as the card, where the head would be less than 10 em wide:
    // the head takes nearly all of the room left.
    ".skydemon-connect .sdc-split { display: flex; flex-wrap: wrap;" +
    " align-items: center; margin-right: -16px; }" +
    ".skydemon-connect .sdc-split > * { margin-right: 16px; }" +
    ".skydemon-connect .sdc-split > .sdc-grow { flex: 1000 1 10em; }" +
    ".skydemon-connect .sdc-split > .sdc-aside { flex: 1 0 auto; }" +
    ".skydemon-connect .sdc-aside .sdc-button { margin: 6px 0; }" +
    ".skydemon-connect .sdc-button.sdc-needed { background: #0078c0;" +
    " border-color: #0078c0; }" +
    // The routes of a file of several, see fileRoutesHtml, the one picked
    // filled, not as a button that does something.
    ".skydemon-connect .sdc-button.sdc-route { text-align: left; }" +
    ".skydemon-connect .sdc-button.sdc-route.sdc-picked {" +
    " border-color: #3aa0e0; background: #1f4159; }" +
    // A switch, see switchHtml: a knob on its track, at the right and
    // blue while on.
    ".skydemon-connect .sdc-switch { display: flex; align-items: center;" +
    " padding: 8px 0; }" +
    ".skydemon-connect .sdc-word { flex: none; margin: 0 16px; }" +
    ".skydemon-connect .sdc-track { flex: none; width: 76px; height: 42px;" +
    " box-sizing: border-box; padding: 5px; border-radius: 21px;" +
    " background: #5b6474; }" +
    ".skydemon-connect .sdc-track.sdc-on { padding-left: 39px;" +
    " background: #0078c0; }" +
    ".skydemon-connect .sdc-knob { width: 32px; height: 32px;" +
    " border-radius: 50%; background: white; }" +
    // The next point, see nextHtml, magenta as the leg flown on a map.
    ".skydemon-connect .sdc-next .sdc-to { font-size: 1.6429em;" +
    " line-height: 1.1em; color: #f58cf5; }" +
    ".skydemon-connect .sdc-row { display: flex; flex-wrap: wrap;" +
    " justify-content: space-between; }" +
    ".skydemon-connect .sdc-huge { font-size: 1.6429em; line-height: 1.2em;" +
    " font-weight: bold; white-space: nowrap; }" +
    // In two columns its three fit one line only smaller.
    ".skydemon-connect .sdc-wide .sdc-huge { font-size: 1.375em; }" +
    ".skydemon-connect .sdc-huge span { font-size: 0.5em;" +
    " font-weight: normal; }" +
    ".skydemon-connect .sdc-last { padding-top: 14px;" +
    " border-top: 1px solid #4a505c; }" +
    ".skydemon-connect table { border-collapse: collapse; }" +
    ".skydemon-connect td { padding: 4px 24px 4px 0; }" +
    // 6 columns, as wide as the page, fixed: they fit a column of about
    // 530 px, as the EFB's window may be, which can't scroll sideways,
    // each as wide as its heading's lines, which don't wrap. The points'
    // names may, also within a word.
    ".skydemon-connect .sdc-legs { font-size: 0.7857em; width: 100%;" +
    " table-layout: fixed; }" +
    ".skydemon-connect .sdc-legs td { padding: 8px 6px 8px 0;" +
    " white-space: nowrap; vertical-align: top; text-align: right; }" +
    ".skydemon-connect .sdc-legs .sdc-heads td { padding: 4px 6px 6px 0;" +
    " font-size: 0.9091em; }" +
    // A row to tap, as high as a finger needs, its left edge for the bar
    // of the one flown.
    ".skydemon-connect .sdc-legs .sdc-leg td { height: 2em; }" +
    ".skydemon-connect .sdc-legs td:first-child { text-align: left;" +
    " white-space: normal; word-wrap: break-word; padding-left: 8px;" +
    " border-left: 5px solid transparent; }" +
    // As wide as its cell, as Coherent GT makes a block in a cell as wide
    // as its text: else the line below sits left in a cell aligned right.
    // Aligned right in such a cell by itself too, should Coherent GT not
    // pass the cell's alignment on to it.
    ".skydemon-connect .sdc-legs .sdc-pos { width: 100%; }" +
    ".skydemon-connect .sdc-legs td:not(:first-child) .sdc-pos {" +
    " text-align: right; }" +
    ".skydemon-connect .sdc-point { width: 30%; }" +
    ".skydemon-connect .sdc-alt { width: 13%; }" +
    ".skydemon-connect .sdc-trk { width: 12%; }" +
    ".skydemon-connect .sdc-dist { width: 8%; }" +
    ".skydemon-connect .sdc-over { width: 15%; }" +
    ".skydemon-connect .sdc-fuel { width: 22%; }" +
    ".skydemon-connect .sdc-tag { font-weight: normal; font-size: 0.8em; }" +
    ".skydemon-connect .sdc-to { font-weight: bold; }" +
    // The second line of a cell of the pilot log.
    ".skydemon-connect .sdc-pos { font-weight: normal; font-size: 0.8889em; }" +
    // What a tap opens belongs to the row above it.
    ".skydemon-connect .sdc-legs .sdc-more td { padding-top: 0;" +
    " font-size: 0.8889em; }" +
    // Frequencies to tap, see freqsHtml: as buttons no wider than their
    // text, in the pilot log's smaller text 60 px high on the tablet, 50
    // px in a window of about 530.
    ".skydemon-connect .sdc-freqs .sdc-button { flex: 0 1 auto;" +
    " color: white; }" +
    ".skydemon-connect .sdc-more .sdc-freqs { margin-top: 10px;" +
    " white-space: normal; }" +
    ".skydemon-connect .sdc-more .sdc-button { padding: 0.55em 1em;" +
    " font-size: 1.25em; }" +
    ".skydemon-connect .sdc-legs .sdc-total td { padding-top: 10px;" +
    " border-top: 1px solid #a0a8b8; }" +
    ".skydemon-connect .sdc-passed { color: #99a1b0; }" +
    ".skydemon-connect .sdc-active { background: #3b2f42; }" +
    ".skydemon-connect .sdc-legs .sdc-active td:first-child {" +
    " border-left-color: #f58cf5; }" +
    ".skydemon-connect .sdc-legs ~ .sdc-hint { margin: 8px 0 0 13px; }" +
    ".skydemon-connect .sdc-low { color: #ff6060; }" +
    // The fuel and payload's cells from their top, where a name or a note
    // wraps.
    ".skydemon-connect .sdc-loads { font-size: 0.8571em; }" +
    ".skydemon-connect .sdc-loads td { padding-right: 12px;" +
    " vertical-align: top; }" +
    // Below the table of the fuel and payload, in the page's flow.
    ".skydemon-connect .sdc-check { margin-top: 12px; }" +
    ".skydemon-connect .sdc-warn { color: #ffc040; }";

  // ---- The parts of the app's pages --------------------------------------

  /**
   * A value on a page with its name above it and maybe a note below, all
   * HTML: see figuresHtml.
   * @typedef {{ label: string, value: string, note?: string }} Figure
   */

  /**
   * figures side by side, as HTML, wrapping where they don't fit, or, with
   * cls, as the class cls lays them out, see STYLE; "" for none.
   * @param {Figure[]} figures
   * @param {string} [cls]
   */
  function figuresHtml(figures, cls) {
    if (figures.length === 0) {
      return "";
    }
    return (
      '<div class="sdc-figures' +
      (cls ? " " + cls : "") +
      '">' +
      figures
        .map(
          (f) =>
            '<div class="sdc-figure"><div class="sdc-label">' +
            f.label +
            '</div><div class="sdc-value">' +
            f.value +
            "</div>" +
            (f.note ? '<div class="sdc-label">' + f.note + "</div>" : "") +
            "</div>",
        )
        .join("") +
      "</div>"
    );
  }

  /**
   * figures in pairs, as HTML, two pairs beside each other where the
   * column is wide enough, see STYLE; "" for none.
   * @param {Figure[]} figures
   */
  function pairsHtml(figures) {
    let pairs = "";
    for (let i = 0; i < figures.length; i += 2) {
      pairs += figuresHtml(figures.slice(i, i + 2), "sdc-two");
    }
    return pairs ? '<div class="sdc-pairs">' + pairs + "</div>" : "";
  }

  /**
   * A line of a page after its dot, as HTML, escaped: mark "ok", green,
   * "warn", amber, "busy", blue, or "", grey.
   * @param {string} mark
   * @param {string} text
   */
  function markedHtml(mark, text) {
    return (
      '<div class="sdc-item"><span class="sdc-mark' +
      (mark ? " " + mark : "") +
      '"></span>' +
      escapeHtml(text) +
      "</div>"
    );
  }

  /** What html says as the main thing of a card, in the size of a title. */
  function titleHtml(html) {
    return '<div class="sdc-title">' + html + "</div>";
  }

  // The time a cockpit set-up tells, e.g. "Cockpit set 14:32Z: …", see
  // setupText.
  const SET_AT = /\b\d\d:\d\dZ/;

  /**
   * What the page shows of the cockpit set-up, see
   * SkyDemonConnectView.setupShown: earlier, of a set again, what was set
   * before it, see Sender.setupEarlier; arrival, whether that is the
   * arrival presets alone, see Sender.setUpSaid.
   * @typedef {{ summary: string, lines: string[], earlier: string[], warn: boolean, waiting: boolean, arrival: boolean }} SetupShown
   */

  /**
   * Whether text, why the page offers Load fuel and payload, see
   * Sender.loadNeeded, tells that a set-up left them out, or some of
   * them: not where the pilot has their switch off, or the set-up's.
   * @param {string} text
   */
  function missedLoads(text) {
    return (
      /^(?:Not|Fuel (?:and payload )?(?:not|only partly)) loaded/.test(text) &&
      !text.includes(LOADS_OFF_WHY)
    );
  }

  // What tells that a route loaded, or handed to the avionics, isn't
  // there as planned: that points or altitudes are missing, or that points
  // went as positions, see SkyDemonConnectRoutePlugin.sayLoaded and
  // Sender.sendNow.
  const LOADED_BUT = / loaded without | not found/;

  /**
   * The dot of status, what happened to the newest route, see markedHtml:
   * amber where it was loaded only in part, else green where it was sent
   * or loaded for this flight, as sent says.
   * @param {boolean} sent
   * @param {string} status
   */
  function sentMark(sent, status) {
    return !sent ? "" : LOADED_BUT.test(status) ? "warn" : "ok";
  }

  /**
   * What the status line says on every page: the most urgent of what the
   * app has to say, else what happened to the route and the cockpit:
   * mark, its dot's, see markedHtml, text, and note, at its end, a time
   * or which step, "" for none. status, page, steps and taxi are the
   * Sender's, sent, whether the avionics have the newest route, for this
   * flight, failing, whether SkyDemonConnect doesn't answer, setup what
   * the set-up did or does, see SkyDemonConnectView.setupShown, and of
   * what it is, see Sender.setupOf.
   * @param {{ status: string, sent: boolean, failing: boolean, taxi: string, page: PageState, steps: StepsShown | null, setup: SetupShown, of: string }} s
   * @returns {{ mark: string, text: string, note: string }}
   */
  function statusOf(s) {
    const { status, setup, steps } = s;
    if (s.failing) {
      return { mark: "warn", text: status, note: "" };
    }
    // Before takeoff the fuel and payload that differ.
    if (s.taxi) {
      return { mark: "warn", text: s.taxi, note: "" };
    }
    // A tap on Set up the cockpit now, handed to the route plugin.
    if (s.page.asks) {
      return { mark: "busy", text: s.page.asks, note: "" };
    }
    // The step, as the Cockpit page has it, e.g. for the airport alone
    // while the route starts elsewhere: how to have that loaded all the
    // same, or the avionics' question, its Route card says.
    if (steps && !steps.away) {
      return stepOf(steps, steps.short);
    }
    // A route to send or load, or a tap that asked for it, or the
    // avionics' question.
    if (s.page.send || s.page.asked || s.page.loading) {
      return { mark: "busy", text: status, note: "" };
    }
    // What a tap on Set up the cockpit now does, else nothing.
    if (s.page.setUp && setup.waiting && setup.summary) {
      return { mark: "busy", text: setup.summary, note: "" };
    }
    if (steps) {
      return stepOf(steps, status || steps.short);
    }
    // What the set-up said of them, which it won't do again by itself, see
    // Sender.loadsMissed.
    if (s.page.load && s.page.missed && /^Fuel /.test(s.page.load)) {
      return { mark: "warn", text: s.page.load, note: "" };
    }
    const mark = sentMark(s.sent, status);
    // Not a set-up of the route before, once the newest is none for this
    // flight: what happened to that instead.
    if (!setup.waiting && s.of !== "flown") {
      const at = SET_AT.exec(setup.summary);
      const note = at ? at[0] : "";
      if (setup.warn) {
        return {
          mark: "warn",
          text: setup.arrival
            ? setup.summary
            : "This aircraft didn't take all of the cockpit set-up",
          note,
        };
      }
      if (!setup.arrival && !setup.summary.endsWith("nothing set")) {
        if (mark === "ok" && s.of === "route") {
          return { mark, text: "Route loaded, cockpit set", note };
        }
        if (!status) {
          return { mark: "", text: "Cockpit set", note: "" };
        }
      }
    }
    return { mark, text: status, note: "" };
  }

  /**
   * What the status line says while the page has steps, see statusOf:
   * text, and which step it is.
   * @param {StepsShown} steps
   * @param {string} text
   */
  function stepOf(steps, text) {
    return {
      mark: "busy",
      text,
      note: "Step " + (steps.at + 1) + " of " + steps.steps.length,
    };
  }

  /**
   * The status line, as HTML, of what statusOf says, with a triangle at
   * its end where more, that a tap opens more of it.
   * @param {ReturnType<typeof statusOf>} s
   * @param {boolean} more
   */
  function statusLineHtml(s, more) {
    return (
      '<div class="sdc-grow">' +
      markedHtml(s.mark, s.text) +
      "</div>" +
      (s.note ? '<div class="sdc-note">' + escapeHtml(s.note) + "</div>" : "") +
      (more ? '<div class="sdc-chevron"></div>' : "")
    );
  }

  /**
   * The steps to a set cockpit, as HTML, see StepsShown: a row of rings,
   * ticked where done, then what to do now, in full, and, once the
   * avionics have power, how long it lasted, of the seconds it has to, as
   * a bar; where nothing tells of the power for long, that this aircraft
   * may not.
   * @param {StepsShown} s
   */
  function stepsHtml(s) {
    const last = s.steps.length - 1;
    const line = (shown, done) =>
      '<div class="sdc-line' +
      (!shown ? " sdc-none" : done ? " sdc-done" : "") +
      '"></div>';
    const row = s.steps
      .map((step, i) => {
        const cls = step.done ? " sdc-done" : i === s.at ? " sdc-now" : "";
        return (
          '<div class="sdc-step' +
          cls +
          '"><div class="sdc-rings">' +
          line(
            i > 0,
            i > 0 && s.steps[i - 1].done && (step.done || i === s.at),
          ) +
          '<div class="sdc-ring">' +
          (step.done ? '<div class="sdc-tick"></div>' : "") +
          "</div>" +
          line(
            i < last,
            step.done && i < last && (s.steps[i + 1].done || i + 1 === s.at),
          ) +
          '</div><div class="sdc-label">' +
          escapeHtml(step.label) +
          "</div></div>"
        );
      })
      .join("");
    const seconds = SETUP_POWER_MS / 1000;
    let bar = "";
    for (let i = 0; s.lasted !== null && i < seconds; i++) {
      bar +=
        '<div class="sdc-second' + (i < s.lasted ? " sdc-on" : "") + '"></div>';
    }
    return (
      '<div class="sdc-steps">' +
      row +
      "</div>" +
      titleHtml(escapeHtml(s.title)) +
      "<div>" +
      escapeHtml(s.text) +
      "</div>" +
      (bar ? '<div class="sdc-seconds">' + bar + "</div>" : "") +
      (s.stuck
        ? '<div class="sdc-warn">' + escapeHtml(STUCK_TEXT) + "</div>"
        : "")
    );
  }

  // What the page says where the battery or the avionics have shown no
  // power for SETUP_SIGNALS_MS: it can't tell an aircraft that tells
  // nothing of its power from one still off.
  const STUCK_TEXT =
    "On already? Then this aircraft doesn't tell the app that it has power," +
    " so the app can't set the cockpit: set it by hand";

  /**
   * The Plan page's route, as HTML: its name, its ends where the name
   * doesn't name them, see namesEnds, and their places, its distance, its
   * time in still air and its level, those it has.
   * @param {RouteDetails} d
   */
  function planHtml(d) {
    const r = d.route;
    const legs = d.legs.legs;
    const last = legs[legs.length - 1];
    const from = d.legs.from;
    const to = last ? last.to : from;
    const places = [];
    if (!namesEnds(r.name, from, to)) {
      places.push(escapeHtml(from) + " → " + escapeHtml(to));
    }
    const named = [d.legs.fromName, last ? last.toName : ""];
    if (named[0] && named[1]) {
      places.push(named.map(nameHtml).join(" to "));
    }
    const figures = [];
    if (last) {
      figures.push({ label: "Distance", value: d.legs.nm.toFixed(0) + " NM" });
    }
    if (d.legs.sec !== null) {
      figures.push({ label: "Time", value: duration(d.legs.sec) });
    }
    const level = plannedLevel(r);
    if (level > 0) {
      figures.push({
        label: "Altitude",
        value: levelText(level, plannedFlightLevel(r)),
      });
    }
    return (
      '<div class="sdc-big">' +
      escapeHtml(r.name) +
      "</div>" +
      (places.length > 0
        ? '<div class="sdc-label">' + listHtml(places) + "</div>"
        : "") +
      figuresHtml(figures)
    );
  }

  /** What loads, those of the seats and the baggage, weigh together. */
  function payloadText(loads) {
    return (
      thousands(loads.reduce((sum, l) => sum + (Number(l.amount) || 0), 0)) +
      " kg"
    );
  }

  /**
   * The route's fuel, payload and takeoff mass, see takeoffMass, as HTML,
   * the mass in red above its maximum, those it has: "" without any.
   * @param {RouteDetails | null} d
   */
  function fuelHeadHtml(d) {
    const r = d && d.route;
    const loads = (r && r.loads) || [];
    if (!d || !r || loads.length === 0) {
      return "";
    }
    /** @type {Figure[]} */
    const figures = [];
    const fuel = plannedFuel(r);
    if (fuel !== null) {
      figures.push({
        label: "Fuel",
        value: plannedText(fuel, r),
        note:
          r.fuelUnit === "kg"
            ? ""
            : gallonsNote(gallonsOf(fuel, "L", 0), shownUnit(r), "").join(""),
      });
    }
    const payload = loads.filter((l) => !l.fuel);
    if (payload.length > 0) {
      const n = d.plan.stations.length;
      figures.push({
        label: "Payload",
        value: payloadText(payload),
        note: n > 0 ? n + (n === 1 ? " station" : " stations") : "",
      });
    }
    const mass = takeoffMass(r);
    if (mass) {
      const over =
        mass.maxKg > 0 && Math.round(mass.kg) > Math.round(mass.maxKg);
      const text = thousands(mass.kg) + " kg";
      figures.push({
        label: "Takeoff mass",
        value: over ? '<span class="sdc-low">' + text + "</span>" : text,
        note: mass.maxKg > 0 ? "of " + thousands(mass.maxKg) + " kg" : "",
      });
    }
    return figuresHtml(figures);
  }

  // The lines of a cockpit set-up that tell a value it set, see
  // SetupStep.line, by what each value is called, its value and, of a
  // radio, what it is of: see setupCells.
  /** @type {[RegExp, (m: RegExpExecArray) => Figure][]} */
  const SETUP_VALUES = [
    [
      /^Autopilot altitude ([^:]+?)(?:: |$)/,
      (m) => ({ label: "Altitude", value: m[1] }),
    ],
    [/^Heading bug (\d+°)/, (m) => ({ label: "Heading", value: m[1] })],
    [
      /^(NAV[12]) course (\d+°)/,
      (m) => ({ label: m[1] + " course", value: m[2] }),
    ],
    [
      /^Altimeter set to QNH ([\d.]+ \w+)/,
      (m) => ({ label: "QNH", value: m[1] }),
    ],
    [
      /^(COM[12](?: standby)?) (?:(\D+?) )?(\d{3}\.\d+)(?:: ([A-Z0-9]+)'s)?/,
      (m) => ({
        label: m[1],
        value: m[3],
        note: [m[4], m[2] === "guard" ? "Guard" : m[2]]
          .filter(Boolean)
          .join(" "),
      }),
    ],
    [
      /^(NAV[12](?: standby)?|ADF(?: standby)?) (\d+(?:\.\d+)?) ([^ :]+)/,
      (m) => ({ label: m[1], value: m[2], note: m[3] }),
    ],
    [
      /^Transponder (\d{4})\b/,
      (m) => ({ label: "Transponder", value: m[1], note: "VFR" }),
    ],
    [
      /^Fuel and payload, SkyDemon's: .*?\bfuel ([\d.,]+ [^;(]+?)(?: \(([^)]*)\))?(?:[;:,]|$)/,
      (m) => ({ label: "Fuel", value: m[1], note: m[2] }),
    ],
  ];

  // The transponder's line where a code ATC may have assigned stays, see
  // transponderSteps: its code, and why.
  const CODE_STAYS = /^Transponder (\d{4}) stays, not set to \d+: (.*)$/;

  // The transponder's line where the code was dialled in as the set-up set
  // its own, see meanwhileLine: what became of it.
  const CODE_CHANGED = /^Transponder \d{4}: (changed to \d{4} meanwhile)/;

  /**
   * The value l, a line of a cockpit set-up, tells, see SETUP_VALUES, null
   * for none.
   * @param {string} l
   * @returns {Figure | null}
   */
  function setupFigure(l) {
    for (const [pattern, figure] of SETUP_VALUES) {
      const m = pattern.exec(l);
      if (m) {
        return figure(m);
      }
    }
    return null;
  }

  /**
   * Which value l, a line of a set again, tells of, that stays as the
   * pilot, or the aircraft, has it since, by its label in SETUP_VALUES: by
   * the step's own, see staysLine, e.g. "ALT 7000 stays, not set to 6500:
   * …". "" for none.
   * @param {string} l
   */
  function labelOf(l) {
    const m =
      /^(ALT|HDG|QNH|CRS([12])|(?:COM|NAV)[12](?= STBY )|ADF(?= [\d.]+ stays)) /.exec(
        l,
      );
    if (!m) {
      const figure = setupFigure(l);
      return figure ? figure.label : "";
    }
    return m[2]
      ? "NAV" + m[2] + " course"
      : { ALT: "Altitude", HDG: "Heading", QNH: "QNH", ADF: "ADF standby" }[
          m[1]
        ] || m[1] + " standby";
  }

  /**
   * lines, those of what a cockpit set-up did, see SetupTold, sorted for
   * the page: figures, the values it set, see SETUP_VALUES, the courses
   * with the heading where they are the same; bad, the lines of what the
   * aircraft didn't take; not, what wasn't set, each with why. What none
   * of them has, is in the lines alone, which the page shows below a tap.
   * route is the one whose payload it put in, for its weight, null where
   * that isn't known. Of a set again, earlier has the lines of what was
   * set before it: figures has their values too, but those lines changed.
   * @param {string[]} lines
   * @param {ServerRoute | null} [route]
   * @param {string[]} [earlier]
   * @returns {{ figures: Figure[], bad: string[], not: string[] }}
   */
  function setupCells(lines, route, earlier = []) {
    /** @type {Figure[]} */
    const figures = [];
    let bad = [];
    let not = [];
    // The one a line tells anew, or that it didn't set, is gone, and a
    // new one takes its place.
    const at = (/** @type {string} */ label) =>
      figures.findIndex((f) => f.label === label);
    const drop = (/** @type {string} */ l) => {
      const i = at(labelOf(l));
      if (i >= 0) {
        figures.splice(i, 1);
      }
    };
    const all = earlier.concat(lines);
    for (const [n, l] of all.entries()) {
      // What wasn't taken or set before may be since.
      if (n === earlier.length) {
        bad = [];
        not = [];
      }
      if (warnsLine(l)) {
        bad.push(l);
        drop(l);
        continue;
      }
      const left = /^([^:]*) not (?:set|loaded): (.*)$/.exec(l);
      if (left) {
        // Of several in one line, e.g. "Heading bug and ADF not set, fuel
        // and payload not loaded: no route", each says so.
        not.push(
          left[1]
            .replace(/ not (?:set|loaded)(?=,)/g, "")
            .replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) +
            " (" +
            left[2] +
            ")",
        );
        continue;
      }
      const code = CODE_STAYS.exec(l);
      if (code) {
        not.push(
          "transponder, which stays at " + code[1] + " (" + code[2] + ")",
        );
        drop(l);
        continue;
      }
      const changed = CODE_CHANGED.exec(l);
      if (changed) {
        not.push("transponder (" + changed[1] + ")");
      }
      // One the pilot's or the aircraft's own since isn't as set: one set
      // again after it changed is, see RecheckPass.readSetAgain.
      if (
        / stays[,:]? |: changed to .* meanwhile| after it was set[,;] /.test(l)
      ) {
        // One that stays as set, for want of another, is still shown.
        if (!/ stays(?:: | as )/.test(l)) {
          drop(l);
        }
        continue;
      }
      const figure = setupFigure(l);
      if (figure && earlier.length > 0 && n >= earlier.length) {
        figure.note = [figure.note, "changed"].filter(Boolean).join(", ");
      }
      const i = figure ? at(figure.label) : -1;
      if (figure && i >= 0) {
        figures[i] = figure;
      } else if (figure) {
        figures.push(figure);
      }
      const payload =
        /^Fuel and payload, SkyDemon's: .*\bpayload on (\d+ stations?)/.exec(l);
      const loads = ((route && route.loads) || []).filter((x) => !x.fuel);
      if (payload) {
        figures.push(
          loads.length > 0
            ? { label: "Payload", value: payloadText(loads), note: payload[1] }
            : { label: "Payload", value: payload[1] },
        );
      }
    }
    const heading = figures.find((f) => f.label === "Heading");
    const same = figures.filter(
      (f) => heading && / course$/.test(f.label) && f.value === heading.value,
    );
    if (heading && same.length > 0) {
      heading.label = "Heading, course";
    }
    // The radios in the order of their numbers, in the first one's place.
    const radio = (f) => /^(COM|NAV)[12]( standby)?$/.test(f.label);
    const radios = figures
      .filter(radio)
      .sort((a, b) => (a.label < b.label ? -1 : 1));
    const from = figures.findIndex(radio);
    const others = figures.filter((f) => !radio(f) && !same.includes(f));
    if (from >= 0) {
      others.splice(
        figures.slice(0, from).filter((f) => !same.includes(f)).length,
        0,
        ...radios,
      );
    }
    return {
      figures: others.map((f) => ({
        label: escapeHtml(f.label),
        value: escapeHtml(f.value),
        note: escapeHtml(f.note || ""),
      })),
      bad,
      not,
    };
  }

  /**
   * What a cockpit set-up of w will set, as far as it is known before it,
   * as the set-up works it out, see CockpitSetup.decide, by the sim's
   * facilities in w, its route airportRoute's for the airport alone:
   * figures, the altitude, heading and QNH of now, the frequencies the
   * radios get, but on standby, the transponder's code, unless coded, that
   * it won't be set, see CockpitSetup.transponderDone, and, with loads, the
   * fuel and payload; not, why the transponder won't be, in words.
   * @param {SetupFor} w
   * @param {boolean} loads
   * @param {boolean} [coded]
   * @returns {{ figures: Figure[], not: string[] }}
   */
  function comingCells(w, loads, coded = false) {
    const r = w.route;
    /** @type {SetupStep[]} */
    const steps = [];
    const alone = airportOnly(r);
    if (!alone) {
      altitudeSteps(w, steps, [], () => null);
      courseSteps(w, steps, []);
    }
    qnhSteps(w, steps, []);
    // Without its airport, COM2's guard alone would say too little.
    if (w.departure) {
      frequencySteps(w, steps, []);
    }
    /** @type {string[]} */
    const skipped = [];
    if (!alone) {
      navaidSteps(w, steps, []);
      transponderSteps(w, steps, skipped, coded);
    }
    // The standbys, of which COM1's takes a lookup, and the courses, which
    // are the headings' or the ways to the VORs, once they are set.
    const { figures } = setupCells(
      steps
        .filter((s) => !/^crs|^(?:com|nav)\ds$/.test(s.key))
        .map((s) => s.line),
    );
    const planned = loads ? r.loads || [] : [];
    const fuel = plannedFuel(r);
    if (loads && fuel !== null) {
      figures.push({ label: "Fuel", value: plannedText(fuel, r) });
    }
    const payload = planned.filter((l) => !l.fuel);
    if (payload.length > 0) {
      figures.push({ label: "Payload", value: payloadText(payload) });
    }
    // Its region may be known only once the airport is looked up.
    const not = skipped
      .filter((l) => w.departure || !l.includes(" no VFR code known "))
      .map((l) =>
        l
          .replace(CODE_STAYS, "Not the transponder, which stays at $1: $2")
          .replace(/^Transponder not set: /, "Not the transponder: "),
      );
    return { figures, not };
  }

  /**
   * A switch of the page, as HTML: what it turns on, label, note, what
   * that does, and whether it is on, in words and as it looks.
   * @param {string} label
   * @param {string} note
   * @param {boolean} on
   */
  function switchHtml(label, note, on) {
    return (
      '<div class="sdc-grow"><div class="sdc-name">' +
      escapeHtml(label) +
      '</div><div class="sdc-hint">' +
      escapeHtml(note) +
      '</div></div><div class="sdc-word">' +
      (on ? "On" : "Off") +
      '</div><div class="sdc-track' +
      (on ? " sdc-on" : "") +
      '"><div class="sdc-knob"></div></div>'
    );
  }

  /** A distance ahead, in whole NM, below 10 to a tenth. */
  function aheadText(nm) {
    return nm.toFixed(nm < 9.95 ? 1 : 0);
  }

  /**
   * The next point of the route d flown and the destination, as HTML, by
   * live, the live log: the next one's name, how far it is, how long to
   * it, and the heading to steer; the destination, how far, when, and the
   * fuel left there, with SkyDemon's plan, on the last leg without its
   * name and distance again. "" while live follows no leg of d's.
   * @param {RouteDetails | null} d
   * @param {Live | null} live
   */
  function nextHtml(d, live) {
    if (!d || !live || !logsLive(live, d.route)) {
      return "";
    }
    const i = live.legIndex;
    const legs = d.legs.legs;
    const leg = legs[i - 1];
    const at = live.at[i];
    if (!leg || !at) {
      return "";
    }
    const big = (value, unit) =>
      '<div class="sdc-huge">' + value + "<span> " + unit + "</span></div>";
    const figures = [big(aheadText(at.nm), "NM")];
    if (at.ete !== null) {
      figures.push(big(duration(at.ete), "to go"));
    }
    if (live.heading) {
      figures.push(
        big(
          String(live.heading.deg).padStart(3, "0") +
            (live.heading.mag ? "°M" : "°T"),
          "HDG",
        ),
      );
    }
    const end = live.at[legs.length];
    const to = legs[legs.length - 1];
    /** @type {string[]} */
    const last = [];
    if (end && i < legs.length) {
      last.push(
        '<span class="sdc-name">' + nameHtml(to.to) + "</span>",
        aheadText(end.nm) + " NM",
      );
    }
    if (end && end.eta !== null) {
      last.push(zuluText(end.eta));
    }
    if (end && end.fuel !== null) {
      const unit = shownUnit(d.route);
      const fuel = fuelIn(end.fuel, unit, live.lbsPerGallon);
      const plan = plannedLeft(d)[legs.length];
      last.push(
        fuelHtml(tenthText(fuel) + " " + fuelUnitText(unit) + " left", fuel) +
          (plan !== null
            ? ' <span class="sdc-dim">(plan ' + tenthText(plan) + ")</span>"
            : ""),
      );
    }
    return (
      '<div class="sdc-next"><span class="sdc-label">Next</span> ' +
      '<span class="sdc-to">' +
      nameHtml(leg.to) +
      "</span>" +
      (leg.toName && !sameName(leg.toName, leg.to)
        ? ' <span class="sdc-label">' + nameHtml(leg.toName) + "</span>"
        : "") +
      '</div><div class="sdc-row">' +
      figures.join("") +
      "</div>" +
      (last.length > 0
        ? '<div class="sdc-last">' + listHtml(last) + "</div>"
        : "")
    );
  }

  /**
   * What the aircraft does now, by live: its ground speed, the sim's
   * wind, the fuel on board and its flow, in unit, the one the route
   * shows fuel in, see shownUnit, with the gallons, see gallonsNote: none
   * before its engines run.
   * @param {Live | null} live
   * @param {string} unit
   * @returns {Figure[]}
   */
  function liveFigures(live, unit) {
    if (!live) {
      return [];
    }
    const fuel = (gallons, per) => ({
      value:
        tenthText(fuelIn(gallons, unit, live.lbsPerGallon)) +
        " " +
        fuelUnitText(unit) +
        per,
      note: gallonsNote(gallons, unit, per).join(""),
    });
    /** @type {Figure[]} */
    const figures = [{ label: "GS", value: Math.round(live.gs) + " kt" }];
    const wind = live.wind;
    if (wind && Number.isFinite(wind.kt) && Number.isFinite(wind.dir)) {
      const dir = Math.round((wind.dir + 360) % 360) || 360;
      const calm = Math.round(wind.kt) < 1;
      figures.push({
        label: "Wind",
        value: calm
          ? "Calm"
          : String(dir).padStart(3, "0") + "°/" + Math.round(wind.kt),
        note: calm ? "" : "true, kt",
      });
    }
    figures.push(Object.assign({ label: "Fuel" }, fuel(live.fob, "")));
    if (live.flow > 0) {
      figures.push(Object.assign({ label: "Flow" }, fuel(live.flow, "/h")));
    }
    return figures;
  }

  /**
   * The destination of a route the aircraft landed at: its name, and that
   * in full.
   * @typedef {{ name: string, full: string }} LandedAt
   */

  /**
   * Where and when the aircraft landed, at, null elsewhere than at the
   * route's destination, and the flight summed up, see Measured, as the
   * HTML of the page Flight's first card: how long it flew, by the block
   * times t, the fuel used and the touchdown, beside what the route
   * planned, each where known, and the cruise measured; "" until it is
   * summed up, flown null, so that the page stays as it is at a touch and
   * go.
   * @param {BlockTimes} t
   * @param {LandedAt | null} at
   * @param {Flown | null} flown
   */
  function landedHtml(t, at, flown) {
    if (t.landing === null || !flown) {
      return "";
    }
    const place =
      at && at.full && !sameName(at.full, at.name) ? nameHtml(at.full) : "";
    const planned = flown.planned || { sec: null, fuel: null };
    /** @type {Figure[]} */
    const figures = [];
    if (t.takeoff !== null) {
      figures.push({
        label: "Flight time",
        value: duration(secondsBetween(t.takeoff, t.landing)),
        note: planned.sec !== null ? "planned " + duration(planned.sec) : "",
      });
    }
    if (flown.fuelGal !== null) {
      const route = flown.route || NO_ROUTE;
      const unit = shownUnit(route);
      figures.push({
        label: "Fuel used",
        value: fuelText(flown.fuelGal, unit, flown.lbsPerGallon, false),
        note:
          planned.fuel !== null
            ? "planned " + plannedText(planned.fuel, route)
            : gallonsNote(flown.fuelGal, unit, "").join(""),
      });
    }
    if (flown.touchdownFpm !== null) {
      figures.push({
        label: "Touchdown",
        value: thousands(Math.round(flown.touchdownFpm / 10) * 10) + " ft/min",
      });
    }
    return (
      titleHtml("Landed" + (at ? " at " + nameHtml(at.name) : "")) +
      '<div class="sdc-label">' +
      listHtml([zuluText(t.landing)].concat(place ? [place] : [])) +
      "</div>" +
      figuresHtml(figures) +
      cruiseHtml(flown)
    );
  }

  // The units fuel is shown in without a route.
  const NO_ROUTE = /** @type {ServerRoute} */ ({ fuelUnit: "L" });

  /**
   * The cruise measured in the flight f, a value for each altitude, with
   * SkyDemon's own figures there below, in the units its cruise profile
   * has, as HTML: "" without any.
   * @param {Flown} f
   */
  function cruiseHtml(f) {
    if (f.levels.length === 0) {
      return "";
    }
    const route = f.route || NO_ROUTE;
    const perf = route.performance;
    // SkyDemon's cruise profile has its speeds as indicated or as true.
    const indicated = !!perf && !perf.trueAirspeed;
    const speed = (kt) => Math.round(kt) + (indicated ? " KIAS" : " kt TAS");
    const burn = (gph) =>
      burnText(fuelIn(gph, route.fuelUnit, f.lbsPerGallon), route);
    return (
      '<div class="sdc-head">Cruise measured</div>' +
      figuresHtml(
        f.levels.map((l) => {
          const cruise = cruiseAt(perf, l.altFt);
          const said = [];
          if (cruise && cruise.kt > 0) {
            said.push(speed(cruise.kt));
          }
          if (cruise && cruise.burn > 0) {
            said.push(burnText(cruise.burn, route));
          }
          const notes = [];
          if (perf && said.length > 0) {
            notes.push(
              "SkyDemon's " +
                (perf.cruise || "cruise") +
                ": " +
                said.join(", "),
            );
          }
          if (
            l.flowGph > 0 &&
            Math.abs(l.gph - l.flowGph) > FLOW_OFF * l.flowGph
          ) {
            notes.push("by the tanks; the fuel flow says " + burn(l.flowGph));
          }
          return {
            label:
              "At " + thousands(l.altFt) + " ft, over " + l.minutes + " min",
            value: speed(indicated ? l.kias : l.kt) + ", " + burn(l.gph),
            note: listHtml(notes.map(escapeHtml)),
          };
        }),
      ) +
      '<div class="sdc-hint">For the weight, power and temperature flown. To' +
      " plan with it, type it into the cruise profile of your SkyDemon" +
      " aircraft.</div>"
    );
  }

  // The pages, by their name as Sender.phaseNow has it, with the text of
  // each one's tab.
  const PAGES = [
    ["plan", "Plan"],
    ["cockpit", "Cockpit"],
    ["flight", "Flight"],
  ];

  // The lines a part shows while it has nothing else to say.
  const IMPORT_HINT = "Uses the SimBrief user set in the tray's Settings";
  const SAVE_HINT = "Or save a route in SkyDemon: the newest one is used";
  const FILE_HINT = "Both open in the PC's browser";
  const FILE_ROUTES_HINT = "Both open the route picked in the PC's browser";
  const USE_HINT = "Use this route hands the route picked to the avionics";
  // The cockpit set-up's switches, and what each does.
  const SETUP_SWITCH = "Cockpit set-up";
  const SETUP_HINT =
    "At the route's start; without a route, the airport's QNH and radios";
  const LOADS_SWITCH = "With fuel and payload";
  const LOADS_HINT = "Off: you load them yourself";
  const CREATE_HINT = "Makes a SkyDemon aircraft of this one, on the PC";

  /**
   * The width of el, in px, as laid out: its box's, else its content's
   * and padding's, 0 for none, e.g. not shown, or where the engine says
   * neither.
   * @param {any} el
   */
  function boxWidth(el) {
    if (!el) {
      return 0;
    }
    const rect =
      typeof el.getBoundingClientRect === "function"
        ? Number(el.getBoundingClientRect().width)
        : 0;
    return rect > 0 ? rect : Number(el.clientWidth) || 0;
  }

  /** The page's text size, in px, for its width px: see FONT_PX. */
  function fontFor(px) {
    return Math.min(
      FONT_MAX_PX,
      Math.max(FONT_PX, Math.round(px / PX_PER_FONT_PX)),
    );
  }

  /**
   * The app's page: the tabs of its three pages, Plan, Cockpit and
   * Flight, of which it shows one, the status line on all of them, and
   * each page's cards. It opens the page that fits the flight's phase,
   * see Sender.phaseNow, until the pilot picks one. Lines with a triangle
   * at their end show more below them when tapped, each until the flight
   * ends.
   * @extends {DisplayComponent<{ sender: Sender }>}
   */
  class SkyDemonConnectView extends sdk.DisplayComponent {
    /** @param {ComponentProps & { sender: Sender }} props */
    constructor(props) {
      super(props);
      /** @type {Record<string, NodeReference<HTMLElement>>} */
      this.refs = {};
      for (const name of [
        "root",
        "main",
        "statusBar",
        "end",
        // Plan
        "planCard",
        "planHead",
        "fileRoutes",
        "useButtons",
        "use",
        "useLine",
        "sendRow",
        "sendHere",
        "buttons",
        "file",
        "plan",
        "fileLine",
        "planCredits",
        "fuelCard",
        "taxiLine",
        "fuelHead",
        "loadedLine",
        "loadButtons",
        "load",
        "loadStatus",
        "mass",
        "importCard",
        "import",
        "importLine",
        "askButtons",
        "replace",
        "keep",
        // Cockpit
        "stepsCard",
        "routeCard",
        "routeHead",
        "routeLine",
        "sendButtons",
        "send",
        "setupCard",
        "setupHead",
        "setupBad",
        "setupValues",
        "setupNot",
        "setUpButtons",
        "setUp",
        "needCard",
        "needLine",
        "needButtons",
        "loadHere",
        "needStatus",
        "switchCard",
        "setupSwitch",
        "loadsSwitch",
        "switchLine",
        "createCard",
        "create",
        "createLine",
        "created",
        "versionLine",
        // Flight
        "landedCard",
        "nextCard",
        "live",
        "logBox",
        "log",
        "fisCard",
        "metarCard",
        "times",
      ]) {
        this.refs[name] = sdk.FSComponent.createRef();
      }
      for (const [name] of PAGES) {
        this.refs[name + "Tab"] = sdk.FSComponent.createRef();
        this.refs[name + "Page"] = sdk.FSComponent.createRef();
      }
      // The parts that show more when their line is tapped, see fold:
      // open, whether each does, of the flight openFor, see PageState,
      // each closed as a flight starts or ends; can, whether each has
      // more to show. openPoint is the point of the pilot log whose
      // details a tap opened, null for none, see routeHtml.
      /** @type {Record<string, boolean>} */
      this.open = { about: false, fuel: false, setup: false };
      /** @type {Record<string, boolean>} */
      this.can = {};
      for (const name of Object.keys(this.open)) {
        for (const part of ["Fold", "Line", "Chevron", "More"]) {
          this.refs[name + part] = sdk.FSComponent.createRef();
        }
      }
      this.openFor = 0;
      /** @type {number | null} */
      this.openPoint = null;
      // shownPage is the page shown, "" until first arranged, phase the
      // flight's, whose page shows unless the pilot picked one, picked, in
      // this phase, "" for none; pressedAt when a tap began, 0 while none
      // is, and arrangeTimer arranges them once it is done, null without:
      // see arrange. logHeld: the pilot log changed during a tap, which
      // waits for its end, see showDetails.
      this.shownPage = "";
      this.phase = "plan";
      this.picked = "";
      this.logHeld = false;
      // nextAirport is what the app's set-up of an airport alone waited
      // with last, see setupNext.
      /** @type {SetupFor | null} */
      this.nextAirport = null;
      // wide: whether the app's area is WIDE_PX wide or more, as last
      // measured at measuredAt, see onUpdate, and shownWide whether the
      // parts are in two columns: see arrange. font is the text's size
      // set, in px, see fontFor; panelWidth the EFB's panel's, 0
      // without, see areaWidth, and onResize the window's resize
      // listener.
      this.wide = false;
      this.shownWide = false;
      this.measuredAt = -Infinity;
      this.font = FONT_PX;
      this.panelWidth = 0;
      /** @type {(() => void) | null} */
      this.onResize = null;
      // widthFailed: a width couldn't be read, logged once.
      this.widthFailed = false;
      this.pressedAt = 0;
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.arrangeTimer = null;
      // written: the HTML each part was last given, by its ref, see html.
      /** @type {Record<string, string>} */
      this.written = {};
      this.subs = [];
      // detailsShown is what the pilot log was last made of, with the live
      // log if loggedShown.
      /** @type {unknown[]} */
      this.detailsShown = [];
      this.loggedShown = false;
      // landing is the landing the page tells, in the sim's UTC, null for
      // none, and landedAt where, see landed.
      /** @type {number | null} */
      this.landing = null;
      /** @type {LandedAt | null} */
      this.landedAt = null;
      // hidden: the EFB paused or closed the app, until it resumes or
      // opens it: the pilot log and the live values, made anew each second
      // in flight, wait for that meanwhile. See showLive. Not before the
      // first pause or close, though the EFB makes the page as it starts,
      // see BootMode: should it never open it, it would stay hidden.
      this.hidden = false;
    }

    /**
     * A div of the class cls, with the ref of that name, each if given,
     * and children.
     * @returns {VNode | null}
     */
    div(ref, cls, ...children) {
      /** @type {Record<string, any>} */
      const props = {};
      if (ref) {
        props.ref = this.refs[ref];
      }
      if (cls) {
        props.class = cls;
      }
      return sdk.FSComponent.buildComponent("div", props, ...children);
    }

    render() {
      const div = this.div.bind(this);
      return sdk.FSComponent.buildComponent(
        "div",
        { ref: this.refs.root, class: "skydemon-connect" },
        sdk.FSComponent.buildComponent("style", null, STYLE),
        div(
          "main",
          "sdc-main",
          div(
            "",
            "sdc-nav",
            ...PAGES.map(([name, text]) => div(name + "Tab", "sdc-tab", text)),
          ),
          div("statusBar", "sdc-status"),
          this.planPage(),
          this.cockpitPage(),
          this.flightPage(),
        ),
        div("end", "sdc-end"),
      );
    }

    /**
     * A page's columns, the left one's parts and the right one's: one
     * above the other, or, wide, beside each other, see arrange.
     * @param {(VNode | null)[]} left
     * @param {(VNode | null)[]} right
     */
    columns(left, right) {
      return this.div(
        "",
        "sdc-cols",
        this.div("", "sdc-col", ...left),
        this.div("", "sdc-col", ...right),
      );
    }

    /**
     * A part's line to tap, see fold, and what it shows below it, more,
     * else what it is given as HTML.
     * @param {string} name
     * @returns {(VNode | null)[]}
     */
    folded(name) {
      const div = this.div.bind(this);
      return [
        div(
          name + "Fold",
          "sdc-fold",
          div(name + "Line", "sdc-grow"),
          div(name + "Chevron", "sdc-chevron"),
        ),
        div(name + "More", "sdc-list"),
      ];
    }

    /**
     * A card's head, with parts, and beside it, or below where that is
     * too narrow, the button of ref name, of text, in the box of ref box.
     * @param {(VNode | null)[]} parts
     * @param {string} box
     * @param {string} name
     * @param {string} text
     */
    split(parts, box, name, text) {
      const div = this.div.bind(this);
      return div(
        "",
        "sdc-split",
        div("", "sdc-grow", ...parts),
        div(box, "sdc-aside", div(name, "sdc-button", text)),
      );
    }

    /** The Plan page: the route, its fuel and payload, and other plans. */
    planPage() {
      const div = this.div.bind(this);
      return div(
        "planPage",
        "",
        this.columns(
          [
            div(
              "planCard",
              "sdc-card",
              div("planHead", "sdc-list"),
              ...this.folded("about"),
              div(
                "sendRow",
                "sdc-buttons",
                div("sendHere", "sdc-button sdc-needed", "Send to avionics"),
              ),
              div("fileRoutes", "sdc-buttons"),
              div(
                "useButtons",
                "sdc-buttons",
                div("use", "sdc-button sdc-needed", "Use this route"),
              ),
              div("useLine", "sdc-hint", USE_HINT),
              div(
                "buttons",
                "sdc-buttons",
                div("file", "sdc-button", "File on VATSIM"),
                div("plan", "sdc-button", "Plan in SimBrief"),
              ),
              div("fileLine", "sdc-dim"),
              div("planCredits", ""),
            ),
          ],
          [
            div(
              "fuelCard",
              "sdc-card",
              div("", "sdc-head", "Fuel and payload"),
              div("taxiLine", "sdc-warn"),
              div("fuelHead", ""),
              ...this.folded("fuel"),
              div("loadedLine", ""),
              div(
                "loadButtons",
                "sdc-buttons",
                div("load", "sdc-button", "Load fuel and payload"),
              ),
              div("loadStatus", ""),
              div("mass", ""),
            ),
            div(
              "importCard",
              "sdc-card",
              div("", "sdc-head", "Another plan"),
              div(
                "",
                "sdc-buttons",
                div("import", "sdc-button", "Import latest SimBrief plan"),
              ),
              div("importLine", "sdc-dim"),
              div(
                "askButtons",
                "sdc-buttons",
                div("replace", "sdc-button", "Replace with SimBrief's plan"),
                div("keep", "sdc-button", "Keep mine"),
              ),
              div("", "sdc-hint", SAVE_HINT),
            ),
          ],
        ),
      );
    }

    /**
     * The Cockpit page: the steps to a set cockpit while it waits for
     * them, what happened to the route and what the set-up set, the
     * switches, and Create SkyDemon aircraft.
     */
    cockpitPage() {
      const div = this.div.bind(this);
      return div(
        "cockpitPage",
        "",
        div("stepsCard", "sdc-card sdc-steps-card"),
        this.columns(
          [
            // Above all else, as the status line sends the pilot to it.
            div(
              "needCard",
              "sdc-card",
              div("", "sdc-head", "Fuel and payload"),
              div("needLine", ""),
              div(
                "needButtons",
                "sdc-buttons",
                div(
                  "loadHere",
                  "sdc-button sdc-needed",
                  "Load fuel and payload",
                ),
              ),
              div("needStatus", ""),
            ),
            div(
              "routeCard",
              "sdc-card",
              this.split(
                [div("routeHead", "sdc-head"), div("routeLine", "")],
                "sendButtons",
                "send",
                "Send to avionics",
              ),
            ),
            div(
              "setupCard",
              "sdc-card",
              this.split(
                [div("", "sdc-head", "Cockpit"), div("setupHead", "")],
                "setUpButtons",
                "setUp",
                SET_UP_NOW,
              ),
              div("setupBad", "sdc-list"),
              div("setupValues", ""),
              div("setupNot", "sdc-hint"),
              ...this.folded("setup"),
            ),
          ],
          [
            div(
              "switchCard",
              "sdc-card",
              div("setupSwitch", "sdc-switch"),
              div("loadsSwitch", "sdc-switch"),
              div("switchLine", "sdc-warn"),
            ),
            div(
              "createCard",
              "sdc-card",
              this.split(
                [
                  div("", "sdc-head", "Create SkyDemon aircraft"),
                  div("", "sdc-hint", CREATE_HINT),
                ],
                "",
                "create",
                "Create",
              ),
              div("createLine", "sdc-dim"),
              div("created", "sdc-list"),
            ),
            div("versionLine", "sdc-hint sdc-plain"),
          ],
        ),
      );
    }

    /**
     * The Flight page: the landing, the next point and what the aircraft
     * does now, then the pilot log, the nearest METAR and the block times.
     */
    flightPage() {
      const div = this.div.bind(this);
      return div(
        "flightPage",
        "",
        this.columns(
          [
            div("landedCard", "sdc-card"),
            div("nextCard", "sdc-card"),
            div("live", "sdc-plain"),
            div("fisCard", "sdc-card"),
          ],
          [
            div("logBox", "", div("log", "")),
            div("metarCard", "sdc-card"),
            div("times", "sdc-plain"),
          ],
        ),
      );
    }

    onAfterRender(node) {
      super.onAfterRender(node);

      const sender = this.props.sender;
      const r = this.refs;
      /** @type {(ref: string, then: () => void) => void} */
      const tap = (ref, then) => {
        r[ref].instance.addEventListener("click", then);
      };
      for (const [name] of PAGES) {
        tap(name + "Tab", () => this.pick(name));
      }
      tap("statusBar", () => this.pick("cockpit"));
      tap("send", () => sender.sendNewest());
      tap("sendHere", () => sender.sendNewest());
      tap("setUp", () => sender.setUpNow());
      tap("load", () => sender.loadNewest());
      tap("loadHere", () => sender.loadNewest());
      tap("file", () => sender.fileOnVatsim());
      tap("plan", () => sender.planInSimBrief());
      r.fileRoutes.instance.addEventListener("click", (e) => {
        const number = tappedNumber(e && e.target, ROUTE_ATTR, 1);
        if (number !== null) {
          sender.pickFileRoute(number);
        }
      });
      tap("use", () => sender.useFileRoute());
      tap("create", () => sender.createAircraft());
      tap("import", () => sender.importSimBrief());
      tap("replace", () => sender.answerSimBrief(true));
      tap("keep", () => sender.answerSimBrief(false));
      tap("setupSwitch", () => sender.toggleSetup());
      tap("loadsSwitch", () => sender.toggleLoads());
      r.log.instance.addEventListener("click", (e) => {
        const point = tappedNumber(e && e.target, POINT_ATTR, 0);
        if (point !== null) {
          this.openPoint = this.openPoint === point ? null : point;
          this.showDetails(sender.live.get());
        }
      });
      for (const name of Object.keys(this.open)) {
        tap(name + "Fold", () => this.toggle(name));
      }
      // A tap holds back another page and the pilot log's changes, see
      // arrange and showDetails.
      const root = r.root.instance;
      root.addEventListener("mousedown", () => {
        this.pressedAt = Date.now();
      });
      root.addEventListener("mouseup", () => this.released());
      // Also should the EFB tell a tap's click alone: that of a part of
      // the page comes here after it. Of a frequency, wherever on the
      // page, it tunes that, see freqsHtml.
      root.addEventListener("click", (e) => {
        const of = tappedFrequency(e && e.target);
        if (of) {
          sender.tuner.tune(of);
        }
        if (this.pressedAt > 0) {
          this.released();
        }
      });

      const status = () => this.showStatus();
      const route = () => this.showRoute();
      const setup = () => this.showSetup();
      const fuel = () => this.showFuel();
      const plan = () => this.showPlan();
      const tool = () => this.showTools();
      const times = () => this.showTimes();
      const all = (subjects, show) =>
        this.subs.push(...subjects.map((s) => s.sub(show)));
      all([sender.page], () => this.showPage());
      all(
        [
          sender.status,
          sender.sent,
          sender.taxiStatus,
          sender.canSend,
          sender.setupStatus,
          sender.setupState,
          sender.steps,
        ],
        status,
      );
      all(
        [
          sender.setupStatus,
          sender.setupLines,
          sender.setupState,
          sender.canSetUp,
          sender.steps,
        ],
        setup,
      );
      all([sender.details, sender.noRoute], route);
      all(
        [
          sender.taxiStatus,
          sender.canLoad,
          sender.loadStatus,
          sender.mass,
          sender.aircraft,
          sender.setupLines,
          sender.steps,
        ],
        fuel,
      );
      all([sender.live, sender.tuned], () => this.showLive());
      all([sender.times, sender.flown], times);
      all(
        [
          sender.canFile,
          sender.fileStatus,
          sender.fileRoutes,
          sender.filePicked,
          sender.canUse,
          sender.importStatus,
          sender.importQuestion,
          sender.sent,
          sender.details,
          sender.noRoute,
        ],
        plan,
      );
      all(
        [
          sender.setupSwitch.on,
          sender.setupSwitch.status,
          sender.loadsSwitch.on,
          sender.loadsSwitch.status,
          sender.createStatus,
          sender.created,
          sender.connectVersion,
        ],
        tool,
      );
      // Measured again as the EFB's panel or window says it was resized,
      // where they do: not waiting for the next onUpdate.
      const w = typeof window !== "undefined" ? window : null;
      const panel = w && w.PanelSize;
      if (panel && panel.width && typeof panel.width.sub === "function") {
        this.panelWidth = Number(panel.width.get()) || 0;
        this.subs.push(
          panel.width.sub((px) => {
            this.panelWidth = Number(px) || 0;
            this.remeasure();
          }),
        );
      }
      if (w && typeof w.addEventListener === "function") {
        this.onResize = () => this.remeasure();
        w.addEventListener("resize", this.onResize);
      }
      // Shown from the start, not waiting for the EFB to open it.
      tool();
      route();
      times();
      this.showLive();
      plan();
      this.showPage();
    }

    /**
     * Sets the HTML of the part of ref name to html, its text kept
     * together, see keepTogether, where it changed.
     */
    html(name, html) {
      if (this.written[name] !== html) {
        this.written[name] = html;
        this.refs[name].instance.innerHTML = keepTogether(html);
      }
    }

    /** Shows the part of ref name, if yes, else leaves no room for it. */
    shown(name, yes) {
      this.refs[name].instance.style.display = yes ? "" : "none";
    }

    /** The part of ref name with html, see html, left out where "". */
    part(name, html) {
      this.html(name, html);
      this.shown(name, html !== "");
    }

    /**
     * Shows what the page shows by the flight, see PageState: the page
     * of its phase, unless the pilot picked one in it, see arrange, its
     * folds closed as a flight starts or ends, and the buttons it needs.
     */
    showPage() {
      const page = this.props.sender.page.get();
      if (page.flight !== this.openFor) {
        this.openFor = page.flight;
        this.openPoint = null;
        this.picked = "";
        for (const name of Object.keys(this.open)) {
          this.open[name] = false;
          this.fold(
            name,
            this.written[name + "Line"] || "",
            this.written[name + "More"] || "",
          );
        }
        this.showLive();
      }
      if (page.phase !== this.phase) {
        this.phase = page.phase;
        this.picked = "";
      }
      this.arrange();
      this.showStatus();
      this.showSetup();
      this.showFuel();
    }

    /** Shows the page of that name, tapped, until the next phase. */
    pick(name) {
      this.picked = name;
      this.arrange();
    }

    /**
     * Shows the page picked, else the phase's, from its top, in one
     * column, or, wide, in two, once a tap is done, not during one, so
     * that nothing moves under a finger: once it ends, or PRESS_MS after
     * it began at most, should the EFB not tell its end.
     */
    arrange() {
      const page = this.picked || this.phase;
      const wide = this.wide;
      if (page === this.shownPage && wide === this.shownWide) {
        return;
      }
      if (this.pressing()) {
        return;
      }
      if (page !== this.shownPage) {
        this.shownPage = page;
        for (const [name] of PAGES) {
          this.shown(name + "Page", name === page);
          this.refs[name + "Tab"].instance.classList.toggle(
            "sdc-on",
            name === page,
          );
        }
        this.refs.root.instance.scrollTop = 0;
        this.showStatus();
      }
      this.shownWide = wide;
      this.refs.main.instance.classList.toggle("sdc-wide", wide);
    }

    /**
     * Whether a tap has begun that may not be done, see arrange: then
     * released is called once it is, or PRESS_MS after it began.
     */
    pressing() {
      const since = Date.now() - this.pressedAt;
      if (!(this.pressedAt > 0 && since < PRESS_MS)) {
        return false;
      }
      if (this.arrangeTimer === null) {
        this.arrangeTimer = setTimeout(() => {
          this.arrangeTimer = null;
          this.released();
        }, PRESS_MS - since);
      }
      return true;
    }

    /** A tap is done: shows what waited for its end. */
    released() {
      this.pressedAt = 0;
      if (this.arrangeTimer !== null) {
        clearTimeout(this.arrangeTimer);
        this.arrangeTimer = null;
      }
      this.arrange();
      // The log after the tap's click, which comes next and is of a row
      // as it is.
      if (this.logHeld) {
        this.logHeld = false;
        this.arrangeTimer = setTimeout(() => {
          this.arrangeTimer = null;
          this.showLive();
        }, 0);
      }
    }

    /**
     * The width of the app's page, in px: the first of its area's, the
     * box's the EFB puts it in, the EFB's panel's, as the EFB API's
     * PanelSize tells it, and its window's that has one, as Coherent GT
     * may lay out a box without telling its size; 0 for none, e.g. as
     * the EFB makes the page, before it shows it.
     */
    areaWidth() {
      const root = this.refs.root.instance;
      const w = typeof window !== "undefined" ? window : null;
      const doc = typeof document !== "undefined" ? document : null;
      /** @type {[string, () => unknown][]} */
      const widths = [
        ["area", () => boxWidth(root)],
        ["container", () => boxWidth(root && root.parentElement)],
        ["panel", () => this.panelWidth],
        [
          "window",
          () =>
            (doc && doc.documentElement && doc.documentElement.clientWidth) ||
            (w && w.innerWidth),
        ],
      ];
      for (const [by, width] of widths) {
        let px = 0;
        try {
          px = Math.round(Number(width()));
        } catch (e) {
          // Logged once: measured again each MEASURE_MS.
          if (!this.widthFailed) {
            this.widthFailed = true;
            console.error(
              "[SkyDemonConnect] width by " + by + ": " + errorText(e),
            );
          }
        }
        if (px > 0 && Number.isFinite(px)) {
          return px;
        }
      }
      return 0;
    }

    /**
     * Measures the app's page, see areaWidth, sizes its text for it, see
     * fontFor, and puts the pages' parts in two columns from WIDE_PX on,
     * else in one, see arrange. Nothing without a width.
     */
    measure() {
      const px = this.areaWidth();
      if (!px) {
        return;
      }
      const font = fontFor(px);
      if (font !== this.font) {
        this.font = font;
        this.refs.root.instance.style.fontSize = font + "px";
      }
      this.wide = px >= WIDE_PX;
      this.arrange();
    }

    /** Measures again, see measure, while shown. */
    remeasure() {
      if (!this.hidden) {
        this.measure();
      }
    }

    /** Shows or hides what the part name shows below its line: see fold. */
    toggle(name) {
      if (this.can[name]) {
        this.open[name] = !this.open[name];
        this.fold(
          name,
          this.written[name + "Line"],
          this.written[name + "More"],
        );
      }
    }

    /**
     * Shows the part name's line, with its triangle where it has more to
     * show, and, if open, that below it: each HTML, "" for none.
     * @param {string} name
     * @param {string} line
     * @param {string} more
     */
    fold(name, line, more) {
      const can = more !== "";
      this.can[name] = can;
      const open = can && this.open[name];
      this.html(name + "Line", line);
      this.html(name + "More", more);
      this.shown(name + "Fold", line !== "");
      this.shown(name + "Chevron", can);
      this.refs[name + "Fold"].instance.classList.toggle("open", open);
      this.shown(name + "More", open);
    }

    /** Fills the button of ref name where the page needs it, see STYLE. */
    needed(name, yes) {
      this.refs[name].instance.classList.toggle("sdc-needed", yes);
    }

    /**
     * What the page says of the cockpit set-up: what it did, its summary
     * and lines, and whether the aircraft didn't take some of it, see
     * Sender.setupWarn, else what it does, see Sender.setupState, its
     * first line the summary, waiting then, with the line of the arrival
     * presets last, where that is all it did, see Sender.arrivalAlone.
     * @returns {SetupShown}
     */
    setupShown() {
      const s = this.props.sender;
      const said = s.setUpSaid();
      const state = s.setupState.get();
      const arrival = s.arrivalAlone();
      if (said !== "" || (arrival !== "" && state === "")) {
        return {
          summary: said || arrival,
          lines: said ? s.setupLines.get() : [],
          earlier: said ? s.setupEarlier : [],
          warn: s.setupWarn,
          waiting: false,
          arrival: said === "",
        };
      }
      const lines = state !== "" ? state.split("\n") : [""];
      return {
        summary: lines[0],
        lines: arrival ? withArrival(lines.slice(1), arrival) : lines.slice(1),
        earlier: [],
        warn: false,
        waiting: true,
        arrival: false,
      };
    }

    /**
     * The status line, see statusOf, on every page, and on the Cockpit
     * page what happened to the route in full, with the button that sends
     * it, filled where the page needs it, see PageState, and then on the
     * Plan page too.
     */
    showStatus() {
      const s = this.props.sender;
      const page = s.page.get();
      const status = s.status.get();
      // Not the green of a route sent for the flight before.
      const sent = s.sent.get() && (!s.route || s.counts(s.route));
      const line = statusOf({
        status,
        sent,
        failing: s.failing !== null,
        taxi: s.taxiStatus.get(),
        // Checked as it taxied out, that check tells of the loads.
        page: s.taxiChecked ? Object.assign({}, page, { load: null }) : page,
        steps: s.steps.get(),
        setup: this.setupShown(),
        of: s.setupOf(),
      });
      // A triangle where the pilot has something to do on the page a tap
      // opens.
      const more =
        this.shownPage !== "cockpit" &&
        (line.mark === "warn" || line.mark === "busy");
      this.html("statusBar", statusLineHtml(line, more));
      this.refs.statusBar.instance.classList.toggle(
        "sdc-bad",
        line.mark === "warn",
      );
      this.shown("statusBar", line.text !== "");
      // Its name where the line may not have it: of the newest route.
      const d = this.routeShown();
      this.html(
        "routeHead",
        d && s.counts(d.route) && (!s.route || s.route.id === d.route.id)
          ? "Route " + escapeHtml(d.route.name)
          : "Route",
      );
      this.part(
        "routeLine",
        status
          ? markedHtml(
              s.failing !== null
                ? "warn"
                : page.send || page.asked || page.loading
                  ? "busy"
                  : sentMark(sent, status),
              status,
            )
          : "",
      );
      const send = s.sendText();
      this.refs.send.instance.textContent = send;
      this.refs.sendHere.instance.textContent = send;
      this.shown("sendRow", page.send);
      this.shown("sendButtons", page.send || s.canSend.get());
      this.needed("send", page.send);
    }

    /**
     * The steps to a set cockpit, see stepsHtml, while the set-up waits
     * for them, and what it will set, as far as known, see comingCells,
     * what it set before below a tap, else what it set and what not, see setupCells, or why it didn't set
     * up; all it said below a tap; and Set up the cockpit now, filled
     * where the page needs it.
     */
    showSetup() {
      const s = this.props.sender;
      const steps = s.steps.get();
      this.part("stepsCard", steps ? stepsHtml(steps) : "");
      const setup = this.setupShown();
      const done = !setup.waiting;
      // Not where the fuel and payload alone are yet to load.
      const next = steps && !steps.loads ? steps : null;
      const cells = setupCells(
        done && !next ? setup.lines : [],
        s.setUpLoads,
        next ? [] : setup.earlier,
      );
      let figures = cells.figures;
      let hint = cells.not.length > 0 ? "Not set: " + cells.not.join(", ") : "";
      let line;
      if (next) {
        const w = this.setupNext(next);
        const coming = this.coming(w, next);
        figures = coming.figures;
        hint = [this.alsoComing(w, next)]
          .concat(coming.not)
          .filter(Boolean)
          .join(". ");
        line = markedHtml(
          "",
          "Will be set" +
            (done || next.again ? " again" : "") +
            (next.airport ? " for " + next.airport : ""),
        );
      } else if (done) {
        // Its time and why; the values are below, in full.
        const at = SET_AT.exec(setup.summary);
        const head = at
          ? setup.summary.slice(0, setup.summary.indexOf(": ", at.index))
          : setup.summary;
        const nothing = setup.summary.endsWith("nothing set");
        line = markedHtml(
          setup.warn ? "warn" : nothing ? "" : "ok",
          nothing || figures.length + cells.bad.length === 0
            ? setup.summary
            : head,
        );
      } else {
        line = markedHtml(
          "",
          setup.summary ||
            s.setUpBefore() ||
            (s.setupSwitch.on.get() ? "Not set yet" : "Cockpit set-up is off"),
        );
      }
      // What a tap on its button asked for, see PageState.
      const asks = s.page.get().asks;
      this.html("setupHead", asks ? markedHtml("busy", asks) : line);
      this.part(
        "setupBad",
        cells.bad
          .map((l) => '<div class="sdc-warn">' + escapeHtml(l) + "</div>")
          .join(""),
      );
      this.part(
        "setupValues",
        figuresHtml(figures, "sdc-three" + (next ? " sdc-coming" : "")),
      );
      this.part("setupNot", escapeHtml(hint));
      const all = (next && setup.summary ? [setup.summary] : []).concat(
        setup.lines,
        setup.earlier.length > 0 ? ["Set before:"] : [],
        setup.earlier,
      );
      this.fold(
        "setup",
        all.length > 0
          ? '<span class="sdc-dim">' +
              (done ? "All it set, and why" : "What it waits for") +
              "</span>"
          : "",
        setupHtml(all),
      );
      const canSetUp = s.canSetUp.get();
      const needs = !!s.page.get().setUp;
      this.shown("setUpButtons", needs || canSetUp);
      this.needed("setUp", needs);
    }

    /**
     * What the set-up that steps wait for sets up, as far as the page
     * knows: the newest route with the facilities looked up for it, or,
     * of the airport alone, what the app's own waits with; null for a
     * route plugin's, or without a route just then.
     * @param {StepsShown} steps
     * @returns {SetupFor | null}
     */
    setupNext(steps) {
      const s = this.props.sender;
      if (steps.airport) {
        const w = s.setup.waiting;
        if (w && airportOnly(w.route)) {
          this.nextAirport = w;
        }
        // Kept, as it doesn't wait any more once it runs.
        const next = this.nextAirport;
        return next && next.route.id === AIRPORT_ROUTE + steps.airport
          ? next
          : null;
      }
      const route = s.route;
      if (!route) {
        return null;
      }
      const facs =
        s.facs.id === route.id && s.facs.result ? s.facs.result.facs : [];
      // As Sender.setUp hands them to the set-up.
      return {
        route,
        departure: (route.points[0].aerodrome && facs[0]) || null,
        fixes: facs.slice(1),
      };
    }

    /**
     * What else the set-up that steps wait for will set, of next, see
     * setupNext, whose values the page doesn't know yet, and what it
     * won't, in words, "" for nothing.
     * @param {SetupFor | null} next
     * @param {StepsShown} steps
     */
    alsoComing(next, steps) {
      if (!next) {
        return steps.airport ? "The QNH and the COM radios" : "";
      }
      const s = this.props.sender;
      const r = next.route;
      const also = [];
      // One that sets again only what changed has all its values.
      const all = !steps.again;
      if (all && !next.departure && r.points[0].aerodrome) {
        also.push(
          "the COM radios for " + ((r.airports || [])[0] || "its start"),
        );
      }
      if (all && !steps.airport && !(s.facs.id === r.id && s.facs.result)) {
        also.push("the NAV radios for the route");
      }
      return [
        also.length > 0 ? "Also " + also.join(" and ") : "",
        steps.noLoads ? "Not the fuel and payload: " + steps.noLoads : "",
      ]
        .filter(Boolean)
        .join(". ");
    }

    /**
     * The values that the set-up of next sets, see setupNext and
     * comingCells, the fuel and payload where it would load them now; of
     * one that sets again what the route changed, those its state has the
     * lines of, see CockpitSetup.pending: none without next, nor where the
     * aircraft can't be read, which is logged.
     * @param {SetupFor | null} next
     * @param {StepsShown} steps
     * @returns {ReturnType<typeof comingCells>}
     */
    coming(next, steps) {
      const s = this.props.sender;
      if (steps.again) {
        const { figures } = setupCells(s.setupState.get().split("\n").slice(1));
        return { figures, not: [] };
      }
      try {
        if (next) {
          return comingCells(
            next,
            s.loadsSwitch.on.get() && !steps.noLoads,
            steps.coded,
          );
        }
      } catch (e) {
        console.error(
          "[SkyDemonConnect] what the set-up will set: " + errorText(e),
        );
      }
      return { figures: [], not: [] };
    }

    /**
     * The route as the details have it: on the Plan page, see planHtml,
     * with what else it is and is planned with, see aboutHtml, its fuel
     * and payload, see showFuel, and on the Flight page the pilot log,
     * unless hidden, see showDetails; its values in the cockpit, see
     * showSetup.
     */
    showRoute() {
      const sender = this.props.sender;
      const d = this.routeShown();
      const name = sender.noRoute.get();
      this.html(
        "planHead",
        d
          ? planHtml(d)
          : name
            ? '<div class="sdc-title">' + escapeHtml(name) + "</div>"
            : "No route yet",
      );
      this.fold(
        "about",
        d ? '<div class="sdc-dim">' + aboutHtml(d) + "</div>" : "",
        d ? profileHtml(d.route) : "",
      );
      // Of the names of its ends' places, see planHtml.
      const points = d ? d.route.points : [];
      this.part(
        "planCredits",
        creditsHtml(points.slice(0, 1).concat(points.slice(1).slice(-1))),
      );
      if (!this.hidden) {
        this.showLive();
      }
      this.showFuel();
      this.showSetup();
      this.showStatus();
    }

    /**
     * The fuel and payload, see fuelHeadHtml, where they go below a tap,
     * whether they are loaded, or why not, with Load, what loading said
     * and what the aircraft weighs since; while no route counts for the
     * flight, see Sender.countRoute, what the aircraft holds, see
     * ownLoadsHtml, without SkyDemon's plan. Where the page needs Load,
     * see PageState, it is on the Cockpit page too, which the status line
     * opens, until the flight ends, with what it said.
     */
    showFuel() {
      const s = this.props.sender;
      const d = this.routeShown();
      const taxi = s.taxiStatus.get();
      const need = s.page.get().load;
      const said = s.loadStatus.get();
      const own =
        !d && s.noRoute.get() !== "" ? ownLoadsHtml(s.aircraft.get()) : "";
      const more = d ? loadsHtml(d) : "";
      const differs = !!d && (d.plan.differences || []).length > 0;
      this.part("taxiLine", escapeHtml(taxi));
      this.part("fuelHead", d ? fuelHeadHtml(d) : own);
      this.fold(
        "fuel",
        more
          ? differs
            ? '<span class="sdc-warn">The aircraft differs from SkyDemon\'s</span>'
            : '<span class="sdc-dim">Tanks and seats</span>'
          : "",
        more,
      );
      let loaded = "";
      const missed = s.page.get().missed;
      if (need) {
        loaded = markedHtml(missed ? "warn" : "", need);
      } else if (s.page.get().later && said === "") {
        loaded = markedHtml("", s.page.get().later);
      } else if (
        need === null &&
        said === "" &&
        !!d &&
        s.setUpSaid() !== "" &&
        s.setUpHolds(s.route || d.route)
      ) {
        loaded = markedHtml("ok", "Loaded with the cockpit set-up");
      }
      this.part("loadedLine", d ? loaded : "");
      this.shown("loadButtons", need !== null || s.canLoad.get());
      this.needed("load", need !== null);
      this.part("loadStatus", escapeHtml(said));
      const mass = massHtml(s.mass.get());
      this.part("mass", mass);
      this.shown(
        "fuelCard",
        [taxi, this.written.fuelHead, more, said].some((t) => !!t),
      );
      // Needed, or with what a tap on it said: else only on the Plan page.
      // Amber where something is wrong, not where the set-up is off.
      this.part(
        "needLine",
        taxi || missed
          ? '<div class="sdc-warn">' + escapeHtml(taxi || need || "") + "</div>"
          : need
            ? markedHtml("", need)
            : "",
      );
      this.shown("needButtons", need !== null);
      this.part("needStatus", escapeHtml(said));
      this.shown("needCard", need !== null || said !== "");
    }

    /**
     * The Plan page's buttons: File on VATSIM and Plan in SimBrief only
     * when a route can open them, of a file of several with a row of its
     * routes above, to pick the one they open with, and Use this route
     * once that isn't the one handed out, to have it be, with what they
     * said, else a hint, the line also once the route went, without a row
     * left for the buttons; Import latest SimBrief plan with what it said,
     * else a hint, and the buttons that answer its question while it asks
     * one.
     */
    showPlan() {
      const s = this.props.sender;
      const hint = (text) => '<span class="sdc-hint">' + text + "</span>";
      const imported = s.importStatus.get();
      this.html(
        "importLine",
        imported ? escapeHtml(imported) : hint(escapeHtml(IMPORT_HINT)),
      );
      this.shown("askButtons", s.importQuestion.get() !== "");
      const can = s.canFile.get();
      const filed = s.fileStatus.get();
      const routes = s.fileRoutes.get();
      const canUse = s.canUse.get();
      this.html(
        "fileLine",
        filed
          ? escapeHtml(filed)
          : hint(routes.length > 0 ? FILE_ROUTES_HINT : FILE_HINT),
      );
      this.shown("fileLine", can || filed !== "");
      this.html(
        "fileRoutes",
        fileRoutesHtml(
          routes,
          s.filePicked.get(),
          this.routeShown() ? s.files.served : 0,
          s.sent.get(),
        ),
      );
      this.shown("buttons", can);
      this.shown("fileRoutes", can && routes.length > 0);
      this.shown("useButtons", can && canUse);
      this.shown("useLine", can && canUse);
    }

    /**
     * The cockpit set-up's switches, that of its fuel and payload, what
     * they and Create SkyDemon aircraft said, and SkyDemonConnect's
     * version, once an answer told it.
     */
    showTools() {
      const s = this.props.sender;
      const isOn = s.setupSwitch.on.get();
      this.html("setupSwitch", switchHtml(SETUP_SWITCH, SETUP_HINT, isOn));
      this.html(
        "loadsSwitch",
        switchHtml(LOADS_SWITCH, LOADS_HINT, s.loadsSwitch.on.get()),
      );
      this.part(
        "switchLine",
        escapeHtml(s.setupSwitch.status.get() || s.loadsSwitch.status.get()),
      );
      this.part("createLine", escapeHtml(s.createStatus.get()));
      this.part("created", createdHtml(s.created.get()));
      const version = s.connectVersion.get();
      this.part(
        "versionLine",
        version ? escapeHtml("SkyDemonConnect " + version) : "",
      );
      // What the set-up will set follows its switches.
      this.showSetup();
    }

    /**
     * Shows the pilot log of the route shown, see routeHtml, with live,
     * the live log: made anew only for other details, or while the live
     * log of its route is or was in it, as without that the log is the
     * route's alone. Not during a tap, which may be of one of its rows.
     */
    showDetails(live) {
      if (this.hidden) {
        return;
      }
      const d = this.routeShown();
      const logged = !!d && logsLive(live, d.route);
      // A flight without a route has its name alone, see
      // Sender.flightName.
      const name = this.props.sender.noRoute.get();
      const tuned = this.props.sender.tuned.get();
      const of = [d, name, this.openPoint, tuned];
      if (
        !logged &&
        !this.loggedShown &&
        this.detailsShown.length > 0 &&
        of.every((v, i) => v === this.detailsShown[i])
      ) {
        return;
      }
      if (this.pressing()) {
        this.logHeld = true;
        return;
      }
      this.detailsShown = of;
      this.loggedShown = logged;
      // Written only when it changed: the live log is new each second,
      // even where nothing in it changed.
      this.html(
        "log",
        d
          ? routeHtml(d, live, this.openPoint, tuned)
          : name
            ? '<div class="sdc-head sdc-plain">' + escapeHtml(name) + "</div>"
            : '<div class="sdc-plain">No route yet</div>',
      );
    }

    /**
     * The details of the route the pilot log shows, see Sender.details:
     * only of a route the page shows as this flight's, see Sender.shows,
     * also while SkyDemonConnect doesn't answer; without, the flight's
     * name, see Sender.flightName, names it by its airports instead.
     * @returns {RouteDetails | null}
     */
    routeShown() {
      const s = this.props.sender;
      const d = s.details.get();
      return d && s.shows(d.route) ? d : null;
    }

    /**
     * Shows the live log, in the pilot log, see showDetails, the next
     * point until the landing, see nextHtml, what the aircraft does now
     * and the nearest METAR, unless hidden: the tracker goes on
     * meanwhile. Not before the page is made.
     */
    showLive() {
      if (this.hidden || !this.refs.live.instance) {
        return;
      }
      const sender = this.props.sender;
      const d = this.routeShown();
      const live = sender.live.get();
      this.showDetails(live);
      this.showNext();
      this.part(
        "live",
        pairsHtml(liveFigures(live, d ? shownUnit(d.route) : "L")),
      );
      // Not made anew under the finger, as the log, see showDetails.
      const fis = fisHtml(live && live.fis, sender.tuned.get());
      if ((this.written.fisCard || "") !== fis && this.pressing()) {
        this.logHeld = true;
      } else {
        this.part("fisCard", fis);
      }
      // Its text as the sim gives it, see metarHtml.
      const metar = metarHtml(live && live.metar);
      if (this.written.metarCard !== metar) {
        this.written.metarCard = metar;
        this.refs.metarCard.instance.innerHTML = metar;
      }
      this.shown("metarCard", metar !== "");
    }

    /**
     * The next point, see nextHtml, until the landing is summed up in its
     * place, see landedHtml.
     */
    showNext() {
      const s = this.props.sender;
      const landed = s.times.get().landing !== null && s.flown.get();
      this.part(
        "nextCard",
        landed ? "" : nextHtml(this.routeShown(), s.live.get()),
      );
    }

    /**
     * The block times, and once the flight is summed up after its landing,
     * where the aircraft landed and that, see landedHtml.
     */
    showTimes() {
      const s = this.props.sender;
      const times = s.times.get();
      const d = this.routeShown();
      if (times.landing !== this.landing) {
        this.landing = times.landing;
        // Another route may have come in the air, see Measured: the
        // nearer destination, of one place the newer route's.
        this.landedAt =
          times.landing === null ? null : this.landed([s.measured.taken, d]);
      }
      this.part("landedCard", landedHtml(times, this.landedAt, s.flown.get()));
      this.showNext();
      this.part("times", timesHtml(times));
    }

    /**
     * The destination of the routes of all, null for none, the aircraft
     * landed nearest to, the later's of two as near, where it landed near
     * it, as its ATA has it, see Tracker.follow, null elsewhere.
     * @param {(RouteDetails | null)[]} all
     * @returns {LandedAt | null}
     */
    landed(all) {
      const at = positionKnown() ? planePosition() : null;
      /** @type {LandedAt | null} */
      let near = null;
      let within = NEAR_START_M;
      for (const d of at ? all : []) {
        const end = d && d.route.points[d.route.points.length - 1];
        const leg = d && d.legs.legs[d.legs.legs.length - 1];
        const m =
          at && end ? distanceM(at.lat, at.lon, end.lat, end.lon) : Infinity;
        if (leg && m <= within) {
          near = { name: leg.to, full: leg.toName };
          within = m;
        }
      }
      return near;
    }

    /** Shows the page again, as it is now: see hidden. */
    unhide() {
      this.hidden = false;
      this.showLive();
    }

    // The EFB calls these on an app's view. Paused or closed, the page
    // isn't shown, see hidden; opened or resumed, it shows what changed
    // meanwhile, for the size its area has now, see measure.
    onOpen() {
      this.unhide();
      this.measure();
    }
    onClose() {
      this.hidden = true;
    }
    onResume() {
      this.unhide();
      this.measure();
    }
    onPause() {
      this.hidden = true;
    }
    /**
     * The EFB's update loop, time in ms: the app's area measured again
     * at most every MEASURE_MS while shown, as the EFB's window may be
     * resized.
     * @param {number} time
     */
    onUpdate(time) {
      if (!this.hidden && !(time - this.measuredAt < MEASURE_MS)) {
        this.measuredAt = time;
        this.measure();
      }
    }
    routeGamepadInteractionEvent() {}
    handlePageKeyAction() {}

    destroy() {
      if (this.arrangeTimer !== null) {
        clearTimeout(this.arrangeTimer);
        this.arrangeTimer = null;
      }
      if (this.onResize !== null) {
        window.removeEventListener("resize", this.onResize);
        this.onResize = null;
      }
      for (const sub of this.subs) {
        sub.destroy();
      }
      super.destroy();
    }
  }

  /**
   * The app, as the EFB API's App: the EFB takes any class that has its
   * members, the API's own being bundled with each app.
   */
  class SkyDemonConnect {
    constructor() {
      this._isInstalled = false;
      this._isReady = false;
      this._favoriteIndex = -1;
      this.available = sdk.Subject.create(true);
      // WARM: the page is made when the EFB starts, shown when opened.
      this.BootMode = 1;
      // SLEEP: kept when left.
      this.SuspendMode = 0;
      this.options = {};
      /** @type {Sender | null} */
      this.sender = null;
    }

    async _install(props) {
      if (this._isInstalled) {
        throw new Error("App already installed.");
      }
      this._isInstalled = true;
      this.bus = props.bus;
      this._unitsSettingsManager = props.unitsSettingManager;
      this._efbSettingsManager = props.efbSettingsManager;
      this._notificationManager = props.notificationManager;
      this._onboardingManager = props.onboardingManager;
      this._favoriteIndex =
        props.favoriteIndex !== undefined ? props.favoriteIndex : -1;
      this.options = props.options || {};

      // What the app takes of the EFB in place of the EFB API's App,
      // said once, in the console and SkyDemonConnect's log: notifications
      // that can't be added are none, so that the page alone says what
      // they would.
      const notifications = props.notificationManager;
      const notifies =
        !!notifications && typeof notifications.addNotification === "function";
      const installed =
        typeof Coherent !== "undefined" &&
        typeof Coherent.trigger === "function";
      /** @type {Hook[]} */
      const hooks = [
        {
          name: "notifications (addNotification)",
          found: notifies,
          without: "none, the page alone says what they would",
        },
        {
          name: "notification withdrawal (deletePermanentNotification)",
          found:
            notifies &&
            typeof notifications.deletePermanentNotification === "function",
          without: "an offer's notification stays",
        },
        {
          name: "app installed (Coherent.trigger)",
          found: installed,
          without: "the EFB isn't told that the app is installed",
        },
      ];
      console.log(hooksLine("EFB", hooks));
      keepHooks(hooks);

      this.sender = new Sender(props.bus, notifies ? notifications : null);
      this.sender.start();

      this._isReady = true;
      if (installed) {
        Coherent.trigger(
          "EFB_APP_INSTALLED",
          this.name,
          this.internalName,
          EFB_API_VERSION,
          this.getVersion(),
        );
      }
      console.log("[SkyDemonConnect] EFB app installed");
    }

    get name() {
      return "SkyDemonConnect";
    }

    get icon() {
      return BASE_URL + "/icon.svg";
    }

    get internalName() {
      return "SkyDemonConnect";
    }

    get isReady() {
      return this._isReady;
    }

    get unitsSettingsManager() {
      return this._unitsSettingsManager;
    }

    get efbSettingsManager() {
      return this._efbSettingsManager;
    }

    get notificationManager() {
      return this._notificationManager;
    }

    get onboardingManager() {
      return this._onboardingManager;
    }

    get compatibleAircraftModels() {
      return undefined;
    }

    get favoriteIndex() {
      return this._favoriteIndex;
    }

    set favoriteIndex(index) {
      this._favoriteIndex = index;
    }

    getIsSearchable() {
      return this.options.isSearchable !== undefined
        ? this.options.isSearchable
        : true;
    }

    getIsFavoritable() {
      return this.options.isFavoritable !== undefined
        ? this.options.isFavoritable
        : true;
    }

    getVersion() {
      return PLUGIN_ID;
    }

    render() {
      // Made by _install, which the EFB calls first.
      /** @type {ComponentProps & { sender: Sender }} */
      const props = { sender: /** @type {Sender} */ (this.sender) };
      return sdk.FSComponent.buildComponent(SkyDemonConnectView, props);
    }
  }

  // The EFB API's App has private members, which no class of a script
  // has: the EFB takes this one by its members, see EFB_API_VERSION.
  efb.use(/** @type {any} */ (SkyDemonConnect));
})();
