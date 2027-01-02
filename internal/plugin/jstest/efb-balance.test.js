// Unit tests of the balance as planned: asked of SkyDemonConnect, drawn and
// told on the EFB app's page Plan, and before the takeoff. By the answers of
// testdata/balance.golden.json, which a Go test writes. See load.js and
// efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { URL } = require("node:url");
const { settle } = require("./load.js");
const {
  app,
  beforeTakeoff,
  checkDrawing,
  DRAWS,
  poll,
  response,
  ROUTE,
  routeDetails,
  routeSender,
  viewed,
} = require("./efb-helpers.js");
const { NAV_ROUTE, cockpitSender } = require("./efb-cockpit-helpers.js");

const GOLDEN = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "testdata", "balance.golden.json"),
    "utf8",
  ),
);
const BALANCES = Object.entries(GOLDEN).filter(([, { balance }]) => balance);

const scope = app();
const { balanceTable, balanceWarning, envelopeOf } = scope;

/** The texts of a drawing. */
const words = ({ marks }) =>
  marks
    .filter(({ tag }) => tag === "text")
    .map((mark) => mark.words.map(([text]) => text).join(""));

/** What a mark of drawing of the attribute k as v is like, for each. */
const markedBy = ({ marks }, k, v) => marks.filter(({ at }) => at[k] === v);

/** html's text, a space for each element. */
const textOf = (html) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/ +/g, " ")
    .trim();

test("envelopeOf: each balance in its box, no text over another, at each width", () => {
  const states = new Set();
  const limits = new Set();
  for (const [name, { balance: b }] of BALANCES) {
    states.add(b.state);
    limits.add(b.limit);
    for (const [w, font] of [
      [252, 24],
      [434, 24],
      [556, 24],
      [840, 28],
    ]) {
      for (const whole of [false, true]) {
        const what = name + (whole ? ", opened, " : ", ") + w + " wide";
        const drawing = envelopeOf(b, whole, { w, font, scale: 1 });
        checkDrawing(scope, drawing, what);
        const said = words(drawing);
        for (const text of ["Forward", "Aft", "Takeoff", "Landing"]) {
          assert.ok(said.includes(text), what + ": " + said);
        }
        assert.equal(drawing.h, 196);
        assert.equal(drawing.label, "Balance: " + b.says + ", " + b.where);
        // The way after the landing is dashed: opened, or where it is told.
        const rests = whole || b.state === "later";
        const dashed = markedBy(drawing, "stroke-dasharray", "3 8");
        assert.equal(dashed.length, rests ? 1 : 0, what);
      }
    }
  }
  assert.deepEqual([...states].sort(), ["inside", "later", "outside", "tanks"]);
  assert.deepEqual([...limits].sort(), ["aft", "forward", "heavy", "light"]);
});

test("envelopeOf: red is what is beyond a limit, and nothing without an engine that draws", () => {
  const room = { w: 840, font: 28, scale: 1 };
  const red = (name) =>
    JSON.stringify(envelopeOf(GOLDEN[name].balance, true, room)).includes(
      "#ff6b70",
    );
  const beyond = BALANCES.map(([name]) => name).filter(red);
  const outside = BALANCES.filter(
    ([, { balance: b }]) => b.state === "outside",
  );
  assert.deepEqual(
    beyond,
    outside.map(([name]) => name),
  );
  assert.equal(envelopeOf(GOLDEN.inside.balance, false, null), null);
});

test("envelopeOf: a foot that is cut has no line, one that is a limit has", () => {
  const room = { w: 840, font: 28, scale: 1 };
  for (const [name, closed] of [
    ["inside", false],
    ["light", true],
  ]) {
    const { balance } = GOLDEN[name];
    assert.equal(balance.cut, !closed);
    const drawing = envelopeOf(balance, false, room);
    const [outline] = markedBy(drawing, "stroke", "#8791a2");
    const corners = outline.at.d.slice(1).split("L");
    assert.equal(corners[0] === corners[corners.length - 1], closed, name);
  }
});

