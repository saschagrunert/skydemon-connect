package simconnect

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

func TestToSample(t *testing.T) {
	t.Parallel()

	for i, v := range simVars() {
		if v.name == "" || v.unit == "" {
			t.Errorf("simVars()[%d] is empty", i)
		}
	}

	// A unit SimConnect doesn't take for the variable drops every frame.
	if got := simVars()[varSimRate]; got != (simVar{"SIMULATION RATE", "number", datatypeFloat64}) {
		t.Errorf("sim rate %+v", got)
	}

	var v [numVars]float64

	v[varLat], v[varLon], v[varAlt], v[varGS] = 51.4, 12.2, 762, 100
	v[varVelEast], v[varVelNorth] = 0, -150 // southbound
	v[varHeading] = 370
	v[varPitch], v[varBank] = 3, 20 // MSFS: nose down 3°, left bank 20°

	s := toSample(&v)
	if s.Lat != 51.4 || s.Lon != 12.2 || s.AltM != 762 || s.GSKnots != 100 {
		t.Errorf("position fields: %+v", s)
	}

	if s.TrackTrue != 180 || s.HeadingTrue != 10 {
		t.Errorf("track %v heading %v, want 180 and 10", s.TrackTrue, s.HeadingTrue)
	}

	if s.Pitch != -3 || s.Roll != -20 {
		t.Errorf("pitch %v roll %v, want -3 (down) and -20 (left)", s.Pitch, s.Roll)
	}

	if s.OnGround {
		t.Error("on the ground in flight")
	}

	v[varOnGround] = 1
	if s := toSample(&v); !s.OnGround {
		t.Error("not on the ground with SIM ON GROUND 1")
	}

	v[varSimRate] = 0.5
	if s := toSample(&v); s.SimRate != 0.5 {
		t.Errorf("sim rate %v, want 0.5", s.SimRate)
	}

	// 762 m is 2500 ft.
	v[varPressureAlt] = 2900
	if s := toSample(&v); math.Abs(s.PressureAltitudeFt()-2900) > 1e-3 {
		t.Errorf("pressure altitude %v, want 2900", s.PressureAltitudeFt())
	}

	v[varPressureAlt] = math.NaN()
	if s := toSample(&v); s.PressureOffsetFt != 0 {
		t.Errorf("rejected: pressure offset %v, want none", s.PressureOffsetFt)
	}
}

// A pressure altitude is one where it is a number other than 0, within
// maxPressureOffsetFt of the altitude MSL; the offset is 0 for none.
func TestPressureOffset(t *testing.T) {
	t.Parallel()

	const feet = position.FeetToMeters

	for _, tc := range []struct {
		name             string
		pressureFt, altM float64
		want             float32
	}{
		{"QNH 990 hPa", 3620, 3000 * feet, 620},
		{"QNH 1030 hPa", 2540, 3000 * feet, -460},
		{"below sea level", -400, 100 * feet, -500},
		{"cold air, high up", 41000, 37500 * feet, 3500},
		{"just in range", 9000, 3000 * feet, 6000},
		{"just out of range", 9001, 3000 * feet, 0},
		{"0, not computed", 0, 3000 * feet, 0},
		{"0 near sea level", 0, 0, 0},
		{"NaN, rejected", math.NaN(), 3000 * feet, 0},
		{"infinite", math.Inf(1), 3000 * feet, 0},
	} {
		if got := pressureOffset(tc.pressureFt, tc.altM); math.Abs(float64(got-tc.want)) > 1e-3 {
			t.Errorf("%s: pressureOffset(%v, %v) = %v, want %v", tc.name, tc.pressureFt,
				tc.altM, got, tc.want)
		}
	}
}

