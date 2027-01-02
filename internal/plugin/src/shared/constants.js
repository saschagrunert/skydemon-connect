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
