package nmea

import (
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

func TestCoordinate(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		deg      float64
		width    int
		pos, neg byte
		want     string
	}{
		{51.4239, 2, 'N', 'S', "5125.43400,N"},
		{-33.5, 2, 'N', 'S', "3330.00000,S"},
		{12.2364, 3, 'E', 'W', "01214.18400,E"},
		{-0.5, 3, 'E', 'W', "00030.00000,W"},
		{50.9999999999, 2, 'N', 'S', "5100.00000,N"},
		{179.9999999, 3, 'E', 'W', "17959.99999,E"},
		{179.99999999, 3, 'E', 'W', "18000.00000,E"},
		{-179.99999999, 3, 'E', 'W', "18000.00000,W"},
		{89.9999999, 2, 'N', 'S', "8959.99999,N"},
		{-0.0000001, 2, 'N', 'S', "0000.00001,S"},
		{-0.000000001, 2, 'N', 'S', "0000.00000,N"},
		{0, 3, 'E', 'W', "00000.00000,E"},
	} {
		got := string(appendCoordinate([]byte("x"), tc.deg, tc.width, tc.pos, tc.neg))
		if got != "x"+tc.want {
			t.Errorf("appendCoordinate(%v, %d) = %q, want %q", tc.deg, tc.width, got, "x"+tc.want)
		}
	}
}

func TestChecksum(t *testing.T) {
	t.Parallel()

	// The well-known example sentence from the NMEA documentation.
	if got := checksum(
		[]byte("GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,"),
	); got != 0x47 {
		t.Errorf("checksum = %02X, want 47", got)
	}
}

// Writing a fix, 30 times a second, allocates nothing once the buffer has
// grown.
//
//nolint:paralleltest // AllocsPerRun panics in a parallel test
func TestAppendSentencesAllocatesNothing(t *testing.T) {
	s := position.Sample{Lat: -51.4239, Lon: -12.2364, AltM: 762, GSKnots: 100, TrackTrue: 90}
	ts := time.Date(2026, 11, 26, 14, 5, 9, 730_000_000, time.FixedZone("CET", 3600))
	buf := AppendSentences(nil, s, ts)

	if n := testing.AllocsPerRun(100, func() { buf = AppendSentences(buf[:0], s, ts) }); n != 0 {
		t.Errorf("%v allocations a fix, want 0", n)
	}
}

// sentences is the sentences of AppendSentences.
func sentences(s position.Sample, t time.Time) string {
	return string(AppendSentences(nil, s, t))
}

// sprintfSentences is sentences as it was written with fmt, before it was
// appended to a buffer.
func sprintfSentences(s position.Sample, t time.Time) string {
	coordinate := func(v float64, degWidth int, pos, neg string) string {
		units, negative := position.Units(v, unitsPerDegree, math.Round)

		hemisphere := pos
		if negative {
			hemisphere = neg
		}

		minutes := units % unitsPerDegree

		return fmt.Sprintf("%0*d%02d.%05d,%s", degWidth, units/unitsPerDegree,
			minutes/minuteUnits, minutes%minuteUnits, hemisphere)
	}
	sentence := func(body string) string {
		return fmt.Sprintf("$%s*%02X\r\n", body, checksum([]byte(body)))
	}

	t = t.UTC()
	stamp, date := t.Format("150405.00"), t.Format("020106")
	pos := coordinate(s.Lat, 2, "N", "S") + "," + coordinate(s.Lon, 3, "E", "W")

	return sentence(fmt.Sprintf("GPRMC,%s,A,%s,%.1f,%.1f,%s,,,A",
		stamp, pos, position.Round(s.GSKnots, 1), position.RoundAngle(s.TrackTrue, 1), date)) +
		sentence(fmt.Sprintf("GPGGA,%s,%s,1,10,0.8,%.1f,M,0.0,M,,",
			stamp, pos, position.Round(s.AltM, 1))) +
		sentence("GPGSA,A,3,01,02,03,04,05,06,07,08,09,10,,,1.2,0.8,0.9")
}

