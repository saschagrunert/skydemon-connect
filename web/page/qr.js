/**
 * A QR code of a short text, by ISO/IEC 18004, for a phone to open what stands
 * on a PC's screen: as bytes, at the level M, which a camera still reads with
 * 15 % of it hidden, and of 21 to 97 modules a side.
 */

/** Of each version, from 1: how many bytes correct each of how many blocks. */
const CORRECTING = [
  ...[10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
  ...[30, 22, 22, 24, 24, 28, 28, 26, 26, 26],
];
const BLOCKS = [
  ...[1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
  ...[5, 8, 9, 9, 10, 10, 11, 13, 14, 16],
];

/** The bits of bytes as the kind of text, and of level M beside the mask. */
const BYTES = 0b0100;
const LEVEL_M = 0b00;
/** What fills the room that is left. */
const FILLING = [0xec, 0x11];

/** The eight masks: whether the module of a row and a column is turned. */
const MASKS = /** @type {((row: number, column: number) => boolean)[]} */ ([
  (row, column) => (row + column) % 2 === 0,
  (row) => row % 2 === 0,
  (_, column) => column % 3 === 0,
  (row, column) => (row + column) % 3 === 0,
  (row, column) => (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0,
  (row, column) => ((row * column) % 2) + ((row * column) % 3) === 0,
  (row, column) => (((row * column) % 2) + ((row * column) % 3)) % 2 === 0,
  (row, column) => (((row + column) % 2) + ((row * column) % 3)) % 2 === 0,
]);

/** Modules by rows, whether each is dark: null for one not set yet. */
/** @typedef {(boolean | null)[][]} Modules */

/**
 * The modules of a text's code, row by row, null where it is too long for one.
 *
 * @param {string} text
 * @returns {boolean[][] | null}
 */
export function qrOf(text) {
  const bytes = new TextEncoder().encode(text);
  const version =
    CORRECTING.findIndex((_, i) => bytes.length <= roomIn(i + 1)) + 1;
  if (version === 0) {
    return null;
  }
  const blank = patterns(version);
  const data = withData(blank, interleaved(version, filled(version, bytes)));
  const all = MASKS.map((isTurned, mask) =>
    finished(blank, data, mask, isTurned),
  );
  const costs = all.map(costOf);
  return all[costs.indexOf(Math.min(...costs))];
}

/** @param {number} version */
const sizeOf = (version) => 17 + 4 * version;

/** How many bits say how many bytes there are. @param {number} version */
const countBits = (version) => (version < 10 ? 8 : 16);

/** How many bytes of a text a version has room for. @param {number} version */
const roomIn = (version) =>
  dataIn(version) - Math.ceil((4 + countBits(version)) / 8);

/** How many bytes of data there are in all. @param {number} version */
const dataIn = (version) =>
  bytesIn(version) - CORRECTING[version - 1] * BLOCKS[version - 1];

/**
 * How many bytes a version's modules hold, with those that correct: all but its
 * patterns.
 *
 * @param {number} version
 */
const bytesIn = (version) =>
  Math.floor(
    patterns(version)
      .flat()
      .filter((one) => one === null).length / 8,
  );

// ---- The bytes

/**
 * The bytes of the text with their kind and number before them, and filled up.
 *
 * @param {number} version
 * @param {Uint8Array} bytes
 */
function filled(version, bytes) {
  const room = dataIn(version);
  const bits = [
    ...bitsOf(BYTES, 4),
    ...bitsOf(bytes.length, countBits(version)),
    ...[...bytes].flatMap((byte) => bitsOf(byte, 8)),
  ];
  // Its end, as far as there is room, and on to a whole byte.
  bits.push(...bitsOf(0, Math.min(4, room * 8 - bits.length)));
  bits.push(...bitsOf(0, (8 - (bits.length % 8)) % 8));
  const out = Array.from({ length: bits.length / 8 }, (_, i) =>
    bits.slice(i * 8, i * 8 + 8).reduce((sum, bit) => sum * 2 + bit, 0),
  );
  for (let i = 0; out.length < room; i++) {
    out.push(FILLING[i % 2]);
  }
  return out;
}

/**
 * A number in so many bits, the largest first.
 *
 * @param {number} value
 * @param {number} length
 */
const bitsOf = (value, length) =>
  Array.from({ length }, (_, i) => (value >> (length - 1 - i)) & 1);

/**
 * The data in its blocks with what corrects each, one byte of every block after
 * the other.
 *
 * @param {number} version
 * @param {number[]} data
 */
function interleaved(version, data) {
  const count = BLOCKS[version - 1];
  const short = Math.floor(data.length / count);
  const shorts = count - (data.length % count);
  const divisor = divisorOf(CORRECTING[version - 1]);
  const blocks = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const end = at + short + (i < shorts ? 0 : 1);
    blocks.push(data.slice(at, end));
    at = end;
  }
  const corrects = blocks.map((block) => remainderOf(block, divisor));
  return [...alternating(blocks), ...alternating(corrects)];
}

/**
 * @param {number[][]} lists
 * @returns {number[]}
 */
const alternating = (lists) =>
  Array.from({ length: Math.max(...lists.map((one) => one.length)) }, (_, i) =>
    lists.flatMap((one) => (i < one.length ? [one[i]] : [])),
  ).flat();

/**
 * The product of two bytes in the code's field of 256, of 0x11d.
 *
 * @param {number} a
 * @param {number} b
 */
function times(a, b) {
  let out = 0;
  for (let bit = 7; bit >= 0; bit--) {
    out = (out << 1) ^ ((out >> 7) * 0x11d);
    out ^= ((b >> bit) & 1) * a;
  }
  return out;
}

/** What a block is divided by for so many bytes. @param {number} degree */
function divisorOf(degree) {
  const out = /** @type {number[]} */ (Array(degree).fill(0));
  out[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      out[j] = times(out[j], root) ^ (out[j + 1] ?? 0);
    }
    root = times(root, 2);
  }
  return out;
}

/**
 * The bytes that correct a block: what is left of it.
 *
 * @param {number[]} block
 * @param {number[]} divisor
 */
function remainderOf(block, divisor) {
  const out = divisor.map(() => 0);
  for (const byte of block) {
    const factor = byte ^ (out.shift() ?? 0);
    out.push(0);
    divisor.forEach((one, i) => {
      out[i] ^= times(one, factor);
    });
  }
  return out;
}

// ---- The modules

/**
 * What a version has beside its data, the place of its format light yet.
 *
 * @param {number} version
 * @returns {Modules}
 */
function patterns(version) {
  const size = sizeOf(version);
  const out = /** @type {Modules} */ (
    Array.from({ length: size }, () => Array(size).fill(null))
  );
  for (let i = 0; i < size; i++) {
    out[6][i] = i % 2 === 0;
    out[i][6] = i % 2 === 0;
  }
  const places = alignedIn(version);
  const last = size - 7;
  for (const row of places) {
    for (const column of places) {
      const isCorner =
        (row === 6 && column === 6) ||
        (row === 6 && column === last) ||
        (row === last && column === 6);
      if (!isCorner) {
        squares(out, row, column, 2, [0, 2]);
      }
    }
  }
  writeFormat(out, () => false);
  writeVersion(out, version);
  // With their light edge, over the format's place, which ends there.
  for (const [row, column] of [
    [3, 3],
    [3, size - 4],
    [size - 4, 3],
  ]) {
    squares(out, row, column, 4, [0, 1, 3]);
  }
  return out;
}

/**
 * Squares around a module, dark at some distances from it.
 *
 * @param {Modules} out
 * @param {number} row
 * @param {number} column
 * @param {number} reach
 * @param {number[]} dark
 */
function squares(out, row, column, reach, dark) {
  for (let i = -reach; i <= reach; i++) {
    for (let j = -reach; j <= reach; j++) {
      if (out[row + i]?.[column + j] !== undefined) {
        const far = Math.max(Math.abs(i), Math.abs(j));
        out[row + i][column + j] = dark.includes(far);
      }
    }
  }
}

/** The rows and columns of the small squares. @param {number} version */
function alignedIn(version) {
  if (version === 1) {
    return [];
  }
  const count = Math.floor(version / 7) + 2;
  const last = sizeOf(version) - 7;
  const step = Math.ceil((last - 6) / (count - 1) / 2) * 2;
  return [
    6,
    ...Array.from({ length: count - 1 }, (_, i) => last - i * step).reverse(),
  ];
}

/**
 * A number with the remainder that corrects it behind it.
 *
 * @param {number} value
 * @param {number} divisor of so many bits more
 * @param {number} bits
 */
function corrected(value, divisor, bits) {
  let rest = value;
  for (let i = 0; i < bits; i++) {
    rest = (rest << 1) ^ ((rest >> (bits - 1)) * divisor);
  }
  return (value << bits) | rest;
}

/** The level and the mask, as they stand there. @param {number} mask */
const formatOf = (mask) => corrected((LEVEL_M << 3) | mask, 0x537, 10) ^ 0x5412;

/**
 * The 15 bits of the format, twice.
 *
 * @param {Modules} out
 * @param {(bit: number) => boolean} isDark the last bit is 0
 */
function writeFormat(out, isDark) {
  const size = out.length;
  for (let i = 0; i < 15; i++) {
    const dark = isDark(i);
    // Down beside the first corner and back to its left, not on the lines.
    if (i < 8) {
      out[i < 6 ? i : i + 1][8] = dark;
      out[8][size - 1 - i] = dark;
    } else {
      out[8][i === 8 ? 7 : 14 - i] = dark;
      out[size - 15 + i][8] = dark;
    }
  }
  out[size - 8][8] = true;
}

/**
 * The 18 bits of the version, twice, from the seventh on.
 *
 * @param {Modules} out
 * @param {number} version
 */
function writeVersion(out, version) {
  if (version < 7) {
    return;
  }
  const bits = corrected(version, 0x1f25, 12);
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >> i) & 1) === 1;
    const [near, far] = [Math.floor(i / 3), out.length - 11 + (i % 3)];
    out[near][far] = dark;
    out[far][near] = dark;
  }
}

