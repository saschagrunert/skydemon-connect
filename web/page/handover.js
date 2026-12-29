/**
 * The way on from a flight: to SimBrief by a link, to SkyDemon by a file.
 * One button is the one to press; once it was, what was done stands above
 * the one that comes next.
 */

/**
 * @import {
 *   Flight,
 *   Plan,
 *   SimBriefLink,
 *   SkyDemonFile,
 * } from "../planner.d.ts"
 */
/** @import { App, Done } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { h } from "./dom.js";
import { settleTaps } from "./frame.js";
import {
  across,
  button,
  fileButton,
  forms,
  heard,
  nb,
  roomy,
  tick,
} from "./parts.js";
import {
  craftName,
  craftOf,
  departureOf,
  isCounted,
  pickedName,
  picksOf,
  routeOf,
  samePicks,
} from "./picks.js";
import { CallError } from "./planner.js";
import { savedPower } from "./powers.js";
import { importLatest } from "./simbrief.js";
import { cut, isShort, listed, zulu, zuluOfDay } from "./text.js";

/**
 * The buttons of a flight, those of the bar or of a big screen's right
 * column.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child[]}
 */
export function handover(app, flight, plan) {
  const missing =
    !isCounted(plan) &&
    !app.room.big &&
    openCraft(app, flight, !isDone(app, flight, plan));
  return isOfSimBrief(flight, plan)
    ? toSkyDemon(app, flight, plan, missing)
    : toSimBrief(app, flight, plan, missing);
}

/**
 * Whether what is shown is a SimBrief plan, which goes on to SkyDemon.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 */
export const isOfSimBrief = (flight, plan) =>
  routeOf(flight, plan).source === "simbrief";

/**
 * What a new file for SkyDemon would have otherwise than the pilot's: a
 * route has its own file.
 *
 * @param {Plan} plan
 */
const newInFile = ({ changed }) =>
  changed.filter((question) => question !== "route");

/**
 * Whether a file for SkyDemon would be a new one: the pilot has none of a way
 * back the page made either.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 */
export const isNewFile = (flight, plan) =>
  routeOf(flight, plan).wayBack || newInFile(plan).length > 0;

/** Where SkyDemon has its aircraft on a PC. */
export const AIRCRAFT_FOLDER = "Documents, SkyDemon, Aircraft";

/**
 * What a button for an aircraft's file is called: a tablet has no folder of
 * these, and a route shared from SkyDemon brings its aircraft along there as
 * well.
 *
 * @param {App} app
 */
export const craftFile = ({ room }) =>
  room.touch ? "Open a file" : "Open .aircraft file";

/**
 * The button that opens the aircraft a flight lacks, or another one for it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {boolean} [main]
 */
export const openCraft = (app, flight, main) =>
  fileButton("craft-file", craftFile(app), { main, flight: flight.id });

/**
 * Whether the flight as picked was handed over. A file without the aircraft
 * isn't it any more once that is here, and SimBrief has another time once the
 * wind is counted for that.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export function isDone(app, flight, plan) {
  const did = app.flightState(flight.id);
  const isBack = isOfSimBrief(flight, plan);
  const done = isBack ? did.skydemon : did.simbrief;
  return (
    done !== null &&
    samePicks(done.picks, picksOf(plan)) &&
    (isBack || (done.departure ?? null) === departureOf(app, flight, plan)) &&
    (done.whole || !isCounted(plan))
  );
}

// ---- To SimBrief

/**
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Child} missing the button for the aircraft, on a small screen
 */
function toSimBrief(app, flight, plan, missing) {
  const { big } = app.room;
  const quiet = isCounted(plan) && isNewFile(flight, plan);
  const more = quiet ? newFile(app, flight, plan) : null;
  const { simbrief } = app.flightState(flight.id);
  // A big screen says it below the buttons. What was done last leads on.
  const saved = !big && quiet ? savedAs(app, flight, plan) : null;
  const file = saved && saved.at > (simbrief?.at ?? 0) && fileSaid(app, saved);
  const to = simbriefLink(app, flight, plan);
  if (to === null) {
    return [
      file,
      h(
        "div",
        { class: "done" },
        h("p", null, "This route is too long for a link to SimBrief."),
      ),
      missing,
      more,
    ];
  }

  if (simbrief && isDone(app, flight, plan)) {
    return [
      file,
      said(
        "Opened in SimBrief",
        simbrief.at,
        !file && whatNext(app, flight, plan, to),
        again(app, flight, plan, to),
      ),
      missing,
      button(
        "import",
        forms(
          ["Import ", roomy("latest "), "SimBrief plan"],
          heard(["Import", roomy(" plan")], "Import plan"),
        ),
        () => importLatest(app),
        {
          main: isCounted(plan) || !big,
          small:
            !big &&
            forms(
              missing || quiet ? "" : "after you generate it",
              heard([roomy("from "), "SimBrief"], "from SimBrief"),
            ),
        },
      ),
      more,
    ];
  }
  const about = isCounted(plan)
    ? aboutFlight(app, flight, plan, to)
    : { small: big && "the route and its altitude" };
  return [
    file,
    missing,
    button(
      "to-simbrief",
      forms("Plan in SimBrief", across("SimBrief")),
      opens(app, flight, plan),
      { main: isCounted(plan), href: to.url, ...about },
    ),
    more,
  ];
}

