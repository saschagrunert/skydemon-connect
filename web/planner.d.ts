// What the planner's page asks of its Go part and gets back: the types of
// internal/webplan, which has one struct of the same name and keys for
// each interface here. TestContract compares the two, tsc checks the
// page's scripts against this file.
//
// Once cmd/web's WebAssembly has started there is one global, planner,
// with one function, call: a name, an argument as JSON and, for some, the
// bytes of a file go in, JSON and, for some, the bytes of a file come out,
// at once, without a promise. Which names there are, with what each takes
// and gives, is in Calls.
//
// What holds for all of it:
//
// - Every key is always there. What isn't known is null, never 0 or "",
//   where the type says "| null". A list is never null, but may be empty.
// - Numbers are numbers, in the unit the field or its type names, rounded
//   as they are shown: minutes and kg whole, fuel to a tenth of its unit,
//   distances to a tenth of a NM. The parts of a sum are rounded so that
//   they add up to the rounded sum. Only a path and a map have them finer.
// - Lever arms are mm behind SkyDemon's datum, below 0 for ahead of it, so
//   the aircraft's nose is to the left of its tail.
// - Altitudes are feet, also for flight levels: FL90 is 9000.
// - A flight starts with the takeoff: its minutes, its fuel burned and its
//   line are from there on, on the fuel that SkyDemon's taxi fuel leaves,
//   as in the EFB app.
// - Times of day are Unix milliseconds, as Date.now() has them. Go has no
//   clock: a call that needs the time takes it as now.
// - An id is made by Go for Go: give it back as it is, show the name.
// - Text is in English and to be set as text, never as HTML: names come
//   from the pilot's files.
// - The page writes the sentences. The ones Go gives, a Note's text and
//   the names of choices, are the ones SkyDemonConnect has too, or depend
//   on more than the page is told.
// - Go keeps the opened files, the kept aircraft, the forecasts, the METARs
//   and the TAFs in memory only: the page stores what it wants to have after
//   a reload, see Kept, Winds and ReportRead.

/** The one global. */
export interface Planner {
  /**
   * Answers name, one of Calls: arg is its argument as JSON, "{}" for
   * none, bytes a file's content, which is copied, not kept. It never
   * throws: a failure is a Problem.
   */
  call(name: string, arg: string, bytes?: Uint8Array): RawAnswer;
}

/** What call returns, before JSON.parse. */
export interface RawAnswer {
  /** The call's answer, or { "error": Problem }. */
  json: string;
  /** The file's content, of the calls that make one, else missing. */
  bytes?: Uint8Array;
}

/**
 * The calls by name: what each takes and gives. "bytes in" is a third
 * argument, "bytes out" are in the answer beside the JSON.
 */
export interface Calls {
  /** What this planner is. */
  version: { arg: None; answer: Version };

  // The pilot's files.
  /**
   * Opens a file, bytes in: a SkyDemon route (.flightplan), a SkyDemon
   * aircraft (.aircraft) or a SimBrief plan saved as a file (JSON or XML),
   * told apart by the content, not by the name. The same content twice is
   * one file, and so is a SimBrief plan asked for again. A file that only
   * names points, SkyDemon's .gpx, .fpl and .gfp of a route and its user
   * waypoints, isn't open after it, see Opened.names. Problems: empty,
   * too-large, not-skydemon, damaged, no-route, no-names, and
   * simbriefAnswer's of a saved answer.
   */
  open: { arg: OpenArg; answer: Opened };
  /** Closes a file, and with it its flights. Problem: gone. */
  close: { arg: FileArg; answer: Listing };
  /** All that is open and kept. */
  list: { arg: None; answer: Listing };
  /**
   * Keeps an aircraft of an open file, bytes out: a whole .aircraft file
   * for the page to store. One of the same name and registration kept
   * before is replaced, see Aircraft.kept, whose "other" the page asks
   * about first. Problem: gone.
   */
  keep: { arg: AircraftArg; answer: Kept };
  /**
   * Takes back an aircraft the page stored, bytes in, after loading and
   * before the first open. Problems: empty, too-large, not-skydemon,
   * damaged.
   */
  restore: { arg: RestoreArg; answer: Kept };
  /**
   * A zip of the aircraft kept and of what the pilot typed in, bytes out: what
   * isn't valid of that is left out.
   */
  backup: { arg: BackupArg; answer: Backup };
  /**
   * What a backup holds, bytes in: nothing changes. Problems: not-skydemon for
   * another file, too-large, and damaged, also for a backup of a later page.
   */
  readBackup: { arg: None; answer: Backup };
  /**
   * Keeps the aircraft of a backup, bytes in, each in the place of its other
   * version, as restore does: the page stores them, as keep gives them. What the
   * pilot typed in it leaves to the page. Problems: as readBackup's.
   */
  restoreBackup: { arg: None; answer: Restored };
  /** Forgets a kept aircraft: the page removes its bytes. Problem: gone. */
  forget: { arg: AircraftArg; answer: Listing };
  /**
   * The names of points known, of the files that name some and of the idents
   * of SimBrief plans, for the page to store: some hundred, the newest, and
   * the pilot's own waypoints.
   */
  names: { arg: None; answer: Names };
  /**
   * Knows these names, as names gave them, instead of all others: after
   * loading, and none for the example.
   */
  remember: { arg: Names; answer: Listing };
  /**
   * Takes the pilot's own distances, runways, rates, prices, powers and minima,
   * instead of those it had: after loading and on each change. An entry that
   * can't be one is left out. A SimBrief plan open keeps the powers it was
   * opened with.
   */
  mine: { arg: Mine; answer: None };
  /**
   * The flight as picked as a file for SkyDemon, bytes out. As opened,
   * with nothing picked, it is the pilot's file byte for byte, and so it is
   * with only another route picked that a file has alone or opens with.
   * Else one of several routes of a file is alone in it. The air makes no
   * difference to it. Problems: gone, changed.
   */
  skydemon: { arg: FlightArg; answer: SkyDemonFile };
  /**
   * The flight, or its trip, as picked to send as a link, bytes out: a zip of
   * what skydemon makes, but of one route alone and with its aircraft where
   * that is known, without its checklists, which open puts back where the
   * aircraft is, and of a .gpx with the names of its points that no other
   * device knows. The routes of a trip are in one file where their aircraft is
   * the same, else each in its own, and the zip's comment is which of them is
   * of the flight, from 1. The air makes no difference to it. Problems: gone,
   * and changed, also for a trip whose files wouldn't open as this trip.
   */
  send: { arg: SendArg; answer: SentFlight };
  /**
   * The way back of the flight as picked, see Flight.offersBack, as a file for
   * open, bytes out: its route the other way around, without SID, STAR and
   * alternate, its flight levels those of the other direction. Another
   * aircraft picked isn't in it, nor its power: the page picks these for it,
   * too. Problems: gone, changed.
   */
  wayBack: { arg: WayBackArg; answer: WayBackFile };
  /**
   * What a route as text says, as Navigraph Charts has one or a flight plan:
   * which points the page knows, and which words it doesn't. None without the
   * airports, but for positions.
   */
  routeText: { arg: RouteTextArg; answer: RouteText };
  /**
   * The points that the word at the cursor may become, while a route is typed as
   * text, each such that routeText reads it then: none for less than 2
   * characters, within a word, and for a word that is the only one already.
   */
  suggest: { arg: SuggestArg; answer: Suggestions };
  /**
   * The route of a text as a file for open, in an aircraft, bytes out: VFR, with
   * all of the aircraft in it, its power picked last and its usual load, by the
   * points that are known, at the altitudes the text has. Without one all of it
   * is at the lowest cruising level of its direction that is 1,000 ft above the
   * ground within 5 NM and 2,000 ft above the airfields. Two points alone are a
   * direct line. Problems: gone for the aircraft, and bad-call for a text that
   * isn't whole, see RouteText, and for two points less than 2 NM apart.
   */
  paste: { arg: PasteArg; answer: PastedFile };
  /**
   * A route by other points, or at other altitudes, to show what it takes before
   * it is made. Problems: as reroute's.
   */
  sketch: { arg: RerouteArg; answer: Sketch };
  /**
   * A route as picked by other points, as a file for open, bytes out: with all
   * else of the file it is of, but without its other routes. Its ends stay, so
   * it is another route of the same flight. Problems: gone, changed, and bad-call
   * for other ends, a point of its own twice, or a SimBrief plan.
   */
  reroute: { arg: RerouteArg; answer: RerouteFile };
  /**
   * What to ask Open-Meteo for to find airfields to fly to from one: nothing is
   * sent. With files of the ground that it lacks, ask again once they are read,
   * as the flights' altitudes go by these. Problems: gone for the aircraft, and
   * bad-call for a time that can't be flown.
   */
  destinationsRequest: { arg: DestinationsArg; answer: DestinationsRequest };
  /**
   * Reads what it answered, bytes in, the one behind the other, and gives the
   * airfields that fit, each counted in the weather of then as a direct line that
   * paste makes of both codes. Nothing of it is kept. Problems: as
   * destinationsRequest's, and wind-limit, wind-refused and wind-answer for the
   * airfields' answer. Without the one of the ways it counts in still air.
   */
  destinations: { arg: DestinationsFindArg; answer: Destinations };
  /**
   * The points that may be what the pilot types, a code, a name or a position:
   * airfields, radio aids and reporting points, these also by the airfields they
   * are for, once the airports are read, and what files opened have names of.
   * Problem: bad-call, for fewer than two points.
   */
  find: { arg: FindPointsArg; answer: FoundPoints };
  /**
   * What a place on a map is that a point of a route is put at: of the points
   * find knows, but for airfields without runways, the nearest up to nm from
   * there, else that position. Its altitude is none. Problem: bad-call.
   */
  pointAt: { arg: PointAtArg; answer: RoutePoint };

  // The sums.
  /**
   * One flight as picked, with all the page shows of it. Problems: gone,
   * wind-gone.
   */
  plan: { arg: FlightArg; answer: Plan };
  /**
   * The rows of one question, the other picks kept, all in one air.
   * Problems: gone, wind-gone.
   */
  choices: { arg: ChoicesArg; answer: Choices };
  /**
   * Departures around one, each in the same forecast with the wind, the
   * runways and the weather of then. Problems: gone, wind-gone.
   */
  hours: { arg: HoursArg; answer: Hours };
  /** The flights of a trip together, each as picked. Problem: gone. */
  trip: { arg: TripArg; answer: TripTotals };

  // The forecast wind.
  /**
   * What to ask Open-Meteo for, for a flight and the others of its trip:
   * nothing is sent. Problem: gone.
   */
  windsRequest: { arg: WindsRequestArg; answer: WindsRequest };
  /**
   * Reads what Open-Meteo answered, bytes in, and keeps it, with the eleven
   * got last before it, whatever files are open. Problems: wind-limit,
   * wind-refused, wind-answer, too-large.
   */
  winds: { arg: WindsArg; answer: Winds };
  /**
   * Reads what Open-Meteo answered to WindsRequest.fieldsUrl, bytes in, the air
   * at the airfields themselves, into the forecast that came just before. A
   * failure leaves that as it is: the air of the nearest half degree counts.
   * Problems: wind-gone, bad-call, and those of winds.
   */
  fieldWinds: { arg: FieldWindsArg; answer: None };
  /**
   * Reads what metars.eu answered to one of Plan.asks, bytes in, and keeps it,
   * with the 47 others got last, whatever files are open: also that the
   * station has no such report, a 404's or an empty list's. So plan answers
   * anew. Problems: report-answer, too-large, bad-call.
   */
  report: { arg: ReportArg; answer: ReportRead };

  // SimBrief, the airports and the aircraft's page.
  /**
   * Where to ask SimBrief for a pilot's latest plan: nothing is sent.
   * Problem: simbrief-user.
   */
  simbriefRequest: { arg: SimBriefUserArg; answer: SimBriefRequest };
  /**
   * Opens what SimBrief answered, bytes in, as open does a saved one.
   * Problems: simbrief-unknown-user, simbrief-no-plan, simbrief-refused,
   * simbrief-answer, too-large.
   */
  simbriefAnswer: { arg: SimBriefAnswerArg; answer: Opened };
  /**
   * The link that opens SimBrief's dispatch page with the flight as
   * picked. Problems: gone, wind-gone, link-too-long.
   */
  simbriefLink: { arg: SimBriefLinkArg; answer: SimBriefLink };
  /**
   * The flight as picked as an ICAO flight plan, and VATSIM's form filled in
   * with it. Problems: gone, wind-gone, no-callsign.
   */
  flightPlan: { arg: SimBriefLinkArg; answer: FlightPlan };
  /** The flight's route for Navigraph Charts. Problem: gone. */
  chartsRoute: { arg: GroundArg; answer: ChartsRoute };
  /** The flight's route alone, as a text for routeText. Problem: gone. */
  shortRoute: { arg: GroundArg; answer: ShortRoute };
  /**
   * Reads a file of airports, bytes in, see internal/webplan's
   * airports.go: the page's own after the first drawing, or the example's
   * with the example. It replaces the one read before. Then codes, names
   * and elevations are known, so list, plan and choices answer anew.
   * Problem: damaged.
   */
  airports: { arg: None; answer: AirportsRead };
  /**
   * Reads GeoNames' places, bytes in: places.bin.gz beside the page, 3 MB,
   * which only a list with Listing.towns needs, or what is in it, which
   * takes half the time. Then the towns near one have its name, so list,
   * plan and choices answer anew. Problem: damaged.
   */
  towns: { arg: None; answer: Listing };
  /**
   * Reads a file of the folder terrain beside the page, bytes in, gzipped or
   * not: one of PlanTerrain.files. It is kept beside those read before, and
   * plan answers anew. Problem: damaged.
   */
  terrain: { arg: None; answer: None };
  /** The ground along a flight, once its files are read. Problem: gone. */
  ground: { arg: GroundArg; answer: Ground };
  /** Where to ask for NOTAMs for a flight. Problem: gone. */
  notamWay: { arg: GroundArg; answer: NotamWay };
  /**
   * Where the way of a flight goes through areas of NOTAMs. Problems: gone,
   * wind-gone.
   */
  notamSpaces: { arg: NotamSpacesArg; answer: NotamSpaces };
  /**
   * Reads a file of the folder airspace beside the page, bytes in, gzipped or
   * not: one of Spaces.files. It is kept beside those read before. Problem:
   * damaged.
   */
  airspace: { arg: None; answer: None };
  /** The airspace on the way of a flight. Problems: gone, wind-gone. */
  spaces: { arg: SpacesArg; answer: Spaces };
  /**
   * Reads a file of the folder peaks beside the page, bytes in, gzipped or not:
   * one of PeakNames.files. It is kept beside those read before. Problem:
   * damaged.
   */
  peaks: { arg: None; answer: None };
  /** What the high ground along a flight is called. Problem: gone. */
  peakNames: { arg: GroundArg; answer: PeakNames };
  /** A small map of a flight's routes. Problem: gone. */
  map: { arg: MapArg; answer: RouteMap };
  /**
   * The night, the clouds and 0 °C on the way of a flight, for its drawing.
   * Problems: gone, wind-gone.
   */
  drawnAir: { arg: DrawnAirArg; answer: DrawnAir };
  /**
   * An aircraft in SkyDemon beside the one of a SimBrief plan. Problem:
   * gone.
   */
  aircraft: { arg: AircraftPageArg; answer: AircraftPage };
  /**
   * An aircraft for SkyDemon made of a SimBrief plan, for the simulator,
   * bytes out: an .aircraft file. Problems: gone, no-fuel-flow.
   */
  starter: { arg: FileArg; answer: Starter };
}

/** No argument: {}. */
export interface None {}

export interface OpenArg {
  /** The file's name with its extension, for the page's lists. */
  name: string;
}

export interface FileArg {
  /** OpenFile.id. */
  file: string;
}

export interface AircraftArg {
  /** Aircraft.id. */
  aircraft: string;
}

export interface RestoreArg {
  /** The name the page stored it under, Kept.name. */
  name: string;
}

export interface FlightArg {
  /** Flight.id. */
  flight: string;
  /** What is picked. {} is as planned. */
  picks: PartialPicks;
  /** What is picked for its airfields, null for nothing: of use to plan. */
  fields: FieldPicks | null;
  /**
   * TripFlight.takeoffKg of a flight that goes on with what the one before it
   * left, null for none: Plan.fields count it where it is more than
   * Weight.takeoffKg, and say so in Sums.assumed. Of use to plan.
   */
  goingOnKg: number | null;
  /** The wind it is counted in, null for still air. */
  air: Air | null;
  /** The time, for plan's note that a SimBrief plan is old, "age". */
  now: number;
}

