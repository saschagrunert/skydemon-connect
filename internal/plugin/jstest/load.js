/**
 * Loads the package's scripts in node for their unit tests.
 *
 * The scripts are plain browser scripts for the sim, each a function that
 * runs at once and keeps its functions to itself. load runs one in a
 * context of its own, with stand-ins for the sim's globals, and hands out
 * the functions and classes of its scope that a test names: the script
 * runs as it does in the sim, with one line added at its end. That line
 * is the same for every load: node merges the coverage of every load of
 * a script, in one test file's process or across them, by the script's
 * ranges, and with a line of its own each the ranges would differ and
 * the last load's counts win, also for lines it never ran.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const HTML_UI = path.join(__dirname, "..", "package", "html_ui");
const END = "})();";
// The line added before END: a getter of the script's names by direct
// eval, which sees the scope it is in.
const GETTER = "globalThis.__get = (__name) => eval(__name);\n";

/** Messages logged, by console method: { log: [], error: [] }. */
function quietConsole() {
  const logged = { log: [], error: [] };
  return {
    logged,
    console: {
      log: (...a) => logged.log.push(a.join(" ")),
      error: (...a) => logged.error.push(a.join(" ")),
    },
  };
}

/**
 * Runs file, a path below html_ui, with globals, and returns the names of
 * its scope asked for. Timers never fire unless globals bring their own.
 */
function load(file, globals, names) {
  const src = fs.readFileSync(path.join(HTML_UI, file), "utf8");
  const end = src.lastIndexOf(END);
  if (end < 0) {
    throw new Error(file + ": no " + END + " at its end");
  }
  const code = src.slice(0, end) + GETTER + src.slice(end);
  const context = vm.createContext(
    Object.assign(
      {
        setTimeout: () => 0,
        clearTimeout: () => {},
        Promise,
        Date,
      },
      globals,
    ),
  );
  context.window = context;
  vm.runInContext(code, context, { filename: path.join(HTML_UI, file) });
  const get = context.__get;
  return get && Object.fromEntries(names.map((name) => [name, get(name)]));
}

/** A SimVar of the values given by name, 0 for any other. */
function simVar(values) {
  return {
    GetSimVarValue: (name) => (name in values ? values[name] : 0),
    SetSimVarValue: (name, unit, v) => {
      values[name] = v;
    },
  };
}

/** v as plain values of this realm, for assert's deep comparisons. */
function plain(v) {
  return JSON.parse(JSON.stringify(v));
}

module.exports = { load, simVar, plain, quietConsole };
