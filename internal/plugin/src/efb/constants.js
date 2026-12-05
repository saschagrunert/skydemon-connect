  const ROUTE_URL =
    "http://127.0.0.1:49080/route?client=efb&plugin=" +
    encodeURIComponent(PLUGIN_ID);
  // A POST there, with the header, opens VATSIM's flight plan form, or
  // SimBrief's dispatch page, filled in with the route, in the PC's
  // browser. Web pages can't send it.
  const VATSIM_URL = "http://127.0.0.1:49080/vatsim";
  const SIMBRIEF_URL = "http://127.0.0.1:49080/simbrief";
  const FILE_HEADER = "Skydemonconnect-File";
  // A POST there, with the header and the sim's aircraft as JSON, makes a
  // SkyDemon aircraft of it on the PC.
  const AIRCRAFT_URL = "http://127.0.0.1:49080/aircraft";
  // A POST there, with the header and without a body, imports the
  // pilot's latest SimBrief plan into SkyDemon's routes on the PC, as the
  // tray's Import latest SimBrief plan does.
  const IMPORT_URL = "http://127.0.0.1:49080/simbrief-import";
  // What the 429 of a page being opened says, routeserver.ErrBeingOpened's
  // text, rather than that it was opened a moment ago.
  const BEING_OPENED = "being opened";
  // What the 429 of an aircraft being made says, routeserver's
  // ErrBeingCreated's text, and of one made a moment ago, ErrJustCreated's;
  // any other 429 says why itself, e.g. that one was asked a moment ago.
  const BEING_CREATED = "being created";
  const JUST_CREATED = "just created";
  const BASE_URL = "coui://html_ui/efb_ui/efb_apps/SkyDemonConnect";
  // A tank's name, as SkyDemonConnect tells fuel by without the aircraft's
  // tanks, of flightplan.FuelWords, as contract_internal_test.go checks:
  // never a seat.
  const TANK_NAME =
    /fuel|tank|avgas|mogas|kraftstoff|treibstoff|carburant|combustible|brandstof/;
  // The route plugin asks for the first time 8 s after the flight has
  // started: the EFB waits longer, as contract_internal_test.go checks, so
  // as not to send a route the avionics are about to load.
  const AFTER_START_MS = 15000;
  // What the page says meanwhile.
  const STARTED_TEXT = "Flight started: asking SkyDemonConnect for the route";
  // What the page says while the newest route is being sent, from its
  // lookup, which may take a minute or more, until the avionics took it.
  const SENDING_TEXT = "Sending to the avionics…";
  // How long a request to open VATSIM's or SimBrief's page on the PC may
  // take: SkyDemonConnect answers once the browser started, which may take
  // long on a busy PC, and takes a form as being opened for as long, see
  // routeserver.OpeningFor, as contract_internal_test.go checks.
  const OPEN_MS = 120000;
  // How long making a SkyDemon aircraft may take: SkyDemonConnect asks
  // SimBrief, within routeserver.AircraftWait, which this is longer than,
  // as contract_internal_test.go checks. A tap within CREATE_AGAIN_MS of
  // one that made it does nothing, as SkyDemonConnect makes the same
  // aircraft once in as long.
  const AIRCRAFT_MS = 60000;
  const CREATE_AGAIN_MS = 5000;
  // How long importing the latest SimBrief plan may take: SkyDemonConnect
  // asks SimBrief and saves the route, within routeserver.ImportWait,
  // which this is longer than, as contract_internal_test.go checks.
  const IMPORT_MS = 90000;
  // A route whose facilities the sim didn't all find, as a search failed,
  // is looked up again after this, not with every answer, and after twice
  // as long with each failure again, up to LOOKUP_RETRY_MAX_MS.
  const LOOKUP_RETRY_MS = 30000;
  const LOOKUP_RETRY_MAX_MS = 300000;
  const NOTIFY_MS = 8000;
  // How long after loading the fuel and payload they are read back, and
  // how long the sim may take to set each, taken as not set after it.
  const VERIFY_MS = 1000;
  const SET_MS = 10000;
  // A send the avionics don't take in this fails, so that the sends
  // after it run.
  const SEND_MS = 60000;
  // How often the live log and the block times look at the aircraft.
  const TICK_MS = 1000;
  // Below this ground speed no times are worked out.
  const MIN_LIVE_KT = 30;
  // Taxiing starts above this ground speed, the aircraft stands below it,
  // for STAND_S to be on blocks.
  const MOVING_KT = 3;
  const STANDING_KT = 1;
  const STAND_S = 5;
  // Moving off after standing this long on blocks, the engines running,
  // may be taxiing out for the next flight, which its takeoff then starts,
  // or on after a long stop while taxiing in, e.g. at a runway crossing.
  const TURNAROUND_S = 120;
  // A takeoff counts once this fast or this high, not when the aircraft
  // only settles as a flight starts: helicopters climb before speeding up.
  const TAKEOFF_KT = 30;
  const TAKEOFF_AGL_FT = 50;
  // How quickly the fuel flow shown follows the engines': per second.
  const FLOW_SMOOTHING = 0.1;
  const SECONDS_PER_DAY = 86400;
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
  // Without the sim's track, the one moved along over this distance.
  const MOTION_NM = 0.1;
  const LITRES_PER_GALLON = 3.785411784;
  const POUNDS_PER_KG = 2.20462262;
  // An indicated airspeed is made true by this much per foot of altitude,
  // the usual 2 % per 1000 ft, as for VATSIM's form, which
  // contract.test.js checks.
  const TAS_PER_FOOT = 0.02 / 1000;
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
  // larger mass or fuel capacity to be told apart: by less, e.g. an empty
  // weight with or without the oil and the unusable fuel, a few kg of 800,
  // or pounds and gallons rounded, they are the same; a profile of another
  // variant differs by more, e.g. a maximum mass of 1280 kg for 1200 kg,
  // 6 %.
  const CHECK_TOLERANCE = 0.02;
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
  // The most engines whose fuel flow is summed, and payload stations
  // SkyDemonConnect takes for an aircraft it makes, as aircraft.Parse
  // does.
  const MAX_ENGINES = 16;
  const MAX_STATIONS = 50;
  // A SkyDemon aircraft's loading point's name as SkyDemonConnect makes
  // it, see loadingPointName: at most this many characters, without those of
  // these spans of codes, aircraft.Invisible's, as
  // contract_internal_test.go checks.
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
  // How much of the strings an aircraft made of the sim's sends, in
  // characters: SkyDemonConnect cuts them shorter.
  const MAX_SENT_TEXT = 200;
  // The version of the EFB API this app follows: 1.0.3's App.
  const EFB_API_VERSION = "1.0.3";
