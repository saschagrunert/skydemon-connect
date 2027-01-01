/**
 * The airspace on the way: in the drawing and on each altitude to pick from,
 * and the profile opened large to look closer at it. A build without openAIP's
 * key has none, which the other tests are of.
 */
import assert from "node:assert/strict";
import {
  CENTRAL_EUROPE,
  SPACES,
  airspaceFile,
  withAirspace,
} from "./airspaces.js";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  act,
  becomesTrue,
  exampleFile,
  limitsOf,
  open,
  settled,
  tap,
  tappable,
} from "./pilot.js";

const THERE = "EDKB-EDFE.flightplan";

const drawing = (page) => page.locator(".draw");
const spaces = (page) => drawing(page).locator("path.fd-space");
const altitude = (page, name) =>
  drawing(page).getByRole("radio", { name: new RegExp("^" + name) });
const large = (page) => page.locator(".fd-profile");
/** What of the large profile is words in the sky. */
const wordsIn = async (page) =>
  (await large(page).locator("text").allTextContents()).join(" | ");

/** What words of the large profile lie below its buttons. */
const belowButtons = (page) =>
  large(page).evaluate((profile) => {
    const buttons = [...profile.closest("dialog").querySelectorAll("button")]
      .filter((button) => button.checkVisibility())
      .map((button) => button.getBoundingClientRect());
    return [...profile.querySelectorAll("text")]
      .filter((word) => {
        const { left, top, right, bottom } = word.getBoundingClientRect();
        return buttons.some(
          (button) =>
            left < button.right &&
            right > button.left &&
            top < button.bottom &&
            bottom > button.top,
        );
      })
      .map(({ textContent }) => textContent);
  });

/** Opens a flight with the airspace, and waits until it is drawn. */
async function fly(page, url, name = THERE, answer = undefined) {
  const asked = await withAirspace(page, answer);
  await page.goto(url);
  await open(page, await exampleFile(name));
  return asked;
}

/** The large profile, all of its flight in sight. */
async function openLarge(page) {
  await tap(page, "profile");
  await large(page).locator("svg").first().waitFor();
  // A sheet takes no tap at first.
  await tappable(page);
  await settled(page);
}

/** How wide the way is drawn in the large profile, px. */
const wayWide = (page) =>
  large(page)
    .locator(".fd-line")
    .evaluate((line) => line.getBoundingClientRect().width);

browserTest(
  "airspace comes by itself, and an altitude says what it leads through",
  PC,
  async ({ page, url }) => {
    let come;
    const held = new Promise((done) => (come = done));
    const asked = await fly(page, url, THERE, async (route) => {
      await held;
      await route.fulfill({ body: airspaceFile(SPACES) });
    });
    await drawing(page).locator("svg text").first().waitFor();
    await settled(page);
    assert.equal(await spaces(page).count(), 0);
    assert.match(await limitsOf(page), /Not checked: .*, airspace\./);
    const before = await drawing(page).boundingBox();

    come();
    await spaces(page).first().waitFor();
    // No pick moves the page, nor does what comes late.
    assert.deepEqual(await drawing(page).boundingBox(), before);
    // All but the danger area, which the large profile has.
    assert.equal(await spaces(page).count(), 4);
    assert.match(
      (await limitsOf(page)).replaceAll("\u00a0", " "),
      /Not checked: [^.]*obstacles\. Airspace: a hint\. The airspace is without NOTAMs\./,
    );

    for (const [name, words, isOn] of [
      ["5,500 ft", "through class C airspace", "C"],
      ["4,500 ft", "through class D airspace", "D"],
      ["2,500 ft", "through a control zone", "CTR"],
    ]) {
      const choice = altitude(page, name);
      await choice.click();
      await settled(page);
      const said = [
        await choice.getAttribute("aria-label"),
        ...(await choice.locator("text").allTextContents()),
      ].join(" ");
      assert.ok(said.includes(words), `${name}: ${said}`);
      const marked = drawing(page).locator("path.fd-space.fd-asks");
      assert.ok((await marked.count()) > 0, name);
      assert.ok(
        (await drawing(page).locator(".fd-in-space").allTextContents()).some(
          (text) => text === isOn,
        ),
        name,
      );
    }
    await altitude(page, "3,500 ft").click();
    await settled(page);
    assert.equal(await drawing(page).locator("path.fd-asks").count(), 0);
    assert.deepEqual(asked, [CENTRAL_EUROPE]);
  },
);

browserTest(
  "airspace that doesn't come is left out, and isn't asked for with each pick",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    const asked = await fly(page, url, THERE, (route) =>
      route.fulfill({ status: 503 }),
    );
    await becomesTrue(() => asked.length > 0);
    await altitude(page, "3,500 ft").click();
    await altitude(page, "4,500 ft").click();
    await settled(page);
    assert.equal(await spaces(page).count(), 0);
    assert.match(await limitsOf(page), /Not checked: .*, airspace\./);
    const before = asked.length;
    await altitude(page, "2,500 ft").click();
    await settled(page);
    assert.equal(asked.length, before);
  },
);

browserTest(
  "where nobody knows of airspace the page says so",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, (route) =>
      route.fulfill({ body: airspaceFile(SPACES.slice(0, 2), 8) }),
    );
    await spaces(page).first().waitFor();
    await settled(page);
    assert.match(
      await limitsOf(page),
      /Not checked: .*, airspace on a part of the way\./,
    );
    await openLarge(page);
    assert.match(await wordsIn(page), /No airspace data/);
  },
);