export interface WayBackArg {
  /** Flight.id. */
  flight: string;
  /** What is picked. {} is as planned. */
  picks: PartialPicks;
  /**
   * When the flight leaves, null for no time: the way back leaves half an hour
   * after it lands in still air.
   */
  departure: number | null;
}

export interface RouteTextArg {
  /** E.g. "EDKB EDFE", "EDKB DCT 503338N0071029E DCT EDFE", or a flight plan. */
  text: string;
}

export interface SuggestArg {
  /** What of the text is before the cursor, and what is behind it. */
  before: string;
  after: string;
  /**
   * The country the browser is in, as ISO 3166-1 has it, "" for not known: for the
   * first point where no flight says what is near.
   */
  country: string;
}

export interface PasteArg {
  /** As RouteTextArg.text. */
  text: string;
  /** Aircraft.id, "" for a ready-made one. */
  aircraft: string;
  /** The name of that, as in its file, e.g. "Cessna 172S (sim only)", else "". */
  ready: string;
}

export interface RerouteArg {
  /** Flight.id. */
  flight: string;
  /** What is picked. {} is as planned. */
  picks: PartialPicks;
  /** Where it goes by, [] for the route's own points, which only sketch takes. */
  points: RoutePoint[];
}

/** A point of a route to change. */
export interface RoutePoint {
  /** Which of the route's points it is, from 0, null for one put in. */
  own: number | null;
  lat: number;
  lon: number;
  kind: PointKind;
  /** As PlanPoint has these. */
  id: string;
  coded: boolean;
  name: string;
  /**
   * The altitude of the leg to it, 0 for none, as the start has: then it is that
   * of the leg before.
   */
  levelFt: number;
  /** As Leg has these. */
  flightLevel: boolean;
  levelAtEnd: boolean;
  /** How long that leg is, NM. Nobody has to send it. */
  nm: number;
}

export interface FindPointsArg {
  /** As typed, e.g. "sgb", "Siegen" or "503338N0071029E". */
  text: string;
  /** The route it is to be put into. */
  points: RoutePoint[];
}

/** A position, and how far from it a point may be, in NM. */
export interface PointAtArg {
  lat: number;
  lon: number;
  nm: number;
}

/** What is picked for the airfields of a flight, each null for nothing. */
export interface FieldPicks {
  from: FieldPick | null;
  to: FieldPick | null;
  alternate: FieldPick | null;
}

export interface FieldPick {
  /**
   * The runway to use, EndSums.name, "" for the one Go takes. One the field
   * doesn't have is as "": Sums.why tells whether it was taken.
   */
  end: string;
  /** What is on it, "" for "dry". */
  state: RunwayState | "";
}

/** What is on a runway: "water" is standing water, or slush. */
export type RunwayState = "dry" | "wet" | "water" | "wetsnow" | "drysnow";

/**
 * What a runway is made of: "paved" is one of which that is all that is
 * known, "" not known. All but the first three count as grass.
 */
export type RunwaySurface =
  | "asphalt"
  | "concrete"
  | "paved"
  | "grass"
  | "gravel"
  | "earth"
  | "sand"
  | "snow"
  | "ice"
  | "";

/**
 * The air of a flight: a forecast, and when the flight leaves. It has to be
 * for all of the flight, whatever is picked, from its departure on, else
 * the problem is wind-gone: windsRequest says which one is.
 */
export interface Air {
  /** Winds.id. */
  winds: string;
  /** The off-block time, also taken as that of the takeoff. */
  departure: number;
}

export interface ChoicesArg {
  /** Flight.id. */
  flight: string;
  question: Question;
  /** The other picks; the one of question itself doesn't matter. */
  picks: PartialPicks;
  /** As in FlightArg. */
  air: Air | null;
}

export interface HoursArg {
  /** Flight.id. */
  flight: string;
  picks: PartialPicks;
  /** As in FlightArg. */
  fields: FieldPicks | null;
  goingOnKg: number | null;
  /** The forecast, and the departure the others are around. */
  air: Air;
  /** As in WindsRequestArg, for the others of its trip. */
  departures: Record<string, number>;
  /** The time: but for air's, all departures are ahead of it. */
  now: number;
}

export interface SendArg {
  /** Flight.id of the one shown. */
  flight: string;
  /** Trip.id of its trip, to send all of that, "" for the flight alone. */
  trip: string;
  /** As in TripArg. */
  picks: Record<string, PartialPicks>;
}

export interface TripArg {
  /** Trip.id. */
  trip: string;
  /**
   * The picks by Flight.id; a flight without is as planned. What is as
   * Flight.planned has it is, in the trip of a file, as that file has it at
   * that place, e.g. for a flight there twice, by two routes: see
   * TripFlight.picks.
   */
  picks: Record<string, PartialPicks>;
  /**
   * The air by Flight.id. All flights are counted in still air where one
   * has none, or one that is gone: see TripTotals.wind.
   */
  air: Record<string, Air>;
}

export interface WindsRequestArg {
  /** Flight.id. */
  flight: string;
  /**
   * The departures the pilot has set, by Flight.id: {} for none. One that
   * is past doesn't count, nor one of another flight of the trip that isn't
   * in the order flown with this flight's, where the trip is without it.
   */
  departures: Record<string, number>;
  /** The time. */
  now: number;
}

export interface WindsArg {
  /** WindsRequest.url, as asked. */
  url: string;
  /** The answer's HTTP status, e.g. 200 or 429. */
  status: number;
  /** When it came. */
  got: number;
}

export interface SimBriefUserArg {
  /** The username or the pilot ID as typed. */
  user: string;
}

export interface SimBriefAnswerArg {
  /** The answer's HTTP status, e.g. 200 or 400. */
  status: number;
}

export interface SimBriefLinkArg {
  flight: string;
  picks: PartialPicks;
  /**
   * As in FlightArg: its departure is sent in place of the route's.
   * SimBrief counts with a wind of its own.
   */
  air: Air | null;
  /** The time: a departure in the past isn't sent, see departure. */
  now: number;
}

export interface AircraftPageArg {
  /** Aircraft.id, "" for only SimBrief's. */
  aircraft: string;
  /**
   * OpenFile.id of the SimBrief plan to compare with, "" for the newest
   * open one of the aircraft's registration or type, or none.
   */
  file: string;
  /**
   * Flight.id of the flight the pilot plans, "" for none, and its picks:
   * where no SimBrief plan is compared its aircraft starts at its altitude
   * and power, another at usual ones.
   */
  flight: string;
  picks: PartialPicks;
  /**
   * What to compare it with: "simbrief" for the plan of file, another
   * Aircraft.id, "" for nothing, and null where the pilot hasn't picked:
   * the plan where there is one, else nothing. What isn't there any more
   * is as null: AircraftPage.beside tells what was taken.
   */
  beside: string | null;
  /**
   * The altitude to show the performance at, null for the first one, see
   * Performance. One that is too high is stepped down from.
   */
  levelFt: number | null;
  /** PowerFigures.name to compare two aircraft at, "" for the first one. */
  power: string;
}

/** The names of points the page keeps, the oldest first. */
export interface Names {
  names: NamedPoint[];
}

/** A point with a name. */
export interface NamedPoint {
  /** Its position, in degrees. */
  lat: number;
  lon: number;
  /**
   * Its code or ident, "" without. One without a name too is of SkyDemon's
   * .gpx, which has none for it.
   */
  ident: string;
  /** Its name in full, "" without. */
  name: string;
  /** What it is, "" where the file doesn't say. */
  kind: PointKind | "";
  /**
   * What the name is of: a file SkyDemon exported, another program's GPX,
   * whose own waypoints are of the kind "User waypoint", the pilot's own
   * waypoints in SkyDemon, or a SimBrief plan.
   */
  from: "gpx" | "fpl" | "gfp" | "other" | "own" | "simbrief";
  /**
   * Whether ident is one of a fix that SimBrief knows it by; not set for a
   * reporting point's number, e.g. VP205, which SimBrief knows too.
   */
  fix: boolean;
}

/** What the page alone has, for a backup. */
export interface BackupArg {
  /** When it is, in ms. */
  saved: number;
  /** The pilot's, "" for none. */
  currency: string;
  mine: Mine;
}

/** What a backup holds. */
export interface Backup {
  saved: number;
  /** Which nobody checked. */
  currency: string;
  mine: Mine;
  aircraft: BackedUp[];
}

/** An aircraft of a backup. */
export interface BackedUp {
  name: string;
  registration: string;
  /** Whether the page keeps it, as Aircraft.kept: "other" for another version. */
  kept: "no" | "same" | "other";
}

/** The aircraft of a backup that are kept again. */
export interface Restored {
  /** Aircraft.id of each. */
  aircraft: string[];
}

/** What the page keeps of the pilot's own, see Calls.mine. */
export interface Mine {
  /** The distances of an aircraft and its crosswind limit, one entry each. */
  distances: OwnOf[];
  /** The runway of an airfield, one entry each. */
  runways: MyRunway[];
  /** What an hour of an aircraft costs, one entry each. */
  rates: MyRate[];
  /** The price of each kind of fuel, one entry each. */
  prices: FuelPrice[];
  /** The power picked last for an aircraft, one entry each. */
  powers: MyPower[];
  /** The least weather the pilot wants, for every aircraft: one entry, or none. */
  minima: Minima[];
}

/**
 * The least weather the pilot wants at an airfield, 0 for none of their own:
 * see PlanMinima.
 */
export interface Minima {
  /** The lowest ceiling, ft above the airfield, up to 10,000. */
  ceilingFt: number;
  /** The least visibility, in metres, up to 10,000. */
  visibilityM: number;
}

/**
 * The minima that count for a flight: the pilot's own, else for VFR those of a
 * control zone, 1,500 ft and 5 km, and 0 for none by other rules.
 */
export interface PlanMinima {
  ceilingFt: number;
  visibilityM: number;
  /** Whether each is the pilot's own. */
  ownCeiling: boolean;
  ownVisibility: boolean;
}

/**
 * The power the pilot picked last for an aircraft, by the name and the
 * registration of Aircraft: the next SimBrief plan with it is planned with
 * that, where it has a cruise profile of the name.
 */
export interface MyPower {
  name: string;
  registration: string;
  /** The Choice.id. */
  power: string;
}

/**
 * What an hour of an aircraft costs the pilot, by the name and the
 * registration of Aircraft. It counts instead of SkyDemon's, see Rate. All
 * money is in the pilot's currency, which Go doesn't know.
 */
export interface MyRate {
  name: string;
  registration: string;
  /** Above 0, up to 1,000,000. */
  hourly: number;
  /** Whether the fuel is in it. */
  withFuel: boolean;
}

/** What the pilot pays for a kind of fuel. */
export interface FuelPrice {
  /** See Rate.fuel. */
  fuel: "avgas" | "mogas" | "jet" | "diesel" | "";
  /** Above 0, up to 1,000,000, for one of per. */
  price: number;
  per: "L" | "USG";
}

/** What an aircraft costs. */
export interface Rate {
  /** What an hour of flight costs: the pilot's own, else SkyDemon's, 0 for none. */
  hourly: number;
  /** Whether the fuel is in it. */
  withFuel: boolean;
  /** Whether that is the pilot's own, see Mine.rates. */
  own: boolean;
  /** SkyDemon's, 0 for none, and whether the fuel is in that. */
  skydemon: number;
  skydemonWithFuel: boolean;
  /** What it burns as SkyDemon has it, "" for one not known. */
  fuel: "avgas" | "mogas" | "jet" | "diesel" | "";
  /** The pilot's price of that, see Mine.prices, 0 for none. */
  price: number;
  per: "L" | "USG";
}

/**
 * The pilot's own distances of an aircraft, by the name and the registration
 * of Aircraft, or, for one that isn't here, of RouteAircraft. Each over 50 ft,
 * in metres, 50 to 5,000, 0 for the handbook's.
 */
export interface OwnOf {
  name: string;
  registration: string;
  takeoffM: number;
  landingM: number;
  /**
   * The most crosswind the pilot wants with it, in whole kt, 1 to 99, 0 for no
   * limit. One kept by an older version of the page is without, which is 0.
   */
  crossLimitKt: number;
}

/** A runway the pilot has typed in. */
export interface MyRunway {
  /** The airfield's, PlanField.code. */
  code: string;
  /**
   * Its number at one end, e.g. "08" or "26L": the runway of that number is
   * gone then, and both ends of this one are there. "" for not known: then it
   * is one end without a direction, "yours".
   */
  name: string;
  /** In whole metres, 50 to 5,000. */
  lengthM: number;
  /** "paved" also for asphalt and concrete, "snow" for ice, "" for not known. */
  surface: "paved" | "grass" | "snow" | "";
}

/** What a flight can be flown otherwise by. */
export type Question = "altitude" | "power" | "route" | "aircraft";

/** Each question's pick, a Choice.id: all four, as Go counted them. */
export interface Picks {
  /**
   * "planned", or in ft, as text, what the altitude of the flight's first
   * route becomes, e.g. "6500": a route of one altitude is flown at it, one of
   * several has each moved by as much.
   */
  altitude: string;
  /** The cruise profile's name, e.g. "65 %". */
  power: string;
  /** Route.id. */
  route: string;
  /** Aircraft.id, "" for a flight without a known one. */
  aircraft: string;
  /**
   * What the pilot loads otherwise than the route, null for nothing. A plan of
   * SimBrief's has SimBrief's loads.
   */
  loads: LoadPicks | null;
}

/** The fuel, the people and the baggage picked, for one aircraft's places. */
export interface LoadPicks {
  /**
   * Whose places they are, see Aircraft: another one picked has the people and
   * the baggage on its own places, as it has the route's, and its usual fuel.
   */
  name: string;
  registration: string;
  /** What is in all tanks, in Flight.fuelUnit, null as it is without. */
  fuel: number | null;
  /** All of Loading.places, empty as they are without. */
  payload: Load[];
}

/** What is picked otherwise than planned. */
export type Change = Question | "loads";

/**
 * Picks to ask for. One left out is as planned, and so is one the flight
 * doesn't have, e.g. an altitude above another aircraft's ceiling:
 * Plan.picks tells what was taken.
 */
export type PartialPicks = Partial<Picks>;

/**
 * Why a call failed. The page says it in its own words. Two failures are
 * the page's alone, as Go sends nothing: no internet, and no answer that
 * a page of another site may read.
 */
export interface Problem {
  /**
   * - "empty": the file has nothing in it.
   * - "too-large": more than max bytes, or, where that is null, more
   *   routes or points than any pilot's file has.
   * - "not-skydemon": no SkyDemon route or aircraft and no SimBrief plan.
   * - "damaged": of one of these, but it can't be read, see detail.
   * - "no-route": a SkyDemon file without a route of two points.
   * - "no-names": a file that only could name points and names none, see
   *   detail, which goes on after "it has".
   * - "gone": no such file, flight, trip or aircraft: ask list again.
   * - "changed": the file for SkyDemon read back wasn't as picked, so
   *   there is none: save the route in SkyDemon again and open it anew.
   * - "simbrief-user": no username or pilot ID.
   * - "simbrief-unknown-user": SimBrief doesn't know the user.
   * - "simbrief-no-plan": SimBrief has no plan of the user yet.
   * - "simbrief-refused": SimBrief said no otherwise, see detail.
   * - "simbrief-answer": SimBrief's answer can't be read, see detail.
   * - "link-too-long": the route is too long for SimBrief's page.
   * - "no-callsign": the aircraft has no registration for the callsign of a
   *   flight plan, or one of more than its 7 characters, see detail.
   * - "no-fuel-flow": the SimBrief plan has no fuel flow, so no aircraft
   *   is made of it.
   * - "wind-limit": Open-Meteo was asked too often from this connection.
   * - "wind-refused": Open-Meteo said no otherwise, see detail, which has
   *   its own words, 200 letters at most, or the status.
   * - "wind-answer": Open-Meteo's answer isn't what was asked for, see
   *   detail.
   * - "wind-gone": the forecast isn't here any more, or not for all of the
   *   flight: count it in still air, or ask windsRequest again.
   * - "report-answer": metars.eu's answer isn't a METAR or TAF as asked for,
   *   see detail.
   * - "bad-call": the page asked wrongly, see detail: a mistake of ours.
   * - "internal": a mistake of ours, see detail.
   */
  code:
    | "empty"
    | "too-large"
    | "not-skydemon"
    | "damaged"
    | "no-route"
    | "no-names"
    | "gone"
    | "changed"
    | "simbrief-user"
    | "simbrief-unknown-user"
    | "simbrief-no-plan"
    | "simbrief-refused"
    | "simbrief-answer"
    | "link-too-long"
    | "no-fuel-flow"
    | "no-callsign"
    | "wind-limit"
    | "wind-refused"
    | "wind-answer"
    | "wind-gone"
    | "report-answer"
    | "bad-call"
    | "internal";
  /** The file it is about, by its name, "" for none. */
  file: string;
  /** The most bytes read of such a file, for "too-large", else null. */
  max: number | null;
  /** What Go says of it, in English, for a bug report: "" for nothing. */
  detail: string;
}

