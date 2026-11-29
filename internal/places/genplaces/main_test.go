package main

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/places"
)

// geonames is a line as GeoNames writes one, of 19 columns.
func geonames(name, ascii, lat, lon string) string {
	return strings.Join([]string{
		"1", name, ascii, "", lat, lon, "P", "PPL", "QQ", "", "01", "", "", "",
		"600", "", "300", "Europe/Berlin", "2026-01-01",
	}, "\t")
}

// writeZip writes a zip at path with a file of name and text, made at
// modified.
func writeZip(t *testing.T, path, name, text string, modified time.Time) {
	t.Helper()

	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}

	archive := zip.NewWriter(f)

	w, err := archive.CreateHeader(
		&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: modified},
	)
	if err == nil {
		_, err = w.Write([]byte(text))
	}

	if err == nil {
		err = archive.Close()
	}

	if err == nil {
		err = f.Close()
	}

	if err != nil {
		t.Fatal(err)
	}
}

// A made-up cities500.zip gives the places of its good lines, named as
// openAIP's names are kept, and says when it was made.
func TestRun(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	input, out := filepath.Join(dir, "cities500.zip"), filepath.Join(dir, "places.bin.gz")
	long := strings.Repeat("Langer Ortsname ", 5)

	lines := []string{
		geonames("Testhausen", "Testhausen", "50.12345", "8.54321"),
		geonames("Mühlwiese", "Muehlwiese", "50.2", "8.6"),
		// Another script: the ASCII name makes the ident.
		geonames("Тестово", "Testovo", "42.7", "23.3"),
		geonames(long, long, "50.3", "8.7"),
		geonames("Zeilen\x01bruch", "", "-33.9", "151.2"),
		// Not places.
		"",
		"1\tKurz",
		geonames("Nordwärts", "", "90.5", "8"),
		geonames("Ostwärts", "", "50", "181"),
		geonames("Keinort", "", "x", "8"),
		geonames("", "", "50", "8"),
	}
	writeZip(t, input, "cities500.txt", strings.Join(lines, "\n")+"\n",
		time.Date(2026, 11, 29, 4, 35, 0, 0, time.UTC))

	got, err := run(input, out)
	if err != nil || got.places != 5 || got.skipped != 6 {
		t.Fatalf("%+v: %v", got, err)
	}

	zipped, err := os.ReadFile(input)
	if err != nil {
		t.Fatal(err)
	}

	sum := sha256.Sum256(zipped)
	want := places.Origin{
		Source: "GeoNames cities500", Date: "2026-11-29", SHA256: hex.EncodeToString(sum[:]),
	}

	p, err := places.Load(out)
	if err != nil {
		t.Fatal(err)
	}

	if got.origin != want || p.Origin != want || p.Len() != 5 {
		t.Errorf("%+v, %+v, %d places", got.origin, p.Origin, p.Len())
	}

	for _, want := range []struct {
		lat, lon float64
		name     string
	}{
		{50.12345, 8.54321, "Testhausen"},
		{50.2, 8.6, "Mühlwiese"},
		{42.7, 23.3, "Testovo"},
		{50.3, 8.7, strings.TrimSpace(long[:40])},
		{-33.9, 151.2, "Zeilenbruch"},
	} {
		got, m, ok := p.Nearest(want.lat, want.lon, 1)
		if !ok || got.Name != want.name || m > 0.01 {
			t.Errorf("%f, %f: %q, %.2f m, %v", want.lat, want.lon, got.Name, m, ok)
		}
	}
}

// A place's name is GeoNames' name, else its ASCII name where only that
// makes an ident, or one with a letter; where neither does, still its
// name, which names the town though its ident stays numbered.
func TestNameOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, ascii, want string }{
		{"Mühlwiese", "Muehlwiese", "Mühlwiese"},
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

// A zip without its text, or without places, makes no file.
func TestRunFails(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	out := filepath.Join(dir, "places.bin.gz")

	other := filepath.Join(dir, "cities500.zip")
	writeZip(t, other, "readme.txt", "no places", time.Now())

	_, err := run(other, out)
	if !errors.Is(err, errNoText) {
		t.Errorf("no text: %v", err)
	}

	empty := filepath.Join(dir, "cities1000.zip")
	writeZip(t, empty, "cities1000.txt", "1\tKurz\n", time.Now())

	_, err = run(empty, out)
	if !errors.Is(err, errNoPlaces) {
		t.Errorf("no places: %v", err)
	}

	_, err = run(filepath.Join(dir, "missing.zip"), out)
	if err == nil {
		t.Error("no error without the zip")
	}

	_, err = os.Stat(out)
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("a file was made: %v", err)
	}
}
