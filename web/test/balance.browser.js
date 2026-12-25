/**
 * Whether a flight is within the balance limits of its aircraft, as the
 * page shows it: at the takeoff weight, on its card with the envelope, on
 * the aircraft page and beside other choices.
 */
import assert from "node:assert/strict";
import { HARD, balanceOf, drawnWrong } from "./balances.js";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  DA40,
  MOVING,
  PC,
  PHONE,
  answers,
  changed,
  load,
  open,
  row,
  settled,
  textOf,
} from "./pilot.js";

const THERE = "EDKB-EDFE.flightplan";

/** All loads of the route, kg, in the order of its places. */
const crew = (...loads) =>
  ["Pilot", "Front Passenger", "Row 1 Left", "Row 1 Right", "Baggage"].map(
    (point, i) => load(point, loads[i]),
  );

/** The arms of the auxiliary and of the main tank, mm. */
const tanks =
  (...arms) =>
  (text) => {
    const left = [...arms];
    return text.replace(
      /(<FuelLoadingPoint [^>]*LeverArm=")[^"]*/g,
      (_, start) => start + left.shift(),
    );
  };

const envelope = (corners) => (text) =>
  text.replace(/ Envelope="[^"]*"/, ` Envelope="${corners}"`);

const maximum = (kg) => (text) =>
  text.replace(/ MaximumWeight="[^"]*"/, ` MaximumWeight="${kg}"`);

/** The route with all of the changes. */
const changedRoute = (...changes) =>
  changed(THERE, (text) => changes.reduce((all, one) => one(all), text));

const HELP =
  "Change people, baggage or fuel in SkyDemon, then open the route here again.";

/**
 * A flight of each state: what the pilot saved, what is said below the
 * takeoff weight, on a phone in fewer words, and on the card, how many marks
 * of the drawing are amber, what it says of the flight to who doesn't see it,
 * and which parts of the flight's way it dots, being beyond a limit.
 */
const STATES = {
  inside: {
    changes: [],
    line: "balance inside",
    said: "Inside, 20 mm from the forward limit Takeoff to landing, nearest at takeoff.",
    rows: "Takeoff 2,445 mm 1,050 kg Landing 2,443 mm 1,039 kg No fuel 2,435 mm 995 kg",
    told: "is in it, 20 mm to the forward limit and 105 mm to the aft limit",
  },
  later: {
    changes: [...crew(75, 0, 80, 80, 0), tanks(2300, 2300)],
    line: "balance inside to landing",
    short: "inside to landing",
    said: "Inside, 5 mm from the aft limit Too far aft once less than 18.3 L are left.",
    rows: "Takeoff 2,542 mm 1,115 kg Landing 2,545 mm 1,104 kg No fuel 2,555 mm 1,060 kg",
    told: "is in it, 94 mm to the forward limit and 5 mm to the aft limit",
    out: ["wb-on"],
  },
  outside: {
    changes: crew(78, 0, 75, 75, 0),
    line: "balance 2 mm too far aft",
    short: "too far aft",
    said: "Outside, 2 mm too far aft Past the limit from the start.",
    rows: "Takeoff 2,552 mm 1,108 kg Landing 2,551 mm 1,097 kg No fuel 2,547 mm 1,053 kg",
    fine: HELP,
    amber: 3,
    told: "is outside it, 2 mm too far aft",
    out: ["wb-on", "wb-way"],
  },
  "outside at the landing": {
    changes: [...crew(75, 0, 80, 91, 0), tanks(2300, 2300)],
    line: "balance 2 mm too far aft",
    short: "too far aft",
    said: "Outside, 2 mm too far aft Past the limit after 12 min.",
    rows: "Takeoff 2,549 mm 1,126 kg Landing 2,552 mm 1,115 kg No fuel 2,562 mm 1,071 kg",
    fine: HELP,
    amber: 2,
    told: "is outside it, 2 mm too far aft",
    out: ["wb-on", "wb-way"],
  },
  // The weight's own card says what to do.
  "too heavy": {
    changes: crew(90, 85, 60, 40, 12),
    line: "balance outside",
    said: "Outside, 17 kg too heavy Past the limit from the start.",
    rows: "Takeoff 2,512 mm 1,167 kg Landing 2,511 mm 1,156 kg No fuel 2,506 mm 1,112 kg",
    amber: 3,
    told: "is outside it, 17 kg too heavy",
    // After the landing it goes along the ruler.
    out: ["wb-way"],
  },
  // The limits end before that does.
  "too heavy for them": {
    changes: [...crew(90, 85, 60, 40, 12), maximum(1200)],
    line: "17 kg over the balance limits",
    short: "balance outside",
    said: "Outside, 17 kg too heavy Past the limit from the start. The balance limits end at 1,150 kg.",
    rows: "Takeoff 2,512 mm 1,167 kg Landing 2,511 mm 1,156 kg No fuel 2,506 mm 1,112 kg",
    fine: HELP,
    amber: 3,
    told: "is outside it, 17 kg too heavy",
    out: ["wb-way"],
  },
  both: {
    changes: crew(80, 0, 95, 90, 10),
    line: "balance 32 mm too far aft",
    short: "too far aft",
    said: "Outside, 32 mm too far aft From the start. Also 5 kg too heavy.",
    rows: "Takeoff 2,582 mm 1,155 kg Landing 2,581 mm 1,144 kg No fuel 2,579 mm 1,100 kg",
    amber: 3,
    told: "is outside it, 32 mm too far aft and 5 kg too heavy",
    out: ["wb-on", "wb-way"],
  },
  tanks: {
    changes: [
      ...crew(75, 0, 75, 70, 0),
      tanks(2200, 3060),
      load("Main Fuel Tank", 37),
      load("Auxiliary Fuel Tank", 37),
    ],
    line: "balance depends on the tanks",
    short: "balance unsure",
    said: "Depends on which tank is used first At worst 5 mm too far aft.",
    rows: "Takeoff 2,549 mm 1,100 kg Landing 2,548 mm 1,089 kg No fuel 2,545 mm 1,045 kg",
    fine: HELP,
    told: "may be outside it, 5 mm too far aft",
  },
  unknown: {
    changes: [envelope("")],
    line: "balance not checked",
    said: "Not checked The aircraft has no balance limits in SkyDemon.",
  },
  // What is above the maximum weight isn't drawn.
  "a maximum below their upper corners": {
    changes: [maximum(1100)],
    line: "balance inside",
    said: "Inside, 20 mm from the forward limit Takeoff to landing, nearest at takeoff.",
    rows: "Takeoff 2,445 mm 1,050 kg Landing 2,443 mm 1,039 kg No fuel 2,435 mm 995 kg",
    told: "is in it, 20 mm to the forward limit and 105 mm to the aft limit",
    top: 1100,
  },
  "a maximum below the limits": {
    changes: [maximum(750)],
    line: "balance not checked",
    said: "Not checked Its maximum weight is below all of its balance limits in SkyDemon.",
  },
  "arms to the side": {
    changes: [
      (text) => text.replace(/LeverArmLat="[^"]*"/, 'LeverArmLat="-200.00"'),
    ],
    line: "balance inside",
    said: "Inside, 20 mm from the forward limit Takeoff to landing, nearest at takeoff.",
    rows: "Takeoff 2,445 mm 1,050 kg Landing 2,443 mm 1,039 kg No fuel 2,435 mm 995 kg",
    fine: "Arms across the aircraft aren't checked.",
    told: "is in it, 20 mm to the forward limit and 105 mm to the aft limit",
  },
};