export interface Version {
  /** SkyDemonConnect's version, e.g. "v0.9.0", or "dev". */
  version: string;
}

// ---------------------------------------------------------------------
// The pilot's files.

/** All that is open and kept. */
export interface Listing {
  /** The open files, as opened. */
  files: OpenFile[];
  /**
   * The flights to show, one for each pair of airfields: routes that
   * start and end within 2 NM of another's are choices of one flight.
   * In the order opened, the routes of a file in its order.
   */
  flights: Flight[];
  /** Flights that follow each other, two or more, see Trip. */
  trips: Trip[];
  /** The aircraft of the open files and the kept ones, each once. */
  aircraft: Aircraft[];
  /**
   * Whether a route has a town without a name, or an alternate that would be
   * called by its position, and the names of towns aren't read yet: then
   * load them for the call towns, once the drawing stands.
   */
  towns: boolean;
}

/** A file opened, see Calls.open. */
export interface Opened {
  file: OpenFile;
  /** Whether it was open before: show it, nothing is new. */
  again: boolean;
  /**
   * OpenFile.id of the version of it that was open before, null for none:
   * an aircraft's of the same name and registration, or a route's of the
   * same file name, where both have the same flight. It is closed, and this
   * one is in its place: open it once more under another name to have both.
   */
  replaced: string | null;
  /** What it did where it only names points, null for any other file. */
  names: Named | null;
}

/**
 * What a file that names points did: file is not in Listing.files then, and
 * names has what to store.
 */
export interface Named {
  /** How many points it names. */
  points: number;
  /**
   * Route.id of each route open now that goes over one of its points
   * between start and end, or, direct, from one to another, also where it
   * has no name for that, and of a SimBrief plan, which has its own.
   */
  routes: string[];
}

export interface OpenFile {
  id: string;
  /** As opened, e.g. "EDKB-EDFE.flightplan"; SimBrief's answer has "". */
  name: string;
  /**
   * What it is: a SkyDemon route or aircraft, a SimBrief plan, or one with
   * only the names of points.
   */
  kind: "route" | "aircraft" | "simbrief" | "names";
  /** Flight.id of each of its routes, in its order, none for an aircraft. */
  flights: string[];
  /** Aircraft.id of the aircraft it holds, null without. */
  aircraft: string | null;
  /** How many routes it has, those left out among them. */
  routes: number;
  /** The routes left out, as they can't be flown, e.g. of one point. */
  skipped: Skipped[];
  /** When SimBrief made the plan, null for SkyDemon's files. */
  generated: number | null;
  /**
   * Whether it is for the simulator only, as all of SimBrief is: a plan, a
   * route or an aircraft made of one, told by its name, and a route with
   * such an aircraft in it.
   */
  simulatorOnly: boolean;
}

/** A route of a file that can't be flown. */
export interface Skipped {
  /** Why, in English, e.g. "a route needs at least two points". */
  detail: string;
}

/** An aircraft of a file or a kept one. */
export interface Aircraft {
  id: string;
  /** As SkyDemon has it, e.g. "Diamond DA40D", "" for none. */
  name: string;
  /** E.g. "D-EXXX", "" for none. */
  registration: string;
  /** The ICAO type, e.g. "DA40", "" for none. */
  type: string;
  /**
   * Whether the page has it stored: "no", "same" for just this one, or
   * "other" where it has one of this name and registration, in any case,
   * with other values, which keep would replace.
   */
  kept: "no" | "same" | "other";
  /** OpenFile.id it is of, null for one only kept. */
  file: string | null;
  /** Whether it is one made of a SimBrief plan, see Starter. */
  simulatorOnly: boolean;
}

/** An aircraft kept, for the page to store with the bytes beside it. */
export interface Kept {
  /** Its new id, with kept "same". */
  aircraft: Aircraft;
  /**
   * What to store the bytes under, also the file's name, e.g.
   * "Diamond DA40D (D-EXXX).aircraft": the same for the same aircraft in
   * another version, so that storing replaces it.
   */
  name: string;
  list: Listing;
}

/** Flights that follow each other, e.g. there and back. */
export interface Trip {
  id: string;
  /** Flight.id, in the order flown. One may be there twice. */
  flights: string[];
}

/**
 * An airfield, or where a route starts or ends without one: more than 2 NM
 * from any. A route from another point nearer, e.g. a VOR, is from it.
 */
export interface Airfield {
  /**
   * What to call it: its code, e.g. "EDKB", else its position. Never "".
   */
  id: string;
  /** Whether id is a code. */
  coded: boolean;
  /** E.g. "Bonn-Hangelar", "" where not known. */
  name: string;
  /** Of an alternate with neither as PlanPoint.near, else "". */
  near: string;
}

/** A route, one of a flight's choices. */
export interface Route {
  id: string;
  /** OpenFile.id. */
  file: string;
  /** Which of the file's routes, from 1. */
  number: number;
  /** Whose it is. */
  source: "skydemon" | "simbrief";
  /**
   * What tells it from the flight's others: a point with a name it goes
   * by, e.g. "SGB" for "via SGB", or a town, "" for one of a single leg,
   * "direct", and null where its points have no names: then Choice.name is
   * of the file's name.
   */
  via: string | null;
  /** Its length. */
  nm: number;
  rules: "VFR" | "IFR" | "VFR + IFR";
  /**
   * When it is to depart, null without: the takeoff of a SkyDemon route,
   * the off-block time of a SimBrief plan.
   */
  offBlocks: number | null;
  /** SimBrief's own figures of its plan, null for SkyDemon's routes. */
  simbrief: SimBriefFigures | null;
  /**
   * The alternate, null without one that can be read. Of several, which
   * SkyDemon isn't known to save, it is the first: see Note, "alternate".
   */
  alternate: Airfield | null;
  /**
   * How far on it is from the destination, in NM, to a tenth, null without
   * one. It is there for every route, the time and the fuel only as
   * Needed.alternate and SimBriefFigures tell.
   */
  onward: number | null;
  /** The aircraft it is planned with. */
  aircraft: RouteAircraft;
  /** Whether the page made it, see wayBack: SkyDemon doesn't have it. */
  wayBack: boolean;
  /**
   * Whether it is a direct line the page made, see paste, or the way back of
   * one: SkyDemon doesn't have it, and it isn't planned around airspace.
   */
  direct: boolean;
  /**
   * Whether it is a route changed here, see reroute, or the way back of one: as
   * one of direct, it isn't planned around airspace.
   */
  changed: boolean;
  /**
   * Whether it is made of a text, see paste, or the way back of one:
   * nobody knows whether it is planned around airspace.
   */
  pasted: boolean;
}

/** What SimBrief itself plans, with its winds and its aircraft. */
export interface SimBriefFigures {
  /**
   * Its whole way, where it is clearly longer than that of SkyDemon's file,
   * which has no SID and no STAR, else null.
   */
  nm: number | null;
  /** The procedures these figures have and the page's don't: mostly none. */
  procedures: ("SID" | "STAR")[];
  /** From the takeoff to the landing, null where the plan has none. */
  minutes: number | null;
  /**
   * The fuel burned in that time, in Flight.fuelUnit: null where the plan
   * has none, or where that is a volume and the density isn't known, as
   * without the route's own aircraft.
   */
  trip: number | null;
  /**
   * The same for the way from the destination on to the alternate: null too
   * where the route has none.
   */
  alternateMinutes: number | null;
  diversion: number | null;
}

/** The aircraft of a route, also of one that isn't here. */
export interface RouteAircraft {
  /** Aircraft.id, null for one missing: ask for its .aircraft file. */
  id: string | null;
  name: string;
  registration: string;
  /**
   * Where its values are from: "route", the route's file holds it,
   * "file", an open .aircraft, or another open route's file where no other
   * has it, "kept", a kept one, or null for none.
   */
  from: "route" | "file" | "kept" | null;
}

// ---------------------------------------------------------------------
// A flight and its choices, in the form the drawing takes, see draw.js.

/**
 * A flight to show. The drawing also calls choices(question, picks) of it,
 * which the page adds: the call choices, each answer remembered until the
 * files, the kept aircraft or the airports change, as the drawing tells
 * rows apart by their path.
 */
export interface Flight {
  id: string;
  /** E.g. "EDKB-EDFE", without codes the first route's file's name. */
  title: string;
  /**
   * Whether its planned altitude is in feet or a flight level: for the
   * drawing's scale, as each altitude of a choice says its own, see
   * Choice.levelUnits.
   */
  unit: "ft" | "FL";
  /**
   * What all its fuel is in, see Fuel, also that of its choices: with its
   * own aircraft not known, see unknown, of the first one to pick.
   */
  fuelUnit: FuelUnit;
  /**
   * Whether time and fuel are known as planned. Not so, see unknown, the
   * choices have only their points, distances and altitudes, until another
   * aircraft is picked: with Picks.aircraft set all is counted with that,
   * with its usual fuel, and only Plan.planned stays null.
   */
  known: boolean;
  /**
   * Why not: "missing", the route's aircraft isn't here, or "cruise", it
   * is, but has no cruise with a speed and a burn. null where known.
   */
  unknown: "missing" | "cruise" | null;
  /** The choices as planned: those of its first route. */
  planned: Picks;
  /**
   * Whether the route names a power its aircraft has neither by that name
   * nor by the same percentage. planned.power is the aircraft's first one
   * then, which nobody planned: no choice has plan.
   */
  otherPower: boolean;
  /**
   * The questions with two choices or more, in the order to show. Of a
   * flight that isn't known "aircraft" is one as soon as a single aircraft
   * that flies is open or kept: none of its choices has planned or plan.
   * "power" isn't among them then, as it has no choices before an aircraft
   * is picked, but can be asked for after that.
   */
  questions: Question[];
  from: Airfield;
  to: Airfield;
  /** Its routes, the planned one first, then as opened. */
  routes: Route[];
  /**
   * Whether it is for the simulator only, see OpenFile.simulatorOnly: its
   * routes are never among those of a flight of the pilot's own.
   */
  simulatorOnly: boolean;
  /**
   * Whether wayBack can make the next flight of its trip: it doesn't end where
   * it starts, its trip ends where it does, and no flight open leads back.
   */
  offersBack: boolean;
}

export interface Choices {
  choices: Choice[];
}

/** Departures to choose from, see Calls.hours. */
export interface Hours {
  /**
   * In their order, the one they are around always among them, and the
   * route's own where the forecast has that. Choice.id is the time in ms, and
   * Choice.planned is the route's own, or else the one they are around.
   */
  choices: Choice[];
  /**
   * When the flight, and the others of its trip that the forecast is for,
   * leave with each, by Choice.id, then by Flight.id.
   */
  departures: Record<string, Record<string, number>>;
}

/**
 * A row of a question: the flight with that pick and the other picks
 * kept. Without a known aircraft, of the flight or picked, all from minutes
 * on is null or empty, but for top and reached. So it is with limit "wind",
 * but for takeoffKg and maxKg, which no wind changes.
 */
export interface Choice {
  /** What to pick it by, see Picks. */
  id: string;
  /**
   * E.g. "6,500 ft", "FL90", "Steps", "+1,000 ft", "65 %", "via SGB",
   * "D-EXXX".
   */
  name: string;
  /** name, shorter where there is one, e.g. "6,500". */
  short: string;
  /**
   * A second line, then shorter forms of it, longest first. Here and in
   * all of Go's texts fuel is in L, gal, imp gal, kg or lb, as the page
   * writes it.
   */
  sub: string[];
  /** Up to two facts, each as said, then shorter forms, longest first. */
  note: string[][];
  /** Whether it is the planned one of this question. */
  planned: boolean;
  /** Whether this is the flight as planned, by every question. */
  plan: boolean;
  /** Whether it is "Steps", the several altitudes the route has. */
  plain: boolean;
  points: ChoicePoint[];
  /** NM from start to end, to a tenth: draw.js rounds it to write it. */
  dist: number;
  /** The elevations of the start and the end, ft: 0 where not known. */
  elev: [number, number];
  /**
   * The wind at the ground at the start as it takes off, and at the end as it
   * lands: null in still air, and where it isn't known.
   */
  ground: [FieldWind | null, FieldWind | null];
  /** The altitude of each leg, ft. */
  levels: number[];
  /**
   * What to show each of levels in: as the route has it, and for a picked or
   * moved one a flight level only from 5,000 ft up, where flight levels
   * start.
   */
  levelUnits: ("ft" | "FL")[];
  /**
   * Where each of levels really is, ft above the sea: a flight level is lower
   * than it says with a QNH below 1013, by all of the flight's lowest, qnh. As
   * all heights here, those of path and top, too, it is what to draw, and what
   * to compare with the ground, airspace and clouds.
   */
  heights: number[];
  /**
   * The QNH heights are by, hPa, null where all are as they say: in still air,
   * and without a flight level.
   */
  qnh: number | null;
  /** The highest it gets, ft. */
  top: number;
  /** Whether it gets to the highest of its levels. */
  reached: boolean;
  /**
   * Why it doesn't, null where it does: "ceiling", the aircraft doesn't
   * climb that high, "distance", all of the way is too short for that
   * altitude, "leg", only the legs at it are, between lower ones, or
   * "wind", which on a part of its way leaves it 10 kt over the ground or
   * less, or blows faster across the track than it flies, so that nothing is
   * counted.
   */
  limit: "ceiling" | "distance" | "leg" | "wind" | null;
  minutes: number | null;
  /** The fuel burned, in Flight.fuelUnit, as all fuel here. */
  trip: number | null;
  /**
   * The usable fuel left after landing: below 0, that much is missing. It,
   * leftMin and usable are null also where nobody knows what is in the
   * tanks, see Plan.fuel.
   */
  left: number | null;
  /** How long left lasts in cruise: below 0 as left is. */
  leftMin: number | null;
  /**
   * How long it is to last at least, by the rule for the final reserve: 30 min
   * for VFR by day, 45 at night and by IFR. Without a time it is by day.
   */
  ruleMin: number;
  /**
   * The usable fuel at the takeoff: Fuel.usable less Fuel.taxi. Less what
   * is burned up to a place of path it is what is left there. Below 0 where
   * taxiing takes more than there is.
   */
  usable: number | null;
  /**
   * The true airspeed in cruise at the planned altitude, or at the top
   * where it doesn't get there. Of several altitudes the planned one is the
   * route's own where one of its legs is at it, else its highest.
   */
  kt: number | null;
  takeoffKg: number | null;
  /** The aircraft's own maximum, null without. */
  maxKg: number | null;
  /** Its Balance.state, null without a known aircraft or with limit "wind". */
  balance: BalanceState | null;
  /** Its Balance.outside where balance is "outside", else empty. */
  outside: Breach[];
  /**
   * The end of the first climb, null for none that ends in cruise or at the
   * highest altitude.
   */
  climbEnd: ClimbEnd | null;
  /** The start of the last descent. */
  descent: DescentStart | null;
  /** The burn an hour in each phase, 0 for one that isn't counted. */
  burns: Burns | null;
  /** The flight from start to end, for the line. */
  path: PathPoint[];
  /** The wind in level flight, null in still air. */
  wind: ChoiceWind | null;
  /**
   * What belongs to the flight, but isn't in its figures, so that enough fuel
   * isn't enough without saying so: "procedures", the way of a SID and a STAR
   * whose points nobody can tell, see Note, "SID" or "STAR", that of the one of
   * a plan whose points it doesn't tell, "climb", that of the flight and of
   * the way to the alternate, for an aircraft without figures for it, and
   * "alternate", the way to one that can't be read. Empty where nothing is counted.
   */
  uncounted: ("procedures" | "SID" | "STAR" | "climb" | "alternate")[];
  /**
   * The fuel it needs with its reserves, null where nobody knows: where
   * nothing is counted, see limit and Flight.known, where the wind is too
   * strong on the way to the alternate, which a note tells, and for a route
   * of SimBrief's. That has reserves of its own, which aren't here, so there
   * neither a reserve nor the alternate is counted: say so, as before.
   */
  needed: Needed | null;
  /**
   * What the flight costs, to a hundredth: Rate.hourly for minutes and, where
   * the fuel isn't in it, trip and the taxi fuel by Rate.price. null without
   * a rate or the price it needs, and where nothing is counted.
   */
  cost: number | null;
  /**
   * What of the airfields to look at, the worst first: only of Hours, as no
   * other question is about a time.
   */
  marks: Mark[];
  /**
   * What of the forecast's weather it runs into, the worst first: a hint of one
   * coarse model. None says nothing: never say that a way is free of it by that.
   */
  weather: Weather[];
}

