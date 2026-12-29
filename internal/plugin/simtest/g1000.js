/**
 * A G1000 NXi, as far as SkyDemonConnect's route plugin uses it: the
 * MFD's instrument with the plugin installed, its flight plan, its one
 * question dialog and its event bus.
 *
 * It is the copy of MSFS 2020's G1000 NXi, which the plugin calls v1: its
 * binder has no route loader, so the plugin builds the flight plan leg
 * by leg, by the FMS here. Another avionics loads the same script with
 * the binder of its own, as the G3000 and the G3X Touch do, see
 * garmin.js, and world.js picks it by its name.
 */
"use strict";

const { PLAN_FRAMEWORK, altSteps } = require("../jstest/load.js");
const { SEARCH, FAC_TYPE } = require("../jstest/efb-helpers.js");
const { Channel } = require("./timeline.js");

const SCRIPT = "SkyDemonConnect/route-plugin.js";

// The key of the G1000's message dialog in its view service.
const DIALOG = "MessageDialog";

/** The ident of a facility's ICAO string, its last five characters. */
function identOf(icao) {
  return String(icao).slice(7).trim();
}

/**
 * Subscribers of a value that changes, as the avionics framework's
 * events and subjects have them: { on, fire, drop }, on(handler)
 * subscribing until its result's destroy, fire(...args) calling each,
 * and drop() ending every subscription.
 */
function subscribers() {
  let handlers = [];
  return {
    on: (handler) => {
      handlers.push(handler);
      return {
        destroy: () => {
          handlers = handlers.filter((h) => h !== handler);
        },
      };
    },
    fire: (...args) => {
      for (const handler of handlers.slice()) {
        handler(...args);
      }
    },
    drop: () => {
      handlers = [];
    },
  };
}

/**
 * The framework's Wait.awaitSubscribable on timers, a script's: done
 * once predicate holds of subscribable's value, checked at once if
 * initial, failed after timeout ms.
 */
function waitOn(timers) {
  return {
    awaitSubscribable: (subscribable, predicate, initial, timeout) =>
      new Promise((resolve, reject) => {
        if (initial && predicate(subscribable.get())) {
          resolve();
          return;
        }
        let sub = null;
        const timer =
          timeout > 0
            ? timers.setTimeout(() => {
                sub.destroy();
                reject(new Error("Await condition timed out."));
              }, timeout)
            : null;
        sub = subscribable.sub((value) => {
          if (predicate(value)) {
            timers.clearTimeout(timer);
            sub.destroy();
            resolve();
          }
        });
      }),
  };
}

// The kind of a leg that goes to a fix, of a hold there, and of one at an
// airport, as the framework's LegType has them.
const LEG_TO_FIX = 18;
const LEG_HOLD = 14;
const LEG_AT_AIRPORT = 15;
// The legs of a Direct-To: a discontinuity, a leg at the aircraft and one
// to its fix, on a course or without. Their flag is LegDefinitionFlags'.
const LEG_GAP = 99;
// Before the leg that vectors to final fly to.
const LEG_VECTORS = 100;
// Flown on a heading until ATC says otherwise.
const LEG_HEADING = 22;
const LEG_ON_COURSE = 4;
const LEG_DIRECT = 7;
const DIRECT_TO = 1;
// LegDefinitionFlags.MissedApproach and FixTypeFlags.FAF, and the framework's
// ApproachType, VorType and LegTurnDirection of an ILS and of left turns.
const MISSED = 2;
const FINAL_FIX = 8;
const [ILS, LOCALIZER, LEFT] = [4, 6, 1];
// Those by a VOR, and its VorType.
const [BY_VOR, VOR] = [[2, 8], 1];
// AltitudeRestrictionType.At and Between, and metres to a foot.
const AT = 1;
const BETWEEN = 4;
const FT = 0.3048;

// How long after a change the avionics steer by it, one frame, in
// milliseconds.
const FRAME_MS = 33;

