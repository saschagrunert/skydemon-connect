/**
 * The sim's EFB, as far as SkyDemonConnect's app uses it: the tablet that
 * installs the app, shows its notifications and hands its routes to the
 * avionics of an aircraft without a route plugin.
 *
 * What the app's page would show is taken from the values its view
 * subscribes to, as they change: the status line, the cockpit set-up's
 * lines and the block times. The page itself is rendered only once a
 * scenario opens the app, see efb.
 */
"use strict";

const { PLAN_FRAMEWORK } = require("../jstest/load.js");
const {
  FSComponent,
  LiveSubject,
  SEARCH,
  FAC_TYPE,
} = require("../jstest/efb-helpers.js");
const { Channel } = require("./timeline.js");
const scripts = require("./adapter.js");

const SCRIPT = "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js";

/**
 * What the avionics got of route, as the EFB's Send to Avionics hands it
 * over: the idents of its departure, its points and its destination, a
 * point without a facility by the name sent for it.
 */
function sentIdents(route) {
  const id = (icao) => (icao && icao.id) || "";
  return []
    .concat(
      route.departureAirport ? [id(route.departureAirport)] : [],
      route.enroute.map((leg) => (leg.hasLatLon ? leg.name : id(leg.fixIcao))),
      route.destinationAirport ? [id(route.destinationAirport)] : [],
    )
    .join(" ");
}

/**
 * The SDK's buildComponent: an element, or a component, a class, which it
 * renders into one, with view, the component.
 */
function component(tag, props, ...children) {
  if (typeof tag !== "function") {
    return FSComponent.buildComponent(tag, props, ...children);
  }
  const view = new tag(props);
  const el = view.render();
  view.onAfterRender(el);
  return Object.assign(el, { view });
}

/**
 * Starts the EFB in world's aircraft and installs the app, as the EFB
 * does: what the pilot sees and does there. status, setup, setupState
 * and flight are what the page says, in turn: its status line, the
 * cockpit set-up's summary, what a set-up does meanwhile, and the name
 * of a flight without a route. setupLines() are the set-up's lines now,
 * times() the block times now, flown() the flight summed up after its
 * landing, null before, fields() what is needed to take off and to land,
 * null for not known, approach() the approach the page shows, null for none,
 * passed() when the aircraft passed each
 * point of the route its pilot log follows, canSend() whether the page
 * has Send to avionics, and tapSend(), tapLoad() and tapSetUp() a tap on
 * it, on Load in the G1000 and on Set up the cockpit now. notifications are
 * those the EFB showed, withdrawn those of them the app took back
 * since, e.g. one that offered a route, each by its text, and sent what
 * the avionics got of each route handed to them, see sentIdents, inAir
 * counting those handed over off the ground; refuse(on) has the avionics
 * refuse them, or take them again. open() opens the app, whose
 * page it renders, see efbView, and window(state) that page as a window
 * of the PC's browser draws it, see windowView. app is the app installed,
 * for adapter.js alone, which reads the page of it.
 */
function efb(world) {
  const who = "EFB";
  const timers = world.clock.timers(who);
  const loader = world.sim.loader();
  const sent = [];
  const state = { inAir: 0, refuses: false };

  let App = null;
  world.load(SCRIPT, who, timers, {
    EFB_API: {
      use: (app) => {
        App = app;
      },
    },
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      FSComponent: {
        createRef: FSComponent.createRef,
        buildComponent: component,
      },
      Subject: LiveSubject,
      FacilityLoader: class {
        constructor() {
          return loader;
        }
      },
      FacilityRepository: { getRepository: () => ({}) },
      GameStateProvider: { get: () => world.sim.gameState() },
      FacilitySearchType: SEARCH,
      FacilityType: FAC_TYPE,
      FlightPlanRouteUtils: {
        emptyRoute: PLAN_FRAMEWORK.FlightPlanRouteUtils.emptyRoute,
        emptyEnrouteLeg: () => ({ fixIcao: null, hasLatLon: false }),
      },
      FlightPlanRouteManager: {
        getManager: () =>
          Promise.resolve({
            sendRouteToAvionics: (route) => {
              if (state.refuses) {
                return Promise.reject(new Error("refused"));
              }
              const idents = sentIdents(route);
              sent.push(idents);
              if (!world.sim.onGround()) {
                state.inAir++;
              }
              world.note("avionics", "got a route of the EFB's: " + idents);
              return Promise.resolve();
            },
          }),
      },
    },
  });
  if (!App) {
    throw new Error("the EFB app didn't register itself");
  }

  const notifications = new Channel(world.timeline, "EFB notification", true);
  const withdrawn = new Channel(world.timeline, "EFB took back", true);
  const app = new App();
  Promise.resolve(
    app._install({
      bus: {},
      notificationManager: {
        addNotification: (n) => notifications.add(n.description),
        deletePermanentNotification: (n) => withdrawn.add(n.description),
      },
    }),
  ).catch((e) => world.fault(who, "the app's install failed: " + e));
  const page = scripts.efbPage(app);

  // The page's texts, each as it changes, as the view shows them.
  const shown = (name, subject) => {
    const channel = new Channel(world.timeline, "EFB " + name, true);
    let last = "";
    subject.sub((text) => {
      if (text !== last) {
        last = text;
        if (text !== "") {
          channel.add(text);
        }
      }
    }, true);
    return channel;
  };

  return {
    name: who,
    app,
    log: world.logs.get(who),
    status: shown("status", page.status),
    setup: shown("set-up", page.setup),
    setupState: shown("set-up state", page.setupState),
    flight: shown("flight", page.flight),
    setupLines: () => page.setupLines.get().slice(),
    times: () => Object.assign({}, page.times.get()),
    flown: () => page.flown.get(),
    fields: () => page.fields.get(),
    approach: () => page.approach.get(),
    passed: () => Array.from(page.live.get().passed),
    canSend: () => !!page.canSend.get(),
    tapSend: () => {
      if (!page.canSend.get()) {
        throw new Error("the EFB app's page has no Send to avionics to tap");
      }
      page.tapSend();
    },
    tapLoad: () => {
      if (!page.canLoad.get()) {
        throw new Error("the EFB app's page has no Load in the G1000 to tap");
      }
      page.tapSend();
    },
    tapSetUp: () => {
      if (!page.canSetUp.get()) {
        throw new Error(
          "the EFB app's page has no Set up the cockpit now to tap",
        );
      }
      page.tapSetUp();
    },
    open: () => scripts.efbView(app),
    window: (state) => scripts.windowView(App, state),
    notifications,
    withdrawn,
    sent,
    refuse: (on) => {
      state.refuses = on;
    },
    get inAir() {
      return state.inAir;
    },
  };
}

module.exports = { efb };
