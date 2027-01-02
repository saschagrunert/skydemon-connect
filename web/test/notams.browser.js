/**
 * The NOTAMs of a flight, with this test in EasyVFR's place: the sign-in and
 * the way back from it, what is asked for, what is shown, and what goes wrong.
 */
import assert from "node:assert/strict";
import { airspaceFile, withAirspace } from "./airspaces.js";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { faults } from "./measures.js";
import {
  AREAS,
  EasyVFR,
  SOME,
  briefing,
  found,
  level,
  notam,
  outline,
  refused,
  restricted,
} from "./notams.js";
import {
  PC,
  PHONE,
  becomesTrue,
  goTo,
  limitsOf,
  open,
  settled,
  tap,
  tappable,
  textOf,
  unfold,
  whoseOf,
} from "./pilot.js";
import { DAY, FAILED, HOUR, NOW, THERE } from "./skies.js";

const part = (page) => page.locator(".notams");
const group = (page, name) => part(page).locator(".group", { hasText: name });
/**
 * What its groups say, the number once: it is there for the eye and for a screen
 * reader, which WebKit has without a space between them.
 */
const groups = async (page) =>
  Promise.all(
    (await part(page).locator(".group").all()).map(async (one) =>
      (await textOf(one.locator("summary").or(one).first()))
        .trim()
        .replace(/(\d) ?\1 (NOTAMs?)$/, "$1 $2"),
    ),
  );
const failed = (page) => part(page).locator(".failed");
const signedIn = (page) =>
  page.evaluate(() => localStorage.getItem("skydemonconnect.planner.notams"));

/** Tests with the example's flight open, and EasyVFR as the test has it. */
function notamTest(name, options, fn) {
  const { now = NOW, ...rest } = options;
  let easy = new EasyVFR();
  browserTest(
    name,
    { ...rest, answer: (request) => easy.answer(request) },
    async ({ page, url }) => {
      easy = new EasyVFR();
      await dateIs(page.context(), now);
      await page.goto(url);
      await open(page, THERE);
      await page.locator(".facts").waitFor();
      await fn({ page, url, easy });
    },
  );
}

/** Signs in, which gets the NOTAMs, too. */
async function enter(page) {
  await tap(page, "notams");
  await page.getByRole("link", { name: "Allow" }).click();
  await page.locator(".facts").waitFor();
}

/** Gets them once more, until that is over. */
async function again(page) {
  await tap(page, "notams-again");
  await page.locator('[data-do="notams-again"]').waitFor();
  await settled(page);
}

/** The same, until they are there. */
async function getAll(page) {
  await enter(page);
  await part(page).locator(".groups").waitFor();
  await part(page).locator(".getting").waitFor({ state: "detached" });
  await settled(page);
}

notamTest(
  "a closed runway is told at the top, with the way to its NOTAM",
  PHONE,
  async ({ page }) => {
    const tile = page.locator('[data-do="tile-runways"]');
    const note = page.locator(".notes p", { hasText: "closed" });
    assert.equal(await tile.evaluate((one) => one.className), "tile open");
    await getAll(page);
    assert.equal(await tile.evaluate((one) => one.className), "tile amber");
    assert.match(
      await tile.getAttribute("aria-label"),
      /^Runways: Runway closed, 210\sm left at EDKB/,
    );
    assert.match(await textOf(note), /^Runway closed at EDKB NOTAM/);
    const lanes = page.locator(".lanes .lane");
    assert.match(await textOf(lanes.first()), /Runway closed NOTAM/);
    assert.doesNotMatch(await textOf(lanes.last()), /closed/);
    assert.deepEqual(await faults(page, { touch: true, cuts: true }), []);

    await tap(page, "barred-EDKB");
    const shown = group(page, "EDKB").getByText("closed for grass cutting");
    await shown.waitFor();
    await becomesTrue(() =>
      shown.evaluate((one) => {
        const { top, bottom } = one.getBoundingClientRect();
        return top > 0 && bottom < globalThis.innerHeight;
      }),
    );
  },
);

