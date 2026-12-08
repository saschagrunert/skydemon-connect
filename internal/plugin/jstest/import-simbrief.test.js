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
  quietConsole,
  TOKEN,
  provenBy,
} = require("./load.js");

/** A Subject of the avionics framework that tells its subscribers. */
const Subject = {
  create: (v) => {
    const handlers = [];
    return {
      get: () => v,
      set: (x) => {
        v = x;
        for (const h of handlers) {
          h(v);
        }
      },
      sub: (h, now) => {
        handlers.push(h);
        if (now) {
          h(v);
        }
        return { destroy: () => {} };
      },
    };
  },
};

/** Elements as the avionics framework builds them, enough for the view. */
const FSComponent = {
  createRef: () => ({ instance: null }),
  buildComponent: (tag, props, ...children) => {
    const el = {
      tag,
      props: props || {},
      children,
      style: {},
      textContent: "",
      innerHTML: "",
      listeners: {},
      classList: { toggle: () => {} },
      addEventListener(type, h) {
        this.listeners[type] = h;
      },
      // Moved to its end, from where it was, as the DOM's.
      appendChild(child) {
        const from = child.parent.children;
        from.splice(from.indexOf(child), 1);
        this.children.push(child);
        child.parent = this;
        return child;
      },
    };
    for (const child of children) {
      if (child && typeof child === "object") {
        child.parent = el;
      }
    }
    if (props && props.ref) {
      props.ref.instance = el;
    }
    return el;
  },
};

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

/** A response of SkyDemonConnect's: status and its body, as text. */
function response(status, text) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: () => Promise.resolve(text || ""),
  };
}

// What the route server answers for a plan saved, as a Go test writes
// it: see import_internal_test.go.
const DONE = fs.readFileSync(
  path.join(__dirname, "testdata", "import.golden.json"),
  "utf8",
);
const DONE_TEXT = JSON.parse(DONE).text;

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
  // The tray's text, as SkyDemonConnect says it.
  assert.equal(s.importStatus.get(), DONE_TEXT);
  // A warning first, which the card shows as it shows the rest.
  assert.match(
    DONE_TEXT,
    /^Check it is the plan you want: .*\. Saved SimBrief's plan .* as SimBrief .*\.flightplan /,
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
        "SkyDemon routes are off: tick them in its tray's Settings\n",
      ),
      "SkyDemon routes are off: tick them in its tray's Settings.",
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
  }
  assert.equal(asked, 10);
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

test("a plan imported by itself: routeOf takes it of an answer, with a route or none, and the card says it once, not over a tap's import", async () => {
  const net = {};
  const { s } = sender(net);
  const { routeOf } = app(net);
  const auto = {
    id: 2,
    text: "New in SimBrief: Saved SimBrief's plan EDDK–EDLN",
  };
  const route = {
    points: [
      { lat: 50, lon: 7 },
      { lat: 51, lon: 7 },
    ],
    simbriefImported: auto,
  };
  assert.deepEqual(
    plain(
      routeOf(response(200, JSON.stringify(route)), JSON.stringify(route))
        .imported,
    ),
    auto,
  );
  const none = JSON.stringify({ reason: "", simbriefImported: auto });
  assert.deepEqual(plain(routeOf(response(404, none), none).imported), auto);
  // None, or one that isn't one.
  for (const v of [
    undefined,
    null,
    "x",
    { id: "2", text: "t" },
    { id: 1.5, text: "t" },
    { id: 3, text: "" },
  ]) {
    const body = JSON.stringify({ reason: "", simbriefImported: v });
    assert.equal(
      routeOf(response(404, body), body).imported,
      null,
      JSON.stringify(v),
    );
  }

  s.importer.takeIn(null);
  assert.equal(s.importStatus.get(), "");
  s.importer.takeIn(auto);
  assert.equal(s.importStatus.get(), auto.text);
  // Once: a tap's import says its own after it, which the same one doesn't
  // replace.
  s.importStatus.set("Saved by a tap");
  s.importer.takeIn(auto);
  assert.equal(s.importStatus.get(), "Saved by a tap");

  // While a tap's import asks, it says its own.
  let answer;
  net.fetch = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const importing = s.importSimBrief();
  s.importer.takeIn({ id: 3, text: "New in SimBrief: another" });
  assert.equal(
    s.importStatus.get(),
    "Importing your latest SimBrief plan on the PC…",
  );
  answer(response(200, DONE));
  await importing;
  assert.equal(s.importStatus.get(), DONE_TEXT);
  s.importer.takeIn({ id: 3, text: "New in SimBrief: another" });
  assert.equal(s.importStatus.get(), DONE_TEXT);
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

test("view: Import latest SimBrief plan first in the planning card, saying what happened, else a hint", () => {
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
  // The page's first part before the flight, below its heading, in a row
  // of buttons, as the EFB's window is narrow; shown with no route too.
  const card = view.refs.planCard.instance;
  assert.equal(view.refs.colA.instance.children[0], card);
  assert.equal(card.props.class, "sdc-card sdc-stack");
  assert.deepEqual(card.children[0].children, ["Plan"]);
  assert.equal(card.children[1].props.class, "sdc-buttons");
  assert.deepEqual(card.children[1].children, [button]);
  assert.equal(card.style.display, undefined);
  // Below it, a hint, until it says what happened, escaped.
  const line = view.refs.importLine.instance;
  assert.equal(card.children[2], line);
  assert.equal(
    line.innerHTML,
    '<span class="sdc-hint">Your SimBrief user is set in the tray&#39;s' +
      " Settings</span>",
  );
  sender.importStatus.set("Saved <EDDK-EDLN>");
  assert.equal(line.innerHTML, "Saved &lt;EDDK-EDLN&gt;");

  button.listeners.click();
  assert.equal(tapped, 1);
});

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
