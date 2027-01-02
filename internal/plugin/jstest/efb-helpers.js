// What the unit tests of the EFB app, efb-*.test.js and a few others,
// share: its scope with stand-ins for the sim's globals, aircraft and
// routes, and Senders in them: see load.js.
"use strict";

const assert = require("node:assert/strict");
const { URL } = require("node:url");
const { load, simVar, quietConsole, settle } = require("./load.js");

/**
 * A Subject of the avionics framework, enough for the app: get, set and
 * sub.
 */
const Subject = {
  create: (v) => ({
    get: () => v,
    set: (x) => {
      v = x;
    },
    sub: () => ({ destroy: () => {} }),
  }),
};

/**
 * The app's scope, with the SimVars given, and other globals, installed
 * with token, if given: see load.
 */
function app(values, globals, token) {
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    Object.assign(
      {
        console: quietConsole().console,
        SimVar: simVar(values || {}),
        msfssdk: {
          DisplayComponent: class {},
          Subject,
          FacilityLoader: class {},
          FacilitySearchType: SEARCH,
          FacilityType: FAC_TYPE,
          FacilityRepository: { getRepository: () => ({}) },
        },
        EFB_API: { use: () => {} },
      },
      globals,
    ),
    [
      "takeNotes",
      "kindOf",
      "rowOf",
      "tankKinds",
      "loadPlan",
      "loadsNumber",
      "safeLoadPlan",
      "aircraftCheck",
      "differ",
      "taxiCheck",
      "loadsChange",
      "loadedText",
      "totalMass",
      "massHtml",
      "loadSaidHtml",
      "Tracker",
      "cruiseAt",
      "rhumbLine",
      "magnetic",
      "position",
      "gallonsOf",
      "fuelIn",
      "fuelText",
      "tenthText",
      "shownUnit",
      "lowFuel",
      "fuelAlert",
      "plannedAlert",
      "massAlert",
      "weatherAlert",
      "metarBlows",
      "metarWarnings",
      "flightLevelFlown",
      "overCross",
      "skyOf",
      "stationMetar",
      "windAlong",
      "FuelAlerts",
      "descentAhead",
      "DescentCall",
      "sunThen",
      "sunParts",
      "sunHtml",
      "SunWatch",
      "cruiseMeasured",
      "measuredLow",
      "measuredHtml",
      "radiosNow",
      "radioWith",
      "radioTuned",
      "legsOf",
      "wayOn",
      "slopesOf",
      "levelChanges",
      "alternateOf",
      "levelText",
      "sameStart",
      "savedBefore",
      "startsElsewhere",
      "positionKnown",
      "routeHtml",
      "callsHtml",
      "planOf",
      "logOf",
      "pointCell",
      "pointMoreHtml",
      "Tuner",
      "FlightFis",
      "FieldLooks",
      "approachOf",
      "proceduresApart",
      "ApproachCheck",
      "approachNow",
      "approachHtml",
      "fallenOf",
      "runwayHtml",
      "fieldsHtml",
      "windOnHtml",
      "rateHtml",
      "metarHead",
      "TankWatch",
      "fisHtml",
      "planHtml",
      "proceduresOf",
      "aboutHtml",
      "fuelHeadHtml",
      "ownLoadsHtml",
      "takeoffMass",
      "statusOf",
      "statusLineHtml",
      "SetupSteps",
      "timeText",
      "toGoText",
      "duration",
      "stepsHtml",
      "setupCells",
      "airportRoute",
      "comingCells",
      "switchHtml",
      "nextParts",
      "tripOf",
      "ftAt",
      "wideAs",
      "ownHtml",
      "distancesEnds",
      "SURFACES",
      "WATER",
      "runwayOf",
      "runwayKeyHtml",
      "envelopeOf",
      "balanceTable",
      "balanceSaid",
      "balanceWarning",
      "drawingHtml",
      "drawsSvg",
      "redraw",
      "pathOf",
      "noRouteYetText",
      "landedHtml",
      "judged",
      "besideText",
      "overall",
      "starsHtml",
      "pointsHtml",
      "splitHtml",
      "nextRouteHtml",
      "figuresHtml",
      "setupText",
      "pluginSetupText",
      "pluginSetupWarn",
      "keepTogether",
      "listHtml",
      "liveFigures",
      "pairsHtml",
      "metarHtml",
      "airportName",
      "fontFor",
      "within",
      "fetchWithin",
      "nearestFix",
      "Sender",
      "enginesOff",
      "avionicsOff",
      "loadsHtml",
      "timesHtml",
      "Measured",
      "FuelWatch",
      "createdHtml",
      "profileHtml",
      "facilityInfo",
      "comFrequency",
      "sameComFrequency",
      "publishedChannel",
      "routeNameOf",
      "headingFor",
      "airportFrequencies",
      "frequencyList",
      "toLeg",
      "noTimes",
      "STYLE",
      "SkyDemonConnect",
      "SkyDemonConnectView",
      "windowJson",
      "windowState",
    ],
    token,
  );
}

