// The flight by the clock: its line in the sky, and below it, as rows on the
// same minutes, the choices of one question, each with its fuel. The page gives
// a flight and what is picked, and gets what the pilot picks.
//
//   draw/scene.js     what is shown: the choices, the pick, the plan
//   draw/frame.js     where everything stands, which no pick changes, and
//                     how long the clock is
//   draw/options.js   the choices, as rows (rows.js) or as keys (keys.js)
//   draw/control.js   the questions, of HTML
//   draw/sky.js       the pick's line with its points, the other lines
//   draw/hills.js     the ground below it
//   draw/slopes.js    where the climb and the descent are near to that
//   draw/daylight.js  the night behind it
//   draw/clouds.js    and the clouds
//   draw/spaces.js    the airspace on the way
//   draw/wind.js      the wind on the lines, and beside the choices
//   draw/labels.js    all words around it, see the files it imports
//   draw/shape.js     the line on its way from one pick to the next
//   draw/readout.js   a place along the flight, read out
//   draw/pointing.js  the mouse, the finger and the keys on the sky
//   draw/picking.js   and on the choices and the control
//
// The page needs draw.css beside it. All names, e.g. of a pilot's file, get
// into the page as the text of an element, never as HTML.

/** @import { Choice, DrawnAir, Ground, Spaces } from "./planner.d.ts" */
/**
 * @import {
 *   Asked,
 *   Box,
 *   Drawing,
 *   DrawnFlight,
 *   DrawnPicks,
 *   DrawnSpaces,
 *   Frame,
 *   Options,
 *   Place,
 *   PointName,
 *   Scene,
 *   Shape,
 *   WordBox,
 * } from "./draw/types.d.ts"
 */
/** @import { Gap } from "./draw/altitudes.js" */
/** @import { Places } from "./draw/places.js" */

import { altitudeGaps } from "./draw/altitudes.js";
import { burnElement } from "./draw/captions.js";
import {
  ceilingElements,
  cloudElements,
  cloudWords,
  zeroElements,
} from "./draw/clouds.js";
import { controlElements, fitAdd } from "./draw/control.js";
import { darkWords, nightElements, turnElements } from "./draw/daylight.js";
import { atDistance, blockAt, blocks, lasts } from "./draw/flight.js";
import {
  cornerOf,
  frameOf,
  isNarrow,
  setSpan,
  textScale,
} from "./draw/frame.js";
import { clamp, crosses, grown, linesThrough, meets } from "./draw/geometry.js";
import { hillElements } from "./draw/hills.js";
import { labelsOf, sentenceStart } from "./draw/labels.js";
import { pointNames } from "./draw/names.js";
import {
  blockNote,
  markAround,
  markPick,
  optionBoxes,
  optionElements,
} from "./draw/options.js";
import { listenToChoices, listenToControl } from "./draw/picking.js";
import { gapElement } from "./draw/places.js";
import { listenToPlot } from "./draw/pointing.js";
import { pointerElements, readingAt, readoutWords } from "./draw/readout.js";
import { QUESTIONS, everyList, isLow, pickOf, sceneOf } from "./draw/scene.js";
import { between, perNM, shapeOf, spotsOf } from "./draw/shape.js";
import { lowElements, lowWords } from "./draw/slopes.js";
import { edgeElements, spaceElements, spaceWords } from "./draw/spaces.js";
import {
  SYMBOL_RADIUS,
  belowElements,
  farFrom,
  hairline,
  otherElements,
  placesOf,
  symbolScale,
  wayElements,
  withLine,
} from "./draw/sky.js";
import { legWinds } from "./draw/legwinds.js";
import { weatherWords } from "./draw/weather.js";
import { watchSize } from "./draw/sizes.js";
import { stageOf } from "./draw/stage.js";
import { forgetWidths, setAttributes, svg, through } from "./draw/svg.js";
import { clockOf, isWindy, windElements } from "./draw/wind.js";
import { plain } from "./draw/words.js";

/** The air without a forecast, and without the aircraft. */
const NO_AIR = /** @type {DrawnAir} */ ({
  dark: [],
  turns: [],
  clouds: [],
  zero: { nm: [], ft: [] },
});

