/**
 * The NOTAMs of a flight, with this test in EasyVFR's place: the sign-in and
 * the way back from it, what is asked for, what is shown, and what goes wrong.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { EasyVFR, SOME, briefing, notam, refused } from "./notams.js";
import { PC, PHONE, goTo, open, settled, tap, textOf } from "./pilot.js";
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
  await settled(page);
}

notamTest(
  "a tap signs the pilot in, and the flight is there again with its NOTAMs",
  PC,
  async ({ page, url, easy }) => {
    await page.locator('[data-do="notams"]').waitFor();
    await page.waitForTimeout(300);
    // Nobody is asked before the tap.
    assert.deepEqual([easy.asked, easy.grants], [[], []]);
    await getAll(page);
    assert.equal(easy.back, url);
    assert.equal(easy.scope, "static dynam offline_access");
    // Neither the code nor anything else of it stays in the address.
    assert.equal(page.url(), url + "#plan");
    assert.deepEqual(easy.grants, ["authorization_code"]);
    assert.equal(easy.asked.length, 1);
    const [{ area, time, filters }] = easy.asked;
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
      /Within 5 NM of the route, as of 13:40Z\. The simulator doesn't know them\. All on the map © EasyVFR · NOTAMbriefing\.com · DYNAM Data API/,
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
  "a route that goes elsewhere has none before they are got for it, too",
  PC,
  async ({ page, easy }) => {
    await getAll(page);
    await tap(page, "change-route");
    await page.getByRole("button", { name: "Remove 2", exact: true }).click();
    await tap(page, "apply-route");
    await page.locator('[data-do="notams"]').waitFor();
    assert.equal(await part(page).locator(".groups").count(), 0);
    await tap(page, "notams");
    await part(page).locator(".groups").waitFor();
    const [before, after] = easy.asked.map(({ area }) => area.waypoints.length);
    assert.equal(after, before - 1);
  },
);

notamTest(
  "signed in, a tap gets them, also after a reload, until the pilot signs out",
  PHONE,
  async ({ page, easy }) => {
    await getAll(page);
    await page.reload();
    await page.locator(".facts").waitFor();
    // None is kept, nor asked for by itself.
    assert.equal(await part(page).locator(".groups").count(), 0);
    assert.equal(easy.asked.length, 1);
    await tap(page, "notams");
    await part(page).locator(".groups").waitFor();
    assert.equal(easy.asked.length, 2);
    assert.deepEqual(easy.grants, ["authorization_code"]);
    await tap(page, "notams-out");
    assert.equal(await part(page).locator(".groups").count(), 0);
    assert.equal(await signedIn(page), null);
    await page.waitForTimeout(100);
    assert.deepEqual(easy.revoked, ["renew-1"]);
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
    await failed(page)
      .getByText("too often. It takes more from 13:4")
      .waitFor();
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
