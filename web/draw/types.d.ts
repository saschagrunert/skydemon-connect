// What the parts of the drawing hand each other, see ../draw.js. What it
// draws, a flight and its choices, is of ../planner.d.ts.

import type {
  Choice,
  DrawnAir,
  Flight,
  Ground,
  PartialPicks,
  Question,
  Space,
  SpaceKind,
  Spaces,
} from "../planner.d.ts";

/**
 * What the drawing compares: a question of the flight's, or "departure", when
 * it leaves in the forecast that it is counted in.
 */
export type Asked = Question | "departure";

/**
 * What is picked, with the departure as Choice.id has it, which is none of the
 * picks the Go part takes: undefined for the one that is counted.
 */
export interface DrawnPicks extends PartialPicks {
  departure?: string;
}

/** A flight with its choices: the page adds the call, see Flight. */
export interface DrawnFlight extends Omit<Flight, "questions"> {
  /** Flight.questions, and that of the departure where there is a forecast. */
  questions: Asked[];
  /** The time whose wind the choices are in, null for still air. */
  windOf: string | null;
  /** The pilot's currency, e.g. "EUR", "" for none said. */
  currency: string;
  /**
   * The rows of a question, the other picks kept. The same picks give the
   * same choices, with the same paths, until the flight itself changes. They
   * are in the wind of the departure picked, those of "departure" each in that
   * of its own.
   */
  choices(question: Asked, picks: DrawnPicks): Choice[];
  /** The ground along the route picked, empty as long as nobody knows it. */
  ground(picks: DrawnPicks): Ground;
  /** The night and the clouds behind so many minutes of the flight picked. */
  air(picks: DrawnPicks, minutes: number): DrawnAir;
  /**
   * The airspace on the way of the flight picked, with which of it is active,
   * as far as that was got for it: isPlain is without that, to compare it with
   * others of which it wasn't.
   */
  spaces(picks: DrawnPicks, isPlain?: boolean): DrawnSpaces;
  /** The areas of the NOTAMs on its way, as far as they were got for it. */
  notams(picks: DrawnPicks): DrawnSpace[];
  /**
   * The ceilings reported at the start and the end, ft above each, null for
   * none, or for one nobody knows.
   */
  ceilings(): [number | null, number | null];
}

/**
 * What is drawn of an airspace, or of the area of a NOTAM, whose number is its
 * name: with it goes a word of how sure its outline is.
 */
export interface DrawnSpace extends Omit<Space, "kind"> {
  kind: SpaceKind | "NOTAM";
  /** Whether only the large profile has room for it. */
  isQuiet?: boolean;
  /** Whether it is but a circle around what the NOTAM is of. */
  isAbout?: boolean;
  /** Whether, or when, it is active for the flight, e.g. "not active then". */
  told?: string;
  /** Whether it isn't active as the flight is there. */
  isOff?: boolean;
}

/** The airspace on the way, with the areas of its NOTAMs. */
export interface DrawnSpaces extends Omit<Spaces, "spaces"> {
  spaces: DrawnSpace[];
}

/** What the page may want of the drawing, see mount. */
export interface Options {
  /** The question to begin with, else the flight's first. */
  question?: Asked;
  /** What is picked, else all as planned. */
  picks?: DrawnPicks;
  /** Another choice was picked. */
  onPick?(question: Asked, id: string): void;
  /** Another question was asked. */
  onQuestion?(question: Asked): void;
  /** A place is read out, or none any more. */
  onProbe?(place: Place | null): void;
  /**
   * Makes the page's field that opens another file to compare with, called
   * so: it lies over the drawing's button for that. Without it there is none.
   */
  adds?(label: string): HTMLElement;
  /** Opens the flight large: without it there is no button for that. */
  onOpen?(): void;
  /** Whether a finger points, not a mouse, else as the device says. */
  touch?: boolean;
  /** Whether nothing moves, else as the reader's system says. */
  still?: boolean;
}

/** What mount gives the page. */
export interface Drawing {
  /** Shows another flight, question or pick. Picks not given stay. */
  update(change: {
    flight?: DrawnFlight;
    question?: Asked;
    picks?: DrawnPicks;
  }): void;
  /**
   * Asks for the flight's ground, its airspace and its ceilings again, once more
   * of them is known.
   */
  updateGround(): void;
  /** Reads out the place so many NM after the start, null for none. */
  probe(nm: number | null): void;
  /** How high it is, in px. */
  readonly height: number;
  /** How to read its figures, where it has no room to say so, else "". */
  readonly unsaid: string;
  /** Takes it out of the page. */
  destroy(): void;
}

