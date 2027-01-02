/** What a tab kept of the flights, as far as the page can take it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { soundFlights, soundLooks } from "../page/keptstate.js";

const PICKS = { altitude: "6500" };
/** One with nothing done. */
const NONE = {
  ...{ question: null, picks: {}, power: null, fields: {}, air: null },
  ...{ departure: null, isStill: false, simbrief: null, skydemon: null },
  ...{ looked: null, since: null },
};
const DONE = { at: 1, picks: PICKS, name: "EDKB-EDFE", whole: true };

test("what this page kept is taken as it is", () => {
  const did = {
    ...NONE,
    question: "departure",
    picks: { ...PICKS, aircraft: "a1" },
    power: { name: "DA40", registration: "D-EXXX", power: "65", before: "75" },
    fields: { f1: { at: "EDKB", end: "06", state: "wet" } },
    air: { winds: "w1", departure: 2 },
    departure: 3,
    isStill: true,
    simbrief: DONE,
    skydemon: DONE,
  };
  assert.deepEqual(soundFlights({ f: did }), { f: did });
  const look = {
    ...{ beside: null, of: "f", levelFt: 6000, power: "65" },
    ...{ all: false, same: true },
  };
  assert.deepEqual(soundLooks({ a: look }), { a: look });
});

test("what another version kept otherwise is left out, the rest stays", () => {
  for (const [what, did] of Object.entries({
    question: { question: "speed" },
    picks: { picks: { altitude: 6500, speed: "fast" } },
    power: { power: "65" },
    fields: { fields: { f1: { at: "EDKB" }, f2: null } },
    "no fields": { fields: [1] },
    "wind without a time": { air: { winds: "w1", departure: "soon" } },
    "another wind": { air: "w1" },
    departure: { departure: "soon" },
    "no number": { departure: Number.NaN },
    isStill: { isStill: "yes" },
    simbrief: { simbrief: { at: 1, name: "EDKB-EDFE" }, skydemon: true },
    looked: { looked: { at: 1 }, since: [] },
  })) {
    const sound = soundFlights({ f: { ...NONE, ...did } });
    assert.deepEqual(sound, { f: NONE }, what);
  }
  const both = soundFlights({
    f: { picks: PICKS, departure: 3, air: 7 },
    g: null,
    h: { picks: null },
    i: [],
  });
  assert.deepEqual(both, { f: { ...NONE, picks: PICKS, departure: 3 } });
  for (const kept of [undefined, null, "flights", [1], 7]) {
    assert.deepEqual(soundFlights(kept), {});
    assert.deepEqual(soundLooks(kept), {});
  }
  assert.deepEqual(soundLooks({ a: { beside: 1 }, b: null }), {});
});

test("a hand-over keeps what it says of itself, with sound picks", () => {
  const kept = { ...DONE, picks: { ...PICKS, route: 1 } };
  const { f } = soundFlights({ f: { ...NONE, simbrief: kept } });
  assert.deepEqual(f.simbrief, DONE);
});