notamTest(
  "a tap signs the pilot in, and the flight is there again with its NOTAMs",
  PC,
  async ({ page, url, easy }) => {
    await page.locator('[data-do="notams"]').waitFor();
    await page.waitForTimeout(1300);
    // Nobody is asked before the tap.
    assert.deepEqual([easy.asked, easy.grants], [[], []]);
    await getAll(page);
    assert.equal(easy.back, url);
    assert.equal(easy.scope, "static dynam offline_access");
    // Neither the code nor anything else of it stays in the address.
    assert.equal(page.url(), url + "#plan");
    assert.deepEqual(easy.grants, ["authorization_code"]);
    assert.equal(easy.asked.length, 1);
    const [{ area, time, filters, includeGeometry }] = easy.asked;
    assert.equal(includeGeometry, true);
    assert.deepEqual([time, filters], [undefined, { kinds: ["notam"] }]);
    assert.equal(area.type, "route");
    assert.ok(area.waypoints.length > 2);
    assert.deepEqual(await groups(page), [
      "EDKB Runway closed 2 NOTAMs",
      "EDFE 0 NOTAMs",
      "On the way Restricted area active 1 NOTAM",
      "Above you, or for IFR only 2 NOTAMs",
    ]);
    await group(page, "EDKB").locator("summary").click();
    const [first] = await group(page, "EDKB").locator("li").all();
    assert.equal(
      await textOf(first),
      "Runway closed A1112/26 Runway 11/29 closed for grass cutting. Until 2 Jul, 14:00Z · SAT 1200-1300",
    );
    assert.match(
      await textOf(part(page)),
      /Within 5 NM of the route, as of 13:40Z\. The simulator doesn't know them\. All on NOTAMbriefing\.com /,
    );
    assert.match(
      await whoseOf(page),
      /NOTAMs © EasyVFR · NOTAMbriefing\.com · DYNAM Data API · data from/,
    );
    // What is opened stays so as the page is drawn again.
    await page.evaluate(() =>
      document.dispatchEvent(new globalThis.Event("visibilitychange")),
    );
    await settled(page);
    assert.ok(await first.isVisible());
  },
);

notamTest(
  "a route that goes elsewhere gets its own, and that before keeps them",
  PC,
  async ({ page, easy }) => {
    await getAll(page);
    await tap(page, "change-route");
    await page.getByRole("button", { name: "Remove 2", exact: true }).click();
    await tap(page, "apply-route");
    await part(page).locator(".getting").waitFor();
    assert.equal(await part(page).locator(".groups").count(), 0);
    await part(page).locator(".groups").waitFor();
    const [before, after] = easy.asked.map(({ area }) => area.waypoints.length);
    assert.equal(after, before - 1);
    await page.getByRole("radio").first().click();
    await settled(page);
    assert.equal(await part(page).locator(".groups").count(), 1);
    await page.waitForTimeout(1300);
    assert.equal(easy.asked.length, 2);
  },
);

notamTest(
  "signed in, they come by themselves, until the pilot signs out",
  PHONE,
  async ({ page, easy }) => {
    await getAll(page);
    // None is kept: there are none before EasyVFR answers again.
    const { brief } = easy;
    let answer = () => {};
    const waits = new Promise((resolve) => {
      answer = resolve;
    });
    easy.brief = async (body) => {
      await waits;
      return brief(body);
    };
    await page.reload();
    await part(page).locator(".getting").waitFor();
    assert.equal(await part(page).locator(".groups").count(), 0);
    answer();
    await part(page).locator(".groups").waitFor();
    assert.equal(easy.asked.length, 2);
    assert.deepEqual(easy.grants, ["authorization_code"]);
    await tap(page, "notams-out");
    assert.equal(await part(page).locator(".groups").count(), 0);
    assert.equal(await signedIn(page), null);
    await page.waitForTimeout(1300);
    assert.deepEqual(easy.revoked, ["renew-1"]);
    assert.equal(easy.asked.length, 2);
  },
);

notamTest(
  "signed out as they are on their way, none comes, and the pilot stays so",
  { ...PC, wrong: FAILED },
  async ({ page, easy }) => {
    await getAll(page);
    easy.expire();
    let answer = () => {};
    const waits = new Promise((resolve) => {
      answer = resolve;
    });
    await page.route("**/oauth/token", async (route) => {
      await waits;
      await route.fallback();
    });
    await tap(page, "notams-again");
    await part(page).locator(".getting").waitFor();
    await tap(page, "notams-out");
    answer();
    await page.waitForTimeout(300);
    await settled(page);
    assert.equal(await signedIn(page), null);
    assert.equal(await failed(page).count(), 0);
    assert.equal(await part(page).locator(".groups").count(), 0);
    assert.equal(await page.locator('[data-do="notams"]').count(), 1);
  },
);

