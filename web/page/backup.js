/**
 * A backup of what the page keeps and SkyDemon may not have: one file with the
 * aircraft and with what the pilot typed in, for another device or for after the
 * browser cleared the page's data. The Go part makes and reads it. What a backup
 * brings takes the place of what is here of the same aircraft, airfield or fuel,
 * and all else stays: where that changes something the page asks first.
 */

/** @import { Backup, Mine } from "../planner.d.ts" */
/** @import { App, Notice, Source } from "./types.d.ts" */

import { isSameCraft } from "./carry.js";
import { h } from "./dom.js";
import { MOST } from "./fetch.js";
import { settleTaps } from "./frame.js";
import { keepAll } from "./keep.js";
import { isCurrency } from "./money.js";
import { button, nb, tick } from "./parts.js";
import { CallError } from "./planner.js";
import { askToStay, isByLink, keptCurrency } from "./store.js";
import { counted, listed, zulu } from "./text.js";

/** Whether a file may be a backup, by its name. @param {{ name: string }} file */
export const mayBeBackup = ({ name }) => /\.zip$/i.test(name);

/**
 * Whether there is something to back up.
 *
 * @param {App} app
 */
export const canBackUp = (app) =>
  app.isOwn &&
  !isByLink() &&
  (app.state.list.aircraft.some(({ kept }) => kept === "same") ||
    countOf(app.mine()) > 0);

/**
 * How many figures the pilot typed in, so without the powers picked last.
 *
 * @param {Mine} mine
 */
const countOf = ({ distances, runways, rates, prices, minima }) =>
  [distances, runways, rates, prices, minima].flat().length;

/** When the last one was saved since the page is open, 0 for never. */
let savedAt = 0;

/**
 * The button that saves a backup, and says so then.
 *
 * @param {App} app
 */
export const backupButton = (app) =>
  button(
    "back-up",
    savedAt ? [tick(), "Backed up ", h("b", null, zulu(savedAt))] : "Back up",
    () => backUp(app),
    { small: "with names and weights" },
  );

/** @param {App} app */
function backUp(app) {
  if (!app.planner) {
    return;
  }
  const now = new Date();
  const { bytes } = app.planner.make("backup", {
    saved: now.getTime(),
    currency: app.currency,
    mine: app.mine(),
  });
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
  void app.save(`SkyDemonConnect backup ${day}.zip`, bytes).then((how) => {
    if (how !== "") {
      savedAt = now.getTime();
      askToStay();
      app.draw();
    }
  });
}

/**
 * Brings back what a backup has, once the pilot said so where that changes
 * something.
 *
 * @param {App} app
 * @param {Source} source
 */
export async function restoreFrom(app, source) {
  settleTaps();
  if (isByLink()) {
    app.tell({
      lines: ["A backup can't be restored in the tab of a link."],
      more: "Open this page in another tab, and the backup there.",
      ways: [],
    });
    return;
  }
  const bytes =
    source.size <= MOST ? await source.read().catch(() => null) : null;
  if (!bytes) {
    app.tell(unread(source.name));
    return;
  }
  let planner;
  try {
    planner = await app.own();
  } catch {
    // The Go part didn't start, which app.js says.
    return;
  }
  let backup;
  try {
    backup = planner.ask("readBackup", {}, bytes);
  } catch (error) {
    if (!(error instanceof CallError)) {
      throw error;
    }
    app.tell(unread(source.name, error));
    return;
  }
  const others = replacedBy(app, backup);
  const { saved } = backup;
  if (others.length === 0) {
    await restore(app, backup, bytes);
    return;
  }
  app.sheet("Restore a backup", () =>
    h(
      "div",
      { class: "panel question" },
      h("h2", null, "Restore this backup?"),
      h(
        "p",
        { class: "lead" },
        `It is of ${dayOf(saved)}, and replaces what is different here: ${listed(others)}.`,
      ),
      button(
        "restore-yes",
        "Restore",
        () => {
          app.closeSheet();
          void restore(app, backup, bytes);
        },
        { main: true },
      ),
      button("restore-no", "Keep what is here", () => app.closeSheet()),
    ),
  );
}

/** @param {number} ms */
const dayOf = (ms) =>
  new Date(ms).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/**
 * @param {App} app
 * @param {Backup} backup
 * @param {Uint8Array} bytes the same as a file
 */
