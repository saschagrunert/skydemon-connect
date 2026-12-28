/**
 * Balances as the Go part tells them, made up of where a flight is, for the
 * drawing of the envelope: also of flights nobody would fly, but of which a
 * pilot sees by it that a number in SkyDemon is wrong.
 */
import { extentOf, limitsAt } from "../draw/envelope.js";

/** The DA40D's envelope. */
export const DA40D = [
  [2400, 780],
  [2400, 980],
  [2460, 1150],
  [2550, 1150],
  [2550, 780],
];

/** Into how many parts a way is cut to look where it passes a limit. */
const FINE = 400;

const mix = (a, b, share) => a.map((one, i) => one + (b[i] - one) * share);
const line = (from, to) =>
  Array.from({ length: 9 }, (_, i) => mix(from, to, i / 8));

/**
 * The balance of a flight: its takeoff, its landing and its empty tanks,
 * each [mm, kg], with the way straight between them.
 */
export function balanceOf({
  corners = DA40D,
  maxKg = 1150,
  takeoff,
  landing = [takeoff[0] - 2, takeoff[1] - 11],
  dry = [landing[0] - 8, landing[1] - 44],
}) {
  const envelope = { corners, maxKg, lateral: false };
  const { lowest, top } = extentOf(envelope);
  /** How far it is beyond each limit, below 0 for within it. */
  const beyond = ([mm, kg]) => {
    const [fore, aft] = limitsAt(corners, [
      mm,
      Math.min(Math.max(kg, lowest), top),
    ]);
    return {
      heavy: kg - top,
      light: lowest - kg,
      forward: fore - mm,
      aft: mm - aft,
    };
  };
  const most = (from, to) => {
    const all = Array.from({ length: FINE + 1 }, (_, i) =>
      beyond(mix(from, to, i / FINE)),
    );
    return ["forward", "aft", "heavy", "light"].map((limit) => {
      const by = Math.max(...all.map((one) => one[limit]));
      return { limit, by: Math.round(by), at: all.map((one) => one[limit]) };
    });
  };
  const breaches = (all, min) =>
    all
      .filter(({ by }) => by > 0)
      .map(({ limit, by, at }) => ({
        limit,
        by,
        min,
        left: 60 - at.findIndex((one) => one > 0) / 10,
        tanks: false,
      }))
      .sort((a, b) => b.left - a.left);
  const flown = most(takeoff, landing);
  const now = breaches(flown, 0);
  const then = breaches(most(landing, dry), null);
  const point = ([mm, kg]) => ({ mm: Math.round(mm), kg: Math.round(kg) });
  return {
    state: now.length > 0 ? "outside" : then.length > 0 ? "later" : "inside",
    missing: [],
    envelope,
    takeoff: point(takeoff),
    landing: point(landing),
    noFuel: point(dry),
    path: line(takeoff, landing),
    rest: line(landing, dry),
    outside: now.length > 0 ? now : then,
    room:
      now.length > 0
        ? []
        : flown
            .map(({ limit, by, at }) => ({
              limit,
              by: Math.max(0, -by),
              // Of an hour, by where it is the nearest, but for the takeoff.
              min:
                Math.round(at[0]) === by
                  ? 0
                  : Math.round((60 * at.indexOf(Math.max(...at))) / FINE),
            }))
            .sort((a, b) => a.by - b.by),
  };
}

/** Flights whose drawing has little room, by what is hard of them. */
export const HARD = {
  inside: { takeoff: [2470, 1050] },
  "on the aft limit": { takeoff: [2550, 1000] },
  "1 mm from the aft limit": { takeoff: [2549, 1000] },
  "2 mm from the forward limit": { takeoff: [2402, 900] },
  "in the upper corner": { takeoff: [2462, 1149] },
  "too far forward": { takeoff: [2400, 1050] },
  "81 mm too far forward": { takeoff: [2362, 1100] },
  "100 mm too far forward": { takeoff: [2325, 1050] },
  "150 mm too far forward": { takeoff: [2275, 1050] },
  "300 mm too far forward": { takeoff: [2125, 1050] },
  "3 m too far forward": { takeoff: [-600, 1050] },
  "far too far forward, and too heavy": { takeoff: [2300, 1400] },
  "far too far forward, and too light": { takeoff: [2300, 700] },
  "100 mm too far aft": { takeoff: [2650, 1050] },
  "300 mm too far aft": { takeoff: [2850, 1050] },
  "a little too far aft, and back": {
    takeoff: [2560, 1140],
    landing: [2540, 1040],
  },
  "3 m too far aft": { takeoff: [5550, 1050] },
  "too far aft, a little too heavy": { takeoff: [2616, 1165] },
  "too heavy": { takeoff: [2500, 1172] },
  "far too heavy": { takeoff: [2500, 2000] },
  "too light": { takeoff: [2500, 700], landing: [2496, 670] },
  "too light later": {
    takeoff: [2470, 850],
    landing: [2470, 810],
    dry: [2470, 760],
  },
  "a maximum below the corners": { takeoff: [2445, 1050], maxKg: 1000 },
  "a maximum far below them": { takeoff: [2500, 1100], maxKg: 850 },
  "a maximum just below them": { takeoff: [2500, 1100], maxKg: 1145 },
  "above that": { takeoff: [2500, 1160], maxKg: 1145 },
  "beside such a maximum": { takeoff: [2570, 1060], maxKg: 1080 },
  "from one limit to the other": {
    takeoff: [2540, 1140],
    landing: [2411, 890],
    dry: [2376, 840],
  },
  "too heavy, and a long way forward": {
    corners: [
      [2363, 780],
      [2363, 980],
      [2430, 1091],
      [2549, 1091],
      [2549, 780],
    ],
    maxKg: 1091,
    takeoff: [2473, 1108],
    landing: [2397, 893],
    dry: [2380, 850],
  },
  "a narrow envelope": {
    corners: [
      [2480, 600],
      [2480, 1100],
      [2505, 1200],
      [2520, 1200],
      [2520, 600],
    ],
    maxKg: 1200,
    takeoff: [2460, 1100],
    landing: [2530, 920],
    dry: [2550, 880],
  },
  "with its fuel far forward": {
    takeoff: [2440, 1060],
    landing: [2458, 1030],
    dry: [2540, 920],
  },
  "with its fuel far aft": {
    takeoff: [2535, 1060],
    landing: [2515, 1030],
    dry: [2425, 920],
  },
  "ahead of the datum": {
    corners: DA40D.map(([mm, kg]) => [mm - 2550, kg]),
    takeoff: [-60, 1050],
  },
};

