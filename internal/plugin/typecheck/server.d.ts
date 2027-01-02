// The JSON SkyDemonConnect's route server sends the plugin's scripts, and
// takes from the EFB app, as its Go types make it: see internal/route,
// internal/aircraft and internal/routeserver. TestServerTypes checks
// each interface's keys against the json tags of its Go type, a key
// optional where it is omitempty. A Go slice without omitempty may be
// nil, which is null in JSON; a pointer too.

// route.Route: the route last saved in SkyDemon, see routeOf.
interface ServerRoute {
  id: string;
  name: string;
  routeNumber: number;
  routeCount: number;
  follows: string;
  picked?: boolean;
  // Never null: the server serves no route without points.
  points: ServerPoint[];
  airports?: string[];
  savedAt: number;
  levelFt: number;
  flightLevel: boolean;
  vfr: boolean;
  aircraft: ServerAircraft;
  loads: ServerLoad[] | null;
  fuelUnit: string;
  fuelShown: string;
  fuelUnitAssumed: boolean;
  performance: ServerPerformance | null;
  profile: ServerProfile | null;
  aircraftKey?: string;
  cockpitSetup: boolean;
  cockpitLoads: boolean;
  cockpitNext: boolean;
  cockpitBug: boolean;
  cockpitRefuel: boolean;
  cockpitSetupDone?: string;
  cockpitSetupRun?: number;
  cockpitSetupPlan?: number;
  cockpitSetupState?: string;
  cockpitBugDone?: string;
  avionicsPlan?: string;
  avionicsProcedures?: string;
  routeState?: string;
  routeText?: string;
  routeChosen?: boolean;
  notices?: ServerNotice[];
  simFlight?: number;
  takeoff?: ServerTakeoff;
  gdl90Weather?: number;
  wanted?: ServerWanted;
  alternate?: ServerAlternate;
  alternates?: string[];
  noAirfield?: string;
  savedOver?: string;
  procedures?: ServerProcedures;
  formRoutes?: ServerFormRoute[];
  formRevision?: string;
  version?: string;
  window?: string;
  notConnected?: string;
}

// route.Alternate: where to go instead of the route's destination.
interface ServerAlternate {
  code: string;
  lat: number;
  lon: number;
  levelFt: number;
  flightLevel: boolean;
}

// route.Procedures: the SID and the STAR SimBrief planned for the route.
interface ServerProcedures {
  sid?: string;
  sidVia?: string;
  sidTo?: string;
  sidPoints?: string;
  runway?: string;
  star?: string;
  via?: string;
  starTo?: string;
  starPoints?: string;
  arrivalRunway?: string;
}

// route.FormRoute: a route of the route's file the forms can be filled
// in with, see FileOpener.
interface ServerFormRoute {
  number: number;
  name: string;
}

// route.Wanted: what the pilot has the route plugin do from the EFB app's
// page.
interface ServerWanted {
  do: string;
  route?: string;
}

// route.Notice: what SkyDemonConnect tells the pilot while MSFS runs, in
// place of its tray's balloons.
interface ServerNotice {
  id: number;
  text: string;
  warning: boolean;
}

// route.Point: a point of the route.
interface ServerPoint {
  lat: number;
  lon: number;
  levelFt: number;
  flightLevel: boolean;
  levelAtEnd: boolean;
  aerodrome: boolean;
  type: string;
  name?: string;
  ident?: string;
  nameFrom?: string;
}

// route.Aircraft: the aircraft the route is planned for.
interface ServerAircraft {
  name: string;
  registration: string;
}

// route.Load: what a loading point of the route holds.
interface ServerLoad {
  name: string;
  fuel: boolean;
  amount: number;
}

// route.CruiseEntry: one level of a cruise profile.
interface ServerCruiseEntry {
  levelFt: number;
  kt: number;
  burn: number;
}

// route.CruiseProfile: a cruise profile of the aircraft's.
interface ServerCruiseProfile {
  cruise: string;
  trueAirspeed: boolean;
  entries: ServerCruiseEntry[] | null;
}

// route.Performance: the aircraft's performance the route is planned
// with.
interface ServerPerformance {
  cruise: string;
  trueAirspeed: boolean;
  entries: ServerCruiseEntry[] | null;
  climbFpm: number;
  climbFpmCeiling: number;
  climbKias: number;
  climbBurn: number;
  climbBurnCeiling: number;
  descentFpm: number;
  descentKias: number;
  descentBurn: number;
  ceilingFt: number;
  taxiFuel: number;
  others?: ServerCruiseProfile[];
}

