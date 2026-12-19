/**
 * Flies the scenarios of served.js against the real SkyDemonConnect of
 * the Go test that runs this, see sim_test.go and remote.js:
 *
 *   node runner.js list         prints their names, as a JSON array
 *   node runner.js fly <name>   flies one, and tells the Go side how it went
 */
"use strict";

const fs = require("node:fs");
const { TOKEN } = require("../jstest/load.js");
const { session } = require("./world.js");
const { Remote } = require("./remote.js");
const scenarios = require("./served.js");

async function main(what, name) {
  if (what === "list") {
    fs.writeSync(1, JSON.stringify(Object.keys(scenarios)) + "\n");
    return;
  }
  if (what !== "fly" || !Object.hasOwn(scenarios, name)) {
    throw new Error("usage: node runner.js list | fly <scenario>");
  }
  let remote = null;
  let failure = "";
  try {
    // In the aircraft the scenario says, one with a G1000 unless it does.
    await session(
      Object.assign({}, scenarios[name].options, {
        token: TOKEN,
        server: (world) => {
          remote = new Remote(world.clock, TOKEN);
          return remote;
        },
      }),
      scenarios[name],
    );
  } catch (e) {
    // Not of the Go side's end: there is none to tell then.
    if (!remote) {
      throw e;
    }
    // With the stack, which names the scenario's step that ran.
    failure = e.stack || e.message;
  }
  remote.ask("done", { failure });
}

main(process.argv[2], process.argv[3]).catch((e) => {
  fs.writeSync(2, ((e && e.stack) || String(e)) + "\n");
  process.exitCode = 1;
});