notamTest("forgetting everything signs the pilot out", PC, async (given) => {
  const { page, easy } = given;
  await getAll(page);
  await goTo(page, "aircraft");
  await tap(page, "forget-all");
  await tap(page, "forget-yes");
  await page.locator(".start").waitFor();
  await settled(page);
  assert.equal(await signedIn(page), null);
  assert.deepEqual(easy.revoked, ["renew-1"]);
});

notamTest(
  "an access that is over is renewed, and one that can't be asks for a sign-in",
  { ...PC, wrong: FAILED },
  async ({ page, easy }) => {
    await getAll(page);
    easy.expire();
    await again(page);
    assert.deepEqual(easy.grants, ["authorization_code", "refresh_token"]);
    assert.equal(easy.asked.length, 2);
    easy.expire();
    easy.refuse = () => ({
      ...refused(400, ""),
      body: '{"error":"invalid_grant"}',
    });
    await tap(page, "notams-again");
    await failed(page)
      .getByText("EasyVFR wants you to sign in again.")
      .waitFor();
    assert.equal(await signedIn(page), null);
  },
);

notamTest(
  "two tabs that renew their access at once both stay signed in",
  { ...PC, wrong: FAILED },
  async ({ page, url, easy }) => {
    await getAll(page);
    const other = await page.context().newPage();
    await other.goto(url);
    await open(other, THERE);
    // Signed in there, too, it gets them by itself.
    await part(other).locator(".groups").waitFor();
    await settled(other);
    easy.expire();
    // Long enough that the other tab asks for one, too.
    easy.takes = 500;
    await Promise.all([again(page), again(other)]);
    // What renews it does so once: the second tab took what the first one got.
    assert.deepEqual(easy.grants, ["authorization_code", "refresh_token"]);
    for (const one of [page, other]) {
      assert.equal(await failed(one).count(), 0);
      assert.ok(await signedIn(one));
    }
  },
);

notamTest(
  "where EasyVFR can't say, the pilot stays signed in",
  { ...PC, wrong: FAILED },
  async ({ page, easy }) => {
    await getAll(page);
    easy.expire();
    easy.refuse = () => refused(503, "");
    await tap(page, "notams-again");
    await failed(page).getByText("can't answer just now").waitFor();
    assert.ok(await signedIn(page));
    easy.refuse = () => null;
    await tap(page, "notams-again");
    await failed(page).waitFor({ state: "detached" });
    easy.brief = () => refused(413, "area_too_large");
    await tap(page, "notams-again");
    await failed(page).getByText("This route is too long").waitFor();
    easy.brief = () => refused(429, "rate_limited");
    await tap(page, "notams-again");
    await failed(page).getByText("takes no more requests until 13:4").waitFor();
    const asked = easy.asked.length;
    await again(page);
    // It isn't asked any more until then.
    assert.equal(easy.asked.length, asked);
    assert.equal(await failed(page).count(), 1);
    // Those got before stay.
    assert.equal(await part(page).locator(".groups").count(), 1);
  },
);

notamTest(
  "a pilot who isn't let in is told so, and can try again",
  PC,
  async ({ page, easy }) => {
    easy.enter = () => ({ error: "access_denied" });
    await enter(page);
    await failed(page)
      .getByText("You weren't signed in (access_denied).")
      .waitFor();
    assert.deepEqual(easy.grants, []);
    easy.enter = () => ({ code: "c1" });
    await getAll(page);
    assert.equal(await failed(page).count(), 0);
  },
);

notamTest(
  "an answer of a sign-in that the page didn't ask for is dropped",
  PC,
  async ({ page, url, easy }) => {
    await page.goto(`${url}?code=c1&state=evil`);
    await page.locator(".start").waitFor();
    await settled(page);
    assert.equal(page.url(), url);
    assert.deepEqual(easy.grants, []);
    assert.equal(await signedIn(page), null);
  },
);

