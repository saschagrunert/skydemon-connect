import assert from "node:assert/strict";
import { test } from "node:test";
import { mapElement, placeAt, shades } from "../draw/map.js";

test("a place on the map is as far along its leg as in the drawing", () => {
  const points = [
    { x: 0, y: 0, nm: 0 },
    { x: 0.5, y: 0, nm: 10 },
    { x: 0.5, y: 1, nm: 30 },
  ];
  for (const [nm, x, y] of [
    [0, 0, 0],
    [5, 0.25, 0],
    [10, 0.5, 0],
    [25, 0.5, 0.75],
    [30, 0.5, 1],
    // Rounded otherwise than its end.
    [30.1, 0.5, 1],
  ]) {
    assert.deepEqual(placeAt(points, nm), { x, y }, String(nm));
  }
  const same = { x: 0.2, y: 0.3, nm: 0 };
  assert.deepEqual(placeAt([same, same], 0), { x: 0.2, y: 0.3 });
});

test("the higher the ground the stronger its colour, and the sea its own", () => {
  const [sea, valley, hill, peak] = shades([0, 100, 2000, 6000]);
  assert.notDeepEqual(sea.slice(0, 3), valley.slice(0, 3));
  assert.deepEqual(valley.slice(0, 3), peak.slice(0, 3));
  assert.ok(valley[3] < hill[3] && hill[3] < peak[3]);
  // Flat country stays pale.
  const [, high] = shades([100, 300]);
  assert.ok(high[3] < peak[3] / 2);
  assert.equal(shades([0, 0]).length, 2);
});

/**
 * An element that only keeps what it is given, as there is no page: a text is
 * 7 px wide for each of its letters then, see widthOf.
 */
const kept = (tag) => ({
  tag,
  attributes: {},
  children: [],
  setAttribute(name, value) {
    this.attributes[name] = value;
  },
  append(...children) {
    this.children.push(...children);
  },
  addEventListener() {},
});

/** A page for the map to be made on, for one test. */
function withPage(t) {
  globalThis.document = {
    createElementNS: (_, tag) => kept(tag),
    createElement: (tag) => ({ ...kept(tag), getContext: () => null }),
  };
  t.after(() => delete globalThis.document);
}

const [width, height] = [400, 200];
const point = (id, x, y, nm, kind = "A") => ({
  ...{ id, x, y, nm, kind },
  coded: true,
  extra: false,
});
const field = (id, x, y, coded = true) => ({
  id,
  x,
  y,
  coded,
  courses: [90],
});
/** A flight to the east, 40 NM on a map of 80 NM, and its two airfields. */
const routes = [
  {
    id: "one",
    points: [
      point("EDAA", 0.25, 0.5, 0),
      point("MID", 0.5, 0.5, 20, "V"),
      point("EDBB", 0.75, 0.5, 40),
    ],
  },
];
const fields = [field("EDAA", 0.25, 0.5), field("EDBB", 0.75, 0.5)];
const how = {
  ...{ width, height },
  picked: "one",
  nameOf: () => "",
  pick: () => {},
};

/** Where the line of a map's scale begins, as its path has it. */
const scaleOf = (made) =>
  made.children.find(({ attributes }) => attributes.class === "fd-scale")
    ?.children[0].attributes.d;

/** The box of each word of a map, by its letters. */
const boxesOf = (made) =>
  made.children
    .flatMap((one) => (one.tag === "g" ? one.children : [one]))
    .filter(({ tag }) => tag === "text")
    .map(({ attributes: { x, y, "font-size": size }, children: [name] }) => ({
      name,
      left: Number(x),
      top: Number(y) - 0.76 * size,
      right: Number(x) + 7 * name.length,
      bottom: Number(y) + 0.22 * size,
    }));

/** Whether a box is on the ring of an airfield that isn't the flight's. */
const isOn = ({ left, top, right, bottom }, { x, y }) =>
  left < x * width + 3 &&
  right > x * width - 3 &&
  top < y * height + 3 &&
  bottom > y * height - 3;