/**
 * The G1000's FMS and its primary flight plan: what the plugin loads a
 * route into. Its legs are the origin airport's, the enroute ones and
 * the destination airport's, as the Garmin FMS has them without
 * procedures. plan are the idents of all of them, for the pilot; loads
 * counts the times it was emptied for a route, and inAir those of them
 * off the ground.
 *
 * directTo(ident, course) is the pilot's Direct-To, on course if given:
 * on the route to its point there, whose three legs the flight plan then
 * has after the point's, else to one off it, by a flight plan of its own, or,
 * with alone, as in the G3X Touch, in this one, emptied but for its point.
 * An empty flight plan ends the first alone. steered are the legs the
 * avionics steered to, each as they look at them, a frame after a change,
 * and not while the flight plan isn't calculated. vertical counts the
 * vertical Direct-Tos, which delete altitudes, see directToLeg. failNext(n)
 * has the next n loads into it, one unless given, fail at the route's last
 * point.
 *
 * loadApproach(name, points, by) is the pilot's approach at the destination,
 * by points, each { ident, lat, lon, vor, hold, vectors, limit }, vor for a
 * VOR, hold for one the avionics hold at, vectors for the one that vectors to
 * final fly to, limit what its chart limits the aircraft to there, { altDesc,
 * ft, kt },
 * by the framework's AltitudeRestrictionType, ft one altitude or two, kt
 * at most, the last the runway, e.g. RW36: the airport's leg goes to the
 * end of the enroute ones then, as the Garmin FMS puts it in flight, and
 * avionicsUtils tell name as its approach's. by, if given, is the ILS it is
 * flown by, { ident, mhz, course }, or, with type, the framework's
 * ApproachType, its VOR or none, for its airport's data in the sim, with
 * a point's fix its final approach fix and missed its missed approach, more
 * points, with ft what it climbs to there, and hold { course, min }, of left
 * turns, for airport, one of places.js, where it isn't the destination; its
 * runway is that name ends with, none for a circling one. With visual, a
 * runway, it is the avionics' own visual approach to it. loadProcedure(kind, { name,
 * fix, runway }, points) is the pilot's SID, of the kind "departure", or
 * STAR, "arrival", by such points, its transition by the fix it ends or
 * begins at, "" for none, to its airport's data in the sim, by { heading:
 * true } on a heading for vectors, to no point of its own: the route's
 * point it ends or begins at is its then, as the Garmin FMS moves a
 * doubled one. constrain(ident, ft) is the pilot's own altitude there.
 * remove(ident) deletes a point, activate(ident) flies to it, and
 * passes(ident) has the avionics go on after it, as the aircraft passed
 * it: here they do so only as told, and, as the framework's LNAV does, not
 * from suspend(), the pilot's SUSP, until a leg is activated.
 */