for (const [on, options] of Object.entries({ "a phone": PHONE, "a PC": PC })) {
  browserTest(
    `the profile opens large on ${on}, and looks closer`,
    options,
    async ({ page, url }) => {
      await fly(page, url);
      await spaces(page).first().waitFor();
      // A phone has only what is in the way: the large profile has the rest.
      assert.equal(await spaces(page).count(), options === PHONE ? 1 : 4);
      await openLarge(page);
      // The wide ones say which they are, and no word is below a button.
      for (const name of ["West", "East"]) {
        assert.ok((await wordsIn(page)).includes(name), name);
      }
      assert.deepEqual(await belowButtons(page), []);
      // The flight's line goes down to the destination, where its dot is.
      const [line, pole, dot] = await large(page).evaluate((profile) => {
        const of = (selector) => [...profile.querySelectorAll(selector)].at(-1);
        const way = of(".fd-line");
        const { x, y } = way.getPointAtLength(way.getTotalLength());
        const { y: top, height } = of(".fd-circuit").getBBox();
        const { cx, cy } = of("circle.fd-dot");
        return [
          [x, y],
          [top, top + height],
          [cx.baseVal.value, cy.baseVal.value],
        ];
      });
      const isNear = (a, b) => assert.ok(Math.abs(a - b) < 1, `${a}, ${b}`);
      isNear(line[1], pole[0]);
      isNear(pole[1], dot[1]);
      isNear(line[0], dot[0]);
      assert.ok(pole[1] > pole[0] + 20, String(pole));
      assert.deepEqual(
        await faults(page, { touch: options === PHONE, cuts: true }),
        [],
      );
      assert.equal(await large(page).locator("path.fd-space").count(), 5);
      assert.match(
        await large(page).getAttribute("aria-label"),
        /^Profile of EDKB-EDFE, through .*class D airspace East from 3,500 ft to FL 65/,
      );
      assert.match(
        await page.locator(".big-map .credit").textContent(),
        /^Airspace © openAIP, CC BY-NC 4\.0\. A hint:/,
      );

      const whole = await wayWide(page);
      assert.equal(
        await act(page, "further").getAttribute("aria-disabled"),
        "true",
      );
      await act(page, "closer").click();
      await becomesTrue(async () => (await wayWide(page)) > whole * 1.5);
      const isClosest = async () =>
        (await act(page, "closer").getAttribute("aria-disabled")) === "true";
      while (!(await isClosest())) {
        await act(page, "closer").click();
      }
      await settled(page);
      // As near as 4 NM of its 70.
      assert.ok((await wayWide(page)) > whole * 10);

      await large(page).focus();
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press("-");
      }
      await becomesTrue(
        async () => Math.abs((await wayWide(page)) - whole) < 2,
      );
      await tap(page, "close");
      await large(page).waitFor({ state: "hidden" });
    },
  );
}

browserTest(
  "the mouse moves the large profile, and the wheel looks closer where it is",
  PC,
  async ({ page, url }) => {
    await fly(page, url);
    await spaces(page).first().waitFor();
    await openLarge(page);
    const box = await large(page).boundingBox();
    const at = [box.x + box.width * 0.75, box.y + box.height / 2];
    // The outline of class D, which is there.
    const left = () =>
      large(page)
        .locator("path.fd-asks")
        .first()
        .evaluate((path) => path.getBoundingClientRect().left);
    const whole = await wayWide(page);
    const start = await left();
    await page.mouse.move(...at);
    await page.mouse.wheel(0, -400);
    await becomesTrue(async () => (await wayWide(page)) > whole * 2);
    await settled(page);
    // What is below the mouse stays there, and the rest moves away from it.
    const times = (await wayWide(page)) / whole;
    assert.ok(
      Math.abs(at[0] - (await left()) - (at[0] - start) * times) < 2,
      `${start} became ${await left()}, ${times} times closer`,
    );

    const before = await left();
    await page.mouse.down();
    await page.mouse.move(at[0] + 60, at[1], { steps: 4 });
    await page.mouse.up();
    await becomesTrue(async () => (await left()) > before + 50);
    assert.ok(Math.abs((await left()) - before - 60) < 2);

    // And by the keys, as a picture has no scroll bars.
    const dragged = await left();
    await large(page).focus();
    await page.keyboard.press("ArrowRight");
    await becomesTrue(async () => (await left()) < dragged - 50);
    await page.goBack();
    await large(page).waitFor({ state: "hidden" });
  },
);

browserTest(
  "the large profile is drawn however little room it has",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url);
    await spaces(page).first().waitFor();
    await openLarge(page);
    for (const height of [320, 200, 120]) {
      await page.setViewportSize({ width: 320, height });
      await settled(page);
      assert.ok((await wayWide(page)) > 200, String(height));
    }
  },
);

browserTest(
  "the drawing with airspace fits on any screen",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url);
    await spaces(page).first().waitFor();
    for (const width of [195, 320, 390, 744, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.deepEqual(
        await faults(page, { touch: true, cuts: true }),
        [],
        String(width),
      );
      // The marks on the altitudes stay clear of the sentence above them.
      if (width < 700) {
        const px = await drawing(page).evaluate((draw) => {
          const edges = (selector, edge) =>
            [...draw.querySelectorAll(selector)].map(
              (one) => one.getBoundingClientRect()[edge],
            );
          return (
            Math.min(...edges(".fd-space-mark", "top")) -
            Math.max(...edges(".fd-say", "bottom"))
          );
        });
        assert.ok(px >= 0 && px < 20, `${px} px at ${width} px`);
      }
    }
  },
);