// A Cessna's tanks and stations, legacy fuel system.
const C172 = {
  "FUEL TANK LEFT MAIN CAPACITY": 20,
  "FUEL TANK RIGHT MAIN CAPACITY": 20,
  "FUEL WEIGHT PER GALLON": 6,
  "PAYLOAD STATION COUNT": 4,
  "PAYLOAD STATION NAME:1": "Pilot",
  "PAYLOAD STATION NAME:2": "Front Passenger",
  "PAYLOAD STATION NAME:3": "Rear Passengers",
  "PAYLOAD STATION NAME:4": "Baggage",
};

/**
 * A Sender in flight on the ground, its engines running, and the routes
 * old and new.
 */
function sender() {
  const values = Object.assign({}, C172, {
    "SIM ON GROUND": 1,
    "ENG COMBUSTION:1": 1,
    "NUMBER OF ENGINES": 1,
    "PLANE LONGITUDE": 0.01,
  });
  const scope = app(values);
  const route = (id, kg) => ({
    id,
    name: id,
    fuelUnit: "L",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
    ],
    loads: [{ name: "Pilot", fuel: false, amount: kg }],
  });
  return {
    s: new scope.Sender({}, null),
    values,
    old: route("old", 70),
    fresh: route("new", 90),
  };
}

const LBS = 2.20462262;

/**
 * A Sender with fetch net.fetch, set by a test, and its notifications in
 * notes, installed with token, if given.
 */
function talking(net, token) {
  const notes = [];
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(
    values,
    {
      fetch: (...a) => net.fetch(...a),
    },
    token,
  );
  const s = new scope.Sender(
    {},
    {
      addNotification: (n) => notes.push(n.description),
      deletePermanentNotification: () => {},
    },
  );
  s.away = false;
  return { s, notes, values };
}

/**
 * A response of SkyDemonConnect's: status, its body, text, or a value as
 * JSON, none without.
 */
function response(status, body) {
  let text = "";
  if (typeof body === "string") {
    text = body;
  } else if (body !== undefined) {
    text = JSON.stringify(body);
  }
  return {
    ok: status === 200,
    status,
    headers: { get: () => null },
    text: () => Promise.resolve(text),
  };
}

/**
 * A Subject that calls its handlers as set to another value, as the SDK's,
 * and at once if asked.
 */
const LiveSubject = {
  create: (v) => {
    const handlers = [];
    return {
      get: () => v,
      set: (x) => {
        if (x === v) {
          return;
        }
        v = x;
        for (const h of handlers) {
          h(v);
        }
      },
      sub: (h, now) => {
        handlers.push(h);
        if (now) {
          h(v);
        }
        return { destroy: () => {} };
      },
    };
  },
};

/** Elements as the avionics framework builds them, enough for the view. */
const FSComponent = {
  createRef: () => ({ instance: null }),
  buildComponent: (tag, props, ...children) => {
    const el = {
      tag,
      props: props || {},
      children,
      style: {},
      textContent: "",
      innerHTML: "",
      listeners: {},
      // Its HTML makes no elements.
      querySelectorAll: () => [],
      // Its classes toggled, besides its class.
      classes: new Set(),
      classList: {
        toggle: (name, on) => {
          if (on) {
            el.classes.add(name);
          } else {
            el.classes.delete(name);
          }
        },
      },
      addEventListener(type, h) {
        this.listeners[type] = h;
      },
      // Moved to its end, or to before another of its own, from where it
      // was, as the DOM's.
      appendChild(child) {
        return this.insertBefore(child, null);
      },
      insertBefore(child, before) {
        const from = child.parent.children;
        from.splice(from.indexOf(child), 1);
        const at = before ? this.children.indexOf(before) : -1;
        this.children.splice(at < 0 ? this.children.length : at, 0, child);
        child.parent = this;
        child.parentElement = this;
        return child;
      },
    };
    for (const child of children) {
      if (child && typeof child === "object") {
        child.parent = el;
        child.parentElement = el;
      }
    }
    if (props && props.ref) {
      props.ref.instance = el;
    }
    return el;
  },
};