// Both the user's aircraft and the traffic take their speed, heading and
// track from motion.
func TestMotion(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name                      string
		east, north, gs, hdg      float64
		speed, heading, wantTrack float64
	}{
		{"flying east", 100, 0, 60, 80, 60, 80, 90},
		{"heading normalised", 0, -100, 60, -10, 60, 350, 180},
		{"standing, a hair below 0", 0, 0, -0.01, 370, 0.01, 10, 10},
	} {
		speed, heading, track := motion(tc.east, tc.north, tc.gs, tc.hdg)
		if speed != tc.speed || heading != tc.heading || track != tc.wantTrack {
			t.Errorf("%s: motion = %v, %v, %v; want %v, %v, %v", tc.name, speed, heading, track,
				tc.speed, tc.heading, tc.wantTrack)
		}
	}
}

func TestToSampleSpeedNotNegative(t *testing.T) {
	t.Parallel()

	var v [numVars]float64

	v[varLat], v[varLon], v[varGS] = 51.4, 12.2, -0.01 // standing still

	if s := toSample(&v); s.GSKnots != 0.01 {
		t.Errorf("ground speed %v, want 0.01", s.GSKnots)
	}
}

func TestTrackFromVelocity(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name                       string
		east, north, gs, hdg, want float64
	}{
		{name: "north", east: 0, north: 100, gs: 60, hdg: 5, want: 0},
		{name: "east", east: 100, north: 0, gs: 60, hdg: 5, want: 90},
		{name: "south", east: 0, north: -100, gs: 60, hdg: 5, want: 180},
		{name: "west", east: -100, north: 0, gs: 60, hdg: 5, want: 270},
		{name: "slow uses heading", east: -100, north: 0, gs: 1, hdg: 123, want: 123},
		{name: "slow heading normalised", east: 0, north: 0, gs: 0, hdg: -10, want: 350},
	} {
		if got := trackFromVelocity(tc.east, tc.north, tc.gs, tc.hdg); got != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
}

// goldenData is a SIMCONNECT_RECV_SIMOBJECT_DATA message written out by
// hand from SimConnect.h, rather than from the offsets under test: lat
// 51.5, lon 12.25, ground speed 100 kt, on the ground, in real time,
// climbing at 500 fpm, at a pressure altitude of 250 ft, every other
// variable 0.
func goldenData(tb testing.TB) []byte {
	tb.Helper()

	const fields = "" +
		"90000000" + // dwSize, 144 bytes
		"04000000" + // dwVersion
		"08000000" + // dwID: SIMCONNECT_RECV_ID_SIMOBJECT_DATA
		"01000000" + // dwRequestID
		"01000000" + // dwObjectID
		"01000000" + // dwDefineID
		"00000000" + // dwFlags
		"01000000" + // dwentrynumber
		"01000000" + // dwoutof
		"0d000000" + // dwDefineCount
		"0000000000c04940" + // PLANE LATITUDE 51.5
		"0000000000802840" + // PLANE LONGITUDE 12.25
		"0000000000000000" + // PLANE ALTITUDE
		"0000000000005940" + // GROUND VELOCITY 100
		"0000000000000000" + // VELOCITY WORLD X
		"0000000000000000" + // VELOCITY WORLD Z
		"0000000000000000" + // PLANE HEADING DEGREES TRUE
		"0000000000000000" + // PLANE PITCH DEGREES
		"0000000000000000" + // PLANE BANK DEGREES
		"000000000000f03f" + // SIM ON GROUND 1
		"000000000000f03f" + // SIMULATION RATE 1
		"0000000000407f40" + // VERTICAL SPEED 500
		"0000000000406f40" // PRESSURE ALTITUDE 250

	b, err := hex.DecodeString(fields)
	if err != nil {
		tb.Fatal(err)
	}

	return b
}

