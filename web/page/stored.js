/**
 * What the page keeps on this device, said where it stands: of an aircraft
 * whether it is kept, with the way to change that, and at the foot of the
 * aircraft page the one place that forgets everything.
 */

/** @import { Aircraft } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { App } from "./types.d.ts" */

import { isAlways, setAlways } from "./always.js";
import { backupButton, canBackUp } from "./backup.js";
import { h } from "./dom.js";
import { fold } from "./fold.js";
import { forgetAircraft, forgetAll, keepAircraft } from "./keep.js";
import { isInLast, keepsFlights, lastCount } from "./lastkept.js";
import { button, dot, fileButton, goes, link, nb } from "./parts.js";
import { isReadyMade } from "./ready.js";
import {
  forgetUser,
  isByLink,
  keepsMine,
  keepsNames,
  keptUser,
} from "./store.js";
import { listed } from "./text.js";

/**
 * Whether an aircraft is kept: in words, with what to do about it, and a
 * line more where another version of it is kept.
 *
 * @typedef {{ text: string, act: Child, more: Child }} Keeping
 */

/**
 * In the tab of a link it has no way to keep one: that goes with the tab.
 *
 * @param {App} app
 * @param {Aircraft | null} aircraft null for one only SimBrief has
 * @returns {Keeping}
 */
export function keepingOf(app, aircraft) {
  const { example, keeps } = app.state;
  if (example) {
    return { text: "Of the example", act: null, more: null };
  }
  if (!aircraft) {
    return { text: "From SimBrief, simulator only", act: null, more: null };
  }
  const keep = (/** @type {string} */ words) =>
    !isByLink() &&
    link("keep", words, () => void keepAircraft(app, aircraft.id));
  switch (aircraft.kept) {
    case "same":
      return {
        // The browser may refuse, e.g. in a private window.
        text: keeps ? "Kept on this device" : "Kept until you close this page",
        act: goes("forget", "Forget", () => askToForget(app, aircraft)),
        more: null,
      };
    case "other":
      return {
        text: "As opened",
        act: null,
        more: [
          dot("open"),
          h("span", null, "Kept on this device with other values. "),
          keep("Keep these values instead"),
        ],
      };
    default:
      return {
        text: "Not kept on this device",
        act: keep("Keep it"),
        more: null,
      };
  }
}

/**
 * Asks whether to forget an aircraft.
 *
 * @param {App} app
 * @param {Aircraft} aircraft
 */
function askToForget(app, { id, name, registration }) {
  const isOfRoute =
    isInLast({ name, registration }) ||
    app.state.list.files.some(
      ({ kind, aircraft }) => kind !== "aircraft" && aircraft === id,
    );
  app.sheet("Forget this aircraft", () =>
    question({
      title: ["Forget ", nb(registration || name), "?"],
      lead: `${isOfRoute ? "The next time it is here only with a route that has it." : "This page can't plan with it any more."}${isReadyMade(name) ? "" : " In SkyDemon it stays as it is."}`,
      yes: "Forget it",
      nay: "Keep it",
      act: () => {
        app.closeSheet();
        void forgetAircraft(app, id);
      },
      no: () => app.closeSheet(),
    }),
  );
}

/**
 * The ways to a backup and back from one: none in the tab of a link, which keeps
 * nothing.
 *
 * @param {App} app
 */
function backupPart(app) {
  if (isByLink()) {
    return null;
  }
  const isThere = canBackUp(app);
  return h(
    "div",
    { class: "backup" },
    isThere && backupButton(app),
    fileButton("restore", isThere ? "Restore" : "Restore a backup", {
      label: "Restore a backup",
    }),
  );
}

/**
 * The foot of the aircraft page.
 *
 * @param {App} app
 */
export function storedPart(app) {
  const { name: user, onDevice } = keptUser();
  const more = [
    h(
      "p",
      { class: "fine" },
      `${whatStays(app)} Safari clears a page's data after a week without a visit. SkyDemon has your routes and aircraft, a backup your own figures too.`,
    ),
    user &&
      h(
        "p",
        { class: "who" },
        h(
          "span",
          null,
          // SimBrief is asked for digits alone as an ID.
          /^\d+$/.test(user) ? "SimBrief pilot ID " : "SimBrief user name ",
          nb(user),
          !onDevice && ", until you close this tab",
        ),
        link("forget-user", "Forget", () => {
          forgetUser();
          app.draw();
        }),
      ),
    alwaysLine(app),
    goes("forget-all", "Forget everything", () => askToForgetAll(app)),
  ];
  return fold(app, "stored", {
    tag: "section",
    of: "stored",
    head: (open) => [h("h2", null, open("On this device")), backupPart(app)],
    more,
  });
}

/**
 * Whether each flight gets its forecast by itself, once the pilot added one.
 *
 * @param {App} app
 */
function alwaysLine(app) {
  const isOn = isAlways();
  const [name, does, words] = isOn
    ? ["wind-never", "Turn off", "Every flight gets its forecast"]
    : ["wind-ever", "Turn on", "Forecasts only as you tap"];
  return (
    isOn !== null &&
    h(
      "p",
      { class: "who" },
      h("span", null, words),
      link(name, does, () => {
        setAlways(!isOn);
        app.draw();
      }),
    )
  );
}

/**
 * What stays in this browser, and what it doesn't keep, e.g. in a private
 * window.
 *
 * @param {App} app
 */
function whatStays({ state: { keeps } }) {
  if (isByLink()) {
    return "This tab is from a link: what is in it, and what you change here, is kept only once you tap Keep. What you kept before stays in this browser.";
  }
  const all = /** @type {[string, boolean][]} */ ([
    ["your last flights", keepsFlights() || (lastCount() ?? 0) > 0],
    ["your aircraft", keeps],
    ["your distances, minima, runways, rates and powers", keepsMine()],
    ["the names of waypoints", keepsNames()],
    ["what is open in this tab", true],
  ]);
  const [stay, go] = [true, false].map((which) =>
    listed(all.filter(([, stays]) => stays === which).map(([what]) => what)),
  );
  return go
    ? `This browser keeps ${stay}, but ${go} only until you close or reload this page.`
    : "Your last flights, your aircraft, your distances, minima, runways, rates and powers, the names of waypoints, and what is open in this tab, stay in this browser.";
}

/** @param {App} app */
const askToForgetAll = (app) =>
  app.sheet("Forget everything", () =>
    question({
      title: "Forget everything?",
      lead: "Your last flights, the aircraft, your own distances, crosswind limits, weather minima, runways, rates and prices, the power you picked last for each aircraft, the names of waypoints, your SimBrief user name, the sign-in with EasyVFR, the switch of the forecast, and what is open go from this browser. Your files in SkyDemon stay as they are.",
      yes: "Forget everything",
      nay: "Keep it all",
      act: () => void forgetAll(app),
      no: () => app.closeSheet(),
    }),
  );

/**
 * A question before something is gone.
 *
 * @param {{ title: Child, lead: string, yes: string, nay: string, act: () => void, no: () => void }} words
 */
const question = ({ title, lead, yes, nay, act, no }) =>
  h(
    "div",
    { class: "panel question" },
    h("h2", null, title),
    h("p", { class: "lead" }, lead),
    button("forget-yes", yes, act, { class: "danger" }),
    button("forget-no", nay, no),
  );
