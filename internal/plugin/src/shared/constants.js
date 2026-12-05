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
  // After this many navaid or waypoint lookups of a route without an
  // answer, its later points aren't looked for.
  const MAX_TIMEOUTS = 2;
  // On the ground this close to its start, a route is loaded, or sent,
  // without asking.
  const NEAR_START_M = 5 * METERS_PER_NM;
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
  // The autopilot's altitude preselector is set to whole AP_STEP_FT, see
  // AutopilotAltitude, and read back AP_VERIFY_MS later: taken if within
  // half a step, as an autopilot of its own steps may round it. The set
  // fails after AP_SET_MS, should the sim not answer it.
  const AP_STEP_FT = 100;
  const AP_VERIFY_MS = 2000;
  const AP_SET_MS = 10000;
  // The preselector of index 1, which the key event sets without one.
  const AP_ALTITUDE = "AUTOPILOT ALTITUDE LOCK VAR:1";
  // The avionics have power, and with them the autopilot, from this
  // voltage of their bus on, as a 12 V system's battery has it.
  const AP_POWER_V = 10;
  // ---- end shared: constants ----
