// The simulation's own parts, each on its own: the clock, the channels a
// scenario asks, what the sim's browser engine gives a script of an
// answer, what of the MFD's messages the pilot sees, what the monitor
// takes for a broken invariant, and that it tells when it no longer sees
// what it watches.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Clock, EPOCH_MS } = require("./clock.js");
const { Timeline, Channel, Log } = require("./timeline.js");
const { Monitor } = require("./monitor.js");
const { Scripted } = require("./scripted.js");
const { Remote } = require("./remote.js");
const scripts = require("./adapter.js");
const { World, session } = require("./world.js");
const { messageElement } = require("./g1000.js");
const { EDAA, EDBB, route } = require("./places.js");

test("the clock's timers fire in the order of their times, then of their setting", () => {
  const clock = new Clock();
  const { setTimeout, clearTimeout, setInterval, clearInterval } =
    clock.timers("a test");
  const fired = [];
  setTimeout(() => fired.push("b"), 200);
  setTimeout((x) => fired.push(x), 100, "a");
  setTimeout(() => fired.push("c"), 200);
  clearTimeout(setTimeout(() => fired.push("never"), 50));
  const every = setInterval(() => fired.push("i"), 90);
  for (let timer = clock.next(); timer && timer.at <= EPOCH_MS + 200;) {
    clock.take(timer)();
    timer = clock.next();
  }
  clearInterval(every);
  assert.deepEqual(fired, ["i", "a", "i", "b", "c"]);
  assert.equal(clock.next(), null);
  assert.equal(clock.seconds(), 0.2);
  // The scripts' Date is the clock's.
  const SimDate = clock.date();
  assert.equal(SimDate.now(), EPOCH_MS + 200);
  assert.equal(new SimDate().getTime(), EPOCH_MS + 200);
  assert.equal(new SimDate(5).getTime(), 5);
  assert.throws(() => clock.moveTo(EPOCH_MS), /go back/);
});