/** Something of the weather, and from and to where it is in it, NM. */
export interface Weather {
  kind: WeatherKind;
  /** At least one, from the start on. */
  in: [number, number][];
}

/**
 * Thunderstorms, clouds below 0 °C, showers as it passes there, at whatever
 * altitude, and clouds, which a flight by IFR may be in. What is a thunderstorm
 * isn't among the showers, and what is icy not among the clouds.
 */
export type WeatherKind = "thunder" | "ice" | "showers" | "cloud";

/** Something of the airfields of a Choice to look at. */
export interface Mark {
  /**
   * "bad" isn't enough, "warning" is over a limit of the pilot's or close to
   * one, and "known" is only to know.
   */
  kind: "bad" | "warning" | "known";
  /** E.g. "lands after sunset", then shorter: the last for a narrow key. */
  words: string[];
}

/**
 * The fuel a flight needs, in Flight.fuelUnit, as SkyDemon adds up its
 * "Minimum Fuel": its lines, from taxi to final, are in SkyDemon's order and
 * add up to total. With another aircraft or power picked they are of that.
 * With an alternate total isn't SkyDemon's, but mostly above it, see
 * Diversion: say so. Both trip and diversion end 1,000 ft above the field, so
 * the circuit stays among what isn't counted.
 */
export interface Needed {
  total: number;
  /** SkyDemon's taxi fuel, as Fuel.taxi, and the trip, as Choice.trip. */
  taxi: number;
  trip: number;
  /** The way on to the alternate, 0 without one, see alternate. */
  diversion: number;
  /**
   * holdingMin at the burn of the aircraft's first power, whatever is
   * picked, as SkyDemon has it: the most of it at the altitudes flown.
   * SkyDemon leaves out this line for a time of 0.
   */
  holding: number;
  /** SkyDemon's landing fuel for this aircraft. */
  landing: number;
  /** contingencyPercent of trip, but not of diversion. */
  contingency: number;
  /**
   * finalMin at the same burn as holding. SkyDemon shows this line for a time
   * of 0 too, with 0.0.
   */
  final: number;
  /**
   * What the aircraft has in SkyDemon for these lines, 0 for none, to show
   * with them. The page works out nothing from it.
   */
  holdingMin: number;
  finalMin: number;
  contingencyPercent: number;
  /**
   * Whether it has any time to hold or as a final reserve there: without,
   * enough fuel is only enough to get there, so say that no reserve is set.
   */
  reserve: boolean;
  /**
   * The usable fuel in the tanks, Fuel.usable, less total: below 0, that much
   * is missing. null where nobody knows what is in the tanks. SkyDemon shows
   * all of the fuel beside its total, also what can't be used, so say that
   * this is of the usable. It is of what the flight's own file has aboard,
   * also for a later flight of a trip: see TripFlight.spare for what the ones
   * before it leave.
   */
  spare: number | null;
  /**
   * The first line that the usable fuel doesn't cover, all before it are:
   * "holding" where it lasts to the alternate, but not for all of the
   * holding. null where it covers all, and with spare.
   */
  short:
    | "taxi"
    | "trip"
    | "diversion"
    | "holding"
    | "landing"
    | "contingency"
    | "final"
    | null;
  /** The way to the alternate, null without one: see Route.alternate. */
  alternate: Diversion | null;
}

/**
 * The way from the destination to the alternate, a flight of its own with
 * its climb from the ground and its descent, with the picked power. SkyDemon
 * leaves both out and counts all of the way as cruise at levelFt: so this
 * mostly takes longer, and Needed.diversion is more than SkyDemon's, on
 * purpose.
 */
export interface Diversion {
  /** NM, to a tenth, and the true track, 1 to 360. */
  nm: number;
  track: number;
  /**
   * The altitude SkyDemon has for it, in ft, and whether to show it as a
   * flight level: its own, or the route's, which goes with a picked one.
   */
  levelFt: number;
  flightLevel: boolean;
  /**
   * The highest it gets: below levelFt where the way is too short for it, or
   * where the aircraft doesn't climb that high, which a note tells.
   */
  top: number;
  minutes: number;
  /**
   * Whether it is counted in the forecast: false in still air, and with a
   * forecast that has no winds for all of this way, so say so there. That is
   * one got before the alternate was there, or for a way too long to ask for
   * with the rest, see WindsRequest.url.
   */
  wind: boolean;
}

/**
 * The wind on the level parts of a flight. What it gives over the ground is
 * how much faster the flight is there than through the air, in kt, below 0
 * slower: so one from the side costs a little, too.
 */
export interface ChoiceWind {
  /** What it gives on average, null without level flight. */
  tail: number | null;
  /**
   * Places along them, 40 at most: the NM from the start, what it gives
   * there, where it is from, 1 to 360 degrees true, and its speed in kt.
   * Each level part has one, unless there are more than 40 of these: what
   * holds in one says nothing of the next, at another altitude.
   */
  at: [number, number, number, number][];
}

export interface ChoicePoint {
  /** What to call it, see PlanPoint.id. */
  id: string;
  /** Whether id is a real code or ident, see PlanPoint.coded. */
  coded: boolean;
  kind: PointKind;
  /** NM from the start, to a tenth as dist, the last one's equal to it. */
  nm: number;
  /** NM of the leg to it, as Leg.nm, 0 for the start. */
  leg: number;
  /** The leg's track and its wind, as Leg has them: null for the start. */
  track: number | null;
  wind: LegWind | null;
  /** As of PlanPoint. */
  procedure: "SID" | "STAR" | null;
  extra: boolean;
}

/**
 * What SkyDemon has a point as. The drawing has a symbol for the first
 * four and draws the others as a waypoint.
 */
export type PointKind =
  | "Aerodrome"
  | "Radio aid"
  | "Reporting point"
  | "Waypoint"
  | "Town"
  | "User waypoint";

export interface ClimbEnd {
  /** Minutes after the start. */
  min: number;
}

export interface DescentStart {
  /** Minutes after the start. */
  min: number;
  /** NM to the end. */
  toGo: number;
}

export interface Burns {
  climb: number;
  cruise: number;
  descent: number;
}

/**
 * [NM, ft, minutes, fuel burned, phase], each from the start on, the phase
 * that of the part that ends here.
 */
export type PathPoint = [
  number,
  number,
  number,
  number,
  "climb" | "cruise" | "descent",
];

// ---------------------------------------------------------------------
// One flight as picked, with all the page shows of it.

export interface Plan {
  /** Flight.id. */
  flight: string;
  /** The picks as taken. */
  picks: Picks;
  /** What is picked otherwise than planned. */
  changed: Change[];
  /** The flight itself, as in choices: the same path where drawn there. */
  flown: Choice;
  /**
   * The flight as planned, in the same air, to compare with: null for one
   * that isn't known, see Flight.known, also with another aircraft picked,
   * and where the wind is too strong for it or for flown.
   */
  planned: Totals | null;
  /** flown without the wind, null in still air. */
  still: StillAir | null;
  /** The points, from the start on, for the table of legs. */
  points: PlanPoint[];
  /** The SID and the STAR among these, for the line above their points. */
  procedures: PlanProcedure[];
  /**
   * null without a known aircraft, with flown.limit "wind", or where nobody
   * knows what is in the tanks: neither the route has fuel nor SkyDemon the
   * aircraft's tanks.
   */
  fuel: Fuel | null;
  /**
   * null without a known aircraft, or where nobody knows what is in the
   * tanks, or the aircraft has no empty weight, or its fuel no known density
   * or unit.
   */
  weight: Weight | null;
  /** null without a known aircraft, and for a plan of SimBrief's. */
  loading: Loading | null;
  /**
   * null without a known aircraft, or with flown.limit "wind", see its
   * missing for the rest.
   */
  balance: Balance | null;
  /**
   * The takeoff, the landing and, with an alternate, the landing there, also
   * without a known aircraft: then without figures, but for the pilot's own.
   */
  fields: PlanField[];
  /**
   * Where the flight could go on to from its destination, the nearest first,
   * three at most: empty with an alternate, or one that can't be read, and
   * where nothing is counted or the fuel doesn't get to the destination.
   */
  nearby: Nearby[];
  /**
   * The weather on the way, null in still air, for a flight too far ahead or
   * past, and where no airport near it is likely to have any.
   */
  onWay: WayWeather | null;
  /**
   * The METARs and TAFs to ask metars.eu for now, each once: with what came,
   * plan may name more of them, as an airfield without gets those of the next
   * one near it. Empty in still air, and for a flight too far ahead.
   */
  asks: ReportAsk[];
  /** What the form for the pilot's own distances of the aircraft starts from. */
  known: Known;
  /** The pilot's own limit for the crosswind, see OwnOf, 0 for none. */
  crossLimitKt: number;
  /** What PlanField.sky is held against. */
  minima: PlanMinima;
  /** What the aircraft costs, null without a known one. */
  rate: Rate | null;
  /** The ground below the flight as picked. */
  terrain: PlanTerrain;
  /** What to tell beside the figures, the ones to check first. */
  notes: Note[];
}

/**
 * An airfield within 50 NM of the destination that the fuel aboard gets to, with a
 * runway long enough to land on, for a flight without an alternate. It is an
 * idea, and in no figure and no file: nobody has looked at its airspace, nor at
 * whether it is open but to tell, see facts.
 * Military ones are left out as far as their names tell, as are the private
 * airstrips of the United States, and for a flight by IFR it is a larger airport.
 */
export interface Nearby {
  airfield: Airfield;
  /** NM, to a tenth, and the true track, 1 to 360. */
  nm: number;
  track: number;
  /** The way there, counted as Diversion is, its fuel in Flight.fuelUnit. */
  minutes: number;
  fuel: number;
  /** As Diversion.wind: no forecast is asked for to have this way. */
  wind: boolean;
  /**
   * What Needed.spare would be with this one as the alternate: null without
   * Needed, and where nobody knows what is in the tanks.
   */
  spare: number | null;
  /**
   * The usable fuel left there, and how long it lasts in cruise, as
   * Choice.leftMin: null where nobody knows what is in the tanks.
   */
  left: number | null;
  leftMin: number | null;
  /** As Choice.ruleMin, on the way there, too. */
  ruleMin: number;
  /**
   * How much of its best runway is left, dry, without a wind and on a hot day,
   * null for an aircraft without figures. lengthM is how much there is to land
   * on: without figures no less than on the shorter one of the longest at the two
   * ends of the flight, and paved where both of them are.
   */
  leftM: number | null;
  lengthM: number;
  /** Whether that is less than advised. */
  tight: boolean;
  /** As PlanField.facts, for a landing there after Nearby.minutes. */
  facts: FieldFacts | null;
  /**
   * null in still air, more than 30 hours ahead, half an hour after the landing,
   * and without a station whose weather counts there.
   */
  weather: NearbyWeather | null;
}

/** The reports for a Nearby as the flight would be there, as PlanField's. */
export interface NearbyWeather {
  /** When that is, ms since 1970. */
  at: number;
  /** null where there is none, or none yet, see Plan.asks. */
  metar: FieldReport | null;
  taf: FieldReport | null;
  sky: FieldSky;
}

/**
 * The highest ground or obstacle within 5 NM of the way, of Copernicus DEM GLO-90
 * and, for Germany alone, of the DFS's obstacles, few of which are lower than
 * 100 m: a hint, and no check. Nearer to the start and the end than that it is
 * only what is as near as they are. The ground has trees and most buildings in
 * it, but no mast or cable, and all is told for the altitudes of the legs alone,
 * not for the climb and the descent: never say that an altitude is safe or clear
 * by it.
 */
export interface PlanTerrain {
  /**
   * The files of the folder terrain to load for the call terrain, by their
   * names: as long as there are any, nothing else is known.
   */
  files: string[];
  /** The highest, ft above the sea, rounded up to 100. */
  highest: number | null;
  /** Whether that is an obstacle, higher than all of the ground. */
  obstacle: boolean;
  /** The leg whose altitude is the least above its own, the first of several. */
  tightest: TerrainLeg | null;
}

/** A flight, of whose picks only the route counts. */
export interface GroundArg {
  flight: string;
  picks: PartialPicks;
}

/**
 * The ground of PlanTerrain from the start to the end, for the drawing: ft, the
 * highest ground or obstacle around each of the places nm from the start. Both
 * are empty as long as files of it aren't read.
 */
export interface Ground {
  nm: number[];
  ft: number[];
  /** The highest ground there alone, empty where no obstacle is higher. */
  hills: number[];
}

/** Where to ask for NOTAMs for a flight. */
export interface NotamWay {
  /**
   * The route picked, in parts of 25 points at most, as more can't be asked for
   * at once, each from where the one before ends. Of a flight that stays at one
   * place it is a single point.
   */
  ways: NotamPoint[][];
  /** Its alternate, null without one. */
  alternate: NotamPoint | null;
}

/** A position, in degrees, to some 10 m. */
export interface NotamPoint {
  lat: number;
  lon: number;
}

/** A flight as picked, and areas of NOTAMs, or others the page got. */
export interface NotamSpacesArg {
  flight: string;
  picks: PartialPicks;
  air: Air | null;
  areas: NotamArea[];
}

/** An area of a NOTAM: one without a limit goes as far as there is any sky. */
export interface NotamArea {
  /**
   * Latitude and longitude of its outline's corners, in degrees: across 180°
   * the longitude goes on beyond that.
   */
  corners: [number, number][];
  low: NotamLimit | null;
  high: NotamLimit | null;
}

/** How high an area begins or ends, above the sea, the ground, or at 1013 hPa. */
export interface NotamLimit {
  of: "sea" | "ground" | "level";
  ft: number;
}

/**
 * Where the way goes through areas of NOTAMs. One with a limit above a ground
 * that isn't read is missing as long.
 */
export interface NotamSpaces {
  spaces: NotamSpace[];
  /** Those that are missing, by their number in NotamSpacesArg.areas. */
  lacks: number[];
}

/** Where the way goes through an area, as Space has it. */
export interface NotamSpace {
  /** Its number in NotamSpacesArg.areas, from 0 on. */
  area: number;
  nm: number[];
  /**
   * The minutes the flight is there at the first and the last of them: null
   * where nobody knows how the aircraft flies.
   */
  min: [number, number] | null;
  low: number[];
  high: number[];
  in: [number, number][];
}

/** A flight as picked. */
export interface SpacesArg {
  flight: string;
  picks: PartialPicks;
  air: Air | null;
}

/**
 * The airspace on the way of a flight, by openAIP: a hint, and no check. Nobody
 * but pilots and volunteers looks after it, and it says neither when one is
 * active nor what is new by a NOTAM: never say that a way is clear by it.
 */
export interface Spaces {
  /** The files of the folder airspace to load for the call airspace. */
  files: string[];
  /**
   * Whether the files and the ground below are read: as long as they aren't
   * nothing else is known.
   */
  known: boolean;
  /** Where nobody knows of any airspace, in NM from the start, to some 5 NM. */
  gaps: [number, number][];
  /** From the start on, the lowest of several first. */
  spaces: Space[];
  /**
   * The strictest kind the flight is in that it needs a clearance for, or has
   * to stay out of: null for none, for a flight by IFR, and where that is only
   * the zone of the airfield it starts from or ends at.
   */
  worst: SpaceKind | null;
}

/** Where the way goes through an airspace: one it leaves and enters is two. */
export interface Space {
  kind: SpaceKind;
  /** Without its kind, e.g. "Köln-Bonn", "" for none. */
  name: string;
  /** Its limits as on a chart, e.g. "GND", "2,500 ft", "FL100". */
  floor: string;
  ceiling: string;
  /**
   * Its limits at each of the places nm, ft above the sea: those as flight
   * levels where they really are, as Choice.heights are.
   */
  nm: number[];
  low: number[];
  high: number[];
  /** Where the flight is in it, in NM from the start. */
  in: [number, number][];
  /** Whether the flight is in it and needs a clearance, see Spaces.worst. */
  asks: boolean;
}

