// Unit tests of the EFB app's switch of the cockpit set-up: see load.js.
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
  response,
} = require("./load.js");

/** A Subject of the avionics framework, enough for the app. */
const Subject = {
  create: (v) => ({
    get: () => v,
    set: (x) => {
      v = x;
    },
    sub: () => ({ destroy: () => {} }),
  }),
};

/**
 * A Sender of the app's scope, fetch net's, installed with token, if
 * given: see load.
 */
function sender(net, token) {
  const scope = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      fetch: (...a) => net.fetch(...a),
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: { use: () => {} },
    },
    ["Sender"],
    token,
  );
  return new scope.Sender({}, null);
}

// What the route server answers for the set-up turned off, as a Go test
// writes it: see setup_internal_test.go.
const OFF = fs.readFileSync(
  path.join(__dirname, "testdata", "setup.golden.json"),
  "utf8",
);

test("cockpit set-up's switch: on by default, a tap turns it off as SkyDemonConnect answers, for the set-up too", async () => {
  const net = {};
  const s = sender(net);
  assert.equal(s.setupSwitch.on.get(), true);
  assert.equal(s.setup.on, true);
  const asked = [];
  let answer;
  net.fetch = (url, init) => {
    asked.push([url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N"), init]);
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  const turning = s.toggleSetup();
  // A second tap while it asks asks nothing more, and an answer of the
  // routes meanwhile, which may be from before, changes nothing, nor
  // does one asked meanwhile once it is done.
  assert.equal(s.toggleSetup(), turning);
  const meanwhile = s.setupSwitch.version;
  s.setupSwitch.takeIn(true, meanwhile);
  answer(response(200, OFF));
  await turning;
  assert.equal(asked.length, 1);
  const [url, init] = asked[0];
  assert.equal(url, "http://127.0.0.1:49080/cockpit-setup?on=0&nonce=N");
  assert.equal(init.method, "POST");
  assert.deepEqual(plain(init.headers), { "Skydemonconnect-File": "1" });
  assert.equal(init.body, undefined);
  assert.equal(s.setupSwitch.on.get(), false);
  assert.equal(s.setup.on, false);
  assert.equal(s.setupSwitch.status.get(), "");
  s.setupSwitch.takeIn(true, meanwhile);
  assert.equal(s.setupSwitch.on.get(), false);

  // On again.
  const again = s.toggleSetup();
  answer(response(200, '{"cockpitSetup":true,"cockpitLoads":true}\n'));
  await again;
  assert.equal(
    asked[1][0],
    "http://127.0.0.1:49080/cockpit-setup?on=1&nonce=N",
  );
  assert.equal(s.setupSwitch.on.get(), true);
  assert.equal(s.setup.on, true);

  // The routes' answers tell it from then on, but those asked before the
  // tap was done.
  s.setupSwitch.takeIn(false, s.setupSwitch.version - 1);
  assert.equal(s.setupSwitch.on.get(), true);
  s.setupSwitch.takeIn(false, s.setupSwitch.version);
  assert.equal(s.setupSwitch.on.get(), false);
});

test("cockpit set-up's switch of the fuel and payload: a tap turns them off alone", async () => {
  const net = {};
  const s = sender(net);
  let asked = "";
  net.fetch = (url) => {
    asked = url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N");
    return Promise.resolve(
      response(200, '{"cockpitSetup":true,"cockpitLoads":false}\n'),
    );
  };
  await s.toggleLoads();
  assert.equal(asked, "http://127.0.0.1:49080/cockpit-setup?loads=0&nonce=N");
  assert.equal(s.loadsSwitch.on.get(), false);
  assert.equal(s.setup.loadsOn, false);
  assert.equal(s.setupSwitch.on.get(), true);
  assert.equal(s.setup.on, true);
  // An older SkyDemonConnect's answer, without them.
  net.fetch = () => Promise.resolve(response(200, '{"cockpitSetup":true}\n'));
  await s.toggleLoads();
  assert.equal(s.loadsSwitch.on.get(), false);
  assert.equal(
    s.loadsSwitch.status.get(),
    "Not changed (SkyDemonConnect's answer can't be read)",
  );
});

test("switch of the next frequency on standby: a tap turns it off alone, as each answer has it, on by one of an older SkyDemonConnect", async () => {
  const net = {};
  const s = sender(net);
  let asked = "";
  net.fetch = (url) => {
    asked = url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N");
    return Promise.resolve(
      response(
        200,
        '{"cockpitSetup":true,"cockpitLoads":true,"cockpitNext":false}\n',
      ),
    );
  };
  await s.toggleNext();
  assert.equal(asked, "http://127.0.0.1:49080/cockpit-setup?next=0&nonce=N");
  assert.equal(s.nextSwitch.on.get(), false);
  assert.equal(s.setup.next.on, false);
  assert.equal(s.setup.on, true);
  assert.equal(s.setup.loadsOn, true);
  // An older one takes no such switch.
  net.fetch = () => Promise.resolve(response(400, "on must be 1 or 0\n"));
  await s.toggleNext();
  assert.equal(s.nextSwitch.on.get(), false);
  assert.match(s.nextSwitch.status.get(), /^Not changed \(/);
});

test("switch of the heading bug and course: a tap turns it off alone, as each answer has it", async () => {
  const net = {};
  const s = sender(net);
  let asked = "";
  net.fetch = (url) => {
    asked = url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N");
    return Promise.resolve(
      response(
        200,
        '{"cockpitSetup":true,"cockpitLoads":true,"cockpitNext":true,"cockpitBug":false}\n',
      ),
    );
  };
  await s.toggleBug();
  assert.equal(asked, "http://127.0.0.1:49080/cockpit-setup?bug=0&nonce=N");
  assert.equal(s.bugSwitch.on.get(), false);
  assert.equal(s.setup.bug.on, false);
  assert.equal(s.setup.on, true);
  assert.equal(s.setup.next.on, true);
  // An older one takes no such switch.
  net.fetch = () => Promise.resolve(response(400, "on must be 1 or 0\n"));
  await s.toggleBug();
  assert.equal(s.bugSwitch.on.get(), false);
  assert.match(s.bugSwitch.status.get(), /^Not changed \(/);
});

test("cockpit set-up's switch: what failed is said, and it stays as it was", async () => {
  const net = {};
  const s = sender(net);
  // Also where an answer of the routes from before the tap came
  // meanwhile.
  let answer;
  net.fetch = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const turning = s.toggleSetup();
  s.setupSwitch.takeIn(false, s.setupSwitch.version);
  assert.equal(s.setupSwitch.on.get(), true);
  answer(response(500, "couldn't save it\n"));
  await turning;
  assert.equal(s.setupSwitch.on.get(), true);
  for (const [answer, want] of [
    [
      Promise.resolve(
        response(500, "couldn't save it in %LOCALAPPDATA%\\SkyDemonConnect\n"),
      ),
      "Not changed (couldn't save it in %LOCALAPPDATA%\\SkyDemonConnect)",
    ],
    [
      Promise.resolve(
        response(
          503,
          "SkyDemon routes are off: tick them in Settings and restart\n",
        ),
      ),
      "Not changed (SkyDemon routes are off: tick them in Settings and restart)",
    ],
    [
      Promise.resolve(response(404, "")),
      "Not changed (SkyDemonConnect refused it)",
    ],
    [
      Promise.resolve(response(200, "{}")),
      "Not changed (SkyDemonConnect's answer can't be read)",
    ],
    [
      Promise.resolve(response(200, "<html>")),
      "Not changed (SkyDemonConnect's answer can't be read)",
    ],
    [
      Promise.reject(new Error("connection refused")),
      "Not changed (SkyDemonConnect didn't answer)",
    ],
  ]) {
    net.fetch = () => answer;
    await s.toggleSetup();
    assert.equal(s.setupSwitch.status.get(), want);
    assert.equal(s.setupSwitch.on.get(), true);
    assert.equal(s.setup.on, true);
  }
  // What failed goes with the next tap.
  net.fetch = () => Promise.resolve(response(200, OFF));
  await s.toggleSetup();
  assert.equal(s.setupSwitch.status.get(), "");
});

test("cockpit set-up's switch: installed, it takes only the answer of the copy that installed it", async () => {
  const net = {};
  const s = sender(net, TOKEN);
  const off = response(200, OFF);
  net.fetch = () => Promise.resolve(off);
  await s.toggleSetup();
  assert.equal(
    s.setupSwitch.status.get(),
    "Not changed (another program or an older SkyDemonConnect answers)",
  );
  assert.equal(s.setupSwitch.on.get(), true);

  net.fetch = provenBy(TOKEN, off);
  await s.toggleSetup();
  assert.equal(s.setupSwitch.on.get(), false);
});

test("cockpit set-up's switch: a fault of the page's as it takes a change isn't said as not changed", async () => {
  const net = {};
  const quiet = quietConsole();
  const scope = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quiet.console,
      SimVar: simVar({}),
      fetch: (...a) => net.fetch(...a),
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: { use: () => {} },
    },
    ["Sender"],
  );
  const s = new scope.Sender({}, null);
  s.setupSwitch.changed = () => {
    throw new Error("a page's fault");
  };
  net.fetch = () => Promise.resolve(response(200, OFF));
  await s.toggleSetup();
  assert.equal(s.setupSwitch.status.get(), "");
  assert.equal(s.setupSwitch.on.get(), false);
  assert.ok(
    quiet.logged.error.includes(
      "[SkyDemonConnect] cockpit set-up off, not shown: a page's fault",
    ),
    quiet.logged.error.join("\n"),
  );
});

test("switch of the fuel at a stop: a tap turns it off alone, as each answer has it", async () => {
  const net = {};
  const s = sender(net);
  let asked = "";
  net.fetch = (url) => {
    asked = url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N");
    return Promise.resolve(
      response(
        200,
        '{"cockpitSetup":true,"cockpitLoads":true,"cockpitRefuel":false}\n',
      ),
    );
  };
  await s.toggleRefuel();
  assert.equal(asked, "http://127.0.0.1:49080/cockpit-setup?refuel=0&nonce=N");
  assert.equal(s.refuelSwitch.on.get(), false);
  assert.equal(s.setup.refuelOn, false);
  assert.equal(s.setup.loadsOn, true);
  assert.equal(s.setup.on, true);
  // An older one takes no such switch.
  net.fetch = () => Promise.resolve(response(400, "on must be 1 or 0\n"));
  await s.toggleRefuel();
  assert.equal(s.refuelSwitch.on.get(), false);
  assert.match(s.refuelSwitch.status.get(), /^Not changed \(/);
});
