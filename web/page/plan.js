/**
 * The plan page: a flight, its answers, the drawing to compare its choices
 * in, its legs, its fuel and weight, its runways, and the way on.
 */

/**
 * @import {
 *   Air,
 *   Airfield,
 *   Choice,
 *   Flight,
 *   Note,
 *   Plan,
 *   PlanPoint,
 *   Question,
 *   Spaces,
 *   TripTotals,
 * } from "../planner.d.ts"
 */
/** @import { Around } from "../draw/profile.js" */
/** @import { Asked, Drawing, DrawnFlight, DrawnPicks, Money, Place } from "../draw/types.d.ts" */
/** @import { App, View } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Planner } from "./planner.js" */

import { mount } from "../draw.js";
import { mountGravity } from "../draw/balance.js";
import { clamp } from "../draw/geometry.js";
import { isInHours, moneyOf, pickOf } from "../draw/scene.js";
import { watchSize } from "../draw/sizes.js";
import { windStatus } from "./air.js";
import { alternateFact, fitAlternate } from "./alternate.js";
import { answers } from "./answers.js";
import { isLookedAt } from "./balance.js";
import { BigProfile } from "./bigprofile.js";
import { isComing } from "./byitself.js";
import { costCard, costLine } from "./cost.js";
import { fill, find, h, refill } from "./dom.js";
import { closeRoute, isAlone } from "./files.js";
import { hasFolder } from "./folder.js";
import { fitParts, fuelCard, minimumLine } from "./fuel.js";
import {
  IN_SIM,
  firstToSim,
  forSimBrief,
  handover,
  isDone,
  isNewFile,
  isOfSimBrief,
  openSaved,
  savedAs,
} from "./handover.js";
import { hoursOf, leaveAt } from "./hours.js";
import {
  fitNames,
  hasRadio,
  legAt,
  legsTable,
  markLeg,
  unnamed,
  writeLeasts,
} from "./legs.js";
import { hasWindWords, limitsPart } from "./limits.js";
import { loadLink } from "./loadsheet.js";
import { MapPart } from "./map.js";
import { needBox } from "./needbox.js";
import {
  activeAsOf,
  activeSpaces,
  activityKey,
  notamSpaces,
  notamsPart,
  notamsSource,
} from "./notams.js";
import { dot, fileInput, fileLink, link } from "./parts.js";
import {
  craftName,
  flightOf,
  isCounted,
  laterIn,
  planOf,
  routeOf,
} from "./picks.js";
import {
  fitDeparture,
  fitLine,
  fitTitle,
  followDrawing,
  keepBlocksWhole,
} from "./planfit.js";
import {
  basisWords,
  breaking,
  craftLine,
  factsPart,
  namesOf,
  undo,
} from "./planhead.js";
import { CallError, QUESTIONS, airAt, ownPicks } from "./planner.js";
import { firstNotes, groundNote, notesOf, runwaysNote } from "./plannotes.js";
import { askReports, leaveReports, watchReports } from "./reports.js";
import { changeLink } from "./routesheet.js";
import { fitRunways, runwaysPart } from "./runways.js";
import { sendButton } from "./send.js";
import { sincePart } from "./since.js";
import { sourcesPart } from "./sources.js";
import { groundState } from "./state.js";
import { terrainLine } from "./terrain.js";
import { listed, unbroken } from "./text.js";
import { tilesPart } from "./tiles.js";
import {
  fitFlights,
  flightClose,
  flightsPart,
  goingOn,
  sourceOf,
  tripTotals,
} from "./trip.js";
import { wayBack } from "./wayback.js";
import { isTooHeavy, weightCard } from "./weight.js";
import { fitSky } from "./windsheet.js";

/**
 * The page of the flight in the state, which must be open.
 *
 * @param {App} app
 * @returns {View}
 */
export function planView(app) {
  const page = new PlanPage(app);
  return {
    title: page.flight.title,
    get from() {
      return sourceOf(app, page.flight);
    },
    main: [page.element],
    get acts() {
      return app.room.big ? [] : handover(app, page.flight, page.plan);
    },
    shown: () => page.shown(),
    update: () => page.update(),
    updateTerrain: () => page.updateTerrain(),
    gone: () => page.gone(),
  };
}

