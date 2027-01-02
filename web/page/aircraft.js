/**
 * The aircraft page: what each aircraft in SkyDemon does, beside the one in
 * SimBrief or another of the pilot's, and the ways across.
 */

/** @import { Aircraft, AircraftPage, SimBriefAircraft } from "../planner.d.ts" */
/** @import { App, Look, View } from "./types.d.ts" */

import { mountCorners } from "../draw/balance.js";
import { flightPlanPart, fuelPart, weightsPart, fieldsPart } from "./cells.js";
import { alone, sideBySide } from "./compare.js";
import { copyPanel } from "./copy.js";
import { costPart } from "./cost.js";
import { h } from "./dom.js";
import { OPEN_FILES } from "./files.js";
import { AIRCRAFT_FOLDER, craftFile } from "./handover.js";
import { highest, knownOf, mini } from "./mini.js";
import { pairPart } from "./pair.js";
import {
  across,
  button,
  fileButton,
  fileInput,
  fileLink,
  forms,
  goes,
  heard,
  nb,
  roomy,
} from "./parts.js";
import { performancePart } from "./performance.js";
import { flightOf, flownKey } from "./picks.js";
import { isReadyMade, shortOf } from "./ready.js";
import { importLatest } from "./simbrief.js";
import { starterPanel } from "./starter.js";
import { keepingOf, storedPart } from "./stored.js";
import { counted } from "./text.js";

/**
 * One to choose: an aircraft of SkyDemon's, or one only SimBrief has, of a
 * plan that none of SkyDemon's was found for. id is Aircraft.id, or that
 * plan's OpenFile.id, as State.aircraft has it.
 *
 * @typedef {object} Craft
 * @property {string} id
 * @property {string} name
 * @property {string} registration
 * @property {Aircraft | null} aircraft
 */

/** What SimBrief's plan is as AircraftPageArg.beside. */
const SIMBRIEF = "simbrief";

/**
 * The page.
 *
 * @param {App} app
 * @returns {View}
 */
export function aircraftView(app) {
  const crafts = craftsOf(app);
  const craft = shownOf(app, crafts);
  const page = craft && pageOf(app, craft);
  if (!craft || !page) {
    // Not before the kept ones are there: "none yet" would be wrong.
    return app.planner && !app.state.busy ? nothingView(app) : waitingView();
  }
  const keeping = keepingOf(app, craft.aircraft);
  const { big } = app.room;
  const envelope = h("div", { class: "envelope" });
  let drawing = /** @type {ReturnType<typeof mountCorners> | null} */ (null);
  // Set by a step alone, which changes nothing else, see update.
  let stepped = false;
  const step = () => {
    stepped = true;
    app.draw();
  };
  const look = lookOf(app, craft);
  const performance =
    page.skydemon && (page.pair ? pairPart : performancePart)(app, look, step);
  performance?.show(page);
  return {
    title: "Aircraft",
    from: keeping.text,
    main: [
      headPart(app, crafts, craft, page),
      h(
        "div",
        { class: "air" },
        h(
          "div",
          null,
          page.beside === SIMBRIEF && comparison(app, page, look),
          performance?.element,
          !page.pair && [
            page.tanks && fuelPart(page.tanks),
            page.skydemon &&
              page.rate &&
              costPart(app, page.skydemon, page.rate),
            page.skydemon && page.known && fieldsPart(app, page),
            page.weights && weightsPart(page.weights, page.balance, envelope),
            page.skydemon && page.beside === "" && flightPlanPart(page),
          ],
          !page.simbrief && withoutPlan(app, craft),
          !page.skydemon && withoutFile(app),
        ),
        big &&
          h(
            "aside",
            { class: "aside" },
            page.skydemon && copyPanel(app, page),
            canStart(page) && starterPanel(app, page),
          ),
      ),
      storedPart(app),
    ],
    acts: big ? [] : waysAcross(app, page),
    shown() {
      const { balance } = page;
      if (balance?.envelope && !page.pair) {
        drawing = mountCorners(envelope, {
          ...balance,
          envelope: balance.envelope,
        });
      }
    },
    update() {
      const next = stepped ? pageOf(app, craft) : null;
      stepped = false;
      if (!next) {
        return false;
      }
      performance?.show(next);
      return true;
    },
    gone: () => drawing?.destroy(),
  };
}