test("no name and no scale stands on the ring of another airfield", (t) => {
  withPage(t);
  // Each where a name stands first, right of its place and above it, and one
  // where the scale does, in the corner.
  const others = [
    field("51N 008E", 0.25 + 20 / width, 0.5, false),
    field("52N 008E", 0.75 + 30 / width, 0.5, false),
    field("53N 008E", 0.5, 0.5 - 16 / height, false),
    field("54N 008E", 1 - 40 / width, 1 - 14 / height, false),
    field("EDCC", 0.5, 0.2),
  ];
  const map = { files: [], nm: 80, routes, fields, others, ground: null };
  const drawn = mapElement(map, how);
  const boxes = boxesOf(drawn);
  assert.deepEqual(boxes.map(({ name }) => name).sort(), [
    "10 NM",
    "EDAA",
    "EDBB",
    "EDCC",
    "MID",
  ]);
  for (const box of boxes) {
    for (const other of others) {
      assert.ok(!isOn(box, other), `${box.name} on the ring of ${other.id}`);
    }
  }
  // The scale as a whole is elsewhere than in the corner with the ring, and
  // each name is beside its own place.
  assert.match(scaleOf(drawn), /^M10 183v/);
  const own = boxes.find(({ name }) => name === "EDCC");
  assert.ok(Math.abs(own.left - 9 - 0.5 * width) < 1, String(own.left));

  // With a ring in every corner the scale stands between two of them: its
  // line and its words are 91 px wide.
  const corners = [20, width - 40].flatMap((x) =>
    [14, height - 14].map((y) =>
      field(`${x} ${y}`, x / width, y / height, false),
    ),
  );
  const crowded = mapElement({ ...map, others: corners }, how);
  assert.match(scaleOf(crowded), /^M259 183v/);
});

test("the weather is marked where it is, and named, with room for the names", (t) => {
  withPage(t);
  const others = [field("EDCC", 0.5, 0.2), field("EDDD", 0.3, 0.8)];
  const map = { files: [], nm: 80, routes, fields, others, ground: null };
  const marks = [
    { id: "EDCC", x: 0.5, y: 0.2, state: "fine", isOwn: false },
    { id: "EDEE", x: 0.6, y: 0.7, state: "look", isOwn: false },
    { id: "EDBB", x: 0.75, y: 0.5, state: "look", isOwn: true },
  ];
  const classes = (made, name) =>
    made.children.filter(({ attributes }) =>
      attributes.class?.split(" ").includes(name),
    );
  const made = mapElement(map, { ...how, marks });
  assert.deepEqual(
    classes(made, "fd-weather").map(({ attributes }) => attributes),
    [
      { class: "fd-weather fd-fine", transform: "translate(200 40)" },
      { class: "fd-weather fd-look", transform: "translate(240 140)" },
      // Beside the airfield's own symbol.
      { class: "fd-weather fd-look", transform: "translate(310 91)" },
    ],
  );
  // That of another airfield is in place of its ring.
  assert.equal(classes(made, "fd-far").length, 1);
  const boxes = boxesOf(made);
  const names = boxes.map(({ name }) => name);
  for (const name of ["EDAA", "EDBB", "EDCC", "EDDD", "EDEE"]) {
    assert.equal(names.filter((one) => one === name).length, 1, name);
  }
  for (const box of boxes) {
    assert.ok(!isOn(box, { x: 310 / width, y: 91 / height }), box.name);
  }
  // Only the large one tells of them at a tap.
  const hits = (one) => classes(one, "fd-map-hit").length;
  assert.equal(hits(made), 0);
  assert.equal(hits(mapElement(map, { ...how, marks, read: () => {} })), 2);
});

test("an airport that is a point of the route has one name, and its mark beside", (t) => {
  withPage(t);
  const [first] = routes;
  const [from, to] = [first.points[0], first.points.at(-1)];
  const turn = { ...from, x: 0.5, y: 0.2, id: "EDCC", coded: true };
  const own = { ...first, points: [from, turn, to] };
  const map = {
    files: [],
    nm: 80,
    routes: [own],
    fields,
    others: [],
    ground: null,
  };
  const marks = [{ id: "EDCC", x: 0.501, y: 0.2, state: "look", isOwn: false }];
  const made = mapElement(map, { ...how, marks });
  const names = boxesOf(made).map(({ name }) => name);
  assert.equal(names.filter((name) => name === "EDCC").length, 1);
  const mark = made.children.find(({ attributes }) =>
    attributes.class?.startsWith("fd-weather"),
  );
  assert.equal(mark.attributes.transform, "translate(210.4 31)");
});

test("a flight to the north on a narrow map has a shorter scale beside it", (t) => {
  withPage(t);
  // The longest scale under a quarter, 10 NM, is 70 px long with its words:
  // on a map of 120 px it has no place beside a line down the middle.
  const north = [
    {
      id: "one",
      points: [point("EDAA", 0.5, 0.05, 0), point("EDBB", 0.5, 0.95, 37)],
    },
  ];
  const ends = [field("EDAA", 0.5, 0.05), field("EDBB", 0.5, 0.95)];
  const map = {
    files: [],
    nm: 41,
    routes: north,
    fields: ends,
    others: [],
    ground: null,
  };
  const made = mapElement(map, { ...how, width: 120 });
  const words = boxesOf(made).map(({ name }) => name);
  assert.ok(!words.includes("10 NM"), words.join());
  const [short] = words.filter((name) => name.endsWith(" NM"));
  assert.match(short ?? "", /^[125] NM$/);
  // And the longest wherever that has room.
  const wide = boxesOf(mapElement(map, how)).map(({ name }) => name);
  assert.ok(wide.includes("10 NM"), wide.join());
});

