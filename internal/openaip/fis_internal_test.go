package openaip

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testdata's airspaces of DE are FIS sectors, made up, and other items
// that aren't: kept are those of a COM frequency, both limits and a
// polygon on the globe.
func TestDecodeSectors(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(filepath.Join("testdata", "airspaces-DE-1.json"))
	if err != nil {
		t.Fatal(err)
	}

	p, err := decodePage(b, 1)
	if err != nil {
		t.Fatal(err)
	}

	names := make([]string, 0, len(p.items))
	for _, it := range p.items {
		names = append(names, it.Name)
	}

	if strings.Join(names, ",") != "FIS SECTOR TESTLAND,FIS SECTOR TESTDORF,"+
		"UPPER FIS TESTLAND,FIS SECTOR NORDFELD,FIS SECTOR HIGH" || p.raw != 9 || p.total != 9 {
		t.Fatalf("kept %q of %d, of %d counted", names, p.raw, p.total)
	}

	size := 0

	for _, it := range p.items {
		size += it.size()
	}

	if p.size != size {
		t.Errorf("size %d, want %d", p.size, size)
	}

	// The primary frequency, its name, the limits, and the ring without
	// the corner that closes it, latitude first.
	land := p.items[0]
	if s := land.Sector; land.Lat != 49.5 || land.Lon != 8 || land.Type != fisSectorType ||
		s.MHz != 123.455 || s.Station != "TESTLAND INFORMATION" ||
		s.Lower != (Limit{Ft: 0, Datum: DatumGND}) || s.Upper != (Limit{Ft: 10000, Datum: DatumSTD}) ||
		fmt.Sprint(s.Rings) != "[[[49.5 8] [49.5 9] [50.5 9] [50.5 8]]]" {
		t.Errorf("TESTLAND %+v, %+v", land, land.Sector)
	}

	// Its primary frequency no channel: the first that is.
	if s := p.items[1].Sector; s.MHz != 119.355 || s.Station != "TESTDORF INFORMATION" ||
		s.Lower.Datum != DatumGND {
		t.Errorf("TESTDORF %+v", s)
	}

	// A MultiPolygon's rings, a frequency as a number, without its unit.
	if s := p.items[3].Sector; len(s.Rings) != 2 || s.MHz != 124.73 ||
		s.Lower != (Limit{Ft: 2500, Datum: DatumMSL}) {
		t.Errorf("NORDFELD %+v", s)
	}

	// Kept in a cache file and read back as they were.
	cache := NewCache(t.TempDir())

	err = cache.Put(Airspaces, testCountry, p.items)
	if err != nil {
		t.Fatal(err)
	}

	items, _, _ := load(cache.path(Airspaces, testCountry))
	if len(items) != len(p.items) ||
		fmt.Sprint(*items[3].Sector) != fmt.Sprint(*p.items[3].Sector) {
		t.Errorf("read back %+v", items)
	}
}

// Of a sector's frequencies the first primary one, also after another a
// COM radio tunes; one without a limit, or a polygon of more rings than
// kept, goes, and of a MultiPolygon the polygons after maxRings rings;
// its corners count in a cache file's size.
func TestSectorFields(t *testing.T) {
	t.Parallel()

	ring := `[[8,50],[9,50],[9,51],[8,50]]`
	sector := func(freqs, limits, rings string) string {
		return `{"name":"S","type":33,"frequencies":[` + freqs + `],` + limits +
			`"geometry":{"type":"Polygon","coordinates":[` + rings + `]}}`
	}
	both := `"lowerLimit":{"value":0,"unit":1,"referenceDatum":0},` +
		`"upperLimit":{"value":100,"unit":6,"referenceDatum":2},`
	two := `{"value":"121.005","unit":2,"name":"OTHER"},` +
		`{"value":"126.950","unit":2,"name":"MAIN","primary":true}`

	rings := make([]string, maxRings+1)
	for i := range rings {
		rings[i] = ring
	}

	parts := make([]string, maxRings+1)
	for i := range parts {
		parts[i] = "[" + ring + "]"
	}

	multi := `{"name":"M","type":33,"frequencies":[` + two + `],` + both +
		`"geometry":{"type":"MultiPolygon","coordinates":[` + strings.Join(parts, ",") + `]}}`

	p, err := decodePage([]byte(`{"items":[`+strings.Join([]string{
		sector(two, both, ring),
		sector(two, `"upperLimit":{"value":100,"unit":6,"referenceDatum":2},`, ring),
		sector(two, `"lowerLimit":{"value":0,"unit":1,"referenceDatum":0},`, ring),
		sector(two, both, strings.Join(rings, ",")),
		multi,
		// Its outer ring a line: its hole alone isn't kept.
		sector(two, both, `[[8,50],[9,50]],`+ring),
	}, ",")+`]}`), 1)
	// Those without a lower or an upper limit left out, one polygon of
	// more rings than kept, as none of its holes goes alone, and one of
	// no outer ring.
	if err != nil || len(p.items) != 2 {
		t.Fatalf("%d items, %v", len(p.items), err)
	}

	if s := p.items[0].Sector; s.MHz != 126.95 || s.Station != "MAIN" {
		t.Errorf("primary %+v", s)
	}

	if n := len(p.items[1].Sector.Rings); n != maxRings {
		t.Errorf("%d rings", n)
	}

	it := p.items[0]

	want := itemOverhead + len(it.ID) + len(it.Name) + len("MAIN") + 3*cornerSize
	if it.size() != want {
		t.Errorf("size %d, want %d", it.size(), want)
	}
}

