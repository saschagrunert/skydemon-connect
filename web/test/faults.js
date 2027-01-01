/**
 * What is wrong with a drawing as it stands in the page, by its elements
 * alone: draw.browser.js runs this in the page for many flights, so that a
 * word that touches another is seen without a look at each picture.
 */

/** @typedef {{ left: number, top: number, right: number, bottom: number }} Box */

const LETTERS = "text, .fd-ask span, .fd-ask i";
const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const grown = ({ left, top, right, bottom }, px) =>
  box(left - px, top - px, right + px, bottom + px);
const holds = ({ left, top, right, bottom }, [x, y]) =>
  x > left && x < right && y > top && y < bottom;
const attribute = (element, name) => Number(element.getAttribute(name));
const numbersOf = (text) => text.match(/[\d.-]+/g).map(Number);

/** Whether a reader sees an element: neither it nor what holds it is away. */
function isSeen(element, within) {
  for (let one = element; one && one !== within; one = one.parentElement) {
    const { display, visibility, opacity } = getComputedStyle(one);
    if (display === "none" || visibility === "hidden" || opacity === "0") {
      return false;
    }
  }
  return true;
}

/**
 * The faults of the drawing in el, "" for none, each with what it is of.
 *
 * @param {HTMLElement} el
 * @param {{ flight: object, question: string, picks: object }} shown what
 *   it is told to show
 * @param {{ touch?: boolean, reads?: boolean }} how whether a finger
 *   points, and whether a place is read out: then words may be covered
 */
export function faultsOf(el, shown, { touch = false, reads = false } = {}) {
  const picture = new Picture(el);
  const list = shown.flight.choices(shown.question, shown.picks);
  return [
    ...picture.broken(),
    ...picture.badWords(),
    ...picture.coveredWords(),
    ...picture.belowButton(),
    ...picture.badSymbols(),
    ...picture.badWind(),
    ...(reads ? [] : [...picture.cutLines(), ...picture.strayNames(shown)]),
    ...picture.badChoices(list, touch),
    ...(reads || !shown.flight.known ? [] : picture.badClock()),
    ...(shown.flight.known ? picture.badSums(list) : []),
  ];
}

/** Whether all keys have a line of words more than they need. */
export const hasSpareLine = (el) => new Picture(el).spare() > 16;

/** The names in the row of a choice's points, from left to right. */
export function pointNames(el, { points }) {
  const words = [...el.querySelectorAll("svg text")];
  const [{ id }] = points;
  const row = words.find((word) => word.textContent === id)?.getAttribute("y");
  return words
    .filter((word) => word.getAttribute("y") === row)
    .map((word) => word.textContent)
    .filter((name) => points.some((point) => point.id === name));
}

/** The width of the drawing on the smallest phone, px. */
const SMALLEST = 288;

/** From so many px on nobody takes a name for that of a line. */
const FAR = 20;

/** Whether words are a choice's name at its line, which may be cut. */
const isNameOf = (words, choice) =>
  choice !== undefined &&
  !choice.plan &&
  [choice.name, choice.name.replace(/^via /, "")].some((name) =>
    words.endsWith("…")
      ? name.startsWith(words.slice(0, -1).trimEnd())
      : name === words,
  );

class Picture {
  constructor(el) {
    this.el = el;
    this.svg = el.querySelector("svg");
    const [, , width, height] = this.svg
      .getAttribute("viewBox")
      .split(" ")
      .map(Number);
    this.width = width;
    this.height = height;
    this.edge = this.svg.getBoundingClientRect();
    // px of the page for one of the drawing: the reader's text size.
    this.scale = this.edge.width / width;
    this.words = [...el.querySelectorAll(LETTERS)]
      .filter((element) => element.textContent && isSeen(element, el))
      .map((element) => this.wordOf(element));
  }

  all(selector) {
    return [...this.svg.querySelectorAll(selector)];
  }

  /** The letters of an element: where they are, without their accents. */
  wordOf(element) {
    const range = document.createRange();
    range.selectNodeContents(element);
    const { left, right, bottom, top } = range.getBoundingClientRect();
    const size = parseFloat(getComputedStyle(element).fontSize);
    const isSvg = element.localName === "text";
    const px = isSvg ? size : size / this.scale;
    const x = (at) => (at - this.edge.left) / this.scale;
    const y = (at) => (at - this.edge.top) / this.scale;
    // The control's names are cut by their own box.
    const own = element.getBoundingClientRect();
    // As it is seen: some are moved with what they are in.
    const at = isSvg && element.getScreenCTM();
    const base = at
      ? y(at.f + at.d * attribute(element, "y"))
      : y((top + bottom) / 2) + px / 3;
    return {
      element,
      text: element.textContent,
      size: px,
      base,
      left: x(isSvg ? left : Math.max(left, own.left)),
      right: x(isSvg ? right : Math.min(right, own.right)),
      top: base - px * 0.74,
      bottom: base + px * 0.18,
    };
  }

