/**
 * The aircraft page: each aircraft in SkyDemon beside the one in SimBrief,
 * what differs between them, and the ways across.
 */

/** @import { Aircraft, AircraftPage, SimBriefAircraft } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { App, View } from "./types.d.ts" */

import { mountCorners } from "../draw/balance.js";
import { limitsPart } from "./balance.js";
import { alone, isEmpty, sideBySide } from "./compare.js";
import { copyPanel } from "./copy.js";
import { h } from "./dom.js";
import { OPEN_FILES } from "./files.js";
import { AIRCRAFT_FOLDER, craftFile } from "./handover.js";
import { highest, knownOf, mini } from "./mini.js";
import {
  across,
  button,
  fileButton,
  fileLink,
  forms,
  heard,
  link,
  nb,
  roomy,
} from "./parts.js";
import { flightOf } from "./picks.js";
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
  return {
    title: "Aircraft",
    from: keeping.text,
    main: [
      headPart(app, crafts, craft, page),
      h(
        "div",
        { class: "air" },
        comparison(app, craft, page, limitsPart(page.balance, envelope)),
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
      if (balance?.envelope) {
        drawing = mountCorners(envelope, {
          ...balance,
          envelope: balance.envelope,
        });
      }
    },
    gone: () => drawing?.destroy(),
  };
}

/**
 * Whether a starter aircraft can come of the plan: not beside one.
 *
 * @param {AircraftPage} page
 */
const canStart = ({ skydemon, simbrief }) =>
  simbrief !== null && !skydemon?.simulatorOnly;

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
 * The comparison of a craft, null before the Go part runs. Without a plan it
 * is as the flight shown has it, where that flies this one.
 *
 * @param {App} app
 * @param {Craft} craft
 */
const pageOf = ({ planner, state }, { id, aircraft }) =>
  planner &&
  planner.ask("aircraft", {
    ...(aircraft ? { aircraft: id, file: "" } : { aircraft: "", file: id }),
    flight: flightOf(state.list, state.flight)?.id ?? "",
    picks: state.flights[state.flight]?.picks ?? {},
  });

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
  const [title, facts] = titleOf(page);
  // A plan has no name for it, and alone it has the headline.
  const name = craft.name || (page.simbrief?.type ?? "");
  const model = name === title && craft.registration ? "" : name;
  const who = [
    model && h("bdi", null, model),
    model && " ",
    nb(craft.registration),
  ];
  return h(
    "section",
    { class: "head air-head" },
    h("div", { class: "src" }, text, big && act),
    several && chips(app, crafts, craft),
    h(
      "div",
      { class: "name" },
      h("h1", { class: "route" }, title),
      craft.aircraft?.simulatorOnly &&
        h("span", { class: "only" }, "Simulator only"),
    ),
    !big &&
      h(
        "div",
        { class: "craft" },
        several
          ? h("p", { class: "facts" }, capital(facts))
          : h("p", null, who),
        act,
      ),
    (big || !several) &&
      h(
        "p",
        { class: "facts" },
        // Of several, the chips say which one it is.
        big && !several ? [who, ": ", facts] : capital(facts),
      ),
    more && h("p", { class: "keeping" }, more),
  );
}

/** @param {string} text */
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * What there is to say of the comparison: in large, and beside it. With
 * nothing to compare it is the aircraft's name: a pilot may well have it in
 * SimBrief without a plan of it here.
 *
 * @param {AircraftPage} page
 * @returns {[string, string]}
 */
export function titleOf({ skydemon, simbrief, rows, balance }) {
  const count = (/** @type {string} */ state) =>
    rows.filter((row) => row.state === state).length;
  if (skydemon && !simbrief) {
    const { name, type, registration } = skydemon;
    return [
      name || type || registration,
      "no SimBrief plan to compare with yet",
    ];
  }
  if (!skydemon) {
    return [
      "Only from SimBrief",
      `${counted(rows.filter((row) => row.simbrief.length > 0).length, "value")} of its plan`,
    ];
  }
  const [different, same] = [count("different"), count("same")];
  const empty = rows.filter((row) => isEmpty(row, balance)).length;
  const own = count("only-skydemon") - empty;
  const others = [
    same > 0 && `${same} ${same === 1 ? "is" : "are"} the same`,
    count("unknown") > 0 && `${count("unknown")} only one of them knows`,
    own > 0 && `${own} SimBrief has no ${own === 1 ? "field" : "fields"} for`,
    empty > 0 && `${empty} still empty in SkyDemon`,
  ];
  return [
    different === 0
      ? "Nothing differs"
      : different === 1
        ? "1 value differs"
        : `${different} values differ`,
    others.filter(Boolean).join(", "),
  ];
}

/**
 * The aircraft to choose from. Of two versions of one, as opened and as
 * kept, each says which it is.
 *
 * @param {App} app
 * @param {Craft[]} crafts
 * @param {Craft} shown
 */
const chips = (app, crafts, shown) =>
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
 * @param {App} app
 * @param {Craft} craft
 * @param {AircraftPage} page
 * @param {Child} limits what stands below the balance limits
 */
function comparison(app, craft, page, limits) {
  const { skydemon, simbrief, rows } = page;
  const known = {
    skydemon: knownOf(rows, "skydemon"),
    simbrief: knownOf(rows, "simbrief"),
  };
  const most = highest(known.skydemon, known.simbrief);
  const both = skydemon && simbrief;
  return h(
    "section",
    { class: both ? "cmp" : "cmp one" },
    h(
      "div",
      { class: "r hd" },
      h("div", { class: "k" }),
      skydemon &&
        columnHead("SkyDemon", sourceOf(app, skydemon), known.skydemon, most),
      simbrief &&
        columnHead("SimBrief", planOf(app, simbrief), known.simbrief, most),
    ),
    both
      ? sideBySide(page, app.room, limits)
      : alone(page, skydemon ? "skydemon" : "simbrief", limits),
    !simbrief && withoutPlan(app, craft),
    !skydemon && withoutFile(app),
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
      link("import", "Import latest SimBrief plan", () => importLatest(app)),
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
