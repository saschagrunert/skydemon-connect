/**
 * Loads the package's scripts in node for their unit tests.
 *
 * The scripts are plain browser scripts for the sim, each a function that
 * runs at once and keeps its functions to itself. load runs one in a
 * context of its own, with stand-ins for the sim's globals, and hands out
 * the functions and classes of its scope that a test names: the script
 * runs as it does in the sim, with one line added at its end. That line
 * is the same for every load: node merges the coverage of every load of
 * a script, in one test file's process or across them, by the script's
 * ranges, and with a line of its own each the ranges would differ and
 * the last load's counts win, also for lines it never ran.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createHash, createHmac } = require("node:crypto");
const { URL } = require("node:url");
const { Buffer } = require("node:buffer");

// Another package's with JSTEST_PACKAGE, see bare.js.
const HTML_UI = path.join(
  process.env.JSTEST_PACKAGE || path.join(__dirname, "..", "package"),
  "html_ui",
);
const END = "})();";
// The line added before END: a getter of the script's names by direct
// eval, which sees the scope it is in.
const GETTER = "globalThis.__get = (__name) => eval(__name);\n";

/** Messages logged, by console method: { log: [], error: [] }. */
function quietConsole() {
  const logged = { log: [], error: [] };
  return {
    logged,
    console: {
      log: (...a) => logged.log.push(a.join(" ")),
      error: (...a) => logged.error.push(a.join(" ")),
    },
  };
}

// The token SkyDemonConnect writes into the scripts as it installs them,
// as they have it before.
const TOKEN_PLACEHOLDER = "@SKYDEMON_CONNECT_TOKEN@";

/**
 * Runs file, a path below html_ui, with globals, and returns the names of
 * its scope asked for. Timers never fire unless globals bring their own.
 * With token, the script is as installed with it, which must be as long as
 * the placeholder, so that the ranges stay those of every other load.
 * With htmlUi, the script is that folder's, the html_ui of another
 * package, e.g. another checkout's: see simtest's PACKAGE.
 */
function load(file, globals, names, token, htmlUi = HTML_UI) {
  let src = fs.readFileSync(path.join(htmlUi, file), "utf8");
  if (token !== undefined) {
    if (token.length !== TOKEN_PLACEHOLDER.length) {
      throw new Error("a token of " + TOKEN_PLACEHOLDER.length + " characters");
    }
    src = src.split(TOKEN_PLACEHOLDER).join(token);
  }
  const end = src.lastIndexOf(END);
  if (end < 0) {
    throw new Error(file + ": no " + END + " at its end");
  }
  const code = src.slice(0, end) + GETTER + src.slice(end);
  const context = vm.createContext(
    Object.assign(
      {
        setTimeout: () => 0,
        clearTimeout: () => {},
        Promise,
        Date,
      },
      globals,
    ),
  );
  context.window = context;
  vm.runInContext(code, context, { filename: path.join(htmlUi, file) });
  const get = context.__get;
  return get && Object.fromEntries(names.map((name) => [name, get(name)]));
}

/** A SimVar of the values given by name, 0 for any other. */
function simVar(values) {
  return {
    GetSimVarValue: (name) => (name in values ? values[name] : 0),
    SetSimVarValue: (name, unit, v) => {
      values[name] = v;
    },
  };
}

/**
 * What the ADF's standby is once sent v, in kHz, held before: v is BCD32,
 * four of its eight digits after the point, and what is no frequency of
 * an ADF isn't taken.
 */
function adfTaken(v, held) {
  const khz = Number(v.toString(16)) / 10000;
  return khz >= 100 && khz < 1800 ? khz : held;
}