/**
 * The link to SimBrief, null for a route too long for one.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function simbriefLink(app, flight, plan) {
  try {
    return (
      app.planner?.ask("simbriefLink", {
        flight: flight.id,
        picks: picksOf(plan),
        air: app.flightState(flight.id).air,
        now: Date.now(),
      }) ?? null
    );
  } catch (error) {
    if (error instanceof CallError && error.problem.code === "link-too-long") {
      return null;
    }
    throw error;
  }
}

/**
 * What a tap on the link does beside opening it: the time to depart is
 * asked anew, as it isn't sent once it is past.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
const opens = (app, flight, plan) => (/** @type {Event} */ event) => {
  const to = simbriefLink(app, flight, plan);
  if (to && event.currentTarget instanceof Element) {
    event.currentTarget.setAttribute("href", to.url);
  }
  app.flightState(flight.id).simbrief = {
    at: Date.now(),
    picks: picksOf(plan),
    name: "",
    whole: true,
    departure: departureOf(app, flight, plan),
  };
  // After the browser followed the link, which this takes away.
  setTimeout(() => showDone(app, "import"));
};

/**
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {SimBriefLink} to
 */
const again = (app, flight, plan, to) =>
  h(
    "a",
    {
      class: "link again",
      "data-do": "to-simbrief",
      href: to.url,
      target: "_blank",
      rel: "noopener noreferrer",
      onclick: opens(app, flight, plan),
    },
    h("span", null, "Again"),
  );

/**
 * What SimBrief plans otherwise than this page, before the pilot goes there:
 * nothing of its own plans.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {boolean} isWindy see hasWindWords in plan.js
 * @returns {string}
 */
export function forSimBrief(app, flight, plan, isWindy) {
  const to = isOfSimBrief(flight, plan)
    ? null
    : simbriefLink(app, flight, plan);
  if (!to) {
    return "";
  }
  const { aircraft } = routeOf(flight, plan);
  const now = Date.now();
  const past = notSent(to, departureOf(app, flight, plan));
  return [
    to.steps && `gets only one altitude: ${to.level}`,
    past !== null &&
      `gets ${zuluOfDay(to.departure ?? now, now)} as departure, not ${zuluOfDay(past, now)}`,
    to.left.includes("aircraft") &&
      (aircraft.registration
        ? "gets the registration only: no type, no fuel"
        : "gets no aircraft and no fuel"),
    isCounted(plan) &&
      (plan.changed.includes("power")
        ? `doesn't get the cruise power: it plans with its own${isWindy ? ", and in its own wind" : ""}`
        : `plans with its own ${craftOf(app, flight, plan).type || "aircraft"}${isWindy ? " and wind" : ""}, so its time and fuel differ`),
  ]
    .filter(Boolean)
    .map((what, i) => `${i === 0 ? "SimBrief" : "It"} ${what}.`)
    .join(" ");
}

/**
 * The flight's departure where SimBrief gets another one, as that is past.
 *
 * @param {SimBriefLink} to
 * @param {number | null} leaves
 */
const notSent = ({ departure, planned }, leaves) =>
  departure === null || planned || departure === leaves ? null : leaves;

/** What SimBrief wasn't told, and so what to do there. */
const LEFT = /** @type {Record<SimBriefLink["left"][number], string>} */ ({
  // Said beside the button, or under the drawing.
  power: "",
  weights: " Fill in fuel and loads: they didn't fit into the link.",
  alternate: " Fill in the alternate: it didn't fit into the link.",
  aircraft: " Pick the aircraft's type there.",
  airfields: " Fill in the airfield without an ICAO code.",
});

/**
 * What to do in SimBrief.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {SimBriefLink} to
 * @returns {Child}
 */
function whatNext(app, flight, plan, to) {
  const craft = craftName(app, flight, plan);
  const past = notSent(to, departureOf(app, flight, plan));
  const time = past === null ? "" : "departure, ";
  return [
    `Check altitude, ${time}people and fuel there.`,
    craft &&
      h("span", null, " If you saved ", nb(craft), " there, its values count."),
    to.left.map((what) => LEFT[what]),
    app.room.big && " Generate the plan, then take it back here.",
  ];
}

