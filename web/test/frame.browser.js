/**
 * What is around the page, see index.html: its files, its policy and what
 * is there before its scripts, or without them.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";

/** The version make web put into the page. */
const versionOf = (page) =>
  page.locator('meta[name="version"]').getAttribute("content");

browserTest(
  "Go runs, of the page's version, and each file is loaded once",
  {},
  async ({ page, url }) => {
    const asked = [];
    page.on("request", (request) => asked.push(request.url()));
    await page.goto(url);
    await page.waitForFunction(() => "planner" in globalThis);
    const { version } = await page.evaluate(() =>
      JSON.parse(globalThis.planner.call("version", "{}").json),
    );
    assert.equal(version, await versionOf(page));
    // What index.html asks for early is what the scripts then take.
    await page.waitForLoadState("networkidle");
    assert.deepEqual(asked, [...new Set(asked)]);
    assert.equal(asked.filter((to) => to.endsWith("/planner.wasm")).length, 1);
  },
);

browserTest(
  "without JavaScript the page says so",
  { javaScriptEnabled: false },
  async ({ page, url }) => {
    await page.goto(url);
    assert.ok(await page.getByRole("heading", { level: 1 }).isVisible());
    assert.ok(await page.locator("noscript p").isVisible());
    assert.equal(await page.locator(".stuck").isVisible(), false);
  },
);

browserTest(
  "the policy lets the page ask SimBrief, Open-Meteo and metars.eu, and nobody else",
  {
    // Nothing leaves the PC: this stands in for them.
    answer: (request) =>
      /^https:\/\/(www\.simbrief\.com|api\.open-meteo\.com|metars\.eu)\//.test(
        request.url(),
      ) && {
        body: "{}",
        headers: { "Access-Control-Allow-Origin": "*" },
      },
    wrong: /Content[ -]Security[ -]Policy|due to access control|Trusted/,
  },
  async ({ page, url }) => {
    await page.goto(url);
    const refused = await page.evaluate(async () => {
      const directives = [];
      document.addEventListener("securitypolicyviolation", (event) =>
        directives.push(event.effectiveDirective),
      );
      const fails = (to) =>
        fetch(to).then(
          () => false,
          () => true,
        );
      const results = {
        simbrief: await fails("https://www.simbrief.com/api/"),
        openMeteo: await fails("https://api.open-meteo.com/v1/forecast"),
        metars: await fails("https://metars.eu/api/metars/EDXA"),
        other: await fails("https://example.com/"),
        data: await fails("data:text/plain,"),
      };
      const line = document.createElement("p");
      line.setAttribute("style", "color: red");
      document.body.append(line);
      const throws = (act) => {
        try {
          act();
          return false;
        } catch {
          return true;
        }
      };
      const script = document.createElement("script");
      const typed = {
        html: throws(() => (line.innerHTML = "<b>written</b>")),
        script: throws(() => (script.textContent = "globalThis.inline = 1")),
        address: throws(() => (script.src = "app.js")),
        policy: throws(() => globalThis.trustedTypes.createPolicy("other", {})),
      };
      document.body.append(script);
      await new Promise((resolve) => setTimeout(resolve, 50));
      return {
        ...results,
        inline: "inline" in globalThis,
        typed,
        knows: "trustedTypes" in globalThis,
        directives,
      };
    });
    // Trusted Types, where the browser knows them: then no script comes to
    // be from words, else the policy refuses the one that did.
    const { knows } = refused;
    assert.deepEqual(refused, {
      simbrief: false,
      openMeteo: false,
      metars: false,
      other: true,
      data: true,
      inline: false,
      typed: { html: knows, script: knows, address: knows, policy: true },
      knows,
      directives: [
        "connect-src",
        "connect-src",
        "style-src-attr",
        ...(knows
          ? [
              "require-trusted-types-for",
              "require-trusted-types-for",
              "require-trusted-types-for",
              "trusted-types",
            ]
          : ["script-src-elem"]),
      ],
    });
  },
);