  broken() {
    const html = this.svg.outerHTML;
    const at = html.search(/NaN|undefined|Infinity|null/);
    return at < 0 ? [] : [`broken: ${html.slice(at - 30, at + 10)}`];
  }

  /** Words that are too small, cut, or touch another. */
  badWords() {
    const faults = [];
    this.words.forEach((a, i) => {
      if (a.size < 11.9) {
        faults.push(`small: ${a.text}`);
      }
      if (
        a.left < -0.6 ||
        a.right > this.width + 0.6 ||
        a.top < -1 ||
        a.bottom > this.height
      ) {
        faults.push(`cut: ${a.text}`);
      }
      for (const b of this.words.slice(i + 1)) {
        const across = Math.max(a.left - b.right, b.left - a.right);
        const down = Math.max(a.top - b.bottom, b.top - a.bottom);
        const isOne = a.element.parentElement === b.element.parentElement;
        const near = isOne && a.element.localName === "span" ? 0 : 4;
        if (down < -4 ? across < near : down < 0 && across < 0) {
          faults.push(`touching: ${a.text} | ${b.text}`);
        }
      }
    });
    return faults;
  }

  /** The places along a line, every 3 px: no word is as low. */
  along(path) {
    const places = [];
    const length = path.getTotalLength();
    for (let at = 0; at <= length; at += 3) {
      const { x, y } = path.getPointAtLength(at);
      places.push([x, y]);
    }
    return places;
  }

  /** Words of the sky on the line, on a leader or on a symbol. */
  coveredWords() {
    const words = this.words.filter(({ element }) => element.closest("svg"));
    const covered = (places, what, px) =>
      words
        .filter((word) => places.some((place) => holds(grown(word, px), place)))
        .map((word) => `${what}: ${word.text}`);
    const lines = (selector, what, px) =>
      this.all(selector)
        .filter((path) => isSeen(path, this.el))
        .flatMap((path) => covered(this.along(path), what, px));
    return [
      ...lines(".fd-line, .fd-guess, .fd-circuit", "on the line", 1.5),
      // The height of the highest hill is always there: a large text that
      // leaves it less room than the smallest phone may have it across a thin
      // line, and only that.
      ...lines(".fd-lead", "on a leader", 0.5).filter(
        (fault) => !fault.includes(": ▲ ") || this.width >= SMALLEST,
      ),
      ...lines(".fd-readout path:not(.fd-notch)", "under the pointer", 0.5),
      ...covered(
        this.symbols().flatMap(({ x, y, scale }) =>
          [-7, 0, 7].flatMap((by) => [
            [x + by * scale, y],
            [x, y + by * scale],
          ]),
        ),
        "on a symbol",
        1,
      ),
      ...covered(
        this.all(".fd-ceiling").flatMap((cloud) => {
          const [x, y] = numbersOf(cloud.getAttribute("transform"));
          return [-8, -4, 0, 4, 8].flatMap((by) => [
            [x + by, y],
            [x + by / 2, y - 7],
          ]);
        }),
        "on a cloud",
        0.5,
      ),
    ];
  }

  /** Words below the button that opens the profile large. */
  belowButton() {
    const button = this.el.querySelector(".fd-large:not([hidden])");
    if (!button) {
      return [];
    }
    const { left, top, right, bottom } = button.getBoundingClientRect();
    const own = box(
      (left - this.edge.left) / this.scale,
      (top - this.edge.top) / this.scale,
      (right - this.edge.left) / this.scale,
      (bottom - this.edge.top) / this.scale,
    );
    return this.words
      .filter(
        (word) =>
          word.left < own.right &&
          word.right > own.left &&
          word.top < own.bottom &&
          word.bottom > own.top,
      )
      .map(({ text }) => `below the button: ${text}`);
  }

  symbols() {
    return this.all(".fd-symbol").map((symbol) => {
      const [x, y, scale] = numbersOf(symbol.getAttribute("transform"));
      return { x, y, scale };
    });
  }

  badSymbols() {
    const symbols = this.symbols();
    const faults = symbols.length < 2 ? ["symbols: no field"] : [];
    symbols.forEach((a, i) => {
      if (a.x - 8 * a.scale < -1 || a.x + 8 * a.scale > this.width + 1) {
        faults.push(`symbol cut: ${a.x}`);
      }
      const near = symbols
        .slice(i + 1)
        .some((b) => Math.hypot(a.x - b.x, a.y - b.y) < 14);
      if (near) {
        faults.push(`symbols touch: ${a.x}`);
      }
    });
    return faults;
  }