/** A picture of a weight and balance envelope, before it is in the page. */
export interface Picture {
  /** What a screen reader says of it. */
  label: string;
  elements: Element[];
  /** By the width it was drawn for. */
  height: number;
}

/** A place along the flight, read out. */
export interface Place {
  nm: number;
  ft: number;
  /** Minutes after the start, null where the aircraft isn't known. */
  min: number | null;
  /** The usable fuel left, null also where nobody knows what there was. */
  left: number | null;
  toGo: number;
  /** The id of the point it is at, null for none. */
  point: string | null;
}

/** Words, of which some may be bold or a warning. */
export type Words = string | Span[];

export interface Span {
  text: string;
  /**
   * "warning" is the amber triangle before what to look at, "bad" the red
   * cross before what isn't enough, "open" the ring before what is only to
   * know, "clear" the words of each, in the text's own colour, "" as the
   * words around.
   */
  as: "" | "bold" | "warning" | "bad" | "open" | "clear";
}

export type Phase = "climb" | "cruise" | "descent";

/** A part of the flight in one phase, a block of the drawing. */
export interface Block {
  phase: Phase;
  /** Minutes after the start. */
  from: number;
  to: number;
  /** The fuel it burns, and how much that is an hour. */
  fuel: number;
  burn: number;
}

/** A part of the flight at one altitude. */
export interface Level {
  ft: number;
  /** Minutes after the start, or NM where the aircraft isn't known. */
  from: number;
  to: number;
}

/** What is shown: a question's choices, the pick and the plan. */
export interface Scene {
  question: Asked;
  list: Choice[];
  pick: Choice;
  /**
   * The flight with all questions as planned, which every difference is
   * measured by. With another question's pick it is none of list.
   */
  plan: Choice;
  /** The lines beside the pick's: the choices not picked, and the plan. */
  others: Choice[];
  /** See DrawnFlight.windOf. */
  windOf: string | null;
  /** Whether the flight's times are in hours, see isInHours. */
  inHours: boolean;
  /** How costs are written, null where there are none, see moneyOf. */
  money: Money | null;
  /**
   * The picks the list is of, and DrawnFlight.ground, which says with them
   * which of its choices are low above the ground: see isLow.
   */
  picks: DrawnPicks;
  ground: DrawnFlight["ground"];
}

/** How the costs of a flight are written: all alike. */
export interface Money {
  /** See DrawnFlight.currency. */
  currency: string;
  /** Whether to whole units, as from 100 on, else to hundredths. */
  whole: boolean;
}

/**
 * Where everything stands. All lengths are for a text size of 16 px: the
 * drawing is as many times larger as the reader's text is, see textScale.
 */
export interface Frame {
  /**
   * "rows", one for each choice on the flight's clock, "keys" where there
   * is no width for them, "blank" where the aircraft isn't known.
   */
  form: "rows" | "keys" | "blank";
  scale: number;
  width: number;
  height: number;
  /** The size of the words, and of the quiet ones. */
  size: number;
  small: number;
  /** The start and the space right of the clock, px. */
  left: number;
  right: number;
  /** The minutes across, or NM where the aircraft isn't known: see spanOf. */
  span: number;
  /** Scene.inHours. */
  inHours: boolean;
  /** px a minute, or a NM. */
  scaleX: number;
  /** px a foot, above base, how high the fields stand over their clock. */
  scaleY: number;
  base: number;
  clear: number;
  /** The highest altitude drawn, ft. */
  top: number;
  /** The clock's axis, the names below it, the flags' words above. */
  axis: number;
  names: number;
  /** The line of the winds below the names, null without a forecast. */
  wind: number | null;
  flag: number;
  /** Where the sky begins, below the flags or the control. */
  sky: number;
  /**
   * The control, the width of its questions, once it is there, and whether
   * they stand below each other, two and two.
   */
  ask: { y: number; height: number; width: number; wraps: boolean };
  /**
   * The baseline of the sentence, and of the words at the foot, and how
   * many lines each of them may have.
   */
  say: number;
  foot: number;
  lines: number;
  /** The choices: their top, and what the form has of them. */
  options: number;
  rows: RowsFrame | null;
  keys: KeysFrame | null;
  /** Null also where there is only one choice. */
  blank: { columns: number; width: number; gap: number; height: number } | null;
  /** The strip with the pick's blocks, above the keys. */
  strip: { y: number; height: number; words: number } | null;
  /** px of a block's height for 1 of its burn. */
  thick: number;
  /** The place of a minute, or a NM. */
  x(minutes: number): number;
  /** The place of an altitude. */
  y(ft: number): number;
}

/** What of a Frame the sky goes by: its places, and where it ends. */
export type Sky = Pick<Frame, "form" | "span" | "x" | "y" | "sky" | "axis">;

