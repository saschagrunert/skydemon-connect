// The EFB app's page in a window of the PC's browser: what the app hands
// over of it, to SkyDemonConnect alone and only while a window is open,
// and the page's stand-in for the Sender there. That it shows all the
// page has, screenshots/render.js checks, of each screenshot.
"use strict";

const assert = require("node:assert/strict");
const { createHash, createHmac } = require("node:crypto");
const { test } = require("node:test");
const { URL } = require("node:url");
const {
  load,
  quietConsole,
  settle,
  response,
  TOKEN,
  provenBy,
} = require("./load.js");
const {
  app,
  Subject,
  C172,
  ROUTE,
  viewed,
  routeDetails,
} = require("./efb-helpers.js");

const NAMES = ["Sender", "WindowSender", "windowJson", "windowState"];

/**
 * A Sender installed with token, "" for none, whose requests answer(url,
 * init) answers, kept in asked, and what it logged.
 */
function feeding(token, answer) {
  const asked = [];
  const { console, logged } = quietConsole();
  const scope = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console,
      SimVar: { GetSimVarValue: (name) => C172[name] || 0 },
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: { use: () => {} },
      fetch: (url, init) => {
        asked.push({ url, init });
        return answer(url, init);
      },
    },
    NAMES,
    token || undefined,
  );
  return { s: new scope.Sender({}, null), scope, asked, logged };
}

test("window: without one open, nothing is handed over", async () => {
  const { s, asked } = feeding(TOKEN, () => Promise.reject(new Error("no")));
  await s.window.tick();
  s.window.told("");
  await s.window.tick();
  assert.equal(asked.length, 0);
});

test("window: the page goes to SkyDemonConnect, proven, while one is open", async () => {
  let release;
  const { s, scope, asked } = feeding(TOKEN, async (url, init) => {
    await new Promise((resolve) => (release = resolve));
    return provenBy(TOKEN, response(204, ""))(url, init);
  });
  s.status.set("Route <b>loaded</b>");
  // Beyond ASCII: what is proven is what is sent, in UTF-8.
  s.noRoute.set("Köln 🛩");
  s.window.told("c1");
  const first = s.window.tick();
  // One at a time.
  await s.window.tick();
  assert.equal(asked.length, 1);
  release();
  await first;
  const second = s.window.tick();
  await settle();
  release();
  await second;
  assert.equal(asked.length, 2);

  asked.forEach(({ url, init }, i) => {
    const { origin, pathname, searchParams: q } = new URL(url);
    assert.equal(origin + pathname, "http://127.0.0.1:49080/efb-page");
    assert.equal(init.method, "POST");
    assert.equal(init.headers["Skydemonconnect-File"], "1");
    const of = [
      "/efb-page",
      "c1",
      q.get("id"),
      String(i + 1),
      "@SKYDEMON_CONNECT_PLUGIN_ID@",
      createHash("sha256").update(init.body).digest("hex"),
    ];
    assert.equal(q.get("n"), of[3]);
    assert.equal(q.get("plugin"), of[4]);
    assert.equal(q.get("body"), of[5]);
    // As efbwindow.Proof.
    assert.equal(
      q.get("by"),
      createHmac("sha256", TOKEN).update(of.join("\n")).digest("hex"),
    );
    // Neither the token nor markup: the texts as they are, to be escaped
    // by the page as here.
    assert.ok(!(url + init.body).includes(TOKEN));
    const page = JSON.parse(init.body);
    assert.equal(page.values.status, "Route <b>loaded</b>");
    assert.ok(!("sender" in page.values) && !("window" in page.values));
  });
  assert.notEqual(new URL(asked[0].url).searchParams.get("id"), "");
  assert.equal(
    scope.windowJson(scope.windowState(s)),
    asked[1].init.body.toString(),
  );
});

test("window: one not taken ends it until an answer tells again", async () => {
  const { s, asked, logged } = feeding(
    TOKEN,
    provenBy(TOKEN, response(410, "no window is open for it")),
  );
  for (let i = 0; i < 2; i++) {
    s.window.told("c1");
    await s.window.tick();
    await s.window.tick();
    assert.equal(asked.length, i + 1);
  }
  assert.equal(
    logged.log.filter((l) => l.includes("page for the PC's browser")).length,
    1,
  );
});

test("window: without a token, nothing is handed over", async () => {
  const { s, asked } = feeding("", () => Promise.reject(new Error("no")));
  s.window.told("c1");
  await s.window.tick();
  assert.equal(asked.length, 0);
});