// A data block that doesn't match the definition is logged once per
// session, not dropped silently every frame.
func TestBadDataLoggedOnce(t *testing.T) {
	t.Parallel()

	var (
		updates int
		last    position.Sample
	)

	l, out := testutil.Logger()

	d := &dispatcher{log: l, h: Handlers{
		Update: func(s position.Sample) { updates, last = updates+1, s },
		Live:   func(bool) {},
		Ended:  func() {},
		Failed: func(error) {},
	}}

	data := goldenData(t)

	// A block a rejected variable made shorter, and a truncated one.
	for _, b := range [][]byte{data[:len(data)-8], data[:len(data)-8], data[:dataOffset-1]} {
		d.handle(b)
	}

	if updates != 0 || strings.Count(out.String(), "simconnect: data block") != 1 ||
		!strings.Contains(out.String(), "of 136 bytes (13 variables), want 144") {
		t.Errorf("%d updates, log %q", updates, out.String())
	}

	// The variable count is not checked: how MSFS 2024 fills it is not
	// verified, and a wrong check would drop every frame.
	other := bytes.Clone(data)
	other[defineCountOffset] = 0
	d.handle(other)

	if updates != 1 {
		t.Errorf("a full block with another count: %d updates", updates)
	}

	d.handle(data)

	if updates != 2 {
		t.Errorf("a good block: %d updates", updates)
	}

	// Each variable at its offset, the last too.
	if last.Lat != 51.5 || last.Lon != 12.25 || last.GSKnots != 100 || !last.OnGround ||
		last.SimRate != 1 || last.VSFpm != 500 || last.PressureOffsetFt != 250 {
		t.Errorf("sample %+v", last)
	}
}

// Once an exception names PRESSURE ALTITUDE as rejected, a block without
// it is read, the sample without a pressure altitude; the traffic's being
// rejected leaves the user's aircraft's alone.
func TestDataWithoutPressureAlt(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name    string
		call    string
		updates int
	}{
		{"rejected", "add PRESSURE ALTITUDE", 1},
		{"the traffic's rejected", "add PRESSURE ALTITUDE (traffic)", 0},
		{"another rejected", "add VERTICAL SPEED", 0},
	} {
		var (
			updates int
			last    position.Sample
		)

		l, out := testutil.Logger()
		d := &dispatcher{log: l, h: Handlers{
			Update: func(s position.Sample) { updates, last = updates+1, s },
			Live:   func(bool) {},
			Ended:  func() {},
			Failed: func(error) {},
		}}
		d.sends.names = map[uint32]string{50: tc.call}
		d.handle(exceptionFor(50, 1))

		data := goldenData(t)
		short := slices.Clone(data[:len(data)-8])
		binary.LittleEndian.PutUint32(short, uint32(len(short)))
		d.handle(short)

		if updates != tc.updates ||
			updates > 0 && (last.PressureOffsetFt != 0 || last.VSFpm != 500) {
			t.Errorf("%s: %d updates, last %+v, log %q", tc.name, updates, last, out.String())
		}

		if tc.updates == 0 && !strings.Contains(out.String(), "want 144 bytes (13 variables)") {
			t.Errorf("%s: log %q", tc.name, out.String())
		}
	}
}

// An exception's code is logged with its name, if known, else alone.
func TestExceptionCode(t *testing.T) {
	t.Parallel()

	for code, want := range map[uint32]string{
		1: "1 ERROR", 7: "7 NAME_UNRECOGNIZED", 31: "31 OUT_OF_BOUNDS",
		0: "0", 6: "6", 32: "32", 4294967295: "4294967295",
	} {
		if got := exceptionCode(code); got != want {
			t.Errorf("%d: %q, want %q", code, got, want)
		}
	}
}

// An exception says which call and argument it is about; a short one is
// logged with its code only.
func TestExceptionDetails(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	d := &dispatcher{log: l, h: Handlers{}}

	full := msgException(7)
	full[sendIDOffset], full[indexOffset] = 3, 2

	d.handle(full)
	d.handle(msgException(9)[:exceptionMinSize])
	d.handle(msgException(5)[:exceptionMinSize-1]) // too short: ignored

	got := out.String()
	if !strings.Contains(got, "exception 7 NAME_UNRECOGNIZED for send 3, argument 2") ||
		!strings.Contains(got, "exception 9 EVENT_ID_DUPLICATE (repeats") ||
		strings.Contains(got, "exception 5") {
		t.Errorf("log %q", got)
	}
}

