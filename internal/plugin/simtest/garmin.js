/**
 * A G3000 and a G3X Touch, as far as SkyDemonConnect's route plugin uses
 * them: the instrument that loads the routes, a G3000's left GTC or a
 * G3X Touch's first display, with the plugin installed, its flight plan,
 * which their route loader fills, its question dialog and its event bus.
 *
 * Unlike the G1000, see g1000.js, they do something of their own as their
 * power goes off and on, as their source has it, see powerOf: they empty
 * the flight plan a moment after it went off, load none as it comes back,
 * and close the dialog, the G3000 as its GTC starts again, the G3X Touch
 * as its display goes off and as its startup page is left. A flight plan
 * loaded while they are off, e.g. cold and dark, stays. As it comes back,
 * they put the autopilot's altitude to 0, not initialised, until it is
 * set or dialled.
 */
"use strict";

const { altSteps } = require("../jstest/load.js");
const { fmsOf, busOf, installed } = require("./g1000.js");

// How often the avionics look at their power, in milliseconds, how long
// after it went off they empty the flight plan, how long after it came
// back a GTC starts, and the G3X Touch's startup page is left.
const POWER_MS = 100;
const EMPTY_MS = 50;
const GTC_STARTS_MS = 300;
const STARTUP_MS = 20000;

// How long the route loader takes for each point, in milliseconds.
const POINT_MS = 300;

/** The ICAO string of a value a route has, an airport's or a fix's. */
function icaoOf(value) {
  return value.v1 || "AED    " + value.id.padEnd(5);
}

/**
 * The avionics' route loader of plan, see fmsOf, in world's aircraft,
 * whose FMS fms(given) takes of what it is made with: it empties the
 * flight plan, ends a Direct-To off the route too, fills the flight plan
 * point by point, on timers, and off the ground activates the nearest
 * leg. A cancelled load ends as refused. ownFirst says that it makes a
 * Direct-To to the first point, as the G3X Touch does as it is the only
 * one of the flight plan.
 */
function loaderOf(world, plan, timers, fms, ownFirst = false) {
  return class {
    constructor(given) {
      this.fms = fms(given);
      this.cancelled = false;
    }

    async loadRoute(r) {
      await this.fms.emptyPrimaryFlightPlan();
      plan.cancelDirectTo();
      const airport = (value) => ({ icao: icaoOf(value) });
      const steps = [
        () => {
          if (r.departureAirport) {
            plan.fms.setOrigin(airport(r.departureAirport));
            if (ownFirst) {
              plan.fms.createDirectToExisting(0, 0);
            }
          }
        },
      ].concat(
        r.enroute.map(
          (leg) => () => plan.fms.insertWaypoint(1, airport(leg.fixIcao)),
        ),
        () =>
          r.destinationAirport &&
          plan.fms.setDestination(airport(r.destinationAirport)),
      );
      for (const step of steps) {
        await new Promise((resolve) => timers.setTimeout(resolve, POINT_MS));
        if (this.cancelled) {
          return false;
        }
        step();
      }
      await plan.fms.getPrimaryFlightPlan().calculate(0);
      if (!world.sim.onGround()) {
        plan.fms.activateNearestLeg();
      }
      return true;
    }

    cancelLoad() {
      this.cancelled = true;
      return Promise.resolve();
    }
  };
}

/**
 * The message dialog of a GTC or a G3X Touch: { open, entry, close,
 * question, answer }. open() opens it, and throws while it is open;
 * entry is its view entry, whose ref takes a request, which ends the one
 * before as cancelled; close() closes it, which ends the request so too,
 * and returns whether it was open; question() and answer(choice) are the
 * pilot's, see g1000.js, "CLR" closing it.
 */
function dialogOf(world, who) {
  const state = { open: false, text: "", resolve: null };
  const end = (result) => {
    const resolve = state.resolve;
    state.resolve = null;
    if (resolve) {
      resolve(result);
    }
  };
  const close = (result) => {
    if (!state.open) {
      return false;
    }
    state.open = false;
    end(result);
    return true;
  };
  const cancelled = { wasCancelled: true };
  const entry = {
    ref: {
      request: (input) => {
        end(cancelled);
        state.text = input.message.replace(/\n/g, " ");
        world.note(
          who + " dialog",
          state.text +
            " [" +
            input.acceptButtonLabel +
            "] [" +
            input.rejectButtonLabel +
            "]",
        );
        return new Promise((resolve) => {
          state.resolve = resolve;
        });
      },
    },
  };
  return {
    entry,
    open: () => {
      if (state.open) {
        throw new Error("the view is already open");
      }
      state.open = true;
      return entry;
    },
    isOpen: () => state.open,
    close: () => close(cancelled),
    question: () => (state.open ? state.text : ""),
    answer: (choice) => {
      if (!state.open) {
        throw new Error("the " + who + " asks no question to answer");
      }
      close(
        choice === "CLR"
          ? cancelled
          : { wasCancelled: false, payload: choice === "LOAD" },
      );
    },
  };
}

/**
 * Follows the avionics' power, that of world's aircraft, on timers: it
 * calls went(on, before) and tells bus of each change, cached, and
 * empties plan EMPTY_MS after it went off, unless it is back by then, as
 * the avionics do: a route may go there once more then, see
 * Monitor.emptied. As it comes back, it puts the altitude to 0. Returns
 * dial(feet), by which the pilot dials the altitude.
 */
