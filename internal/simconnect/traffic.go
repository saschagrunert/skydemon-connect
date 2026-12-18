package simconnect

import (
	"encoding/binary"
	"fmt"
	"maps"
	"math"
	"math/bits"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Traffic: every aircraft and helicopter MSFS simulates near the user's,
// whoever created it (MSFS's AI, injectors such as BeyondATC or FSLTL),
// asked for as a second data definition by object type.
const (
	trafficDefineID = 2
	// firstTrafficRequestID is the request ID of the first traffic
	// request; each gets the next, see trafficState.
	firstTrafficRequestID = 2
	objectTypeAircraft    = 2 // SIMCONNECT_SIMOBJECT_TYPE_AIRCRAFT
	objectTypeHelicopter  = 3 // SIMCONNECT_SIMOBJECT_TYPE_HELICOPTER

	// trafficRadiusM is how far out traffic is asked for: 30 NM, about
	// what an EFB's traffic display shows.
	trafficRadiusM = 30 * position.MetersPerNM
	// trafficInterval is how often it is asked for, as often as traffic
	// receivers report a target.
	trafficInterval = time.Second
	// trafficTimeout is how long an answer is waited for before it is
	// asked for again. Until then the sim stalls, e.g. loading scenery,
	// and the last traffic is kept; after, it is dropped as stale.
	trafficTimeout = 5 * time.Second

	datatypeFloat64  = 4 // SIMCONNECT_DATATYPE_FLOAT64
	float64Len       = 8 // its size in a data block
	datatypeString32 = 6 // SIMCONNECT_DATATYPE_STRING32
	string32Len      = 32

	// In SIMCONNECT_RECV_SIMOBJECT_DATA(_BYTYPE): dwObjectID, and
	// dwentrynumber and dwoutof, which number the objects of one answer.
	objectIDOffset = 16
	entryOffset    = 28
	outOfOffset    = 32

	// maxCallsign is the length of an ADS-B callsign.
	maxCallsign = 8
	// airlineLen is the length of an airline's ICAO designator.
	airlineLen = 3
	// maxFlightDigits and maxFlightLetters are the most digits and
	// letters after them of a flight number in an ADS-B flight ID, e.g.
	// 1234 or 45AB.
	maxFlightDigits  = 4
	maxFlightLetters = 2
	// maxICAO is the highest 24-bit ICAO address.
	maxICAO = 1<<24 - 1

	// labelLogFor and maxLabelLogs bound the log of how targets are
	// labelled, see labelLog: enough to tell what MSFS and the injectors
	// give, without filling the log over a long flight.
	labelLogFor  = 10 * time.Minute
	maxLabelLogs = 40
)

const (
	tLat = iota
	tLon
	tAlt
	tVS
	tGS
	tVelEast
	tVelNorth
	tHeading
	tOnGround
	tUser

	numTrafficFloats
)

// The strings of the traffic definition, after its floats, in this order.
const (
	sATCID = iota
	sAirline
	sFlight

	numTrafficStrings
)

// The optional floats, after the strings, in this order: those that tell
// the kind of aircraft, and the pressure altitude. Asked for last, so that
// a block without some of them, as the sim gives it once it rejected
// them, is still read, see trafficLen.
const (
	oEngineType = iota
	oMaxWeight
	oPressureAlt

	numOptionalFloats
)

// numTrafficVars counts trafficVars: the floats, the strings and the
// optional floats.
const numTrafficVars = numTrafficFloats + numTrafficStrings + numOptionalFloats

// trafficVars returns the traffic definition: the floats indexed by the t*
// constants, then the strings indexed by the s* constants: the ATC ID (the
// registration or callsign), the airline and the flight number; then the
// optional floats indexed by the o* constants: the engine type, the
// maximum gross weight and the pressure altitude.
func trafficVars() []simVar {
	f := float64Var

	return []simVar{
		tLat:      f("PLANE LATITUDE", unitDegrees),
		tLon:      f("PLANE LONGITUDE", unitDegrees),
		tAlt:      f("PLANE ALTITUDE", "meters"),
		tVS:       f("VERTICAL SPEED", "feet per minute"),
		tGS:       f("GROUND VELOCITY", "knots"),
		tVelEast:  f("VELOCITY WORLD X", unitFeetPerSecond),
		tVelNorth: f("VELOCITY WORLD Z", unitFeetPerSecond),
		tHeading:  f("PLANE HEADING DEGREES TRUE", unitDegrees),
		tOnGround: f("SIM ON GROUND", "bool"),
		tUser:     f("IS USER SIM", "bool"),
		{"ATC ID", "", datatypeString32},
		{"ATC AIRLINE", "", datatypeString32},
		{"ATC FLIGHT NUMBER", "", datatypeString32},
		f("ENGINE TYPE", "enum"),
		f("MAX GROSS WEIGHT", "pounds"),
		f(pressureAltName, unitFeet),
	}
}

// trafficStringsAt is where the strings start in one object's data block,
// trafficOptionalAt where the optional floats do, which is also the size
// of the shortest block read, and trafficDataLen its size.
const (
	trafficStringsAt  = numTrafficFloats * 8
	trafficOptionalAt = trafficStringsAt + numTrafficStrings*string32Len
	trafficDataLen    = trafficOptionalAt + numOptionalFloats*8
)

// ENGINE TYPE's values that tell the kind of aircraft.
const (
	engineNone              = 2
	engineHelicopterTurbine = 3
)

// The maximum gross weights, in pounds, that part the categories
// by size, as the GDL90 ICD does: light below 15,500, small from there,
// large from 75,000, heavy above 300,000.
const (
	smallFromLb  = 15500
	largeFromLb  = 75000
	heavyAboveLb = 300000
)

// category is the kind of an aircraft of ENGINE TYPE engine
// and MAX GROSS WEIGHT weightLb: a glider without an engine, if light,
// as gliders are, a rotorcraft with a helicopter's turbine, else by
// weight, light where not known. An object without an engine that is
// heavier, e.g. an airship, or a model whose engine isn't set, goes by
// its weight too.
func category(engine, weightLb float64) position.Category {
	var c position.Category

	switch {
	case engine == engineNone && weightLb < smallFromLb:
		c = position.CategoryGlider
	case engine == engineHelicopterTurbine:
		c = position.CategoryRotorcraft
	case weightLb > heavyAboveLb:
		c = position.CategoryHeavy
	case weightLb >= largeFromLb:
		c = position.CategoryLarge
	case weightLb >= smallFromLb:
		c = position.CategorySmall
	default:
		c = position.CategoryLight
	}

	return c
}

// optionalFloats are the optional floats of an object's data block, of
// trafficLen(off) bytes at least: those the sim rejected, a bit each in
// off, are NaN, the others follow each other in their order. A block of
// the definition's full size keeps each in its place, as only one the sim
// shortened can have them closer.
func optionalFloats(data []byte, off uint8) [numOptionalFloats]float64 {
	var v [numOptionalFloats]float64

	next := data[trafficOptionalAt:]
	full := len(data) >= trafficDataLen

	for i := range v {
		if off&(1<<i) != 0 {
			v[i] = math.NaN()

			if full {
				next = next[float64Len:]
			}

			continue
		}

		v[i] = math.Float64frombits(binary.LittleEndian.Uint64(next))
		next = next[float64Len:]
	}

	return v
}

// trafficLen is how long a traffic block must be to be read: the
// definition's size, less the optional floats the sim rejected, a bit
// each in off. A block shorter for any other reason, e.g. an earlier
// float rejected, would be read shifted, and is dropped.
func trafficLen(off uint8) int { return trafficDataLen - bits.OnesCount8(off)*float64Len }

// blockCategory is the kind of aircraft of an object's optional floats,
// see category: light without both of those that tell it, or with values
// that aren't numbers.
func blockCategory(v *[numOptionalFloats]float64) position.Category {
	if !position.Finite(v[oEngineType]) || !position.Finite(v[oMaxWeight]) {
		return position.CategoryLight
	}

	return category(v[oEngineType], v[oMaxWeight])
}

// trafficField is string i, one of the s* constants, of an object's data
// block of trafficDataLen bytes, as the sim gives it.
func trafficField(data []byte, i int) []byte {
	at := trafficStringsAt + i*string32Len

	return data[at : at+string32Len]
}

// trafficString is trafficField up to its first NUL.
func trafficString(data []byte, i int) string { return cString(trafficField(data, i)) }

// callsign cleans the ATC ID for an EFB: printable ASCII without commas,
// which separate the fields of XTRAFFIC, at most 8 characters. It is ""
// when nothing is left.
func callsign(raw []byte) string {
	var b strings.Builder

	for _, c := range cString(raw) {
		if c > ' ' && c < 0x7F && c != ',' && b.Len() < maxCallsign {
			b.WriteRune(c)
		}
	}

	return b.String()
}

// flightID is the ADS-B flight ID of an airliner, e.g. DLH123 or EZY45AB:
// the airline's 3-letter ICAO designator and the flight number, 1 to 4
// digits without leading zeros and up to 2 letters, in at most 8
// characters. ok is false for anything else, such as an airline named
// rather than coded, e.g. "Lufthansa": names aren't mapped to codes, the
// ATC ID is used instead; and for the placeholder airlines.
func flightID(airline, flight string) (string, bool) {
	flight = strings.TrimLeft(flight, "0")

	if len(airline) != airlineLen || !allLetters(airline) ||
		len(airline)+len(flight) > maxCallsign || placeholderAirline(airline) {
		return "", false
	}

	letters := strings.TrimLeftFunc(flight, isDigit)
	digits := len(flight) - len(letters)

	if digits < 1 || digits > maxFlightDigits || len(letters) > maxFlightLetters ||
		!allLetters(letters) {
		return "", false
	}

	// Only ASCII is left, which ToUpper keeps the length of.
	return strings.ToUpper(airline + flight), true
}

// placeholderAirline reports whether code, of any case, stands for no
// airline, e.g. in a livery without its own: ZZZ as in ICAO flight plans,
// and XXX.
func placeholderAirline(code string) bool {
	return strings.EqualFold(code, "ZZZ") || strings.EqualFold(code, "XXX")
}

// allLetters reports whether s is ASCII letters only, of any case.
func allLetters(s string) bool {
	return !strings.ContainsFunc(s, func(c rune) bool {
		return (c < 'A' || c > 'Z') && (c < 'a' || c > 'z')
	})
}

// isDigit reports whether c is an ASCII digit.
func isDigit(c rune) bool { return c >= '0' && c <= '9' }

// trafficLabel is the label of a target, as real ADS-B shows it: the flight
// ID of an airliner, see flightID, otherwise atcID, the ATC ID cleaned by
// callsign, mostly the registration. An ATC ID that already is a flight ID
// is kept: vPilot and injectors put the network's or the real callsign
// there, while the airline and flight number are the livery's defaults,
// the same for every aircraft in it.
func trafficLabel(atcID, airline, flight string) string {
	n := min(airlineLen, len(atcID))
	if id, ok := flightID(atcID[:n], atcID[n:]); ok {
		return id
	}

	if id, ok := flightID(airline, flight); ok {
		return id
	}

	return atcID
}

// genericCallsign is the ATC ID of MSFS's generic AI aircraft: the
// placeholder models of the sim's own traffic, which no other pilot or
// network (VATSIM, IVAO) flies. It is matched against the ATC ID cleaned
// by callsign, in any case, whatever the label: its airline and flight
// number could be any.
const genericCallsign = "AS-GEN"

// toTraffic converts one object's data block, without the optional
// floats the sim rejected, a bit each in off, and without its ICAO
// address, as an aircraft: a helicopter's category is add's to set; ok is
// false for a block shorter than trafficLen(off), for the user's own
// aircraft, for objects without a position or with one off the globe,
// and for MSFS's generic AI aircraft.
func toTraffic(data []byte, off uint8) (position.Traffic, bool) {
	if len(data) < trafficLen(off) {
		return position.Traffic{}, false
	}

	var v [numTrafficFloats]float64

	_, err := binary.Decode(data, binary.LittleEndian, &v)
	if err != nil || v[tUser] != 0 || !allFinite(v[:]) ||
		!position.ValidLatLon(v[tLat], v[tLon]) || position.NullIsland(v[tLat], v[tLon]) {
		return position.Traffic{}, false
	}

	atcID := callsign(trafficField(data, sATCID))
	if strings.EqualFold(atcID, genericCallsign) {
		return position.Traffic{}, false
	}

	label := trafficLabel(atcID, trafficString(data, sAirline), trafficString(data, sFlight))
	speed, _, track := motion(v[tVelEast], v[tVelNorth], v[tGS], v[tHeading])
	optional := optionalFloats(data, off)

	return position.Traffic{
		Callsign:         label,
		Lat:              v[tLat],
		Lon:              v[tLon],
		AltM:             v[tAlt],
		VSFpm:            v[tVS],
		TrackTrue:        track,
		GSKnots:          speed,
		TrackIsHeading:   speed < position.MinTrackKnots,
		ICAO:             0,
		Category:         blockCategory(&optional),
		Airborne:         v[tOnGround] == 0,
		PressureOffsetFt: pressureOffset(optional[oPressureAlt], v[tAlt]),
	}, true
}

// allFinite reports whether every one of vs is a number, neither NaN nor
// infinite.
func allFinite(vs []float64) bool {
	return !slices.ContainsFunc(vs, func(v float64) bool { return !position.Finite(v) })
}

// trafficKind is the traffic of one object type: the request asked for
// last, and the last complete answer.
type trafficKind struct {
	askedAt time.Time
	// got collects the answer to request id, one message per object,
	// numbered entry of outOf; done is set once the last one came.
	got    []position.Traffic
	latest []position.Traffic
	// gotIDs and latestIDs are the object IDs of got and latest.
	gotIDs, latestIDs []uint32
	// id is the request asked for last, 0 before the first.
	id, objectType uint32
	done           bool
}

// trafficState is the traffic of a session. Each request gets its own ID,
// so that a late answer to an earlier one isn't taken for the current
// one's, and the next one is only asked for once the last one was
// answered.
type trafficState struct {
	// icao holds the address given to each object ID of the latest
	// answers, or of those being collected.
	icao  map[uint32]uint32
	kinds []trafficKind
	// nextID is the next request ID, lastICAO the address given last.
	nextID, lastICAO uint32
}

func (ts *trafficState) init() {
	if ts.kinds != nil {
		return
	}

	ts.kinds = []trafficKind{{objectType: objectTypeAircraft}, {objectType: objectTypeHelicopter}}
	ts.icao = map[uint32]uint32{}
}

// due asks with ask, for each object type, for the objects of that type
// if the last answer is trafficInterval old, or none came for
// trafficTimeout. The bool reports whether the latest traffic changed.
func (ts *trafficState) due(now time.Time, ask func(id, objectType uint32) error) (bool, error) {
	ts.init()

	changed := false

	for i := range ts.kinds {
		kind := &ts.kinds[i]
		age := now.Sub(kind.askedAt)

		switch {
		case kind.id == 0, kind.done && age >= trafficInterval:
		case !kind.done && age >= trafficTimeout:
			if len(kind.latest) > 0 {
				kind.latest, changed = nil, true
			}
		default:
			continue
		}

		// The request ID of the own aircraft's data is never reused.
		ts.nextID = max(ts.nextID, firstTrafficRequestID)
		kind.id, kind.askedAt, kind.got, kind.gotIDs, kind.done = ts.nextID, now, nil, nil, false
		ts.nextID++

		err := ask(kind.id, kind.objectType)
		if err != nil {
			return changed, err
		}
	}

	return changed, nil
}

// add adds object objectID, entry of outOf of the answer to request id;
// the bool reports whether that completed the answer. Answers to earlier
// requests are ignored. A helicopter, by the object type asked for, is a
// rotorcraft, whatever its block says.
func (ts *trafficState) add(id, entry, outOf, objectID uint32, t position.Traffic, ok bool) bool {
	for i := range ts.kinds {
		kind := &ts.kinds[i]
		if kind.id != id || kind.done {
			continue
		}

		if ok && outOf > 0 {
			// all passes this position on again with the other kind's
			// next answer. Keep its original age.
			t.Received = time.Now()

			t.ICAO = ts.address(objectID)
			if kind.objectType == objectTypeHelicopter {
				t.Category = position.CategoryRotorcraft
			}

			if t.Callsign == "" {
				t.Callsign = addressCallsign(t.ICAO)
			}

			kind.got = append(kind.got, t)
			kind.gotIDs = append(kind.gotIDs, objectID)
		}

		if entry < outOf {
			return false
		}

		kind.done, kind.latest, kind.latestIDs = true, kind.got, kind.gotIDs

		ts.prune()

		return true
	}

	return false
}

// addressCallsign is the label of a target without an ATC ID: something
// to label it with, unique like its address.
func addressCallsign(icao uint32) string { return fmt.Sprintf("T%06X", icao) }

// prune forgets the addresses of objects in none of the latest answers,
// nor in one being collected: over a long session, with injected traffic
// coming and going, they would pile up.
func (ts *trafficState) prune() {
	keep := map[uint32]bool{}

	for i := range ts.kinds {
		for _, id := range slices.Concat(ts.kinds[i].latestIDs, ts.kinds[i].gotIDs) {
			keep[id] = true
		}
	}

	maps.DeleteFunc(ts.icao, func(id, _ uint32) bool { return !keep[id] })
}

// reset drops the traffic and the requests out, as the session is no
// longer live, and reports whether there was traffic to drop. Answers to
// those requests are ignored; the next request goes out at once. The
// addresses stay, with the objects they were last given to, so that an
// aircraft keeps its own across a menu: an EFB tells targets by it.
func (ts *trafficState) reset() bool {
	had := false

	for i := range ts.kinds {
		k := &ts.kinds[i]
		had = had || len(k.latest) > 0
		*k = trafficKind{objectType: k.objectType, latestIDs: k.latestIDs}
	}

	return had
}

// all is the latest traffic of every object type.
func (ts *trafficState) all() []position.Traffic {
	var out []position.Traffic

	for i := range ts.kinds {
		out = append(out, ts.kinds[i].latest...)
	}

	return out
}

// address returns the ICAO address of objectID, given out in turn: the
// object IDs' low 24 bits could be the same for two objects, or 0.
func (ts *trafficState) address(objectID uint32) uint32 {
	a, ok := ts.icao[objectID]
	if !ok {
		ts.lastICAO = ts.lastICAO%maxICAO + 1
		a = ts.lastICAO
		ts.icao[objectID] = a
	}

	return a
}

// labelLog tells which targets' labels to log: each object once, within
// labelLogFor of the first one of the session, at most maxLabelLogs.
type labelLog struct {
	// start is when the first was logged, zero before.
	start time.Time
	// seen holds the object IDs logged.
	seen map[uint32]bool
}

// due reports whether to log the label of objectID at now, and if so
// counts it as logged.
func (l *labelLog) due(objectID uint32, now time.Time) bool {
	if l.start.IsZero() {
		l.start, l.seen = now, map[uint32]bool{}
	}

	if now.Sub(l.start) >= labelLogFor || len(l.seen) >= maxLabelLogs || l.seen[objectID] {
		return false
	}

	l.seen[objectID] = true

	return true
}

// logSafe is s for the log: printable ASCII, anything else as "?", so
// that whatever a model gives can't start a line of its own. Its length
// is capped already: the sim's strings are STRING32.
func logSafe(s string) string {
	return strings.Map(func(c rune) rune {
		if c < ' ' || c > '~' {
			return '?'
		}

		return c
	}, s)
}

// logLabel logs the ATC ID, airline and flight number of data, the block
// of object objectID, and label, the label it got, "" for its address's;
// only as labelLog says, and only once the object has an address.
func (d *dispatcher) logLabel(data []byte, objectID uint32, label string) {
	icao, known := d.traffic.icao[objectID]
	if !known || !d.labels.due(objectID, time.Now()) {
		return
	}

	if label == "" {
		label = addressCallsign(icao)
	}

	d.log.Printf("simconnect: traffic %q airline %q flight %q -> %s",
		logSafe(trafficString(data, sATCID)), logSafe(trafficString(data, sAirline)),
		logSafe(trafficString(data, sFlight)), label)
}

// rejected notes that the sim rejected call, as an exception names it,
// if call added PRESSURE ALTITUDE to the user's aircraft's definition, or
// one of the optional floats to the traffic's: only then is a block that
// much shorter read, see dispatcher.data and trafficLen.
func (d *dispatcher) rejected(call string) {
	if call == "add "+pressureAltName {
		d.pressureOff = true

		return
	}

	for i, v := range trafficVars()[numTrafficFloats+numTrafficStrings:] {
		if call == "add "+v.name+trafficCallSuffix {
			d.optionalOff |= 1 << i
		}
	}
}

// checkTrafficLen logs, once, that buf, a traffic answer with an object,
// is shorter than the definition: a variable the sim rejected, which it
// reports only as an exception, shortens every block, and each target
// would be dropped silently, or, without the optional floats, count as
// light, or go without its pressure altitude.
func (d *dispatcher) checkTrafficLen(buf []byte) {
	n := len(buf) - dataOffset
	if n >= trafficDataLen || d.badTraffic {
		return
	}

	d.badTraffic = true

	what := "not used"
	if n >= trafficLen(d.optionalOff) {
		what = "read without " + d.optionalOffNames()
	}

	d.log.Printf("simconnect: traffic data block of %d bytes (%d variables), want %d bytes "+
		"(%d variables), %s", n, binary.LittleEndian.Uint32(buf[defineCountOffset:]),
		trafficDataLen, numTrafficVars, what)
}

// optionalOffNames names the optional floats the sim rejected, for the
// log.
func (d *dispatcher) optionalOffNames() string {
	var names []string

	for i, v := range trafficVars()[numTrafficFloats+numTrafficStrings:] {
		if d.optionalOff&(1<<i) != 0 {
			names = append(names, v.name)
		}
	}

	return strings.Join(names, ", ")
}

// ownAltitudes are the user's aircraft's latest PRESSURE ALTITUDE in
// feet, NaN for none, altitude MSL in metres and vertical speed in feet
// per minute.
type ownAltitudes struct {
	pressureFt, altM, vsFpm float64
}

// The limits of ownAltitudes.shares: a pressure altitude within
// samePressureFt of the user's aircraft's, and as far as it climbs or
// descends in frameMinutes, a frame of 15 a second, as its data may be
// one frame older than the traffic's, of one more than apartFt above or
// below it MSL.
const (
	samePressureFt = 2
	frameMinutes   = 1.0 / 15 / 60
	apartFt        = 100
)

// shares reports whether t's pressure altitude is the user's aircraft's
// although it flies more than apartFt above or below it, as it would if
// the sim told AI aircraft the user's PRESSURE ALTITUDE, UNCONFIRMED:
// all of them within maxPressureOffsetFt would then be sent at the
// user's height.
func (o *ownAltitudes) shares(t *position.Traffic) bool {
	if t.PressureOffsetFt == 0 {
		return false
	}

	pressureFt := t.AltM/position.FeetToMeters + float64(t.PressureOffsetFt)

	return math.Abs(pressureFt-o.pressureFt) < samePressureFt+math.Abs(o.vsFpm)*frameMinutes &&
		math.Abs(t.AltM-o.altM)/position.FeetToMeters > apartFt
}

// ownPressureOnly drops t's pressure altitude where it is the user's
// aircraft's, see ownAltitudes.shares, logged once.
func (d *dispatcher) ownPressureOnly(t *position.Traffic) {
	if !d.own.shares(t) {
		return
	}

	t.PressureOffsetFt = 0

	if !d.sharedLogged {
		d.sharedLogged = true
		d.log.Printf("simconnect: the PRESSURE ALTITUDE of traffic, e.g. %q, is the user's "+
			"aircraft's: its altitude MSL is used instead", t.Callsign)
	}
}

// trafficData handles a SIMCONNECT_RECV_SIMOBJECT_DATA_BYTYPE.
func (d *dispatcher) trafficData(buf []byte) {
	if d.h.Traffic == nil || len(buf) < dataOffset ||
		binary.LittleEndian.Uint32(buf[defineIDOffset:]) != trafficDefineID {
		return
	}

	outOf := binary.LittleEndian.Uint32(buf[outOfOffset:])
	t, ok := toTraffic(buf[dataOffset:], d.optionalOff)

	if ok {
		d.ownPressureOnly(&t)
	}

	if outOf > 0 {
		d.checkTrafficLen(buf)
	}

	objectID := binary.LittleEndian.Uint32(buf[objectIDOffset:])
	done := d.traffic.add(binary.LittleEndian.Uint32(buf[requestIDOffset:]),
		binary.LittleEndian.Uint32(buf[entryOffset:]), outOf, objectID, t, ok)

	if ok && outOf > 0 {
		d.logLabel(buf[dataOffset:], objectID, t.Callsign)
	}

	if done {
		d.h.Traffic(d.traffic.all())
	}
}
