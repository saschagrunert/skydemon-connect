  // ---- What the page's drawings are made of ------------------------------

  // The drawings are SVG of path, circle and text alone, with their sizes and
  // colours as attributes: no pattern, mask, clip path, gradient or filter,
  // as nobody has tried them in the EFB's engine, Coherent GT, and no id or
  // style, as SkyDemonConnect lets no style into the browser's window. Their
  // sizes are the EFB's px, also there, where the page is smaller.
  const DRAW = {
    white: "#fff",
    pale: "#c3c9d4", // text between dim and white
    dim: "#a0a8b8", // text that matters less
    grey: "#8b95a6", // a line that is over
    ground: "#5b6474",
    card: "#2c2f36", // behind the drawing: a card on the EFB's background
    sky: "#3aa0e0", // what goes on
    magenta: "#f58cf5", // the next point
  };
  // The smallest text: 10 px in the browser's window.
  const DRAW_TEXT_PX = 20;

  /**
   * A part of a text, one after the other: its words, its colour and whether
   * it is bold.
   * @typedef {[text: string, fill: string, bold?: boolean]} Words
   */

  /**
   * An element of a drawing: its name, its attributes and, of a text, words.
   * @typedef {{ tag: string, at: Record<string, string | number>, words?: Words[] }} Mark
   */

  /**
   * A drawing: how wide and high it is, in the EFB's px, how large the page
   * is, of its size there, what it shows, in words, and its marks.
   * @typedef {{ w: number, h: number, scale: number, label: string, marks: Mark[] }} Drawing
   */

  /**
   * How wide a drawing is, the size of the page's text around it, and how
   * large the page is: see SkyDemonConnectView.measure.
   * @typedef {{ w: number, font: number, scale: number }} Room
   */

  /**
   * Whether the engine draws SVG that comes as HTML. UNCONFIRMED in the sim:
   * that the EFB's does, as its avionics make theirs element by element.
   * Without, the page shows the figures in the drawings' place.
   */
  function drawsSvg() {
    if (typeof document === "undefined") {
      return false;
    }
    const box = document.createElement("div");
    box.innerHTML = '<svg><rect width="1" height="1"/></svg>';
    const rect = /** @type {any} */ (
      box.firstChild && box.firstChild.firstChild
    );
    return (
      !!rect &&
      rect.namespaceURI === "http://www.w3.org/2000/svg" &&
      typeof rect.getBBox === "function"
    );
  }

  /** v as an attribute: a number to a tenth. */
  function drawnValue(v) {
    return typeof v === "number" ? String(Math.round(v * 10) / 10) : v;
  }

  /** points, each [x, y], as a path's d. */
  function lineOf(points) {
    return points
      .map((p, i) => (i > 0 ? "L" : "M") + p.map(drawnValue).join(" "))
      .join("");
  }

  /**
   * About how wide text is, of size px: too wide rather than too narrow, as
   * the EFB's font isn't known.
   * @param {string} text
   * @param {number} size
   * @param {boolean} [bold]
   */
  function wideAs(text, size, bold) {
    let em = 0;
    for (const c of text) {
      em += /[ .,:·'il]/.test(c)
        ? 0.31
        : /[A-Z]/.test(c)
          ? 0.68
          : /[mw]/.test(c)
            ? 0.88
            : /\d/.test(c)
              ? 0.63
              : 0.56;
    }
    return em * size * (bold ? 1.05 : 1);
  }

  /** drawing as HTML. */
  function drawingHtml(/** @type {Drawing} */ drawing) {
    const { w, h, scale, label, marks } = drawing;
    const of = (tag, at, inner) =>
      "<" +
      tag +
      Object.keys(at)
        .map((k) => " " + k + '="' + escapeHtml(drawnValue(at[k])) + '"')
        .join("") +
      ">" +
      inner +
      "</" +
      tag +
      ">";
    return of(
      "svg",
      {
        class: "sdc-drawing",
        width: "100%",
        height: h * scale,
        viewBox: "0 0 " + drawnValue(w) + " " + drawnValue(h),
        preserveAspectRatio: "none",
        role: "img",
        "aria-label": label,
      },
      marks
        .map(({ tag, at, words = [] }) =>
          of(
            tag,
            at,
            words
              .map((part) => of("tspan", wordsAt(part), escapeHtml(part[0])))
              .join(""),
          ),
        )
        .join(""),
    );
  }

  /**
   * The attributes of a part of a text.
   * @param {Words} words
   * @returns {Record<string, string>}
   */
  function wordsAt([, fill, bold]) {
    return { fill, "font-weight": bold ? "bold" : "normal" };
  }

  /**
   * Makes svg, which shows the drawing was, show now, by the attributes and
   * the words that changed, so that its elements stay: false, and nothing
   * done, where now has others.
   * @param {Element} svg
   * @param {Drawing} was
   * @param {Drawing} now
   */
  function redraw(svg, was, now) {
    const size = (/** @type {Drawing} */ d) => [d.w, d.h, d.scale, d.label];
    const kind = (/** @type {Drawing} */ d) =>
      size(d)
        .concat(
          d.marks.map(({ tag, at, words = [] }) =>
            [tag, words.length].concat(Object.keys(at)).join(),
          ),
        )
        .join("\n");
    if (kind(was) !== kind(now)) {
      return false;
    }
    const set = (el, before, after) => {
      for (const k of Object.keys(after)) {
        const v = drawnValue(after[k]);
        if (v !== drawnValue(before[k])) {
          el.setAttribute(k, v);
        }
      }
    };
    now.marks.forEach((mark, i) => {
      const el = svg.childNodes[i];
      const old = was.marks[i];
      set(el, old.at, mark.at);
      (mark.words || []).forEach((words, j) => {
        const before = /** @type {Words[]} */ (old.words)[j];
        const part = el.childNodes[j];
        set(part, wordsAt(before), wordsAt(words));
        if (words[0] !== before[0]) {
          part.textContent = words[0];
        }
      });
    });
    return true;
  }