/** Opens a flight of one of them: a file of its own each time. */
async function fly(page, url, changes, ...others) {
  // Nothing of the flight before comes back.
  await page.addInitScript(() => sessionStorage.clear());
  await page.goto(url);
  const files = [
    changes.length > 0 ? await changedRoute(...changes) : THERE,
    ...others,
  ];
  await open(page, ...files);
  await page.locator(".facts").waitFor();
  await settled(page);
}

/** A text with its fixed spaces as plain ones. */
const plain = (text) => text.replaceAll("\u00a0", " ");

/** All of an element, also what a screen reader alone hears. */
const wholeOf = async (locator) =>
  (await locator.textContent()).replace(/\s+/g, " ").trim();

const card = (page) => page.locator(".card.balance");

/** What the envelope of the card shows, places in px of its picture. */
const drawnIn = (page) =>
  card(page).evaluate((element) => {
    const picture = element.querySelector("svg");
    const all = (names) => [...picture.querySelectorAll(names)];
    const middle = (one) => {
      const { x, y, width, height } = one.getBBox();
      return [x + width / 2, y + height / 2];
    };
    // Two that are close are one mark, from the landing to the takeoff.
    const landing = () => {
      const [ring] = all(".wb-ring");
      const { x, y } = ring ?? all(".wb-hole")[0].getPointAtLength(0);
      return ring ? middle(ring) : [x, y];
    };
    const { x, y, width, height } = all(".wb-in")[0].getBBox();
    const names = all("text").map((one) => [one.textContent, middle(one)[1]]);
    return {
      label: picture.getAttribute("aria-label"),
      number: all("text:has(.wb-big)").map((one) => one.textContent),
      out: all(".wb-out").map((one) => one.classList[0]),
      envelope: { x, y, width, height },
      takeoff: middle(all(".wb-dot")[0]),
      landing: landing(),
      dry: middle(all(".wb-dry")[0]),
      names: Object.fromEntries(names),
      words: all("text").map((one) => ({
        said: one.textContent.replaceAll("\u00a0", " "),
        at: middle(one),
      })),
      sides: all(".wb-side").map((one) => {
        const [from, to] = [0, one.getTotalLength()].map((at) =>
          one.getPointAtLength(at),
        );
        return { from: [from.x, from.y], to: [to.x, to.y] };
      }),
      rulers: all(".wb-ruler").map((one) => {
        const end = one.getPointAtLength(one.getTotalLength());
        // How near it comes to the thick line of the limit.
        const [side] = all(".wb-side");
        const long = side.getTotalLength();
        const near = Array.from({ length: 501 }, (_, i) => {
          const spot = side.getPointAtLength((long * i) / 500);
          return Math.hypot(spot.x - end.x, spot.y - end.y);
        });
        return Math.min(...near);
      }),
    };
  });