/**
 * A class, a control zone, "P" for prohibited, "R" restricted, "Q" dangerous,
 * "TRA" reserved at times, and where a radio or a transponder is needed.
 */
export type SpaceKind =
  "P" | "R" | "A" | "B" | "C" | "CTR" | "D" | "RMZ" | "TMZ" | "Q" | "TRA";

/**
 * What the high ground along a flight is called, by GeoNames: the mountains near
 * the way that make the ground as high as it is, and the passes it leads over.
 */
export interface PeakNames {
  /** The files of the folder peaks to load for the call peaks. */
  files: string[];
  /**
   * From the start on, no two of a kind at about the same place. None as long as
   * the files, and those of the ground, aren't read.
   */
  peaks: PeakName[];
}

export interface PeakName {
  /** Where the way is nearest to it, NM from the start. */
  nm: number;
  /** How high it is, ft above the sea. */
  ft: number;
  name: string;
  /** Whether it is a pass, else a mountain. */
  pass: boolean;
  /** How many names GeoNames has for it: the more, the better known it is. */
  names: number;
}

/** A flight, all of whose routes are on the map, whatever is picked. */
export interface MapArg {
  flight: string;
  /** How wide the map is by its height, e.g. 1.8. */
  aspect: number;
  /** How many times as wide and high it is as its routes need, 1 at least. */
  times: number;
}

/**
 * A small map, north up, on which each leg is a straight line. Places on it are
 * x from its west and y from its north, as shares of its width and its height.
 */
export interface RouteMap {
  /**
   * The files of the folder terrain to load for the call terrain, by their
   * names, for ground. None, too, of a flight so long that they are too many.
   */
  files: string[];
  /** How far it is from its west to its east, in its middle. */
  nm: number;
  /** All the flight can go by, the planned one first. */
  routes: MapRoute[];
  /** The airfields it goes from and to, and the alternates of its routes. */
  fields: MapField[];
  /** Some others there, those with reports first, then by their runways. */
  others: MapField[];
  /** null as long as files of it aren't read. */
  ground: MapGround | null;
  world: MapWorld;
}

/**
 * Where a map is on Mercator's map of the world, as wide as high, from 180°
 * west and 85° north on, as the tiles of a chart are: all are shares of that
 * one's width. x may be outside of it, for a map across 180°.
 */
export interface MapWorld {
  x: number;
  y: number;
  across: number;
  down: number;
}

export interface MapRoute {
  /** Route.id. */
  id: string;
  /** The points of its way, from the start on. */
  points: MapPoint[];
}

export interface MapPoint {
  x: number;
  y: number;
  /** From the start, as in ChoicePoint. */
  nm: number;
  /** As in ChoicePoint. */
  id: string;
  coded: boolean;
  kind: PointKind;
  extra: boolean;
}

export interface MapField {
  x: number;
  y: number;
  /** Its code, else its position. */
  id: string;
  /** Whether id is a code to show: of the others only one with reports. */
  coded: boolean;
  /** The true courses of its runways, 0 to 179, none where not known. */
  courses: number[];
}

/**
 * About how high the ground is, as Ground's, but at each place itself: ft, 0
 * for the sea or below it, in rows from the north, each of across places from
 * the west.
 */
export interface MapGround {
  across: number;
  ft: number[];
}

/** A flight as picked, and the minutes its drawing has, all choices' at once. */
export interface DrawnAirArg {
  flight: string;
  picks: PartialPicks;
  air: Air | null;
  minutes: number;
}

/**
 * What the drawing has behind the line of a flight: nothing without a known
 * aircraft, or with a wind too strong for it, no night without a time to
 * leave, and neither clouds nor 0 °C in still air.
 */
export interface DrawnAir {
  /** From the start on, each next to the one before or after a day. */
  dark: Dark[];
  turns: SunTurn[];
  clouds: CloudBand[];
  zero: ZeroLine;
}

/**
 * Minutes after the start between sunset and sunrise where the flight is by
 * then, after its end where that is.
 */
export interface Dark {
  from: number;
  to: number;
  /** Whether the civil twilight is over: that is night by the rules. */
  deep: boolean;
}

/** A sunset, or a sunrise. */
export interface SunTurn {
  /** The minute after the start. */
  min: number;
  /** When it is, to the minute. */
  at: number;
  rises: boolean;
}

/**
 * Where a model has clouds over half of the sky or more, by the humidity: a
 * hint, and no ceiling. It has them for a grid of half a degree and some 700 ft.
 */
export interface CloudBand {
  /** NM from the start. */
  from: number;
  to: number;
  /** Ft above the sea. */
  base: number;
  top: number;
}

/** How high it is 0 °C, ft above the sea, null where that is below the ground. */
export interface ZeroLine {
  nm: number[];
  ft: (number | null)[];
}

export interface TerrainLeg {
  /** The point it leads to, by its place in Plan.points. */
  to: number;
  /** Whether the highest there is an obstacle, higher than its ground. */
  obstacle: boolean;
  /**
   * How far its altitude is above its highest ground or obstacle, ft, or the
   * highest the flight gets where that is lower: below 0 that is higher.
   */
  above: number;
}

/**
 * What is known of an airfield but its runways, its weather and its
 * frequencies: by openAIP, its lights by OurAirports, too, and its hours and its
 * page by DFS, in Germany alone.
 */
export interface FieldFacts {
  /** The address of its page of the AIP VFR, "" for none. */
  page: string;
  /** null where nobody knows them. */
  hours: FieldHours | null;
  /** Whether one has to ask before coming: false where hours are known. */
  ppr: boolean;
  /** Whether there are parachutes, and whether gliders go up on a winch. */
  skydive: boolean;
  winch: boolean;
  /** null where nobody knows what it has. */
  fuel: FieldFuel | null;
  /** What the aircraft burns, as FuelPrice.fuel, "" for not known. */
  burns: string;
  /**
   * The runways whose traffic circuit is on the right, as RunwayEnd.name. At the
   * others it is on the left, as usual, or not known.
   */
  right: string[];
  /** Whether a runway is known to have lights. */
  lit: boolean;
  /**
   * Whether none is known to have any as the flight is there between sunset and
   * sunrise.
   */
  unlit: boolean;
}

/** The hours of an airfield on the day of the flight, or today. */
export interface FieldHours {
  /** When the day begins in UTC, in ms. */
  day: number;
  /** All of the day, one after the other. */
  spans: HoursSpan[];
  /** When the flight is there, as HoursSpan.from, null where nobody knows. */
  at: number | null;
  /**
   * What is so then, and in words, e.g. "PPR from 17:30Z", each "" without at.
   */
  state: HoursState | "";
  words: string;
  /** Whether that is outside of its hours. */
  look: boolean;
  /** Whether the AIP says more of them. */
  more: boolean;
}

/** A time of a day, in minutes from its start, up to 1,440. */
export interface HoursSpan {
  from: number;
  to: number;
  state: HoursState;
}

/**
 * "ask" is where one has to ask before coming, and "unclear" where only the AIP
 * says what is so.
 */
export type HoursState = "open" | "ask" | "shut" | "unclear";

/** The fuel of an airfield. */
export interface FieldFuel {
  /** The one that the aircraft burns, as in all, "" for none. */
  for: string;
  /** e.g. ["Avgas", "Jet A-1"]. */
  all: string[];
}

/** The takeoff or the landing at an airfield. */
export interface PlanField {
  /** "from" is the takeoff, the others are landings. */
  role: "from" | "to" | "alternate";
  airfield: Airfield;
  /**
   * What an own runway is kept by, MyRunway.code, "" for an airfield without
   * a code, which can have none.
   */
  code: string;
  /**
   * The temperature counted there for that takeoff or landing, in °C: the
   * forecast's, or a higher one of the METAR, see tempBy. null in still air,
   * and where the forecast has none: then a hot day is counted, see
   * Sums.assumed.
   */
  tempC: number | null;
  /** The pressure counted there for then, in hPa, the lower one likewise. */
  qnh: number | null;
  /**
   * "Rain is forecast." or "Snow is forecast.", else "", also by the TAF, or
   * "… is reported." by the METAR alone. It changes nothing: what is on the
   * runway is the pilot's to say, see FieldPick.state.
   */
  hint: string;
  /**
   * Whether a dry runway counts though it is picked wet, as there is no figure
   * for it: Sums.assumed says so.
   */
  dry: boolean;
  sums: Sums;
  /**
   * The model's, also where a report counts, see counted. Null in still air,
   * and where the wind there isn't known.
   */
  air: FieldAir | null;
  /**
   * Where the runway taken goes, sums.ends[0], 1 to 360 degrees true, null for
   * none, or not known.
   */
  course: number | null;
  /**
   * The runway to mark as the best in this wind, by EndSums.name, whatever is
   * picked: "" for none, as in less than 5 kt, or where it is too short or
   * has a reason for no figure.
   */
  best: string;
  /**
   * EndSums.crossKt as it is in gusts from the same direction, for each of
   * sums.ends: [] in a calm, and where the gusts aren't known.
   */
  crossGustKt: (number | null)[];
  /**
   * Where the crosswind, or that in gusts, is over Plan.crossLimitKt, for
   * each of sums.ends: "" by the wind in counted, and where only another one
   * that may count is over it, that in words, e.g. "METAR EDDK: 14 kt from the
   * left, 21 in gusts". null for within the limit, [] without one. Of a wind
   * from any side all of it counts.
   */
  overCross: (string | null)[];
  /** When the flight is there, null in still air, or where nobody knows. */
  at: number | null;
  /**
   * What to show of the METAR and the TAF of the airfield, or of a station near
   * it, each null for none.
   */
  metar: FieldReport | null;
  taf: FieldReport | null;
  /**
   * The wind that counts, for each of sums.ends: of the model's, the TAF's and
   * the METAR's the one with the least from ahead there. Empty where the
   * model's isn't known.
   */
  counted: CountedWind[];
  /**
   * What to say beside all runways where the TAF's wind changes meanwhile, and
   * they don't count the same one of it: "Changes from 140° 14 kt to 260° 20 kt
   * by 03:00Z", else "".
   */
  changes: string;
  /** What to say of the runway taken where a report's wind counts there. */
  worse: WorseWind | null;
  /**
   * What to say where a wind of the TAF for a time only needs more, e.g. "For
   * a time it may need 740 m, by the TAF", else null. It isn't counted.
   */
  forATime: WorseWind | null;
  /**
   * Likewise where only such a wind is over Plan.crossLimitKt: "For a time
   * crosswind may be over your 12 kt, by the TAF".
   */
  crossForATime: WorseWind | null;
  /** "METAR" where tempC is its own, else "". */
  tempBy: string;
  sky: FieldSky;
  /** null in still air, and where no model has the airfield's own air. */
  day: FieldDay | null;
  spread: Spread;
  /** What else is known of the airfield, null for nothing. */
  facts: FieldFacts | null;
}

/**
 * The weather at an airfield by the models alone, an hour after the other, up to
 * 24 of them, among which PlanField.at is. They are no report: a model has no
 * ceiling, and misses much of the fog. Nothing of it is compared with the minima.
 */
export interface FieldDay {
  /** When the first hour begins, ms since 1970. */
  from: number;
  /** The models they are of, e.g. "ICON-D2", in their order. */
  by: string[];
  hours: FieldHour[];
}

/** An hour of a FieldDay, null for what isn't known. */
export interface FieldHour {
  /** How much of the sky has low clouds, percent. */
  low: number | null;
  /** What falls in it, mm, to a tenth, snow by its water. */
  rainMm: number | null;
  /** The strongest gust. */
  gustKt: number | null;
  fog: boolean;
  thunder: boolean;
}

/**
 * Where the models of a forecast disagree on the runway taken, of which only the
 * finest counts. There is nothing of it once a METAR counts at the airfield.
 */
export interface Spread {
  /**
   * The least and the most crosswind by any of them, kt, from either side: [] where
   * these are less than 5 kt apart.
   */
  across: number[];
  /**
   * What another model would change, e.g. "GFS: 17 kt from the left, over your
   * 15 kt", only where nothing that counts is over it, or "GFS favours 06".
   */
  words: string[];
}

/**
 * What the METAR and the TAF that count at an airfield say of its ceiling, its
 * visibility and thunderstorms, see Plan.minima. It is never a go: they may be
 * of a station 15 NM away.
 */
export interface FieldSky {
  /**
   * "look" with any marks, "fine" where the ceiling and the visibility are known
   * and not below the minima, else "unknown", as in still air.
   */
  state: "fine" | "look" | "unknown";
  /**
   * The lowest ceiling of what isn't only for a time, ft above the airfield,
   * null for none, or not known, and the least visibility, in metres, 10,000
   * for all from there on.
   */
  ceilingFt: number | null;
  visibilityM: number | null;
  marks: SkyMark[];
}

/** Something to look at in the weather of an airfield. */
export interface SkyMark {
  /** E.g. "ceiling 900 ft, 400 ft for a time" or "thunderstorm for a time". */
  words: string;
  /**
   * E.g. "below your 1,000 ft" or "below 1,500 ft for VFR", "" for a
   * thunderstorm, which is always marked.
   */
  than: string;
}

export type ReportKind = "metar" | "taf";

/** A METAR or a TAF to ask for. */
export interface ReportAsk {
  kind: ReportKind;
  /** The ICAO code. */
  station: string;
  /** Where to GET it. */
  url: string;
  for: AskedFor;
}

/**
 * What a report is asked for: a flight's airfield, or Plan.onWay or Plan.nearby
 * alone, and so no figure. One that an airfield may come to take is a "field".
 */
export type AskedFor = "field" | "way" | "nearby";

/**
 * The METARs of airports within 20 NM of the way, but not within 15 NM of the
 * flight's own airfields: of each stretch of 30 NM or more the one nearest to
 * the way, where the flight passes that within 3 hours. Those of none, and those
 * that are still to come, see Plan.asks, aren't there.
 */
export interface WayWeather {
  /** From the start on. */
  reports: WayReport[];
}

/** The METAR of an airport near the way. */
export interface WayReport {
  /** Where the airport is on Mercator's map of the world, see MapWorld. */
  x: number;
  y: number;
  /** How far from the start the way is the nearest to it, NM. */
  nm: number;
  /** How far from the way it is there, NM, at least 1. */
  off: number;
  /** When the flight is there, ms since 1970. */
  at: number;
  metar: FieldReport;
  /** As at an airfield, but of a METAR of now, whenever the flight is there. */
  sky: FieldSky;
}

/** What came of a ReportAsk. */
export interface ReportArg {
  kind: ReportKind;
  station: string;
  /** The answer's HTTP status. */
  status: number;
  /** When it came. */
  got: number;
}

export interface ReportRead {
  /**
   * What of the answer to keep for reading it again, as bytes, with the same
   * argument: "" where the station has none, which a status 404 tells again.
   */
  kept: string;
}

/** A METAR or a TAF in words, its text from outside: never to be markup. */
export interface FieldReport {
  /** Its station's ICAO code and name, "" for a name not known. */
  station: string;
  name: string;
  /** How far away that is, in NM, null for the airfield itself. */
  nm: number | null;
  /** Whether it is near enough for its weather to count at the airfield. */
  counts: boolean;
  /** What it is, "METAR 13:20Z" or "TAF". */
  head: string;
  /**
   * What it says in plain words, of a TAF at PlanField.at: words that Go
   * doesn't know are as sent, in quotes.
   */
  said: string;
  /** Its text as sent, of a TAF part by part. */
  sent: SentPart[];
}

export interface SentPart {
  text: string;
  /** Whether it is a part of a TAF that applies at PlanField.at. */
  now: boolean;
}

/** The wind that counts on a runway. */
export interface CountedWind {
  /** Where it is from, true, null for from any side. */
  from: number | null;
  kt: number;
  /** null for not known, and kt where a report has none. */
  gustKt: number | null;
  /** Whose it is, e.g. "ICON-D2", "TAF EDDK" or "METAR EDDK". */
  by: string;
}

/** What is said of a wind that is worse than another one. */
export interface WorseWind {
  /** E.g. "Worse than ICON-D2's 270° 12 kt". */
  words: string;
  /**
   * Whether it is to be seen: a wind that counts is worse by much, or one for
   * a time makes the runway tight, too short or without a figure.
   */
  clear: boolean;
}

/** The forecast at an airfield, for a takeoff or a landing. */
export interface FieldAir {
  /**
   * The model all of its values are of, e.g. "ICON-D2", who runs it, e.g.
   * "the DWD", and how wide its cells are, in km.
   */
  model: string;
  by: string;
  km: number;
  /**
   * Whether it is asked for at the airfield, to a tenth of a degree: else it
   * is GFS at the nearest half degree, as the airfield's own didn't come.
   */
  near: boolean;
  wind: FieldWind;
}

