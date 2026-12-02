package geonames

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/places"
)

// line is a line of a GeoNames dump, of 19 columns, of a feature of
// class and code at lat, lon in country.
func line(name, ascii, class, code, country string, lat, lon float64) string {
	return strings.Join([]string{
		"1", name, ascii, "", fmt.Sprint(lat), fmt.Sprint(lon), class, code, country,
		"", "02", "", "", "", "300", "", "1000", "Europe/Vienna", "2026-11-01",
	}, "\t")
}

// village is a line of a village, PPL, in Austria.
func village(name string, lat, lon float64) string {
	return line(name, name, "P", "PPL", "AT", lat, lon)
}

// zipOf is a zip of a file of name and text, made on 2026-11-29.
func zipOf(t *testing.T, name, text string) []byte {
	t.Helper()

	var b bytes.Buffer

	archive := zip.NewWriter(&b)

	w, err := archive.CreateHeader(&zip.FileHeader{
		Name: name, Method: zip.Deflate, Modified: time.Date(2026, 11, 29, 4, 36, 0, 0, time.UTC),
	})
	if err == nil {
		_, err = w.Write([]byte(text))
	}

	if err == nil {
		err = archive.Close()
	}

	if err != nil {
		t.Fatal(err)
	}

	return b.Bytes()
}

// writeZip writes b as AT.zip in a folder of its own and returns its
// path.
func writeZip(t *testing.T, b []byte) string {
	t.Helper()

	path := filepath.Join(t.TempDir(), "AT.zip")

	err := os.WriteFile(path, b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return path
}

// A place's name is GeoNames' name, else its ASCII name where only that
// makes an ident, or one with a letter, or one as good that makes
// another ident where the name has a letter an ident leaves out and the
// ASCII name none, at any length; where neither does, still its name,
// which names the town though its ident stays numbered.
func TestNameOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, ascii, want string }{
		{"Mühlwiese", "Muehlwiese", "Mühlwiese"},
		{"Mühlwiese", "Mw", "Mühlwiese"},
		{"Ōsaka", "Osaka", "Ōsaka"},
		// Transliterations of letters that fold: BUHL, not BUEHL.
		{"Bühl", "Buehl", "Bühl"},
		{"Löf", "Loef", "Löf"},
		{"Höör", "Hoeoer", "Höör"},
		{"Ærø", "Aeroe", "Ærø"},
		// Ɣ and ĸ are of no letter of A-Z: GANA, not ANA, also of a
		// name longer than an ident.
		{"Ɣana", "Gana", "Gana"},
		{"Ɣana-2", "Gana-2", "Gana-2"},
		{"Ɣardaia", "Ghardaia", "Ghardaia"},
		{"Ɣanabo-2", "Ghanabo-2", "Ghanabo-2"},
		{"ĸanerssuaq", "Kangerssuaq", "Kangerssuaq"},
		// The same ident either way: the name.
		{"Hawaiʻi", "Hawaii", "Hawaiʻi"},
		// An ASCII name with a letter left out too: the name.
		{"Ɣardaia", "Ɣhardaia", "Ɣardaia"},
		// One left out in brackets only: the name.
		{"Bühl (Ɣ)", "Buehl", "Bühl (Ɣ)"},
		{"Тестово", "Testovo", "Testovo"},
		{"Тестово-2", "Testovo-2", "Testovo-2"},
		{"Тестово-2", "", "Тестово-2"},
		{"Тестово-2", "2", "Тестово-2"},
		{"Mühlwiese-2", "Muehlwiese-2", "Mühlwiese-2"},
		{"Αθήνα", "", "Αθήνα"},
		{"Αθήνα", "!?", "Αθήνα"},
		{" \x01 ", "-", ""},
		{"", "", ""},
	} {
		if got := nameOf(tc.name, tc.ascii); got != tc.want {
			t.Errorf("%q, %q: %q, want %q", tc.name, tc.ascii, got, tc.want)
		}
	}
}

