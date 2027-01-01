/**
 * What is wrong with the page as it stands, by its elements alone, so that
 * a word that is cut or a button too small for a finger is seen at every
 * width without a look at each picture. The drawing has its own measures,
 * see faults.js: here its words only mustn't touch the page's.
 */

/**
 * The faults of the page, or of the sheet that is open above it, each with
 * the words it is of, an empty list for none.
 *
 * @param {import("playwright").Page} page
 * @param {{ touch?: boolean, cuts?: boolean }} [how] whether a finger
 *   points, and whether a name of the pilot's own may end in dots
 */
export const faults = (page, how = {}) => page.evaluate(faultsIn, how);

/**
 * Where the arrows of a selector point on the page, by their shape: degrees
 * clockwise from up. An arrow is widest at its head.
 *
 * @param {import("playwright").Page} page
 * @param {string} selector
 */
export const arrows = (page, selector) =>
  page.evaluate(
    (which) =>
      [...document.querySelectorAll(which)].map((path) => {
        const length = path.getTotalLength();
        const outline = Array.from({ length: 100 }, (_, i) =>
          path
            .getPointAtLength((length * i) / 100)
            .matrixTransform(path.getScreenCTM()),
        );
        const apart = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
        const farthest = (from) =>
          outline.reduce((a, b) => (apart(from, b) > apart(from, a) ? b : a));
        const tail = farthest(farthest(outline[0]));
        const ends = [tail, farthest(tail)];
        const beside = ({ x, y }) =>
          Math.abs(
            (ends[1].x - ends[0].x) * (y - ends[0].y) -
              (ends[1].y - ends[0].y) * (x - ends[0].x),
          );
        const wing = outline.reduce((a, b) => (beside(b) > beside(a) ? b : a));
        const [from, to] = ends.sort((a, b) => apart(wing, b) - apart(wing, a));
        const up = Math.atan2(to.x - from.x, from.y - to.y);
        return ((up * 180) / Math.PI + 360) % 360;
      }),
    selector,
  );

/** Whether two directions are the same, as far as a shape tells them. */
export const isAlong = (a, b) => Math.abs(((a - b + 540) % 360) - 180) < 5;