/** Elements as an engine that draws SVG makes them, enough for drawsSvg. */
const DRAWS = {
  createElement: () => ({
    firstChild: {
      firstChild: {
        namespaceURI: "http://www.w3.org/2000/svg",
        getBBox: () => {},
      },
    },
  }),
};

/** Checks that drawing keeps to its box, and its texts apart. */
function checkDrawing({ drawingHtml, wideAs }, drawing, what) {
  const html = drawingHtml(drawing);
  assert.doesNotMatch(html, /NaN|undefined|Infinity|null/, what);
  assert.doesNotMatch(html, /style=|id=|url\(/, what);
  assert.ok(html.match(/<[a-z]/g).length <= 70, what + ": " + html);
  assert.ok(html.length < 5500, what + ": " + html.length);
  const boxes = [];
  for (const { tag, at, words = [] } of drawing.marks) {
    if (tag === "circle") {
      assert.ok(at.cx - at.r >= 0 && at.cx + at.r <= drawing.w, what);
      assert.ok(at.cy - at.r >= 0 && at.cy + at.r <= drawing.h, what);
    } else if (tag === "path" && !at.transform) {
      for (const [, x, y] of at.d.matchAll(/[ML]([^ MLZ]+) ([^ MLZ]+)/g)) {
        assert.ok(x >= 0 && x <= drawing.w, what + ": " + at.d);
        assert.ok(y >= 0 && y <= drawing.h, what + ": " + at.d);
      }
    } else if (tag === "text" && !at.stroke) {
      // Not the dark edge of one.
      const size = at["font-size"];
      assert.ok(size >= 20, what);
      const wide = words.reduce((sum, [t, , b]) => sum + wideAs(t, size, b), 0);
      const by = { start: 0, middle: wide / 2, end: wide }[at["text-anchor"]];
      boxes.push([
        at.x - by,
        at.x - by + wide,
        at.y - size * 0.75,
        at.y,
        words,
      ]);
    }
  }
  boxes.forEach((a, i) => {
    assert.ok(a[0] >= -1.1 && a[1] <= drawing.w + 1.1, what + ": " + a);
    assert.ok(a[2] >= 0 && a[3] <= drawing.h, what + ": " + a);
    for (const b of boxes.slice(i + 1)) {
      const apart =
        a[1] <= b[0] || b[1] <= a[0] || a[3] <= b[2] || b[3] <= a[2];
      assert.ok(apart, what + ": " + a + " over " + b);
    }
  });
}

// The framework's enums, as far as the lookups use them.
const SEARCH = { Airport: "sA", Intersection: "sW", Vor: "sV", Ndb: "sN" };
const FAC_TYPE = { Airport: "A", Intersection: "W", VOR: "V", NDB: "N" };
const BY_SEARCH = { sA: "A", sW: "W", sV: "V", sN: "N" };

/** A facility of type at a position: its ICAO string has ident. */
function simFac(type, id, lat, lon) {
  return { icao: type + "ED    " + id.padEnd(5), icaoStruct: { id }, lat, lon };
}

// A route from EDAA to EDBB by a reporting point, saved during the
// flight, and the sim's airports; the aircraft is on the ground at EDAA.
const AIRPORTS = [simFac("A", "EDAA", 50, 7), simFac("A", "EDBB", 50, 8)];
const ROUTE = {
  id: "r",
  name: "Aa - Bb",
  savedAt: 2000000,
  fuelUnit: "L",
  points: [
    { lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" },
    { lat: 50, lon: 7.5, type: "ReportingPoint" },
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
  ],
  loads: [{ name: "Pilot", fuel: false, amount: 80 }],
};

/**
 * The sim's facility loader: each search finds all facilities of its
 * kind in box.facilities, but the airport searches fail while box.down,
 * the waypoint searches never answer while box.hang, the VOR searches
 * fail while box.vorDown, and those held wait for box.release.
 */
function simLoader(box) {
  return {
    startNearestSearchSession: (search) =>
      Promise.resolve({
        searchNearest: () => {
          if (search === SEARCH.Airport && box.down) {
            return Promise.reject(new Error("no answer in 60 s"));
          }
          if (search === SEARCH.Intersection && box.hang) {
            return new Promise(() => {});
          }
          if (search === SEARCH.Vor && box.vorDown) {
            return Promise.reject(new Error("no VORs"));
          }
          const found = {
            added: box.facilities
              .filter((f) => f.icao[0] === BY_SEARCH[search])
              .map((f) => f.icao),
            removed: [],
          };
          return box.held ? box.held.then(() => found) : found;
        },
      }),
    getFacility: (type, icao) => {
      const f = box.facilities.find((x) => x.icao === icao);
      return f ? Promise.resolve(f) : Promise.reject(new Error("none"));
    },
  };
}

/**
 * A Sender of an app in the game state box.state, on the ground at EDAA,
 * its engines running, asking SkyDemonConnect for box.route, which
 * doesn't answer while box.offline, with the G1000 plugin asking too
 * while box.g1000; the sim's facilities as for simLoader, its sends to
 * the avionics in box.sent, failing while box.sendFails, never answered
 * while box.sendHangs, taken once box.sendHeld is done, if given, and
 * the SimVars named in box.refused refused, the route to send failing
 * to be made while box.badRoute,
 * those in box.slow never set nor answered, those in box.late set but
 * never answered. Date.now is clock.now; the
 * timers of box.timers' delays fire on their own, those of box.advance's
 * moving the clock by their delay, the others never, but are kept in
 * box.caught by their delay, if given, each delay in box.delays, if
 * given; box.globals, if given, the sim's globals besides; box.fetch, if
 * given, answers every request in place of all that, and box.urls, if
 * given, gets each request's URL, but those for a balance, which
 * box.balance(url), if given, answers, else a SkyDemonConnect without:
 * { s, notes, live, values, logged, clock }, live the permanent
 * notifications not deleted since.
 */
function routeSender(box) {
  const defaults = {
    state: 3,
    facilities: AIRPORTS,
    sent: [],
    timers: [15000, 1000],
  };
  for (const [k, v] of Object.entries(defaults)) {
    if (!(k in box)) {
      box[k] = v;
    }
  }
  const clock = { now: 1000000 };
  class SimDate extends Date {
    static now() {
      return clock.now;
    }
  }
  const values = Object.assign({}, C172, {
    "SIM ON GROUND": 1,
    "ENG COMBUSTION:1": 1,
    "NUMBER OF ENGINES": 1,
    "PLANE LATITUDE": 50,
    "PLANE LONGITUDE": 7,
    "E:ZULU TIME": 3600,
  });
  const quiet = quietConsole();
  const loader = simLoader(box);
  const sim = simVar(values);
  const scope = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quiet.console,
      // The sim's SetSimVarValue answers with a promise.
      SimVar: {
        GetSimVarValue: sim.GetSimVarValue,
        SetSimVarValue: (...a) => {
          if ((box.refused || []).includes(a[0])) {
            return Promise.reject(new Error("refused"));
          }
          if ((box.slow || []).includes(a[0])) {
            return new Promise(() => {});
          }
          if ((box.late || []).includes(a[0])) {
            sim.SetSimVarValue(...a);
            return new Promise(() => {});
          }
          sim.SetSimVarValue(...a);
          return Promise.resolve();
        },
      },
      Date: SimDate,
      setTimeout: (fn, ms) => {
        if (box.delays) {
          box.delays.push(ms);
        }
        if (box.timers.includes(ms)) {
          return setImmediate(() => {
            if ((box.advance || []).includes(ms)) {
              clock.now += ms;
            }
            fn();
          });
        }
        if (box.caught) {
          box.caught[ms] = fn;
        }
        return null;
      },
      clearTimeout: (t) => t && clearImmediate(t),
      GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 },
      ...box.globals,
      fetch: (url, init) => {
        if (new URL(url).pathname === "/balance") {
          return box.balance
            ? box.balance(url)
            : Promise.resolve(response(404));
        }
        if (new URL(url).pathname === "/measured" && !(init && init.method)) {
          return box.kept ? box.kept(url) : Promise.resolve(response(404));
        }
        if (box.urls) {
          box.urls.push(url);
        }
        return box.fetch
          ? box.fetch(url, init)
          : box.fetchHeld
            ? box.fetchHeld.then(() => {
                throw new Error("connection refused");
              })
            : box.offline
              ? Promise.reject(new Error("connection refused"))
              : Promise.resolve({
                  ok: !!box.route,
                  status: box.route ? 200 : 404,
                  headers: {
                    get: (h) =>
                      h === "Skydemonconnect-G1000" && box.g1000
                        ? box.avionics || "1"
                        : null,
                  },
                  text: () =>
                    Promise.resolve(JSON.stringify(box.route ? box.route : {})),
                });
      },
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {
          constructor() {
            return loader;
          }
        },
        FacilityRepository: { getRepository: () => ({}) },
        GameStateProvider: { get: () => ({ get: () => box.state }) },
        FacilitySearchType: SEARCH,
        FacilityType: FAC_TYPE,
        FlightPlanRouteUtils: {
          emptyRoute: () => {
            if (box.badRoute) {
              throw new TypeError("route is undefined");
            }
            return { enroute: [] };
          },
          emptyEnrouteLeg: () => ({ fixIcao: null, hasLatLon: false }),
        },
        FlightPlanRouteManager: {
          getManager: () =>
            Promise.resolve({
              sendRouteToAvionics: (r) =>
                box.sendHangs
                  ? new Promise(() => {})
                  : box.sendHeld
                    ? box.sendHeld.then(() => box.sent.push(r))
                    : box.sendFails
                      ? Promise.reject(new Error("refused"))
                      : Promise.resolve(box.sent.push(r)),
            }),
        },
      },
      EFB_API: { use: () => {} },
    },
    ["Sender"],
  );
  const notes = [];
  /** @type {object[]} */
  const live = [];
  const s = new scope.Sender(
    {},
    {
      addNotification: (n) => {
        notes.push(n.description);
        if (n.type === "permanent") {
          live.push(n);
        }
      },
      deletePermanentNotification: (n) => {
        const i = live.indexOf(n);
        if (i >= 0) {
          live.splice(i, 1);
        }
      },
    },
  );
  return { s, notes, live, values, logged: quiet.logged, clock };
}