/** As long as nobody knows of any airspace. */
const NO_SPACES = /** @type {DrawnSpaces} */ ({
  files: [],
  known: false,
  gaps: [],
  spaces: [],
  worst: null,
});

/** How long the line takes from one pick to the next, ms. */
const MOVES = 250;
/** How near the mouse is to a line it is on, px, and how far from the pick's. */
const ON_LINE = 6;
const OFF_PICK = 9;
/** How far the bar to point at goes up from its words' line, px. */
const BAR_WORDS = 14;

/**
 * Draws a flight into an element of the page, which it takes for its own.
 *
 * @param {HTMLElement} el
 * @param {DrawnFlight} flight
 * @param {Options} [options]
 * @returns {Drawing}
 */
export function mount(el, flight, options = {}) {
  const view = new View(el, flight, options);
  return {
    update: (change) => view.update(change),
    updateGround: () => view.updateGround(),
    probe: (nm) => view.probe(nm),
    get height() {
      return view.height;
    },
    get unsaid() {
      return view.unsaid;
    },
    destroy: () => view.destroy(),
  };
}

class View {
  /** @type {Scene} */
  #scene;
  /** @type {Frame} */
  #frame;
  /** The pick's line as it stands, null without the aircraft. */
  #shape = /** @type {Shape | null} */ (null);
  /** The place read out, px from the left. */
  #probed = /** @type {number | null} */ (null);
  /** The block of the fuel it is in, see blockAt. */
  #block = -1;
  #names = /** @type {PointName[]} */ ([]);
  #gaps = /** @type {Gap[]} */ ([]);
  #ground = /** @type {Ground} */ ({ nm: [], ft: [], hills: [] });
  #air = NO_AIR;
  #spaces = NO_SPACES;
  /** The ceilings at the start and the end, ft above the sea. */
  #ceilings = /** @type {(number | null)[]} */ ([]);
  /** The points with a symbol. */
  #full = /** @type {Set<number>} */ (new Set());
  /** The words in the sky, and how to read the figures, at the foot. */
  #labels = /** @type {ReturnType<typeof labelsOf> | null} */ (null);
  #animation = 0;
  #width = 0;
  /** What #lows was as it was drawn last. */
  #low = "";