// route.Profile: the aircraft's masses, fuel and reserves, to check the
// sim's aircraft and the fuel left against.
interface ServerProfile {
  emptyKg: number;
  maxKg: number;
  envelopeMaxKg: number;
  fuelCapacity: number;
  fuelUnusable: number;
  fuelKgPerL: number;
  reserveMin: number;
}

// aircraft.Sim: the sim's aircraft as the EFB app sends it to /aircraft.
interface SimAircraft {
  title: string;
  atcId: string;
  atcModel: string;
  emptyLbs: number;
  maxGrossLbs: number;
  engineType: number;
  fuelLbsPerGal: number;
  unusableGal: number;
  tanks: SimTank[];
  stations: SimStation[];
  climbKt: number;
  cruiseKt: number;
  cruiseAltFt: number;
  fuelFlowPph: number;
}

// aircraft.SimTank: a fuel tank, with its capacity in US gallons.
interface SimTank {
  name: string;
  gal: number;
}

// aircraft.SimStation: a payload station, with its weight now.
interface SimStation {
  name: string;
  lbs: number;
}

// aircraft.Measured: the cruise measured the EFB app posts to /measured.
interface MeasuredCruise {
  title: string;
  levels: MeasuredLevel[];
}

// aircraft.Level: a level of a cruise measured.
interface MeasuredLevel {
  altFt: number;
  kt: number;
  gph: number;
  minutes: number;
}

// aircraft.Result: /aircraft's answer, the SkyDemon aircraft made.
interface AircraftResult {
  file: string;
  folder: string;
  skydemonFolder: string;
  fromSim: string[] | null;
  fromSimBrief: string[] | null;
  defaults: string[] | null;
  handbook: string[] | null;
  measured: string[] | null;
  simBrief: string;
}

// routeserver.Imported: what an import of the latest SimBrief plan for the
// EFB app did, or, with ask, the ID of the question text asks, which a
// POST to /simbrief-answer answers; the answer's has no ask. opens says
// that a POST to /simbrief-open opens the plan saved, which answers text.
// brief is what the page shows of text, without what it has with the route.
interface ImportResult {
  text: string;
  brief?: string;
  ask?: string;
  warns?: boolean;
  opens?: boolean;
}

// routeserver.SetupState: whether the cockpit set-up, the fuel and payload
// in it, the next frequency on standby, the heading bug and course and the
// fuel at a stop are on, as /cockpit-setup answers.
interface SetupResult {
  cockpitSetup: boolean;
  cockpitLoads: boolean;
  cockpitNext: boolean;
  cockpitBug: boolean;
  cockpitRefuel: boolean;
}

// routeserver.FISAnswer: the FIS of an airport, or of the aircraft in
// flight, as /fis answers.
interface ServerFIS {
  mhz?: number;
  name?: string;
  sector?: string;
  edgeNm?: number;
  limitFt?: number;
  reason?: string;
}

// A place in an aircraft's envelope: its arm in mm and its mass in kg.
type ArmAndMass = [number, number];

// balance.Part: a part of a flight's way, past a limit or not.
interface BalancePart {
  past: boolean;
  at: ArmAndMass[];
}

// balance.Place: the aircraft as the table has it, limits its forward and its
// aft one at that mass, out whether it is outside.
interface BalancePlace {
  mm: number;
  kg: number;
  limits: [number, number];
  out: boolean;
  outMm: boolean;
  outKg: boolean;
}

// balance.Picture: a balance in every word and line shown of it, see there.
interface BalancePicture {
  state: "inside" | "later" | "outside" | "tanks";
  tone: "ok" | "warn" | "bad";
  where: string;
  says: string;
  note: string;
  warn: string;
  limit: "forward" | "aft" | "heavy" | "light";
  topKg: number;
  cut: boolean;
  outline: ArmAndMass[];
  edge: ArmAndMass[];
  ruler: [ArmAndMass, ArmAndMass];
  way: BalancePart[];
  rest: ArmAndMass[];
  takeoff: BalancePlace;
  landing: BalancePlace;
  noFuel: BalancePlace;
}

// balance.Answer: a route's balance as planned, as /balance answers, null
// where there is nothing to show, and then why, or "".
interface BalanceAnswer {
  balance: BalancePicture | null;
  missing: string;
}

// route.Takeoff: the takeoff of the flight in the air.
interface ServerTakeoff {
  agoSec: number;
  lat: number;
  lon: number;
  landings: number;
}