/**
 * How a craft is shown, made if new: a pilot who comes back to one finds it
 * as it was, but at what is planned once that is another flight or picked
 * otherwise.
 *
 * @param {App} app
 * @param {Craft} craft
 * @returns {Look}
 */
function lookOf({ state }, { id }) {
  const of = flownKey(state);
  const look = (state.looks[id] ??= {
    ...{ beside: null, of, levelFt: null, power: "" },
    ...{ all: false, same: false },
  });
  if (look.of !== of) {
    Object.assign(look, { of, levelFt: null, power: "" });
  }
  return look;
}

/**
 * Whether a starter aircraft can come of the plan shown: not beside one.
 *
 * @param {AircraftPage} page
 */
const canStart = ({ skydemon, beside }) =>
  beside === SIMBRIEF && !skydemon?.simulatorOnly;

/**
 * Which aircraft there are: those of SkyDemon's that are open or kept, then
 * those only SimBrief has.
 *
 * @param {App} app
 * @returns {Craft[]}
 */
function craftsOf({ state }) {
  const { aircraft, files, flights } = state.list;
  const unmatched = files.flatMap((file) => {
    const route =
      file.kind === "simbrief" &&
      flights
        .flatMap(({ routes }) => routes)
        .find((r) => r.file === file.id && r.aircraft.id === null);
    return route ? [{ ...route.aircraft, id: file.id, aircraft: null }] : [];
  });
  // Of several plans of one aircraft the one opened last.
  const latest = unmatched.filter(
    (craft, i) =>
      !unmatched
        .slice(i + 1)
        .some(
          ({ name, registration }) =>
            name === craft.name && registration === craft.registration,
        ),
  );
  return [
    ...aircraft.map((a) => ({
      id: a.id,
      name: a.name,
      registration: a.registration,
      aircraft: a,
    })),
    ...latest,
  ];
}

/**
 * The one to show: as picked, else the flight's own, else the first.
 *
 * @param {App} app
 * @param {Craft[]} crafts
 * @returns {Craft | undefined}
 */
function shownOf({ state }, crafts) {
  const flight = state.list.flights.find(({ id }) => id === state.flight);
  const route = flight?.routes[0];
  const wanted = [
    state.aircraft,
    state.flights[state.flight]?.picks.aircraft,
    route?.aircraft.id,
    route?.file,
  ];
  for (const id of wanted) {
    const found = id && crafts.find((craft) => craft.id === id);
    if (found) {
      return found;
    }
  }
  return crafts[0];
}

/**
 * What there is of a craft, null before the Go part runs. Without a plan it
 * is as the flight shown has it, where that flies this one.
 *
 * @param {App} app
 * @param {Craft} craft
 */
function pageOf(app, craft) {
  const { planner, state } = app;
  const { id, aircraft } = craft;
  const { beside, levelFt, power } = lookOf(app, craft);
  return (
    planner &&
    planner.ask("aircraft", {
      ...(aircraft ? { aircraft: id, file: "" } : { aircraft: "", file: id }),
      flight: flightOf(state.list, state.flight)?.id ?? "",
      picks: state.flights[state.flight]?.picks ?? {},
      beside,
      levelFt,
      power,
    })
  );
}

// ---- The head

/**
 * @param {App} app
 * @param {Craft[]} crafts
 * @param {Craft} craft
 * @param {AircraftPage} page
 */
