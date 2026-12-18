package simconnect

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// The request IDs of the first round: aircraft, then helicopters.
const (
	firstAircraft    = firstTrafficRequestID
	firstHelicopters = firstTrafficRequestID + 1
)

// noAsk is a due ask that sends nothing.
func noAsk(uint32, uint32) error { return nil }

// trafficFloats are the floats of a target: 51.5 N 12.25 E at 1000 m,
// 500 fpm up, 120 kt ground speed due east, airborne, not the user.
func trafficFloats() [numTrafficFloats]float64 {
	var v [numTrafficFloats]float64

	v[tLat], v[tLon], v[tAlt] = 51.5, 12.25, 1000
	v[tVS], v[tGS] = 500, 120
	v[tVelEast], v[tHeading] = 200, 80

	return v
}

// trafficBlock is one object's data block; strs are its strings in the
// order of the s* constants, the ATC ID, the airline and the flight
// number, those left out empty. Its engine type and weight are 0, a
// piston aircraft of no known weight, and so is its pressure altitude,
// none.
func trafficBlock(tb testing.TB, v [numTrafficFloats]float64, strs ...string) []byte {
	tb.Helper()

	b, err := binary.Append(nil, binary.LittleEndian, v)
	if err != nil {
		tb.Fatal(err)
	}

	var s [numTrafficStrings][string32Len]byte

	for i, str := range strs {
		copy(s[i][:], str)
	}

	for i := range s {
		b = append(b, s[i][:]...)
	}

	return append(b, make([]byte, numOptionalFloats*8)...)
}

// withCategory is block with its engine type and maximum gross weight
// set.
func withCategory(block []byte, engine, weightLb float64) []byte {
	out := slices.Clone(block)
	binary.LittleEndian.PutUint64(out[trafficOptionalAt+oEngineType*8:], math.Float64bits(engine))
	binary.LittleEndian.PutUint64(out[trafficOptionalAt+oMaxWeight*8:], math.Float64bits(weightLb))

	return out
}

// withPressureAlt is block with its pressure altitude set.
func withPressureAlt(block []byte, ft float64) []byte {
	out := slices.Clone(block)
	binary.LittleEndian.PutUint64(out[trafficOptionalAt+oPressureAlt*8:], math.Float64bits(ft))

	return out
}

// without is block, of trafficDataLen bytes, without the optional floats
// a bit each in off, as the sim sends it once it rejected them.
func without(block []byte, off uint8) []byte {
	out := slices.Clone(block[:trafficOptionalAt])

	for i := range numOptionalFloats {
		if off&(1<<i) == 0 {
			at := trafficOptionalAt + i*8
			out = append(out, block[at:at+8]...)
		}
	}

	return out
}

// msgTraffic is a SIMCONNECT_RECV_SIMOBJECT_DATA_BYTYPE for entry of
// outOf; data is the object's block, nil for an answer without objects.
func msgTraffic(request, object, entry, outOf uint32, data []byte) []byte {
	defineCount := uint32(0)
	if data != nil {
		defineCount = numTrafficVars
	}

	var b []byte
	for _, v := range []uint32{
		uint32(dataOffset + len(data)), 4, recvSimobjectDataByType,
		request, object, trafficDefineID, 0, entry, outOf, defineCount,
	} {
		b = binary.LittleEndian.AppendUint32(b, v)
	}

	return append(b, data...)
}

func TestToTraffic(t *testing.T) {
	t.Parallel()

	got, ok := toTraffic(trafficBlock(t, trafficFloats(), "D-EABC"), 0)

	want := position.Traffic{
		Callsign: "D-EABC", Lat: 51.5, Lon: 12.25, AltM: 1000, VSFpm: 500,
		TrackTrue: 90, GSKnots: 120, ICAO: 0, Category: 1, Airborne: true,
	}
	if !ok || got != want {
		t.Errorf("got %+v, %v; want %+v", got, ok, want)
	}

	ground := trafficFloats()
	ground[tOnGround] = 1

	if got, _ := toTraffic(trafficBlock(t, ground, "X"), 0); got.Airborne {
		t.Error("on the ground, but airborne")
	}

	// Too slow for a track: its heading, said to be one.
	slow := trafficFloats()
	slow[tGS] = 1
	slow[tHeading] = 45

	if got, _ := toTraffic(trafficBlock(t, slow, "X"), 0); !got.TrackIsHeading ||
		got.TrackTrue != 45 {
		t.Errorf("slow: got %+v", got)
	}

	// Only that label, in any case, is MSFS's generic traffic.
	got, ok = toTraffic(trafficBlock(t, trafficFloats(), "AS-GENX"), 0)
	if !ok || got.Callsign != "AS-GENX" {
		t.Errorf("AS-GENX: got %+v, %v", got, ok)
	}

	// An airliner is labelled with its flight ID, read from the strings
	// after the ATC ID; its ATC ID is used without one.
	for _, tc := range []struct {
		strs []string
		want string
	}{
		{[]string{"D-AIBL", "DLH", "123"}, "DLH123"},
		{[]string{"D-AIBL", "Lufthansa", "123"}, "D-AIBL"},
		{[]string{"D-AIBL", "", "123"}, "D-AIBL"},
		{[]string{"", "dlh", "4ab"}, "DLH4AB"},
		{[]string{"G-EZBA", "EZY", "45AB\x00junk"}, "EZY45AB"},
	} {
		got, ok := toTraffic(trafficBlock(t, trafficFloats(), tc.strs...), 0)
		if !ok || got.Callsign != tc.want {
			t.Errorf("%q: got %+v, %v; want %q", tc.strs, got, ok, tc.want)
		}
	}
}