test("among many airfields the ends are named and the scale is there", (t) => {
  withPage(t);
  /** A ring so many px from a place of the map, called by both. */
  const ring = ({ id, x, y }, across, down) =>
    field(
      `${id} ${across} ${down}`,
      x + across / width,
      y + down / height,
      false,
    );
  const corner = { x: 0, y: 0 };
  // One on each of the eight places a name has beside each end, see Names.set,
  // and along the upper and the lower edge closer together than the scale is
  // long.
  const beside = [
    ...[23, -23].map((across) => [across, 1]),
    ...[0, 14, -14].flatMap((across) =>
      [-16, 16].map((down) => [across, down]),
    ),
  ];
  const others = [
    ...fields.flatMap((end) =>
      beside.map(([across, down]) => ring(end, across, down)),
    ),
    ...[50, 130, 210, 290, 370].flatMap((x) =>
      [14, height - 14].map((y) => ring({ id: "edge", ...corner }, x, y)),
    ),
  ];
  /** The rings of a map that gave way, and that no word is on one left. */
  const gone = (made, all) => {
    const rings = made.children
      .filter(({ attributes }) => attributes.class === "fd-field fd-far")
      .map(({ attributes }) => attributes.transform);
    const px = (share, of) => Number((share * of).toFixed(1));
    const left = all.filter(({ x, y }) =>
      rings.includes(`translate(${px(x, width)} ${px(y, height)})`),
    );
    assert.equal(rings.length, left.length);
    const [, x, y] = /^M(\d+) (\d+)v5h50v/.exec(scaleOf(made)).map(Number);
    const line = {
      name: "the scale",
      left: x,
      top: y,
      right: x + 50,
      bottom: y + 5,
    };
    for (const box of [...boxesOf(made), line]) {
      for (const other of left) {
        assert.ok(!isOn(box, other), `${box.name} on the ring of ${other.id}`);
      }
    }
    return all.filter((other) => !left.includes(other)).map(({ id }) => id);
  };

  const map = { files: [], nm: 80, routes, fields, others, ground: null };
  const drawn = mapElement(map, how);
  const boxes = boxesOf(drawn);
  assert.deepEqual(boxes.map(({ name }) => name).sort(), [
    "10 NM",
    "EDAA",
    "EDBB",
    "MID",
  ]);
  // Each end's name is at the first place that isn't on the flight's line,
  // left of the first and right of the last, and the scale in its first
  // corner: only the rings below these gave way.
  const leftOf = (name) => boxes.find((box) => box.name === name).left;
  assert.equal(leftOf("EDAA"), 0.25 * width - 9 - 28);
  assert.equal(leftOf("EDBB"), 0.75 * width + 9);
  assert.match(scaleOf(drawn), /^M299 183v/);
  assert.deepEqual(gone(drawn, others), [
    "EDAA -23 1",
    "EDBB 23 1",
    `edge 370 ${height - 14}`,
  ]);

  // Along both edges airfields of the flight itself, which give way to
  // nothing: the scale is at the right edge, above the lowest of them.
  const own = [50, 130, 210, 290, 370].flatMap((x) =>
    [14, height - 14].map((y) => ring({ id: "own", ...corner }, x, y)),
  );
  const narrow = mapElement({ ...map, fields: [...fields, ...own] }, how);
  assert.match(scaleOf(narrow), /^M299 167v/);
});

test("over the chart the other airfields have their names, and no rings", (t) => {
  withPage(t);
  const others = [
    field("EDCC", 0.5, 0.2, false),
    field("DE-0123", 0.3, 0.8, false),
  ];
  const map = { files: [], nm: 80, routes, fields, others, ground: null };
  const names = (isCharted) =>
    boxesOf(mapElement(map, { ...how, isCharted })).map(({ name }) => name);
  assert.ok(!names(false).includes("EDCC"));
  assert.ok(names(true).includes("EDCC"));
  // Nobody calls it by the number of a list.
  assert.ok(!names(true).includes("DE-0123"));
  const rings = (isCharted) =>
    mapElement(map, { ...how, isCharted }).children.filter(({ attributes }) =>
      attributes.class?.split(" ").includes("fd-far"),
    );
  assert.equal(rings(false).length, 2);
  assert.equal(rings(true).length, 0);
});

test("two names beside each other have a gap between them", (t) => {
  withPage(t);
  const others = [
    field("EDCC", 0.4, 0.2),
    field("EDDD", 0.4 + 46 / width, 0.2),
  ];
  const map = { files: [], nm: 80, routes, fields, others, ground: null };
  const boxes = boxesOf(mapElement(map, how));
  const [one, other] = ["EDCC", "EDDD"].map((id) =>
    boxes.find(({ name }) => name === id),
  );
  assert.ok(
    one.right + 4 <= other.left ||
      other.right + 4 <= one.left ||
      one.bottom <= other.top ||
      other.bottom <= one.top,
  );
});
