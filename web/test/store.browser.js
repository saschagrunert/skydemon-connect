/**
 * The aircraft in the browser's store, IndexedDB, which node hasn't, and what
 * the page takes back of a tab. The rest of page/store.js is in store.test.js.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { PHONE, open } from "./pilot.js";

/** Calls a function of page/store.js in the page. */
const store = (page, name, ...args) =>
  page.evaluate(
    async ([name, args]) => {
      const app = document.querySelector('script[type="module"]').src;
      const module = await import(new URL("page/store.js", app).href);
      const bytesIn = ({ bytes, ...rest }) => ({
        ...rest,
        bytes: new Uint8Array(bytes),
      });
      const result = await module[name](
        ...args.map((arg) => (arg.bytes ? bytesIn(arg) : arg)),
      );
      return Array.isArray(result)
        ? result.map(({ name, bytes }) => ({ name, bytes: [...bytes] }))
        : result;
    },
    [name, args],
  );

browserTest(
  "aircraft are kept by their name, until they are forgotten",
  {},
  async ({ page, url }) => {
    await page.goto(url);
    assert.deepEqual(await store(page, "storedAircraft"), []);
    const one = { name: "b", bytes: [0, 128, 255] };
    const other = { name: "a", bytes: [] };
    assert.equal(await store(page, "storeAircraft", one), true);
    assert.equal(await store(page, "storeAircraft", other), true);
    await page.reload();
    assert.deepEqual(await store(page, "storedAircraft"), [other, one]);

    const newer = { name: "b", bytes: [1] };
    assert.equal(await store(page, "storeAircraft", newer), true);
    assert.equal(await store(page, "removeAircraft", "a"), true);
    assert.deepEqual(await store(page, "storedAircraft"), [newer]);

    assert.equal(await store(page, "forgetEverything"), true);
    assert.deepEqual(await store(page, "storedAircraft"), []);
  },
);

browserTest(
  "a browser without room for an aircraft says so",
  {},
  async ({ page, url }) => {
    await page.addInitScript(() => {
      // As where the disk is full: that shows only once all is written.
      const { prototype } = globalThis.IDBObjectStore;
      const { put } = prototype;
      prototype.put = function (...args) {
        const request = put.apply(this, args);
        request.addEventListener("success", () => this.transaction.abort());
        return request;
      };
    });
    await page.goto(url);
    const aircraft = { name: "a", bytes: [1] };
    assert.equal(await store(page, "storeAircraft", aircraft), false);
    assert.deepEqual(await store(page, "storedAircraft"), []);
  },
);

browserTest(
  "a browser that keeps nothing says so, and throws nothing",
  {},
  async ({ page, url }) => {
    await page.addInitScript(() => {
      // As Firefox had it in private windows.
      Object.getPrototypeOf(indexedDB).open = () => {
        throw new DOMException("no", "InvalidStateError");
      };
    });
    await page.goto(url);
    const aircraft = { name: "a", bytes: [1] };
    assert.equal(await store(page, "storeAircraft", aircraft), false);
    assert.deepEqual(await store(page, "storedAircraft"), []);
    // Nothing is there, which is all that is asked for.
    assert.equal(await store(page, "removeAircraft", "a"), true);
  },
);

browserTest(
  "what a tab kept otherwise of its flights doesn't stop the page",
  PHONE,
  async ({ page, url }) => {
    await page.addInitScript(() =>
      sessionStorage.setItem(
        "skydemonconnect.planner.state",
        JSON.stringify({ flight: "y", flights: { x: 5, y: null, z: {} } }),
      ),
    );
    await page.goto(url);
    await open(page, "EDKB-EDFE.flightplan");
    await page.locator(".facts").waitFor();
  },
);
