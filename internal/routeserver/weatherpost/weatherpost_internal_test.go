package weatherpost

import (
	"encoding/json"
	"math"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
)

// postedAgain is metar, taken of b, as the EFB app would post it, checked
// to be of DLAC's characters, see FuzzParseWeather, and placed on the
// globe or not at all.
func postedAgain(t *testing.T, b []byte, metar fisb.METAR) PostedMETAR {
	t.Helper()

	if metar.Placed && (math.Abs(metar.Lat) > 90 || math.Abs(metar.Lon) > 180) ||
		!metar.Placed && (metar.Lat != 0 || metar.Lon != 0) {
		t.Fatalf("%s: placed %t at %v, %v", b, metar.Placed, metar.Lat, metar.Lon)
	}

	record := metar.Record()
	if len(record) > fisb.MaxText+len("SPECI \n") || strings.Contains(record, "  ") ||
		strings.HasSuffix(record, "=\n") ||
		strings.ContainsFunc(record, func(r rune) bool { return r > '~' }) {
		t.Fatalf("%s: record %q", b, record)
	}

	posted := PostedMETAR{Ident: metar.Station, Text: metar.Kind + " " + metar.Text}
	if metar.Placed {
		posted.Lat, posted.Lon = &metar.Lat, &metar.Lon
	}

	return posted
}

// The seeds of the fuzz test run with go test as any test; go test -fuzz
// runs them further, which CI doesn't.

// Whatever the EFB app sends is of a flight, MaxMETARs METARs at most,
// those taken each of a station, as fisb.NewMETAR has them, its record in
// DLAC's characters, placed on the globe or not at all, or an error:
// METARs taken, posted as they were, are taken again as they are.
func FuzzParseWeather(f *testing.F) {
	for _, seed := range []string{
		`{"metars":[{"ident":"EDDP","text":"METAR EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018="}],` +
			`"simFlight":1}`,
		`{"metars":[{"ident":"K2W6","text":"speci k2w6 121853Z  AUTO_X"}],"simFlight":2}`,
		`{"metars":[],"simFlight":1}`, `{}`, `null`,
		`{"metars":[{"ident":"EDDP","text":"EDDP\u0000"}],"simFlight":1}`,
		`{"metars":[{"ident":"EDDP","text":"EDDP é"},{"ident":"1234","text":"1234"}],"simFlight":1}`,
		`{"metars":[{"ident":"EDDP"`,
		`{"metars":[{"ident":"EDMA","text":"EDMA 121850Z","lat":48.4254,"lon":10.9317},` +
			`{"ident":"EDDM","text":"EDDM 121850Z","lat":91,"lon":11},` +
			`{"ident":"EDDN","text":"EDDN 121850Z","lat":49.5}],"simFlight":1}`,
	} {
		f.Add([]byte(seed))
	}

	f.Fuzz(func(t *testing.T, b []byte) {
		parsed, err := parseWeather(b)
		if err != nil {
			return
		}

		flight, metars := parsed.flight, parsed.metars
		if len(metars)+len(parsed.leftOut) > MaxMETARs || len(parsed.unplaced) > len(metars) ||
			flight < 1 {
			t.Fatalf("%s: %d METARs, %d left out, %d unplaced, flight %d", b, len(metars),
				len(parsed.leftOut), len(parsed.unplaced), flight)
		}

		post := Post{METARs: []PostedMETAR{}, SimFlight: flight}

		for _, metar := range metars {
			post.METARs = append(post.METARs, postedAgain(t, b, metar))
		}

		again, err := json.Marshal(post)
		if err != nil {
			t.Fatal(err)
		}

		reparsed, err := parseWeather(again)

		got := reparsed.metars
		if err != nil || len(got) != len(metars) || len(reparsed.leftOut) != 0 ||
			len(reparsed.unplaced) != 0 || reparsed.flight != flight {
			t.Fatalf("%s read, as %s, not again: %v", b, again, err)
		}

		for i := range got {
			if got[i] != metars[i] {
				t.Errorf("%s: %+v taken again as %+v", b, metars[i], got[i])
			}
		}
	})
}

// The notes go to the log on one line, of printable ASCII, MaxNotes
// bytes at most.
func TestCleanNotes(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("EDDP none, ", 100)

	for _, tc := range []struct{ name, notes, want string }{
		{"none", "", ""},
		{"as sent", "nearby, nearest first: EDDP EDAC's METAR", "nearby, nearest first: EDDP EDAC's METAR"},
		{"lines", "EDDP none\nEDAQ none\r\n\tEDAC failed (x)", "EDDP none EDAQ none EDAC failed (x)"},
		{"control", "EDDP\x00\x1b[31m none\x7f", "EDDP[31m none"},
		{"not ASCII", "EDDP Über\u2028none\u00a0é", "EDDP ber none"},
		{"invalid UTF-8", "EDDP \xff\xfenone", "EDDP none"},
		{"spaces", "  EDDP   none  ", "EDDP none"},
		{"long", long, strings.TrimSpace(long[:MaxNotes])},
		{"cut at a space", strings.Repeat("x", MaxNotes-1) + " EDDP", strings.Repeat("x", MaxNotes-1)},
	} {
		got := cleanNotes(tc.notes)
		if got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}

		printable := !strings.ContainsFunc(got, func(r rune) bool { return r < ' ' || r > '~' })
		if len(got) > MaxNotes || !printable {
			t.Errorf("%s: %q not of printable ASCII, or too long", tc.name, got)
		}
	}
}
