/**
 * The requests to SimBrief and to Open-Meteo, with a stand-in for the
 * browser's fetch: no test asks them. What the page shows is in
 * simbrief.browser.js and wind.browser.js.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { FetchFailure, answerOf } from "../page/fetch.js";

const URL_OF_PLAN = "https://simbrief.example/plan";

const { fetch: realFetch } = globalThis;
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

/** Whether the device has a connection. */
let online;

beforeEach(() => {
  online = true;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      get onLine() {
        return online;
      },
    },
  });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  Object.defineProperty(globalThis, "navigator", realNavigator);
});

/** A fetch that ends only when it is given up, as a browser's does. */
const neverAnswers = (_, { signal }) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  });

/** An answer, as fetch gives it. */
const answered = (status, text) => ({
  status,
  arrayBuffer: async () => new Uint8Array(Buffer.from(text)).buffer,
});

const failsAs = (code) => (error) => {
  assert.ok(error instanceof FetchFailure);
  assert.equal(error.code, code);
  return true;
};

test("asks plainly, so that the browser asks nothing before", async () => {
  const asked = [];
  globalThis.fetch = async (url, options) => {
    asked.push([url, options]);
    return answered(200, "{}");
  };
  const { status, bytes } = await answerOf(URL_OF_PLAN, new AbortController());
  assert.equal(status, 200);
  assert.equal(Buffer.from(bytes).toString(), "{}");
  assert.equal(asked.length, 1);
  const [url, { method, headers, credentials }] = asked[0];
  assert.equal(url, URL_OF_PLAN);
  assert.equal(method, undefined);
  assert.deepEqual(headers, { Accept: "application/json" });
  assert.equal(credentials, "omit");
});

test("follows an answer elsewhere, but for one that may be nowhere else", async () => {
  const how = [];
  globalThis.fetch = async (_, { redirect }) => {
    how.push(redirect);
    return answered(200, "{}");
  };
  await answerOf(URL_OF_PLAN, new AbortController());
  await answerOf(URL_OF_PLAN, new AbortController(), { redirect: "error" });
  assert.deepEqual(how, ["follow", "error"]);
});

test("gives an answer of any status: its text says why", async () => {
  globalThis.fetch = async () => answered(400, "no plan");
  const { status, bytes } = await answerOf(URL_OF_PLAN, new AbortController());
  assert.equal(status, 400);
  assert.equal(Buffer.from(bytes).toString(), "no plan");
});

test("asks nothing without a connection", async () => {
  online = false;
  globalThis.fetch = () => assert.fail("asked");
  await assert.rejects(
    answerOf(URL_OF_PLAN, new AbortController()),
    failsAs("offline"),
  );
});

test("tells a connection that went from a server that can't be reached", async () => {
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(
    answerOf(URL_OF_PLAN, new AbortController()),
    failsAs("unreachable"),
  );
  globalThis.fetch = async () => {
    online = false;
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(
    answerOf(URL_OF_PLAN, new AbortController()),
    failsAs("offline"),
  );
});

test("gives up after a while", async () => {
  globalThis.fetch = neverAnswers;
  await assert.rejects(
    answerOf(URL_OF_PLAN, new AbortController(), { patience: 1 }),
    failsAs("late"),
  );
});

test("gives up on an answer that never ends", async () => {
  globalThis.fetch = async (url, options) => ({
    status: 200,
    arrayBuffer: () => neverAnswers(url, options),
  });
  await assert.rejects(
    answerOf(URL_OF_PLAN, new AbortController(), { patience: 1 }),
    failsAs("late"),
  );
});

test("stops when the pilot does, for that reason", async () => {
  globalThis.fetch = neverAnswers;
  const stop = new AbortController();
  const answer = answerOf(URL_OF_PLAN, stop);
  const reason = Symbol("stopped");
  stop.abort(reason);
  await assert.rejects(answer, (error) => error === reason);
});