// Of a dump's lines only the populated places that still are become
// places, with their countries and kinds, named as openAIP's names are
// kept.
func TestReadZip(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("Langer Ortsname ", 5)
	lines := []string{
		village("Moosbichl", 47.23456, 13.34567),
		line("Großgemeinde", "Grossgemeinde", "P", "PPLA3", "AT", 47.12345, 13.45678),
		line("Hauptstadt", "Hauptstadt", "P", "PPLC", "AT", 47.54321, 13.65432),
		line("Kreisstadt", "Kreisstadt", "P", "PPLA2", "AT", 47.5, 13.6),
		line("Marktgemeinde", "Marktgemeinde", "P", "PPLA5", "AT", 47.6, 13.6),
		line("Hinterdorf", "Hinterdorf", "P", "PPLX", "AT", 47.1, 12.9),
		// Another script: the ASCII name makes the ident.
		line("Тестово", "Testovo", "P", "PPL", "BG", 42.7, 23.3),
		line(long, long, "P", "PPLL", "", 47.3, 12.7),
		line("Irgendwo", "Irgendwo", "P", "PPL", "a1", 47.4, 12.7),
		// Not a town's: other features, places no more, broken lines.
		line("Hoher Testkogel", "Hoher Testkogel", "T", "PK", "AT", 47.01234, 13.23456),
		line("Testtal", "Testtal", "A", "ADMD", "AT", 47.04321, 13.32109),
		line("Altdorf", "Altdorf", "P", "PPLH", "AT", 47.2, 12.8),
		line("Wüstung", "Wustung", "P", "PPLQ", "AT", 47.2, 12.8),
		line("Zerstört", "Zerstort", "P", "PPLW", "AT", 47.2, 12.8),
		line("Altstadt", "Altstadt", "P", "PPLCH", "AT", 47.2, 12.8),
		line("Nordwärts", "", "P", "PPL", "AT", 90.5, 8),
		line("Ostwärts", "", "P", "PPL", "AT", 50, 181),
		line("", "", "P", "PPL", "AT", 50, 8),
		strings.Replace(village("Keinort", 50, 8), "\t50\t", "\tx\t", 1),
		"1\tKurz",
		"",
	}

	dump, err := ReadZip(writeZip(t, zipOf(t, "AT.txt", strings.Join(lines, "\n"))),
		"AT")
	if err != nil {
		t.Fatal(err)
	}

	if dump.Source != "GeoNames AT" || dump.Date != "2026-11-29" || dump.Skipped != 11 {
		t.Errorf("%q of %q, %d left out", dump.Source, dump.Date, dump.Skipped)
	}

	want := []places.Place{
		{Name: "Moosbichl", Lat: 47.23456, Lon: 13.34567, Country: "AT", Kind: places.KindPlace},
		{
			Name:    "Großgemeinde",
			Lat:     47.12345,
			Lon:     13.45678,
			Country: "AT",
			Kind:    places.KindLocalSeat,
		},
		{Name: "Hauptstadt", Lat: 47.54321, Lon: 13.65432, Country: "AT", Kind: places.KindSeat},
		{Name: "Kreisstadt", Lat: 47.5, Lon: 13.6, Country: "AT", Kind: places.KindSeat},
		{Name: "Marktgemeinde", Lat: 47.6, Lon: 13.6, Country: "AT", Kind: places.KindLocalSeat},
		{Name: "Hinterdorf", Lat: 47.1, Lon: 12.9, Country: "AT", Kind: places.KindSection},
		{Name: "Testovo", Lat: 42.7, Lon: 23.3, Country: "BG", Kind: places.KindPlace},
		{
			Name:    strings.TrimSpace(long[:40]),
			Lat:     47.3,
			Lon:     12.7,
			Country: "",
			Kind:    places.KindPlace,
		},
		{Name: "Irgendwo", Lat: 47.4, Lon: 12.7, Country: "", Kind: places.KindPlace},
	}

	if len(dump.Places) != len(want) {
		t.Fatalf("%d places: %+v", len(dump.Places), dump.Places)
	}

	for i, p := range dump.Places {
		if p.Name != want[i].Name || p.Country != want[i].Country || p.Kind != want[i].Kind ||
			math.Abs(p.Lat-want[i].Lat) > 1e-9 || math.Abs(p.Lon-want[i].Lon) > 1e-9 {
			t.Errorf("%d: %+v, want %+v", i, p, want[i])
		}
	}
}

// Up to the most places they are read, places.MaxPlaces for parse;
// more are ErrTooMany.
func TestParseTooMany(t *testing.T) {
	t.Parallel()

	text := strings.Join([]string{
		village("Eins", 47.1, 13.1), village("Zwei", 47.2, 13.2),
		line("Hoher Testkogel", "Hoher Testkogel", "T", "PK", "AT", 47.3, 13.3),
	}, "\n")

	list, skipped, err := parseAtMost(strings.NewReader(text), 2)
	if err != nil || len(list) != 2 || skipped != 1 {
		t.Errorf("two: %d places, %d left out, %v", len(list), skipped, err)
	}

	_, _, err = parseAtMost(strings.NewReader(text+"\n"+village("Drei", 47.4, 13.4)), 2)
	if !errors.Is(err, ErrTooMany) {
		t.Errorf("three: %v", err)
	}
}

// A zip without its text, or that isn't one, is an error.
func TestReadZipFails(t *testing.T) {
	t.Parallel()

	_, err := ReadZip(writeZip(t, zipOf(t, "readme.txt", "none")), "AT")
	if !errors.Is(err, ErrNoText) {
		t.Errorf("no text: %v", err)
	}

	_, err = ReadZip(writeZip(t, []byte("PK not a zip")), "AT")
	if err == nil {
		t.Error("not a zip: no error")
	}

	// A line longer than any of GeoNames'.
	_, err = ReadZip(writeZip(t, zipOf(t, "AT.txt", strings.Repeat("x", maxLine+1))), "AT")
	if err == nil {
		t.Error("a line too long: no error")
	}
}