// An aircraft's category comes from its engine type and its maximum gross
// weight: a glider without an engine and light, a rotorcraft with a
// helicopter's turbine, else by weight, light where it isn't known.
func TestTrafficCategory(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name             string
		engine, weightLb float64
		want             position.Category
	}{
		{"piston, no weight", 0, 0, 1},
		{"piston, light", 0, 2550, 1},
		{"turboprop, just light", 5, 15499, 1},
		{"turboprop, small", 5, 15500, 2},
		{"jet, just small", 1, 74999, 2},
		{"jet, large", 1, 75000, 3},
		{"jet, just large", 1, 299999, 3},
		{"jet, exactly 300,000 lb", 1, 300000, 3},
		{"jet, heavy", 1, 300001, 5},
		{"jet, negative weight", 1, -1, 1},
		{"glider", 2, 1300, 9},
		{"glider, weight not known", 2, 0, 9},
		{"small without an engine", 2, 20000, 2},
		{"heavy without an engine", 2, 900000, 5},
		{"helicopter turbine", 3, 11000, 7},
		{"unsupported", 4, 2000, 1},
	} {
		if got := category(tc.engine, tc.weightLb); got != tc.want {
			t.Errorf("%s: category(%g, %g) = %d, want %d", tc.name, tc.engine, tc.weightLb, got,
				tc.want)
		}

		got, ok := toTraffic(withCategory(trafficBlock(t, trafficFloats(), "X"), tc.engine,
			tc.weightLb), 0)
		if !ok || got.Category != tc.want {
			t.Errorf("%s: block's category %d, %v; want %d", tc.name, got.Category, ok, tc.want)
		}
	}

	// A block without the floats of the kind of aircraft, or one of them,
	// as after the sim rejected them, or with values that aren't numbers,
	// is read, as light; one shorter than the floats rejected leave it
	// isn't.
	full := withCategory(trafficBlock(t, trafficFloats(), "X"), 1, 400000)
	nan := withCategory(full, math.NaN(), 400000)

	const (
		engine = 1 << oEngineType
		weight = 1 << oMaxWeight
	)

	for _, tc := range []struct {
		name  string
		block []byte
		off   uint8
		ok    bool
	}{
		{"without both", without(full, engine|weight), engine | weight, true},
		{"without the engine type", without(full, engine), engine, true},
		{"without the weight", without(full, weight), weight, true},
		{"NaN engine type", nan, 0, true},
		{"one short", full[:trafficDataLen-8], 0, false},
		{"below the strings' end", full[:trafficOptionalAt-8], engine | weight, false},
	} {
		got, ok := toTraffic(tc.block, tc.off)
		if ok != tc.ok || ok && (got.Category != 1 || got.Callsign != "X") {
			t.Errorf("%s: got %+v, %v; want ok %v, X as light", tc.name, got, ok, tc.ok)
		}
	}

	// The definition asks for them last, as floats.
	vars := trafficVars()

	for i, want := range []string{
		oEngineType: "ENGINE TYPE", oMaxWeight: "MAX GROSS WEIGHT", oPressureAlt: "PRESSURE ALTITUDE",
	} {
		at := numTrafficFloats + numTrafficStrings + i
		if v := vars[at]; v.name != want || v.datatype != datatypeFloat64 {
			t.Errorf("variable %d is %+v, want %s as FLOAT64", at, v, want)
		}
	}
}

// A target's pressure altitude is read after the floats of the kind of
// aircraft, also with those rejected; one that isn't one, see
// pressureOffset, or one rejected, is none.
func TestTrafficPressureAltitude(t *testing.T) {
	t.Parallel()

	// 1000 m is 3280.84 ft.
	block := withCategory(trafficBlock(t, trafficFloats(), "X"), 1, 400000)
	told := withPressureAlt(block, 3600)
	all := uint8(1<<numOptionalFloats - 1)
	kind := all &^ (1 << oPressureAlt)
	offset := float32(3600 - 1000/position.FeetToMeters)

	for _, tc := range []struct {
		name  string
		block []byte
		off   uint8
		want  float32
	}{
		{"told", told, 0, offset},
		{"kind rejected", without(told, kind), kind, offset},
		{"rejected", without(told, 1<<oPressureAlt), 1 << oPressureAlt, 0},
		{"all rejected", without(block, all), all, 0},
		{"0", block, 0, 0},
		{"NaN", withPressureAlt(block, math.NaN()), 0, 0},
		{"far off", withPressureAlt(block, 10000), 0, 0},
	} {
		got, ok := toTraffic(tc.block, tc.off)
		if !ok || got.PressureOffsetFt != tc.want || got.AltM != 1000 {
			t.Errorf("%s: got %+v, %v; want a pressure offset of %v ft", tc.name, got, ok,
				tc.want)
		}

		wantCategory := position.CategoryHeavy
		if tc.off&(1<<oEngineType) != 0 {
			wantCategory = position.CategoryLight
		}

		if got.Category != wantCategory {
			t.Errorf("%s: category %d, want %d", tc.name, got.Category, wantCategory)
		}
	}
}

// A reply of the other kind keeps the first target's time.
func TestTrafficReceiptTimes(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var state trafficState

		first := time.Now()
		_, _ = state.due(first, noAsk)
		state.add(firstAircraft, 1, 1, 100, position.Traffic{}, true)
		time.Sleep(time.Second)
		state.add(firstHelicopters, 1, 1, 101, position.Traffic{}, true)

		got := state.all()
		if len(got) != 2 || !got[0].Received.Equal(first) || !got[1].Received.Equal(time.Now()) {
			t.Errorf("receipt times: %+v", got)
		}
	})
}

// A helicopter, by the object type asked for, is a rotorcraft whatever
// its block says; an aircraft keeps its own category.
func TestTrafficHelicopterCategory(t *testing.T) {
	t.Parallel()

	var state trafficState

	_, _ = state.due(time.Now(), noAsk)

	light := position.Traffic{Callsign: "A", Category: 1}
	heavy := position.Traffic{Callsign: "H", Category: 5}

	state.add(firstAircraft, 1, 1, 100, light, true)
	state.add(firstHelicopters, 1, 1, 101, heavy, true)

	got := state.all()
	if len(got) != 2 || got[0].Category != 1 || got[1].Category != 7 {
		t.Errorf("all %+v, want A light and H a rotorcraft", got)
	}
}

// Each string of a block is read from its own place, up to its NUL, and
// the block is as long as the definition's variables.
func TestTrafficString(t *testing.T) {
	t.Parallel()

	block := trafficBlock(t, trafficFloats(), "D-AIBL", "DLH", "123")
	if len(block) != trafficDataLen {
		t.Errorf("block of %d bytes, trafficDataLen %d", len(block), 0)
	}

	for i, want := range []string{sATCID: "D-AIBL", sAirline: "DLH", sFlight: "123"} {
		if got := trafficString(block, i); got != want {
			t.Errorf("string %d = %q, want %q", i, got, want)
		}
	}

	// The definition asks for them in that order, after the floats.
	vars := trafficVars()
	for i, want := range []string{sATCID: "ATC ID", sAirline: "ATC AIRLINE", sFlight: "ATC FLIGHT NUMBER"} {
		if v := vars[numTrafficFloats+i]; v.name != want || v.datatype != datatypeString32 {
			t.Errorf("variable %d is %+v, want %s as STRING32", numTrafficFloats+i, v, want)
		}
	}
}

