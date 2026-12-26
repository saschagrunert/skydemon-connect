/**
 * The pilot of a simulated flight: the steps a scenario strings
 * together, each of which flies the aircraft for a while, or does one
 * thing in the cockpit. The aircraft is a light single: it taxies at 10
 * kt, lifts off at 60 kt and cruises at 120 kt.
 */
"use strict";

const { courseTo, distanceNm } = require("./sim.js");

// The engine's fuel flow, in gallons an hour, by what the aircraft does.
const FLOW = { idle: 2, taxi: 3, climb: 12, cruise: 9, approach: 5 };

// How fast the aircraft climbs and descends, in feet a minute, and the
// height above the ground at which flyTo hands over to land, in feet,
// that far before its point, in NM.
const CLIMB_FPM = 700;
const FINAL_FT = 400;
const FINAL_NM = 1;

class Pilot {
  constructor(world) {
    this.world = world;
    // How fast the aircraft comes down at each touchdown, in feet a
    // second, as the sim notes it, with its place: 0 for an aircraft it
    // notes none of.
    this.touchdownFps = 0;
  }

  /** Sets the SimVars of values, by name. */
  set(values) {
    Object.assign(this.world.sim.vars, values);
  }

  did(what) {
    this.world.note("pilot", what);
  }

  /**
   * Switches the battery and the avionics on: cold and dark, the
   * avionics have no power.
   */
  powerOn() {
    this.did("switches the battery and the avionics on");
    this.set({
      "ELECTRICAL MAIN BUS VOLTAGE": 24,
      "ELECTRICAL AVIONICS BUS VOLTAGE": 24,
      "AVIONICS MASTER SWITCH:1": 1,
      "CIRCUIT AVIONICS ON": 1,
      "CIRCUIT GENERAL PANEL ON": 1,
    });
  }

  /** Switches the avionics and the battery off. */
  powerOff() {
    this.did("switches the avionics and the battery off");
    this.set({
      "ELECTRICAL MAIN BUS VOLTAGE": 0,
      "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
      "AVIONICS MASTER SWITCH:1": 0,
      "CIRCUIT AVIONICS ON": 0,
      "CIRCUIT GENERAL PANEL ON": 0,
    });
  }

  /** Starts the engine, which idles. */
  startEngine() {
    this.did("starts the engine");
    this.set({
      "ENG COMBUSTION:1": 1,
      "ENG FUEL FLOW GPH:1": FLOW.idle,
      "ELECTRICAL MAIN BUS VOLTAGE": 28,
      "ELECTRICAL AVIONICS BUS VOLTAGE": 28,
    });
  }

  /** Stops the engine. The battery and the avionics stay on. */
  stopEngine() {
    this.did("stops the engine");
    this.set({
      "ENG COMBUSTION:1": 0,
      "ENG FUEL FLOW GPH:1": 0,
      "ELECTRICAL MAIN BUS VOLTAGE": 24,
      "ELECTRICAL AVIONICS BUS VOLTAGE": 24,
    });
  }

  /** Sets the parking brake, or releases it. */
  brake(on) {
    this.did(on ? "sets the parking brake" : "releases the parking brake");
    this.set({ "BRAKE PARKING POSITION": on ? 1 : 0 });
  }

  /**
   * Stands for seconds, as the aircraft is: its engine and its parking
   * brake stay as they are.
   */
  async stand(seconds) {
    const sim = this.world.sim;
    this.did(
      "stands for " +
        seconds +
        " s, the engine " +
        (sim.running() ? "running" : "stopped"),
    );
    this.set({ "GROUND VELOCITY": 0 });
    if (sim.running()) {
      this.set({ "ENG FUEL FLOW GPH:1": FLOW.idle });
    }
    await this.world.run(seconds);
  }

  /**
   * Rolls on the ground for seconds at kt, the parking brake released:
   * along track, degrees true, if given, else as the aircraft points.
   */
  async roll(seconds, kt, track) {
    if (!this.world.sim.running()) {
      throw new Error("the engine is stopped: the aircraft doesn't roll");
    }
    this.set({
      "BRAKE PARKING POSITION": 0,
      "GROUND VELOCITY": kt,
      "ENG FUEL FLOW GPH:1": FLOW.taxi,
    });
    if (track !== undefined) {
      this.set({ "GPS GROUND TRUE TRACK": track });
    }
    await this.world.run(seconds);
  }