notamTest(
  "a flight of another day is asked for by its day, or with a free account for today",
  { ...PC, now: NOW - 2 * DAY + HOUR, wrong: FAILED },
  async ({ page, easy }) => {
    await getAll(page);
    assert.deepEqual(easy.asked[0].time, {
      from: "2026-06-20T00:00:00.000Z",
      to: "2026-06-21T00:00:00.000Z",
    });
    assert.equal(await failed(page).count(), 0);
    easy.brief = ({ time }) =>
      time ? refused(403, "licence_required") : briefing(SOME);
    await tap(page, "notams-again");
    await failed(page)
      .getByText("These are today's: other days need EasyVFR Live.")
      .waitFor();
    assert.equal(easy.asked.length, 3);
    await page.waitForTimeout(1300);
    assert.equal(easy.asked.length, 3);
  },
);

notamTest(
  "what came is asked for again after 6 hours, and what failed isn't before",
  { ...PC, wrong: FAILED },
  async ({ page, easy }) => {
    await getAll(page);
    const lookAgain = async (hours) => {
      await page.evaluate((ms) => {
        const { now } = Date;
        Date.now = () => now() + ms;
        document.dispatchEvent(new globalThis.Event("visibilitychange"));
      }, hours * HOUR);
      await page.waitForTimeout(1300);
      await settled(page);
      return easy.asked.length;
    };
    assert.equal(await lookAgain(5), 1);
    easy.brief = () => refused(503, "data_unavailable");
    assert.equal(await lookAgain(1.1), 2);
    await failed(page).getByText("can't answer just now").waitFor();
    assert.equal(await part(page).locator(".groups").count(), 1);
    assert.equal(await lookAgain(1), 2);
    easy.brief = () => refused(429, "rate_limited");
    await again(page);
    assert.equal(easy.asked.length, 3);
    assert.equal(await lookAgain(0), 3);
    easy.brief = () => briefing(SOME);
    assert.equal(await lookAgain(0.1), 4);
    assert.equal(await failed(page).count(), 0);
  },
);

notamTest(
  "a closed airfield is told at yours, not at one you pass, nor at another time",
  PHONE,
  async ({ page, easy }) => {
    const closed = { code: "QMRLC", itemD: "2200-0345" };
    easy.brief = () =>
      briefing([
        notam("A1/26", "EDKB", "Runway 11/29 closed.", closed),
        notam("A2/26", "EDFE", "Hour(s) of service/servicing: close(d/ing).", {
          code: "QFAAH",
        }),
        notam("A3/26", "EDDZ", "Aerodrome closed.", { code: "QFALC" }),
      ]);
    await getAll(page);
    assert.deepEqual(await groups(page), [
      "EDKB 1 NOTAM",
      "EDFE May be closed 1 NOTAM",
      "On the way 0 NOTAMs",
      "Airfields you pass 1 NOTAM",
    ]);
    await group(page, "EDKB").locator("summary").click();
    assert.match(
      await textOf(group(page, "EDKB").locator("li")),
      /^Runway closed, not while you are there A1\/26 Runway 11\/29 closed\./,
    );
    await group(page, "EDFE").locator("summary").click();
    assert.match(
      await textOf(group(page, "EDFE").locator("li")),
      /^May be closed A2\/26 Hours of service: closed\./,
    );
  },
);

notamTest(
  "no text that comes with them makes the page wider than a phone",
  { ...PHONE, wrong: FAILED },
  async ({ page, easy }) => {
    const long = "X".repeat(90);
    const fits = async (what) => {
      for (const width of [195, 360, 390]) {
        await page.setViewportSize({ width, height: 740 });
        await settled(page);
        const wrong = await faults(page, { touch: true });
        assert.deepEqual(wrong, [], `${what} at ${width} px`);
      }
    };
    const openAll = () =>
      part(page).evaluate((all) => {
        for (const details of all.querySelectorAll("details")) {
          details.open = true;
        }
      });
    await getAll(page);
    await openAll();
    await fits("what it sends most");
    const places = Array.from({ length: 30 }, () => "EDDZ").join(" ");
    const limits = { low: { value: 20, unit: 6 }, high: long };
    const all = [
      notam(long, `EDKB ${long}`, long, { itemD: long, ...limits }),
      notam("A1/26", places, "x"),
    ];
    easy.brief = () => briefing(all, { credit: long });
    await again(page);
    await unfold(page, "sources");
    await page.locator(".sources").getByText(long).waitFor();
    await openAll();
    await fits("one long word in each");
    easy.brief = () => refused(400, long);
    await again(page);
    await failed(page).getByText("didn't send any").waitFor();
    await fits("a refusal");
    const area = outline(7.9, 50, 8.5, 50.6);
    easy.brief = () =>
      briefing([notam(long, long, long, { code: "QRTCA", area, ...limits })]);
    await again(page);
    await failed(page).waitFor({ state: "detached" });
    await tap(page, "map");
    await tappable(page);
    await settled(page);
    const box = await page.locator(".big-map .fd-notam").boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.locator(".map-station").getByText(long).first().waitFor();
    // It is above the map, and scrolls.
    const isWide = (fault) => fault.includes("wide");
    assert.deepEqual((await faults(page)).filter(isWide), []);
  },
);