/** What a flight without a question is asked for, as the drawing has it. */
const ALTITUDE = /** @type {Question[]} */ (["altitude"]);

class PlanPage {
  /** The drawing, null until the page is there to draw in. */
  #drawing = /** @type {Drawing | null} */ (null);
  /** The flight, the question and the picks the drawing has. */
  #drawn = "";
  /** The flight in its aircraft's envelope, once there is one to draw. */
  #gravity = /** @type {ReturnType<typeof mountGravity> | null} */ (null);
  /** The wind it has. */
  #air = /** @type {Air | null} */ (null);
  /** Which version of the departures to compare it has, see Planner.hours. */
  #hoursAnew = 0;
  /** The figures of its trip, null for a flight alone. */
  #totals = /** @type {TripTotals | null} */ (null);
  /** Ends what sees the page change its width, e.g. as a tablet is turned. */
  #stopSizes = /** @type {(() => void) | null} */ (null);
  /** Whether all notes are shown on a small screen. */
  #allNotes = false;
  /** Whether the flight's times are in hours, as in the drawing. */
  #inHours = false;
  /** How its costs are written there, null for none. */
  #money = /** @type {Money | null} */ (null);
  /** The rates, the prices and the currency the drawing has. */
  #costs = "";
  /** The profile opened large, while it is. */
  #large = /** @type {BigProfile | null} */ (null);
  /** The ceilings the drawing has, and the areas of NOTAMs. */
  #capped = "";
  #warned = "";

  /** @param {App} app */
  constructor(app) {
    this.app = app;
    this.flight = this.#open();
    this.plan = this.#planned();
    this.big = app.room.big;

    this.head = h("section", { class: "head" });
    // Kept, too: it says what became of the wind.
    this.said = h("p", { class: "sr", "aria-live": "polite" });
    // Kept, so that a screen reader says what a pick changes.
    this.answers = h("div", { class: "nums", "aria-live": "polite" });
    this.draw = h("div", { class: "draw" });
    this.limits = h("div");
    this.terrain = h("div", { class: "over-ground" });
    this.ruler = h("span", { class: "ruler", "aria-hidden": "true" });
    this.map = new MapPart(app);
    this.legs = h("section", { class: "log" });
    this.side = h("aside", { class: "side" });
    this.runways = h("section", {
      class: "runways",
      "data-part": "runways",
    });
    this.notams = h("section", { class: "notams", "data-part": "notams" });
    this.sends = h("section", { class: "sends" }, !this.big && sendButton(app));
    this.sources = h("section", { class: "sources" });
    // Kept, so that a pick moves the flight in it.
    this.envelope = h("div");
    this.element = h(
      "div",
      { class: "plan" },
      this.said,
      this.head,
      h(
        "section",
        { class: "hero", "aria-label": "The flight" },
        this.draw,
        // Its words go on the drawing's own, see followDrawing.
        this.limits,
        this.terrain,
        this.ruler,
      ),
      this.map.element,
      this.legs,
      this.side,
      this.runways,
      this.notams,
      this.sends,
      this.sources,
    );
    this.#write();
  }

