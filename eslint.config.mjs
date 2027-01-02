// ESLint's configuration for the plugin's JavaScript, its tests and its
// simulated flights, and for the planner's page, see make lint-js. ESLint,
// of tools/js, is installed outside the checkout, where this can't import
// its packages, so it imports nothing: the rules are those of
// eslint:recommended, by name, which tools/js/recommended.test.mjs holds
// against ESLint's, and a few more the code follows.
const rules = {
  // eslint:recommended
  "constructor-super": "error",
  "for-direction": "error",
  "getter-return": "error",
  "no-async-promise-executor": "error",
  "no-case-declarations": "error",
  "no-class-assign": "error",
  "no-compare-neg-zero": "error",
  "no-cond-assign": "error",
  "no-const-assign": "error",
  "no-constant-binary-expression": "error",
  "no-constant-condition": "error",
  "no-control-regex": "error",
  "no-debugger": "error",
  "no-delete-var": "error",
  "no-dupe-args": "error",
  "no-dupe-class-members": "error",
  "no-dupe-else-if": "error",
  "no-dupe-keys": "error",
  "no-duplicate-case": "error",
  "no-empty": "error",
  "no-empty-character-class": "error",
  "no-empty-pattern": "error",
  "no-empty-static-block": "error",
  "no-ex-assign": "error",
  "no-extra-boolean-cast": "error",
  "no-fallthrough": "error",
  "no-func-assign": "error",
  "no-global-assign": "error",
  "no-import-assign": "error",
  "no-invalid-regexp": "error",
  "no-irregular-whitespace": "error",
  "no-loss-of-precision": "error",
  "no-misleading-character-class": "error",
  "no-new-native-nonconstructor": "error",
  "no-nonoctal-decimal-escape": "error",
  "no-obj-calls": "error",
  "no-octal": "error",
  "no-prototype-builtins": "error",
  "no-redeclare": "error",
  "no-regex-spaces": "error",
  "no-self-assign": "error",
  "no-setter-return": "error",
  "no-shadow-restricted-names": "error",
  "no-sparse-arrays": "error",
  "no-this-before-super": "error",
  "no-unassigned-vars": "error",
  "no-undef": "error",
  "no-unexpected-multiline": "error",
  "no-unreachable": "error",
  "no-unsafe-finally": "error",
  "no-unsafe-negation": "error",
  "no-unsafe-optional-chaining": "error",
  "no-unused-labels": "error",
  "no-unused-private-class-members": "error",
  "no-unused-vars": "error",
  "no-useless-assignment": "error",
  "no-useless-backreference": "error",
  "no-useless-catch": "error",
  "no-useless-escape": "error",
  "no-with": "error",
  "require-yield": "error",
  "use-isnan": "error",
  "valid-typeof": "error",
  // Not preserve-caught-error, of eslint:recommended too: it wants an
  // Error's cause, which is ES2022, and the sim's engine is ES2017.
  // More
  eqeqeq: "error",
  "no-var": "error",
  "prefer-const": "error",
};

// The sim's browser engine, Coherent GT, has ES2017's built-ins only.
// ecmaVersion 2017 below rejects newer syntax, also RegExp flags, and
// no-undef newer globals such as globalThis, BigInt or WeakRef, but not
// newer functions of the globals ES2017 has: these rules do. Static ones
// are named with their object, Intl's newer constructors too; methods by
// name, when called, as the code has properties of such names, e.g. a
// point's at, of the iterators' helpers those arrays don't have alike.
// Newer global objects, e.g. Iterator, are no-undef's.
const newerStatics = {
  Array: ["fromAsync"],
  Error: ["isError"],
  Intl: [
    "DisplayNames",
    "DurationFormat",
    "ListFormat",
    "Locale",
    "PluralRules",
    "RelativeTimeFormat",
    "Segmenter",
    "supportedValuesOf",
  ],
  Map: ["groupBy"],
  Math: ["f16round", "sumPrecise"],
  Object: ["fromEntries", "groupBy", "hasOwn"],
  Promise: ["allSettled", "any", "try", "withResolvers"],
  RegExp: ["escape"],
  Symbol: ["asyncIterator"],
  Uint8Array: ["fromBase64", "fromHex"],
};
const newerMethods = [
  "at",
  "difference",
  "drop",
  "finally",
  "findLast",
  "findLastIndex",
  "flat",
  "flatMap",
  "intersection",
  "isDisjointFrom",
  "isSubsetOf",
  "isSupersetOf",
  "isWellFormed",
  "matchAll",
  "replaceAll",
  "setFromBase64",
  "setFromHex",
  "symmetricDifference",
  "take",
  "toArray",
  "toBase64",
  "toHex",
  "toReversed",
  "toSorted",
  "toSpliced",
  "toWellFormed",
  "trimEnd",
  "trimStart",
  "union",
  "with",
];
// Properties newer than ES2017 of any object, as read: a symbol's
// description.
const newerProperties = ["description"];
const es2017 = {
  "no-restricted-properties": [
    "error",
    ...Object.entries(newerStatics).flatMap(([object, properties]) =>
      properties.map((property) => ({
        object,
        property,
        message: "It is newer than ES2017, which the sim's browser engine has.",
      })),
    ),
  ],
  "no-restricted-syntax": [
    "error",
    {
      selector:
        "CallExpression > MemberExpression.callee[computed=false]" +
        `[property.name=/^(${newerMethods.join("|")})$/]`,
      message:
        "This method is newer than ES2017, which the sim's browser engine has.",
    },
    {
      selector:
        "MemberExpression[computed=false]" +
        `[property.name=/^(${newerProperties.join("|")})$/]`,
      message:
        "This property is newer than ES2017, which the sim's browser engine has.",
    },
  ],
};