notamTest(
  "the page says where it lacks some, and takes text for text",
  PC,
  async ({ page, easy }) => {
    const evil = notam("A6666/26", "EDFE", "<img src=x onerror=alert(1)>", {
      links: { map: "javascript:alert(1)" },
    });
    easy.brief = () => briefing([...SOME, evil], { more: 1 });
    await getAll(page);
    await failed(page).getByText("Some are missing here").waitFor();
    await group(page, "EDFE").locator("summary").click();
    const one = group(page, "EDFE").locator("li");
    assert.match(await textOf(one), /A6666\/26 <img src=x onerror=alert\(1\)>/);
    assert.equal(await one.locator("a, img").count(), 0);
  },
);

/** The areas on a map, by what they look like. */
const areasIn = (map) =>
  map
    .locator(".fd-notam")
    .evaluateAll((all) =>
      all.map(({ classList }) =>
        ["fd-asks", "fd-about"].filter((one) => classList.contains(one)),
      ),
    );

/** The areas of NOTAMs in the drawing. */
const inDrawing = (page) => page.locator(".draw path.fd-space.fd-notam");

notamTest(
  "areas are on the map and in the drawing, and a tap on the large map reads them",
  PC,
  async ({ page, easy }) => {
    easy.brief = () => briefing([...SOME, ...AREAS]);
    const small = page.locator(".map .fd-map");
    assert.deepEqual(await areasIn(small), []);
    await getAll(page);
    // Those to look at are above, and neither what is above the flight nor a
    // whole region.
    await becomesTrue(async () => (await areasIn(small)).length === 3);
    assert.deepEqual(await areasIn(small), [
      ["fd-about"],
      ["fd-asks"],
      ["fd-asks", "fd-about"],
    ]);
    // All are filled, and nothing else looks as they do.
    const paint = (of) =>
      of.evaluateAll((all) =>
        all.map((one) => {
          const { fill, stroke } = getComputedStyle(one);
          return `${fill === "rgba(0, 0, 0, 0)" ? "clear" : "filled"}, ${stroke === "none" ? "no edge" : "edge"}`;
        }),
      );
    assert.deepEqual(
      new Set(await paint(small.locator(".fd-notam path"))),
      new Set(["filled, edge"]),
    );
    assert.deepEqual(
      new Set(await paint(page.locator(".draw .fd-option .fd-area"))),
      new Set(["clear, no edge"]),
    );
    // Only the large profile has those without a triangle.
    assert.equal(await inDrawing(page).count(), 2);
    const asks = page.locator(".draw path.fd-space.fd-notam.fd-asks");
    assert.equal(await asks.count(), 1);
    assert.match(
      (
        await page.locator(".draw .fd-in-space.fd-notam").allTextContents()
      ).join(),
      /^NOTAM$/,
    );

    await tap(page, "map");
    await tappable(page);
    await settled(page);
    const large = page.locator(".big-map .fd-map");
    const told = page.locator(".map-station");
    const [restricted, circle] = await large.locator(".fd-asks").all();
    const click = async (area, x, y) => {
      const box = await area.boundingBox();
      await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    };
    await click(restricted, 0.8, 0.1);
    await told.getByText("Restricted area ED-R 99 active.").waitFor();
    assert.equal(
      await textOf(told),
      "Restricted area active EDGG D3331/26 Restricted area ED-R 99 active. Until 2 Jul, 14:00Z · FL20 to FL80",
    );
    // Another one in its place, and all of a place in two.
    await click(circle, 0.5, 0.2);
    await told.getByText("Up to FL40").waitFor();
    assert.equal(await told.locator("li").count(), 1);
    await click(restricted, 0.9, 0.5);
    await told.getByText("Parachute jumping").waitFor();
    assert.equal(await told.locator("li").count(), 2);
    // A tap on nothing else ends that.
    await click(large, 0.02, 0.5);
    await told.waitFor({ state: "hidden" });
    await page.locator(".whose-areas").getByText("NOTAMs © EasyVFR").waitFor();
  },
);

