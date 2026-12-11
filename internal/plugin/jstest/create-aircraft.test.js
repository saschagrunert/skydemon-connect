// Unit tests of the EFB app's Create SkyDemon aircraft: see load.js.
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
 * The app's scope, with the SimVars given, fetch net's, installed with
 * token, if given: see load.
 */
function app(values, net, token) {
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar(values || {}),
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
    [
      "simAircraft",
      "tankName",
      "loadingPointName",
      "loadingPointNames",
      "createdHtml",
      "loadPlan",
      "Sender",
      "SkyDemonConnectView",
    ],
    token,
  );
}

// A made-up aircraft of the legacy fuel system, as the sim gives it, and
// what the app sends of it, which a Go test checks the route server takes
// as it is: see aircraft_internal_test.go.
const SIM_AIRCRAFT = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "testdata", "sim-aircraft.json"),
    "utf8",
  ),
);
const TRAINER = SIM_AIRCRAFT.simvars;

// What SkyDemonConnect makes of loading points' names, and an aircraft
// made, as a Go test writes them: see aircraft_internal_test.go.
const GOLDEN = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "testdata", "aircraft.golden.json"),
    "utf8",
  ),
);

test("simAircraft: the sim's aircraft as SkyDemonConnect takes it, in the sim's units", () => {
  const { simAircraft } = app(Object.assign({}, TRAINER));
  // The mains first, then the tips, as Load fills them; the fuel flow of
  // the two engines only; a station without a name, or of one before,
  // named as SkyDemonConnect names its loading point.
  assert.deepEqual(plain(simAircraft()), SIM_AIRCRAFT.sent);
});

test("loadingPointNames: the loading points' names as SkyDemonConnect makes them", () => {
  const { loadingPointNames, loadingPointName } = app();
  assert.ok(GOLDEN.names.length > 0);
  for (const c of GOLDEN.names) {
    const want = { tanks: c.wantTanks || [], stations: c.wantStations || [] };
    assert.deepEqual(
      plain(loadingPointNames(c.tanks || [], c.stations || [])),
      want,
    );
    // Made again, the same.
    assert.deepEqual(plain(loadingPointNames(want.tanks, want.stations)), want);
  }
  // A lone surrogate, which SkyDemonConnect gets as U+FFFD, is a space.
  assert.equal(loadingPointName("a\ud800b \udc00"), "a b");
  assert.equal(loadingPointName("Seat \ud83d\udee9"), "Seat \ud83d\udee9");
});

test("simAircraft: the modular fuel system's tanks by number, and every count and number bounded", () => {
  const values = {
    "NEW FUEL SYSTEM": 1,
    "FUELSYSTEM TANK CAPACITY:1": 40,
    "FUELSYSTEM TANK CAPACITY:3": 2,
    "UNUSABLE FUEL TOTAL QUANTITY": 50,
    "PAYLOAD STATION COUNT": 60,
    "NUMBER OF ENGINES": 20,
    "ESTIMATED FUEL FLOW:16": 10,
    "ESTIMATED FUEL FLOW:17": 99,
    "ENGINE TYPE": 9,
    TITLE: 5,
    "ATC MODEL": "M".repeat(300),
    "EMPTY WEIGHT": NaN,
    "MAX GROSS WEIGHT": Infinity,
  };
  const { simAircraft } = app(values);
  const a = simAircraft();
  assert.deepEqual(plain(a.tanks), [
    { name: "Tank 1", gal: 40 },
    { name: "Tank 3", gal: 2 },
  ]);
  // No more unusable fuel than the tanks hold.
  assert.equal(a.unusableGal, 42);
  assert.equal(a.stations.length, 50);
  assert.equal(a.stations[49].name, "Station 50");
  // Of 16 engines at most.
  assert.equal(a.fuelFlowPph, 10);
  assert.equal(a.engines, undefined);
  // An engine type of no meaning is unsupported; a string that isn't one
  // is none; a number that isn't finite is none.
  assert.equal(a.engineType, 4);
  assert.equal(a.title, "");
  // Long strings sent cut.
  assert.equal(a.atcModel, "M".repeat(200));
  assert.equal(a.emptyLbs, 0);
  assert.equal(a.maxGrossLbs, 0);
  // As JSON, which SkyDemonConnect reads, every number is one.
  assert.doesNotMatch(JSON.stringify(a), /null/);

  for (const [type, want] of [
    [1, 1],
    [5, 5],
    [6, 6],
    [7, 4],
    [-1, 4],
    [1.5, 4],
  ]) {
    values["ENGINE TYPE"] = type;
    assert.equal(simAircraft().engineType, want, String(type));
  }
});

