/**
 * Keeping aircraft on this device and forgetting them: the Go part has
 * them for its sums, the browser's store for the next visit.
 */

/** @import { Planner } from "./planner.js" */
/** @import { StoredFile } from "./store.js" */
/** @import { App, Notice, Opening } from "./types.d.ts" */

import { isSameCraft } from "./carry.js";
import { aircraftOf } from "./picks.js";
import {
  forgetEverything,
  leaveTab,
  removeAircraft,
  storeAircraft,
} from "./store.js";

/**
 * Keeps an aircraft of an open file on this device, instead of the one of
 * its name and registration kept before. Where the browser refuses, e.g.
 * in a private window, it is kept as long as the page is open, and
 * State.keeps says so.
 *
 * @param {App} app
 * @param {string} id Aircraft.id
 */
export async function keepAircraft(app, id) {
  keep(app, await app.own(), id);
  app.draw();
}

/**
 * Has the Go part keep an aircraft at once. The browser stores it beside
 * that: it may take a while, in which the pilot goes on.
 *
 * @param {App} app
 * @param {Planner} planner
 * @param {string} id Aircraft.id
 */
function keep(app, planner, id) {
  const { state } = app;
  const { answer, bytes } = planner.make("keep", { aircraft: id });
  app.setStored(answer.aircraft.id, answer.name);
  app.relist(answer.list);
  void storeAircraft({ name: answer.name, bytes }).then((keeps) => {
    if (state.keeps !== keeps) {
      state.keeps = keeps;
      app.draw();
    }
  });
}

/**
 * Keeps the aircraft of files just opened, where this device doesn't have
 * them yet, or has the version before: that of an .aircraft file is the
 * pilot's newest, and so is one that came with a route opened again. Another
 * route's may be as old as that route: the one kept stays, see Aircraft.kept,
 * and the page offers to replace it. Those of files opened before aren't
 * asked about again, as the pilot may have forgotten one since.
 *
 * @param {App} app
 * @param {Opening} opening
 * @returns {StoredFile[]} the kept versions that are gone by that, where no
 *   open file had them
 */
export function keepNewAircraft(app, { opened, replaced, before }) {
  const { planner, state } = app;
  /** @type {StoredFile[]} */
  const gone = [];
  for (const { file } of opened) {
    const craft = aircraftOf(state.list, file.aircraft ?? "");
    if (!planner || !craft || craft.kept === "same") {
      continue;
    }
    if (craft.kept === "other") {
      const was = replaced.find(({ now }) => now === file.id)?.was;
      const old = before.files.find(({ id }) => id === was)?.aircraft ?? "";
      const isNewer =
        file.kind === "aircraft" || aircraftOf(before, old)?.kept === "same";
      if (!isNewer) {
        continue;
      }
      const kept = state.list.aircraft.find(
        (one) => one.kept === "same" && isSameCraft(one, craft),
      );
      if (kept && !was) {
        const { bytes } = planner.make("keep", { aircraft: kept.id });
        gone.push({ name: file.name, bytes });
      }
    }
    keep(app, planner, craft.id);
  }
  return gone;
}

/**
 * Forgets an aircraft kept on this device, and closes its .aircraft file. A
 * route that has it stays open, with it.
 *
 * @param {App} app
 * @param {string} id Aircraft.id
 */
export async function forgetAircraft(app, id) {
  const planner = await app.own();
  const name = app.storedName(id);
  // First, as a reload right after the page says so must find it gone.
  const isGone = !name || (await removeAircraft(name));
  const { files, aircraft } = app.state.list;
  if (!aircraft.some((one) => one.id === id)) {
    return; // Forgotten meanwhile, by a second tap.
  }
  const its = files.filter(
    (file) =>
      file.kind === "aircraft" &&
      aircraft.some((one) => one.id === id && one.file === file.id),
  );
  app.relist(planner.ask("forget", { aircraft: id }));
  app.close(its.map((file) => file.id));
  if (!isGone) {
    app.state.notice = notForgotten("the aircraft");
  }
  app.draw();
}

/**
 * Forgets everything the page has: the aircraft, the SimBrief user and
 * what is open. The page begins anew, but where the browser refuses.
 *
 * @param {App} app
 */
export async function forgetAll(app) {
  if (!(await forgetEverything())) {
    app.closeSheet();
    app.state.notice = notForgotten("everything");
    app.draw();
    return;
  }
  leaveTab();
  location.replace(location.pathname);
}

/**
 * What to say where a browser doesn't delete what the page kept.
 *
 * @param {string} what
 * @returns {Notice}
 */
const notForgotten = (what) => ({
  lines: [`This browser didn't delete ${what}.`],
  more: "To be sure, clear the data of this page in the browser's settings.",
  ways: [],
});
