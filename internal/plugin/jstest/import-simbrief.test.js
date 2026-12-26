// Unit tests of the EFB app's Import latest SimBrief plan: see load.js.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const {
  load,
  simVar,
  plain,
  sdcItem,
  quietConsole,
  TOKEN,
  provenBy,
  response,
} = require("./load.js");
const { LiveSubject: Subject, FSComponent } = require("./efb-helpers.js");

/**
 * The app's scope, fetch net's, installed with token, if given, with
 * globals besides: see load.
 */
function app(net, token, globals) {
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    Object.assign(
      {
        console: quietConsole().console,
        SimVar: simVar({ "E:ZULU TIME": 3600 }),
        fetch: (...a) => net.fetch(...a),
        msfssdk: {
          DisplayComponent: class {
            constructor(props) {
              this.props = props;
            }
            onAfterRender() {}
          },
          Subject,
          FSComponent,
          FacilityLoader: class {},
          FacilityRepository: { getRepository: () => ({}) },
        },
        EFB_API: { use: () => {} },
      },
      globals,
    ),
    [
      "Sender",
      "SkyDemonConnectView",
      "SimBriefImporter",
      "sentence",
      "kindOf",
      "rowOf",
      "routeOf",
    ],
    token,
  );
}

// What the route server answers for a plan saved, as a Go test writes
// it: see import_internal_test.go.
const DONE = fs.readFileSync(
  path.join(__dirname, "testdata", "import.golden.json"),
  "utf8",
);
// What the page says of it: without the SID and the STAR, which it has with
// the route.
const DONE_TEXT = JSON.parse(DONE).text.replace(
  "SID LAVAA5 via AAAAA to BBBBB (runway 10R), STAR HELNS5 via SEA to CCCCC.\n",
  "",
);

/** A Sender asking net, whose polls asked for at once count in polled. */
function sender(net, token) {
  const s = new (app(net, token).Sender)({}, null);
  const polled = { n: 0 };
  s.pollNow = () => polled.n++;
  return { s, polled };
}

