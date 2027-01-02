/**
 * Keeping aircraft on this device and forgetting them: the Go part has
 * them for its sums, the browser's store for the next visit.
 */

/** @import { Aircraft, OpenFile } from "../planner.d.ts" */
/** @import { Older } from "./files.js" */
/** @import { Planner } from "./planner.js" */
/** @import { Allowance, StoredFile } from "./store.js" */
/** @import { App, Notice, Opening } from "./types.d.ts" */

import { forgetAlways } from "./always.js";
import { isSameCraft } from "./carry.js";
import { signOut } from "./easyvfr.js";
import { forgetLayers } from "./layers.js";
import { nb } from "./parts.js";
import { aircraftOf } from "./picks.js";
import {
  forgetEverything,
  isByLink,
  keepInTab,
  keptInTab,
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
    void keep(app, planner, id);
  }
  app.draw();
}

/**
 * Has the Go part keep an aircraft at once. The browser stores it beside
 * that: it may take a while, in which the pilot goes on. It says whether the
 * browser did.
 *
 * @param {App} app
 * @param {Planner} planner
 * @param {string} id Aircraft.id
 * @param {Allowance} [allowed] for the tab of a link, which isn't kept without it
 */
async function keep(app, planner, id, allowed) {
  const { state } = app;
  const { answer, bytes } = planner.make("keep", { aircraft: id });
  app.setStored(answer.aircraft.id, answer.name);
  app.relist(answer.list);
  const keeps = await storeAircraft({ name: answer.name, bytes }, allowed);
  if (state.keeps !== keeps && !allowed?.isExceeded) {
    state.keeps = keeps;
    app.draw();
  }
  return keeps;
}

/**
 * Keeps several aircraft, one after the other, as those of a backup. It says
 * whether the browser stored all.
 *
 * @param {App} app
 * @param {Planner} planner
 * @param {string[]} ids Aircraft.id of each
 */
export async function keepAll(app, planner, ids) {
  let all = true;
  for (const id of ids) {
    all = (await keep(app, planner, id)) && all;
  }
  return all;
}

/**
 * Keeps the aircraft of files just opened, where this device doesn't have
 * them yet, or has the version before: that of an .aircraft file is the
 * pilot's newest, and so is one that came with a route opened again. Another
 * route's may be as old as that route: the one kept stays, see Aircraft.kept,
 * and the page offers to replace it. Those of files opened before aren't
 * asked about again, as the pilot may have forgotten one since: maybe in
 * another tab, so one that is here is looked for in the browser's store. In
 * the tab of a link none is kept before the tab is: see newerInTab.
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
  if (isByLink()) {
    noteCame({ opened, replaced, before });
    return gone;
  }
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
    void keep(app, planner, craft.id);
  }
  void keepAgain(app, here);
  return gone;
}

/**
 * Which aircraft came with the version kept of a file open in the tab of a
 * link, where the browser keeps it too: Aircraft.id by OpenFile.id. Then that
 * of the file is a newer one of it.
 */
const CAME = "came";

/** @returns {Record<string, string>} */
const cameWith = () => keptInTab(CAME) ?? {};

/** @param {Pick<Opening, "opened" | "replaced" | "before">} opening */
function noteCame({ opened, replaced, before }) {
  const came = cameWith();
  for (const { file } of opened) {
    const was = replaced.find(({ now }) => now === file.id)?.was ?? "";
    const old = before.files.find(({ id }) => id === was)?.aircraft ?? "";
    const id = aircraftOf(before, old)?.kept === "same" ? old : came[was];
    if (id) {
      came[file.id] = id;
    }
  }
  keepInTab(CAME, came);
}

/**
 * The aircraft that keeping the tab of a link keeps, by the rule of
 * keepNewAircraft, each with the one of this device that it takes the place
 * of, null for none.
 *
 * @param {App} app
 */
export function newerInTab({ state: { list } }) {
  const came = cameWith();
  /** @type {{ file: OpenFile, craft: Aircraft, kept: Aircraft | null }[]} */
  const all = [];
  for (const file of list.files) {
    const craft = aircraftOf(list, file.aircraft ?? "");
    if (!craft || craft.kept === "same") {
      continue;
    }
    const kept =
      list.aircraft.find(
        (one) => one.kept === "same" && isSameCraft(one, craft),
      ) ?? null;
    const isNewer =
      file.kind === "aircraft" || (kept && came[file.id] === kept.id);
    // Of two versions in the tab only the one that counts in the end.
    const before = all.findIndex((one) => isSameCraft(one.craft, craft));
    if (before >= 0 && isNewer) {
      all.splice(before, 1);
    }
    if (isNewer || (!kept && before < 0)) {
      all.push({ file, craft, kept });
    }
  }
  return all;
}

/**
 * Keeps those of newerInTab, each in the place of one of this device only where
 * that is allowed. It notes the versions kept before, but for those a route kept
 * before has, and says whether all are kept.
 *
 * @param {App} app
 * @param {Allowance} allowed
 * @param {Older[]} older
 */
export async function keepTheirs(app, allowed, older) {
  const { planner } = app;
  const all = newerInTab(app);
  const stored = all.length > 0 ? await storedAircraft() : [];
  for (const { file, craft, kept } of all) {
    const was =
      file.kind === "aircraft" &&
      kept &&
      stored.find(({ name }) => name === app.storedName(kept.id));
    if (!planner || !aircraftOf(app.state.list, craft.id)) {
      continue;
    }
    if (!(await keep(app, planner, craft.id, allowed))) {
      // Else the Go part would take it for the one kept.
      await app.recallAircraft();
      return false;
    }
    if (was) {
      const { name } = file;
      older.push({ name, isCraft: true, file: { name, bytes: was.bytes } });
    }
  }
  return true;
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
      void keep(app, app.planner, id);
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
  // For the way back: as it is stored, not as an open file has it.
  const its = (await storedAircraft()).find((one) => one.name === name);
  const copy =
    its ??
    (craft && { name, bytes: planner.make("keep", { aircraft: id }).bytes });
  // First, as a reload right after the page says so must find it gone.
  const isGone = !name || (await removeAircraft(name));
  const { files, aircraft } = app.state.list;
  if (!aircraft.some((one) => one.id === id)) {
    return; // Forgotten meanwhile, by a second tap.
  }
  const open = files.filter(
    (file) =>
      file.kind === "aircraft" &&
      aircraft.some((one) => one.id === id && one.file === file.id),
  );
  app.relist(planner.ask("forget", { aircraft: id }));
  app.close(open.map((file) => file.id));
  app.state.notice = isGone
    ? craft &&
      copy && {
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
            act: () => bringBack(app, copy.name, copy.bytes),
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
  await storeAircraft({ name, bytes }, true);
}

/**
 * Forgets everything the page has: the flights, the aircraft, the SimBrief
 * user, the sign-in for NOTAMs and what is open. The page begins anew, but where the browser refuses.
 *
 * @param {App} app
 */
export async function forgetAll(app) {
  signOut();
  const isGone = await forgetEverything();
  // Once more: a forecast that came meanwhile may have turned it on.
  forgetAlways();
  forgetLayers();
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
