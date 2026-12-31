/**
 * The one place of the simulation that reads the scripts' own objects:
 * the EFB app's model and the route plugin. The scripts are loaded as
 * generated and run as the sim runs them, see efb.js and g1000.js, which
 * call only what the EFB and the avionics call. All else goes by here,
 * in two groups:
 *
 *  1. What the EFB app's page shows and what a tap on it does, see
 *     efbPage: the simulation takes the texts where the app's view takes
 *     them, and taps as its button does. What the view makes of them is
 *     efbView's, for the scenarios that open the app.
 *  2. What neither the page nor the log shows, for the monitor's checks,
 *     see monitor.js: efbCounts, pluginCounts and pluginTimes.
 *
 * A field that is gone fails the session, see fieldsOf, rather than read
 * as nothing: should the scripts keep these otherwise one day, only this
 * file follows.
 */
"use strict";

/**
 * The values of script's fields of names, by name, which the simulation
 * reads. It fails for one that isn't there, e.g. renamed, with whose it
 * is, e.g. "the EFB app's model": the monitor would take what is
 * undefined for not decided yet, and see nothing from then on.
 */
function fieldsOf(script, whose, names) {
  const values = {};
  for (const name of names) {
    values[name] = script[name];
    if (values[name] === undefined) {
      throw new Error(
        whose +
          " has no " +
          name +
          " any more, which the simulation reads: has it another name in " +
          "the fragments of internal/plugin/src? Bring " +
          "internal/plugin/simtest/adapter.js in step",
      );
    }
  }
  return values;
}

/** The EFB app's model, which its view shows: of app, the app installed. */
function modelOf(app) {
  return fieldsOf(app, "the EFB app", ["sender"]).sender;
}

/**
 * The page of app, the EFB app installed, as far as a scenario asks it:
 * { status, setup, setupState, flight, setupLines, times, flown, live, fields,
 * approach, canSend, canLoad, canSetUp },
 * the values its view subscribes to, each with get() and sub(handler,
 * now), in turn the status line, the cockpit set-up's summary, what a
 * set-up does meanwhile, the name of a flight without a route, the
 * set-up's lines, the block times, the flight summed up, the pilot log's
 * live values, the approach shown, and whether the page has Send to avionics, or Load in the
 * G1000 in its place, and Set up the cockpit now; and tapSend() and
 * tapSetUp(), what a tap on the one and on the other does.
 */
function efbPage(app) {
  const model = modelOf(app);
  const m = fieldsOf(model, "the EFB app's model", [
    "status",
    "setupStatus",
    "setupState",
    "noRoute",
    "setupLines",
    "times",
    "flown",
    "live",
    "fields",
    "approach",
    "canSend",
    "canSetUp",
    "sendNewest",
    "setUpNow",
  ]);
  return {
    status: m.status,
    setup: m.setupStatus,
    setupState: m.setupState,
    flight: m.noRoute,
    setupLines: m.setupLines,
    times: m.times,
    flown: m.flown,
    live: m.live,
    fields: m.fields,
    approach: m.approach,
    // Where a route plugin loads the routes, the button loads them there.
    canSend: { get: () => !!m.canSend.get() && !model.avionics },
    canLoad: { get: () => !!m.canSend.get() && !!model.avionics },
    canSetUp: { get: () => !!m.canSetUp.get() },
    tapSend: () => m.sendNewest.call(model),
    tapSetUp: () => m.setUpNow.call(model),
  };
}

/**
 * The element of html whose attribute is value, as a tap's target, with
 * those it is in: null for none.
 */
function targetIn(html, attribute, value) {
  let at = null;
  for (const [, end, , attributes, alone] of html.matchAll(
    /<(\/?)(\w+)([^>]*?)(\/?)>/g,
  )) {
    if (end) {
      at = at && at.parentNode;
    } else if (!alone && !attributes.includes("<")) {
      const own = Object.fromEntries(
        [...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [
          m[1],
          m[2],
        ]),
      );
      const parentNode = at;
      at = { getAttribute: (n) => (n in own ? own[n] : null), parentNode };
      if (own[attribute] === value) {
        return at;
      }
    }
  }
  return null;
}

/** The page of app, the EFB app installed, rendered, see pageOf. */
function efbView(app) {
  return pageOf(fieldsOf(app.render(), "the EFB app's page", ["view"]).view);
}

/**
 * The page in a window of the PC's browser, drawn by App, the EFB app's
 * class, of state, what the app handed over, rendered: see pageOf, with
 * show, which takes each state after it, sent, the taps on it that act,
 * as it sends them, and told, how the last went, as the app has it.
 */
function windowView(App, state) {
  const { view, show } = App.inWindow(state);
  view.onAfterRender(view.render());
  const { sender } = view.props;
  const sent = [];
  sender.send = (tap) => sent.push(tap);
  return Object.assign(pageOf(view), {
    show,
    sent,
    told: () => sender.tapped,
  });
}