test("tankName: the legacy tanks by their place, the modular ones by number", () => {
  const { tankName } = app();
  assert.equal(tankName("FUEL TANK CENTER2 QUANTITY"), "Center2 tank");
  assert.equal(tankName("FUEL TANK RIGHT AUX QUANTITY"), "Right aux tank");
  assert.equal(tankName("FUELSYSTEM TANK QUANTITY:12"), "Tank 12");
});

/** A response of SkyDemonConnect's: status and its body, as text. */
function response(status, text) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: () => Promise.resolve(text || ""),
  };
}

// What SkyDemonConnect answers for an aircraft made.
const RESULT = Object.assign({}, GOLDEN.result, { simBrief: "" });

/** A Sender of the trainer, asking net. */
function sender(net, token) {
  const scope = app(
    Object.assign({ "E:ZULU TIME": 3600 }, TRAINER),
    net,
    token,
  );
  return { s: new scope.Sender({}, null), scope };
}

test("Create SkyDemon aircraft: sends the sim's aircraft and shows what was made", async () => {
  const net = {};
  const { s, scope } = sender(net);
  const asked = [];
  let answer;
  net.fetch = (url, init) => {
    asked.push([url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N"), init]);
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  const creating = s.createAircraft();
  assert.equal(
    s.createStatus.get(),
    "Creating the SkyDemon aircraft on the PC…",
  );
  // A second tap while it asks asks nothing more.
  assert.equal(s.createAircraft(), creating);
  answer(response(200, JSON.stringify(RESULT)));
  await creating;

  assert.equal(asked.length, 1);
  const [url, init] = asked[0];
  assert.equal(url, "http://127.0.0.1:49080/aircraft?nonce=N");
  assert.equal(init.method, "POST");
  assert.deepEqual(plain(init.headers), { "Skydemonconnect-File": "1" });
  assert.deepEqual(JSON.parse(init.body), plain(scope.simAircraft()));
  assert.match(s.createStatus.get(), /^Created on the PC at \d\d:\d\dZ$/);
  assert.deepEqual(plain(s.created.get()), RESULT);

  // Right after, a tap asks nothing, and says so; a few seconds later it
  // asks again.
  const made = s.createStatus.get();
  await s.createAircraft();
  assert.equal(asked.length, 1);
  assert.equal(s.createStatus.get(), made + ": see the file there");
  s.creator.madeAt -= 5000;
  const again = s.createAircraft();
  // What was made goes as it asks anew.
  assert.equal(s.created.get(), null);
  answer(response(200, JSON.stringify(RESULT)));
  await again;
  assert.equal(asked.length, 2);
});

test("Create SkyDemon aircraft: says plainly why not, and may be tapped again at once", async () => {
  const net = {};
  const { s } = sender(net);
  let answer = response(422, "the sim gives no registration (ATC ID)\n");
  let asked = 0;
  net.fetch = () => {
    asked++;
    return Promise.resolve(answer);
  };
  await s.createAircraft();
  assert.equal(
    s.createStatus.get(),
    "Not created (the sim gives no registration (ATC ID))",
  );
  assert.equal(s.created.get(), null);

  for (const [resp, want] of [
    [response(429, "being created\n"), "Being created on the PC"],
    [
      response(429, "just created\n"),
      "Created a moment ago: see the file on the PC",
    ],
    [
      response(429, "asked a moment ago: try again in a few seconds\n"),
      "Not created (asked a moment ago: try again in a few seconds)",
    ],
    [response(500, ""), "Not created (SkyDemonConnect refused it)"],
    [
      response(200, "not JSON"),
      "Not created (SkyDemonConnect's answer can't be read)",
    ],
  ]) {
    answer = resp;
    await s.createAircraft();
    assert.equal(s.createStatus.get(), want);
  }
  assert.equal(asked, 6);

  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  await s.createAircraft();
  assert.equal(
    s.createStatus.get(),
    "Not created (SkyDemonConnect didn't answer)",
  );
});

test("Create SkyDemon aircraft: a failure reading the aircraft asks nothing and says so", async () => {
  let asked = 0;
  const net = {
    fetch: () => {
      asked++;
      return Promise.resolve(response(200, "{}"));
    },
  };
  const values = Object.assign({ "E:ZULU TIME": 3600 }, TRAINER);
  Object.defineProperty(values, "ENGINE TYPE", {
    enumerable: true,
    get() {
      throw new Error("SimVar");
    },
  });
  const s = new (app(values, net).Sender)({}, null);
  await s.createAircraft();
  assert.equal(asked, 0);
  assert.equal(
    s.createStatus.get(),
    "Not created (the aircraft can't be read)",
  );
});

test("Create SkyDemon aircraft: waits a minute for the answer", async () => {
  const net = {};
  const scope = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar(Object.assign({}, TRAINER)),
      fetch: () => new Promise(() => {}),
      // The request's timer fires at once, and says for how long it was.
      setTimeout: (f, ms) => {
        net.ms = ms;
        f();
        return 0;
      },
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: { use: () => {} },
    },
    ["AircraftCreator"],
  );
  const c = new scope.AircraftCreator();
  await c.create();
  assert.equal(net.ms, 60000);
  assert.equal(c.status.get(), "Not created (no answer in 60 s)");
});

test("Create SkyDemon aircraft: installed, it takes only the answer of the copy that installed it", async () => {
  const net = {};
  const { s } = sender(net, TOKEN);
  const made = response(200, JSON.stringify(RESULT));
  net.fetch = () => Promise.resolve(made);
  await s.createAircraft();
  assert.equal(
    s.createStatus.get(),
    "Not created (another program or an older SkyDemonConnect answers)",
  );
  assert.equal(s.created.get(), null);

  net.fetch = provenBy(TOKEN, made);
  await s.createAircraft();
  assert.match(s.createStatus.get(), /^Created on the PC/);
  assert.equal(s.created.get().file, RESULT.file);
});

test("createdHtml: where the file is, how it gets into SkyDemon, and what came from where", () => {
  const { createdHtml } = app();
  assert.equal(createdHtml(null), "");

  const html = createdHtml(RESULT);
  for (const want of [
    "<div>Saved as Test Trainer 172 (D-EXXX).aircraft in Documents\\SkyDemonConnect\\Aircraft.</div>",
    "close SkyDemon on the PC, copy the file into SkyDemon&#39;s Aircraft folder, Documents\\SkyDemon\\Aircraft, and open SkyDemon",
    "<div>From the sim: registration D-EXXX; ICAO type C172.</div>",
    "<div>From SimBrief: PBN B2C2D2O2S1.</div>",
    "<div>Defaults: taxi fuel 2 gal, landing fuel 1 gal.</div>",
    '<div class="sdc-warn">Fill in from the handbook before you plan with it: every lever arm.</div>',
  ]) {
    assert.ok(html.includes(want), want + " in " + html);
  }

  // It reads every key SkyDemonConnect sends, and SimBrief's why where
  // SimBrief gave nothing.
  const read = new Set();
  const noted = (r) =>
    new Proxy(r, {
      get: (o, k) => {
        read.add(k);
        return o[k];
      },
    });
  createdHtml(noted(RESULT));
  assert.ok(
    createdHtml(noted(GOLDEN.result)).includes(
      "Nothing from SimBrief: " + GOLDEN.result.simBrief + ".",
    ),
  );
  assert.deepEqual(
    Object.keys(GOLDEN.result).filter((k) => !read.has(k)),
    [],
  );

  // Without SimBrief's, why; without SkyDemon's folder, its name;
  // without lists, none; and every text escaped.
  const other = createdHtml({
    file: "<b>.aircraft",
    folder: "f",
    skydemonFolder: "",
    fromSim: [],
    fromSimBrief: null,
    defaults: null,
    handbook: [],
    simBrief: "no SimBrief user set up",
  });
  assert.ok(other.includes("Saved as &lt;b&gt;.aircraft in f."), other);
  assert.ok(
    other.includes("copy the file into SkyDemon&#39;s Aircraft folder, and"),
    other,
  );
  assert.ok(
    other.includes(
      '<div class="sdc-dim">Nothing from SimBrief: no SimBrief user set up.</div>',
    ),
    other,
  );
  assert.doesNotMatch(other, /From the sim|Defaults|handbook|<b>/);
});

test("view: Create SkyDemon aircraft in the tools, after a hint, showing what was made", () => {
  const scope = app(Object.assign({ "E:ZULU TIME": 3600 }, TRAINER));
  const sender = new scope.Sender({}, null);
  let tapped = 0;
  sender.createAircraft = () => tapped++;
  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  view.onAfterRender(tree);

  const button = view.refs.create.instance;
  assert.equal(button.children[0], "Create SkyDemon aircraft");
  assert.equal(button.props.class, "sdc-button");
  // Below the tools' line, the page's last part, in a row of buttons,
  // after a short hint.
  assert.equal(
    view.refs.colA.instance.children.at(-1),
    view.refs.toolsCard.instance,
  );
  const tools = view.refs.toolsMore.instance.children;
  const row = tools.findIndex((c) => c.children.includes(button));
  assert.equal(tools[row].props.class, "sdc-buttons");
  assert.deepEqual(tools[row - 1].children, [
    "Makes a SkyDemon aircraft of this one, on the PC",
  ]);
  assert.equal(tools[row - 1].props.class, "sdc-hint");

  button.listeners.click();
  assert.equal(tapped, 1);

  // What it said and made, only once it did, so that no room is left.
  const said = view.refs.createLine.instance;
  assert.equal(said.style.display, "none");
  sender.createStatus.set("Created on the PC at <01:00Z>");
  assert.equal(said.innerHTML, "Created on the PC at &lt;01:00Z&gt;");
  assert.equal(said.style.display, "");
  const made = view.refs.created.instance;
  assert.equal(made.innerHTML, "");
  assert.equal(made.style.display, "none");
  sender.created.set(RESULT);
  assert.match(made.innerHTML, /^<div class="sdc-check"><div>Saved as /);
  assert.equal(made.style.display, "");
  sender.created.set(null);
  assert.equal(made.innerHTML, "");
});

test("loadPlan: a load of no kind onto the free station of its very name, as a SkyDemon aircraft made of the sim's has them", () => {
  const { loadPlan } = app({
    "PAYLOAD STATION COUNT": 3,
    "PAYLOAD STATION NAME:1": "Pilot",
    "PAYLOAD STATION NAME:2": "AVIONICS_BAY",
    "PAYLOAD STATION NAME:3": "Station 3",
  });
  const plan = plain(
    loadPlan({
      fuelUnit: "L",
      loads: [
        { name: "Pilot", fuel: false, amount: 80 },
        { name: "Avionics bay", fuel: false, amount: 5 },
        { name: "Station 3", fuel: false, amount: 2 },
        { name: "Station 3", fuel: false, amount: 1 },
        { name: "Dog", fuel: false, amount: 4 },
      ],
    }),
  );
  assert.deepEqual(
    plan.stations.map((s) => [s.index, s.kg, s.from]),
    [
      [1, 80, ["Pilot"]],
      [2, 5, ["Avionics bay"]],
      [3, 2, ["Station 3"]],
    ],
  );
  // The same name again finds its station taken.
  assert.deepEqual(plan.unplaced, ["Station 3", "Dog"]);
});

/** loadPlan's stations of loads on the sim's stations, by name. */
function placed(stations, loads) {
  const values = { "PAYLOAD STATION COUNT": stations.length };
  stations.forEach((name, i) => {
    values["PAYLOAD STATION NAME:" + (i + 1)] = name;
  });
  const { loadPlan } = app(values);
  const plan = plain(
    loadPlan({
      fuelUnit: "L",
      loads: loads.map(([name, amount]) => ({ name, fuel: false, amount })),
    }),
  );
  return {
    stations: plan.stations.map((s) => [s.name, s.kg, s.from]),
    unplaced: plan.unplaced,
  };
}

test("loadPlan: an aircraft made of the sim's loads back onto the stations it was made of", () => {
  // Rows and kinds alone would split a row over both, e.g. "Row 3" as the
  // rear row of "Row 2".
  assert.deepEqual(
    placed(
      ["Row 2", "Row 3"],
      [
        ["Row 2", 160],
        ["Row 3", 0],
      ],
    ).stations,
    [
      ["Row 2", 160, ["Row 2"]],
      ["Row 3", 0, ["Row 3"]],
    ],
  );
  assert.deepEqual(
    placed(
      ["Pilot", "Middle seats", "Rear seats"],
      [
        ["Pilot", 80],
        ["Middle seats", 150],
        ["Rear seats", 0],
      ],
    ).stations,
    [
      ["Pilot", 80, ["Pilot"]],
      ["Middle seats", 150, ["Middle seats"]],
      ["Rear seats", 0, ["Rear seats"]],
    ],
  );
  // Named as SkyDemonConnect names their loading points: one without a
  // name by its number, one of a name before with " 2", after the tanks'.
  assert.deepEqual(
    placed(
      ["Baggage area", "", "Baggage area"],
      [
        ["Baggage area", 5],
        ["Station 2", 6],
        ["Baggage area 2", 7],
      ],
    ),
    {
      stations: [
        ["Baggage area", 5, ["Baggage area"]],
        ["", 6, ["Station 2"]],
        ["Baggage area", 7, ["Baggage area 2"]],
      ],
      unplaced: [],
    },
  );
});

test("loadPlan: an aircraft made of the sim's loads back into the tanks it was made of", () => {
  const GAL = 3.785411784;
  /** loadPlan's tanks, to a tenth, of gallons in the made one's tanks. */
  const loaded = (values, gallons) => {
    const { simAircraft, loadPlan } = app(Object.assign({}, values));
    const made = simAircraft();
    const plan = plain(
      loadPlan({
        fuelUnit: "L",
        loads: made.tanks
          .map((t, i) => ({
            name: t.name,
            fuel: true,
            amount: gallons[i] * GAL,
          }))
          .concat(
            made.stations.map((s) => ({
              name: s.name,
              fuel: false,
              amount: 70,
            })),
          ),
      }),
    );
    assert.deepEqual(plan.fuel.unmatched, []);
    assert.equal(plan.stations.length, made.stations.length);
    return plan.fuel.tanks.map((t) => Math.round(t.gallons * 10) / 10);
  };
  // Each tank its own, not the mains' fuel spread over both.
  assert.deepEqual(loaded(TRAINER, [20, 10, 5]), [20, 10, 5]);
  // "Center tank" is the center only, not its kind's, Center2 too.
  assert.deepEqual(
    loaded(
      {
        "FUEL TANK LEFT MAIN CAPACITY": 20,
        "FUEL TANK RIGHT MAIN CAPACITY": 20,
        "FUEL TANK CENTER CAPACITY": 10,
        "FUEL TANK CENTER2 CAPACITY": 10,
      },
      [5, 5, 8, 2],
    ),
    [5, 5, 8, 2],
  );
});

test("loadPlan: SkyDemon's own aircraft load as before, by kind and row", () => {
  const da40 = [
    ["Pilot", 80],
    ["Front Passenger", 70],
    ["Row 1 Left", 60],
    ["Row 1 Right", 0],
    ["Baggage", 10],
  ];
  // On stations of the same names, each onto its own, by kind, as the
  // page shows the stations' names in sentence case.
  assert.deepEqual(
    placed(
      da40.map((l) => l[0]),
      da40,
    ).stations,
    da40.map(([name, kg]) => [
      name.charAt(0) + name.slice(1).toLowerCase(),
      kg,
      [name],
    ]),
  );
  // On a C172's, the row behind the pilot onto the rear seats.
  assert.deepEqual(
    placed(["Pilot", "Front Passenger", "Rear Passengers", "Baggage"], da40),
    {
      stations: [
        ["Pilot", 80, ["Pilot"]],
        ["Front passenger", 70, ["Front Passenger"]],
        ["Rear passengers", 60, ["Row 1 Left", "Row 1 Right"]],
        ["Baggage", 10, ["Baggage"]],
      ],
      unplaced: [],
    },
  );
  // A Bonanza's on a six-seater's, not all of its names there.
  assert.deepEqual(
    placed(
      [
        "Pilot",
        "Copilot",
        "Passenger 3",
        "Passenger 4",
        "Passenger 5",
        "Passenger 6",
        "Baggage",
      ],
      [
        ["Pilot", 80],
        ["Front Passenger", 70],
        ["Passenger 3", 60],
        ["Passenger 4", 50],
        ["Passenger 5", 0],
        ["Passenger 6", 0],
        ["Baggage Rear Cabin", 10],
        ["Baggage Aft Compartment", 5],
      ],
    ).stations,
    [
      ["Pilot", 80, ["Pilot"]],
      ["Copilot", 70, ["Front Passenger"]],
      ["Passenger 3", 60, ["Passenger 3"]],
      ["Passenger 4", 50, ["Passenger 4"]],
      ["Passenger 5", 0, ["Passenger 5"]],
      ["Passenger 6", 0, ["Passenger 6"]],
      ["Baggage", 15, ["Baggage Rear Cabin", "Baggage Aft Compartment"]],
    ],
  );
  // A C182's three holds onto the one.
  assert.deepEqual(
    placed(
      ["Pilot", "Front passenger", "Rear passengers", "Baggage"],
      [
        ["Baggage 1", 10],
        ["Baggage 2", 5],
        ["Baggage 3", 2],
      ],
    ).stations,
    [["Baggage", 17, ["Baggage 1", "Baggage 2", "Baggage 3"]]],
  );
});

test("loadPlan: by name first only where every load is a station's, else by kind and row", () => {
  // SkyDemon's DA40 on stations whose first row is the front one: its
  // "Row 1 Left" is the row behind, as its pilot is apart.
  assert.deepEqual(
    placed(
      ["Row 1 Left", "Row 1 Right", "Row 2 Left", "Row 2 Right"],
      [
        ["Row 1 Left", 60],
        ["Row 1 Right", 0],
        ["Pilot", 80],
        ["Front Passenger", 70],
      ],
    ).stations,
    [
      ["Row 1 left", 80, ["Pilot"]],
      ["Row 1 right", 70, ["Front Passenger"]],
      ["Row 2 left", 60, ["Row 1 Left"]],
      ["Row 2 right", 0, ["Row 1 Right"]],
    ],
  );
  // Also where some loads are named as stations are.
  assert.deepEqual(
    placed(
      ["Row 1 left", "Row 1 right", "Row 2 left", "Row 2 right"],
      [
        ["Row 1 left", 60],
        ["Row 1 right", 0],
        ["Pilot", 80],
        ["Front passenger", 70],
      ],
    ).stations,
    [
      ["Row 1 left", 80, ["Pilot"]],
      ["Row 1 right", 70, ["Front passenger"]],
      ["Row 2 left", 60, ["Row 1 left"]],
      ["Row 2 right", 0, ["Row 1 right"]],
    ],
  );
  // A name again finds its station taken, and goes as by kind.
  assert.deepEqual(
    placed(
      ["Row 2", "Row 3"],
      [
        ["Row 2", 160],
        ["Row 3", 0],
        ["Row 3", 5],
      ],
    ).stations,
    [
      ["Row 2", 165, ["Row 2", "Row 3"]],
      ["Row 3", 0, ["Row 3"]],
    ],
  );
});

test("loadPlan: loads named as only some stations go by kind and row", () => {
  // Two stations of one name, the second "Rear seats 2" as a point: a
  // load of the row is split over both, as before.
  assert.deepEqual(
    placed(
      ["Pilot", "Copilot", "Rear seats", "Rear seats"],
      [
        ["Pilot", 80],
        ["Copilot", 70],
        ["Rear seats", 150],
      ],
    ).stations.map((s) => s[1]),
    [80, 70, 75, 75],
  );
  // A row's load with a station of the row's very name besides its seats.
  assert.deepEqual(
    placed(
      ["Pilot", "Copilot", "Row 2 left", "Row 2 right", "Row 2"],
      [
        ["Pilot", 80],
        ["Copilot", 70],
        ["Row 2", 150],
      ],
    ).stations.map((s) => s[1]),
    [80, 70, 75, 75, 0],
  );
});

test("loadPlan: a station named as a tank before it is found by its loading point's name", () => {
  const { loadPlan } = app({
    "FUEL TANK LEFT MAIN CAPACITY": 20,
    "PAYLOAD STATION COUNT": 2,
    "PAYLOAD STATION NAME:1": "Left main tank",
    "PAYLOAD STATION NAME:2": "Row 3",
  });
  const plan = plain(
    loadPlan({
      fuelUnit: "L",
      loads: [
        { name: "Left main tank 2", fuel: false, amount: 3 },
        { name: "Row 3", fuel: false, amount: 4 },
      ],
    }),
  );
  assert.deepEqual(
    plan.stations.map((s) => [s.index, s.kg, s.from]),
    [
      [1, 3, ["Left main tank 2"]],
      [2, 4, ["Row 3"]],
    ],
  );
});