async function restore(app, backup, bytes) {
  const planner = await app.own();
  const { aircraft } = planner.ask("restoreBackup", {}, bytes);
  const keeps = await keepAll(app, planner, aircraft);
  const keepsMine =
    countOf(backup.mine) + backup.mine.powers.length === 0 ||
    app.changeMine((mine) => merged(mine, backup.mine));
  if (takesCurrency(backup)) {
    app.changeCurrency(backup.currency);
  }
  askToStay();
  const what = listed(
    [
      aircraft.length > 0 && `${aircraft.length} aircraft`,
      countOf(backup.mine) > 0 &&
        counted(countOf(backup.mine), "figure") + " of your own",
    ].filter((part) => part !== false),
  );
  const isKept = keeps && keepsMine;
  app.go("aircraft", {
    aircraft: aircraft[0] ?? "",
    notice: {
      isFine: isKept,
      lines: [`Restored from ${dayOf(backup.saved)}: ${what || "nothing"}.`],
      more: isKept
        ? ""
        : "Only until you close or reload this page: this browser keeps no more.",
      ways: [],
    },
  });
}

/**
 * Whether the backup's currency counts from now on: where it has money in it, or
 * where none was picked here.
 *
 * @param {Backup} backup
 */
const takesCurrency = ({ currency, mine }) =>
  isCurrency(currency) &&
  (mine.rates.length + mine.prices.length > 0 || keptCurrency() === null);

/**
 * What a backup would change of what is here, in words.
 *
 * @param {App} app
 * @param {Backup} backup
 */
function replacedBy(app, backup) {
  const mine = app.mine();
  const { rates, prices } = mine;
  const count = changedBy(mine, backup.mine);
  return [
    ...backup.aircraft
      .filter(({ kept }) => kept === "other")
      .map(({ name, registration }) => registration || name),
    ...(count > 0 ? [`${counted(count, "figure")} of your own`] : []),
    ...(takesCurrency(backup) &&
    rates.length + prices.length > 0 &&
    backup.currency !== app.currency
      ? ["the currency"]
      : []),
  ];
}

/**
 * Whether two entries of a part of Mine are of the same thing, and so one takes
 * the other's place. A power picked last is as good as another.
 *
 * @type {{ [K in keyof Mine]: (a: Mine[K][number], b: Mine[K][number]) => boolean }}
 */
const IS_ONE = {
  distances: isSameCraft,
  rates: isSameCraft,
  powers: isSameCraft,
  runways: (a, b) => a.code === b.code,
  prices: (a, b) => a.fuel === b.fuel,
  minima: () => true,
};

/**
 * The pilot's own with those of a backup, which count before what is here, but
 * for a power: that picked here is the later one.
 *
 * @param {Mine} mine
 * @param {Mine} theirs
 * @returns {Mine}
 */
export const merged = (mine, theirs) => ({
  distances: together(mine.distances, theirs.distances, IS_ONE.distances),
  runways: together(mine.runways, theirs.runways, IS_ONE.runways),
  rates: together(mine.rates, theirs.rates, IS_ONE.rates),
  prices: together(mine.prices, theirs.prices, IS_ONE.prices),
  powers: together(theirs.powers, mine.powers, IS_ONE.powers),
  minima: together(mine.minima, theirs.minima, IS_ONE.minima),
});

/**
 * @template T
 * @param {T[]} before
 * @param {T[]} later
 * @param {(a: T, b: T) => boolean} isOne
 */
const together = (before, later, isOne) => [
  ...before.filter((one) => !later.some((other) => isOne(one, other))),
  ...later,
];

/**
 * How many of the figures here a backup would change.
 *
 * @param {Mine} mine
 * @param {Mine} theirs
 */
export function changedBy(mine, theirs) {
  const now = merged(mine, theirs);
  /** @type {(lists: [object[], object[]]) => number} */
  const gone = ([before, after]) =>
    before.filter((one) => !after.some((other) => isAlike(one, other))).length;
  return (
    gone([mine.distances, now.distances]) +
    gone([mine.runways, now.runways]) +
    gone([mine.rates, now.rates]) +
    gone([mine.prices, now.prices]) +
    gone([mine.minima, now.minima])
  );
}

/**
 * Whether two entries say the same: one kept by an older version of the page may
 * lack what is 0.
 *
 * @param {Record<string, any>} a
 * @param {Record<string, any>} b
 */
const isAlike = (a, b) =>
  Object.keys({ ...a, ...b }).every((key) => (a[key] || 0) === (b[key] || 0));

/**
 * What to say of a file that is no backup to restore.
 *
 * @param {string} name
 * @param {CallError} [error] none where it can't even be read
 * @returns {Notice}
 */
function unread(name, error) {
  const isNone = error?.problem.code === "not-skydemon";
  return {
    lines: [
      isNone
        ? ["No backup of this page is in ", nb(name), "."]
        : ["The backup can't be read: ", nb(name)],
    ],
    more: isNone
      ? "Unpack SkyDemon's files first, and open those."
      : "It is damaged, or made by a newer version of this page: reload the page, and try once more.",
    ways: [],
  };
}