// weatherpost.Post: the sim's METARs as the EFB app sends them to
// /weather.
interface WeatherPost {
  metars: SimMETAR[] | null;
  simFlight: number;
}

// weatherpost.PostedMETAR: a METAR of the sim's, by its station, with
// where the station's airport lies, where known.
interface SimMETAR {
  ident: string;
  text: string;
  lat?: number;
  lon?: number;
}

// The package distances' words: an operation, a runway's state, how what is
// needed compares with what is there, and why a runway is the one taken.
type DistancesOp = "takeoff" | "landing";
type DistancesState = "dry" | "wet" | "water" | "wetsnow" | "drysnow";
type DistancesVerdict = "ok" | "tight" | "short" | "none";
type DistancesWhy =
  "picked" | "own" | "planned" | "wind" | "longest" | "ahead" | "";

// distances.Own: the pilot's own figures over 50 ft, in metres, 0 for the
// handbook's.
interface DistancesOwn {
  takeoffM: number;
  landingM: number;
}

// distances.Wind: a wind, true, by where it is from.
interface DistancesWind {
  deg: number;
  kt: number;
}

// distances.End: a runway in one direction.
interface DistancesEnd {
  name: string;
  course: number | null;
  lengthM: number;
  thresholdM: number;
  surface: string;
  upPercent: number | null;
  own: boolean;
}

// distances.Field: an airfield for one takeoff or landing, null for what
// isn't known of it.
interface DistancesField {
  op: DistancesOp;
  kg: number;
  elevationFt: number | null;
  qnh: number | null;
  tempC: number | null;
  wind: DistancesWind | null;
  state: DistancesState;
  ends: DistancesEnd[];
  pick: string;
  planned: string;
  lessM: number;
}

// routeserver.DistancesAsk: what the EFB app asks /distances with: of the
// route by its ID, with own, the pilot's distances, and crossLimitKt, the most
// crosswind the pilot wants, to keep first, each none to change nothing.
interface DistancesAsk {
  route: string;
  own: DistancesOwn | null;
  crossLimitKt?: number;
  from: DistancesField | null;
  to: DistancesField | null;
  alternate: DistancesField | null;
}

// distances.Step: a line of the sum.
interface DistancesStep {
  text: string;
  m: number;
  total: boolean;
}

// distances.EndSums: what is needed on a runway in one direction, and what
// is there.
interface DistancesEndSums {
  name: string;
  own: boolean;
  surface: string;
  about: string;
  ground: string;
  slope: string;
  lengthM: number;
  thresholdM: number;
  availableM: number;
  headKt: number | null;
  crossKt: number | null;
  needM: number;
  /** Without it, by an older SkyDemonConnect, as 0. */
  coolM: number;
  rollM: number;
  advisedM: number;
  leftM: number;
  verdict: DistancesVerdict;
  reason: string;
  steps: DistancesStep[] | null;
}

// distances.Sums: the answer for a field, the runway taken first of its
// ends.
interface DistancesSums {
  why: DistancesWhy;
  ends: DistancesEndSums[];
  assumed: string[];
  by: string;
  source: string;
  reason: string;
}

// distances.Known: what the aircraft's own figures start from.
interface DistancesKnown {
  by: string;
  maxKg: number;
  book: DistancesOwn;
  own: DistancesOwn;
}

// distances.Rotate: the airspeeds indicated a handbook rotates at.
interface DistancesRotate {
  /** Without it, by an older SkyDemonConnect, as "". */
  setting: string;
  flaps: boolean;
  fromKt: number;
  toKt: number;
}

// distances.Final: the airspeeds indicated a handbook flies on final.
interface DistancesFinal {
  setting: string;
  fromKt: number;
  toKt: number;
}

// routeserver.DistancesFinals: those of the landings asked for.
interface DistancesFinals {
  to: DistancesFinal | null;
  alternate: DistancesFinal | null;
}

// routeserver.DistancesAnswer: /distances' answer.
interface DistancesAnswer {
  known: DistancesKnown;
  from: DistancesSums | null;
  to: DistancesSums | null;
  alternate: DistancesSums | null;
  /** Without them by an older SkyDemonConnect, as []. */
  rotates: DistancesRotate[];
  /** Without them by an older SkyDemonConnect, as of null. */
  finals: DistancesFinals;
  /** The most crosswind the pilot wants, 0 for no limit, none by an older one. */
  crossLimitKt: number;
}
