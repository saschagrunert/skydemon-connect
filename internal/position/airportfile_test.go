package position_test

import (
	"bytes"
	"compress/gzip"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The airports come back as written, to a metre or so; what isn't one,
// also a code the sim doesn't give, is skipped, and a file without any,
// or not gzipped, is an error.
func TestAirportFile(t *testing.T) {
	t.Parallel()

	want := []position.Airport{
		{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364},
		{Ident: "SCEL", Lat: -33.3930, Lon: -70.7858},
		{Ident: "DE0123", Lat: 50.123456789, Lon: 7.5},
	}

	var b bytes.Buffer

	err := position.WriteAirports(&b, want)
	if err != nil {
		t.Fatal(err)
	}

	out, err := position.ReadAirports(&b)
	if err != nil {
		t.Fatal(err)
	}

	want[2].Lat = 50.12346
	if !slices.Equal(out, want) {
		t.Errorf("read %v, want %v", out, want)
	}

	var bad bytes.Buffer

	zw := gzip.NewWriter(&bad)
	_, _ = zw.Write([]byte("EDDP 51.4 12.2\nbroken\nX 91 0\nY 0 NaN\nTOOLONGIDENT 1 1\n" +
		"DE-0123 1 1\nedxx 1 1\nED\x00X 1 1\nED_X 1 1\n"))
	_ = zw.Close()

	// A heliport's DE-0123 is kept as the sim gives it.
	out, err = position.ReadAirports(&bad)
	if err != nil || !slices.Equal(out, []position.Airport{
		{Ident: "EDDP", Lat: 51.4, Lon: 12.2}, {Ident: "DE-0123", Lat: 1, Lon: 1},
	}) {
		t.Errorf("read %v, %v", out, err)
	}

	_, err = position.ReadAirports(bytes.NewReader([]byte("EDDP 51.4 12.2\n")))
	if err == nil {
		t.Error("not gzipped, yet read")
	}

	b.Reset()

	err = position.WriteAirports(&b, nil)
	if err != nil {
		t.Fatal(err)
	}

	_, err = position.ReadAirports(&b)
	if err == nil {
		t.Error("no airports, yet read")
	}
}
