/** The files of an address, see page/link.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  endsOf,
  filesOf,
  hasFiles,
  hasRoute,
  linkOf,
  notWhole,
  routeLinkOf,
  routeOf,
  shownIn,
} from "../page/link.js";
import { linkTo, zipOf } from "./zip.js";

const ROUTE = {
  name: "Köln - Bonn.flightplan",
  buffer: Buffer.from("<route/>".repeat(500)),
};
const NAMES = { name: "Köln - Bonn.gpx", buffer: Buffer.from("<gpx/>") };
const OTHER = { name: "Pilot log.pdf", buffer: Buffer.from("%PDF") };

const read = async (hash) =>
  Promise.all(
    filesOf(hash).map(async ({ name, read }) => ({
      name,
      buffer: Buffer.from(await read()),
    })),
  );

test("only an address with files has some", () => {
  assert.ok(hasFiles(linkTo([ROUTE])));
  for (const hash of ["", "#plan", "#open"]) {
    assert.ok(!hasFiles(hash), hash);
  }
});

test("a route alone stands in its link as it can be read", () => {
  globalThis.location = { origin: "https://a.b", pathname: "/planner/" };
  const text = "EDKB/N0109A045 SGB 502703N0074818E EDFE";
  const link = routeLinkOf(text);
  assert.equal(
    link,
    "https://a.b/planner/#route=EDKB/N0109A045_SGB_502703N0074818E_EDFE",
  );
  const { hash } = new URL(link);
  assert.ok(hasRoute(hash) && !hasFiles(hash));
  assert.equal(routeOf(hash), text);
  assert.equal(
    routeOf(new URL(routeLinkOf("Köln #1 & Bonn")).hash),
    "Köln #1 & Bonn",
  );
  delete globalThis.location;
  // As another program or a hand may write it.
  for (const written of [
    "EDKB%20SGB%20EDFE",
    "EDKB+SGB+EDFE",
    "EDKB SGB EDFE_",
  ]) {
    assert.equal(routeOf(`#route=${written}`), "EDKB SGB EDFE", written);
  }
  assert.equal(routeOf("#route=EDKB_100%"), "EDKB 100%");
  assert.equal(routeOf(`#route=${"A".repeat(9999)}`).length, 4000);
  assert.ok(!hasRoute("#plan"));
  assert.equal(endsOf(text), "EDKB to EDFE");
  assert.equal(endsOf("EDKB"), "EDKB");
});

test("the files come as they were, packed or not", async () => {
  assert.deepEqual(await read(linkTo([ROUTE, NAMES])), [ROUTE, NAMES]);
  const stored = { ...NAMES, isStored: true };
  assert.deepEqual(await read(linkTo([ROUTE, stored])), [ROUTE, NAMES]);
});

test("the page's own link has nothing an address is cut at", async () => {
  globalThis.location = { origin: "https://a.b", pathname: "/planner/" };
  // Of all sizes, as Base64 ends otherwise by them, and with all letters.
  for (let size = 0; size < 6; size++) {
    const all = { name: "a.gpx", buffer: Buffer.alloc(500 + size, "~?>ÿ") };
    const link = linkOf(zipOf([{ ...all, isStored: true }]));
    assert.match(link, /^https:\/\/a\.b\/planner\/#open=[\w-]+$/);
    assert.deepEqual(await read(new URL(link).hash), [all]);
  }
  delete globalThis.location;
});

test("Base64 is read with line ends, escaped, and as an address has it", async () => {
  const letters = zipOf([ROUTE]).toString("base64");
  const lines = letters.replace(/.{76}/g, "$&\r\n");
  for (const written of [
    lines,
    encodeURIComponent(lines),
    letters.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""),
  ]) {
    assert.deepEqual(await read("#open=" + written), [ROUTE]);
  }
});

test("the = at the end may be there, in part or not at all", async () => {
  const ends = new Set();
  for (const length of [1, 2, 3]) {
    const file = { name: "a.gpx", buffer: Buffer.alloc(length, "x") };
    const link = linkTo([{ ...file, isStored: true }]);
    const [end] = /=*$/.exec(link);
    ends.add(end);
    for (let left = 0; left <= end.length; left++) {
      const cut = link.slice(0, link.length - left);
      assert.deepEqual(await read(cut), [file], cut);
    }
  }
  assert.deepEqual([...ends].sort(), ["", "=", "=="]);
});

test("the comment says which flight to show, and nothing else does", async () => {
  for (const [comment, shown] of [
    ["", 0],
    ["1", 1],
    ["12", 12],
    ["1000", 0],
    ["12 of SkyDemon's", 0],
    ["-1", 0],
  ]) {
    const link = linkTo([ROUTE, NAMES], comment);
    assert.equal(shownIn(link), shown, comment);
    assert.deepEqual(await read(link), [ROUTE, NAMES], comment);
  }
});

test("of all SkyDemon shares it takes what the page can open", async () => {
  const folder = { name: "Route/", buffer: Buffer.alloc(0) };
  const inFolder = { ...ROUTE, name: "Route/" + ROUTE.name };
  const mac = { ...OTHER, name: "__MACOSX/._" + ROUTE.name };
  const link = linkTo([OTHER, folder, inFolder, mac, NAMES]);
  assert.deepEqual(await read(link), [ROUTE, NAMES]);
  // The page says that it is none of SkyDemon's.
  assert.deepEqual(await read(linkTo([OTHER])), [OTHER]);
});

test("an address that isn't whole is refused", () => {
  const link = linkTo([ROUTE, NAMES]);
  for (const [cut, why] of [
    ["#open=", "no zip"],
    ["#open=%", "no Base64"],
    ["#open=!", "no Base64"],
    [link.slice(0, 200), "no zip"],
    ["#open=" + zipOf([ROUTE]).subarray(40).toString("base64"), "no whole zip"],
  ]) {
    assert.throws(() => filesOf(cut), { message: why }, cut);
  }
});

/** What filesOf throws of an address. */
function thrownOf(hash) {
  try {
    filesOf(hash);
  } catch (error) {
    return error;
  }
  return assert.fail("nothing thrown");
}