function powerOf(world, who, timers, bus, plan, went) {
  // They take the altitude preselector's key event as a step towards the
  // altitude, not as the altitude, and tell bus whether it is initialised.
  const tells = (is) => bus.pub("alt_select_is_initialized", is, true, true);
  const altitude = altSteps(world.sim.vars, false, false, tells);
  tells(false);
  let was = undefined;
  const look = () => {
    const on = world.cockpit.read("ELECTRICAL AVIONICS BUS VOLTAGE") > 0;
    if (on !== was) {
      const before = was;
      was = on;
      went(on, before);
      if (on && before === false) {
        altitude(0, false);
      }
      bus.pub(
        "avionics_global_power",
        { previous: before, current: on },
        false,
        true,
      );
      if (before && !on) {
        timers.setTimeout(() => {
          if (!was && plan.idents().length > 0) {
            plan.clear();
            world.note(who + " FMS", "flight plan emptied, the power off");
            world.monitor.emptied();
          }
        }, EMPTY_MS);
      }
    }
  };
  look();
  timers.setInterval(look, POWER_MS);
  return (feet) => altitude(feet, true);
}

/**
 * The avionics of who, as g1000 gives them, with the plugin installed on
 * timers with binder, and globals, those of their framework's own part,
 * with its route loader. addWaypoint() has the pilot change the flight
 * plan, and dial(feet) dial the autopilot's altitude.
 */
function avionics(
  world,
  who,
  timers,
  { plan, dialog, bus, dial, binder, globals },
) {
  // A user waypoint's value holds its string, for icaoOf.
  const parts = {
    UserFacilityUtils: {
      createFromLatLon: (icao, lat, lon) => ({
        icao,
        icaoStruct: { v1: icao },
        lat,
        lon,
      }),
    },
  };
  const { plugin, mfd } = installed(world, who, timers, binder, parts, globals);
  return {
    name: who,
    plugin,
    log: world.logs.get(who),
    mfd,
    flightPlan: () => plan.idents(),
    directTo: plan.directTo,
    loadApproach: plan.loadApproach,
    // The G3X Touch loads approaches only.
    loadProcedure: who === "G3000" ? plan.loadProcedure : undefined,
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
    dial,
    addWaypoint: (icao = "WED    PILOT") => {
      plan.fms.insertWaypoint(1, { icao });
    },
    question: dialog.question,
    answer: dialog.answer,
    totalizer: () => bus.state.totalizer,
  };
}

/**
 * Starts a G3000 in world's aircraft, see avionics: with the session's
 * noDialog one whose dialog the plugin doesn't know, so that it can't ask,
 * as the G3X Touch below.
 */
function g3000(world) {
  const who = "G3000";
  const timers = world.clock.timers(who);
  const plan = fmsOf(world, who);
  plan.fms.isAdvancedVnav = true;
  const dialog = dialogOf(world, who);
  const bus = busOf(world, who);
  const dial = powerOf(world, who, timers, bus.bus, plan, (on, before) => {
    if (on && before === false) {
      timers.setTimeout(dialog.close, GTC_STARTS_MS);
    }
  });
  return avionics(world, who, timers, {
    plan,
    dialog,
    bus,
    dial,
    binder: {
      fms: plan.fms,
      bus: bus.bus,
      gtcService: {
        hasMfdMode: true,
        displayPaneControlIndex: 1,
        activeControlMode: { get: () => "MFD" },
        selectedDisplayPane: { get: () => 1 },
        desiredDisplayPane: { get: () => 1 },
        openPopup: world.options.noDialog ? undefined : dialog.open,
        activeView: { get: () => (dialog.isOpen() ? dialog.entry : null) },
        goBack: dialog.close,
      },
    },
    globals: {
      garminsdk: {
        FmsUtils: plan.avionicsUtils,
        GarminPrimaryFlightPlanRouteLoader: loaderOf(
          world,
          plan,
          timers,
          (f) => f,
        ),
      },
    },
  });
}

/** Starts a G3X Touch in world's aircraft, see avionics. */
function g3x(world) {
  const who = "G3X Touch";
  const timers = world.clock.timers(who);
  const plan = fmsOf(world, who, true);
  plan.fms.isPrimary = true;
  const dialog = dialogOf(world, who);
  const bus = busOf(world, who);
  // Its startup page, which it goes to as its display goes off, and
  // which the pilot leaves.
  let starting = false;
  let leaves = null;
  const dial = powerOf(world, who, timers, bus.bus, plan, (on) => {
    timers.clearTimeout(leaves);
    if (!on) {
      if (!starting) {
        starting = true;
        dialog.close();
      }
      return;
    }
    leaves = timers.setTimeout(() => {
      starting = false;
      dialog.close();
    }, STARTUP_MS);
  });
  const fms = { internalFms: plan.fms };
  return avionics(world, who, timers, {
    plan,
    dialog,
    bus,
    dial,
    binder: {
      fms,
      bus: bus.bus,
      config: { fms: { externalFplSourceCount: 0 } },
      uiService: {
        isInStartupPhase: { get: () => starting },
        openMfdPopup: world.options.noDialog ? undefined : dialog.open,
        closeMfdPopup: (is) =>
          dialog.isOpen() && is({ ref: dialog.entry.ref }) && dialog.close(),
      },
    },
    globals: {
      garminsdk: { FmsUtils: plan.avionicsUtils },
      g3xtouch: {
        G3XInternalPrimaryFlightPlanRouteLoader: loaderOf(
          world,
          plan,
          timers,
          (f) => f.internalFms,
          true,
        ),
      },
    },
  });
}

module.exports = { g3000, g3x };
