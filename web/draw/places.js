// The places of the words in the sky: each only where it touches nothing,
// at the best of many places, or nowhere.

/** @import { Choice } from "../planner.d.ts" */
/** @import { Box, Candidate, Frame, Hairline, Line, WordBox, Words } from "./types.d.ts" */

import { crosses, grown, isLevel, lerp, meets, shared } from "./geometry.js";
import { round, svg, text, widthOf } from "./svg.js";

/** What a place costs that is so bad that a name rather stays out. */
const TOO_MUCH = 8;
/** What an edge of an airspace through a word costs: it is cut for it. */
const ON_EDGE = 5;

/** @typedef {{ taken: number, said: number, lines: number, words: number, gaps: number }} Mark */

export class Places {
  /** @param {Frame} frame */
  constructor(frame) {
    this.frame = frame;
    /** What no word may touch: the pick's line, the poles, the ground. */
    this.lines = /** @type {Line[]} */ ([]);
    /** What a word may cut: the lines of the other choices. */
    this.hairlines = /** @type {Hairline[]} */ ([]);
    /** What a word rather doesn't cut: the edges of the airspace. */
    this.edges = /** @type {Line[]} */ ([]);
    /** The boxes of symbols, dots and words. */
    this.taken = /** @type {Box[]} */ ([]);
    /** The boxes of the words in the sky alone. */
    this.said = /** @type {WordBox[]} */ ([]);
    /** The boxes of the clock's figures. */
    this.figures = /** @type {Box[]} */ ([]);
    /** The words that stay while the line moves, and the gaps for them. */
    this.words = /** @type {Element[]} */ ([]);
    this.gaps = /** @type {Box[]} */ ([]);
    /** The words that wait until it is there, and theirs. */
    this.late = /** @type {Element[]} */ ([]);
    this.lateGaps = /** @type {Box[]} */ ([]);
    /** What the late ones cost together. */
    this.spent = 0;
  }