function headPart(app, crafts, craft, page) {
  const { text, act, more } = keepingOf(app, craft.aircraft);
  const { big } = app.room;
  const several = crafts.length > 1;
  // What is for the simulator only says so beside its name.
  const title = shortOf(titleOf(page));
  // A plan has no name for it, and alone it has the headline.
  const name = shortOf(craft.name || (page.simbrief?.type ?? ""));
  // The example's go once a pilot's own file is opened.
  const add =
    !app.state.example &&
    h(
      "div",
      { class: "chip file add" },
      h("span", { "aria-hidden": "true" }, "+ Aircraft"),
      fileInput("add-craft", "Add an aircraft: open its file from SkyDemon"),
    );
  const isNamed = Boolean(craft.registration) || isReadyMade(craft.name);
  const model = name === title && isNamed ? "" : name;
  return h(
    "section",
    { class: "head air-head" },
    h("div", { class: "src" }, text, big && act),
    several && chips(app, crafts, craft, add),
    h(
      "div",
      { class: "name" },
      h("h1", { class: "route" }, title),
      craft.aircraft?.simulatorOnly &&
        h("span", { class: "only" }, "Simulator only"),
    ),
    // Of several, the chips say which one it is.
    !several &&
      h(
        "p",
        { class: "facts" },
        model && h("bdi", null, model),
        model && " ",
        nb(craft.registration),
      ),
    h(
      "div",
      { class: "craft" },
      besidePart(app, crafts, craft, page),
      !several && add,
      !big && act,
    ),
    more && h("p", { class: "keeping" }, more),
  );
}

/**
 * What to compare it with, picked in the browser's own list.
 *
 * @param {App} app
 * @param {Craft[]} crafts
 * @param {Craft} craft
 * @param {AircraftPage} page
 */
function besidePart(app, crafts, craft, page) {
  if (!page.skydemon) {
    return h(
      "p",
      null,
      counted(
        page.rows.filter(({ simbrief }) => simbrief.length).length,
        "value",
      ),
      " of its plan",
    );
  }
  const others = crafts.filter(
    (other) => other.aircraft !== null && other !== craft,
  );
  if (others.length === 0 && !page.simbrief) {
    return null;
  }
  const options = [
    ["", "nothing"],
    ...(page.simbrief ? [[SIMBRIEF, "SimBrief's plan"]] : []),
    ...others.map((other) => [
      other.id,
      [other.registration, secondLine(other, crafts) || other.name]
        .filter(Boolean)
        .join(" "),
    ]),
  ];
  const list = h(
    "select",
    {
      "data-do": "beside",
      onchange: () => {
        lookOf(app, craft).beside = list.value;
        app.draw();
      },
    },
    options.map(([value, text]) =>
      h("option", { value, selected: value === page.beside }, text),
    ),
  );
  return h(
    "label",
    { class: "with" },
    h("span", null, h("span", { class: "all" }, "Compared "), "with"),
    h("span", { class: "pick" }, list),
  );
}

/**
 * The headline: how much differs from SimBrief's plan, else the aircraft's
 * name.
 *
 * @param {Pick<AircraftPage, "skydemon" | "beside" | "rows">} page
 */
export function titleOf({ skydemon, beside, rows }) {
  if (!skydemon) {
    return "Only from SimBrief";
  }
  if (beside !== SIMBRIEF) {
    const { name, type, registration } = skydemon;
    return name || type || registration;
  }
  const count = rows.filter(({ state }) => state === "different").length;
  switch (count) {
    case 0:
      return rows.some(({ state }) => state === "about")
        ? "Nothing differs much"
        : "Nothing differs";
    case 1:
      return "1 value differs";
    default:
      return `${count} values differ`;
  }
}

/**
 * The aircraft to choose from. Of two versions of one, as opened and as
 * kept, each says which it is.
 *
 * @param {App} app
 * @param {Craft[]} crafts
 * @param {Craft} shown
 * @param {import("./dom.js").Child} add the way to one more
 */