notamTest(
  "the large profile names the areas, and another route has its own",
  PC,
  async ({ page, easy }) => {
    easy.brief = () => briefing(AREAS);
    await getAll(page);
    await inDrawing(page).first().waitFor({ state: "attached" });
    await tap(page, "profile");
    await tappable(page);
    await settled(page);
    const profile = page.locator(".fd-profile");
    const words = (await profile.locator("text").allTextContents()).join("|");
    assert.match(words, /NOTAM D3331\/26\|FL20 – FL80/);
    assert.match(words, /NOTAM D3332\/26\|up to FL40/);
    assert.match(
      await profile.getAttribute("aria-label"),
      /through the area of a NOTAM D3331\/26 from FL20 to FL80/,
    );
    await page
      .locator(".big-map .credit")
      .getByText("NOTAMs © EasyVFR")
      .waitFor();
    await page.keyboard.press("Escape");
    await page.locator("dialog[open]").waitFor({ state: "detached" });
    easy.brief = () => briefing([]);
    await tap(page, "change-route");
    await page.getByRole("button", { name: "Remove 2", exact: true }).click();
    await tap(page, "apply-route");
    await becomesTrue(async () => (await inDrawing(page).count()) === 0);
    await part(page).locator(".groups").waitFor();
    assert.deepEqual(await areasIn(page.locator(".map .fd-map")), []);
  },
);

notamTest(
  "where the areas are too much for an answer it is asked for without them",
  { ...PC, wrong: FAILED },
  async ({ page, easy }) => {
    easy.brief = ({ includeGeometry }) =>
      includeGeometry ? refused(413, "area_too_large") : briefing(SOME);
    await getAll(page);
    assert.deepEqual(
      easy.asked.map(({ includeGeometry }) => includeGeometry),
      [true, false],
    );
    assert.equal(await failed(page).count(), 0);
    assert.equal(await inDrawing(page).count(), 0);
  },
);

notamTest(
  "of many on the way those to look at stand, and the rest by what they are about",
  PHONE,
  async ({ page, easy }) => {
    const many = (count, code, name) =>
      Array.from({ length: count }, (_, i) =>
        notam(`${name}${i + 1}/26`, "EDGG", `${name} of ${i + 1}.`, { code }),
      );
    easy.brief = () =>
      briefing([
        ...many(1, "QOBCE", "Crane"),
        ...many(6, "QWULW", "Drones"),
        ...many(2, "QRRCA", "Area"),
        ...many(2, "QOLAS", "Light"),
      ]);
    await getAll(page);
    const way = group(page, "On the way");
    await way.locator("summary").first().click();
    assert.equal(await way.locator("li:visible").count(), 2);
    assert.deepEqual(
      await way
        .locator(".kind > summary")
        .evaluateAll((all) =>
          all.map((one) => one.textContent.replace(/(\d)\1 /, " $1 ")),
        ),
      ["Activities in the air 6 NOTAMs", "Obstacles 3 NOTAMs"],
    );
    const kind = way.locator(".kind", { hasText: "Obstacles" });
    await kind.locator("summary").click();
    assert.equal(await way.locator("li:visible").count(), 5);
    assert.deepEqual(await faults(page, { touch: true }), []);
    // It stays so as the page is drawn again.
    await page.evaluate(() =>
      document.dispatchEvent(new globalThis.Event("visibilitychange")),
    );
    await settled(page);
    assert.equal(await way.locator("li:visible").count(), 5);
  },
);

// ---- Which areas are active