/** Asks for the route once, and lets what follows run. */
async function poll(s) {
  const next = await s.pollOnce();
  await settle();
  return next;
}

// How long the app holds the route for a route plugin after an answer
// that no longer says that it loads the routes: its PLUGIN_HOLD_MS.
const PLUGIN_HOLD_MS = 11000;

/**
 * Asks for the route as poll does, of answers that no longer say that a
 * route plugin loads the routes, as it stopped or failed to load the
 * route for good: once, and once more as the app's hold for the plugin
 * is over, PLUGIN_HOLD_MS later on clock, when it takes over.
 */
async function pollGone(s, clock) {
  await poll(s);
  clock.now += PLUGIN_HOLD_MS;
  return poll(s);
}

/** What the page says of a route saved before the flight, nm away. */
function away(nm) {
  return "Not sent: it starts " + nm + " NM away";
}

/**
 * What the page says of a route saved before the flight, nm away, as the
 * flight starts on the ground: no route for the flight, by its name.
 */
function noRoute(nm, name = "EDAA-EDBB") {
  return (
    "No route for this flight: your newest, " +
    name +
    ", starts " +
    nm +
    " NM away"
  );
}

// What the page says of a route saved during the flight, not sent: without one
// the app sent before, and over one.
const OFFERED = "New route: not in the avionics yet";
const OFFERED_OVER = "New route: the avionics still have the old one";