  /** The flight in the state. */
  #open() {
    const { list, flight } = this.app.state;
    const found = flightOf(list, flight);
    if (!found) {
      throw new Error("no flight " + flight);
    }
    return found;
  }

  /** All its figures, with those of its trip, which are asked for once. */
  #planned() {
    const { app, flight } = this;
    this.#totals = tripTotals(app, flight);
    return planOf(app, flight, this.#totals);
  }

  /** What the pilot did with the flight. */
  get did() {
    return this.app.flightState(this.flight.id);
  }

  /**
   * What is picked, as the drawing takes it: an altitude this route has as
   * its own, or can't be moved to, is still a pick for the other routes. The
   * departure is the one counted.
   */
  get picks() {
    const departure = this.did.air?.departure.toString();
    return { ...this.plan.picks, ...this.did.picks, departure };
  }

  /**
   * The departures to compare, null in still air.
   *
   * @param {DrawnPicks} picks
   */
  #hours(picks) {
    const { app, flight } = this;
    const { route = flight.planned.route } = picks;
    const later = laterIn(this.#totals, flight.id, route);
    return hoursOf(app, flight, ownPicks(picks), later?.takeoffKg ?? null);
  }

  /**
   * Picks a choice of the drawing's.
   *
   * @param {Asked} question
   * @param {string} id Choice.id
   */
  #pick(question, id) {
    if (question !== "departure") {
      this.app.pick(question, id);
    } else if (leaveAt(this.app, this.flight, this.#hours(this.picks), id)) {
      // The drawing has it in that air already, see DrawnPicks.
      this.#air = this.did.air;
    } else {
      this.#drawn = "";
      return;
    }
    this.#drawn = this.#key();
  }

  /** Draws the flight, once there is a place to draw in. */
  shown() {
    const { planner } = this.app;
    if (!planner) {
      return;
    }
    this.#drawing = mount(this.draw, this.#drawnFlight(planner), {
      question: this.did.question ?? undefined,
      picks: this.picks,
      // The drawing has it by now, and the rest of the page takes longer
      // than that: it follows once the pick is seen.
      onPick: (question, id) => {
        this.#pick(question, id);
        this.app.drawSoon();
      },
      onQuestion: (question) => {
        this.did.question = question;
        this.#drawn = this.#key();
        this.app.drawSoon();
      },
      onProbe: (place) => this.#point(place),
      onOpen: () => this.#openLarge(),
      // Not in the example, which the pilot's own files would close.
      adds: this.app.state.example
        ? undefined
        : (label) => fileInput("add-file", label, this.flight.id),
    });
    this.#drawn = this.#key();
    this.#showBalance();
    this.map.shown();
    this.#fit();
    // Of the ruler, not of the drawing: that changes its own height as it
    // hears of a width, which a browser takes for a loop. In the next frame,
    // when the drawing is done with it.
    this.#stopSizes = watchSize(this.ruler, () =>
      requestAnimationFrame(() => this.#fit()),
    );
    watchReports(this.app, this.runways);
    void document.fonts.ready.then(() => this.#fit());
  }

  gone() {
    leaveReports(this.app);
    this.#stopSizes?.();
    this.map.gone();
    this.#drawing?.destroy();
    this.#drawing = null;
    this.#gravity?.destroy();
    this.#gravity = null;
  }

  /** Draws the flight's balance, where that is known. */
  #showBalance() {
    const { balance } = this.plan;
    if (balance?.envelope) {
      this.#gravity ??= mountGravity(this.envelope);
      this.#gravity.show({ ...balance, envelope: balance.envelope });
    }
  }

  /**
   * The flight as the drawing takes it. One whose own aircraft isn't here
   * is drawn by its miles alone, as the box above has the aircraft to count
   * it with. Counted, it is as any other, but for what it is compared with:
   * the same aircraft with all else as planned.
   *
   * @param {Planner} planner
   * @returns {DrawnFlight}
   */
  #drawnFlight(planner) {
    const { flight } = this;
    const { air } = this.did;
    this.#air = air;
    this.#costs = this.#rates();
    const counted = planner.drawn(flight, air, this.app.currency);
    const hours = (isCounted(this.plan) && this.#hours(this.picks)) || null;
    // Once they are asked for, as that is when they are found to be others.
    this.#hoursAnew = planner.hoursAnew;
    /** @type {(questions: Question[]) => Asked[]} */
    const withHours = (questions) =>
      hours && hours.choices.length > 1
        ? [...(questions.length > 0 ? questions : ALTITUDE), "departure"]
        : questions;
    /** @type {DrawnFlight} */
    const drawn = {
      ...counted,
      questions: withHours(flight.questions),
      choices: (question, picks) =>
        question === "departure"
          ? ((this.#hours(picks) ?? hours)?.choices ?? [])
          : counted.choices(question, picks),
      ceilings: () => {
        const ceilings = this.#ceilings();
        this.#capped = JSON.stringify(ceilings);
        return ceilings;
      },
      spaces: (picks, isPlain = false) =>
        isPlain ? counted.spaces(picks) : this.#active(picks),
      notams: (/** @type {DrawnPicks} */ picks) => {
        this.#warned = JSON.stringify(this.#warnedOf(picks));
        return this.#notamsOn(picks);
      },
    };
    if (flight.known) {
      return drawn;
    }
    const questions = flight.questions.filter((one) => one !== "aircraft");
    if (!isCounted(this.plan)) {
      return { ...drawn, questions };
    }
    const { aircraft } = this.plan.picks;
    const hasPower =
      planner.choices(flight, "power", { aircraft }, air).length > 1;
    return {
      ...drawn,
      known: true,
      questions: withHours(
        QUESTIONS.filter(
          (one) =>
            flight.questions.includes(one) || (one === "power" && hasPower),
        ),
      ),
      choices: (question, picks) => {
        // The drawing also asks without picks, for what to compare with.
        const all = { aircraft: this.plan.picks.aircraft, ...picks };
        const list = drawn.choices(question, all);
        // The planned route's row is the one marked, whichever is picked.
        const there = { ...all, route: flight.planned.route };
        const isPlan = QUESTIONS.every((one) => {
          const [asked, planned] = [all[one], flight.planned[one]];
          return (
            one === question ||
            one === "aircraft" ||
            (asked ?? planned) === planned ||
            // Of one it doesn't have, as an altitude of another route.
            (one !== "route" &&
              pickOf(drawn.choices(one, there), asked).id === planned)
          );
        });
        // Nor is a departure planned in it, as no route is of it.
        return isPlan && question !== "aircraft" && question !== "departure"
          ? withPlan(list)
          : list;
      },
      air: (picks, minutes) => drawn.air({ aircraft, ...picks }, minutes),
    };
  }

  /** Shows what changed, or returns false where all is to be made anew. */
  update() {
    const { app } = this;
    const flight = this.#open();
    const isOther =
      flight !== this.flight ||
      this.did.air !== this.#air ||
      this.#rates() !== this.#costs;
    const wasCounted = isCounted(this.plan);
    const before = this.#hoursAnew;
    this.flight = flight;
    this.plan = this.#planned();
    if (app.room.big !== this.big || isCounted(this.plan) !== wasCounted) {
      return false;
    }
    this.#write();
    const key = this.#key();
    const isAnew = isOther || this.#hoursAnew !== before;
    if (this.#drawing && app.planner && (isAnew || key !== this.#drawn)) {
      this.#drawn = key;
      this.#drawing.update({
        flight: isAnew ? this.#drawnFlight(app.planner) : undefined,
        question: this.did.question ?? undefined,
        picks: this.picks,
      });
    } else if (
      JSON.stringify(this.#ceilings()) !== this.#capped ||
      JSON.stringify(this.#warnedOf(this.picks)) !== this.#warned
    ) {
      // Without a stop to the line on its way, or to what is read out.
      this.#drawing?.updateGround();
    }
    this.#large?.draw();
    this.#showBalance();
    this.#fit();
    return true;
  }

  /**
   * The areas of the NOTAMs on the way with these picks.
   *
   * @param {DrawnPicks} picks
   */
  #notamsOn(picks) {
    const { app, flight, plan, did } = this;
    const air = airAt(did.air, picks);
    return notamSpaces(app, flight, plan, ownPicks(picks), air);
  }

  /**
   * The airspace on the way with these picks, with which of it is active.
   *
   * @param {DrawnPicks} picks
   */
  #active(picks) {
    const { app, flight, plan, did } = this;
    const [own, air] = [ownPicks(picks), airAt(did.air, picks)];
    if (!app.planner) {
      throw new Error("no Go part");
    }
    const spaces = app.planner.spaces(flight, own, air);
    return activeSpaces(app, flight, plan, own, air, spaces);
  }

  /**
   * What the drawing shows of EasyVFR's.
   *
   * @param {DrawnPicks} picks
   */
  #warnedOf(picks) {
    const { app, flight, plan, did } = this;
    const [own, air] = [ownPicks(picks), airAt(did.air, picks)];
    return [
      this.#notamsOn(picks),
      this.#active(picks).spaces.map(({ asks, told }) => [asks, told]),
      activityKey(app, flight, plan, own, air),
    ];
  }

  /** What the costs are counted by. */
  #rates() {
    const { rates, prices } = this.app.mine();
    return JSON.stringify([rates, prices, this.app.currency]);
  }

  /**
   * The ceilings of the METAR and the TAF that count, see DrawnFlight: they may
   * come after all else, or be other ones for another landing. Of an airfield
   * whose elevation isn't known nobody can say where one is.
   *
   * @returns {[number | null, number | null]}
   */
  #ceilings() {
    const { fields, points } = this.plan;
    /** @type {(role: "from" | "to", point?: PlanPoint) => number | null} */
    const over = (role, point) =>
      (point?.fieldFt ?? null) === null
        ? null
        : (fields.find((one) => one.role === role)?.sky.ceilingFt ?? null);
    return [over("from", points[0]), over("to", points[points.length - 1])];
  }

  /** What the drawing shows of the flight. */
  #key() {
    const { question, picks, air } = this.did;
    return JSON.stringify([question, picks, air]);
  }

  /** Writes all but the drawing. */
  #write() {
    const { app, flight, plan, big } = this;
    refill(this.said, windStatus(flight.id));
    const drawn = app.planner && this.#drawnFlight(app.planner);
    this.#inHours = drawn !== null && isInHours(drawn, this.picks);
    this.#money = drawn && moneyOf(drawn, this.picks);
    // Loads change neither its time nor what it costs.
    const isPlan = plan.changed.every((one) => one === "loads");
    refill(
      this.answers,
      (isCounted(plan) || big) &&
        answers(
          app,
          plan.flown,
          isPlan ? null : (plan.planned?.minutes ?? null),
          flight.fuelUnit,
          basisWords(flight, plan, this.#inHours),
          this.#inHours,
          minimumLine(app, plan, flight.fuelUnit),
          costLine(
            app,
            plan.flown,
            isPlan ? null : (plan.planned?.cost ?? null),
            this.#money,
          ),
        ),
    );
    fill(this.head, this.#headParts());
    // In still air for the moment: paler, until those of the forecast come.
    this.answers.classList.toggle(
      "waits",
      isComing(flight.id) && this.did.air === null,
    );
    // Before what says that they are on their way: the map's line, and the
    // runways' part.
    askReports(app, flight, plan);
    this.#writeTerrain();
    fill(
      this.legs,
      h(
        "div",
        { class: "over" },
        h("h2", null, "Legs"),
        changeLink(app, flight, plan),
        wayBack(app, flight, plan),
        routeClose(app, flight, plan),
        flightClose(app, flight, "shut-low", "this flight"),
      ),
      legsTable(app, flight, plan, this.#inHours, (nm) => {
        this.#drawing?.probe(nm);
        this.map.point(nm);
      }),
      hasRadio(plan) &&
        h(
          "p",
          { class: "fine radio-by" },
          "Frequencies: not for navigation. On VATSIM the stations online differ.",
        ),
      lacksNames(app, flight, plan) && namesPart(app, flight, plan),
    );
    fill(this.side, this.#sideParts());
    fill(this.runways, runwaysPart(app, flight, plan));
    this.#writeNotams();
    fill(
      this.sources,
      sourcesPart(
        app,
        flight,
        plan,
        this.did.air !== null,
        notamsSource(app, flight, plan),
      ),
    );
  }

  updateTerrain() {
    const before = groundState(this.plan);
    try {
      this.plan = this.#planned();
      this.#drawing?.updateGround();
      this.#large?.draw();
    } catch (error) {
      // Closed already for files that are being opened: once they are, the
      // page is drawn with them, and their ground.
      if (error instanceof CallError && error.problem.code === "gone") {
        return;
      }
      throw error;
    }
    if (groundState(this.plan) !== before) {
      // Its first note, see groundNote.
      fill(this.head, this.#headParts());
    }
    this.#writeTerrain();
    // The areas there may need the airspace, or the ground below them.
    this.#writeNotams();
    writeLeasts(this.legs, this.plan.points);
    this.#fit();
  }

  /**
   * Writes what is known of the ground, on the map, too, and has the rest of it
   * loaded.
   */
  #writeTerrain() {
    const { app, flight, plan } = this;
    app.fetchTerrain(plan.terrain.files);
    const spaces = this.#spaces();
    app.fetchAirspace(spaces?.files ?? []);
    this.map.show(flight, plan);
    fill(this.terrain, terrainLine(plan, flight.fuelUnit));
    // Without the ground nobody has checked that either.
    fill(
      this.limits,
      limitsPart(
        app,
        flight,
        plan,
        spaces,
        notamsSource(app, flight, plan) !== null,
        activeAsOf(app, flight, plan, ownPicks(this.picks), this.did.air),
      ),
    );
  }

  #writeNotams() {
    const { app, flight, plan, picks, did } = this;
    fill(this.notams, notamsPart(app, flight, plan, ownPicks(picks), did.air));
  }

  /** Opens the profile large. */
  #openLarge() {
    this.#large = new BigProfile(
      this.app,
      this.flight,
      () => this.#around(),
      () => {
        this.#large = null;
      },
    );
  }

  /**
   * The flight as picked, and what is around it, for the large profile.
   *
   * @returns {Around}
   */
  #around() {
    const { planner } = this.app;
    if (!planner) {
      throw new Error("no Go part");
    }
    const drawn = this.#drawnFlight(planner);
    const { picks } = this;
    const altitudes = drawn.choices("altitude", picks);
    const pick = pickOf(altitudes, picks.altitude);
    const spaces = drawn.spaces(picks);
    // Only here is there room for their names, so only now are they loaded.
    const { files, peaks } = planner.peaks(this.flight, ownPicks(picks));
    this.app.fetchPeaks(files);
    return {
      pick,
      others: altitudes.filter((choice) => choice !== pick),
      ground: drawn.ground(picks),
      air: drawn.air(picks, Math.ceil(pick.minutes ?? 0)),
      spaces: {
        ...spaces,
        spaces: [...spaces.spaces, ...this.#notamsOn(picks)],
      },
      peaks,
    };
  }

  /** The airspace on its way, null before the Go part runs. */
  #spaces() {
    const { app, flight, did } = this;
    return app.planner?.spaces(flight, ownPicks(this.picks), did.air) ?? null;
  }

  /** @returns {Child[]} */
  #headParts() {
    const { app, flight, plan, big } = this;
    const { tablet } = app.room;
    // A phone has the way back to the plan beside the title, see undo, and
    // this before the facts, short enough for them to stay on one line.
    const only =
      flight.simulatorOnly &&
      h("span", { class: "only" }, tablet ? "Simulator only" : "Sim only");
    return [
      h("div", { class: "src" }, sourceOf(app, flight), namesOf(flight)),
      h(
        "div",
        { class: "name" },
        h("h1", { class: "route" }, breaking(flight)),
        tablet ? only : isCounted(plan) && undo(app, flight, plan),
      ),
      factsPart(app, flight, plan, !tablet && only, this.#inHours),
      // Below the time, too, where the answers stand in the same lines.
      big && alternateFact(plan, routeOf(flight, plan), flight.fuelUnit),
      isCounted(plan)
        ? craftLine(app, flight, plan)
        : needBox(app, flight, plan),
      flightsPart(app, flight, this.#totals),
      this.#notes(notesOf(flight, plan)),
      (isCounted(plan) || big) && this.answers,
      isCounted(plan) && sincePart(app, flight, plan),
      isCounted(plan) && !big && tilesPart(app, flight, plan),
    ];
  }

  /**
   * What to tell beside the figures: of many few at first, so that the
   * drawing isn't pushed away. A phone has those to check, or one.
   *
   * @param {Note[]} notes
   */
  #notes(notes) {
    const checks = notes.filter(({ check }) => check).length;
    const few = this.app.room.tablet ? FEW : clamp(checks, 1, FEW);
    const isAll = this.#allNotes || notes.length <= FEW;
    const { app, flight, plan } = this;
    const ground = notes.length > 0 && groundNote(app, plan);
    // In as many lines as without it.
    const lines = (isAll ? notes.length : few) - Number(Boolean(ground));
    const some = this.#allNotes ? notes : notes.slice(0, lines);
    const rest = notes.length - some.length;
    const more = link("more-notes", `${rest} more`, () => {
      this.#allNotes = true;
      this.app.draw();
    });
    const first = firstNotes(app, flight, plan);
    const runways = runwaysNote(app, flight, plan);
    if (notes.length === 0 && !runways && first.length === 0) {
      return null;
    }
    /** @type {[string, "red" | "amber" | "open"][]} */
    const said = some.map(({ text, check }) => [
      text,
      check ? "amber" : "open",
    ]);
    if (ground) {
      said.unshift([ground, "red"]);
    }
    return h(
      "div",
      { class: "notes" },
      runways,
      first,
      said.map(([text, mark], i) =>
        h(
          "p",
          null,
          dot(mark),
          h(
            "span",
            null,
            unbroken(text),
            rest > 0 && i === said.length - 1 && [" ", more],
          ),
        ),
      ),
    );
  }

  /** @returns {Child[]} */
  #sideParts() {
    const { app, flight, plan, big } = this;
    const change = changeWords(flight, plan);
    // Once, on the first card that asks for it.
    const isHeavy = isTooHeavy(plan.weight);
    const isOut = isLookedAt(plan.balance);
    const goesOn = goingOn(app, flight, plan, this.#totals);
    const cards = [
      fuelCard(app, plan, {
        unit: flight.fuelUnit,
        craft: craftName(app, flight, plan),
        change: isHeavy || isOut ? "" : change,
        load: loadLink(app, plan, "fuel"),
        route: routeOf(flight, plan),
        inHours: this.#inHours,
        isWindy: this.did.air !== null,
        goingOn: goesOn,
      }),
      (plan.fuel || plan.weight) &&
        weightCard(app, plan, {
          unit: flight.fuelUnit,
          picture: this.envelope,
          change,
          load: loadLink(app, plan, "weight"),
          inHours: this.#inHours,
          goingOn: goesOn,
        }),
    ];
    return [
      big && h("div", { class: "go" }, handover(app, flight, plan)),
      big &&
        h(
          "p",
          { class: "slot" },
          afterSaving(app, flight, plan),
          [
            forSimBrief(app, flight, plan, hasWindWords(app, flight)),
            hint(app, flight, plan),
          ]
            .filter(Boolean)
            .join(" "),
        ),
      big &&
        h(
          "div",
          { class: "sends" },
          firstToSim(app, flight, plan),
          sendButton(app),
        ),
      (plan.fuel || plan.weight || plan.flown.needed) &&
        h(
          "div",
          { class: "cards" },
          // What a pick brings makes the fuel's higher or lower: last on a big
          // screen, or it would move the other. Whether it is enough stands
          // above, below what is left.
          big ? cards.reverse() : cards,
          costCard(app, flight, plan, this.#money, this.#inHours),
        ),
    ];
  }

  /**
   * Marks the leg of the place the drawing reads out, and it on the map.
   *
   * @param {Place | null} place
   */
  #point(place) {
    markLeg(this.legs, legAt(this.plan, place));
    this.map.point(place?.nm ?? null);
  }

  /** Sets what depends on how much room the words take. */
  #fit() {
    if (!this.element.isConnected) {
      return;
    }
    fitTitle(this.head);
    fitDeparture(this.head, this.big);
    fitSky(this.head);
    fitAlternate(this.head);
    fitLine(this.head);
    fitFlights(this.head);
    fitNames(this.legs);
    fitParts(this.side);
    fitRunways(this.runways);
    refill(find(".reads", this.limits), this.#drawing?.unsaid ?? "");
    followDrawing(this.draw, this.limits);
    keepBlocksWhole(this.app, this.element);
  }
}