function fmsOf(world, who, alone = false) {
  const S = PLAN_FRAMEWORK.FlightPlanSegmentType;
  const enroute = [];
  // origin and destination are the airports' legs, active the leg active,
  // direct a Direct-To on the route, { to, legs }, off one off it.
  const state = {
    origin: null,
    destination: null,
    loads: 0,
    inAir: 0,
    active: null,
    direct: null,
    off: null,
    calculated: true,
    vertical: 0,
    fails: 0,
    suspended: false,
    // approach is that loaded, { name, legs }, null without.
    approach: null,
    // departure and arrival are the SID and the STAR loaded, { legs, details },
    // null without, details what of the flight plan's procedureDetails they
    // are.
    departure: null,
    arrival: null,
  };
  const timers = world.clock.timers(who + " LNAV");
  const steered = [];
  let looks = null;
  const clear = () => {
    enroute.length = 0;
    state.origin = null;
    state.destination = null;
    state.active = null;
    state.direct = null;
    state.approach = null;
    state.departure = null;
    state.arrival = null;
  };
  const legsOf = (loaded) => (loaded ? loaded.legs : []);
  const airportLeg = (facility) =>
    facility && {
      leg: { type: LEG_AT_AIRPORT, fixIcao: facility.icao },
      flags: 0,
    };
  const route = () =>
    [].concat(
      state.origin || [],
      legsOf(state.departure),
      enroute,
      legsOf(state.arrival),
      state.destination || [],
      legsOf(state.approach),
    );
  const all = () =>
    route().flatMap((def) =>
      state.direct && state.direct.to === def
        ? [def, ...state.direct.legs]
        : [def],
    );
  const idents = () =>
    route()
      .filter(
        (def) => ![LEG_HOLD, LEG_VECTORS, LEG_HEADING].includes(def.leg.type),
      )
      .map((def) => identOf(def.leg.fixIcao));
  const directLegs = (fixIcao, course) =>
    [
      { type: LEG_GAP },
      { type: LEG_AT_AIRPORT, fixIcao: "" },
      course === undefined
        ? { type: LEG_DIRECT, fixIcao, course: 0 }
        : { type: LEG_ON_COURSE, fixIcao, course },
    ].map((leg) => ({ leg, flags: DIRECT_TO }));
  const steers = () => {
    timers.clearTimeout(looks);
    looks = timers.setTimeout(() => {
      const def = state.off ? state.off.to : state.active;
      if (!def || (!state.off && !state.calculated)) {
        return;
      }
      const text =
        (def.flags & DIRECT_TO ? "direct " : "") +
        identOf(def.leg.fixIcao) +
        (def.leg.type === LEG_ON_COURSE ? " on " + def.leg.course : "");
      if (steered[steered.length - 1] !== text) {
        steered.push(text);
        world.note(who + " FMS", "steers to " + text);
      }
    }, FRAME_MS);
  };
  const fpl = {
    get originAirport() {
      return state.origin ? state.origin.leg.fixIcao : undefined;
    },
    // An approach loaded has its airport as the destination, and the one
    // before stays a point.
    get destinationAirport() {
      const { published = {} } = state.approach || {};
      const { fixIcao } = state.destination ? state.destination.leg : {};
      return published.approachFacilityIcao || fixIcao;
    },
    get activeLateralLeg() {
      return Math.max(0, all().indexOf(state.active));
    },
    // Each with the legs of a Direct-To to one of its own.
    segments: () => {
      const { approach, arrival } = state;
      const origin = [].concat(state.origin || [], legsOf(state.departure));
      const end = [].concat(state.destination || []);
      // The destination's leg ends the STAR, else, with an approach, the
      // enroute ones.
      const parts = [
        [S.Departure, origin],
        [S.Enroute, arrival || !approach ? enroute : enroute.concat(end)],
      ].concat(
        arrival ? [[S.Arrival, arrival.legs.concat(end)]] : [],
        approach ? [[S.Approach, approach.legs]] : [],
        arrival || approach ? [] : [[S.Destination, end]],
      );
      return parts
        .map(([segmentType, part], segmentIndex) => ({
          segmentIndex,
          segmentType,
          legs: all().filter((def) =>
            part.includes(
              state.direct && state.direct.legs.includes(def)
                ? state.direct.to
                : def,
            ),
          ),
        }))
        .values();
    },
    segmentsOfType: (type) => {
      if (type === S.Enroute) {
        return [{ segmentIndex: 1, legs: enroute }];
      }
      if (type === S.Destination) {
        if (state.approach) {
          return [{ segmentIndex: 2, legs: [] }];
        }
        return [{ segmentIndex: 2, legs: [].concat(state.destination || []) }];
      }
      return [];
    },
    legs: () => all().values(),
    get procedureDetails() {
      const of = (loaded) => (loaded ? loaded.details : {});
      return Object.assign(
        { departureIndex: -1, arrivalIndex: -1, approachIndex: -1 },
        of(state.departure),
        of(state.arrival),
        state.approach ? state.approach.published : {},
        // The G3X Touch's has its airport alone there.
        alone && { approachIndex: -1 },
      );
    },
    // The G3X Touch's own approach, and the others' visual one.
    getUserData: (key) => {
      const { published, visual } = state.approach || {};
      if (key === "vfr_approach_data" && alone && published) {
        return { approachIndex: published.approachIndex ?? -1 };
      }
      return key === "visual_approach_data" && !alone && visual
        ? { runwayDesignation: visual, isVtf: false }
        : undefined;
    },
    calculate: () => {
      world.note(who + " FMS", "flight plan: " + idents().join(" "));
      state.calculated = true;
      state.active = state.active || route()[1] || null;
      steers();
      return Promise.resolve();
    },
  };
  const fms = {
    facLoader: world.sim.loader(),
    isAdvancedVnav: false,
    flightPlanner: {
      onEvent: () => ({ handle: () => {} }),
      get activePlanIndex() {
        return state.off ? 1 : 0;
      },
      getActiveFlightPlan: () => state.off || fpl,
    },
    hasPrimaryFlightPlan: () => true,
    getPrimaryFlightPlan: () => fpl,
    emptyPrimaryFlightPlan: () => {
      clear();
      state.calculated = false;
      state.loads++;
      if (!world.sim.onGround()) {
        state.inAir++;
      }
      world.note(who + " FMS", "flight plan emptied, for a route to load");
      return Promise.resolve();
    },
    setOrigin: (facility) => {
      state.origin = airportLeg(facility);
    },
    setDestination: (facility) => {
      if (state.fails > 0) {
        state.fails--;
        throw new Error("the " + who + " FMS fails");
      }
      state.destination = airportLeg(facility);
    },
    insertWaypoint: (segment, facility) => {
      const def = {
        leg: { type: LEG_TO_FIX, fixIcao: facility.icao },
        flags: 0,
      };
      enroute.push(def);
      return def;
    },
    addUserFacility: () => {},
    removeUserFacility: () => {},
    setUserConstraintAdvanced: () => {},
    // Here the first leg after the origin's.
    activateNearestLeg: () => {
      state.off = null;
      state.direct = null;
      state.active = route()[1] || null;
      world.note(who + " FMS", "the leg nearest the aircraft is the active");
      steers();
    },
    createDirectToExisting: (segment, leg, course) => {
      const to = [...fpl.segments()][segment].legs[leg];
      const legs = directLegs(to.leg.fixIcao, course);
      state.off = null;
      state.direct = { to, legs };
      state.active = legs[2];
      if (!fms.isAdvancedVnav) {
        state.vertical++;
      }
      steers();
    },
    createDirectToRandom: (icao, course) => {
      const legs = directLegs(icao, course);
      state.off = {
        to: legs[2],
        legs: () => legs.values(),
        activeLateralLeg: 2,
      };
      steers();
    },
  };
  // The leg to p, as the avionics calculated it.
  const calculated = (type, p) => ({
    leg: {
      type,
      fixIcao:
        (/^RW/.test(p.ident) ? "R" : p.vor ? "V" : "W") +
        "ED    " +
        p.ident.padEnd(5),
    },
    flags: 0,
    calculated: { endLat: p.lat, endLon: p.lon },
  });
  // def with limit as its leg's published restrictions, and what the Garmin
  // FMS makes of them: of a SID's altitude, as it departs, nothing, and else At
  // it, of two the lower, but with advanced VNAV all as published.
  const limited = (def, limit, departs) => {
    const { altDesc = 0, ft = [], kt = 0 } = limit || {};
    const [altitude1 = 0, altitude2 = 0] = ft.map((v) => v * FT);
    const speed = { speed: kt, speedDesc: kt ? 3 : 0, speedUnit: 0 };
    const simple =
      departs || altDesc === 0
        ? { altDesc: 0, altitude1: 0, altitude2: 0 }
        : {
            altDesc: AT,
            altitude1: altDesc === BETWEEN ? altitude2 : altitude1,
            altitude2: 0,
          };
    const published = { altDesc, altitude1, altitude2 };
    Object.assign(def.leg, published, {
      speedRestriction: kt,
      speedRestrictionDesc: speed.speedDesc,
      fixTypeFlags: 0,
    });
    def.verticalData = Object.assign(
      {},
      fms.isAdvancedVnav ? published : simple,
      speed,
    );
    return def;
  };
  // Those to points, see loadApproach.
  const legsTo = (points, departs = false) =>
    points.flatMap((p) =>
      [].concat(
        p.vectors ? { leg: { type: LEG_VECTORS, fixIcao: "" }, flags: 0 } : [],
        p.heading ? { leg: { type: LEG_HEADING, fixIcao: "" }, flags: 0 } : [],
        p.ident ? limited(calculated(LEG_TO_FIX, p), p.limit, departs) : [],
        p.hold ? calculated(LEG_HOLD, p) : [],
      ),
    );
  // The approach called name, of legs, flown by, in the sim's data of the
  // destination, with its station and its final approach fix; returns its
  // index there and its airport.
  const publish = (name, points, legs, by) => {
    const { ident = "", mhz, course, missed = [], type = ILS } = by;
    const { facility } = by.airport || {};
    const { facilities } = world.sim;
    const fix = points.find((p) => p.fix);
    const station = "VED    " + ident.padEnd(5);
    const final = legs.find(
      (def) => fix && identOf(def.leg.fixIcao) === fix.ident,
    );
    if (final) {
      final.leg.fixTypeFlags = FINAL_FIX;
      final.leg.originIcao = ident && station;
      const { lat, lon } = fix;
      facilities.push({ icao: final.leg.fixIcao, lat, lon });
    }
    facilities.push({
      icao: station,
      lat: 0,
      lon: 0,
      type: BY_VOR.includes(type) ? VOR : LOCALIZER,
      freqMHz: mhz,
      ils: {
        freqMHz: mhz,
        localizerCourse: course,
        hasGlideslope: true,
        glideslopeAngle: 3,
      },
    });
    const after = legsTo(missed);
    for (const def of after) {
      const { ft, hold } = missed.find(
        (p) => p.ident === identOf(def.leg.fixIcao),
      );
      def.flags = MISSED;
      Object.assign(def.leg, { altDesc: ft ? AT : 0, altitude1: ft * FT });
      if (def.leg.type === LEG_HOLD) {
        Object.assign(def.leg, {
          course: hold.course,
          turnDirection: LEFT,
          distance: hold.min,
          distanceMinutes: true,
        });
      }
    }
    const at = facilities.findIndex(
      (f) =>
        f.icao === (facility ? facility.icao : state.destination.leg.fixIcao),
    );
    const [, number = 0, side = ""] = /(\d\d)([LRC]?)$/.exec(name) || [];
    const legOf = (def) => def.leg;
    if (!facilities[at].approaches) {
      facilities[at] = Object.assign({}, facilities[at], { approaches: [] });
    }
    // More at an airport looked up already are in the same data.
    const { icao, approaches } = facilities[at];
    const count = approaches.push({
      name,
      approachType: type,
      runwayNumber: Number(number),
      runwayDesignator: ["", "L", "R", "C"].indexOf(side),
      finalLegs: legs.map(legOf),
      missedLegs: after.map(legOf),
    });
    legs.push(...after);
    return { approachFacilityIcao: icao, approachIndex: count - 1 };
  };
  return {
    fms,
    clear,
    // The framework's FmsUtils, as far as they tell an approach's name.
    avionicsUtils: {
      getApproachFromPlan: (plan, airport) =>
        airport.icao === plan.destinationAirport ? state.approach : undefined,
      getApproachNameAsString: (approach) => approach.name,
    },
    loadProcedure: (kind, { name, fix, runway }, points) => {
      const airport = kind === "arrival" ? "destination" : "origin";
      const { facilities } = world.sim;
      const at = facilities.findIndex(
        (f) => f.icao === state[airport].leg.fixIcao,
      );
      const { icao } = facilities[at];
      facilities[at] = Object.assign({}, facilities[at], {
        [kind + "s"]: [
          {
            name,
            commonLegs: [],
            enRouteTransitions: fix ? [{ name: fix, legs: [] }] : [],
            runwayTransitions: [],
          },
        ],
      });
      const legs = legsTo(points, kind === "departure").map((def) => {
        const own = enroute.findIndex(
          (e) => identOf(e.leg.fixIcao) === identOf(def.leg.fixIcao),
        );
        return own >= 0 ? enroute.splice(own, 1)[0] : def;
      });
      state[kind] = {
        legs,
        details: {
          [kind + "FacilityIcao"]: icao,
          [kind + "Index"]: 0,
          [kind + "TransitionIndex"]: fix ? 0 : -1,
          [kind === "arrival" ? "arrivalRunway" : "originRunway"]: runway && {
            designation: runway,
          },
        },
      };
      if (kind === "departure" && world.sim.onGround()) {
        state.active = route()[1];
      }
      world.note(who + " FMS", kind + " loaded: " + idents().join(" "));
      steers();
    },
    loadApproach: (name, points, by) => {
      const legs = legsTo(points);
      const { visual = "" } = by || {};
      const published = visual
        ? { approachFacilityIcao: state.destination.leg.fixIcao }
        : by
          ? publish(name, points, legs, by)
          : {};
      state.approach = { name, legs, published, visual };
      world.note(who + " FMS", "approach loaded: " + idents().join(" "));
    },
    constrain: (ident, ft) => {
      const def = route().find((d) => identOf(d.leg.fixIcao) === ident);
      Object.assign(def.verticalData, {
        altDesc: AT,
        altitude1: ft * FT,
        altitude2: 0,
        displayAltitude1AsFlightLevel: false,
      });
    },
    remove: (ident) => {
      const at = enroute.findIndex((def) => identOf(def.leg.fixIcao) === ident);
      const [gone] = enroute.splice(at, 1);
      if (state.active === gone) {
        state.active = enroute[at] || state.destination;
      }
      world.note(who + " FMS", "flight plan: " + idents().join(" "));
      steers();
    },
    activate: (ident) => {
      state.suspended = false;
      state.active = route().find((def) => identOf(def.leg.fixIcao) === ident);
      steers();
    },
    suspend: () => {
      state.suspended = true;
      world.note(who + " FMS", "SUSP");
    },
    passes: (ident) => {
      if (state.suspended) {
        return;
      }
      const legs = route();
      const at = legs.findIndex((def) => identOf(def.leg.fixIcao) === ident);
      state.active = legs[at + 1];
      steers();
    },
    idents,
    steered,
    failNext: (times = 1) => {
      state.fails = times;
    },
    cancelDirectTo: () => {
      state.off = null;
    },
    directTo: (ident, course) => {
      for (const { segmentIndex, legs } of fpl.segments()) {
        const at = legs.findIndex((def) => identOf(def.leg.fixIcao) === ident);
        if (at >= 0) {
          fms.createDirectToExisting(segmentIndex, at, course);
          return;
        }
      }
      // One of the sim's, e.g. an airport, else a VOR.
      const known = world.sim.facilities.find((f) => identOf(f.icao) === ident);
      const icao = known ? known.icao : "VED    " + ident.padEnd(5);
      if (!alone) {
        fms.createDirectToRandom(icao, course);
        return;
      }
      clear();
      if (icao.charAt(0) === "A") {
        fms.setOrigin({ icao });
      } else {
        fms.insertWaypoint(1, { icao });
      }
      fms.createDirectToExisting(state.origin ? 0 : 1, 0, course);
    },
    get vertical() {
      return state.vertical;
    },
    get loads() {
      return state.loads;
    },
    get inAir() {
      return state.inAir;
    },
  };
}