/**
 * What element el of the page has, as HTML: its own, else its parts', those
 * hidden left out, each written on its own, e.g. the next point's card.
 */
function htmlOf(el) {
  return (
    el.innerHTML ||
    el.children
      .filter((child) => child && child.style && child.style.display !== "none")
      .map((child) => "<" + child.tag + ">" + htmlOf(child))
      .join("")
  );
}

/**
 * A page rendered, of view: { names, html, said, holds, tells, shown, amber,
 * banded, busy, needed, tap, tapIn }. names are those of its elements, the
 * view's refs, and html what one has; said is the text of its element of name,
 * one of the view's refs, its lines with " | " between, "" while it is hidden
 * or has none, holds the same also while it is hidden, as the status line is
 * in the air while all is well, for what that isn't to say then, and tells as
 * said, or what the page says in its place where it says it once:
 * of the route below what was set, else its status line; shown whether it isn't
 * hidden itself; amber whether it warns, banded whether over its whole width,
 * busy whether its mark is blue, and needed whether it is filled, as the button
 * the page needs; tap taps it, and tapIn what it has with that value of an
 * attribute, e.g. a button, the click going on to the page around it.
 */
function pageOf(view) {
  const element = (name) => fieldsOf(view.refs, "the page", [name])[name];
  const holds = (name) =>
    htmlOf(element(name).instance)
      // What a frequency is and its number are on one line.
      .replaceAll('</span> <span class="sdc-mhz">', " ")
      .replace(/<[^>]*>/g, "|")
      .replace(/(\s*\|\s*)+/g, " | ")
      .replace(/^ \| | \| $/g, "")
      .replace(/&#39;/g, "'")
      .replace(/\u00a0/g, " ");
  const said = (name) =>
    element(name).instance.style.display === "none" ? "" : holds(name);
  return {
    names: Object.keys(view.refs),
    html: (name) => htmlOf(element(name).instance),
    said,
    holds,
    tells: (name) =>
      said(name) ||
      (name === "routeLine" && said("sentLine")) ||
      said("statusBar"),
    shown: (name) => element(name).instance.style.display !== "none",
    amber: (name) => {
      const el = element(name).instance;
      return (
        ["sdc-warn", "sdc-low"].some((c) => el.classes.has(c)) ||
        /sdc-(?:warn|low|mark warn|mark bad)"/.test(htmlOf(el))
      );
    },
    banded: (name) =>
      ["sdc-warn", "sdc-low"].some((c) =>
        element(name).instance.classes.has(c),
      ),
    busy: (name) => /sdc-mark busy"/.test(element(name).instance.innerHTML),
    needed: (name) => element(name).instance.classes.has("sdc-needed"),
    tap: (name) => element(name).instance.listeners.click(),
    tapIn: (name, attribute, value) => {
      const el = element(name).instance;
      const target = targetIn(el.innerHTML, attribute, value);
      if (!target) {
        throw new Error(
          "the page's " + name + " has no " + attribute + " " + value,
        );
      }
      for (const { instance } of [element(name), element("root")]) {
        if (instance.listeners.click) {
          instance.listeners.click({ target });
        }
      }
    },
  };
}

/**
 * Whether the EFB app, app, counts the route of ID id for the flight it
 * is in: null while it hasn't decided of that route, as between flights,
 * before its first answer with it, or while a move on the ground or a
 * takeoff after a long stand is yet to be decided.
 */
function efbCounts(app, id) {
  const m = fieldsOf(modelOf(app), "the EFB app's model", [
    "away",
    "decidedFor",
    "liftPending",
    "movePending",
    "elsewhere",
  ]);
  if (m.away || m.decidedFor !== id || m.liftPending || m.movePending) {
    return null;
  }
  return m.elsewhere !== id;
}

/**
 * Whether the route plugin counts the route of ID id for the flight it
 * is in: null while it hasn't decided of that route, as efbCounts has it.
 */
function pluginCounts(plugin, id) {
  const p = fieldsOf(plugin, "the route plugin", [
    "kept",
    "liftPending",
    "movePending",
    "elsewhere",
  ]);
  if (!p.kept.has(id) || p.liftPending || p.movePending) {
    return null;
  }
  return p.elsewhere !== id;
}

/**
 * The route plugin's block times, which no pilot sees: the EFB app's are
 * on its page.
 */
function pluginTimes(plugin) {
  const { blocks } = fieldsOf(plugin, "the route plugin", ["blocks"]);
  const whose = "what the route plugin keeps of the block times";
  return Object.assign({}, fieldsOf(blocks, whose, ["times"]).times);
}

module.exports = {
  efbPage,
  efbView,
  windowView,
  efbCounts,
  pluginCounts,
  pluginTimes,
};
