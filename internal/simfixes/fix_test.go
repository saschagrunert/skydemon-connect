package simfixes_test

import (
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
)

func TestNew(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name       string
		kind       simfixes.Kind
		ident, reg string
		lat, lon   float64
		ok         bool
		wantRegion string
		wantLat    float64
	}{
		{
			name: "waypoint", kind: simfixes.Waypoint, ident: "TESTA", reg: "LO", lat: 47.2, lon: 11.9,
			ok: true, wantRegion: "LO", wantLat: 47.2,
		},
		{
			name: "no region", kind: simfixes.VOR, ident: "TST", lat: -33.5, lon: -70.25, ok: true,
			wantLat: -33.5,
		},
		{
			name: "digits", kind: simfixes.NDB, ident: "D1", reg: "K1", lat: 40, lon: 179.9999999,
			ok: true, wantRegion: "K1", wantLat: 40,
		},
		{name: "ident too long", kind: simfixes.Waypoint, ident: "TESTAB", lat: 47, lon: 11},
		{name: "no ident", kind: simfixes.Waypoint, lat: 47, lon: 11},
		{name: "lower case", kind: simfixes.Waypoint, ident: "testa", lat: 47, lon: 11},
		{name: "region too long", kind: simfixes.Waypoint, ident: "TESTA", reg: "LOW", lat: 47, lon: 11},
		{name: "bad region", kind: simfixes.Waypoint, ident: "TESTA", reg: "l-", lat: 47, lon: 11},
		{name: "off the globe", kind: simfixes.Waypoint, ident: "TESTA", lat: 91, lon: 11},
		{name: "null island", kind: simfixes.Waypoint, ident: "TESTA"},
		{name: "no kind", kind: simfixes.Kinds, ident: "TESTA", lat: 47, lon: 11},
	} {
		f, ok := simfixes.New(tc.kind, tc.ident, tc.reg, tc.lat, tc.lon)
		if ok != tc.ok {
			t.Errorf("%s: ok %v", tc.name, ok)

			continue
		}

		if !ok {
			continue
		}

		if f.Ident() != tc.ident || f.Region() != tc.wantRegion || f.Kind() != tc.kind ||
			f.Lat() != tc.wantLat || f.Lon() != tc.lon {
			t.Errorf(
				"%s: %s %s %v %v %v",
				tc.name,
				f.Ident(),
				f.Region(),
				f.Kind(),
				f.Lat(),
				f.Lon(),
			)
		}
	}
}

func TestKindString(t *testing.T) {
	t.Parallel()

	for kind, want := range map[simfixes.Kind]string{
		simfixes.Waypoint: "waypoint", simfixes.VOR: "VOR", simfixes.NDB: "NDB",
		simfixes.Kinds: "fix",
	} {
		if got := kind.String(); got != want {
			t.Errorf("%d: %q, want %q", kind, got, want)
		}
	}
}