/** The wind at an airfield. */
export interface FieldWind {
  /** Where it is from, 1 to 360 degrees true, and its speed in kt. */
  from: number;
  kt: number;
  /** The most of the hour, never less than kt, null for not known. */
  gustKt: number | null;
}

/** What is needed on the runways of an airfield, and what is there. */
export interface Sums {
  /**
   * Why the first of ends is the one taken: the pilot picked it, or typed it
   * in, SimBrief planned it, the wind favours it, it is longer than
   * each other one, or, "ahead", none has more from ahead of what little
   * wind there is. "" is for no such reason, and for none taken.
   */
  why: "picked" | "own" | "planned" | "wind" | "longest" | "ahead" | "";
  /** Each runway in each direction, the one taken first, empty for none. */
  ends: EndSums[];
  /** What wasn't known, and what was counted instead, each a few words. */
  assumed: string[];
  /** Whose figures these are, e.g. "By the DA40 D's handbook, revision 5". */
  by: string;
  /** Where they are from, more exactly, "" for no figures. */
  source: string;
  /**
   * Why there is nothing, "" for no reason: no runway, or no figures for the
   * aircraft. Without these ends still says what is there.
   */
  reason: string;
}

/** A runway in one direction, its lengths in metres. */
export interface EndSums {
  /**
   * Its number, e.g. "08L" or "26G", "yours" for the pilot's own one without,
   * and "" for one of which it isn't known: that can't be picked.
   */
  name: string;
  /** Whether the pilot has typed it in. */
  own: boolean;
  surface: RunwaySurface;
  /** What was counted of it, e.g. "asphalt, wet, 0.3 % up". */
  about: string;
  /** Its parts, "asphalt, wet" and "0.3 % up": "" for a slope not known. */
  ground: string;
  slope: string;
  /** All of it, and how much of that is before a displaced threshold. */
  lengthM: number;
  thresholdM: number;
  /** What there is of it, down to 10 m: a landing starts at the threshold. */
  availableM: number;
  /** The wind from ahead, below 0 from behind, in kt, null for not known. */
  headKt: number | null;
  /** The wind from the right, below 0 from the left. */
  crossKt: number | null;
  /** What is needed over 50 ft, up to 10 m, 0 without a figure. */
  needM: number;
  /**
   * What is needed on a cooler day, where the temperature isn't known, 0 where
   * it is or that isn't less: needM, and all that goes by it, is a hot day's.
   */
  coolM: number;
  /** The part of it on the ground, for a picture, 0 for not known. */
  rollM: number;
  /** What is advised, up to 10 m, 0 without a figure. */
  advisedM: number;
  /** availableM less needM, below 0 for too short. */
  leftM: number;
  /**
   * "ok" for enough, "tight" for less than advised, "short" for less than
   * needed, "none" without a figure.
   */
  verdict: "ok" | "tight" | "short" | "none";
  /** Why there is no figure, "" where Sums.reason says it, or there is one. */
  reason: string;
  /** How needM and advisedM come about, of the first of Sums.ends only. */
  steps: Step[];
}

/** A line of the sum. */
export interface Step {
  text: string;
  m: number;
  /** Whether m is the distance so far, else what is added or taken off. */
  total: boolean;
}

/** What is known of an aircraft's distances. */
export interface Known {
  /** Whose book is, as Sums.by, "" for no one's. */
  by: string;
  /** Its maximum weight, which all of these are for, 0 for not known. */
  maxKg: number;
  /**
   * The handbook's at sea level and 15 °C, without wind, on a paved, dry and
   * level runway, 0 for none.
   */
  book: Own;
  /** The pilot's own, 0 for none. */
  own: Own;
}

/** Two distances over 50 ft, in metres. */
export interface Own {
  takeoffM: number;
  landingM: number;
}

/** The figures of a flight, each as in Choice. */
export interface Totals {
  minutes: number;
  trip: number;
  left: number | null;
  leftMin: number | null;
  /** null as Plan.weight is. */
  takeoffKg: number | null;
  cost: number | null;
}

/** What a flight takes without its wind, as in Choice. */
export interface StillAir {
  minutes: number;
  trip: number;
}

/** A point, and the leg to it. */
export interface PlanPoint {
  /**
   * What to call it: an airport's code, an ident, a town's name or one of
   * SkyDemon's own, else a short text of what is known, "Start", "End" or
   * its number, from 1 for the first between them, as SkyDemon's routes
   * have no names of points. The first and the last are Flight.from and
   * Flight.to where these are coded.
   */
  id: string;
  /** Whether id is a real code, ident or name, rather than such a text. */
  coded: boolean;
  kind: PointKind;
  /**
   * In full, e.g. "Bonn-Hangelar", of a reporting point that the places name
   * the codes of its airfields, e.g. "EDKB", and "" where not known.
   */
  name: string;
  /**
   * The nearest town or village of a point that isn't coded, "" for none
   * near, or before the towns are read.
   */
  near: string;
  /**
   * Whether SkyDemon's .gpx was opened and has no name for it either: then
   * there is none to get.
   */
  nameless: boolean;
  /** For a leg to it on the way of a SimBrief plan's SID or STAR, else null. */
  procedure: "SID" | "STAR" | null;
  /**
   * Whether the point is only on that way: neither the file for SkyDemon nor
   * any other made of the plan has it, as the avionics add it.
   */
  extra: boolean;
  /** The leg to it, null for the start. */
  leg: Leg | null;
  /**
   * The elevation of the airfield there, ft: of the start and the end, null
   * where it isn't known, and for the points between them.
   */
  fieldFt: number | null;
  /**
   * The altitude over it, ft: the start's is its field's, the end's 1,000
   * ft above its field, where the counting ends.
   */
  ft: number | null;
  /** Minutes after the start. */
  min: number | null;
  /** The usable fuel left there: at the start that at the takeoff. */
  left: number | null;
  /**
   * The frequencies of the start and the end, in the order they are of use in:
   * empty where none is known, and for the points between them.
   */
  radio: Radio[];
}

/** What an airfield is called on, or what of it is heard, in MHz, "118.605". */
export interface Radio {
  kind: RadioKind;
  /** More than one of a large airport. */
  mhz: string[];
}

export type RadioKind =
  | "ATIS"
  | "Weather"
  | "Ground"
  | "Tower"
  | "Information"
  | "Radio"
  | "CTAF"
  | "Unicom"
  | "Multicom";

/** A SID or a STAR of SimBrief's whose way is counted, see PlanPoint. */
export interface PlanProcedure {
  kind: "SID" | "STAR";
  /** E.g. "LAVAA5". */
  name: string;
  /** Where the SID ends or the STAR starts, e.g. "to BBBBB", "" for not told. */
  ends: string;
  /** E.g. "10R", "" for not told. */
  runway: string;
}

export interface Leg {
  nm: number;
  /** Degrees true, 1 to 360. */
  track: number;
  /** Its altitude, ft, and whether to show it as a flight level. */
  levelFt: number;
  flightLevel: boolean;
  /**
   * Where the change to its altitude is done: true for SkyDemon's "Start
   * changing level when this leg starts", false for "Change level before
   * this leg starts", so on the leg before as far as that is long enough.
   * The first leg's is from its start either way.
   */
  levelAtEnd: boolean;
  /** Where its altitude really is, see Choice.heights. */
  heightFt: number;
  /**
   * 1,000 ft above the highest ground or obstacle within 5 NM of it, rounded up
   * to 100 ft, null as long as that isn't loaded, see PlanTerrain. A hint, as it
   * doesn't know of all obstacles.
   */
  leastFt: number | null;
  /** Its own time; the legs' add up to the flight's. */
  minutes: number | null;
  /**
   * The wind on it, also in a climb or a descent, null in still air, where
   * minutes is, and for one that takes no time.
   */
  wind: LegWind | null;
  /**
   * The stations of the flight information service to call on it, where the one
   * before isn't it any more: of a VFR flight, and none where no sector of it
   * is known all the way.
   */
  fis: LegFIS[];
}

/** A station of a flight information service. */
export interface LegFIS {
  /** E.g. "Langen Information", "" for where none is known. */
  name: string;
  /** Its frequency, e.g. "125.100", or both of a sector that has two. */
  mhz: string[];
  /** How far along the leg it begins, NM, 0 for at its start. */
  after: number;
}

/** The wind on a leg, on average by time. */
export interface LegWind {
  /**
   * What it gives over the ground, see ChoiceWind. Where it turns on the way
   * that may be more than kt, which is of the mean of all of it.
   */
  tail: number;
  /** Where it is from, 1 to 360 degrees true, and its speed in kt. */
  from: number;
  kt: number;
}

/** A unit of fuel: litres, US gallons, imperial gallons, kg or pounds. */
export type FuelUnit = "L" | "USG" | "IG" | "kg" | "lb";

/**
 * The fuel. All fuel of a flight, also in its choices, is in unit, the one
 * SkyDemon shows the planned aircraft's in, so that rows compare: another
 * aircraft's is made that by volume, or by its density where one of them
 * has its fuel by mass.
 */
export interface Fuel {
  unit: FuelUnit;
  /** The other usual unit, to show beside it, and how many make 1 unit. */
  other: FuelUnit;
  otherPerUnit: number;
  /**
   * Whose amount it is: "route", as the route has it, or, where it has
   * none or for another aircraft, "usual", what SkyDemon puts in this
   * aircraft's tanks for a new route, or "full". "picked" is LoadPicks.fuel.
   */
  from: "route" | "usual" | "full" | "picked";
  /**
   * What is in the tanks at the start: usable and unusable, which is that of
   * all tanks together, also of an empty one.
   */
  tanks: number;
  unusable: number;
  usable: number;
  /** SkyDemon's taxi fuel for this aircraft, 0 for none. */
  taxi: number;
  /** climb, cruise and descent together, from the takeoff on. */
  trip: number;
  climb: number;
  cruise: number;
  descent: number;
  /** usable less taxi less trip: below 0, that much is missing. */
  left: number;
  leftMin: number;
  /** The burn an hour in cruise, for marks of whole hours. */
  burn: number;
  /** Where it runs out before the end, null where it lasts. */
  empty: Empty | null;
}

/** Where the usable fuel ends: at the start where taxiing takes it all. */
export interface Empty {
  /** Minutes after the start. */
  min: number;
  /** NM still to go. */
  toGo: number;
}

/** What can be loaded into the aircraft, fuel in Flight.fuelUnit. */
export interface Loading {
  /** All places for people and baggage, as they are loaded. */
  places: Load[];
  /** Whether it has tanks to fill, by a unit that is known. */
  hasTanks: boolean;
  /** What is in them all, also what can't be used, null where nobody knows. */
  tanks: number | null;
  /** What they hold, null where that isn't known. */
  full: number | null;
  /**
   * What the flight needs in them with its reserves, which may be more than
   * they hold: null where that isn't known, see Choice.needed.
   */
  least: number | null;
  /**
   * What the maximum weight leaves for it beside the people and the baggage,
   * below 0 for no fuel at all, null where that isn't known.
   */
  most: number | null;
  /** What a unit of it weighs, 0 where that isn't known. */
  kgPerUnit: number;
}

/** The weights, in kg. Where they are in the aircraft is Plan.balance. */
export interface Weight {
  emptyKg: number;
  /** The people and baggage by SkyDemon's names, those of 0 left out. */
  loads: Load[];
  /**
   * All fuel in the tanks at the takeoff: Fuel.tanks less Fuel.taxi, also
   * the unusable.
   */
  fuelKg: number;
  takeoffKg: number;
  /** The aircraft's maximum in SkyDemon, null without. */
  maxKg: number | null;
  /**
   * SimBrief's maximum, of a flight of its plan that has one, null with
   * another aircraft picked.
   */
  simbriefMaxKg: number | null;
  /** null with flown.limit "wind". */
  landingKg: number | null;
}

/**
 * Whether a flight stays within its aircraft's balance limits:
 * - "inside": within every one from the takeoff to the landing, and on until
 *   no fuel that can be used is left, whichever tank is emptied first.
 * - "later": within them up to the landing, whichever tank is emptied first,
 *   but outside before no usable fuel is left: by which tank that is where
 *   the first of Balance.outside has tanks true, and else in any case.
 * - "outside": outside a limit somewhere up to the landing, whichever tank
 *   is emptied first.
 * - "tanks": within them or not up to the landing, by which tank is emptied
 *   first.
 * - "unknown": see Balance.missing. The rest is null or empty then.
 */
export type BalanceState = "inside" | "later" | "outside" | "tanks" | "unknown";

/**
 * Where the flight's center of gravity is in the aircraft's weight and
 * balance envelope, by the weights of Plan.weight. While it taxies and flies
 * only its fuel gets less. The way told and drawn takes it from all tanks
 * alike, by what each holds, as SkyDemon's file doesn't say which is emptied
 * first; state and outside also count with the front tanks or the rear ones
 * emptied first. Arms across the aircraft aren't checked, see
 * Envelope.lateral.
 */
export interface Balance {
  state: BalanceState;
  /** Why it isn't known, the first the one to tell, else empty. */
  missing: BalanceMissing[];
  envelope: Envelope | null;
  /** On the runway, and after landing: kg as in Plan.weight. */
  takeoff: BalancePoint | null;
  landing: BalancePoint | null;
  /**
   * With empty tanks, also without what of the fuel can't be used: it may
   * be outside of a limit that a flight can't get to, which state and
   * outside then don't tell.
   */
  noFuel: BalancePoint | null;
  /**
   * The way from takeoff to landing, and the one from there to noFuel, each
   * from its first place to its last, to a tenth: they bend a little.
   */
  path: ArmAndMass[];
  rest: ArmAndMass[];
  /**
   * The limits it is outside of, each once: those of tanks false first, then
   * the first to be passed first, and of several at once the forward or the
   * aft one, as the weight has figures of its own: the first is the one to
   * tell. Up to the landing, but in the state "later" after it. Empty where
   * state is "inside".
   */
  outside: Breach[];
  /**
   * How near path comes to each of the four limits, the nearest first, by
   * its share of the envelope's width or height: of the states "inside" and
   * "later", else empty.
   */
  room: Margin[];
}

/** Something a balance can't be worked out without. */
export interface BalanceMissing {
  /**
   * - "envelope": the aircraft has none in SkyDemon.
   * - "envelope-type": it isn't one of arms and masses, but e.g. of moments.
   * - "corners": it can't be read, has fewer than 3 corners, or has them all
   *   on one line.
   * - "crossing": its lines cross or touch each other.
   * - "maximum": all of it is above the aircraft's maximum weight, or
   *   nothing but its lowest mass isn't, as where one of them is in pounds.
   * - "empty-weight", "empty-arm": the empty aircraft has none.
   * - "fuel": nobody knows what is in the tanks, see Plan.fuel.
   * - "fuel-weight": the fuel has no known density or unit.
   * - "arms": places have no arm, those with something on them in a Balance,
   *   any in an AircraftBalance.
   * - "pilot": nobody sits in the aircraft, as SkyDemon has 0 kg for
   *   everybody, or for the pilot whom a SimBrief plan doesn't count among
   *   its passengers.
   * - "places": it isn't known where the people or the baggage are: another
   *   aircraft, or a SimBrief plan's, has too few places for them, or none
   *   whose name says that it is for them. Or they are SkyDemon's usual ones
   *   and not those of the SimBrief plan, whose own aircraft isn't here.
   */
  what:
    | "envelope"
    | "envelope-type"
    | "corners"
    | "crossing"
    | "maximum"
    | "empty-weight"
    | "empty-arm"
    | "fuel"
    | "fuel-weight"
    | "arms"
    | "pilot"
    | "places";
  /**
   * Of "arms" the places, by SkyDemon's names, and of "places" the loads
   * without one, empty for a SimBrief plan's: those without a name left out.
   */
  places: string[];
}

/** A weight and balance envelope as SkyDemon has it. */
export interface Envelope {
  /**
   * Its corners, at least 3, in their order around it, either way, each
   * once: the line goes on from the last to the first.
   */
  corners: ArmAndMass[];
  /**
   * The aircraft's maximum weight as Weight.maxKg, but to a tenth, as the
   * corners are: the same number as the highest one's where the envelope
   * ends at it. It may be below or above that, and the lower of the two is
   * what is too heavy.
   */
  maxKg: number | null;
  /**
   * Whether the aircraft has arms or limits across it, or isn't an aeroplane
   * to SkyDemon, but e.g. a helicopter, which may only have none filled in.
   * Nothing here checks them: the page says so.
   */
  lateral: boolean;
}