/**
 * The G1000's view service with its one message dialog, in which the
 * plugin asks whether to load a route: { views, question, answer },
 * question() the text of the question open, "" without, and
 * answer(choice) the pilot's: "LOAD", "KEEP", or "CLR", which closes
 * the dialog without an answer. It is one dialog for every question: as
 * it is opened, or gets a question, it drops the handlers of the
 * question before.
 */
function dialogOf(world, who) {
  const accepted = subscribers();
  const closed = subscribers();
  let open = false;
  const asked = (input) => String(input.inputString).replace(/<br>/g, " ");
  const dialog = {
    input: null,
    inputData: { get: () => dialog.input },
    setInput: (input) => {
      dialog.input = input;
      accepted.drop();
      closed.drop();
      world.note(
        who + " dialog",
        asked(input) +
          " [" +
          input.confirmButtonText +
          "] [" +
          input.rejectButtonText +
          "]",
      );
      return dialog;
    },
    onAccept: { on: accepted.on },
    onClose: { on: closed.on },
  };
  const views = {
    activeViewKey: { get: () => (open ? DIALOG : "") },
    activeView: { get: () => (open ? dialog : null) },
    open: () => {
      open = true;
      accepted.drop();
      closed.drop();
      return dialog;
    },
    closeActiveView: () => {
      if (open) {
        open = false;
        closed.fire();
      }
    },
  };
  return {
    views,
    question: () => (open && dialog.input ? asked(dialog.input) : ""),
    answer: (choice) => {
      if (!open) {
        throw new Error("the " + who + " asks no question to answer");
      }
      open = false;
      if (choice !== "CLR") {
        accepted.fire(dialog, choice === "LOAD");
      }
      closed.fire();
    },
  };
}