/** What openAIP has on the example's way: a restricted and a danger area. */
const STANDING = [
  {
    ...{ kind: "R", name: "99", lower: ["G", 0], upper: ["F", 8000] },
    ...{ west: 7.9, east: 8.2 },
  },
  {
    ...{ kind: "Q", name: "98", lower: ["G", 0], upper: ["F", 7000] },
    ...{ west: 7.4, east: 7.6 },
  },
];
const stripe = (west, east) => outline(west, 49, east, 52);

/** The same of EasyVFR, active at these hours, and one that openAIP hasn't. */
const areasAt = (r, d, other) => [
  restricted("EDR99", 1, stripe(7.9, 8.2), { high: level(80), ...r }),
  restricted("EDD98", 2, stripe(7.4, 7.6), { high: level(70), ...d }),
  ...(other
    ? [restricted("EDR97", 9, stripe(8.3, 8.5), { high: level(90), ...other })]
    : []),
];
const at = (...hours) => ({ status: "active-aup", hours });

/** Opens the flight again with airspace, signed in, with these areas. */
async function withAreas(page, easy, records, scope = "dynam") {
  await withAirspace(page, (route) =>
    route.fulfill({ body: airspaceFile(STANDING) }),
  );
  easy.brief = () => briefing([], { scope });
  easy.find = () => found(records);
  await page.reload();
  await page.locator(".facts").waitFor();
  await getAll(page);
  await settled(page);
}

const altitude = (page, name) =>
  page.locator(".draw").getByRole("radio", { name: new RegExp("^" + name) });

const AREAS_GROUP = "Restricted and danger areas";

/** The airspace drawn, by what it looks like. */
const drawnAs = (page) =>
  page
    .locator(".draw path.fd-space")
    .evaluateAll((all) =>
      all.map(({ classList }) =>
        ["fd-asks", "fd-at-times"].filter((one) => classList.contains(one)),
      ),
    );

notamTest(
  "the areas on the way say when they are active, and the drawing which are as you pass",
  PC,
  async ({ page, easy }) => {
    // The flight is from 13:45 to 14:22Z or so.
    const records = areasAt(
      at("18:00-20:00"),
      at("13:00-16:00"),
      at("09:00-15:00"),
    );
    await withAreas(page, easy, records);
    const [asked] = easy.looked;
    const { area, filters, includeGeometry, time } = asked;
    assert.deepEqual(
      [area.type, area.corridorNm, asked.altitude, includeGeometry, time.to],
      ["route", 1, { maxFt: 19500 }, true, "2026-06-21T12:00:00.000Z"],
    );
    assert.deepEqual(filters, {
      kinds: ["airspace"],
      airspace: { types: ["prohibited", "restricted", "danger", "tra", "tsa"] },
    });
    const list = group(page, AREAS_GROUP);
    assert.match(
      (await textOf(list.locator("summary"))).trim(),
      /^Restricted and danger areas EDD98 and EDR97 3/,
    );
    await list.locator("summary").click();
    assert.deepEqual(
      await Promise.all((await list.locator("li").all()).map(textOf)),
      [
        "EDD98 MADE-UP active 13:00 to 16:00Z Danger area · GND to FL70",
        "EDR97 MADE-UP active 09:00 to 15:00Z Reserved area · GND to FL90",
        "EDR99 MADE-UP active 18:00 to 20:00Z, not as you pass Restricted area · GND to FL80",
      ],
    );
    assert.deepEqual(
      await list
        .locator("li .dot")
        .evaluateAll((all) => all.map(({ className }) => className)),
      ["dot amber", "dot amber", "dot open"],
    );
    // The restricted one is dashed, and the others stand out.
    assert.deepEqual(await drawnAs(page), [
      ["fd-at-times"],
      ["fd-asks"],
      ["fd-asks"],
    ]);
    assert.match(
      await altitude(page, "5,500 ft").getAttribute("aria-label"),
      /through a reserved area/,
    );
    assert.match(await limitsOf(page), /Active areas as of 13:40Z\./);
    await tap(page, "profile");
    await tappable(page);
    await settled(page);
    const profile = page.locator(".fd-profile");
    const words = (await profile.locator("text").allTextContents()).join("|");
    assert.match(words, /R 99\|GND – FL80 · not active then/);
    assert.match(words, /active 13:00 to 16:00Z/);
    assert.match(
      await profile.getAttribute("aria-label"),
      /a danger area 98 from GND to FL70 \(active 13:00 to 16:00Z\)/,
    );
    await page
      .locator(".big-map .credit")
      .getByText("NOTAMs and active areas © EasyVFR")
      .waitFor();
  },
);