func TestToTrafficSkipped(t *testing.T) {
	t.Parallel()

	user := trafficFloats()
	user[tUser] = 1

	null := trafficFloats()
	null[tLat], null[tLon] = 0, 0

	nan := trafficFloats()
	nan[tLat] = math.NaN()

	inf := trafficFloats()
	inf[tGS] = math.Inf(1)

	north, west := trafficFloats(), trafficFloats()
	north[tLat], west[tLon] = 90.5, -180.5

	for name, data := range map[string][]byte{
		"user":        trafficBlock(t, user, "ME"),
		"null island": trafficBlock(t, null, "X"),
		"NaN":         trafficBlock(t, nan, "X"),
		"infinite":    trafficBlock(t, inf, "X"),
		"past a pole": trafficBlock(t, north, "X"),
		"past 180°":   trafficBlock(t, west, "X"),
		"short":       trafficBlock(t, trafficFloats(), "X")[:trafficOptionalAt-1],
		"AS-GEN":      trafficBlock(t, trafficFloats(), "AS-GEN"),
		"as-gen":      trafficBlock(t, trafficFloats(), "as-gen"),
		// Whatever its airline and flight number.
		"AS-GEN as an airliner": trafficBlock(t, trafficFloats(), "AS-GEN", "DLH", "123"),
	} {
		if _, ok := toTraffic(data, 0); ok {
			t.Errorf("%s: not skipped", name)
		}
	}
}

func TestCallsign(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ raw, want string }{
		{"DLH4AB", "DLH4AB"},
		{" D-EABC\x00junk", "D-EABC"},
		{"A,B C", "ABC"},
		{"VERYLONGCALLSIGN", "VERYLONG"},
		{"\x00", ""},
		{"é", ""},
	} {
		if got := callsign([]byte(tc.raw)); got != tc.want {
			t.Errorf("callsign(%q) = %q, want %q", tc.raw, got, tc.want)
		}
	}
}

func TestTrafficLabel(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ airline, flight, want string }{
		{"DLH", "123", "DLH123"},
		// Leading zeros are left out, as in real flight IDs.
		{"DLH", "0123", "DLH123"},
		{"DLH", "00001234", "DLH1234"},
		{"DLH", "0", "D-AIBL"},
		{"DLH", "00AB", "D-AIBL"},
		// Placeholders, not airlines.
		{"ZZZ", "123", "D-AIBL"},
		{"xxx", "123", "D-AIBL"},
		{"EZY", "45AB", "EZY45AB"},
		{"BAW", "1", "BAW1"},
		{"UAE", "1234", "UAE1234"},
		{"DAL", "1234A", "DAL1234A"},
		// Lowercase, as some liveries have it.
		{"dlh", "4ab", "DLH4AB"},
		{"Dlh", "4Ab", "DLH4AB"},
		// A name, not a code: no table maps it.
		{"Lufthansa", "123", "D-AIBL"},
		// Three letters of any case are taken for a code, also a
		// name that short.
		{"Air", "123", "AIR123"},
		// Empty.
		{"", "", "D-AIBL"},
		{"DLH", "", "D-AIBL"},
		{"", "123", "D-AIBL"},
		// Too long: more than 8 characters, 4 digits or 2 letters.
		{"DLH", "1234AB", "D-AIBL"},
		{"DLH", "12345", "D-AIBL"},
		{"DLH", "12ABC", "D-AIBL"},
		{"DLHX", "123", "D-AIBL"},
		// Not digits then letters.
		{"DLH", "AB12", "D-AIBL"},
		{"DLH", "12A3", "D-AIBL"},
		{"DLH", "ABC", "D-AIBL"},
		// Odd characters, also non-ASCII ones that ToUpper would make
		// ASCII, and ones that would cut the XTRAFFIC fields.
		{"DL1", "123", "D-AIBL"},
		{"D-H", "123", "D-AIBL"},
		{"DL ", "123", "D-AIBL"},
		{"DLı", "123", "D-AIBL"},
		{"DLH", "12ſ", "D-AIBL"},
		{"DLH", "12,", "D-AIBL"},
		{"DLH", "1 2", "D-AIBL"},
		{"DLH", "１２", "D-AIBL"},
	} {
		if got := trafficLabel("D-AIBL", tc.airline, tc.flight); got != tc.want {
			t.Errorf("trafficLabel(%q, %q) = %q, want %q", tc.airline, tc.flight, got, tc.want)
		}
	}

	// An ATC ID that already is a flight ID, as vPilot's, is kept over the
	// livery's airline and flight number; a registration isn't.
	for _, tc := range []struct{ atcID, airline, flight, want string }{
		{"BAW45", "DLH", "123", "BAW45"},
		{"EZY45AB", "EZY", "1234", "EZY45AB"},
		{"BAW045", "", "", "BAW45"},
		{"D-AIBL", "DLH", "123", "DLH123"},
		{"N123AB", "DLH", "123", "DLH123"},
		{"G-EZBA", "EZY", "45AB", "EZY45AB"},
		{"DAIBL", "DLH", "123", "DLH123"},
		{"ZZZ123", "DLH", "123", "DLH123"},
		{"DLH", "BAW", "45", "BAW45"},
		{"", "BAW", "45", "BAW45"},
		{"", "", "", ""},
	} {
		if got := trafficLabel(tc.atcID, tc.airline, tc.flight); got != tc.want {
			t.Errorf("trafficLabel(%q, %q, %q) = %q, want %q",
				tc.atcID, tc.airline, tc.flight, got, tc.want)
		}
	}
}

func TestLogSafe(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ s, want string }{
		{"D-AIBL", "D-AIBL"},
		{"", ""},
		{"a\nb\r\tc\x00", "a?b??c?"},
		{"Lé\u2028x\x7f", "L??x?"},
		{"\xff\xfe", "??"},
	} {
		if got := logSafe(tc.s); got != tc.want {
			t.Errorf("logSafe(%q) = %q, want %q", tc.s, got, tc.want)
		}
	}
}