/** Lists with the planned choice marked, by the list, see withPlan. */
const marked = /** @type {WeakMap<Choice[], Choice[]>} */ (new WeakMap());

/**
 * A list whose planned choice is what the others are compared with: the
 * same one each time, as the drawing tells rows apart by what they are.
 *
 * @param {Choice[]} list
 */
function withPlan(list) {
  const known = marked.get(list);
  if (known) {
    return known;
  }
  const all = list.map((choice) =>
    choice.planned ? { ...choice, plan: true } : choice,
  );
  marked.set(list, all);
  return all;
}

/** How many notes are shown of many. */
const FEW = 2;

// ---- Below the drawing, and beside it

/**
 * Closes the route picked of several, above its legs: null for a flight of
 * one, and for one of a file with others.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function routeClose(app, flight, plan) {
  const route = routeOf(flight, plan);
  return (
    flight.routes.length > 1 &&
    !app.state.example &&
    isAlone(app, route) &&
    link("close-route", "Close this route", () => closeRoute(app, route))
  );
}

/**
 * How the waypoints get their names, with the way to open what has them.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function namesPart(app, flight, plan) {
  const file = routeOf(flight, plan).file;
  const several =
    (app.state.list.files.find(({ id }) => id === file)?.routes ?? 1) > 1;
  return h(
    "div",
    { class: "fine nameless" },
    h(
      "p",
      null,
      "SkyDemon's .flightplan has no names for its waypoints. ",
      several
        ? "Export each of its routes as GPX, too: SkyDemon exports only the one selected."
        : "Export the route as GPX, too.",
    ),
    fileLink("open-names", several ? "Open the .gpx files" : "Open the .gpx"),
  );
}

/**
 * Whether a route of the pilot's from SkyDemon has waypoints without a name
 * that its .gpx may have: not where that was opened and has none either.
 * Airfields come from the places the page loads.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
const lacksNames = ({ state }, flight, plan) =>
  !state.example &&
  !isOfSimBrief(flight, plan) &&
  unnamed(state, plan.points).some(
    ({ kind, nameless }) => kind !== "Aerodrome" && !nameless,
  );

/**
 * What to do about too much weight or too little fuel of a plan of SimBrief's:
 * of any other the cards lead to it, see loadLink.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 */
