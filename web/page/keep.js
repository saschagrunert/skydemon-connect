/**
 * Keeping aircraft on this device and forgetting them: the Go part has
 * them for its sums, the browser's store for the next visit.
 */

/** @import { Planner } from "./planner.js" */
/** @import { StoredFile } from "./store.js" */
/** @import { App, Notice, Opening } from "./types.d.ts" */

import { forgetAlways } from "./always.js";
import { isSameCraft } from "./carry.js";
import { setCharted } from "./charted.js";
import { nb } from "./parts.js";
import { aircraftOf } from "./picks.js";
import {
  forgetEverything,
  leaveTab,
  removeAircraft,
  storedAircraft,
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
  const planner = await app.own();
  // Not one that another version took the place of meanwhile.
  if (aircraftOf(app.state.list, id)) {
    keep(app, planner, id);
  }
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
 * asked about again, as the pilot may have forgotten one since: maybe in
 * another tab, so one that is here is looked for in the browser's store.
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
  /** @type {Set<string>} */
  const here = new Set();
  for (const { file } of opened) {
    const craft = aircraftOf(state.list, file.aircraft ?? "");
    if (!planner || !craft) {
      continue;
    }
    if (craft.kept === "same") {
      here.add(craft.id);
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
  void keepAgain(app, here);
  return gone;
}

/**
 * Stores aircraft that the Go part keeps, where the browser hasn't them any
 * more. Another version is a newer one of another tab: that stays.
 *
 * @param {App} app
 * @param {Set<string>} ids Aircraft.id of each
 */
async function keepAgain(app, ids) {
  const stored = ids.size > 0 ? await storedAircraft() : [];
  for (const id of ids) {
    const isStored = stored.some(({ name }) => name === app.storedName(id));
    const isHere = aircraftOf(app.state.list, id)?.kept === "same";
    if (app.planner && isHere && !isStored) {
      keep(app, app.planner, id);
    }
  }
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
  const craft = aircraftOf(app.state.list, id);
  // For the way back.
  const copy = craft && planner.make("keep", { aircraft: id });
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
  app.state.notice = isGone
    ? copy && {
        isFine: true,
        lines: [
          [
            nb(craft.registration || craft.name),
            " is forgotten on this device.",
          ],
        ],
        more: "",
        ways: [
          {
            label: "Undo",
            act: () => bringBack(app, copy.answer.name, copy.bytes),
          },
        ],
      }
    : notForgotten("the aircraft");
  app.draw();
}

/**
 * Keeps an aircraft again that was just forgotten.
 *
 * @param {App} app
 * @param {string} name as it was stored
 * @param {Uint8Array} bytes
 */
async function bringBack(app, name, bytes) {
  const planner = await app.own();
  const { aircraft } = planner.ask("restore", { name }, bytes);
  app.setStored(aircraft.id, name);
  app.relist(planner.ask("list", {}));
  app.state.aircraft = aircraft.id;
  app.state.notice = null;
  app.draw();
  await storeAircraft({ name, bytes });
}

/**
 * Forgets everything the page has: the flights, the aircraft, the SimBrief
 * user and what is open. The page begins anew, but where the browser refuses.
 *
 * @param {App} app
 */
export async function forgetAll(app) {
  const isGone = await forgetEverything();
  // Once more: a forecast that came meanwhile may have turned it on.
  forgetAlways();
  // As at first, too.
  setCharted(true);
  if (!isGone) {
    app.closeSheet();
    app.state.notice = notForgotten("everything");
    app.draw();
    return;
  }
  leaveTab();
  // Firefox keeps the page as it is for Back, with all it shows.
  addEventListener("pageshow", () => {
    document.body.hidden = true;
    location.reload();
  });
  location.replace(location.pathname);
}

/**
 * What to say where a browser doesn't delete what the page kept.
 *
 * @param {string} what
 * @returns {Notice}
 */
export const notForgotten = (what) => ({
  lines: [`This browser didn't delete ${what}.`],
  more: "To be sure, clear the data of this page in the browser's settings.",
  ways: [],
});