test("balanceTable: the masses, the arms and the limits there, and the note", () => {
  const { balance } = GOLDEN.leaves;
  assert.equal(
    textOf(balanceTable(balance, true)),
    "kg mm Limits, mm" +
      " Takeoff 1,648 2,181 2,056 to 2,200" +
      " Landing 1,498 2,209 1,980 to 2,200" +
      " No fuel 1,458 2,217 1,960 to 2,200 " +
      balance.note,
  );
  assert.equal(balanceTable(balance, true).split("<svg").length, 4);
  assert.doesNotMatch(balanceTable(balance, false), /svg/);
  // Red is the arm or the mass that is outside.
  const low = (name) =>
    balanceTable(GOLDEN[name].balance, false).match(/(?<=sdc-low">)[\d,]+/g);
  assert.deepEqual(low("leaves"), ["2,209", "2,217"]);
  assert.deepEqual(low("heavy"), ["1,151", "1,135"]);
  assert.equal(low("inside"), null);
});

/** The page Plan with ROUTE and its balance, in an engine that draws or not. */
function shown(name, draws = true) {
  const v = viewed({}, draws ? { document: DRAWS } : {});
  const route = Object.assign({}, ROUTE, {
    loads: ROUTE.loads.concat({ name: "Fuel", fuel: true, amount: 100 }),
  });
  v.r.main.instance.clientWidth = 888;
  v.r.root.instance.clientWidth = 936;
  v.sender.details.set(routeDetails(v.scope, route));
  v.view.measure();
  const answer = (of) =>
    v.sender.balance.set({ id: route.id, answer: GOLDEN[of] });
  if (name) {
    answer(name);
  }
  const html = (ref) => v.r[ref].instance.innerHTML;
  const there = (ref) => v.r[ref].instance.style.display !== "none";
  return Object.assign(v, { route, answer, html, there });
}

test("view: the balance has a card, and isn't told again beside the fuel and payload", () => {
  for (const name of ["inside", "limit", "leaves", "heavy", "tanks", "later"]) {
    const { html, there } = shown(name);
    const { balance: b } = GOLDEN[name];
    assert.ok(there("balanceCard"));
    assert.doesNotMatch(html("fuelHead"), /Balance/, name);
    assert.equal(textOf(html("balanceLine")), "Balance as planned");
    assert.equal(textOf(html("balanceSaid")), b.where + " " + b.says, name);
    assert.match(html("balanceDrawn"), /^<svg class="sdc-drawing"/);
    // Never by its colour alone: amber and red are what those words are.
    const [tone, mark] = {
      ok: ["sdc-rest sdc-fine", "ok"],
      warn: ["sdc-rest sdc-alert sdc-warn", "warn"],
      bad: ["sdc-rest sdc-alert sdc-low", "bad"],
    }[b.tone];
    const said = html("balanceSaid");
    assert.ok(said.includes('"sdc-item ' + tone + '"'), name);
    assert.ok(said.includes('"sdc-mark ' + mark + '"'), name);
    assert.ok(!there("balanceMore"));
  }
});

test("view: without a balance there is no card and no word, but why there is none in the tanks and seats", () => {
  const plain = shown("").html("fuelLoads");
  for (const name of ["", "none", "missing"]) {
    const { html, there } = shown(name);
    assert.ok(!there("balanceCard"), name);
    assert.equal(html("balanceDrawn"), "");
    assert.doesNotMatch(html("fuelHead"), /Balance/);
    assert.equal(
      html("fuelLoads").replace(plain, ""),
      name === "missing"
        ? '<div class="sdc-hint sdc-check">Balance not checked:' +
            " no arm for Rear Seats.</div>"
        : "",
    );
  }
});

test("view: a tap on the balance opens its table, one on the drawing or its words too, until the next flight", () => {
  const { html, there, r, sender } = shown("inside");
  const closed = html("balanceDrawn");
  for (const ref of ["balanceFold", "balanceDrawn", "balanceSaid"]) {
    r[ref].instance.listeners.click();
    assert.ok(there("balanceMore"), ref);
    assert.match(html("balanceDrawn"), /No fuel/);
    r[ref].instance.listeners.click();
    assert.ok(!there("balanceMore"), ref);
    assert.equal(html("balanceDrawn"), closed);
  }
  r.balanceFold.instance.listeners.click();
  const page = sender.page.get();
  sender.page.set(Object.assign({}, page, { flight: page.flight + 1 }));
  assert.ok(!there("balanceMore"));
  assert.equal(html("balanceDrawn"), closed);
});

test("view: in two columns the balance, once answered, has the right one, the other cards the left", () => {
  const { view, answer, r } = shown("");
  r.root.instance.clientWidth = 1280;
  view.measure();
  const right = () => r.planRight.instance.children;
  assert.equal(right()[0], r.fuelCard.instance);
  answer("inside");
  assert.equal(right()[0], r.balanceCard.instance);
  assert.ok(!right().includes(r.fuelCard.instance));
});

test("view: without SVG the balance's words and its table remain", () => {
  const { html, there, r } = shown("leaves", false);
  assert.ok(there("balanceCard"));
  assert.ok(!there("balanceDrawn"));
  assert.equal(
    textOf(html("balanceSaid")),
    "After 2 h 25 min 9 mm too far aft",
  );
  r.balanceFold.instance.listeners.click();
  assert.ok(there("balanceMore"));
  assert.doesNotMatch(html("balanceMore"), /svg/);
  assert.match(textOf(html("balanceMore")), /Landing 1,498 2,209/);
});

test("view: the balance is written only as it changes, and another route's isn't shown", () => {
  const { r, sender, view, answer, route, there } = shown("inside");
  let writes = 0;
  for (const ref of ["fuelHead", "balanceDrawn", "balanceSaid"]) {
    const el = r[ref].instance;
    let html = el.innerHTML;
    Object.defineProperty(el, "innerHTML", {
      get: () => html,
      set: (v) => {
        html = v;
        writes++;
      },
    });
  }
  answer("inside");
  view.showRoute();
  view.measure();
  sender.loadStatus.set("Loaded");
  assert.equal(writes, 0);
  answer("near");
  assert.equal(writes, 2);
  assert.ok(there("balanceCard"));
  sender.details.set(
    Object.assign({}, sender.details.get(), {
      route: Object.assign({}, route, { id: "other" }),
    }),
  );
  assert.ok(!there("balanceCard"));
});

/**
 * A Sender on the ground at the start of ROUTE, whose requests for a balance
 * box.balance answers, kept in asked, as their queries.
 */
function asking(balance) {
  const asked = [];
  const box = { route: ROUTE };
  box.balance = (url) => {
    const { searchParams } = new URL(url);
    asked.push(searchParams.get("route"));
    box.last = searchParams;
    return balance(asked.length);
  };
  return Object.assign(routeSender(box), { box, asked });
}

const answers = (name) => () => Promise.resolve(response(200, GOLDEN[name]));

test("Sender: the balance is asked for once for each save of a route, each change of its aircraft and each elevation of its ends", async () => {
  const { s, box, asked } = asking(answers("inside"));
  const ask = box.balance;
  await poll(s);
  await poll(s);
  assert.deepEqual(asked, ["r"]);
  assert.equal(box.last.get("from"), "0");
  assert.equal(box.last.get("to"), "0");
  assert.equal(s.balance.get().id, "r");
  assert.deepEqual(
    JSON.parse(JSON.stringify(s.balance.get().answer)),
    GOLDEN.inside,
  );
  // Saved again, by the same ID.
  const saved = Object.assign({}, ROUTE, {
    savedAt: ROUTE.savedAt + 1,
    aircraftKey: "a1",
  });
  box.route = saved;
  await poll(s);
  await poll(s);
  assert.equal(asked.length, 2);
  // Its aircraft changed in SkyDemon, and not the route.
  box.balance = answers("heavy");
  box.route = Object.assign({}, saved, { aircraftKey: "a2" });
  await poll(s);
  assert.equal(s.balance.get().answer.balance.limit, "heavy");
  box.balance = ask;
  box.route = saved;
  await poll(s);
  asked.length = 2;
  const d = s.details.get();
  s.details.set(
    Object.assign({}, d, {
      legs: Object.assign({}, d.legs, { fromFt: 301.4 }),
    }),
  );
  await poll(s);
  await poll(s);
  assert.equal(asked.length, 3);
  assert.equal(box.last.get("from"), "301");
  // Not of one without fuel and payload.
  box.route = Object.assign({}, ROUTE, { id: "b", loads: [] });
  await poll(s);
  assert.equal(asked.length, 3);
});

test("Sender: the balance stays until the next answer for its route, and an old answer isn't taken", async () => {
  const held = [];
  const { s, box } = asking(
    () => new Promise((resolve) => held.push((v) => resolve(v))),
  );
  await poll(s);
  held[0](response(200, GOLDEN.inside));
  await settle();
  box.route = Object.assign({}, ROUTE, { savedAt: ROUTE.savedAt + 1 });
  await poll(s);
  assert.equal(s.balance.get().answer.balance.state, "inside");
  box.route = Object.assign({}, ROUTE, { savedAt: ROUTE.savedAt + 2 });
  await poll(s);
  held[2](response(200, GOLDEN.heavy));
  held[1](response(200, GOLDEN.near));
  await settle();
  assert.equal(s.balance.get().answer.balance.limit, "heavy");
});

test("Sender: a SkyDemonConnect that doesn't know the balance is asked once, and that is logged once", async () => {
  for (const reply of [
    response(404, "none"),
    response(405, "method not allowed"),
    response(200, ROUTE),
  ]) {
    const { s, box, asked, logged, clock } = asking(() =>
      Promise.resolve(reply),
    );
    await poll(s);
    clock.now += 3600000;
    await poll(s);
    box.route = Object.assign({}, ROUTE, { id: "b" });
    await poll(s);
    assert.equal(asked.length, 1);
    assert.equal(s.balance.get(), null);
    assert.deepEqual(logged.error, []);
    const told = logged.log.filter((line) => line.includes("no balance"));
    assert.equal(told.length, 1);
    assert.match(told[0], /this SkyDemonConnect tells none$/);
    // A newer one, installed meanwhile, is.
    box.route = Object.assign({}, box.route, { version: "v9" });
    await poll(s);
    assert.equal(asked.length, 2);
  }
});

test("Sender: without an answer there is no balance, and it is asked for again, ever later", async () => {
  for (const [fails, said] of [
    [() => Promise.reject(new Error("refused")), "refused"],
    [() => Promise.resolve(response(409, "gone")), "HTTP 409"],
    [() => Promise.resolve(response(503, "off")), "HTTP 503"],
  ]) {
    const { s, box, asked, logged, clock } = asking((n) =>
      n === 1 || n === 5 ? answers("heavy")() : fails(),
    );
    await poll(s);
    assert.equal(s.balance.get().answer.balance.limit, "heavy");
    box.route = Object.assign({}, ROUTE, { savedAt: ROUTE.savedAt + 1 });
    await poll(s);
    assert.equal(s.balance.get(), null);
    for (const [seconds, times] of [
      [29, 2],
      [1, 3],
      [59, 3],
      [1, 4],
      [120, 5],
      [3600, 5],
    ]) {
      clock.now += seconds * 1000;
      await poll(s);
      assert.equal(asked.length, times);
    }
    assert.equal(s.balance.get().answer.balance.limit, "heavy");
    assert.deepEqual(logged.error, []);
    assert.deepEqual(
      logged.log.filter((line) => line.includes("no balance")),
      ["[SkyDemonConnect] no balance: " + said],
    );
  }
  // What it refuses for good isn't.
  const { s, asked, clock } = asking(() => Promise.resolve(response(400, "")));
  await poll(s);
  clock.now += 3600000;
  await poll(s);
  assert.equal(asked.length, 1);
});

test("Sender: taxiing out, a balance outside is told where the fuel and payload are as planned, else those alone", async () => {
  const warn = "Balance 9 mm too far aft after 2 h 25 min";
  const taxi = async (route, name) => {
    const box = { route, balance: answers(name) };
    const t = cockpitSender(box);
    await poll(t.s);
    t.values["GROUND VELOCITY"] = 8;
    t.s.checkTaxi();
    return Object.assign(t, { box });
  };
  // Loaded by the cockpit set-up.
  const { s, notes } = await taxi(NAV_ROUTE, "leaves");
  assert.equal(s.taxiStatus.get(), warn);
  assert.equal(notes[notes.length - 1], beforeTakeoff(warn));
  // Loading them doesn't help.
  assert.equal(s.loadNeeded(), null);
  s.checkTaxi();
  assert.equal(notes.filter((n) => n === beforeTakeoff(warn)).length, 1);
  // Saved again so that it is inside, it goes.
  s.balances.show({ id: NAV_ROUTE.id, answer: GOLDEN.inside });
  s.checkTaxi();
  assert.equal(s.taxiStatus.get(), "");

  for (const name of ["inside", "tanks", "later", "missing", "none"]) {
    const t = await taxi(NAV_ROUTE, name);
    assert.equal(t.s.taxiStatus.get(), "", name);
  }
  const without = Object.assign({}, NAV_ROUTE, { cockpitSetup: false });
  const other = await taxi(without, "leaves");
  assert.match(
    other.s.taxiStatus.get(),
    /^Fuel 0\.0 L, planned .*; payload 0 kg, .* 160 kg$/,
  );
  assert.equal(other.s.loadNeeded(), "");
});

test("Sender: taxiing out, the balance isn't told where the aircraft can't hold all that is planned, or holds more", async () => {
  const warn = "Balance 9 mm too far aft after 2 h 25 min";
  const planning = (more, fuel) =>
    Object.assign({}, NAV_ROUTE, {
      loads: [{ name: "Fuel", fuel: true, amount: (fuel || 20) * 3.785411784 }]
        .concat(NAV_ROUTE.loads.slice(1))
        .concat(more ? [{ name: more, fuel: false, amount: 90 }] : []),
    });
  const FULL = {
    "FUEL TANK LEFT MAIN CAPACITY": 8,
    "FUEL TANK RIGHT MAIN CAPACITY": 8,
  };
  for (const [what, route, values, told] of [
    ["as planned", planning(), {}, warn],
    ["with baggage", planning("Baggage"), {}, warn],
    [
      "no station for the baggage",
      planning("Baggage"),
      { "PAYLOAD STATION COUNT": 3 },
      "",
    ],
    ["tanks too small", planning(), FULL, ""],
    [
      "full tanks without the unusable fuel",
      Object.assign(planning("", 17), {
        profile: { fuelCapacity: 17 * 3.785411784, fuelUnusable: 4 },
      }),
      FULL,
      warn,
    ],
    [
      "a payload of the aircraft's own",
      planning(),
      { "PAYLOAD STATION WEIGHT:4": 60 },
      "",
    ],
    [
      "fuel of no known unit",
      Object.assign(planning(), { fuelUnitAssumed: true }),
      {},
      "",
    ],
  ]) {
    const { s, values: sim } = cockpitSender(
      { route, balance: answers("leaves") },
      values,
    );
    await poll(s);
    await s.loadNewest();
    sim["GROUND VELOCITY"] = 8;
    s.checkTaxi();
    assert.equal(s.taxiStatus.get(), told, what);
  }
});

test("view: the line of the balance before the takeoff opens the page Plan, that of the fuel the page Cockpit", () => {
  const { r, sender, view, html, there } = shown("heavy");
  const at = () => view.shownPage;
  const scrolled = () => r.root.instance.scrollTop;
  // Where they are on the page, as far as it is scrolled.
  const place = (ref, y) => {
    r[ref].instance.getBoundingClientRect = () => ({
      top: y - scrolled(),
      width: 888,
    });
  };
  place("main", 52);
  place("balanceCard", 1500);
  view.pick("flight");
  sender.taxiStatus.set(balanceWarning(GOLDEN.heavy));
  assert.match(
    html("statusBar"),
    /Balance 40\u00a0kg too heavy from takeoff on/,
  );
  assert.match(html("statusBar"), /sdc-chevron/);
  // As red as the balance's card, on the line and on the tab of that page.
  const { classes } = r.statusBar.instance;
  assert.match(html("balanceSaid"), /sdc-mark bad/);
  assert.match(html("statusBar"), /sdc-mark bad/);
  assert.ok(classes.has("sdc-low") && !classes.has("sdc-warn"));
  assert.match(html("planMark"), /sdc-mark bad/);
  r.statusBar.instance.listeners.click();
  assert.equal(at(), "plan");
  assert.doesNotMatch(html("statusBar"), /sdc-chevron/);
  // To its card, unfolded, clear of the bar above the page.
  assert.equal(scrolled(), 1448);
  assert.ok(there("balanceMore"));
  assert.match(html("balanceMore"), /Change people, baggage or fuel/);
  // Again from elsewhere on the page; the page's own tab shows its top.
  r.root.instance.scrollTop = 200;
  r.statusBar.instance.listeners.click();
  assert.equal(scrolled(), 1448);
  assert.ok(there("balanceMore"));
  view.pick("flight");
  view.pick("plan");
  assert.equal(scrolled(), 0);
  // A tap whose end the EFB tells after it scrolls then.
  view.pick("flight");
  r.root.instance.listeners.mousedown();
  r.statusBar.instance.listeners.click();
  assert.equal(at(), "flight");
  r.root.instance.listeners.mouseup();
  assert.equal(at(), "plan");
  assert.equal(scrolled(), 1448);
  // What differs is amber, whatever the balance.
  sender.taxiStatus.set("Payload 0 kg, planned 9 kg");
  assert.match(html("statusBar"), /sdc-mark warn/);
  assert.ok(classes.has("sdc-warn") && !classes.has("sdc-low"));
  assert.match(html("cockpitMark"), /sdc-mark warn/);
  r.statusBar.instance.listeners.click();
  assert.equal(at(), "cockpit");
});

test("view: the status line opens the page Cockpit while it says that SkyDemonConnect doesn't answer, not the balance", () => {
  const { r, sender, view, html } = shown("heavy");
  const warn = balanceWarning(GOLDEN.heavy);
  sender.taxiStatus.set(warn);
  view.pick("plan");
  assert.doesNotMatch(html("statusBar"), /sdc-chevron/);
  const text = "SkyDemonConnect doesn't answer: start it";
  while (sender.failing === null) {
    sender.down(new Error("no answer"), text);
  }
  assert.equal(textOf(html("statusBar")), text);
  assert.match(html("statusBar"), /sdc-chevron/);
  r.statusBar.instance.listeners.click();
  assert.equal(view.shownPage, "cockpit");
  // The balance's again once it answers.
  assert.equal(sender.taxiStatus.get(), warn);
});

test("view: the line of the balance before the takeoff isn't told again in the card of the fuel, nor beside Load", () => {
  const { sender, html, there } = shown("leaves");
  const page = sender.page.get();
  const load = "Not loaded by the cockpit set-up";
  sender.page.set(Object.assign({}, page, { load }));
  sender.taxiStatus.set(balanceWarning(GOLDEN.leaves));
  assert.ok(!there("taxiLine"));
  assert.ok(there("fuelCard"));
  assert.equal(textOf(html("needLine")), load);
  const missed = "Fuel and payload not loaded: engine running";
  sender.page.set(Object.assign({}, page, { load: missed, missed: true }));
  assert.equal(textOf(html("needLine")), missed);
  // That of the fuel is the status line's, unless that has something else.
  const differs = "Payload 0 kg, planned 9 kg";
  sender.taxiStatus.set(differs);
  assert.equal(textOf(html("statusBar")), differs);
  assert.ok(!there("taxiLine"));
  assert.ok(!there("needLine"));
  while (sender.failing === null) {
    sender.down(new Error("no answer"), "SkyDemonConnect doesn't answer");
  }
  assert.equal(textOf(html("taxiLine")), differs);
  assert.equal(textOf(html("needLine")), differs);
});