// A COM radio's channels: 25 kHz ones and the names of 8.33 kHz ones,
// from 118.000 to 136.975 MHz.
func TestComMHz(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		in   float64
		want float64
		ok   bool
	}{
		{126.95, 126.95, true},
		{124.005, 124.005, true},
		{118, 118, true},
		{136.975, 136.975, true},
		{136.98, 0, false},
		{122.8000000001, 122.8, true},
		{118.02, 0, false},
		{118.045, 0, false},
		{124.095, 0, false},
		{124.0055, 0, false},
		{124.001, 0, false},
		{117.975, 0, false},
		{137, 0, false},
		{108.5, 0, false},
		{math.NaN(), 0, false},
		{math.Inf(1), 0, false},
	} {
		if got, ok := comMHz(tc.in); got != tc.want || ok != tc.ok {
			t.Errorf("comMHz(%v) = %v, %v, want %v, %v", tc.in, got, ok, tc.want, tc.ok)
		}
	}

	// In kHz, by its unit, as text or a number; another unit isn't one.
	for _, tc := range []struct {
		value string
		unit  int
		want  float64
	}{
		{`"126.950"`, 2, 126.95},
		{`" 126.95 "`, 2, 126.95},
		{`126.95`, 2, 126.95},
		{`"126950"`, 1, 126.95},
		{`126950`, 1, 126.95},
		{`"126.950"`, 3, 0},
		{`"MHz"`, 2, 0},
		{`null`, 2, 0},
		{`[1]`, 2, 0},
	} {
		unit := tc.unit
		f := apiFrequency{Value: []byte(tc.value), Unit: &unit}

		if got, _ := f.mhz(); got != tc.want {
			t.Errorf("%s of unit %d: %v, want %v", tc.value, tc.unit, got, tc.want)
		}
	}
}

// Limits in metres, feet or flight levels, above GND, MSL or STD: a
// flight level above STD only, and others not above it.
func TestLimit(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		in   apiLimit
		want string
		ok   bool
	}{
		{apiLimit{Value: 0, Unit: 1, ReferenceDatum: 0}, "GND", true},
		{apiLimit{Value: 0, Unit: 0, ReferenceDatum: 0}, "GND", true},
		{apiLimit{Value: 1000, Unit: 1, ReferenceDatum: 0}, "1000 ft AGL", true},
		{apiLimit{Value: 300, Unit: 0, ReferenceDatum: 0}, "984 ft AGL", true},
		{apiLimit{Value: 3500, Unit: 1, ReferenceDatum: 1}, "3500 ft MSL", true},
		{apiLimit{Value: 130, Unit: 6, ReferenceDatum: 2}, "FL 130", true},
		{apiLimit{Value: 130, Unit: 6, ReferenceDatum: 1}, "", false},
		{apiLimit{Value: 5000, Unit: 1, ReferenceDatum: 2}, "", false},
		{apiLimit{Value: 0, Unit: 2, ReferenceDatum: 0}, "", false},
		{apiLimit{Value: 0, Unit: 1, ReferenceDatum: 3}, "", false},
		{apiLimit{Value: math.NaN(), Unit: 1, ReferenceDatum: 0}, "", false},
	} {
		got, ok := tc.in.limit()
		if ok != tc.ok || ok && got.String() != tc.want {
			t.Errorf("%+v: %v %v, want %q %v", tc.in, got, ok, tc.want, tc.ok)
		}
	}
}