notamTest(
  "an active restricted area keeps its mark on a phone, and another altitude has none",
  PHONE,
  async ({ page, easy }) => {
    const low = restricted("EDR99", 1, stripe(7.9, 8.2), {
      high: level(80),
      status: "active-aup",
      activations: [
        {
          ...{ start: "2026-06-20T12:00:00Z", end: "2026-06-20T16:00:00Z" },
          ...{ source: "aup", role: "activation" },
          ...{ lowerLimit: level(0), upperLimit: level(40) },
        },
      ],
    });
    await withAreas(page, easy, [low]);
    const marks = async (name) =>
      /restricted/.test(await altitude(page, name).getAttribute("aria-label"));
    assert.deepEqual(
      [await marks("3,500 ft"), await marks("5,500 ft")],
      [true, false],
    );
    await altitude(page, "3,500 ft").click();
    await settled(page);
    assert.match(
      await textOf(group(page, AREAS_GROUP).locator("summary")),
      /EDR99 active 12:00 to 16:00Z, FL0 to FL40/,
    );
    assert.deepEqual(await drawnAs(page), [["fd-asks"]]);
    await altitude(page, "5,500 ft").click();
    await settled(page);
    assert.deepEqual(await drawnAs(page), []);
    await page.evaluate(() => {
      for (const details of globalThis.document.querySelectorAll(".group")) {
        details.open = true;
      }
    });
    for (const width of [195, 360, 390]) {
      await page.setViewportSize({ width, height: 740 });
      await settled(page);
      assert.deepEqual(await faults(page, { touch: true }), [], `${width} px`);
    }
  },
);

notamTest(
  "a free account is told what it lacks, and isn't asked for the areas",
  PC,
  async ({ page, easy }) => {
    await withAreas(page, easy, areasAt(at(), at()), "static");
    assert.deepEqual(easy.looked, []);
    assert.equal(
      (await groups(page))[2],
      "Restricted and danger areas With EasyVFR Live: when they are active",
    );
    // What nobody has checked stays as it is.
    assert.deepEqual(await drawnAs(page), [["fd-asks"]]);
  },
);

notamTest(
  "the NOTAMs are there without the areas, which come in smaller answers, too",
  { ...PC, wrong: FAILED },
  async ({ page, easy }) => {
    await withAreas(page, easy, []);
    assert.equal(await group(page, AREAS_GROUP).count(), 0);
    // The NOTAMs don't wait for them.
    let answer = () => {};
    const waits = new Promise((resolve) => {
      answer = resolve;
    });
    easy.find = async () => {
      await waits;
      return refused(429, "rate_limited");
    };
    await page.reload();
    await group(page, AREAS_GROUP).getByText("On their way").waitFor();
    assert.equal(await part(page).locator(".getting").count(), 1);
    answer();
    await group(page, AREAS_GROUP)
      .getByText("Not known now: get them again")
      .waitFor();
    assert.deepEqual(await drawnAs(page), [["fd-asks"]]);
    // An answer that gets too long, and then one in two parts.
    const [first, second] = areasAt(at("18:00-20:00"), at("18:00-20:00"));
    easy.looked = [];
    easy.find = ({ limit, cursor }) =>
      limit === 100
        ? refused(413, "area_too_large")
        : cursor
          ? found([second])
          : found([first], "next");
    // By itself, once it may.
    await page.evaluate((ms) => {
      const { now } = Date;
      Date.now = () => now() + ms;
      document.dispatchEvent(new globalThis.Event("visibilitychange"));
    }, 0.1 * HOUR);
    await becomesTrue(() => easy.looked.length === 3);
    assert.deepEqual(
      easy.looked.map(({ limit, cursor }) => [limit, cursor]),
      [
        [100, undefined],
        [25, undefined],
        [25, "next"],
      ],
    );
    await becomesTrue(
      async () => (await group(page, AREAS_GROUP).locator("li").count()) === 2,
    );
    assert.equal(await failed(page).count(), 0);
    // None without a place, which is told.
    easy.find = () => found([restricted("EDR99", 1, {})]);
    await again(page);
    await failed(page).getByText("Some are missing here").waitFor();
  },
);