// The key events of the cockpit set-up, each with the SimVar it sets, as
// the sim reads it back, of the value sent and the others: frequencies
// sent in Hz are read back in MHz, the ADF's as adfTaken has it; and the
// one it sets where the first can't be read, NaN, as an aircraft without
// COM RECEIVE EX1 has COM RECEIVE only.
const COCKPIT_KEYS = {
  "K:AP_ALT_VAR_SET_ENGLISH": ["AUTOPILOT ALTITUDE LOCK VAR:1", (v) => v],
  "K:HEADING_BUG_SET": ["AUTOPILOT HEADING LOCK DIR:1", (v) => v],
  "K:VOR1_SET": ["NAV OBS:1", (v) => v],
  "K:VOR2_SET": ["NAV OBS:2", (v) => v],
  "K:COM_RADIO_SET_HZ": ["COM ACTIVE FREQUENCY:1", (v) => v / 1e6],
  "K:COM_STBY_RADIO_SET_HZ": ["COM STANDBY FREQUENCY:1", (v) => v / 1e6],
  "K:COM2_RADIO_SET_HZ": ["COM ACTIVE FREQUENCY:2", (v) => v / 1e6],
  "K:COM2_STBY_RADIO_SET_HZ": ["COM STANDBY FREQUENCY:2", (v) => v / 1e6],
  "K:COM1_RECEIVE_SELECT": ["COM RECEIVE EX1:1", (v) => v, "COM RECEIVE:1"],
  "K:COM2_RECEIVE_SELECT": ["COM RECEIVE EX1:2", (v) => v, "COM RECEIVE:2"],
  "K:NAV1_RADIO_SET_HZ": ["NAV ACTIVE FREQUENCY:1", (v) => v / 1e6],
  "K:NAV1_STBY_SET_HZ": ["NAV STANDBY FREQUENCY:1", (v) => v / 1e6],
  "K:NAV2_RADIO_SET_HZ": ["NAV ACTIVE FREQUENCY:2", (v) => v / 1e6],
  "K:NAV2_STBY_SET_HZ": ["NAV STANDBY FREQUENCY:2", (v) => v / 1e6],
  "K:ADF_STBY_SET": [
    "ADF STANDBY FREQUENCY:1",
    (v, values) => adfTaken(v, values["ADF STANDBY FREQUENCY:1"]),
  ],
  // Sent as BCD16, read back as a number.
  "K:1:XPNDR_SET": ["TRANSPONDER CODE:1", (v) => Number(v.toString(16))],
  // To the sim's sea-level pressure, as the B key.
  "K:BAROMETRIC": [
    "KOHLSMAN SETTING MB:1",
    (v, values) => values["SEA LEVEL PRESSURE"],
  ],
  // In sixteenths of a hPa.
  "K:KOHLSMAN_SET": ["KOHLSMAN SETTING MB:1", (v) => v / 16],
};

/**
 * Has values, a simVar's, take the cockpit set-up's key events as the sim
 * does, but those in ignores, and returns what they got, [event, value],
 * in order, and the values the altitude preselector's got: { all, keys }.
 */
function cockpitKeys(values, ignores) {
  const all = [];
  const keys = [];
  for (const [event, [name, read, without]] of Object.entries(COCKPIT_KEYS)) {
    Object.defineProperty(values, event, {
      configurable: true,
      set: (v) => {
        all.push([event, v]);
        if (event === "K:AP_ALT_VAR_SET_ENGLISH") {
          keys.push(v);
        }
        if (!(ignores || []).includes(event)) {
          const to = without && Number.isNaN(values[name]) ? without : name;
          values[to] = read(v, values);
        }
      },
    });
  }
  return { all, keys };
}

/**
 * Has values, a simVar's, take the H events of Black Square's Bonanza's
 * KAS 297B knob, as its selector, AUTOPILOT ALTITUDE LOCK VAR:1, by 1000
 * and 100 ft, and returns the events, in order.
 */
function kasKnob(values) {
  const events = [];
  for (const size of [1000, 100]) {
    for (const [dir, sign] of [
      ["INC", 1],
      ["DEC", -1],
    ]) {
      const event = "H:kas297b_" + size + "_" + dir;
      Object.defineProperty(values, event, {
        configurable: true,
        set: () => {
          events.push(event);
          values["AUTOPILOT ALTITUDE LOCK VAR:1"] =
            (values["AUTOPILOT ALTITUDE LOCK VAR:1"] || 0) + sign * size;
        },
      });
    }
  }
  return events;
}

/**
 * Has values, a simVar's of cockpitKeys, take the altitude preselector's
 * key event as WT's AltitudeSelectManager does where it takes a set as a
 * step, as the G1000 NXi's and the G3X Touch's autopilots: one step
 * towards the altitude sent from AUTOPILOT ALTITUDE LOCK VAR:1, none
 * where it holds that one, from what it holds, but the first from the
 * INDICATED ALTITUDE unless initialized; a large step where the altitude
 * sent is more than 999 ft away and the step starts on a whole small
 * one, else a small one, from the start floored to a small step going
 * up, ceiled going down: 1000 and 100 ft, or with metric, as a G1000
 * NXi's PFD in metres, 500 and 50 m, read back in feet. Each is recorded
 * as cockpitKeys records them. Returns set(feet, is), which puts the
 * altitude to feet, initialized or not, by is; told, if given, is called
 * with whether it is initialized, as it may have changed.
 */