// A sector of more corners than kept is thinned out, each ring alike,
// one left too small going; within the bound, rings stay as they are.
func TestThin(t *testing.T) {
	t.Parallel()

	ring := func(n int) position.Ring {
		r := make(position.Ring, n)
		for i := range r {
			a := 2 * math.Pi * float64(i) / float64(n)
			r[i] = [2]float64{50 + math.Sin(a), 8 + math.Cos(a)}
		}

		return r
	}

	small := [][]position.Ring{{ring(10)}, {ring(4)}}
	if got := thin(small, 14); len(got) != 2 || len(got[0][0]) != 10 || len(got[1][0]) != 4 {
		t.Errorf("within: %v", got)
	}

	// A part left too small goes whole, its holes with it; a hole that
	// would be is kept as it is, with its outer ring.
	hole := position.Ring{{50.1, 8.1}, {50.1, 8.2}, {50.2, 8.2}, {50.2, 8.1}}
	got := thin([][]position.Ring{{ring(9000), hole}, {ring(4), hole}}, maxSectorCorners)

	if len(got) != 1 || len(got[0]) != 2 || len(got[0][0]) != 3000 ||
		got[0][0][1] != ring(9000)[3] || len(got[0][1]) != 4 {
		t.Fatalf("thinned: %d parts", len(got))
	}

	// Still the same area, about, the hole too.
	if !position.InPolygon(50, 8, got[0]) || position.InPolygon(51.1, 8, got[0]) ||
		position.InPolygon(50.15, 8.15, got[0]) {
		t.Error("thinned ring moved")
	}

	// A page's sector of more is thinned out as it is read.
	coords := make([]string, 0, 5001)
	for _, c := range ring(5000) {
		coords = append(coords, fmt.Sprintf("[%v,%v]", c[1], c[0]))
	}

	p, err := decodePage([]byte(`{"items":[{"name":"BIG","type":33,`+
		`"frequencies":[{"value":"126.950","unit":2}],`+
		`"lowerLimit":{"value":0,"unit":1,"referenceDatum":0},`+
		`"upperLimit":{"value":100,"unit":6,"referenceDatum":2},`+
		`"geometry":{"type":"Polygon","coordinates":[[`+strings.Join(coords, ",")+`]]}}]}`), 1)
	if err != nil || len(p.items) != 1 || len(p.items[0].Sector.Rings[0]) != 2500 {
		t.Errorf("read %+v, %v", p.items, err)
	}
}

// testSector is a FIS sector named name, of mhz, from lower, of a box of
// size degrees from 50° N 8° E.
func testSector(name string, mhz float64, lower Limit, size float64) Item {
	return Item{Name: name, Type: fisSectorType, Sector: &Sector{
		MHz:     mhz,
		Station: name + " INFORMATION",
		Lower:   lower,
		Upper:   Limit{Ft: 10000, Datum: DatumSTD},
		Rings:   []position.Ring{{{50, 8}, {50, 8 + size}, {50 + size, 8 + size}, {50 + size, 8}}},
	}}
}

