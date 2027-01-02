  const ROUTE_URL =
    "http://127.0.0.1:49080/route?client=efb&plugin=" + queryValue(PLUGIN_ID);
  // A POST there, with the header, opens VATSIM's flight plan form,
  // SimBrief's dispatch page or Navigraph Charts, filled in with the route,
  // in the PC's browser. Web pages can't send it.
  const VATSIM_URL = "http://127.0.0.1:49080/vatsim";
  const SIMBRIEF_URL = "http://127.0.0.1:49080/simbrief";
  const CHARTS_URL = "http://127.0.0.1:49080/charts";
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
  // A GET there with TITLE_PARAM, the sim's title of the aircraft, tells the
  // cruise kept of it, see CruiseBefore.
  const MEASURED_URL = "http://127.0.0.1:49080/measured";
  const TITLE_PARAM = "title";
  const KEEP_MS = 10000;
  const KEEP_RETRY_MS = 60000;
  const KEEP_TRIES = 10;
  // A POST there, with the header and what is known of the route's fields
  // as JSON, is answered with what the aircraft needs to take off and to
  // land there, and keeps the pilot's own figures, see FieldLooks: asked
  // for every FIELDS_ASK_MS at most, but for a tap, FIELDS_RETRY_MS after
  // one without an answer. The fields' METARs are looked up every
  // FIELD_METAR_MS. The own figures go out OWN_AFTER_MS after the last tap
  // on them, as SkyDemonConnect writes them into a file.
  const DISTANCES_URL = "http://127.0.0.1:49080/distances";
  const FIELDS_ASK_MS = 10000;
  const FIELDS_RETRY_MS = 60000;
  const FIELD_METAR_MS = 300000;
  const OWN_AFTER_MS = 1500;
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
  // A POST there, with the header and without a body, opens the plan
  // imported last in SkyDemon on the PC. A tap within OPEN_AGAIN_MS of one
  // that did does nothing, as SkyDemonConnect refuses it.
  const OPEN_URL = "http://127.0.0.1:49080/simbrief-open";
  const OPEN_AGAIN_MS = 5000;
  // A POST there, with the header and without a body, turns the cockpit
  // set-up on, with SETUP_PARAM 1, or off, with 0, see CockpitSwitch, or
  // the fuel and payload in it, with SETUP_LOADS_PARAM alike, the next
  // frequency on standby, with SETUP_NEXT_PARAM, the heading bug and
  // course, with SETUP_BUG_PARAM, or the fuel at a stop, with
  // SETUP_REFUEL_PARAM: SkyDemonConnect keeps them, and tells them with
  // each answer.
  const SETUP_URL = "http://127.0.0.1:49080/cockpit-setup";
  const SETUP_PARAM = "on";
  const SETUP_LOADS_PARAM = "loads";
  const SETUP_NEXT_PARAM = "next";
  const SETUP_BUG_PARAM = "bug";
  const SETUP_REFUEL_PARAM = "refuel";
  // A POST there, with the header and the sim's METARs as JSON, hands them
  // to SkyDemonConnect, which sends them on with GDL90 while it says it
  // wants them, see SimWeather: MAX_METARS at most, each of MAX_METAR_TEXT
  // characters at most, as weatherpost.MaxMETARs and fisb.MaxText take
  // them, as contract_internal_test.go checks. WEATHER_SET_PARAM names
  // the weather set they were looked up for, see SimWeather.handOver, and
  // WEATHER_NOTES_PARAM how the lookups went, for SkyDemonConnect's log,
  // WEATHER_NOTES_MAX characters at most, see roundNotes, as
  // weatherpost.MaxNotes takes them.
  const WEATHER_URL = "http://127.0.0.1:49080/weather";
  const WEATHER_SET_PARAM = "set";
  const WEATHER_NOTES_PARAM = "notes";
  const WEATHER_NOTES_MAX = 1000;
  // A POST there, with the header, hands what the page shows to
  // SkyDemonConnect, for its window in the PC's browser, while its answers
  // tell that one is open: see WindowFeed and efbwindow.Window.
  const WINDOW_URL = "http://127.0.0.1:49080/efb-page?";
  const MAX_METARS = 30;
  const MAX_METAR_TEXT = 400;
  // The METARs are handed over every WEATHER_MS, and as the route or the
  // flight changes, WEATHER_RETRY_MS after a hand-over that failed: of the
  // route's aerodromes, of its alternate's, and of up to WEATHER_NEAR
  // stations, looked up at the airports nearest the aircraft within
  // WEATHER_NEAR_M, 50 NM, of the WEATHER_SEARCH nearest each of the two
  // searches finds, see SimWeather.nearby, WEATHER_LOOKUPS of those looked
  // up at most, see lookUpNear; the METARs of a hand-over are looked up for
  // WEATHER_ROUND_MS at most.
  const WEATHER_MS = 300000;
  const WEATHER_RETRY_MS = 60000;
  // What the 429 of METARs handed over too often in the last hour says,
  // weatherpost.ErrTooMany's text; any other 429 is of one too soon
  // after the last.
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
  // What the 429 of a page being opened says, formopen.ErrBeingOpened's
  // text, and of one opened a moment ago, ErrJustOpened's; any other 429
  // says why itself, e.g. that it was opened too often in the last hour.
  const BEING_OPENED = "being opened";
  const JUST_OPENED = "just opened";
  // What the steps to a set cockpit say while only the parking brake keeps
  // the fuel and payload out, see SetupSteps.look.
  const SET_BRAKE_TEXT =
    "Set the parking brake too, before the engine start: the fuel and payload load then";
  // How long an engine runs with nothing of the set-up left to do, once the
  // page Flight opens at the stand, see Sender.lookReady: longer than the
  // moment between two of what a set-up tells.
  const READY_MS = 5000;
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
  // The pilot log goes on by the avionics' flight plan this long without the
  // route plugin or SkyDemonConnect heard, two of their RETRY_MS: see
  // Sender.planHeard.
  const PLAN_HOLD_MS = 60000;
  // What the page says meanwhile.
  const STARTED_TEXT = "Flight started: asking SkyDemonConnect for the route";
  // Why nothing loads the fuel and payload, and of the set-up itself.
  const SET_UP_OFF_TEXT = "Cockpit set-up is off";
  // What the page says while the newest route is being sent, from its
  // lookup, which may take a minute or more, until the avionics took it.
  const SENDING_TEXT = "Sending to the avionics…";
  // What the page says of a route not sent, where nothing else is said.
  const NOT_SENT_TEXT = "Not sent to the avionics yet";
  // What the page says of a route saved during the flight, offered, and of the
  // one the pilot picked of its file, see FileOpener.use, before what the
  // avionics have instead: another route the app sent, or none of its.
  const OFFERED_TEXT = "New route";
  const PICKED_TEXT = "Route picked";
  const HAVE_OLD_TEXT = ": the avionics still have the old one";
  const HAVE_NONE_TEXT = ": not in the avionics yet";
  // Of either in flight, where it is the next route, see nextRoute.
  const NEXT_ROUTE_TEXT =
    "Next route ready: it is sent once you shut down at its start. To fly it now, tap Send to avionics";
  // Why the cockpit set-up sets up a route sent with a tap on Send, for
  // the log and its state, see Sender.send.
  const TAPPED_WHY = "sent with a tap";
  // How long a request to open VATSIM's or SimBrief's page on the PC may
  // take: SkyDemonConnect answers once the browser started, which may take
  // long on a busy PC, and takes a form as being opened for as long, see
  // formopen.OpeningFor, as contract_internal_test.go checks.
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
  // How the line of a set-up, or of a load since, that put the fuel and
  // payload in only in part begins, before ": " and what the aircraft
  // holds, see loadedLine: all the status line says of it.
  const PARTLY_LOADED = "Fuel and payload only partly loaded";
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
  // Where SkyDemonConnect tells the balance of a route, by ROUTE_PARAM, its
  // ID there, and the elevations of its ends, in ft, see BalanceAsker.
  const BALANCE_URL = "http://127.0.0.1:49080/balance";
  const FROM_PARAM = "from";
  const TO_PARAM = "to";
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
  // columns, where it is wider than high, see SkyDemonConnectView.measure:
  // each as wide as the one column of a window of about 530 px, with the
  // margins between and around them, see STYLE, at FONT_MAX_PX, which the
  // text is from about 910 px on. The tablet's portrait area has one. It is
  // looked at again at most every MEASURE_MS while shown, as the EFB's
  // window may be resized, and as the window or the EFB's panel says it was.
  const WIDE_PX = 1140;
  // Below this width the next point's figures are smaller, see STYLE.
  const NARROW_PX = 800;
  const MEASURE_MS = 1000;
  // Of STYLE: how far a card's content is from its side, and two columns
  // from each other.
  const CARD_SIDE_PX = 24;
  const COLUMNS_APART_PX = 24;
  // How long the status line says that the aircraft didn't take all of the
  // cockpit set-up, from when the page first showed it: time to set the
  // rest by hand. The Cockpit page goes on naming it.
  const SETUP_WARN_MS = 300000;
  // Below this ground speed no times are worked out, nor the rate a glidepath
  // takes.
  const MIN_LIVE_KT = 30;
  // How quickly the fuel flow shown follows the engines', and the ground
  // speed the times to go are by the aircraft's: per second.
  const FLOW_SMOOTHING = 0.1;
  // The seconds to go to the next point run down calmly: each second, the
  // speed they are by takes on PACE_S / those seconds of its difference
  // from that ground speed, which moves them by a third of a second at
  // most, but all of it at once from PACE_OFF of it on, e.g. in the
  // climb-out. See Tracker.paceTo.
  const PACE_S = 5;
  const PACE_OFF = 0.07;
  // How quickly the wind, the true airspeed and the fuel flow the legs
  // ahead are by follow the aircraft's, per second: slower than the ground
  // speed does, as gusts would move the time at the destination to and fro.
  // For the times all in cruise, that airspeed and flow are the cruise's
  // once the aircraft flew level for LEVEL_S seconds, longer than on a
  // downwind, its airspeed at most GAINS_SPEED of that smoothed one, as it
  // gains speed for minutes after a climb: see Tracker.lookAtAir. MOVED_FT
  // from there, more than a pilot strays from an altitude, it climbed on or
  // descended, and the way on isn't flown at less than SLOW of the airspeed
  // planned: see Tracker.cruiseTo, and lookAtCruise, which takes such a one
  // for the cruise after LEVEL_S seconds, until the next climb.
  const AIR_SMOOTHING = 0.02;
  const LEVEL_S = 180;
  const GAINS_SPEED = 1.01;
  const MOVED_FT = 300;
  const SLOW = 0.8;
  // The page tells the cruise flown beside the one planned after LEVEL_S too,
  // and no more BESIDE_S into a climb or a descent, and warns of a fuel flow
  // of more than OVER_PLAN of the one planned, until OVER_CLEAR of it: see
  // Tracker.besidePlan.
  const BESIDE_S = 15;
  const OVER_PLAN = 1.1;
  const OVER_CLEAR = 1.08;
  // How quickly, in seconds, the way ahead is counted as by an aircraft that
  // climbs or descends, longer than most bumps take, and after that as by
  // one in level flight, which has its cruise's airspeed and fuel flow only
  // minutes after a climb. For a knot of airspeed gained a second it could
  // climb GAINED_FT feet a minute instead, for each knot it flies at: a knot
  // squared is 1.688 ft/s squared, by the earth's 32.17 ft/s2, times 60. See
  // Tracker.lookAtSlopes.
  const RISES_S = 30;
  const FALLS_S = 120;
  const GAINED_FT = 5.3;
  // The avionics count as off again on the page after this long without
  // power: a starter pulls their bus down for seconds. See SetupSteps.
  const AVIONICS_OFF_MS = 10000;
  // Turned on again where the cockpit set-up waits for the next flight,
  // see CockpitSetup.waitsForNext, the page shows their start at once, for
  // this long at most, as the set-up tells of it only some polls later, a
  // route plugin's by way of SkyDemonConnect.
  const SETUP_BACK_MS = 15000;
  // Too little fuel at the destination: less than for the aircraft's own
  // reserve, but at least RESERVE_MIN minutes, on top of the unusable fuel,
  // see reserveMinutes and lowFuel. Told once it was so for LOW_FUEL_S
  // seconds, in which the fuel flow and the ground speed settle and which a
  // climb of CLIMB_FPM or more counts back, until there is enough for
  // LOW_FUEL_CLEAR_MIN minutes more, as the estimate swings with the wind:
  // see Tracker.lookAtFuel. Up to LEVEL_FPM it neither climbs nor descends,
  // from CLIMB_FPM on it does, and between the two in part: see climbShare.
  const RESERVE_MIN = 30;
  const CLIMB_FPM = 150;
  const LEVEL_FPM = 50;
  const LOW_FUEL_S = 60;
  const LOW_FUEL_CLEAR_MIN = 2;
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
  // The aircraft diverts to the alternate once the way there, less that to the
  // destination, fell by this, more than in a go-around, and until it tracks
  // towards the destination again, within TRACK_DEG: see Tracker.diverts.
  const DIVERTED_NM = 7;
  // A route picked up in the air starts on the one of the legs within
  // SAME_LEG_NM of the nearest whose track is within LEG_TRACK_DEG of the
  // aircraft's, else on the first of them, e.g. the first leg, not the
  // last, just after the takeoff of a round trip. Farther than NEAR_NM
  // from the leg flown, e.g. after a direct-to, or turned back on it, see
  // Tracker.turnedBack, the aircraft joins a later leg it tracks along so,
  // within SAME_LEG_NM, once it did for AWAY_NM: an orbit, which sweeps
  // every track, never does.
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
  // A flight is counted down to CLEAR_FT above its destination, and
  // climbs no more below LEAST_FPM. A burn below LEAST_BURN is none: see
  // climb.js, and internal/webplan's flight.go, which has the same.
  const CLEAR_FT = 1000;
  const LEAST_FPM = 10;
  const LEAST_BURN = 0.01;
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
  // The sim's altitude as an altimeter has it, further than this from its
  // true one, isn't taken: see Tracker.altitude.
  const ALTIMETER_OFF_FT = 2000;
  // The trip's line climbs to the altitude planned once the aircraft climbs
  // this much, see Tracker.lookAtSlopes, until it does less than the second,
  // some minute after it levelled off: see Tracker.goalOf.
  const LINE_CLIMBS = 0.7;
  const LINE_LEVELS = 0.6;
  const STARTS_S = 15;
  const MAX_LEVELS = 8;
  // The flight is summed up this long after it landed at the earliest, so
  // that all touchdowns of a bounce count.
  const LANDED_S = 5;
  // Where the aircraft was, and how far it had come, is kept for the last
  // LOOKS_S, LOOKS_MAX of them at most: a point is told as passed only
  // some time after it was nearest, see Tracker.follow.
  const LOOKS_S = 1800;
  const LOOKS_MAX = 1800;
  // From this ground speed on the wind is told as headwind and crosswind by
  // the way the aircraft moves: slower, e.g. at a helicopter's touchdown or
  // a pushback, that isn't the runway's, or the nose's.
  const WIND_TRACK_KT = 20;
  // Where the aircraft touched down is told on a runway whose centre line it
  // was at most RUNWAY_OFF_M off, as add-on scenery may draw one beside the
  // sim's data of it, or as far short of it, along it within
  // RUNWAY_TRACK_DEG: see runwayAt. By the sim's note of the place, where
  // that is within TOUCHED_NEAR_M of the aircraft once read, some 4 s at 140
  // kt; of a landing the first TOUCHDOWNS_LOGGED notes are logged, and the
  // rates of TOUCHES_LOGGED, see noteLanding.
  const RUNWAY_OFF_M = 60;
  const RUNWAY_TRACK_DEG = 30;
  const TOUCHED_NEAR_M = 300;
  const TOUCHDOWNS_LOGGED = 3;
  const TOUCHES_LOGGED = 8;
  // How a landing is judged, see judged: its rate is firm above FIRM_FPM,
  // hard above HARD_FPM and too hard above TOO_HARD_FPM, and very soft up to
  // VERY_SOFT_FPM. The touchdown zone is the first ZONE_SHARE of the runway
  // past its threshold, ZONE_LONG_M at most, and on a short one at least
  // ZONE_SHORT_M, some 3° from 50 ft over the threshold, but no more than half
  // of it. Off the centre is more than CENTRE_SHARE of the runway's width beside
  // its centre line, and than CENTRE_M. A crosswind is told from STRONG_CROSS_KT
  // on, about what light aircraft are shown to take.
  const VERY_SOFT_FPM = 100;
  const FIRM_FPM = 200;
  const HARD_FPM = 300;
  const TOO_HARD_FPM = 500;
  const ZONE_SHARE = 1 / 3;
  const ZONE_LONG_M = 900;
  const ZONE_SHORT_M = 300;
  const CENTRE_SHARE = 1 / 4;
  const CENTRE_M = 5;
  const STRONG_CROSS_KT = 12;
  // A touch is a bounce's where the aircraft was seen in the air for BOUNCE_S
  // before, so at two looks a second apart, and came down at BOUNCE_FPM or
  // more: as it settles on its wheels, the sim notes another within a second,
  // of 1 ft/min as seen. A small one fits between two looks: a touch at
  // BOUNCE_SURE_FPM or more, from the first to the second of BOUNCE_APART_S after
  // the one before, is one too, as one of 176 ft/min was, 65 m after one of 181.
  // One later is a bump of the roll.
  const BOUNCE_S = 0.8;
  const BOUNCE_FPM = 20;
  const BOUNCE_APART_S = [1.5, 4.5];
  const BOUNCE_SURE_FPM = 60;
  // What the page says of a flight: why it took longer or shorter from
  // SPLIT_MIN minutes on, its last LANDINGS_SHOWN landings, and what to
  // type into SkyDemon's cruise profile from these shares of its true
  // airspeed and its burn on. Of profiles whose burns are within
  // PROFILE_TWIN of each other the airspeed tells which was flown, one whose
  // burn is off by more than PROFILE_FIT wasn't: see profileFlown.
  const SPLIT_MIN = 2;
  const LANDINGS_SHOWN = 8;
  const PROFILE_TAS_OFF = 0.03;
  const PROFILE_BURN_OFF = 0.05;
  const PROFILE_TWIN = 0.02;
  const PROFILE_FIT = 0.1;
  // How much of the strings an aircraft made of the sim's sends, in
  // characters: SkyDemonConnect cuts them shorter.
  const MAX_SENT_TEXT = 200;
  // The version of the EFB API this app follows: 1.0.3's App.
  const EFB_API_VERSION = "1.0.3";