/**
 * What is wrong with the drawings of balances, each by its name: words that
 * touch another word, a mark or the ruler, or go past the picture's edge, a
 * ruler broken where it needn't be, or not where it is, and an envelope that
 * is hardly seen, or a mark without its name and its weight. Runs in the
 * page, and so has all it needs in it.
 *
 * @param {{ balances: [string, object][], width: number }} of
 */
export async function drawnWrong({ balances, width }) {
  const app = document.querySelector('script[src$="app.js"]').src;
  const { mountGravity } = await import(
    new URL("draw/balance.js", app).toString()
  );
  await document.fonts.ready;
  const place = document.createElement("div");
  place.style.cssText = `position:absolute;left:100px;top:100px;width:${width}px`;
  document.body.append(place);
  const wrong = balances.flatMap(([name, balance]) => {
    const gravity = mountGravity(place);
    gravity.show(balance);
    const edge = place.getBoundingClientRect();
    const boxes = (names) =>
      [...place.querySelectorAll(names)].map((one) => {
        const { left, right, top, bottom } = one.getBoundingClientRect();
        // Of a word without the space above and below its letters, of a line
        // with what it is thick.
        const isWord = one.localName === "text";
        const off = isWord ? (bottom - top) * 0.22 : -2;
        return {
          said: one.textContent || one.getAttribute("class"),
          left: isWord ? left : left - 2,
          right: isWord ? right : right + 2,
          top: top + off,
          bottom: bottom - off,
        };
      });
    const texts = boxes("text");
    const marks = boxes("circle:not(.wb-look), .wb-pill, .wb-ruler");
    const meets = (a, b) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const [envelope] = boxes(".wb-in");
    const all = [
      ...texts
        .filter((one) => one.left < edge.left - 1 || one.right > edge.right + 1)
        .map(({ said }) => `"${said}" is past the edge`),
      ...texts.flatMap((one, i) =>
        [...texts.slice(i + 1), ...marks]
          .filter((other) => meets(one, other))
          .map((other) => `"${one.said}" touches "${other.said}"`),
      ),
    ];
    // The number's own dot goes where the takeoff's stands for it.
    const [dot] = boxes(".wb-dot");
    const isTwice = boxes(".wb-look").some(
      (look) =>
        look.left > dot.right &&
        look.left - dot.right < 14 &&
        Math.abs(look.top - dot.top) < 6,
    );
    if (isTwice && boxes(".wb-pill").length === 0) {
      all.push("two dots stand before its number");
    }
    // One that isn't to scale is two lines, and two that break it.
    const parts = marks.filter(({ said }) => /^wb-ruler/.test(said)).length;
    const isBroken = parts === 4;
    if (/^3 m/.test(name) ? !isBroken : width > 300 && parts !== 1) {
      all.push(`its ruler has ${parts} parts`);
    }
    const { takeoff, landing, noFuel } = balance;
    for (const [mark, { kg }] of [
      ["Takeoff", takeoff],
      ["Landing", landing],
      ["No fuel", noFuel],
    ]) {
      const said = `${mark} ${kg.toLocaleString("en-US")}`;
      if (!texts.some((one) => one.said.replace(/\s*kg$/, "") === said)) {
        all.push(`"${said}" isn't there`);
      }
    }
    if (!(envelope.right - envelope.left > 23)) {
      all.push("no envelope is seen");
    }
    gravity.destroy();
    return all.map((what) => `${name}, ${width} px: ${what}`);
  });
  place.remove();
  return wrong;
}