// Of the sectors over a place, the one of the lowest lower limit, then
// the smallest, then the first by name; none from higher up than an
// airport's.
func TestCovering(t *testing.T) {
	t.Parallel()

	gnd := Limit{Ft: 0, Datum: DatumGND}
	big := testSector("BIG", 123.455, gnd, 1)
	small := testSector("SMALL", 119.355, gnd, 0.2)
	msl := testSector("SEA", 124.73, Limit{Ft: 2000, Datum: DatumMSL}, 0.1)
	agl := testSector("AGL", 124.73, Limit{Ft: 1000, Datum: DatumGND}, 0.1)
	high := testSector("HIGH", 126.1, Limit{Ft: 3500, Datum: DatumMSL}, 0.1)
	upper := testSector("UPPER", 132.605, Limit{Ft: 10000, Datum: DatumSTD}, 0.1)
	twin := testSector("ALSO SMALL", 121.005, gnd, 0.2)
	other := Item{Name: "AIRPORT", Lat: 50.05, Lon: 8.05}
	aglHigh := testSector("AGL HIGH", 124.73, Limit{Ft: 1001, Datum: DatumGND}, 0.1)
	msl3000 := testSector("SEA 3000", 124.73, Limit{Ft: 3000, Datum: DatumMSL}, 0.1)
	msl3001 := testSector("SEA 3001", 124.73, Limit{Ft: 3001, Datum: DatumMSL}, 0.1)

	for _, tc := range []struct {
		items []Item
		want  string
	}{
		{[]Item{big}, "BIG"},
		{[]Item{big, small}, "SMALL"},
		{[]Item{small, big}, "SMALL"},
		{[]Item{msl, big}, "BIG"},
		{[]Item{msl, agl}, "AGL"},
		{[]Item{msl}, "SEA"},
		{[]Item{high, upper}, ""},
		{[]Item{small, twin}, "ALSO SMALL"},
		{[]Item{other}, ""},
		{[]Item{aglHigh}, ""},
		{[]Item{msl3000}, "SEA 3000"},
		{[]Item{msl3001}, ""},
		{nil, ""},
	} {
		got, ok := covering(tc.items, 50.05, 8.05)
		if got.Sector != tc.want || ok != (tc.want != "") {
			t.Errorf("%v: %+v %v, want %q", tc.items, got, ok, tc.want)
		}
	}

	// Its frequency, station and limits; outside, none.
	got, _ := covering([]Item{small}, 50.05, 8.05)
	if got != (FIS{
		MHz: 119.355, Station: "SMALL INFORMATION", Sector: "SMALL", Lower: "GND",
		Upper: "FL 100",
	}) {
		t.Errorf("FIS %+v", got)
	}

	if _, ok := covering([]Item{small}, 50.5, 8.05); ok {
		t.Error("covered outside")
	}
}

// Of the sectors over an aircraft, those at its altitude count, with how
// far the nearest edge of any is, also of one it isn't in, and the
// nearest limit of one over or below it.
func TestAloft(t *testing.T) {
	t.Parallel()

	gnd := Limit{Ft: 0, Datum: DatumGND}
	low := testSector("LOW", 123.455, gnd, 1)
	upper := testSector("UPPER", 132.605, Limit{Ft: 10000, Datum: DatumSTD}, 1)
	upper.Sector.Upper.Ft = 24500
	small := testSector("SMALL", 119.355, Limit{Ft: 5000, Datum: DatumMSL}, 0.2)
	items := []Item{low, upper, small, {Name: "AIRPORT", Lat: 50.5, Lon: 8.5}}

	for _, tc := range []struct {
		lat, lon, alt float64
		want          string
		edge, limit   float64
	}{
		{50.5, 8.5, 3000, "LOW", 19.1, 3000},
		{50.5, 8.5, 12000, "UPPER", 19.1, 2000},
		// Just below UPPER, whose lower limit is the nearest.
		{50.5, 8.5, 9100, "LOW", 19.1, 900},
		{50.5, 8.5, 25000, "", 0, 0},
		{51.5, 8.5, 3000, "", 0, 0},
		// SMALL's edge is the nearest, also below it, but not its limit.
		{50.25, 8.1, 6000, "LOW", 3, 4000},
		{50.25, 8.1, 4500, "LOW", 3, 4500},
	} {
		got, ok := aloft(items, tc.lat, tc.lon, tc.alt)
		if got.Sector != tc.want || ok != (tc.want != "") || math.Abs(got.EdgeNM-tc.edge) > 0.1 ||
			got.LimitFt != tc.limit {
			t.Errorf("%v: %+v %v", tc, got, ok)
		}
	}
}

