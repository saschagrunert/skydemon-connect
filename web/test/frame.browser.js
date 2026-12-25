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
    assert.equal(await page.locator(".first-late").isVisible(), false);
  },
);

browserTest(
  "scripts that don't come are told of, but not at once",
  { wrong: /app\.js|ERR_FAILED|Blocked by/ },
  async ({ page, url }) => {
    await page.route("**/app.js", (route) => route.abort());
    await page.goto(url);
    const late = page.getByText("This takes longer than usual");
    assert.equal(await late.isVisible(), false);
    await page.evaluate(() =>
      document.getAnimations().forEach((animation) => animation.finish()),
    );
    assert.ok(await late.isVisible());
  },
);

browserTest(
  "the policy lets the page ask SimBrief and nobody else",
  {
    // Nothing leaves the PC: this stands in for SimBrief.
    answer: (request) =>
      request.url().startsWith("https://www.simbrief.com/") && {
        body: "{}",
        headers: { "Access-Control-Allow-Origin": "*" },
      },
    wrong: /Content[ -]Security[ -]Policy|due to access control/,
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
        other: await fails("https://example.com/"),
        data: await fails("data:text/plain,"),
      };
      const line = document.createElement("p");
      line.innerHTML = '<b style="color: red">styled</b>';
      document.body.append(line);
      const script = document.createElement("script");
      script.textContent = "globalThis.inline = true";
      document.body.append(script);
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { ...results, inline: "inline" in globalThis, directives };
    });
    assert.deepEqual(refused, {
      simbrief: false,
      other: true,
      data: true,
      inline: false,
      directives: [
        "connect-src",
        "connect-src",
        "style-src-attr",
        "script-src-elem",
      ],
    });
  },
);
