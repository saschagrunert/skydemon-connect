/** What the page says around an airfield's METAR and TAF. */
import assert from "node:assert/strict";
import test from "node:test";
import { countedWords } from "../page/reportwords.js";
import { briefHint, windAt } from "../page/runwaywords.js";

const air = { model: "ICON-D2", wind: { from: 290, kt: 10, gustKt: 17 } };

test("by what a runway is counted names only what counts", () => {
  const words = (metar, taf) =>
    countedWords({
      air,
      metar: metar === null ? null : { counts: metar },
      taf: taf === null ? null : { counts: taf },
    });
  assert.equal(
    words(true, true),
    "Each runway counts the worst of ICON-D2, the TAF and a METAR of about that time.",
  );
  assert.equal(
    words(null, true),
    "Each runway counts the worse of ICON-D2 and the TAF.",
  );
  assert.equal(
    words(true, false),
    "Each runway counts the worse of ICON-D2 and a METAR of about that time.",
  );
  assert.equal(words(false, null), "");
  assert.equal(countedWords({ air: null, metar: null, taf: null }), "");
});

test("the wind of a runway is its own, else the model's", () => {
  const [one, other] = [{ name: "08" }, { name: "26" }];
  const taf = { from: 190, kt: 14, gustKt: 25, by: "TAF EDXA" };
  const model = { ...air.wind, by: "ICON-D2" };
  const field = { air, counted: [taf, model], sums: { ends: [one, other] } };
  assert.deepEqual(windAt(field), taf);
  assert.deepEqual(windAt(field, other), model);
  const none = { air, counted: [], sums: { ends: [] } };
  assert.deepEqual(windAt(none), model);
  assert.equal(windAt({ ...none, air: null }), null);
});

test("beside a figure rain is told in short, else as the Go part says it", () => {
  const hint = "Rain is reported.";
  const ends = [{ needM: 500 }];
  assert.equal(briefHint({ hint, sums: { ends } }), "Rain, counted dry.");
  assert.equal(briefHint({ hint, sums: { ends: [] } }), hint);
});