/** The arm and the mass of each row of the card, "2,445 mm 1,050 kg". */
const placesIn = (rows) =>
  [...rows.matchAll(/([\d,]+) mm ([\d,]+) kg/g)].map(([, ...both]) =>
    both.map((one) => Number(one.replace(",", ""))),
  );

/** Whether the envelope has the flight where its rows say it is. */
async function isInPlace(page, name) {
  const { said, rows, told, out = [], top = 1150 } = STATES[name];
  const is = await drawnIn(page);
  assert.equal(
    is.label,
    `The envelope, 2,400 to 2,550 mm and 780 to ${top.toLocaleString("en")} kg. ` +
      `The flight ${told}.`,
    name,
  );
  // The one number is the verdict's, but for one that depends on more.
  const number = name === "tanks" ? [] : [said.match(/[\d,]+ (mm|kg)/)[0]];
  assert.deepEqual(is.number.map(plain), number, name);
  assert.deepEqual(is.out, out, name);

  const { x, y, width, height } = is.envelope;
  const [mmPx, kgPx] = [width / 150, height / (top - 780)];
  const where = [is.takeoff, is.landing, is.dry];
  for (const [i, [mm, kg]] of placesIn(rows).entries()) {
    const [right, down] = [
      where[i][0] - (x + (mm - 2400) * mmPx),
      where[i][1] - (y + (top - kg) * kgPx),
    ];
    // The rows have both rounded.
    assert.ok(
      Math.abs(right) < 0.6 * mmPx + 0.2 && Math.abs(down) < 0.6 * kgPx + 0.2,
      `${name}, ${mm} mm, ${kg} kg: ${right}, ${down} px off`,
    );
  }
  assert.ok(is.names.Takeoff < is.names.Landing, name);

  // The figures of the envelope are at their ends of it.
  const at = (said) => {
    const [word, ...others] = is.words.filter((one) => one.said === said);
    assert.ok(word && others.length === 0, `${name}: "${said}"`);
    return word.at;
  };
  const highest = at(`${top.toLocaleString("en")} kg`);
  assert.ok(Math.abs(highest[1] - y) < 12, `${name}, the top`);
  assert.ok(Math.abs(at("780 kg")[1] - y - height) < 12, `${name}, the foot`);
  const [fore, aft] = [at("forward 2,400"), at("aft 2,550 mm")];
  assert.ok(Math.abs(fore[0] - x) < 60 && fore[1] > y + height, name);
  assert.ok(Math.abs(aft[0] - x - width) < 60 && aft[1] > y + height, name);

  // The limit that is told is the thick one, and the ruler ends at it.
  const { from, to } = is.sides[0];
  const [, limit] = told.match(/(forward|aft|too heavy)/);
  const [left, right] = [Math.min(from[0], to[0]), Math.max(from[0], to[0])];
  if (limit === "too heavy") {
    assert.ok(Math.abs(from[1] - y) < 1 && Math.abs(to[1] - y) < 1, name);
  } else if (limit === "forward" && !told.includes("too far")) {
    // Inside, the nearer of the two.
    const isAft = said.includes("aft limit");
    assert.ok(Math.abs(isAft ? right - x - width : left - x) < 1, name);
  } else {
    assert.ok(Math.abs(right - x - width) < 1, name);
  }
  assert.equal(is.rulers.length, name === "tanks" ? 0 : 1, name);
  // Of a flight that is too heavy, too, it is a little above that.
  const near = name === "both" ? 3 : 1;
  assert.ok(
    is.rulers.every((off) => off < near),
    `${name}: ${is.rulers} px`,
  );
}

