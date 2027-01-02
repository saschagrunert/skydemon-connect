/** What the marks of an airfield and its sheet say. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fuelWords, hoursWords, marksOf } from "../page/facts.js";

const FACTS = {
  page: "",
  hours: null,
  ppr: false,
  skydive: false,
  winch: false,
  fuel: null,
  burns: "avgas",
  right: [],
  lit: false,
  unlit: false,
};
const HOURS = { day: 0, spans: [], at: 600, state: "open", look: false };

/** What is heard of each mark. */
const said = (facts, runway = "08") =>
  marksOf({ ...FACTS, ...facts }, runway).map((mark) => mark.said);

test("the marks tell what there is, what to look at first", () => {
  assert.deepEqual(said({}), []);
  assert.deepEqual(
    said({
      hours: { ...HOURS, words: "Open to 18:30Z" },
      ppr: true,
      skydive: true,
      winch: true,
      fuel: { for: "Avgas", all: ["Avgas"] },
      right: ["08", "13"],
      unlit: true,
    }),
    [
      "dark then, no runway lights known",
      "Open to 18:30Z",
      "ask before you come",
      "Avgas",
      "right-hand circuit",
      "parachutes",
      "winch launches",
    ],
  );
  // Not that of another runway.
  assert.deepEqual(said({ right: ["26"] }), []);
  // Without a time of the flight there is nothing to say of its hours.
  assert.deepEqual(said({ hours: { ...HOURS, words: "", state: "" } }), []);
});

test("a fuel that isn't there is struck through", () => {
  const fuel = { for: "", all: ["Avgas", "UL91"] };
  const [mark] = marksOf({ ...FACTS, fuel, burns: "diesel" }, "");
  assert.equal(mark.said, "no Jet A-1");
  assert.equal(mark.isLacking, true);
  // Nobody knows what the aircraft burns.
  assert.deepEqual(said({ fuel, burns: "" }), []);
  assert.equal(fuelWords({ fuel, burns: "" }), "Avgas, UL91");
  assert.equal(
    fuelWords({ fuel, burns: "jet" }),
    "No Jet A-1: only Avgas, UL91",
  );
  const both = { for: "Jet A-1", all: ["Avgas", "Jet A-1"] };
  assert.equal(fuelWords({ fuel: both, burns: "jet" }), "Jet A-1, Avgas");
  assert.equal(fuelWords(FACTS), "");
});

test("the hours are told by what is so then", () => {
  const spans = [
    { from: 0, to: 480, state: "ask" },
    { from: 480, to: 1110, state: "open" },
    { from: 1110, to: 1440, state: "ask" },
  ];
  assert.deepEqual(
    hoursWords({ ...HOURS, spans }).map(({ name, times }) => [name, times]),
    [
      ["Open", "08:00 to 18:30Z"],
      ["PPR", "00:00 to 08:00Z, 18:30 to 24:00Z"],
    ],
  );
  const [all] = hoursWords({
    ...HOURS,
    spans: [{ from: 0, to: 1440, state: "shut" }],
  });
  assert.equal(`${all.name} ${all.times}`, "Closed all day");
});