function altSteps(values, initialized, metric, told = () => {}) {
  const event = "K:AP_ALT_VAR_SET_ENGLISH";
  const name = COCKPIT_KEYS[event][0];
  const taken = Object.getOwnPropertyDescriptor(values, event).set;
  // The steps' unit per foot: metres, else feet.
  const unit = metric ? 0.3048 : 1;
  const [small, large] = metric ? [50, 500] : [100, 1000];
  let init = !!initialized;
  Object.defineProperty(values, event, {
    configurable: true,
    set: (v) => {
      const held = values[name] || 0;
      taken(v);
      values[name] = held;
      if (v === held) {
        return;
      }
      const start = Math.round(
        (init ? held : values["INDICATED ALTITUDE"] || 0) * unit,
      );
      init = true;
      told(true);
      const dir = v < held ? -1 : 1;
      const big = Math.abs(v - held) > 999 && start % small === 0;
      const from = (dir > 0 ? Math.floor : Math.ceil)(start / small) * small;
      values[name] = (from + dir * (big ? large : small)) / unit;
    },
  });
  return (feet, is) => {
    values[name] = feet;
    init = is;
    told(is);
  };
}

/**
 * What the cockpit set-up logs of an autopilot altitude of want not
 * taken, or changed meanwhile, as an error, of an aircraft whose
 * AUTOPILOT ALTITUDE LOCK VAR:1 holds lock, of no other values given.
 */
function altHeld(want, lock) {
  return (
    "[SkyDemonConnect] cockpit set-up: ALT " +
    want +
    ", the aircraft holds: indicated altitude 0 ft, AUTOPILOT ALTITUDE LOCK VAR:1 " +
    lock +
    " ft, :2 0 ft, :3 0 ft, slot 0, autopilot off, altitude hold off"
  );
}

/**
 * Has values, a simVar's of cockpitKeys, leave its SimVar as it was the
 * first time it gets event, or the first times times, then run first, as
 * a radio still booting, e.g. nothing, or putting back a frequency it
 * stored; taken as before from then on. Each is recorded as cockpitKeys
 * records them.
 */
function firstSet(values, event, first, times) {
  const taken = Object.getOwnPropertyDescriptor(values, event).set;
  const name = COCKPIT_KEYS[event][0];
  let sent = 0;
  Object.defineProperty(values, event, {
    configurable: true,
    set: (v) => {
      const held = values[name];
      taken(v);
      if (sent++ < (times || 1)) {
        values[name] = held;
        if (sent === (times || 1)) {
          first();
        }
      }
    },
  });
}

// The parts of the avionics framework that the route plugin builds a
// flight plan with, as its unit tests and simtest's avionics have them:
// the kinds of the plan's segments and legs, an empty route and leg of
// the EFB's routes, and a user waypoint at a position.
const PLAN_FRAMEWORK = {
  FlightPlanSegmentType: {
    Departure: 1,
    Enroute: 2,
    Destination: 3,
    Arrival: 4,
    Approach: 5,
  },
  // The framework's values, those of the legs the tests tell apart.
  LegType: {
    AF: 1,
    CA: 2,
    CF: 4,
    DF: 7,
    FA: 8,
    FM: 11,
    HA: 12,
    HF: 13,
    HM: 14,
    IF: 15,
    PI: 16,
    RF: 17,
    TF: 18,
    VA: 19,
    VM: 22,
    Discontinuity: 99,
    ThruDiscontinuity: 100,
  },
  FlightPlanRouteUtils: {
    emptyRoute: () => ({ enroute: [] }),
    emptyEnrouteLeg: () => ({ fixIcao: null }),
  },
  UserFacilityUtils: {
    createFromLatLon: (icao, lat, lon) => ({ icao, icaoStruct: {}, lat, lon }),
  },
};

// A token as SkyDemonConnect installs it, as long as the placeholder.
const TOKEN = "0123456789abcdef01234567";

/**
 * fetch answering with resp, as fetch gives it, as the route server
 * proves its answers with key, see routeserver.Proof: of the request's
 * method and target, with its nonce, and of resp's status, plugin ID,
 * avionics and body, whose length it tells, but for a 204, unless resp
 * tells one.
 */