browserTest(
  "whether a flight is in balance is told at its weight and on a card",
  PC,
  async ({ page, url }) => {
    for (const [name, state] of Object.entries(STATES)) {
      await fly(page, url, state.changes);
      const { line, said, rows, fine, amber = 0 } = state;
      assert.ok((await answers(page)).endsWith(" " + line), name);
      assert.equal(await textOf(card(page).locator(".verdict")), said, name);
      const list = card(page).locator(".rows");
      assert.equal(await list.count(), rows ? 1 : 0, name);
      assert.equal(rows && (await textOf(list)), rows, name);
      assert.deepEqual(
        await card(page).locator(".fine").allInnerTexts(),
        fine ? [fine] : [],
        name,
      );
      assert.equal(await card(page).locator(".wb-bad").count(), amber, name);
      assert.equal(await card(page).locator("svg").count(), rows ? 1 : 0, name);
      if (rows) {
        await isInPlace(page, name);
      }
      // Only what isn't checked is said to be so.
      assert.match(
        await textOf(page.locator(".limits")),
        !rows
          ? /Not checked: balance, terrain, airspace\./
          : /Not checked: terrain, airspace\./,
        name,
      );
    }
  },
);

browserTest(
  "on a phone it is told in few words without a scroll, aloud in full",
  PHONE,
  async ({ page, url }) => {
    for (const [name, state] of Object.entries(STATES)) {
      await fly(page, url, state.changes);
      const line = page.locator(".nums .num:last-child .s").last();
      const { short = state.line } = state;
      const [shown] = await line
        .locator(":scope > [aria-hidden]")
        .allInnerTexts();
      assert.equal(shown ?? (await textOf(line)), short, name);
      assert.ok((await textOf(line)).endsWith(state.line), name);
      const isFine = /inside|not checked/.test(state.line);
      assert.equal(await line.getAttribute("aria-live"), isFine ? "off" : null);
      // Amber to look at it, open to know of it.
      const dots = await line
        .locator(".dot")
        .evaluateAll((all) => all.map((dot) => dot.className));
      const own = name === "later" ? ["dot open"] : [];
      assert.deepEqual(dots, isFine ? own : ["dot amber"], name);
      const { y, height } = await line.boundingBox();
      assert.ok(y + height < 300, `${name}: ${y} px down`);
    }
  },
);

browserTest(
  "on the smallest phone it is one line, so that no pick moves the page",
  // Chromium has words wider here than on a phone.
  { ...PHONE, viewport: { width: 320, height: 700 }, only: "webkit" },
  async ({ page, url }) => {
    for (const [name, { changes }] of Object.entries(STATES)) {
      await fly(page, url, changes);
      const line = page.locator(".nums .num:last-child .s").last();
      const { height } = await line.boundingBox();
      assert.ok(height < 22, `${name}: ${await line.innerText()}, ${height}`);
    }
  },
);

/** Around the widths at which the card or the page is another. */
const WIDTHS = [300, 320, 390, 720, 768, 1024, 1180, 1440];

/** Those, and with fuel far forward: empty tanks are where the names are. */
const DRAWN = {
  ...STATES,
  drifting: { changes: [...crew(90, 80, 60, 30, 0), tanks(1900, 1900)] },
};