/** The notification of text, what the page says of the check before takeoff. */
function beforeTakeoff(text) {
  return "Before takeoff: " + text[0].toLowerCase() + text.slice(1);
}

/** The lines logged that say text. */
function saying(lines, text) {
  return lines.filter((l) => l.includes(text));
}

// An answer of SkyDemonConnect's that can't be read, see poll.
const UNREADABLE = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve("not a route"),
  });

/**
 * A view of a new Sender, made, with the SimVars of C172 and values, and
 * globals besides: the timers set, [fn, ms], in timers, those cleared in
 * cleared.
 */
function viewed(values, globals) {
  const timers = [];
  const cleared = [];
  const all = Object.assign({}, C172, { "E:ZULU TIME": 3600 }, values);
  const scope = app(all, {
    ...globals,
    setTimeout: (fn, ms) => timers.push([fn, ms]),
    clearTimeout: (t) => cleared.push(t),
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
        destroy() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  view.onAfterRender(tree);
  return {
    scope,
    sender,
    view,
    tree,
    r: view.refs,
    timers,
    cleared,
    values: all,
  };
}

/** The page's card Next of d by live, as HTML, "" without: see nextParts. */
function nextHtml({ nextParts }, d, live) {
  const next = nextParts(d, live);
  return next
    ? '<div class="sdc-next">' +
        next.head +
        '</div><div class="sdc-row">' +
        next.row +
        '</div><div class="sdc-last">' +
        next.end +
        "</div>"
    : "";
}

/** ROUTE's details as the page shows them, see Sender.details. */
function routeDetails(scope, route) {
  return {
    route,
    legs: scope.legsOf(route, [null, null, null], ["AD01", "VRP01", "AD02"]),
    plan: scope.safeLoadPlan(route),
  };
}

/**
 * What html, of the card of a flight summed up or what unfolds in it, says,
 * without the block times: a line for its title, each head, figure, hint
 * and row of a table, the row's cells with " | " between, and for the scale
 * of the touchdown's rate, with its figure alone, without its bars.
 */
function landedLines(html) {
  return html
    .split('<div class="sdc-rule">')[0]
    .replace(
      /<div class="sdc-rate"><div class="sdc-value">(.*?)<\/div>.*?<\/div><\/div><\/div>/g,
      "\n$1\n",
    )
    .replace(/<div class="sdc-(judged|stage)"><div>/g, "\n")
    .replace(
      /(?<!div>)<div class="sdc-label"><div class="sdc-dots">/g,
      " \u00b7 ",
    )
    .replace(/<span class="sdc-stars">/g, " ")
    .replace(/<\/span><div>/g, "")
    .replace(/<\/td><td[^>]*>/g, " | ")
    .replace(/<\/div><div class="sdc-value">/g, " ")
    .replace(/<\/div><div class="sdc-label">/g, " \u00b7 ")
    .replace(/<div class="sdc-pos">|<div>(?!<span)/g, " / ")
    .replace(/<div class="sdc-(figure|hint|head|judged)|<tr|<\/table>/g, "\n$&")
    .replace(/<[^>]*>/g, "")
    .replace(/&#39;/g, "'")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

// The line of landedLines that is the touchdown's rate.
const RATE = /^[\d,.]+ ft\/min$/;

/**
 * How the one landing of a flight was, of landedLines: its stars with its words,
 * e.g. "5 of 5 stars: Soft", and what else is said of it, its rate first, ""
 * where nothing is.
 */
function landingSaid(lines) {
  const said = lines.find((l) =>
    /^(Very soft|Soft|Firm|Hard|Too hard)\b/.test(l),
  );
  if (!said) {
    return [];
  }
  const [how, ...more] = said.split(" \u00b7 ");
  const [stars] = /\d of 5 stars/.exec(lines[0]) || ["no stars"];
  const rate = lines.filter((l) => RATE.test(l));
  return [stars + ": " + how, rate.concat(more).join(" \u00b7 ")];
}

// A flight summed up, by no route, of which nothing else is known.
const FLOWN = {
  planned: null,
  fuelGal: null,
  flowGal: 0,
  nm: null,
  landings: [
    {
      ago: 0,
      fpm: null,
      kias: null,
      cross: null,
      head: null,
      notes: [],
    },
  ],
  levels: [],
  parts: null,
  points: null,
  route: null,
  lbsPerGallon: 6,
};

/** A PageState, of the page's defaults but what changes says. */
function pageState(changes) {
  return Object.assign(
    {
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
      flown: false,
      left: 0,
      flight: 0,
      swapped: null,
      off: false,
      airborne: false,
    },
    changes,
  );
}

module.exports = {
  FLOWN,
  DRAWS,
  checkDrawing,
  landedLines,
  landingSaid,
  RATE,
  nextHtml,
  pageState,
  Subject,
  app,
  C172,
  sender,
  LBS,
  talking,
  response,
  LiveSubject,
  FSComponent,
  SEARCH,
  FAC_TYPE,
  simFac,
  simLoader,
  AIRPORTS,
  ROUTE,
  routeSender,
  poll,
  PLUGIN_HOLD_MS,
  pollGone,
  away,
  noRoute,
  OFFERED,
  OFFERED_OVER,
  beforeTakeoff,
  saying,
  UNREADABLE,
  viewed,
  routeDetails,
};