  /** Taxies for seconds at 10 kt, along track if given. */
  async taxi(seconds, track) {
    this.did("taxies for " + seconds + " s");
    await this.roll(seconds, 10, track);
  }

  /** Taxies straight to point, { lat, lon }, at 15 kt. */
  async taxiTo(point) {
    const sim = this.world.sim;
    const nm = distanceNm(sim.position(), point);
    this.did("taxies " + nm.toFixed(1) + " NM");
    await this.roll(
      Math.round((nm / 15) * 3600),
      15,
      courseTo(sim.position(), point),
    );
  }

  /**
   * Creeps forward for seconds at 6 kt, as in a queue at the holding
   * point, and stands again.
   */
  async creep(seconds) {
    this.did("creeps forward for " + seconds + " s");
    await this.roll(seconds, 6);
    this.set({ "GROUND VELOCITY": 0, "ENG FUEL FLOW GPH:1": FLOW.idle });
  }

  /**
   * Takes off along track, degrees true, or as the aircraft points: the
   * roll, the lift-off at 60 kt, and the first 20 s of the climb. Returns
   * where the aircraft lifted off, { lat, lon }.
   */
  async takeOff(track) {
    this.did("takes off");
    const sim = this.world.sim;
    for (
      let kt = Math.max(10, sim.vars["GROUND VELOCITY"]);
      kt <= 60;
      kt += 5
    ) {
      await this.roll(1, kt, track);
    }
    const liftOff = sim.position();
    this.set({ "SIM ON GROUND": 0, "ENG FUEL FLOW GPH:1": FLOW.climb });
    await this.climbOut();
    return liftOff;
  }

  /** The first 20 s after a lift-off, speeding up to 85 kt. */
  async climbOut() {
    this.world.sim.climb = { toFt: 3000, fpm: CLIMB_FPM };
    for (let kt = 66; kt <= 85; kt++) {
      this.set({ "GROUND VELOCITY": kt });
      await this.world.run(1);
    }
  }

  /**
   * Flies straight to point, { lat, lon }, at kt, climbing to ft above
   * the ground on the way and descending again, until it is a mile short
   * of it, low, ready to land there.
   */
  async flyTo(point, kt = 120, ft = 3000) {
    const sim = this.world.sim;
    const v = sim.vars;
    this.did(
      "flies " +
        distanceNm(sim.position(), point).toFixed(1) +
        " NM" +
        (point.code ? " to " + point.code : ""),
    );
    this.set({ "GROUND VELOCITY": kt, "ENG FUEL FLOW GPH:1": FLOW.cruise });
    sim.climb = { toFt: ft, fpm: CLIMB_FPM };
    for (;;) {
      const left = distanceNm(sim.position(), point) - FINAL_NM;
      if (left <= 0) {
        return;
      }
      this.set({ "GPS GROUND TRUE TRACK": courseTo(sim.position(), point) });
      const down = (v["PLANE ALT ABOVE GROUND"] - FINAL_FT) / CLIMB_FPM;
      if (down >= (left / kt) * 60) {
        sim.climb = { toFt: FINAL_FT, fpm: CLIMB_FPM };
      }
      await this.world.run(1);
    }
  }

  /** The final approach at 65 kt, down to the ground. */
  async approach() {
    const sim = this.world.sim;
    const agl = sim.vars["PLANE ALT ABOVE GROUND"];
    const seconds = Math.max(10, Math.round(agl / 8));
    this.set({ "GROUND VELOCITY": 65, "ENG FUEL FLOW GPH:1": FLOW.approach });
    sim.climb = { toFt: 0, fpm: (agl / seconds) * 60 };
    await this.world.run(seconds);
    this.touchDown();
  }

  /** Touches the ground, where the aircraft is. */
  touchDown() {
    const at = this.world.sim.position();
    this.set({
      "SIM ON GROUND": 1,
      "PLANE ALT ABOVE GROUND": 0,
      "PLANE TOUCHDOWN NORMAL VELOCITY": this.touchdownFps,
      "PLANE TOUCHDOWN LATITUDE": at.lat,
      "PLANE TOUCHDOWN LONGITUDE": at.lon,
    });
  }