browserTest(
  "no word of the balance touches another or its card's edge",
  PC,
  async ({ page, url }) => {
    const wrong = [];
    for (const [name, { changes }] of Object.entries(DRAWN)) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await fly(page, url, changes);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        // The drawing follows its width with the next frame.
        await settled(page);
        const outside = await card(page).evaluate((element) => {
          const picture = element.querySelector("svg");
          const wide = Number(picture?.getAttribute("width"));
          if (picture && wide !== picture.parentElement.clientWidth) {
            return [`drawn for another width, ${wide} px`];
          }
          const { left, right, bottom } = element.getBoundingClientRect();
          const pad = parseFloat(getComputedStyle(element).paddingLeft);
          const dot = element.querySelector(".wb-dry")?.getBoundingClientRect();
          return [...element.querySelectorAll("svg text, .rows span")]
            .filter((word) => {
              const box = word.getBoundingClientRect();
              return (
                box.left < left + pad - 1 ||
                box.right > right - pad + 1 ||
                box.bottom > bottom ||
                (dot &&
                  box.left < dot.right &&
                  box.right > dot.left &&
                  box.top + 3 < dot.bottom &&
                  box.bottom - 3 > dot.top)
              );
            })
            .map((word) => `past the edge or on a dot: ${word.textContent}`);
        });
        for (const text of [
          ...(await faults(page, { cuts: true })),
          ...outside,
        ]) {
          wrong.push(`${name}, ${width} px: ${text}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
  },
);

/**
 * Counts how often the envelope is drawn, and its room asked for, while the page does
 * something.
 */
async function drawings(page, act) {
  await page.evaluate(() => {
    globalThis.drawn = 0;
    // To ask for the room of the picture is what takes long.
    globalThis.asked = 0;
    const own = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "clientWidth",
    );
    Object.defineProperty(Element.prototype, "clientWidth", {
      ...own,
      get() {
        globalThis.asked += this.classList.contains("wb") ? 1 : 0;
        return own.get.call(this);
      },
    });
    globalThis.sees = new MutationObserver(() => {
      globalThis.drawn++;
    });
    globalThis.sees.observe(document.querySelector(".card.balance svg"), {
      childList: true,
    });
  });
  await act();
  await page.waitForTimeout(500);
  return page.evaluate(() => {
    globalThis.sees.disconnect();
    return { drawn: globalThis.drawn, asked: globalThis.asked };
  });
}

for (const [moves, motion] of [
  [true, MOVING],
  [false, {}],
]) {
  browserTest(
    moves
      ? "a pick moves the flight in the envelope"
      : "a pick has the flight in its place at once where nothing moves",
    { ...PC, ...motion },
    async ({ page, url }) => {
      await fly(page, url, [], CESSNA);
      const picture = () =>
        page.locator(".card.balance svg").getAttribute("aria-label");
      const rows = () => textOf(card(page).locator(".rows"));
      const before = await rows();
      const { drawn: count, asked } = await drawings(page, () =>
        row(page, "7,500 ft").click(),
      );
      assert.ok(asked <= 3, `asked for the room ${asked} times`);
      assert.ok(moves ? count > 1 : count === 1, `drawn ${count} times`);
      assert.notEqual(await rows(), before);
      // In another aircraft's envelope it is at once.
      await page.locator('.fd-ask [data-question="aircraft"]').click();
      const { drawn } = await drawings(page, () => row(page, "D-EYYY").click());
      assert.equal(drawn, 1);
      assert.match(
        await picture(),
        /^The envelope, 890 to 1,200 mm and 680 to 1,111 kg\. The flight is in it, \d+ mm to the forward limit and \d+ mm to the aft limit\.$/,
      );
    },
  );
}

browserTest(
  "the aircraft page has the envelope, or why there is none",
  PC,
  async ({ page, url }) => {
    const shown = async (file) => {
      await page.goto(url);
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await open(page, file);
      await page.locator(".air-head").waitFor();
      await settled(page);
      const limits = page.locator(".cmp .r", { hasText: "Balance limits" });
      return {
        // Not every browser has a space between the two.
        text: (await textOf(limits.locator(".val"))).replace(/: ?/, ": "),
        why: await limits.locator(".fine").allInnerTexts(),
        labels: await limits
          .locator("svg")
          .evaluateAll((all) =>
            all.map((one) => one.getAttribute("aria-label")),
          ),
      };
    };
    assert.deepEqual(await shown(DA40), {
      text: "SkyDemon: 2,400 to 2,550 mm",
      why: [],
      labels: [
        "The envelope: its corners are 2,400 mm at 780 kg, " +
          "2,400 mm at 980 kg, 2,460 mm at 1,150 kg, 2,550 mm at 1,150 kg, " +
          "2,550 mm at 780 kg. The empty aircraft is at 2,443 mm and 825 kg.",
      ],
    });
    // The figures are at their corners, and the empty aircraft is where its
    // arm and its mass put it.
    const words = await page.locator(".cmp .wb svg").evaluate((picture) => {
      const box = picture.querySelector(".wb-fill").getBBox();
      return [...picture.querySelectorAll("text")].map((one) => {
        const { x, y, width, height } = one.getBBox();
        return [
          one.textContent.replaceAll("\u00a0", " "),
          (x + width / 2 - box.x) / box.width,
          (y + height / 2 - box.y) / box.height,
        ];
      });
    });
    assert.deepEqual(
      words.map(([said]) => said),
      [
        ...["780 kg", "980 kg", "1,150 kg", "2,400", "2,460", "2,550 mm"],
        ...["forward", "aft", "Empty 825 kg, 2,443 mm"],
      ],
    );
    for (const [said, right, down] of words) {
      const [figure, unit] = said.replace(",", "").split(" ");
      if (unit === "kg") {
        const own = (1150 - Number(figure)) / 370;
        assert.ok(right > 1 && Math.abs(down - own) < 0.02, `${said}: ${down}`);
      } else if (Number(figure)) {
        const own = (Number(figure) - 2400) / 150;
        assert.ok(down > 1 && Math.abs(right - own) < 0.1, `${said}: ${right}`);
      }
    }
    const [across, down] = await page
      .locator(".cmp .wb svg")
      .evaluate((picture) => {
        const box = picture.querySelector(".wb-fill").getBBox();
        const dot = picture.querySelector(".wb-dot");
        return [
          (dot.getAttribute("cx") - box.x) / box.width,
          (dot.getAttribute("cy") - box.y) / box.height,
        ];
      });
    assert.ok(Math.abs(across - 43 / 150) < 0.01, `${across} across`);
    assert.ok(Math.abs(down - 325 / 370) < 0.01, `${down} down`);
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      assert.deepEqual(await faults(page), [], `${width} px`);
      const { width: wide } = await page.locator(".cmp .wb svg").boundingBox();
      assert.ok(wide <= 416 && wide > 250, `${wide} of ${width} px`);
    }
    await page.setViewportSize(PC.viewport);
    const crossed = "2400,780,2550,1150,2400,1150,2550,780";
    assert.deepEqual(await shown(await changed(DA40, envelope(crossed))), {
      text: "SkyDemon: 2,400 to 2,550 mm",
      why: ["The lines of its balance limits cross in SkyDemon."],
      labels: [],
    });
    const heads = () => page.locator(".cmp h3").allInnerTexts();
    const moments = (text) =>
      text.replace(/ EnvelopeType="[^"]*"/, ' EnvelopeType="Moment"');
    assert.deepEqual(await shown(await changed(DA40, moments)), {
      text: "SkyDemon: not usable here",
      why: ["Its balance limits aren't set by arm and weight in SkyDemon."],
      labels: [],
    });
    assert.ok(!(await heads()).includes("Still empty in SkyDemon"));
    assert.deepEqual(await shown(await changed(DA40, envelope(""))), {
      text: "SkyDemon: not known",
      why: [],
      labels: [],
    });
    assert.ok((await heads()).includes("Still empty in SkyDemon"));
  },
);

browserTest(
  "beside other aircraft one out of balance is marked, one unknown told",
  PC,
  async ({ page, url }) => {
    const ask = () =>
      page.locator('.fd-ask [data-question="aircraft"]').click();
    const limits = () => textOf(page.locator(".limits"));
    await fly(page, url, STATES.outside.changes, CESSNA);
    await ask();
    const said = async (name) =>
      (await row(page, name).getAttribute("aria-label")) ??
      wholeOf(row(page, name));
    assert.match(await said("D-EXXX"), /2 mm too far aft/);
    assert.doesNotMatch(await said("D-EYYY"), /aft|balance/);
    assert.match(await limits(), /Not checked: terrain, airspace\./);

    await fly(page, url, STATES.tanks.changes, CESSNA);
    await ask();
    assert.match(await said("D-EXXX"), /balance depends on the tanks/);

    await fly(page, url, [], await changed(CESSNA, envelope("")));
    assert.match(await limits(), /Not checked: terrain, airspace\./);
    await ask();
    assert.doesNotMatch(await said("D-EYYY"), /balance/);
    assert.match(
      await limits(),
      /Not checked: balance of D-EYYY, terrain, airspace\./,
    );
    await row(page, "D-EYYY").click();
    assert.match(await limits(), /Not checked: balance, terrain, airspace\./);
    assert.match(await answers(page), /balance not checked$/);
  },
);

browserTest(
  "two routes with other loads are each marked with their own fault",
  PC,
  async ({ page, url }) => {
    const rhine = await changed("EDKB-EDFE Rhine.flightplan", (text) =>
      crew(78, 0, 90, 90, 0).reduce((all, one) => one(all), text),
    );
    await fly(page, url, crew(90, 85, 60, 40, 12), rhine);
    await page.locator('.fd-ask [data-question="route"]').click();
    const options = page.locator(".hero .fd-option");
    assert.equal(await options.count(), 2);
    const [own, other] = await options.evaluateAll((all) =>
      all.map((one) => one.getAttribute("aria-label")),
    );
    assert.match(own, /, 17 kg over maximum$/);
    assert.match(other, /, \d+ mm too far aft$/);
    // Seen as well as heard.
    const seen = await options.evaluateAll((all) =>
      all.map((one) => one.textContent),
    );
    assert.match(seen[0], /●\s*17\s*kg over/);
    assert.match(seen[1], /●.*too far aft/);
  },
);

browserTest(
  "a tile of a route says what is wrong before the altitude in full",
  { ...PHONE },
  async ({ page, url }) => {
    const rhine = await changed("EDKB-EDFE Rhine.flightplan", (text) =>
      crew(78, 0, 90, 90, 0).reduce((all, one) => one(all), text),
    );
    await fly(page, url, [], rhine);
    await page.locator('.fd-ask [data-question="route"]').click();
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await settled(page);
      const tile = page.locator('.hero .fd-option[aria-checked="false"]');
      assert.match(await tile.textContent(), /too far aft.*3,500/, `${width}`);
      assert.deepEqual(await faults(page), [], `${width} px`);
    }
  },
);

browserTest(
  "what to do about it is said once, also of a flight short of fuel",
  PC,
  async ({ page, url }) => {
    await fly(page, url, [
      ...crew(78, 0, 90, 90, 0),
      load("Main Fuel Tank", 20),
    ]);
    const all = (await page.locator(".cards").innerText()).replace(/\s+/g, " ");
    assert.match(all, /too far aft/);
    assert.match(all, /Short \d/);
    assert.equal(all.split(HELP).length - 1, 1, all);
  },
);

browserTest(
  "beside other routes the one whose balance isn't known is told",
  PC,
  async ({ page, url }) => {
    const limits = () => textOf(page.locator(".limits"));
    // Nobody aboard, and nobody usually is.
    const unusual = (text) =>
      text.replace(/ DefaultValue="[^"]*"/g, ' DefaultValue="0.00"');
    const bare = await changed("EDKB-EDFE Rhine.flightplan", (text) =>
      crew(0, 0, 0, 0, 0).reduce((all, one) => one(all), unusual(text)),
    );
    await fly(page, url, [unusual], bare);
    await page.locator('.fd-ask [data-question="route"]').click();
    const other = page.locator('.hero .fd-option[aria-checked="false"]');
    assert.match(
      await limits(),
      /Not checked: balance of [^,]*Rhine[^,]*, terrain, airspace\./,
    );
    await other.click();
    assert.match(await limits(), /Not checked: balance, terrain, airspace\./);
  },
);

browserTest(
  "a flight that is hard to draw has its words apart, and an envelope",
  PC,
  async ({ page, url }) => {
    await fly(page, url, []);
    const balances = Object.entries(HARD).map(([name, one]) => [
      name,
      balanceOf(one),
    ]);
    // The card of a narrow and of a usual phone, and those of a PC.
    for (const width of [228, 260, 296, 326]) {
      assert.deepEqual(
        await page.evaluate(drawnWrong, { balances, width }),
        [],
      );
    }
  },
);

browserTest(
  "an envelope that can't be drawn leaves the rest of the page as it is",
  { ...PC, wrong: /no picture today/ },
  async ({ page, url }) => {
    await page.addInitScript(() => {
      const { setAttribute } = Element.prototype;
      Element.prototype.setAttribute = function (name, value) {
        if (value === "wb-in") {
          throw new Error("no picture today");
        }
        setAttribute.call(this, name, value);
      };
    });
    await fly(page, url, []);
    const { said, rows } = STATES.inside;
    assert.equal(await textOf(card(page).locator(".verdict")), said);
    assert.equal(await textOf(card(page).locator(".rows")), rows);
    const { height } = await card(page).locator("svg").boundingBox();
    assert.equal(height, 0);
    await row(page, "7,500 ft").click();
    assert.match(await answers(page), /balance inside$/);
    assert.notEqual(await textOf(card(page).locator(".rows")), rows);
  },
);

browserTest(
  "arms close to each other are not written on each other",
  PC,
  async ({ page, url }) => {
    const corners = "2400,780,2400,980,2460,1100,2520,1150,2550,1150,2550,780";
    await page.goto(url);
    await open(page, await changed(DA40, envelope(corners)));
    const picture = page.locator(".cmp .wb svg");
    await picture.waitFor();
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const words = await picture.locator("text").evaluateAll((all) =>
        all.map((one) => {
          const { left, right, top } = one.getBoundingClientRect();
          return { said: one.textContent, left, right, top };
        }),
      );
      const foot = words.filter(({ said }) => /^2,\d+( mm)?$/.test(said));
      const [first, last] = [foot[0], foot[foot.length - 1]];
      assert.deepEqual([first.said, last.said], ["2,400", "2,550 mm"]);
      foot.slice(1).forEach((one, i) => {
        const gap = one.left - foot[i].right;
        assert.ok(gap >= 6, `${foot[i].said}, ${one.said}: ${gap} px apart`);
      });
      assert.deepEqual(await faults(page), [], `${width} px`);
    }
  },
);

/** Envelopes of an aircraft that leave little room for words. */
const CROWDED = {
  "the empty aircraft is far aft of":
    "838,820,838,1000,860,1120,862,1150,1168,1150,1168,820",
  "with an arm below the masses": "2480,500,2480,1150,2492,1150,2492,500",
  "with a higher mass that is narrower":
    "2400,780,2400,900,2410,980,2430,1040,2450,1100,2480,1111,2550,1111,2560,1005,2560,780",
};

browserTest(
  "the words of an aircraft's envelope are apart, and within its picture",
  PC,
  async ({ page, url }) => {
    const wrong = [];
    for (const [name, corners] of Object.entries(CROWDED)) {
      await page.goto(url);
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await open(page, await changed(DA40, envelope(corners)));
      const picture = page.locator(".cmp .wb svg");
      await picture.waitFor();
      for (const width of [320, 360, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        const found = await picture.evaluate((element) => {
          const edge = element.getBoundingClientRect();
          const words = [...element.querySelectorAll("text")].map((one) => {
            const { left, right, top, height } = one.getBoundingClientRect();
            // A tenth of it above and below its letters may be the next one's.
            return {
              ...{ said: one.textContent, left, right },
              ...{ top: top + height * 0.1, bottom: top + height * 0.9 },
            };
          });
          return words.flatMap((one, i) => [
            ...(one.right > edge.right + 1 || one.left < edge.left - 1
              ? [`"${one.said}" is past the edge`]
              : []),
            ...words
              .slice(i + 1)
              .filter(
                (other) =>
                  one.left < other.right &&
                  other.left < one.right &&
                  one.top < other.bottom &&
                  other.top < one.bottom,
              )
              .map((other) => `"${one.said}" touches "${other.said}"`),
          ]);
        });
        wrong.push(...found.map((what) => `${name}, ${width} px: ${what}`));
      }
    }
    assert.deepEqual(wrong, []);
  },
);

/** How a pick moves the picture of one flight to that of another. */
const PICKS = {
  "across the envelope": [
    { takeoff: [2402, 900] },
    { takeoff: [2540, 1050], landing: [2538, 1039], dry: [2530, 995] },
  ],
  "to too heavy": [
    { takeoff: [2445, 1050] },
    { takeoff: [2512, 1167], landing: [2511, 1156], dry: [2506, 1112] },
  ],
  "to far too heavy": [
    { takeoff: [2445, 1050] },
    { takeoff: [2500, 1250], landing: [2499, 1190], dry: [2497, 1140] },
  ],
  "to too far aft": [
    { takeoff: [2445, 1050] },
    { takeoff: [2570, 1100], landing: [2566, 1080] },
  ],
  "to a longer flight": [
    { takeoff: [2445, 1050] },
    { takeoff: [2446, 1100], landing: [2440, 990], dry: [2436, 950] },
  ],
};

browserTest(
  "a pick moves the picture without a jump, and no word out of it",
  { ...PC, ...MOVING },
  async ({ page, url }) => {
    await fly(page, url, []);
    const picks = Object.entries(PICKS).flatMap(([name, [from, to]]) => [
      [name, balanceOf(from), balanceOf(to)],
      [`${name}, and back`, balanceOf(to), balanceOf(from)],
    ]);
    for (const width of [260, 326]) {
      const all = await page.evaluate(
        async ({ picks, width }) => {
          const app = document.querySelector('script[src$="app.js"]').src;
          const { gravityPicture } = await import(
            new URL("draw/gravity.js", app).toString()
          );
          const svg = document.querySelector(".card.balance svg");
          const seen = ({ elements }) => {
            svg.replaceChildren(...elements);
            return [...svg.querySelectorAll("text, .wb-in")].map((one) => {
              const { x, y, width: wide, height } = one.getBBox();
              return {
                said: one.textContent || "envelope",
                // Of a word without the space above and below its letters.
                ...{ x, top: y + height * 0.2, right: x + wide },
              };
            });
          };
          return picks.map(([name, from, to]) => {
            const { stage, elements } = gravityPicture(from, width)();
            const draw = gravityPicture(to, width);
            const steps = [];
            // Each 16 ms of 250 ms, fast at first, as the page draws them.
            for (let ms = 0; ms < 250; ms += 16) {
              const share = 1 - (1 - ms / 250) ** 3;
              steps.push(seen(draw({ from: stage, share })));
            }
            return {
              name,
              before: seen({ elements }),
              steps: [...steps, seen(draw())],
            };
          });
        },
        { picks, width },
      );
      const wrong = all.flatMap(({ name, before, steps }) => {
        const said = `${name}, ${width} px`;
        const envelope = (step) => step.find((one) => one.said === "envelope");
        const start = envelope(steps[0]);
        // The first step is less than a fifth of the way.
        const most = (k) => {
          const [from, to] = [steps[0][k], steps[steps.length - 1][k]];
          return 6 + 0.25 * Math.hypot(from.x - to.x, from.top - to.top);
        };
        const jump = Math.abs(start.x - envelope(before).x);
        return [
          ...(jump > 1 ? [`${said}: starts ${jump} px beside`] : []),
          ...steps.flatMap((step, i) =>
            step.flatMap((word, k) => {
              const last = steps[i - 1]?.[k];
              const moved = last
                ? Math.hypot(word.x - last.x, word.top - last.top)
                : 0;
              return [
                last && last.said !== word.said && `${word.said} is new`,
                moved > most(k) && `${word.said} jumps by ${moved} px`,
                word.top < -2 && `${word.said} is ${word.top} px high`,
                (word.x < -1 || word.right > width + 1) &&
                  `${word.said} is past the edge`,
              ]
                .filter(Boolean)
                .map((what) => `${said}, step ${i}: ${what}`);
            }),
          ),
        ];
      });
      assert.deepEqual(wrong, []);
    }
  },
);
