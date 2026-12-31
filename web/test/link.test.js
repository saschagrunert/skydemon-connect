/** The files of an address, see page/link.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { filesOf, hasFiles, linkOf } from "../page/link.js";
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

test("a file of another size than it says is refused", async () => {
  for (const size of [10, ROUTE.buffer.length + 1]) {
    const [file] = filesOf(linkTo([{ ...ROUTE, size }]));
    await assert.rejects(file.read(), /than it says/);
  }
});