/**
 * The bits in the room the patterns leave: in pairs of columns from the right,
 * up and down in turn, without the column of the line.
 *
 * @param {Modules} blank
 * @param {number[]} bytes
 * @returns {boolean[][]} light where the patterns are
 */
function withData(blank, bytes) {
  const size = blank.length;
  const bits = bytes.flatMap((byte) => bitsOf(byte, 8));
  const out = blank.map((row) => row.map(() => false));
  let at = 0;
  let isUp = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) {
      right--;
    }
    for (let i = 0; i < size; i++) {
      const row = isUp ? size - 1 - i : i;
      for (const column of [right, right - 1]) {
        if (blank[row][column] === null) {
          out[row][column] = bits[at] === 1;
          at++;
        }
      }
    }
    isUp = !isUp;
  }
  return out;
}

/**
 * The code with a mask over its data.
 *
 * @param {Modules} blank
 * @param {boolean[][]} data
 * @param {number} mask
 * @param {(row: number, column: number) => boolean} isTurned
 */
function finished(blank, data, mask, isTurned) {
  const format = formatOf(mask);
  const out = blank.map((modules, row) =>
    modules.map(
      (one, column) => one ?? data[row][column] !== isTurned(row, column),
    ),
  );
  writeFormat(out, (bit) => ((format >> bit) & 1) === 1);
  return out;
}

