// ESLint's configuration for the plugin's JavaScript and its tests, see
// make lint-js. ESLint, of tools/js, is installed outside the checkout,
// where this can't import its packages, so it imports nothing: the rules
// are those of eslint:recommended, by name, and a few more the code
// follows.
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
  "no-undef": "error",
  "no-unexpected-multiline": "error",
  "no-unreachable": "error",
  "no-unsafe-finally": "error",
  "no-unsafe-negation": "error",
  "no-unsafe-optional-chaining": "error",
  "no-unused-labels": "error",
  "no-unused-private-class-members": "error",
  "no-unused-vars": "error",
  "no-useless-backreference": "error",
  "no-useless-catch": "error",
  "no-useless-escape": "error",
  "no-with": "error",
  "require-yield": "error",
  "use-isnan": "error",
  "valid-typeof": "error",
  // More
  eqeqeq: "error",
  "no-var": "error",
  "prefer-const": "error",
};

/** The globals named, as read-only ones. */
const readonly = (...names) =>
  Object.fromEntries(names.map((name) => [name, "readonly"]));

export default [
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
    rules,
  },
  {
    // Their tests, which node runs.
    files: ["internal/plugin/jstest/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: readonly(
        "__dirname",
        "clearImmediate",
        "clearTimeout",
        "console",
        "setImmediate",
        "setTimeout",
      ),
    },
    rules,
  },
  {
    files: ["eslint.config.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    rules,
  },
];
