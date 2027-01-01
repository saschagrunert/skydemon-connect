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

/** An answer whose body comes in parts, as a browser gives it. */
function streamed(status, parts) {
  const told = { read: 0, cancelled: false };
  const reader = {
    async read() {
      const value = parts[told.read];
      told.read += value ? 1 : 0;
      return { done: !value, value };
    },
    async cancel() {
      told.cancelled = true;
    },
  };
  const arrayBuffer = () => assert.fail("read whole");
  return {
    told,
    answer: { status, arrayBuffer, body: { getReader: () => reader } },
  };
}

test("reads an answer as it comes, and all of one that isn't too large", async () => {
  const parts = ["{", "}", ""].map((text) => new Uint8Array(Buffer.from(text)));
  const { told, answer } = streamed(200, parts);
  globalThis.fetch = async () => answer;
  const { status, bytes } = await answerOf(URL_OF_PLAN, new AbortController());
  assert.equal(status, 200);
  assert.equal(Buffer.from(bytes).toString(), "{}");
  assert.equal(told.cancelled, false);
});

test("reads no more of an answer than tells that it is too large", async () => {
  const most = 8 * 2 ** 20;
  const part = new Uint8Array(2 ** 20).fill(120);
  for (const [parts, read, size] of [
    // As large as the Go part takes, and a byte more.
    [[...Array(8).fill(part)], 8, most],
    [[...Array(8).fill(part), part.subarray(0, 1), part], 9, most + 1],
    // As a server sends that never ends: it isn't read to its end.
    [Array(1000).fill(part), 9, most + 1],
  ]) {
    const { told, answer } = streamed(200, parts);
    globalThis.fetch = async () => answer;
    const { bytes } = await answerOf(URL_OF_PLAN, new AbortController());
    assert.equal(bytes.length, size);
    assert.equal(told.read, read);
    assert.equal(told.cancelled, size > most);
  }
  // Nor is more kept of one that a browser gives only whole.
  globalThis.fetch = async () => answered(200, "x".repeat(most + 2));
  const { bytes } = await answerOf(URL_OF_PLAN, new AbortController());
  assert.equal(bytes.length, most + 1);
});

test("stops when the pilot does, for that reason", async () => {
  globalThis.fetch = neverAnswers;
  const stop = new AbortController();
  const answer = answerOf(URL_OF_PLAN, stop);
  const reason = Symbol("stopped");
  stop.abort(reason);
  await assert.rejects(answer, (error) => error === reason);
});