  /**
   * @param {HTMLElement} el
   * @param {DrawnFlight} flight
   * @param {Options} options
   */
  constructor(el, flight, options) {
    this.flight = flight;
    this.options = options;
    this.question = options.question;
    /** @type {DrawnPicks} */
    this.picks = { ...options.picks };
    this.stage = stageOf(el);
    this.stopTimer = this.#listen();
    this.#scene = sceneOf(this.flight, this.question, this.picks);
    this.#frame = this.#layout();
    this.#draw();

    // Its own width, and the size of the reader's text.
    this.stopSizes = watchSize(this.stage.ruler, () => {
      const px = el.clientWidth;
      if (px !== this.#width || textScale(px) !== this.#frame.scale) {
        this.redraw();
      }
    });
    void document.fonts.ready.then(this.#measureAnew);
    if (document.readyState !== "complete") {
      // The page's styles may come later than its scripts, and without them
      // there are no fonts to wait for.
      addEventListener(
        "load",
        () => void document.fonts.ready.then(this.#measureAnew),
        { once: true },
      );
    }
  }

  /** Draws all anew, by the fonts there are now. */
  #measureAnew = () => {
    forgetWidths();
    // Not once it is taken out of the page.
    if (this.stage.picture.isConnected) {
      this.redraw();
    }
  };

  get height() {
    return this.#frame.height * this.#frame.scale;
  }

  get unsaid() {
    return this.#frame.keys ? (this.#labels?.note ?? "") : "";
  }

  destroy() {
    this.stopSizes();
    document.removeEventListener("pointerdown", this.#pressedElsewhere);
    cancelAnimationFrame(this.#animation);
    this.stopTimer();
    const { el } = this.stage;
    el.replaceChildren();
    el.classList.remove(
      ...[...el.classList].filter((name) => /^fd(-|$)/.test(name)),
    );
    el.style.fontSize = "";
  }

  // Listening

  /** Listens to all of the drawing, and returns what stops its timer. */
  #listen() {
    const { ask, options, plot, bar, large } = this.stage;
    large.addEventListener("click", () => this.options.onOpen?.());
    listenToControl(ask, (question) => this.#turn(question));
    listenToChoices(options, {
      shown: () => ({ frame: this.#frame, scene: this.#scene }),
      take: (id) => this.#take(id),
      peek: (id, block) => {
        this.#peek(id);
        this.#noteBlock(id, block);
      },
    });
    document.addEventListener("pointerdown", this.#pressedElsewhere);
    return listenToPlot({
      plot,
      bar,
      place: (event) => this.#placeOf(event),
      point: (x, exact) => this.#point(x, exact, true),
      leave: () => this.#leave(),
      at: () => this.#probed,
      stops: () =>
        spotsOf(this.#frame, this.#scene.pick, this.#shape).map(({ x }) => x),
      minute: () => this.#frame.scaleX,
      lineAt: (x, y) => this.#lineAt(x, y),
      peek: (id) => this.#peek(id),
      take: (id) => this.#take(id),
    });
  }

  /** A press beside the drawing ends the readout. */
  #pressedElsewhere = (/** @type {PointerEvent} */ event) => {
    const { target } = event;
    if (!(target instanceof Element && this.stage.picture.contains(target))) {
      this.#leave();
    }
  };

  /**
   * Where the mouse or a finger is, in the drawing's own px.
   *
   * @param {PointerEvent} event
   */
  #placeOf(event) {
    const { left, top } = this.stage.picture.getBoundingClientRect();
    const { scale } = this.#frame;
    return {
      x: (event.clientX - left) / scale,
      y: (event.clientY - top) / scale,
    };
  }

  /**
   * The choice whose line the mouse is on, null for none.
   *
   * @param {number} x
   * @param {number} y
   */
  #lineAt(x, y) {
    const { list, pick } = this.#scene;
    if (pick.path.length === 0 || farFrom(this.#frame, pick, x, y) < OFF_PICK) {
      return null;
    }
    let [id, least] = [/** @type {string | null} */ (null), ON_LINE];
    for (const choice of withLine(this.#frame, this.#scene, list)) {
      const far = farFrom(this.#frame, choice, x, y);
      if (far < least) {
        [id, least] = [choice.id, far];
      }
    }
    return id;
  }

  // Picking

  /**
   * Shows another flight, question or pick.
   *
   * @param {Parameters<Drawing["update"]>[0]} change
   */
  update({ flight, question, picks }) {
    this.flight = flight ?? this.flight;
    this.question = question ?? this.question;
    this.picks = { ...this.picks, ...picks };
    const [before, was] = [this.#shape, this.#scene];
    cancelAnimationFrame(this.#animation);
    this.#leave();
    this.#peek(null);
    this.#scene = sceneOf(this.flight, this.question, this.picks);
    const sameList = !flight && isSameList(was, this.#scene);
    if (sameList) {
      markPick(this.stage.options, this.#scene, this.flight.fuelUnit);
      setSpan(this.#frame, this.#scene);
      this.#setControl();
    } else {
      this.#frame = this.#layout();
    }
    this.#draw();
    const isStill = this.#isStill() || isSamePicture(was, this.#scene);
    if (before && this.#shape && !isStill) {
      this.#move(before, this.#shape, !sameList);
    } else {
      this.stage.el.classList.remove("fd-moving");
    }
  }

  /**
   * Draws the ground and the airspace, too, but nothing the pilot may be about to
   * press: unless a key is known to be low by now, so that another one is the
   * best.
   */
  updateGround() {
    if (this.#frame.keys && this.#lows() !== this.#low) {
      this.#frame = this.#layout();
    }
    this.#draw();
    if (this.#probed !== null) {
      this.#point(this.#probed, false, false);
    }
  }

  /** @param {string} id */
  #take(id) {
    const { question, list, pick } = this.#scene;
    const choice = list.find((one) => one.id === id);
    if (choice && choice !== pick) {
      this.update({ picks: { [question]: id } });
      this.options.onPick?.(question, id);
    }
  }

  /** @param {Asked} question */
  #turn(question) {
    if (question !== this.#scene.question) {
      this.update({ question });
      this.options.onQuestion?.(question);
    }
  }

  #isStill() {
    return (
      this.options.still ??
      matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  /**
   * Moves the pick's line from one shape to another; the words that depend
   * on it wait until it is there.
   *
   * @param {Shape} from
   * @param {Shape} to
   * @param {boolean} others whether the choices are other ones, too
   */
  #move(from, to, others) {
    const { el, options } = this.stage;
    el.classList.add("fd-moving");
    if (others) {
      // Begins the animation anew, in case it still runs.
      options.classList.remove("fd-fresh");
      options.getBoundingClientRect();
      options.classList.add("fd-fresh");
    }
    const start = performance.now();
    this.#setWay(between(from, to, 0));
    /** @param {number} now */
    const step = (now) => {
      const share = clamp((now - start) / MOVES, 0, 1);
      if (share === 1) {
        this.#setWay(to);
        el.classList.remove("fd-moving");
        return;
      }
      this.#setWay(between(from, to, 1 - (1 - share) ** 3));
      this.#animation = requestAnimationFrame(step);
    };
    this.#animation = requestAnimationFrame(step);
  }

  // Drawing

  /** Draws all anew, for the width and the text size as they are. */
  redraw() {
    cancelAnimationFrame(this.#animation);
    this.stage.el.classList.remove("fd-moving");
    this.#leave();
    this.#peek(null);
    this.#scene = sceneOf(this.flight, this.question, this.picks);
    this.#frame = this.#layout();
    this.#draw();
  }

  /** Lays all out, sets what no pick changes, and returns the frame. */
  #layout() {
    const { el, picture, options, plot, bar, large } = this.stage;
    this.#width = el.clientWidth;
    const { flight } = this;
    const frame = frameOf(flight, this.#scene, this.picks, {
      px: this.#width,
      touch: this.options.touch ?? matchMedia("(pointer: coarse)").matches,
      adds: this.#adds(),
    });
    const { width, height, scale } = frame;
    setAttributes(picture, {
      width: width * scale,
      height: height * scale,
      viewBox: `0 0 ${width} ${height}`,
      "font-size": frame.size,
    });
    setAttributes(plot, {
      x: frame.left - 8,
      y: frame.sky,
      width: width - frame.left - frame.right + 16,
      height: frame.axis - frame.sky + 6,
    });
    // The words above the blocks, too, for a finger.
    const { strip } = frame;
    setAttributes(bar, {
      x: frame.left - 8,
      y: strip ? strip.words - BAR_WORDS : 0,
      width: strip ? width - frame.left - frame.right + 16 : 0,
      height: strip ? strip.y - strip.words + strip.height + BAR_WORDS + 6 : 0,
    });
    large.hidden = !this.options.onOpen;
    large.style.top = `${cornerOf(frame).top / 16}em`;
    el.classList.toggle("fd-rows", frame.form === "rows");
    el.classList.toggle("fd-unknown", frame.form === "blank");
    el.style.fontSize = `${16 * scale}px`;
    this.#setControl(frame);

    const hadFocus = options.contains(document.activeElement);
    options.classList.toggle("fd-close", frame.keys?.form.close ?? false);
    options.setAttribute("aria-label", QUESTIONS[this.#scene.question]);
    options.replaceChildren(
      ...optionElements(frame, this.#scene, flight.fuelUnit),
    );
    markPick(options, this.#scene, flight.fuelUnit);
    if (hadFocus) {
      focusOn(options);
    }
    return frame;
  }

  /**
   * Which choices of every question are low above the ground, as far as that
   * is known: by them the keys say which one is the best, and are laid out.
   */
  #lows() {
    const scene = this.#scene;
    return everyList(this.flight, this.picks)
      .flatMap((asked) =>
        asked.list.map((choice) => isLow({ ...scene, ...asked }, choice)),
      )
      .join();
  }

  /** Whether the control has a button to add a file, for another route. */
  #adds() {
    return (
      this.options.adds !== undefined &&
      this.flight.known &&
      !this.flight.questions.includes("route")
    );
  }

  /** Sets the control, and measures it. */
  #setControl(frame = this.#frame) {
    const { ask } = this.stage;
    const { y, height, wraps } = frame.ask;
    ask.hidden = height === 0;
    if (ask.hidden) {
      return;
    }
    ask.style.top = `${y / 16}em`;
    ask.style.height = `${height / 16}em`;
    ask.classList.toggle("fd-wraps", wraps);
    const hadFocus = ask.contains(document.activeElement);
    const picks = this.flight.questions.map((question) => ({
      question,
      pick: pickOf(
        this.flight.choices(question, this.picks),
        this.picks[question],
      ),
    }));
    const elements = controlElements(
      picks,
      this.#scene.question,
      this.#adds() ? this.options.adds : undefined,
    );
    ask.replaceChildren(...elements);
    if (hadFocus) {
      focusOn(ask);
    }
    // Only a long name, e.g. of a file, needs more than its share.
    const [questions] = elements;
    if (questions.scrollWidth > questions.clientWidth) {
      questions.classList.add("fd-tight");
    }
    frame.ask.width = questions.offsetWidth / frame.scale;
  }

  /** Marks each option with what its way goes through. */
  #markAround() {
    const { stage, flight } = this;
    const scene = this.#scene;
    /** @type {(choice: Choice) => DrawnPicks} */
    const picksOf = ({ id }) => ({ ...this.picks, [scene.question]: id });
    markAround(
      this.#frame,
      stage.options,
      scene,
      flight.fuelUnit,
      (choice) => flight.ground(picksOf(choice)),
      // Each departure goes through the same.
      (choice) =>
        scene.question === "departure"
          ? null
          : // What is active is only known of the route picked.
            flight.spaces(picksOf(choice), scene.question === "route").worst,
    );
  }

  /** Draws the lines and the words, for the pick. */
  #draw() {
    const { stage, flight } = this;
    const [frame, scene] = [this.#frame, this.#scene];
    const { pick } = scene;
    this.#low = this.#lows();
    const others = otherElements(frame, scene);
    stage.others.replaceChildren(...others.elements);

    // The names come first: they decide which points have a symbol.
    const shape = pick.path.length > 0 ? shapeOf(frame, pick) : null;
    this.#names = pointNames(frame, scene);
    const picks = { ...this.picks, [scene.question]: pick.id };
    this.#ground = flight.ground(picks);
    this.#air = shape ? flight.air(picks, Math.ceil(frame.span)) : NO_AIR;
    this.#ceilings = flight
      .ceilings()
      .map((ft, i) => (ft === null ? null : ft + pick.elev[i]));
    const spaces = flight.spaces(picks);
    this.#spaces = {
      ...spaces,
      spaces: [...spaces.spaces, ...flight.notams(picks)],
    };
    this.#markAround();
    this.#gaps = shape
      ? []
      : altitudeGaps(
          frame,
          pick,
          spotsOf(frame, pick, null).map(({ x }) => x),
        );
    this.#setWay(shape);

    const labels = labelsOf(frame, flight, scene, this.picks, {
      shape,
      full: this.#full,
      names: this.#names,
      dots: others.dots,
      gaps: this.#gaps,
      ground: this.#ground,
      air: this.#air,
      spaces: this.#spaces,
      ceilings: this.#ceilings,
      adds: this.#adds(),
    });
    this.#labels = labels;
    this.#blow(labels.places);
    stage.ground.replaceChildren(...labels.axis);
    stage.marks.replaceChildren(
      ...turnElements(frame, this.#air),
      ...zeroElements(frame, pick, shape, this.#air),
      ...edgeElements(frame, pick, shape, this.#spaces),
    );
    stage.air.replaceChildren(
      ...nightElements(frame, this.#air),
      ...cloudElements(frame, pick, shape, this.#air),
      ...spaceElements(frame, pick, shape, this.#spaces),
      ...ceilingElements(frame, shape, this.#ceilings),
    );
    const xs = spotsOf(frame, pick, shape).map(({ x }) => x);
    stage.legs.replaceChildren(...legWinds(frame, pick, xs, this.#names));
    stage.stillGaps.replaceChildren(...labels.places.gaps.map(gapElement));
    stage.lateGaps.replaceChildren(...labels.places.lateGaps.map(gapElement));
    stage.stillWords.replaceChildren(...labels.words);
    stage.lateWords.replaceChildren(...labels.places.late);
    const add = stage.ask.querySelector(".fd-add");
    if (add instanceof HTMLElement) {
      fitAdd(frame, add, labels.sentenceEnd);
    }
    stage.plot.setAttribute(
      "aria-valuemax",
      String(Math.round(shape ? lasts(pick) : frame.span)),
    );
    this.#tellStart();
  }

  /**
   * Draws the wind where nothing else is: rather no arrow than one through
   * a word, a symbol, the pick's line or the pole of a flag. On a phone only the
   * line below the names has it, and the large profile.
   *
   * @param {Places} places where the words in the sky are, and the gaps for
   *   them, which would cut an arrow below
   */
  #blow({ said, gaps, lateGaps, lines }) {
    const { stage } = this;
    const [frame, scene, shape] = [this.#frame, this.#scene, this.#shape];
    if (isNarrow(frame)) {
      for (const layer of [stage.wind, stage.ownWind, stage.crumbs]) {
        layer.replaceChildren();
      }
      return;
    }
    const { pick, others } = scene;
    const clock = clockOf(frame);
    const symbols = spotsOf(frame, pick, shape).map(({ x, ft }, i) => {
      const y = frame.y(ft);
      return grown({ left: x, top: y, right: x, bottom: y }, this.#ringOf(i));
    });
    /** @type {(taken: Box[]) => (box: Box) => boolean} */
    const isFree = (taken) => (box) =>
      ![...taken, ...symbols].some((other) => meets(other, box));
    const isFreeBelow = isFree([...gaps, ...lateGaps]);
    const line = linesThrough(placesOf(frame, shape?.line ?? []));
    const poles = lines.filter(({ x1, x2 }) => x1 === x2);
    /** @type {(drawn: Box[]) => (box: Box) => boolean} */
    const apart = (drawn) => (box) => {
      const isIt = !drawn.some((other) => meets(other, grown(box, 2)));
      if (isIt) {
        drawn.push(box);
      }
      return isIt;
    };
    // Two choices may fly part of the way at one altitude, and an arrow that
    // gives way to a symbol comes close to the next one.
    const own = /** @type {Box[]} */ ([]);
    const [isAlone, isAloneOnLine] = [apart([]), apart(own)];
    stage.wind.replaceChildren(
      ...(isWindy(scene) ? others : []).flatMap((choice) =>
        windElements(
          frame,
          clock,
          choice,
          (box) =>
            isFreeBelow(box) &&
            !line.some((part) => crosses(part, grown(box, 4))) &&
            !poles.some((pole) => crosses(pole, grown(box, 2))) &&
            isAlone(box),
        ),
      ),
    );
    stage.ownWind.replaceChildren(
      ...(scene.windOf === null || !shape
        ? []
        : windElements(
            frame,
            clock,
            pick,
            (box) => isFree(said)(box) && isAloneOnLine(box),
            true,
          )),
    );
    stage.crumbs.replaceChildren(
      ...own.flatMap((box) => crumbsBeside(box, symbols).map(crumbElement)),
    );
  }

  /**
   * How far the symbol of a point reaches, or its dot, px.
   *
   * @param {number} i
   */
  #ringOf(i) {
    return this.#full.has(i) ? SYMBOL_RADIUS * symbolScale(this.#frame) + 1 : 4;
  }

  /**
   * Draws the pick's line and its points, and the ground below them.
   *
   * @param {Shape | null} shape
   */
  #setWay(shape) {
    this.#shape = shape;
    const { line, points, full } = wayElements(
      this.#frame,
      this.#scene.pick,
      shape,
      { named: new Set(this.#names.map(({ at }) => at)), gaps: this.#gaps },
    );
    this.#full = full;
    this.stage.below.replaceChildren(...belowElements(this.#frame, shape));
    this.stage.hills.replaceChildren(
      ...hillElements(this.#frame, this.#scene.pick, shape, this.#ground),
    );
    this.stage.line.replaceChildren(
      ...line,
      ...lowElements(this.#frame, this.#scene.pick, shape, this.#ground),
    );
    this.stage.way.replaceChildren(this.stage.line, ...points);
    this.#markBlock(this.#block);
  }

  /**
   * Has one block of the strip stand out while a place is read out.
   *
   * @param {number} at its index, -1 for none
   */
  #markBlock(at) {
    this.#block = at;
    for (const part of this.stage.way.querySelectorAll(".fd-strip > *")) {
      const isHere = part.getAttribute("data-block") === String(at);
      part.classList.toggle("fd-here", isHere);
    }
  }

  /**
   * Shows the line of the choice the mouse is on as the plan's is.
   *
   * @param {string | null} id
   */
  #peek(id) {
    const { list, pick } = this.#scene;
    const { peek, options } = this.stage;
    const choice = list.find((one) => one.id === id);
    const whole = { ...this.#scene, question: /** @type {const} */ ("power") };
    peek.replaceChildren(
      ...(choice && choice !== pick
        ? [
            svg("path", {
              class: "fd-was",
              d: through(hairline(this.#frame, whole, choice)),
            }),
          ]
        : []),
    );
    for (const option of options.children) {
      const on = id !== null && option.getAttribute("data-id") === id;
      option.classList.toggle("fd-peeked", on);
    }
  }

  /**
   * Says at the foot what a block of a row is, while the mouse is on it.
   *
   * @param {string | null} id
   * @param {number | null} block
   */
  #noteBlock(id, block) {
    const foot = this.stage.stillWords.querySelector(".fd-foot");
    const choice = this.#scene.list.find((one) => one.id === id);
    if (foot && this.#frame.rows) {
      foot.textContent =
        (choice && block !== null
          ? blockNote(choice, block, this.flight.fuelUnit, this.#scene.inHours)
          : null) ??
        this.#labels?.note ??
        "";
    }
  }

  // Reading out

  /**
   * Reads out the place so many NM after the start.
   *
   * @param {number | null} nm
   */
  probe(nm) {
    if (nm === null) {
      this.#leave();
      return;
    }
    const { pick } = this.#scene;
    const at = this.#shape
      ? atDistance(pick, nm).min
      : nm * perNM(this.#frame, pick);
    this.#point(this.#frame.x(at), false, false);
  }

  /**
   * Reads out a place.
   *
   * @param {number} x px from the left
   * @param {boolean} exact whether it is a whole minute, by the keys
   * @param {boolean} tells whether the page is told
   */
  #point(x, exact, tells) {
    this.stopTimer();
    this.#probed = x;
    const [frame, flight] = [this.#frame, this.flight];
    const { pick } = this.#scene;
    const { el, ask, readout, plot } = this.stage;
    const reading = readingAt(frame, flight, pick, this.#shape, x, exact);
    const start = sentenceStart(frame);
    const words = readoutWords(frame, flight, pick, reading.words, start);
    // By the finger, not by the point near it that is read out.
    const at = this.#shape
      ? blockAt(pick, (x - frame.left) / frame.scaleX)
      : -1;
    this.#markBlock(at);
    const burn = burnElement(frame, blocks(pick)[at], flight.fuelUnit);
    readout.replaceChildren(
      ...words.elements,
      ...(burn ? [burn.element] : []),
      ...pointerElements(frame, reading, {
        said: this.#labels?.places.said ?? [],
        hasSymbol: this.#full.has(reading.at),
        foot: this.#footOfBlocks(),
      }),
    );
    // The button for another file makes room for the words.
    const add = ask.querySelector(".fd-add");
    ask.classList.toggle(
      "fd-away",
      frame.rows !== null &&
        add instanceof HTMLElement &&
        words.right + 12 > add.offsetLeft / frame.scale,
    );
    el.classList.add("fd-probing");
    // On an altitude in its own line, which the readout says itself.
    const covers = this.#gaps.some(
      (gap) => gap && Math.abs(reading.x - gap.x) < gap.width / 2 + 8,
    );
    el.classList.toggle("fd-covered", covers);
    setAttributes(plot, {
      "aria-valuenow": Math.round((reading.x - frame.left) / frame.scaleX),
      "aria-valuetext": [
        ...reading.words,
        ...(burn ? [burn.words] : []),
        ...this.#aroundWords(reading.place),
      ]
        .map(plain)
        // The wind has no words in a climb or a descent, see windWords.
        .filter(Boolean)
        .join(", "),
    });
    if (tells) {
      this.options.onProbe?.(reading.place);
    }
  }

  /**
   * What the drawing shows around the flight at a place, for a screen reader.
   *
   * @param {Place} place
   */
  #aroundWords({ nm, ft, min }) {
    return min === null
      ? []
      : [
          lowWords(this.#scene.pick, this.#ground, min),
          // The signs are of the clouds, too, but for a flight by IFR.
          weatherWords(this.#scene.pick, nm) || cloudWords(this.#air, nm, ft),
          spaceWords(this.#spaces, nm),
          darkWords(this.#air, min),
        ].filter(Boolean);
  }

  /** Where the pick's blocks end below, null without. */
  #footOfBlocks() {
    const { rows, strip } = this.#frame;
    if (strip) {
      return strip.y + strip.height + 6;
    }
    if (!rows) {
      return null;
    }
    const { pick } = this.#scene;
    const boxes = optionBoxes(this.#frame, this.#scene);
    const own = boxes.find(({ choice }) => choice === pick);
    return own ? own.box.top + (rows.pitch + rows.slab) / 2 - 1 : null;
  }

  /** Ends the readout. */
  #leave() {
    this.stopTimer();
    if (this.#probed === null) {
      return;
    }
    this.#probed = null;
    this.#markBlock(-1);
    this.stage.readout.replaceChildren();
    this.stage.el.classList.remove("fd-probing", "fd-covered");
    this.#tellStart();
    this.options.onProbe?.(null);
  }

  /** Has a screen reader say the start, as nothing is read out. */
  #tellStart() {
    const { left } = this.#frame;
    const { pick } = this.#scene;
    const start = readingAt(
      this.#frame,
      this.flight,
      pick,
      this.#shape,
      left,
      true,
    );
    setAttributes(this.stage.plot, {
      "aria-valuenow": 0,
      "aria-valuetext": start.words.map(plain).filter(Boolean).join(", "),
    });
  }
}

/** The least px of the pick's line there is to see beside an arrow. */
const LEAST_LINE = 5;
/** How far an arrow on it keeps the line away, px, see .fd-own. */
const AROUND = 1.25;

/**
 * What an arrow leaves of the pick's line up to a symbol, where that is only
 * a crumb of it: to its middle, as not all of them are as wide as their box.
 *
 * @param {Box} arrow
 * @param {Box[]} symbols
 * @returns {Box[]}
 */
const crumbsBeside = (arrow, symbols) =>
  symbols
    .filter((symbol) => symbol.top < arrow.bottom && symbol.bottom > arrow.top)
    .filter((symbol) => {
      const between = Math.max(
        symbol.left - arrow.right,
        arrow.left - symbol.right,
      );
      return between - AROUND < LEAST_LINE;
    })
    .map((symbol) => {
      const middle = (symbol.left + symbol.right) / 2;
      return middle > arrow.right
        ? { ...arrow, left: arrow.right, right: middle }
        : { ...arrow, left: middle, right: arrow.left };
    });

/**
 * The element that takes such a crumb from the line, see stageOf.
 *
 * @param {Box} box
 */
const crumbElement = ({ left, top, right, bottom }) =>
  svg("rect", {
    class: "fd-crumb",
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  });

/**
 * Whether two scenes have the same choices, but for the pick.
 *
 * @param {Scene} a
 * @param {Scene} b
 */
const isSameList = (a, b) =>
  a.question === b.question &&
  a.list.length === b.list.length &&
  a.list.every(
    (choice, i) => choice.id === b.list[i].id && choice.path === b.list[i].path,
  );

/**
 * Whether two scenes differ in words alone, e.g. as the points have names
 * that came later: then nothing moves.
 *
 * @param {Scene} a
 * @param {Scene} b
 */
const isSamePicture = (a, b) =>
  a.question === b.question &&
  a.pick.id === b.pick.id &&
  a.list.length === b.list.length &&
  a.list.every(
    (choice, i) =>
      choice.id === b.list[i].id &&
      String(choice.path) === String(b.list[i].path),
  );

/**
 * Focuses the button of a group that is on, after the group was made anew.
 *
 * @param {Element} group
 */
function focusOn(group) {
  const on = group.querySelector('[tabindex="0"]');
  if (on instanceof HTMLElement || on instanceof SVGElement) {
    on.focus();
  }
}