// The labels are logged once per object, from the first target on for
// labelLogFor and at most maxLabelLogs, with the strings made safe.
func TestTrafficLabelLogged(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var r trafficRecorder

		l, out := testutil.Logger()
		d := &dispatcher{log: l, h: r.handlers()}
		_, _ = d.traffic.due(time.Now(), noAsk)

		// An answer of many objects, never complete: each is taken.
		const outOf = 1000

		entry := uint32(0)
		send := func(object uint32, strs ...string) {
			entry++
			d.trafficData(msgTraffic(firstAircraft, object, entry, outOf,
				trafficBlock(t, trafficFloats(), strs...)))
		}

		send(1, "D-AIBL", "DLH", "123")
		send(1, "D-AIBL", "DLH", "123")
		send(2, "", "", "")
		send(3, "X\nsimconnect: fake", "Lufthansa", "1é")

		// The user's aircraft and AS-GEN aren't sent, so not logged.
		user := trafficFloats()
		user[tUser] = 1
		entry++
		d.trafficData(msgTraffic(firstAircraft, 4, entry, outOf, trafficBlock(t, user, "ME")))
		send(5, "AS-GEN")

		want := strings.Join([]string{
			`simconnect: traffic "D-AIBL" airline "DLH" flight "123" -> DLH123`,
			`simconnect: traffic "" airline "" flight "" -> T000002`,
			`simconnect: traffic "X?simconnect: fake" airline "Lufthansa" flight "1?" -> Xsimconn`,
		}, "\n") + "\n"
		if out.String() != want {
			t.Errorf("log %q, want %q", out.String(), want)
		}

		// Until labelLogFor, at most maxLabelLogs.
		time.Sleep(labelLogFor - time.Second)

		for object := range uint32(maxLabelLogs) {
			send(100+object, "D-EABC")
		}

		if n := strings.Count(out.String(), "\n"); n != maxLabelLogs {
			t.Errorf("%d lines, want %d", n, maxLabelLogs)
		}

		// None after labelLogFor, even below maxLabelLogs.
		var later dispatcher

		later.log, later.h = l, r.handlers()
		_, _ = later.traffic.due(time.Now(), noAsk)
		later.trafficData(
			msgTraffic(firstAircraft, 1, 1, outOf, trafficBlock(t, trafficFloats(), "A")))
		time.Sleep(labelLogFor)
		later.trafficData(
			msgTraffic(firstAircraft, 2, 2, outOf, trafficBlock(t, trafficFloats(), "B")))

		if n := strings.Count(out.String(), "\n"); n != maxLabelLogs+1 {
			t.Errorf("after labelLogFor: %d lines, want %d", n, maxLabelLogs+1)
		}
	})
}

// asks records the requests due sends.
type asks []string

func (a *asks) ask(id, objectType uint32) error {
	*a = append(*a, fmt.Sprintf("%d:%d", id, objectType))

	return nil
}

func TestTrafficState(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var (
			state trafficState
			sent  asks
		)

		a := position.Traffic{Callsign: "A"}
		b := position.Traffic{Callsign: "B"}

		if changed, _ := state.due(time.Now(), sent.ask); changed {
			t.Error("first round changed the traffic")
		}

		// Aircraft: two objects, the second skipped.
		if state.add(firstAircraft, 1, 2, 100, a, true) {
			t.Error("done after entry 1 of 2")
		}

		if !state.add(firstAircraft, 2, 2, 101, b, false) {
			t.Error("not done after entry 2 of 2")
		}

		// Helicopters: none.
		if !state.add(firstHelicopters, 0, 0, 0, position.Traffic{}, false) {
			t.Error("an empty answer is not done")
		}

		if got := state.all(); len(got) != 1 || got[0].Callsign != "A" || got[0].ICAO != 1 {
			t.Errorf("all %+v", got)
		}

		// A late duplicate is ignored.
		if state.add(firstAircraft, 2, 2, 101, b, true) {
			t.Error("added to a finished answer")
		}

		// Nothing is asked for again before trafficInterval.
		_, _ = state.due(time.Now().Add(trafficInterval-time.Millisecond), sent.ask)

		if want := "2:2 3:3"; strings.Join(sent, " ") != want {
			t.Errorf("asked %q, want %q", sent, want)
		}
	})
}

// A sim that stalls keeps its traffic until trafficTimeout, and the late
// answer to a request asked for again is not taken for the new one's.
func TestTrafficStalls(t *testing.T) {
	t.Parallel()

	var (
		state trafficState
		sent  asks
	)

	start := time.Now()
	a := position.Traffic{Callsign: "A"}

	_, _ = state.due(start, sent.ask)
	state.add(firstAircraft, 1, 1, 100, a, true)
	state.add(firstHelicopters, 0, 0, 0, position.Traffic{}, false)

	// Round 2 gets no answer: the traffic stays, nothing new is asked.
	_, _ = state.due(start.Add(trafficInterval), sent.ask)

	for _, at := range []time.Duration{2 * trafficInterval, trafficTimeout} {
		if changed, _ := state.due(start.Add(at), sent.ask); changed || len(state.all()) != 1 {
			t.Errorf("%v: changed %v, traffic %+v", at, changed, state.all())
		}
	}

	// Past trafficTimeout it is dropped and asked for again.
	if changed, _ := state.due(start.Add(trafficInterval+trafficTimeout), sent.ask); !changed ||
		len(state.all()) != 0 {
		t.Errorf("after the timeout: changed %v, traffic %+v", changed, state.all())
	}

	if want := "2:2 3:3 4:2 5:3 6:2 7:3"; strings.Join(sent, " ") != want {
		t.Errorf("asked %q, want %q", sent, want)
	}

	// Round 2's late answer is ignored, round 3's taken.
	if state.add(4, 1, 1, 100, a, true) {
		t.Error("late answer taken")
	}

	if !state.add(6, 1, 1, 100, a, true) || len(state.all()) != 1 {
		t.Errorf("current answer: %+v", state.all())
	}
}

// ICAO addresses are unique per object, the same for the same object, and
// never 0; the label of a target without an ATC ID is made from it.
func TestTrafficAddresses(t *testing.T) {
	t.Parallel()

	var state trafficState

	_, _ = state.due(time.Now(), noAsk)

	// Low 24 bits 0 and equal: the object IDs' own would be 0 and clash.
	ids := []uint32{1 << 24, 2 << 24, 1 << 24}
	for i, id := range ids {
		state.add(firstAircraft, uint32(i+1), uint32(len(ids)), id, position.Traffic{}, true)
	}

	got := state.all()
	if len(got) != 3 || got[0].ICAO != 1 || got[1].ICAO != 2 || got[2].ICAO != 1 {
		t.Fatalf("addresses %+v", got)
	}

	if got[0].Callsign != "T000001" || got[1].Callsign != "T000002" {
		t.Errorf("labels %q %q", got[0].Callsign, got[1].Callsign)
	}

	state.lastICAO = maxICAO
	if a := state.address(3 << 24); a != 1 {
		t.Errorf("after the last address: %d, want 1", a)
	}
}