// The sentences are byte for byte what fmt gave, as before they were
// appended to a buffer, also as AppendSentences appends to what dst holds.
func FuzzAppendLikeSprintf(f *testing.F) {
	f.Add(51.4239, 12.2364, 762.0, 100.0, 359.96, int64(1_795_000_000_730_000_000))
	f.Add(-89.9999999, -179.99999999, -400.0, 0.04, -0.001, int64(0))
	f.Add(-0.000000001, 0.0000001, 1e6, 1e4, 1e300, int64(-1))

	f.Fuzz(func(t *testing.T, lat, lon, altM, speedKt, track float64, unixNano int64) {
		s := position.Sample{Lat: lat, Lon: lon, AltM: altM, GSKnots: speedKt, TrackTrue: track}
		if !s.IsFinite() || !position.ValidLatLon(lat, lon) {
			return
		}

		at := time.Unix(0, unixNano)

		got, want := string(AppendSentences([]byte("x"), s, at)), "x"+sprintfSentences(s, at)
		if got != want {
			t.Errorf("AppendSentences = %q, want %q", got, want)
		}
	})
}

func TestSentences(t *testing.T) {
	t.Parallel()

	ts := time.Date(2026, 11, 26, 14, 5, 9, 730_000_000, time.UTC)
	s := position.Sample{Lat: 51.4239, Lon: 12.2364, AltM: 762, GSKnots: 100, TrackTrue: 90}

	lines := strings.Split(strings.TrimSuffix(sentences(s, ts), "\r\n"), "\r\n")
	if len(lines) != 3 {
		t.Fatalf("want 3 sentences, got %d: %q", len(lines), lines)
	}

	for _, l := range lines {
		star := strings.LastIndex(l, "*")
		if l[0] != '$' || star < 0 ||
			fmt.Sprintf("%02X", checksum([]byte(l[1:star]))) != l[star+1:] {
			t.Errorf("bad sentence %q", l)
		}
	}

	wantPrefixes := []string{
		"$GPRMC,140509.73,A,5125.43400,N,01214.18400,E,100.0,90.0,261126,,,A*",
		"$GPGGA,140509.73,5125.43400,N,01214.18400,E,1,10,0.8,762.0,M,",
		"$GPGSA,A,3,",
	}
	for i, p := range wantPrefixes {
		if !strings.HasPrefix(lines[i], p) {
			t.Errorf("sentence %d = %q, want prefix %q", i, lines[i], p)
		}
	}
}

func TestSentencesTrackWraps(t *testing.T) {
	t.Parallel()

	ts := time.Date(2026, 11, 26, 14, 5, 9, 0, time.UTC)
	out := sentences(position.Sample{Lat: 51, Lon: 12, GSKnots: 100, TrackTrue: 359.96}, ts)

	if !strings.Contains(out, ",100.0,0.0,261126,") {
		t.Errorf("track 359.96 should print as 0.0: %q", out)
	}
}

func TestSentencesUseUTC(t *testing.T) {
	t.Parallel()

	local := time.Date(2026, 11, 27, 0, 30, 0, 0, time.FixedZone("CET", 3600))
	out := sentences(position.Sample{Lat: 1, Lon: 1}, local)

	if !strings.HasPrefix(out, "$GPRMC,233000.00,") || !strings.Contains(out, ",261126,") {
		t.Errorf("time not converted to UTC: %q", out)
	}
}

// RMC speed over ground is unsigned, and nothing prints as "-0.0".
func TestSentencesNoNegatives(t *testing.T) {
	t.Parallel()

	ts := time.Date(2026, 11, 27, 9, 0, 0, 0, time.UTC)
	out := sentences(position.Sample{Lat: 51, Lon: 12, AltM: -0.01, GSKnots: -0.04}, ts)

	if strings.Contains(out, "-") {
		t.Errorf("a minus sign in %q", out)
	}
}