// ---- To SkyDemon

/**
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Child} missing the button for the aircraft, on a small screen
 */
function toSkyDemon(app, flight, plan, missing) {
  const { big } = app.room;
  const save = () => saveFile(app, flight, plan);
  const { skydemon } = app.flightState(flight.id);
  if (skydemon && isDone(app, flight, plan)) {
    return [
      fileSaid(app, skydemon),
      missing,
      button("save-file", "Save again", save),
    ];
  }
  const options = {
    main: isCounted(plan),
    ...(isCounted(plan)
      ? aboutFlight(app, flight, plan)
      : {
          small: big
            ? "without aircraft, fuel and people"
            : forms(
                "without aircraft",
                heard(
                  [roomy("without", "no"), " aircraft"],
                  "without aircraft",
                ),
              ),
        }),
  };
  return [missing, button("save-file", saveFor(), save, options)];
}

const saveFor = () =>
  forms("Save for SkyDemon", heard("Save file", "Save file for SkyDemon"));

/**
 * A quiet button beside SimBrief's: what is picked is a new file for
 * SkyDemon, too.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function newFile(app, flight, plan) {
  const save = () => saveFile(app, flight, plan);
  const saved = savedAs(app, flight, plan);
  const names = newInFile(plan).map((question) =>
    cut(pickedName(app, flight, plan, question)),
  );
  if (saved) {
    const file = bare(saved.name);
    const name = app.room.big
      ? saved.name
      : isShort(file)
        ? file
        : names.length > 0
          ? `with ${listed(names)}`
          : "new file";
    const time = zulu(saved.at);
    return button(
      "new-file",
      [tick(), "Saved", forms([" ", h("b", null, time)], "")],
      save,
      {
        class: "quiet",
        small: forms(name, time),
        label: `Saved: ${saved.name}. Once more`,
      },
    );
  }
  const asNew = ", as a new file";
  return button("new-file", saveFor(), save, {
    class: "quiet",
    small:
      names.length === 0
        ? forms(app.room.big ? "as a new file" : "new file", "new file")
        : forms(
            [
              "with ",
              names.flatMap((name, i) => [i > 0 ? ", " : "", nb(name)]),
              h("span", { class: app.room.big ? null : "sr" }, asNew),
            ],
            heard(
              brief(names, "as picked"),
              `with ${names.join(", ")}${asNew}`,
            ),
          ),
  });
}

/**
 * The file saved of the flight as picked, null for none.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export function savedAs(app, flight, plan) {
  const { skydemon } = app.flightState(flight.id);
  return skydemon && samePicks(skydemon.picks, picksOf(plan)) ? skydemon : null;
}

/**
 * Makes the file for SkyDemon and saves it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function saveFile(app, flight, plan) {
  const picks = picksOf(plan);
  /** @type {{ answer: SkyDemonFile, bytes: Uint8Array } | undefined} */
  let made;
  try {
    made = app.planner?.make("skydemon", {
      flight: flight.id,
      picks,
      fields: null,
      goingOnKg: null,
      air: null,
      now: Date.now(),
    });
  } catch (error) {
    app.tell(notMade(error));
    return;
  }
  if (!made) {
    return;
  }
  const { answer, bytes } = made;
  app.save(answer.name, bytes);
  app.flightState(flight.id).skydemon = {
    at: Date.now(),
    picks,
    name: answer.name,
    whole: answer.wholeAircraft,
  };
  savedPower(app, flight.id);
  showDone(app, "save-file");
}

/**
 * Why there is no file.
 *
 * @param {unknown} error
 * @returns {import("./types.d.ts").Notice}
 */
function notMade(error) {
  if (error instanceof CallError && error.problem.code === "changed") {
    return {
      lines: ["The new file didn't read back as picked, so there is none."],
      more: "Save the route in SkyDemon again, and open that one here.",
      ways: [],
    };
  }
  return {
    lines: ["The file couldn't be made."],
    more: `That is a mistake of this page (${String(error)}).`,
    ways: [],
  };
}

/**
 * What was saved, and how it gets into SkyDemon.
 *
 * @param {App} app
 * @param {Done} done
 */
const fileSaid = (app, { at, name, whole }) =>
  said("Saved", at, [
    openSaved(app, h("span", { class: "called" }, bare(name))),
    !whole && ". Without aircraft, fuel and people: set them in SkyDemon.",
  ]);

/**
 * How a file that was saved gets into SkyDemon: a tablet or phone has no
 * folder in SkyDemon to open it from, and on an iPhone or iPad a tap alone
 * doesn't open it there.
 *
 * @param {App} app
 * @param {Child} [file] what it is called
 * @returns {Child[]}
 */
