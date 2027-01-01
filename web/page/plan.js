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
import { isBlown, isInHours, moneyOf, pickOf } from "../draw/scene.js";
import { watchSize } from "../draw/sizes.js";
import { windStatus, windsOf } from "./air.js";
import {
  alternateFact,
  alternateName,
  fitAlternate,
  uncounted,
} from "./alternate.js";
import { PLANNED, answers } from "./answers.js";
import { isLookedAt, some } from "./balance.js";
import { BigProfile, OPENAIP } from "./bigprofile.js";
import { isComing } from "./byitself.js";
import { costCard, costLine } from "./cost.js";
import { fill, find, h, refill } from "./dom.js";
import { closeRoute, isAlone } from "./files.js";
import { fitParts, fuelCard, minimumLine } from "./fuel.js";
import { focusTitle } from "./focus.js";
import { fold, goToPart } from "./fold.js";
import {
  AIRCRAFT_FOLDER,
  forSimBrief,
  handover,
  isDone,
  isOfSimBrief,
  isNewFile,
  openCraft,
  openSaved,
  savedAs,
} from "./handover.js";
import { hoursOf, leaveAt } from "./hours.js";
import { keepAircraft } from "./keep.js";
import {
  fitNames,
  hasRadio,
  legAt,
  legsTable,
  markLeg,
  unnamed,
  writeLeasts,
} from "./legs.js";
import { loadLink } from "./loadsheet.js";
import { MapPart } from "./map.js";
import { notamSpaces, notamsPart } from "./notams.js";
import {
  away,
  classes,
  dot,
  fileInput,
  fileLink,
  forms,
  goes,
  link,
  nb,
  sign,
  tick,
} from "./parts.js";
import { askReports, leaveReports, watchReports } from "./reports.js";
import { OPEN_METEO, fitSky, openDeparture, windPart } from "./windsheet.js";
import { USUAL_CREDIT, creditWords } from "./windwords.js";
import {
  aircraftOf,
  craftName,
  craftOf,
  departureOf,
  landingOf,
  laterIn,
  flightOf,
  isCounted,
  pickedName,
  planOf,
  routeOf,
  picksOf,
  unpick,
} from "./picks.js";
import { CallError, QUESTIONS, airAt, ownPicks } from "./planner.js";
import { unpickPower } from "./powers.js";
import { changeLink } from "./routesheet.js";
import { fitRunways, runwaysLine, runwaysPart } from "./runways.js";
import { pickedAt } from "./runwaysheet.js";
import { sendButton } from "./send.js";
import { sincePart } from "./since.js";
import { runwaysState } from "./state.js";
import { isByLink } from "./store.js";
import {
  clock,
  cut,
  dateOf,
  distance,
  fuel as fuelText,
  listed,
  shortClock,
  unbroken,
  weight as weightText,
  zuluAfter,
  zuluOfDay,
} from "./text.js";
import { terrainLine } from "./terrain.js";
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
import { isTooHeavy, otherMaximum, weightCard } from "./weight.js";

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
      notams: (/** @type {DrawnPicks} */ picks) => {
        const notams = this.#notamsOn(picks);
        this.#warned = JSON.stringify(notams);
        return notams;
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
      JSON.stringify(this.#notamsOn(this.picks)) !== this.#warned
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
          away("https://www.openaip.net", "Frequencies © openAIP"),
          ", not for navigation. On VATSIM the stations online differ.",
        ),
      lacksNames(app, flight, plan) && namesPart(app, flight, plan),
    );
    fill(this.side, this.#sideParts());
    fill(this.runways, runwaysPart(app, flight, plan));
    fill(this.notams, notamsPart(app, flight, plan));
  }

  updateTerrain() {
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
    this.#writeTerrain();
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
    fill(this.limits, limitsPart(app, flight, plan, spaces));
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
    const pick = pickOf(drawn.choices("altitude", picks), picks.altitude);
    const spaces = drawn.spaces(picks);
    return {
      pick,
      ground: drawn.ground(picks),
      air: drawn.air(picks, Math.ceil(pick.minutes ?? 0)),
      spaces: {
        ...spaces,
        spaces: [...spaces.spaces, ...this.#notamsOn(picks)],
      },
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
    const some = isAll ? notes : notes.slice(0, few);
    const more = link("more-notes", `${notes.length - few} more`, () => {
      this.#allNotes = true;
      this.app.draw();
    });
    const runways = this.#runwaysNote();
    if (notes.length === 0 && !runways) {
      return null;
    }
    return h(
      "div",
      { class: "notes" },
      runways,
      some.map(({ text, check }, i) =>
        h(
          "p",
          null,
          dot(check ? "amber" : "open"),
          h(
            "span",
            null,
            unbroken(text),
            !isAll && i === few - 1 && [" ", more],
          ),
        ),
      ),
    );
  }

  /**
   * The line of the runways, above the notes, see runwaysLine.
   *
   * @returns {Child}
   */
  #runwaysNote() {
    const { app, plan } = this;
    // A phone has a tile for it, where its aircraft is known.
    if (
      isCounted(plan)
        ? !app.room.big
        : !plan.fields.some(({ sums }) => sums.ends[0]?.needM)
    ) {
      return null;
    }
    const { text, less, least, mark } = runwaysLine(
      plan,
      (field) =>
        field.dry || (field.hint !== "" && pickedAt(app, field).state === ""),
    );
    return h(
      "p",
      { class: "strip-line" },
      mark ? dot(mark) : runwaysState(plan) === "ok" && tick(),
      h(
        "span",
        null,
        forms(app.room.tablet ? text : brief(text), brief(less)),
        h("span", { class: "tiny" }, brief(least)),
      ),
      goes("to-runways", "Runways", () => goToPart("runways")),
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
      big && h("div", { class: "sends" }, sendButton(app)),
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

/**
 * What the note of the runways says in the one line of a phone: "EDKB 90 m
 * too short. EDFE tight.", and of several only which: "EDKB and EDEL too
 * short." The section below has by how much. What it says of the crosswind
 * stays, see runwaysLine.
 *
 * @param {string} text
 */
function brief(text) {
  const lacking = / is [\d,]+ m too short\. ?/;
  const parts = text.split(lacking);
  const rest = /** @type {string} */ (parts.pop());
  const short =
    parts.length > 1
      ? `${listed(parts)} too short. `
      : text.slice(0, text.length - rest.length).replace(" is ", " ");
  return short + rest.replace(/ (?:is|are) (?=(?:tight|too short)\.)/, " ");
}

/** How many notes are shown of many. */
const FEW = 2;

/** What a note of a SimBrief plan may only confirm: that its aircraft, its
 * power, its loads and its alternate were taken, as the page shows anyway. */
const SHOWN = new Set(["aircraft", "cruise", "fuel", "alternate"]);

// ---- The head

/**
 * The title, which may break after the first airfield.
 *
 * @param {Flight} flight
 * @returns {Child}
 */
function breaking({ title, from, to }) {
  return from.coded && to.coded && title === `${from.id}-${to.id}`
    ? [`${from.id}-`, h("wbr"), to.id]
    : title;
}

/**
 * Where the flight goes, by the names of its airfields, behind what it is
 * from: "" where one has none.
 *
 * @param {Flight} flight
 */
const namesOf = ({ from, to }) =>
  from.name && to.name && h("span", { class: "far" }, `, ${fromTo(from, to)}`);

/**
 * E.g. "Takeoff 14:00Z, landing 14:36Z" and "74 NM, VFR, via GIESN", below
 * the button of the forecast for then with what that has, and what SimBrief
 * itself has for a plan of its own, and the alternate, which a big screen has
 * beside this.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Child} only what stands before it on a phone
 * @param {boolean} inHours see isInHours
 */
function factsPart(app, flight, plan, only, inHours) {
  const route = routeOf(flight, plan);
  const own = simbriefFigures(flight, plan, inHours);
  const departure = departureWords(app, flight, plan);
  return h(
    "div",
    { class: "facts" },
    h(
      "div",
      { class: "line" },
      only,
      route.offBlocks !== null && departure,
      h(
        "p",
        { class: "trail" },
        distance(plan.flown.dist),
        h("span", { class: "rules" }, `, ${route.rules}`),
        plan.changed.includes("route") &&
          app.room.big &&
          `, ${viaWords(pickedName(app, flight, plan, "route"))}`,
      ),
      // A route without a time gets one with the forecast: behind the rest,
      // which stays where it is.
      route.offBlocks === null && departure,
      paperPart(app, flight, plan),
    ),
    isCounted(plan) && windPart(app, flight, plan),
    own.length > 0 &&
      h(
        "p",
        { class: "its" },
        `SimBrief plans ${listed(own)}, with its ${withWords(flight, plan)}`,
      ),
    !app.room.big && alternateFact(plan, route, flight.fuelUnit),
  );
}

/**
 * What only a sheet of paper needs, as nobody sees there when it was printed:
 * the date of the flight, and since when its forecast is known.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function paperPart(app, flight, plan) {
  const at = departureOf(app, flight, plan);
  const winds = windsOf(app, flight.id);
  return (
    at !== null &&
    h(
      "p",
      { class: "paper" },
      dateOf(at),
      winds && `, forecast got ${zuluOfDay(winds.got, at)}`,
    )
  );
}

/**
 * When the flight leaves and lands: a SkyDemon route has its takeoff, a
 * SimBrief plan the time off blocks. With a wind it is the time that is for.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function departureWords(app, flight, plan) {
  const at = departureOf(app, flight, plan);
  if (at === null) {
    return null;
  }
  const now = Date.now();
  const [when, hour] = zuluOfDay(at, now).split(", ");
  const lands = landingOf(app, flight, plan);
  const words = [
    isOfSimBrief(flight, plan)
      ? [
          h("span", { class: "called" }, "Off blocks"),
          // Where there is no room for that, see fitDeparture.
          h("span", { class: "off", "aria-hidden": "true" }, "Off"),
          "\u00a0",
        ]
      : [sign("takeoff"), h("span", { class: "sr" }, "Takeoff\u00a0")],
    h(
      "span",
      { class: "time" },
      when,
      hour && h("span", { class: "hour" }, `, ${hour}`),
    ),
  ];
  return h(
    "p",
    { class: "leaves" },
    isCounted(plan)
      ? h(
          "button",
          {
            type: "button",
            "data-do": "leaves",
            "aria-haspopup": "dialog",
            onclick: () => openDeparture(app),
          },
          words,
        )
      : words,
    lands !== null && landingPart(zuluAfter(lands, at, now)),
  );
}

/** @param {ReturnType<typeof zuluAfter>} time */
const landingPart = ({ words, isNext }) =>
  h(
    "span",
    { class: "lands" },
    h("span", { class: "sr" }, ", landing\u00a0"),
    sign("landing"),
    words,
    isNext && h("span", { class: "sr" }, " the next day"),
  );

/**
 * The name of a route within a sentence: "via GIESN", "direct", or that of
 * its file, which may be any word.
 *
 * @param {string} name
 */
const viaWords = (name) =>
  /^(via |direct\b|route )/.test(name) ? name : `route ${name}`;

/**
 * What SimBrief's figures have and the page's don't: with its own way also the
 * procedures whose points it doesn't tell, which make that longer.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 */
function withWords(flight, plan) {
  const { nm, procedures } = routeOf(flight, plan).simbrief ?? {};
  return listed([...((nm && procedures) || []), "wind"]);
}

/**
 * SimBrief's own way, time and fuel of a plan of its own, as far as it has
 * them, and the way only where it isn't the route's.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {boolean} inHours
 */
function simbriefFigures(flight, plan, inHours) {
  const { nm, minutes, trip } = routeOf(flight, plan).simbrief ?? {};
  return [
    nm ? distance(nm) : "",
    typeof minutes === "number" ? clock(minutes, inHours) : "",
    typeof trip === "number" ? fuelText(trip, flight.fuelUnit) : "",
  ].filter(Boolean);
}

/**
 * Where a flight goes, both of whose airfields have a name.
 *
 * @param {Airfield} from
 * @param {Airfield} to
 */
const fromTo = (from, to) =>
  from.id === to.id
    ? `round flight from ${from.name}`
    : `${from.name} to ${to.name}`;

/**
 * What the time of a flight as planned is: SkyDemon's own, but not that of a
 * SimBrief plan, nor of another aircraft or power than the route's, which is
 * only this page's. In the wind it is what it would be without.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {boolean} inHours see isInHours
 * @returns {Child}
 */
function basisWords(flight, plan, inHours) {
  if (plan.still) {
    const time = shortClock(plan.still.minutes, inHours);
    // Less than an hour beside a time in hours keeps its unit.
    const still = inHours ? time : time.replace(/ min$/, "");
    // A phone has no room for all of it behind hours, nor a small one ever.
    const inside = h("span", { class: inHours ? "mins" : "ample" }, " in");
    // The narrowest has one line for it, which behind hours has less room.
    return [
      nb(still),
      inside,
      h("span", { class: "windless" }, " still\u00a0air"),
      inHours && h("span", { class: "calm" }, " calm"),
    ];
  }
  if (!flight.known || isOfSimBrief(flight, plan)) {
    return "in still air";
  }
  return flight.otherPower ? `at ${cut(plan.picks.power)}` : PLANNED;
}

/**
 * The way back to the plan: of a flight counted with another aircraft than
 * its own first to that one as planned, then to none. Its place is kept
 * while nothing is picked, or a pick would move the drawing: on a phone
 * beside the title, as the line of the aircraft has no room for it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
const undo = (app, flight, plan) =>
  link(
    "undo",
    "Back to the plan",
    () => {
      unpickPower(app, flight.id);
      if (!flight.known && plan.changed.length > 1) {
        const { aircraft } = plan.picks;
        app.flightState(flight.id).picks = { aircraft };
      } else {
        unpick(app, flight.id);
      }
      app.draw();
    },
    plan.changed.length > 0 ? "" : "unseen",
  );

/**
 * The aircraft: another one is picked in the drawing.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function craftLine(app, flight, plan) {
  const { id, name, registration } = craftOf(app, flight, plan);
  const { list, example } = app.state;
  const own = flight.known ? null : namedCraft(flight, plan);
  const isOther = aircraftOf(list, flight.planned.aircraft)?.kept === "other";
  const filling = fillingWords(plan);
  return h(
    "div",
    { class: "craft" },
    h(
      "p",
      null,
      // The first to go where a line has no room for all.
      h("bdi", { class: classes(registration && filling && "model") }, name),
      name && registration && " ",
      nb(registration, filling),
    ),
    // On a big screen the line has room for all, and nothing is behind it but
    // what the device keeps, which it would push into the next one.
    (app.room.big ? plan.changed.length > 0 || isOther : app.room.tablet) &&
      undo(app, flight, plan),
    own &&
      h(
        "p",
        { class: "other" },
        "Planned for ",
        own,
        flight.unknown === "cruise"
          ? ", which has no cruise in SkyDemon."
          : ", which isn't here.",
      ),
    isOther &&
      !example &&
      h(
        "p",
        {
          // Its place is kept, or picking another one would move the page.
          class: classes("other", id !== flight.planned.aircraft && "unseen"),
        },
        "This device keeps it with other values. ",
        // Those of the tab of a link are kept with the tab.
        !isByLink() &&
          link("keep-these", "Keep these values instead", () => {
            void keepAircraft(app, id);
          }),
      ),
  );
}

/**
 * What is in the tanks where that isn't the route's fuel, as in another
 * aircraft: the figures are of that. The fuel's card says how much.
 *
 * @param {Plan} plan
 */
const fillingWords = ({ changed, fuel }) =>
  changed.includes("aircraft") && fuel
    ? { route: "", picked: "", usual: ", usual fuel", full: ", full tanks" }[
        fuel.from
      ]
    : "";

/**
 * What to tell of a flight, what to check first, without what the box for
 * its missing aircraft says, and what the page shows anyway.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Note[]}
 */
function notesOf(flight, plan) {
  const said = isCounted(plan) ? null : missingNote(flight, plan);
  const isShown = (/** @type {Note} */ { code, check }) =>
    !check && SHOWN.has(code) && isOfSimBrief(flight, plan);
  const notes = [...maximumNote(plan), ...plan.notes].filter(
    // That of the runways has a line of its own.
    (note) => note !== said && note.code !== "runway" && !isShown(note),
  );
  return notes.sort((a, b) => Number(b.check) - Number(a.check));
}

/**
 * Which aircraft SimBrief planned with, where none here is it.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 */
const missingNote = ({ unknown }, { notes }) =>
  unknown === "cruise" ? null : notes.find(({ code }) => code === "aircraft");

/**
 * What to check where SimBrief's aircraft may weigh more, or less. The Go
 * part has a longer note of its own where they are far apart.
 *
 * @param {Plan} plan
 * @returns {Note[]}
 */
function maximumNote({ weight, notes }) {
  if (notes.some(({ code }) => code === "weight")) {
    return [];
  }
  const other = weight && otherMaximum(weight);
  return weight?.maxKg && other
    ? [
        {
          code: "weight",
          text: `SimBrief's maximum is ${weightText(other)}, yours ${weightText(weight.maxKg)}`,
          check: true,
        },
      ]
    : [];
}

/**
 * What is missing for time and fuel, what brings it, and which aircraft
 * here can stand in for it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function needBox(app, flight, plan) {
  const others = flight.questions.includes("aircraft")
    ? (app.planner?.choices(flight, "aircraft", picksOf(plan)) ?? [])
    : [];
  // SimBrief's plan has its own time and fuel, so that is only to know.
  const isKnown = flight.unknown !== "cruise" && isOfSimBrief(flight, plan);
  return h(
    "div",
    { class: classes("need", isKnown && "plain") },
    h(
      "div",
      null,
      h(
        "p",
        null,
        dot(isKnown ? "open" : "amber"),
        h("span", null, needWords(app, flight, plan)),
      ),
      others.length > 0 &&
        h(
          "p",
          { class: "or" },
          h("span", null, "Or count it with"),
          others.map(({ id, name }) =>
            link("count-" + id, nameBeside(app, flight, plan, id, name), () => {
              app.pick("aircraft", id);
              app.draw();
              focusTitle();
            }),
          ),
        ),
    ),
    app.room.big && openCraft(app, flight, !isDone(app, flight, plan)),
  );
}

/**
 * What to call an aircraft that can stand in for the missing one: one of the
 * same registration but another type by that, as it isn't the missing one.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {string} id Aircraft.id
 * @param {string} name Choice.name
 */
function nameBeside({ state }, flight, plan, id, name) {
  const { registration } = routeOf(flight, plan).aircraft;
  const other = aircraftOf(state.list, id);
  return registration !== "" &&
    other?.registration.toUpperCase() === registration.toUpperCase()
    ? other.name || name
    : name;
}

/**
 * Which aircraft is missing, and where the pilot finds it: on a PC in its
 * file, on a tablet by sharing it or any route of it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
function needWords({ room }, flight, plan) {
  const craft = namedCraft(flight, plan);
  if (flight.unknown === "cruise") {
    return [
      craft || "The aircraft",
      " has no cruise speed and burn in SkyDemon. Fill them in there, then ",
      room.touch
        ? "share the route or the aircraft again, and open it here."
        : `open its file from ${AIRCRAFT_FOLDER}.`,
    ];
  }
  if (isOfSimBrief(flight, plan)) {
    return craft
      ? [craft, " isn't here: its file brings time, fuel and weight."]
      : "The aircraft's file brings time, fuel and weight.";
  }
  const who = craft
    ? ["The route is for ", craft, ", which isn't here yet."]
    : "The route doesn't say which aircraft it is for.";
  return [
    who,
    " For time, fuel and weight, ",
    room.touch
      ? `share ${craft ? "this" : "your"} aircraft or a route of it from SkyDemon, and open it here.`
      : `open ${craft ? "its" : "your aircraft's"} file from ${AIRCRAFT_FOLDER}.`,
  ];
}

/**
 * What the route calls its aircraft, "" for nothing.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
function namedCraft(flight, plan) {
  const { name, registration } = routeOf(flight, plan).aircraft;
  return registration
    ? [nb(registration), name && [", ", h("bdi", null, name)]]
    : name && h("bdi", null, name);
}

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
 * Whether what is said of a flight is that of one with a forecast: also while
 * that is on its way, so that nothing moves for it.
 *
 * @param {App} app
 * @param {Flight} flight
 */
const hasWindWords = (app, flight) =>
  app.flightState(flight.id).air !== null || isComing(flight.id);

/**
 * What the figures don't have in them, what nobody has checked, and whose the
 * weather is: folded but for what isn't checked, but on a big screen.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Spaces | null} spaces
 */
const limitsPart = (app, flight, plan, spaces) =>
  fold(app, "limits", {
    tag: "div",
    of: "limits",
    head: (open) =>
      !app.room.big && open(uncheckedWords(app, flight, plan, spaces)),
    more: limitsWords(app, flight, plan, spaces),
  });

/**
 * What nobody has checked.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Spaces | null} spaces
 * @returns {Child}
 */
function uncheckedWords(app, flight, plan, spaces) {
  const isKnown = spaces?.known === true && spaces.gaps.length === 0;
  const isPartly = spaces?.known === true && spaces.spaces.length > 0;
  const balance = uncheckedBalance(app, flight, plan);
  return [
    "Not checked: ",
    balance && [balance, ", "],
    isCounted(plan) &&
      plan.fields.some(({ sums }) => !sums.ends[0]?.needM) &&
      "runways, ",
    // The ground, and the obstacles known, are no check of what stands on it.
    plan.terrain.highest === null ? "terrain" : "obstacles",
    !isKnown && (isPartly ? ", airspace on a part of the way" : ", airspace"),
    ".",
    // Nor is that a check.
    isKnown && " Airspace: a hint.",
  ];
}

/**
 * What the figures don't have in them.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Spaces | null} spaces
 * @returns {Child}
 */
function limitsWords(app, flight, plan, spaces) {
  // With the reserves the alternate is counted, too, or a note tells of it.
  const isNeeded = plan.flown.needed !== null;
  const route = routeOf(flight, plan);
  const { alternate } = route;
  // Else it is what opens this.
  const unchecked = app.room.big
    ? uncheckedWords(app, flight, plan, spaces)
    : "";
  const isWindy = app.flightState(flight.id).air !== null;
  const isWindyNext = hasWindWords(app, flight);
  const left = [
    !isNeeded && "reserve",
    ...uncounted(plan.flown).map(({ brief }) => brief),
    // What the drawing's last line has no room for in the wind.
    isWindyNext ? "the last 1,000\u00a0ft" : "circuit",
  ];
  const checks = isCounted(plan)
    ? [
        `Not counted: ${left.filter(Boolean).join(", ")}`,
        !isNeeded &&
          alternate && [", alternate ", nb(alternateName(alternate))],
        ". ",
        unchecked,
        " SkyDemon's own figures decide.",
      ]
    : unchecked;
  // A big screen has it at the button.
  const others = app.room.big
    ? ""
    : forSimBrief(app, flight, plan, isWindyNext);
  const models = isWindy ? creditWords(plan.fields) : USUAL_CREDIT;
  const credit = isWindyNext && [
    " ",
    h("br", { class: "apart" }),
    h(
      "span",
      { class: !isWindy && "unseen" },
      "Weather data by ",
      away(OPEN_METEO, "Open-Meteo.com"),
      // A name like ICON-D2 stays on one line.
      models.split(/(ICON-\w+)/).map((some, i) => (i % 2 ? nb(some) : some)),
    ),
  ];
  return [
    // What the drawing has no room for, see #fit.
    h("p", { class: "reads" }),
    checks,
    Boolean(spaces?.spaces.length) && [
      " Airspace by ",
      away(OPENAIP, "openAIP"),
      ", without NOTAMs.",
    ],
    credit,
    // The space is for paper, which has them in one paragraph.
    others && [" ", h("br"), others],
  ];
}

/**
 * Whose balance isn't checked: "balance" for the flight's own, or, of the
 * choices beside it, e.g. "balance of D-EYYY", as their rows don't tell it.
 * Null where all are.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
function uncheckedBalance(app, flight, plan) {
  const { planner } = app;
  if (plan.balance?.state === "unknown" || isBlown(plan.flown)) {
    return "balance";
  }
  // As the drawing has it, see sceneOf: in still air no departure is asked for.
  const { question: asked, air } = app.flightState(flight.id);
  const question =
    (asked === "departure" && !air ? null : asked) ??
    flight.questions[0] ??
    null;
  // At another time it is as balanced.
  if (!planner || !question || question === "departure" || !isCounted(plan)) {
    return null;
  }
  const names = planner
    .choices(flight, question, picksOf(plan))
    .filter(({ balance }) => balance === "unknown")
    .map(({ name }) => cut(name));
  return names.length > 0 ? ["balance of ", nb(some(names))] : null;
}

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

// ---- What depends on the room

/**
 * Has the title in the largest of its two sizes that has room for it.
 *
 * @param {HTMLElement} head
 */
function fitTitle(head) {
  const title = head.querySelector("h1");
  if (!title) {
    return;
  }
  title.classList.remove("less");
  const line = parseFloat(getComputedStyle(title).lineHeight);
  if (
    title.offsetHeight > line * 1.5 ||
    title.scrollWidth > title.clientWidth + 1
  ) {
    title.classList.add("less");
  }
}

/**
 * Has the line of the runways in fewer words where they need more lines than
 * are kept free for it, see .strip-line in style/answers.css.
 *
 * @param {HTMLElement} head
 */
function fitLine(head) {
  const line = head.querySelector(".strip-line");
  const words = line?.querySelector("span");
  if (!line || !words) {
    return;
  }
  const all = ["less", "least"];
  line.classList.remove(...all);
  const high = parseFloat(getComputedStyle(words).lineHeight);
  const free = parseFloat(getComputedStyle(line).minHeight) || high;
  for (const less of all) {
    if (
      words.scrollWidth <= words.clientWidth &&
      words.offsetHeight <= free + high / 2
    ) {
      return;
    }
    line.classList.add(less);
  }
}

/**
 * Has the words below the drawing follow its last line, which moves with
 * the number of its choices, though the drawing's height doesn't.
 *
 * @param {HTMLElement} draw
 * @param {HTMLElement} limits
 */
function followDrawing(draw, limits) {
  limits.style.marginTop = "";
  const foot = draw.querySelector(".fd-foot");
  if (!foot) {
    limits.style.marginTop = "8px";
    return;
  }
  const room =
    limits.getBoundingClientRect().top - foot.getBoundingClientRect().bottom;
  limits.style.marginTop = `${Math.min(1, 3 - Math.round(room))}px`;
}

/**
 * Has the line say when the flight lands, and what the time of departure is of
 * in a word, where that leaves the line's rest beside it: else first not the
 * landing, which a screen reader still says, then "Off" alone, for both, and
 * on a phone the line without its rules, then without the hour of another
 * week's day, so that the drawing begins at one height for any departure. A
 * large text may have it below all the same, and then in full, as may a
 * SimBrief plan, whose line says more: its hour stays. The landing does only
 * where a line has room for it.
 *
 * @param {HTMLElement} head
 * @param {boolean} big
 */
function fitDeparture(head, big) {
  const line = head.querySelector(".line");
  if (!line) {
    return;
  }
  const parts = [...line.children].filter((part) => !part.matches(".paper"));
  const [first] = parts;
  const last = parts[parts.length - 1];
  const isTooWide = () =>
    parts.some(
      (part) =>
        part.getBoundingClientRect().right >
        line.getBoundingClientRect().right + 1,
    );
  const isWrapped = () =>
    last.scrollWidth > last.clientWidth + 1 ||
    last.getBoundingClientRect().top >
      first.getBoundingClientRect().bottom - 1 ||
    isTooWide();
  const lands = line.querySelector(".lands")?.classList;
  const forms = big ? 1 : line.querySelector(".only") ? 2 : 3;
  const all = ["short", "ruleless", "hourless"].slice(0, forms);
  line.classList.remove(...all);
  lands?.remove("sr");
  if (isWrapped()) {
    lands?.add("sr");
  }
  for (const less of all) {
    if (!isWrapped()) {
      return;
    }
    line.classList.add(less);
  }
  if (isWrapped()) {
    line.classList.remove(...all);
    lands?.remove("sr");
    lands?.toggle("sr", isTooWide());
  }
}

/** What starts below a small screen's bar rather than being cut by it. */
const BLOCKS = [".log", ".side"];
/** Of how much of one there is to see it stays, cut, px: a card's title. */
const PEEK = 64;

/**
 * Has the bar at a small screen's foot leave no strip of a block, as long
 * as the page isn't scrolled: such a block starts below it. One of which
 * more is seen stays where it is, and shows that the page goes on.
 *
 * @param {App} app
 * @param {HTMLElement} page
 */
function keepBlocksWhole({ room }, page) {
  const bar = document.querySelector(".bar");
  const blocks = BLOCKS.flatMap(
    (name) =>
      /** @type {HTMLElement | null} */ (page.querySelector(name)) ?? [],
  );
  if (room.big || !bar || window.scrollY > 8) {
    return;
  }
  const line = bar.getBoundingClientRect().top;
  for (const block of blocks) {
    block.style.marginTop = "";
    // Of the legs only their head: the table may well be cut.
    const words = block.matches(".log") ? block.querySelector("h2") : block;
    const { top, bottom } = (words ?? block).getBoundingClientRect();
    if (top < line && top > line - PEEK && bottom > line - 6) {
      const margin = parseFloat(getComputedStyle(block).marginTop);
      const down = line + 14 - block.getBoundingClientRect().top;
      block.style.marginTop = `${margin + down}px`;
    }
  }
}