function provenBy(key, resp) {
  return async (url, init) => {
    const u = new URL(url);
    const body = await resp.text();
    const lines = [
      (init && init.method) || "GET",
      u.pathname + u.search,
      String(resp.status),
      resp.headers.get("Skydemonconnect-Plugin") || "",
      resp.headers.get("Skydemonconnect-G1000") || "",
      createHash("sha256").update(body, "utf8").digest("hex"),
    ];
    const proof = createHmac("sha256", key)
      .update(lines.join("\n"))
      .digest("hex");
    return Object.assign({}, resp, {
      headers: {
        get: (name) => {
          if (name === "Skydemonconnect-Proof") {
            return proof;
          }
          const told = resp.headers.get(name);
          if (
            name === "Content-Length" &&
            told === null &&
            resp.status !== 204
          ) {
            return String(Buffer.byteLength(body, "utf8"));
          }
          return told;
        },
      },
    });
  };
}

/**
 * s as the plugins put it in a query, as RFC 3986 has a value: each
 * character but its unreserved ones percent-encoded, unlike
 * encodeURIComponent also ! ' ( ) and *.
 */
function queryEncoded(s) {
  return encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

/**
 * parts, each HTML, as the EFB app's page lists them, see listHtml: each
 * a part, " · " before each but the first.
 */
function sdcList(...parts) {
  return (
    '<div class="sdc-dots"><div>' +
    parts
      .map(
        (p, i) =>
          '<span class="sdc-part">' +
          (i > 0 ? '<span class="sdc-sep"> · </span>' : "") +
          p +
          "</span>",
      )
      .join("") +
    "</div></div>"
  );
}

/** The frequency of, e.g. "com 118.755", to tap, as text: see freqsHtml. */
function sdcFreq(of, text, name = "", standby = 0) {
  const title = name && '" title="' + name;
  return (
    '<div class="sdc-button' +
    (standby ? " sdc-standby-on" : "") +
    '" data-tune="' +
    of +
    title +
    '">' +
    text.replace(
      /^([A-Z]+) ([\d.]+)$/,
      '<span class="sdc-what">$1</span> <span class="sdc-mhz">$2</span>',
    ) +
    (standby ? '<span class="sdc-radio">STBY ' + standby + "</span>" : "") +
    "</div>"
  );
}

/** What is wrong, text, as HTML, see alertHtml: in red where bad. */
function sdcAlert(text, bad = false) {
  return (
    `<div class="sdc-item sdc-alert ${bad ? "sdc-low" : "sdc-warn"}">` +
    `<span class="sdc-mark ${bad ? "bad" : "warn"}"></span>${text}</div>`
  );
}

/**
 * html of a list, see sdcList, as text, its parts with " · " between
 * them: html as it is where it isn't one.
 */
function sdcFlat(html) {
  const start = '<div class="sdc-dots"><div><span class="sdc-part">';
  const end = "</span></div></div>";
  if (!html.startsWith(start) || !html.endsWith(end)) {
    return html;
  }
  return html
    .slice(start.length, -end.length)
    .split('</span><span class="sdc-part"><span class="sdc-sep"> · </span>')
    .join(" · ");
}

/** A line after its mark, as the app's markedHtml, of html. */
function sdcItem(mark, html) {
  if (mark === "warn" || mark === "bad") {
    return sdcAlert(html, mark === "bad");
  }
  return (
    '<div class="sdc-item"><span class="sdc-mark' +
    (mark ? " " + mark : "") +
    '"></span>' +
    html +
    "</div>"
  );
}

/** Lets the promises and the timers that fire on their own run. */
async function settle() {
  for (let i = 0; i < 30; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** A response of SkyDemonConnect's: status and its body, as text. */
function response(status, text) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: () => Promise.resolve(text || ""),
  };
}

/** s as a regular expression of itself. */
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** v as plain values of this realm, for assert's deep comparisons. */
function plain(v) {
  return JSON.parse(JSON.stringify(v));
}

/**
 * The fuel and payload of a cockpit set-up's record, see
 * CockpitSetup.loads, all tanks and stations together: { gallons, lbs },
 * null without.
 */
function recorded(setup) {
  const r = setup.loads;
  return r ? { gallons: r.gallons, lbs: r.lbs } : null;
}

module.exports = {
  load,
  simVar,
  plain,
  sdcList,
  sdcAlert,
  sdcFreq,
  sdcFlat,
  sdcItem,
  recorded,
  quietConsole,
  TOKEN,
  provenBy,
  queryEncoded,
  cockpitKeys,
  firstSet,
  altSteps,
  kasKnob,
  altHeld,
  PLAN_FRAMEWORK,
  settle,
  response,
  escapeRe,
};