// The FIS of an aircraft in flight is logged once as long as it is the
// same, wherever the aircraft is, and never with its position.
func TestNamerFISAloft(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	n := testNamer(lister, NewCache(t.TempDir()), l)

	for _, lat := range []float64{50.1, 50.12} {
		fis, err := n.FISAloft(t.Context(), t.Context(), lat, 8.6, 3000)
		if err != nil || fis.Sector != "FIS SECTOR TESTDORF" || fis.EdgeNM <= 0 {
			t.Errorf("at %v: %+v, %v", lat, fis, err)
		}
	}

	want := `route: FIS of the aircraft in flight from openAIP (www.openaip.net): TESTDORF ` +
		`INFORMATION 119.355, of its FIS sector "FIS SECTOR TESTDORF", GND to FL 65`
	if strings.Count(out.String(), want) != 1 || strings.Contains(out.String(), "50.1") {
		t.Errorf("log without %q once, or with where:\n%s", want, out)
	}

	_, err := n.FISAloft(t.Context(), t.Context(), 50.1, 8.6, 60000)
	if !errors.Is(err, errNoneAloft) {
		t.Errorf("above them all: %v", err)
	}
}

// The FIS of a place is of its countries' sectors, by its ICAO code or
// the sim's airports, asked for once, kept, and logged with openAIP's
// attribution as it changes.
func TestNamerFIS(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	dir := t.TempDir()
	n := testNamer(lister, NewCache(dir), l)

	fis, err := n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
	if err != nil || fis.Sector != "FIS SECTOR TESTDORF" || fis.MHz != 119.355 {
		t.Fatalf("FIS at EDZA %+v, %v", fis, err)
	}

	if lister.calls != 1 || lister.asked[0] != (need{ep: Airspaces, country: testCountry}) {
		t.Errorf("asked %v", lister.asked)
	}

	// Kept: openAIP isn't asked again, also by another namer of the
	// cache's folder, nor logged again.
	fis, err = n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
	if err != nil || fis.Sector != "FIS SECTOR TESTDORF" || lister.calls != 1 {
		t.Errorf("again %+v, %v, %d requests", fis, err, lister.calls)
	}

	again := testNamer(lister, NewCache(dir), l)

	// In the second part of a MultiPolygon, beyond TESTLAND, which
	// reaches lower; FR's, of LFZA, none.
	fis, err = again.FIS(t.Context(), t.Context(), 50.3, 9.05, "")
	if err != nil || fis.Sector != "FIS SECTOR NORDFELD" || fis.Lower != "2500 ft MSL" ||
		lister.calls != 2 || lister.asked[1] != (need{ep: Airspaces, country: "FR"}) {
		t.Errorf("NORDFELD %+v, %v, %d requests", fis, err, lister.calls)
	}

	want := `route: FIS of 50.1000, 8.6000 from openAIP (www.openaip.net): TESTDORF ` +
		`INFORMATION 119.355, of its FIS sector "FIS SECTOR TESTDORF", GND to FL 65`
	if strings.Count(out.String(), want) != 1 {
		t.Errorf("log without %q once:\n%s", want, out)
	}

	// None over FR's airport, whose sectors are none.
	_, err = n.FIS(t.Context(), t.Context(), 50.1, 9.2, "LFZA")
	if !errors.Is(err, errNoSector) || !strings.Contains(err.Error(), "of those of FR") {
		t.Errorf("at LFZA: %v", err)
	}

	if !strings.Contains(out.String(), "route: FIS of LFZA (50.1000, 9.2000) from openAIP: none, "+
		"no FIS sector of openAIP's covers it") {
		t.Errorf("log:\n%s", out)
	}

	// Without the sim's airports, by the ICAO code alone; without it
	// either, none.
	alone := testNamer(lister, NewCache(dir), l)
	alone.airports = nil

	fis, err = alone.FIS(t.Context(), t.Context(), 50.1, 8.6, "EDZA")
	if err != nil || fis.Sector != "FIS SECTOR TESTDORF" {
		t.Errorf("by its code %+v, %v", fis, err)
	}

	_, err = alone.FIS(t.Context(), t.Context(), 50.1, 8.6, "ZZ01")
	if !errors.Is(err, errNoAirports) {
		t.Errorf("without airports: %v", err)
	}

	// Over the open sea: none.
	_, err = n.FIS(t.Context(), t.Context(), -40, 0.5, "")
	if !errors.Is(err, errNoCountry) {
		t.Errorf("at sea: %v", err)
	}
}