// trafficRecorder records the handler calls, with the Traffic calls as
// "traffic=<callsigns>".
type trafficRecorder struct {
	recorder

	mu   sync.Mutex
	asks []string
}

func (r *trafficRecorder) handlers() Handlers {
	h := r.recorder.handlers()
	h.Traffic = func(t []position.Traffic) {
		cs := make([]string, 0, len(t))
		for _, x := range t {
			cs = append(cs, x.Callsign)
		}

		r.add("traffic=" + strings.Join(cs, " "))
	}

	return h
}

func (r *trafficRecorder) ask(request, objectType, radius uint32) {
	r.mu.Lock()
	r.asks = append(r.asks, fmt.Sprintf("%d:%d:%d", request, objectType, radius))
	r.mu.Unlock()
}

func TestLoopTraffic(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), time.Hour)
		defer cancel()

		var r trafficRecorder

		own := trafficFloats()
		own[tUser] = 1

		c := &fakeConn{msgs: [][]byte{msgOpen()}}
		c.onTraffic = func(c *fakeConn, request, objectType, radius uint32) {
			r.ask(request, objectType, radius)

			switch objectType {
			case objectTypeAircraft:
				c.msgs = append(c.msgs,
					msgTraffic(request, 7, 1, 2, trafficBlock(t, own, "ME")),
					msgTraffic(request, 8, 2, 2, trafficBlock(t, trafficFloats(), "DLH4AB")))
			case objectTypeHelicopter:
				c.msgs = append(c.msgs, msgTraffic(request, 0, 0, 0, nil), msgQuit())
			}
		}

		loop(ctx, testutil.Log(t), opensOnce(c, cancel), r.handlers())

		// Asked for once the session is live, cleared as it ends.
		if want := "live,traffic=DLH4AB,traffic=DLH4AB,dead,traffic=,ended"; r.String() != want {
			t.Errorf("events %q, want %q", r.String(), want)
		}

		if want := "2:2:55560 3:3:55560"; strings.Join(r.asks, " ") != want {
			t.Errorf("asked %q, want %q", r.asks, want)
		}
	})
}

// A traffic request that fails ends the flight's traffic, not the
// session: the positions go on, and traffic isn't asked for again in the
// flight.
func TestSessionTrafficRequestFails(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var r trafficRecorder

		l, out := testutil.Logger()

		c := &fakeConn{
			requestErr: errFake,
			msgs:       [][]byte{msgOpen(), msgEvent(eventSim, 1)},
		}
		c.onTraffic = func(c *fakeConn, request, objectType, radius uint32) {
			r.ask(request, objectType, radius)

			// Later frames still come: the session goes on.
			c.msgs = append(c.msgs, goldenData(t), msgQuit())
		}

		connected, err := session(t.Context(), l,
			func(string) (conn, error) { return c, nil }, r.handlers())
		if !connected || !errors.Is(err, errQuit) {
			t.Errorf("connected %v, err %v", connected, err)
		}

		want := "simconnect: no traffic until the next flight: request traffic: fake"
		if !strings.Contains(out.String(), want) {
			t.Errorf("log %q, want %q", out.String(), want)
		}

		if want = "live,traffic=,update"; r.String() != want {
			t.Errorf("events %q, want %q", r.String(), want)
		}

		if len(r.asks) != 1 {
			t.Errorf("asked %q, want once", r.asks)
		}
	})
}

// Only a live session asks for traffic: in the menus or loading the last
// flight's is dropped, late answers to it are ignored, and the next
// flight's is asked for at once.
func TestTrafficTickNotLive(t *testing.T) {
	t.Parallel()

	var r trafficRecorder

	c := &fakeConn{onTraffic: func(_ *fakeConn, request, objectType, radius uint32) {
		r.ask(request, objectType, radius)
	}}
	d := &dispatcher{log: testutil.Log(t), h: r.handlers(), connected: true}
	now := time.Now()

	trafficTick(c, d, now)
	d.trafficData(msgTraffic(firstAircraft, 7, 1, 1, trafficBlock(t, trafficFloats(), "DLH4AB")))
	d.trafficData(msgTraffic(firstHelicopters, 8, 1, 1, trafficBlock(t, trafficFloats(), "DHHEL")))

	d.sim(false)
	trafficTick(c, d, now.Add(trafficInterval))
	trafficTick(c, d, now.Add(2*trafficInterval))
	d.trafficData(msgTraffic(firstAircraft, 7, 1, 1, trafficBlock(t, trafficFloats(), "LATE")))

	d.sim(true)
	trafficTick(c, d, now.Add(2*trafficInterval))

	// Each object keeps its address across the menu, also the helicopter
	// while only the aircraft were answered again.
	d.trafficData(msgTraffic(firstAircraft+2, 7, 1, 1, trafficBlock(t, trafficFloats(), "DLH4AB")))
	d.trafficData(
		msgTraffic(firstHelicopters+2, 8, 1, 1, trafficBlock(t, trafficFloats(), "DHHEL")),
	)

	if got := d.traffic.all(); len(got) != 2 || got[0].ICAO != 1 || got[1].ICAO != 2 {
		t.Errorf("after the menu %+v", got)
	}

	if want := "traffic=DLH4AB,traffic=DLH4AB DHHEL,dead,traffic=,live," +
		"traffic=DLH4AB,traffic=DLH4AB DHHEL"; r.String() != want {
		t.Errorf("events %q, want %q", r.String(), want)
	}

	if want := "2:2:55560 3:3:55560 4:2:55560 5:3:55560"; strings.Join(r.asks, " ") != want {
		t.Errorf("asked %q, want %q", r.asks, want)
	}
}

