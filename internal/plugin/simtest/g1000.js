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

// The kind of a leg that goes to a fix, and of one at an airport, as
// the framework's LegType has them.
const LEG_TO_FIX = 18;
const LEG_AT_AIRPORT = 15;

/**
 * The G1000's FMS and its primary flight plan: what the plugin loads a
 * route into. Its legs are the origin airport's, the enroute ones and
 * the destination airport's, as the Garmin FMS has them without
 * procedures. plan are the idents of all of them, for the pilot; loads
 * counts the times it was emptied for a route, and inAir those of them
 * off the ground.
 */
function fmsOf(world, who) {
  const S = PLAN_FRAMEWORK.FlightPlanSegmentType;
  const enroute = [];
  const state = { origin: null, destination: null, loads: 0, inAir: 0 };
  const clear = () => {
    enroute.length = 0;
    state.origin = null;
    state.destination = null;
  };
  const airport = (facility) =>
    facility
      ? [{ leg: { type: LEG_AT_AIRPORT, fixIcao: facility.icao }, flags: 0 }]
      : [];
  const all = () =>
    [].concat(airport(state.origin), enroute, airport(state.destination));
  const idents = () => all().map((def) => identOf(def.leg.fixIcao));
  const fpl = {
    get originAirport() {
      return state.origin ? state.origin.icao : undefined;
    },
    get destinationAirport() {
      return state.destination ? state.destination.icao : undefined;
    },
    segmentsOfType: (type) => {
      if (type === S.Enroute) {
        return [{ segmentIndex: 1, legs: enroute }];
      }
      if (type === S.Destination) {
        return [{ segmentIndex: 2, legs: airport(state.destination) }];
      }
      return [];
    },
    legs: () => all().values(),
    calculate: () => {
      world.note(who + " FMS", "flight plan: " + idents().join(" "));
      return Promise.resolve();
    },
  };
  const fms = {
    facLoader: world.sim.loader(),
    hasPrimaryFlightPlan: () => true,
    getPrimaryFlightPlan: () => fpl,
    emptyPrimaryFlightPlan: () => {
      clear();
      state.loads++;
      if (!world.sim.onGround()) {
        state.inAir++;
      }
      world.note(who + " FMS", "flight plan emptied, for a route to load");
      return Promise.resolve();
    },
    setOrigin: (facility) => {
      state.origin = facility;
    },
    setDestination: (facility) => {
      state.destination = facility;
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
    activateNearestLeg: () => {
      world.note(who + " FMS", "the leg nearest the aircraft is the active");
    },
  };
  return {
    fms,
    clear,
    idents,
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
 * loads how often a route was loaded into it, inAir of them off the
 * ground, deletePlan() has the pilot delete the flight plan,
 * addWaypoint() change it, question() and answer(choice) its dialog's,
 * see dialogOf, and totalizer() its fuel totalizer's fuel, see busOf.
 * plugin is the plugin itself, for adapter.js alone.
 */
function g1000(world) {
  const who = "G1000";
  const plan = fmsOf(world, who);
  const dialog = dialogOf(world, who);
  const bus = busOf(world, who);
  // Its autopilot takes the altitude preselector's key event as a step
  // towards the altitude, not as the altitude.
  altSteps(world.sim.vars, false);
  const { plugin, mfd } = installed(world, who, world.clock.timers(who), {
    fms: plan.fms,
    viewService: dialog.views,
    bus: bus.bus,
  });

  return {
    name: who,
    plugin,
    log: world.logs.get(who),
    mfd,
    flightPlan: () => plan.idents(),
    get loads() {
      return plan.loads;
    },
    get inAir() {
      return plan.inAir;
    },
    deletePlan: plan.clear,
    addWaypoint: () => {
      plan.fms.insertWaypoint(1, { icao: "WED    PILOT" });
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