  /** Lands straight ahead, and slows to taxiing at 10 kt. */
  async land() {
    this.did("lands");
    await this.approach();
    for (let kt = 60; kt >= 10; kt -= 5) {
      this.set({ "GROUND VELOCITY": kt, "ENG FUEL FLOW GPH:1": FLOW.taxi });
      await this.world.run(1);
    }
  }

  /** Touches down, rolls for 6 s at 55 kt, and climbs out again. */
  async touchAndGo() {
    this.did("touches down and goes");
    await this.approach();
    this.set({ "GROUND VELOCITY": 55, "ENG FUEL FLOW GPH:1": FLOW.climb });
    await this.world.run(6);
    this.set({ "SIM ON GROUND": 0 });
    await this.climbOut();
  }

  /**
   * Gets the cold and dark aircraft ready: sits in it for half a minute,
   * switches the battery and the avionics on, and gives the cockpit
   * set-up another half minute.
   */
  async prepare() {
    await this.stand(30);
    this.powerOn();
    await this.stand(30);
  }

  /**
   * Turns the avionics off for half a minute and on again, as a pilot who
   * shut down does by the next flight, and gives the cockpit set-up, which
   * waits for it without a next route, another half minute.
   */
  async powerAgain() {
    this.powerOff();
    await this.stand(30);
    this.powerOn();
    await this.stand(30);
  }

  /** Stands on the stand for 20 s with the parking brake set. */
  async park() {
    this.set({ "GROUND VELOCITY": 0 });
    this.brake(true);
    await this.stand(20);
  }

  /**
   * Stops the engine and stays in the aircraft for seconds, a minute
   * unless given.
   */
  async shutDown(seconds = 60) {
    this.stopEngine();
    await this.stand(seconds);
  }

  /**
   * Leaves the stand for to, an airport: starts the engine unless it
   * runs, taxies out for a minute and takes off towards it.
   */
  async depart(to) {
    const sim = this.world.sim;
    if (!sim.running()) {
      this.startEngine();
      await this.stand(20);
    }
    const track = courseTo(sim.position(), to);
    await this.taxi(60, track);
    await this.takeOff(track);
  }

  /**
   * Flies to to, an airport, lands there, taxies in for 40 s and parks.
   * The engine runs on.
   */
  async arrive(to) {
    await this.flyTo(to);
    await this.land();
    await this.taxi(40);
    await this.park();
  }

  /** Taps Send to avionics on the EFB app's page. */
  tapSend() {
    this.did("taps Send to avionics on the EFB app's page");
    this.world.monitor.occasion(true);
    this.world.efb.tapSend();
  }

  /** Taps Load in the G1000 on the EFB app's page. */
  tapLoad() {
    this.did("taps Load in the G1000 on the EFB app's page");
    this.world.monitor.occasion(true);
    this.world.efb.tapLoad();
  }

  /** Taps Set up the cockpit now on the EFB app's page. */
  tapSetUp() {
    this.did("taps Set up the cockpit now on the EFB app's page");
    this.world.monitor.occasion(false, true);
    this.world.efb.tapSetUp();
  }

  /**
   * Answers the avionics' question whether to load a route: "LOAD",
   * "KEEP", or "CLR", which closes it without an answer.
   */
  answer(choice) {
    this.did("answers " + choice);
    if (choice === "LOAD") {
      this.world.monitor.occasion(true);
    }
    this.world.avionics.answer(choice);
  }

  /**
   * Adds a waypoint to the flight plan in the avionics, before its
   * destination: the sim's of icao, if given, e.g. an airport.
   */
  addWaypoint(icao) {
    this.did("adds a waypoint to the flight plan in the avionics");
    this.world.avionics.addWaypoint(icao);
  }

  /** Dials the autopilot's altitude, in feet, in a G3000 or a G3X Touch. */
  dialAltitude(feet) {
    this.did("dials an altitude of " + feet + " ft");
    this.world.avionics.dial(feet);
  }

  /** Deletes the flight plan in the avionics. */
  deletePlan() {
    this.did("deletes the flight plan in the avionics");
    this.world.avionics.deletePlan();
  }
}

module.exports = { Pilot };