const chips = (app, crafts, shown, add) =>
  h(
    "div",
    { class: "kept", role: "radiogroup", "aria-label": "Your aircraft" },
    crafts.map((craft) =>
      h(
        "label",
        { class: "chip" },
        h("input", {
          type: "radio",
          name: "craft",
          value: craft.id,
          checked: craft === shown,
          onchange: () => {
            app.state.aircraft = craft.id;
            app.draw();
          },
        }),
        h(
          "span",
          { class: "what" },
          h("b", null, craft.registration || craft.name),
          h("span", null, secondLine(craft, crafts)),
        ),
      ),
    ),
    add,
  );

/**
 * @param {Craft} craft
 * @param {Craft[]} crafts
 */
function secondLine(craft, crafts) {
  const { name, registration, aircraft } = craft;
  const twin = crafts.some(
    (other) =>
      other !== craft &&
      other.name === name &&
      other.registration === registration,
  );
  const which = !aircraft
    ? "only SimBrief"
    : twin && (aircraft.kept === "same" ? "as kept" : "as opened");
  return [registration && name, which].filter(Boolean).join(", ");
}

// ---- The two columns

/**
 * SimBrief's plan beside SkyDemon's aircraft, or alone.
 *
 * @param {App} app
 * @param {AircraftPage} page
 * @param {Look} look
 */
function comparison(app, page, look) {
  const { skydemon, simbrief } = page;
  const known = {
    skydemon: knownOf(page, "skydemon"),
    simbrief: knownOf(page, "simbrief"),
  };
  const most = highest(known.skydemon, known.simbrief);
  return h(
    "section",
    { class: skydemon ? "cmp" : "cmp one" },
    h(
      "div",
      { class: "r hd" },
      h("div", { class: "k" }),
      skydemon &&
        columnHead("SkyDemon", sourceOf(app, skydemon), known.skydemon, most),
      simbrief &&
        columnHead("SimBrief", planOf(app, simbrief), known.simbrief, most),
    ),
    skydemon ? sideBySide(page, app.room, look) : alone(page),
  );
}

/**
 * @param {string} title
 * @param {string} from
 * @param {import("./mini.js").Known} known
 * @param {number} most
 */
const columnHead = (title, from, known, most) =>
  h(
    "div",
    null,
    h("h2", null, title),
    h("div", { class: "sub" }, from),
    mini(known, most),
  );

/**
 * Where SkyDemon's aircraft is from.
 *
 * @param {App} app
 * @param {Aircraft} aircraft
 */
function sourceOf({ state }, { file }) {
  const from = state.list.files.find(({ id }) => id === file);
  if (!from) {
    return "as kept here";
  }
  return from.kind === "aircraft"
    ? "from your .aircraft file"
    : `from your route ${titleOfFile(state.list, from.id)}`;
}

/**
 * Which plan SimBrief's values are of.
 *
 * @param {App} app
 * @param {SimBriefAircraft} simbrief
 */
const planOf = ({ state }, { file }) =>
  `from its plan ${titleOfFile(state.list, file)}`;

/**
 * The first flight of a file, by its name.
 *
 * @param {import("../planner.d.ts").Listing} list
 * @param {string} file OpenFile.id
 */
function titleOfFile({ flights }, file) {
  const of = flights.find(({ routes }) => routes.some((r) => r.file === file));
  return of?.title ?? "";
}

/**
 * What brings SimBrief's column.
 *
 * @param {App} app
 * @param {Craft} craft
 */
const withoutPlan = (app, { registration, name }) =>
  h(
    "div",
    { class: "missing" },
    h(
      "p",
      { class: "fine" },
      "Import a SimBrief plan made with ",
      nb(registration || name),
      " to see SimBrief's values beside these.",
    ),
    !app.room.big &&
      // Here it is always a sheet: it asks who the pilot is, or says that
      // SimBrief is being asked.
      goes("import", "Import latest SimBrief plan", () => importLatest(app)),
  );