  /**
   * Arrows of the wind that touch a word, a symbol or each other, or, but
   * for its own, the pick's line.
   */
  badWind() {
    const arrows = this.all(".fd-late .fd-wind").filter((arrow) =>
      isSeen(arrow, this.el),
    );
    const boxOf = (arrow) => {
      // As it is seen: those of the legs are turned.
      const seen = arrow.getBoundingClientRect();
      const [x, y] = [seen.left - this.edge.left, seen.top - this.edge.top];
      const { scale } = this;
      return box(
        x / scale,
        y / scale,
        (x + seen.width) / scale,
        (y + seen.height) / scale,
      );
    };
    const touches = (a, b) =>
      a.left < b.right &&
      a.right > b.left &&
      a.top < b.bottom &&
      a.bottom > b.top;
    const symbols = this.symbols();
    const line = this.all(".fd-line").flatMap((path) => this.along(path));
    const words = this.words.filter(({ element }) => element.closest("svg"));
    // The pieces of the line below the legs' arrows.
    const ways = this.all(".fd-way")
      .map(boxOf)
      .flatMap((way) => words.filter((word) => touches(way, word)))
      .map(({ text }) => `a piece of the line on ${text}`);
    const blown = arrows.flatMap((arrow, i) => {
      const own = boxOf(arrow);
      const at = `${Math.round(own.left)} ${Math.round(own.top)}`;
      const faults = words
        .filter((word) => touches(own, word))
        .map(({ text }) => `an arrow at ${at} on ${text}`);
      if (symbols.some(({ x, y }) => holds(grown(own, 5), [x, y]))) {
        faults.push(`an arrow at ${at} on a symbol`);
      }
      if (arrows.slice(i + 1).some((other) => touches(own, boxOf(other)))) {
        faults.push(`an arrow at ${at} on another`);
      }
      if (
        !arrow.matches(".fd-own") &&
        line.some((place) => holds(own, place))
      ) {
        faults.push(`an arrow at ${at} on the line`);
      }
      return faults;
    });
    return [...ways, ...blown];
  }

  /** The words among the lines: not the flags above, nor the row below. */
  wordsOfSky() {
    const plot = this.svg.querySelector(".fd-plot");
    const ground = attribute(plot, "y") + attribute(plot, "height") - 8;
    return this.words.filter(
      ({ element, base }) =>
        element.closest(".fd-words") &&
        !element.closest(".fd-top") &&
        base < ground,
    );
  }

  /** Lines of other choices that run through a word without a gap. */
  cutLines() {
    const gaps = this.all(".fd-gap").map((gap) => {
      const [x, y, width, height] = ["x", "y", "width", "height"].map((name) =>
        attribute(gap, name),
      );
      return grown(box(x, y, x + width, y + height), 0.1);
    });
    const words = this.wordsOfSky();
    const places = this.all(
      ".fd-hair, path.fd-was, .fd-zero, .fd-turn",
    ).flatMap((path) => this.along(path));
    return words
      .filter(({ left, right, top, base }) =>
        places.some(
          (place) =>
            holds(box(left, top, right, base + 1), place) &&
            !gaps.some((gap) => holds(gap, place)),
        ),
      )
      .map((word) => `a line through: ${word.text}`);
  }

  /**
   * Names of the plan's line, or of a route's or an aircraft's, that are
   * nearer to another line than to their own: they would name that one.
   * What the pick's line covers of a line isn't seen, and names nothing.
   */
  strayNames({ flight, question, picks }) {
    // An altitude in the sky is the pick's own.
    const named =
      question === "route" || question === "aircraft"
        ? flight.choices(question, picks)
        : [];
    const line = this.all(".fd-line").flatMap((path) => this.along(path));
    const lines = this.all(".fd-hair, path.fd-was").map((path) => ({
      path,
      places: this.along(path).filter(
        ([x, y]) =>
          !line.some((place) => Math.hypot(place[0] - x, place[1] - y) < 3),
      ),
    }));
    return this.wordsOfSky().flatMap(({ text, left, right, top, base }) => {
      const own = lines.find(({ path }) =>
        text === "planned"
          ? path.matches(".fd-was")
          : isNameOf(
              text,
              named.find(({ id }) => id === path.dataset.id),
            ),
      );
      if (!own) {
        return [];
      }
      const far = ({ places }) =>
        Math.min(
          ...places.map(([x, y]) =>
            Math.hypot(
              Math.max(left - x, 0, x - right),
              Math.max(top - y, 0, y - base),
            ),
          ),
        );
      const mine = far(own);
      // The pick's line has a colour of its own, so it may be a bit nearer.
      const least = Math.min(...lines.map(far), far({ places: line }) + 1.5);
      return mine > FAR || mine > least + 1.5
        ? [`stray name: ${text}, ${mine.toFixed(1)}, ${least.toFixed(1)} px`]
        : [];
    });
  }