// errTestTimeout is a request's error.
var errTestTimeout = errors.New("timeout")

// A request that fails holds the country back for fisRetry; one running
// is waited for, not sent again, also once the first asking gave up.
func TestNamerFISFetch(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{
		mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0,
		failFor: map[string]error{testCountry: errTestTimeout},
	}
	n := testNamer(lister, NewCache(t.TempDir()), l)

	_, err := n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
	if !errors.Is(err, errFailed) ||
		err.Error() != "openAIP's FIS sectors of DE couldn't be fetched; asking again in 5m0s" {
		t.Errorf("failed: %v", err)
	}

	if !strings.Contains(out.String(), "route: FIS from openAIP: timeout; using those kept of "+
		"it, asking again in 5m0s") {
		t.Errorf("log:\n%s", out)
	}

	lister.mu.Lock()
	lister.failFor = nil
	lister.mu.Unlock()

	_, err = n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
	if !errors.Is(err, errHeldBack) ||
		err.Error() != "openAIP's FIS sectors of DE aren't asked for now, see the log" ||
		lister.calls != 1 {
		t.Errorf("held back: %v, %d requests", err, lister.calls)
	}

	// After fisRetry, asked again; held until released, the first gives
	// up, the second waits for the same request.
	clock := time.Now().Add(fisRetry + time.Second)
	n.now = func() time.Time { return clock }

	release := make(chan struct{})
	lister.onList = func() { <-release }

	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()

	_, err = n.FIS(t.Context(), ctx, 50.1, 8.6, "")
	if !errors.Is(err, errNotYet) {
		t.Errorf("given up: %v", err)
	}

	got := make(chan error, 1)

	go func() {
		_, err := n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
		got <- err
	}()

	close(release)

	err = <-got
	if err != nil {
		t.Errorf("waited: %v", err)
	}

	lister.mu.Lock()
	defer lister.mu.Unlock()

	if lister.calls != 2 {
		t.Errorf("%d requests", lister.calls)
	}
}

// slowLister answers a request a second after the one before, as the
// client's queue does.
type slowLister struct {
	*fakeLister

	// queue holds one request at a time.
	queue chan struct{}
}

func (s *slowLister) List(ctx context.Context, endpoint Endpoint, country string) ([]Item, error) {
	s.queue <- struct{}{}

	defer func() { <-s.queue }()

	time.Sleep(time.Second)

	return s.fakeLister.List(ctx, endpoint, country)
}

// Near a border, the sectors of the airport's own country are asked for
// first: with others' still to come as the time is up, its FIS is told.
func TestNamerFISOwnCountryFirst(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		lister := &slowLister{
			fakeLister: &fakeLister{items: testItems(t)}, queue: make(chan struct{}, 1),
		}
		n := testNamer(lister, NewCache(t.TempDir()), testutil.Log(t))
		n.airports = func() []position.Airport {
			return []position.Airport{
				{Ident: "EBZA", Lat: 50.1, Lon: 8.5},
				{Ident: "EKZA", Lat: 50.1, Lon: 8.7},
				{Ident: "EDZA", Lat: 50.1, Lon: 8.6},
			}
		}

		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second/2)
		defer cancel()

		fis, err := n.FIS(t.Context(), ctx, 50.1, 8.6, "EDZA")
		if err != nil || fis.Sector != "FIS SECTOR TESTDORF" {
			t.Errorf("FIS %+v, %v", fis, err)
		}

		time.Sleep(time.Minute)
		synctest.Wait()

		if want := []need{
			{ep: Airspaces, country: "DE"},
			{ep: Airspaces, country: "BE"},
			{ep: Airspaces, country: "DK"},
		}; !slices.Equal(lister.asked, want) {
			t.Errorf("asked %v, want %v", lister.asked, want)
		}
	})
}

