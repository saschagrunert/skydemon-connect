/**
 * The address of the page with files in it, as the Shortcut of docs/web.md
 * makes it: a zip of them, in Base64.
 */
import { deflateRawSync } from "node:zlib";

/**
 * A zip as an iPhone writes it: a file's own head has no sizes, only the list
 * at the end does.
 *
 * @param {{ name: string, buffer: Buffer, isStored?: boolean, size?: number }[]} files
 * @param {string} [comment] what the page says by it, see shownIn of link.js
 */
export function zipOf(files, comment = "") {
  const parts = [];
  const list = [];
  let at = 0;
  for (const {
    name,
    buffer,
    isStored = false,
    size = buffer.length,
  } of files) {
    const path = Buffer.from(name);
    const packed = isStored ? buffer : deflateRawSync(buffer);
    const method = isStored ? 0 : 8;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(8, 6);
    head.writeUInt16LE(method, 8);
    head.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(8, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(at, 42);
    const own = Buffer.concat([head, path, packed]);
    at += own.length;
    parts.push(own);
    list.push(entry, path);
  }
  const all = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(all.length, 12);
  end.writeUInt32LE(at, 16);
  const note = Buffer.from(comment);
  end.writeUInt16LE(note.length, 20);
  return Buffer.concat([...parts, all, end, note]);
}

/** What stands behind the page's address for these files. */
export const linkTo = (files, comment = "") =>
  "#open=" + zipOf(files, comment).toString("base64");
