/**
 * SkyDemonConnect's route plugin.
 *
 * A global plugin for Working Title's Garmin avionics in MSFS 2024: the MFD
 * of the G1000 NXi, both versions, v2 (target AS1000v2_MFD) and v1, the
 * copy of MSFS 2020's (AS1000_MFD); a GTC of the G3000 (WTG3000v2_GTC), the
 * left one that controls the MFD; and the first display of a G3X Touch
 * without an external navigator (G3XTouchv2). Every few seconds it asks
 * SkyDemonConnect on this PC for the route last saved in SkyDemon, and
 * loads it into the active flight plan: on the ground near its start
 * right away, otherwise, if saved during the flight, after asking. The G1000 is the one meant where the
 * comments say the G1000 or its MFD: the others do the same, but where an
 * avionics' part says otherwise, see avionicsOf.
 *
 * Plain JavaScript on purpose: it uses the avionics framework the avionics
 * already loaded (window.msfssdk, window.garminsdk, and the G3X Touch's
 * window.g3xtouch), so it needs no build.
 */
(function () {
  "use strict";

  const sdk = window.msfssdk;
  const garmin = window.garminsdk;
  if (!sdk || typeof sdk.registerPlugin !== "function" || !sdk.AvionicsPlugin) {
    console.error("[SkyDemonConnect] no avionics framework, plugin not loaded");
    reportStart("route-plugin", "no avionics framework, plugin not loaded");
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
  // waits for it at most: longer than SkyDemonConnect takes,
  // routeserver.FISWait, as contract_internal_test.go checks.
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
  // islands', Canada's, Europe's, and Spain's Canary Islands', Ceuta's and
  // Melilla's. The codes elsewhere aren't checked, so none is set.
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
    ["GC", 7000],
    ["GE", 7000],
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
  // The COWS DA40's standby altimeter is none of the sim's: it reads this
  // L:var, in inHg, which its own knob sets from this to this, 0.01 a
  // click, by the aircraft's code: see da40Standby. Set so, the altimeter
  // shows it, as seen in the sim, while the aircraft's L:STATE_BARO2 kept
  // the value before, and so tells nothing. Its TITLE, UNCONFIRMED, as any
  // livery's may, has this in it.
  const DA40_STANDBY = "L:KOHLSMAN SETTING HG:2";
  const DA40_MIN_INHG = 28;
  const DA40_MAX_INHG = 31.5;
  const DA40_TITLE = /da[-_ ]?40/i;
  // The COWS DA40 by its TITLE, e.g. "DA40-XLS Ribbon 2" or "DA40-NG
  // White", as measured in the aircraft, and not MSFS's own, "DA40-NG
  // Asobo", UNCONFIRMED for every livery: only there its L:vars count, as
  // they stay until MSFS restarts, and so in the next aircraft.
  const COWS_DA40_TITLE = /^(?!.*asobo).*\bda40-(ng|xls)\b/i;
  // The fuel flow its G1000 shows, in gallons an hour, and the propeller's
  // RPM its NG has instead of the sim's: above RUNNING_RPM the engine runs,
  // below STOPPED_RPM, also as the starter turns it, it doesn't.
  const COWS_FLOW = "L:DISP_FF";
  const COWS_NG_RPM = "L:PROP_RPM_SENS:1";
  const RUNNING_RPM = 400;
  const STOPPED_RPM = 200;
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
  // The MFD shows the cockpit set-up's summary, and the arrival presets',
  // in 75 characters at most, after "SkyDemonConnect: ", which fits two
  // lines of its box.
  const SETUP_SUMMARY_MAX = 75;
  // How the route plugin's cockpit set-up starts what it did once it set
  // again what the route, saved again or another from the same start,
  // changed, and the line of its arrival presets: SkyDemonConnect's log
  // tells them by these, its routeserver.SetAgainHead and ArrivalHead, as
  // contract_internal_test.go checks.
  const SET_AGAIN_HEAD = "Cockpit set again";
  const ARRIVAL_HEAD = "Arrival ";
  // Why the cockpit set-up sets up with a tap on the EFB app's button,
  // SET_UP_NOW, before the time of the tap, see tapWhy.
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
  // What it says after a landing without a next route, once the engine
  // stopped, see CockpitSetup.waitsForNext, and what has it set then: the
  // EFB app's page says the last of it as the avionics are, see
  // Sender.showSetupState.
  const SETUP_NEXT_TEXT = "Cockpit set-up waits for the next flight";
  const SETUP_NEXT_TOGGLE = "turn the avionics off and on";
  const SETUP_NEXT_HOW = "Save its route in SkyDemon, or " + SETUP_NEXT_TOGGLE;
  // How the line of the fuel and payload loaded starts, see loadedLine,
  // by which the EFB app's page tells them.
  const LOADED_LINE_START = "Fuel and payload, SkyDemon's: ";
  // How a set-up that waits for the avionics' power tells that it loads them
  // meanwhile, see CockpitSetup.loadEarly.
  const LOADS_RUN_TEXT = "Loading the fuel and payload";
  // How a set-up says that it loaded none, before why.
  const LOADS_NOT_TEXT = "Fuel and payload not loaded: ";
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
  // How a note of an error of the script's own starts, see errorNote: its
  // routeserver.ErrorNote. ERROR_NOTE_MAX is the longest one's text, in
  // characters, ERROR_NOTES_MAX what is kept of them, apart from the other
  // notes, see SETUP_NOTES_MAX, and ERRORS_TOLD how many go at most until
  // MSFS loads the script anew.
  const ERROR_NOTE = "error: ";
  const ERROR_NOTE_MAX = 200;
  const ERROR_NOTES_MAX = 500;
  const ERRORS_TOLD = 20;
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
  // A lookup for the page or the avionics' plan that the sim didn't answer is
  // asked again, LOOKUP_TRIES times in all, LOOKUP_AGAIN_MS apart: see
  // LookupTries.
  const LOOKUP_TRIES = 3;
  const LOOKUP_AGAIN_MS = 30000;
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
  // A takeoff this short, in seconds, that never got TAKEOFF_AGL_FT up was
  // none, see Blocks.takeBack; a longer flight that low is one.
  const HOP_S = 60;
  const SECONDS_PER_DAY = 86400;
  // The sim's UTC that went on by this much more or less than the sim's
  // time, in seconds, since the look before, was set: see
  // Blocks.followClock.
  const CLOCK_SET_S = 5;
  // ---- end shared: constants ----

  const ROUTE_URL =
    "http://127.0.0.1:49080/route?plugin=" + queryValue(PLUGIN_ID);
  // The first request comes this long after the flight has started. The EFB
  // app waits longer for it, to tell that a G1000 loads the routes.
  const AFTER_START_MS = 8000;
  // How often the route plugin looks at the aircraft for its block times,
  // see watchBlocks: as often as the EFB app's pilot log does, its
  // TICK_MS, which a test checks.
  const BLOCKS_MS = 1000;
  // The G1000 loads the EFB's route by itself, which would replace ours: v2
  // does 2 s after the flight has started and the sim's route manager is
  // there, whichever comes last, and holds the flight plan from then until
  // it is done. Ours waits this long after both, and no longer than
  // MANAGER_MS for the manager, without which v2 loads none.
  const OWN_LOAD_MS = 5000;
  const MANAGER_MS = 30000;
  // A route loaded while the flight plan is being changed is refused: a
  // load waits this long at most for it, looking every IDLE_POLL_MS.
  const IDLE_MS = 30000;
  const IDLE_POLL_MS = 250;
  // A load the G1000 doesn't finish in this fails, as the MFD says: the
  // route loader's steps and v1's have no limit of their own. The route
  // loader is cancelled then, where it can be: see cancelLoad.
  const LOAD_MS = 60000;
  // The next load waits for the G1000 to be done with the one before,
  // which may go on after LOAD_MS, this long at most: should it never be,
  // the loads don't stop for good.
  const LOADER_MS = 180000;
  // The topic of the avionics' event bus that tells whether their
  // autopilot's altitude select is initialised, see altSelectInitialized.
  const ALT_SELECT_INITIALIZED = "alt_select_is_initialized";
  // What the MFD says once SkyDemonConnect answers again after it was
  // down, see DOWN_POLLS.
  const BACK_TEXT = "SkyDemonConnect is back: SkyDemon routes load again";
  // How long the flight's start is waited for at most: should the game
  // state not say by then, e.g. in an older sim, the routes are asked for
  // anyway, and the flight starts anew when it does say: see watchFlights.
  const START_MS = 120000;
  // How long the MFD shows a text, and holds it at least before the next
  // text, see message.
  const MESSAGE_MS = 12000;
  const MESSAGE_HOLD_MS = 6000;
  const MAX_WAITING_MESSAGES = 3;
  // What the MFD said of the route goes to SkyDemonConnect, see
  // SkyDemonConnectRoutePlugin.tells, in at most this many characters:
  // routeserver's MaxRouteText takes them, as contract_internal_test.go
  // checks.
  const ROUTE_TEXT_MAX = 200;
  // The key of the G1000's message dialog in its view service, both
  // versions'. Should it have no onClose (both have one), it is taken as
  // closed after DIALOG_MS.
  const G1000_DIALOG = "MessageDialog";
  const DIALOG_MS = 120000;
  // A route asked about is named by its airports, if their lookups answer
  // within this, as they may wait behind a load's for a minute or more,
  // and the polls wait for it: SkyDemonConnect takes the G1000 as gone
  // routeserver.G1000Fresh after its last request, and the EFB app would
  // offer to send the route.
  const NAME_MS = 5000;
  // The destination is reached at circuit altitude: this much above its
  // elevation, rounded up to ROUND_FT.
  const CIRCUIT_FT = 1000;
  const ROUND_FT = 100;
  // The G1000 marks an altitude invalid that needs a descent steeper than
  // 6 degrees from the one before. Less here, as its distances differ a
  // little from the route's.
  const MAX_DESCENT_DEG = 5;
  // The framework's values, should an older one not export its enums.
  const PHASE =
    sdk.VerticalFlightPhase ||
    /** @type {typeof sdk.VerticalFlightPhase} */ ({
      Climb: "Climb",
      Descent: "Descent",
    });
  const AT = sdk.AltitudeRestrictionType ? sdk.AltitudeRestrictionType.At : 1;
  /** @type {Partial<typeof sdk.LegType>} */
  const LEG = sdk.LegType || {};
  // LegDefinitionFlags.DirectTo: the legs of a Direct-To to a leg of the
  // flight plan.
  const DIRECT_TO = sdk.LegDefinitionFlags
    ? sdk.LegDefinitionFlags.DirectTo
    : 1;
  // The G3X Touch's own part of the framework, with its route loader.
  const g3x = window.g3xtouch;
  // The G3000's Weight and Fuel user settings, of its common part, which
  // its GTC and MFD load before their plugins: their manager, by the
  // event bus, syncs them to the other instruments, the MFD's too. null
  // without, e.g. in another avionics.
  const g3000WeightFuel =
    (window.wtg3000common && window.wtg3000common.WeightFuelUserSettings) ||
    null;
  // The G3000's pounds per gallon of fuel, UnitType.GALLON_FUEL's, by
  // which it converts the fuel on board and its totalizer's fuel.
  const G3000_LBS_PER_GALLON = 6.7;
  // The key of the message dialog of the G3000's GTC, GtcViewKeys's, and of
  // the G3X Touch, UiViewKeys's, and the G3X Touch's layer of popups,
  // UiViewStackLayer.Overlay.
  const DIALOG_KEY = "MessageDialog1";
  // The topic of the power of the G3000 and the G3X Touch on their event
  // bus, off once all their units are: { previous, current }, undefined
  // while none told its state yet.
  const AVIONICS_POWER = "avionics_global_power";
  // How often in a row their dialog may fail to open with an error that
  // doesn't say it is already open, each taken as a question of their
  // own, asked again with the next answer, before that error fails the
  // question: see dialogAsker.
  const DIALOG_TRIES = 5;
  // A question that fails to show is asked again at once, then this often,
  // see notOffered.
  const ASK_RETRY_MS = 60000;
  const OVERLAY_LAYER = (
    (g3x && g3x.UiViewStackLayer) ||
    /** @type {typeof g3x.UiViewStackLayer} */ ({
      Main: "Main",
      Overlay: "Overlay",
    })
  ).Overlay;
  // The flight plan the routes go to, Fms.PRIMARY_PLAN_INDEX.
  const PRIMARY_PLAN = 0;
  // A batch of changes another instrument opened is taken as closed after
  // this, should its close be missed: as long as one of the plugin's own
  // loads may take, LOAD_MS.
  const SYNCED_BATCH_MS = 60000;

  /**
   * Asks with the message dialog of the G3000's GTC or the G3X Touch, which
   * open opens in the view stack shown, as a view entry whose ref takes a
   * request, see GtcMessageDialog and UiMessageDialog: a function of the
   * question's text and of what it asks about, for, e.g. a route as
   * saved, which returns whether LOAD was chosen, false for KEEP, and
   * null for a question closed or replaced. stack names the view stack
   * shown, e.g. the GTC's of its control mode: a question while one of
   * ours is still open there asks in its dialog, as the avionics throw on
   * a popup opened twice in a stack, and a request ends the one before,
   * as replaced. One still open in another stack, e.g. of the GTC's MFD
   * mode after the pilot changed to its PFD mode, keeps the question
   * before, which no longer loads anything: see askIn. Its close closes
   * those still open, as their flight is left or a route loads by itself,
   * see closeDialog, by close, of an entry,
   * which returns whether it closed it: the avionics close theirs only
   * at a power-on, not with the flight. It returns how many it closed.
   * Where the avionics' own question holds the dialog in the stack, e.g.
   * the GTC's of a VNAV constraint, open throws that it is already open:
   * it then throws an error marked busy, which asks once that dialog is
   * closed, see askOrDefer. Any other error of open may be the same,
   * worded otherwise after an update of the avionics: it is taken as
   * busy too, with its text as why, but only DIALOG_TRIES times in a row
   * for the same for, without an open that worked or a close between,
   * and thrown as it is after that. Without open, the avionics have no
   * dialog the plugin knows: each question throws at once, marked
   * noDialog.
   * @param {(() => any) | null} open
   * @param {() => unknown} [stack]
   * @param {(entry: any) => boolean} [close]
   */
  function dialogAsker(open, stack = () => "", close = () => false) {
    // Our dialogs open, by their stack: { entry, seq }, seq that of the
    // question last asked in it.
    const shown = new Map();
    let asked = 0;
    // How often in a row open failed otherwise than as already open,
    // for failedFor.
    let failed = 0;
    let failedFor = "";
    /**
     * @param {string} text
     * @param {string} [what]
     */
    const ask = (text, what = "") => {
      if (!open) {
        throw Object.assign(new Error("no dialog to ask in"), {
          noDialog: true,
        });
      }
      const seq = ++asked;
      const key = String(stack());
      let held = shown.get(key);
      if (!held) {
        if (what !== failedFor) {
          failed = 0;
          failedFor = what;
        }
        let entry;
        try {
          entry = open();
        } catch (e) {
          const why = errorText(e);
          const known = why.includes("already open");
          if (!known && ++failed > DIALOG_TRIES) {
            throw e;
          }
          throw Object.assign(
            new Error("the dialog asks a question of its own"),
            { busy: true, why: known ? "" : why },
          );
        }
        failed = 0;
        held = { entry, seq };
        shown.set(key, held);
      }
      held.seq = seq;
      const done = () => {
        if (shown.get(key) === held && held.seq === seq) {
          shown.delete(key);
        }
      };
      let answer;
      try {
        answer = held.entry.ref.request({
          message: text,
          showRejectButton: true,
          acceptButtonLabel: "LOAD",
          rejectButtonLabel: "KEEP",
        });
      } catch (e) {
        done();
        throw e;
      }
      return Promise.resolve(answer).then(
        (result) => {
          done();
          return result && result.wasCancelled
            ? null
            : !!result && result.payload === true;
        },
        (e) => {
          done();
          throw e;
        },
      );
    };
    // Closing one ends its question as closed, KEEP, see done: it is
    // dropped here too, so that the next opens one anew.
    return Object.assign(ask, {
      close: () => {
        failed = 0;
        let n = 0;
        for (const [key, held] of [...shown]) {
          if (close(held.entry)) {
            shown.delete(key);
            n++;
          }
        }
        return n;
      },
    });
  }

  /**
   * The view stack a G3000 GTC shows, gtc's GtcService, which opens its
   * popups there: one for each of its control modes, the MFD's for each
   * display pane. The GTC keys them by the pane it wants to control,
   * its private desiredDisplayPane, see getCurrentMainViewStackKey, which
   * selectedDisplayPane is too, but while no pane is selected, -1. A
   * part the GTC doesn't have, e.g. after an update, counts as "", so
   * that the stacks it would tell apart share a key: see g3000Hooks.
   * @param {G3000GtcPluginBinder["gtcService"]} gtc
   */
  function gtcStack(gtc) {
    const get = (sub) => (gettable(sub) ? sub.get() : "");
    const mode = get(gtc.activeControlMode);
    if (mode !== "MFD") {
      return mode;
    }
    const selected = get(gtc.selectedDisplayPane);
    const pane =
      selected === "" || selected === -1
        ? // Private to the GTC: by its name, which the typings allow.
          get(gtc["desiredDisplayPane"])
        : selected;
    return mode + pane;
  }

  /** Whether sub can be read, as a subscribable: it has get. */
  function gettable(sub) {
    return !!sub && typeof sub.get === "function";
  }

  /**
   * The G3000 GTC's hooks, see Avionics.hooks: those of its dialog, see
   * dialogAsker, and those of the view stack shown, see gtcStack.
   * @param {G3000GtcPluginBinder["gtcService"]} gtc
   * @returns {Hook[]}
   */
  function g3000Hooks(gtc) {
    return [
      dialogOpenHook("openPopup", typeof gtc.openPopup === "function"),
      dialogCloseHook(
        "goBack",
        gettable(gtc.activeView) && typeof gtc.goBack === "function",
      ),
      {
        name: "control mode (activeControlMode)",
        found: gettable(gtc.activeControlMode),
        without: "one dialog for all control modes",
      },
      {
        name: "pane selected (selectedDisplayPane)",
        found: gettable(gtc.selectedDisplayPane),
        without: "asks in the dialog of the pane wanted",
      },
      {
        name: "pane wanted (desiredDisplayPane)",
        // Private to the GTC: by its name, which the typings allow.
        found: gettable(gtc["desiredDisplayPane"]),
        without: "with no pane selected, one dialog for both panes",
      },
    ];
  }

  /**
   * The hook of the dialog's open, by the avionics' member call, see
   * dialogAsker: without, no question is asked, and a route it would
   * ask about fails, which the EFB app then sends with a tap.
   * @param {string} call
   * @param {boolean} found
   * @returns {Hook}
   */
  function dialogOpenHook(call, found) {
    return {
      name: "dialog open (" + call + ")",
      found,
      without: "no questions, the EFB app sends those routes with a tap",
    };
  }

  /**
   * The hook of the dialog's close, by the avionics' member call, see
   * dialogAsker and closeDialog.
   * @param {string} call
   * @param {boolean} found
   * @returns {Hook}
   */
  function dialogCloseHook(call, found) {
    return {
      name: "dialog close (" + call + ")",
      found,
      without: "a question no longer valid stays open, its LOAD does nothing",
    };
  }

  /**
   * The avionics a plugin runs in, told by its binder, which each fills
   * with parts of its own, null for a binder of none of them, e.g. one an
   * update changed: rather than load with another's FMS and loader, the
   * plugin then leaves the routes to the EFB app. Its parts:
   * - name, as the pilot's messages call it;
   * - client, the query parameter client of its requests, by which
   *   SkyDemonConnect tells the EFB app which avionics load the routes,
   *   "" for the G1000's, which send none;
   * - here, whether this instrument loads the routes: the avionics load
   *   the plugin into each of theirs of its target, but one loads them,
   *   and why, should none of them, else "";
   * - loads, whether it can: the framework has its route loader;
   * - fms(binder), the FMS of the flight plan the routes go to;
   * - scope and loader(fms), the user waypoints' scope, see userIcao, and
   *   the route loader of the EFB's routes: see loadV2;
   * - altitudes, whether the levels go to the avionics' VNAV, see
   *   setLevels;
   * - ask(text), the question in a dialog, see dialogAsker; the G1000's,
   *   null, asks its own way, see ask;
   * - elsewhere, whether the avionics load routes of their own, e.g. the
   *   EFB's, in another instrument, whose changes to the flight plan the
   *   loads wait for too: see idle;
   * - totalizer, their fuel totalizer: set(bus, gallons) sets its fuel
   *   remaining by their event bus, see g1000Totalizer, garminTotalizer
   *   and g3000Totalizer, to gallons(), the fuel on board as their own
   *   figure has it, see fuelTotal and usableFuel, which what names, and
   *   returns what it set, e.g. "fuel totalizer"; here, whether this
   *   instrument follows the fuel on board for it, see FuelWatch, also
   *   where it loads no routes, e.g. a G3X Touch with an external
   *   navigator; none, whether it starts at none; power, the topic of
   *   their power, each power-on of which sets it back to none, "" for
   *   none;
   * - power, what their power does to the flight plan and our question,
   *   see plugin-power.js: topic, that of their power, "" where they keep
   *   both, and starting(), whether they show their startup page, which
   *   closes our question as it comes, with their power off, and as the
   *   pilot leaves it;
   * - hooks, what the plugin uses of the avionics that an update of
   *   theirs may change without a word, as the typings are those of the
   *   SDK pinned, not of the sim, and one is private, whether each is found
   *   and what the plugin does without it, logged as it starts: see
   *   hooksLine.
   * @returns {Avionics | null}
   */
  function avionicsOf(binder) {
    const b = binder || {};
    const hasGarminLoader = !!(
      garmin && garmin.GarminPrimaryFlightPlanRouteLoader
    );
    if (b.gtcService) {
      // Typed as the G3000's binder, so that typecheck-js checks what is
      // read of it against the G3000's typings.
      /** @type {G3000GtcPluginBinder} */
      const g3000 = b;
      const gtc = g3000.gtcService;
      // The GTC that controls the MFD, whose flight plan it is, on the
      // left: of two horizontal ones, as in the TBM 930, the pilot's; of
      // four vertical ones, the left of the MFD's two. Its MFD loads the
      // EFB's routes, which the GTC's flight planner and facility
      // repository are synced with.
      const left = !!gtc.hasMfdMode && gtc.displayPaneControlIndex === 1;
      return {
        name: "G3000",
        client: "g3000",
        here: left,
        why: "",
        loads: hasGarminLoader,
        fms: (bb) => /** @type {G3000GtcPluginBinder} */ (bb).fms,
        scope: "G3K",
        loader: garminLoader,
        altitudes: true,
        // The GTC closes a popup only as the active view of the stack
        // shown, by going back: one elsewhere stays.
        ask: dialogAsker(
          typeof gtc.openPopup === "function"
            ? () => gtc.openPopup(DIALOG_KEY)
            : null,
          () => gtcStack(gtc),
          (entry) => {
            const active = gtc.activeView;
            if (
              !active ||
              typeof active.get !== "function" ||
              active.get() !== entry ||
              typeof gtc.goBack !== "function"
            ) {
              return false;
            }
            gtc.goBack();
            return true;
          },
        ),
        elsewhere: true,
        // Its fuel on board for its weights too, where the framework has
        // its setting, see g3000Totalizer.
        totalizer: {
          set: g3000Totalizer,
          gallons: usableFuel,
          what: "the usable fuel on board",
          here: left,
          none: true,
          power: AVIONICS_POWER,
        },
        // The GTC closes our question as its power comes back.
        power: { topic: AVIONICS_POWER, starting: () => false },
        hooks: g3000Hooks(gtc),
      };
    }
    if (b.uiService && b.fms && b.fms.internalFms) {
      // Typed as the G3X Touch's binder, as the G3000's above.
      /** @type {G3XTouchPluginBinder} */
      const touch = b;
      const ui = touch.uiService;
      // The count of external navigators, 0 without: one the config
      // doesn't tell, as of another version, counts as one.
      const fmsConfig = touch.config && touch.config.fms;
      const count = fmsConfig ? fmsConfig.externalFplSourceCount : undefined;
      const known = typeof count === "number";
      const external = !known || count > 0;
      return {
        name: "G3X Touch",
        client: "g3x",
        // The first display, the primary one, which loads the EFB's
        // routes into its internal flight plan. That one has no VNAV: its
        // FMS, unlike an external navigator's, has no vertical path
        // calculator, and nothing in the G3X Touch sets its altitudes.
        // Not one with an external navigator, e.g. a GNS 430 or a GTN,
        // whose flight plan it may fly: the EFB app sends that one the
        // routes, while the route plugin asking would stop it.
        here: !!touch.fms.internalFms.isPrimary && !external,
        why: !known
          ? "its config doesn't tell whether its flight plans may come " +
            "from another navigator; the EFB app sends the routes"
          : external
            ? "its flight plans may come from another navigator, which the " +
              "EFB app sends the routes"
            : "",
        loads: !!(g3x && g3x.G3XInternalPrimaryFlightPlanRouteLoader),
        fms: (bb) => /** @type {G3XTouchPluginBinder} */ (bb).fms.internalFms,
        scope: "G3X",
        loader: () =>
          new g3x.G3XInternalPrimaryFlightPlanRouteLoader(touch.fms),
        altitudes: false,
        ask: dialogAsker(
          typeof ui.openMfdPopup === "function"
            ? () => ui.openMfdPopup(OVERLAY_LAYER, DIALOG_KEY)
            : null,
          undefined,
          (entry) =>
            typeof ui.closeMfdPopup === "function" &&
            ui.closeMfdPopup((popup) => popup.ref === entry.ref),
        ),
        elsewhere: false,
        // Of the first display, also with an external navigator, whose
        // cockpit the EFB app sets up.
        totalizer: {
          set: garminTotalizer,
          gallons: usableFuel,
          what: "the usable fuel on board",
          here: !!touch.fms.internalFms.isPrimary,
          none: true,
          power: "",
        },
        power: {
          topic: AVIONICS_POWER,
          starting: () =>
            gettable(ui.isInStartupPhase) && ui.isInStartupPhase.get(),
        },
        hooks: [
          dialogOpenHook("openMfdPopup", typeof ui.openMfdPopup === "function"),
          dialogCloseHook(
            "closeMfdPopup",
            typeof ui.closeMfdPopup === "function",
          ),
          {
            name: "startup page (isInStartupPhase)",
            found: gettable(ui.isInStartupPhase),
            without: "a question the startup page closes counts as KEEP",
          },
        ],
      };
    }
    // The G1000's MFD binds its view service, which its dialog opens in,
    // see ask, both versions, and neither the GTC's nor the G3X Touch's
    // UI service.
    const views = b.viewService;
    if (views && typeof views.open === "function" && !b.uiService) {
      return g1000Avionics(views);
    }
    return null;
  }

  /**
   * The G1000's part, of its view service views, see avionicsOf. Its
   * binder has no typings: its hooks are what the plugin reads of its
   * views but their open, which avionicsOf requires, see dialogBusy and
   * closeDialog.
   * @param {any} [views]
   * @returns {Avionics}
   */
  function g1000Avionics(views) {
    const v = views || {};
    const active = gettable(v.activeViewKey) && gettable(v.activeView);
    return {
      name: "G1000",
      client: "",
      here: true,
      why: "",
      loads: true,
      fms: (bb) => bb.fms,
      scope: "NXI",
      loader: garminLoader,
      altitudes: true,
      ask: null,
      elsewhere: false,
      // As its fuel computer starts at FUEL TOTAL QUANTITY.
      totalizer: {
        set: g1000Totalizer,
        gallons: fuelTotal,
        what: "the fuel on board",
        here: true,
        none: false,
        power: "",
      },
      power: { topic: "", starting: () => false },
      hooks: [
        {
          name: "view shown (activeViewKey, activeView)",
          found: active,
          without: "may ask while the G1000 asks a question, replacing it",
        },
        dialogCloseHook(
          "closeActiveView",
          active && typeof v.closeActiveView === "function",
        ),
      ],
    };
  }

  /**
   * Sets the G1000's fuel totalizer, its MFD's fuel computer, which GAL
   * REM and GAL USED show, to gallons remaining, as its FUEL REM softkeys
   * do, which counts the fuel used from 0 again: it starts at the fuel
   * the aircraft holds as the MFD starts, and takes each drop of it
   * since for fuel used, a load's too, but no rise. Synced, as from
   * another instrument, and not cached, so that an instrument started
   * later doesn't take it again.
   * @param {EventBus} bus
   * @param {number} gallons
   * @returns {string} what it set
   */
  function g1000Totalizer(bus, gallons) {
    bus.pub(
      "fuel_adjustment",
      { direction: "set", amount: gallons },
      true,
      false,
    );
    return "fuel totalizer";
  }

  /**
   * Sets the fuel totalizer of the G3000, in its MFD, or of the G3X
   * Touch, to gallons remaining, by the command their own pages send it,
   * which counts the fuel used from 0 again: theirs starts at none, and
   * the G3000's again with each power-on of its avionics. Only the
   * totalizer: see g3000Totalizer for the G3000's fuel on board. Synced
   * and not cached, as g1000Totalizer.
   * @param {EventBus} bus
   * @param {number} gallons
   * @returns {string} what it set
   */
  function garminTotalizer(bus, gallons) {
    bus.pub("fuel_totalizer_set_remaining", gallons, true, false);
    return "fuel totalizer";
  }

  /**
   * Sets the G3000's fuel totalizer, see garminTotalizer, to gallons,
   * then its fuel on board for its weights, its Weight and Fuel page's
   * FOB, the user setting weightFuelInitialFob of g3000WeightFuel, where
   * the framework has it, as its Weight and Balance page's FOB SYNC sets
   * both: the usable gallons in pounds by G3000_LBS_PER_GALLON, by which
   * the MFD counts the totalizer's fuel remaining in pounds for its
   * weights. A fuel on board that fails to set is logged, the totalizer
   * set all the same, which alone it returns then. Each power-on of its
   * avionics sets both back to none.
   * @param {EventBus} bus
   * @param {number} gallons
   * @returns {string} what it set
   */
  function g3000Totalizer(bus, gallons) {
    const set = garminTotalizer(bus, gallons);
    if (!g3000WeightFuel) {
      return set;
    }
    try {
      g3000WeightFuel.getManager(bus).getSetting("weightFuelInitialFob").value =
        gallons * G3000_LBS_PER_GALLON;
      return set + " and fuel on board";
    } catch (e) {
      console.error(
        "[SkyDemonConnect] G3000 fuel on board not set, its fuel totalizer is: " +
          errorText(e),
      );
      return set;
    }
  }

  /**
   * The usable fuel the aircraft holds, in gallons, the framework's
   * fuel_usable_total, by which the G3000's FOB SYNC sets its totalizer
   * and the G3X Touch counts its fuel on board: FUEL TOTAL QUANTITY less
   * UNUSABLE FUEL TOTAL QUANTITY, but in the sim's new fuel system,
   * whose total is usable already.
   */
  function usableFuel() {
    const total = fuelTotal();
    if (SimVar.GetSimVarValue("NEW FUEL SYSTEM", "bool")) {
      return total;
    }
    const unusable =
      Number(
        SimVar.GetSimVarValue("UNUSABLE FUEL TOTAL QUANTITY", "gallons"),
      ) || 0;
    return Math.max(total - unusable, 0);
  }

  /**
   * The route loader of the G1000's and the G3000's EFB routes.
   * @param {Fms} fms
   */
  function garminLoader(fms) {
    return new garmin.GarminPrimaryFlightPlanRouteLoader(fms, {
      allowRnpArApproaches: false,
    });
  }

  /**
   * Whether a batch of changes to fms's primary flight plan is open in
   * another instrument, as its flight planner tells: an open batch shows
   * in the plan's batch stack only in the instrument that opened it, see
   * idle. Undefined events, as of an older framework, tell none. A close
   * missed, e.g. as that instrument reloaded, would hold up every load:
   * the plan deleted, a batch open for SYNCED_BATCH_MS, and clear(), for
   * a new flight, end them.
   * @param {Fms | null} fms
   * @returns {{ (): boolean, clear: () => void }}
   */
  function syncedBatches(fms) {
    // The open batches' times opened, by their UUID.
    const open = new Map();
    const planner = fms && fms.flightPlanner;
    const busy = () => {
      const now = Date.now();
      for (const [uuid, at] of open) {
        if (now - at > SYNCED_BATCH_MS) {
          open.delete(uuid);
        }
      }
      return open.size > 0;
    };
    busy.clear = () => open.clear();
    if (!planner || typeof planner.onEvent !== "function") {
      return busy;
    }
    const ours = (e) => !!e && e.planIndex === PRIMARY_PLAN;
    const track = (opened) => (e) => {
      if (!ours(e) || !e.isSynced || !e.batch) {
        return;
      }
      if (opened) {
        open.set(e.batch.uuid, Date.now());
      } else {
        open.delete(e.batch.uuid);
      }
    };
    planner.onEvent("fplBatchOpened").handle(track(true));
    planner.onEvent("fplBatchClosed").handle(track(false));
    planner.onEvent("fplDeleted").handle((e) => {
      if (ours(e)) {
        open.clear();
      }
    });
    return busy;
  }

  // The MFD shows one text at a time, hidden MESSAGE_MS after the last
  // one shown. Each stays at least MESSAGE_HOLD_MS, e.g. that
  // SkyDemonConnect is back before that it was updated, in the same
  // answer: those that come meanwhile wait in waitingMessages, each once,
  // as it came last, MAX_WAITING_MESSAGES at most, of which a newer one
  // drops the oldest that isn't a warning, else the oldest. shownMessage
  // is the text shown, which comes again only after others waiting.
  let messageTimer;
  let holdingMessage = false;
  let shownMessage = "";
  const waitingMessages = [];

  /**
   * Shows text on the MFD for a few seconds, and logs it: after
   * "SkyDemonConnect: ", unless whole, for a text that names
   * SkyDemonConnect itself. It waits while the text shown is held, see
   * showMessage.
   */
  function message(text, isError, whole) {
    console[isError ? "error" : "log"]("[SkyDemonConnect] " + text);
    const m = {
      text: whole ? text : "SkyDemonConnect: " + text,
      isError: !!isError,
    };
    if (!holdingMessage) {
      showMessage(m);
      return;
    }
    const again = waitingMessages.findIndex((w) => w.text === m.text);
    if (again >= 0) {
      waitingMessages.splice(again, 1);
    } else if (m.text === shownMessage && waitingMessages.length === 0) {
      return;
    }
    waitingMessages.push(m);
    if (waitingMessages.length > MAX_WAITING_MESSAGES) {
      const info = waitingMessages.findIndex((w) => !w.isError);
      waitingMessages.splice(info >= 0 ? info : 0, 1);
    }
  }

  /**
   * Shows m, a text of message's, at once, and holds it for
   * MESSAGE_HOLD_MS: then the next waiting is shown.
   */
  function showMessage(m) {
    let el = document.getElementById("skydemon-connect-message");
    if (!el) {
      // In a row as wide as the page, which centres it: a box placed by
      // its left edge at the middle would get half the page at most.
      const row = document.createElement("div");
      row.style.cssText = [
        "position:absolute",
        "left:0",
        "right:0",
        "top:7%",
        "display:flex",
        "justify-content:center",
        "z-index:10000",
        "pointer-events:none",
      ].join(";");
      document.body.appendChild(row);
      el = document.createElement("div");
      el.id = "skydemon-connect-message";
      el.style.cssText = [
        "box-sizing:border-box",
        "max-width:66%",
        "padding:6px 14px",
        "background:rgba(0,0,0,0.85)",
        "border:2px solid",
        "font-size:22px",
        "font-family:Roboto, sans-serif",
        "text-align:center",
      ].join(";");
      row.appendChild(el);
    }

    el.style.borderColor = el.style.color = m.isError ? "#ffff00" : "#00ffff";
    el.textContent = m.text;
    el.style.display = "block";
    shownMessage = m.text;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      el.style.display = "none";
    }, MESSAGE_MS);
    holdingMessage = true;
    setTimeout(() => {
      holdingMessage = false;
      const next = waitingMessages.shift();
      if (next) {
        showMessage(next);
      }
    }, MESSAGE_HOLD_MS);
  }

  /**
   * Drops the texts waiting, see message, as a flight is left: they are
   * of that flight. The one shown hides as usual.
   */
  function dropMessages() {
    waitingMessages.length = 0;
  }

  /**
   * Drops text, as given to message, should it still wait to be shown:
   * e.g. what to do, once done, see tapText.
   * @param {string} text
   */
  function dropMessage(text) {
    const at = waitingMessages.findIndex(
      (w) => w.text === "SkyDemonConnect: " + text,
    );
    if (at >= 0) {
      waitingMessages.splice(at, 1);
    }
  }

  /**
   * What the MFD says to do with a route named name, not loaded, as it
   * was saved before the flight, see SkyDemonConnectRoutePlugin.offer,
   * or failed for good, see its failed: tap the EFB app's button, Load,
   * see Sender.sendNewest, or, once the plugin gave the route up, Send to
   * avionics. After the text that says why, as the MFD's line has no room
   * for both.
   * @param {string} name
   * @param {string} [button]
   */
  function tapText(name, button = "Load") {
    return "To load " + name + ", tap " + button + " in the EFB";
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
   * The details of those go to the console, and the last's to
   * SkyDemonConnect's log, see logError, but not of a request without an
   * answer, e.g. while SkyDemonConnect doesn't run: no fault of the
   * script's.
   */
  function pilotText(e, other, late) {
    if (e && e.forPilot) {
      return e.message;
    }
    if (e && (e.timedOut || e.unanswered)) {
      console.error("[SkyDemonConnect] " + errorText(e));
      return e.timedOut ? late : other;
    }
    logError("", e);
    return other;
  }

  /**
   * Logs e, an error of the script's own, after what, and tells it
   * SkyDemonConnect's log too, see errorNote, which the instrument's
   * console, MSFS's developer mode's, has else only.
   * @param {string} what
   * @param {any} e
   */
  function logError(what, e) {
    const text = (what && what + ": ") + errorText(e);
    console.error("[SkyDemonConnect] " + text);
    errorNote(text);
  }

  /**
   * start(), a step of the start of the script, see reportStart: a fault,
   * e.g. as an update of MSFS changed what it uses, is told
   * SkyDemonConnect's log, and is the sim's to catch as before.
   * @template T
   * @param {string} script
   * @param {() => T} start
   */
  function starting(script, start) {
    try {
      return start();
    } catch (e) {
      reportStart(script, errorText(e));
      throw e;
    }
  }

  /**
   * Tells SkyDemonConnect's log that the script, "efb" or "route-plugin",
   * didn't start, and why, see routeserver.ScriptErrorPath: every minute
   * for an hour until it answers, as MSFS may start first. It never
   * throws, so that a script that can't start ends as it would without.
   * The scripts' heads call it before any constant of the script is set,
   * so it uses none.
   * @param {string} script
   * @param {string} why
   */
  function reportStart(script, why) {
    let left = 60;
    const tell = () => {
      try {
        const url =
          "http://127.0.0.1:49080/script-error?script=" +
          script +
          "&error=" +
          queryValue(String(why).slice(0, 200));
        fetch(url, { cache: "no-store" })
          .catch(() => {
            left--;
            if (left > 0) {
              setTimeout(tell, 60000);
            }
          })
          .catch(() => {});
      } catch (e) {
        console.log("[SkyDemonConnect] not told: " + errorText(e));
      }
    };
    tell();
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
   * same reason. What either fails with is marked unanswered, see
   * pilotText.
   */
  function fetchWithin(url, options, ms = FETCH_MS) {
    const abort =
      typeof AbortController === "function" ? new AbortController() : null;
    const init = Object.assign({ cache: "no-store" }, options);
    if (abort) {
      init.signal = abort.signal;
    }
    const stop = () => abort && abort.abort();
    const answered = (asked) =>
      within(asked, ms, stop).catch((e) => {
        const out = e && typeof e === "object" ? e : new Error(String(e));
        out.unanswered = true;
        throw out;
      });
    return answered(fetch(url, init)).then((resp) => ({
      ok: resp.ok,
      status: resp.status,
      headers: resp.headers,
      text: () => answered(resp.text()),
      upTo: (max) => answered(bodyUpTo(resp, max)),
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
   * milliseconds since 1970, as its savedAt says: also one of 0, not known.
   */
  function savedBefore(route, startedAt) {
    return route.savedAt < startedAt;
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
   * gives it, with its body, as text: { route, reason, setup, loads, next,
   * bug, bugDone, setupDone, setupRun, setupPlan, setupState, routeState,
   * routeText, routeChosen, notices, simFlight, takeoff, weather, wanted, version,
   * window, notConnected },
   * route null for a 404, reason then why, "" for none saved yet, also
   * from an older SkyDemonConnect, which says none; setup whether the
   * cockpit set-up is on, as it is unless the answer says it's off, also
   * from an older one; loads alike whether it loads the fuel and payload, and
   * next whether the next frequency goes on standby, see NextCall, bug
   * whether the heading bug and course are set, see HeadingBug,
   * and bugDone, for the EFB app, what the route plugin did of it, "" for
   * nothing; setupDone, for the EFB app, what its set-up did, also
   * with a 404, "" for nothing, see CockpitSetup, setupRun the number of
   * that set-up, see SkyDemonConnectRoutePlugin.saySetup, setupPlan that of
   * the fuel and payload it was to load, see loadsNumber, each 0 for none,
   * and setupState what it does meanwhile or has yet to do, see
   * CockpitSetup.pending, e.g. that it waits for the avionics' power, ""
   * for nothing; routeState, for
   * the EFB app, what the route plugin did with the route, see
   * pluginRouteText, and routeText what the MFD said of it, "" for
   * nothing, also without a route, and routeChosen whether the pilot had
   * it load the route, see SkyDemonConnectRoutePlugin.chose; notices, for
   * the EFB app, what SkyDemonConnect tells the pilot, see noticesOf, none
   * for none; simFlight, the flight the sim runs, see simFlightOf, null
   * for none, also from an older SkyDemonConnect; takeoff, for the EFB app,
   * that of the flight in the air, see takeoffTold; weather, for the EFB
   * app, the set of the sim's METARs SkyDemonConnect wants, see countOf
   * and SimWeather, 0 while it wants none; wanted, for the route plugin,
   * what the pilot tapped for it on the EFB app's page, see wantedOf, null
   * for nothing; version, SkyDemonConnect's, e.g. "v0.9.1-31-gbcaddc6", ""
   * for none; window, for the EFB app, that a window of its page is open
   * in the PC's browser, "" for none, see WindowFeed; notConnected, for
   * the EFB app, what its page shows as the aircraft taxies out while
   * SkyDemon isn't connected, "" for nothing. A route that can't
   * be read throws, also JSON that isn't one, of two points or more, which
   * the scripts would otherwise fail on at each answer, unsaid.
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
      return Object.assign(toldOf(route), {
        route,
        reason: "",
        routeState: textOf(route.routeState),
        routeText: textOf(route.routeText),
        routeChosen: route.routeChosen === true,
      });
    }
    /** @type {any} */
    let why = null;
    try {
      why = JSON.parse(body);
    } catch (e) {
      console.log("[SkyDemonConnect] no reason: " + errorText(e));
    }
    return Object.assign(toldOf(why || {}), {
      route: null,
      reason: textOf(why && why.reason),
      routeState: "",
      routeText: "",
      routeChosen: false,
    });
  }

  /**
   * What every answer of SkyDemonConnect's tells, with a route or without,
   * of from, its JSON: Go's route.Told, see routeOf.
   */
  function toldOf(from) {
    return {
      setup: from.cockpitSetup !== false,
      loads: from.cockpitLoads !== false,
      next: from.cockpitNext !== false,
      bug: from.cockpitBug !== false,
      refuel: from.cockpitRefuel !== false,
      bugDone: textOf(from.cockpitBugDone),
      setupDone: textOf(from.cockpitSetupDone),
      setupRun: countOf(from.cockpitSetupRun),
      setupPlan: countOf(from.cockpitSetupPlan),
      setupState: textOf(from.cockpitSetupState),
      avionicsPlan: textOf(from.avionicsPlan),
      procedures: textOf(from.avionicsProcedures),
      notices: noticesOf(from.notices),
      simFlight: simFlightOf(from.simFlight),
      takeoff: takeoffTold(from.takeoff),
      weather: countOf(from.gdl90Weather),
      wanted: wantedOf(from.wanted),
      version: textOf(from.version),
      window: textOf(from.window),
      notConnected: textOf(from.notConnected),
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
   * v, an answer's takeoff, that of the flight in the air as SkyDemonConnect
   * saw it: null for none, also from an older one, or one that can't be.
   * @param {any} v
   * @returns {ServerTakeoff | null}
   */
  function takeoffTold(v) {
    return v && v.agoSec >= 0 && v.agoSec < SECONDS_PER_DAY / 2 && onGlobe(v)
      ? {
          agoSec: v.agoSec,
          lat: v.lat,
          lon: v.lon,
          landings: countOf(v.landings),
        }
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
   * v, a number an answer tells, e.g. gdl90Weather, the set of the sim's
   * METARs SkyDemonConnect keeps while it wants them, another each time it
   * dropped them all or started anew: 0, for none, for one that isn't a
   * whole number above 0.
   * @param {unknown} v
   */
  function countOf(v) {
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
   * The sim's value of name in unit.
   * @param {string} name
   * @param {string} unit
   */
  function readSim(name, unit) {
    return SimVar.GetSimVarValue(name, unit);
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
   * Whether the pilot moves the aircraft by slew, by read, as
   * SimVar.GetSimVarValue: no flight, though it may be off the ground, and
   * fast. UNCONFIRMED in the sim: what it reads as ground speed and height
   * meanwhile.
   * @param {(name: string, unit: string) => any} read
   */
  function slewing(read) {
    return read("IS SLEW ACTIVE", "bool") > 0;
  }

  /**
   * Whether the aircraft flies: off the ground at TAXI_KT or more, as
   * SkyDemonConnect's flight has it, not by slew.
   */
  function flying() {
    return !onGround() && groundSpeedKt() >= TAXI_KT && !slewing(readSim);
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
   * Whether the aircraft is within NEAR_START_M of a route's destination:
   * of one flown see flownToEnd.
   * @param {ServerRoute} route
   */
  function nearEnd(route) {
    const end = route.points[route.points.length - 1];
    const at = planePosition();
    return distanceM(at.lat, at.lon, end.lat, end.lon) <= NEAR_START_M;
  }

  /**
   * Where a flight by route may end: its destination and, diverted, its
   * alternate, see ServerRoute.alternate. Not one within NEAR_START_M of its
   * start, e.g. home again: any flight by it was there.
   * @param {ServerRoute} route
   */
  function endsOf(route) {
    const { points, alternate } = route;
    const [start, end] = [points[0], points[points.length - 1]];
    return alternate &&
      distanceM(start.lat, start.lon, alternate.lat, alternate.lon) >
        NEAR_START_M
      ? [end, alternate]
      : [end];
  }

  /**
   * Whether the aircraft is where the flight by route, flown, may end, see
   * endsOf, within NEAR_START_M.
   * @param {ServerRoute} route
   */
  function flownToEnd(route) {
    const at = planePosition();
    return endsOf(route).some(
      (p) => distanceM(at.lat, at.lon, p.lat, p.lon) <= NEAR_START_M,
    );
  }

  /**
   * Whether route is the next one after flown: another that starts within
   * NEAR_START_M of where flown may end, see endsOf. Not once the aircraft
   * took off there, last of takeoffs, the flight's, see Blocks.takeoffs,
   * also of a touch and go: flown is over then, and in circuits any route
   * from there may replace it. Without a takeoff, e.g. in a flight that
   * starts in the air, where flown starts counts as it.
   * @param {ServerRoute} flown
   * @param {ServerRoute} route
   * @param {{ lat: number, lon: number }[]} takeoffs
   */
  function nextRoute(flown, route, takeoffs) {
    const near = (p, q) =>
      distanceM(p.lat, p.lon, q.lat, q.lon) <= NEAR_START_M;
    const start = route.points[0];
    const off = takeoffs[takeoffs.length - 1] || flown.points[0];
    return (
      route.id !== flown.id &&
      endsOf(flown).some((end) => near(end, start) && !near(off, end))
    );
  }

  /**
   * Whether the aircraft arrives at route's destination, its last point,
   * an aerodrome: in flight, within ARRIVAL_PRESET_NM of it and nearer it
   * than the route's departure, so not right after takeoff, never on a
   * circuit, a destination within AERODROME_MATCH_M of the departure.
   * @param {ServerRoute} route
   */
  function arriving(route) {
    const start = route.points[0];
    const end = route.points[route.points.length - 1];
    if (
      route.points.length < 2 ||
      !end.aerodrome ||
      onGround() ||
      !positionKnown()
    ) {
      return false;
    }
    const at = planePosition();
    const m = distanceM(at.lat, at.lon, end.lat, end.lon);
    return (
      m <= ARRIVAL_PRESET_NM * METERS_PER_NM &&
      m < distanceM(at.lat, at.lon, start.lat, start.lon) &&
      distanceM(start.lat, start.lon, end.lat, end.lon) > AERODROME_MATCH_M
    );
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
   * saved before the flight, see savedBefore, at startedAt, while the
   * aircraft stands on the ground at the flight's start, not flown yet,
   * as seen tells, see flightSeen, farther than NEAR_START_M from its
   * start, the start test the sends and the cockpit set-up go by, see
   * nearStart: e.g. the last flight's route of another airport. Its start
   * alone tells, not its age. Not without the aircraft's position, see
   * positionKnown.
   * @param {ServerRoute} route
   * @param {FlightSeen} seen
   */
  function startsElsewhere(route, startedAt, seen) {
    return (
      !seen.flew &&
      onGround() &&
      positionKnown() &&
      savedBefore(route, startedAt) &&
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
   * The level a route is planned at, one for all of it, as the forms have
   * it, see PlannedLevel in performance.go, which contract.test.js checks:
   * the route's own where a leg is flown at it, as SkyDemon may keep that
   * where the pilot changed all its legs, else its highest leg's, as
   * highest has it. 5500 ft and FL55 are two levels.
   * @param {ServerRoute} route
   */
  function plannedLevel(route) {
    const own = (p) =>
      p.levelFt > 0 &&
      p.levelFt === route.levelFt &&
      !!p.flightLevel === !!route.flightLevel;
    return route.points.some(own)
      ? { feet: route.levelFt, flightLevel: !!route.flightLevel }
      : highest(route);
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
   * session, which the searches after it keep, and field: among the
   * airports with a runway first, see searchNearest.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {boolean} [fresh]
   * @param {number} [end]
   * @param {boolean} [field]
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
    field,
  ) {
    const next = searchQueue.then(() => {
      const left =
        end === undefined ? limitMs : Math.min(limitMs, end - Date.now());
      if (left <= 0) {
        throw new Error("not searched, its time was up");
      }
      return within(
        searchNearest(loader, p, searchType, facilityType, m, fresh, field),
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
   * of the cockpit set-up at most, see airportAgain. field: among the
   * airports with a runway first, for where the aircraft is, as a
   * heliport may lie nearer to it than the airport's own position.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {boolean} [fresh]
   * @param {boolean} [field]
   * @returns {Promise<Near | null>}
   */
  async function searchNearest(
    loader,
    p,
    searchType,
    facilityType,
    m,
    fresh,
    field,
  ) {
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

    /** @type {Near[]} */
    const near = [];
    for (const icao of search.found.values()) {
      const fac = await facility(loader, facilityType, icao);
      const d = fac ? distanceM(p.lat, p.lon, fac.lat, fac.lon) : Infinity;
      if (d <= m) {
        near.push({ fac, m: d });
      }
    }
    near.sort((a, b) => a.m - b.m);
    const fields = near.filter(
      (n) => field && (n.fac.runways || []).length > 0,
    );
    return onAirfield(fields, facilityType) || onAirfield(near, facilityType);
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
   * The first of near, facilities of facilityType, nearest first, that may
   * be matched, unless the nearest of all, e.g. a heliport's DE-0123, may
   * not and it is farther than HELIPAD_M from that: a helipad on an
   * airfield is the airfield, a hospital's pad near it isn't, as
   * position.NearestAirport has it. null for none.
   * @param {Near[]} near
   * @returns {Near | null}
   */
  function onAirfield(near, facilityType) {
    const best = near.find((n) => matchable(n.fac, facilityType));
    if (!best) {
      return null;
    }
    const { lat, lon } = near[0].fac;
    return distanceM(lat, lon, best.fac.lat, best.fac.lon) <= HELIPAD_M
      ? best
      : null;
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
   * route's start, but among those with a runway first, in a new search
   * session unless kept, which the EFB app's names of a flight without a
   * route search in, see FlightAirports.nameFrom; null without. Nearest to at
   * instead, where given, e.g. where the aircraft lifted off. Fails after
   * limitMs without an answer.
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
      undefined,
      true,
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
   * @param {{ lat: number, lon: number }} p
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
   * @param {{ lat: number, lon: number }} p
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
   * The lookups that failed, by a key of each, e.g. an ICAO: those the sim
   * didn't answer, e.g. as it still loaded, not those it has nothing for.
   * One is due again LOOKUP_AGAIN_MS later, LOOKUP_TRIES times in all.
   */
  class LookupTries {
    constructor() {
      /** @type {Map<string, { n: number, at: number }>} */
      this.failed = new Map();
    }

    /**
     * Whether the lookup of key may start, now or again.
     * @param {string} key
     */
    due(key) {
      const last = this.failed.get(key);
      return (
        !last ||
        (last.n < LOOKUP_TRIES && Date.now() - last.at >= LOOKUP_AGAIN_MS)
      );
    }

    /**
     * Counts that the lookup of key failed.
     * @param {string} key
     */
    fail(key) {
      const last = this.failed.get(key);
      this.failed.set(key, { n: last ? last.n + 1 : 1, at: Date.now() });
    }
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

  /**
   * The route's points with the sim's facilities at them: SkyDemon saves
   * positions only. A first or last point that is an airport becomes the
   * departure or the destination, every other airport, navaid or waypoint
   * found that one, every other point a user waypoint at its position,
   * with the ident user and name, the openAIP, GeoNames or SkyDemon name
   * it came of, else null, by the points' names in names, else their own:
   * see facilitiesOf. A failed navaid or waypoint search leaves user
   * waypoints.
   * @param {Fms} fms
   * @param {ServerRoute} route
   */
  async function resolve(fms, route, names) {
    const { facs, idents, named, failed } = await facilitiesOf(
      fms.facLoader,
      route,
      names,
    );
    const given = names || pointNames(route);
    const legs = route.points.map((p, index) => ({
      index,
      lat: p.lat,
      lon: p.lon,
      airport: p.aerodrome ? facs[index] : null,
      fix: facs[index],
      user: idents[index],
      // The name its ident came of: should a Direct-To still go to that
      // ident, the digit goes after the name, see userFacilities.
      name: named[index] ? given[index] : null,
      inserted: true,
    }));

    const first = legs[0].airport ? legs.shift() : undefined;
    const departure = first ? first.airport : null;
    const last =
      legs.length > 0 && legs[legs.length - 1].airport ? legs.pop() : undefined;
    const destination = last ? last.airport : null;

    return { departure, destination, legs, failed };
  }

  // The region of the ICAO strings of our user waypoints, which the
  // G1000's own leave empty: a pilot's WPT01 is another facility than
  // ours, never replaced or removed by a load.
  const USER_REGION = "SD";

  // The user waypoints the route last loaded added, by ICAO string: see
  // keepUsers.
  const loadedUsers = new Map();

  /**
   * The ICAO string of a user waypoint of ours: type, region (2), airport
   * (4), ident (5), the region USER_REGION, the airport field holding
   * scope, which the G1000's map filters its user waypoints by.
   */
  function userIcao(scope, user) {
    return "U" + USER_REGION + scope.padEnd(4) + user.padEnd(5);
  }

  // Whether createFromLatLon takes an IcaoValue: null until tried. SDK
  // 2.0.5 has ICAO.value, but its createFromLatLon takes a string only.
  /** @type {boolean | null} */
  let valueUsers = null;

  /**
   * The temporary user facility of user in scope at lat, lon: made of
   * userIcao as an IcaoValue where the framework makes them, see
   * icaoValueOf, else of its string, which newer frameworks deprecate.
   * One whose createFromLatLon throws on a value, or makes a facility of
   * another ICAO of it, takes the string from then on.
   */
  function userFacility(scope, user, lat, lon) {
    const U = sdk.UserFacilityUtils;
    if (
      valueUsers !== false &&
      sdk.ICAO &&
      typeof sdk.ICAO.value === "function"
    ) {
      try {
        const fac = U.createFromLatLon(
          sdk.ICAO.value("U", USER_REGION, scope, user),
          lat,
          lon,
          true,
        );
        const made = icaoValueOf(fac);
        if (made && made.ident === user && made.airport === scope) {
          valueUsers = true;
          return fac;
        }
        valueUsers = false;
      } catch (e) {
        valueUsers = false;
        console.log(
          "[SkyDemonConnect] user waypoints by their ICAO strings: " +
            errorText(e),
        );
      }
    }
    return U.createFromLatLon(userIcao(scope, user), lat, lon, true);
  }

  /**
   * Throws unless each leg without a fix has a user waypoint's ident: see
   * MAX_USER.
   */
  function checkUsers(plan) {
    if (plan.legs.some((p) => !p.fix && !p.user)) {
      const e = pilotError("too many points");
      e.tooMany = true;
      throw e;
    }
  }

  /**
   * The ICAO strings of the fixes of the Direct-To flight plan.
   * @param {Fms} fms
   */
  function directToIcaos(fms) {
    const out = new Set();
    if (
      typeof fms.hasDirectToFlightPlan === "function" &&
      fms.hasDirectToFlightPlan()
    ) {
      for (const leg of fms.getDirectToFlightPlan().legs()) {
        out.add(fixIcaoOf(leg.leg));
      }
    }
    return out;
  }

  /**
   * The ICAO string of a flight plan leg's fix: newer frameworks may have
   * only its fixIcaoStruct, "" where neither says.
   */
  function fixIcaoOf(leg) {
    if (typeof leg.fixIcao === "string" && leg.fixIcao !== "") {
      return leg.fixIcao;
    }
    return leg.fixIcaoStruct &&
      sdk.ICAO &&
      typeof sdk.ICAO.valueToStringV1 === "function"
      ? sdk.ICAO.valueToStringV1(leg.fixIcaoStruct)
      : "";
  }

  /**
   * The user waypoint of each leg without a fix, named user, also as the
   * leg's userFac, for fms.addUserFacility. Each load names them anew
   * from 01: one of an earlier load is replaced, no longer in the flight
   * plan once the new route is, and those it doesn't reuse are removed,
   * see keepUsers. One the Direct-To flight plan still goes to is left
   * alone, as the v2 loader does its own: the leg gets the next number of
   * its kind free instead, which the EFB's pilot log doesn't show, or one
   * named by openAIP, GeoNames or SkyDemon its name with a digit added,
   * see namedIdent.
   * @param {Fms} fms
   */
  function userFacilities(fms, plan, scope) {
    const inUse = directToIcaos(fms);
    const taken = new Set(plan.legs.map((p) => p.user));
    const used = {
      has: (id) => taken.has(id) || inUse.has(userIcao(scope, id)),
    };
    const free = (prefix) => {
      for (let n = 1; n <= MAX_USER; n++) {
        const user = prefix + userNumber(n);
        if (!taken.has(user) && !inUse.has(userIcao(scope, user))) {
          return user;
        }
      }
      throw new Error("more than " + MAX_USER + " points of one kind");
    };
    return plan.legs
      .filter((p) => !p.fix)
      .map((p) => {
        if (inUse.has(userIcao(scope, p.user))) {
          p.user = p.name
            ? namedIdent(p.name, used) || free("WPT")
            : free(p.user.slice(0, -2));
          taken.add(p.user);
        }
        p.userFac = userFacility(scope, p.user, p.lat, p.lon);
        return p.userFac;
      });
  }

  /**
   * Notes users as the user waypoints of the route just loaded, and
   * removes the other ones of ours in scope, so that the map shows no
   * earlier route's: those of the facility repository, which may have
   * some of another instrument's, and of the route loaded before, for a
   * repository that can't be gone through. Not those the Direct-To flight
   * plan still goes to.
   * @param {Fms} fms
   */
  function keepUsers(fms, users, scope) {
    const keep = directToIcaos(fms);
    for (const fac of users) {
      keep.add(icaoOf(fac));
    }
    const ours = new Map(loadedUsers);
    // The G3X's FMS has its bus too, which its typings declare private:
    // without one, the user waypoints loaded before are all there is.
    const repo =
      sdk.FacilityRepository && fms.bus
        ? sdk.FacilityRepository.getRepository(fms.bus)
        : null;
    if (repo && typeof repo.forEach === "function") {
      repo.forEach(
        (fac) => {
          const icao = icaoOf(fac);
          if (icao.substring(1, 7) === USER_REGION + scope.padEnd(4)) {
            ours.set(icao, fac);
          }
        },
        [sdk.FacilityType.USR],
      );
    }
    for (const [icao, fac] of ours) {
      if (!keep.has(icao) && typeof fms.removeUserFacility === "function") {
        fms.removeUserFacility(fac);
      }
    }
    loadedUsers.clear();
    for (const fac of users) {
      loadedUsers.set(icaoOf(fac), fac);
    }
    // One kept only for the Direct-To is still ours to remove with a
    // later load, also where the repository can't be gone through.
    for (const [icao, fac] of ours) {
      if (keep.has(icao) && !loadedUsers.has(icao)) {
        loadedUsers.set(icao, fac);
      }
    }
  }

  /**
   * keepUsers for a route that loaded: should it throw, the route is
   * still loaded, and users are noted for the next load to remove.
   * @param {Fms} fms
   */
  function keepLoadedUsers(fms, users, scope) {
    try {
      keepUsers(fms, users, scope);
    } catch (e) {
      noteUsers(users);
      console.error(
        "[SkyDemonConnect] old user waypoints not removed: " + errorText(e),
      );
    }
  }

  /** Notes users for the next load to remove, unless it reuses them. */
  function noteUsers(users) {
    for (const fac of users) {
      loadedUsers.set(icaoOf(fac), fac);
    }
  }

  /**
   * Puts back the earlier route's user waypoints in old that those of
   * users replaced, and removes those of users that replaced none, null
   * in old: for a load that failed, refused or thrown. Refused before it
   * started, the flight plan stays and may have them. The loader also
   * fails when it is cancelled or throws after it emptied the flight
   * plan: that is then empty or holds part of the route, whose user
   * waypoints are gone or back where the earlier route had them, until
   * the route is tried again, see failed.
   * @param {Fms} fms
   */
  function putBack(fms, users, old) {
    users.forEach((fac, i) => {
      if (old[i]) {
        fms.addUserFacility(old[i]);
      } else if (typeof fms.removeUserFacility === "function") {
        fms.removeUserFacility(fac);
      }
    });
  }

  /**
   * v2: hands the route to the loader the avionics, the G1000 unless
   * given, use for the EFB's Send to Avionics, as a route the EFB could
   * have sent: see avionicsOf. Once current says the load no longer
   * counts, as it took too long or a newer load or flight took over, it
   * starts nothing more; once taken says the latter, it leaves the user
   * waypoints to that, else keeps or puts them back. started is told the
   * route loader as it starts, which a load taking too long cancels: see
   * handOff.
   * @param {Fms} fms
   * @param {Avionics} [avionics]
   * @param {(loader: FlightPlanRouteLoader) => void} [started]
   */
  async function loadV2(
    fms,
    route,
    plan,
    current = () => true,
    taken = () => false,
    avionics = g1000Avionics(),
    started = () => {},
  ) {
    const R = sdk.FlightPlanRouteUtils;
    checkUsers(plan);

    const r = routeHeader(route, plan.departure, plan.destination);

    // The user waypoints are ours, not the loader's, which would name
    // them by a prefix and number alone: see userPrefix. In the scope of
    // the avionics' own, so that their map shows them. They are added
    // before the loader empties the flight plan: those they replace are
    // kept for a load refused, or one that throws.
    const users = userFacilities(fms, plan, avionics.scope);
    const old = [];
    for (const fac of users) {
      old.push(
        await facility(
          fms.facLoader,
          sdk.FacilityType.USR,
          icaoValueOf(fac) || fac.icao,
        ),
      );
    }
    if (!current()) {
      return false;
    }
    let ok = false;
    try {
      for (const fac of users) {
        fms.addUserFacility(fac);
      }
      for (const p of plan.legs) {
        const leg = R.emptyEnrouteLeg();
        leg.fixIcao = (p.fix || p.userFac).icaoStruct;
        // The levels per leg become constraints after loading: see
        // levelConstraints.
        r.enroute.push(leg);
      }

      const loader = avionics.loader(fms);
      started(loader);
      ok = await loader.loadRoute(r);
    } finally {
      if (taken()) {
        noteUsers(users);
      } else if (ok === true) {
        keepLoadedUsers(fms, users, avionics.scope);
      } else {
        putBack(fms, users, old);
      }
    }
    return ok;
  }

  /**
   * Stops the load of loader, a route loader, see loadV2, that took too
   * long, where it can: the framework's loaders have cancelLoad, which
   * ends their load as refused. One without goes on: see LOADER_MS and
   * leftBy.
   * @param {FlightPlanRouteLoader | null} loader
   */
  function cancelLoad(loader) {
    if (!loader || typeof loader.cancelLoad !== "function") {
      return;
    }
    console.log("[SkyDemonConnect] cancelling the load that took too long");
    new Promise((resolve) => resolve(loader.cancelLoad())).catch((e) => {
      console.error("[SkyDemonConnect] load not cancelled: " + errorText(e));
    });
  }

  /**
   * v1 has no route loader: builds the plan leg by leg. Returns true, or
   * the number of points the G1000 refused. current as for loadV2.
   * @param {Fms} fms
   */
  async function loadV1(fms, route, plan, current = () => true) {
    checkUsers(plan);
    await fms.emptyPrimaryFlightPlan();
    if (!current()) {
      return false;
    }

    const fpl = fms.getPrimaryFlightPlan();
    if (plan.departure) {
      fms.setOrigin(plan.departure);
    }

    let enroute = -1;
    for (const segment of fpl.segmentsOfType(
      sdk.FlightPlanSegmentType.Enroute,
    )) {
      enroute = segment.segmentIndex;
      break;
    }
    if (enroute < 0) {
      throw new Error("no enroute segment");
    }

    // The flight plan is empty: the user waypoints these replace aren't
    // in it.
    const users = userFacilities(fms, plan, "");
    let skipped = 0;
    let built = false;
    try {
      for (const fac of users) {
        fms.addUserFacility(fac);
      }
      for (const p of plan.legs) {
        // The inserted leg, undefined if refused.
        if (!fms.insertWaypoint(enroute, p.fix || p.userFac)) {
          p.inserted = false;
          skipped++;
        }
      }

      if (plan.destination) {
        fms.setDestination(plan.destination);
      }
      built = true;
    } finally {
      if (built) {
        keepLoadedUsers(fms, users, "");
      } else {
        // Failed midway, the flight plan may hold some of these: none is
        // removed, but they are noted for the next load to remove.
        noteUsers(users);
      }
    }
    await fpl.calculate(0);

    return skipped > 0 ? skipped : true;
  }

  /**
   * The altitude each point of a route is crossed at, in feet, 0 without
   * one. levels holds, for each point, the level of the leg to it: 0 for
   * the start, and when there is none. atEnd holds whether that leg changes
   * to its level only after its start, not by it.
   *
   * As SkyDemon's profile: a point is crossed at the level of the leg from
   * it, climbing or descending to it before, or at the level of the leg to
   * it when SkyDemon changes only after the point. The destination, an
   * airport at destinationFt or NaN, is crossed at circuit altitude when
   * that is below the last leg's level, else at none: nothing climbs to it.
   */
  function crossings(levels, atEnd, destinationFt) {
    const last = levels.length - 1;
    const out = levels.map(() => 0);
    // The level flown: a leg without one keeps the one before.
    let level = 0;
    for (let i = 1; i <= last; i++) {
      level = levels[i] > 0 ? levels[i] : level;
      const next = i < last && levels[i + 1] > 0 ? levels[i + 1] : level;
      out[i] = next !== level && !atEnd[i + 1] ? next : level;
    }

    if (isFinite(destinationFt) && last > 0) {
      const circuit =
        Math.ceil((destinationFt + CIRCUIT_FT) / ROUND_FT) * ROUND_FT;
      out[last] = circuit < level ? circuit : 0;
    }

    return out;
  }

  /**
   * The leg whose level point i is crossed at, by the index of the point it
   * goes to: see crossings for that and for the arguments.
   */
  function crossedBy(levels, atEnd, i) {
    if (i + 1 < levels.length && levels[i + 1] > 0 && !atEnd[i + 1]) {
      return i + 1;
    }
    let leg = i;
    while (leg > 0 && !(levels[leg] > 0)) {
      leg--;
    }
    return leg;
  }

  /**
   * The altitude constraints for a route's levels, as a map from the index
   * of the point to { climb, feet }, and how many altitudes were dropped:
   * see crossings for the arguments. along holds, for each point, the
   * distance from the start along the route, in meters.
   *
   * The G1000's VNAV plans one descent, and shows its altitudes only: one
   * above the one before it would be marked invalid. So the descent starts
   * at the top, the last point reached climbing, which gets its altitude,
   * as does each point after it that is crossed lower than the one before.
   * The points before the top get climb constraints, which the G1000 keeps
   * without showing or flying them: their rows stay empty rather than
   * show the altitude of the top. One below an earlier one would be marked
   * invalid as well, and is dropped.
   *
   * A point of the descent gets none when the next lower altitude is too
   * close for a descent from it, e.g. the top with the circuit altitude of
   * a destination right after the last waypoint: that one would be marked
   * invalid, and VNAV would plan no descent at all. Without, it plans one
   * through that point. The one before it is then checked the same way.
   */
  function levelConstraints(levels, atEnd, destinationFt, along) {
    const at = crossings(levels, atEnd, destinationFt);
    const out = new Map();
    let dropped = 0;

    let top = 0;
    let before = 0;
    at.forEach((feet, i) => {
      if (feet > 0) {
        top = feet > before ? i : top;
        before = feet;
      }
    });
    if (top === 0) {
      return { constraints: out, dropped };
    }

    before = 0;
    for (let i = 1; i < top; i++) {
      if (at[i] <= 0) {
        continue;
      }
      if (at[i] >= before) {
        out.set(i, { climb: true, feet: at[i] });
        before = at[i];
      } else if (at[i] !== at[i - 1]) {
        // Counted once where it starts, not at each point it holds for.
        dropped++;
      }
    }

    // The descent: the top and each lower altitude after it, and the
    // points of it that keep their constraint so far.
    const slope = Math.tan((MAX_DESCENT_DEG * Math.PI) / 180);
    const descent = [];
    before = Infinity;
    for (let i = top; i < at.length; i++) {
      if (!(at[i] > 0 && at[i] < before)) {
        continue;
      }
      while (descent.length > 0) {
        const j = descent[descent.length - 1];
        if ((at[j] - at[i]) * METERS_PER_FT <= slope * (along[i] - along[j])) {
          break;
        }
        out.delete(j);
        descent.pop();
      }
      out.set(i, { climb: false, feet: at[i] });
      descent.push(i);
      before = at[i];
    }

    return { constraints: out, dropped };
  }

  function isDiscontinuity(leg) {
    const type = leg.leg.type;
    return (
      (LEG.Discontinuity !== undefined && type === LEG.Discontinuity) ||
      (LEG.ThruDiscontinuity !== undefined && type === LEG.ThruDiscontinuity)
    );
  }

  /**
   * Where the route's points are in the loaded plan: for each index of a
   * point, the indices of its segment and leg. Points the G1000 refused
   * have none, nor does any on the way if the plan doesn't match the route.
   * @param {FlightPlan} fpl
   * @param {ServerRoute} route
   */
  function fixes(fpl, route, plan) {
    const out = new Map();

    const enroute = [];
    for (const segment of fpl.segmentsOfType(
      sdk.FlightPlanSegmentType.Enroute,
    )) {
      segment.legs.forEach((leg, i) => {
        if (!isDiscontinuity(leg)) {
          enroute.push({ segment: segment.segmentIndex, leg: i });
        }
      });
    }
    const inserted = plan.legs.filter((p) => p.inserted);
    if (enroute.length === inserted.length) {
      inserted.forEach((p, k) => out.set(p.index, enroute[k]));
    } else {
      console.log(
        "[SkyDemonConnect] " +
          enroute.length +
          " legs for " +
          inserted.length +
          " points: no altitudes on the way",
      );
    }

    // The destination's leg, there without an arrival and approach.
    if (plan.destination) {
      for (const segment of fpl.segmentsOfType(
        sdk.FlightPlanSegmentType.Destination,
      )) {
        if (segment.legs.length > 0) {
          out.set(route.points.length - 1, {
            segment: segment.segmentIndex,
            leg: 0,
          });
        }
        break;
      }
    }

    return out;
  }

  /**
   * Sets the constraints for the route's levels: see levelConstraints.
   * Returns how many are missing, with no fix in the plan for them, and
   * how many were dropped.
   * @param {Fms} fms
   * @param {ServerRoute} route
   */
  function setLevels(fms, route, plan) {
    const levels = route.points.map((p) => p.levelFt || 0);
    const atEnd = route.points.map((p) => !!p.levelAtEnd);
    // The distance of each point from the start, along the route.
    let meters = 0;
    const along = route.points.map((p, i) => {
      const from = route.points[Math.max(0, i - 1)];
      meters += distanceM(from.lat, from.lon, p.lat, p.lon);
      return meters;
    });
    const { constraints, dropped } = levelConstraints(
      levels,
      atEnd,
      plan.destination ? elevationFt(plan.destination) : NaN,
      along,
    );
    const at = fixes(fms.getPrimaryFlightPlan(), route, plan);

    // setUserConstraintAdvanced returns nothing to count by: it throws
    // only for an altitude that is no number.
    let set = 0;
    for (const [i, c] of constraints) {
      const fix = at.get(i);
      if (!fix) {
        continue;
      }
      // An altitude is a flight level where its leg's is one, though another
      // leg may have as many feet; the destination's circuit altitude is none.
      const circuit = !!plan.destination && i === route.points.length - 1;
      const leg = route.points[crossedBy(levels, atEnd, i)];
      fms.setUserConstraintAdvanced(
        fix.segment,
        fix.leg,
        c.climb ? PHASE.Climb : PHASE.Descent,
        AT,
        c.feet * METERS_PER_FT,
        !circuit && !!leg.flightLevel,
      );
      set++;
    }
    console.log(
      "[SkyDemonConnect] " + set + " of " + constraints.size + " altitudes set",
    );
    return { missing: constraints.size - set, dropped };
  }

  // A point of the route within this of the user waypoint a Direct-To
  // went to is that point still: SkyDemon saves one not moved unchanged.
  const DIRECT_TO_M = 100;

  /**
   * The Direct-To active in fms before a load, which empties the flight
   * plan and ends it, for keepDirectTo, null without: { icao, course, at,
   * again, offRoute }. icao is its target's ICAO string. course is the one
   * the pilot set, magnetic, undefined without. at is where a user waypoint
   * of ours is, null for any other target: each load names ours anew.
   * again is how often the flight plan comes to the target once more after
   * it. offRoute says that it goes to a point not in the flight plan, by a
   * flight plan of its own, which v2's route loader deletes. An older
   * framework that doesn't flag its legs, see DIRECT_TO, tells none. One
   * flown past its target counts as none, see flownPast: made anew, it
   * would turn back there. ownFirst says that the avionics, the G3X Touch,
   * make one themselves to a flight plan's only point, so to the first of
   * each load, active until flown past: one there without a course, of a
   * plan with more points, isn't taken as the pilot's, or the load would
   * turn back to the departure.
   * @param {Fms} fms
   * @param {boolean} [ownFirst]
   */
  function directToOf(fms, ownFirst) {
    const planner = fms.flightPlanner;
    if (!planner || typeof planner.getActiveFlightPlan !== "function") {
      return null;
    }
    try {
      const fpl = planner.getActiveFlightPlan();
      const legs = [...fpl.legs()];
      const active = legs[fpl.activeLateralLeg];
      const icao = active ? fixIcaoOf(active.leg) : "";
      if (icao === "" || !(active.flags & DIRECT_TO)) {
        return null;
      }
      const course = directToCourse(active.leg);
      // Its legs come right after its target's.
      const first =
        legs.findIndex((def) => def.flags & DIRECT_TO) === 1 &&
        fpl.activeLateralLeg < legs.length - 1;
      if (
        (ownFirst && first && course === undefined) ||
        flownPast(active, course)
      ) {
        return null;
      }
      const user = loadedUsers.get(icao);
      // One of ours has a name of its own each time the route comes there.
      const same = (def) => {
        const other = loadedUsers.get(fixIcaoOf(def.leg));
        return user && other
          ? distanceM(other.lat, other.lon, user.lat, user.lon) <= DIRECT_TO_M
          : fixIcaoOf(def.leg) === icao;
      };
      return {
        icao,
        course,
        at: user ? { lat: user.lat, lon: user.lon } : null,
        again: legs
          .slice(fpl.activeLateralLeg + 1)
          .filter((def) => !isHold(def) && same(def)).length,
        offRoute: planner.activePlanIndex !== PRIMARY_PLAN,
      };
    } catch (e) {
      console.error("[SkyDemonConnect] Direct-To not read: " + errorText(e));
      return null;
    }
  }

  /**
   * The course to the fix of leg, a Direct-To's active one, that the pilot
   * set, magnetic, undefined without: OBS mode's while that is on, which a
   * load ends, and of which the avionics make a Direct-To on its course as
   * it ends otherwise; else the Direct-To's own.
   */
  function directToCourse(leg) {
    if (SimVar.GetSimVarValue("GPS OBS ACTIVE", "Bool")) {
      return SimVar.GetSimVarValue("GPS OBS VALUE", "degrees") || 360;
    }
    return leg.type === LEG.CF ? leg.course : undefined;
  }

  /**
   * Whether the aircraft is past the end of def, the active leg of a
   * Direct-To on course, see directToCourse: that is behind, seen along
   * the course, or without along the last part of the leg's path as the
   * avionics calculated it. With no leg after it, they fly on straight and
   * keep it active. Not without a path.
   */
  function flownPast(def, course) {
    const { endLat, endLon, flightPath } = def.calculated || {};
    const last = (flightPath || []).slice(-1)[0];
    if (!last || typeof endLat !== "number" || typeof endLon !== "number") {
      return false;
    }
    const end = { lat: endLat, lon: endLon };
    const along =
      course === undefined
        ? initialCourse({ lat: last.startLat, lon: last.startLon }, end)
        : course + simVariation();
    const off = heading360(initialCourse(planePosition(), end) - along);
    return off > 90 && off < 270;
  }

  /**
   * Makes direct, the Direct-To directToOf found before the load of plan,
   * see resolve, into fms, active again, and returns whether it did: not
   * without one, nor where its point is gone from the route, but for one
   * off the route, whose point never was in it. Without a course it starts
   * anew from where the aircraft is. The avionics are to steer to no other
   * leg before: this runs in the same turn of the script as the end of the
   * load, in which the route loader activated the nearest leg, while their
   * LNAV steers, and tells the other instruments, only with the next
   * frame. By the avionics' source, UNCONFIRMED in the sim. Never fails.
   * @param {Fms} fms
   * @param {ReturnType<typeof directToOf>} direct
   */
  function keepDirectTo(fms, direct, plan) {
    if (!direct) {
      return false;
    }
    try {
      const at = directToTarget(fms, direct, plan);
      if (at) {
        directToLeg(fms, at.segment, at.leg, direct.course);
        return true;
      }
      // One of ours the route doesn't have anymore is gone.
      if (!direct.offRoute || direct.at) {
        return false;
      }
      fms.createDirectToRandom(direct.icao, direct.course);
      return true;
    } catch (e) {
      console.error("[SkyDemonConnect] Direct-To not kept: " + errorText(e));
      return false;
    }
  }

  /**
   * Where direct's target, see directToOf, is in the flight plan of fms,
   * plan loaded into it: the indices of its segment and leg, undefined
   * without. Of a point the route comes to more than once, the one with as
   * many after it as before the load, else the first.
   * @param {Fms} fms
   */
  function directToTarget(fms, direct, plan) {
    const icaos = direct.at
      ? plan.legs
          .filter(
            (p) =>
              distanceM(p.lat, p.lon, direct.at.lat, direct.at.lon) <=
              DIRECT_TO_M,
          )
          .map((p) => icaoOf(p.fix || p.userFac))
      : [direct.icao];
    const found = [];
    for (const segment of fms.getPrimaryFlightPlan().segments()) {
      segment.legs.forEach((def, leg) => {
        if (!(def.flags & DIRECT_TO) && icaos.includes(fixIcaoOf(def.leg))) {
          found.push({ segment: segment.segmentIndex, leg });
        }
      });
    }
    return found[Math.max(0, found.length - 1 - direct.again)];
  }

  /**
   * Has fms fly direct to a leg of its flight plan, on course, undefined
   * for none. Without advanced VNAV, as in the G1000, it would start a
   * vertical Direct-To with it a moment later, which deletes the altitudes
   * before its own and changes the descent, unlike a load: so it does as
   * with advanced VNAV, where it doesn't.
   * @param {Fms} fms
   * @param {number} segment
   * @param {number} leg
   * @param {number | undefined} course
   */
  function directToLeg(fms, segment, leg, course) {
    const vnav = /** @type {{ isAdvancedVnav: boolean }} */ (fms);
    const advanced = vnav.isAdvancedVnav;
    vnav.isAdvancedVnav = true;
    try {
      fms.createDirectToExisting(segment, leg, course);
    } finally {
      vnav.isAdvancedVnav = advanced;
    }
  }

  // ---- The avionics' flight plan, for the pilot log -------------------------

  // The legs that end at the fix they name. Others may name the one they
  // start from, as a procedure turn does.
  const TO_FIX = [LEG.IF, LEG.TF, LEG.DF, LEG.CF, LEG.AF, LEG.RF];
  // The legs flown by hand until ATC says otherwise, on a course or heading.
  const BY_HAND = [LEG.FM, LEG.VM];
  // LegDefinitionFlags.MissedApproach: the legs after the runway.
  const MISSED = sdk.LegDefinitionFlags
    ? sdk.LegDefinitionFlags.MissedApproach
    : 2;
  // What a point is marked with in the pilot log: the avionics hold there,
  // turn there for a procedure turn, or are vectored to it.
  const HOLD = "h";
  const TURN = "t";
  const VECTORS = "v";
  // At most this long, as routeserver's MaxPlan, which
  // contract_internal_test.go checks: some 100 points not of the route.
  const PLAN_TEXT_MAX = 3072;
  // An approach's name is cut after this.
  const APPROACH_NAME_MAX = 40;
  // As PLAN_TEXT_MAX, of the SID, the STAR and the limits, some 60 of those,
  // within routeserver's MaxProcedures, and what their names are cut after: a
  // chart's have 7 at most.
  const PROCEDURES_TEXT_MAX = 640;
  const PROCEDURE_NAME_MAX = 12;
  // A fix a chart shows, as SimBrief's plans have them, see charted in
  // ofp.go: not a runway's, nor one made up of a radial and a distance.
  const CHARTED = /^([A-Z]{1,5}|[A-Z]{2}\d{3})$/;
  // A runway's name.
  const RUNWAY_NAME = /^0?([1-9]|[12]\d|3[0-6])([LRCWAB]?)$/;
  // A point whose position isn't known in this many reads in a row: the
  // pilot log is SkyDemon's until it is.
  const NOWHERE_READS = 5;

  // The framework's AltitudeRestrictionType and SpeedRestrictionType, whose
  // values are the same, by what the text has for each: at, at or over, at or
  // under, and of altitudes between two.
  const BETWEEN = 4;
  /** @type {Record<number, string>} */
  const LIMIT_KINDS = { [AT]: "a", 2: "o", 3: "u", [BETWEEN]: "b" };
  // No limit is outside of these, in ft and kt: such data are none.
  const LIMIT_FT = [10, 60000];
  const LIMIT_KT = [40, 400];
  // From here on the avionics show a chart's altitudes as flight levels, see
  // FmsUtils.displayAltitudeAsFlightLevel: its data don't tell which are.
  const LEVELS_FT = 18000;
  // FixTypeFlags.MAP, the missed approach point.
  const MISSED_POINT = 4;

  /** The sim's kind of facility of an ICAO string, undefined for a runway. */
  function facilityTypeOf(icao) {
    const T = sdk.FacilityType;
    return {
      A: T.Airport,
      N: T.NDB,
      U: T.USR,
      V: T.VOR,
      W: T.Intersection,
    }[icao.charAt(0)];
  }

  /** icao where it is a VOR's, else "". */
  function vorIcao(/** @type {string} */ icao) {
    return facilityTypeOf(icao) === sdk.FacilityType.VOR ? icao : "";
  }

  /** Whether leg is one of types, of an older framework maybe undefined. */
  function legIs(leg, types) {
    return leg.type !== undefined && types.includes(leg.type);
  }

  /**
   * One point of the avionics' flight plan. index is that of the route's
   * point it is, undefined for one of the avionics' only. icao is its fix,
   * at the leg that has its position: null for one where SkyDemon has it,
   * any of the route but a destination by its runway. mark: see HOLD. limits
   * are the legs to it of a SID, a STAR or an approach, see limitText.
   * @typedef {{ index?: number, icao: string, at: any, mark: string, limits?: any[] }} PlanPoint
   */

  /**
   * What readPlan has from its reads before, since the load: to is the point
   * flown to, next the route's, by its index, that was or came after it, 0
   * before the first read. past says that they flew to another point than the
   * first. destinations are the flight plan's before the approach loaded and
   * since, those left out where the avionics put them before it.
   * @typedef {{ to: number, next: number, past: boolean, destinations: Set<string> }} PlanBefore
   */

  /**
   * Which of the list's points are those of the SID or of the STAR, from at
   * to end, counted from the start, 0: of one without any, e.g. a SID of
   * vectors alone, the next to come.
   * @typedef {{ at: number, end: number }} PlanSpan
   */

  /** Whether def is a leg of a Direct-To in the flight plan. */
  function ofDirectTo(def) {
    return !!(def.flags & DIRECT_TO);
  }

  /** The fix of each point of the route loaded, { route, plan }. */
  function fixesOf({ route, plan }) {
    const fixes = route.points.map(() => "");
    for (const p of plan.legs) {
      fixes[p.index] = icaoOf(p.fix || p.userFac);
    }
    if (plan.departure) {
      fixes[0] = icaoOf(plan.departure);
    }
    if (plan.destination) {
      fixes[fixes.length - 1] = icaoOf(plan.destination);
    }
    return fixes;
  }

  /**
   * What fms flies of the route loaded, { route, plan }, plan as resolve
   * made it: null for an empty flight plan, or another than the route's,
   * with none of its points but the start, and in an older framework that
   * doesn't tell its segments. points are its points, see
   * PlanPoint, the first always the route's, the last its destination. to
   * is the one flown to, at least 1. direct is how, "" for along the
   * flight plan, "d" by a Direct-To, "o" by one with a flight plan of its
   * own, which doesn't go on after it. approach is the first point of the
   * approach, -1 without, sid and star where the points of the segments of
   * those are, see PlanSpan, null without. A Direct-To back to the departure
   * airport ends the pilot log at the point flown to before, see was.
   *
   * ownFirst: the avionics are the G3X Touch, which makes a Direct-To to the
   * first point itself, see directToOf, not the pilot's until it flew to
   * another. For one off the route it empties the flight plan but for its
   * point: that is put into the route then, as into the flight plan the
   * others keep.
   * @param {Fms} fms
   * @param {{ route: ServerRoute, plan: any }} loaded
   * @param {boolean} ownFirst
   * @param {PlanBefore} was
   */
  function readPlan(fms, loaded, ownFirst, was) {
    const fpl = fms.getPrimaryFlightPlan();
    if (typeof fpl.segments !== "function") {
      return null;
    }
    const segments = [...fpl.segments()];
    const legs = segments.reduce(
      (all, s) => all.concat(s.legs),
      /** @type {any[]} */ ([]),
    );
    const active = legs[fpl.activeLateralLeg];
    // The G3X Touch's Direct-To off the route, not the one it makes to the
    // first point of a flight plan made on the ground.
    let off =
      ownFirst &&
      was.next > 0 &&
      !onGround() &&
      active &&
      ofDirectTo(active) &&
      legs.filter((def) => !ofDirectTo(def)).length === 1
        ? active
        : null;
    const read = off
      ? {
          points: fixesOf(loaded).map(
            /** @returns {PlanPoint} */
            (icao, index) => ({ index, icao, at: null, mark: "" }),
          ),
          to: was.next,
          direct: "",
          approach: -1,
          sid: null,
          star: null,
        }
      : pointsOf(fpl, segments, loaded, ownFirst, was);
    if (!read) {
      return null;
    }
    const { points } = read;
    let { to, direct, approach, sid, star } = read;

    // A Direct-To off the flight plan: a point put before the one flown
    // to, unless it is one of those to come. An airport ends the pilot log.
    const planner = fms.flightPlanner;
    if (planner && planner.activePlanIndex !== PRIMARY_PLAN) {
      const other = planner.getActiveFlightPlan();
      off = [...other.legs()][other.activeLateralLeg];
    }
    if (off) {
      direct = "o";
      const icao = fixIcaoOf(off.leg);
      const ahead = points.findIndex(
        (p, i) => i >= Math.max(1, to) && p.icao === icao,
      );
      if (ahead > 0) {
        to = ahead;
        off = null;
      }
    } else if (direct && to === 0) {
      // Back to the first point. On the ground, none is flown yet.
      off = onGround() ? null : { leg: { fixIcao: points[0].icao } };
      direct = off ? direct : "";
      to = was.to;
    }
    to = Math.max(1, Math.min(to, points.length - 1));
    if (off) {
      const icao = fixIcaoOf(off.leg);
      if (icao === "") {
        return null;
      }
      points.splice(to, 0, { icao, at: off, mark: "" });
      approach += approach >= to ? 1 : 0;
      const last = icao.charAt(0) === "A" ? to : Infinity;
      /** @param {PlanSpan | null} span */
      const moved = (span) => {
        const [at, end] = span
          ? [span.at, span.end].map((i) => (i >= to ? i + 1 : i))
          : [Infinity, 0];
        return at > last || !span ? null : { at, end: Math.min(end, last) };
      };
      sid = moved(sid);
      star = moved(star);
      if (last === to) {
        points.length = to + 1;
        approach = approach > to ? -1 : approach;
      }
    }
    return { points, to, direct, approach, sid, star };
  }

  /**
   * What readPlan returns, of the flight plan fpl alone, whose segments
   * those are: to is 0 for a leg to the first point.
   *
   * No points are: the legs of a Direct-To, which fly to the one before
   * them; those of a missed approach; holds and procedure turns, which mark
   * the one before them, and vectors, which mark the next; and all that end
   * at no fix. The airports the avionics put before an approach, one with
   * each loaded in flight, the destination until then, are none either until
   * they fly there, nor is one an arrival ends at, with the approach at
   * another. An approach that begins at the point before it has that one. A
   * runway is the destination, whose position it has, but a departure's the
   * start; so is the airport an arrival without one ends at.
   * @param {FlightPlan} fpl
   * @param {any[]} segments
   * @param {{ route: ServerRoute, plan: any }} loaded
   * @param {boolean} ownFirst
   * @param {PlanBefore} was
   */
  function pointsOf(fpl, segments, loaded, ownFirst, was) {
    const S = sdk.FlightPlanSegmentType;
    const destination = airportIcaoOf(fpl, "destination");
    const inApproach = planLegsOf(segments, S.Approach).length > 0;
    // The airports put before the approach, not one the pilot added there or
    // holds at. Without an approach, only the destination itself could be.
    if (!inApproach) {
      was.destinations.clear();
    }
    was.destinations.add(destination);
    const put = airportsPut(segments, was.destinations);

    const walk = new PlanWalk(loaded, destination, put);
    const { points } = walk;
    // The point flown to: one past the last for the next to come.
    let to = points.length;
    let direct = "";
    let flat = 0;
    /** @type {Map<any, PlanSpan>} */
    const spans = new Map();
    for (const segment of segments) {
      const at = points.length;
      for (const def of segment.legs) {
        const flown = flat++ === fpl.activeLateralLeg;
        if (!ofDirectTo(def)) {
          walk.add(segment, def, flown);
        } else if (flown) {
          // The G3X Touch's own to the first point isn't the pilot's.
          const own =
            ownFirst &&
            walk.target.at === 0 &&
            !was.past &&
            directToCourse(def.leg) === undefined;
          direct = walk.target.isPoint && !own ? "d" : "";
        }
        if (flown) {
          to = walk.target.at;
        }
      }
      spans.set(segment.segmentType, {
        at,
        end: Math.max(at, points.length - 1),
      });
    }

    was.past = was.past || (fpl.activeLateralLeg < flat && to > 0);
    if (destination !== "") {
      walk.push(walk.end);
    }
    if (!walk.ours) {
      return null;
    }
    return {
      points,
      to: Math.min(to, points.length - 1),
      direct,
      approach:
        inApproach && walk.approach < 0 ? points.length - 1 : walk.approach,
      sid: spans.get(S.Departure) || null,
      star: spans.get(S.Arrival) || null,
    };
  }

  /**
   * The legs of the segments of that type, without a Direct-To's.
   * @param {any[]} segments
   * @param {any} type
   * @returns {any[]}
   */
  function planLegsOf(segments, type) {
    return segments
      .filter((s) => s.segmentType === type)
      .reduce((all, s) => all.concat(s.legs), /** @type {any[]} */ ([]))
      .filter((def) => !ofDirectTo(def));
  }

  /**
   * The legs of the airports the avionics put before the approach, see
   * pointsOf: the last ones enroute and of the arrival to one of
   * destinations, see PlanBefore.
   * @param {any[]} segments
   * @param {Set<string>} destinations
   * @returns {Set<any>}
   */
  function airportsPut(segments, destinations) {
    const S = sdk.FlightPlanSegmentType;
    const put = new Set();
    for (const type of [S.Enroute, S.Arrival]) {
      const legs = planLegsOf(segments, type);
      while (
        legs.length > 0 &&
        !isHold(legs[legs.length - 1]) &&
        destinations.has(fixIcaoOf(legs[legs.length - 1].leg))
      ) {
        put.add(legs.pop());
      }
    }
    return put;
  }

  /**
   * Makes the points of pointsOf, which says what is one, from the legs of
   * the flight plan, added in their order. destination is the flight plan's,
   * and put has the legs of the airports put before its approach.
   */
  class PlanWalk {
    /**
     * @param {{ route: ServerRoute, plan: any }} loaded
     * @param {string} destination
     * @param {Set<any>} put
     */
    constructor(loaded, destination, put) {
      const fixes = fixesOf(loaded);
      const last = fixes.length - 1;
      this.put = put;
      this.start = fixes[0];
      this.destination = destination;
      // airport is the route's destination, "" where it ends at none.
      this.airport = loaded.plan.destination ? fixes[last] : "";
      const routes = destination === this.airport;
      // enroute are the route's points between its ends, used the indexes of
      // those in points, and before that of the last one.
      this.enroute = fixes
        .map((icao, index) => ({ index, icao }))
        .slice(1, this.airport ? last : undefined);
      this.used = new Set();
      this.before = 0;
      /** @type {PlanPoint[]} */
      this.points = [{ index: 0, icao: this.start, at: null, mark: "" }];
      // end is the destination, which is added last, at its runway's leg
      // where there is one; another airport than the route's has no index.
      /** @type {PlanPoint} */
      this.end = routes
        ? { index: last, icao: destination, at: null, mark: "" }
        : { icao: destination, at: {}, mark: "" };
      // approach is the first point of the approach, -1 before one.
      this.approach = -1;
      // ours: whether any is the route's but the start.
      this.ours = destination !== "" && routes;
      // started: a leg to a fix came; vectors: the next point is vectored to.
      this.started = false;
      this.vectors = false;
      // target is the point the last leg flies to, Infinity for the
      // destination, and whether it is one of the list's.
      this.target = { at: 0, isPoint: false };
    }

    /** Puts point behind the others. */
    push(/** @type {PlanPoint} */ point) {
      this.points.push(point);
      point.mark = this.vectors ? VECTORS : point.mark;
      this.vectors = false;
    }

    /**
     * Takes in def, the next leg, of segment, not a Direct-To's. flown: it is
     * the active one.
     * @param {any} segment
     * @param {any} def
     * @param {boolean} flown
     */
    add(segment, def, flown) {
      const { leg } = def;
      const pastEnd = this.target.at === Infinity;
      this.target = { at: this.points.length, isPoint: false };
      const mark = isHold(def) ? HOLD : legIs(leg, [LEG.PI]) ? TURN : "";
      const inApproach =
        segment.segmentType === sdk.FlightPlanSegmentType.Approach;
      if (def.flags & MISSED) {
        this.target.at = Infinity;
      } else if (mark) {
        this.target.at = pastEnd ? Infinity : this.points.length - 1;
        const marked = this.points[this.target.at] || this.end;
        marked.mark = marked.mark || mark;
      } else if (
        legIs(leg, BY_HAND) ||
        (inApproach && legIs(leg, [LEG.ThruDiscontinuity]))
      ) {
        this.vectors = true;
      } else if (legIs(leg, TO_FIX) && fixIcaoOf(leg) !== "") {
        this.addToFix(segment, def, flown);
        this.started = true;
      }
    }

    /**
     * add, of a leg that ends at the fix it names: to the start, the
     * destination or a point on the way.
     * @param {any} segment
     * @param {any} def
     * @param {boolean} flown
     */
    addToFix(segment, def, flown) {
      const S = sdk.FlightPlanSegmentType;
      const type = segment.segmentType;
      const icao = fixIcaoOf(def.leg);
      const isRunway = icao.charAt(0) === "R";
      const departs = type === S.Departure;
      this.target.isPoint = true;
      if (
        (departs && isRunway) ||
        (!this.started &&
          (icao === this.start || (departs && icao.charAt(0) === "A")))
      ) {
        this.target.at = 0;
      } else if (
        type === S.Destination ||
        isRunway ||
        (type === S.Arrival && icao === this.destination)
      ) {
        this.target.at = Infinity;
        this.end.at = isRunway ? def : this.end.at;
      } else {
        this.addOnTheWay(segment, def, flown);
      }
    }

    /**
     * addToFix, of a fix on the way: the point before it again, where the
     * approach begins there, none, for an airport put before the approach,
     * or the next point.
     * @param {any} segment
     * @param {any} def
     * @param {boolean} flown
     */
    addOnTheWay(segment, def, flown) {
      const S = sdk.FlightPlanSegmentType;
      const { points } = this;
      const icao = fixIcaoOf(def.leg);
      const begins = segment.segmentType === S.Approach && this.approach < 0;
      const before = points[points.length - 1];
      if (
        begins &&
        !this.vectors &&
        points.length > 1 &&
        before.icao === icao
      ) {
        this.approach = this.target.at = points.length - 1;
        // The approach's own first, as the avionics have it.
        before.limits = [def, ...(before.limits || [])];
        return;
      }
      const index = this.indexOf(icao);
      this.ours = this.ours || index !== undefined || icao === this.airport;
      const next = segment.legs[segment.legs.indexOf(def) + 1];
      if (
        index === undefined &&
        this.put.has(def) &&
        !flown &&
        !(next && ofDirectTo(next))
      ) {
        this.target.isPoint = false;
        return;
      }
      if (begins) {
        this.approach = points.length;
      }
      this.push({
        index,
        icao,
        at: index === undefined ? def : null,
        mark: "",
        limits: segment.segmentType === S.Enroute ? [] : [def],
      });
      if (index !== undefined) {
        this.used.add(index);
        this.before = index;
      }
    }

    /**
     * The index of the route's point a fix is, undefined for none: the next
     * after the one before it, else, e.g. of a fix the route has twice whose
     * first is gone, any left.
     * @param {string} icao
     */
    indexOf(icao) {
      const left = this.enroute.filter(
        (p) => p.icao === icao && !this.used.has(p.index),
      );
      const next = left.find((p) => p.index > this.before) || left[0];
      return next && next.index;
    }
  }

  /**
   * An altitude limit as the text has it: its kind, see LIMIT_KINDS, and its
   * altitude in tens of ft, of two the upper, "-" and the lower, or a flight
   * level, e.g. o500, b1200-900 or aF100; "" for none, or one with anything
   * odd in it. Rounded to 10 ft, as the data are in metres. It is a leg's, as
   * published, or its verticalData's, which tell what is a flight level.
   * @param {any} limit
   */
  function altitudeLimit({
    altDesc,
    altitude1,
    altitude2,
    displayAltitude1AsFlightLevel: level1,
    displayAltitude2AsFlightLevel: level2,
  }) {
    const altitudes = [[altitude1, level1]]
      .concat(altDesc === BETWEEN ? [[altitude2, level2]] : [])
      .map(([metres, level]) => ({
        ft: Math.round(metres / METERS_PER_FT / 10) * 10,
        level,
      }))
      .sort((a, b) => b.ft - a.ft);
    return LIMIT_KINDS[altDesc] &&
      altitudes.every(({ ft }) => ft >= LIMIT_FT[0] && ft <= LIMIT_FT[1])
      ? LIMIT_KINDS[altDesc] +
          altitudes
            .map(({ ft, level = ft >= LEVELS_FT }) =>
              level && ft % 100 === 0 ? "F" + ft / 100 : ft / 10,
            )
            .join("-")
      : "";
  }

  /**
   * A speed limit as the text has it, e.g. ku250, "" as altitudeLimit's, and
   * for a Mach number, far below any in kt.
   */
  function speedLimit(speedDesc, speed) {
    const kt = Math.round(speed);
    return speedDesc !== BETWEEN &&
      LIMIT_KINDS[speedDesc] &&
      kt >= LIMIT_KT[0] &&
      kt <= LIMIT_KT[1]
      ? "k" + LIMIT_KINDS[speedDesc] + kt
      : "";
  }

  /**
   * The limits at the point def, a leg of a SID, a STAR or an approach, ends
   * at, as a chart has them, see altitudeLimit and speedLimit, "" for none:
   * those published, unless the pilot changed them in the avionics. advanced:
   * these are the G3000, whose verticalData is as published until then. The
   * G1000 and the G3X Touch hold any altitude as At, of two the lower, and
   * none of a SID, nor one before a Direct-To. Not what no chart has as a
   * limit: the glide path's altitude at the missed approach point, and those
   * of the points the avionics make up for a visual approach.
   * @param {any} def
   * @param {boolean} advanced
   */
  function limitText(def, advanced) {
    const { leg } = def;
    const held = def.verticalData || {};
    if (leg.fixTypeFlags & MISSED_POINT || /^[SU]/.test(fixIcaoOf(leg))) {
      return "";
    }
    const chart = altitudeLimit(leg);
    const own = altitudeLimit(held);
    const made = altitudeLimit({
      altDesc: AT,
      altitude1: leg.altDesc === BETWEEN ? leg.altitude2 : leg.altitude1,
    });
    const changed = advanced || chart === "" || own !== made;
    return (
      (own !== "" && changed ? own : chart) +
      (speedLimit(held.speedDesc, held.speed) ||
        speedLimit(leg.speedRestrictionDesc, leg.speedRestriction))
    );
  }

  /** text without what parts the plugin's texts, cut after most. */
  function plainName(text, most) {
    return String(text)
      .replace(/[^ -}]|_/g, " ")
      .slice(0, most);
  }

  /** The ident of the fix leg ends at, "" for none a chart shows. */
  function chartedFix(leg) {
    const ident =
      leg && legIs(leg, TO_FIX) ? fixIcaoOf(leg).substring(7).trim() : "";
    return CHARTED.test(ident) ? ident : "";
  }

  /** A runway's name of two digits, e.g. 08L, "" for none, e.g. of all. */
  function runwayText(name) {
    const m = RUNWAY_NAME.exec(String(name).trim());
    return m ? m[1].padStart(2, "0") + m[2] : "";
  }

  /**
   * What the avionics know of the SID loaded into fpl, or, with arrives, of
   * the STAR, null without one: its name, the fix by which the pilot picks
   * its transition, where a SID ends and a STAR begins, also without a
   * transition, and its runway, "" for those not known. A STAR to all runways
   * has the one of the approach to its airport. facilityOf gives the airport's
   * facility by its ICAO string, null while it isn't known.
   * @param {FlightPlan} fpl
   * @param {boolean} arrives
   * @param {(icao: string) => any} facilityOf
   */
  function procedureOf(fpl, arrives, facilityOf) {
    const details = fpl.procedureDetails || {};
    const kind = arrives ? "arrival" : "departure";
    const index = details[kind + "Index"];
    if (!(index >= 0)) {
      return null;
    }
    const destination = airportIcaoOf(fpl, "destination");
    const icao =
      fixIcaoOf({
        fixIcao: details[kind + "FacilityIcao"],
        fixIcaoStruct: details[kind + "FacilityIcaoStruct"],
      }) || (arrives ? destination : airportIcaoOf(fpl, "origin"));
    const fac = icao !== "" ? facilityOf(icao) : null;
    const loaded = (fac && fac[kind + "s"] && fac[kind + "s"][index]) || {};
    const transition = (loaded.enRouteTransitions || [])[
      details[kind + "TransitionIndex"]
    ];
    const onto = (loaded.runwayTransitions || [])[
      details[arrives ? "arrivalRunwayTransitionIndex" : "departureRunwayIndex"]
    ];
    const legs =
      [transition, { legs: loaded.commonLegs }, onto]
        .map((part) => (part && part.legs) || [])
        .find((part) => part.length > 0) || [];
    const name = String((transition && transition.name) || "").trim();
    const nameOf = (runway) => runwayText(runway && runway.designation);
    return {
      name: plainName(loaded.name || "", PROCEDURE_NAME_MAX).trim(),
      fix: CHARTED.test(name)
        ? name
        : chartedFix(arrives ? legs[0] : legs[legs.length - 1]),
      runway:
        nameOf(arrives ? details.arrivalRunway : details.originRunway) ||
        runwayText(
          onto && onto.runwayNumber + RUNWAY_LETTERS[onto.runwayDesignation],
        ) ||
        (arrives && icao === destination
          ? nameOf(details.destinationRunway)
          : ""),
    };
  }

  /**
   * Tells the EFB app's pilot log what the avionics fly, once that is no
   * longer the route as loaded: its points and the one flown to, as one
   * text the route plugin sends with each request, see pollUrl, and
   * SkyDemonConnect hands on, see routeserver.PlanParam. The EFB app reads
   * it, see planOf there. "" says that the pilot log is SkyDemon's. Beside it
   * goes what SID and STAR it has, and the limits there, see procedures.
   *
   * It is compared with the flight plan as it was right after the load, not
   * with SkyDemon's points: the avionics leave out doubled fixes, and may
   * refuse some.
   */
  class AvionicsPlan {
    /** @param {boolean} ownFirst see readPlan */
    constructor(ownFirst) {
      this.ownFirst = ownFirst;
      /** @type {{ route: ServerRoute, plan: any } | null} */
      this.loaded = null;
      // The points as loaded, and whether they, or the way to them, were
      // changed since.
      this.asLoaded = "";
      this.changed = false;
      /** @type {PlanBefore} */
      this.was = { to: 1, next: 0, past: false, destinations: new Set() };
      // The last text, and the reads in a row without a position of each
      // point.
      // procedures is the text of the SID and the STAR in it, told beside it,
      // "" without: the flight plan's own text can't have them, as an EFB app
      // from before them takes none with anything it doesn't know. See
      // proceduresText, and limitsText for what follows them, which one from
      // before that leaves unread.
      this.told = "";
      this.procedures = "";
      // approach is approachText's, final finalOf's, also without a route of
      // ours loaded.
      this.approach = "";
      /** @type {ApproachFinal | null} */
      this.final = null;
      // flown is what was read of it last, see readPlan, null for nothing.
      /** @type {ReturnType<typeof readPlan>} */
      this.flown = null;
      this.nowhere = 0;
      /** @type {Map<string, any>} */
      this.facilities = new Map();
      this.tries = new LookupTries();
      this.failed = false;
    }

    /**
     * Follows loaded, just loaded into fms.
     * @param {Fms} fms
     * @param {{ route: ServerRoute, plan: any }} loaded
     */
    follow(fms, loaded) {
      this.loaded = loaded;
      this.asLoaded = "";
      this.changed = false;
      this.was = { to: 1, next: 0, past: false, destinations: new Set() };
      this.told = "";
      this.procedures = "";
      this.nowhere = 0;
      try {
        this.asLoaded = this.signature(this.read(fms));
      } catch (e) {
        this.fails(e);
      }
    }

    /**
     * The text of now: the last one still while a load runs, as loading
     * says, or the flight plan is being changed, see changing. Never fails.
     * @param {Fms | null} fms
     * @param {() => boolean} loading
     * @param {() => boolean} busy
     */
    text(fms, loading, busy) {
      try {
        if (fms && !loading() && !changing(fms, busy)) {
          this.approach = this.approachNow(fms);
          this.told = this.loaded ? this.now(fms) : this.told;
        }
      } catch (e) {
        this.told = "";
        this.procedures = "";
        this.flown = null;
        this.fails(e);
      }
      return this.told;
    }

    /**
     * The way ahead of fms by the last read, for NextVor: its VORs by their
     * ICAO, to the point flown to alone where the avionics don't go on after
     * it. null without a route of ours, or with an approach loaded.
     * @param {Fms | null} fms
     * @returns {ReturnType<NextVor["way"]>}
     */
    wayAhead(fms) {
      const { flown, loaded } = this;
      if (!fms || !flown || !loaded || !fms.hasPrimaryFlightPlan()) {
        return null;
      }
      const fpl = fms.getPrimaryFlightPlan();
      if (flown.approach >= 0 || loadedApproach(fpl) || visualRunway(fpl)) {
        return null;
      }
      const { points, to, direct } = flown;
      return {
        to,
        points: points
          .slice(0, direct === "o" ? to + 1 : undefined)
          .map(({ icao, index }) => {
            const of =
              index === undefined ? undefined : loaded.route.points[index];
            return { at: of || null, of, icao: vorIcao(icao) };
          }),
      };
    }

    /** approachText's, "" should it not be read, and final. */
    approachNow(fms) {
      this.final = null;
      try {
        const on = approachOn(fms, this);
        const name = on && on.approach ? this.nameOf(on.approach).trim() : "";
        this.final = on && finalOf(fms, on, name);
        return approachText(fms, on, this.final, this);
      } catch (e) {
        this.fails(e);
        return "";
      }
    }

    /**
     * procedures and behind them the approach, as the fifth part, which an EFB
     * app from before it leaves unread, "" for neither.
     */
    proceduresTold() {
      const { procedures, approach } = this;
      const parts = procedures.split("~");
      return approach
        ? [0, 1, 2, 3]
            .map((i) => parts[i] || "")
            .concat(approach)
            .join("~")
        : procedures;
    }

    fails(e) {
      if (!this.failed) {
        this.failed = true;
        console.error(
          "[SkyDemonConnect] flight plan not read for the pilot log: " +
            errorText(e),
        );
      }
    }

    read(fms) {
      const { was } = this;
      const read =
        this.loaded && fms.hasPrimaryFlightPlan()
          ? readPlan(fms, this.loaded, this.ownFirst, was)
          : null;
      if (read) {
        const next = read.points.slice(read.to).find((p) => p.index);
        was.to = read.to;
        was.next = next && next.index ? next.index : was.next;
      }
      this.flown = read;
      return read;
    }

    /** What of read's result a change of the pilot's changes. */
    signature(read) {
      return read
        ? read.points
            .map((p) => (p.index === undefined ? p.icao : p.index) + p.mark)
            .concat(read.approach >= 0 ? "approach" : [])
            .join(",")
        : "";
    }

    now(fms) {
      const read = this.read(fms);
      const procedures = read ? this.proceduresText(fms, read) : "";
      if (!read || !this.loaded) {
        this.procedures = "";
        return "";
      }
      // A SID or a STAR counts also without a point of its own.
      if (
        read.direct ||
        procedures !== "" ||
        this.signature(read) !== this.asLoaded
      ) {
        this.changed = true;
      }
      if (!this.changed) {
        return "";
      }
      const points = [];
      /** @type {{ from: number, to: number } | null} */
      let run = null;
      for (const p of read.points) {
        if (p.index !== undefined && !p.at && !p.mark) {
          if (run && run.to === p.index - 1) {
            run.to = p.index;
          } else {
            run = { from: p.index, to: p.index };
            points.push(run);
          }
          continue;
        }
        run = null;
        const text = this.pointText(fms, p);
        if (text === "") {
          this.nowhere++;
          if (this.nowhere < NOWHERE_READS) {
            return this.told;
          }
          this.procedures = procedures;
          return "";
        }
        points.push(text);
      }
      this.nowhere = 0;
      const text = [
        this.loaded.route.id,
        read.to,
        read.direct,
        read.approach < 0
          ? ""
          : read.approach + "_" + this.approachName(fms).trim(),
      ]
        .concat(
          points.map((p) =>
            typeof p === "string"
              ? p
              : p.from === p.to
                ? String(p.from)
                : p.from + "-" + p.to,
          ),
        )
        .join("~");
      const fits = text.length <= PLAN_TEXT_MAX;
      this.procedures = fits
        ? this.limitsText(fms, read, procedures)
        : procedures;
      return fits ? text : "";
    }

    /**
     * procedures, proceduresText's, with the limits of read's points, see
     * limitText, each after its point's number, e.g.
     * 9f2c~~~3b1200-900ku250_4o500. Without them all should they be too long
     * or not be read: a point without one alone would read as free of any.
     */
    limitsText(fms, read, procedures) {
      try {
        const { isAdvancedVnav } = /** @type {{ isAdvancedVnav?: boolean }} */ (
          fms
        );
        const limits = read.points
          .map((p, i) => {
            const limit = (p.limits || [])
              .map((def) => limitText(def, isAdvancedVnav === true))
              .find((text) => text !== "");
            return limit ? i + limit : "";
          })
          .filter((text) => text !== "")
          .join("_");
        const text =
          (procedures || (this.loaded && this.loaded.route.id) + "~~") +
          "~" +
          limits;
        return limits !== "" && text.length <= PROCEDURES_TEXT_MAX
          ? text
          : procedures;
      } catch (e) {
        this.fails(e);
        return procedures;
      }
    }

    /**
     * The SID and the STAR loaded, of read, readPlan's, as text, "" for
     * neither or should they not be read: the route's ID, then of each,
     * nothing for none, else its points, see PlanSpan, and what procedureOf
     * knows of it, e.g. 9f2c~1_3_LAVAA5_BBBBB_10R~, the fix and the name
     * once their airport's data are there.
     */
    proceduresText(fms, read) {
      try {
        const fpl = fms.getPrimaryFlightPlan();
        const parts = [read.sid, read.star].map((span, arrives) => {
          const p =
            span &&
            procedureOf(fpl, arrives === 1, (icao) =>
              this.facilityOf(fms, icao),
            );
          return p
            ? [span.at, span.end, p.name, p.fix, p.runway].join("_")
            : "";
        });
        const text = parts.some((p) => p !== "")
          ? [this.loaded && this.loaded.route.id].concat(parts).join("~")
          : "";
        return text.length <= PROCEDURES_TEXT_MAX ? text : "";
      } catch (e) {
        this.fails(e);
        return "";
      }
    }

    /**
     * p, a point of readPlan's, as the text has it: a point of the route by
     * its index, any other by its name after a dot, then its position, but
     * for a point of the route as SkyDemon has it, and its mark. "" for one
     * without a position yet.
     */
    pointText(fms, p) {
      const name =
        p.index === undefined ? "." + p.icao.substring(7).trim() : p.index;
      const mark = p.mark ? "_" + p.mark : "";
      if (!p.at) {
        return name + mark;
      }
      const at = this.positionOf(fms, p);
      return at
        ? name + "_" + at.lat.toFixed(4) + "_" + at.lon.toFixed(4) + mark
        : "";
    }

    /**
     * Where p is: where the avionics calculated its leg's end, else as the
     * leg has it, which legs on the way don't, else its facility.
     */
    positionOf(fms, p) {
      const known = (lat, lon) =>
        Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)
          ? { lat, lon }
          : null;
      const { endLat, endLon } = p.at.calculated || {};
      const leg = p.at.leg || {};
      const at = known(endLat, endLon) || known(leg.lat, leg.lon);
      if (at) {
        return at;
      }
      const fac = this.facilityOf(fms, p.icao);
      return fac ? known(fac.lat, fac.lon) : null;
    }

    /**
     * The sim's facility of icao once it answered, null before, and where it
     * has none: looked up once, but again where the sim didn't answer, see
     * LookupTries.
     */
    facilityOf(fms, icao) {
      const type = facilityTypeOf(icao);
      if (
        !this.facilities.has(icao) &&
        type !== undefined &&
        fms.facLoader &&
        this.tries.due(icao)
      ) {
        this.facilities.set(icao, null);
        within(facility(fms.facLoader, type, icao), SEARCH_MS)
          .then((fac) => this.facilities.set(icao, fac))
          .catch((e) => {
            this.facilities.delete(icao);
            this.tries.fail(icao);
            console.log(
              "[SkyDemonConnect] " +
                icao +
                " of the flight plan not looked up: " +
                errorText(e),
            );
          });
      }
      return this.facilities.get(icao) || null;
    }

    /**
     * The name of the approach loaded, as the avionics show it, "" until
     * its airport's data are there, or should they not tell it.
     */
    approachName(fms) {
      try {
        const F = garmin && garmin.FmsUtils;
        const fpl = fms.getPrimaryFlightPlan();
        const icao = airportIcaoOf(fpl, "destination");
        const at = F && icao !== "" ? this.facilityOf(fms, icao) : null;
        const approach = at && F.getApproachFromPlan(fpl, at);
        return approach ? this.nameOf(approach) : "";
      } catch (e) {
        this.fails(e);
        return "";
      }
    }

    /** The name of approach as the avionics show it, "" without their names. */
    nameOf(approach) {
      const F = garmin && garmin.FmsUtils;
      return F
        ? plainName(
            // It joins "RNAV" and "GPS" or "RNP", which they show apart.
            F.getApproachNameAsString(approach).replace(
              /^RNAV(?=GPS|RNP)/,
              "RNAV ",
            ),
            APPROACH_NAME_MAX,
          )
        : "";
    }
  }

  // ---- The approach loaded, for the EFB app's card ---------------------------

  // The approaches flown by a NAV radio, of the sim's ApproachType, by what
  // the text calls the station, BC a localizer's back course, and those by GPS
  // alone.
  /** @type {Record<number, string>} */
  const RADIO_APPROACHES = {
    2: "VOR",
    4: "ILS",
    5: "LOC",
    6: "SDF",
    7: "LDA",
    8: "VOR",
    11: "BC",
  };
  const GPS_APPROACHES = [1, 10];
  // Those with a glidepath, where their localizer has one.
  const GLIDEPATHS = ["ILS", "LDA", "SDF"];
  // FixTypeFlags.FAF, the final approach fix, and VorType.ILS, a localizer.
  const FINAL_FIX = 8;
  const LOCALIZER = 6;
  // At most this long: MaxProcedures has room for it behind
  // PROCEDURES_TEXT_MAX, as contract_internal_test.go checks.
  const APPROACH_TEXT_MAX = 256;
  const HOLDS = [LEG.HM, LEG.HA, LEG.HF];
  // The legs that end at an altitude, and the restrictions to climb to, At
  // and AtOrAbove.
  const TO_ALTITUDE = [LEG.CA, LEG.FA, LEG.VA];
  const CLIMBS = [AT, 2];
  // What a glidepath's angle and a hold's leg, in minutes or NM, are within.
  const GLIDEPATH_DEG = [2, 10];
  const HOLD_LEG_MAX = 30;

  /**
   * The published approach loaded into fpl, by its airport and its index
   * there, null for none, nor for the avionics' own visual one: not by the
   * destination, which the pilot may change after. The G3X Touch
   * keeps its own in the flight plan's data, one not activated yet apart.
   * @param {FlightPlan} fpl
   * @returns {{ icao: string, index: number } | null}
   */
  function loadedApproach(fpl) {
    const data = (key) =>
      typeof fpl.getUserData === "function"
        ? /** @type {any} */ (fpl.getUserData(key))
        : undefined;
    const details = fpl.procedureDetails || {};
    const { approachIndex } = details;
    const loaded = data("g3x_loaded_approach");
    const flown = data("vfr_approach_data");
    if (!(approachIndex >= 0) && loaded) {
      return {
        icao: fixIcaoOf({
          fixIcao: loaded.airportIcao,
          fixIcaoStruct: loaded.airportIcaoStruct,
        }),
        index: loaded.approachIndex,
      };
    }
    const index =
      approachIndex >= 0 ? approachIndex : flown && flown.approachIndex;
    const icao = fixIcaoOf({
      fixIcao: details.approachFacilityIcao,
      fixIcaoStruct: details.approachFacilityIcaoStruct,
    });
    return index >= 0
      ? { icao: icao || airportIcaoOf(fpl, "destination"), index }
      : null;
  }

  /**
   * The runway of the avionics' own visual approach in fpl, by its name of two
   * digits, "" for none: an older framework tells it alone. It stays there as
   * the pilot changes the destination, so none but of an approach there.
   * @param {FlightPlan} fpl
   */
  function visualRunway(fpl) {
    const { approachFacilityIcao, approachFacilityIcaoStruct } =
      fpl.procedureDetails || {};
    const icao = fixIcaoOf({
      fixIcao: approachFacilityIcao,
      fixIcaoStruct: approachFacilityIcaoStruct,
    });
    if (
      typeof fpl.getUserData !== "function" ||
      icao === "" ||
      icao !== airportIcaoOf(fpl, "destination")
    ) {
      return "";
    }
    const { runwayDesignation = "" } =
      /** @type {any} */ (fpl.getUserData("visual_approach_data")) || {};
    return runwayText(runwayDesignation || fpl.getUserData("visual_approach"));
  }

  /**
   * How far fms is on the approach in fpl, as its own flight phase has it, see
   * Fms.updateFlightPhase: "a" before the leg to the final approach fix, "f"
   * on it, "p" past it, "m" on the missed approach. The last such leg, as a
   * Direct-To to the fix flies to a copy.
   * @param {Fms} fms
   * @param {FlightPlan} fpl
   */
  function approachPhase(fms, fpl) {
    const planner = fms.flightPlanner;
    if (planner && planner.activePlanIndex !== PRIMARY_PLAN) {
      return "a";
    }
    let before = 0;
    for (const { segmentType, legs } of fpl.segments()) {
      const at = fpl.activeLateralLeg - before;
      if (segmentType === sdk.FlightPlanSegmentType.Approach && legs.length) {
        const fix = legs
          .map((d) => !!(d.leg.fixTypeFlags & FINAL_FIX) && !(d.flags & MISSED))
          .lastIndexOf(true);
        return at <= 0
          ? "a"
          : legs[Math.min(at, legs.length - 1)].flags & MISSED
            ? "m"
            : fix < 0 || at < fix
              ? "a"
              : at === fix
                ? "f"
                : "p";
      }
      before += legs.length;
    }
    return "a";
  }

  /** A magnetic course as the text has it, e.g. 079, "" for none. */
  function courseText(deg) {
    return deg >= 0 && deg <= 360
      ? String(Math.round(deg) % 360 || 360).padStart(3, "0")
      : "";
  }

  /** The ident of a facility's ICAO string, "" for one the text can't have. */
  function identText(icao) {
    const ident = icao.substring(7).trim();
    return /^[A-Z0-9]{1,8}$/.test(ident) ? ident : "";
  }

  /**
   * The altitude leg, one of a missed approach, climbs to, in tens of ft: 0
   * without one, null for one that isn't to climb to, at or below or between
   * two.
   */
  function climbOf(leg) {
    const ft = Math.round(leg.altitude1 / METERS_PER_FT / 10) * 10;
    if (!(ft >= LIMIT_FT[0] && ft <= LIMIT_FT[1])) {
      return 0;
    }
    if (legIs(leg, TO_ALTITUDE) || CLIMBS.includes(leg.altDesc)) {
      return ft / 10;
    }
    return LIMIT_KINDS[leg.altDesc] ? null : 0;
  }

  /**
   * The missed approach of legs as the text's parts: the altitude it first
   * climbs to, in tens of ft, the points it flies to before its hold, and that:
   * its fix, its inbound course, L or R for its turns, its leg in tenths of a
   * minute or an NM and its altitude, each left out where not known.
   * @param {any[]} legs
   */
  function missedParts(legs) {
    const first = legs.map(climbOf).find((ft) => ft !== 0);
    const last = legs.findIndex((leg) => legIs(leg, HOLDS));
    const points = (last < 0 ? legs : legs.slice(0, last))
      .filter((leg) => legIs(leg, TO_FIX) && fixIcaoOf(leg).charAt(0) !== "R")
      .map((leg) => identText(fixIcaoOf(leg)))
      .filter((ident, i, all) => ident !== "" && ident !== all[i - 1]);
    const leg = legs[last];
    const fix = leg ? identText(fixIcaoOf(leg)) : "";
    if (fix === "") {
      return [first || "", points.join("."), ""];
    }
    if (points[points.length - 1] === fix) {
      points.pop();
    }
    const long = leg.distanceMinutes
      ? leg.distance
      : leg.distance / METERS_PER_NM;
    const to = legs[last - 1];
    const hold = [
      fix,
      leg.trueDegrees ? "" : courseText(leg.course),
      ["", "L", "R"][leg.turnDirection] || "",
      long > 0 && long < HOLD_LEG_MAX
        ? Math.round(long * 10) + (leg.distanceMinutes ? "m" : "n")
        : "",
      climbOf(leg) ||
        (to && fixIcaoOf(to) === fixIcaoOf(leg) && climbOf(to)) ||
        "",
    ];
    return [first || "", points.join("."), hold.join(".")];
  }

  /**
   * The station that approach, of airport, is flown by, with its course and
   * glidepath, those known, as the text has them: null without one, or where
   * the avionics' data name another or none. The avionics tune the same, see
   * ApproachUtils.getReferenceFacility. The localizer's figures are its own in
   * MSFS 2024, else those of the runway, of the same frequency.
   * @param {any} approach
   * @param {any} airport
   * @param {(icao: string) => any} facilityOf
   */
  function stationOf(approach, airport, facilityOf) {
    const kind = RADIO_APPROACHES[approach.approachType];
    const legs = approach.finalLegs;
    const at = legs.findIndex((leg) => leg.fixTypeFlags & FINAL_FIX);
    const icao =
      kind && at >= 0
        ? fixIcaoOf({
            fixIcao: legs[at].originIcao,
            fixIcaoStruct: legs[at].originIcaoStruct,
          })
        : "";
    const station = icao.charAt(0) === "V" ? facilityOf(icao) : null;
    const mhz = station ? station.freqMHz : 0;
    const isVor = kind === "VOR";
    if (
      !(mhz >= NAV_MIN_MHZ && mhz < NAV_MAX_MHZ) ||
      (!isVor && station.type !== LOCALIZER)
    ) {
      return null;
    }
    const tuned = [kind, navText(mhz), identText(icao)];
    if (isVor) {
      const on = legs[at + 1];
      const known = on && legIs(on, [LEG.CF]) && !on.trueDegrees;
      return tuned.concat(known ? courseText(on.course) : "", "");
    }
    const R = sdk.RunwayUtils;
    const end =
      R && typeof R.matchOneWayRunway === "function"
        ? R.matchOneWayRunway(
            airport,
            approach.runwayNumber,
            approach.runwayDesignator,
          )
        : null;
    const ils =
      [station.ils, end && end.ilsFrequency].find(
        (of) => of && Math.abs(of.freqMHz - mhz) < FREQ_TOLERANCE_MHZ,
      ) || {};
    const deg = ils.glideslopeAngle;
    return tuned.concat(
      courseText(ils.localizerCourse),
      ils.hasGlideslope &&
        GLIDEPATHS.includes(kind) &&
        deg >= GLIDEPATH_DEG[0] &&
        deg < GLIDEPATH_DEG[1]
        ? deg.toFixed(1)
        : "",
    );
  }

  /**
   * The approach loaded, as approachText and finalOf take it, null for none,
   * or one whose airport isn't known yet: in fpl, airport's, its ICAO icao,
   * flown by station, see stationOf; of the avionics' own visual one only
   * its runway, visual, "" of the others.
   * @typedef {{ fpl: FlightPlan, visual: string, icao: string, airport: any, approach: any, station: string[] | null }} ApproachOn
   */

  /**
   * @param {Fms} fms
   * @param {{ facilityOf(fms: Fms, icao: string): any }} plan
   * @returns {ApproachOn | null}
   */
  function approachOn(fms, plan) {
    const fpl = fms.hasPrimaryFlightPlan() ? fms.getPrimaryFlightPlan() : null;
    const loaded = fpl && loadedApproach(fpl);
    const visual = fpl && !loaded ? visualRunway(fpl) : "";
    const none = { airport: null, approach: null, station: null };
    if (fpl && visual) {
      const icao = airportIcaoOf(fpl, "destination");
      return Object.assign({ fpl, visual, icao }, none);
    }
    if (!fpl || !loaded || !loaded.icao) {
      return null;
    }
    const facilityOf = (icao) => plan.facilityOf(fms, icao);
    const airport = facilityOf(loaded.icao);
    const approach = airport && (airport.approaches || [])[loaded.index];
    const station = approach && stationOf(approach, airport, facilityOf);
    return approach
      ? { fpl, visual: "", icao: loaded.icao, airport, approach, station }
      : null;
  }

  /**
   * The final of the approach on, called name, for the heading bug, see
   * HeadingBug.atFinal: from its final approach fix, the last one, as a
   * Direct-To to it flies to a copy, to the end of its last leg before the
   * missed approach. Its course is the station's, of a back course the way
   * flown, not its front course, else that of the leg after the fix, as the
   * avionics worked it out: null without either, nor without such legs, e.g.
   * of one without a fix, or while they aren't worked out. UNCONFIRMED: that
   * the avionics' own visual approach has them, which the framework builds
   * so.
   * @param {Fms} fms
   * @param {ApproachOn} on
   * @param {string} name
   * @returns {ApproachFinal | null}
   */
  function finalOf(fms, { fpl, visual, icao, station }, name) {
    for (const { segmentType, legs } of fpl.segments()) {
      if (segmentType !== sdk.FlightPlanSegmentType.Approach) {
        continue;
      }
      const flown = legs.filter((d) => !(d.flags & MISSED));
      const fix = flown
        .map((d) => !!(d.leg.fixTypeFlags & FINAL_FIX))
        .lastIndexOf(true);
      const [from, on, last] = [fix, fix + 1, flown.length - 1].map(
        (i) => /** @type {any} */ ((flown[i] && flown[i].calculated) || {}),
      );
      const at = { lat: from.endLat, lon: from.endLon };
      const end = { lat: last.endLat, lon: last.endLon };
      const [kind, , , said] = station || ["", "", "", ""];
      const back = kind === "BC" ? 180 : 0;
      const magnetic = said
        ? heading360(Number(said) + back)
        : back
          ? NaN
          : Number(on.initialDtk);
      const lengthM = distanceM(at.lat, at.lon, end.lat, end.lon);
      return fix >= 0 && lengthM > 0 && Number.isFinite(magnetic)
        ? {
            key: [icao, name, at.lat.toFixed(4), at.lon.toFixed(4)].join(" "),
            name: visual ? "visual " + visual : name,
            at,
            course: initialCourse(at, end),
            lengthM,
            magnetic: Math.round(magnetic) % 360 || 360,
            missed: approachPhase(fms, fpl) === "m",
          }
        : null;
    }
    return null;
  }

  /**
   * What the EFB app's card shows of the approach loaded, see approachOf
   * there, as text, "" for none, one whose airport isn't known yet or too long
   * a text, e.g.
   *
   *     nf_50.0000_8.0000_ILS_110.30_IFSW_257_3.0_80_FRANK_TAGIL.079.L.10m.400_EDFE_26_ILS 26
   *
   * What the CDI is to be on for it, n a NAV radio, g GPS, x for not known or
   * by GPS whatever it is, as the G3X Touch flies all, and approachPhase's; its
   * final approach fix, else, with x, its airport; stationOf's, or without its
   * course the final's; missedParts'; its airport, its runway, "" for a
   * circling one, and its name. Of the avionics' own visual approach, which
   * has no card, only its airport and its runway, after a v. It needs no route
   * of SkyDemon's.
   * @param {Fms} fms
   * @param {ApproachOn | null} loaded
   * @param {ApproachFinal | null} final
   * @param {{ ownFirst: boolean, positionOf(fms: Fms, p: any): { lat: number, lon: number } | null, nameOf(approach: any): string }} plan
   */
  function approachText(fms, loaded, final, plan) {
    if (!loaded) {
      return "";
    }
    const { fpl, visual, icao, airport, approach, station } = loaded;
    if (visual) {
      return (
        "va_0.0_0.0" + "_".repeat(9) + identText(icao) + "_" + visual + "_"
      );
    }
    const fix = approach.finalLegs.find((leg) => leg.fixTypeFlags & FINAL_FIX);
    const at =
      fix && plan.positionOf(fms, { at: { leg: fix }, icao: fixIcaoOf(fix) });
    const [kind, mhz, ident, course, path] = station || ["", "", "", "", ""];
    // Of a back course the text has the front one, which finalOf turned.
    const flown = final && kind !== "BC" ? courseText(final.magnetic) : "";
    const needs =
      !at || plan.ownFirst
        ? "x"
        : station
          ? "n"
          : GPS_APPROACHES.includes(approach.approachType)
            ? "g"
            : "x";
    const { lat, lon } = at || airport;
    const text = [
      needs + approachPhase(fms, fpl),
      lat.toFixed(4),
      lon.toFixed(4),
    ]
      .concat(
        [kind, mhz, ident, course || flown, path],
        missedParts(approach.missedLegs || []),
        identText(icao),
        // Without a name of it, it is a circling one to the avionics too.
        approach.runway === ""
          ? ""
          : runwayText(
              approach.runwayNumber +
                (RUNWAY_LETTERS[approach.runwayDesignator] || ""),
            ),
        plan.nameOf(approach).trim(),
      )
      .join("_");
    return text.length <= APPROACH_TEXT_MAX ? text : "";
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
    const at = w.fixes.indexOf(fac);
    return stationText(at >= 0 ? w.route.points[at + 1] : undefined, fac);
  }

  /**
   * navaidText of fac, at p, a point of the route, undefined for none.
   * @param {ServerPoint | undefined} p
   * @param {any} fac
   */
  function stationText(p, fac) {
    const id = ident(fac);
    let name = navaidFullName(p, fac);
    if (name.length > STATION_NAME_MAX) {
      name = name.substring(0, STATION_NAME_MAX - 1).replace(/\s+$/, "") + "…";
    }
    return name ? id + " (" + name + ")" : id;
  }
  // ---- end shared: names ----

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
    const tanks = simTanks()
      .reduce((all, group) => all.concat(group), [])
      .map((t) => tankName(t.simvar));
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
      const free = sim.filter((s) => s.from.length === 0);
      const named = free.find((s) => s.point === load.name);
      if (ownNames && named) {
        named.kg += amount;
        named.from.push(load.name);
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
      const byKind = (/** @type {typeof sim} */ of) =>
        order.map((k) => of.find((s) => s.kind === k)).find(Boolean);
      // A station of its own first, else one shared, else the free one of
      // its very name, as a SkyDemon aircraft made of the sim's has them,
      // also one of no kind, e.g. "Station 3".
      const station = byKind(free) || byKind(sim) || named;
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
   * A route's fuel and payload, as one text to tell them by: see the
   * EFB app's Loader.putIn.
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
   * loadsKey as a number above 0, by which a route plugin tells the EFB
   * app the fuel and payload its set-up was to load, see
   * routeserver.SetupPlanParam: short, as each request has it.
   * @param {ServerRoute} route
   */
  function loadsNumber(route) {
    let n = 0;
    for (const c of loadsKey(route)) {
      n = (n * 31 + /** @type {number} */ (c.codePointAt(0))) % 4294967291;
    }
    return n + 1;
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

  // Why the fuel stays as it is at a stop, see CockpitSetup.keepsFuel.
  const KEPT_WHY = "Refuel at stops is off";

  /**
   * A loadPlan as the set-up, or a load again, loads it, see loadsPlan:
   * kept, its fuel where that aboard is kept, fuel null then.
   * @typedef {ReturnType<typeof loadPlan> & { kept?: ReturnType<typeof loadPlan>["fuel"] }} LoadsPlan
   */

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

    if (plan.kept) {
      const held = plan.kept.tanks.reduce(
        (sum, t) => sum + SimVar.GetSimVarValue(t.simvar, "gallons"),
        0,
      );
      out.push(
        "fuel " +
          fuelText(held, plan.kept.shown, plan.kept.lbsPerGallon, true) +
          ", kept: " +
          KEPT_WHY,
      );
    } else if (plan.fuel) {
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
   * Whether the avionics are off where they have no power, see
   * avionicsPowered: not where it only dropped, e.g. as the starter draws
   * on a weak battery, their bus still at 1 V or more, or the main bus
   * pulled down below AP_POWER_V with the avionics master switch on. With
   * the main bus up, they are off by a switch or breaker of their own.
   */
  function avionicsOff() {
    const main = powerSignal("main bus");
    const pulled =
      main >= 1 && main < AP_POWER_V && !!powerSignal("avionics master");
    return !avionicsBusSeen() && !pulled;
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
    return a && b ? courseToVor(a, b, fac) : null;
  }

  /**
   * vorLegCourse of the leg from a to b, where fac is.
   * @param {{ lat: number, lon: number }} a
   * @param {{ lat: number, lon: number }} b
   * @param {any} fac
   */
  function courseToVor(a, b, fac) {
    if (distanceM(a.lat, a.lon, b.lat, b.lon) < 1) {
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

  /**
   * A VOR and the leg to it, see vorLegs.
   * @typedef {{ mhz: number, name: string, at: { lat: number, lon: number }, course: number, magnetic: number }} VorLeg
   */

  /**
   * The VORs of w's route, in its order, for NAV1's course back to one, see
   * CourseFollow.toVor: each its frequency, ident and place, with the course,
   * true, and magnetic of the leg to it, see vorLegCourse; without one of no
   * such leg.
   * @param {SetupFor} w
   */
  function vorLegs(w) {
    /** @type {VorLeg[]} */
    const legs = [];
    for (const fac of routeNavaids(w.fixes).vors) {
      const to = vorLegCourse(w, fac);
      if (to) {
        const { course, magnetic } = to;
        const at = w.route.points[w.fixes.indexOf(fac) + 1];
        const mhz = vorMhz(fac);
        const name = ident(fac);
        legs.push({ mhz, name, at, course, magnetic });
      }
    }
    return legs;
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

  // ---- shared: runways ----
  // What follows a runway's number, by the sim's RunwayDesignator.
  const RUNWAY_LETTERS = ["", "L", "R", "C", "W", "A", "B"];
  // The runways' names: a number, or where they point, e.g. NE.
  const RUNWAY_END = /^(0?[1-9]|[12]\d|3[0-6]|[NESW]{1,2})$/;

  /** The difference of two directions in degrees, 0 to 180. */
  function degreesApart(a, b) {
    const d = Math.abs((((a - b) % 360) + 360) % 360);
    return d > 180 ? 360 - d : d;
  }

  /**
   * Where p lies by the line from at in direction course, true, in metres:
   * ahead of at along it, below 0 behind, and off, how far beside it. As on
   * a plane, for a few NM.
   * @param {{ lat: number, lon: number }} at
   * @param {number} course
   * @param {{ lat: number, lon: number }} p
   */
  function besideLine(at, course, p) {
    const rad = Math.PI / 180;
    const north = (p.lat - at.lat) * rad * EARTH_RADIUS_M;
    const east =
      (p.lon - at.lon) * rad * EARTH_RADIUS_M * Math.cos(p.lat * rad);
    const [sin, cos] = [Math.sin(course * rad), Math.cos(course * rad)];
    return {
      ahead: north * cos + east * sin,
      off: Math.abs(east * cos - north * sin),
    };
  }

  /**
   * The runways r of an airport in the sim, in both directions, i 0 its
   * primary one, those with a name: it, e.g. "08L", course, true, and where
   * p lies, in metres, start, past its beginning, and off its centre line.
   * @param {any[]} runways
   * @param {{ lat: number, lon: number }} p
   */
  function runwaySides(runways, p) {
    /** @type {{ r: any, i: number, name: string, course: number, start: number, off: number }[]} */
    const ends = [];
    for (const r of runways) {
      const letters = [r.designatorCharPrimary, r.designatorCharSecondary];
      // Its two directions, e.g. "8-26", the second the other way.
      const names = String(r.designation).split("-").slice(0, 2);
      for (const [i, name] of names.entries()) {
        if (RUNWAY_END.test(name)) {
          const course = r.direction + 180 * i;
          // From the runway's centre, which is where the sim has it.
          const centre = { lat: r.latitude, lon: r.longitude };
          const { ahead, off } = besideLine(centre, course, p);
          ends.push({
            r,
            i,
            name:
              name.replace(/^\d$/, "0$&") + (RUNWAY_LETTERS[letters[i]] || ""),
            course,
            start: ahead + r.length / 2,
            off,
          });
        }
      }
    }
    return ends;
  }
  // ---- end shared: runways ----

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

  /** The frequency of fac, a VOR, in MHz, to 10 kHz. */
  function vorMhz(/** @type {any} */ fac) {
    return Math.round(Number(fac.freqMHz) * 100) / 100;
  }

  /**
   * Whether mhz is a localizer's: 108.10 to 111.95, its tenths odd.
   * @param {number} mhz
   */
  function localizerMhz(mhz) {
    const tenths = Math.floor(mhz * 10 + 0.01);
    return tenths > 1080 && tenths < 1120 && tenths % 2 === 1;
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
   * departureCalls and airportAtis.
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
   * Which COWS DA40 the aircraft is, "NG" or "XLS", see COWS_DA40_TITLE:
   * "" for any other. read as simCount's.
   * @param {(name: string, unit: string) => any} read
   */
  function cowsDa40(read) {
    const m = COWS_DA40_TITLE.exec(String(read("TITLE", "string")));
    return m ? m[1].toUpperCase() : "";
  }

  /**
   * Whether engine i, from 1, runs. In the COWS DA40 NG the sim's flag was
   * seen to say no for minutes with the engine running, and yes with it
   * stopped: there its RPM tells, but the flag between the two, and where
   * the sim's own RPM says that this aircraft doesn't keep that L:var.
   * UNCONFIRMED in the sim: that its engine stopped has none there either;
   * else the flag tells, as elsewhere. read as simCount's.
   * @param {number} i
   * @param {(name: string, unit: string) => any} read
   */
  function engineRuns(i, read) {
    const flag = !!read("ENG COMBUSTION:" + i, "bool");
    if (cowsDa40(read) !== "NG") {
      return flag;
    }
    const rpm = Number(read(COWS_NG_RPM, "number"));
    const sims = Number(read("GENERAL ENG RPM:" + i, "rpm"));
    return rpm > RUNNING_RPM || (flag && Math.max(rpm, sims) >= STOPPED_RPM);
  }

  /**
   * Whether the aircraft's engines all stand still, at least the first
   * looked at, as the live log does.
   */
  function enginesOff() {
    const n = Math.max(1, simCount("NUMBER OF ENGINES", MAX_ENGINES));
    for (let i = 1; i <= n; i++) {
      if (engineRuns(i, (name, unit) => SimVar.GetSimVarValue(name, unit))) {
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
    com2s: {
      last: "L:SKYDEMONCONNECT_TAPPED_COM2",
      active: "L:SKYDEMONCONNECT_TAPPED_COM2_ACTIVE",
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
   * ident, if any; how is how the aircraft stands, see turnaroundText.
   * @param {ServerRoute} route
   * @param {string} how
   */
  function turnaroundWhy(route, how) {
    const at = (route.airports || [])[0] || route.points[0].ident || "";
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
      cockpitNext: true,
      cockpitBug: true,
      cockpitRefuel: true,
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
   * all the same, see CockpitSetup.loadLate, or set the altitude the
   * avionics lost, see altitudeBack. same: only its lines are new, not
   * its summary, told before, with its time.
   * @typedef {{ summary: string, lines: string[], ok: boolean, route: ServerRoute, parts: [string, string][], failed: string[], later: Promise<SetupTold | null>, again?: boolean, sim?: boolean, late?: boolean, same?: boolean }} SetupTold
   */

  /**
   * What the cockpit set-up, or a set again, last put in the aircraft:
   * its steps, by key, as read back, the airport at its start; level,
   * whether the route had an altitude; before, the values of SETUP_VARS
   * right before the set-up, by key; alone, it set up the airport alone,
   * see airportRoute; told, what a set again last said stays, by step
   * key, see sayStays; vors, the route's, see vorLegs; reread, its first
   * read again read the values, and settled, its late one is over, see
   * CockpitSetup.wentBack.
   * @typedef {{ steps: Map<string, SetupStep>, departure: any, vfr: boolean, level: boolean, before: Record<string, number>, alone: boolean, told: Map<string, string>, vors: ReturnType<typeof vorLegs>, reread: boolean, settled: boolean }} SetupApplied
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
   * departure's FIS of openAIP's, see CockpitSetup.withFis, null for none;
   * runway, the departure's the aircraft is lined up on, with HeadingBug's
   * switch on, null for none.
   * @typedef {{ route: ServerRoute, departure: any, fixes: any[], noDeparture?: string, renew?: SetupRenew, plugin?: boolean, turned?: boolean, tapped?: boolean, still?: boolean, afterAirport?: boolean, why?: string, fis?: { mhz: number, what: string, part: string, name: string, from: string } | null, runway?: LinedUp | null }} SetupFor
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
   * byGps: NAV1's course, to the runway's though the route has a VOR, see
   * courseSteps.
   * @typedef {{ key: string, want: number, set: (live: () => boolean) => Promise<unknown>, group: string, part: string, label: string, keeper: string, what: string, text: (v: number) => string, line: string, notTaken: string, result?: string, got?: number, shown?: string, back?: number, byKnob?: boolean, stepped?: boolean, near?: number, inHg?: boolean, unselected?: boolean, side?: number, follows?: { key: string, vor: string }, byGps?: boolean, over?: (v: number) => boolean }} SetupStep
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
   * payload to load, null for none, and loaded, what putting them in did
   * where that was before, see CockpitSetup.loadEarly, else null.
   * @typedef {{ w: SetupFor, now: Record<string, number>, alone: boolean, steps: SetupStep[], skipped: string[], own: { lines: string[], steps: SetupStep[] }, plan: ReturnType<typeof loadsPlan>, loaded: ReturnType<typeof loadedLine> | null }} SetupDecided
   */

  /**
   * The fuel and payload loaded before the avionics had power, see
   * CockpitSetup.loadEarly: route, whose they are; at, when, by Date.now;
   * plan and skipped, as loadsPlan has them, plan null for nothing to load;
   * back, its load's line once read back, null for none; lost, that the
   * aircraft put back its own since, see CockpitSetup.booting.
   * @typedef {{ route: ServerRoute, at: number, plan: ReturnType<typeof loadsPlan>, skipped: string[], back: { line: ReturnType<typeof loadedLine> | null } | null, lost: boolean }} EarlyLoads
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
      // the fuel and payload's own, refuelOn that of the fuel at a stop,
      // see keepsFuel. The rest is the flight's, see reset,
      // set here too for their types.
      this.on = true;
      this.loadsOn = true;
      this.refuelOn = true;
      // next: the frequency called next, on COM1's standby.
      this.next = new NextCall(this);
      // nextVor: the VOR flown to next, on NAV1's.
      this.nextVor = new NextVor(this);
      // bug: the heading bug, at takeoff and on final, with NAV1's course.
      this.bug = new HeadingBug(this);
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
     * the route is the newest again, see rearm. With them off, nothing
     * waits for the next flight either, see waitsForNext. The airport
     * alone waits on with or without a route, but for routes off, after
     * which it is looked for again, see airportRetry: only a route's own
     * set-up takes its place, see set.
     * @param {ServerRoute | null} route
     * @param {string} reason
     */
    keep(route, reason) {
      const w = this.waiting;
      const kind = route ? "" : noneKind(reason);
      if (!w) {
        if (kind === "off") {
          this.dropNext();
        }
        this.rearm(route);
        return;
      }
      const alone = airportOnly(w.route);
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
     * "For EDSB-EDDS: sent by itself at its start", "" without.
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
      // waited for; againRun: the set again running, or the altitude's, see
      // altitudeBack, which the next waits for; againSeq counts the flights and the routes that took over,
      // see forgetAgain, so that a set again queued or running then gives
      // up. See again. latest: what the set-up, or a set again, last told,
      // see attempt, null before: only its recheck tells, see recheck, also
      // once tellMore told more of it.
      // freqs: the departure's frequencies in the sim, as the set-up
      // looked them up, see frequencyList, for SkyDemonConnect's log, ""
      // before.
      /** @type {SetupTold | null} */
      this.latest = null;
      // toldLast: what the pilot was told last, latest or what was told of
      // it since, see tellRecheck and tellMore; lateLoads: the route set up
      // without its fuel and payload, with a tap after a landing before its
      // turnaround, or with the parking brake off, see brakeHolds, and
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
      // over after, see flown, 0 before one, landedAt when, by Date.now,
      // and turned whether the aircraft stands in its turnaround, as last
      // looked at, see lookPower; turnedAt: the landing whose
      // turnaround it took, see flown, and rearmedAt the one whose newest
      // route was looked at, see rearms, 0 before; legFrom: where the
      // flight flown to that landing began, the first takeoff of
      // Blocks.takeoffs from legStart on, or from Blocks.flightTakeoff,
      // whichever is later, none for a flight started in the air, see
      // flewFrom, and legRoute the ID of the route flown to that landing,
      // see afterLanding, "" for none; legNewest: the newest route as that
      // flight took off, null without, see nextFromHere, and legNoted the
      // index of that takeoff, -1 before one, see flown; flying: the ID of
      // the route the avionics took last, see flies, "" for none; legStart,
      // the next flight's first; turnText: how the aircraft stands in the
      // turnaround, see turnaroundText, as of the last look after a
      // landing, "" before; movedFor: the landing after which the
      // aircraft moved on the ground since, see moved, 0 before.
      this.landing = 0;
      /** @type {number} */
      this.landedAt = 0;
      this.turned = false;
      this.movedFor = 0;
      /** @type {string} */
      this.turnText = "";
      this.turnedAt = 0;
      this.rearmedAt = 0;
      /** @type {{ lat: number, lon: number }[]} */
      this.legFrom = [];
      /** @type {ServerRoute | null} */
      this.legNewest = null;
      this.legNoted = -1;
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
      // powerAt: when the power signals last changed, by Date.now, 0
      // before, see booting; early: the fuel and payload loaded before the
      // avionics had power, until the set-up told of them, null without,
      // see loadEarly.
      /** @type {number} */
      this.powerAt = 0;
      /** @type {EarlyLoads | null} */
      this.early = null;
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
      // route they were last asked for, "" before, arrivalRoute that
      // route, null before, and arrivalAir whether in the air, or landed
      // on the way to its end: see arrive and arrivalOf.
      this.nextFlight();
      this.next.reset();
      this.nextVor.reset();
      this.bug.reset();
      // airportAt: the landing, as landing counts them, 0 for the
      // flight's start, whose turnaround the airport where the aircraft
      // stands was looked for in, to set up without a route, see airport,
      // -1 for none yet; airportFails: its searches in a row there that
      // the sim didn't answer, 1 too where it was forgotten as SkyDemon
      // routes went off, see keep, airportWhy why the last was asked,
      // airportTap whether with a tap, which it stays as asked again, and
      // airportSearch the search running, null without, see airport;
      // turnLooked: the landing whose turnaround was looked at, see
      // turnaroundNew, 0 before.
      this.airportAt = -1;
      /** @type {number} */
      this.airportFails = 0;
      this.airportWhy = "";
      this.airportTap = false;
      /** @type {object | null} */
      this.airportSearch = null;
      this.turnLooked = 0;
      // newest: the newest route of SkyDemonConnect's last answer, null
      // without, see refreshWaiting and nextFromHere.
      /** @type {ServerRoute | null} */
      this.newest = null;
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
      if (this.early) {
        // As afterLanding: the new place may come with loads of its own.
        this.early = null;
        if (!this.inFlight()) {
          this.takeLoads();
        }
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
     * or it waited for the next flight, see airportRetry. Tapped, also
     * after a landing before the turnaround, e.g. with the engine running,
     * see heldUp.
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
     * as SkyDemon routes went off, see keep; or as it waited for the next
     * flight, see waitsForNext, and does no more. "" where it isn't.
     */
    airportRetry() {
      const again =
        this.airportFails > 0 &&
        this.airportFails < ARRIVAL_TRIES &&
        !this.airportSearch;
      return this.airportAt === this.landing &&
        (again || (this.held && !this.waitsForNext()))
        ? this.airportWhy
        : "";
    }

    /**
     * Whether the airport's set-up, see airport, waits for the next flight
     * in a turnaround: the pilot has just shut down, needs none of it yet,
     * and what they tuned, and the QNH as it is then, would be gone or old
     * by the time they fly. Until the avionics have power again, having
     * been off in the turnaround, also from before it on, see watchPower,
     * or a route came to count there, see nextCame, which sets up itself
     * but where it starts elsewhere, or where the flight flown began, see
     * nextFromHere. Not once the aircraft moved on the ground since, see
     * moved, a start as any.
     */
    waitsForNext() {
      return (
        this.landing > 0 &&
        this.movedFor !== this.landing &&
        !this.nextHere &&
        !this.nextFromHere() &&
        !(this.wentOff && this.powered)
      );
    }

    /**
     * Whether the newest route is the next flight's though it starts where
     * the flight flown began, see flewFrom, e.g. after circuits, so that
     * it sets nothing up itself: saved, or picked, since the landing, also
     * the route flown once more, or another than the avionics took last
     * that leads elsewhere, e.g. one saved in the air, but not the newest
     * as that flight took off already, see legNewest, e.g. one answered
     * with KEEP before it.
     */
    nextFromHere() {
      const route = this.newest;
      const before = this.legNewest;
      return (
        !!route &&
        nearStart(route) &&
        this.flewFrom(route) &&
        (savedSince(route, this.landedAt) ||
          (route.id !== this.legRoute &&
            !nearEnd(route) &&
            !(
              before &&
              before.id === route.id &&
              before.savedAt === route.savedAt
            )))
      );
    }

    /**
     * Notes that a route came to count since the landing where the
     * aircraft stands, sent or loaded there, also one from elsewhere with
     * a tap, or that the pilot tapped to have the airport set up: the next
     * flight is at hand, see waitsForNext.
     */
    nextCame() {
      this.nextHere = true;
    }

    /**
     * Has the airport's set-up wait for the next flight, see waitsForNext,
     * why telling why no route counts, for the log, see sayNext.
     * @param {string} why
     */
    waitForNext(why) {
      this.airportAt = this.landing;
      this.airportFails = 0;
      this.airportWhy = why;
      this.held = true;
      this.sayNext();
    }

    /**
     * Says that the airport's set-up waits, see waitForNext: in state, and
     * once after a landing in the logs, but not with the set-up off, as
     * nothing ends that wait then.
     */
    sayNext() {
      if (!this.held) {
        return;
      }
      if (!this.on) {
        this.state = "Cockpit not set up: the set-up is off";
        return;
      }
      this.state = SETUP_NEXT_TEXT + "\n" + SETUP_NEXT_HOW;
      if (!this.heldSaid) {
        this.heldSaid = true;
        setupNote(
          "nothing set after the landing, " +
            this.airportWhy +
            "; waits for a route from here, or the avionics on again",
        );
      }
    }

    /**
     * Ends the airport's wait for the next flight, see waitForNext, where
     * its route is at the stand, or SkyDemon routes are off, or, with why,
     * the aircraft flies without one, which state says then: should it be
     * without a route at that stand once more, it waits anew.
     * @param {string} [why]
     */
    dropNext(why) {
      if (this.held) {
        this.held = false;
        // As if its search went unanswered, see airportRetry.
        this.airportFails = 1;
        this.state = why ? "Cockpit not set up: " + why : "";
      }
    }

    /**
     * Sets up the cockpit without a route, as no route counts for the
     * flight, e.g. the newest starts elsewhere, see startsElsewhere, or
     * none was saved: for the airport where the aircraft stands, see
     * airportHere and airportRoute, its QNH and COM radios, as a route's
     * set-up sets them at its departure, see attempt, nothing of a
     * route's. Once at the flight's start on the ground before the
     * aircraft has flown, as flew tells, see flown, and once in each
     * turnaround, there only as the next flight nears, see waitsForNext,
     * or after a move on the ground, see moved; not once a set-up ran or
     * waits there; tapped, with a tap on the EFB app's Send or Set up the
     * cockpit now, anew, see anew, also after one. It waits, sets, reads
     * back and reads again as a route's set-up does, see set;
     * why tells why, for the log and state, see armedLine. Without an
     * airport there, state says so, and where the sim didn't answer the
     * search, that, as it is asked again then, see airportRetry, up to
     * ARRIVAL_TRIES times in all, the last saying so, as does one tapped
     * after it. Asked again after a tap, it is still the tap's, by why too.
     * Returns what to tell, see attempt.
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
      if (!tapped && this.waitsForNext()) {
        this.waitForNext(why);
        return null;
      }
      this.held = false;
      if (tapped) {
        // Asked again, see airportRetry, it waits no more either.
        this.nextCame();
      }
      const first = this.airportAt !== this.landing;
      if (first) {
        this.airportFails = 0;
      }
      this.airportAt = this.landing;
      if (tapped || first || !this.airportTap) {
        this.airportWhy = why;
        this.airportTap = !!tapped;
      }
      const asked = this.airportWhy;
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
      const landed =
        !tapped && this.landing > 0 && this.movedFor !== this.landing;
      const again = !this.nextHere && this.wentOff && this.powered;
      return this.set(
        route,
        fac,
        [],
        current,
        flew,
        landed
          ? "after the landing, " + (again ? "the avionics on again" : asked)
          : asked,
      );
    }

    /**
     * Take the newest loads while waiting, e.g. for power, or for the
     * turnaround, see loadLate. A change to those alone keeps the ID, so
     * no new send or load arms the set-up. And route itself, see newest.
     * @param {ServerRoute | null} route
     */
    refreshWaiting(route) {
      this.newest = route;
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
      // The takeoff the flight flown began with, and the newest route then.
      const from = Math.max(this.legStart, blocks.flightTakeoff);
      if (this.legNoted !== from && from < blocks.takeoffs.length) {
        this.legNoted = from;
        this.legNewest = this.newest;
      }
      const g = blocks.ground;
      if (!g || !g.stayed) {
        this.dropNext("the aircraft has flown");
        return true;
      }
      if (g.landing !== this.landing) {
        this.landing = g.landing;
        this.landedAt = Date.now();
        this.afterLanding();
      }
      this.turned = g.turned;
      this.turnText = turnaroundText(blocks);
      // The flight flown ends at the turnaround: a takeoff after it is the
      // next's, as is one after a long stand on blocks with the engines
      // running, see Blocks.flightTakeoff.
      if (this.turnedAt !== g.landing) {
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
     * Starts the next flight for the arrival presets, see arrive, the
     * frequency called next and the next VOR, see NextCall and NextVor, and
     * the heading bug, see HeadingBug, at a turnaround, see flown, or a takeoff after a long
     * stand on blocks with the engines running, see Blocks.flightTakeoff:
     * its destination is preset anew, also one reached before in this flight
     * of the sim's. Not at a landing alone, e.g. a touch and go, after which
     * the flight goes on. Also as the sim's flight starts, see reset.
     */
    nextFlight() {
      /** @type {Set<string>} */
      this.arrivals = new Set();
      /** @type {Map<string, number>} */
      this.arrivalFails = new Map();
      this.arrivalFor = "";
      /** @type {ServerRoute | null} */
      this.arrivalRoute = null;
      this.arrivalAir = false;
      this.next.nextFlight();
      this.nextVor.nextFlight();
      this.bug.nextFlight();
    }

    /**
     * The route whose destination the arrival presets are for, route
     * being the newest: route, but the one before it, until the avionics
     * took route, see flies, while the pilot picked route and they hold
     * another, e.g. the way back picked on the way out, or while route is
     * the next route after it, see nextRoute, by blocks, the flight's block
     * times, which came in the flight, until the landing at its start,
     * not one on the way.
     * @param {ServerRoute} route
     * @param {Blocks} blocks
     */
    arrivalOf(route, blocks) {
      const before = this.arrivalRoute;
      const kept =
        !!before &&
        this.flying !== route.id &&
        ((route.picked && !!this.flying) ||
          (this.arrivalAir && nextRoute(before, route, blocks.takeoffs)));
      const of = kept ? before : route;
      this.arrivalRoute = of;
      this.arrivalAir = !onGround() || (this.arrivalAir && !nearEnd(of));
      return of;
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
      this.early = null;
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
      // Since the landing: held, whether the airport's set-up waits for
      // the next flight, see waitForNext, and heldSaid, whether the log
      // said so; wentOff, whether the avionics were off in the turnaround,
      // see watchPower, and nextHere, whether a route came to count there,
      // see nextCame, either of which ends that wait, see waitsForNext.
      this.held = false;
      this.heldSaid = false;
      this.wentOff = false;
      this.nextHere = false;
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
      this.toldLast = null;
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
      return within(Promise.all(waits), SET_MS + AP_VERIFY_MS).then(
        () => false,
        () => this.inFlight(),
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
     * Stations added or gone are the aircraft's, taken as they are, and so
     * is what changed since the early load as the power came on, see
     * booting: the record is taken anew, and they are loaded once more.
     * Where the fuel is kept, see keepsFuel, any change of it is followed.
     */
    lookLoads() {
      const r = this.loads;
      if (!r || this.inFlight()) {
        return;
      }
      const now = loadsHeld();
      const running = !enginesOff();
      const at = simTime();
      const early = this.booting() ? this.early : null;
      let theirs = false;
      const mark = () => {
        if (!r.own && early) {
          theirs = true;
        } else if (!r.own) {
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
      if (this.keepsFuel()) {
        // The pilot's to refuel, with the payload still loaded.
        r.gallons = now.gallons;
      } else if (gone < -FUEL_TOLERANCE_GAL) {
        mark();
      } else if (gone > 0 && r.ran) {
        // Looked at each second then, see lookPower: no engine's burn.
        if (early && gone > FUEL_TOLERANCE_GAL) {
          mark();
        }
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
      if (early && theirs) {
        early.lost = true;
        console.log(
          "[SkyDemonConnect] cockpit set-up: the aircraft changed the fuel and payload loaded as its power changed: " +
            (loadsChange(now, r, early.route) || "payload moved"),
        );
        this.takeLoads();
      }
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

    /** Whether a set-up runs, until it told what it did, or failed. */
    runs() {
      return this.over && this.state.startsWith(SETUP_RUNS_TEXT);
    }

    /**
     * What it is yet to do beside what a set-up did, "" for nothing: with
     * a tap, that it waits for the avionics' power to start over, see
     * waitAnew, or does; that one after it waits for their power, e.g. a
     * route's after the airport's alone, see set, or runs; that a set
     * again does, see again, with the lines of what it sets; and that it
     * loads the fuel and payload left out before the turnaround, see
     * loadLate, there once the avionics have power, but not where
     * something keeps it from it by then, see loadsHeldUp, e.g. the
     * parking brake off, as their line says. For the EFB app's page.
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
        !!l &&
        l.newest &&
        this.loadsOn &&
        (l.route.loads || []).length > 0 &&
        (this.turnedAt !== this.landing || !loadsHeldUp(l.route, this.loads));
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
        this.triesAgain(late);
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
      if (flew === false && !airportOnly(route)) {
        this.nextCame();
      }
      if (this.airportFirst(route, flew, !!tap)) {
        this.behind = { route, departure, fixes, current, why, tap };
        return Promise.resolve(null);
      }
      if (!airportOnly(route)) {
        this.behind = null;
        this.dropNext();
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
     * goes first, as route's only waits for its start, see behind. So it
     * does where route starts where the flight flown began, see flewFrom,
     * which sets up nothing itself but tapped, see heldUp: said once the
     * airport's told what it did.
     * @param {ServerRoute} route
     * @param {SetupFlew} flew
     * @param {boolean} tapped
     */
    airportFirst(route, flew, tapped) {
      const w = this.waiting;
      return (
        flew === false &&
        !airportOnly(route) &&
        positionKnown() &&
        (!nearStart(route) || (!tapped && this.flewFrom(route))) &&
        (this.held ||
          !!this.airportSearch ||
          (!!w && airportOnly(w.route)) ||
          (airportOnly(this.setupRoute) &&
            (this.looking || (this.landing > 0 && this.runs()))))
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
      if (!b || this.airportFirst(b.route, flew, !!b.tap)) {
        return null;
      }
      this.tap = b.tap;
      return this.set(b.route, b.departure, b.fixes, b.current, flew, b.why);
    }

    /**
     * With each poll of a flight: watches the avionics' power, see
     * watchPower, and sets up for the route waiting for it, if it has
     * come, see attempt, also one behind the airport's, see takeBehind,
     * else sets again, see tryAgain, or the altitude the avionics lost,
     * see altitudeLost, or loads the fuel and payload left out, see
     * loadLate.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    tick(current, flew) {
      this.polls++;
      this.watchPower(this.polls === 1 && this.poweredAtStart);
      this.sayNext();
      return (this.takeBehind(flew) || this.attempt(current, flew))
        .then((told) => told || this.tryAgain(flew))
        .then(
          (told) =>
            told ||
            (this.altitudeLost(flew)
              ? this.altitudeBack(current, flew)
              : this.loadLate(current, flew)),
        );
    }

    /**
     * Watches the avionics' power between the polls too, each second, by
     * blocks after a landing while nothing is set up since or waits to
     * be: turned off and on again at once, they set the airport up all the
     * same, see waitsForNext, and so they do off as the engine stops. And
     * the fuel and payload loaded before that power, so that what the pilot
     * changed right before they switch it on isn't the aircraft's, see
     * lookLoads.
     * @param {Blocks} blocks
     */
    lookPower(blocks) {
      if (this.early) {
        this.lookLoads();
      }
      if (this.startedOver(blocks) && !this.waiting) {
        this.turned = !!blocks.ground && blocks.ground.turned;
        this.watchPower();
      }
    }

    /**
     * Whether the avionics put the autopilot's altitude the set-up set to
     * 0, not initialised, as their power came back, as the G3000 and the
     * G3X Touch do, see noteBooted and altInitialized: the PFD then shows
     * none, and the autopilot arms no altitude capture. Once their power
     * lasted, by flew before the aircraft has flown, where the set-up
     * would set at all, see whyNot, and once its own read again is over,
     * see recheck, also where that read the 0 before their power lasted
     * and told it as not taken. Not one the pilot changed before, or
     * dialled since.
     * @param {SetupFlew} flew
     */
    altitudeLost(flew) {
      const a = this.applied;
      const st = a && a.steps.get("alt");
      const booted = this.booted.get("alt");
      return (
        !!a &&
        !!st &&
        !!booted &&
        flew === false &&
        this.done &&
        a.reread &&
        st.result !== "kept" &&
        !!takenLine(st, booted.was) &&
        sameSetupVar("alt", booted.at, 0) &&
        sameSetupVar("alt", setupVar("alt"), 0) &&
        this.altInitialized() === false &&
        !SimVar.GetSimVarValue("AUTOPILOT ALTITUDE LOCK", "bool") &&
        !!this.setupRoute &&
        !this.whyNot(this.setupRoute) &&
        this.watchPower()
      );
    }

    /**
     * Sets the altitude again, see resetAltitude, after the set again
     * running, if any, where it is still lost then, and the next waits for
     * it: one read while it steps isn't the pilot's.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    altitudeBack(current, flew) {
      const run = this.againRun.then(() =>
        this.altitudeLost(flew) ? this.resetAltitude(current) : null,
      );
      this.againRun = run.catch(() => null);
      return run;
    }

    /**
     * Sets the autopilot's altitude once more, after altitudeLost, and
     * reads it back: said as by a read again, see RecheckPass, in its line.
     * Returns what to tell in place of what was told last, null for
     * nothing, e.g. as the flight was left or a set again set it since.
     * @param {() => boolean} current
     * @returns {Promise<SetupTold | null>}
     */
    async resetAltitude(current) {
      const st = this.applied && this.applied.steps.get("alt");
      const told = this.toldLast;
      const booted = this.booted.get("alt");
      this.booted.delete("alt");
      if (!st || !told || !booted) {
        return null;
      }
      // Not the 0 its own read again may have read, see altitudeLost.
      st.got = booted.was;
      const generation = this.generation;
      const pass = new RecheckPass(this, [st], false, current, generation);
      if (!pass.readSet(st, "")) {
        return null;
      }
      await st.set(() => !pass.replaced(st) && pass.live());
      await sleep(AP_VERIFY_MS);
      if (!pass.still() || pass.replaced(st)) {
        return null;
      }
      pass.readAgain(st, false);
      if (!pass.changed) {
        return null;
      }
      const not = st.result === "not";
      // What was told meanwhile, e.g. of the fuel and payload, stays.
      const base = this.toldLast || told;
      // Told as not taken before, by a read again: taken now, or still not.
      const missed = base.failed.includes(st.label);
      return this.tellMore(
        base,
        pass.linesIn(base.lines),
        not || missed
          ? summaryParts([st], false, base.route).concat(
              base.parts.filter(([name]) => name !== "ALT"),
            )
          : base.parts,
        base.failed.filter((f) => f !== st.label).concat(not ? st.label : []),
        base.route,
      );
    }

    /**
     * Tells what was done after base, what was told last: base with
     * lines, parts and failed in place of its own, of route, in state too,
     * and returns it for the pilot, see SetupTold's late and same. The
     * reads again of latest go on, and tell of it too, see tellRecheck.
     * @param {SetupTold} base
     * @param {string[]} lines
     * @param {[string, string][]} parts
     * @param {string[]} failed
     * @param {ServerRoute} route
     * @returns {SetupTold}
     */
    tellMore(base, lines, parts, failed, route) {
      const again = setupTold(route, lines, parts, failed, base.again);
      const same = again.summary === base.summary;
      const told = Object.assign({}, base, again, {
        sim: same && base.sim,
        late: true,
        same,
      });
      this.state = setupDoneText(told);
      this.toldLast = told;
      return told;
    }

    /**
     * Whether the parking brake alone, off, keeps route's fuel and payload
     * from being loaded, see loadsHeldUp: they load once it is set, see
     * loadLate.
     * @param {ServerRoute} route
     */
    brakeHolds(route) {
      return this.loadsOn && loadsHeldUp(route, this.loads) === BRAKE_OFF_WHY;
    }

    /**
     * Loads the fuel and payload of the route set up without them, see
     * lateLoads: with a tap after a landing before its turnaround, see
     * heldUp, e.g. as the engine ran, in that turnaround; with the parking
     * brake off, as it is set, see brakeHolds. Once, where and as its
     * set-up would then, see whyNot, watchPower and decideLoads, while the
     * route is the newest: with an engine running by then, or changed by
     * the pilot since, not at all. Returns what to tell in place of what
     * the set-up told, null for nothing new.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    async loadLate(current, flew) {
      const l = this.lateLoads;
      if (
        !l ||
        !l.newest ||
        flew !== false ||
        !this.done ||
        !this.toldLast ||
        this.whyNot(l.route) ||
        this.inFlight() ||
        !this.watchPower()
      ) {
        return null;
      }
      const generation = this.generation;
      /** @type {string[]} */
      const skipped = [];
      // Told with this one, also where it is saved again meanwhile, see
      // refreshWaiting: that one's then still load, see the EFB app's
      // Sender.resync, but not with a route plugin, as after any set-up.
      const route = l.route;
      const w = { route, departure: null, fixes: [] };
      const plan = this.decideLoads(w, w, skipped);
      const load = plan ? this.sendLoad(plan, readBacks()) : null;
      try {
        if (load) {
          await load.sent;
        }
      } finally {
        // Until then still to come, see pending; a set-up since has its own.
        if (this.lateLoads === l && (plan || !this.brakeHolds(route))) {
          this.lateLoads = null;
        }
      }
      // As told by now, e.g. by a read again meanwhile.
      const base = this.toldLast;
      if (generation !== this.generation || !current() || !base) {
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
      return this.tellMore(
        base,
        base.lines.filter((b) => !b.startsWith(LOADS_NOT_TEXT)).concat(news),
        base.parts.concat(
          summaryParts([], !!line && line.ok, route, !!line && line.kept),
        ),
        base.failed.concat(line && !line.ok ? ["LOAD"] : []),
        route,
      );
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
     * change until it lasted is told, see noteBooted. That they were off,
     * not only short of power, see avionicsOff, is kept in wentOff, but
     * not once they are on again before the turnaround: that was of the
     * flight flown.
     * @param {boolean} [first]
     */
    watchPower(first) {
      const had = this.powered;
      if (!this.notePower()) {
        this.wentOff = this.wentOff || avionicsOff();
        if (had) {
          // Also where it came, but went before it lasted.
          this.noteBooted();
        }
        this.unpowered();
        this.stable = false;
        this.dark = this.applied ? this.asBooted(this.values()) : null;
        return false;
      }
      this.wentOff = this.wentOff && this.turned;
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
        this.powerAt = this.power.key ? Date.now() : 0;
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

    /**
     * Whether the battery's or the avionics' power, see powerSummary, just
     * changed, up to SETUP_POWER_MS and a poll ago: an aircraft that keeps
     * its fuel and payload may put them back then, see lookLoads. One the
     * pilot changes in those seconds can't be told apart, see noteBooted.
     */
    booting() {
      return (
        powerSummary().key !== this.power.key ||
        Date.now() - this.powerAt < SETUP_POWER_MS + POLL_MS
      );
    }

    /**
     * Loads the fuel and payload of w, the route whose set-up waits for the
     * avionics' power, meanwhile: they need none, so that the pilot may
     * start the engine first and turn on the avionics after it. By the
     * set-up's own rules, see whyNot and loadsPlan, with the engines off
     * and the brake set: held up by either, the set-up says so. Once for
     * each fuel and payload, so again for a route saved with others while
     * it waits, and where the aircraft put back its own as its power
     * changed, see lookLoads, or didn't take all before it, once that
     * lasted. The set-up then tells what
     * it did, see earlyLoads, or loads them itself where it didn't. Not
     * with a tap after a route plugin's set-up, see decideLoads. Fails
     * never.
     * @param {SetupFor} w
     */
    loadEarly(w) {
      const { route } = w;
      const was = this.early;
      const line = was && was.back && was.back.line;
      const anew =
        !!was &&
        (was.lost || (!!line && !line.ok && this.powerAt > was.at)) &&
        !this.booting();
      if (
        !this.loadsOn ||
        w.plugin ||
        this.inFlight() ||
        (was && loadsKey(was.route) === loadsKey(route) && !anew) ||
        loadsHeldUp(route, this.loads)
      ) {
        return;
      }
      /** @type {string[]} */
      const skipped = [];
      const plan = loadsPlan(w, this.loads, skipped, this.keepsFuel());
      /** @type {EarlyLoads} */
      const early = {
        route,
        at: Date.now(),
        plan,
        skipped,
        back: null,
        lost: false,
      };
      this.early = early;
      if (!plan) {
        return;
      }
      console.log(
        "[SkyDemonConnect] cockpit set-up for " +
          route.name +
          ": loads the fuel and payload before the avionics have power",
      );
      const { sent, back } = this.sendLoad(plan, readBacks());
      early.back = back;
      sent
        .then(() => {
          if (back.line && this.early === early) {
            console[back.line.ok ? "log" : "error"](
              "[SkyDemonConnect] cockpit set-up: " + back.line.line,
            );
          }
        })
        .catch((e) => {
          // The set-up loads them, see earlyLoads.
          early.back = null;
          console.error("[SkyDemonConnect] fuel and payload: " + errorText(e));
        })
        .then(() => {
          if (this.early === early && this.waiting === w && !this.why) {
            this.waitForPower();
          }
        });
    }

    /**
     * What was loaded of route before the avionics had power, see
     * loadEarly, null for nothing: nor where the pilot changed it since,
     * which the set-up then says, nor where that is to load it anew, as the
     * aircraft put back its own, or, with the engines off, didn't take all.
     * @param {ServerRoute} route
     */
    earlyLoads(route) {
      const e = this.early;
      const line = e && e.back && e.back.line;
      return e &&
        line &&
        loadsKey(e.route) === loadsKey(route) &&
        !e.lost &&
        !(this.loads && this.loads.own) &&
        (line.ok || !enginesOff())
        ? { plan: e.plan, skipped: e.skipped, line }
        : null;
    }

    /**
     * The number of the fuel and payload loaded before the avionics had
     * power, or being loaded, see loadEarly and loadsNumber, 0 for none: by
     * which the EFB app's page tells whose they are.
     */
    earlyPlan() {
      const e = this.early;
      return e && e.back ? loadsNumber(e.route) : 0;
    }

    /**
     * The line of state, while the set-up of w waits, that tells of its
     * fuel and payload loaded meanwhile, see loadEarly, or that the pilot
     * changed them since, "" without: by which the EFB app's page tells
     * them, see its Sender.loadsEarly.
     * @param {SetupFor | null} w
     */
    earlyLine(w) {
      const e = this.early;
      if (!w || !e || !e.back || loadsKey(e.route) !== loadsKey(w.route)) {
        return "";
      }
      const r = this.loads;
      if (r && r.own) {
        return "\n" + LOADS_NOT_TEXT + ownWhy(r, w.route);
      }
      return e.lost
        ? ""
        : "\n" + (e.back.line ? e.back.line.line : LOADS_RUN_TEXT);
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
          this.loadEarly(w);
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
      this.state = started + this.armedLine(w) + this.earlyLine(w);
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
      this.next.sets(steps);
      this.nextVor.sets(steps);
      this.bug.sets(steps, d.w.runway);
      const reading = setAndRead(steps, live, after);
      /** @type {Promise<unknown>[]} */
      const sends = reading.slice();
      const load = plan && !d.loaded ? this.sendLoad(plan, after) : null;
      if (load) {
        sends.push(load.sent);
      }
      await Promise.all(sends);
      const reads = await Promise.all(reading);
      // Also with nothing to read back: a flight left meanwhile, as the
      // sim may be out of it for a moment, may have read the aircraft
      // as having nothing to set, so it tries again, see aborted.
      if (sends.length === 0) {
        await sleep(AP_VERIFY_MS);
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
      const line = d.loaded || (load && load.back.line);
      const told = this.tellSetUp(d, reads, line);
      told.later = this.recheck(told, steps, current, generation, true);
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
      const why =
        flew === true
          ? "the aircraft has flown"
          : flownFrom || this.whyNot(w.route) || untilTurnaround;
      if (keep && why) {
        this.giveUp(w, why);
        return true;
      }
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
          : "Cockpit not set up: " + why) +
        this.armedLine(w) +
        this.earlyLine(w);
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
     * turnaround, see heldUp, nor the airport alone, which says itself why
     * it sets up then, see airport.
     * @param {SetupFor} w
     */
    noteTurnaround(w) {
      const landed =
        this.landing > 0 &&
        this.movedFor !== this.landing &&
        this.turnedAt === this.landing;
      if (landed && !w.turned && !w.renew && !airportOnly(w.route)) {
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
        found.runway = this.bug.linedUpAt(found.departure);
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
      this.lookLoads();
      const early = this.earlyLoads(w.route);
      if (early) {
        skipped.push(...early.skipped);
      }
      const plan = early ? early.plan : this.decideLoads(w, found, skipped);
      const loaded = early && early.line;
      // With a tap before the turnaround, which loads them then, or with
      // the parking brake off, as it is set.
      this.lateLoads =
        !alone &&
        !plan &&
        ((this.landing > 0 && this.turnedAt !== this.landing) ||
          this.brakeHolds(w.route))
          ? { route: w.route, newest: true }
          : null;

      // What the aircraft held right before the flight's first set-up of
      // each, see ownHeld: of a set-up started over, the one before's.
      for (const s of steps) {
        if (!this.ownHeld.has(s.key)) {
          this.ownHeld.set(s.key, now[s.key]);
        }
      }
      return { w: found, now, alone, steps, skipped, own, plan, loaded };
    }

    /**
     * Whether the fuel aboard stays, and only the payload loads: at a stop,
     * after a landing of this flight and no move since, with the switch
     * Refuel at stops off. Load with a tap loads both all the same.
     */
    keepsFuel() {
      return (
        !this.refuelOn && this.landing > 0 && this.movedFor !== this.landing
      );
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
        skipped.push(LOADS_NOT_TEXT + LOADS_OFF_WHY);
      } else if (!alone && this.inFlight()) {
        // Its own read back would see these as the pilot's change.
        skipped.push(LOADS_NOT_TEXT + LOAD_RUNS_WHY);
      } else if (!alone) {
        plan = loadsPlan(found, this.loads, skipped, this.keepsFuel());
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
     * fails as the load does, the load ended either way, also where started
     * over meanwhile: what the aircraft holds is the record, see takeLoads;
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
      return { sent, back };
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
      const { lines, failed, bad } = readSteps(steps, d.now, reads);
      const loads = this.loadLines(d.plan, load);
      if (load && !load.ok) {
        failed.push("LOAD");
      }
      // For the airport alone, which and why first, e.g. "For EDDS,
      // without a route: your newest route starts 120 NM away". With a tap
      // of its own, that and when, which tells it from the one before.
      const head =
        d.alone || (d.w.why || "").startsWith(SET_UP_TAPPED)
          ? [this.armedLine(d.w).slice(1)].filter(Boolean)
          : [];
      const told = setupTold(
        route,
        head.concat(lines, loads.lines, own.lines, d.skipped),
        summaryParts(steps, !!load && load.ok, route, !!load && load.kept),
        failed,
      );
      this.tell(told, bad.concat(loads.bad));
      this.applied = {
        steps: new Map(steps.concat(own.steps).map((st) => [st.key, st])),
        departure: d.w.departure,
        vfr: !!route.vfr,
        level: !!firstLegLevel(route),
        before: d.now,
        alone: d.alone,
        told: new Map(),
        vors: vorLegs(d.w),
        reread: false,
        settled: false,
      };
      if (!d.alone) {
        this.early = null;
      }
      // The aircraft's own from before it are none since.
      this.booted = new Map();
      return told;
    }

    /**
     * Tells told, what a set-up, or a set again, did: its lines in the
     * log, those of bad as errors, and in state.
     * @param {SetupTold} told
     * @param {string[]} bad
     */
    tell(told, bad) {
      for (const line of told.lines) {
        console[bad.includes(line) ? "error" : "log"](
          "[SkyDemonConnect] cockpit set-up: " + line,
        );
      }
      this.state = setupDoneText(told);
      this.done = true;
      this.latest = told;
      this.toldLast = told;
    }

    /**
     * The lines of a load of plan, whose line, once read back, is load,
     * see loadedLine, null without one: its own and, for fuel loaded and
     * taken, that of the avionics' fuel totalizer, which it sets then, see
     * setTotalizer: with each load of a set-up, not of a set again nor of
     * a read again, which load none; not of one loaded before, see
     * loadEarly, with an engine running by now, which counts its burn. bad
     * are those to log as errors.
     * @param {ReturnType<typeof loadsPlan>} plan
     * @param {ReturnType<typeof loadedLine> | null} load
     * @returns {{ lines: string[], bad: string[] }}
     */
    loadLines(plan, load) {
      if (!plan || !load) {
        return { lines: [], bad: [] };
      }
      const own = { line: load.line, ok: load.ok };
      const totalizer =
        load.fuel && enginesOff() ? this.setTotalizer(plan) : null;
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
        const live = () =>
          seq === this.againSeq && generation === this.generation && current();
        const a = this.applied;
        if (!a || !live()) {
          return null;
        }
        const found = await this.withDeparture(
          Object.assign({}, w, { departure: w.departure || a.departure }),
        );
        if (!this.applied || !live()) {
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
        found.runway = this.bug.linedUpAt(found.departure);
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
        // Each read back after its own set, see readBacks.
        this.next.sets(steps);
        this.nextVor.sets(steps);
        this.bug.sets(steps, found.runway);
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (generation !== this.generation || !current()) {
          return null;
        }
        const told = this.tellAgain(w.route, steps, kept, now, reads);
        told.later = this.recheck(told, steps, current, generation);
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
      const { lines, failed, bad } = readSteps(steps, now, reads);
      const all = lines.concat(kept);
      const parts = summaryParts(steps, false, route);
      const told = setupTold(route, all, parts, failed, true);
      told.sim = simOnly(parts, failed, all);
      this.tell(told, bad);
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
     * what it returns. None after it. Never fails.
     * @param {SetupTold} told
     * @param {SetupStep[]} steps
     * @param {() => boolean} current
     * @param {number} generation
     * @param {boolean} [late]
     * @returns {Promise<SetupTold | null>}
     */
    async recheck(told, steps, current, generation, late) {
      const applied = this.applied;
      const first = await this.recheckPass(
        told,
        steps,
        false,
        current,
        generation,
        SETUP_RECHECK_MS,
      );
      if (!first || !late) {
        return first && first.later;
      }
      const lastly = () =>
        this.recheckPass(
          told,
          steps,
          true,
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
        first.later.later = lastly();
        return first.later;
      }
      return lastly();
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
     * what was told last, see toldLast, unless a set again told since
     * told, see latest: then what this did is only logged. Returns later,
     * what to tell instead, null for nothing, and waited, how long it
     * waited; null once the flight was left or the set-up started over,
     * see startOver, or where there is nothing to read. Never fails.
     * @param {SetupTold} told
     * @param {SetupStep[]} steps
     * @param {boolean} late
     * @param {() => boolean} current
     * @param {number} generation
     * @param {number} wait
     * @returns {Promise<{ later: SetupTold | null, waited: number } | null>}
     */
    async recheckPass(told, steps, late, current, generation, wait) {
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
        const pass = new RecheckPass(this, steps, late, current, generation);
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
          const sets = again.filter((s) => !pass.replaced(s));
          this.next.sets(sets);
          this.nextVor.sets(sets);
          this.bug.sets(sets);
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
            if (!pass.replaced(s)) {
              pass.readAgain(s, missed.includes(s));
            }
          }
        }
        const later = pass.changed ? this.tellRecheck(told, pass) : null;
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
     * recheckPass, said something: in state too, with what was told of it
     * since, e.g. of the fuel and payload loaded late, see tellMore; null,
     * only logged, where a set again told since.
     * @param {SetupTold} told
     * @param {RecheckPass} pass
     * @returns {SetupTold | null}
     */
    tellRecheck(told, pass) {
      if (this.latest !== told) {
        // A set again told since: its summary and state stand, not
        // this one's, of values it replaced.
        console.log(
          "[SkyDemonConnect] cockpit set-up: read again, not shown: set again since",
        );
        return null;
      }
      const base = this.toldLast || told;
      const { steps, generation } = pass;
      const lines = pass.linesIn(base.lines);
      const parts = summaryParts(steps, false, told.route).concat(
        base.parts.filter(([name]) => name.endsWith("PAYLOAD")),
      );
      // In the steps' order, as attempt has them, the fuel and payload's
      // last, or what tellMore told of another step.
      const labels = steps.map((s) => s.label);
      const failed = steps
        .filter((s) => s.result === "not")
        .map((s) => s.label)
        .concat(base.failed.filter((f) => !labels.includes(f)));
      const later = setupTold(base.route, lines, parts, failed, told.again);
      later.sim = simOnly(parts, failed, lines);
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
      this.triesAgain(why);
    }

    /**
     * Notes why the set-up of the route waiting stopped as it looked for its
     * departure, having set nothing: logged, and in state.
     * @param {string} why
     */
    triesAgain(why) {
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
        this.earlyLine(this.waiting) +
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
     * one, never set. In flight, as the aircraft arrives there, see
     * arriving; while the set-up is on, once a destination in a flight, up
     * to its turnaround or a takeoff after a long stand on blocks with the
     * engines running, see arrivals and nextFlight: a route saved again in
     * flight with another destination presets it in turn. The destination is
     * looked up as the departure is, by its code, then by a search, see
     * airportAgain; none found, nothing is preset. Where its data in the sim
     * has nothing to call, nor a FIS, openAIP's FIS is asked for, see
     * openaipFis. One that didn't get to set, as the switch was turned off,
     * the aircraft landed, the flight was left or a newer route came
     * meanwhile, see arrivalFor, tries again with a later poll, and so does
     * one whose lookup failed, ARRIVAL_TRIES times at most. Once it set,
     * never again in that flight. What it set is read back AP_VERIFY_MS
     * later, taken or not, but not set again; said only in the flight it was
     * for. Its line, e.g. "Arrival EDDP: COM1 standby Approach 120.855, COM2
     * standby ATIS 126.405, QNH 1012", is logged and goes into state, see
     * withArrival. With each poll, of newest, the route SkyDemonConnect
     * serves, or the one before it, see arrivalOf, by the one of the EFB app
     * and the route plugin that sets up the cockpit; current tells whether
     * the flight it was for still runs. Returns what to tell, null for
     * nothing. Never fails.
     * @param {ServerRoute} newest
     * @param {Blocks} blocks
     * @param {() => boolean} current
     * @returns {Promise<ArrivalTold | null>}
     */
    async arrive(newest, blocks, current) {
      const route = this.arrivalOf(newest, blocks);
      this.arrivalFor = route.id;
      const last = route.points.length - 1;
      const dest = route.points[last];
      if (!this.on || !arriving(route)) {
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
        this.next.sets(steps);
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (generation !== this.generation || !current()) {
          return null;
        }
        const { failed } = readSteps(steps, now, reads);
        // In the arrival's order, COM1's call first.
        const parts = items.map((i) =>
          String(i.step ? i.step.shown : i.tuned && i.tuned.line),
        );
        if (qnh) {
          parts.push("QNH " + qnh);
        }
        // As the set-up counts them: one changed meanwhile isn't "not".
        const ok = failed.length === 0;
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
   * rules, its rules changed, VFR or not; level, the route before had an
   * altitude; steps, those to set again; kept, the lines of what stays;
   * said, what stays of the route's changes, by step key, see sayStays.
   * @typedef {{ applied: SetupApplied, had: Map<string, SetupStep>, now: Record<string, number>, held: Record<string, number>, tapped: (key: string) => boolean, all: SetupStep[], rules: boolean, level: boolean, steps: SetupStep[], kept: string[], said: Map<string, string> }} SetAgain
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
    const level = applied.level;
    applied.level = !!firstLegLevel(found.route);
    applied.vors = vorLegs(found);
    /** @type {SetAgain} */
    const a = {
      applied,
      had: new Map(applied.steps),
      now,
      held,
      tapped,
      all,
      rules,
      level,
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
        !st.byGps &&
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
   * So does the ADF's standby, of an NDB the route has now, and the
   * autopilot's altitude, of one it has now: not one left out before for
   * another reason, e.g. an altitude hold on, which stays out.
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
      const news = st.key === "adfs" || (st.key === "alt" && !a.level);
      if (!was && !nav && !news) {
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
   * step and says what became of it, see linesIn; changed, it said
   * something.
   */
  class RecheckPass {
    /**
     * @param {CockpitSetup} setup
     * @param {SetupStep[]} steps
     * @param {boolean} late
     * @param {() => boolean} current
     * @param {number} generation
     */
    constructor(setup, steps, late, current, generation) {
      this.setup = setup;
      // said: each line said, and the one shown before it in its place, see
      // linesIn.
      /** @type {{ line: string, was: string | undefined }[]} */
      this.said = [];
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
      this.said.push({ line, was: s.shown });
      s.shown = line;
      console[bad ? "error" : "log"](
        "[SkyDemonConnect] cockpit set-up: " + line,
      );
    }

    /**
     * lines, with each line said in place of the one shown before it, see
     * say, else last.
     * @param {string[]} lines
     */
    linesIn(lines) {
      const out = lines.slice();
      for (const { line, was } of this.said) {
        const i = was === undefined ? -1 : out.indexOf(was);
        out.splice(i < 0 ? out.length : i, i < 0 ? 0 : 1, line);
      }
      return out;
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
      const text = stepText(s, got);
      let left = "";
      if (this.flipped(s)) {
        left =
          " at " + text + ", flipped after it was set: left as the pilot's";
      } else if (!this.setup.isOwn(s.key, got)) {
        // Neither the aircraft's before nor one it put back: maybe the
        // pilot's, tuned since, so not set again, nor said.
        left =
          " changed to " +
          text +
          " after it was set, not set again: not the aircraft's own, maybe the pilot's";
      } else if (not) {
        // As the pilot may have changed it: not said as not taken.
        left =
          " went back to " + text + " after it was set, not set again: " + not;
      }
      if (left) {
        console.log("[SkyDemonConnect] cockpit set-up: " + s.label + left);
      }
      return !!left;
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
     * Reads s, which went back and was set again, see readSet, or missed,
     * not taken at first, see readMissed, once more, and says whether it is
     * taken now.
     * @param {SetupStep} s
     * @param {boolean} missed
     */
    readAgain(s, missed) {
      const got = setupVar(s.key);
      const back = stepText(s, /** @type {number} */ (s.back));
      const now = takenLine(s, got);
      if (now || (!missed && stillSet(s, got))) {
        // Of the last set again only, e.g. the first read again's. As the
        // aircraft took it now, e.g. rounded, see takenLine, not as shown
        // before, e.g. changed meanwhile: also in the summary.
        s.result = "set";
        s.got = got;
        const why = missed
          ? "the aircraft didn't take it at first"
          : "it changed to " + back;
        const line = knobLine(
          s,
          now || s.line,
          " (set again after " + why + ")",
        );
        this.say(s, line, false);
        return;
      }
      if (this.keeps(s, got)) {
        return;
      }
      const between = leftBetween(s, got);
      s.result = "not";
      s.got = got;
      const went = missed
        ? " not taken at first"
        : " went back to " + back + " after it was set";
      if (between) {
        const line = s.label + went + "; set again, " + between + heldNote(s);
        this.say(s, line, true);
      } else if (!missed) {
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
      } else if (!(s.shown || "").startsWith(s.notTaken)) {
        // Said once, as at the read back, where it was not taken, with or
        // without heldNote's after it.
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
   * hasn't found it, of the route for it, else, of an ident that isn't
   * one, e.g. a US field's "1G4", by the departure's region in the sim,
   * and without one, as the sim may have for an airport, UNCONFIRMED, by
   * its place, see INHG_AREAS. Of no airport, in hPa. Not by the ident of
   * the route's point, which may be made of the field's name, e.g. "KEHL".
   * @param {SetupFor} w
   */
  function qnhInHg(w) {
    const fac = w.departure;
    const start = w.route.points[0];
    if (!fac && !(start && start.aerodrome)) {
      return false;
    }
    const code = fac ? ident(fac) : (w.route.airports || [])[0] || "";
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
   * on STD. And the COWS DA40's standby one, which BAROMETRIC doesn't set,
   * see da40Standby, whatever it held, as the first, but only where the
   * first took raw and isn't on STD. Never fails.
   * @param {number} raw
   * @param {number} hpa
   * @param {() => boolean} live
   * @param {boolean} std
   */
  async function qnhOthers(raw, hpa, live, std) {
    const standby = da40Standby(raw);
    if (!standby && !ALTIMETERS.some((n) => altimeterHpa(n) > 0)) {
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
    const took = !std && sameSetupVar("qnh", altimeterHpa(1), raw / 16);
    await Promise.all([
      ...ALTIMETERS.filter((n) => left(n) && !baroStd(hpa, n)).map((n) =>
        triggerKey("KOHLSMAN_SET", raw, n),
      ),
      standby && took && setDa40Standby(standby),
    ]);
  }

  /**
   * raw, a QNH in sixteenths of a hPa, as the COWS DA40's standby
   * altimeter, see DA40_STANDBY, takes it: in inHg to 0.01, its knob's
   * step. 0 where it can't show it, or in an aircraft without one: known
   * by the L:var, within what the knob sets, else, as the aircraft may
   * have it at 0 until its knob is first turned, by TITLE. The L:var stays
   * until MSFS restarts, and so in the next aircraft, which doesn't read
   * it: setting it there does nothing, so nothing is told of it.
   * @param {number} raw
   */
  function da40Standby(raw) {
    const shows = (/** @type {number} */ inHg) =>
      inHg >= DA40_MIN_INHG && inHg <= DA40_MAX_INHG;
    const inHg = Math.round((raw / 16 / HPA_PER_INHG) * 100) / 100;
    const held = Number(SimVar.GetSimVarValue(DA40_STANDBY, "number"));
    return shows(inHg) && (shows(held) || DA40_TITLE.test(simString("TITLE")))
      ? inHg
      : 0;
  }

  /**
   * Sets the COWS DA40's standby altimeter to inHg, see da40Standby, and
   * logs where it doesn't read back as that. Never fails, see sendKey.
   * @param {number} inHg
   */
  async function setDa40Standby(inHg) {
    await sendKey(DA40_STANDBY, "number", inHg);
    const got = Number(SimVar.GetSimVarValue(DA40_STANDBY, "number"));
    if (!(Math.abs(got - inHg) < 0.005)) {
      setupNote(
        "standby altimeter not set to " + inHg.toFixed(2) + " inHg: at " + got,
        true,
      );
    }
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
   * first leg, or to an IFR route's filed level, see plannedLevel, to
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
    // serves as IFR, is filed at its planned level, its cruise, whatever
    // its first leg: its legs at that level say "MSL", which
    // SkyDemonConnect serves as the route's. ATC may clear lower at
    // first; the pilot sets that after the set-up.
    const filed = !w.route.vfr && w.route.levelFt > 0;
    const level = filed ? plannedLevel(w.route) : firstLegLevel(w.route);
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
   * The heading bug, with an autopilot, to the heading of the runway the
   * aircraft is lined up on, w's, see HeadingBug, else to the first leg's
   * magnetic course, and the course selector of each NAV radio the aircraft
   * has to the course in to the VOR its active tunes, see navaidSteps, NAV1's
   * the route's first, NAV2's its second, on the leg to it, see
   * vorLegCourse, else to the first leg's, but NAV1's to that runway's with
   * the bug where the pilot turns it by hand, see HeadingBug.course, also
   * with a VOR while the CDI is on GPS: in the summary as CRS1 or CRS2
   * where it differs from the bug, see summaryParts. See
   * CockpitSetup.attempt for steps and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function courseSteps(w, steps, skipped) {
    const c = firstLegCourse(w.route);
    const r = w.runway;
    const hdg = r || c;
    const variation = (/** @type {NonNullable<typeof c>} */ of) =>
      degreesText(of.course) +
      "° true, variation " +
      variationText(of.variation);
    const autopilot = !!SimVar.GetSimVarValue("AUTOPILOT AVAILABLE", "bool");
    if (hdg && autopilot) {
      const of = r
        ? ": runway " + r.name + "'s magnetic heading, "
        : ": the first leg's magnetic course, ";
      steps.push(headingStep(hdg.magnetic, of + variation(hdg)));
    }
    if (!c) {
      skipped.push(
        (r && autopilot ? "Course" : "Heading and course") +
          " not set: a first leg of no length",
      );
      return;
    }
    if (!autopilot) {
      skipped.push("Heading bug not set: no autopilot");
    }
    const bug = autopilot && r ? r.magnetic : c.magnetic;
    /** @type {(n: number, course: NonNullable<typeof c>, leg: string) => SetupStep} */
    const add = (n, course, leg) => {
      const key = "crs" + n;
      const label = "CRS" + n;
      const what = "NAV" + n + " course " + degreesText(course.magnetic) + "°";
      const own = course.magnetic !== bug;
      /** @type {SetupStep} */
      const step = {
        key,
        want: course.magnetic,
        set: keySetter("K:VOR" + n + "_SET", "number", course.magnetic),
        group: own ? label : "HDG",
        part: own ? label : "CRS",
        label,
        keeper: "NAV radio",
        what,
        text: (v) => setupVarText(key, v) + "°",
        line:
          what +
          ": " +
          leg +
          (course === r ? " magnetic heading, " : " magnetic course, ") +
          variation(course),
        notTaken: what + " not taken by this aircraft",
      };
      steps.push(step);
      return step;
    };
    const navs = [1, 2].filter(
      (n) => !!SimVar.GetSimVarValue("NAV AVAILABLE:" + n, "bool"),
    );
    const { vors } = routeNavaids(w.fixes);
    for (const n of navs) {
      const vor = vors[n - 1];
      const hand = n === 1 && autopilot && r && r.hand;
      const gps = !!SimVar.GetSimVarValue("GPS DRIVES NAV1", "bool");
      const along = hand && (!vor || gps) ? r : null;
      const to = vor && !along ? vorLegCourse(w, vor) : null;
      const step = add(
        n,
        to || along || c,
        to
          ? "the leg to " + ident(vor) + "'s"
          : along
            ? "runway " + along.name + "'s"
            : "the first leg's",
      );
      // Set again only with its radio on that VOR, see again.
      if (to) {
        step.follows = { key: "nav" + n, vor: ident(vor) };
      } else if (vor && along) {
        step.byGps = true;
      }
    }
    if (navs.length === 0) {
      skipped.push("Course not set: no NAV radio");
    } else if (navs[0] === 2) {
      skipped.push("NAV1 course not set: no NAV1");
    }
  }

  // The key events of the frequencies the set-up tunes, by SETUP_VARS'
  // key, in Hz.
  /** @type {Record<string, string>} */
  const TUNE_EVENTS = {
    com1: "K:COM_RADIO_SET_HZ",
    com1s: "K:COM_STBY_RADIO_SET_HZ",
    com2: "K:COM2_RADIO_SET_HZ",
    com2s: "K:COM2_STBY_RADIO_SET_HZ",
    nav1: "K:NAV1_RADIO_SET_HZ",
    nav1s: "K:NAV1_STBY_SET_HZ",
    nav2: "K:NAV2_RADIO_SET_HZ",
    nav2s: "K:NAV2_STBY_SET_HZ",
  };

  /**
   * The step of a frequency, mhz, of TUNE_EVENTS' key: of the radio's side,
   * e.g. "COM1 standby", what, e.g. "Ground 121.705", and more, the rest
   * of its line, in group with part, see SetupStep.
   * @param {string} key
   * @param {number} mhz
   * @param {string} what
   * @param {string} group
   * @param {string} part
   * @param {string} more
   * @returns {SetupStep}
   */
  function radioStep(key, mhz, what, group, part, more) {
    const radio = key.slice(0, 4).toUpperCase();
    const standby = key.endsWith("s");
    const all = radio + (standby ? " standby " : " ") + what;
    return {
      key,
      want: mhz,
      set: keySetter(TUNE_EVENTS[key], "Hz", Math.round(mhz * 1000) * 1000),
      group,
      part,
      label: radio + (standby ? " STBY" : ""),
      keeper: "radio",
      what: all,
      text: (v) => setupVarText(key, v),
      line: all + more,
      notTaken: all + " not taken by this aircraft",
    };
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
   * frequency, see airportAtis, else to the guard frequency, GUARD_MHZ;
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
    const com = (
      /** @type {string} */ key,
      /** @type {{ mhz: number, what: string }} */ f,
      /** @type {string} */ part,
      from = of,
    ) => {
      const what = f.what + " " + comText(f.mhz);
      steps.push(radioStep(key, f.mhz, what, "COM", part, from && ": " + from));
    };
    const has = (n) => !!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool");

    // A standby has no part in the summary, which stays short.
    const guard = { mhz: GUARD_MHZ, what: "guard" };
    const atis = airport ? airportAtis(airport, "departure") : null;
    if (!has(2)) {
      skipped.push("COM2 not set: no COM2");
    } else if (!atis) {
      // Without one to listen to, guard on the active, which the
      // pilot hears, not of the airport's data: the standby stays.
      com("com2", guard, "GUARD", "");
      if (airport) {
        skipped.push("COM2 standby not set: no ATIS in the sim's airport data");
      }
    } else {
      com("com2", atis.active, atis.active.part);
      // Without a second ATIS, guard: not of the airport's data.
      com("com2s", atis.standby || guard, "", atis.standby ? of : "");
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
      com("com1", calls.active, calls.active.part, named(calls.active));
      if (calls.standby) {
        com("com1s", calls.standby, "", named(calls.standby));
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
      /** @type {ServerFIS} */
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
   * arrivalCall, and for a pilot log, see callTexts: at a field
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
   * What the pilot log calls a field's own station by its name, the sim's:
   * AFIS or RADIO, else by its kind, part, e.g. CTAF.
   * @param {string} name
   * @param {string} part
   */
  function stationLabel(name, part) {
    const n = name.toUpperCase();
    return /AFIS|INFO/.test(n) ? "AFIS" : /RADIO/.test(n) ? "RADIO" : part;
  }

  /**
   * The own station of airport, a field without a Tower, for COM1, see
   * departureCalls and arrivalCall: its FSS named after it, e.g. EDMK's
   * "KEMPTEN", as the sim's data has a German field's "Radio" or "Info",
   * where it has no CTAF or Unicom but another's FIS, see fieldFss; else
   * of its CTAFs, then Unicoms, then Multicoms the first that isn't a FIS,
   * e.g. "XYZ RADIO" listed after "POZNAN INFORMATION", else the first,
   * e.g. a UK AFIS's "WELLESBOURNE INFORMATION": { mhz, what, part, name,
   * label }, as departureCalls has them, label as the pilot log has it, see
   * stationLabel; null without.
   * @param {any} airport
   */
  function fieldStation(airport) {
    const fss = fieldFss(airport);
    if (fss) {
      const name = fss.name.trim();
      const label = stationLabel(name, "RADIO");
      return { mhz: fss.mhz, what: "Radio", part: "RADIO", name, label };
    }
    /** @type {{ mhz: number, what: string, part: string, name: string, label: string }[]} */
    const fis = [];
    for (const [type, what, part] of FIELD_KINDS) {
      for (const f of airportFrequencies(airport, type)) {
        const label = stationLabel(f.name, part);
        const station = { mhz: f.mhz, what, part, name: "", label };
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
   * airportFrequencies: { mhz, what, part }, as airportAtis has them;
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
   * ASOS alone, see weatherStation, null without. active is its ATIS for
   * first, the departure or the arrival, else the first of neither, else
   * the other's; standby another ATIS of a different frequency, see
   * sameComFrequency, the other way round, null without. Which is which
   * only the sim's name of each tells, see atisKind.
   * @param {any} airport
   * @param {"departure" | "arrival"} first
   */
  function airportAtis(airport, first) {
    const kinds = [first, "", first === "arrival" ? "departure" : "arrival"];
    const all = airportFrequencies(airport, FREQUENCY.ATIS).map((f) => {
      const kind = atisKind(f.name, first);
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
    const active = pick(all, kinds) || weatherStation(airport);
    if (!active) {
      return null;
    }
    const others = all.filter((f) => !sameComFrequency(f.mhz, active.mhz));
    return { active, standby: pick(others, kinds.reverse()) };
  }

  /**
   * The frequencies of airport itself, in the order the pilot calls them
   * as they leave it, each the first of its kind: calls, its Delivery, its
   * Apron, its Ground, its Tower, else, at a field without one, its own
   * station, see fieldStation, each as departureCalls has them; field, the
   * Tower's or that station's, if any; and last, its Delivery where, of a
   * VFR route, vfr, at a field of that station alone, see fieldAlone, it
   * comes last, which calls lacks then. An Apron, as at EDDM or EDDB, is a
   * Ground the sim names so, e.g. "APRON" or "MUNCHEN APRON", by whole
   * words, but not also Ground, e.g. "GROUND/APRON", which is the Ground:
   * called before the Ground, as it hands over to it. A US "RAMP" isn't
   * one: ramp control is the airport's, not ATC's, and rarely a GA pilot's
   * first call.
   * @param {any} airport
   * @param {boolean} vfr
   */
  function fieldCalls(airport, vfr) {
    const field =
      firstCall(airport, FREQUENCY.Tower, "Tower", "TWR") ||
      fieldStation(airport) ||
      undefined;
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
    const delivery = firstCall(airport, FREQUENCY.Clearance, "Delivery", "DEL");
    const last = vfr && !!field && fieldAlone(airport);
    /** @type {Call[]} */
    const calls = [];
    for (const f of [
      last ? undefined : delivery,
      apron && { mhz: apron.mhz, what: "Apron", part: "APRON", name: "" },
      ground && { mhz: ground.mhz, what: "Ground", part: "GND", name: "" },
      field,
    ]) {
      if (f) {
        calls.push(f);
      }
    }
    return { calls, field, last: last ? delivery : undefined };
  }

  /**
   * A frequency the pilot calls, see departureCalls; label, of a field's own
   * station, see stationLabel.
   * @typedef {{ mhz: number, what: string, part: string, name: string, from?: string, label?: string }} Call
   */

  /**
   * The first frequency of airport of a kind, see airportFrequency, as a
   * call of what and part, undefined without one.
   * @param {any} airport
   * @param {number} type
   * @param {string} what
   * @param {string} [part]
   * @returns {Call | undefined}
   */
  function firstCall(airport, type, what, part = "") {
    const mhz = airportFrequency(airport, type);
    return mhz > 0 ? { mhz, what, part, name: "" } : undefined;
  }

  /**
   * Whom the pilot calls once out of the zone of airport, one with a Tower
   * or a station of its own only, in their order, see departureCalls: VFR,
   * vfr, the FIS first; else the radar; then, behind the Tower, the CTAF,
   * Unicom or Multicom, or behind the one the other. at is the frequency
   * called in the zone: the sim's FIS on it, e.g. a UK AFIS named
   * INFORMATION, isn't one to go on standby. openaip, openAIP's FIS, null
   * without, where that leaves none.
   * @param {any} airport
   * @param {boolean} vfr
   * @param {any} openaip
   * @param {number} at
   * @returns {Call[]}
   */
  function outsideCalls(airport, vfr, openaip, at) {
    const dep = firstCall(airport, FREQUENCY.Departure, "Departure");
    const app = firstCall(airport, FREQUENCY.Approach, "Approach");
    const center = firstCall(airport, FREQUENCY.Center, "Center");
    const own = fisFrequencies(airport).filter(
      (f) => !sameComFrequency(f.mhz, at),
    );
    const fis = own.length > 0 ? own : openaip ? [openaip] : [];
    const all = vfr ? [...fis, app, dep, center] : [dep, app, center, ...fis];
    return /** @type {Call[]} */ (
      all.concat(FIELD_KINDS.map((f) => firstCall(airport, ...f)))
    ).filter(Boolean);
  }

  /**
   * The frequencies of airport the pilot calls first as they leave it,
   * for COM1: { active, standby }, each { mhz, what, part, name }, what
   * as the lines say it, part as the summary does, name the sim's of a
   * FIS or of the field's FSS, see fisFrequencies and fieldFss, else "";
   * null without one to go active. In the order called, see fieldCalls: of
   * a VFR route, vfr, at a field of its own station alone, its Delivery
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
   * frequency, null without.
   */
  function departureCalls(airport, vfr, openaip) {
    const { calls, field, last } = fieldCalls(airport, vfr);
    const active = calls[0];
    if (!active) {
      return null;
    }
    const next = calls.slice(1);
    if (field) {
      next.push(...outsideCalls(airport, vfr, openaip, active.mhz));
      next.push(...(last ? [last] : []));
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
        const mhz = vorMhz(fac);
        steps.push(
          radioStep(
            "nav" + n + (standby ? "s" : ""),
            mhz,
            navText(mhz) + " " + navaidText(w, fac),
            "NAV",
            // A standby has no part in the summary, which stays short.
            standby ? "" : ident(fac),
            ": the route's " + NTH_VOR[i] + " VOR",
          ),
        );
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
      // The sim's "Frequency ADF BCD32": eight digits, four of them after
      // the point of the kHz, 0x03780000 for 378.
      set: keySetter("K:ADF_STBY_SET", "number", bcd32(khz * 10000)),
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

  // Why a cockpit set-up doesn't load the fuel and payload yet, which it
  // does once the brake is set, see CockpitSetup.brakeHolds.
  const BRAKE_OFF_WHY = "the parking brake is off";
  // Why it doesn't load them, or one of them, which the route plans none
  // of.
  const NO_LOADS_WHY = "none in the route";

  /**
   * Why a cockpit set-up doesn't load route's fuel and payload as the
   * aircraft stands now, "" where nothing keeps it from it, see loadsPlan:
   * an aircraft without an engine, e.g. a glider, may have no parking
   * brake, so it needs none.
   * @param {ServerRoute} route
   * @param {LoadsRecord | null} record
   */
  function loadsHeldUp(route, record) {
    if ((route.loads || []).length === 0) {
      return NO_LOADS_WHY;
    }
    // Stays, also once the engines are off, see CockpitSetup.loadEarly.
    if (record && record.own) {
      return ownWhy(record, route);
    }
    if (!enginesOff()) {
      return "the engines run";
    }
    if (
      simCount("NUMBER OF ENGINES", MAX_ENGINES) > 0 &&
      !SimVar.GetSimVarValue("BRAKE PARKING POSITION", "bool")
    ) {
      return BRAKE_OFF_WHY;
    }
    return "";
  }

  /**
   * The route's fuel and payload as the EFB app's Load puts them, see
   * loadPlan, null where they aren't loaded, which skipped says: only
   * where nothing holds them up, see loadsHeldUp, in an aircraft with
   * tanks or seats for them, the fuel only of a known unit; with record,
   * the app's of this flight, see CockpitSetup.loads, not where the pilot
   * changed them since, see ownWhy. Fuel alone, or payload alone, in the
   * route, as of one SkyDemon has 0 throughout, see planned in route.go,
   * is loaded, and skipped says that the aircraft keeps its own of the
   * other. With keeps, see CockpitSetup.keepsFuel, the fuel planned is kept
   * in the plan as kept, in place of fuel, and isn't loaded.
   * @param {SetupFor} w
   * @param {LoadsRecord | null} record
   * @param {string[]} skipped
   * @param {boolean} [keeps]
   * @returns {LoadsPlan | null}
   */
  function loadsPlan(w, record, skipped, keeps = false) {
    let why = loadsHeldUp(w.route, record);
    /** @type {LoadsPlan | null} */
    let plan = null;
    if (!why) {
      try {
        const all = loadPlan(w.route);
        if (keeps && all.fuel) {
          return Object.assign({}, all, { fuel: null, kept: all.fuel });
        }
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
        if (
          !why &&
          plannedFuel(w.route) === null &&
          // Not of an aircraft without, e.g. a glider.
          simTanks().some((group) => group.length > 0)
        ) {
          skipped.push("Fuel not set: " + NO_LOADS_WHY);
        }
        if (!why && (w.route.loads || []).every((l) => l.fuel)) {
          skipped.push("Payload not set: " + NO_LOADS_WHY);
        }
      } catch (e) {
        console.error("[SkyDemonConnect] fuel and payload: " + errorText(e));
        why = "the aircraft can't be read";
      }
    }
    if (why) {
      skipped.push(LOADS_NOT_TEXT + why);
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
   * Reads steps back by reads, one for each, now being what the aircraft
   * held right before, see readStep: their lines and, of those not taken,
   * the labels, failed, and the lines, bad. Notes the side each was read
   * with, which a set again after this one compares a fresh one with.
   * @param {SetupStep[]} steps
   * @param {Record<string, number>} now
   * @param {{ got: number, side: number | undefined }[]} reads
   */
  function readSteps(steps, now, reads) {
    const lines = steps.map((s, i) => {
      s.side = reads[i].side;
      return readStep(s, now, reads[i].got);
    });
    const not = steps.filter((s) => s.result === "not");
    return {
      lines,
      failed: not.map((s) => s.label),
      bad: not.map((s) => String(s.shown)),
    };
  }

  /**
   * What to tell of a set-up of route, see SetupTold: its lines, its
   * summary's parts and failed, the labels of what the aircraft didn't
   * take; again: of a set again.
   * @param {ServerRoute} route
   * @param {string[]} lines
   * @param {[string, string][]} parts
   * @param {string[]} failed
   * @param {boolean} [again]
   * @returns {SetupTold}
   */
  function setupTold(route, lines, parts, failed, again) {
    return {
      summary: setupSummary(parts, failed, again),
      lines,
      ok: failed.length === 0,
      route,
      parts,
      failed,
      later: Promise.resolve(null),
      again,
    };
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
   * taken, fuel where its fuel was, kept where it was left as it is.
   * @param {LoadsPlan} plan
   */
  function loadedLine(plan) {
    const read = loadedParts(plan);
    const line =
      (read.ok ? LOADED_LINE_START : "Fuel and payload only partly loaded: ") +
      read.parts.join("; ");
    return { line, ok: read.ok, fuel: read.fuel, kept: !!plan.kept };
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
   * loaded, the payload alone where the fuel was kept: [name, value], e.g.
   * ["ALT", "5500"], ["HDG/CRS", "075"], ["CRS2", "120"], a NAV radio's own course, see courseSteps, ["COM",
   * "DEL/ATIS"], ["NAV", "INN/LEG"], the NAV radios' actives.
   * @param {SetupStep[]} steps
   * @param {boolean} loaded
   * @param {ServerRoute} route
   * @param {boolean} [kept]
   * @returns {[string, string][]}
   */
  function summaryParts(steps, loaded, route, kept = false) {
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
      const fuel = !kept && !skipsFuel(route);
      // Of fuel alone, kept, nothing was loaded.
      if (!kept || (route.loads || []).some((l) => !l.fuel)) {
        out.push([fuel ? "FUEL/PAYLOAD" : "PAYLOAD", ""]);
      }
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
   * CockpitSetup.recheck, in turn as each comes, as the route
   * plugin and the EFB app say them. A failure of fn is logged, after
   * what, not left unhandled, and the read again after it still comes.
   * @param {SetupTold} told
   * @param {(later: SetupTold) => void} fn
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
          fn(later);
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

  // The errors of the script's own that haven't gone yet, as setupNotes,
  // each after ERROR_NOTE, and the texts of all told so far: see
  // errorNote.
  /** @type {string[]} */
  const errorNotes = [];
  /** @type {Set<string>} */
  const errorsTold = new Set();

  /**
   * Keeps text, of an error of the script's own, on one line, for
   * SkyDemonConnect's log, see logError: each once, of the first
   * ERRORS_TOLD, as one may come again with every poll.
   * @param {string} text
   */
  function errorNote(text) {
    const line = text.replace(/\s+/g, " ").trim().slice(0, ERROR_NOTE_MAX);
    if (errorsTold.has(line) || errorsTold.size >= ERRORS_TOLD) {
      return;
    }
    errorsTold.add(line);
    keepNotes([ERROR_NOTE + line], false);
  }

  /**
   * The notes kept for SkyDemonConnect, see setupNote and errorNote, as
   * they go with a request, and kept no more: see keepNotes for one that
   * wasn't answered.
   */
  function takeNotes() {
    return errorNotes.splice(0).concat(setupNotes.splice(0));
  }

  /**
   * Keeps notes for SkyDemonConnect, before those kept with first, else
   * after them: in all, the newest whole lines of at most SETUP_NOTES_MAX
   * characters, a line each, see notesQuery, one longer cut short, and,
   * apart from them, so that neither pushes out the other, the errors' of
   * ERROR_NOTES_MAX.
   * @param {string[]} notes
   * @param {boolean} first
   */
  function keepNotes(notes, first) {
    const isError = (/** @type {string} */ n) => n.startsWith(ERROR_NOTE);
    const keep = (
      /** @type {string[]} */ kept,
      /** @type {string[]} */ more,
      /** @type {number} */ max,
    ) => {
      const cut = more.map((n) => n.slice(0, max));
      if (first) {
        kept.unshift(...cut);
      } else {
        kept.push(...cut);
      }
      while (kept.join("\n").length > max) {
        kept.shift();
      }
    };
    keep(errorNotes, notes.filter(isError), ERROR_NOTES_MAX);
    keep(
      setupNotes,
      notes.filter((n) => !isError(n)),
      SETUP_NOTES_MAX,
    );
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
   * @param {{ lat: number, lon: number }} p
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
   * arrivals, see airportAtis. Only standby: the active frequencies stay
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
    const weather = airportAtis(airport, "arrival");
    const atis = weather && weather.active;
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
      const step = radioStep(
        "com" + to + "s",
        f.mhz,
        f.what + " " + comText(f.mhz),
        "ARR",
        f.part,
        from,
      );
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

  // ---- shared: standby ----
  // How long an active stays on a frequency before what comes after it goes
  // on its standby, as the pilot may flip back, e.g. while nobody answers.
  const NEXT_CALL_MS = 10000;

  /**
   * Watches the active and the standby of a radio, by key, "com1" or "nav1",
   * for what goes on its standby in flight, see NextCall and NextVor: which
   * of them the pilot chose. The set-up owns it.
   */
  class StandbyWatch {
    /**
     * @param {CockpitSetup} setup
     * @param {"com1" | "nav1"} key
     */
    constructor(setup, key) {
      this.setup = setup;
      this.key = key;
      this.standby = key + "s";
      /** @type {(a: number, b: number) => boolean} */
      this.same =
        key === "com1" ? sameComFrequency : (a, b) => sameSetupVar(key, a, b);
      // Set by reset, here too for their types.
      this.chosen = false;
      this.settled = false;
      this.own = { mhz: NaN, until: 0 };
      this.ownActive = { mhz: NaN, until: 0 };
      this.changedAt = 0;
    }

    /** Starts over with the sim's flight. */
    reset() {
      // com: the active and the standby at the last look with power, null
      // before; chosen: that standby is the pilot's; powerAt: since when
      // the avionics have power, by Date.now, 0 without; settled: it
      // lasted at the last look; tap: what TAPPED_VARS held at the first
      // look, then the last tapped that came; own and ownActive: what
      // SkyDemonConnect sets the standby and the active to, until when,
      // see sets; flip: when the last flip was, what chosen was before it,
      // and whether a change was pending, null without one to flip back;
      // changedAt: when the active changed, by Date.now, 0 with nothing to,
      // also once nextFlight begins another flight.
      /** @type {{ active: number, standby: number } | null} */
      this.com = null;
      this.chosen = false;
      this.powerAt = 0;
      this.settled = false;
      this.tap = 0;
      this.own = { mhz: NaN, until: 0 };
      this.ownActive = { mhz: NaN, until: 0 };
      /** @type {{ at: number, chosen: boolean, pending: boolean } | null} */
      this.flip = null;
      this.nextFlight();
    }

    /** Starts the next flight, see CockpitSetup.nextFlight. */
    nextFlight() {
      this.changedAt = 0;
    }

    /**
     * Notes that SkyDemonConnect sets steps now: the radio's active and
     * standby of them aren't the pilot's.
     * @param {SetupStep[]} steps
     */
    sets(steps) {
      const until = Date.now() + AP_SET_MS;
      const active = steps.find((st) => st.key === this.key);
      if (active) {
        this.ownActive = { mhz: active.want, until };
      }
      const s = steps.find((st) => st.key === this.standby);
      if (s) {
        this.own = { mhz: s.want, until };
        this.chosen =
          this.chosen &&
          !!this.com &&
          !isTapped(s.key, this.com.standby, [s.want]);
      }
    }

    /**
     * Looks at the radio, each second of a flight, once the avionics' power
     * lasted SETUP_POWER_MS, as they may restore frequencies of their own
     * until then: an active that changed counts from now on, see changedAt,
     * but one SkyDemonConnect set, or, while a set-up runs, any but a flip's.
     * A standby that changed is the pilot's, tuned, tapped or another
     * program's, but the former active, as a flip leaves there, and one
     * SkyDemonConnect set, see sets; so is any tapped, also one there
     * already, and the first seen in flight, e.g. after a reload. One the
     * pilot flips back to standby, nothing else changed since, is the
     * pilot's as before; within NEXT_CALL_MS such a flip back is no change.
     */
    look() {
      const now = Date.now();
      if (!avionicsPowered(this.setup.busSeen || avionicsBusSeen())) {
        this.powerAt = 0;
        this.settled = false;
        return;
      }
      this.powerAt = this.powerAt || now;
      if (now - this.powerAt < SETUP_POWER_MS) {
        return;
      }
      const { standby } = this;
      const com = { active: setupVar(this.key), standby: setupVar(standby) };
      const was = this.com;
      const { same } = this;
      const tap = Number(
        SimVar.GetSimVarValue(TAPPED_VARS[standby].last, "number"),
      );
      const tapped = tap !== this.tap && isTapped(standby, com.standby, [tap]);
      const chosen = this.chosen;
      this.com = com;
      // 0 once a set-up forgot it: the same one may be tapped again.
      this.tap = !was || tapped || !tap ? tap : this.tap;
      if (!was) {
        this.chosen = tapped || !onGround();
      } else if (!same(com.standby, was.standby)) {
        const own =
          now < this.own.until &&
          isTapped(standby, com.standby, [this.own.mhz]);
        this.chosen =
          tapped || (this.settled && !own && !same(com.standby, was.active));
        this.own.until = own ? 0 : this.own.until;
      } else if (tapped) {
        this.chosen = true;
      }
      if (was && !same(com.active, was.active)) {
        const own =
          now < this.ownActive.until &&
          isTapped(this.key, com.active, [this.ownActive.mhz]);
        const flipped =
          same(com.active, was.standby) && same(com.standby, was.active);
        const pending = this.changedAt !== 0;
        const counts = flipped && !own && this.settled;
        const undone = counts ? this.flip : null;
        this.changedAt =
          own || !this.settled || (this.setup.runs() && !flipped) ? 0 : now;
        this.flip = counts && !undone ? { at: now, chosen, pending } : null;
        if (undone) {
          this.chosen = tapped || undone.chosen;
          if (now - undone.at < NEXT_CALL_MS) {
            this.changedAt = undone.pending ? now : 0;
          }
        }
      } else if (was && !same(com.standby, was.standby)) {
        this.flip = null;
      }
      this.settled = true;
    }

    /**
     * Puts step on the standby, the radios holding now before: read back,
     * but not set again, and both sides of the radio left to the pilot from
     * then on, as one tapped, so that no read again nor set again of the
     * set-up puts its own back. Returns what to tell, after head, and logs
     * it, null for nothing.
     * @param {SetupStep} step
     * @param {Record<string, number>} now
     * @param {() => boolean} live
     * @param {string} head
     * @returns {Promise<ArrivalTold | null>}
     */
    async puts(step, now, live, head) {
      const { applied } = this.setup;
      for (const side of [this.key, this.standby]) {
        const was = applied && applied.steps.get(side);
        if (applied && was) {
          applied.steps.set(side, Object.assign({}, was, { result: "kept" }));
        }
      }
      this.sets([step]);
      const reads = await Promise.all(setAndRead([step], live, readBacks()));
      // Flipped to it already, it was taken: nothing to tell.
      if (!live() || isTapped(this.key, reads[0].side, [step.want])) {
        return null;
      }
      readSteps([step], now, reads);
      const ok = step.result !== "not";
      const line = head + step.shown;
      setupNote(line, !ok);
      return step.result === ""
        ? null
        : { line, summary: standbySummary(step, head), ok };
    }
  }

  /**
   * The MFD's line of step, on a standby, after head, read back, see
   * readStep: e.g. "Next call: STBY TWR 118.305", or "Next call: TWR 118.305;
   * not taken: COM1 STBY".
   * @param {SetupStep} step
   * @param {string} head
   */
  function standbySummary(step, head) {
    const what = step.part + " " + step.text(step.want);
    return (
      head +
      (step.result === "set"
        ? "STBY " + what
        : what + "; not taken: " + step.label)
    );
  }
  // ---- end shared: standby ----

  // ---- shared: next-call ----
  // How much later than NEXT_CALL_MS the one called next may still go on
  // standby, e.g. as SkyDemonConnect didn't answer meanwhile.
  const NEXT_CALL_LATE_MS = 60000;
  // How what is told of it starts, see StandbyWatch.puts.
  const NEXT_CALL_HEAD = "Next call: ";
  // How the MFD's names those out of the zone, whose calls have no part.
  /** @type {Record<string, string>} */
  const NEXT_CALL_PARTS = {
    FIS: "FIS",
    Departure: "DEP",
    Approach: "APP",
    Center: "CTR",
  };

  /**
   * The one of calls the pilot talks to with COM1's active at mhz, as an
   * index, -1 for none: of the same frequency, see sameComFrequency, else
   * as the radio rounded it.
   * @param {Call[]} calls
   * @param {number} mhz
   */
  function callOn(calls, mhz) {
    const at = calls.findIndex((c) => sameComFrequency(c.mhz, mhz));
    return at >= 0
      ? at
      : calls.findIndex((c) => roundedSetupVar("com1", mhz, c.mhz));
  }

  /**
   * Whom the pilot who talks at mhz to one of calls, in their order, calls
   * next: the first after it on another frequency, of calls, then of
   * after. undefined without, null where mhz is none of calls.
   * @param {Call[]} calls
   * @param {number} mhz
   * @param {Call[]} [after]
   * @returns {Call | undefined | null}
   */
  function callAfter(calls, mhz, after) {
    const at = callOn(calls, mhz);
    return at < 0
      ? null
      : calls
          .slice(at + 1)
          .concat(after || [])
          .find((c) => !sameComFrequency(c.mhz, calls[at].mhz));
  }

  /**
   * callAfter as the pilot leaves airport: its Delivery, its Apron, its
   * Ground, its Tower or its own station, see fieldCalls, then, but on a
   * circuit, which stays in the zone, the first out of it, see
   * outsideCalls.
   * @param {any} airport
   * @param {boolean} vfr
   * @param {boolean} circuit
   * @param {any} openaip openAIP's FIS, null without
   * @param {number} mhz
   */
  function departureNext(airport, vfr, circuit, openaip, mhz) {
    const { calls, field } = fieldCalls(airport, vfr);
    return callAfter(
      calls,
      mhz,
      field && !circuit ? outsideCalls(airport, vfr, openaip, field.mhz) : [],
    );
  }

  /**
   * callAfter as the pilot comes to airport: its Approach, its Tower, its
   * Ground, its Apron; without a Tower its own station, after which there
   * is none.
   * @param {any} airport
   * @param {number} mhz
   */
  function inboundNext(airport, mhz) {
    const { calls, field } = fieldCalls(airport, true);
    const on = (/** @type {string} */ what) =>
      field && field.what !== "Tower"
        ? undefined
        : calls.find((c) => c.what === what);
    return callAfter(
      /** @type {Call[]} */ (
        [
          firstCall(airport, FREQUENCY.Approach, "Approach"),
          field,
          on("Ground"),
          on("Apron"),
        ].filter(Boolean)
      ),
      mhz,
    );
  }

  /**
   * Puts the frequency the pilot calls next on COM1's standby once COM1's
   * active became one of the field's, by the pilot's flip or tuning or an
   * ATC program's, and stayed NEXT_CALL_MS: as the pilot leaves the
   * route's start, see departureNext, and comes to its destination or its
   * alternate, see inboundNext. It never touches the active, sets none
   * the COM radios hold already, and leaves a standby the pilot chose, see
   * look. Each once a flight, as the arrival presets' flights, see
   * CockpitSetup.nextFlight, whose set-up owns it: the one of the EFB app
   * and the route plugin that sets up the cockpit sets, see tick, but both
   * look.
   */
  class NextCall extends StandbyWatch {
    /** @param {CockpitSetup} setup */
    constructor(setup) {
      super(setup, "com1");
      // on: its switch, as SkyDemonConnect's last answer had it, NextVor's
      // too.
      this.on = true;
      this.busy = false;
      // Set by nextFlight, here too for its type.
      this.enteredAt = 0;
      this.reset();
    }

    /** Starts the next flight, see CockpitSetup.nextFlight. */
    nextFlight() {
      // changedAt: 0 also once decided; enteredAt: changedAt where only the
      // arrival began, see follow; done: what was set in this flight, by
      // field and call; out: how far the aircraft flew from the start, by its
      // arrivalKey; inbound: the destination it came to, alike, and
      // reached: the one it was within NEAR_START_M of, "" before; side:
      // which of the two fields holds, null before the first look for it;
      // airports: the sim's, by their position.
      this.changedAt = 0;
      this.enteredAt = 0;
      /** @type {Set<string>} */
      this.done = new Set();
      this.out = { key: "", m: 0 };
      this.inbound = "";
      this.reached = "";
      /** @type {string | null} */
      this.side = null;
      /** @type {Map<string, any>} */
      this.airports = new Map();
    }

    /**
     * Notes which of route's fields the aircraft is at, one at a time:
     * "departure" until it flew farther than NEAR_START_M from the start,
     * "inbound" from where the arrival presets apply, see arriving, to the
     * turnaround; on a route that ends where it starts, from where it flew
     * so far; else "". An active on a frequency of the destination's
     * already counts as changed as the arrival's begins.
     * @param {ServerRoute} route
     */
    follow(route) {
      const start = route.points[0];
      const end = route.points[route.points.length - 1];
      if (!positionKnown()) {
        return;
      }
      const m = planeFrom(start);
      const from = arrivalKey(start);
      const to = arrivalKey(end);
      if (this.out.key !== from) {
        this.out = { key: from, m: 0 };
      }
      if (!onGround()) {
        this.out.m = Math.max(this.out.m, m);
      }
      const left = this.out.m > NEAR_START_M;
      const arrives = arriving(route);
      const round =
        route.points.length > 1 &&
        distanceM(start.lat, start.lon, end.lat, end.lon) <= AERODROME_MATCH_M;
      if (arrives || (round && left)) {
        this.inbound = to;
      }
      if (arrives && nearEnd(route)) {
        this.reached = to;
      }
      const side =
        this.inbound === to
          ? "inbound"
          : left || m > NEAR_START_M
            ? ""
            : "departure";
      if (arrives && this.side !== null && side !== this.side) {
        this.changedAt = this.enteredAt = Date.now();
      }
      this.side = side;
    }

    /**
     * Sets the next call, with each poll, for newest, the route that counts
     * for the flight, or the one before it, see CockpitSetup.arrivalOf,
     * null without one: then as the pilot leaves the airport the set-up set
     * up alone. current tells whether the flight it was for still runs. An
     * airport the sim didn't answer for is asked for again with a later
     * poll. Read back as the arrival presets are, but not set again.
     * Returns what to tell, null for nothing. Never fails.
     * @param {ServerRoute | null} newest
     * @param {Blocks} blocks
     * @param {() => boolean} current
     * @returns {Promise<ArrivalTold | null>}
     */
    async tick(newest, blocks, current) {
      const setup = this.setup;
      const alone = airportOnly(setup.setupRoute) ? setup.setupRoute : null;
      const route = newest ? setup.arrivalOf(newest, blocks) : alone;
      if (!route) {
        return null;
      }
      this.follow(route);
      const at = this.changedAt;
      const age = Date.now() - at;
      if (
        !this.on ||
        this.busy ||
        !this.com ||
        !this.settled ||
        at === 0 ||
        age < NEXT_CALL_MS ||
        age > NEXT_CALL_MS + NEXT_CALL_LATE_MS ||
        setup.runs()
      ) {
        return null;
      }
      const done = this.done;
      const live = () => current() && this.done === done;
      this.busy = true;
      try {
        const next = await this.nextOf(route, this.com.active);
        this.look();
        if (
          next === undefined ||
          !live() ||
          !this.on ||
          !this.settled ||
          this.changedAt !== at
        ) {
          return null;
        }
        this.changedAt = 0;
        return next && (await this.set(next.call, next.key, live));
      } catch (e) {
        console.error("[SkyDemonConnect] next call: " + errorText(e));
        return null;
      } finally {
        this.busy = false;
      }
    }

    /**
     * Whom the pilot calls after active, COM1's, at the field where the
     * aircraft is, see follow: { call, key }, key the field's and the
     * call's, see done; null for none, undefined where the sim didn't
     * answer for it. The alternate's, see diverts, where active isn't one
     * of the destination's, or, once the aircraft was there, where it is
     * nearer the alternate, whose radar may be the same.
     * @param {ServerRoute} route
     * @param {number} active
     */
    async nextOf(route, active) {
      const last = route.points.length - 1;
      const end = route.points[last];
      const codes = route.airports || [];
      if (this.side === "departure") {
        const start = route.points[0];
        const fac = start.aerodrome && (await this.airport(start, codes[0]));
        return fac
          ? this.leaving(route, fac, active)
          : fac === undefined
            ? undefined
            : null;
      }
      /** @type {[{ lat: number, lon: number }, string | undefined][]} */
      const fields = [];
      if (this.side === "inbound" && end.aerodrome) {
        fields.push([end, codes[last]]);
      }
      const alt = route.alternate;
      if (alt && this.diverts(route, alt)) {
        const first =
          this.reached === arrivalKey(end) && planeFrom(alt) < planeFrom(end);
        fields.splice(first ? 0 : 1, 0, [alt, alt.code]);
      }
      for (const [p, code] of fields) {
        const fac = await this.airport(p, code);
        if (fac === undefined) {
          return undefined;
        }
        const call = fac && inboundNext(fac, active);
        if (call) {
          return { call, key: "to " + arrivalKey(p) + " " + call.what };
        }
        if (call === undefined) {
          return null;
        }
      }
      return null;
    }

    /**
     * Whether the aircraft may be on the way to alt, route's alternate:
     * within ARRIVAL_PRESET_NM of it, once it was at the destination, or
     * nearer it than both the destination and the start, or, where alt is
     * the start, once it came back towards it by NEAR_START_M; so not on
     * the way out from it or past it. Not as the arrival begins, whose
     * preset stays then, see follow.
     * @param {ServerRoute} route
     * @param {{ lat: number, lon: number }} alt
     */
    diverts(route, alt) {
      const start = route.points[0];
      const end = route.points[route.points.length - 1];
      const m = planeFrom(alt);
      if (
        m > ARRIVAL_PRESET_NM * METERS_PER_NM ||
        this.changedAt === this.enteredAt
      ) {
        return false;
      }
      const home =
        distanceM(alt.lat, alt.lon, start.lat, start.lon) <= AERODROME_MATCH_M;
      return (
        this.reached === arrivalKey(end) ||
        (m < planeFrom(end) &&
          (home ? m <= this.out.m - NEAR_START_M : m < planeFrom(start)))
      );
    }

    /**
     * nextOf as the pilot leaves fac, route's start: openAIP's FIS, see
     * openaipFis, is asked for only where it would be the next.
     * @param {ServerRoute} route
     * @param {any} fac
     * @param {number} active
     */
    async leaving(route, fac, active) {
      const start = route.points[0];
      const vfr = !!route.vfr;
      const within =
        (/** @type {number} */ m) => (/** @type {ServerPoint} */ p) =>
          distanceM(p.lat, p.lon, start.lat, start.lon) <= m;
      const circuit =
        route.points.length > 1 &&
        within(AERODROME_MATCH_M)(route.points[route.points.length - 1]) &&
        route.points.every(within(NEAR_START_M));
      // A stand-in of no frequency, see wantsOpenaipFis.
      const probe = { mhz: NaN, what: "FIS", part: "", name: "" };
      let call = departureNext(fac, vfr, circuit, probe, active);
      if (call === probe) {
        const fis = await this.setup.fisAt(fac);
        call = departureNext(fac, vfr, circuit, fis, active);
      }
      return call
        ? { call, key: "from " + arrivalKey(start) + " " + call.what }
        : null;
    }

    /**
     * The sim's airport at p, an aerodrome of the route, by code, its code,
     * if any, see airportAgain, looked up once in a flight: null for none,
     * undefined where the sim didn't answer.
     * @param {{ lat: number, lon: number }} p
     * @param {string | undefined} code
     */
    async airport(p, code) {
      const { applied } = this.setup;
      const from = applied && applied.departure;
      if (
        from &&
        distanceM(from.lat, from.lon, p.lat, p.lon) <= AERODROME_MATCH_M
      ) {
        return from;
      }
      const key = arrivalKey(p);
      const airports = this.airports;
      if (!airports.has(key)) {
        const loader = this.setup.facLoader();
        const found =
          loader &&
          (await airportAgain(loader, p, code || undefined, SETUP_LOOKUP_MS));
        if (!found || (!found.fac && /no answer/.test(found.how))) {
          return undefined;
        }
        airports.set(key, found.fac);
      }
      return airports.get(key);
    }

    /**
     * Sets COM1's standby to call, key's, see done, unless it was in this
     * flight, a COM radio holds it already, COM1's standby also as it
     * rounded it, or the standby is the pilot's; see puts. Returns what to
     * tell, null for nothing.
     * @param {Call} call
     * @param {string} key
     * @param {() => boolean} live
     * @returns {Promise<ArrivalTold | null>}
     */
    async set(call, key, live) {
      const has = (/** @type {number} */ n) =>
        !!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool");
      const now = this.setup.values();
      const what = call.what + " " + comText(call.mhz);
      const on = comTuned(call.mhz, now, has);
      const why = !has(1)
        ? "no COM1"
        : this.done.has(key)
          ? "set once in this flight"
          : on
            ? "on " + on.radio + " already"
            : roundedSetupVar("com1s", now.com1s, call.mhz)
              ? "on COM1 standby already, as " + comText(now.com1s)
              : this.chosen
                ? "COM1 standby " + comText(now.com1s) + " is the pilot's"
                : "";
      if (why) {
        console.log("[SkyDemonConnect] next call: not " + what + ": " + why);
        return null;
      }
      this.done.add(key);
      const from =
        call.what !== "FIS"
          ? ""
          : " " + (call.from ? OPENAIP_PART : "of the sim's airport data");
      const part = call.part || NEXT_CALL_PARTS[call.what] || call.what;
      const step = radioStep("com1s", call.mhz, what, "NEXT", part, from);
      return this.puts(step, now, live, NEXT_CALL_HEAD);
    }
  }

  /**
   * How far the aircraft is from p, in metres.
   * @param {{ lat: number, lon: number }} p
   */
  function planeFrom(p) {
    const at = planePosition();
    return distanceM(at.lat, at.lon, p.lat, p.lon);
  }
  // ---- end shared: next-call ----

  // ---- shared: next-vor ----
  // How what is told of it starts, see StandbyWatch.puts, and how often the
  // sim is asked for a station it doesn't answer for.
  const NEXT_VOR_HEAD = "Next VOR: ";
  const VOR_TRIES = 3;

  /**
   * A point of the way ahead, see NextVor.way: where it is, null where that
   * isn't known, and which VOR it may be, by its ICAO, or any there of this
   * ident, or any at all with radio, a radio aid of the route's; else none. of
   * is the route's point it is, for its name.
   * @typedef {{ at: { lat: number, lon: number } | null, icao?: string, ident?: string, radio?: boolean, of?: ServerPoint }} VorPoint
   */

  /**
   * Puts the VOR that comes next along the way on NAV1's standby in flight,
   * where the set-up tuned the first ones of SkyDemon's route alone: once no
   * radio has the next one ahead any more, as those before it were passed, or
   * once the pilot flipped NAV1 to one ahead, the one after that. It never
   * touches an active, sets none a NAV radio has already, nor over a standby
   * the pilot chose, see StandbyWatch.look, or on a localizer, which with the
   * approach is the avionics', nor while NAV1 is on one, see nextOf. Each once a
   * flight, by NextCall's switch, and, as that, by the one that sets up the
   * cockpit.
   */
  class NextVor extends StandbyWatch {
    /** @param {CockpitSetup} setup */
    constructor(setup) {
      super(setup, "nav1");
      this.busy = false;
      /**
       * The way ahead, its owner's: its points, the way to the first one
       * flown before it, and the one flown to; null for none known, or with
       * an approach loaded.
       * @type {() => { points: VorPoint[], to: number } | null}
       */
      this.way = () => null;
      this.reset();
    }

    /** Starts the next flight, see CockpitSetup.nextFlight. */
    nextFlight() {
      super.nextFlight();
      // done: the VORs decided in this flight, by name; held: which is wanted
      // since when, and on what NAV1 is, see tick; stations: the sim's, null
      // for none, by point, and tries how often it didn't answer; said: what
      // the log was told.
      /** @type {Set<string>} */
      this.done = new Set();
      this.held = { key: "", since: 0 };
      /** @type {Map<string, any>} */
      this.stations = new Map();
      /** @type {Map<string, number>} */
      this.tries = new Map();
      /** @type {Set<string>} */
      this.said = new Set();
    }

    /**
     * Sets the next VOR, with each poll, once it is the same one, NAV1's
     * active too, for NEXT_CALL_MS. current tells whether the flight it was
     * for still runs. Returns what to tell, null for nothing. Never fails.
     * @param {() => boolean} current
     * @returns {Promise<ArrivalTold | null>}
     */
    async tick(current) {
      if (this.busy) {
        return null;
      }
      const { setup, done } = this;
      const live = () => current() && this.done === done;
      const ready = () => flying() && setup.next.on && !setup.runs();
      this.busy = true;
      try {
        const way = ready() ? this.way() : null;
        const ahead = way && (await this.vorsOf(way));
        this.look();
        if (!live()) {
          return null;
        }
        const has = !!SimVar.GetSimVarValue("NAV AVAILABLE:1", "bool");
        const want =
          ahead && has && this.com && this.settled && ready()
            ? this.nextOf(ahead, this.com.active)
            : null;
        const key =
          want && this.com ? want.leg.name + " " + this.com.active : "";
        if (key !== this.held.key) {
          this.held = { key, since: Date.now() };
        }
        return want && Date.now() - this.held.since >= NEXT_CALL_MS
          ? await this.set(want, live)
          : null;
      } catch (e) {
        console.error("[SkyDemonConnect] next VOR: " + errorText(e));
        return null;
      } finally {
        this.busy = false;
      }
    }

    /**
     * The one of ahead wanted on standby, NAV1 on active: the next, or, where
     * the pilot put NAV1 on one of them, that after it. null for none, also
     * with NAV1 on a localizer received or tuned in this flight: one it only
     * was on from the start, by chance, is no approach's.
     * @param {VorAhead[]} ahead
     * @param {number} active
     */
    nextOf(ahead, active) {
      if (
        localizerMhz(active) &&
        (this.changedAt || SimVar.GetSimVarValue("NAV HAS LOCALIZER:1", "bool"))
      ) {
        return null;
      }
      const on = this.changedAt
        ? ahead.findIndex(({ leg }) => this.same(active, leg.mhz))
        : -1;
      return ahead[on + 1] || null;
    }

    /**
     * The VORs of way ahead, in its order, with the leg to each, which NAV1's
     * course goes back to, see CourseFollow.toVor, as to those the set-up
     * tuned. null where the sim didn't answer for one yet.
     * @param {{ points: VorPoint[], to: number }} way
     * @returns {Promise<VorAhead[] | null>}
     */
    async vorsOf({ points, to }) {
      /** @type {VorAhead[]} */
      const ahead = [];
      for (const [i, p] of points.entries()) {
        const fac = i >= to ? await this.vorAt(p) : null;
        if (fac === undefined) {
          return null;
        }
        if (fac) {
          const from = points[i - 1] && points[i - 1].at;
          const at = p.at || { lat: fac.lat, lon: fac.lon };
          const course = from && courseToVor(from, at, fac);
          const leg = Object.assign(
            { mhz: vorMhz(fac), name: ident(fac), at },
            course,
          );
          ahead.push({ fac, of: p.of, leg });
          this.keepLeg(leg);
        }
      }
      return ahead;
    }

    /** Has the set-up's VORs have that of leg too, see vorLegs. */
    keepLeg(/** @type {VorAhead["leg"]} */ leg) {
      const { applied } = this.setup;
      if (
        applied &&
        leg.magnetic !== undefined &&
        !applied.vors.some((v) => v.name === leg.name && v.mhz === leg.mhz)
      ) {
        applied.vors.push(/** @type {VorLeg} */ (leg));
      }
    }

    /**
     * The sim's VOR to tune at p, null for none, looked up once a flight,
     * undefined where the sim didn't answer, VOR_TRIES times at most.
     * @param {VorPoint} p
     */
    async vorAt(p) {
      const { at, icao, ident: id = "", radio } = p;
      const key = icao || (at ? [id, at.lat, at.lon].join(" ") : "");
      if (!key || !(icao || id || radio)) {
        return null;
      }
      const { stations, tries } = this;
      if (!stations.has(key)) {
        const loader = this.setup.facLoader();
        if (!loader) {
          return undefined;
        }
        try {
          stations.set(key, await vorNear(loader, p));
        } catch (e) {
          const n = (tries.get(key) || 0) + 1;
          tries.set(key, n);
          console.log(
            "[SkyDemonConnect] next VOR: " + key + ": " + errorText(e),
          );
          if (n < VOR_TRIES) {
            return undefined;
          }
          stations.set(key, null);
        }
      }
      return stations.get(key);
    }

    /**
     * Puts want on NAV1's standby, see puts, unless that was decided in this
     * flight, a NAV radio has it already, or the standby isn't free: once it
     * is, it goes there still. Returns what to tell, null for nothing.
     * @param {VorAhead} want
     * @param {() => boolean} live
     * @returns {Promise<ArrivalTold | null>}
     */
    async set({ fac, of, leg: { mhz, name } }, live) {
      if (this.done.has(name)) {
        return null;
      }
      const now = this.setup.values();
      const on = ["nav1", "nav1s", "nav2", "nav2s"].find(
        (key) =>
          (key < "nav2" || SimVar.GetSimVarValue("NAV AVAILABLE:2", "bool")) &&
          isTapped(key, now[key], [mhz]),
      );
      const what = navText(mhz) + " " + stationText(of, fac);
      const why = on
        ? "a NAV radio has it already"
        : localizerMhz(now.nav1s)
          ? "NAV1 standby " + navText(now.nav1s) + " is a localizer"
          : this.chosen
            ? "NAV1 standby " + navText(now.nav1s) + " is the pilot's"
            : "";
      if (on || !why) {
        this.done.add(name);
      }
      if (why) {
        const text = NEXT_VOR_HEAD + "not " + what + ": " + why;
        if (on) {
          console.log("[SkyDemonConnect] " + text);
        } else if (!this.said.has(text)) {
          this.said.add(text);
          setupNote(text);
        }
        return null;
      }
      const step = radioStep("nav1s", mhz, what, "NEXT", name, "");
      return this.puts(step, now, live, NEXT_VOR_HEAD);
    }
  }

  /**
   * A VOR ahead: the sim's, the route's point it is, if any, and the leg to it,
   * see vorLegs, whose course isn't known without the point before.
   * @typedef {{ fac: any, of: ServerPoint | undefined, leg: Pick<VorLeg, "mhz" | "name" | "at"> & Partial<VorLeg> }} VorAhead
   */

  /**
   * The sim's VOR of p to tune, null for none. Fails where the sim doesn't
   * answer.
   * @param {FacilityLoader} loader
   * @param {VorPoint} p
   */
  async function vorNear(loader, p) {
    const { VOR } = sdk.FacilityType;
    const near = p.icao
      ? { fac: await within(facility(loader, VOR, p.icao), SEARCH_MS) }
      : p.at &&
        (await nearestFacility(
          loader,
          p.at,
          sdk.FacilitySearchType.Vor,
          VOR,
          NAVAID_MATCH_M,
          SEARCH_MS,
        ));
    const fac = near && near.fac;
    return fac && tunableVor(fac) && (!p.ident || ident(fac) === p.ident)
      ? fac
      : null;
  }
  // ---- end shared: next-vor ----

  // ---- shared: heading-bug ----
  // Lined up for takeoff: the nose within LINED_UP_DEG of a runway's
  // direction, on its width, or where the sim says the aircraft is on one,
  // as add-on scenery may draw it beside the sim's data, this far off, also
  // before its beginning; standing at LINED_UP_LOOKS looks in a row, a second
  // apart, or rolling at TAXI_KT. Design values.
  const LINED_UP_DEG = 10;
  const LINED_UP_OFF_M = 60;
  const LINED_UP_LOOKS = 3;
  // Established on final: this near the approach's course, by the track and
  // beside it, from this far before the final approach fix on, not higher
  // above the ground nor climbing more, at so many looks in a row. Off that
  // final again, so that its next counts: more than OFF_FINAL_DEG or
  // OFF_FINAL_M off, or that far past its ends. Design values.
  const FINAL_DEG = 15;
  const FINAL_OFF_M = 0.5 * METERS_PER_NM;
  const FINAL_BEFORE_M = 5 * METERS_PER_NM;
  const FINAL_AGL_MAX_FT = 5000;
  const FINAL_CLIMB_FPM = 300;
  const FINAL_LOOKS = 5;
  const OFF_FINAL_DEG = 90;
  const OFF_FINAL_M = METERS_PER_NM;
  // The aircraft shows the bug as set at most this much later: what it reads
  // until it does, or then, isn't the pilot's.
  const BUG_SHOWN_MS = AP_VERIFY_MS + 1000;

  /**
   * The runway the aircraft is lined up on, see linedUp: key, the airport's
   * and its own name, which name has alone, and its heading as magneticCourse
   * has it; hand, NAV1's course goes there too, see HeadingBug.course.
   * @typedef {{ key: string, name: string, magnetic: number, course: number, variation: number, hand?: boolean }} LinedUp
   */

  /**
   * The final of the approach loaded in the avionics, see finalOf in
   * approach.js: key tells it from others, name is the approach's; at, its
   * final approach fix, course, its true course from there, lengthM long, and
   * magnetic, as the approach has it; missed, on the missed approach.
   * @typedef {{ key: string, name: string, at: { lat: number, lon: number }, course: number, lengthM: number, magnetic: number, missed: boolean }} ApproachFinal
   */

  /**
   * The runway of fac, the sim's airport, the aircraft is lined up on, null
   * for none: of several the one it is off least, a degree counting as a
   * metre.
   * @param {any} fac
   * @returns {LinedUp | null}
   */
  function linedUp(fac) {
    if (!fac || !onGround() || !positionKnown()) {
      return null;
    }
    const nose = Number(
      SimVar.GetSimVarValue("PLANE HEADING DEGREES TRUE", "degrees"),
    );
    const slack = onRunway() ? LINED_UP_OFF_M : 0;
    /** @type {LinedUp | null} */
    let best = null;
    let least = Infinity;
    for (const { r, name, course, start, off } of runwaySides(
      fac.runways || [],
      planePosition(),
    )) {
      const turn = degreesApart(course, nose);
      if (
        turn <= LINED_UP_DEG &&
        off <= Math.max(Number(r.width) / 2 || 0, slack) &&
        start >= -LINED_UP_OFF_M &&
        start <= r.length &&
        off + turn < least
      ) {
        least = off + turn;
        best = Object.assign(
          { key: ident(fac) + " " + name, name },
          magneticCourse(heading360(course), simVariation()),
        );
      }
    }
    return best;
  }

  /**
   * Whether the sim says the aircraft is on a runway. UNCONFIRMED: that it
   * does on add-on scenery's too.
   */
  function onRunway() {
    return SimVar.GetSimVarValue("ON ANY RUNWAY", "bool") > 0;
  }

  /**
   * The step of the heading bug to course, line telling it, see SetupStep.
   * @param {number} course
   * @param {string} line
   * @returns {SetupStep}
   */
  function headingStep(course, line) {
    const what = "Heading bug " + degreesText(course) + "°";
    return {
      key: "hdg",
      want: course,
      set: keySetter("K:HEADING_BUG_SET", "number", course),
      group: "HDG",
      part: "HDG",
      label: "HDG",
      keeper: "autopilot",
      what,
      text: (v) => setupVarText("hdg", v) + "°",
      line: what + line,
      notTaken: what + " not taken by this aircraft",
    };
  }

  /**
   * What to tell of steps, the bug's and NAV1's course's, or either's, read
   * back: one line for both where they are alike, e.g. "Heading bug and course
   * 019°, runway 02"; null for nothing.
   * @param {SetupStep[]} steps
   * @returns {ArrivalTold | null}
   */
  function bugTold(steps) {
    const told = steps.filter((s) => s.result !== "");
    const [bug, course] = told.map((s) => String(s.shown));
    if (!bug) {
      return null;
    }
    const both = course && bug.replace("Heading bug", "NAV1 course") === course;
    const line = both
      ? bug.replace("Heading bug", "Heading bug and course")
      : bug + (course ? "; " + course : "");
    return { line, summary: line, ok: told.every((s) => s.result !== "not") };
  }

  /**
   * What follows NAV1's course where the pilot turns it by hand, see
   * CourseFollow, the EFB app's.
   * @typedef {{ line: string, reset: () => void, nextFlight: () => void, sets: (steps: SetupStep[]) => void, along: (m: { key: string, magnetic: number, of: string }) => SetupStep | null }} HandCourse
   */

  /**
   * Sets the heading bug at two moments: as the aircraft lined up for
   * takeoff, see atTakeoff, to that runway's heading, and as it is
   * established on the final of the approach loaded, see atFinal, to its
   * course: so that HDG goes on straight ahead there. Once at each, and
   * nothing but the bug, at a takeoff with NAV1's course where the pilot turns
   * that by hand, see course; never while HDG mode flies it. At a takeoff not
   * over a bug the pilot turned on the ground, e.g. to ATC's heading. The takeoff
   * by the one of the EFB app and the route plugin that sets up the cockpit,
   * see mine, the final by the plugin alone, which knows the approach. The
   * set-up owns it, see CockpitSetup, but its switch doesn't turn it off.
   */
  class HeadingBug {
    /** @param {CockpitSetup} setup */
    constructor(setup) {
      this.setup = setup;
      // on: its switch, as SkyDemonConnect's answers have it, off before the
      // first; final: the approach's final now, null for none, a route
      // plugin's.
      this.on = false;
      /** @type {() => ApproachFinal | null} */
      this.final = () => null;
      // course: NAV1's, which the pilot turns by hand, the EFB app's alone,
      // null in a route plugin, whose avionics turn theirs.
      /** @type {HandCourse | null} */
      this.course = null;
      // flight counts the sim's flights; setting: a set not read back yet.
      this.flight = 0;
      this.setting = false;
      // settled: the avionics have had power for SETUP_POWER_MS, see look.
      this.settled = false;
      // Set by reset and nextFlight, here too for their types.
      this.mine = false;
      this.line = "";
      this.powerAt = 0;
      this.shownBy = 0;
      this.own = NaN;
      this.seen = NaN;
      this.looks = 0;
      this.reset();
    }

    /** Starts over with the sim's flight. */
    reset() {
      this.flight++;
      // mine: this script sets up the cockpit now; line: what it did last,
      // for the page, "" once a set-up set the bug since; powerAt: since
      // when the avionics have power, by Date.now, 0 without; shownBy: until
      // when own, the bug last set, may yet show, alike, see BUG_SHOWN_MS, 0
      // once it does.
      this.mine = false;
      this.line = "";
      this.powerAt = 0;
      this.shownBy = 0;
      this.nextFlight();
      if (this.course) {
        this.course.reset();
      }
    }

    /** Starts the next flight, see CockpitSetup.nextFlight. */
    nextFlight() {
      // own: the bug as it isn't the pilot's of the ground, see look, NaN
      // before, seen: as of the last look; takeoff and arrival: the runway
      // and the final done, by their keys, "" for none; at and looks: the
      // moment it is at, alike, and for how many looks in a row; flew: the
      // aircraft flew since, landed: and hasn't left the runway it came down
      // on yet; field: the airport looked up where it is, see airport; said:
      // why it last wasn't set.
      this.own = NaN;
      this.seen = NaN;
      this.takeoff = "";
      this.arrival = "";
      this.at = "";
      this.looks = 0;
      this.flew = false;
      this.landed = false;
      /** @type {{ at: { lat: number, lon: number }, fac: any, tries: number, asks: boolean } | null} */
      this.field = null;
      this.said = "";
      if (this.course) {
        this.course.nextFlight();
      }
    }

    /**
     * The runway of fac the set-up's bug goes to, see linedUp: null for none,
     * or with the switch off.
     * @param {any} fac
     */
    linedUpAt(fac) {
      const runway = this.on ? linedUp(fac) : null;
      return runway && Object.assign(runway, { hand: !!this.course });
    }

    /**
     * Notes that SkyDemonConnect sets steps now: a bug of them isn't the
     * pilot's, and on runway, which the aircraft is lined up on, null for
     * none, the takeoff's is done.
     * @param {SetupStep[]} steps
     * @param {LinedUp | null} [runway]
     */
    sets(steps, runway) {
      const step = steps.find((s) => s.key === "hdg");
      if (step) {
        this.own = step.want;
        this.shownBy = Date.now() + BUG_SHOWN_MS;
        this.line = "";
        this.takeoff = runway ? runway.key : this.takeoff;
      }
      if (this.course) {
        this.course.sets(steps);
      }
    }

    /**
     * Looks at the aircraft, each second of a flight, once the avionics'
     * power lasted SETUP_POWER_MS, and sets the bug where a moment came, see
     * set: null for nothing. A bug that changed on the ground is the
     * pilot's until the takeoff, but not as the avionics start.
     * @returns {Promise<ArrivalTold | null> | null}
     */
    look() {
      const now = Date.now();
      const powered = avionicsPowered(this.setup.busSeen || avionicsBusSeen());
      this.powerAt = powered ? this.powerAt || now : 0;
      const settled = powered && now - this.powerAt >= SETUP_POWER_MS;
      this.settled = settled;
      if (!SimVar.GetSimVarValue("AUTOPILOT AVAILABLE", "bool")) {
        return null;
      }
      const bug = setupVar("hdg");
      const ground = onGround();
      if (this.shownBy) {
        // Shown or not taken: from now on, one that changes is the pilot's.
        const shows = sameSetupVar("hdg", bug, this.own);
        if (shows || now >= this.shownBy) {
          this.own = bug;
          this.shownBy = 0;
        }
      } else if (
        !ground ||
        isNaN(this.own) ||
        (!settled && !sameSetupVar("hdg", bug, this.seen))
      ) {
        this.own = bug;
      }
      this.seen = bug;
      if (flying()) {
        this.flew = this.landed = true;
        this.takeoff = "";
        this.field = null;
      }
      const slewed = slewing(readSim);
      const m =
        !settled || slewed || !this.on || !positionKnown()
          ? this.none()
          : ground
            ? this.atTakeoff()
            : this.atFinal();
      return m && !this.shownBy && !this.setting && !this.setup.runs()
        ? this.set(m, bug)
        : null;
    }

    /** At neither moment. */
    none() {
      this.at = "";
      this.looks = 0;
      return null;
    }

    /**
     * Counts the looks in a row at the moment of key.
     * @param {string} key
     */
    counted(key) {
      this.looks = key === this.at ? this.looks + 1 : 1;
      this.at = key;
      return this.looks;
    }

    /**
     * The runway the aircraft is about to take off on, null for none, or one
     * done: lined up on it, see LINED_UP_LOOKS. Not as it lands, touches and
     * goes, or stops and goes, until it left the runway. Backtracked with a
     * stop, the other direction counts anew. While it stands with a set-up
     * waiting, that one sets the bug to the runway's, see linedUpAt.
     */
    atTakeoff() {
      this.arrival = "";
      const kt = groundSpeedKt();
      const rolls = kt >= TAXI_KT;
      const fac = this.mine && this.airport(rolls || onRunway());
      const end = fac ? linedUp(fac) : null;
      if (!end) {
        this.landed = this.landed && (!fac || rolls);
        return this.none();
      }
      const waits = this.setup.on && this.setup.waiting;
      const looks = kt < MOVING_KT ? this.counted(end.key) : 0;
      if (looks === 0) {
        this.none();
      }
      return this.landed ||
        end.key === this.takeoff ||
        !(rolls || (looks >= LINED_UP_LOOKS && !waits))
        ? null
        : { key: end.key, magnetic: end.magnetic, of: "runway " + end.name };
    }

    /**
     * The final of the approach loaded the aircraft is established on, null
     * for none, or one done, see FINAL_LOOKS: by where it flies, not by the
     * avionics' leg, which may still be one before it on radar vectors. Done
     * until it was off that final, see OFF_FINAL_M, or on the missed
     * approach.
     */
    atFinal() {
      const f = this.final();
      if (!f) {
        return this.none();
      }
      const { ahead, off } = besideLine(f.at, f.course, planePosition());
      const turn = degreesApart(
        SimVar.GetSimVarValue("GPS GROUND TRUE TRACK", "degrees"),
        f.course,
      );
      if (
        f.missed ||
        turn > OFF_FINAL_DEG ||
        off > OFF_FINAL_M ||
        ahead < -FINAL_BEFORE_M - OFF_FINAL_M ||
        ahead > f.lengthM + OFF_FINAL_M
      ) {
        this.arrival = "";
        return this.none();
      }
      const on =
        turn <= FINAL_DEG &&
        off <= FINAL_OFF_M &&
        ahead >= -FINAL_BEFORE_M &&
        ahead <= f.lengthM &&
        SimVar.GetSimVarValue("PLANE ALT ABOVE GROUND", "feet") <
          FINAL_AGL_MAX_FT &&
        SimVar.GetSimVarValue("VERTICAL SPEED", "feet per minute") <
          FINAL_CLIMB_FPM;
      if (!on) {
        return this.none();
      }
      return this.counted(f.key) < FINAL_LOOKS || f.key === this.arrival
        ? null
        : {
            key: f.key,
            magnetic: f.magnetic,
            of: "final" + (f.name && " of " + f.name),
          };
    }

    /**
     * The sim's airport where the aircraft is, null while not known: the
     * set-up's departure until it flew, else the nearest, looked up once a
     * place, and only where asks, ARRIVAL_TRIES times at most.
     * @param {boolean} asks
     */
    airport(asks) {
      const { applied } = this.setup;
      const here = planePosition();
      const near = (/** @type {{ lat: number, lon: number }} */ p) =>
        distanceM(p.lat, p.lon, here.lat, here.lon) <= NEAR_START_M;
      if (!this.flew && applied && applied.departure) {
        if (near(applied.departure)) {
          return applied.departure;
        }
      }
      if (!this.field || !near(this.field.at)) {
        this.field = { at: here, fac: null, tries: 0, asks: false };
      }
      const field = this.field;
      const loader = this.setup.facLoader();
      if (asks && loader && !field.asks && field.tries < ARRIVAL_TRIES) {
        field.asks = true;
        field.tries++;
        airportHere(loader, SETUP_LOOKUP_MS, NEAR_START_M, true).then(
          (fac) => {
            // Asked no more, also with none there.
            field.fac = fac;
          },
          (e) => {
            console.error(
              "[SkyDemonConnect] heading bug: no runways: " + errorText(e),
            );
            field.asks = false;
          },
        );
      }
      return field.fac;
    }

    /**
     * Sets the bug, now, to m's, once, but not in HDG mode, which m waits
     * for to end, nor, for a takeoff, over the pilot's, nor where it is there
     * already: why not goes to the log, once. At a takeoff NAV1's course
     * alike, see course, but where the bug is the pilot's. The framework's
     * directors tell the sim of HDG mode, also as the flight director's
     * alone, and of TRK mode alike. UNCONFIRMED: that aircraft with an
     * autopilot of their own do. Returns what to tell, null for nothing.
     * Never fails.
     * @param {{ key: string, magnetic: number, of: string }} m
     * @param {number} now
     * @returns {Promise<ArrivalTold | null>}
     */
    async set(m, now) {
      const takeoff = onGround();
      const step = headingStep(m.magnetic, ", " + m.of);
      const hdg = SimVar.GetSimVarValue("AUTOPILOT HEADING LOCK", "bool");
      const own = takeoff && !sameSetupVar("hdg", now, this.own);
      const why = hdg
        ? "HDG mode is on"
        : own
          ? step.text(now) + " is the pilot's"
          : sameSetupVar("hdg", now, m.magnetic)
            ? "there already"
            : "";
      if (!hdg) {
        this[takeoff ? "takeoff" : "arrival"] = m.key;
      }
      if (why && this.said !== m.key + why) {
        this.said = m.key + why;
        setupNote(step.what + " not set for " + m.of + ": " + why);
      }
      const course =
        takeoff && !hdg && !own && this.course ? this.course.along(m) : null;
      const steps = (why ? [] : [step]).concat(course || []);
      if (
        steps.length === 0 ||
        !(await this.put(steps, { hdg: now, crs1: setupVar("crs1") }))
      ) {
        return null;
      }
      if (step.result) {
        this.line = String(step.shown);
      }
      if (course && this.course && course.result) {
        this.course.line = String(course.shown);
      }
      return bugTold(steps);
    }

    /**
     * Sets steps, the aircraft holding now before, by key: read back, not set
     * again, and left to the pilot from then on: no read again nor set again
     * of the set-up puts its own back. Whether it did, not once the flight
     * was left. Never fails.
     * @param {SetupStep[]} steps
     * @param {Record<string, number>} now
     */
    async put(steps, now) {
      const { flight } = this;
      const live = () => this.flight === flight;
      this.setting = true;
      try {
        const { applied } = this.setup;
        for (const { key } of steps) {
          const was = applied && applied.steps.get(key);
          if (applied && was) {
            applied.steps.set(key, Object.assign({}, was, { result: "kept" }));
          }
        }
        this.sets(steps);
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (!live()) {
          return false;
        }
        readSteps(steps, now, reads);
        for (const s of steps) {
          setupNote(String(s.shown), s.result === "not");
        }
        return true;
      } catch (e) {
        console.error("[SkyDemonConnect] heading bug: " + errorText(e));
        return false;
      } finally {
        this.setting = false;
      }
    }
  }
  // ---- end shared: heading-bug ----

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
   * engines running, see TURNAROUND_S, and one after a turnaround without
   * an engine start seen, e.g. in a glider, and restarted is told so, held
   * for the former, turned for the latter. Moved by slew off the ground,
   * the aircraft doesn't fly, see slewing. And, from each landing on until
   * the aircraft flies again, whether it has stood on blocks with every
   * engine stopped since, a turnaround, see ground, and where it took off,
   * see takeoffs: not started anew with the times, see forgetLegs. As the
   * pilot sets the sim's time of day, the times noted move with it, see
   * followClock. The EFB app's pilot log looks every second, see Tracker. A
   * route plugin looks as often, by a timer of its own, see its watchBlocks.
   * read is SimVar.GetSimVarValue, or one for tests.
   */
  class Blocks {
    /**
     * @param {(name: string, unit: string) => any} read
     * @param {(held: boolean, turned?: boolean) => void} [restarted]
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
      // slewed: the aircraft was moved by slew, from the ground, as of the
      // last look: see blockTimes.
      this.slewed = false;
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
      // running in the flight, see turnsAround. stillSince: when the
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
      // that it stayed up long enough to have moved off, see stayedUp;
      // flown, whether it flew since, as fast or high as for a takeoff.
      // airStart: the flight started in the air, flown without a lift-off
      // seen, so that none after it is its takeoff. rose: it was
      // TAKEOFF_AGL_FT up since its takeoff, see takeBack. told: where its
      // takeoff was and how often it landed since, null for one seen, or
      // none, see tookOff. lastLook is where the
      // aircraft was at the last look, and whether off the ground as fast
      // or high as for a takeoff, { at, up }, null before: see flies.
      this.airborneSince = null;
      this.lifted = false;
      this.flown = false;
      this.airStart = false;
      this.rose = false;
      /** @type {{ lat: number, lon: number, landings: number } | null} */
      this.told = null;
      /** @type {{ at: { lat: number, lon: number }, up: boolean } | null} */
      this.lastLook = null;
      /** @type {BlockTimes} */
      this.times = noTimes();
    }

    /**
     * Whether an engine runs, of the aircraft's, at least the first, and
     * their fuel flow together, in gallons an hour: { running, flow,
     * sims }. sims is the flow as the sim has it: where that is 0 of one
     * that runs, as seen in the COWS DA40, flow is what that aircraft shows
     * itself, see COWS_FLOW.
     */
    engines() {
      const read = this.read;
      const n = Math.max(1, simCount("NUMBER OF ENGINES", MAX_ENGINES, read));
      let running = false;
      let sims = 0;
      for (let i = 1; i <= n; i++) {
        running = running || engineRuns(i, read);
        sims += read("ENG FUEL FLOW GPH:" + i, "gallons per hour");
      }
      const own = running && !(sims > 0) && !!cowsDa40(read);
      const flow = own
        ? Math.max(0, Number(read(COWS_FLOW, "number")) || 0)
        : sims;
      return { running, flow, sims };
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
      // By slew from the ground, e.g. to another stand: no flight, however
      // high, nor is the end of it a landing.
      const slews = slewing(this.read);
      if (this.slewed || (slews && !!prev && prev.onGround)) {
        this.slewed = slews;
        this.lastLook = null;
        return false;
      }
      const flies = this.flies(gs, agl, onGround);

      if (prev && !prev.running && running) {
        this.engineStarted(zulu);
      }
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
      if (onGround) {
        this.airborneSince = null;
      } else {
        this.stayedUp(zulu, running, flies);
        if (flies) {
          this.flewOn();
        }
        this.rose = this.rose || agl >= TAKEOFF_AGL_FT;
      }

      // Also without a takeoff, for a flight started in the air.
      const landed = !!prev && !prev.onGround && onGround && this.flown;
      if (landed) {
        this.times.landing = zulu;
        this.landings++;
        this.ground = { landing: this.landings, stayed: false, turned: false };
        this.stillSince = null;
      }
      this.ran = this.ran || running;
      if (onGround) {
        this.flown = false;
        this.takeBack(gs);
        this.standsOrTaxies(zulu, gs, running);
        this.turnsAround(zulu, gs, running);
      }
      return landed;
    }

    /**
     * Notes at zulu that an engine runs, none having before, see blockTimes.
     * @param {number} zulu
     */
    engineStarted(zulu) {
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

    /**
     * Off the ground at zulu, see blockTimes: lifting off is moving off, at
     * airborneSince, as a helicopter may without taxiing, once the aircraft
     * flies, see flies, or stayed up for STAND_S: not as the sim's ground
     * flag drops for a moment, e.g. as it settles or as the flight starts.
     * The stand before then ends, also as one on blocks for a turnaround,
     * see standsOrTaxies, and the next starts as it stands again.
     * @param {number} zulu
     * @param {boolean} running
     * @param {boolean} flies
     */
    stayedUp(zulu, running, flies) {
      const since = this.airborneSince;
      if (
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
    }

    /**
     * Notes the takeoff of the aircraft as it flies, see flies, and starts
     * the times anew for a next flight, see blockTimes.
     */
    flewOn() {
      const since = this.airborneSince;
      if (this.ground && this.ground.turned && this.times.landing !== null) {
        // The next flight after a turnaround, no engine seen to start
        // since: its own times, and its own pilot log.
        this.restart();
        this.airborneSince = since;
        this.lifted = true;
        this.restarted(false, true);
      }
      this.flown = true;
      // Flies again: the stand after the landing, if any, is over.
      this.ground = null;
      if (this.liftOff) {
        this.takeoffs.push(this.liftOff);
        this.liftOff = null;
      }
      if (since === null) {
        this.airStart = this.airStart || this.times.takeoff === null;
        return;
      }
      if (this.nextOffBlocks !== null) {
        // The next flight, the engines kept running since the last: its
        // own times, and its own pilot log.
        const off = this.nextOffBlocks;
        this.restart();
        this.airborneSince = since;
        this.lifted = true;
        this.flown = true;
        this.flightTakeoff = this.takeoffs.length - 1;
        this.restarted(true);
        this.times.offBlocks = off;
      }
      const t = this.times;
      // Not after a landing of a flight started in the air, e.g. a
      // bounce or a touch and go: its takeoff came before it.
      if (t.takeoff === null && !this.airStart) {
        t.takeoff = since;
        this.rose = false;
      }
      // A touch and go, a bounce: the landing is the next one.
      t.landing = null;
      t.onBlocks = null;
      t.engineStop = null;
    }

    /**
     * Takes in the takeoff of the flight in the air, as SkyDemonConnect saw
     * it, null for none: where this began to look only in the air, as the EFB
     * app that starts as the pilot opens the tablet. It is this flight's
     * takeoff then, as one seen, but that nothing is known of the way since.
     * @param {ServerTakeoff | null} takeoff
     */
    tookOff(takeoff) {
      const { times, prev, clock } = this;
      if (
        !takeoff ||
        !this.airStart ||
        !clock ||
        !prev ||
        prev.onGround ||
        times.takeoff !== null
      ) {
        return;
      }
      const { lat, lon, landings } = takeoff;
      times.takeoff = timeOfDay(clock.zulu - takeoff.agoSec);
      this.airStart = false;
      this.rose = true;
      this.told = { lat, lon, landings };
      this.takeoffs.unshift({ lat, lon });
    }

    /**
     * Takes back the takeoff and its landing as the aircraft slows to taxi
     * after a hop, e.g. a takeoff rejected right after the lift-off: one of
     * HOP_S at most that never got TAKEOFF_AGL_FT up. The flight's takeoff is
     * the next one then. Only its times: ground, landings and takeoffs keep
     * it, as the aircraft did fly.
     * @param {number} gs
     */
    takeBack(gs) {
      const t = this.times;
      if (
        gs < TAXI_KT &&
        !this.rose &&
        t.takeoff !== null &&
        t.landing !== null &&
        secondsBetween(t.takeoff, t.landing) <= HOP_S
      ) {
        t.takeoff = null;
        t.landing = null;
      }
    }

    /**
     * Notes when the aircraft, on the ground after a landing, came on blocks
     * and stopped its engines, see blockTimes.
     * @param {number} zulu
     * @param {number} gs
     * @param {boolean} running
     */
    standsOrTaxies(zulu, gs, running) {
      const t = this.times;
      if (t.landing === null) {
        return;
      }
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
      if (running) {
        t.engineStop = null;
      } else if (this.prev && this.prev.running) {
        t.engineStop = zulu;
      }
    }

    /**
     * Notes whether the aircraft, on the ground after a landing, stands on
     * blocks with every engine stopped: a turnaround, until it flies again,
     * also once an engine starts since, for the next flight. Of an aircraft
     * whose engines were never seen running in the flight, e.g. an electric
     * one MSFS shows none of, or a glider, that tells nothing: once it stood
     * still for PARKED_S with its parking brake set, or for STILL_S without,
     * see stillStand. On blocks, as the block times have it, but by
     * stillSince, see forgetLegs.
     * @param {number} zulu
     * @param {number} gs
     * @param {boolean} running
     */
    turnsAround(zulu, gs, running) {
      const g = this.ground;
      if (!g) {
        return;
      }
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
     * engines tell nothing, see turnsAround, at zulu: still for PARKED_S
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

  /**
   * Follows the fuel on board for the avionics' fuel totalizer, see
   * Avionics' totalizer, at each look, every POLL_MS, see look: theirs
   * takes each drop of the fuel for fuel used, a load's too, and the
   * G3000's and the G3X Touch's start at none. On the ground with every
   * engine off, a change of more than FUEL_TOLERANCE_GAL since the fuel
   * it last held sets it again once the fuel is the same, within
   * TINY_GAL, at two looks in a row: the EFB app's Load, or a load
   * again, the sim's fuel menu, a fuel truck, or the EFB app's set-up
   * where the route plugin sets up none, e.g. a G3X Touch with an
   * external navigator. So does a totalizer at none, as the G3000's and
   * the G3X Touch's start or the G3000's after a power-on of its
   * avionics, see listen, once, also in the air or with an engine
   * running, e.g. at a start on the runway. Else never in the air or
   * with an engine running, where the totalizer counts the burn: the
   * fuel it holds follows it then, as it does a burn with the engines
   * off as slow as an APU's, see LOADS_BURN_GAL_MIN; a flight started
   * anew so keeps the figures of the one before until the next change
   * on the ground. Nor while a set-up of the route plugin runs, which
   * sets it itself: what that sets is what it holds, see took, so it
   * isn't set twice. Each set is logged once.
   */
  class FuelWatch {
    /**
     * @param {string} name the avionics', e.g. "G1000"
     * @param {Avionics["totalizer"]} part their totalizer
     * @param {() => any} bus their event bus, null without
     */
    constructor(name, part, bus) {
      this.name = name;
      this.part = part;
      this.bus = bus;
      // held: the fuel the totalizer holds as followed, in gallons, null
      // where it holds none, unset saying why, else "": the G1000's
      // starts at the fuel on board, taken at the first look. pending:
      // the fuel of a change at the look before, null without; at: the
      // sim time of the look before; off: the avionics' power is off, as
      // their power topic last said; anyway: the totalizer holds none,
      // as it started or the power came on since the last set, see
      // listen, so it is set once also in the air or with an engine
      // running, where no burn it counted is left to keep, e.g. at a
      // start on the runway or in the air; heard:
      // their bus whose power topic is listened to, null before.
      /** @type {number | null} */
      this.held = null;
      this.unset = part.none ? ", as it starts at none" : "";
      /** @type {number | null} */
      this.pending = null;
      this.at = NaN;
      this.off = false;
      this.anyway = !!part.none;
      this.heard = null;
    }

    /**
     * The avionics' fuel totalizer by their bus, see FuelTotalizer, null
     * without one: its set is taken as the fuel it holds, see took.
     * @returns {FuelTotalizer | null}
     */
    totalizer() {
      const bus = this.bus();
      if (!bus || typeof bus.pub !== "function") {
        return null;
      }
      const part = this.part;
      return {
        name: this.name,
        gallons: part.gallons,
        what: part.what,
        set: (gallons) => {
          try {
            return part.set(bus, gallons);
          } finally {
            // Also where it failed, which is said once.
            this.took(gallons);
          }
        },
      };
    }

    /**
     * Takes gallons as the fuel the totalizer holds, as just set.
     * @param {number} gallons
     */
    took(gallons) {
      this.held = gallons;
      this.pending = null;
      this.anyway = false;
    }

    /**
     * Listens to the avionics' power topic, if any, on bus, once: each
     * power-on sets the totalizer back to none, see FuelWatch, as the
     * G3000's MFD does, so it is set again, once, also in the air or
     * with an engine running, as no burn it counted is left to keep:
     * the fuel on board is the best it can hold then. While off, none
     * is set, as the power-on to come sets it back.
     */
    listen(bus) {
      const topic = this.part.power;
      if (
        !topic ||
        this.heard === bus ||
        typeof bus.getSubscriber !== "function"
      ) {
        return;
      }
      this.heard = bus;
      bus
        .getSubscriber()
        .on(topic)
        .handle((e) => {
          const on = !!e && e.current === true;
          if (on && this.off) {
            this.held = null;
            this.unset = ", as the avionics' power came on";
            this.pending = null;
            this.anyway = true;
          }
          this.off = !on;
        });
    }

    /**
     * Looks at the fuel on board, see FuelWatch, and sets the totalizer
     * where it changed and settled; not where hold, a set-up of the route
     * plugin runs, which sets it itself. Returns the line of its set, in
     * unit, the unit the route set up shows fuel in, see shownUnit, by
     * the aircraft's fuel weight, else in gallons, as the set-up's line
     * of it, e.g. "G1000 fuel totalizer set to 40.0 gal: the fuel on
     * board changed on the ground", or why it failed, logged, and kept
     * for SkyDemonConnect's log, see keepNotes; "" for none.
     * @param {boolean} hold
     * @param {string} [unit]
     */
    look(hold, unit) {
      const t = this.totalizer();
      if (!t) {
        return "";
      }
      this.listen(this.bus());
      const now = t.gallons();
      const at = simTime();
      const was = this.at;
      this.at = at;
      const grounded = onGround() && enginesOff();
      if (!grounded && !this.anyway) {
        // Burnt, which the totalizer counts.
        this.took(now);
        return "";
      }
      if (hold || this.off) {
        this.pending = null;
        return "";
      }
      if (this.held === null && !this.unset) {
        this.held = now;
        return "";
      }
      // As slow as an APU's burn since the look before: burnt too.
      const minutes =
        Number.isFinite(at) && Number.isFinite(was)
          ? Math.max(0, at - was) / 60
          : 0;
      const burnt = LOADS_BURN_GAL_MIN * minutes;
      if (this.held !== null && now < this.held) {
        this.held -= Math.min(this.held - now, burnt);
      }
      if (
        this.held !== null &&
        Math.abs(now - this.held) <= FUEL_TOLERANCE_GAL
      ) {
        this.pending = null;
        return "";
      }
      // Not yet settled while it moves by more than TINY_GAL a look, or
      // drops faster than an APU burns, e.g. as the tanks fill one after
      // the other, or a fuel truck slowly: set once it stops. After a
      // power-on in the air or with an engine running, any drop is
      // the engines' burn.
      const moved = this.pending === null ? NaN : now - this.pending;
      const drop = grounded ? Math.max(TINY_GAL, burnt) : Infinity;
      if (!(moved <= TINY_GAL && moved >= -drop)) {
        this.pending = now;
        return "";
      }
      const why =
        t.what + (this.held === null ? this.unset : " changed on the ground");
      let line;
      let bad = false;
      try {
        line =
          t.name +
          " " +
          t.set(now) +
          " set to " +
          fuelText(
            now,
            unit || "USG",
            SimVar.GetSimVarValue("FUEL WEIGHT PER GALLON", "pounds"),
            true,
          ) +
          ": " +
          why;
      } catch (e) {
        line = t.name + " fuel totalizer not set: " + errorText(e);
        bad = true;
      }
      console[bad ? "error" : "log"]("[SkyDemonConnect] " + line);
      keepNotes([line], false);
      return line;
    }
  }

  /**
   * done, what a set-up of the route plugin did, as setupDoneText has it,
   * with line, of the fuel watch's set, see FuelWatch.look, in place of
   * its line of the fuel totalizer of the avionics of name, else after
   * its lines: what the EFB app's page shows of it. done as it is where
   * either is "", or where it wouldn't fit in SETUP_DONE_MAX characters.
   * @param {string} done
   * @param {string} line
   * @param {string} name
   */
  function withFuelLine(done, line, name) {
    if (!done || !line) {
      return done;
    }
    const lines = done.split("\n");
    const i = lines.findIndex(
      (l, n) => n > 0 && l.startsWith(name + " fuel totalizer"),
    );
    if (i > 0) {
      lines[i] = line;
    } else {
      lines.push(line);
    }
    const text = lines.join("\n");
    return text.length <= SETUP_DONE_MAX ? text : done;
  }

  // How many routes' names are kept: see named and keptNames.
  const MAX_NAMES = 20;

  /**
   * Sets key to value in map, as its newest: the oldest goes past
   * MAX_NAMES.
   */
  function remember(map, key, value) {
    map.delete(key);
    map.set(key, value);
    if (map.size > MAX_NAMES) {
      map.delete(map.keys().next().value);
    }
  }

  /**
   * A load handed to the avionics: late once it took too long, taken
   * once a newer load or flight took over, loader v2's route loader of
   * it, to cancel: see loadV2.
   * @typedef {{ late: boolean, taken: boolean, loader: FlightPlanRouteLoader | null }} LoadRun
   */

  class SkyDemonConnectRoutePlugin extends sdk.AvionicsPlugin {
    onInstalled() {
      starting("route-plugin", () => this.install());
    }

    /**
     * Finds the avionics, and in the instrument of theirs that loads the
     * routes, asks SkyDemonConnect for them from then on.
     */
    install() {
      // null only for avionics not known, of which nothing else runs.
      /** @type {Avionics} */
      this.avionics = /** @type {Avionics} */ (avionicsOf(this.binder));
      if (!this.avionics) {
        console.error(
          "[SkyDemonConnect] avionics not known, plugin not run: the EFB app" +
            " sends the routes",
        );
        reportStart("route-plugin", "avionics not known, plugin not run");
        return;
      }
      const avionics = this.avionics.name;
      // Once, in each of their instruments, before anything else may use
      // them.
      console.log(hooksLine(avionics, this.avionics.hooks));
      // fuel follows the fuel on board for the avionics' fuel totalizer,
      // by their binder's event bus, read as it looks: see FuelWatch.
      // fuelError: the error the look before failed with, "" without;
      // fuelLine: the line of its last set in this flight, see lookFuel,
      // "" for none, or none since the set-up's own.
      /** @type {FuelWatch} */
      this.fuel = new FuelWatch(avionics, this.avionics.totalizer, () => {
        const binder = this.binder;
        return (binder && binder.bus) || null;
      });
      this.fuelError = "";
      this.fuelLine = "";
      this.watchFuel();
      if (!this.avionics.here) {
        console.log(
          "[SkyDemonConnect] route plugin not run here: " +
            (this.avionics.why ||
              "another of the " + avionics + "'s instruments loads the routes"),
        );
        return;
      }
      // Of the one instrument that asks SkyDemonConnect, for its log too.
      keepHooks(this.avionics.hooks);
      if (!this.avionics.loads) {
        const why = "no route loader in the " + avionics + ", plugin not run";
        console.error("[SkyDemonConnect] " + why);
        reportStart("route-plugin", why);
        return;
      }
      // The G1000 v1 has no route loader: see loadV1. The others are v2.
      this.version =
        avionics !== "G1000" ||
        (garmin && garmin.GarminPrimaryFlightPlanRouteLoader)
          ? "v2"
          : "v1";
      // The requests name the avionics, but for the G1000's.
      this.url =
        ROUTE_URL +
        (this.avionics.client
          ? "&client=" + queryValue(this.avionics.client)
          : "");
      // Whether another instrument changes the flight plan as a whole:
      // see idle.
      /** @type {{ (): boolean, clear?: () => void }} */
      this.busy = this.avionics.elsewhere
        ? syncedBatches(this.fms())
        : () => false;
      // What is of one flight alone is set by freshFlight, below.
      // pending is the route a dialog asks about. asked counts the dialogs
      // opened, so that only the latest one's answer loads pending. dialog
      // and dialogInput are the G1000's dialog and the input of our last
      // question in it: see dialogBusy and askAgain.
      // pickSeen is the save, see saveOf, of the route the pilot last
      // picked in SkyDemonConnect, so that each pick counts once: see
      // isNew.
      /** @type {string | null} */
      this.pickSeen = null;
      this.pending = null;
      /** @type {number} */
      this.asked = 0;
      this.dialog = null;
      this.dialogInput = null;
      // A route saved before the flight, by its savedAt, is often an old
      // one, for another airport: only offered near its start. startedAt
      // is when the flight started. askFrom is when a flight after the
      // first asks first, see newFlight: the first waits in install.
      this.startedAt = Date.now();
      /** @type {number} */
      this.askFrom = 0;
      // blocks: the aircraft's block times, as the EFB app's pilot log
      // tells them, looked at every BLOCKS_MS, see watchBlocks, by which
      // a turnaround after a landing sets up anew, see setupFlew.
      /** @type {Blocks} */
      this.blocks = new Blocks(
        (name, unit) => SimVar.GetSimVarValue(name, unit),
        (held) => {
          if (held) {
            this.liftPending = true;
            this.liftedAt = Date.now();
            this.setup.nextFlight();
          }
        },
      );
      // pollTimer is the next poll's timer, null while none waits, see
      // pollIn.
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.pollTimer = null;
      this.warned = false;
      // setup sets up the cockpit for setupFor, the route last loaded by
      // itself at its start, also should it be asked about after all over
      // another's flight plan there, until it is offered away from it or
      // its load fails, or with LOAD on the ground before it got there, see
      // answered: see setUp. setupDone is what it did, for the EFB
      // app's page, which SkyDemonConnect hands on, "" for nothing yet in
      // this flight: see pollUrl. It looks up a departure not found
      // again with the FMS's facility loader.
      /** @type {CockpitSetup} */
      this.setup = new CockpitSetup(() => {
        const fms = this.fms();
        return fms && fms.facLoader ? fms.facLoader : null;
      });
      // The set-up sets the avionics' fuel totalizer once it loaded the
      // fuel, see fuelTotalizer. setupRuns counts the set-ups running,
      // see saySetup, with their loads and sets again, while which the
      // fuel watch sets none, see lookFuel.
      this.setup.totalizer = () => this.fuelTotalizer();
      /** @type {number} */
      this.setupRuns = 0;
      // And steps the avionics' altitude select away and back where it
      // isn't initialised, see altSelectInitialized.
      this.setup.altInitialized = () => this.altSelectInitialized();
      this.setup.bug.final = () => this.avionicsPlan.final;
      this.setup.nextVor.way = () => this.avionicsPlan.wayAhead(this.fms());
      // Why a tap's set-up left what was set up as it is, once it waited.
      this.setup.onNotAnew = (why) => {
        message("Cockpit not set up anew: " + why, true);
      };
      // altSelect: what the avionics' event bus, bus, last told of their
      // altitude select, see altSelectInitialized.
      /** @type {{ bus: EventBus | null, initialized: boolean | null }} */
      this.altSelect = { bus: null, initialized: null };
      // setupRun is the last set-up's number, setupSaid its summary, the
      // MFD's, see saySetup.
      this.setupSaid = "";
      /** @type {number} */
      this.setupRun = 0;
      // power: the bus whose power topic is listened to, null before, and
      // what it last told, see listenPower; unlit: the question last open
      // while their power was off, by asked, 0 for none, see
      // closedByPower. loading counts the loads running.
      /** @type {{ heard: EventBus | null, on: boolean | undefined }} */
      this.power = { heard: null, on: undefined };
      /** @type {number} */
      this.unlit = 0;
      /** @type {number} */
      this.loading = 0;
      // names are the routes' names by their ID, once their airports are
      // known: see routeName.
      /** @type {Map<string, string>} */
      this.names = new Map();
      // lookups are those of the names running, by the routes' ID: see
      // lookUpName.
      /** @type {Map<string, Promise<Error | null>>} */
      this.lookups = new Map();
      // kept are the names of the routes' points as they first came, by
      // their ID: see keptNames.
      /** @type {Map<string, (string | undefined)[]>} */
      this.kept = new Map();
      // loads runs one load after the other: v1's is many steps. flight
      // counts the flights, see newFlight: a load goes only into the one
      // it was for. inLoader is done once the G1000 is done with the
      // last load handed to it, at most after LOADER_MS; run is that
      // load's, run.late once it took too long, run.taken once a newer
      // load or flight took over: see loadV2.
      /** @type {number} */
      this.flight = 0;
      /** @type {Promise<unknown>} */
      this.inLoader = Promise.resolve();
      /** @type {LoadRun | null} */
      this.run = null;
      /** @type {Promise<unknown>} */
      this.loads = Promise.resolve();
      this.freshFlight();
      // ownLoaded is done once the G1000 has loaded its own route, see
      // ownPlan.
      this.ownLoaded = this.ownSettled();
      console.log(
        "[SkyDemonConnect] route plugin installed in the " +
          (avionics === "G1000" ? "G1000 " + this.version : avionics),
      );
      // startLate: the flight's start wasn't seen within START_MS.
      this.startLate = false;
      this.watchBlocks();
      this.watchFlights();
      flightStarted()
        .then(() => {
          this.startedAt = Date.now();
          // Its reset came as the instrument loaded, before the flight.
          this.setup.flightStarts();
        })
        .catch((e) => {
          this.startLate = true;
          console.error(
            "[SkyDemonConnect] flight start not seen: " + errorText(e),
          );
        })
        .then(() => sleep(AFTER_START_MS))
        .then(() => this.poll());
    }

    // The G3000's GTC calls these of each of its plugins, the G3X Touch
    // onInit, as their abstract plugins have them: none does anything.
    onInit() {}

    registerGtcViews() {}

    getKnobStateOverrides() {
      return null;
    }

    getLabelBarHandlers() {
      return null;
    }

    onGtcInteractionEvent() {
      return false;
    }

    /**
     * The FMS of the flight plan the routes go to, see avionicsOf, null
     * without.
     */
    fms() {
      const binder = this.binder;
      return binder && binder.fms ? this.avionics.fms(binder) || null : null;
    }

    /**
     * The avionics' fuel totalizer, see CockpitSetup.totalizer, by their
     * event bus, the binder's, which syncs it to their other instruments,
     * e.g. the G3000's MFD, whose totalizer it is. null without. Its set
     * is the fuel watch's too, see FuelWatch.took, so that it doesn't set
     * it again.
     * @returns {FuelTotalizer | null}
     */
    fuelTotalizer() {
      return this.fuel.totalizer();
    }

    /**
     * Follows the fuel on board for the avionics' fuel totalizer, see
     * lookFuel, every POLL_MS, by a timer of its own, whether
     * SkyDemonConnect answers or not, in the instrument whose totalizer
     * it is, also where the route plugin isn't run there, e.g. a G3X
     * Touch's first display with an external navigator: one timer each,
     * started as the plugin is installed, which a look that fails
     * doesn't stop.
     */
    watchFuel() {
      if (!this.avionics.totalizer.here) {
        return;
      }
      setTimeout(() => {
        try {
          this.lookFuel();
        } finally {
          this.watchFuel();
        }
      }, POLL_MS);
    }

    /**
     * Looks at the fuel on board for the totalizer, see FuelWatch.look,
     * in a flight: held while a set-up of the route plugin runs, see
     * setupRuns, which loads the fuel and sets the totalizer itself, and
     * which a plugin that loads no routes has none of. Its line is in the
     * unit the route set up last shows fuel in, in gallons after the
     * airport alone, which has none, as before a set-up, and takes the
     * place of the set-up's own of the totalizer in what the EFB app's
     * page shows, see fuelLine. A look that fails is logged once for each
     * error in a row, see fuelError.
     */
    lookFuel() {
      try {
        if (inFlight()) {
          const setup = this.setup;
          const told = setup && setup.toldLast;
          const line = this.fuel.look(
            this.setupRuns > 0,
            told && !airportOnly(told.route) ? shownUnit(told.route) : "",
          );
          if (line && setup) {
            this.fuelLine = line;
            this.setupDone = withFuelLine(
              this.setupDone || "",
              line,
              this.avionics.name,
            );
          }
        }
        this.fuelError = "";
      } catch (e) {
        const why = errorText(e);
        if (why !== this.fuelError) {
          this.fuelError = why;
          console.error("[SkyDemonConnect] fuel on board not followed: " + why);
        }
      }
    }

    /**
     * Looks at the aircraft for its block times, see lookBlocks, every
     * BLOCKS_MS, by a timer of its own, whether SkyDemonConnect answers
     * or not, as often as the EFB app's pilot log does. A look with each
     * poll missed a short roll between two polls, which ends a stand on
     * blocks, where the EFB app saw it. A roll shorter than BLOCKS_MS
     * may still be seen by one of them only. One timer, started as the
     * plugin is installed, which a look that fails doesn't stop.
     */
    watchBlocks() {
      setTimeout(() => {
        try {
          this.lookBlocks();
        } finally {
          this.watchBlocks();
        }
      }, BLOCKS_MS);
    }

    /**
     * Looks at the aircraft for its block times, see Blocks.lookNow, in a
     * flight, at the avionics' power after a landing, see
     * CockpitSetup.lookPower, at COM1 and NAV1, see StandbyWatch.look, and for
     * the heading bug, see HeadingBug.look. A takeoff after a long stand on
     * blocks with the engines running is so told between two polls, and decided
     * with the next answer that tells, see liftPending.
     */
    lookBlocks() {
      if (inFlight()) {
        this.blocks.lookNow();
        this.setup.lookPower(this.blocks);
        this.setup.next.look();
        this.setup.nextVor.look();
        this.sayHeadingBug(this.setup.bug.look());
      }
    }

    /**
     * Whether the avionics' altitude select is initialised, see
     * CockpitSetup.altInitialized, as WT's AltitudeSelectManager
     * publishes it on their event bus, the binder's, synced to their
     * other instruments and cached, so that it is told at once to one
     * that subscribes late: until its first input that changes the
     * altitude, the PFD shows none selected and the autopilot arms no
     * altitude capture. null where it isn't told, e.g. without the bus.
     * @returns {boolean | null}
     */
    altSelectInitialized() {
      const binder = this.binder;
      const bus = binder && binder.bus;
      if (!bus || typeof bus.on !== "function") {
        return null;
      }
      if (this.altSelect.bus !== bus) {
        /** @type {{ bus: EventBus, initialized: boolean | null }} */
        const told = { bus, initialized: null };
        this.altSelect = told;
        bus.on(ALT_SELECT_INITIALIZED, (v) => {
          told.initialized = !!v;
        });
      }
      return this.altSelect.initialized;
    }

    /**
     * Starts over with each flight after the first the instrument sees,
     * should it outlive one, which loads, briefs or goes to the menu in
     * between, one MSFS restarted too, which SkyDemonConnect's answers
     * tell, see pollOnce, and with the first one if its start
     * came after START_MS: a route saved before it is then only loaded at
     * its start, and the G1000's own route is waited for again. Leaving
     * one ends it at once, see leaveFlight. Another state in between,
     * e.g. should a pause be one, starts nothing.
     */
    watchFlights() {
      const G = gameStates();
      const state = sdk.GameStateProvider && G && sdk.GameStateProvider.get();
      if (!state || typeof state.sub !== "function") {
        return;
      }
      const away = awayStates(G);
      let flying = false;
      let left = false;
      state.sub((s) => {
        if (s === G.ingame) {
          if (left || (!flying && this.startLate)) {
            left = false;
            this.startLate = false;
            this.newFlight();
          }
          flying = true;
        } else if (flying && away.includes(s)) {
          flying = false;
          left = true;
          console.log("[SkyDemonConnect] the flight left");
          this.leaveFlight();
        }
      }, true);
    }

    /**
     * Waits for the G1000's own route, see ownRouteLoaded, and notes the
     * flight plan it left as ownPlan, once it is done changing it. Never
     * fails.
     */
    async ownSettled() {
      const flight = this.flight;
      await ownRouteLoaded(this.version);
      const fms = this.fms();
      try {
        if (fms && fms.hasPrimaryFlightPlan()) {
          await idle(fms, this.busy);
          if (this.flight === flight) {
            this.ownPlan = planSignature(fms);
          }
        }
      } catch (e) {
        console.error(
          "[SkyDemonConnect] the G1000's route not noted: " + errorText(e),
        );
      }
    }

    /**
     * Whether the flight plan is one neither SkyDemonConnect nor the
     * G1000 loaded as the flight started, e.g. one typed in, one changed
     * since, or one another tool loaded, such as Navigraph's: then not
     * replaced without asking. An empty one, or one the FMS can't tell,
     * is none, as is, for route, the route before it of its file, flown,
     * see flownBefore; one it can't read, reading it throws, is asked
     * about, as it may be another's.
     * @param {ServerRoute | null} route
     */
    foreignPlan(fms, route) {
      let plan;
      try {
        plan = planLegs(fms);
      } catch (e) {
        console.error(
          "[SkyDemonConnect] flight plan's legs not read, asked first: " +
            errorText(e),
        );
        return true;
      }
      if (plan === null || plan === "" || plan === this.ownPlan) {
        return false;
      }
      if (this.loadedPlan && this.loadedPlan.plan === plan) {
        return false;
      }
      return !this.flownBefore(fms, route);
    }

    /**
     * Whether the flight plan is the route that route follows, see its
     * follows: SkyDemonConnect serves route as the next of its file once
     * the aircraft flew that one and stopped at route's start, 20 s of
     * the sim's time on the ground below 30 kt, so that flight is over.
     * The route loaded last, its legs as loaded but for the procedures
     * the pilot added or changed on the way, a departure, arrival or
     * approach, a hold, a Direct-To, and the legs the G1000 changes with
     * them, as routeSignature and sameRoute tell: any other change, e.g.
     * a waypoint added, or a plan for the next flight entered, is the
     * pilot's.
     * @param {ServerRoute | null} route
     */
    flownBefore(fms, route) {
      const before = this.loadedPlan;
      if (!route || !route.follows || !before || before.id !== route.follows) {
        return false;
      }
      return sameRoute(before.route, routeSignature(fms));
    }

    /**
     * Notes the flight plan a load of route that failed left, left as
     * loadNow has it, as route's where the load changed it, e.g. one that
     * threw midway, now and again once the load itself ends, e.g. one the
     * G1000 finished too late: its retry doesn't take the plan for
     * another's, see foreignPlan. Not once a newer load or flight took
     * over, nor when LOADER_MS is up without the load ending: a plan
     * changed meanwhile may be the pilot's, and the retry asks.
     * @param {ServerRoute} route
     */
    leftBy(route, left) {
      const note = () => {
        if (left.run.taken) {
          return;
        }
        try {
          const plan = planSignature(left.fms);
          if (plan !== left.before) {
            this.loadedPlan = { id: route.id, plan };
          }
        } catch (e) {
          console.error(
            "[SkyDemonConnect] the plan left not noted: " + errorText(e),
          );
        }
      };
      note();
      left.loading.then(note, note);
    }

    /**
     * Ends the flight before, as it is left, see watchFlights, and again
     * as the next one starts, see newFlight: its loads end at their next
     * step, a dialog still open loads nothing, the MFD's texts waiting
     * aren't shown, and the polls ask for no route in between, see
     * pollOnce.
     */
    leaveFlight() {
      // Our question of the flight left, should it still be open.
      this.closeDialog("the question of the flight before");
      this.pending = null;
      this.asked++;
      dropMessages();
      // The next flight's loads wait only for the G1000 to be done with
      // the last one's, should it still be: the others end at their next
      // step, see loadNow.
      this.flight++;
      if (this.run) {
        this.run.taken = true;
      }
      this.loads = this.inLoader;
    }

    /**
     * Sets what the plugin holds of one flight to what it is before its
     * first answer, as it is installed and with each new flight, see
     * newFlight.
     */
    freshFlight() {
      // simFlight is the sim's flight its answers told last in this
      // flight, null for none yet: one that changes is a flight MSFS
      // restarted, see pollOnce.
      /** @type {number | null} */
      this.simFlight = null;
      // lastId is the route last loaded or asked about, deferred the one
      // not asked about yet as the avionics ask a question of their own,
      // the G1000's, the G3000's or the G3X Touch's, askNext that route
      // where its load would have asked, see askOrDefer.
      this.lastId = null;
      this.deferred = null;
      /** @type {string | null} */
      this.askNext = null;
      // waiting: the route last offered waits for the aircraft's position,
      // or, forStart, for the aircraft at its start, { forStart, asked },
      // asked: it was asked about elsewhere, see askOrDefer; null when it
      // doesn't: see recheck.
      // seen: whether the aircraft has flown in this flight, see
      // flightSeen.
      this.waiting = null;
      /** @type {FlightSeen} */
      this.seen = notFlown();
      // elsewhere is the ID of the route offered while it is no route for
      // this flight, see startsElsewhere, null else: its destination isn't
      // preset, see presetArrival, and the airport where the aircraft
      // stands sets up instead, see setUpAirport.
      /** @type {string | null} */
      this.elsewhere = null;
      // firstRoute: the ID of the flight's first route, which alone may be
      // none for it, see offer, null before one came; decidedPos: where
      // the aircraft stood as which route counts was last decided, at the
      // flight's first answer, in a turnaround or after a move, see
      // movedOnGround, null before.
      /** @type {{ lat: number, lon: number } | null} */
      this.decidedPos = null;
      // movePending: a move on the ground is decided with the first
      // answer that tells, see pollOnce; moveRestarted: a set-up done
      // before it started over, see CockpitSetup.moved; liftPending: so
      // is a takeoff after a long stand on blocks with the engines
      // running, which blocks tells of between two polls, see
      // watchBlocks and decideLifted.
      this.movePending = false;
      this.moveRestarted = false;
      this.liftPending = false;
      // liftedAt: when the aircraft took off so, by Date.now, 0 before:
      // a route saved since counts for that flight, see decideLifted.
      /** @type {number} */
      this.liftedAt = 0;
      // liftRetry: the save of the route decideLifted asked about, see
      // saveOf, until answered: should the ask fail, asked again by offer,
      // not taken as one saved before the flight; null without. dealt:
      // the save of the route last loaded or answered, LOAD or KEEP, and
      // the landing, as blocks counts them, it was then, { key, landing },
      // null before: not asked about again after a takeoff from that
      // stand, see dealtAtStand.
      /** @type {string | null} */
      this.liftRetry = null;
      /** @type {{ key: string, landing: number } | null} */
      this.dealt = null;
      // chosen: the ID of the route the pilot last had loaded, with LOAD
      // or a tap in the EFB app, and the landing it was then, as in dealt,
      // null for none and once the aircraft moved on the ground: see chose.
      /** @type {{ id: string, landing: number } | null} */
      this.chosen = null;
      /** @type {string | null} */
      this.firstRoute = null;
      // failures counts the requests in a row SkyDemonConnect didn't
      // answer, toldDown is what the MFD said of it, "" for nothing: none
      // of the flight before count, as in the EFB app.
      /** @type {number} */
      this.failures = 0;
      this.toldDown = "";
      // unreadable: the MFD and the log said that SkyDemonConnect's
      // answer can't be read, once until one can.
      this.unreadable = false;
      // retried is the save of a route, see saveOf, asked for again after
      // a failed load; failedSave the save of one not loaded, as it failed
      // again or wasn't offered, offered again when saved anew.
      this.retried = null;
      this.failedSave = null;
      // askFailed is the save of the route whose question last failed to
      // show, see saveOf, and when to offer it again, at, Infinity once
      // it was, until it is answered: see notOffered. null without.
      /** @type {{ id: string, savedAt: number, key: string, at: number } | null} */
      this.askFailed = null;
      // confirmed is the save of a route the pilot chose LOAD for whose
      // load failed, whether that load was to set up the cockpit, and the
      // Direct-To it found, see load: tried again without asking again.
      // declined is the save of the route last asked about that the pilot
      // answered with KEEP, moved on as the same route is saved again, see
      // noteRoute, null without: a turnaround, or its start, asks about it
      // again rather than loading it by itself, see armAtStart and offer.
      /** @type {{ key: string, setup: boolean, direct?: ReturnType<typeof directToOf> } | null} */
      this.confirmed = null;
      /** @type {{ id: string, savedAt: number, key: string } | null} */
      this.declined = null;
      // tapped is the save of the route last loaded with a tap in the EFB
      // app, until it is, or LOAD or KEEP is answered: see loadWanted.
      /** @type {string | null} */
      this.tapped = null;
      // routeTold is what became of the route last offered or loaded, for
      // the EFB app's page and the tray, null for nothing to say: see
      // tells and toldQuery.
      /** @type {{ id: string, state: string, text: string } | null} */
      this.routeTold = null;
      // setupFor and setupDone: see setup; setupPlan is the number of the
      // fuel and payload the last set-up was to load, 0 for none, see
      // notePlan; fuelLine: see fuel.
      /** @type {string | null} */
      this.setupFor = null;
      this.setupDone = "";
      this.setupPlan = 0;
      this.fuelLine = "";
      // cut: the avionics' power went off with a flight plan held, or
      // while run, a load, ran, until it is told whether they emptied the
      // plan, see emptied, null else.
      /** @type {{ run: LoadRun | null } | null} */
      this.cut = null;
      // reason is why SkyDemonConnect last said it has no route, "" for
      // none: see because.
      this.reason = "";
      // loadedPlan is the route last loaded, { id, plan, route }, plan as
      // planSignature has it once loaded, route as routeSignature does.
      // loaded is the route last loaded and its plan, as resolve made it,
      // { route, plan, text }, text what the MFD said of it, null before:
      // a turnaround sets it up by them, see turnaroundRearm. ownPlan is
      // the flight plan the G1000 loaded of its own, as planSignature has
      // it, null until ownLoaded: see foreignPlan. It loads it again in
      // each flight: not a change of the pilot's.
      // avionicsPlan tells the EFB app's pilot log where the avionics' flight
      // plan is another than the route as loaded, see pollUrl.
      this.loadedPlan = null;
      this.loaded = null;
      this.ownPlan = null;
      /** @type {AvionicsPlan} */
      this.avionicsPlan = new AvionicsPlan(this.avionics.client === "g3x");
    }

    /**
     * Forgets the flight before: see watchFlights, and pollOnce, as the
     * sim restarted the flight.
     */
    newFlight() {
      console.log("[SkyDemonConnect] a new flight");
      this.leaveFlight();
      this.startedAt = Date.now();
      // Its first request comes AFTER_START_MS later, as the first
      // flight's does after install's wait.
      this.askFrom = this.startedAt + AFTER_START_MS;
      // Nor later, should a poll wait longer, e.g. RETRY_MS as
      // SkyDemonConnect didn't answer in the flight before: the EFB app
      // counts on it, see settleUntil there.
      if (this.pollTimer !== null) {
        clearTimeout(this.pollTimer);
        this.pollIn(AFTER_START_MS);
      }
      this.blocks.reset();
      this.setup.reset();
      this.freshFlight();
      this.kept.clear();
      if (this.busy.clear) {
        this.busy.clear();
      }
      this.ownLoaded = this.ownSettled();
    }

    /**
     * The names of route's points as it first came in this flight, which
     * name its user waypoints, see pointNames, also when it is loaded
     * again after more names came; the latest few routes' are kept. The
     * EFB app keeps those of its own first answer, which may differ where
     * names came in between.
     * @param {ServerRoute} route
     */
    keptNames(route) {
      if (!this.kept.has(route.id)) {
        remember(this.kept, route.id, pointNames(route));
      }
      return this.kept.get(route.id);
    }

    /**
     * A route's name: see routeName, the file's until its airports are known.
     * @param {ServerRoute} route
     */
    nameOf(route) {
      return this.names.get(route.id) || route.name;
    }

    /**
     * Notes a route's name, the latest few routes'.
     * @param {ServerRoute} route
     */
    named(route, name) {
      remember(this.names, route.id, name);
    }

    /**
     * Finds the airports a route's name is of, to ask by it: see
     * routeName. Without, it keeps its file's. One lookup per route at a
     * time, which a load waits for rather than search again: see
     * loadNow. Never fails: the error, else null.
     * @param {ServerRoute} route
     */
    lookUpName(route) {
      const running = this.lookups.get(route.id);
      if (running) {
        return running;
      }
      const fms = this.fms();
      const points = route.points;
      const last = points[points.length - 1];
      if (
        this.names.has(route.id) ||
        !fms ||
        !fms.facLoader ||
        points.length < 2 ||
        !points[0].aerodrome ||
        !last.aerodrome
      ) {
        return Promise.resolve(null);
      }
      const lookup = (async () => {
        try {
          const departure = await nearestAirport(fms.facLoader, points[0]);
          const destination = await nearestAirport(fms.facLoader, last);
          this.named(route, routeName(route, departure, destination));
          return null;
        } catch (e) {
          console.log(
            "[SkyDemonConnect] " +
              route.name +
              ": no airports for its name: " +
              errorText(e),
          );
          return e;
        } finally {
          this.lookups.delete(route.id);
        }
      })();
      this.lookups.set(route.id, lookup);
      return lookup;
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
        logError("poll", e);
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

    /** Asks for the route, again and again, whatever happens. */
    async poll() {
      this.pollIn(await this.pollCaught());
    }

    /** Polls ms from now, see poll: pollTimer, null once it does. */
    pollIn(ms) {
      this.pollTimer = setTimeout(() => {
        this.pollTimer = null;
        this.poll();
      }, ms);
    }

    /**
     * Asks for the route once, in a flight, and returns when to ask again.
     * An answer that comes once the flight was left is none of the next.
     */
    async pollOnce() {
      if (!inFlight()) {
        return POLL_MS;
      }
      // A flight after the instrument's first asks AFTER_START_MS after
      // it started too, as the first does, see newFlight: the EFB app
      // counts on it.
      const wait = this.askFrom - Date.now();
      if (wait > 0) {
        return wait;
      }
      const flight = this.flight;
      this.listenPower();
      // Also while SkyDemonConnect doesn't answer: a route waiting for its
      // start isn't loaded once it answers again after a landing there.
      // The block times are looked at by a timer of their own, see
      // watchBlocks.
      this.seen = flightSeen(this.seen);
      this.forgetPlace(this.setupFlew());
      // The record of the fuel and payload follows the aircraft, see
      // CockpitSetup.lookLoads, as the EFB app's does, so that the burn
      // isn't taken for the pilot's change by a set-up in a turnaround.
      this.setup.lookLoads();
      // The cockpit set-up, of a route waiting for the avionics' power,
      // or for a turnaround after a landing.
      this.saySetup(
        this.setup.tick(
          () => this.flight === flight && inFlight(),
          this.setupFlew(),
        ),
      );
      // What the set-up logged goes with it, kept for the next where
      // SkyDemonConnect doesn't answer: see setupNote.
      const notes = takeNotes();
      const asked = await askServer(this.pollUrl(notes));
      if (!asked.resp) {
        keepNotes(notes, true);
      }
      // The flight was left meanwhile: its request, answered or not,
      // counts for nothing in the next, see newFlight.
      if (this.flight !== flight) {
        return POLL_MS;
      }
      if (!asked.resp) {
        return this.down(asked.e, asked.text) ? RETRY_MS : POLL_MS;
      }
      const resp = asked.resp;
      this.up();

      const updated = updatedText(resp, "plugin");
      if (updated && !this.warned) {
        this.warned = true;
        message(updated, true, true);
      }

      // 404: no route saved yet, or why there is none. One that can't be
      // read is said once, as the EFB app says it, until one can, and so
      // is logged; not on the MFD while SkyDemonConnect says it was
      // updated, which tells why: that is said once, and this not at all
      // then.
      let answer;
      try {
        answer = routeOf(resp, asked.body);
      } catch (e) {
        if (!this.unreadable) {
          console.error("[SkyDemonConnect] unreadable route: " + errorText(e));
          if (!updated) {
            message("SkyDemonConnect's route can't be read", true, true);
          }
        }
        this.unreadable = true;
        return POLL_MS;
      }
      this.unreadable = false;
      if (this.flight !== flight || !inFlight()) {
        return POLL_MS;
      }
      // MSFS restarted the flight, which passes no menu, loading or
      // briefing, should the instrument outlive it: a new flight, as
      // watchFlights starts one, which asks AFTER_START_MS later.
      if (simRestarted(this.simFlight, answer.simFlight)) {
        console.log(
          "[SkyDemonConnect] the sim restarted the flight, as its flight " +
            answer.simFlight +
            " after " +
            this.simFlight,
        );
        this.newFlight();
        return POLL_MS;
      }
      if (answer.simFlight !== null) {
        this.simFlight = answer.simFlight;
      }
      this.because(answer.reason);
      const route = answer.route;
      this.followSetup(answer);
      if (route) {
        this.noteRoute(route);
      }
      // Moved on the ground far beyond a taxi, not flown: as at a start,
      // the set-up starts over, and which route counts is decided anew,
      // with this answer or the first after it that tells, see
      // decideMoved. Else where it was first decided in the flight.
      const flew = this.setupFlew();
      if (this.movedOnGround(flew)) {
        console.log(
          "[SkyDemonConnect] the aircraft moved on the ground, not flown," +
            " to " +
            whereText() +
            ": which route counts is decided anew there",
        );
        // Whether a set-up done before the move starts over, see
        // CockpitSetup.moved, kept until it is decided.
        this.moveRestarted = this.setup.moved() || this.moveRestarted;
        this.movePending = true;
        this.chosen = null;
        this.decidedPos = planePosition();
      } else if (
        flew === false &&
        !this.decidedPos &&
        positionKnown() &&
        onGround()
      ) {
        this.decidedPos = planePosition();
      }
      const decideMove =
        this.movePending && (!!route || noneKind(answer.reason) !== "wait");
      const restarted = !!this.moveRestarted;
      if (decideMove) {
        this.movePending = false;
        this.moveRestarted = false;
      }
      // Taken off after a long stand on blocks with the engines running,
      // decided with this answer or the first after it that tells.
      if (this.liftPending && (!!route || noneKind(answer.reason) !== "wait")) {
        this.liftPending = false;
        try {
          this.decideLifted(route, flight);
        } catch (e) {
          this.pending = null;
          if (route) {
            this.notOffered(route, e);
          }
        }
      }
      if (route) {
        try {
          if (decideMove) {
            await this.decideMoved(route, flight, restarted);
          }
          this.loadWanted(answer.wanted, route);
          await this.takeNewest(route);
          await this.turnaroundRearm(route, flight);
        } catch (e) {
          this.pending = null;
          this.notOffered(route, e);
        }
        this.presetArrival(route, flight);
      } else if (
        (this.firstRoute === null || decideMove) &&
        noneKind(answer.reason) === "none"
      ) {
        // None saved: the airport where the aircraft stands sets up, at
        // the flight's start or after a move; not as one came and goes
        // for a moment, nor with SkyDemon routes off, nor while the
        // answer tells nothing yet, see noneKind.
        this.noRoute(null, flight, answer.reason);
      }
      // In a turnaround, once: a route counts at the stand only where it
      // starts here, as at a start, see turnaroundRearm, or the pilot had
      // it loaded, see chose; where none does, the airport where the
      // aircraft stands sets up.
      if (
        (route || noneKind(answer.reason) !== "wait") &&
        this.setup.turnaroundNew(this.blocks)
      ) {
        if (positionKnown()) {
          this.decidedPos = planePosition();
        }
        if (!route || !nearStart(route)) {
          this.noRoute(route, flight, answer.reason);
        } else {
          this.elsewhere = null;
        }
      }
      // No route for this flight as decided, e.g. in the turnaround, or
      // after a move: it counts once the aircraft is at its start before
      // it has flown, as in the EFB app, see countAtStart. After the
      // turnaround's decision, which sets up a route at its start there.
      if (route) {
        try {
          await this.countAtStart(route, flight);
        } catch (e) {
          this.pending = null;
          this.notOffered(route, e);
        }
      }
      // Back where the flight flown began, e.g. after a circuit: the
      // route counts, but no turnaround sets it up again, see
      // CockpitSetup.flewFrom, so the airport where the aircraft stands
      // sets up alone, once a turnaround, see CockpitSetup.airportDue,
      // also once a route waiting gives way to it there, see heldUp.
      // Only with the aircraft at that route's start, as in the EFB
      // app. At its destination, a turnaround told during this poll's
      // waits, see watchBlocks, is decided with the next poll, which
      // sets up the airport as the route starts elsewhere.
      if (
        route &&
        this.elsewhere !== route.id &&
        nearStart(route) &&
        this.setup.flewFrom(route)
      ) {
        this.setUpAirport(
          flight,
          "your newest route starts where the aircraft took off",
        );
      }
      this.airportAgain(route, answer.reason, flight);
      this.setUpWanted(answer, flight);
      this.setNextCall(route, answer.reason, flight);
      return POLL_MS;
    }

    /**
     * Sets up the airport where the aircraft stands, asked again: where the
     * sim didn't answer the search for it, or its set-up went as SkyDemon
     * routes were off, or waited for the next flight, while still no route
     * counts at the stand, see CockpitSetup.airportRetry, also as the
     * pilot keeps out route, the newest, that does, see leftOut. Where one
     * counted there as the turnaround was decided, e.g. saved while taxiing
     * in, and is only then left out, or a newer one from elsewhere takes
     * its place: the airport's set-up waits from then on, but not after a
     * move since, a start as any. reason is SkyDemonConnect's for no route.
     * @param {ServerRoute | null} route
     * @param {string} reason
     * @param {number} flight
     */
    airportAgain(route, reason, flight) {
      const s = this.setup;
      if (
        route &&
        s.landing > 0 &&
        s.movedFor !== s.landing &&
        !s.turnaroundDue() &&
        this.elsewhere !== route.id &&
        (!nearStart(route) || this.leftOut(route))
      ) {
        this.setUpAirport(
          flight,
          nearStart(route)
            ? "the avionics don't have your newest route"
            : "your newest route starts " + startNm(route) + " NM away",
        );
      }
      const retry = s.airportRetry();
      const none = route
        ? this.elsewhere === route.id ||
          (s.landing > 0 &&
            (nearStart(route) ? this.leftOut(route) : s.held || !!retry))
        : noneKind(reason) === "none";
      if (retry && none) {
        this.setUpAirport(flight, retry);
      }
      // One does: said no longer to wait for it, also while the avionics
      // ask about it.
      if (route && !none && !s.flewFrom(route)) {
        s.dropNext();
      }
    }

    /**
     * Takes route, the newest, as an answer brings it: loads it again
     * where the avionics emptied it, see refill, offers it if new, see
     * isNew, else asks about it again or takes it again while it waits,
     * see askAgain and recheck.
     * @param {ServerRoute} route
     */
    async takeNewest(route) {
      this.refill(route);
      if (this.isNew(route)) {
        this.lastId = route.id;
        await this.offer(route);
      } else if (!this.askAgain(route)) {
        await this.recheck(route);
      }
    }

    /**
     * Has the cockpit set-up follow answer: its switches, and, while it
     * waits, the route or why there is none, see CockpitSetup.keep;
     * another route takes the place of the one waiting as it is offered,
     * see dropSetup.
     * @param {ReturnType<typeof routeOf>} answer
     */
    followSetup({ route, reason, setup, loads, refuel, next, bug }) {
      this.setup.on = setup;
      this.setup.loadsOn = loads;
      this.setup.refuelOn = refuel;
      this.setup.next.on = next;
      this.setup.bug.on = bug && noneKind(reason) !== "off";
      this.setup.refreshWaiting(route);
      if (!route || route.id === this.lastId) {
        this.setup.keep(route, reason);
      }
    }

    /**
     * Notes route, the newest, as an answer brings it: its names, see
     * keptNames, and the flight's first, see firstRoute. The pilot's KEEP
     * of it, see declined, still holds as it is saved again as the same
     * route, e.g. with other fuel, which asks nothing anew, see isNew;
     * not as the pilot picks it again, nor as it is saved again after
     * another, which loads by itself at its start: forgotten then, as from
     * the next answer on it would hold for that save too. The same save
     * back, as the other's file is deleted, is still the one kept out.
     * @param {ServerRoute} route
     */
    noteRoute(route) {
      this.keptNames(route);
      if (this.firstRoute === null) {
        this.firstRoute = route.id;
      }
      const d = this.declined;
      if (!d || d.id !== route.id) {
        return;
      }
      const save = saveOf(route);
      if (this.lastId === route.id) {
        const picked = !!route.picked && this.pickSeen !== save.key;
        this.declined = picked ? null : save;
      } else if (d.key !== save.key) {
        this.declined = null;
      }
    }

    /**
     * Forgets where which route counts was decided, see decidedPos, once
     * the aircraft has flown, as flew tells, see setupFlew: the next
     * decision is the turnaround's. With each poll, also while
     * SkyDemonConnect doesn't answer, else its first answer after a
     * turnaround elsewhere would tell of a move, as the EFB app does.
     * @param {SetupFlew} flew
     */
    forgetPlace(flew) {
      if (flew !== false) {
        this.decidedPos = null;
      }
      // Nor is a move before still decided, in the air.
      if (flew === true) {
        this.movePending = false;
        this.moveRestarted = false;
      }
    }

    /**
     * Whether the aircraft moved on the ground since which route counts
     * was decided, see decidedPos, without having flown since, see
     * setupFlew, as flew tells: farther than NEAR_START_M, far beyond any
     * taxi, e.g. as MSFS put it at another airport within the flight.
     * Never in the air.
     * @param {SetupFlew} flew
     */
    movedOnGround(flew) {
      this.forgetPlace(flew);
      const p = this.decidedPos;
      if (!p || flew !== false || !onGround() || !positionKnown()) {
        return false;
      }
      const at = planePosition();
      return distanceM(p.lat, p.lon, at.lat, at.lon) > NEAR_START_M;
    }

    /**
     * Decides anew whether route, the newest, counts where the aircraft
     * stands after a move on the ground, see movedOnGround: any route
     * counts only where it starts within NEAR_START_M of where the
     * aircraft stands now, as in a turnaround, or once saved again since,
     * which offers it anew, see isNew. One that counts at its start is
     * set up there, as in a turnaround, where the set-up restarted, see
     * CockpitSetup.moved and armAtStart; one that doesn't, see noRoute.
     * @param {ServerRoute} route
     * @param {number} flight
     * @param {boolean} restarted
     */
    async decideMoved(route, flight, restarted) {
      if (!nearStart(route)) {
        this.waiting = null;
        // Not offered as new either, also one that came, or was picked,
        // with this answer, see isNew: saved again, it is. It takes the
        // place of the one before all the same, see dropSetup.
        if (this.lastId !== route.id) {
          this.dropSetup();
        }
        this.lastId = route.id;
        if (route.picked) {
          this.pickSeen = saveOf(route).key;
        }
        this.noRoute(route, flight);
        return;
      }
      this.elsewhere = null;
      if (restarted && atStart(route) && this.lastId === route.id) {
        this.waiting = null;
        this.failedSave = null;
        await this.armAtStart(route, flight, "at its start after the move");
      }
    }

    /**
     * Decides anew whether route, the newest, null for none, counts for
     * the next flight, which took off after a long stand on blocks with
     * the engines running, see Blocks.nextOffBlocks, as the EFB app does:
     * only where it starts within NEAR_START_M of where the aircraft
     * took off from the stand, see Blocks.flightTakeoff, else it is no
     * route for it, see noRoute, e.g. the route just flown, whose
     * destination is then no longer preset. One saved since the takeoff,
     * see liftedAt and savedSince, as decided only later, counts, as any
     * route saved in flight: offered as new. So does one the pilot had
     * loaded at the stand, see chose. Never a set-up, as it is in
     * the air: one that starts where the aircraft took off is asked
     * about, unless the FMS still holds it as loaded, or it was dealt
     * with at the stand, see dealtAtStand.
     * @param {ServerRoute | null} route
     * @param {number} flight
     */
    decideLifted(route, flight) {
      // The takeoff from the stand, not a lift-off since, e.g. of a touch
      // and go before an answer came: see Blocks.flightTakeoff.
      const at = this.blocks.takeoffs[this.blocks.flightTakeoff];
      const start = route ? route.points[0] : null;
      const near =
        !!start &&
        !!at &&
        distanceM(at.lat, at.lon, start.lat, start.lon) <= NEAR_START_M;
      const saved = !!route && savedSince(route, this.liftedAt);
      const counts = near || saved || (!!route && this.chose(route.id));
      const engines = simCount("NUMBER OF ENGINES", MAX_ENGINES) > 1;
      console.log(
        "[SkyDemonConnect] taken off after a stand on blocks with the" +
          (engines ? " engines" : " engine") +
          " running, a new flight: " +
          (route && counts
            ? this.nameOf(route) + " counts for it"
            : "no route for it"),
      );
      if (!route) {
        return;
      }
      if (!counts) {
        this.waiting = null;
        // Not offered as new, see isNew: saved again, it is.
        this.lastId = route.id;
        this.noRoute(route, flight, "", at);
        return;
      }
      this.elsewhere = null;
      if (!near || this.holdsRoute(route) || this.dealtAtStand(route)) {
        return;
      }
      // Else never loaded, e.g. one saved before the flight that waited
      // for its start, as flown since.
      this.waiting = null;
      this.lastId = route.id;
      this.failedSave = null;
      // Asked again by offer should the ask fail, at once or later, also
      // one put off for the avionics' own question, as failed tells, see
      // again; until it is answered.
      this.liftRetry = saveOf(route).key;
      this.askOrDefer(
        route,
        "asked about, it starts where the aircraft took off after a stand on blocks",
        true,
      );
    }

    /**
     * Whether route, as saved, see saveOf, was dealt with at the stand the
     * aircraft took off from, see decideLifted: loaded there, also should
     * the pilot have changed its plan since, or answered there, LOAD or
     * KEEP, see dealt, since the last landing. Saved again since, it is
     * asked about anew.
     * @param {ServerRoute} route
     */
    dealtAtStand(route) {
      const d = this.dealt;
      return (
        !!d && d.key === saveOf(route).key && d.landing === this.blocks.landings
      );
    }

    /**
     * Whether the pilot had the route of ID id loaded, with LOAD or a tap
     * in the EFB app, since the last landing, not before a move on the
     * ground, see chosen: then it counts wherever it starts, also as the
     * turnaround is decided after that, see noRoute. The EFB app follows
     * it, see toldQuery.
     * @param {string} id
     */
    chose(id) {
      const c = this.chosen;
      return !!c && c.id === id && c.landing === this.blocks.landings;
    }

    /**
     * Whether route, the newest, is left out of the avionics, so that it
     * sets nothing up: answered with KEEP, its question closed, or of too
     * many points, see tells; not while it is asked about again.
     * @param {ServerRoute} route
     */
    leftOut(route) {
      const told = this.routeTold;
      return (
        !!told &&
        told.id === route.id &&
        !(this.pending && this.pending.id === route.id) &&
        ["kept", "closed", "tooMany"].includes(told.state)
      );
    }

    /**
     * Has route, the newest, null for none, be no route for this flight,
     * see elsewhere, the MFD saying so, and the airport where the
     * aircraft stands set up instead, see setUpAirport; without a route,
     * only where reason, SkyDemonConnect's for none, is of none saved,
     * see noneKind, which the set-up's lines tell. With from, where the
     * aircraft took off, the MFD tells how far from there the route
     * starts, as that decided it, see decideLifted, not from where the
     * aircraft is, which may be near the route's start by then. One the
     * pilot had loaded counts, see chose, and the airport sets up all the
     * same. The route flown to the turnaround, see CockpitSetup.legRoute,
     * at its end, is said to be that: no fault.
     * @param {ServerRoute | null} route
     * @param {number} flight
     * @param {string} [reason]
     * @param {{ lat: number, lon: number }} [from]
     */
    noRoute(route, flight, reason = "", from) {
      if (!route) {
        // Not with SkyDemon routes off, whose switch can't be turned.
        if (noneKind(reason) === "none") {
          this.setUpAirport(flight, "no SkyDemon route on this PC");
        }
        return;
      }
      if (this.chose(route.id)) {
        this.elsewhere = null;
        this.airportBefore(route, flight);
        return;
      }
      this.elsewhere = route.id;
      this.askFailed = null;
      // Saved again, even unchanged, it is offered anew, see isNew. One
      // whose load failed for good stays so, for the EFB app to send,
      // see pollUrl.
      const failed = this.failedSave;
      if (!failed || failed.key !== saveOf(route).key) {
        this.failedSave = saveOf(route);
      }
      // Should it count again, but not load by itself, see countAtStart.
      const told = this.routeTold;
      if (!told || told.id !== route.id || told.state === "unasked") {
        this.tellsNotLoaded(route, "old");
      }
      const nm = startNm(route, from);
      const flown =
        !from &&
        this.setup.turnedAt > 0 &&
        this.setup.legRoute === route.id &&
        flownToEnd(route);
      message(
        flown
          ? this.nameOf(route) + " flown. Next: save a route in SkyDemon"
          : "No route for this flight: " +
              this.nameOf(route) +
              (from
                ? ", " + nm + " NM from takeoff"
                : " starts " + nm + " NM away"),
      );
      this.setUpAirport(flight, "your newest route starts " + nm + " NM away");
    }

    /**
     * Sets up the cockpit without a route, for the airport where the
     * aircraft stands, see CockpitSetup.airport, why for its lines, as no
     * route counts for flight: none saved, or the newest starts
     * elsewhere, see offer. Says so as a route's set-up does, see
     * saySetup. Not waited for.
     * @param {number} flight
     * @param {string} why
     */
    setUpAirport(flight, why) {
      const flew = this.setupFlew();
      if (this.flight !== flight || !this.setup.airportDue(flew)) {
        return;
      }
      // What it did before a landing is of the flight before, see dropSetup.
      if (this.setup.startedOver(this.blocks)) {
        this.setupDone = "";
        this.fuelLine = "";
      }
      this.saySetup(
        this.setup.airport(
          () => this.flight === flight && inFlight(),
          flew,
          why,
        ),
      );
    }

    /**
     * Presets the COM radios' standby for route's destination as the
     * aircraft comes near, see CockpitSetup.arrive, and says so, see
     * sayArrival, in flight, of its number, while it runs: not for a route
     * whose load failed for good, which SkyDemonConnect lets the EFB app
     * send, see pollUrl, so that the EFB app's set-up presets it then, not
     * both. Nor while a takeoff after a long stand on blocks is yet to
     * be decided, see liftPending. Told during this poll's waits, see
     * watchBlocks, it started the presets anew, see
     * CockpitSetup.nextFlight, and route may be none for that flight.
     * Not waited for.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    presetArrival(route, flight) {
      if (this.elsewhere === route.id || this.leavesSetup(route, flight)) {
        return;
      }
      this.sayArrival(
        this.setup.arrive(
          route,
          this.blocks,
          () => this.flight === flight && inFlight(),
        ),
      );
    }

    /**
     * Whether what the set-up does in the flight of that number, but at its
     * start, isn't this plugin's now, see presetArrival.
     * @param {ServerRoute | null} route
     * @param {number} flight
     */
    leavesSetup(route, flight) {
      const failed = this.failedSave;
      return (
        this.flight !== flight ||
        this.liftPending ||
        (!!route && !!failed && failed.loadFailed && failed.id === route.id)
      );
    }

    /**
     * Puts the frequency called next on COM1's standby, see NextCall.tick, and
     * the next VOR of the avionics' flight plan on NAV1's, see NextVor.tick,
     * and says so, by route, the newest, where it counts, else without one: not
     * while the answer, by its reason, tells of none yet, nor with SkyDemon
     * routes off, see noneKind. As presetArrival, never both this plugin and
     * the EFB app: so is the heading bug at takeoff's, see HeadingBug.mine. Not
     * waited for.
     * @param {ServerRoute | null} route
     * @param {string} reason
     * @param {number} flight
     */
    setNextCall(route, reason, flight) {
      const mine =
        !this.leavesSetup(route, flight) &&
        (!!route || noneKind(reason) === "none");
      this.setup.bug.mine = mine;
      if (!mine) {
        return;
      }
      const current = () => this.flight === flight && inFlight();
      this.sayNextCall(
        this.setup.next.tick(
          route && this.elsewhere !== route.id ? route : null,
          this.blocks,
          current,
        ),
      );
      this.sayNextCall(this.setup.nextVor.tick(current));
    }

    /**
     * Sets up route, the newest, in a turnaround, though it came before
     * it, see CockpitSetup.rearms and armAtStart. Not while it is being
     * loaded at its start, which sets up itself, nor while its question is
     * open or put off, but one answered with KEEP or closed is asked about
     * again; nor one whose load failed for good, which the EFB app sends,
     * but one that only couldn't be asked about, e.g. in flight, see
     * notOffered, loads by itself where nothing is to be asked: not over
     * another's plan, also the EFB app's by a tap on Send, see foreignPlan.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    async turnaroundRearm(route, flight) {
      const kept = this.loaded;
      const loaded =
        !!kept &&
        kept.route.id === route.id &&
        !!this.loadedPlan &&
        this.loadedPlan.id === route.id;
      const failed = this.failedSave;
      const gaveUp = !!failed && !!failed.loadFailed && failed.id === route.id;
      const busy =
        (this.setupFor === route.id &&
          (this.loading > 0 ||
            (!loaded && (!!this.pending || this.askNext === route.id)))) ||
        (gaveUp && !failed.cantAsk);
      const held = this.holdsRoute(route);
      if (!this.setup.rearms(this.blocks, route, busy, held)) {
        return;
      }
      if (gaveUp) {
        const fms = this.fms();
        if (!fms || this.foreignPlan(fms, route)) {
          return;
        }
        this.failedSave = null;
      }
      await this.armAtStart(route, flight, "in the turnaround");
    }

    /**
     * Sets up route, the newest, at its start, as the set-up started
     * over, where, e.g. "in the turnaround", for the log: by the plan it
     * was loaded with, where it is the route loaded last, e.g. with LOAD
     * in flight, or given up as the aircraft flew once more after a
     * landing, and the FMS still holds it as loaded, what the set-up did
     * before going, as the set-up says anew; else it is offered again,
     * as at the flight's start, which loads it by itself at its start,
     * or asks over another's plan, and sets up then. One the pilot
     * answered with KEEP, e.g. in flight, is asked about again instead,
     * see declined, and LOAD sets up then.
     * @param {ServerRoute} route
     * @param {number} flight
     * @param {string} where
     */
    async armAtStart(route, flight, where) {
      const kept = this.loaded;
      if (kept && this.holdsRoute(route)) {
        this.decided(route, "set up " + where + ", as loaded before");
        this.setupFor = route.id;
        this.setupDone = "";
        this.fuelLine = "";
        this.setUp(route, kept.plan, flight);
        return;
      }
      this.lastId = route.id;
      // Offered anew, not as its ask is tried again, see offer.
      this.askTaken();
      if (this.keptPlan(route)) {
        this.waiting = null;
        this.askNext = null;
        this.dropSetup();
        // As over another's plan at its start: LOAD sets up the cockpit.
        this.setupFor = route.id;
        this.askOrDefer(
          route,
          "asked about again " + where + ", answered with KEEP before",
          true,
        );
        return;
      }
      await this.offer(route);
    }

    /**
     * Has route, the newest, count for this flight once the aircraft is
     * at its start before it has flown, as the set-up takes it, see
     * setupFlew, where it was no route for it, see noRoute, e.g. as a
     * turnaround or a move decided where the aircraft stood farther
     * from its start, as the EFB app does, see its countRoute: set up
     * there then, see armAtStart, as in a turnaround at its start. One
     * that starts where the flight flown began, see CockpitSetup.flewFrom,
     * e.g. a circuit, counts, but nothing sets it up by itself, nor loads
     * it, as in a turnaround there: saved again, it is offered anew, see
     * isNew. Nor one whose load failed for good, which the EFB app
     * sends, see pollUrl. A route that waits for its start since the
     * flight's, see recheck, loads by itself there before.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    async countAtStart(route, flight) {
      if (
        this.elsewhere !== route.id ||
        this.setupFlew() !== false ||
        !atStart(route)
      ) {
        return;
      }
      this.elsewhere = null;
      if (this.setup.flewFrom(route)) {
        this.decided(
          route,
          "counts at its start now, not loaded by itself, as it starts where the flight flown began",
        );
        return;
      }
      const failed = this.failedSave;
      if (failed && failed.loadFailed && failed.id === route.id) {
        this.decided(
          route,
          "counts at its start now, not loaded by itself, as its load failed for good",
        );
        return;
      }
      this.decided(route, "counts at its start now");
      // As loaded at its start: saved again unchanged, it isn't loaded
      // again, see recheck.
      this.failedSave = null;
      this.waiting = null;
      await this.armAtStart(route, flight, "at its start now");
    }

    /**
     * Whether the pilot last answered the question about route, as saved,
     * with KEEP, see declined: it is asked about again, not loaded by
     * itself.
     * @param {ServerRoute} route
     */
    keptPlan(route) {
      return !!this.declined && this.declined.key === saveOf(route).key;
    }

    /**
     * Has the ask that failed, see askFailed, not be tried again, as its
     * route, or another, is asked about or loaded now.
     */
    askTaken() {
      if (this.askFailed) {
        this.askFailed.at = Infinity;
      }
    }

    /**
     * Forgets the cockpit set-up of the route before, as another is
     * offered, see offer: only one loaded by itself at its start sets up
     * the cockpit, see loadAtStart, and a route before it waiting for the
     * avionics' power doesn't any more, nor one forgotten that would wait
     * again, see CockpitSetup.keep. After a landing, with nothing set
     * up since, see CockpitSetup.flown, what the set-up did is of the
     * route before: it says anew what it does for this one. With airport,
     * the airport's set-up alone still waiting waits on, see offer and
     * loadWanted.
     * @param {boolean} [airport]
     */
    dropSetup(airport) {
      this.setupFor = null;
      if (this.setup.parked) {
        this.setup.parked = null;
        // That it was forgotten tells of the route before too.
        if (!this.setup.done) {
          this.setup.state = "";
        }
      }
      const w = this.setup.waiting;
      if (!airport || !w || !airportOnly(w.route)) {
        this.setup.forget();
      }
      if (this.setup.startedOver(this.blocks)) {
        this.setupDone = "";
        this.fuelLine = "";
      }
    }

    /**
     * Whether the FMS's flight plan is still the route loaded last, as
     * loaded, see loadedPlan: false where it can't be read.
     */
    holdsLoaded() {
      const fms = this.fms();
      try {
        return (
          !!fms &&
          !!this.loadedPlan &&
          planSignature(fms) === this.loadedPlan.plan
        );
      } catch (e) {
        console.error(
          "[SkyDemonConnect] flight plan not read: " + errorText(e),
        );
        return false;
      }
    }

    /**
     * Whether route is the one loaded last, and the FMS's flight plan
     * still it, see holdsLoaded.
     * @param {ServerRoute} route
     */
    holdsRoute(route) {
      return (
        !!this.loaded &&
        this.loaded.route.id === route.id &&
        !!this.loadedPlan &&
        this.loadedPlan.id === route.id &&
        this.holdsLoaded()
      );
    }

    /**
     * Says that route wasn't offered, as the avionics or MSFS failed with
     * e, not SkyDemonConnect, and offers it again, see askFailed: with
     * the next answer, then every ASK_RETRY_MS, said on the MFD only the
     * first time. A failure to ask is none to load: the route isn't told
     * as failed, see pollUrl, for which the EFB app may send it, also
     * over the pilot's KEEP. But for avionics with no dialog the plugin
     * knows, see dialogAsker, which can't ask at all: told as failed at
     * once, for the EFB app to send with a tap, until a turnaround where
     * it needn't be asked about, see turnaroundRearm, or the avionics
     * emptied their flight plan, see refill. Either way the EFB app's page
     * tells it, see tellsNotLoaded.
     * @param {ServerRoute} route
     */
    notOffered(route, e) {
      const why = pilotText(
        e,
        this.avionics.name + " error",
        "MSFS didn't answer",
      );
      const text = this.nameOf(route) + " not offered (" + why + ")";
      if (this.lastId !== null && this.lastId !== route.id) {
        message(text, true);
        return;
      }
      this.lastId = route.id;
      // Offered again, it sets up as offered then, see offer.
      this.setupFor = null;
      this.setup.forget(route);
      this.tellsNotLoaded(route, "unasked", text);
      const save = saveOf(route);
      if (e && e.noDialog) {
        // Nor does it wait for its start, see askOrDefer: the EFB app's
        // to send by now, it isn't loaded there too.
        this.waiting = null;
        this.failedSave = Object.assign(save, {
          loadFailed: true,
          cantAsk: true,
          why,
        });
        message(
          this.nameOf(route) + " not offered: tap Send to avionics in the EFB",
          true,
        );
        return;
      }
      const before = this.askFailed;
      if (before && before.key === save.key) {
        this.askFailed = Object.assign(save, {
          at: Date.now() + ASK_RETRY_MS,
        });
        console.error("[SkyDemonConnect] " + text + ", again");
        return;
      }
      this.askFailed = Object.assign(save, { at: 0 });
      message(text + ", trying again", true);
    }

    /**
     * What pollOnce asks: this.url, with the route whose load failed for
     * good, see failed, and why, until it is saved anew or a newer one
     * comes, so that SkyDemonConnect lets the EFB app send that one
     * meanwhile. Not one only not offered, e.g. saved before the flight,
     * nor one with too many points, which goes as such, for the log
     * alone. With the route held, lastId, so that SkyDemonConnect
     * started in flight hands it out, not the one selected there. With
     * what became of the route, see toldQuery, and what the cockpit
     * set-up did in this flight, with its number, that of the fuel and
     * payload it was to load, see notePlan, or loaded before the avionics
     * had power, see CockpitSetup.earlyPlan, and what it is yet to do, see
     * CockpitSetup.pending, else what it does, e.g. that it waits for
     * the avionics' power, or why it didn't set up, which SkyDemonConnect
     * logs and hands on to the EFB app's page while the plugin asks, and
     * the departure's frequencies in the sim, see CockpitSetup.freqs, the
     * heading bug at takeoff or on final, see HeadingBug, and notes, what
     * it logged of how it set the cockpit, see setupNote, for the log. plan
     * is what the avionics fly where that is no longer the route as loaded,
     * and procedures the SID, the STAR and the limits in it, for the EFB
     * app's pilot log and its page Plan, and the approach loaded, for its
     * page Flight, see AvionicsPlan.
     * @param {string[]} [notes]
     */
    pollUrl(notes) {
      const failed = this.failedSave;
      const state = this.setupDone ? this.setup.pending() : this.setup.state;
      const plan = this.avionicsPlan.text(
        this.fms(),
        () => this.loading > 0,
        this.busy,
      );
      const procedures = this.avionicsPlan.proceduresTold();
      const loads =
        this.setup.earlyPlan() || (this.setupDone ? this.setupPlan : 0);
      return (
        this.url +
        (failed && failed.loadFailed
          ? "&failed=" +
            queryValue(failed.id) +
            (failed.why ? "&failedWhy=" + queryValue(failed.why) : "")
          : "") +
        (failed && failed.tooMany ? "&tooMany=" + queryValue(failed.id) : "") +
        (this.lastId ? "&holds=" + queryValue(this.lastId) : "") +
        this.toldQuery() +
        (this.setupDone ? "&setup=" + queryValue(this.setupDone) : "") +
        (this.setupDone ? "&setupRun=" + this.setupRun : "") +
        (loads ? "&setupPlan=" + loads : "") +
        (state ? "&setupState=" + queryValue(state) : "") +
        (this.setup.freqs ? "&freqs=" + queryValue(this.setup.freqs) : "") +
        (this.setup.bug.line
          ? "&bugSet=" + queryValue(this.setup.bug.line)
          : "") +
        (plan ? "&plan=" + queryValue(plan) : "") +
        (procedures ? "&procedures=" + queryValue(procedures) : "") +
        notesQuery(notes || [])
      );
    }

    /**
     * Notes what became of route for the EFB app's page and the tray, see
     * toldQuery: state, one of routeserver.RouteStates, and what the MFD
     * said of it, text, without what to do. Not of one replaced by a
     * newer one meanwhile, as in failed.
     * @param {ServerRoute} route
     * @param {string} state
     * @param {string} [text]
     */
    tells(route, state, text = "") {
      if (this.lastId === null || this.lastId === route.id) {
        this.routeTold = { id: route.id, state, text };
      }
    }

    /**
     * Tells of route, not loaded now, as state says why, "old", "kept",
     * "closed" or "unasked", with text, see tells: that it is loaded, with what was
     * said of it then, where the FMS still holds it, e.g. one to be loaded
     * again for points not found as the aircraft left its start, or saved
     * again since and answered with KEEP.
     * @param {ServerRoute} route
     * @param {string} state
     * @param {string} [text]
     */
    tellsNotLoaded(route, state, text) {
      if (this.loaded && this.holdsRoute(route)) {
        this.tells(route, "loaded", this.loaded.text);
      } else {
        this.tells(route, state, text);
      }
    }

    /**
     * What pollUrl tells of the route: that it is asked about, while the
     * question is open, or waits for the G1000's own, which took our
     * dialog, see askAgain, else that it is no route for this flight, see
     * elsewhere, else what became of it, see tells, with its ID, so that
     * SkyDemonConnect takes it of that route only, and whether the pilot
     * had it loaded, see chose, not before a move this request's answer
     * decides: "" for nothing, e.g. while it is being loaded. A question
     * left open for an older route, also as the newest is put off, see
     * defer, isn't told.
     */
    toldQuery() {
      const p = this.pending;
      let told = this.routeTold;
      if (p && this.lastId === p.id) {
        told = { id: p.id, state: "asked", text: "" };
        if (this.dialogBusy()) {
          told = { id: p.id, state: "busy", text: "" };
        }
      } else if (this.elsewhere !== null) {
        told = { id: this.elsewhere, state: "none", text: "" };
      }
      return told
        ? "&routeState=" +
            queryValue(told.state) +
            "&routeOf=" +
            queryValue(told.id) +
            (told.text
              ? "&routeText=" + queryValue(told.text.slice(0, ROUTE_TEXT_MAX))
              : "") +
            (this.chose(told.id) && !this.movedOnGround(this.setupFlew())
              ? "&routeChosen=1"
              : "")
        : "";
    }

    /**
     * Says once why SkyDemonConnect has no route, if it says, until it
     * has one or says another reason.
     */
    because(reason) {
      if (reason && reason !== this.reason) {
        message(reason, true);
      }
      this.reason = reason;
    }

    /**
     * Notes a request SkyDemonConnect didn't answer, or answered with an
     * error, e, see pollFailed, and returns whether it is down: then on
     * the MFD as text, once until it answers again or the text is
     * another, e.g. another program answering where none did.
     */
    down(e, text) {
      const isDown = this.pollFailed(e, this.url);
      if (isDown && text !== this.toldDown) {
        this.toldDown = text;
        message(text, true, true);
      }
      return isDown;
    }

    /** Notes that SkyDemonConnect answered, and says so if it was down. */
    up() {
      this.pollAnswered();
      if (this.toldDown) {
        message(BACK_TEXT, false, true);
      }
      this.toldDown = "";
    }

    /**
     * Whether route is one to offer: another than the one last loaded or
     * asked about, one that failed again, saved anew since, one whose ask
     * failed, once due again, see notOffered, or saved anew, or one the
     * pilot picked again since, see routeserver.Server.PickRoute, however
     * it was answered before. Saved anew is saved later: SkyDemonConnect
     * started again forgets a pick, and hands out the same route with its
     * file's older time.
     * @param {ServerRoute} route
     */
    isNew(route) {
      const save = saveOf(route);
      const failed = this.failedSave;
      const unasked = this.askFailed;
      const picked = !!route.picked && this.pickSeen !== save.key;
      if (picked) {
        this.pickSeen = save.key;
      }
      if (
        route.id !== this.lastId ||
        picked ||
        (failed && failed.id === route.id && failed.savedAt < save.savedAt) ||
        (unasked &&
          unasked.at !== Infinity &&
          (unasked.at <= Date.now() || unasked.key !== save.key))
      ) {
        this.failedSave = null;
        return true;
      }
      return false;
    }

    /**
     * Loads a new route near its start on the ground, unless the flight
     * plan is another's, see foreignPlan. Elsewhere it asks first, unless
     * the route was saved before the flight: see savedBefore. Without the
     * aircraft's position yet, it waits for it; until the aircraft has
     * flown, one saved before the flight waits for it at its start, as
     * the position the sim had at first may be one from before the
     * flight: see recheck.
     * @param {ServerRoute} route
     */
    async offer(route) {
      const flight = this.flight;
      this.waiting = null;
      this.elsewhere = null;
      this.routeTold = null;
      // Offered, e.g. saved again within the hold of the text before it:
      // what to do, should it still wait, is stale.
      dropMessage(tapText(this.nameOf(route)));

      // Its ask failed, see notOffered, and is tried again now.
      const key = saveOf(route).key;
      const unasked = this.askFailed;
      const retry = !!unasked && unasked.key === key && unasked.at !== Infinity;
      this.askTaken();

      // LOAD was chosen for it before its load failed: it sets up the
      // cockpit where that load would have.
      const confirmed = this.confirmed;
      this.confirmed = null;
      if (confirmed && confirmed.key === key) {
        this.pending = null;
        if (confirmed.setup && this.setupFlew() === false) {
          this.setupFor = route.id;
        }
        this.load(route, false, confirmed.direct);
        return;
      }
      // Its load put off asking for the avionics' own question, see
      // prepareLoad: asked, as the load would have, wherever the
      // aircraft is now, not decided again; away from its start, LOAD
      // sets up the cockpit only once the aircraft is there, and not in
      // flight, see answered.
      if (this.askNext === route.id) {
        if (!atStart(route)) {
          this.setupFor = null;
          this.setup.forget(route);
        }
        this.askOrDefer(
          route,
          "asked about, the " + this.avionics.name + "'s question closed",
          true,
        );
        return;
      }
      this.askNext = null;
      // The airport's own set-up still waiting, e.g. for power, waits on:
      // only this route's takes its place, see CockpitSetup.keep.
      this.dropSetup(true);
      // That after a takeoff from a stand on blocks, see decideLifted:
      // asked again, not taken as saved before the flight. Only as tried
      // again, not as offered anew after a question closed without an
      // answer, e.g. in a turnaround. Kept until answered, should it fail
      // once more.
      if (retry && this.liftRetry === key) {
        this.askOrDefer(
          route,
          "asked about again, it starts where the aircraft took off after a stand on blocks",
          true,
        );
        return;
      }
      this.liftRetry = null;
      // Answered with KEEP, asked about again, e.g. at its start, see
      // armAtStart, as that ask failed, see notOffered: asked again, not
      // loaded by itself over the pilot's answer. At its start, LOAD sets
      // up the cockpit, as there.
      if (this.keptPlan(route)) {
        if (positionKnown() && atStart(route)) {
          this.setupFor = route.id;
        }
        this.askOrDefer(
          route,
          "asked about again, answered with KEEP before",
          true,
        );
        return;
      }

      if (!positionKnown()) {
        // E.g. as the flight is still being placed.
        this.decided(route, "not offered yet, no position");
        this.waiting = { forStart: false };
        return;
      }

      if (this.stillLoaded(route)) {
        return;
      }

      // Picked again, e.g. after another one, still in the avionics:
      // nothing to load or ask, nor any more about the other; but for its
      // retry for points not found, see sayLoaded. What the set-up still
      // waits to do for it, see dropSetup, goes on, at its start or, not
      // flown, on the way there, as one loaded with LOAD, see answered.
      if (
        this.loaded &&
        route.picked &&
        this.retried !== key &&
        this.holdsRoute(route)
      ) {
        this.decided(route, "picked, the flight plan is that already");
        this.pending = null;
        this.closeDialog("the question about another route");
        this.tells(route, "loaded", this.loaded.text);
        if (atStart(route) || this.setupFlew() === false) {
          this.setupFor = route.id;
          this.setUp(route, this.loaded.plan, flight);
        }
        return;
      }

      // Not as its ask is tried again after the aircraft landed at its
      // start: asked, as in flight, until the turnaround.
      if (atStart(route) && retry && this.setupFlew() !== false) {
        this.askOrDefer(route, "asked about again", true);
        return;
      }
      if (atStart(route)) {
        this.decided(route, "loaded by itself, at its start");
        this.loadAtStart(route);
        return;
      }

      // By its airports' name if found in time, else its file's: see
      // NAME_MS. Found later, it is the route's name from then on.
      await within(this.lookUpName(route), NAME_MS).catch(() => {});
      // Not once the flight was left meanwhile.
      if (this.flight !== flight) {
        return;
      }
      const name = this.nameOf(route);
      if (savedBefore(route, this.startedAt)) {
        // Saved again, even unchanged, it is offered: see isNew.
        this.failedSave = saveOf(route);
        this.tellsNotLoaded(route, "old");
        // A retry of a load at the start, the aircraft gone from it since:
        // said, as the MFD said it tries again, after "not loaded". Also
        // one still there, but rolling for takeoff, see atStart.
        if (this.retried === key || retry) {
          message(name + " not loaded: the aircraft moved off first", true);
          message(tapText(name), true);
          return;
        }
        // Saved before this flight: likely one for another day. At the
        // flight's start on the ground, no route for it: the airport
        // where the aircraft stands sets up instead.
        this.decided(route, "saved before the flight, not offered");
        this.waiting = { forStart: true };
        const nm = nmText(distanceFromStart(route));
        if (
          route.id === this.firstRoute &&
          startsElsewhere(route, this.startedAt, this.seen)
        ) {
          this.noRoute(route, flight);
          return;
        }
        // Two texts, as one with what to do doesn't fit the MFD's line.
        message(name + " not loaded: saved before flight, " + nm + " NM away");
        message(tapText(name));
        return;
      }

      this.askOrDefer(route, "asked about");
    }

    /**
     * Whether route, loaded at its start and tried again for the points
     * not found, see sayLoaded, stays as loaded, the aircraft gone from
     * its start before the retry or during its waits, see prepareLoad, or
     * rolling there, see atStart: the flight plan is that, so it isn't
     * asked about, nor said as not loaded, but as then without a retry.
     * Saved again, even unchanged, it is offered: see isNew. The set-up
     * held back for the retry waits for the aircraft slow at the start
     * again, e.g. after a rejected takeoff, see recheck.
     * @param {ServerRoute} route
     */
    stillLoaded(route) {
      const save = saveOf(route);
      if (
        !this.loaded ||
        this.retried !== save.key ||
        atStart(route) ||
        !this.holdsRoute(route)
      ) {
        return false;
      }
      this.setupFor = null;
      if (onGround() && this.setupFlew() === false) {
        this.waiting = { forStart: true, asked: true };
      }
      this.failedSave = save;
      this.tells(route, "loaded", this.loaded.text);
      this.decided(route, "still loaded, not loaded again away from its start");
      message(this.loaded.text, true);
      return true;
    }

    /**
     * Asks about route, see ask, why logged first, if any, unless the
     * avionics' own question is open, the G1000's, see dialogBusy, or
     * that of the G3000 or the G3X Touch in the dialog ours opens in,
     * which throws busy, also for a while where it fails to open
     * otherwise, see dialogAsker: then offered again with the next
     * answer, as a route not asked about yet, see isNew, or, forLoad, as
     * its load would have asked, asked then, see offer. No retry is used
     * up, see failed, as nothing failed. On the ground away from its start,
     * it waits for the aircraft there, see recheck. A retry of its ask
     * that is due is this one, see askFailed.
     * @param {ServerRoute} route
     * @param {string} [why]
     * @param {boolean} [forLoad]
     */
    askOrDefer(route, why, forLoad) {
      this.askTaken();
      if (onGround() && !atStart(route)) {
        this.waiting = { forStart: true, asked: true };
      }
      if (this.dialogBusy()) {
        this.defer(route, forLoad);
        return;
      }
      // Logged once asked, or failed: not where it is put off.
      /** @type {unknown} */
      let failed = null;
      try {
        this.ask(route);
      } catch (e) {
        if (e && /** @type {any} */ (e).busy) {
          this.defer(route, forLoad, /** @type {any} */ (e).why);
          return;
        }
        failed = e;
      }
      this.deferred = null;
      this.askNext = null;
      if (why) {
        this.decided(route, why);
      }
      if (failed) {
        throw failed;
      }
    }

    /**
     * Puts off asking about route while the avionics ask a question of
     * their own, see askOrDefer, logged once, with why, the error of a
     * dialog that failed to open otherwise, if any.
     * @param {ServerRoute} route
     * @param {boolean} [forLoad]
     * @param {string} [why]
     */
    defer(route, forLoad, why) {
      if (this.deferred !== route.id) {
        this.deferred = route.id;
        this.decided(
          route,
          why
            ? "not asked yet, the " +
                this.avionics.name +
                "'s dialog didn't open (" +
                why +
                "), tried again"
            : "not asked yet, the " + this.avionics.name + " asks a question",
        );
      }
      if (!why) {
        this.tells(route, "busy");
      }
      this.askNext = forLoad ? route.id : null;
      this.lastId = null;
    }

    /**
     * Whether the G1000's MessageDialog is open with a question of its
     * own, which ours would replace, as it has one dialog for all its
     * questions: see ask. Told by the dialog's input, which is ours,
     * dialogInput, while it asks our question: the G1000 drops our
     * handlers as it asks its own, and a load at the start may leave ours
     * open, so neither pending nor our handlers tell. Not one of ours
     * still open, which asks anew; nor a view service that doesn't tell,
     * as of an older G1000. Only the G1000 binds one: the G3000 and the
     * G3X Touch ask in a dialog of their own, see dialogAsker.
     */
    dialogBusy() {
      const input = this.dialogShows();
      return input !== undefined && input !== this.dialogInput;
    }

    /**
     * The input of the G1000's MessageDialog where it is the view shown,
     * undefined where it isn't, or the view service doesn't tell.
     */
    dialogShows() {
      const { activeViewKey: key, activeView } = this.binder.viewService || {};
      if (
        !gettable(key) ||
        !gettable(activeView) ||
        key.get() !== G1000_DIALOG
      ) {
        return undefined;
      }
      const dialog = activeView.get();
      return dialog && gettable(dialog.inputData)
        ? dialog.inputData.get()
        : undefined;
    }

    /**
     * Closes the G1000's dialog where it still asks our question, what
     * for the log, as its flight is left, see leaveFlight, or a route
     * loads by itself, see loadAtStart, or is the one the pilot picked,
     * which the avionics hold, see offer: its LOAD would load nothing
     * then. Told by the dialog's input, which is ours, dialogInput, while
     * it asks our question. Not the G1000's own question, nor with a view
     * service that doesn't tell, see dialogBusy. The G3000's and the G3X
     * Touch's close only at a power-on of theirs, not with the flight:
     * closed by their asker, see dialogAsker, the GTC's only where shown.
     * @param {string} what
     */
    closeDialog(what) {
      if (this.avionics.ask) {
        try {
          if (this.avionics.ask.close() > 0) {
            console.log("[SkyDemonConnect] " + what + " closed");
          }
        } catch (e) {
          console.error(
            "[SkyDemonConnect] " + what + " not closed: " + errorText(e),
          );
        }
        return;
      }
      const views = this.binder.viewService;
      if (
        !this.dialogInput ||
        this.dialogShows() !== this.dialogInput ||
        typeof views.closeActiveView !== "function"
      ) {
        return;
      }
      try {
        views.closeActiveView();
        console.log("[SkyDemonConnect] " + what + " closed");
      } catch (e) {
        console.error(
          "[SkyDemonConnect] " + what + " not closed: " + errorText(e),
        );
      }
    }

    /**
     * Asks about route again, and returns whether it did, where the G1000
     * took its dialog for a question of its own: that drops our handlers,
     * so that neither the answer nor the dialog's closing came, and
     * pending still has route, see ask. Not while the G1000's question is
     * open, see dialogBusy, nor once a newer route came or ours was
     * answered or closed, which ends pending, nor at its start by now,
     * where recheck loads it. The dialog tells by its input, which is ours
     * while it asks our question; one that doesn't tell, as of an older
     * G1000, asks nothing again.
     * @param {ServerRoute} route
     */
    askAgain(route) {
      const input = this.dialog && this.dialog.inputData;
      if (
        !this.pending ||
        this.pending.id !== route.id ||
        !input ||
        typeof input.get !== "function" ||
        input.get() === this.dialogInput ||
        this.dialogBusy()
      ) {
        return false;
      }
      const w = this.waiting;
      if (w && w.asked && this.setupFlew() === false && atStart(route)) {
        return false;
      }
      this.decided(route, "asked again, as the G1000 asked a question");
      this.ask(route);
      return true;
    }

    /**
     * Loads route by itself, the aircraft at its start. A question still
     * open, of route or an older one, is closed first, and loads nothing
     * where it can't be, see closeDialog. Nor is it asked about as a retry
     * of its ask falls due, see askFailed.
     * @param {ServerRoute} route
     */
    loadAtStart(route) {
      this.askTaken();
      this.pending = null;
      this.closeDialog("the question still open");
      // Not waited for: the G1000 keeps asking meanwhile, which tells the
      // EFB app that it loads the routes.
      this.setupFor = route.id;
      this.load(route, true);
    }

    /**
     * Takes the route last offered again, with each answer that still
     * has it, while it waits, see offer: offered once the sim has the
     * aircraft's position; one saved before the flight, whose distance
     * the MFD said once, or one asked about elsewhere, see askOrDefer,
     * once the aircraft is on the ground at its start, unless it has
     * flown, as the set-up takes it, see setupFlew, which ends the
     * wait. One saved before the flight, or not answered, loads by itself
     * then, a question still open closed, see loadAtStart, one answered
     * with KEEP is asked about again, see armAtStart.
     * @param {ServerRoute} route
     */
    async recheck(route) {
      const w = this.waiting;
      if (!w || !positionKnown()) {
        return;
      }
      if (!w.forStart) {
        await this.offer(route);
      } else if (this.setupFlew() !== false) {
        // It would load as the aircraft lands at its start.
        this.waiting = null;
        this.decided(
          route,
          "not loaded by itself at its start, as flown since",
        );
      } else if (atStart(route)) {
        this.waiting = null;
        this.elsewhere = null;
        // As loaded at its start at first: saved again unchanged, it
        // isn't loaded again.
        this.failedSave = null;
        await this.armAtStart(route, this.flight, "at its start now");
      }
    }

    /**
     * Asks whether to load route, which replaces the active flight plan.
     * @param {ServerRoute} route
     */
    ask(route) {
      // Each route asks anew, also with a dialog open: it then names the
      // newest, and the G1000 may have taken the dialog for a question
      // of its own meanwhile, which drops our handlers. Only the latest
      // dialog's answer counts.
      this.pending = route;
      const seq = ++this.asked;
      if (this.avionics.ask) {
        this.askIn(route, seq);
        return;
      }

      const views = this.binder.viewService;
      if (!views) {
        this.pending = null;
        message(this.nameOf(route) + " not loaded (no dialog)", true);
        return;
      }

      // Kept, to tell our question from the G1000's: see dialogBusy.
      this.dialogInput = {
        inputString:
          "Load the SkyDemon route " +
          escapeHtml(this.nameOf(route)) +
          "?<br>It replaces the active flight plan.",
        hasRejectButton: true,
        confirmButtonText: "LOAD",
        rejectButtonText: "KEEP",
      };
      let dialog;
      try {
        dialog = views.open(G1000_DIALOG, true).setInput(this.dialogInput);
      } catch (e) {
        // Not asked: nothing pending, as no answer comes.
        if (this.asked === seq) {
          this.pending = null;
        }
        throw e;
      }
      this.dialog = dialog;
      // The G1000 has one MessageDialog for all its questions: the handlers
      // go with the first answer, or when it is closed with CLR, which
      // answers nothing, so that they never answer another question. Its
      // open and setInput drop them too, for a dialog opened anew.
      const onClose = dialog.onClose;
      // Closing may come before the answer: the answer still counts.
      const closed = () => setTimeout(done, 0);
      let answered = false;
      // The subscriptions end the handlers: v2's SubEvent has no off.
      /** @type {{ destroy?: () => void } | null} */
      let acceptSub = null;
      /** @type {{ destroy?: () => void } | null} */
      let closeSub = null;
      const done = () => {
        if (answered) {
          return;
        }
        answered = true;
        for (const sub of [acceptSub, closeSub]) {
          if (sub && typeof sub.destroy === "function") {
            sub.destroy();
          }
        }
        if (this.asked === seq) {
          // Closed without an answer: not loaded anew, as with KEEP.
          if (this.pending) {
            this.tellsNotLoaded(this.pending, "closed");
          }
          this.pending = null;
        }
      };
      const onAccept = (sender, accept) => {
        const latest = this.asked === seq ? this.pending : null;
        done();
        if (latest) {
          this.answered(latest, !!accept);
        }
      };
      acceptSub = dialog.onAccept.on(onAccept);
      if (onClose && typeof onClose.on === "function") {
        closeSub = onClose.on(closed);
      } else {
        setTimeout(done, DIALOG_MS);
      }
    }

    /**
     * ask for the G3000 and the G3X Touch, as the dialog seq: their
     * dialog's request ends with an answer, also when it is closed, and
     * a newer question in it ends the one before, see dialogAsker. Closed
     * is KEEP, but where the avionics closed it with their power, see
     * closedByPower. One that fails to open throws, as the G1000's does;
     * one whose request fails later is taken as in pollOnce, see
     * notOffered, unless asked again since: saved again, even unchanged,
     * it is offered anew.
     * @param {ServerRoute} route
     */
    askIn(route, seq) {
      // Asked only of avionics that ask so: see offer.
      const ask =
        /** @type {(text: string, what: string) => Promise<boolean | null>} */ (
          this.avionics.ask
        );
      let answer;
      try {
        // Of the route as saved: saved again, its dialog is tried anew,
        // see dialogAsker.
        answer = ask(
          "Load the SkyDemon route " +
            this.nameOf(route) +
            "?\nIt replaces the active flight plan.",
          saveOf(route).key,
        );
      } catch (e) {
        // Not asked: nothing pending, as no answer comes.
        if (this.asked === seq) {
          this.pending = null;
        }
        throw e;
      }
      if (this.power.on === false || this.avionics.power.starting()) {
        this.unlit = seq;
      }
      const done = () => {
        const latest = this.asked === seq ? this.pending : null;
        if (this.asked === seq) {
          this.pending = null;
        }
        return latest;
      };
      answer.then(
        (accept) => {
          const latest = done();
          if (latest && accept === null && this.closedByPower(seq)) {
            this.unanswered(latest);
          } else if (latest) {
            this.answered(latest, !!accept);
          }
        },
        (e) => {
          const latest = done();
          console.error("[SkyDemonConnect] no answer: " + errorText(e));
          if (latest) {
            this.notOffered(latest, e);
          }
        },
      );
    }

    /**
     * Takes the pilot's answer to the question about route, the latest
     * asked: LOAD, accept, loads it; KEEP notes it as declined, see
     * declined, so that a turnaround doesn't load it by itself. Either
     * notes it as dealt with, see dealt, and ends a retry of the ask,
     * see askFailed and liftRetry. Asked about away from its start, not
     * flown, see askOrDefer, one loaded sets up once the aircraft is
     * there, as the EFB app's does; at its start by now, KEEP isn't asked
     * about again. One that was no route for this flight, as the question
     * stayed open into a turnaround, see noRoute, counts with LOAD, as
     * with a tap, see loadWanted. As with that, the airport the aircraft
     * stands at sets up first where route starts elsewhere, see
     * airportBefore.
     * @param {ServerRoute} route
     * @param {boolean} accept
     */
    answered(route, accept) {
      const key = saveOf(route).key;
      this.liftRetry = null;
      this.askFailed = null;
      this.dealt = { key, landing: this.blocks.landings };
      this.tapped = null;
      const w = this.waiting;
      const waits = !!w && !!w.asked;
      if (waits && (accept || atStart(route))) {
        this.waiting = null;
      }
      if (accept) {
        this.chosen = { id: route.id, landing: this.blocks.landings };
        const none = this.elsewhere === route.id;
        if (none) {
          this.decided(route, "loaded with LOAD, counts from now on");
          this.elsewhere = null;
        }
        if ((waits || none) && this.setupFlew() === false) {
          this.setupFor = route.id;
        }
        if (this.startsAway(route)) {
          this.airportBefore(route, this.flight);
        }
        // Also as saved again while the question was open.
        if (this.declined && this.declined.id === route.id) {
          this.declined = null;
        }
        this.load(route);
        return;
      }
      this.declined = saveOf(route);
      this.tellsNotLoaded(route, "kept");
    }

    // ---- The avionics' power -------------------------------------------------

    /**
     * Follows the avionics' power, by the topic of Avionics.power on their
     * event bus, once: the G3000 and the G3X Touch empty their flight plan
     * as it goes off, a moment later, and close our question around it,
     * see cut and unlit. The G1000 does neither.
     */
    listenPower() {
      const topic = this.avionics.power.topic;
      const bus = this.binder.bus;
      if (
        !topic ||
        !bus ||
        this.power.heard === bus ||
        typeof bus.getSubscriber !== "function"
      ) {
        return;
      }
      this.power.heard = bus;
      bus
        .getSubscriber()
        .on(topic)
        .handle((e) => {
          const was = this.power.on;
          this.power.on = e ? e.current : undefined;
          if (was === true && this.power.on === false && inFlight()) {
            this.powerCut();
          }
        });
    }

    /**
     * Notes the avionics' power going off: that the flight plan holds
     * anything, which they empty then, or a load was running, of which
     * they may have emptied a part, see refill. A plan empty by then,
     * e.g. as the pilot deleted it, isn't loaded again. Notes the question
     * open too, see unlit.
     */
    powerCut() {
      const fms = this.fms();
      const run = this.loading > 0 ? this.run : null;
      if (run || (fms && planSignature(fms) !== "")) {
        this.cut = { run };
      }
      if (this.pending) {
        this.unlit = this.asked;
      }
    }

    /**
     * Whether the avionics emptied their flight plan since their power went
     * off, see powerCut, told once. Not while a load runs, whose plan
     * counts then; the power back with the plan still held, as after a
     * moment without, they didn't.
     */
    emptied() {
      const cut = this.cut;
      const fms = this.fms();
      if (!cut || !fms || this.loading > 0) {
        return false;
      }
      if ((cut.run && cut.run === this.run) || planSignature(fms) === "") {
        this.cut = null;
        return true;
      }
      if (this.power.on) {
        this.cut = null;
      }
      return false;
    }

    /**
     * Loads route, the newest, by itself once more where the avionics
     * emptied their flight plan with their power, see emptied, and the
     * aircraft is at its start, as at the flight's start, also with their
     * power still off, as cold and dark, and on the ground after a
     * landing, where the set-up still waits for the turnaround: not in
     * flight, nor a route answered with KEEP, one whose load failed for
     * good, or the route just flown back at its start, see
     * CockpitSetup.flewFrom; but one that only couldn't be asked about, see
     * notOffered, as nothing is left to ask about, also where the EFB app
     * sent it since, with a tap. The cockpit isn't set up again, see
     * CockpitSetup.set, but after the EFB app's set-up. Elsewhere it is no
     * longer told as loaded, and loads once the aircraft is at its start
     * before it has flown, see recheck, or in the turnaround, see
     * turnaroundRearm.
     * @param {ServerRoute} route
     */
    refill(route) {
      if (!this.emptied()) {
        return;
      }
      const here = atStart(route);
      if (this.lastId !== route.id) {
        // Offered with this answer: at its start, nothing is left to ask
        // about.
        if (here) {
          this.askNext = null;
        }
        return;
      }
      const failed = this.failedSave;
      if (
        failed &&
        ((failed.loadFailed && !failed.cantAsk) || failed.tooMany)
      ) {
        return;
      }
      const told = this.routeTold;
      const loaded = !!told && told.id === route.id && told.state === "loaded";
      if (this.keptPlan(route)) {
        if (loaded) {
          this.tells(route, "kept");
        }
        return;
      }
      const why =
        "the " +
        this.avionics.name +
        " emptied its flight plan as its power went off";
      const flew = this.setupFlew();
      const again =
        this.elsewhere !== route.id &&
        flew !== true &&
        !this.setup.flewFrom(route);
      if (again && here) {
        this.decided(route, "loaded again, at its start: " + why);
        this.waiting = null;
        this.failedSave = null;
        this.loadAtStart(route);
        return;
      }
      if (!loaded) {
        return;
      }
      this.decided(route, "not loaded any more: " + why);
      this.tells(route, "emptied");
      if (again && flew === false && !this.waiting) {
        this.waiting = { forStart: true, asked: true };
      }
    }

    /**
     * Whether the question seq, closed without an answer, was closed by
     * the avionics around their power, not by the pilot, which is KEEP,
     * see askIn: one open while their power was off, see unlit, or closed
     * by the startup page, see Avionics.power.
     * @param {number} seq
     */
    closedByPower(seq) {
      return this.unlit === seq || this.avionics.power.starting();
    }

    /**
     * Has route, whose question the avionics closed with their power, see
     * closedByPower, be asked about again with the next answer, as one
     * put off, see offer: the pilot didn't answer. Not one a newer took
     * the place of, or that is no route for this flight by now.
     * @param {ServerRoute} route
     */
    unanswered(route) {
      if (this.lastId !== route.id || this.elsewhere === route.id) {
        return;
      }
      this.decided(
        route,
        "not answered, the " +
          this.avionics.name +
          " closed the question with its power",
      );
      // Until then, told as asked still, not as answered before.
      this.tells(route, "asked");
      this.lastId = null;
      this.askNext = route.id;
    }

    // ---- What the pilot tapped for the avionics ----------------------------

    /**
     * Loads route, the newest, where the pilot tapped Load on the EFB
     * app's page, as wanted says, null for nothing: as if LOAD had been
     * answered, whatever was decided or answered before, but another's
     * flight plan is still asked about, see prepareLoad. A question still
     * open is closed first. Not for a route another came after meanwhile.
     * Where it starts elsewhere, the airport the aircraft stands at sets up
     * all the same, before the aircraft has flown, the route's set-up
     * waiting for its start, see CockpitSetup.airportFirst, as with a tap
     * on the EFB app's Send. It counts from then on, see chose.
     * @param {ServerWanted | null} wanted
     * @param {ServerRoute} route
     */
    loadWanted(wanted, route) {
      if (!wanted || wanted.do !== DO_LOAD) {
        return;
      }
      if (wanted.route !== route.id) {
        console.log("[SkyDemonConnect] a tap for a route before: not loaded");
        return;
      }
      const key = saveOf(route).key;
      this.decided(route, "loaded with a tap in the EFB app");
      this.lastId = route.id;
      // Dealt with by this tap, not offered as new or tried again too.
      if (route.picked) {
        this.pickSeen = key;
      }
      this.waiting = null;
      this.elsewhere = null;
      this.chosen = { id: route.id, landing: this.blocks.landings };
      this.deferred = null;
      this.askNext = null;
      this.askFailed = null;
      this.liftRetry = null;
      this.confirmed = null;
      this.retried = null;
      this.failedSave = null;
      if (this.declined && this.declined.id === route.id) {
        this.declined = null;
      }
      this.pending = null;
      this.closeDialog("the question still open");
      dropMessage(tapText(this.nameOf(route)));
      const flew = this.setupFlew();
      const away = this.startsAway(route);
      this.dropSetup(away);
      if (away) {
        this.airportBefore(route, this.flight);
      }
      // As LOAD: not flown, it sets up the cockpit at its start, also
      // once the aircraft gets there; before a turnaround, only there.
      if (flew === false || (flew !== true && atStart(route))) {
        this.setupFor = route.id;
      }
      this.tapped = key;
      this.load(route);
    }

    /**
     * Whether the aircraft, not flown yet, see setupFlew, stands elsewhere
     * than where route starts.
     * @param {ServerRoute} route
     */
    startsAway(route) {
      return this.setupFlew() === false && positionKnown() && !nearStart(route);
    }

    /**
     * Sets up the airport the aircraft stands at before route, which the
     * pilot had loaded though it starts elsewhere, see startsAway, and
     * whose own set-up waits for its start, see CockpitSetup.airportFirst.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    airportBefore(route, flight) {
      this.setup.nextCame();
      this.setUpAirport(
        flight,
        "your newest route starts " + startNm(route) + " NM away",
      );
    }

    /**
     * Sets up the cockpit where the pilot tapped Set up the cockpit now on
     * the EFB app's page, as answer says, in flight: anew, see
     * CockpitSetup.anew, for the newest route at its start, loaded or not,
     * after a landing also one that counts only from the turnaround on,
     * else, also with none saved, for the airport where the aircraft
     * stands. Only where it can now, see CockpitSetup.whyNoTap, else the
     * MFD says why not. After the loads running, which may set up too.
     * @param {ReturnType<typeof routeOf>} answer
     * @param {number} flight
     */
    setUpWanted({ wanted, route, reason }, flight) {
      if (
        !wanted ||
        wanted.do !== DO_SETUP ||
        (!route && noneKind(reason) !== "none")
      ) {
        return;
      }
      const why = tapWhy();
      this.loads
        .then(() => this.setUpTapped(route, flight, why))
        .catch((e) => {
          message("Cockpit not set up: " + errorText(e), true);
        });
    }

    /**
     * setUpWanted, once the loads before it are done, why for its lines.
     * @param {ServerRoute | null} route
     * @param {number} flight
     * @param {string} why
     */
    async setUpTapped(route, flight, why) {
      const current = () => this.flight === flight && inFlight();
      const s = this.setup;
      const landed = typeof this.setupFlew() === "string";
      const counts =
        !!route && (landed || this.elsewhere !== route.id) && atStart(route)
          ? route
          : null;
      const kept = this.loaded;
      const fms = this.fms();
      const plan =
        !counts || !current()
          ? null
          : kept && kept.route.id === counts.id
            ? kept.plan
            : fms
              ? await resolve(fms, counts, this.keptNames(counts))
              : null;
      if (!current()) {
        return;
      }
      const flew = this.setupFlew();
      const not = s.whyNoTap(flew);
      if (not) {
        message("Cockpit not set up: " + not, true);
        return;
      }
      if (counts && plan) {
        s.anew(counts, false, !!s.over);
        this.setUp(counts, plan, flight, why);
        return;
      }
      this.saySetup(s.airport(current, flew, why, true));
    }

    /**
     * Loads route once the loads before it are done, failed or not, and
     * the G1000 with them. unasked: without having asked, as the aircraft
     * is at its start. direct is the Direct-To, or null for none, that the
     * load of it that failed before found, see directToOf: see failed.
     * @param {ServerRoute} route
     * @param {boolean} [unasked]
     * @param {ReturnType<typeof directToOf>} [direct]
     */
    load(route, unasked, direct) {
      // Not what was told of a newer one, as an older one's question is
      // answered with LOAD.
      if (this.routeTold && this.routeTold.id === route.id) {
        this.routeTold = null;
      }
      const flight = this.flight;
      this.loading++;
      const run = () =>
        this.loadNow(route, !!unasked, flight, direct).then(
          () => this.inLoader,
        );
      // A fault of loadNow's own handling, e.g. the MFD's message
      // failing: logged, not left unhandled until the next load.
      this.loads = this.loads
        .then(run, run)
        .catch((e) => {
          logError("load", e);
          return this.inLoader;
        })
        .then(() => {
          this.loading--;
        });
      return this.loads;
    }

    /**
     * Asks for route again at the next poll, once for each time it was
     * saved, e.g. as the FMS wasn't ready, and returns whether it will.
     * Not after a newer route.
     * @param {ServerRoute} route
     */
    again(route) {
      const key = saveOf(route).key;
      if (this.retried === key || this.lastId !== route.id) {
        return false;
      }
      this.retried = key;
      this.lastId = null;
      return true;
    }

    /**
     * Says that route failed, text saying how, and asks for it again, see
     * again, loading it then without asking if confirmed, chosen with
     * LOAD; after that, the EFB app may send it, and saving it in SkyDemon
     * again, even unchanged, tries anew. A route replaced meanwhile by a
     * newer one is only said to have failed. why is why, for
     * SkyDemonConnect's log, see pollUrl. direct is the Direct-To that load
     * found, for the one trying again: the flight plan it left has none, or
     * one the avionics made.
     * @param {ServerRoute} route
     * @param {string} text
     * @param {boolean} [confirmed]
     * @param {string} [why]
     * @param {ReturnType<typeof directToOf>} [direct]
     */
    failed(route, text, confirmed, why, direct) {
      // Loaded again, it sets up the cockpit only as loaded by itself at
      // its start once more, or where LOAD was to, see offer, also where
      // it waits for the avionics' power.
      const setup = this.setupFor === route.id;
      if (setup) {
        this.setupFor = null;
      }
      this.setup.forget(route);
      if (this.lastId !== null && this.lastId !== route.id) {
        message(text, true);
        return;
      }
      if (this.again(route)) {
        this.confirmed = confirmed
          ? { key: saveOf(route).key, setup, direct }
          : null;
        message(text + ", trying again", true);
        return;
      }
      this.tapped = null;
      // The EFB app may send it meanwhile: see pollUrl.
      this.failedSave = Object.assign(saveOf(route), {
        loadFailed: true,
        why: why || "",
      });
      this.tells(route, "failed", text);
      message(text, true);
      message(tapText(this.nameOf(route), "Send to avionics"), true);
    }

    /**
     * Loads route into the flight it was for, flight, see newFlight: one
     * started since ends it at its next step, quietly. It prepares the
     * load, see prepareLoad, hands it to the G1000, see handOff, and
     * finishes it, see finishLoad. direct as for load.
     * @param {ServerRoute} route
     * @param {boolean} [unasked]
     * @param {number} [flight]
     * @param {ReturnType<typeof directToOf>} [direct]
     */
    async loadNow(route, unasked, flight = this.flight, direct) {
      // name is the route's as known by now; left is what a load handed
      // to the G1000 may leave, see leftBy, direct the Direct-To it found
      // active, see directToOf, undefined until then.
      const load = {
        route,
        unasked,
        flight,
        name: this.nameOf(route),
        left: null,
        direct,
      };
      try {
        const ready = await this.prepareLoad(load);
        if (!ready) {
          return;
        }
        const ok = await this.handOff(load, ready.fms, ready.plan);
        if (this.goneFrom(load)) {
          return;
        }
        if (ok !== true && typeof ok !== "number") {
          this.leftBy(route, load.left);
          const why = this.avionics.name + " refused it";
          this.failed(
            route,
            load.name + " not loaded (" + why + ")",
            !unasked,
            why,
            load.direct,
          );
          return;
        }
        this.finishLoad(load, ready.fms, ready.plan, ok);
      } catch (e) {
        if (this.goneFrom(load)) {
          return;
        }
        if (load.left) {
          this.leftBy(route, load.left);
        }
        // Saving it again doesn't help. A route replaced meanwhile by a
        // newer one is only said to have failed, as in failed.
        if (e && e.tooMany) {
          if (this.lastId === null || this.lastId === route.id) {
            this.failedSave = Object.assign(saveOf(route), { tooMany: true });
            this.tells(route, "tooMany");
          }
          message(
            load.name + " has too many points for the " + this.avionics.name,
            true,
          );
          return;
        }
        const why = pilotText(
          e,
          this.avionics.name + " error",
          "MSFS didn't answer",
        );
        this.failed(
          route,
          load.name + " not loaded (" + why + ")",
          !unasked,
          why,
          load.direct,
        );
        if (e && e.stack) {
          console.error(e.stack);
        }
      }
    }

    /**
     * Whether the flight of load, see loadNow, was left: logged, as it
     * ends the load.
     */
    goneFrom(load) {
      if (this.flight === load.flight) {
        return false;
      }
      console.log(
        "[SkyDemonConnect] " + load.name + " not loaded: a new flight",
      );
      return true;
    }

    /**
     * Waits for what load, see loadNow, needs before the G1000 takes it,
     * and returns { fms, plan }, plan as resolve makes it, or null for no
     * load, as said: the flight left, no flight plan, a newer route seen
     * meanwhile, or one asked about after all.
     */
    async prepareLoad(load) {
      const route = load.route;
      await this.ownLoaded;
      if (this.goneFrom(load)) {
        return null;
      }
      // A lookup of its name still running, e.g. the offer's, searches
      // the airports resolve needs: waited for rather than searched
      // again behind it. Without an answer, neither would resolve's.
      const lookup = this.lookups.get(route.id);
      const late = lookup ? await lookup : null;
      load.name = this.nameOf(route);
      if (this.goneFrom(load)) {
        return null;
      }
      if (late && late.timedOut) {
        throw late;
      }

      const fms = this.fms();
      if (!fms || !fms.hasPrimaryFlightPlan()) {
        this.failed(
          route,
          load.name + " not loaded (no flight plan)",
          !load.unasked,
          "no flight plan",
        );
        return null;
      }

      const plan = await resolve(fms, route, this.keptNames(route));
      load.name = routeName(route, plan.departure, plan.destination);
      this.named(route, load.name);
      if (this.goneFrom(load)) {
        return null;
      }

      await idle(fms, this.busy);
      if (this.goneFrom(load)) {
        return null;
      }
      // The waits may have taken a while. A newer route seen meanwhile
      // is loaded or asked about itself; off the ground or away from the
      // start by now, or over another's flight plan, the flight plan
      // isn't replaced without asking, the latter also not with a tap in
      // the EFB app, see loadWanted; nor asked about where it is the
      // route still.
      if (
        load.unasked &&
        (route.id !== this.lastId || this.stillLoaded(route))
      ) {
        return null;
      }
      const tapped = this.tapped === saveOf(route).key;
      if (
        (load.unasked && !atStart(route)) ||
        ((load.unasked || tapped) && this.foreignPlan(fms, route))
      ) {
        // Over another's plan at the start, LOAD still sets up the
        // cockpit; away from it, only once the aircraft is there, and not
        // in flight, see answered.
        if (!atStart(route)) {
          this.setupFor = null;
          this.setup.forget(route);
        }
        // A failure to ask is none to load.
        try {
          this.askOrDefer(route, "", true);
        } catch (e) {
          this.notOffered(route, e);
        }
        return null;
      }
      return { fms, plan };
    }

    /**
     * Hands load, see loadNow, to the G1000, which loads plan into fms,
     * and returns what the load ends with: true, or a count of points
     * not found, once loaded; anything else, refused. It notes in load.left
     * what the load may leave.
     */
    async handOff(load, fms, plan) {
      // This one takes over from the load before, should the G1000
      // still be at it: see LOADER_MS. Taking longer than LOAD_MS, it
      // no longer counts, and fails, and v2's route loader, run.loader,
      // is cancelled where it can be, see cancelLoad, so that it doesn't
      // replace the flight plan minutes later.
      /** @type {LoadRun} */
      const run = { late: false, taken: false, loader: null };
      if (this.run) {
        this.run.taken = true;
      }
      this.run = run;
      load.left = { fms, before: planSignature(fms), run, loading: null };
      if (load.direct === undefined) {
        load.direct = directToOf(fms, this.avionics.client === "g3x");
      }
      const current = () => !run.late && !run.taken;
      const taken = () => run.taken;
      const loading =
        this.version === "v2"
          ? loadV2(
              fms,
              load.route,
              plan,
              current,
              taken,
              this.avionics,
              (loader) => {
                run.loader = loader;
              },
            )
          : loadV1(fms, load.route, plan, current);
      load.left.loading = loading;
      // Once LOADER_MS is up, the next load takes over, also from a
      // plan this one may yet change: see leftBy.
      this.inLoader = within(loading, LOADER_MS, () => {
        run.taken = true;
      }).catch(() => {});
      return within(loading, LOAD_MS, () => {
        run.late = true;
        cancelLoad(run.loader);
      });
    }

    /**
     * Finishes load, see loadNow, loaded into fms as ok says, see handOff:
     * its altitudes, the leg to fly in flight, and what the MFD says.
     */
    finishLoad(load, fms, plan, ok) {
      const route = load.route;
      // The route without them is still the route. Altitudes missing in
      // the plan and those dropped before the last climb are one count,
      // see levelConstraints. Navaids and waypoints MSFS didn't find are
      // said apart: they are there, as user waypoints.
      const without = [];
      if (typeof ok === "number") {
        without.push(count(ok, "point"));
      }
      // The G3X Touch's flight plan takes none: see avionicsOf.
      try {
        const { missing, dropped } = this.avionics.altitudes
          ? setLevels(fms, route, plan)
          : { missing: 0, dropped: 0 };
        if (missing + dropped > 0) {
          without.push(count(missing + dropped, "altitude"));
        }
      } catch (e) {
        without.push("altitudes");
        console.error("[SkyDemonConnect] altitudes not set: " + errorText(e));
      }

      // In flight, on with the Direct-To, else to the leg nearest to the
      // aircraft. Should that fail, the route is still loaded, from its
      // first leg.
      if (
        !onGround() &&
        !keepDirectTo(fms, load.direct, plan) &&
        typeof fms.activateNearestLeg === "function"
      ) {
        try {
          fms.activateNearestLeg();
        } catch (e) {
          console.error(
            "[SkyDemonConnect] nearest leg not activated: " + errorText(e),
          );
        }
      }
      this.loadedPlan = {
        id: route.id,
        plan: planSignature(fms),
        route: routeSignature(fms),
      };
      this.loaded = { route, plan, text: "" };
      this.avionicsPlan.follow(fms, this.loaded);
      this.dealt = { key: saveOf(route).key, landing: this.blocks.landings };
      // A landing the block times told since the last poll, see
      // watchBlocks, is taken first, see CockpitSetup.flown: the route
      // flown to it is the one the avionics took before this one.
      this.setupFlew();
      // E.g. circuits loaded in flight: the route flown to the next
      // landing.
      this.setup.flies(route);
      const retry = this.sayLoaded(
        route,
        load.name,
        plan,
        without,
        load.unasked,
      );
      // Loaded again once MSFS found the points it didn't, the load then
      // sets up the cockpit, by the navaids among them.
      if (this.setupFor === route.id && !retry) {
        // With a tap in the EFB app: as one on its Send, see loadWanted.
        if (this.tapped === saveOf(route).key && !this.setup.routeRan()) {
          this.setup.anew(route, false, false);
        }
        this.setUp(route, plan, load.flight);
      }
      this.tapped = null;
    }

    /**
     * Sets up the cockpit for route, loaded at its start into flight as
     * resolve made plan, with the sim's facilities of its points, see
     * CockpitSetup, and says so after what the load said. Not waited
     * for: it reads back a moment later. why tells why, for its lines.
     * @param {ServerRoute} route
     * @param {any} plan
     * @param {number} flight
     * @param {string} [why]
     */
    setUp(route, plan, flight, why) {
      return this.saySetup(
        this.setup.set(
          route,
          plan.departure,
          // The points after the first, as the EFB app has them: one
          // that is no airport is the departure of none.
          plan.legs.filter((leg) => leg.index > 0).map((leg) => leg.fix),
          () => this.flight === flight && inFlight(),
          this.setupFlew(),
          why,
        ),
      );
    }

    /**
     * Whether the aircraft has flown, as the cockpit set-up takes it, see
     * CockpitSetup.flown: not again in a turnaround, by the block times.
     * @returns {SetupFlew}
     */
    setupFlew() {
      return this.setup.flown(this.seen, this.blocks);
    }

    /**
     * Says what the cockpit set-up, trying, came to, if anything: its
     * summary on the MFD, a warning where the aircraft didn't take all,
     * and all it did to SkyDemonConnect for the EFB app's page, see
     * pollUrl; once more at each read again where a value changed a
     * while later, see CockpitSetup.recheck, which comes in its flight
     * only: on the MFD only where its summary changed, as SetupTold's
     * same tells of one that isn't a read again. Of a flight left
     * meanwhile, nothing: the next one's set-up tells its own. Counted in
     * setupRuns until it came to it.
     * Each has a number of its own, setupRun, kept by its reads again and
     * by one that tells only new lines, as same has it, by which
     * SkyDemonConnect's log and the EFB app's page tell another set-up,
     * see routeserver.SetupRunParam: by the PC's clock, so that none comes
     * again once MSFS loaded the plugin anew.
     * @param {Promise<SetupTold | null>} trying
     */
    saySetup(trying) {
      const flight = this.flight;
      this.setupRuns++;
      return trying
        .then((told) => {
          if (!told || this.flight !== flight) {
            return;
          }
          // One that set the fuel totalizer itself: its line is the
          // newest of it, see lookFuel.
          const name = this.avionics.name + " fuel totalizer";
          if (told.lines.some((l) => l.startsWith(name))) {
            this.fuelLine = "";
          }
          this.setupDone = this.doneText(told);
          this.notePlan(told);
          if (!told.same) {
            this.setupRun = Math.max(this.setupRun + 1, Date.now());
            this.setupSaid = told.summary;
            if (told.summary) {
              message(told.summary, !told.ok);
            }
          }
          // Each read again that told something, in turn; one whose MFD
          // message fails is logged.
          eachLater(
            told,
            (later) => {
              if (this.flight !== flight) {
                return;
              }
              this.setupDone = this.doneText(later);
              if (later.summary && later.summary !== this.setupSaid) {
                message(later.summary, !later.ok);
              }
              this.setupSaid = later.summary;
            },
            "cockpit set-up read again, not said",
          );
        })
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] cockpit not set up: " + errorText(e),
          );
        })
        .then(() => {
          this.setupRuns--;
        });
    }

    /**
     * Notes the number of the fuel and payload the set-up that told was to
     * load, see loadsNumber: those of its route, which may be saved again
     * while it runs. A set again, which loads none, leaves them, but where
     * they were loaded late since, see CockpitSetup.loadLate; the airport
     * alone has none, 0.
     * @param {SetupTold} told
     */
    notePlan(told) {
      if (
        !told.again ||
        told.lines.some((l) => l.startsWith(LOADED_LINE_START))
      ) {
        this.setupPlan = airportOnly(told.route) ? 0 : loadsNumber(told.route);
      }
    }

    /**
     * What the cockpit set-up told, as setupDoneText has it, for
     * SkyDemonConnect, see pollUrl: with the fuel watch's last set in
     * place of its line of the fuel totalizer, see lookFuel.
     * @param {SetupTold} told
     */
    doneText(told) {
      return withFuelLine(
        setupDoneText(told),
        this.fuelLine,
        this.avionics.name,
      );
    }

    /**
     * Says what the arrival presets, trying, came to, if anything, see
     * CockpitSetup.arrive: its summary on the MFD, a warning where the
     * aircraft didn't take all, and its line after what the set-up did,
     * to SkyDemonConnect for the EFB app's page and the log, see pollUrl;
     * without, the set-up's state has it. Of a flight left meanwhile,
     * nothing.
     * @param {Promise<ArrivalTold | null>} trying
     */
    sayArrival(trying) {
      const flight = this.flight;
      return trying
        .then((told) => {
          if (!told || this.flight !== flight) {
            return;
          }
          if (this.setupDone) {
            this.setupDone = withArrival(
              this.setupDone.split("\n"),
              told.line,
              SETUP_DONE_MAX,
            ).join("\n");
          }
          message(told.summary, !told.ok);
        })
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] arrival presets not said: " + errorText(e),
          );
        });
    }

    /**
     * Says on the MFD what the next frequency on COM1's or NAV1's standby,
     * trying, came to, if anything, see NextCall.tick and NextVor: a warning
     * where the aircraft didn't take it. Of a flight left meanwhile, nothing.
     * @param {Promise<ArrivalTold | null>} trying
     */
    sayNextCall(trying) {
      const flight = this.flight;
      return trying.then((told) => {
        if (told && this.flight === flight) {
          message(told.summary, !told.ok);
        }
      });
    }

    /**
     * Says on the MFD what the heading bug, trying, came to at takeoff or on
     * final, null for nothing, see HeadingBug.look, alike; the EFB app says it
     * too, see pollUrl.
     * @param {Promise<ArrivalTold | null> | null} trying
     */
    sayHeadingBug(trying) {
      return trying && this.sayNextCall(trying);
    }

    /**
     * Says that route loaded, by name, as resolve made plan, and what it
     * was loaded without, see loadNow, and returns whether it is loaded
     * again, for the points not found; unasked: without having asked.
     * @param {ServerRoute} route
     */
    sayLoaded(route, name, plan, without, unasked) {
      // What it says without a retry. Without points and altitudes, those
      // not found are only logged, for one line of the MFD.
      const notFound = plan.failed > 0 ? notFoundText(plan.failed) : "";
      let text = name + " loaded";
      if (without.length > 0) {
        text += " without " + without.join(", ");
        if (notFound && without.length === 1) {
          text += "; " + notFoundText(plan.failed, true);
        }
      } else if (notFound) {
        text += "; " + notFound;
      }
      // A navaid search the sim didn't answer, e.g. still loading its
      // data as the flight starts: once more with the next poll, where
      // the route loads without asking. Elsewhere the pilot may have
      // changed the plan meanwhile.
      // Retried, the next load says what it lacks, as this one's may
      // not.
      const retry =
        plan.failed > 0 && unasked && atStart(route) && this.again(route);
      // Told without the retry, which doesn't come once the aircraft left
      // the start, see offer.
      if (this.loaded) {
        this.loaded.text = text;
      }
      this.tells(route, "loaded", text);
      if (retry) {
        message(name + " loaded; " + notFound + ", retrying", true);
        return true;
      }
      if (notFound && without.length > 1) {
        console.log("[SkyDemonConnect] " + name + ": " + notFound);
      }
      message(text, without.length > 0 || !!notFound);
      return false;
    }
  }

  /**
   * A save of a route: its ID and when it was saved, which tell it from the
   * same route saved again, as key.
   * @param {ServerRoute} route
   */
  function saveOf(route) {
    const savedAt = route.savedAt || 0;
    return { id: route.id, savedAt, key: route.id + "@" + savedAt };
  }

  /**
   * What of read, a signature of the FMS's primary flight plan, gives of
   * fms: null where reading the plan throws, as the FMS can't say then
   * either, so that no load that went through is told as failed for it.
   * Logged, by what it reads.
   * @template T
   * @param {(fms: Fms) => T} read
   * @param {Fms} fms
   * @param {string} what
   * @returns {T | null}
   */
  function signed(read, fms, what) {
    try {
      return read(fms);
    } catch (e) {
      console.error("[SkyDemonConnect] " + what + " not read: " + errorText(e));
      return null;
    }
  }

  /**
   * The primary flight plan's legs, by their fixes, to tell a change by,
   * or null where the FMS can't say, also where reading it throws.
   * @param {Fms} fms
   */
  function planSignature(fms) {
    return signed(planLegs, fms, "flight plan's legs");
  }

  /**
   * What of fms's primary flight plan planSignature tells, where reading
   * it doesn't throw.
   * @param {Fms} fms
   */
  function planLegs(fms) {
    const fpl = fms.hasPrimaryFlightPlan() && fms.getPrimaryFlightPlan();
    if (!fpl || typeof fpl.legs !== "function") {
      return null;
    }
    const fixes = [];
    for (const def of fpl.legs()) {
      fixes.push(fixIcaoOf(def.leg || {}));
    }
    return fixes.join(",");
  }

  /**
   * What of the primary flight plan a route loaded makes, which the
   * pilot's procedures and the G1000's own changes in flight leave, as
   * the Garmin FMS of the avionics makes them: { origin, destination,
   * fixes, departureEnd, arrivalStart }, see sameRoute. The origin and
   * destination airports and the fixes of the enroute legs, the route's
   * points, see loadV2, but no departure, arrival or approach, nor the
   * runways, nor the destination's leg, which an approach replaces. Nor
   * the destination as the last enroute leg, which the G1000 adds as an
   * approach is loaded in flight without an arrival, nor the legs of a
   * Direct-To to a leg of it, see DIRECT_TO, nor a hold at one of its
   * points, nor a discontinuity. departureEnd is the fix the departure
   * ends at, arrivalStart the one the arrival, else the approach, starts
   * at, "" without. null where the FMS can't say, also where reading it
   * throws, or the plan has none of these.
   * @param {Fms} fms
   */
  function routeSignature(fms) {
    return signed(routeLegs, fms, "flight plan's route");
  }

  /**
   * What of fms's primary flight plan routeSignature tells, where reading
   * it doesn't throw.
   * @param {Fms} fms
   */
  function routeLegs(fms) {
    const fpl = fms.hasPrimaryFlightPlan() && fms.getPrimaryFlightPlan();
    const types = sdk.FlightPlanSegmentType;
    if (!fpl || typeof fpl.segmentsOfType !== "function" || !types) {
      return null;
    }
    const legsOf = (type) => {
      const out = [];
      for (const segment of type === undefined
        ? []
        : fpl.segmentsOfType(type)) {
        for (const leg of segment.legs) {
          if (!isDiscontinuity(leg) && !(leg.flags & DIRECT_TO)) {
            out.push(leg);
          }
        }
      }
      return out;
    };
    const destination = airportIcaoOf(fpl, "destination");
    const fixes = legsOf(types.Enroute)
      .filter((leg) => !isHold(leg))
      .map((leg) => fixIcaoOf(leg.leg));
    if (destination !== "" && fixes[fixes.length - 1] === destination) {
      fixes.pop();
    }
    const origin = airportIcaoOf(fpl, "origin");
    if (origin === "" && destination === "" && fixes.length === 0) {
      return null;
    }
    const departure = legsOf(types.Departure);
    const arrival = legsOf(types.Arrival);
    const next = arrival.length > 0 ? arrival : legsOf(types.Approach);
    return {
      origin,
      destination,
      fixes,
      departureEnd:
        departure.length > 0
          ? fixIcaoOf(departure[departure.length - 1].leg)
          : "",
      arrivalStart: next.length > 0 ? fixIcaoOf(next[0].leg) : "",
    };
  }

  /**
   * Whether now, a flight plan as routeSignature has it, is still was,
   * the route as loaded: its airports and enroute fixes the same. A
   * departure that ends, or an arrival or approach that starts, at the
   * route's first or last point takes that point's leg, as the FMS
   * removes such a duplicate from the enroute ones: then it may lack
   * there.
   */
  function sameRoute(was, now) {
    if (
      !was ||
      !now ||
      was.origin !== now.origin ||
      was.destination !== now.destination
    ) {
      return false;
    }
    const fixes = was.fixes;
    const first = fixes.length > 0 && fixes[0] === now.departureEnd ? 1 : 0;
    const last =
      fixes.length > 0 && fixes[fixes.length - 1] === now.arrivalStart ? 1 : 0;
    for (const from of first ? [0, 1] : [0]) {
      for (const cut of last ? [0, 1] : [0]) {
        const kept = fixes.slice(from, fixes.length - cut);
        if (
          kept.length === now.fixes.length &&
          kept.every((f, i) => f === now.fixes[i])
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /** Whether a flight plan's leg is a hold, at the fix of the one before. */
  function isHold(leg) {
    const type = leg.leg.type;
    return [LEG.HA, LEG.HF, LEG.HM].some((t) => t !== undefined && t === type);
  }

  /**
   * The ICAO string of a flight plan's origin or destination airport, as
   * which says: newer frameworks may have only its IcaoValue, "" without.
   * @param {FlightPlan} fpl
   */
  function airportIcaoOf(fpl, which) {
    const icao = fpl[which + "Airport"];
    if (typeof icao === "string") {
      return icao;
    }
    const value = fpl[which + "AirportIcao"];
    return value && sdk.ICAO && typeof sdk.ICAO.valueToStringV1 === "function"
      ? sdk.ICAO.valueToStringV1(value)
      : "";
  }

  /**
   * Waits until the flight has started, START_MS at most, failing then.
   */
  async function flightStarted() {
    const G = gameStates();
    if (sdk.GameStateProvider && G && sdk.Wait) {
      await sdk.Wait.awaitSubscribable(
        sdk.GameStateProvider.get(),
        (s) => s === G.ingame,
        true,
        START_MS,
      );
    }
  }

  /**
   * Waits until the G1000 is done with the route it loads by itself when
   * the flight starts, the EFB's, which would replace one loaded before it:
   * see OWN_LOAD_MS. v1 has loaded its own by the first request. Never
   * fails: every load waits for it.
   */
  async function ownRouteLoaded(version) {
    try {
      await flightStarted();

      const managers = sdk.FlightPlanRouteManager;
      if (
        version !== "v2" ||
        !managers ||
        typeof managers.getManager !== "function"
      ) {
        await sleep(AFTER_START_MS);
        return;
      }

      // The manager the G1000 waits for as well: it is one per instrument.
      await Promise.race([
        Promise.resolve(managers.getManager()).catch(() => {}),
        sleep(MANAGER_MS),
      ]);
      await sleep(OWN_LOAD_MS);
    } catch (e) {
      console.error(
        "[SkyDemonConnect] not waited for the G1000's route: " + errorText(e),
      );
    }
  }

  /**
   * Whether the flight plan is being changed, by a batch of changes, here
   * or, as busy says, of another instrument. Not where an older framework
   * has no batches.
   * @param {Fms} fms
   */
  function changing(fms, busy) {
    const fpl = fms.hasPrimaryFlightPlan() && fms.getPrimaryFlightPlan();
    if (!fpl || typeof fpl.getBatchStack !== "function") {
      return false;
    }
    // Undefined without an open batch.
    const batches = fpl.getBatchStack();
    return (!!batches && batches.length > 0) || busy();
  }

  /**
   * Waits while the flight plan is being changed as a whole, e.g. by a
   * route the G1000 loads, or, as busy says, in another instrument, see
   * syncedBatches, for IDLE_MS at most: v2 refuses to load a route
   * meanwhile.
   * @param {Fms} fms
   */
  async function idle(fms, busy = () => false) {
    const until = Date.now() + IDLE_MS;
    while (Date.now() < until) {
      if (!changing(fms, busy)) {
        return;
      }
      await sleep(IDLE_POLL_MS);
    }
  }

  sdk.registerPlugin(SkyDemonConnectRoutePlugin);
})();