test("window: the page there has the app's values, also those JSON has none for", async () => {
  const { scope } = feeding(TOKEN, () => Promise.reject(new Error("no")));
  const s = new scope.Sender({}, null);
  s.status.set("a");
  s.times.set({ takeoff: NaN, most: Infinity, off: null });
  const there = new scope.WindowSender(scope.windowJson(scope.windowState(s)));
  assert.equal(there.status.get(), "a");
  assert.ok(Number.isNaN(there.times.get().takeoff));
  assert.equal(there.times.get().most, Infinity);
  assert.equal(there.times.get().off, null);

  // The next state takes its place; a tap that acts does nothing yet.
  s.status.set("b");
  there.show(scope.windowJson(scope.windowState(s)));
  assert.equal(there.status.get(), "b");
  assert.equal(there.sendNewest(), undefined);
  assert.equal(there.tuner.tune({}), undefined);
  await settle();
});

test("window: what a set-up will set goes as text, and is escaped in the page", () => {
  const { scope, sender, r } = viewed();
  sender.route = ROUTE;
  sender.setupState.set(
    "Cockpit set-up waits for the avionics' power, to set again what the route changed\n" +
      "COM1 <b> 121.900: EDAA's, of the sim's airport data",
  );
  const steps = new scope.SetupSteps();
  steps.lookPower();
  sender.steps.set(
    steps.look({
      state: sender.setupState.get(),
      route: true,
      from: "AD01",
      atStart: true,
      moving: false,
      noLoads: "",
    }),
  );
  const [com1] = scope.windowState(sender).coming.figures;
  assert.equal(com1.note, "EDAA <b>");
  const { view } = scope.SkyDemonConnect.inWindow(
    scope.windowJson(scope.windowState(sender)),
  );
  view.onAfterRender(view.render());
  for (const refs of [r, view.refs]) {
    assert.match(refs.setupValues.instance.innerHTML, /EDAA &lt;b&gt;</);
  }
});

test("window: the pilot log there tells of no tap that tunes", () => {
  const { routeHtml, legsOf } = app({});
  const route = {
    name: "A - B",
    fuelUnit: "L",
    points: [
      { lat: 50, lon: 7 },
      { lat: 50, lon: 8 },
    ],
  };
  const d = { route, legs: legsOf(route, [null, null]) };
  const html = (looking) => routeHtml(d, null, null, null, null, looking);
  assert.match(html(false), /leg and frequencies, a frequency to tune it</);
  assert.match(html(true), /leg and frequencies</);
});

test("window: a point opened there alone closes two points on, by what it is handed, and the fuel warning shows as long as the app tells it", () => {
  const { scope, sender, r } = viewed();
  const route = Object.assign({}, ROUTE, {
    points: [0, 1, 2, 3].map((lon) => ({ lat: 50, lon })),
  });
  sender.details.set(
    Object.assign(routeDetails(scope, route), {
      legs: scope.legsOf(route, Array(4).fill(null)),
    }),
  );
  const state = () => scope.windowJson(scope.windowState(sender));
  const to = (legIndex, low) =>
    sender.live.set({
      routeId: ROUTE.id,
      legIndex,
      at: [0, 1, 2, 3].map((i) =>
        i < legIndex ? null : { nm: 9, ete: 300, eta: 5400, fuel: 10 },
      ),
      passed: [0, 1, 2, 3].map((i) => (i < legIndex ? 3600 : null)),
      gs: 90,
      fob: 20,
      lbsPerGallon: 6,
      flow: 0,
      low,
    });
  to(1, "");
  const { view, show } = scope.SkyDemonConnect.inWindow(state());
  view.onAfterRender(view.render());
  const there = view.refs;
  const next = (legIndex, low) => {
    to(legIndex, low);
    show(state());
  };
  // The points that show, the one open with a "+".
  const rows = (refs) =>
    [
      ...refs.log.instance.innerHTML.matchAll(
        / data-point="(\d)"[^]*?<\/tr>(<tr class="sdc-more)?/g,
      ),
    ]
      .map((m) => m[1] + (m[2] ? "+" : ""))
      .join();
  // Whether the next point's card warns, which is the tablet's.
  const warned = () => {
    const card = there.nextCard.instance.innerHTML;
    assert.equal(card, r.nextCard.instance.innerHTML);
    return /<div class="sdc-warn">Less than 30\smin of usable\s/.test(card);
  };
  there.log.instance.listeners.click({
    target: { getAttribute: (n) => (n === "data-point" ? "0" : null) },
  });
  next(1, "");
  assert.equal(rows(there), "0+,1,2,3");
  assert.equal(rows(r), "0,1,2,3");
  assert.ok(!warned());
  // Not while the mouse is down there.
  there.root.instance.listeners.mousedown();
  next(2, "sdc-warn");
  assert.equal(rows(there), "0+,1,2,3");
  assert.equal(rows(r), "2,3");
  assert.ok(warned());
  there.root.instance.listeners.mouseup();
  next(2, "sdc-warn");
  assert.equal(rows(there), "2,3");
  assert.ok(warned());
  next(2, "");
  assert.ok(!warned());
});