func TestHandle(t *testing.T) {
	t.Parallel()

	var (
		live    []bool
		updates []position.Sample
	)

	d := &dispatcher{log: testutil.Log(t), h: Handlers{
		Update:    func(s position.Sample) { updates = append(updates, s) },
		Live:      func(l bool) { live = append(live, l) },
		Connected: func(bool) {},
		Ended:     func() { t.Error("Ended is not called by handle") },
		Failed:    func(error) { t.Error("Failed is not called by handle") },
	}}

	if d.handle([]byte{1, 2, 3}) {
		t.Error("a short buffer is not a quit")
	}

	// Live only once the Sim event came, or simGrace passed without one.
	if d.handle(msgOpen()) || !d.connected || len(live) != 0 {
		t.Errorf("open: connected=%v live=%v", d.connected, live)
	}

	d.tick(time.Now())

	if len(live) != 0 {
		t.Errorf("before simGrace: live=%v", live)
	}

	d.tick(time.Now().Add(simGrace))

	if len(live) != 1 || !live[0] {
		t.Errorf("after simGrace without a Sim event: live=%v", live)
	}

	if d.handle(msgException(7)) {
		t.Error("an exception is not a quit")
	}

	if d.handle(msgEvent(eventSim, 0)[:eventMinSize-1]) || len(live) != 1 {
		t.Errorf("a truncated event must be ignored: %v", live)
	}

	data := goldenData(t)
	if d.handle(data) || len(updates) != 1 ||
		updates[0].Lat != 51.5 || updates[0].Lon != 12.25 || updates[0].GSKnots != 100 {
		t.Errorf("data: %+v", updates)
	}

	if d.handle(data[:len(data)-1]) || len(updates) != 1 {
		t.Error("a truncated data block must be ignored")
	}

	if !d.handle(msgQuit()) {
		t.Error("quit not reported")
	}
}

func TestLoadFailure(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		err  error
		want error
	}{
		{fmt.Errorf("LoadLibraryEx: %w", syscall.Errno(errModNotFound)), errVCRuntime},
		{fmt.Errorf("LoadLibraryEx: %w", syscall.Errno(errBadExeFormat)), errNot64Bit},
		{fmt.Errorf("LoadLibraryEx: %w", syscall.Errno(errIntegrityPolicy)), errBlocked},
		{fmt.Errorf("LoadLibraryEx: %w", syscall.Errno(errDisabledByPolicy)), errBlocked},
		{fmt.Errorf("LoadLibraryEx: %w", syscall.Errno(errInvalidImageHash)), errBlocked},
		{fmt.Errorf("LoadLibraryEx: %w", syscall.Errno(5)), errCantLoad},
	} {
		got := loadFailure(tc.err)
		if !errors.Is(got, tc.want) {
			t.Errorf("loadFailure(%v) = %v, want %v", tc.err, got, tc.want)
		}
	}
}

// fakeDLLs are the DLLs of a test of loadFirst, by path: those that
// load, and those that don't, with their error; it records the steps.
type fakeDLLs struct {
	load map[string]error
	// gone are paths that can't be opened, nor found, e.g. on a drive gone.
	gone  []string
	steps []string
}

// dllSteps are f's steps of loadFirst, check failing with checkErr
// unless nil.
func (f *fakeDLLs) dllSteps(checkErr error) dllSteps[string] {
	return dllSteps[string]{
		hold: func(path string) (string, error) {
			if slices.Contains(f.gone, path) {
				return "", syscall.Errno(21) // ERROR_NOT_READY
			}

			err, ok := f.load[path]
			if !ok {
				return "", fs.ErrNotExist
			}

			if errors.Is(err, fs.ErrPermission) {
				return "", err
			}

			f.steps = append(f.steps, "hold "+path)

			return "held " + path, nil
		},
		check: func(_, held string) error {
			f.steps = append(f.steps, "check "+held)

			return checkErr
		},
		load: func(path string) error {
			f.steps = append(f.steps, "load "+path)

			return f.load[path]
		},
		release: func(held string) { f.steps = append(f.steps, "release "+held) },
		exists: func(path string) bool {
			_, ok := f.load[path]

			return ok
		},
	}
}

