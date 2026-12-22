// What the page of the EFB app's window in the PC's browser says of
// SkyDemonConnect's answers, or without one, by its page.js, with
// stand-ins for the browser's: what it shows of an answer,
// screenshots/render.js checks, in Chromium.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { settle } = require("./load.js");

const PAGE = path.join(__dirname, "../../efbwindow/page/page.js");

/** An element, as page.js uses those of index.html. */
function element() {
  const classes = new Set();
  return {
    textContent: "",
    classes,
    classList: {
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name) => classes.has(name),
    },
    setAttribute() {},
    addEventListener() {},
  };
}

/**
 * page.js run, whose requests answer(init) answers: { says, old, pass,
 * reloads }. says is the news it tells, old whether what it shows is grey,
 * pass(ms) lets that time pass, in which its timers fire, also those that
 * end a request, and reloads is how often it loaded itself again, which
 * ends it: no timer fires after.
 */
function opened(answer) {
  const elements = {};
  const $ = (id) => (elements[id] = elements[id] || element());
  let now = 0;
  let timers = [];
  let reloads = 0;
  const setTimer = (then, ms) => timers.push({ then, at: now + ms });
  const context = vm.createContext({
    document: { getElementById: $, documentElement: element() },
    localStorage: { getItem: () => null },
    location: { reload: () => reloads++ },
    console,
    setTimeout: setTimer,
    AbortSignal: {
      timeout(ms) {
        const aborted = [];
        setTimer(() => aborted.forEach((then) => then()), ms);
        return { addEventListener: (name, then) => aborted.push(then) };
      },
    },
    fetch: (url, init) => answer(init),
  });
  context.window = context;
  vm.runInContext(fs.readFileSync(PAGE, "utf8"), context, { filename: PAGE });
  context.EFB_API.use(null);
  return {
    says: () => $("news").textContent,
    old: () => $("page").classes.has("old"),
    reloads: () => reloads,
    async pass(ms) {
      for (const end = now + ms; now < end; now += 100) {
        await settle();
        const due = timers.filter((t) => t.at <= now && !reloads);
        timers = timers.filter((t) => t.at > now);
        due.forEach((t) => t.then());
      }
      await settle();
    },
  };
}

/**
 * SkyDemonConnect's answer of news, with nothing new to show, of a page
 * whose files are of that build.
 */
function told(news, build = "b") {
  const headers = {
    "Skydemonconnect-News": news,
    "Skydemonconnect-Build": build,
  };
  return {
    ok: true,
    headers: { get: (name) => headers[name] },
    text: () => Promise.resolve(""),
  };
}

test("window page: a SkyDemonConnect that hangs is told within ten seconds, as one that quit, until it answers again", async () => {
  let answer = () => Promise.resolve(told("page"));
  const page = opened((init) => answer(init));
  await page.pass(1000);
  assert.equal(page.says(), "");
  assert.ok(!page.old());

  // Neither an answer nor a body comes.
  const never = (signal) =>
    new Promise((resolve, reject) =>
      signal.addEventListener("abort", () => reject(new Error("aborted"))),
    );
  for (const hang of [
    ({ signal }) => never(signal),
    ({ signal }) =>
      Promise.resolve(
        Object.assign(told("page"), { text: () => never(signal) }),
      ),
  ]) {
    answer = hang;
    await page.pass(5000);
    assert.equal(page.says(), "");
    await page.pass(5000);
    assert.match(page.says(), /^SkyDemonConnect isn't answering\. Start it: /);
    assert.ok(page.old());

    answer = () => Promise.resolve(told("page"));
    await page.pass(3000);
    assert.equal(page.says(), "");
    assert.ok(!page.old());
  }

  answer = () => Promise.reject(new Error("refused"));
  await page.pass(2000);
  assert.match(page.says(), /^SkyDemonConnect isn't answering/);
});

test("window page: each news but the page is told, with what is shown as old", async () => {
  let news = "waiting";
  const page = opened(() => Promise.resolve(told(news)));
  for (const [name, text] of [
    ["waiting", /^Waiting for the EFB app/],
    ["none", /^Nothing from the EFB app in MSFS yet\. With a flight loaded, /],
    ["other", /^The EFB app in MSFS is of another version/],
  ]) {
    news = name;
    await page.pass(1000);
    assert.match(page.says(), text);
    assert.ok(page.old());
  }
});

test("window page: it loads itself again once SkyDemonConnect was updated", async () => {
  let build = "b";
  const page = opened(() => Promise.resolve(told("page", build)));
  await page.pass(3000);
  assert.equal(page.reloads(), 0);

  build = "c";
  await page.pass(1000);
  assert.equal(page.reloads(), 1);
});