// After a request failed, turning the traffic off and on again in the
// flight doesn't ask again: only the next flight does.
func TestTrafficTickRequestFailsNotWanted(t *testing.T) {
	t.Parallel()

	var (
		r      trafficRecorder
		wanted atomic.Bool
	)

	wanted.Store(true)

	c := &fakeConn{
		requestErr: errFake,
		onTraffic: func(_ *fakeConn, request, objectType, radius uint32) {
			r.ask(request, objectType, radius)
		},
	}
	h := r.handlers()
	h.TrafficWanted = wanted.Load
	d := &dispatcher{log: testutil.Log(t), h: h, connected: true}
	now := time.Now()

	trafficTick(c, d, now)

	c.requestErr = nil

	wanted.Store(false)
	trafficTick(c, d, now.Add(trafficTimeout))
	wanted.Store(true)
	trafficTick(c, d, now.Add(2*trafficTimeout))

	if len(r.asks) != 1 {
		t.Fatalf("off and on: asked %q, want once", r.asks)
	}

	d.sim(false)
	trafficTick(c, d, now.Add(3*trafficTimeout))
	d.sim(true)
	trafficTick(c, d, now.Add(4*trafficTimeout))

	if len(r.asks) != 3 {
		t.Errorf("next flight: asked %q, want twice more", r.asks)
	}
}

// Traffic that isn't wanted isn't asked for, as while not live: what there
// was is dropped, late answers are ignored, and once it is wanted again
// it is asked for at once, in the same session.
func TestTrafficTickNotWanted(t *testing.T) {
	t.Parallel()

	var (
		r      trafficRecorder
		wanted atomic.Bool
	)

	wanted.Store(true)

	c := &fakeConn{onTraffic: func(_ *fakeConn, request, objectType, radius uint32) {
		r.ask(request, objectType, radius)
	}}
	h := r.handlers()
	h.TrafficWanted = wanted.Load
	d := &dispatcher{log: testutil.Log(t), h: h, connected: true}
	now := time.Now()

	trafficTick(c, d, now)
	d.trafficData(msgTraffic(firstAircraft, 7, 1, 1, trafficBlock(t, trafficFloats(), "DLH4AB")))

	wanted.Store(false)
	trafficTick(c, d, now.Add(trafficInterval))
	trafficTick(c, d, now.Add(2*trafficInterval))
	d.trafficData(msgTraffic(firstHelicopters, 8, 1, 1, trafficBlock(t, trafficFloats(), "LATE")))

	wanted.Store(true)
	trafficTick(c, d, now.Add(2*trafficInterval))
	d.trafficData(msgTraffic(firstAircraft+2, 7, 1, 1, trafficBlock(t, trafficFloats(), "DLH4AB")))

	if want := "traffic=DLH4AB,traffic=,traffic=DLH4AB"; r.String() != want {
		t.Errorf("events %q, want %q", r.String(), want)
	}

	if want := "2:2:55560 3:3:55560 4:2:55560 5:3:55560"; strings.Join(r.asks, " ") != want {
		t.Errorf("asked %q, want %q", r.asks, want)
	}
}

// The address of an object in none of the latest answers is forgotten; one
// still there keeps its own.
func TestTrafficAddressesPruned(t *testing.T) {
	t.Parallel()

	var state trafficState

	start := time.Now()

	for round, ids := range [][]uint32{{100, 101}, {101}} {
		_, _ = state.due(start.Add(time.Duration(round)*trafficInterval), noAsk)

		// The aircraft are asked for again each round; the helicopters'
		// answer is still being collected, which keeps its object too.
		if round == 0 {
			state.add(firstHelicopters, 1, 2, 200, position.Traffic{}, true)
		}

		aircraft := firstAircraft + uint32(2*round)
		for i, id := range ids {
			state.add(aircraft, uint32(i+1), uint32(len(ids)), id, position.Traffic{}, true)
		}
	}

	// Given out in turn: 200, 100, 101.
	if len(state.icao) != 2 || state.icao[200] != 1 || state.icao[101] != 3 {
		t.Errorf("addresses %v", state.icao)
	}
}

// A traffic request that fails clears the traffic once, and no later tick
// asks again until the next flight, which does.
func TestTrafficTickRequestFails(t *testing.T) {
	t.Parallel()

	var r trafficRecorder

	l, out := testutil.Logger()
	c := &fakeConn{
		requestErr: errFake,
		onTraffic: func(_ *fakeConn, request, objectType, radius uint32) {
			r.ask(request, objectType, radius)
		},
	}
	d := &dispatcher{log: l, h: r.handlers(), connected: true}

	now := time.Now()
	for i := range 5 {
		trafficTick(c, d, now.Add(time.Duration(i)*trafficTimeout))
	}

	want := "simconnect: no traffic until the next flight: request traffic: fake"
	if strings.Count(out.String(), want) != 1 {
		t.Errorf("log %q, want %q once", out.String(), want)
	}

	if want = "traffic="; r.String() != want {
		t.Errorf("events %q, want %q", r.String(), want)
	}

	if len(r.asks) != 1 {
		t.Errorf("asked %q, want once", r.asks)
	}

	// The next flight asks again, and gets it.
	c.requestErr = nil

	d.sim(false)
	trafficTick(c, d, now.Add(5*trafficTimeout))
	d.sim(true)
	trafficTick(c, d, now.Add(6*trafficTimeout))
	d.trafficData(msgTraffic(firstAircraft+1, 7, 1, 1, trafficBlock(t, trafficFloats(), "DLH4AB")))

	if len(r.asks) != 3 || !strings.HasSuffix(r.String(), ",traffic=DLH4AB") {
		t.Errorf("next flight: asked %q, events %q", r.asks, r.String())
	}
}