/**
 * The avionics' event bus, as far as the plugin uses it: it sets the
 * MFD's fuel totalizer by it, see totalizer, the fuel remaining it was
 * last set to, in gallons, null before. What is published cached goes
 * to each handler that subscribes later too.
 */
function busOf(world, who) {
  const topics = new Map();
  const cached = new Map();
  const of = (topic) => {
    if (!topics.has(topic)) {
      topics.set(topic, subscribers());
    }
    return topics.get(topic);
  };
  const state = { totalizer: null };
  const on = (topic, handler) => {
    const sub = of(topic).on(handler);
    if (cached.has(topic)) {
      handler(cached.get(topic));
    }
    return sub;
  };
  const bus = {
    on,
    getSubscriber: () => ({
      on: (topic) => ({ handle: (handler) => on(topic, handler) }),
    }),
    pub: (topic, data, sync, keep) => {
      if (keep) {
        cached.set(topic, data);
      }
      const set =
        topic === "fuel_totalizer_set_remaining"
          ? data
          : topic === "fuel_adjustment" && data && data.direction === "set"
            ? data.amount
            : null;
      if (set !== null) {
        state.totalizer = set;
        world.note(who, "fuel totalizer set to " + set.toFixed(1) + " gal");
      }
      of(topic).fire(data);
    },
  };
  return { bus, state };
}