/** The globals named, as read-only ones. */
const readonly = (...names) =>
  Object.fromEntries(names.map((name) => [name, "readonly"]));

/**
 * What the planner's page uses of a browser, and Go's part of it. No console:
 * what is logged there to find a mistake isn't to stay.
 */
const pageGlobals = readonly(
  "AbortController",
  "Blob",
  "CSS",
  "DOMException",
  "DecompressionStream",
  "Element",
  "File",
  "Go",
  "HTMLElement",
  "HTMLInputElement",
  "IntersectionObserver",
  "MutationObserver",
  "ResizeObserver",
  "Response",
  "SVGElement",
  "TextDecoder",
  "TextEncoder",
  "URL",
  "URLSearchParams",
  "WebAssembly",
  "addEventListener",
  "atob",
  "btoa",
  "cancelAnimationFrame",
  "clearTimeout",
  "crypto",
  "document",
  "fetch",
  "getComputedStyle",
  "history",
  "indexedDB",
  "innerHeight",
  "innerWidth",
  "localStorage",
  "location",
  "matchMedia",
  "navigator",
  "performance",
  "removeEventListener",
  "reportError",
  "requestAnimationFrame",
  "sessionStorage",
  "setTimeout",
  "window",
);

export default [
  {
    // The fragments the scripts are made of, see
    // internal/plugin/genscripts: no script on their own, they are
    // checked as the scripts.
    ignores: ["internal/plugin/src/**"],
  },
  {
    // The route plugin and the EFB app: plain scripts of the sim's
    // browser engine, which is ES2017, with its globals.
    files: ["internal/plugin/package/**/*.js"],
    languageOptions: {
      ecmaVersion: 2017,
      sourceType: "script",
      globals: readonly(
        "AbortController",
        "Coherent",
        "GameState",
        "RegisterViewListener",
        "SimVar",
        "Utils",
        "clearTimeout",
        "console",
        "document",
        "fetch",
        "setTimeout",
        "window",
      ),
    },
    rules: {
      ...rules,
      ...es2017,
      // Just above the longest, but the script's own function, an IIFE,
      // which the rule leaves out.
      "max-lines-per-function": [
        "error",
        { max: 180, skipBlankLines: true, skipComments: true },
      ],
      // As many as the branchiest has, a poll: lower it once that is split
      // into named steps, rather than raise it for another.
      complexity: ["error", 50],
    },
  },
  {
    // Their tests, and the simulated flights, which node runs.
    files: [
      "internal/plugin/jstest/**/*.js",
      "internal/plugin/simtest/**/*.js",
    ],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: readonly(
        "Buffer",
        "__dirname",
        "clearImmediate",
        "clearTimeout",
        "console",
        "process",
        "setImmediate",
        "setTimeout",
      ),
    },
    rules,
  },
  {
    // The screenshots' stand-ins for the EFB and their states, which
    // Chromium runs, see internal/plugin/screenshots.
    files: [
      "internal/plugin/screenshots/harness.js",
      "internal/plugin/screenshots/states.js",
    ],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "script",
      globals: readonly("Node", "document", "window"),
    },
    rules,
  },
  {
    // The page of the EFB app's window in the PC's browser, any today,
    // see internal/efbwindow.
    files: ["internal/efbwindow/page/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "script",
      globals: readonly(
        "AbortSignal",
        "CSSStyleSheet",
        "console",
        "crypto",
        "document",
        "fetch",
        "location",
        "setTimeout",
        "window",
      ),
    },
    rules,
  },
  {
    // What renders them, which node runs, and the functions it runs in
    // Chromium's pages, with their globals.
    files: ["internal/plugin/screenshots/render.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: readonly(
        "Blob",
        "Buffer",
        "CSSStyleSheet",
        "Node",
        "OffscreenCanvas",
        "URL",
        "__dirname",
        "__get",
        "atob",
        "btoa",
        "console",
        "createImageBitmap",
        "document",
        "process",
        "screenshotStates",
        "show",
        "shown",
        "window",
      ),
    },
    rules,
  },
  {
    // The planner's page, modules of any browser of the last years: of
    // ES2022, whose newer functions tsc refuses, see web/tsconfig.json.
    files: ["web/**/*.js"],
    ignores: ["web/test/**"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      // caches is of web/sw.js alone.
      globals: { ...pageGlobals, ...readonly("caches") },
    },
    rules: {
      ...rules,
      // Just above the longest.
      "max-lines-per-function": [
        "error",
        { max: 80, skipBlankLines: true, skipComments: true },
      ],
      // As many as the branchiest has, see complexity above.
      complexity: ["error", 35],
    },
  },
  {
    // The drawing stands on its own, see docs/development.md.
    files: ["web/draw.js", "web/draw/**/*.js"],
    rules: {
      ...rules,
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/page/*", "**/app.js"],
              message: "The drawing stands on its own, without the page.",
            },
          ],
        },
      ],
    },
  },
  {
    // Its tests, which node runs, and the functions they run in the page.
    files: ["web/test/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...pageGlobals,
        ...readonly(
          "Buffer",
          "DataTransfer",
          "DragEvent",
          "caches",
          "console",
          "process",
        ),
      },
    },
    rules,
  },
  {
    // The tests of the planner's Go part, which node runs, see make
    // test-wasm.
    files: ["cmd/web/jstest/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: readonly(
        "Buffer",
        "TextEncoder",
        "URL",
        "WebAssembly",
        "__dirname",
        "performance",
        "structuredClone",
      ),
    },
    rules,
  },
  {
    // This, and the test of its rules, which node runs.
    files: ["eslint.config.mjs", "tools/js/*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    rules,
  },
];