// ---- Which mask

/** What looks like a corner's square in a line, with its light edge. */
const LIKE_CORNER = [
  [true, false, true, true, true, false, true, false, false, false, false],
  [false, false, false, false, true, false, true, true, true, false, true],
];

/**
 * How hard a code is to read: by its long lines and squares of one colour, by
 * what looks like a corner, and by more of one colour than of the other.
 *
 * @param {boolean[][]} modules
 */
function costOf(modules) {
  const columns = modules.map((_, i) => modules.map((row) => row[i]));
  const lines = [...modules, ...columns];
  let cost = lines.reduce((sum, line) => sum + costOfLine(line), 0);
  let dark = 0;
  modules.forEach((row, i) =>
    row.forEach((one, j) => {
      dark += one ? 1 : 0;
      const isSquare =
        i > 0 &&
        j > 0 &&
        [row[j - 1], modules[i - 1][j], modules[i - 1][j - 1]].every(
          (other) => other === one,
        );
      cost += isSquare ? 3 : 0;
    }),
  );
  const share = dark / modules.length ** 2;
  return cost + Math.floor(Math.abs(share - 0.5) * 20) * 10;
}

/** @param {boolean[]} line */
function costOfLine(line) {
  let cost = 0;
  let run = 0;
  line.forEach((one, i) => {
    run = one === line[i - 1] ? run + 1 : 1;
    cost += run === 5 ? 3 : run > 5 ? 1 : 0;
    for (const like of LIKE_CORNER) {
      cost += like.every((other, k) => line[i + k] === other) ? 40 : 0;
    }
  });
  return cost;
}