  /** The pick's lines as they were, and what is seen of each other line. */
  #kept = {
    lines: /** @type {Line[]} */ ([]),
    seen: /** @type {Map<Line, { x: number, y: number }[]>} */ (new Map()),
  };

  /**
   * The box of words, y their baseline.
   *
   * @param {number} x
   * @param {number} y
   * @param {Words} words
   * @param {number} size
   * @param {boolean} [bold]
   * @param {"start" | "middle" | "end"} [anchor]
   * @returns {WordBox}
   */
  boxOf(x, y, words, size, bold = false, anchor = "start") {
    const width = widthOf(words, size, bold);
    const left = x - width * { start: 0, middle: 0.5, end: 1 }[anchor];
    return {
      left,
      top: y - size * 0.76,
      right: left + width,
      bottom: y + size * 0.22,
      base: y,
    };
  }

  /**
   * Whether a box touches nothing, with some px around it.
   *
   * @param {Box} box
   * @param {number} [px]
   * @param {boolean} [mayCross] whether it may touch a line
   */
  isFree(box, px = 3, mayCross = false) {
    return (
      box.left >= 0 &&
      box.right <= this.frame.width &&
      !this.taken.some((other) => meets(grown(box, px), other)) &&
      (mayCross ||
        !this.lines.some((line) => crosses(line, grown(box, px - 0.5))))
    );
  }

  /**
   * The gap for a word: a hairline, or an edge of the airspace, that runs
   * through the word ends clean on both sides, one that only passes stays whole.
   *
   * @param {WordBox} box
   * @returns {Box}
   */
  gapOf(box) {
    const gap = {
      left: box.left - 5,
      top: box.top,
      right: box.right + 5,
      bottom: box.bottom,
    };
    const near = { ...gap, top: box.top - 1.5, bottom: box.bottom + 1.5 };
    for (const line of [...this.hairlines, ...this.edges]) {
      if (!isLevel(line) || !crosses(line, near)) {
        continue;
      }
      if (line.y1 < box.top + 2) {
        gap.top = Math.min(gap.top, line.y1 - 1.2);
      } else if (line.y1 > box.base + 2.4) {
        gap.bottom = Math.min(gap.bottom, line.y1 - 1.2);
      } else {
        gap.bottom = Math.max(gap.bottom, line.y1 + 1.2);
      }
    }
    return gap;
  }

  /**
   * What a word does to the hairlines: cut, touched, or cut to a stub.
   *
   * @param {WordBox} box
   * @param {Choice | null} own the choice whose line it names
   */
  harm(box, own) {
    const gap = this.gapOf(box);
    let cost = 0;
    for (const line of this.hairlines) {
      if (!crosses(line, gap)) {
        cost += crosses(line, grown(box, 2)) ? 1.5 : 0;
        continue;
      }
      cost += own && line.choice !== own ? 10 : line.cost;
      if (isLevel(line)) {
        const before = gap.left - Math.min(line.x1, line.x2);
        const after = Math.max(line.x1, line.x2) - gap.right;
        cost += before > 0 && before < 24 ? 2 : 0;
        cost += after > 0 && after < 24 ? 1 : 0;
      }
    }
    return cost;
  }

  /**
   * Whether a name stands closer to another's line than to its own, the
   * pick's too, or at none that is seen: it would name the wrong one.
   * Along its own level the other levels count first, and what lies under
   * the pick's line counts nowhere.
   *
   * @param {WordBox} box
   * @param {Choice} own
   */
  isStrange(box, own) {
    const top = box.base - this.frame.small * 0.73;
    const letters = { ...box, top, bottom: box.base };
    /** @type {(line: Line) => boolean} */
    const beside = (line) =>
      isLevel(line) && shared(line, box) > (box.right - box.left) * ALONG;
    /** @type {(a: Line, b: Line) => boolean} */
    const alike = (a, b) =>
      isLevel(a) && isLevel(b) && Math.abs(a.y1 - b.y1) < 1;
    const free = this.hairlines.filter(
      (line) =>
        !beside(line) ||
        !this.lines.some((picks) => alike(picks, line) && beside(picks)),
    );
    // Each line is asked up to three times, and the answer costs a walk.
    /** @type {Map<Line, number>} */
    const known = new Map();
    /** @type {(line: Line) => number} */
    const far = (line) => {
      let is = known.get(line);
      if (is === undefined) {
        is = beside(line)
          ? Math.max(line.y1 - box.base, top - line.y1, 0)
          : this.farOfSlope(line, letters);
        known.set(line, is);
      }
      return is;
    };
    const level = free.some(
      (line) => line.choice === own && beside(line) && far(line) < 11.5,
    );
    const mine = free.filter(
      (line) => line.choice === own && (!level || beside(line)),
    );
    const least = Math.min(...mine.map(far));
    // The pick's line has a colour of its own, so it may be a bit nearer.
    const near = grown(letters, least - 2);
    return (
      least > 13 ||
      this.lines.some((line) => line.x1 !== line.x2 && crosses(line, near)) ||
      free.some(
        (line) =>
          line.choice !== own &&
          far(line) < least - (level && !beside(line) ? 1.5 : 0.1) &&
          !mine.some((other) => alike(other, line) && beside(other)),
      )
    );
  }

  /**
   * How far a line that isn't level is from a box, px, where it is seen
   * beside the pick's.
   *
   * @param {Line} line
   * @param {Box} box
   */
  farOfSlope(line, box) {
    let least = 99;
    for (const { x, y } of this.#seenOf(line)) {
      const far = Math.hypot(
        Math.max(box.left - x, 0, x - box.right),
        Math.max(box.top - y, 0, y - box.bottom),
      );
      least = Math.min(least, far);
    }
    return least;
  }

  /**
   * The points along a line where it is seen beside the pick's. Every place
   * of every name asks for them, so they are kept until the pick's lines
   * change.
   *
   * @param {Line} line
   */
  #seenOf(line) {
    const { lines } = this;
    if (
      lines.length !== this.#kept.lines.length ||
      lines.some((picks, at) => picks !== this.#kept.lines[at])
    ) {
      this.#kept = { lines: [...lines], seen: new Map() };
    }
    let seen = this.#kept.seen.get(line);
    if (!seen) {
      seen = [];
      for (let step = 0; step <= 10; step++) {
        const x = lerp(line.x1, line.x2, step / 10);
        const y = lerp(line.y1, line.y2, step / 10);
        const here = grown({ left: x, top: y, right: x, bottom: y }, 3);
        if (!lines.some((picks) => crosses(picks, here))) {
          seen.push({ x, y });
        }
      }
      this.#kept.seen.set(line, seen);
    }
    return seen;
  }

  /**
   * Sets a word at the best of its places, or nowhere where none is free.
   *
   * @param {Candidate[]} candidates
   * @param {{ size: number, bold?: boolean, own?: Choice | null, names?: boolean, of?: string, crosses?: boolean }} word
   *   own is the choice whose line the word names, null for a word of the
   *   pick's; names is whether it names a line at all; of is its class, else
   *   by how bold it is; crosses is whether it may stand across a line
   * @returns {boolean} whether there was a place
   */
  place(
    candidates,
    { size, bold = false, own = null, names = false, of, crosses: mayCross },
  ) {
    const { frame } = this;
    /** @type {{ candidate: Candidate, box: WordBox, cost: number } | null} */
    let best = null;
    // The cheapest first, so that most need no look.
    for (const candidate of candidates.sort((a, b) => a.cost - b.cost)) {
      if (best && candidate.cost >= best.cost) {
        break;
      }
      const { x, y, words, anchor, leader } = candidate;
      const box = this.boxOf(x, y, words, size, bold, anchor);
      if (
        box.top <= frame.sky ||
        box.bottom >= frame.axis - 4 ||
        !this.isFree(box, 3, mayCross) ||
        (leader && this.said.some((other) => crosses(leader, other))) ||
        // Closer to the next word the two would read as one.
        this.said.some((other) => meets(widened(box, 14, 0), other))
      ) {
        continue;
      }
      const cost = candidate.cost + this.costOf(box, own, names);
      if (!best || cost < best.cost) {
        best = { candidate, box, cost };
      }
    }
    // Rather no name than one at another's line.
    if (!best || (own && best.cost >= TOO_MUCH)) {
      return false;
    }
    this.set(best.candidate, best.box, size, bold, names, of);
    this.spent += best.cost;
    return true;
  }

  /**
   * What is against a place, beyond its own cost.
   *
   * @param {WordBox} box
   * @param {Choice | null} own
   * @param {boolean} names
   */
  costOf(box, own, names) {
    const close = grown(box, 8);
    const figures = this.figures.filter((figure) => meets(close, figure));
    const near = grown(box, 2);
    const edges = this.edges.filter((edge) => crosses(edge, near));
    let cost =
      this.harm(box, own) + figures.length * 2.5 + edges.length * ON_EDGE;
    // Two names side by side, or one right above an altitude, read as one.
    if (
      names &&
      this.said.some((word) => word.names && meets(widened(box, 80, 12), word))
    ) {
      cost += 8;
    }
    if (own) {
      cost += this.isStrange(box, own) ? 10 : 0;
      cost += this.said.some(
        (word) => !word.names && meets(widened(box, 8, 12), word),
      )
        ? 3
        : 0;
    }
    return cost;
  }

  /**
   * Sets a word, with its leader and the gap in the hairlines behind it.
   *
   * @param {Candidate} candidate
   * @param {WordBox} box
   * @param {number} size
   * @param {boolean} bold
   * @param {boolean} names
   * @param {string} [of] its class
   */
  set(
    { x, y, words, anchor, leader },
    box,
    size,
    bold,
    names,
    of = bold ? "fd-bold" : "fd-d",
  ) {
    if (leader) {
      this.late.push(leaderElement(leader));
      this.lines.push(leader);
    }
    this.late.push(
      text(x, y, words, {
        class: of,
        "text-anchor": anchor === "start" ? null : anchor,
        "font-size": size === this.frame.size ? null : size,
      }),
    );
    this.lateGaps.push(this.gapOf(box));
    this.taken.push(grown(box, 1));
    this.said.push({ ...box, names });
  }

  /** What is set by now, for undo. @returns {Mark} */
  mark() {
    return {
      taken: this.taken.length,
      said: this.said.length,
      lines: this.lines.length,
      words: this.late.length,
      gaps: this.lateGaps.length,
    };
  }

  /**
   * Takes back all that was set since mark.
   *
   * @param {Mark} mark
   */
  undo(mark) {
    this.taken.length = mark.taken;
    this.said.length = mark.said;
    this.lines.length = mark.lines;
    this.late.length = mark.words;
    this.lateGaps.length = mark.gaps;
    this.spent = 0;
  }

  /** Takes the crumbs of a hairline between two words side by side away. */
  sweep() {
    this.said.forEach((a, i) => {
      for (const b of this.said.slice(i + 1)) {
        const [first, second] = a.left < b.left ? [a, b] : [b, a];
        const crumb = {
          left: first.right,
          top: Math.max(a.top, b.top),
          right: second.left,
          bottom: Math.min(a.bottom, b.bottom),
        };
        const width = crumb.right - crumb.left;
        if (width > 10 && width < 28 && crumb.bottom > crumb.top) {
          this.lateGaps.push(crumb);
        }
      }
    });
  }
}

/** The share of a word's width a line lies along it at least. */
const ALONG = 0.4;

/**
 * A box, wider by x on both sides and higher by y.
 *
 * @param {Box} box
 * @param {number} x
 * @param {number} y
 * @returns {Box}
 */
const widened = (box, x, y) => ({
  left: box.left - x,
  top: box.top - y,
  right: box.right + x,
  bottom: box.bottom + y,
});

/**
 * The element that makes a gap in the lines, of the page's colour.
 *
 * @param {Box} box
 */
export const gapElement = ({ left, top, right, bottom }) =>
  svg("rect", {
    class: "fd-gap",
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  });

/**
 * The upright line from a word, or the clock, to what it is of.
 *
 * @param {Line} line
 */
const leaderElement = ({ x1, y1, y2 }) =>
  svg("path", { class: "fd-lead", d: `M${x1} ${round(y1)}V${round(y2)}` });
