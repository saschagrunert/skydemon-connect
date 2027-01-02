package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/enough"
	"github.com/saschagrunert/skydemon-connect/internal/geonames"
	"github.com/saschagrunert/skydemon-connect/internal/places"
)

// geoNamesLine is a line as GeoNames writes one, of 19 columns.
func geoNamesLine(name, ascii, lat, lon string) string {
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
		geoNamesLine("Testhausen", "Testhausen", "50.12345", "8.54321"),
		geoNamesLine("Mühlwiese", "Muehlwiese", "50.2", "8.6"),
		// Another script: the ASCII name makes the ident.
		geoNamesLine("Тестово", "Testovo", "42.7", "23.3"),
		geoNamesLine(long, long, "50.3", "8.7"),
		geoNamesLine("Zeilen\x01bruch", "", "-33.9", "151.2"),
		// Not places.
		"",
		"1\tKurz",
		geoNamesLine("Nordwärts", "", "90.5", "8"),
		geoNamesLine("Ostwärts", "", "50", "181"),
		geoNamesLine("Keinort", "", "x", "8"),
		geoNamesLine("", "", "50", "8"),
	}
	writeZip(t, input, "cities500.txt", strings.Join(lines, "\n")+"\n",
		time.Date(2026, 11, 29, 4, 35, 0, 0, time.UTC))

	got, err := run(input, out, nil)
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

	// The file is the one places.Encode makes, byte for byte, as the
	// release's is the same of the same download each time.
	dump, err := geonames.ReadZip(input, "cities500")
	if err != nil {
		t.Fatal(err)
	}

	file, _, err := places.Encode(dump.Origin, dump.Places)
	if err != nil {
		t.Fatal(err)
	}

	b, err := os.ReadFile(out)
	if err != nil || !bytes.Equal(b, file) {
		t.Errorf("not the file places.Encode makes: %v", err)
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
		near := p.Within(want.lat, want.lon, 1, nil)
		if len(near) != 1 || near[0].Name != want.name || near[0].Country != "QQ" ||
			near[0].M > 0.01 {
			t.Errorf("%f, %f: %+v", want.lat, want.lon, near)
		}
	}
}

// The release workflow reads the SHA-256 of the GeoNames download, which
// its notes and SBOM give, from genplaces' line in the build's log with
// sed -nE 's/<re>/\1/p': the line keeps the form that <re> takes.
func TestSummaryReleaseReads(t *testing.T) {
	t.Parallel()

	workflow := filepath.Join("..", "..", "..", ".github", "workflows", "release.yml")

	b, err := os.ReadFile(workflow)
	if err != nil {
		t.Fatal(err)
	}

	sed := regexp.MustCompile(`sed -nE 's/(\^genplaces: [^/]*)/\\1/p'`).FindSubmatch(b)
	if sed == nil {
		t.Fatalf("%s reads no genplaces line with sed -nE 's/^genplaces: .../\\1/p'", workflow)
	}

	reads, err := regexp.Compile(string(sed[1]))
	if err != nil {
		t.Fatal(err)
	}

	sha := strings.Repeat("0a", sha256.Size)
	line := made{
		origin: places.Origin{Source: "GeoNames cities500", Date: "2026-11-29", SHA256: sha},
		places: 230000, skipped: 12,
	}.summary()

	got := reads.FindStringSubmatch(line)
	if len(got) != 2 || got[1] != sha {
		t.Errorf("%s takes %q of %q, want %s", workflow, got, line, sha)
	}
}

// A zip without its text, or without places, makes no file.
func TestRunFails(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	out := filepath.Join(dir, "places.bin.gz")

	other := filepath.Join(dir, "cities500.zip")
	writeZip(t, other, "readme.txt", "no places", time.Now())

	_, err := run(other, out, nil)
	if !errors.Is(err, geonames.ErrNoText) {
		t.Errorf("no text: %v", err)
	}

	empty := filepath.Join(dir, "cities1000.zip")
	writeZip(t, empty, "cities1000.txt", "1\tKurz\n", time.Now())

	_, err = run(empty, out, nil)
	if !errors.Is(err, errNoPlaces) {
		t.Errorf("no places: %v", err)
	}

	_, err = run(filepath.Join(dir, "missing.zip"), out, nil)
	if err == nil {
		t.Error("no error without the zip")
	}

	// The world has more places than a country, and each is in one.
	few := filepath.Join(dir, "few", "cities500.zip")

	err = os.Mkdir(filepath.Dir(few), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	writeZip(t, few, "cities500.txt", strings.Replace(
		geoNamesLine("Testhausen", "", "50", "8"), "QQ", "", 1)+"\n", time.Now())

	_, err = run(few, out, leastOf("cities500"))
	if !errors.Is(err, enough.ErrTooFew) {
		t.Errorf("too few: %v", err)
	}

	_, err = run(few, out, map[string]int{allPlaces: 1, withCountry: 1})
	if !errors.Is(err, enough.ErrTooFew) || !strings.HasSuffix(err.Error(),
		": 0 places with a country, not 1") {
		t.Errorf("no country: %v", err)
	}

	if leastOf("AT") != nil {
		t.Error("a country has a least")
	}

	_, err = os.Stat(out)
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("a file was made: %v", err)
	}
}
