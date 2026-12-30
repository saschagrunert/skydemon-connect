/**
 * Required before tests, it has load.js load the scripts as the exe has
 * them, without their comments, see genscripts' -strip, of which make test-js
 * writes them to build/scripts.
 */
"use strict";

const path = require("node:path");

process.env.JSTEST_PACKAGE = path.join(
  __dirname,
  "../../../build/scripts/package",
);