// An answer left incomplete for trafficTimeout drops that object type's
// traffic as stale, and the traffic changes to the others'.
func TestTrafficTickDropsStale(t *testing.T) {
	t.Parallel()

	var r trafficRecorder

	c := &fakeConn{onTraffic: func(_ *fakeConn, request, objectType, radius uint32) {
		r.ask(request, objectType, radius)
	}}
	d := &dispatcher{log: testutil.Log(t), h: r.handlers(), connected: true}
	now := time.Now()

	trafficTick(c, d, now)
	d.trafficData(msgTraffic(firstAircraft, 7, 1, 1, trafficBlock(t, trafficFloats(), "DLH4AB")))
	d.trafficData(msgTraffic(firstHelicopters, 8, 1, 1, trafficBlock(t, trafficFloats(), "DHHEL")))

	// Asked again; only the aircraft answer, the helicopters' answer stays
	// incomplete.
	trafficTick(c, d, now.Add(trafficInterval))
	d.trafficData(msgTraffic(firstAircraft+2, 7, 1, 1, trafficBlock(t, trafficFloats(), "DLH4AB")))
	d.trafficData(
		msgTraffic(firstHelicopters+2, 8, 1, 2, trafficBlock(t, trafficFloats(), "DHHEL")),
	)

	trafficTick(c, d, now.Add(trafficInterval+trafficTimeout-time.Millisecond))

	if got := d.traffic.all(); len(got) != 2 {
		t.Errorf("dropped before trafficTimeout: %+v", got)
	}

	trafficTick(c, d, now.Add(trafficInterval+trafficTimeout))

	// The aircraft, the helicopters, the aircraft again, and the
	// helicopters dropped.
	want := strings.Join([]string{
		"traffic=DLH4AB", "traffic=DLH4AB DHHEL", "traffic=DLH4AB DHHEL", "traffic=DLH4AB",
	}, ",")
	if r.String() != want {
		t.Errorf("events %q, want %q", r.String(), want)
	}
}

// Traffic that can't be defined leaves the positions: the session goes on
// without asking for traffic.
func TestLoopTrafficDefineFails(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), time.Hour)
		defer cancel()

		var r trafficRecorder

		l, out := testutil.Logger()

		c := &fakeConn{
			trafficErr: errFake,
			msgs:       [][]byte{msgOpen(), msgEvent(eventSim, 1), goldenData(t), msgQuit()},
			onTraffic: func(*fakeConn, uint32, uint32, uint32) {
				t.Error("traffic asked for")
			},
		}

		loop(ctx, l, opensOnce(c, cancel), r.handlers())

		want := "simconnect: no traffic: add PLANE LATITUDE: fake"
		if !strings.Contains(out.String(), want) {
			t.Errorf("log %q, want %q", out.String(), want)
		}

		if want = "live,update,dead,ended"; r.String() != want {
			t.Errorf("events %q, want %q", r.String(), want)
		}
	})
}

// opensOnce opens c, then cancels: the loop ends after c's session.
func opensOnce(c *fakeConn, cancel func()) opener {
	n := 0

	return func(string) (conn, error) {
		n++
		if n > 1 {
			cancel()

			return nil, errFake
		}

		return c, nil
	}
}

// A block shorter than the traffic definition, as after a variable the sim
// rejected, is logged once and its target dropped.
func TestTrafficDataShortLogged(t *testing.T) {
	t.Parallel()

	var r trafficRecorder

	l, out := testutil.Logger()
	d := &dispatcher{log: l, h: r.handlers()}
	_, _ = d.traffic.due(time.Now(), noAsk)

	short := trafficBlock(t, trafficFloats(), "X")[:trafficDataLen-string32Len]
	d.handle(msgTraffic(firstAircraft, 8, 1, 2, short))
	d.handle(msgTraffic(firstAircraft, 9, 2, 2, short))

	want := fmt.Sprintf("simconnect: traffic data block of %d bytes (%d variables), want %d bytes "+
		"(%d variables), not used", trafficDataLen-string32Len, numTrafficVars, trafficDataLen,
		numTrafficVars)
	if n := strings.Count(out.String(), want); n != 1 {
		t.Errorf("logged %d times, want once: %q", n, out.String())
	}

	if want = "traffic="; r.String() != want {
		t.Errorf("events %q, want %q", r.String(), want)
	}
}

// An answer of another definition, one too short for its header, and any
// without a traffic handler, as with -no-traffic, are left alone: nothing
// is kept, handed on or logged.
func TestTrafficDataIgnored(t *testing.T) {
	t.Parallel()

	block := trafficBlock(t, trafficFloats(), "DLH4AB")
	other := msgTraffic(firstAircraft, 7, 1, 1, block)
	binary.LittleEndian.PutUint32(other[defineIDOffset:], defineID)

	for _, tc := range []struct {
		name    string
		msg     []byte
		handler bool
	}{
		{"another definition", other, true},
		{"too short", msgTraffic(firstAircraft, 7, 1, 1, block)[:dataOffset-1], true},
		{"no handler", msgTraffic(firstAircraft, 7, 1, 1, block), false},
	} {
		var r trafficRecorder

		l, out := testutil.Logger()
		c := &fakeConn{onTraffic: func(_ *fakeConn, request, objectType, radius uint32) {
			r.ask(request, objectType, radius)
		}}
		d := &dispatcher{log: l, h: r.handlers(), connected: true}

		// Asked, so that an answer would count.
		trafficTick(c, d, time.Now())

		if !tc.handler {
			d.h.Traffic = nil
		}

		d.trafficData(tc.msg)

		if got := d.traffic.all(); len(got) != 0 || r.String() != "" || out.String() != "" ||
			len(r.asks) != 2 {
			t.Errorf("%s: traffic %+v, events %q, log %q, asked %q",
				tc.name, got, r.String(), out.String(), r.asks)
		}
	}
}

