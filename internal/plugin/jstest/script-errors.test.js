// What the scripts tell SkyDemonConnect's log of their own errors, see
// logError and reportStart: a script that can't start does as it did
// before, whatever becomes of telling it.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, plain, quietConsole, simVar } = require("./load.js");

const URL = "http://127.0.0.1:49080/script-error?script=";

// Each script without the framework it needs.
const SCRIPTS = [
  [
    "SkyDemonConnect/route-plugin.js",
    "route-plugin&error=no%20avionics%20framework%2C%20plugin%20not%20loaded",
    "no avionics framework, plugin not loaded",
  ],
  [
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    "efb&error=no%20EFB%2C%20app%20not%20loaded",
    "no EFB, app not loaded",
  ],
];

for (const [file, asked, said] of SCRIPTS) {
  test(
    file +
      ": not started, it tells why until SkyDemonConnect answers, for an hour at most",
    async () => {
      for (const answers of [1, 3, Infinity]) {
        const { console, logged } = quietConsole();
        const urls = [];
        const waits = [];
        load(
          file,
          {
            console,
            fetch: (url) => {
              urls.push(url);
              return urls.length >= answers
                ? Promise.resolve({})
                : Promise.reject(new TypeError("Failed to fetch"));
            },
            setTimeout: (fn, ms) => waits.push([fn, ms]),
          },
          [],
        );
        for (let i = 0; i < 100; i++) {
          await new Promise((resolve) => setImmediate(resolve));
          for (const [fn, ms] of waits.splice(0)) {
            assert.equal(ms, 60000);
            fn();
          }
        }
        assert.equal(urls.length, Math.min(answers, 60));
        assert.deepEqual([...new Set(urls)], [URL + asked]);
        assert.deepEqual(logged.error, ["[SkyDemonConnect] " + said]);
      }
    },
  );

  test(
    file + ": not started, it ends as before where it can't tell why either",
    () => {
      for (const fetch of [
        undefined,
        () => undefined,
        () => {
          throw new Error("no requests");
        },
      ]) {
        const { console, logged } = quietConsole();
        load(file, { console, fetch }, []);
        assert.deepEqual(logged.error, ["[SkyDemonConnect] " + said]);
      }
    },
  );
}

test("starting: a fault at the start is the sim's to catch as before, and told", () => {
  const urls = [];
  const { SkyDemonConnect } = load(
    SCRIPTS[1][0],
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      fetch: (url) => {
        urls.push(url);
        return Promise.resolve({});
      },
      msfssdk: { DisplayComponent: class {} },
      EFB_API: { use: () => {} },
    },
    ["SkyDemonConnect"],
  );
  assert.throws(() => new SkyDemonConnect(), /reading 'create'/);
  assert.equal(urls.length, 1);
  assert.match(decodeURIComponent(urls[0]), /error=.*\(reading 'create'\)$/);
});

test("a request while SkyDemonConnect doesn't answer is no error of the script's for its log", async () => {
  const { console, logged } = quietConsole();
  const failed = new TypeError("Failed to fetch");
  let fetches = () => Promise.reject(failed);
  const { fetchWithin, pilotText, takeNotes } = load(
    SCRIPTS[1][0],
    {
      console,
      SimVar: simVar({}),
      fetch: () => fetches(),
      msfssdk: { DisplayComponent: class {}, Subject: { create: () => ({}) } },
      EFB_API: { use: () => {} },
    },
    ["fetchWithin", "pilotText", "takeNotes"],
  );
  const says = (asked) =>
    asked.then(
      () => assert.fail("answered"),
      (e) => pilotText(e, "no answer", "late"),
    );
  assert.equal(await says(fetchWithin("http://x/")), "no answer");
  // Nor one that ends as its answer is read.
  fetches = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: new Map(),
      text: () => Promise.reject(failed),
    });
  const resp = await fetchWithin("http://x/");
  assert.equal(await says(resp.text()), "no answer");
  assert.equal(await says(resp.upTo(10)), "no answer");
  assert.equal(logged.error.length, 3);
  assert.deepEqual(plain(takeNotes()), []);
});

test("logError: each error once, on one line, cut short, a few of them, apart from the set-up's notes", () => {
  const { console, logged } = quietConsole();
  const scope = load(
    SCRIPTS[1][0],
    {
      console,
      SimVar: simVar({}),
      msfssdk: { DisplayComponent: class {}, Subject: { create: () => ({}) } },
      EFB_API: { use: () => {} },
    },
    ["logError", "pilotText", "pilotError", "takeNotes", "keepNotes"],
  );
  const { logError, pilotText, pilotError, takeNotes, keepNotes } = scope;
  keepNotes(["ALT 700 stepped"], false);
  assert.equal(
    pilotText(new Error("a\n  b"), "MSFS error", "late"),
    "MSFS error",
  );
  logError("poll", new Error("c"));
  logError("poll", new Error("c"));
  // Said to the pilot as they are, or no fault of the script's.
  pilotText(pilotError("refused"), "MSFS error", "late");
  pilotText(Object.assign(new Error("d"), { timedOut: true }), "e", "late");
  assert.equal(logged.error.length, 4);
  const notes = takeNotes();
  assert.deepEqual(plain(notes), [
    "error: a b",
    "error: poll: c",
    "ALT 700 stepped",
  ]);
  assert.deepEqual(plain(takeNotes()), []);

  // Not answered, they go with the next request, before those since.
  logError("", new Error("x".repeat(300)));
  keepNotes(["y".repeat(1000)], false);
  keepNotes(notes, true);
  assert.deepEqual(plain(takeNotes()), [
    "error: a b",
    "error: poll: c",
    "error: " + "x".repeat(200),
    "y".repeat(1000),
  ]);

  let told = 0;
  for (let i = 0; i < 100; i++) {
    logError("", new Error("error " + i));
    told += takeNotes().length;
  }
  assert.equal(told, 17);
});