// Airspaces are asked for as FIS sectors, fewer a page; more sectors
// than kept are an error, held back as a country too large.
func TestListSectors(t *testing.T) {
	t.Parallel()

	u, err := url.Parse(listURL(defaultBaseURL, Airspaces, testCountry, 2))
	if err != nil {
		t.Fatal(err)
	}

	q := u.Query()
	if u.Path != "/api/airspaces" || q.Get("type") != "33" || q.Get("limit") != "100" ||
		q.Get("fields") != "_id,name,type,frequencies,lowerLimit,upperLimit,geometry" {
		t.Errorf("URL %s", u)
	}

	if u, _ := url.Parse(listURL(defaultBaseURL, Airports, testCountry, 1)); u.Query().Has("type") {
		t.Errorf("airports by type: %s", u)
	}

	c, _ := testClient(t, &stub{t: t})

	items, err := c.List(t.Context(), Airspaces, testCountry)
	if err != nil || len(items) != 5 {
		t.Errorf("listed %d, %v", len(items), err)
	}

	sector := `{"name":"S","type":33,"frequencies":[{"value":"126.950","unit":2}],` +
		`"lowerLimit":{"value":0,"unit":1,"referenceDatum":0},` +
		`"upperLimit":{"value":100,"unit":6,"referenceDatum":2},` +
		`"geometry":{"type":"Polygon","coordinates":[[[8,50],[9,50],[9,51]]]}}`
	many := &stub{t: t, answer: func(w http.ResponseWriter, _ *http.Request) bool {
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{"page":1,"totalPages":1,"totalCount":%d,"items":[%s]}`,
			maxSectors+1, strings.TrimSuffix(strings.Repeat(sector+",", maxSectors+1), ","))

		return true
	}}
	c, _ = testClient(t, many)

	_, err = c.List(t.Context(), Airspaces, testCountry)
	if !errors.Is(err, errTooManySectors) || heldBackAfter(err) != heldBackFor {
		t.Errorf("too many: %v", err)
	}
}

// A client backing off for longer than fisRetry holds the country back
// as long, which the log says.
func TestNamerFISBackoff(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{
		mu: sync.Mutex{}, items: testItems(t), err: errTestTimeout, calls: 0, backoff: time.Hour,
	}
	n := testNamer(lister, NewCache(t.TempDir()), l)

	_, err := n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
	if !errors.Is(err, errFailed) || !strings.HasSuffix(err.Error(), "asking again in 1h0m0s") ||
		!strings.Contains(out.String(), "asking again in 1h0m0s") {
		t.Errorf("%v, log:\n%s", err, out)
	}

	n.mu.Lock()
	until := n.heldBack[need{ep: Airspaces, country: testCountry}]
	n.mu.Unlock()

	if until.Sub(n.now()) < 59*time.Minute {
		t.Errorf("held back until %v", until)
	}
}

// Without a cache folder, or a cache that can't keep them, the sectors
// fetched are used at once and kept in memory, not fetched again.
func TestNamerFISWithoutCache(t *testing.T) {
	t.Parallel()

	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	cache := NewCache("")
	n := testNamer(lister, cache, testutil.Log(t))
	n.now = time.Now

	for range 2 {
		fis, err := n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
		if err != nil || fis.Sector != "FIS SECTOR TESTDORF" {
			t.Fatalf("FIS %+v, %v", fis, err)
		}

		cache.retain(nil)
	}

	if lister.calls != 1 {
		t.Errorf("%d requests", lister.calls)
	}

	// Kept no longer than the cache would keep them fresh.
	n.now = func() time.Time { return time.Now().Add(freshFor + time.Hour) }
	cache.now = n.now

	_, err := n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
	if err != nil || lister.calls != 2 {
		t.Errorf("stale: %v, %d requests", err, lister.calls)
	}
}

// The sectors kept from a run before are read from their file once, not
// again after each route, whose names drop the files read but theirs.
func TestNamerFISReadOnce(t *testing.T) {
	t.Parallel()

	lister := &fakeLister{items: testItems(t)}
	dir := t.TempDir()

	err := NewCache(dir).Put(Airspaces, testCountry,
		lister.items[need{ep: Airspaces, country: testCountry}])
	if err != nil {
		t.Fatal(err)
	}

	reads := 0
	cache := NewCache(dir)
	cache.load = func(path string) ([]Item, time.Time, error) {
		reads++

		return load(path)
	}
	n := testNamer(lister, cache, testutil.Log(t))

	for range 3 {
		fis, err := n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
		if err != nil || fis.Sector != "FIS SECTOR TESTDORF" {
			t.Fatalf("FIS %+v, %v", fis, err)
		}

		cache.retain(nil)
	}

	if reads != 1 || lister.calls != 0 {
		t.Errorf("%d reads, %d requests", reads, lister.calls)
	}
}

// Where the cache has only a stale file and can't write the new one, the
// sectors fetched are kept in memory, not fetched again for each FIS,
// also after another route was named.
func TestNamerFISUnwritable(t *testing.T) {
	t.Parallel()

	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	cache := NewCache(t.TempDir())
	n := testNamer(lister, cache, testutil.Log(t))

	// The file's path a folder, not empty, which no write replaces, read
	// as stale sectors.
	path := cache.path(Airspaces, testCountry)

	err := os.MkdirAll(filepath.Join(path, "x"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	stale := cache.now().Add(-freshFor - time.Hour)
	cache.load = func(string) ([]Item, time.Time, error) { return nil, stale, nil }

	for range 3 {
		fis, err := n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
		if err != nil || fis.Sector != "FIS SECTOR TESTDORF" {
			t.Fatalf("FIS %+v, %v", fis, err)
		}

		// As a route's names drop the files read but theirs: the stale
		// file would be read again.
		cache.retain(nil)
	}

	if lister.calls != 1 {
		t.Errorf("%d requests", lister.calls)
	}
}

// Stale sectors kept are used once ctx is done before they are fetched
// anew.
func TestNamerFISStale(t *testing.T) {
	t.Parallel()

	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	cache := NewCache(t.TempDir())
	n := testNamer(lister, cache, testutil.Log(t))

	err := cache.Put(
		Airspaces,
		testCountry,
		lister.items[need{ep: Airspaces, country: testCountry}],
	)
	if err != nil {
		t.Fatal(err)
	}

	later := cache.now().Add(freshFor + time.Hour)
	n.now = func() time.Time { return later }
	cache.now = n.now

	release := make(chan struct{})
	lister.onList = func() { <-release }

	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()

	fis, err := n.FIS(t.Context(), ctx, 50.1, 8.6, "")
	if err != nil || fis.Sector != "FIS SECTOR TESTDORF" {
		t.Errorf("stale %+v, %v", fis, err)
	}

	// The request ends, waited for, before the test does.
	close(release)

	_, err = n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
	if err != nil || lister.calls != 1 {
		t.Errorf("fetched: %v, %d requests", err, lister.calls)
	}
}

// A page larger than read is an error of its own, held back a day, as
// the log says, by what was asked: here the FIS.
func TestListTooBig(t *testing.T) {
	t.Parallel()

	big := &stub{t: t, answer: func(w http.ResponseWriter, _ *http.Request) bool {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"items":[` + strings.Repeat(" ", maxBody) + `]}`))

		return true
	}}
	c, _ := testClient(t, big)
	// 16 MiB take a busy PC longer than testClient's second.
	c.http.Timeout = time.Minute

	_, err := c.List(t.Context(), Airspaces, testCountry)
	if !errors.Is(err, errPageTooBig) || heldBackAfter(err) != heldBackFor ||
		err.Error() != "openAIP airspaces of DE: a page larger than 16 MiB" {
		t.Errorf("too big: %v", err)
	}

	tooBig := err
	l, out := testutil.Logger()
	n := testNamer(&fakeLister{
		mu: sync.Mutex{}, items: nil, err: tooBig, calls: 0, backoff: 0,
	}, NewCache(t.TempDir()), l)

	_, err = n.FIS(t.Context(), t.Context(), 50.1, 8.6, "")
	if !errors.Is(err, errHeldBack) || !strings.Contains(out.String(), "route: FIS from "+
		"openAIP: openAIP airspaces of DE: a page larger than 16 MiB; using those kept of it, "+
		"asking again in 24h0m0s") {
		t.Errorf("%v, log:\n%s", err, out)
	}

	// The names' are logged as theirs.
	names := testNamer(&fakeLister{
		mu: sync.Mutex{}, items: nil, err: tooBig, calls: 0, backoff: 0,
	}, NewCache(t.TempDir()), l)
	names.Names(t.Context(), t.Context(), testPoints()[:1])

	if !strings.Contains(out.String(), "route: names from openAIP: openAIP airspaces of DE: a "+
		"page larger than 16 MiB; using those kept of it") {
		t.Errorf("log:\n%s", out)
	}
}