// A block without the optional floats the sim rejected, as its exceptions
// name them, is logged once and its targets kept: light without those of
// the kind of aircraft. One as short without those exceptions, as after
// an earlier float was rejected, would be read shifted: it is dropped, as
// is one shorter than those rejected leave it.
func TestTrafficDataWithoutOptional(t *testing.T) {
	t.Parallel()

	const (
		engine   = "add ENGINE TYPE (traffic)"
		weight   = "add MAX GROSS WEIGHT (traffic)"
		pressure = "add PRESSURE ALTITUDE (traffic)"
		used     = "not used"
	)

	full := withCategory(trafficBlock(t, trafficFloats(), "X"), 1, 400000)

	for _, tc := range []struct {
		name     string
		rejected []string
		block    []byte
		log      string
		targets  int
		category position.Category
	}{
		{
			"both rejected",
			[]string{engine, weight},
			without(full, 1<<oEngineType|1<<oMaxWeight),
			"read without ENGINE TYPE, MAX GROSS WEIGHT", 2, position.CategoryLight,
		},
		{
			"engine type rejected",
			[]string{engine},
			without(full, 1<<oEngineType),
			"read without ENGINE TYPE", 2, position.CategoryLight,
		},
		{
			"weight rejected",
			[]string{weight},
			without(full, 1<<oMaxWeight),
			"read without MAX GROSS WEIGHT", 2, position.CategoryLight,
		},
		{
			"pressure altitude rejected",
			[]string{pressure},
			without(full, 1<<oPressureAlt),
			"read without PRESSURE ALTITUDE", 2, position.CategoryHeavy,
		},
		{
			"another rejected",
			[]string{"add VERTICAL SPEED (traffic)"},
			full[:trafficDataLen-8],
			used, 0, 0,
		},
		{"nothing named", nil, full[:trafficDataLen-8], used, 0, 0},
		{"one rejected, two missing", []string{engine}, full[:trafficDataLen-16], used, 0, 0},
	} {
		var r trafficRecorder

		l, out := testutil.Logger()
		d := &dispatcher{log: l, h: r.handlers()}
		d.sends.names = map[uint32]string{}

		for i, call := range tc.rejected {
			d.sends.names[uint32(50+i)] = call
			d.handle(exceptionFor(byte(50+i), 1))
		}

		_, _ = d.traffic.due(time.Now(), noAsk)

		d.handle(msgTraffic(firstAircraft, 8, 1, 2, tc.block))
		d.handle(msgTraffic(firstAircraft, 9, 2, 2, tc.block))

		want := fmt.Sprintf("simconnect: traffic data block of %d bytes (%d variables), want "+
			"%d bytes (%d variables), %s", len(tc.block), numTrafficVars, trafficDataLen,
			numTrafficVars, tc.log)
		if n := strings.Count(out.String(), want); n != 1 {
			t.Errorf("%s: logged %d times, want once: %q", tc.name, n, out.String())
		}

		got := d.traffic.all()

		kept := len(got) == 0 || got[0].Category == tc.category && got[0].Callsign == "X"
		if len(got) != tc.targets || !kept {
			t.Errorf("%s: traffic %+v, want %d targets X of category %d", tc.name, got,
				tc.targets, tc.category)
		}
	}
}

// The traffic definition has as many variables as numTrafficVars counts.
func TestNumTrafficVars(t *testing.T) {
	t.Parallel()

	if n := len(trafficVars()); n != numTrafficVars {
		t.Errorf("%d variables, numTrafficVars is %d", n, numTrafficVars)
	}
}

// A rejected optional float leaves the others in their places in a block
// of the full size, and moves them closer in a block the sim shortened.
func TestOptionalFloats(t *testing.T) {
	t.Parallel()

	block := func(n int, floats ...float64) []byte {
		b := make([]byte, trafficOptionalAt, trafficOptionalAt+n*8)
		for _, f := range floats {
			b = binary.LittleEndian.AppendUint64(b, math.Float64bits(f))
		}

		return b
	}

	for _, tc := range []struct {
		name string
		data []byte
		off  uint8
		want [numOptionalFloats]float64
	}{
		{"none rejected", block(3, 1, 2, 3), 0, [numOptionalFloats]float64{1, 2, 3}},
		{
			"full, engine rejected", block(3, 1, 2, 3), 1 << oEngineType,
			[numOptionalFloats]float64{math.NaN(), 2, 3},
		},
		{
			"shortened, engine rejected", block(2, 2, 3), 1 << oEngineType,
			[numOptionalFloats]float64{math.NaN(), 2, 3},
		},
		{
			"full, weight rejected", block(3, 1, 2, 3), 1 << oMaxWeight,
			[numOptionalFloats]float64{1, math.NaN(), 3},
		},
		{
			"shortened, weight rejected", block(2, 1, 3), 1 << oMaxWeight,
			[numOptionalFloats]float64{1, math.NaN(), 3},
		},
	} {
		got := optionalFloats(tc.data, tc.off)
		for i := range got {
			if got[i] != tc.want[i] && !(math.IsNaN(got[i]) && math.IsNaN(tc.want[i])) {
				t.Errorf("%s: %v, want %v", tc.name, got, tc.want)

				break
			}
		}
	}
}

// A target's pressure altitude that is the user's aircraft's, though it
// flies well above or below it, is the user's, not its own.
func TestOwnAltitudesShares(t *testing.T) {
	t.Parallel()

	own := ownAltitudes{pressureFt: 3100, altM: 3000 * position.FeetToMeters}

	for _, tc := range []struct {
		name     string
		altFt    float64
		offsetFt float32
		want     bool
	}{
		{"the user's, 1,000 ft below", 2000, 1100, true},
		{"the user's, 1,000 ft above", 4000, -900, true},
		{"its own", 2000, 100, false},
		{"none", 2000, 0, false},
		{"beside the user", 3050, 50, false},
		{"the user's of a frame before", 2000, 1102.4, false},
	} {
		target := position.Traffic{
			AltM: tc.altFt * position.FeetToMeters, PressureOffsetFt: tc.offsetFt,
		}
		if got := own.shares(&target); got != tc.want {
			t.Errorf("%s: %v, want %v", tc.name, got, tc.want)
		}
	}

	// Climbing at 3,000 fpm, the user's aircraft's data of a frame before
	// is some 3 ft lower.
	climbing := own
	climbing.vsFpm = 3000

	target := position.Traffic{AltM: 2000 * position.FeetToMeters, PressureOffsetFt: 1102.4}
	if !climbing.shares(&target) {
		t.Error("climbing: not shared")
	}

	none := ownAltitudes{pressureFt: math.NaN(), altM: 0}
	target = position.Traffic{AltM: 1000, PressureOffsetFt: 100}

	if none.shares(&target) {
		t.Error("without the user's pressure altitude: shared")
	}
}

// A target's pressure altitude that is the user's aircraft's is dropped,
// logged once.
func TestOwnPressureOnly(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	d := &dispatcher{
		log: l,
		own: ownAltitudes{pressureFt: 3100, altM: 3000 * position.FeetToMeters},
	}

	for range 2 {
		target := position.Traffic{
			Callsign: "X", AltM: 2000 * position.FeetToMeters, PressureOffsetFt: 1100,
		}
		d.ownPressureOnly(&target)

		if target.PressureOffsetFt != 0 {
			t.Errorf("kept the user's pressure altitude: %v", target.PressureOffsetFt)
		}
	}

	if n := strings.Count(out.String(), `traffic, e.g. "X", is the user's`); n != 1 {
		t.Errorf("logged %d times, want once: %q", n, out.String())
	}

	own := position.Traffic{AltM: 2000 * position.FeetToMeters, PressureOffsetFt: 100}
	d.ownPressureOnly(&own)

	if own.PressureOffsetFt != 100 {
		t.Errorf("dropped a target's own pressure altitude: %v", own.PressureOffsetFt)
	}
}
