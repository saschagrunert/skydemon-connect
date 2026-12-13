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

// A VOR with what it sends, as the sim's list says, is named for the log
// by it, with its frequency within the VORs' band: a DME without a VOR's
// signal as one. Of a VOR of a file, and of another kind, none is known.
func TestStation(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name           string
		kind           simfixes.Kind
		known          bool
		signal         simfixes.Signal
		hz             uint32
		station, radio string
	}{
		{name: "of a file", kind: simfixes.VOR, station: "VOR"},
		{
			name: "VOR-DME", kind: simfixes.VOR, known: true,
			signal: simfixes.SignalNAV | simfixes.SignalDME, hz: 114_700_000,
			station: "VOR", radio: "114.70 MHz",
		},
		{
			name: "VOR", kind: simfixes.VOR, known: true, signal: simfixes.SignalNAV,
			hz: 108_050_000, station: "VOR", radio: "108.05 MHz",
		},
		{
			name: "DME alone", kind: simfixes.VOR, known: true, signal: simfixes.SignalDME,
			hz: 114_700_000, station: "DME", radio: "114.70 MHz",
		},
		{
			name: "neither", kind: simfixes.VOR, known: true, hz: 114_700_000, station: "VOR",
			radio: "no signal, 114.70 MHz",
		},
		{
			name: "no frequency", kind: simfixes.VOR, known: true, signal: simfixes.SignalNAV,
			station: "VOR",
		},
		{
			name: "rounded", kind: simfixes.VOR, known: true, signal: simfixes.SignalNAV,
			hz: 114_699_997, station: "VOR", radio: "114.70 MHz",
		},
		{
			name: "too high", kind: simfixes.VOR, known: true, signal: simfixes.SignalDME,
			hz: 655_355_000, station: "DME",
		},
		{
			name: "lowest", kind: simfixes.VOR, known: true, signal: simfixes.SignalNAV,
			hz: 108_000_000, station: "VOR", radio: "108.00 MHz",
		},
		{
			name: "highest", kind: simfixes.VOR, known: true, signal: simfixes.SignalNAV,
			hz: 117_950_000, station: "VOR", radio: "117.95 MHz",
		},
		{
			name: "above the band", kind: simfixes.VOR, known: true, signal: simfixes.SignalNAV,
			hz: 117_995_000, station: "VOR",
		},
		{
			name: "below the band", kind: simfixes.VOR, known: true, signal: simfixes.SignalNAV,
			hz: 107_950_000, station: "VOR",
		},
		{
			name: "in kHz", kind: simfixes.VOR, known: true, hz: 114_700, station: "VOR",
			radio: "no signal",
		},
		{
			name: "far too high", kind: simfixes.VOR, known: true, signal: simfixes.SignalNAV,
			hz: 655_349_999, station: "VOR",
		},
		{
			name: "an NDB", kind: simfixes.NDB, known: true, signal: simfixes.SignalDME,
			hz: 340_000, station: "NDB",
		},
	} {
		f, ok := simfixes.New(tc.kind, "RDG", "ED", 49.2, 12.5)
		if !ok {
			t.Fatal("no fix")
		}

		if tc.known {
			f.SetSignal(tc.signal, tc.hz)
		}

		if got := f.Station(); got != tc.station {
			t.Errorf("%s: station %q, want %q", tc.name, got, tc.station)
		}

		if got := f.Radio(); got != tc.radio {
			t.Errorf("%s: radio %q, want %q", tc.name, got, tc.radio)
		}
	}
}