test("a timer that sets itself again without a delay doesn't hang the clock", () => {
  const clock = new Clock();
  const { setTimeout } = clock.timers("a script");
  const again = () => setTimeout(again, 0);
  again();
  assert.throws(() => {
    for (;;) {
      clock.take(clock.next())();
    }
  }, /timers fired at 0 s without the time moving on, the last one a script's/);
});

test("a channel is asked in the order its texts came", () => {
  let now = 0;
  const timeline = new Timeline(() => now);
  const mfd = new Channel(timeline, "MFD", true, "SkyDemonConnect: ");
  const log = new Channel(timeline, "log", false);
  mfd.add("SkyDemonConnect: A-B loaded");
  now = 65.5;
  mfd.add("SkyDemonConnect: Cockpit set: QNH 1013");
  log.add("A-B: loaded by itself, at its start, the aircraft on the ground");

  // Whole texts, with or without the MFD's prefix, or a pattern.
  mfd.told("A-B loaded");
  mfd.told(/^SkyDemonConnect: Cockpit set/);
  assert.equal(mfd.last, "SkyDemonConnect: Cockpit set: QNH 1013");
  assert.equal(mfd.count("A-B loaded"), 1);
  mfd.toldNoMore("A-B loaded");
  mfd.never("A-B");
  // Each is looked for after the one found before it.
  assert.throws(
    () => mfd.told("A-B loaded"),
    /MFD didn't tell "A-B loaded" after 01:05.5. It told:\n {2}nothing/,
  );
  assert.throws(() => mfd.never(/loaded/), /MFD told \/loaded\/ at 00:00/);
  // A log's line is asked by a part of it.
  assert.throws(
    () => log.toldNoMore("the aircraft"),
    /log told "the aircraft" at 01:05.5/,
  );
  log.told("loaded by itself");
  log.toldNoMore("the aircraft");
  assert.match(
    timeline.tail(),
    /^00:00 {4}MFD {16}SkyDemonConnect: A-B loaded\n/,
  );
  // A text told that shouldn't have been fails with when it was told.
  assert.throws(
    () => mfd.never(/Cockpit set/),
    (e) => e.toldAt === 65.5,
  );
  log.add("the aircraft took off");
  assert.throws(
    () => log.toldNoMore("the aircraft"),
    (e) => e.toldAt === 65.5,
  );
  assert.throws(
    () => mfd.told("no such text"),
    (e) => e.toldAt === undefined,
  );
});

test("the timeline around a time is of the minutes before it and the one after", () => {
  let now = 0;
  const timeline = new Timeline(() => now);
  for (now = 0; now <= 1200; now += 30) {
    timeline.note("pilot", "at " + now + " s");
  }
  assert.deepEqual(
    timeline
      .around(600)
      .split("\n")
      .map((line) => line.replace(/^.* at /, "")),
    [
      "420 s",
      "450 s",
      "480 s",
      "510 s",
      "540 s",
      "570 s",
      "600 s",
      "630 s",
      "660 s",
    ],
  );
  // The last minutes, of a failure that names no time.
  now = 1200;
  assert.match(timeline.tail(), /^16:00 {4}pilot {14}at 960 s\n/);
});

test("an MFD message is one the pilot was told only once the MFD shows it", () => {
  const timeline = new Timeline(() => 0);
  const world = { note: (who, what) => timeline.note(who, what) };
  const mfd = new Channel(timeline, "G1000 MFD", true, "SkyDemonConnect: ");
  // As the route plugin shows a text: the text, then the element shown.
  const element = messageElement(world, mfd);
  const showing = (text) => {
    element.textContent = "SkyDemonConnect: " + text;
    element.style.display = "block";
  };
  showing("A-B loaded");
  assert.equal(mfd.count("A-B loaded"), 1);
  assert.equal(element.textContent, "SkyDemonConnect: A-B loaded");
  // Hidden after a while, and shown again with the next text.
  element.style.display = "none";
  element.textContent = "SkyDemonConnect: Cockpit set: QNH 1013";
  assert.equal(mfd.count(/Cockpit set/), 0);
  element.style.display = "block";
  mfd.told("Cockpit set: QNH 1013");
  // The same text once more, while it shows, is told once more.
  showing("Cockpit set: QNH 1013");
  assert.equal(mfd.count(/Cockpit set/), 2);

  // A text the element gets while hidden, and never shows, is none: not
  // one replaced unseen, nor one hidden again unseen.
  element.style.display = "none";
  element.textContent = "SkyDemonConnect: A-C loaded";
  element.textContent = "SkyDemonConnect: A-D loaded";
  element.style.display = "none";
  mfd.never(/A-[CD] loaded/);
  assert.deepEqual(timeline.all().split("\n").slice(-2), [
    "00:00    G1000 MFD          hidden, the pilot didn't see: SkyDemonConnect: A-C loaded",
    "00:00    G1000 MFD          hidden, the pilot didn't see: SkyDemonConnect: A-D loaded",
  ]);
});

test("a script's log knows the errors it logged, and those its scenario expects", () => {
  const timeline = new Timeline(() => 12);
  const log = new Log(timeline, "G1000");
  log.add("route plugin installed");
  log.addError("no METAR of EDAA: the sim didn't answer");
  // An error is a line of the log as any other, told as one.
  log.told("no METAR of EDAA");
  assert.deepEqual(
    log.texts.map((e) => !!e.error),
    [false, true],
  );
  assert.match(
    timeline.tail(),
    /\n00:12 {4}G1000 error {8}no METAR of EDAA: the sim didn't answer$/,
  );
  // Expected by a part of it, or a pattern, any number of times.
  assert.equal(log.expects("no METAR of EDAA: the sim didn't answer"), false);
  log.expectError("no METAR of");
  log.expectError(/^the route can't be read$/);
  assert.equal(log.expects("no METAR of EDAA: the sim didn't answer"), true);
  assert.equal(log.expects("no METAR of EDBB: the sim didn't answer"), true);
  assert.equal(log.expects("poll: x is not a function"), false);
  // One that may come needn't.
  log.mayError("no FIS of");
  assert.equal(log.expects("no FIS of EDAA"), true);
  log.mayError("never logged");
  assert.deepEqual(log.unmet(), ["/^the route can't be read$/"]);
});

/**
 * A session as far as the monitor looks at it, at 100 s, on the ground
 * at EDAA, both scripts answered with the route "r": of over, what
 * differs.
 */
function watched(over) {
  const times = {
    engineStart: 10,
    offBlocks: 20,
    takeoff: 30,
    landing: null,
    onBlocks: null,
    engineStop: null,
  };
  const timeline = new Timeline(() => world.now);
  const world = Object.assign(
    {
      now: 100,
      setBy: 0,
      onGround: true,
      at: EDAA,
      faults: [],
      logs: new Map(
        ["EFB", "G1000"].map((who) => [who, new Log(timeline, who)]),
      ),
      efb: {
        name: "EFB",
        times: () => world.efbTimes,
        sent: [],
        inAir: 0,
        setup: new Channel(timeline, "EFB set-up", true),
      },
      avionics: {
        name: "G1000",
        loads: 0,
        inAir: 0,
        mfd: new Channel(timeline, "G1000 MFD", true, "SkyDemonConnect: "),
      },
      server: {
        up: true,
        answered: new Map([
          ["EFB", "r"],
          ["G1000", "r"],
        ]),
      },
      counts: { efb: true, plugin: true },
      efbTimes: times,
      pluginTimes: times,
    },
    over,
  );
  world.clock = {
    seconds: () => world.now,
    zulu: () => (world.now + world.setBy) % 86400,
  };
  world.sim = { onGround: () => world.onGround, position: () => world.at };
  world.fault = (who, what) => world.faults.push(who + " " + what);
  world.monitor = new Monitor(world, {
    efbCounts: () => world.counts.efb,
    pluginCounts: () => world.counts.plugin,
    pluginTimes: () => world.pluginTimes,
  });
  return world;
}

test("the monitor: an error a script logs fails the session, unless its scenario expects it", () => {
  const w = watched();
  const log = w.logs.get("EFB");
  w.monitor.check();
  log.add("taxiing out: fuel and payload as planned");
  log.expectError("no METAR of EDAA");
  log.addError("no METAR of EDAA: the sim didn't answer");
  w.monitor.check();
  w.monitor.end();
  log.addError("the aircraft's loads: Cannot destructure property 'a'");
  assert.throws(
    () => w.monitor.check(),
    /a script failed: EFB logged an error its scenario doesn't expect: "the aircraft's loads: Cannot destructure property 'a'"/,
  );

  // An error of the engine's, caught and logged as any other line.
  const plain = watched();
  plain.logs.get("G1000").add("no route from /route: x is not a function");
  assert.throws(
    () => plain.monitor.check(),
    /a script failed: G1000 logged "no route from \/route: x is not a function"/,
  );

  // An error the scenario expects must come.
  const none = watched();
  none.logs.get("G1000").expectError("SkyDemonConnect isn't answering");
  none.monitor.check();
  assert.throws(
    () => none.monitor.end(),
    /the scenario expects G1000 to log an error it didn't log: "SkyDemonConnect isn't answering"/,
  );
});

test("the monitor: block times out of order fail the session", () => {
  const w = watched();
  w.pluginTimes = Object.assign({}, w.pluginTimes, { landing: 25 });
  assert.throws(
    () => w.monitor.check(),
    /the route plugin's block times are out of order, landing before takeoff/,
  );

  // Over midnight, they are in order.
  const night = watched({ setBy: 86400 - 25 });
  const over = { engineStart: 86385, offBlocks: 86395, takeoff: 5 };
  night.pluginTimes = Object.assign({}, night.pluginTimes, over);
  night.efbTimes = night.pluginTimes;
  night.monitor.check();
  night.pluginTimes = Object.assign({}, night.pluginTimes, { landing: 0 });
  assert.throws(() => night.monitor.check(), /landing before takeoff/);
});

test("the monitor: block times that didn't move with the sim's clock fail the session", () => {
  for (const by of [-3600, 5 * 3600]) {
    const w = watched();
    w.monitor.check();
    w.setBy = 86400 + by;
    w.monitor.clockSet();
    // The scripts look every second: not at once.
    w.monitor.check();
    w.now += 2;
    assert.throws(
      () => w.monitor.check(),
      /the EFB app's block times have for engineStart a time from before the session started/,
    );
    const moved = { ...w.efbTimes };
    for (const name of ["engineStart", "offBlocks", "takeoff"]) {
      moved[name] = (moved[name] + w.setBy) % 86400;
    }
    w.efbTimes = moved;
    w.pluginTimes = moved;
    w.monitor.check();
  }
});

test("the monitor: block times it can't read, or without the takeoff of a flight, fail the session", () => {
  // A time with another name.
  const renamed = watched();
  renamed.efbTimes = { engineStart: 10, offBlocks: 20, takeOff: 30 };
  assert.throws(
    () => renamed.monitor.check(),
    /the EFB app's block times have no takeoff, which the monitor reads: \{"engineStart":10,"offBlocks":20,"takeOff":30\}/,
  );

  // A minute off the ground, and one script never noted the takeoff.
  const blind = watched({ onGround: false });
  blind.pluginTimes = Object.assign({}, blind.pluginTimes, { takeoff: null });
  for (; blind.now < 160; blind.now++) {
    blind.monitor.check();
  }
  assert.throws(
    () => blind.monitor.end(),
    /the monitor saw no takeoff in the route plugin's block times, in 60 s off the ground: can it still see what it watches\?/,
  );

  // Not of an aircraft that stayed on the ground.
  const stood = watched();
  stood.efbTimes = stood.pluginTimes = Object.assign({}, stood.pluginTimes, {
    takeoff: null,
  });
  stood.monitor.check();
  stood.monitor.end();
});

test("the monitor: the scripts may disagree on the route for ten seconds, not longer", () => {
  const w = watched({ counts: { efb: true, plugin: false } });
  for (; w.now <= 110; w.now++) {
    w.monitor.check();
  }
  assert.throws(
    () => w.monitor.check(),
    /disagree for more than 10 s .* the EFB app says it counts, the route plugin says it doesn't/,
  );
  // Not while one of them hasn't decided, or was answered another route.
  w.counts.plugin = null;
  w.monitor.check();
  w.counts.plugin = false;
  w.server.answered.set("G1000", "another");
  for (; w.now <= 200; w.now++) {
    w.monitor.check();
  }
  // Nor for a while after SkyDemonConnect didn't answer.
  w.server.answered.set("G1000", "r");
  w.server.up = false;
  w.monitor.check();
  w.server.up = true;
  for (; w.now <= 301; w.now++) {
    w.monitor.check();
  }
  assert.throws(() => w.monitor.check(), /disagree/);
});

test("the monitor: a script that never says whether the route counts fails the session", () => {
  const w = watched({ counts: { efb: true, plugin: null } });
  for (; w.now < 129; w.now++) {
    w.monitor.check();
  }
  // Not within half a minute: it may not have decided yet.
  w.monitor.end();
  w.monitor.check();
  assert.throws(
    () => w.monitor.end(),
    /the monitor saw no decision of the route plugin's on whether the newest route counts, in 30 s in which both had the same: can it still see what it watches\?/,
  );
});

test("the monitor: a route goes to the avionics once at a stand, unless the pilot gave occasion", () => {
  const w = watched();
  w.avionics.loads = 1;
  w.monitor.check();
  w.efb.sent.push("A B");
  assert.throws(
    () => w.monitor.check(),
    /a route went to the avionics 2 times at one stand, without the pilot's doing: loaded by the G1000, then sent by the EFB app/,
  );

  // A route saved in SkyDemon, or a takeoff, is another occasion.
  const again = watched();
  again.avionics.loads = 1;
  again.monitor.check();
  again.monitor.occasion();
  again.avionics.loads = 2;
  again.monitor.check();
  again.onGround = false;
  again.monitor.check();
  again.onGround = true;
  again.avionics.loads = 3;
  again.monitor.check();
});

test("the monitor: where MSFS moves the aircraft on the ground, it stands at another stand", () => {
  const started =
    "Cockpit set-up started: the avionics' power lasted, setting up";
  const w = watched();
  w.avionics.loads = 1;
  w.logs.get("G1000").add(started);
  w.monitor.check();
  // To EDBB, 13.5 NM away, within a second: a route loads there, and the
  // cockpit is set up there, once each.
  w.at = EDBB;
  w.now++;
  w.avionics.loads = 2;
  w.logs.get("G1000").add(started);
  w.monitor.check();
  w.now++;
  w.logs.get("G1000").add(started);
  assert.throws(
    () => w.monitor.check(),
    /the cockpit was set up 2 times at one stand, without the pilot's doing: G1000 set-up, then G1000 set-up/,
  );

  // Not where it rolled, however fast: at 60 kt it gets 0.02 NM a second.
  const rolled = watched();
  rolled.avionics.loads = 1;
  rolled.monitor.check();
  rolled.at = { lat: EDAA.lat, lon: EDAA.lon + 0.0005 };
  rolled.avionics.loads = 2;
  assert.throws(
    () => rolled.monitor.check(),
    /a route went to the avionics 2 times at one stand/,
  );
});

test("the monitor: the cockpit is set up once at a stand", () => {
  const w = watched();
  const started =
    "Cockpit set-up started: the avionics' power lasted, setting up";
  w.logs.get("EFB").add(started);
  w.monitor.check();
  w.logs.get("G1000").add(started);
  assert.throws(
    () => w.monitor.check(),
    /the cockpit was set up 2 times at one stand, without the pilot's doing: EFB set-up, then G1000 set-up/,
  );
});

test("the monitor: a set-up the pilot was shown, but whose start it didn't see, fails the session", () => {
  const w = watched();
  // What a route saved again sets again starts with no such line.
  w.avionics.mfd.add("SkyDemonConnect: Cockpit set again: ALT FL110");
  w.efb.setup.add("The G1000: Cockpit set 00:01Z: QNH 1013");
  w.monitor.check();
  w.monitor.end();
  w.efb.setup.add("Cockpit set 00:01Z: QNH 1013, COM UNICOM/GUARD");
  assert.throws(
    () => w.monitor.end(),
    /the monitor saw no line "Cockpit set-up started" in the EFB's log, though it showed the pilot a set-up done: can it still see what it watches\?/,
  );
  w.logs.get("EFB").add("Cockpit set-up started: setting up");
  w.monitor.check();
  w.monitor.end();
  w.avionics.mfd.add("SkyDemonConnect: Cockpit set: QNH 1013");
  assert.throws(() => w.monitor.end(), /in the G1000's log/);
});

test("the monitor: nothing goes to the avionics in the air without the pilot's LOAD or tap", () => {
  const w = watched({ onGround: false });
  w.monitor.check();
  w.monitor.occasion(true);
  w.avionics.loads = 1;
  w.avionics.inAir = 1;
  w.monitor.check();
  w.monitor.check();
  w.efb.sent.push("A B");
  w.efb.inAir = 1;
  assert.throws(
    () => w.monitor.check(),
    /a route went to the avionics in the air without the pilot's LOAD or tap/,
  );
});

test("the adapter fails at a field a script no longer has", () => {
  const model = {
    away: false,
    decidedFor: "r",
    liftPending: false,
    movePending: false,
    elsewhere: null,
  };
  assert.equal(scripts.efbCounts({ sender: model }, "r"), true);
  assert.equal(scripts.efbCounts({ sender: model }, "another"), null);
  // Renamed, it would read as not decided yet, for good.
  const renamed = Object.assign({ decidedOn: "r" }, model);
  delete renamed.decidedFor;
  assert.throws(
    () => scripts.efbCounts({ sender: renamed }, "r"),
    /^Error: the EFB app's model has no decidedFor any more, which the simulation reads: .* Bring internal\/plugin\/simtest\/adapter\.js in step$/,
  );
  assert.throws(() => scripts.efbCounts({}, "r"), /the EFB app has no sender/);
  assert.throws(
    () => scripts.efbPage({ sender: model }),
    /the EFB app's model has no status any more/,
  );

  const plugin = {
    kept: new Map([["r", "A-B"]]),
    liftPending: false,
    movePending: false,
    elsewhere: "r",
    blocks: { times: { takeoff: 30 } },
  };
  assert.equal(scripts.pluginCounts(plugin, "r"), false);
  assert.deepEqual(scripts.pluginTimes(plugin), { takeoff: 30 });
  assert.throws(
    () =>
      scripts.pluginCounts(Object.assign({}, plugin, { kept: undefined }), "r"),
    /the route plugin has no kept any more/,
  );
  assert.throws(
    () => scripts.pluginTimes({ blocks: {} }),
    /what the route plugin keeps of the block times has no times any more/,
  );
});

/**
 * Asks a SkyDemonConnect that answers a request for the route with
 * headers, as a script's fetch does, in a session of its own: { answer,
 * origins, timeline }, the answer fetch promises, the origin each request
 * came with, and what the session told.
 */
async function asking(headers) {
  const origins = [];
  class Answering extends Scripted {
    answer(who, method, target, origin) {
      origins.push(origin);
      return { status: 200, headers, body: "{}\n" };
    }
  }
  const world = new World({ server: (w) => new Answering(w.clock) });
  const answer = world.fetch("EFB", "http://127.0.0.1:49080/route?client=efb");
  // Its failure is the test's to look at, once the session ran to it.
  answer.catch(() => {});
  await world.run(1);
  return { answer, origins, timeline: world.timeline.all() };
}

test("a request fails unless its answer allows the origin of the sim's pages, as in the sim", async () => {
  const given = await asking({
    "Access-Control-Allow-Origin": "coui://html_ui",
  });
  const answer = await given.answer;
  assert.equal(answer.status, 200);
  assert.equal(await answer.text(), "{}\n");
  // The request tells its page's origin.
  assert.deepEqual(given.origins, ["coui://html_ui"]);
  const any = await asking({ "access-control-allow-origin": "*" });
  assert.equal((await any.answer).status, 200);

  // As a request SkyDemonConnect didn't answer at all.
  for (const [headers, allows] of [
    [{}, "no origin"],
    [
      { "Access-Control-Allow-Origin": "https://example.com" },
      '"https://example.com"',
    ],
    [{ "Access-Control-Allow-Origin": "coui://html_ui/" }, '"coui://html_ui/"'],
  ]) {
    const refused = await asking(headers);
    await assert.rejects(refused.answer, /^TypeError: Failed to fetch$/);
    assert.ok(
      refused.timeline.includes(
        "isn't given the answer to GET /route: it allows " +
          allows +
          ", not the sim's pages'",
      ),
      refused.timeline,
    );
  }
  // The scripted stand-in allows it as the real one does: not a web page.
  const standIn = new Scripted({ now: EPOCH_MS });
  const allowed = (origin) =>
    standIn.answer("EFB", "GET", "/route?client=efb", origin).headers[
      "Access-Control-Allow-Origin"
    ];
  assert.equal(allowed("coui://html_ui"), "coui://html_ui");
  assert.equal(allowed("https://example.com"), undefined);
});

test("a script reads only the headers an answer exposes, and the few any page may", async () => {
  const read = async (headers) =>
    (await (await asking(headers)).answer).headers;
  const some = await read({
    "Access-Control-Allow-Origin": "coui://html_ui",
    "Access-Control-Expose-Headers": "Skydemonconnect-G1000, Content-Length",
    "Skydemonconnect-G1000": "1",
    "Skydemonconnect-Proof": "0123",
    "Content-Length": "3",
    "Content-Type": "application/json",
  });
  assert.equal(some.get("skydemonconnect-g1000"), "1");
  assert.equal(some.get("Content-Length"), "3");
  assert.equal(some.get("Content-Type"), "application/json");
  assert.equal(some.get("Skydemonconnect-Proof"), null);
  assert.equal(some.get("Skydemonconnect-Plugin"), null);

  // The length is none of the few: an answer that doesn't expose it
  // keeps it from the script.
  const bare = await read({
    "Access-Control-Allow-Origin": "coui://html_ui",
    "Content-Length": "3",
    "Content-Type": "application/json",
  });
  assert.equal(bare.get("Content-Length"), null);
  assert.equal(bare.get("Content-Type"), "application/json");
  const all = await read({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": "*",
    "Skydemonconnect-Proof": "0123",
  });
  assert.equal(all.get("Skydemonconnect-Proof"), "0123");
});

test("the second tier tells where the stand-in no longer answers as the real SkyDemonConnect", () => {
  // The comparison alone, of a Remote that asks no Go side.
  const remote = Object.assign(Object.create(Remote.prototype), {
    standIn: new Scripted({ now: EPOCH_MS }),
    pluginFreshMs: 20000,
  });
  const origin = "coui://html_ui";
  const inStep = (target, change) => {
    // The real one's answer: the stand-in's own, but for change.
    const real = new Scripted({ now: EPOCH_MS }).answer(
      "EFB",
      "GET",
      target,
      origin,
    );
    change(real);
    remote.inStep("EFB", "GET", target, origin, real);
  };
  inStep("/route?client=efb", () => {});
  inStep("/fis?lat=50&lon=7", () => {});
  assert.throws(
    () =>
      inStep("/route?client=efb", (real) => {
        real.headers["Access-Control-Expose-Headers"] = "Content-Length";
      }),
    /^Error: the stand-in for SkyDemonConnect has the header Access-Control-Expose-Headers of an answer to \/route as "Skydemonconnect-Plugin, .*", the real one as "Content-Length": bring scripted\.js in step with internal\/routeserver$/,
  );
  assert.throws(
    () =>
      inStep("/fis?lat=50&lon=7", (real) => {
        real.body = '{"reason":"no FIS"}\n';
      }),
    /has an answer to \/fis as .*, the real one as "\{\\"reason\\":\\"no FIS\\"\}\\n": bring/,
  );
  // An answer the stand-in doesn't give, e.g. to a POST, isn't compared.
  remote.inStep("EFB", "POST", "/weather", origin, { status: 204 });
  remote.pluginFreshMs = 30000;
  assert.throws(
    () => inStep("/route?client=efb", () => {}),
    /has how long the route plugin counts as asking, in milliseconds, as 20000, the real one as 30000: bring/,
  );
});

test("a request the simulation doesn't carry whole fails the session", async () => {
  await assert.rejects(
    session({ avionics: null }, async (world) => {
      // The stand-in knows no such path besides, which fails the request.
      world
        .fetch("EFB", "http://127.0.0.1:49080/weather?set=1", {
          method: "POST",
          headers: { "Skydemonconnect-File": "1" },
          body: "{}",
        })
        .catch(() => {});
      await world.pilot.stand(1);
    }),
    /^Error: a script failed: EFB asked with POST \/weather\?set=1, with headers of its own and a body, which the simulation doesn't carry yet\n/,
  );
  // A GET with a header of its own: a browser engine asks SkyDemonConnect
  // first whether it may send one, which the real one answers with 404.
  await assert.rejects(
    session({ avionics: null }, async (world) => {
      world.fetch("EFB", "http://127.0.0.1:49080/route?client=efb", {
        headers: { "Skydemonconnect-File": "1" },
      });
      await world.pilot.stand(1);
    }),
    /^Error: a script failed: EFB asked with GET \/route\?client=efb, with headers of its own, which the simulation doesn't carry yet\n/,
  );
  // A tap's POST goes, once SkyDemonConnect lets the page send its header.
  const tap = async (headers) => {
    let asked = null;
    await session({ avionics: null }, async (world) => {
      asked = world.fetch("EFB", "http://127.0.0.1:49080/ask-plugin?do=setup", {
        method: "POST",
        headers,
      });
      asked.catch(() => {});
      await world.pilot.stand(1);
    });
    return asked;
  };
  assert.equal((await tap({ "Skydemonconnect-File": "1" })).status, 409);
  await assert.rejects(
    tap({ "Skydemonconnect-File": "1", "X-Other": "1" }),
    /^TypeError: Failed to fetch$/,
  );
  // As the scripts ask: what a GET says of the cache is no header.
  await session({ avionics: null }, async (world) => {
    const asked = world.fetch(
      "EFB",
      "http://127.0.0.1:49080/route?client=efb",
      {
        cache: "no-store",
        signal: undefined,
      },
    );
    await world.pilot.stand(1);
    assert.equal((await asked).status, 404);
  });
});

test("a session that fails tells its last minutes", async () => {
  await assert.rejects(
    session({ avionics: null }, async ({ pilot, efb }) => {
      await pilot.stand(5);
      efb.status.told("no such status");
    }),
    (e) => {
      assert.match(e.message, /^EFB status didn't tell "no such status"/);
      assert.match(e.message, /\n\nThe session's last minutes, at 7 s /);
      assert.match(
        e.message,
        /\n00:02 {4}pilot {14}stands for 5 s, the engine stopped\n/,
      );
      return true;
    },
  );
  // A failure that names when something was told that shouldn't have
  // been tells the minutes around that time, not those long after it.
  await assert.rejects(
    session({ avionics: null }, async ({ pilot, timeline }) => {
      const alarm = new Channel(timeline, "alarm", true);
      await pilot.stand(58);
      alarm.add("fire");
      await pilot.stand(600);
      await pilot.stand(1);
      alarm.never("fire");
    }),
    (e) => {
      assert.match(
        e.message,
        /^alarm told "fire" at 01:00, which it never should\n\nThe session's minutes around 01:00 \(minutes:seconds, who, what\):\n/,
      );
      assert.match(
        e.message,
        /\n01:00 {4}alarm {14}fire\n01:00 {4}pilot {14}stands for 600 s, the engine stopped(\n|$)/,
      );
      assert.doesNotMatch(e.message, /\n11:00 /);
      // The scenario's step that asked, as of any failure.
      assert.match(
        e.stack,
        /\n {4}at Channel\.never \(.*\n {4}at .*harness\.test\.js:/,
      );
      return true;
    },
  );
  // A step not waited for is told, rather than run into the next.
  await assert.rejects(
    session({ avionics: null }, async ({ pilot }) => {
      const first = pilot.stand(5);
      await assert.rejects(pilot.stand(5), /is its await missing/);
      await first;
      throw new Error("as it should");
    }),
    /^Error: as it should/,
  );
});

test("a session ends with the monitor's last look: an error its scenario expects must have come", async () => {
  await assert.rejects(
    session({ avionics: null }, async ({ pilot, efb }) => {
      efb.log.expectError("SkyDemonConnect isn't answering");
      await pilot.stand(5);
    }),
    /^Error: the scenario expects EFB to log an error it didn't log: "SkyDemonConnect isn't answering"\n\nThe session's last minutes, at 7 s /,
  );
});

test("a promise's failure left unhandled fails the session, with its last minutes", async () => {
  await assert.rejects(
    session({ avionics: null }, async ({ pilot, clock }) => {
      // As a script whose timer starts what fails, and nothing waits for.
      clock.timers("EFB").setTimeout(() => {
        Promise.reject(new Error("no such SimVar"));
      }, 500);
      await pilot.stand(5);
    }),
    (e) => {
      assert.match(
        e.message,
        /^a script failed: a script left a promise's failure unhandled: Error: no such SimVar\n/,
      );
      assert.match(e.message, /\n\nThe session's last minutes, at 3 s /);
      return true;
    },
  );
});

test("an error a script of the package logs fails a session whose scenario doesn't expect it", async () => {
  // The route plugin tells that SkyDemonConnect doesn't answer, as an
  // error: down.test.js has the scenario that expects it.
  await assert.rejects(
    session({ avionics: "G1000" }, async (world) => {
      const { pilot, skyDemon, skyDemonConnect } = world;
      skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
      await pilot.prepare();
      skyDemonConnect.quit();
      await pilot.stand(15);
    }),
    /^Error: a script failed: G1000 logged an error its scenario doesn't expect: "SkyDemonConnect isn't answering: start it, and tick Start with MSFS"\n/,
  );
});
