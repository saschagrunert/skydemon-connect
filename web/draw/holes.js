// What a tile of the chart has nothing of. Its server answers with a clear
// picture where it has none, and in the ground's, which can't be clear, what is
// beyond the last country of the chart is black.

/** The side of a square that is all black only beyond the chart, px. */
const SQUARE = 16;
/** How light black is at most in there, and at the edge of it. */
const [BLACK, EDGE] = [16, 48];

/**
 * Clears what is beyond the chart, in the pixels of a tile: red, green, blue
 * and alpha of each. Words are black, too, but nowhere as wide as a square.
 *
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @returns {"whole" | "cut" | "empty"} what is left of it
 */
export function clearBeyond(data, width) {
  const height = data.length / 4 / width;
  /** @type {(at: number, most: number) => boolean} */
  const isDark = (at, most) =>
    data[at * 4 + 3] === 255 &&
    data[at * 4] < most &&
    data[at * 4 + 1] < most &&
    data[at * 4 + 2] < most;
  /** @type {number[]} */
  const found = [];
  for (let top = 0; top + SQUARE <= height; top += SQUARE) {
    for (let left = 0; left + SQUARE <= width; left += SQUARE) {
      if (isSquare(left, top)) {
        found.push(top * width + left);
      }
    }
  }
  const isCut = found.length > 0;
  // From there on to all that touches it.
  while (found.length > 0) {
    const at = /** @type {number} */ (found.pop());
    if (!isDark(at, EDGE)) {
      continue;
    }
    data[at * 4 + 3] = 0;
    const x = at % width;
    if (x > 0) {
      found.push(at - 1);
    }
    if (x < width - 1) {
      found.push(at + 1);
    }
    if (at >= width) {
      found.push(at - width);
    }
    if (at + width < width * height) {
      found.push(at + width);
    }
  }
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 0) {
      return isCut ? "cut" : "whole";
    }
  }
  return "empty";

  /**
   * @param {number} left
   * @param {number} top
   */
  function isSquare(left, top) {
    for (let y = top; y < top + SQUARE; y++) {
      for (let x = left; x < left + SQUARE; x++) {
        if (!isDark(y * width + x, BLACK)) {
          return false;
        }
      }
    }
    return true;
  }
}

/** What pictures are read with, one after the other: each new one takes 1 MB. */
let reader = /** @type {CanvasRenderingContext2D | null} */ (null);

/**
 * A picture of the chart as it is to be seen: itself, one without what is
 * beyond the chart, or null for nothing.
 *
 * @param {HTMLImageElement} image
 * @returns {HTMLElement | null}
 */
export function withoutBeyond(image) {
  const { naturalWidth: width, naturalHeight: height } = image;
  reader ??= penOf(width, height, { willReadFrequently: true });
  if (!reader) {
    return image;
  }
  // It is clear again by that, too.
  Object.assign(reader.canvas, { width, height });
  reader.drawImage(image, 0, 0);
  const pixels = reader.getImageData(0, 0, width, height);
  const left = clearBeyond(pixels.data, width);
  if (left === "cut") {
    const pen = penOf(width, height);
    pen?.putImageData(pixels, 0, 0);
    return pen?.canvas ?? null;
  }
  return left === "whole" ? image : null;
}

/**
 * @param {number} width
 * @param {number} height
 * @param {CanvasRenderingContext2DSettings} [settings]
 */
function penOf(width, height, settings) {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  return canvas.getContext("2d", settings);
}