export function openSaved(app, file = "it") {
  if (!app.room.touch) {
    return ["In SkyDemon, open ", file, " from Downloads"];
  }
  return [
    `${whereSaved(app)}, tap `,
    file,
    app.room.apple
      ? ", then the share icon, and choose SkyDemon"
      : " to open it in SkyDemon",
  ];
}

/**
 * Where a tablet or phone has what was saved, to begin a sentence.
 *
 * @param {App} app
 */
export const whereSaved = ({ room }) =>
  room.apple && !room.safari ? "Where it was saved" : "In Downloads";

/** @param {string} name a file's, without its ending as SkyDemon has it */
const bare = (name) => name.replace(/\.flightplan$/, "");

// ---- What both have

/**
 * What was done, and what comes next.
 *
 * @param {string} text
 * @param {number} at
 * @param {Child} next
 * @param {Child} [way]
 */
const said = (text, at, next, way = null) =>
  h(
    "div",
    { class: "done", role: "status" },
    h(
      "p",
      null,
      tick(),
      h("span", null, text, " ", h("b", null, zulu(at))),
      way,
    ),
    next && h("p", { class: "next" }, next),
  );

/**
 * What a button does with the flight, e.g. "EDKB-EDFE, 6,500 ft, D-EXXX",
 * without a long title or one beside a route's name: that is the page's
 * headline anyway. One of two on a phone says what was picked alone, as the
 * other one does, or, of several, what SimBrief doesn't get of them, and the
 * rest to a screen reader.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {SimBriefLink | null} [to] the link, for SimBrief
 * @returns {{ small: Child }}
 */
function aboutFlight(app, flight, plan, to = null) {
  const via = plan.changed.includes("route")
    ? cut(pickedName(app, flight, plan, "route"))
    : "";
  const steps = to?.steps ? `only ${to.level}` : "";
  const isPlain = new Set(plan.flown.levels).size < 2;
  // What SimBrief gets, before what was picked: it may get one altitude of
  // steps that were moved.
  const level =
    steps ||
    (isPlain || plan.changed.includes("altitude") ? plan.flown.name : "");
  const craft = cut(craftName(app, flight, plan));
  // Of what is too long for the button the end is cut: never the altitude
  // that is the only one.
  const isLast = steps && via.length > TINY;
  const parts = [...(isLast ? [level, via] : [via, level]), craft].filter(
    Boolean,
  );
  // Beside both of them the smallest phones have no room for the aircraft.
  const isLess = via && steps;
  const title = isShort(flight.title) && !via ? flight.title : "";
  const full = [
    title && h("span", { class: "who" }, nb(title), ", "),
    parts.map((part, i) =>
      h(
        "span",
        { class: isLess && part === craft ? "who" : null },
        i > 0 && ", ",
        nb(part),
      ),
    ),
  ];

  // SimBrief plans with a power of its own.
  const isOwn = to !== null && plan.changed.includes("power");
  const less = isOwn && `not ${pickedName(app, flight, plan, "power")}`;
  const sent = plan.changed.filter((one) => !isOwn || one !== "power");
  const short =
    steps && String(sent) !== "aircraft"
      ? [roomy("only "), to?.level]
      : sent.length > 0
        ? brief(
            sent.map((one) => cut(pickedName(app, flight, plan, one))),
            less ? (less.length <= TINY ? less : "own power") : "as picked",
          )
        : level || craft;
  const said = [title, ...parts, less].filter(Boolean).join(", ");
  return { small: forms(full, heard(short, said)) };
}

/** How many characters one of two buttons of a phone has room for. */
const TINY = 10;

/**
 * What is picked, for one of two buttons of a phone.
 *
 * @param {string[]} names at least one
 * @param {string} several what it says in place of several, or a long one
 */
const brief = ([name, ...others], several) =>
  others.length === 0 && name.length <= TINY ? name : several;

/**
 * Shows what was done, with the focus on the button that comes next, and
 * with that in view where the bar doesn't stay at the screen's foot.
 *
 * @param {App} app
 * @param {string} next its data-do
 */
function showDone(app, next) {
  settleTaps();
  app.draw();
  const bar = document.querySelector(".bar");
  if (bar && getComputedStyle(bar).position === "static") {
    bar.scrollIntoView({ block: "end" });
  }
  if (document.activeElement === document.body) {
    for (const found of document.querySelectorAll(`[data-do="${next}"]`)) {
      if (found instanceof HTMLElement && found.getClientRects().length > 0) {
        found.focus({ preventScroll: true });
        return;
      }
    }
  }
}