/**
 * The element the plugin makes on the MFD's page for its messages, which
 * it shows and hides by its style: a text it gets is a message of mfd,
 * the channel of the MFD's messages, once the pilot can see it, at once
 * while the element shows, else as it shows next. One the pilot never
 * saw, as another text came or the element was hidden again before, is
 * none: world's timeline tells it so.
 */
function messageElement(world, mfd) {
  // text: the element's; display: its style's, "none" while it is hidden.
  // seen: the pilot saw the text; missed: the timeline told that the
  // pilot didn't.
  const state = { text: "", display: "", seen: true, missed: false };
  const show = () => {
    if (state.text && !state.seen && state.display !== "none") {
      state.seen = true;
      mfd.add(state.text);
    }
  };
  const miss = () => {
    if (state.text && !state.seen && !state.missed) {
      state.missed = true;
      world.note(mfd.who, "hidden, the pilot didn't see: " + state.text);
    }
  };
  const style = {};
  Object.defineProperty(style, "display", {
    enumerable: true,
    get: () => state.display,
    set: (value) => {
      state.display = value;
      show();
      if (value === "none") {
        miss();
      }
    },
  });
  const element = { style, appendChild: () => {} };
  Object.defineProperty(element, "textContent", {
    get: () => state.text,
    set: (value) => {
      miss();
      Object.assign(state, { text: value, seen: false, missed: false });
      show();
    },
  });
  return element;
}