/** [arm in mm, mass in kg], to a tenth. */
export type ArmAndMass = [number, number];

/** A place in an envelope, as it is written. */
export interface BalancePoint {
  mm: number;
  kg: number;
}

/**
 * A limit of an envelope: too far forward or too far aft at its mass, too
 * heavy or too light. On the line, by up to 0.5 mm, is inside.
 */
export type BalanceLimit = "forward" | "aft" | "heavy" | "light";

export interface Breach {
  limit: BalanceLimit;
  /**
   * By how much at most, at least 1: kg for "heavy" and "light", mm for the
   * others.
   */
  by: number;
  /**
   * Since when, in minutes after the takeoff, 0 for from the start on, null
   * for after the landing, in a Balance of the state "later".
   */
  min: number | null;
  /** The usable fuel left then, in Flight.fuelUnit. */
  left: number;
  /**
   * Whether it depends on which tank is emptied first. With true, by, min
   * and left are those of the worst order. With false they are of the way
   * drawn, Balance.path or rest, which is outside of it itself while no
   * order stays within the limits: another may pass it sooner and by more.
   * All are true in the state "tanks", and the first is false in "outside".
   */
  tanks: boolean;
}

export interface Margin {
  limit: BalanceLimit;
  /** The least there is, 0 for on the line, in the units of Breach.by. */
  by: number;
  /**
   * When it is, in minutes after the takeoff: 0 also where it gets nearer
   * later, but not in by.
   */
  min: number;
}

export interface Load {
  /** As the pilot named it in SkyDemon, e.g. "Front Passenger". */
  name: string;
  kg: number;
}

/**
 * Something to tell, in SkyDemonConnect's words. The notes on a SimBrief
 * plan's aircraft, weights and loads are there only with the route's own
 * aircraft, those on the cruise only with its own power, and those on its
 * changes of altitude only with its own altitudes.
 */
export interface Note {
  /**
   * What it is about, for its place on the page:
   * - "aircraft": which aircraft a SimBrief plan was matched with, or
   *   that SimBrief planned it for another one.
   * - "weight": SimBrief's weights and the aircraft's differ.
   * - "cruise": which cruise profile was taken, or that the planned one is
   *   none of the aircraft's.
   * - "power": the same of the one the pilot picked last for the aircraft, see
   *   MyPower, where SimBrief's figures alone had led to another.
   * - "fuel": that the route has no fuel or loads, and what was taken,
   *   that nobody knows the fuel, or that another aircraft has too few
   *   places for the people or the baggage.
   * - "procedures": the SID and STAR SimBrief has, whether they are counted,
   *   and that SkyDemon's file is without them, or that a file made of a
   *   SimBrief plan has none, should that have had one.
   * - "alternate": the alternate and what is odd about it: that it is the
   *   destination itself, that the route has others, which aren't counted, or
   *   one that can't be read, or that the wind there is too strong.
   * - "age": that SimBrief made the plan long ago, for another day's flight
   *   as it seems.
   * - "climb": that the aircraft has no climb or descent, so none is
   *   counted, or no ceiling to count the climb's rate by.
   * - "level": the changes of altitude a SimBrief plan has, or why they
   *   are left out, or that an altitude is below 1,000 ft above a field,
   *   above the ceiling, or never flown, as the legs at it are too short,
   *   also on the way to the alternate, or that this is too short to get up
   *   or down to it: then the fuel for the rest of the climb or descent
   *   isn't counted.
   * - "elevation": that a field's elevation isn't known, so the climb is
   *   counted from sea level.
   * - "routes": that routes of the file were left out.
   * - "runway": which runways are too short, or shorter than advised, and
   *   where the crosswind is over Plan.crossLimitKt.
   * - "way-back": what a way back the page made has otherwise than the way
   *   there, and that this has other loads by now.
   * - "daylight": that a VFR flight takes off or lands between sunset and
   *   sunrise, and that it needs a flight plan at night, which nobody has to
   *   check.
   * - "border": that a VFR flight lands in another country, or goes by an
   *   airfield there, and so needs a flight plan, which isn't to check either.
   * - "direct": that it isn't planned around airspace, see Route.direct and
   *   Route.changed, or that nobody knows whether it is, see Route.pasted.
   * - "weather": the marks of PlanField.sky at each airfield.
   */
  code:
    | "aircraft"
    | "weight"
    | "cruise"
    | "power"
    | "fuel"
    | "procedures"
    | "alternate"
    | "age"
    | "climb"
    | "level"
    | "elevation"
    | "routes"
    | "runway"
    | "way-back"
    | "daylight"
    | "border"
    | "direct"
    | "weather";
  /** The sentence, or two. */
  text: string;
  /** Whether the pilot has something to check: shown first, marked. */
  check: boolean;
}

/** The flights of a trip together, without refuelling between them. */
export interface TripTotals {
  /** Trip.id. */
  trip: string;
  /** Each flight, in the order flown, on what the ones before left. */
  flights: TripFlight[];
  /**
   * null where a flight's aircraft isn't known, the wind is too strong for
   * one, or the fuel of one can't be told in unit, and so all below, but for
   * unit and wind.
   */
  minutes: number | null;
  /**
   * What taxiing takes, before each flight, in unit, the first flight's, as
   * all fuel here.
   */
  taxi: number | null;
  /** What the flights burn, without taxi. */
  burned: number | null;
  /**
   * The usable fuel left after the last, less taxi and burned: below 0, that
   * much is missing. null also where the flights are in different aircraft,
   * or where nobody knows what is in the tanks.
   */
  left: number | null;
  leftMin: number | null;
  /** The Choice.ruleMin of the last. */
  ruleMin: number;
  unit: FuelUnit;
  /** Whether all flights are in their wind, else all are in still air. */
  wind: boolean;
  /** What all cost, see Choice.cost: null also where that of one isn't known. */
  cost: number | null;
}

export interface TripFlight {
  /** Flight.id, with the picks as taken: also by which route, see TripArg. */
  flight: string;
  picks: Picks;
  minutes: number | null;
  /** Whether the wind is too strong for it: then its minutes are null. */
  blown: boolean;
  /** Its taxi fuel, and what it burns after that. */
  taxi: number | null;
  burned: number | null;
  /**
   * The usable fuel left after it, null where nobody knows: also for each
   * flight after one in too strong a wind in the same aircraft.
   */
  left: number | null;
  /**
   * The flight before it in the same aircraft, by Flight.id, whose left it
   * goes on with: null for the aircraft's first, and where nothing is
   * counted.
   */
  after: string | null;
  /**
   * As Needed.spare and Needed.short of this flight, but of what the ones
   * before it leave in the tanks: below 0, that much is missing for it with
   * its reserves, though its own file may have enough. spare is null where
   * nobody knows what they leave, or what it needs, see Choice.needed.
   */
  spare: number | null;
  short: Needed["short"] | null;
  /**
   * As those of Choice, and Balance.outside and Balance.room, of any state,
   * but with what the ones before it leave in the tanks, or, for the
   * aircraft's first, with its own file's fuel. Which tank that is in goes by
   * all that was burned since that first one: from all alike, or, for state
   * and outside, also with the front or the rear ones emptied first. All are
   * null or empty where nobody knows it, and where nothing usable is left.
   * Breach.left is in Flight.fuelUnit.
   */
  takeoffKg: number | null;
  maxKg: number | null;
  balance: BalanceState | null;
  outside: Breach[];
  room: Margin[];
}

// ---------------------------------------------------------------------
// The hand-overs.

/** A file for SkyDemon, its content beside it. */
export interface SkyDemonFile {
  /**
   * E.g. "EDKB-EDFE 6,500 ft, 55 %.flightplan", or
   * "EDDK-EDFM (SimBrief, sim only).flightplan": a name Windows, Android
   * and iOS take.
   */
  name: string;
  /** Whether it is the pilot's file, byte for byte. */
  same: boolean;
  /** Whether SkyDemon gets the aircraft with it, else its name only. */
  wholeAircraft: boolean;
  /** Whether it is for the simulator only, as its name says then too. */
  simulatorOnly: boolean;
}

/** A way back, its content beside it. */
export interface WayBackFile {
  /** E.g. "EDFE-EDKB.flightplan", as SkyDemonFile.name is. */
  name: string;
}

/** The route of a text, its content beside it. */
export interface PastedFile {
  /** E.g. "EDKB-EDFE direct.flightplan", as SkyDemonFile.name is. */
  name: string;
  /**
   * The files of the ground on its way that aren't read, see
   * PlanTerrain.files: its altitude is without that ground then.
   */
  terrain: string[];
}

/** A route as text, as far as the page knows it. */
export interface RouteText {
  /** Its points, each with the altitude the text has for the leg to it. */
  points: RoutePoint[];
  /** The words that are none, each once: e.g. an airway or a SID. */
  unknown: string[];
  /** Whether the first word and the last one are points: else it has no ends. */
  whole: boolean;
  /** All its way, NM. */
  nm: number;
}

export interface Suggestions {
  /** The likeliest first, four at most. */
  found: Suggestion[];
}

/** A point that a word may become. */
export interface Suggestion {
  /** Its nm is from the point before in the text, 0 without one. */
  point: RoutePoint;
  /** What is before the cursor then, in the place of SuggestArg.before. */
  before: string;
}

/** A route by the points asked for. */
export interface Sketch {
  points: RoutePoint[];
  /** All its way, NM. */
  nm: number;
  /**
   * How long it takes in still air, and what it burns, in Flight.fuelUnit: null
   * for a flight without its aircraft.
   */
  minutes: number | null;
  trip: number | null;
  /** Whether it is the route as picked. */
  same: boolean;
}

/** Airfields to fly to are looked for by this, see Calls.destinationsRequest. */
export interface DestinationsArg {
  /** The airfield to leave from, as RouteTextArg.text: its code or its name. */
  from: string;
  /** As PasteArg.aircraft and PasteArg.ready. */
  aircraft: string;
  ready: string;
  /** When it leaves, ms. */
  departure: number;
  /** When it leaves for home from wherever it is then, ms, null for never. */
  back: number | null;
  /** The longest flight each way, 15 to 240. */
  minutes: number;
  now: number;
}

export interface DestinationsRequest {
  /** Why there is nothing to ask for, null where there is. */
  why: DestinationsWhy | null;
  /** Where to ask for the weather at the airfields, null for nothing. */
  fieldsUrl: string | null;
  /** And for the wind and the sky on the ways there. */
  wayUrl: string | null;
  /** As PastedFile.terrain. */
  terrain: string[];
}

/**
 * Why there is nothing to ask for: from isn't an airfield that is known, no
 * forecast reaches the last departure, the aircraft has no figures of a cruise,
 * or no airfield about as far has a paved runway that is long enough.
 */
export type DestinationsWhy = "from" | "ahead" | "cruise" | "none";

/** The bytes in are both answers, the airfields' first. */
export interface DestinationsFindArg {
  /** As asked destinationsRequest, now too. */
  search: DestinationsArg;
  fieldsStatus: number;
  /** How many of the bytes are the airfields'. */
  fieldsSize: number;
  /** 0 where none came. */
  wayStatus: number;
}

export interface Destinations {
  /** The departure as the flight leaves. */
  home: DestinationPlace;
  /**
   * And as the first of the flights back of found lands, with the marks that are
   * so for all of them, null without one.
   */
  back: DestinationPlace | null;
  /** When the last of them lands, ms. */
  backLast: number | null;
  /** The best first, 12 at most. */
  found: Destination[];
  /** Those that fit, too, the best first. */
  others: DestinationPlace[];
  /** Whether the flights are counted in the wind, else in still air. */
  wind: boolean;
  /** The models that the weather at the airfields is by, e.g. "ICON-D2". */
  by: string[];
}

export interface Destination {
  /** As the flight lands there. */
  place: DestinationPlace;
  /** Its country's name, "" for the departure's and for not known. */
  country: string;
  nm: number;
  /** The true track there. */
  track: number;
  minutes: number;
  /** The runway for the landing in that wind. */
  lengthM: number;
  /** What the landing leaves of it, null for an aircraft without figures. */
  leftM: number | null;
  /** Whether that is on a wet runway, which the flight's page has as dry. */
  wet: boolean;
  /** The flight back, null without one. */
  back: DestinationBack | null;
}

export interface DestinationBack {
  /**
   * The destination as the flight back leaves, its marks those of the way, too,
   * and of its landing at home what Destinations.back doesn't have.
   */
  place: DestinationPlace;
  minutes: number;
}

/** An airfield with its weather as a flight is there. */
export interface DestinationPlace {
  airfield: Airfield;
  lat: number;
  lon: number;
  /** When that is, ms. */
  at: number;
  /** Null for not known. */
  weather: DestinationWeather | null;
  /** What speaks against it, none of it a sign that it can't be flown to. */
  marks: Mark[];
}

/** The weather of the model that counts there, each null for not known. */
export interface DestinationWeather {
  /** "" for not known. */
  sky: DestinationSky | "";
  tempC: number | null;
  wind: FieldWind;
}

/** What the sky looks like by the model. */
export type DestinationSky =
  "clear" | "part" | "cloudy" | "fog" | "rain" | "snow" | "storm";

/** A changed route, its content beside it. */
export interface RerouteFile {
  /** E.g. "EDKB-EDFE changed.flightplan", as SkyDemonFile.name is. */
  name: string;
}

export interface FoundPoints {
  /** The likeliest first, a few at most. */
  found: FoundPoint[];
}

/** A point to put into a route. */
export interface FoundPoint {
  /** At the altitude of the leg it is put into. */
  point: RoutePoint;
  /** Before which of the points it is the least way more, from 1. */
  at: number;
  /** How much that is, NM. */
  moreNm: number;
  /** Whether the route has it already. */
  here: boolean;
}

/** SimBrief's dispatch page, filled in with the flight. */
export interface SimBriefLink {
  /** An https link of SimBrief's, for the pilot to open. */
  url: string;
  /**
   * What SimBrief can't be told: "power", as it plans with a cruise
   * profile of its own, "weights", the fuel and payload, as the link
   * would be too long, "alternate", for the same, "aircraft", as only its
   * registration is known, and "airfields", as the departure or the
   * destination has no ICAO code.
   */
  left: ("power" | "weights" | "aircraft" | "alternate" | "airfields")[];
  /**
   * The altitude SimBrief gets, which any changes it gets begin from, as
   * shown, e.g. "4,500 ft" or "FL90", "" for none.
   */
  level: string;
  /**
   * Whether the route has several altitudes and SimBrief gets only one,
   * level: the planned one, see Choice.kt, which needn't be the first
   * leg's. It gets all where the first leg has that one and they change to
   * flight levels only.
   */
  steps: boolean;
  /** The off-block time sent, null for none. */
  departure: number | null;
  /**
   * Whether that is the route's own: false where the route has none, or one
   * that is past, too soon or too far ahead, so that the next that can be
   * planned was sent, and for another one of an Air.
   */
  planned: boolean;
}

/** A flight as an ICAO flight plan. */
export interface FlightPlan {
  /**
   * VATSIM's flight plan form, filled in: nothing is filed until the pilot
   * does it there. null for a route too long for a link.
   */
  vatsim: string | null;
  /** Whether that is without the alternate, as it is too long with it. */
  withoutAlternate: boolean;
  /** The ICAO flight plan message, an item a line. */
  message: string;
  /**
   * What the message has a placeholder for, as nobody told it, e.g. "aircraft
   * type (ZZZZ)".
   */
  missing: string[];
  /**
   * The time off blocks: as in SimBriefLink.departure, but there always is
   * one, in some 15 minutes where the route's is past or a day away.
   */
  departure: number;
  /**
   * What the message has no place for, and the pilot types in: how long the
   * fuel lasts, and how many are aboard, the pilot too. null for not known.
   */
  enduranceMin: number | null;
  aboard: number | null;
}

/** A flight's route and its altitudes, without the aircraft and its people. */
export interface ShortRoute {
  /**
   * Its points and altitudes as a text that routeText of another pilot's page
   * reads as the same ones, by what that page knows, e.g. "EDKB/N0110A045 SGB
   * EDFE": "" where there is none.
   */
  text: string;
}

/** A flight's route for Navigraph Charts. */
export interface ChartsRoute {
  /** Charts' page, which makes a flight of it, with its altitude and alternate. */
  url: string;
  /** The same in Charts' app, which the page doesn't hand it on to. */
  app: string;
  /**
   * Whether both ends are codes or idents: else one is a position, which Charts
   * may not take.
   */
  coded: boolean;
}

