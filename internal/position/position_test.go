package position_test

import (
	"bytes"
	"math"
	"strconv"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

func TestNorm360(t *testing.T) {
	t.Parallel()

	// A slice, not a map: 0 and -0 are the same map key, so one of them
	// would be dropped.
	for _, tc := range []struct{ in, want float64 }{
		{0, 0},
		{math.Copysign(0, -1), 0},
		{360, 0},
		{370, 10},
		{-10, 350},
		{-730, 350},
		{359.5, 359.5},
		{-1e-15, 0},
	} {
		got := position.Norm360(tc.in)
		if got != tc.want || math.Signbit(got) || got >= 360 {
			t.Errorf("Norm360(%v) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

func TestNorm180(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ in, want float64 }{
		{0, 0},
		{10, 10},
		{190, -170},
		{-190, 170},
		{180, -180},
		{-359.5, 0.5},
	} {
		if got := position.Norm180(tc.in); math.Abs(got-tc.want) > 1e-9 {
			t.Errorf("Norm180(%v) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

func TestRound(t *testing.T) {
	t.Parallel()

	tests := []struct {
		in       float64
		decimals int
		want     float64
	}{
		{in: 1.25, decimals: 1, want: 1.3},
		{in: -0.04, decimals: 1, want: 0},
		{in: -0.06, decimals: 1, want: -0.1},
		{in: 12.5, decimals: 0, want: 13},
	}
	for _, tc := range tests {
		got := position.Round(tc.in, tc.decimals)
		if got != tc.want || (got == 0 && math.Signbit(got)) {
			t.Errorf("Round(%v, %d) = %v, want %v", tc.in, tc.decimals, got, tc.want)
		}
	}
}

// A value that rounds to zero isn't negative; midpoints round as told.
func TestUnits(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		v, perDegree float64
		round        func(float64) float64
		want         int64
		negative     bool
	}{
		{50.5, 60, math.Round, 3030, false},
		{-33.25, 600, math.Round, 19950, true},
		{-0.0001, 60, math.Round, 0, false},
		{math.Copysign(0, -1), 60, math.Round, 0, false},
		{-0.0001, 6000, math.Round, 1, true},
		{-0.25, 10, math.Round, 3, true},
		{-0.25, 10, math.RoundToEven, 2, true},
		{0.05, 10, math.RoundToEven, 0, false},
	} {
		got, negative := position.Units(tc.v, tc.perDegree, tc.round)
		if got != tc.want || negative != tc.negative {
			t.Errorf("Units(%v, %v) = %d, %v, want %d, %v",
				tc.v, tc.perDegree, got, negative, tc.want, tc.negative)
		}
	}
}

// An angle's degrees, minutes, seconds and hundredths: 59.995" carries on
// into the degree, and one that rounds to zero isn't negative.
func TestDMSOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		v    float64
		want position.DMS
	}{
		{50.86592, position.DMS{Deg: 50, Min: 51, Sec: 57, Hundredths: 31, Negative: false}},
		{-7.142750, position.DMS{Deg: 7, Min: 8, Sec: 33, Hundredths: 90, Negative: true}},
		{50 + 59.0/60 + 59.995/3600, position.DMS{Deg: 51, Min: 0, Sec: 0, Hundredths: 0, Negative: false}},
		{-0.000001, position.DMS{Deg: 0, Min: 0, Sec: 0, Hundredths: 0, Negative: false}},
		{-180, position.DMS{Deg: 180, Min: 0, Sec: 0, Hundredths: 0, Negative: true}},
	} {
		if got := position.DMSOf(tc.v); got != tc.want {
			t.Errorf("DMSOf(%v) = %+v, want %+v", tc.v, got, tc.want)
		}
	}
}

func TestRoundAngle(t *testing.T) {
	t.Parallel()

	tests := []struct {
		in       float64
		decimals int
		want     float64
	}{
		{in: 359.996, decimals: 2, want: 0},
		{in: 359.994, decimals: 2, want: 359.99},
		{in: 359.6, decimals: 0, want: 0},
		{in: -0.01, decimals: 1, want: 0},
		{in: -0.06, decimals: 1, want: 359.9},
		{in: 725, decimals: 1, want: 5},
	}
	for _, tc := range tests {
		got := position.RoundAngle(tc.in, tc.decimals)
		if got != tc.want || math.Signbit(got) {
			t.Errorf("RoundAngle(%v, %d) = %v, want %v", tc.in, tc.decimals, got, tc.want)
		}
	}
}

// A field is a comma and the value with as many decimals as fmt's %.*f
// prints.
func TestAppendField(t *testing.T) {
	t.Parallel()

	got := position.AppendField([]byte("$X"), position.Round(-0.04, 1), 1)
	got = position.AppendField(got, 359.99, 2)
	got = position.AppendField(got, 12.5, 0)

	if want := "$X,0.0,359.99,12"; string(got) != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestIsNullIsland(t *testing.T) {
	t.Parallel()

	tests := []struct {
		s    position.Sample
		want bool
	}{
		{s: position.Sample{}, want: true},
		{s: position.Sample{Lat: 0.00001, Lon: -0.00001}, want: true},
		{s: position.Sample{Lat: 51.4, Lon: 0}, want: false},
		{s: position.Sample{Lat: 0, Lon: 12.2}, want: false},
	}
	for _, tc := range tests {
		if got := tc.s.IsNullIsland(); got != tc.want {
			t.Errorf("%+v: got %v, want %v", tc.s, got, tc.want)
		}
	}
}

func TestIsFinite(t *testing.T) {
	t.Parallel()

	ok := position.Sample{Lat: 51, Lon: 12, AltM: 762, GSKnots: 100}
	if !ok.IsFinite() {
		t.Errorf("%+v is finite", ok)
	}

	for _, bad := range []position.Sample{
		{Lat: math.NaN(), Lon: 12},
		{Lat: 51, Lon: math.Inf(1)},
		{Lat: 51, Lon: 12, AltM: math.Inf(-1)},
		{Lat: 51, Lon: 12, Roll: math.NaN()},
	} {
		if bad.IsFinite() {
			t.Errorf("%+v is not finite", bad)
		}
	}
}

func TestValidLatLon(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		lat, lon float64
		want     bool
	}{
		{51.4239, 12.2364, true},
		{0, 0, true},
		{90, 180, true},
		{-90, -180, true},
		{90.0001, 0, false},
		{0, -180.0001, false},
		{math.NaN(), 0, false},
		{0, math.NaN(), false},
		{math.Inf(1), 0, false},
		{0, math.Inf(-1), false},
	} {
		if got := position.ValidLatLon(tc.lat, tc.lon); got != tc.want {
			t.Errorf("%v, %v: %v, want %v", tc.lat, tc.lon, got, tc.want)
		}
	}
}

func TestDistanceM(t *testing.T) {
	t.Parallel()

	// A minute of latitude is about a nautical mile; one of longitude at
	// 60° half that; across the antimeridian the short way.
	for _, tc := range []struct {
		name                   string
		lat1, lon1, lat2, lon2 float64
		want                   float64
	}{
		{"same", 51, 12, 51, 12, 0},
		{"north", 51, 12, 51 + 1.0/60, 12, 1853.2},
		{"east at 60°", 60, 10, 60, 10 + 1.0/60, 926.6},
		{"antimeridian", 0, 179.99, 0, -179.99, 2223.9},
		{"antipodes", 0, 0, 0, 180, math.Pi * 6371008.8},
	} {
		got := position.DistanceM(tc.lat1, tc.lon1, tc.lat2, tc.lon2)
		if math.Abs(got-tc.want) > 0.1 {
			t.Errorf("%s: %.1f m, want %.1f", tc.name, got, tc.want)
		}

		// The latitudes' distance is never longer: the search for the
		// nearest skips by it.
		if lat := position.LatDistanceM(tc.lat1, tc.lat2); lat > got+1e-6 {
			t.Errorf("%s: latitudes %.1f m apart, positions %.1f", tc.name, lat, got)
		}
	}

	if got := position.LatDistanceM(51+1.0/60, 51); math.Abs(got-1853.2) > 0.1 {
		t.Errorf("a minute of latitude: %.1f m", got)
	}
}

func TestAhead(t *testing.T) {
	t.Parallel()

	const second = time.Second

	// 100 kt for a second is 51.4 m: north is latitude, east longitude
	// shrunk by the cosine of 60°.
	ahead := func(s position.Sample, d time.Duration) position.Sample { return s.Ahead(d) }

	north := ahead(position.Sample{Lat: 60, Lon: 10, GSKnots: 100, TrackTrue: 0}, second)
	if dLat := (north.Lat - 60) * 111195; math.Abs(dLat-51.44) > 0.05 || north.Lon != 10 {
		t.Errorf("north: %+v, %.2f m", north, dLat)
	}

	east := ahead(position.Sample{Lat: 60, Lon: 10, GSKnots: 100, TrackTrue: 90}, second)
	if dLon := (east.Lon - 10) * 111195 * 0.5; math.Abs(dLon-51.44) > 0.05 ||
		math.Abs(east.Lat-60) > 1e-9 {
		t.Errorf("east: %+v, %.2f m", east, dLon)
	}

	across := ahead(position.Sample{Lat: 0.5, Lon: 179.99999, GSKnots: 500, TrackTrue: 90}, second)
	if across.Lon > -179.99 || across.Lon < -180 {
		t.Errorf("across the antimeridian: %+v", across)
	}

	west := ahead(position.Sample{Lat: 0.5, Lon: -179.99999, GSKnots: 500, TrackTrue: 270}, second)
	if west.Lon < 179.99 || west.Lon > 180 {
		t.Errorf("across the antimeridian westbound: %+v", west)
	}

	// Close to a pole, a second east is several times around.
	polar := ahead(position.Sample{Lat: 89.9999, Lon: 179, GSKnots: 1000, TrackTrue: 90}, second)
	if polar.Lon < -180 || polar.Lon > 180 || polar.Lon == 179 {
		t.Errorf("close to a pole: %+v", polar)
	}

	for name, s := range map[string]position.Sample{
		"standing":       {Lat: 51, Lon: 12, TrackTrue: 90},
		"at a pole":      {Lat: 90, Lon: 12, GSKnots: 100},
		"next to a pole": {Lat: 89.99999, Lon: 12, GSKnots: 500},
		// 257 m north of 111 m short of the pole.
		"past a pole": {Lat: 89.999, Lon: 12, GSKnots: 500},
	} {
		if got := s.Ahead(second); got != s {
			t.Errorf("%s: moved to %+v", name, got)
		}
	}

	s := position.Sample{Lat: 51, Lon: 12, GSKnots: 100}
	if got := s.Ahead(-second); got != s {
		t.Errorf("back in time: moved to %+v", got)
	}
}

// A target moves as a Sample does, keeping its other fields, also
// Extrapolated, which the sender sets.
func TestTrafficAhead(t *testing.T) {
	t.Parallel()

	target := position.Traffic{
		Callsign: "D-EABC", Lat: 60, Lon: 10, AltM: 900, VSFpm: 500, TrackTrue: 90,
		GSKnots: 100, ICAO: 7, Airborne: true,
	}

	got := target.Ahead(time.Second)
	if dLon := (got.Lon - 10) * 111195 * 0.5; math.Abs(dLon-51.44) > 0.05 ||
		math.Abs(got.Lat-60) > 1e-9 {
		t.Errorf("east: %+v, %.2f m", got, dLon)
	}

	got.Lat, got.Lon = target.Lat, target.Lon
	if got != target {
		t.Errorf("changed %+v, want %+v", got, target)
	}

	if got := target.Ahead(0); got != target {
		t.Errorf("no time: moved to %+v", got)
	}
}

// The pressure altitudes compare like with like: a target's own, or its
// altitude MSL with the own aircraft's difference, where the own aircraft
// has one; the altitudes MSL where it hasn't.
func TestPressureAltitudeFt(t *testing.T) {
	t.Parallel()

	const ft = position.FeetToMeters

	pressure := position.Sample{AltM: 3000 * ft, PressureOffsetFt: 400}
	msl := position.Sample{AltM: 3000 * ft}
	told := position.Traffic{AltM: 5000 * ft, PressureOffsetFt: 450}
	untold := position.Traffic{AltM: 5000 * ft}

	for _, tc := range []struct {
		name            string
		own             position.Sample
		target          position.Traffic
		ownFt, targetFt float64
	}{
		{"both told", pressure, told, 3400, 5450},
		{"target not told", pressure, untold, 3400, 5400},
		{"own not told", msl, told, 3000, 5000},
		{"neither told", msl, untold, 3000, 5000},
	} {
		own, target := tc.own.PressureAltitudeFt(), tc.target.PressureAltitudeFt(&tc.own)
		if math.Abs(own-tc.ownFt) > 1e-6 || math.Abs(target-tc.targetFt) > 1e-6 {
			t.Errorf("%s: own %v ft, target %v ft; want %v and %v", tc.name, own, target,
				tc.ownFt, tc.targetFt)
		}
	}
}

// The nearest airport within a nautical mile whose code takes is
// SkyDemon's aerodrome there, also with one nearer whose code doesn't on
// its airfield, but not with one more than HelipadM from it, as a
// hospital's pad; only those within 0.1° of latitude are measured, which
// never leaves out one within the mile, also across the antimeridian.
func TestNearestAirport(t *testing.T) {
	t.Parallel()

	airports := []position.Airport{
		{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364},
		{Ident: "EDAC", Lat: 50.9817, Lon: 12.5061},
		// 0.5 NM from EDDP's spot below, further than EDDP.
		{Ident: "NEAR", Lat: 51.4239 + 0.5/60, Lon: 12.2364},
		// Across the antimeridian, on Fiji's Taveuni.
		{Ident: "NFNM", Lat: -16.6906, Lon: 179.8770},
		{Ident: "EAST", Lat: -16.6906, Lon: -179.9990},
		// A heliport 0.2 NM north of EDAC, on its airfield.
		{Ident: "DE-0123", Lat: 50.9817 + 0.2/60, Lon: 12.5061},
		// A hospital's pad 0.6 NM south of EDDP, 1.1 km from it.
		{Ident: "DE-0456", Lat: 51.4239 - 0.6/60, Lon: 12.2364},
	}

	for _, tc := range []struct {
		lat, lon float64
		want     string
	}{
		{51.4240, 12.2370, "EDDP"},
		{51.4239 + 0.4/60, 12.2364, "NEAR"},
		// 0.9 NM north of EDAC: within the mile.
		{50.9817 + 0.9/60, 12.5061, "EDAC"},
		// 0.1 NM from the heliport, 0.3 NM from EDAC.
		{50.9817 + 0.3/60, 12.5061, "EDAC"},
		// At the hospital's pad, 0.6 NM from EDDP: none.
		{51.4239 - 0.6/60, 12.2364, ""},
		// Nearer EDDP than the pad: EDDP.
		{51.4239 - 0.25/60, 12.2364, "EDDP"},
		// 1.1 NM north: none.
		{50.9817 + 1.1/60, 12.5061, ""},
		// 0.2° away in latitude, the same longitude: left out at once.
		{51.6239, 12.2364, ""},
		{-16.6906, 179.9995, "EAST"},
		{-16.6906, -179.9995, "EAST"},
		{-16.6906, 179.8771, "NFNM"},
		{0, 0, ""},
	} {
		a, ok := position.NearestAirport(airports, tc.lat, tc.lon, position.IsIdent)
		if ok != (tc.want != "") || ok && a.Ident != tc.want {
			t.Errorf("%v, %v: %+v, %v, want %q", tc.lat, tc.lon, a, ok, tc.want)
		}
	}

	// The kept airports file keeps the pad, so a route from it after a
	// restart doesn't start at EDDP either.
	var kept bytes.Buffer

	err := position.WriteAirports(&kept, airports)
	if err != nil {
		t.Fatal(err)
	}

	read, err := position.ReadAirports(&kept)
	if err != nil {
		t.Fatal(err)
	}

	if a, ok := position.NearestAirport(read, 51.4239-0.6/60, 12.2364, position.IsIdent); ok {
		t.Errorf("hospital's pad of the kept airports: %+v", a)
	}

	anyCode := func(string) bool { return true }

	a, _ := position.NearestAirport(airports, 50.9817+0.3/60, 12.5061, anyCode)
	if a.Ident != "DE-0123" {
		t.Errorf("any code: %+v", a)
	}

	if _, ok := position.NearestAirport(nil, 51.4239, 12.2364, anyCode); ok {
		t.Error("an airport out of none")
	}
}

// SimDuration is the sim's time of a real one at the sample's rate, the
// real one where the sample has none the sim runs at.
func TestSimDuration(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		rate float64
		want time.Duration
	}{
		{0, 4 * time.Second},
		{1, 4 * time.Second},
		{0.25, time.Second},
		{2, 8 * time.Second},
		{128, 512 * time.Second},
		{129, 4 * time.Second},
		{-1, 4 * time.Second},
		{math.NaN(), 4 * time.Second},
	} {
		s := position.Sample{SimRate: tc.rate}
		if got := s.SimDuration(4 * time.Second); got != tc.want {
			t.Errorf("rate %v: %v, want %v", tc.rate, got, tc.want)
		}
	}
}

// Only a list of WholeWorld airports with plain codes is the whole
// world's: heliports' dashed codes, of which part of it may have many,
// don't count.
func TestIsWholeWorld(t *testing.T) {
	t.Parallel()

	airports := make([]position.Airport, position.WholeWorld-1, position.WholeWorld+1)
	for i := range airports {
		airports[i].Ident = "ED" + strconv.Itoa(i)
	}

	if position.IsWholeWorld(airports) {
		t.Error("one short, yet whole")
	}

	if position.IsWholeWorld(append(airports, position.Airport{Ident: "DE-0123"})) {
		t.Error("a heliport made it whole")
	}

	if !position.IsWholeWorld(append(airports, position.Airport{Ident: "EDDP"})) {
		t.Error("whole, yet not")
	}
}

func TestDistanceText(t *testing.T) {
	t.Parallel()

	for m, want := range map[float64]string{
		0: "0 m", 12.4: "12 m", 640: "640 m", 999.4: "999 m", 999.6: "1 km",
		1234: "1.2 km", 5000: "5 km", 12345: "12.3 km",
	} {
		if got := position.DistanceText(m); got != want {
			t.Errorf("%v: %q, want %q", m, got, want)
		}
	}
}

// A line along a parallel, one across 180° east, one due south, and one of
// no length.
func TestRhumbLine(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		lat1, lon1, lat2, lon2 float64
		nm, track              float64
	}{
		{0, 1, 0, 0, 60.04, 270},
		{60, 179.5, 60, -179.5, 30.02, 90},
		{50, 8, 49, 8, 60.04, 180},
		{50, 8, 50, 8, 0, 0},
	} {
		m, track := position.RhumbLine(tc.lat1, tc.lon1, tc.lat2, tc.lon2)
		if nm := m / position.MetersPerNM; math.Abs(nm-tc.nm) > 0.005 ||
			position.RoundAngle(track, 2) != tc.track {
			t.Errorf("%+v: %.3f NM, %.3f°", tc, nm, track)
		}
	}
}