const changeWords = (flight, plan) =>
  isOfSimBrief(flight, plan)
    ? "Change people, cargo or fuel in SimBrief, then import the plan again."
    : "";

/**
 * What comes next once what is picked was saved beside the way to SimBrief,
 * null where nothing was.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
function afterSaving(app, flight, plan) {
  const saved = savedAs(app, flight, plan);
  if (saved?.inFolder) {
    return hasFolder(app) ? `${IN_SIM} ` : null;
  }
  return saved && !isOfSimBrief(flight, plan) && isNewFile(flight, plan)
    ? [openSaved(app, "it", saved.shared), ". "]
    : null;
}

/**
 * What else a pick is good for, "" where it is said already.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function hint(app, flight, plan) {
  if (
    !isCounted(plan) ||
    isOfSimBrief(flight, plan) ||
    isNewFile(flight, plan) ||
    isDone(app, flight, plan)
  ) {
    return "";
  }
  const names = /** @type {Partial<Record<Question, string>>} */ ({
    altitude: "altitude",
    power: "power",
    aircraft: "aircraft",
  });
  const some = flight.questions.flatMap((question) => names[question] ?? []);
  const picks =
    some.length > 0
      ? `Pick another ${listed(some).replace(" and ", " or ")}, or change`
      : "Change";
  return `${picks} the loading, and it can be saved here as a new file for SkyDemon.`;
}