export interface RowsFrame {
  /** The field the rows stand in, as high whatever is asked. */
  field: { y: number; height: number };
  /** The height of a row, and of what marks the pick in it. */
  pitch: number;
  slab: number;
  /** Which of the forms of the second line has room. */
  sub: number;
  /** The width of the names' column. */
  name: number;
  /** The column of the wind, null in still air. */
  wind: { left: number; right: number } | null;
  /** The right edges of the columns. */
  time: number;
  trip: number;
  difference: number;
  /** The right edges of the cost and its difference, the same one where that
   * has no room, null without costs. */
  cost: { figure: number; difference: number } | null;
  /** The left edge of the warnings, null where a note is a second line. */
  warning: number | null;
  /** What stands there, or in the second line on the right, "" for nothing. */
  note(choice: Choice): Words;
}

export interface KeysFrame {
  form: KeyForm;
  /** The height of a key. */
  height: number;
  /** The lines of keys, 1 where all stand side by side. */
  lines: number;
}

/** How a key looks, by what has to fit into it, see keyForm. */
export interface KeyForm {
  columns: number;
  width: number;
  /** The space between two keys, and that left and right of the words. */
  gap: number;
  pad: number;
  size: number;
  /** Whether time and fuel stand below each other. */
  stacked: boolean;
  /** Whether the space before a unit is narrower, for the smallest keys. */
  close: boolean;
  /**
   * Where the second line stands: beside the name, below it, or "split",
   * its first half beside the name, the other in the last line.
   */
  sub: "beside" | "below" | "split" | "none";
  /** Which of its forms has room. */
  subForm: number;
  /** Where the facts stand: the first one beside the difference, or below. */
  facts: "beside" | "below" | "none";
  /** Which of the forms of each has room. */
  leftForm: number;
  massForm: number;
  /** What the planned one is called: "plan" where there is little room. */
  tag: string;
  /** Whether a warning has a line of its own. */
  warned: boolean;
  /** Whether there is room for "kt" behind the wind. */
  windUnit: boolean;
  /** Whether there is room for the currency before a cost. */
  costUnit: boolean;
  /** Whether there is room for how that compares, beside it. */
  costMore: boolean;
  /** Without the line of the costs, see placeKeys. */
  height: number;
}

/** The flight's line and blocks as drawn, also on their way to others. */
export interface Shape {
  /** The px a minute they are for, and where the first one is, px. */
  scaleX: number;
  left: number;
  /** Minutes and feet. */
  line: [number, number][];
  strip: Block[];
  /** The minute the fuel ends, that of the end where it lasts. */
  dry: number;
  end: number;
}

/** What is read out: the place, and the words for it. */
export interface Reading {
  x: number;
  y: number;
  /** The index of the point it is at, -1 for none. */
  at: number;
  words: Words[];
  place: Place;
}

/** The edges of a word, a symbol or a room. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The box of a word, with its baseline. */
export interface WordBox extends Box {
  base: number;
  /** Whether it is the name of another choice's line. */
  names?: boolean;
}

/** The weather at an airport on a map, as FieldSky has its state. */
export interface WayMark {
  /** As shares of the map. */
  x: number;
  y: number;
  /** The airport's code. */
  id: string;
  state: "fine" | "look" | "unknown";
  /** Whether it is an airfield of the flight, which has its own symbol. */
  isOwn: boolean;
}

/** The area of a NOTAM on a map. */
export interface WayArea {
  /** That of the NOTAM. */
  id: string;
  /**
   * Its outlines, each with those of the holes in it behind: their corners as
   * shares of the map.
   */
  polygons: { x: number; y: number }[][][];
  /** Whether it is one to look at. */
  isLook: boolean;
  /** Whether it is but a circle around what the NOTAM is of. */
  isAbout: boolean;
}

/** An area or a route of the GAFOR on a map. */
export interface WayGafor {
  /** Its country and number. */
  id: string;
  nr: string;
  /** How one can fly there by sight, e.g. "D1". */
  class: string;
  isArea: boolean;
  /** Its outline, or its way, as shares of the map. */
  corners: { x: number; y: number }[];
}

export interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** A line of another choice: a word may cut it, at a cost. */
export interface Hairline extends Line {
  cost: number;
  choice: Choice;
}

/** A place for a word in the sky, and what is against it. */
export interface Candidate {
  cost: number;
  x: number;
  y: number;
  words: string;
  anchor: "start" | "middle" | "end";
  /** The line from the word to what it is of, where it stands away. */
  leader?: Line;
}

/** The name of a point below the clock. */
export interface PointName {
  /** The point's index. */
  at: number;
  words: string;
  quiet: boolean;
  /** Its middle and half its width, px. */
  x: number;
  half: number;
}