test("Import latest SimBrief plan: says it imports, then what SkyDemonConnect saved, and asks for the route at once", async () => {
  const net = {};
  const { s, polled } = sender(net);
  const asked = [];
  let answer;
  net.fetch = (url, init) => {
    asked.push([url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N"), init]);
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  const importing = s.importSimBrief();
  assert.equal(
    s.importStatus.get(),
    "Importing your latest SimBrief plan on the PC…",
  );
  // A second tap while it asks asks nothing more.
  assert.equal(s.importSimBrief(), importing);
  answer(response(200, DONE));
  await importing;

  assert.equal(asked.length, 1);
  const [url, init] = asked[0];
  assert.equal(url, "http://127.0.0.1:49080/simbrief-import?nonce=N");
  assert.equal(init.method, "POST");
  assert.deepEqual(plain(init.headers), { "Skydemonconnect-File": "1" });
  assert.equal(init.body, undefined);
  // The tray's text, as SkyDemonConnect says it, but for the SID and the
  // STAR.
  assert.match(JSON.parse(DONE).text, /\n\nSID .*\n/);
  assert.doesNotMatch(DONE_TEXT, /SID/);
  assert.equal(s.importStatus.get(), DONE_TEXT);
  // A warning first, on a line of its own.
  assert.equal(s.importMark.get(), "warn");
  assert.match(
    DONE_TEXT,
    /^Check it is the plan you want: .*\.\n\nSaved SimBrief's plan .* as SimBrief\.flightplan /,
  );
  assert.equal(polled.n, 1);

  // Done, a tap asks again.
  const again = s.importSimBrief();
  answer(response(200, DONE));
  await again;
  assert.equal(asked.length, 2);
  assert.equal(polled.n, 2);
});

test("Import latest SimBrief plan: says SkyDemonConnect's why as a sentence, e.g. no SimBrief user or the routes off, and asks for no route", async () => {
  const net = {};
  const { s, polled } = sender(net);
  let answer;
  let asked = 0;
  net.fetch = () => {
    asked++;
    return Promise.resolve(answer);
  };
  for (const [resp, want] of [
    [
      response(
        500,
        "No SimBrief user set up: choose Settings → SimBrief user… in the" +
          " tray menu.\n",
      ),
      "No SimBrief user set up: choose Settings → SimBrief user… in the" +
        " tray menu.",
    ],
    [
      response(
        503,
        "SkyDemon routes are off: tick them in Settings and restart\n",
      ),
      "SkyDemon routes are off: tick them in Settings and restart.",
    ],
    [
      response(429, "your latest SimBrief plan is being imported\n"),
      "Your latest SimBrief plan is being imported.",
    ],
    [
      response(429, "asked a moment ago: try again in a few seconds\n"),
      "Asked a moment ago: try again in a few seconds.",
    ],
    [
      response(
        429,
        "no more than 6 imports an hour from the EFB app: tap again after" +
          " 14:32Z, or click Import latest SimBrief plan in the tray menu" +
          " on the PC now\n",
      ),
      "No more than 6 imports an hour from the EFB app: tap again after" +
        " 14:32Z, or click Import latest SimBrief plan in the tray menu" +
        " on the PC now.",
    ],
    [
      response(500, "Couldn't reach SimBrief: check the internet connection."),
      "Couldn't reach SimBrief: check the internet connection.",
    ],
    [response(500, ""), "Not imported (SkyDemonConnect refused it)"],
    [
      response(200, "not JSON"),
      "Not imported (SkyDemonConnect's answer can't be read)",
    ],
    [
      response(200, '{"file":"x"}'),
      "Not imported (SkyDemonConnect's answer can't be read)",
    ],
    [
      response(200, '{"text":""}'),
      "Not imported (SkyDemonConnect's answer can't be read)",
    ],
    [
      response(200, "null"),
      "Not imported (SkyDemonConnect's answer can't be read)",
    ],
  ]) {
    answer = resp;
    await s.importSimBrief();
    assert.equal(s.importStatus.get(), want);
    assert.equal(s.importMark.get(), "warn", want);
  }
  assert.equal(asked, 11);
  assert.equal(polled.n, 0);

  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  await s.importSimBrief();
  assert.equal(
    s.importStatus.get(),
    "Not imported (SkyDemonConnect didn't answer)",
  );
  assert.equal(polled.n, 0);
});

test("sentence: a capital first, one full stop last", () => {
  const { sentence } = app({});
  assert.equal(sentence("being imported"), "Being imported.");
  assert.equal(sentence(" Done.\n"), "Done.");
  assert.equal(sentence("x"), "X.");
});

test("Import latest SimBrief plan: waits a minute and a half for the answer", async () => {
  const net = {};
  const scope = app({ fetch: () => new Promise(() => {}) }, undefined, {
    fetch: () => new Promise(() => {}),
    // The request's timer fires at once, and says for how long it was.
    setTimeout: (f, ms) => {
      net.ms = ms;
      f();
      return 0;
    },
  });
  let imported = 0;
  const i = new scope.SimBriefImporter(() => imported++);
  await i.import();
  assert.equal(net.ms, 90000);
  assert.equal(i.status.get(), "Not imported (no answer in 90 s)");
  assert.equal(imported, 0);
});

test("Import latest SimBrief plan: installed, it takes only the answer of the copy that installed it", async () => {
  const net = {};
  const { s, polled } = sender(net, TOKEN);
  const done = response(200, DONE);
  net.fetch = () => Promise.resolve(done);
  await s.importSimBrief();
  assert.equal(
    s.importStatus.get(),
    "Not imported (another program or an older SkyDemonConnect answers)",
  );
  assert.equal(polled.n, 0);

  net.fetch = provenBy(TOKEN, done);
  await s.importSimBrief();
  assert.equal(s.importStatus.get(), DONE_TEXT);
  assert.equal(polled.n, 1);
});

test("pollNow: polls at once between polls, right after the one running during one, never before polling started", async () => {
  const timers = [];
  const cleared = [];
  const scope = app({}, undefined, {
    setTimeout: (f, ms) => {
      timers.push({ f, ms });
      return timers.length;
    },
    clearTimeout: (id) => cleared.push(id),
  });
  const s = new scope.Sender({}, null);
  let asked = 0;
  let answer = null;
  s.pollOnce = () => {
    asked++;
    return new Promise((resolve) => {
      answer = resolve;
    });
  };

  // Not polling yet: nothing.
  s.pollNow();
  assert.equal(asked, 0);

  const first = s.poll();
  assert.equal(asked, 1);
  // During a poll: none more meanwhile, the next at once after it.
  s.pollNow();
  assert.equal(asked, 1);
  answer(3000);
  await first;
  assert.deepEqual(
    timers.map((t) => t.ms),
    [0],
  );

  // Between polls: the timer goes, and it polls now.
  const second = timers[0].f();
  answer(3000);
  await second;
  assert.equal(asked, 2);
  assert.equal(timers[1].ms, 3000);
  s.pollNow();
  assert.deepEqual(cleared, [2]);
  assert.equal(asked, 3);
  answer(3000);
});

test("view: Import latest SimBrief plan in a card of its own on the Plan page, saying what happened, else a hint", () => {
  const scope = app({});
  const sender = new scope.Sender({}, null);
  let tapped = 0;
  sender.importSimBrief = () => tapped++;
  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  view.onAfterRender(tree);

  const button = view.refs.import.instance;
  assert.equal(button.children[0], "Import latest SimBrief plan");
  assert.equal(button.props.class, "sdc-button");
  // Below its heading; shown with no route too.
  const card = view.refs.importCard.instance;
  assert.equal(card.props.class, "sdc-card");
  assert.deepEqual(card.children[0].children, ["Another plan"]);
  assert.equal(card.children[1].props.class, "sdc-buttons");
  assert.deepEqual(card.children[1].children, [button]);
  assert.equal(card.style.display, "");
  // Below it, a hint, until it says what happened, escaped.
  const line = view.refs.importLine.instance;
  assert.equal(card.children[2], line);
  assert.equal(
    line.innerHTML,
    '<span class="sdc-hint">Uses the SimBrief user set in the tray&#39;s' +
      " Settings</span>",
  );
  sender.importStatus.set("Saved <EDDK-EDLN>");
  assert.equal(line.innerHTML, sdcItem("", "Saved &lt;EDDK-EDLN&gt;"));

  button.listeners.click();
  assert.equal(tapped, 1);
});

// What the route server answers for an import that asks, as
// routeserver.Imported has it, see TestServerTypes.
const QUESTION =
  "SimBrief's plan EDDK-EDLN is already imported as SimBrief.flightplan," +
  " and you changed it in SkyDemon since (e.g. fuel or payload). Replace it" +
  " with SimBrief's plan?";
const ASKED = JSON.stringify({ text: QUESTION, ask: "Q2Z7" });

/**
 * A Sender asking net, as sender's, with the timers it sets in timers,
 * and the view of its page.
 */
function asker(net, values = {}, clock = Date) {
  const timers = [];
  const scope = app(net, undefined, {
    Date: clock,
    SimVar: simVar(Object.assign(values, { "E:ZULU TIME": 3600 })),
    setTimeout: (f, ms) => {
      timers.push({ f, ms });
      return timers.length;
    },
    clearTimeout: (id) => {
      timers[id - 1].cleared = true;
    },
  });
  const s = new scope.Sender({}, null);
  const polled = { n: 0 };
  s.pollNow = () => polled.n++;
  const view = new scope.SkyDemonConnectView({ sender: s });
  view.onAfterRender(view.render());
  return { s, polled, timers, view };
}

test("Import latest SimBrief plan: asks whether to replace the pilot's changes, with two buttons, and Replace with SimBrief's plan answers so, asking for the route at once", async () => {
  const net = {};
  const { s, polled, view } = asker(net);
  const asked = [];
  let answer = response(200, ASKED);
  net.fetch = (url, init) => {
    asked.push([url.replace(/[?&]nonce=[0-9a-f]{32}$/, ""), init]);
    return Promise.resolve(answer);
  };
  const buttons = view.refs.askButtons.instance;
  const replace = view.refs.replace.instance;
  const keep = view.refs.keep.instance;
  assert.equal(buttons.style.display, "none");
  assert.deepEqual(replace.children, ["Replace with SimBrief's plan"]);
  assert.deepEqual(keep.children, ["Keep mine"]);
  assert.deepEqual(buttons.children, [replace, keep]);
  // Below the import's line.
  const card = view.refs.importCard.instance;
  assert.equal(card.children[3], buttons);

  await s.importSimBrief();
  assert.equal(s.importStatus.get(), QUESTION);
  assert.equal(s.importQuestion.get(), "Q2Z7");
  assert.equal(
    view.refs.importLine.instance.innerHTML,
    sdcItem("busy", escaped(QUESTION)),
  );
  assert.equal(buttons.style.display, "");
  // Nothing saved yet.
  assert.equal(polled.n, 0);

  answer = response(200, JSON.stringify({ text: "Saved SimBrief's plan" }));
  replace.listeners.click();
  assert.equal(
    s.importStatus.get(),
    "Replacing it with SimBrief's plan on the PC…",
  );
  assert.equal(s.importMark.get(), "busy");
  // A tap again meanwhile asks nothing more.
  keep.listeners.click();
  await s.importer.running;
  assert.equal(buttons.style.display, "none");

  assert.equal(asked.length, 2);
  const [url, init] = asked[1];
  assert.equal(
    url,
    "http://127.0.0.1:49080/simbrief-answer?ask=Q2Z7&replace=1",
  );
  assert.equal(init.method, "POST");
  assert.deepEqual(plain(init.headers), { "Skydemonconnect-File": "1" });
  assert.equal(s.importStatus.get(), "Saved SimBrief's plan");
  assert.equal(
    view.refs.importLine.instance.innerHTML,
    sdcItem("ok", "Saved SimBrief&#39;s plan"),
  );
  assert.equal(s.importQuestion.get(), "");
  assert.equal(polled.n, 1);

  // Answered, a tap asks nothing more.
  await s.answerSimBrief(true);
  assert.equal(asked.length, 2);
});

test("Import latest SimBrief plan: an answer refused as too soon, or while another import runs, keeps the question, which a tap answers again", async () => {
  const net = {};
  const { s, view } = asker(net);
  let answer = response(200, ASKED);
  net.fetch = () => Promise.resolve(answer);
  await s.importSimBrief();
  for (const why of [
    "asked a moment ago: try again in a few seconds",
    "your latest SimBrief plan is being imported",
  ]) {
    answer = response(429, why + "\n");
    await s.answerSimBrief(true);
    assert.equal(
      s.importStatus.get(),
      why.charAt(0).toUpperCase() + why.slice(1) + ".",
    );
    assert.equal(s.importQuestion.get(), "Q2Z7");
    assert.equal(view.refs.askButtons.instance.style.display, "");
  }
  answer = response(200, JSON.stringify({ text: "Saved" }));
  await s.answerSimBrief(true);
  assert.equal(s.importStatus.get(), "Saved");
  assert.equal(s.importQuestion.get(), "");
});

test("Import latest SimBrief plan: Keep mine answers so, asking for no route; SkyDemonConnect's why, e.g. a question no longer open, is said as a sentence", async () => {
  const net = {};
  const { s, polled, view } = asker(net);
  const asked = [];
  let answer = response(200, ASKED);
  net.fetch = (url) => {
    asked.push(url.replace(/[?&]nonce=[0-9a-f]{32}$/, ""));
    return Promise.resolve(answer);
  };
  await s.importSimBrief();
  answer = response(200, JSON.stringify({ text: "Yours is kept" }));
  view.refs.keep.instance.listeners.click();
  assert.equal(s.importStatus.get(), "Keeping yours…");
  await s.importer.running;
  assert.equal(
    asked[1],
    "http://127.0.0.1:49080/simbrief-answer?ask=Q2Z7&replace=0",
  );
  assert.equal(s.importStatus.get(), "Yours is kept");
  assert.equal(s.importMark.get(), "ok");
  assert.equal(polled.n, 0);

  answer = response(200, ASKED);
  await s.importSimBrief();
  answer = response(
    409,
    "the question is no longer open, so nothing is replaced: import again\n",
  );
  await s.answerSimBrief(true);
  assert.equal(
    s.importStatus.get(),
    "The question is no longer open, so nothing is replaced: import again.",
  );
  assert.equal(s.importQuestion.get(), "");
  assert.equal(polled.n, 0);

  // An answer that can't be read, or none.
  for (const body of ['{"text":"t","ask":3}', '{"text":"t","ask":""}']) {
    answer = response(200, body);
    await s.importSimBrief();
    assert.equal(
      s.importStatus.get(),
      "Not imported (SkyDemonConnect's answer can't be read)",
    );
    assert.equal(s.importQuestion.get(), "");
  }
  answer = response(200, ASKED);
  await s.importSimBrief();
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  await s.answerSimBrief(false);
  assert.equal(
    s.importStatus.get(),
    "Not answered (SkyDemonConnect didn't answer)",
  );
});

test("Import latest SimBrief plan: a question not answered within 110 s goes, the pilot's kept; one that went for a new tap asks nothing", async () => {
  const net = {};
  const { s, timers, view } = asker(net);
  let asked = 0;
  net.fetch = () => {
    asked++;
    return Promise.resolve(response(200, ASKED));
  };
  await s.importSimBrief();
  const timer = timers.find((t) => t.ms === 110000);
  assert.ok(timer);
  timer.f();
  assert.equal(s.importQuestion.get(), "");
  assert.equal(s.importStatus.get(), "Not answered in time: yours is kept.");
  assert.equal(s.importMark.get(), "");
  assert.equal(view.refs.askButtons.instance.style.display, "none");
  await s.answerSimBrief(true);
  assert.equal(asked, 1);

  // A tap's import ends it, its timer too.
  await s.importSimBrief();
  const second = timers.filter((t) => t.ms === 110000).at(-1);
  net.fetch = () => Promise.resolve(response(200, DONE));
  await s.importSimBrief();
  assert.ok(second.cleared);
  assert.equal(s.importQuestion.get(), "");
  assert.equal(s.importStatus.get(), DONE_TEXT);
});

test("Import latest SimBrief plan: a question whose 110 s run out while an answer asks says the answer's, and once refused, that it wasn't answered in time", async () => {
  const net = {};
  const { s, timers } = asker(net);
  const expire = () =>
    timers
      .filter((t) => t.ms === 110000)
      .at(-1)
      .f();
  let answer;
  net.fetch = () => Promise.resolve(response(200, ASKED));
  await s.importSimBrief();
  net.fetch = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  let answering = s.answerSimBrief(true);
  expire();
  assert.equal(
    s.importStatus.get(),
    "Replacing it with SimBrief's plan on the PC…",
  );
  assert.equal(s.importQuestion.get(), "Q2Z7");
  answer(response(200, JSON.stringify({ text: "Saved" })));
  await answering;
  assert.equal(s.importStatus.get(), "Saved");
  assert.equal(s.importQuestion.get(), "");

  // Refused for the moment: the question can't be answered again.
  net.fetch = () => Promise.resolve(response(200, ASKED));
  await s.importSimBrief();
  net.fetch = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  answering = s.answerSimBrief(true);
  expire();
  answer(response(429, "your latest SimBrief plan is being imported\n"));
  await answering;
  assert.equal(s.importStatus.get(), "Not answered in time: yours is kept.");
  assert.equal(s.importQuestion.get(), "");
});

test("view: a plan imported on a line for each thing: that it may not be the one wanted in amber, then what was saved in green, the rest dimmed", async () => {
  const net = {};
  const { s, view } = asker(net);
  const line = view.refs.importLine.instance;
  const dim = (html) => '<div class="sdc-dim">' + html + "</div>";
  const [check, saved, alternate] = DONE_TEXT.split("\n\n").map(escaped);
  net.fetch = () => Promise.resolve(response(200, DONE));
  await s.importSimBrief();
  const warned = sdcItem("warn", check) + sdcItem("ok", saved) + dim(alternate);
  assert.equal(line.innerHTML.replace(/\u00a0/g, " "), warned);
  // Also of one that replaced the pilot's changes.
  net.fetch = () => Promise.resolve(response(200, ASKED));
  await s.importSimBrief();
  net.fetch = () => Promise.resolve(response(200, DONE));
  await s.answerSimBrief(true);
  assert.equal(line.innerHTML.replace(/\u00a0/g, " "), warned);
  // Without the warning, what was saved first.
  net.fetch = () =>
    Promise.resolve(
      response(200, JSON.stringify({ text: "Saved\n\nFuel <a>\nCruise" })),
    );
  await s.importSimBrief();
  assert.equal(
    line.innerHTML,
    sdcItem("ok", "Saved") + dim("Fuel &lt;a&gt;") + dim("Cruise"),
  );
  // The SID alone below it: nothing is left there.
  net.fetch = () =>
    Promise.resolve(
      response(
        200,
        JSON.stringify({ text: "Saved\n\nSID A1B.", procedures: "SID A1B." }),
      ),
    );
  await s.importSimBrief();
  assert.equal(line.innerHTML, sdcItem("ok", "Saved"));
});

test("Open in SkyDemon: offered with a plan saved that SkyDemonConnect can open, on the ground only, opens it, and says so below its button", async () => {
  const net = {};
  const values = { "SIM ON GROUND": 1 };
  let now = Date.now();
  const { s, view } = asker(net, values, { now: () => now });
  const part = view.refs.openPart.instance;
  const line = view.refs.openLine.instance;
  const shown = () => part.style.display === "";
  const asked = [];
  let answer = response(200, ASKED);
  net.fetch = (url) => {
    asked.push(url.replace(/[?&]nonce=[0-9a-f]{32}$/, ""));
    return Promise.resolve(answer);
  };
  assert.deepEqual(view.refs.open.instance.children, ["Open in SkyDemon"]);
  assert.ok(!shown());
  await s.openInSkyDemon();
  // Asked, no plan is saved yet, and none by Keep mine.
  await s.importSimBrief();
  assert.ok(!shown());
  answer = response(200, JSON.stringify({ text: "Yours is kept" }));
  await s.answerSimBrief(false);
  assert.ok(!shown());
  answer = response(200, ASKED);
  await s.importSimBrief();
  answer = response(200, DONE);
  await s.answerSimBrief(true);
  assert.ok(shown());
  assert.equal(line.innerHTML, "");

  const opened = "Handed to SkyDemon on the PC";
  answer = response(200, JSON.stringify({ text: opened }));
  asked.length = 0;
  view.refs.open.instance.listeners.click();
  assert.equal(
    line.innerHTML,
    sdcItem("busy", "Opening it in SkyDemon on the PC…"),
  );
  await s.importer.running;
  assert.deepEqual(asked, ["http://127.0.0.1:49080/simbrief-open"]);
  assert.equal(line.innerHTML, sdcItem("ok", opened));
  // What the import said, e.g. of the aircraft to pick there, stays.
  assert.equal(s.importStatus.get(), DONE_TEXT);

  // Again before SkyDemon shows: SkyDemonConnect would refuse it.
  now += 4900;
  await s.openInSkyDemon();
  assert.equal(asked.length, 1);
  assert.equal(line.innerHTML, sdcItem("ok", opened));
  now += 100;

  for (const [refused, want] of [
    [response(500, "Couldn't open it.\n"), "Couldn&#39;t open it."],
    [response(500, ""), "Not opened (SkyDemonConnect refused it)"],
  ]) {
    answer = refused;
    await s.openInSkyDemon();
    assert.equal(line.innerHTML, sdcItem("warn", want));
    assert.equal(s.importStatus.get(), DONE_TEXT);
    assert.ok(shown());
  }

  // In flight, a second later, and back on the ground.
  asked.length = 0;
  values["SIM ON GROUND"] = 0;
  s.refreshPage();
  assert.ok(!shown());
  await s.openInSkyDemon();
  assert.deepEqual(asked, []);
  values["SIM ON GROUND"] = 1;
  s.refreshPage();
  assert.ok(shown());

  // An import refused leaves the plan saved before, and so its button.
  answer = response(200, JSON.stringify({ text: opened }));
  await s.openInSkyDemon();
  answer = response(429, "asked a moment ago\n");
  await s.importSimBrief();
  assert.equal(s.importStatus.get(), "Asked a moment ago.");
  s.refreshPage();
  assert.ok(shown());
  assert.equal(line.innerHTML, sdcItem("ok", opened));

  // The next import, of which SkyDemonConnect doesn't say so.
  answer = response(200, JSON.stringify({ text: "Saved" }));
  await s.importSimBrief();
  assert.ok(!shown());
  assert.equal(line.innerHTML, "");
  answer = response(200, DONE);
  await s.importSimBrief();
  assert.ok(shown());
  // Another plan than the one just opened: at once.
  asked.length = 0;
  await s.openInSkyDemon();
  assert.equal(asked.length, 1);
});

/** text escaped as the view's HTML has it. */
function escaped(text) {
  return text.replace(/'/g, "&#39;");
}

test("kindOf and rowOf: as Plan in SimBrief, of seat-kinds.json", () => {
  const { kindOf, rowOf } = app({});
  // Which a Go test checks Plan in SimBrief's passengers against too.
  const cases = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "testdata", "seat-kinds.json"),
      "utf8",
    ),
  );
  assert.ok(cases.length > 0);
  for (const c of cases) {
    const what = c.name + (c.behind ? ", behind" : "");
    assert.equal(kindOf(c.name, c.behind) || "", c.kind, what);
    assert.equal(rowOf(c.name, c.behind) || "", c.row, what);
  }
});