  /** The rows or keys: one for each choice, as large as a finger. */
  badChoices(list, touch) {
    const options = this.all(".fd-option");
    const expected = this.el.matches(".fd-unknown") && list.length === 1;
    const faults =
      options.length === (expected ? 0 : list.length)
        ? []
        : [`choices: ${options.length} of ${list.length}`];
    const isRows = this.el.matches(".fd-rows");
    for (const option of options) {
      const area = option.querySelector(".fd-area");
      const [x, y, width, height] = ["x", "y", "width", "height"].map((name) =>
        attribute(area, name),
      );
      const least = isRows && !touch ? 32 : 44;
      // Seven keys on the smallest phone are as wide as they can be.
      if (height * this.scale < least || width * this.scale < 43.9) {
        faults.push(`small target: ${option.dataset.id} ${width} x ${height}`);
      }
      const inner = grown(box(x, y, x + width, y + height), -1.4);
      for (const word of this.words) {
        // The mark of the airspace is on its edge.
        const isOut =
          option.contains(word.element) &&
          !word.element.closest(".fd-space-mark") &&
          !(
            word.left >= inner.left &&
            word.right <= inner.right &&
            word.top >= inner.top &&
            word.bottom <= inner.bottom
          );
        if (isOut) {
          faults.push(`out of its key: ${option.dataset.id} ${word.text}`);
        }
      }
    }
    // A key ends below its words, or a line of 16 px further down, but for
    // those in too strong a wind: they stay as high as with their figures.
    const isBlown = list.some(({ limit }) => limit === "wind");
    if (!isBlown && this.spare() > 24) {
      faults.push(`empty below the words: ${this.spare()} px`);
    }
    const on = options.filter(
      (option) => option.getAttribute("aria-checked") === "true",
    );
    return options.length > 0 && on.length !== 1
      ? [...faults, `${on.length} are picked`]
      : faults;
  }

  /** The least there is of any key below its last word, 0 without keys. */
  spare() {
    if (this.el.matches(".fd-rows, .fd-unknown")) {
      return 0;
    }
    const ends = this.all(".fd-option").map((option) => {
      const area = option.querySelector(".fd-area");
      const own = this.words.filter(({ element }) => option.contains(element));
      return (
        attribute(area, "y") +
        attribute(area, "height") -
        Math.max(...own.map((word) => word.base))
      );
    });
    return Math.min(...ends);
  }

  /** The figures of the clock: even steps, and one unit. */
  badClock() {
    const plot = this.svg.querySelector(".fd-plot");
    const base = attribute(plot, "y") + attribute(plot, "height") - 16;
    const figures = this.words
      .filter(
        (word) =>
          word.element.closest(".fd-words") &&
          Math.abs(word.base - base) < 1 &&
          /^\d+( min| h|)( \d+)?$/.test(word.text),
      )
      .sort((a, b) => a.left - b.left)
      .map(({ text }) => text);
    const minutes = figures.map((text) =>
      text.includes(" h")
        ? parseInt(text, 10) * 60 + Number(text.split(" h ")[1] ?? 0)
        : parseInt(text, 10),
    );
    const isEven = minutes.every((at, i) => at === minutes[0] * (i + 1));
    const units = figures.filter((text) => text.includes(" min")).length;
    return isEven && (units === 1 || figures.every((text) => / h/.test(text)))
      ? []
      : [`clock: ${figures.join(", ")}`];
  }

  /** The fuel drawn: the same area, or length, for each litre. */
  badSums(list) {
    const { el } = this;
    const faults = [];
    const scales = [];
    for (const option of this.all(".fd-option")) {
      const choice = list.find((one) => one.id === option.dataset.id);
      const bars = [...option.querySelectorAll(".fd-fuel")];
      // In a tile the wind stands in its place.
      if (bars.length === 0 && choice.wind) {
        continue;
      }
      // With what the tanks don't hold only outlined there are more parts.
      if (bars.some((bar) => bar.matches(".fd-missing")) || !choice.trip) {
        continue;
      }
      const size = (bar, name) => attribute(bar, name);
      if (el.matches(".fd-rows")) {
        const area = bars.reduce(
          (sum, bar) => sum + (size(bar, "width") + 2) * size(bar, "height"),
          0,
        );
        scales.push(area / choice.trip);
      } else {
        const end = bars[bars.length - 1];
        const length = size(end, "x") + size(end, "width") - size(bars[0], "x");
        scales.push(length / choice.trip);
      }
    }
    const [least, most] = [Math.min(...scales), Math.max(...scales)];
    if (most / least > 1.05) {
      faults.push(`fuel: ${least.toFixed(2)} to ${most.toFixed(2)} px`);
    }
    return faults;
  }
}