test("a browser that can't unpack is told apart from a link cut short", () => {
  const { DecompressionStream } = globalThis;
  delete globalThis.DecompressionStream;
  try {
    const link = linkTo([ROUTE]);
    const { lines, more } = notWhole(link, thrownOf(link));
    assert.deepEqual(lines, ["This browser can't open the files in a link."]);
    assert.match(more, /^That takes iOS or iPadOS 16\.4 or newer\. Save them/);
    // What isn't packed needs nothing of it.
    const [plain] = filesOf(linkTo([{ ...ROUTE, isStored: true }]));
    assert.equal(plain.name, ROUTE.name);
  } finally {
    globalThis.DecompressionStream = DecompressionStream;
  }
  const cut = linkTo([ROUTE]).slice(0, 200);
  assert.deepEqual(notWhole(cut, thrownOf(cut)).lines, [
    "The files in this link can't be read.",
  ]);
});

test("all a link unpacks is no more than one file may be", () => {
  const most = 8 * 2 ** 20;
  // session.js reads none that is larger, and says so of it.
  const isRead = (/** @type {number[]} */ ...sizes) =>
    filesOf(
      linkTo(
        sizes.map((size, i) => ({
          name: `${i}.gpx`,
          buffer: Buffer.alloc(size),
        })),
      ),
    ).map(({ size }) => size <= most);
  assert.deepEqual(isRead(most), [true]);
  assert.deepEqual(isRead(most + 1), [false]);
  assert.deepEqual(isRead(most / 2, most / 2), [true, true]);
  assert.deepEqual(isRead(1, most, 1), [true, false, false]);
  // As a zip has one that isn't packed, whatever size it says.
  const lie = { name: "a.gpx", buffer: Buffer.alloc(100), isStored: true };
  const [file] = filesOf(linkTo([{ ...lie, size: 1 }]));
  assert.equal(file.size, 100);
});

test("a file of another size than it says is refused", async () => {
  for (const size of [10, ROUTE.buffer.length + 1]) {
    const [file] = filesOf(linkTo([{ ...ROUTE, size }]));
    await assert.rejects(file.read(), /than it says/);
  }
});