// The first DLL that exists is checked and loaded while held, and
// released after; it is final, also when its check, or its load, fails,
// or it can't be opened. Without any, the places looked in are told.
func TestLoadFirst(t *testing.T) {
	t.Parallel()

	loadErr := fmt.Errorf("LoadLibraryEx: %w", syscall.Errno(errBadExeFormat))
	candidates := []string{"missing", "first", "second"}
	loads := []string{"hold first", "check held first", "load first", "release held first"}

	for _, tc := range []struct {
		name     string
		first    error
		checkErr error
		user     error
		steps    []string
	}{
		{name: "loads", steps: loads},
		{
			name: "unsafe", checkErr: fs.ErrPermission, user: errUnsafeDLL,
			steps: []string{"hold first", "check held first", "release held first"},
		},
		{
			name: "elsewhere", checkErr: errWhereNot, user: errCantLoad,
			steps: []string{"hold first", "check held first", "release held first"},
		},
		{name: "broken", first: loadErr, user: errNot64Bit, steps: loads},
		{name: "not opened", first: fs.ErrPermission, user: errCantLoad},
	} {
		f := &fakeDLLs{load: map[string]error{"first": tc.first, "second": nil}}

		err := loadFirst(candidates, f.dllSteps(tc.checkErr))

		var setup *setupError
		if (tc.user == nil) != (err == nil) ||
			(tc.user != nil && (!errors.As(err, &setup) || !errors.Is(setup.user, tc.user))) ||
			!slices.Equal(f.steps, tc.steps) {
			t.Errorf("%s: %v, steps %q", tc.name, err, f.steps)
		}
	}

	f := &fakeDLLs{}

	err := loadFirst(candidates, f.dllSteps(nil))
	if !errors.Is(err, errNotFound) || len(f.steps) != 0 ||
		!strings.HasSuffix(err.Error(), "; looked in missing, first, second") {
		t.Errorf("none: %v, steps %q", err, f.steps)
	}

	// One that can't be opened, nor found, is as none.
	f = &fakeDLLs{load: map[string]error{"second": nil}, gone: []string{"first"}}

	err = loadFirst(candidates, f.dllSteps(nil))
	if err != nil || !slices.Equal(f.steps,
		[]string{"hold second", "check held second", "load second", "release held second"}) {
		t.Errorf("gone: %v, steps %q", err, f.steps)
	}

	err = loadFirst(nil, f.dllSteps(nil))
	if err == nil || !strings.HasSuffix(err.Error(), "; no candidate paths") {
		t.Errorf("no candidates: %v", err)
	}

	// Without a check, as not elevated, it is loaded held all the same.
	f = &fakeDLLs{load: map[string]error{"first": nil}}
	s := f.dllSteps(nil)
	s.check = nil

	err = loadFirst(candidates, s)
	if err != nil ||
		!slices.Equal(f.steps, []string{"hold first", "load first", "release held first"}) {
		t.Errorf("unchecked: %v, steps %q", err, f.steps)
	}
}

// The errors the user sees fit the tray's tooltip, where the feed's status
// shows them.
func TestUserErrorsFitTheTooltip(t *testing.T) {
	t.Parallel()

	for _, err := range []error{
		errNotFound, errVCRuntime, errNot64Bit, errBlocked, errCantLoad, errOldDLL, errUnsafeDLL,
		errAdmin,
	} {
		if n := len(err.Error()); n > feed.MaxErrLen {
			t.Errorf("%q: %d characters, room for %d", err, n, feed.MaxErrLen)
		}
	}
}

func TestHR(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		r    uintptr
		fail bool
	}{
		{0, false},          // S_OK
		{1, false},          // S_FALSE
		{0x80004005, true},  // E_FAIL
		{0xFFFFFFFF, true},  // -1
		{0x7FFFFFFF, false}, // largest success code
	} {
		err := hr(tc.r)
		if (err != nil) != tc.fail {
			t.Errorf("hr(%#x) = %v, want failure %v", tc.r, err, tc.fail)
		}
	}

	err := hr(0x80004005)
	if got := err.Error(); got != "HRESULT 0x80004005" || !errors.Is(err, errNoSim) {
		t.Errorf("E_FAIL: %q", got)
	}
}