/**
 * A flight, or a trip, to send as a link: what of it is of people, for the page
 * to say.
 */
export interface SentFlight {
  /** How many flights it is, 1 but for a trip. */
  flights: number;
  /**
   * The people and the baggage in it, by their places' names: one that is alike
   * on several flights once.
   */
  aboard: Load[];
  /** Those of its aircraft. */
  registrations: string[];
  /** Whether it has all of each aircraft, not only its name. */
  wholeAircraft: boolean;
}

/** A value to show: a number with its unit, or a text. */
export interface Value {
  /** null for a text. */
  number: number | null;
  /** What the number is in, kg also for a weight, and "" for a text. */
  unit: "" | "kt" | "min" | "ft" | "NM" | FuelUnit | BurnUnit | PerFuelUnit;
  /** The text, "" for a number. */
  text: string;
}

/** A burn: fuel an hour. */
export type BurnUnit = "L/h" | "USG/h" | "IG/h" | "kg/h" | "lb/h";

/** How far the aircraft gets with a unit of fuel. */
export type PerFuelUnit = "NM/L" | "NM/USG" | "NM/IG" | "NM/kg" | "NM/lb";

// ---------------------------------------------------------------------
// SimBrief, the wind and the airports.

export interface SimBriefRequest {
  /**
   * What to fetch, on a tap only: SimBrief asks apps not to ask by
   * themselves. Also the link to open and save the plan by hand where
   * SimBrief's answer can't be read by a page of another site.
   */
  url: string;
  /** The user as sent, e.g. without spaces around it: to remember. */
  user: string;
}

/** What came back for WindsRequest.fieldsUrl, see fieldWinds. */
export interface FieldWindsArg {
  /** Winds.id of the forecast it goes with. */
  winds: string;
  /** WindsRequest.fieldsUrl, as asked. */
  url: string;
  status: number;
}

/** What to ask Open-Meteo for. */
export interface WindsRequest {
  /**
   * When each flight asked for leaves, by Flight.id, for Air.departure: as
   * the pilot has set it, as far as that counts, else by its route, each as
   * long as it is ahead, else in some 15 minutes. A later one of a trip that
   * the pilot has set none for leaves half an hour after the one before has
   * landed in still air, or later. Where the pilot has moved one of a trip, a
   * route's time that no forecast reaches yet doesn't count either. One the
   * trip has twice is here with its first time.
   */
  departures: Record<string, number>;
  /**
   * What to fetch, once the pilot wants it. It names places near all routes,
   * the ways to their alternates and all their airfields, to half a degree,
   * altitudes and hours, but nothing else of the flights. The air at the
   * airfields is in it, see PlanField. The alternates are left out where that
   * would be more than may be asked for at once. null where why says so.
   */
  url: string | null;
  /**
   * What to fetch once url's answer is read, for fieldWinds: it names all
   * airfields and alternates of the flights, 24 at most, to a tenth of a
   * degree, which tells which they are, the models and the same hours. null
   * where url is.
   */
  fieldsUrl: string | null;
  /**
   * Why there is nothing to ask for: "ahead", the flight leaves in more than
   * 7 days, or "far", its way is longer than may be asked for at once. Of a
   * trip for which that is so only the flight itself is asked for.
   */
  why: "ahead" | "far" | null;
  /** How many places url names. */
  places: number;
  /**
   * Winds.id of the forecast got last that is for all of these flights, null
   * without one. With it nothing needs to be asked for, but a newer one. It
   * may lack the way to an alternate, see Diversion.wind.
   */
  have: string | null;
  /**
   * Whether have is without the own air of an airfield of these flights while
   * it has that of others, as with a flight opened later: then it is to be
   * asked for like an old one, and counts all the same where none comes. false
   * where fieldWinds has read nothing for it.
   */
  lacks: boolean;
}

/** A forecast read. */
export interface Winds {
  /**
   * Made of the address and of when it came: the same for the same answer
   * read again after a reload.
   */
  id: string;
  /** When it came, WindsArg.got. */
  got: number;
  /** How many places it is for. */
  places: number;
}

export interface AirportsRead {
  /** How many airfields there are. */
  count: number;
}

// ---------------------------------------------------------------------
// The aircraft's page.

/**
 * An aircraft of SkyDemon's: what it does, and what it is compared with,
 * SimBrief's of a plan or another one of SkyDemon's.
 */
export interface AircraftPage {
  /** SkyDemon's, null for a plan without one. */
  skydemon: Aircraft | null;
  /**
   * SimBrief's of the plan found, also where it isn't compared, null
   * without an open plan.
   */
  simbrief: SimBriefAircraft | null;
  /** What it is compared with, as AircraftPageArg.beside, never null. */
  beside: string;
  /**
   * SkyDemon's column and SimBrief's, in the order to show, see
   * AircraftRow.state.
   */
  rows: AircraftRow[];
  /**
   * What to type into SimBrief's airframe, in the order of its form, empty
   * without SkyDemon's aircraft.
   */
  copy: CopyValue[];
  /** SkyDemon's envelope, null without its aircraft. */
  balance: AircraftBalance | null;
  /** The next four are null without SkyDemon's aircraft. */
  performance: Performance | null;
  tanks: AircraftTanks | null;
  weights: AircraftWeights | null;
  rate: Rate | null;
  /** As Plan.known, null without SkyDemon's aircraft. */
  known: Known | null;
  /** As Plan.crossLimitKt. */
  crossLimitKt: number;
  /** The two aircraft of SkyDemon's, null unless beside is one. */
  pair: AircraftPair | null;
}

/**
 * Whose an altitude or a power is: "flight" as the flight's route has it,
 * "pick" as the pilot picked it on Plan, "last" a power picked there last for
 * the aircraft, see MyPower, where SimBrief's plan is closest to another,
 * "simbrief" of SimBrief's plan, of a power the one closest to it, and "" for
 * nobody's.
 */
export type Whose = "" | "flight" | "pick" | "last" | "simbrief";

/**
 * What SkyDemon has no value for, and so the figures are without: the climb
 * or the descent isn't counted, no taxi fuel is taken off. Without a ceiling
 * the climb rate at sea level is counted all the way up, without a rate at
 * the ceiling it falls to 0 there: both only of an aircraft with a climb.
 */
export type Lack =
  "climb" | "descent" | "taxi-fuel" | "ceiling" | "ceiling-rate";

/**
 * What an aircraft does at an altitude by its values in SkyDemon, in still
 * air: as a flight of it is worked out, see Plan. The first altitude is the
 * planned one, and they go up to its ceiling, or to the higher one of two
 * aircraft.
 */
export interface Performance {
  levelFt: number;
  /** The planned one, also above the last of levelsFt, null for none. */
  plannedFt: number | null;
  /** Whose that is. */
  levelOf: Whose;
  /** 1,000 ft down and up, null at the end. */
  lowerFt: number | null;
  higherFt: number | null;
  /** All to pick from, the lowest first: every 500 ft, and levelFt. */
  levelsFt: number[];
  /** What all fuel here is in. */
  unit: FuelUnit;
  /** Its powers in its order, each name once, empty without a cruise. */
  powers: PowerFigures[];
  /**
   * PowerFigures.name of those to show first, which are the ones Plan
   * compares: six at most, around the planned one.
   */
  near: string[];
  /** PowerFigures.name of the planned one, null without a flight or plan. */
  plannedPower: string | null;
  /** Whose that is. */
  powerOf: Whose;
  /** What SkyDemon has as well, but can't be planned with. */
  gaps: PowerGap[];
  lacks: Lack[];
  /**
   * null: not filled in in SkyDemon, and the planner counts none; also
   * where the altitude is above the ceiling.
   */
  climb: ClimbFigures | null;
  descent: DescentFigures | null;
  ceilingFt: number | null;
  /**
   * null without a ceiling, for profiles without altitudes, and where one of
   * gaps without an airspeed may be faster.
   */
  fastest: Fastest | null;
  /** Best glide, indicated, null for what isn't filled in. */
  glideKt: number | null;
  glideRatio: number | null;
}

/** A power in level cruise at Performance.levelFt. */
export interface PowerFigures {
  /** The cruise profile's name, "" for the only one without. */
  name: string;
  /** True airspeed. */
  kt: number;
  /** The indicated airspeed it is made of, null for one saved as true. */
  indicatedKt: number | null;
  /** Fuel an hour. */
  burn: number;
  /** NM for one unit of fuel: to a tenth, below 2 to a hundredth. */
  perUnit: number;
  hundred: Hundred;
  /** null without the tanks' size, or where they don't last for it. */
  full: FullTanks | null;
  /**
   * The lowest and the highest altitude SkyDemon has it at: beyond them it
   * is counted as there. null for one without altitudes, which is the same
   * at each.
   */
  fromFt: number | null;
  topFt: number | null;
}

/** A power without an airspeed or a burn somewhere: a flight needs both. */
export interface PowerGap {
  name: string;
  without: "airspeed" | "burn" | "both";
  /** The lowest altitude it is so at, null for one without altitudes. */
  levelFt: number | null;
}

/** What 100 NM of it take. */
export interface Hundred {
  min: number;
  fuel: number;
}

/**
 * The usable fuel of full tanks less taxi fuel: a climb from sea level, the
 * cruise, and a descent to sea level, without reserve.
 */
export interface FullTanks {
  min: number;
  nm: number;
}

/** A climb from sea level to Performance.levelFt. */
export interface ClimbFigures {
  min: number;
  fuel: number;
  nm: number;
  /** ft/min; at the ceiling null without one. */
  rateSeaLevel: number;
  rateCeiling: number | null;
  indicatedKt: number;
  /** Fuel an hour. */
  burnSeaLevel: number;
  burnCeiling: number;
}

/** A descent from Performance.levelFt to sea level. */
export interface DescentFigures {
  min: number;
  fuel: number;
  nm: number;
  /** ft/min. */
  rate: number;
  indicatedKt: number;
  /** Fuel an hour. */
  burn: number;
}

/**
 * The highest true airspeed of all its powers up to its ceiling, at the
 * lowest full 1,000 ft it has it at.
 */
export interface Fastest {
  kt: number;
  /** PowerFigures.name, or PowerGap.name of one that only has no burn. */
  power: string;
  levelFt: number;
}

/**
 * What an aircraft's fuel is set to in SkyDemon, each in the unit SkyDemon
 * shows it in first, then in the other usual one, and empty for none.
 */
export interface AircraftTanks {
  usable: Value[];
  capacity: Value[];
  unusable: Value[];
  taxi: Value[];
  landing: Value[];
  /** Minutes and percent of the trip fuel, 0 for none. */
  holdingMin: number;
  finalMin: number;
  contingencyPercent: number;
}

/** Weights in kg, null for not known, and arms in mm. */
export interface AircraftWeights {
  empty: number | null;
  maximum: number | null;
  /** With full tanks at the takeoff, below 0 for that much too heavy. */
  payload: number | null;
  /** From the front to the back, each once. */
  seatArms: number[];
  tankArms: number[];
}

/** Two aircraft at one altitude, Performance.levelFt of the first. */
export interface AircraftPair {
  second: Aircraft;
  /** As Performance.lacks. */
  secondLacks: Lack[];
  /** What its fuel is in: the first one's unit, or its own, see PairSide. */
  secondUnit: FuelUnit;
  /** As Performance.powers and gaps. */
  secondPowers: PowerFigures[];
  secondGaps: PowerGap[];
  /** PowerFigures.name of the first one's power, null without a cruise. */
  power: string | null;
  /**
   * The second's, of the same name or percentage, else at the same place
   * from the slowest to the fastest of its own: the same at each altitude.
   */
  secondPower: string | null;
  /** The first one's powers beside power, the slower first, null at the end. */
  lowerPower: string | null;
  higherPower: string | null;
  /** Those that don't get to the altitude, the first one first. */
  above: PairAbove[];
  /**
   * The highest both get to in steps down from here, null where above is
   * empty, or for none.
   */
  reachableFt: number | null;
  /**
   * In the order to show, without the ones neither has a value for, but
   * with a ceiling a climb is counted without.
   */
  rows: PairRow[];
}

/** One of two aircraft that climbs to mostFt at most. */
export interface PairAbove {
  of: "first" | "second";
  mostFt: number;
}

export interface PairRow {
  what:
    | "airspeed"
    | "burn"
    | "hundred"
    | "full"
    | "climb"
    | "descent"
    | "ceiling"
    | "usable-fuel"
    | "payload"
    | "empty-weight"
    | "maximum-weight";
  first: PairSide;
  second: PairSide;
  /**
   * The second's less the first's, value by value, of the figures as shown:
   * null for a text, for how far a unit of fuel lasts, and where one is
   * missing or in another unit.
   */
  differences: (number | null)[];
}

export interface PairSide {
  /**
   * The figures, the one to show in large first: of a burn also how far a
   * unit lasts, of the ways the time and the fuel, of full tanks the time
   * and the way. The fuel is in the first one's unit, or in its own where
   * its density isn't known. Empty: see why.
   */
  values: Value[];
  /** "not-enough": the full tanks don't last for the climb and descent. */
  why: "" | "not-filled-in" | "above-ceiling" | "not-known" | "not-enough";
}

/** An aircraft's weight and balance envelope without a flight. */
export interface AircraftBalance {
  /**
   * What no flight's balance could be worked out without, as in
   * Balance.missing, but for "arms", which a place that stays empty doesn't
   * need. What depends on the flight isn't among them: "fuel", "pilot" and
   * "places". The envelope, or the empty aircraft, may be there all the
   * same.
   */
  missing: BalanceMissing[];
  /** null without one to draw, see missing. */
  envelope: Envelope | null;
  /** The empty aircraft, null without its weight or its arm. */
  empty: BalancePoint | null;
}

export interface SimBriefAircraft {
  /** The ICAO type and the registration, "" for none. */
  type: string;
  registration: string;
  /** OpenFile.id of the plan. */
  file: string;
}

export interface AircraftRow {
  /** What the row is of. A level it is at is levelFt. */
  what:
    | "type"
    | "registration"
    | "empty-weight"
    | "maximum-weight"
    | "usable-fuel"
    | "taxi-fuel"
    | "cruise"
    | "burn"
    | "equipment";
  /** For a cruise or a burn: at this altitude. */
  levelFt: number | null;
  /**
   * What SkyDemon has, usually one value, two for the same in two units
   * and for a cruise's airspeed and which one it is, e.g. "true, at 65 %".
   * Empty: not known.
   */
  skydemon: Value[];
  /** What SimBrief's plan has. Empty: not known. */
  simbrief: Value[];
  /**
   * "different" and "same", also as good as the same; "about" for an
   * airspeed or a burn in cruise about the same, within 3 %; "unknown" where
   * either doesn't have it, e.g. all of them where nothing of SimBrief's
   * is compared.
   */
  state: "different" | "same" | "about" | "unknown";
  /** SimBrief's less SkyDemon's, in skydemon[0]'s unit, null for texts. */
  difference: number | null;
  /**
   * Why it may differ, or that it means the same, e.g. "counted as the same
   * model" of two types, "" for nothing.
   */
  note: string;
}

/** A value to copy into SimBrief, one tap each. */
export interface CopyValue {
  what:
    | "type"
    | "registration"
    | "empty-weight"
    | "maximum-weight"
    | "maximum-fuel"
    | "equipment"
    | "name";
  /** What to copy, as SimBrief's field takes it, e.g. "825". */
  text: string;
  /** What the field is in, "" for a text. */
  unit: "" | "kg" | "lb";
}

/** An aircraft made of a SimBrief plan, its .aircraft file beside it. */
export interface Starter {
  /** E.g. "DA40 (SimBrief, sim only) (D-EXXX).aircraft". */
  name: string;
  /** What is in it, of the plan. */
  filled: StarterValue[];
  /**
   * What the pilot fills in in SkyDemon, as the plan doesn't have it.
   * "fuel-type" is always there, though the file has AvGas 100LL:
   * SkyDemon has no aircraft without a kind of fuel, so it is to be changed
   * where the aircraft takes another.
   */
  empty: (
    | "climb"
    | "descent"
    | "seat-arms"
    | "tank-arms"
    | "limits"
    | "usable-fuel"
    | "equipment"
    | "ceiling"
    | "fuel-type"
  )[];
}

export interface StarterValue {
  what: AircraftRow["what"];
  value: Value;
}

declare global {
  /** Set by cmd/web once it runs. */
  var planner: Planner;
}