/**
 * What brings SkyDemon's.
 *
 * @param {App} app
 */
const withoutFile = (app) =>
  h(
    "div",
    { class: "missing" },
    h(
      "p",
      { class: "fine" },
      "Is it in SkyDemon already? ",
      app.room.touch
        ? "Share it or a route of it from SkyDemon, and open that here."
        : `Open its file from ${AIRCRAFT_FOLDER}.`,
    ),
    fileLink("open-aircraft", craftFile(app)),
  );

// ---- The ways across, and nothing to show

/**
 * The buttons of a small screen, which open what stands beside the
 * comparison on a big one.
 *
 * @param {App} app
 * @param {AircraftPage} page
 */
function waysAcross(app, page) {
  // Asked anew each time the sheet is drawn, as a tap in it changes it.
  const again = (/** @type {typeof copyPanel} */ panel) => () => {
    const craft = shownOf(app, craftsOf(app));
    const now = craft && pageOf(app, craft);
    return now ? panel(app, now) : null;
  };
  const values = `${counted(page.copy.length, "value")} to copy`;
  const starter = "a starter aircraft";
  return [
    page.skydemon &&
      button(
        "to-simbrief",
        forms("To SimBrief", across("SimBrief")),
        () => app.sheet("To SimBrief", again(copyPanel)),
        {
          main: true,
          small: forms(values, heard(`${page.copy.length} to copy`, values)),
        },
      ),
    canStart(page) &&
      button(
        "to-skydemon",
        forms("To SkyDemon", across("SkyDemon")),
        () => app.sheet("To SkyDemon", again(starterPanel)),
        {
          main: !page.skydemon,
          small: forms(
            starter,
            heard(
              [
                h("span", { class: "who" }, roomy("starter ", "new ")),
                "aircraft",
              ],
              starter,
            ),
          ),
        },
      ),
  ];
}

/**
 * While the page waits, which it says itself, see State.busy.
 *
 * @returns {View}
 */
const waitingView = () => ({
  title: "Aircraft",
  from: "Aircraft",
  main: [],
  acts: [],
});

/**
 * Before there is an aircraft: what it is good for, and how it comes.
 *
 * @param {App} app
 * @returns {View}
 */
function nothingView(app) {
  const open = fileButton("open", "Open SkyDemon files", {
    main: true,
    label: OPEN_FILES,
  });
  const all = { climb: 28, cruise: 17, descent: 14 };
  const cruise = { climb: null, cruise: 18, descent: null };
  return {
    title: "Aircraft",
    from: "Aircraft",
    main: [
      h(
        "section",
        { class: "none-yet" },
        h(
          "div",
          { class: "intro" },
          h("h1", { class: "route" }, "No aircraft yet"),
          h(
            "p",
            { class: "lead" },
            app.room.touch
              ? "Share a route or the aircraft itself from SkyDemon, and open it here."
              : `Open an .aircraft file from ${AIRCRAFT_FOLDER}.`,
            " With the aircraft a route has times, fuel and weights. It stays on this device.",
          ),
        ),
        h(
          "div",
          { class: "pair" },
          tells("SkyDemon's file tells", all, all),
          tells("SimBrief's plan tells", cruise, all),
        ),
        h(
          "div",
          { class: "do" },
          app.room.big && open,
          button(
            "import",
            "Import latest SimBrief plan",
            () => importLatest(app),
            { small: "its aircraft comes along" },
          ),
        ),
      ),
      storedPart(app),
    ],
    acts: app.room.big ? [] : [open],
  };
}

/**
 * @param {string} title
 * @param {import("./mini.js").Known} known
 * @param {import("./mini.js").Known} all
 */
const tells = (title, known, all) =>
  h("div", null, h("h2", null, title), mini(known, highest(all)));