/**
 * Installs the route plugin into an instrument of who, on timers, whose
 * framework has parts besides those every avionics' has here, with the
 * instrument's own globals, and binder, as the instrument loads its
 * plugins: { plugin, mfd }, the plugin itself, for adapter.js alone, and
 * the messages the instrument's display showed, those the pilot could
 * see, see messageElement.
 */
function installed(world, who, timers, binder, parts, globals) {
  const mfd = new Channel(
    world.timeline,
    who + " MFD",
    true,
    "SkyDemonConnect: ",
  );
  const element = messageElement(world, mfd);
  let Plugin = null;
  class AvionicsPlugin {
    constructor(given) {
      this.binder = given;
    }
  }
  world.load(
    SCRIPT,
    who,
    timers,
    Object.assign(
      {
        document: {
          getElementById: () => (element.id ? element : null),
          createElement: () => element,
          body: { appendChild: () => {} },
        },
        msfssdk: Object.assign(
          {},
          PLAN_FRAMEWORK,
          {
            registerPlugin: (plugin) => {
              Plugin = plugin;
            },
            AvionicsPlugin,
            GameStateProvider: { get: () => world.sim.gameState() },
            Wait: waitOn(timers),
            FacilitySearchType: SEARCH,
            FacilityType: Object.assign({ USR: "U" }, FAC_TYPE),
          },
          parts,
        ),
      },
      globals,
    ),
  );
  if (!Plugin) {
    throw new Error("the route plugin didn't register itself");
  }
  const plugin = new Plugin(binder);
  plugin.onInstalled();
  return { plugin, mfd };
}

