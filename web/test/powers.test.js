/**
 * The power kept for an aircraft, see page/powers.js: the one picked last and
 * left so, with a stand-in for the page.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { pickPower, savedPower, unpickPower } from "../page/powers.js";

const DA40 = { id: "a1", name: "Diamond DA40D", registration: "D-EXXX" };
const OTHER = { ...DA40, id: "a2", registration: "D-EXXA" };

const flight = (id, power, aircraft = "a1") => ({
  id,
  planned: { altitude: "planned", power, route: id + ".1", aircraft },
});

/** What powers.js needs of the page, with flights f and g. */
function pageOf(...powers) {
  const states = {};
  let mine = { rates: ["r"], powers };
  const app = {
    state: {
      list: {
        flights: [flight("f", "65 %"), flight("g", "65 %")],
        trips: [],
        aircraft: [DA40, OTHER],
      },
    },
    flightState: (id) => (states[id] ??= { picks: {}, power: null }),
    mine: () => mine,
    changeMine(change) {
      mine = change(mine);
      return true;
    },
  };
  const kept = () => {
    assert.deepEqual(mine.rates, ["r"]);
    return mine.powers.map((one) => `${one.registration} ${one.power}`);
  };
  return { app, kept };
}

const own = ({ name, registration }, power) => ({ name, registration, power });

test("the power picked last for an aircraft is kept, of each one alone", () => {
  const { app, kept } = pageOf(own(OTHER, "55 %"));
  pickPower(app, "f", "75 %");
  assert.deepEqual(app.flightState("f").picks, { power: "75 %" });
  assert.deepEqual(kept(), ["D-EXXA 55 %", "D-EXXX 75 %"]);
  pickPower(app, "g", "55 %");
  assert.deepEqual(kept(), ["D-EXXA 55 %", "D-EXXX 55 %"]);
  // As the flight is in that one now.
  app.flightState("g").picks = { aircraft: "a2" };
  pickPower(app, "g", "75 %");
  assert.deepEqual(kept(), ["D-EXXX 55 %", "D-EXXA 75 %"]);
});

test("one taken back was only a look", () => {
  for (const before of [[], [own(DA40, "55 %")]]) {
    const { app, kept } = pageOf(...before);
    const was = kept();
    pickPower(app, "f", "75 %");
    pickPower(app, "f", "85 %");
    assert.deepEqual(kept(), ["D-EXXX 85 %"]);
    // By its row, or by the way back to the plan.
    pickPower(app, "f", "65 %");
    assert.deepEqual(kept(), was);
    pickPower(app, "f", "75 %");
    unpickPower(app, "f");
    app.flightState("f").picks = {};
    assert.deepEqual(kept(), was);
    unpickPower(app, "f");
    assert.deepEqual(kept(), was);
  }
});

test("one saved for SkyDemon stays", () => {
  const { app, kept } = pageOf();
  pickPower(app, "f", "75 %");
  savedPower(app, "f");
  pickPower(app, "f", "85 %");
  unpickPower(app, "f");
  assert.deepEqual(kept(), ["D-EXXX 75 %"]);
  // As planned nothing was picked.
  savedPower(app, "g");
  assert.deepEqual(kept(), ["D-EXXX 75 %"]);
});

test("it doesn't take back what was picked on another flight since", () => {
  const { app, kept } = pageOf();
  pickPower(app, "f", "75 %");
  pickPower(app, "g", "85 %");
  unpickPower(app, "f");
  assert.deepEqual(kept(), ["D-EXXX 85 %"]);
});

test("a plan made with the power kept goes back to that", () => {
  const { app, kept } = pageOf(own(DA40, "75 %"));
  app.state.list.flights = [flight("f", "75 %")];
  // As picked before the page was loaded again.
  Object.assign(app.flightState("f"), {
    picks: { power: "75 %" },
    power: { ...own(DA40, "75 %"), before: "" },
  });
  // Back to the plan from another altitude, it stays.
  unpickPower(app, "f");
  assert.deepEqual(kept(), ["D-EXXX 75 %"]);
  pickPower(app, "f", "65 %");
  assert.deepEqual(kept(), ["D-EXXX 65 %"]);
  pickPower(app, "f", "75 %");
  assert.deepEqual(app.flightState("f").picks, {});
  assert.deepEqual(kept(), ["D-EXXX 75 %"]);
});

test("nothing is kept for a flight whose aircraft isn't here", () => {
  const { app, kept } = pageOf();
  app.state.list.flights = [flight("f", "", "")];
  pickPower(app, "f", "75 %");
  assert.deepEqual(kept(), []);
});