/** Runs in the page, and so has all it needs in it. */
function faultsIn({ touch = false, cuts = false }) {
  /** What a finger hits, in px, as Apple and Google have it. */
  const TARGET = 44;
  const TARGETS =
    "a[href], button, .file, label:has(input), input, [role=radio], select, summary";
  const { clientWidth, scrollWidth } = document.documentElement;
  const root = document.querySelector("dialog[open]") ?? document.body;
  const seen = (element) =>
    !element.closest(".sr, noscript, .legs thead") &&
    element.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    });
  const nameOf = (element) =>
    `"${element.textContent.trim().replace(/\s+/g, " ").slice(0, 40)}"`;

  /** The first from an element up whose style is as told, null for none. */
  const upTo = (element, isIt) => {
    let one = element;
    while (one && !isIt(getComputedStyle(one))) {
      one = one.parentElement;
    }
    return one;
  };

  /** The row an element is in that scrolls to its sides, null for none. */
  const scrollerOf = (element) =>
    upTo(element.parentElement, ({ overflowX }) =>
      /auto|scroll/.test(overflowX),
    );

  /** What has a name end in dots, itself or around it, null for none. */
  const cutterOf = (element) =>
    upTo(element, ({ textOverflow }) => textOverflow === "ellipsis");

  /**
   * The lines of each text, without the space above and below letters, of
   * the page's own and of the drawing's.
   */
  const texts = [];
  const drawn = [];
  const walker = document.createTreeWalker(
    root,
    globalThis.NodeFilter.SHOW_TEXT,
  );
  while (walker.nextNode()) {
    const { currentNode: node } = walker;
    const element = node.parentElement;
    if (!node.data.trim() || !seen(element)) {
      continue;
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    // A name that ends in dots is no longer than its box, nor is what a row
    // shows that scrolls to its sides.
    const cutter = cuts ? cutterOf(element) : null;
    const end = cutter?.getBoundingClientRect().right ?? Infinity;
    const row = scrollerOf(element)?.getBoundingClientRect();
    const lines = [...range.getClientRects()]
      .map((line) => ({
        left: Math.max(line.left, row?.left ?? -Infinity),
        right: Math.min(line.right, end, row?.right ?? Infinity),
        top: line.top + line.height * 0.2,
        bottom: line.bottom - line.height * 0.2,
      }))
      .filter(({ left, right }) => right > left);
    if (lines.length === 0) {
      continue;
    }
    const list = element.closest(".fd") ? drawn : texts;
    list.push({ element, lines, name: `"${node.data.trim().slice(0, 40)}"` });
  }

  const wide = [...root.querySelectorAll("*")]
    .filter((element) => !element.closest("svg svg, .sr, noscript, .legs"))
    .filter((element) => element.localName !== "br" && seen(element))
    .filter((element) => {
      // What is cut on purpose may be wider than its frame, and what
      // scrolls is.
      if (
        element.closest(".leg > span, .fd-chart") ||
        scrollerOf(element) ||
        (cuts && cutterOf(element.parentElement))
      ) {
        return false;
      }
      const { left, right, width } = element.getBoundingClientRect();
      return width > 0 && (right > clientWidth + 1 || left < -1);
    })
    .map((element) => `wider than the page: ${nameOf(element)}`);
  if (scrollWidth > clientWidth) {
    wide.push(`the page is ${scrollWidth} px wide`);
  }

  const cut = texts.flatMap(({ element, lines, name }) => {
    for (let box = element; box !== root; box = box.parentElement) {
      const { overflowX, textOverflow } = getComputedStyle(box);
      if (overflowX === "visible" || (cuts && textOverflow === "ellipsis")) {
        continue;
      }
      const { left, right, top, bottom } = box.getBoundingClientRect();
      const isCut = lines.some(
        (line) =>
          line.right > right + 1 ||
          line.left < left - 1 ||
          line.bottom > bottom + 1 ||
          line.top < top - 1,
      );
      if (isCut) {
        return [`cut: ${name}`];
      }
    }
    return [];
  });

  const touching = texts.flatMap((one, i) =>
    [...texts.slice(i + 1), ...drawn].flatMap((other) => {
      // The bar covers what scrolls below it, and the suggestions what is there.
      const inBar = [one, other].filter(({ element }) =>
        element.closest(".bar, .pane .stay, .suggest"),
      );
      const isOver =
        inBar.length !== 1 &&
        one.lines.some((a) =>
          other.lines.some(
            (b) =>
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1,
          ),
        );
      return isOver ? [`${one.name} touches ${other.name}`] : [];
    }),
  );

  const small = !touch
    ? []
    : [...root.querySelectorAll(TARGETS)].flatMap((element) => {
        const inLabel = element.matches("input") && element.closest("label");
        // A link in a sentence is as high as its line.
        const inSentence =
          element.matches("a:not(.btn, .link, .tab, .brand, .about a)") &&
          element.closest("p, .sources");
        if (inLabel || inSentence || !seen(element) || element.closest(".fd")) {
          return [];
        }
        // Its frame may belong to it, see .tab in style/frame.css.
        const frame = getComputedStyle(element, "::before");
        const beyond =
          frame.content === "none"
            ? 0
            : -2 * Math.min(0, parseFloat(frame.top));
        const { width, height } = element.getBoundingClientRect();
        return Math.min(width, height) + beyond < TARGET - 0.5
          ? [`${width.toFixed()}x${height.toFixed()}: ${nameOf(element)}`]
          : [];
      });

  // An iPhone zooms in on a field with smaller letters as it is tapped, also
  // on a list that lies unseen over its value.
  const zooming = !touch
    ? []
    : [
        ...root.querySelectorAll(
          "input:not([type=file], [type=checkbox], [type=radio]), select, textarea",
        ),
      ].flatMap((field) => {
        const px = parseFloat(getComputedStyle(field).fontSize);
        return px < 16 && field.checkVisibility()
          ? [`letters of ${px} px in a field: ${field.id || field.dataset.do}`]
          : [];
      });

  // The parts of a bar end where their sizes say, or what is left up to
  // its mark would be less than told.
  const bars = [...root.querySelectorAll(".segs")]
    .filter(seen)
    .flatMap((bar) => {
      const parts = [...bar.children];
      const share = parts.reduce(
        (sum, part) => sum + parseFloat(part.style.width),
        0,
      );
      const { left, width } = bar.getBoundingClientRect();
      const end = parts[parts.length - 1].getBoundingClientRect().right;
      const off = end - left - (width * share) / 100;
      return Math.abs(off) > 1
        ? [`${off.toFixed(1)} px too long: ${nameOf(bar.closest(".card"))}`]
        : [];
    });

  const pen = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  const paint = (colour, opacity = 1) => {
    pen.globalAlpha = opacity;
    pen.fillStyle = colour;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const faint = texts.flatMap(({ element, lines: [{ left, top }], name }) => {
    // One that can't be tapped yet is meant to be.
    if (element.closest(":disabled")) {
      return [];
    }
    const around = [];
    for (let one = element; one; one = one.parentElement) {
      around.unshift(one);
    }
    let below = paint("#fff");
    let opacity = 1;
    for (const one of around) {
      const box = one.getBoundingClientRect();
      const style = getComputedStyle(one);
      opacity *= Number(style.opacity);
      // A word may stand beside what it is of, as those of a gauge do.
      if (left >= box.left - 1 && left <= box.right && top <= box.bottom) {
        below = paint(style.backgroundColor);
      }
    }
    const { color, fontSize, fontWeight } = getComputedStyle(element);
    const letters = paint(color, opacity);
    const [light, dark] = [letters, below].sort((a, b) => b - a);
    const ratio = (light + 0.05) / (dark + 0.05);
    const px = parseFloat(fontSize);
    const isLarge = px >= 24 || (px >= 18.66 && Number(fontWeight) >= 700);
    return ratio < (isLarge ? 3 : 4.5)
      ? [`faint, ${ratio.toFixed(2)}: ${name}`]
      : [];
  });

  return [
    ...new Set([
      ...wide,
      ...cut,
      ...touching,
      ...small,
      ...zooming,
      ...bars,
      ...faint,
    ]),
  ];
}