/**
 * Starts a G1000 in world's aircraft, with the route plugin installed:
 * what the pilot sees and does there. mfd are the messages the MFD
 * showed, see installed, flightPlan() the idents its flight plan holds,
 * setOrigin(airport) and setDestination(airport), of places.js, the pilot's,
 * loads how often a route was loaded into it, inAir of them off the
 * ground, deletePlan() has the pilot delete the flight plan,
 * addWaypoint() change it, directTo(ident, course), loadApproach(name,
 * points), loadProcedure(kind, of, points), constrain(ident, ft),
 * remove(ident), activate(ident), suspend(), passes(ident), steered,
 * failNext() and verticalDirectTos are fmsOf's, question() and
 * answer(choice) its dialog's, see dialogOf, and totalizer() its fuel totalizer's fuel, see
 * busOf. plugin is the plugin itself, for adapter.js alone.
 */
function g1000(world) {
  const who = "G1000";
  const plan = fmsOf(world, who);
  const dialog = dialogOf(world, who);
  const bus = busOf(world, who);
  // Its autopilot takes the altitude preselector's key event as a step
  // towards the altitude, not as the altitude.
  altSteps(world.sim.vars, false);
  const { plugin, mfd } = installed(
    world,
    who,
    world.clock.timers(who),
    {
      fms: plan.fms,
      viewService: dialog.views,
      bus: bus.bus,
    },
    {},
    { garminsdk: { FmsUtils: plan.avionicsUtils } },
  );

  return {
    name: who,
    plugin,
    log: world.logs.get(who),
    mfd,
    flightPlan: () => plan.idents(),
    setOrigin: ({ facility }) => plan.fms.setOrigin(facility),
    setDestination: ({ facility }) => plan.fms.setDestination(facility),
    directTo: plan.directTo,
    loadApproach: plan.loadApproach,
    loadProcedure: plan.loadProcedure,
    constrain: plan.constrain,
    remove: plan.remove,
    activate: plan.activate,
    suspend: plan.suspend,
    passes: plan.passes,
    failNext: plan.failNext,
    steered: plan.steered,
    get verticalDirectTos() {
      return plan.vertical;
    },
    get loads() {
      return plan.loads;
    },
    get inAir() {
      return plan.inAir;
    },
    deletePlan: plan.clear,
    addWaypoint: (icao = "WED    PILOT") => {
      plan.fms.insertWaypoint(1, { icao });
    },
    question: dialog.question,
    answer: dialog.answer,
    totalizer: () => bus.state.totalizer,
  };
}

module.exports = {
  g1000,
  fmsOf,
  busOf,
  subscribers,
  installed,
  messageElement,
};
