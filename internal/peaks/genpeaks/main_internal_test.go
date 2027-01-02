package main

import (
	"archive/zip"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/peaks"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// line is one of GeoNames', made up.
func line(name, lat, lon, class, code, height, model string) string {
	cols := make([]string, 19)
	cols[colName], cols[colLat], cols[colLon] = name, lat, lon
	cols[colOthers] = strings.TrimSuffix(strings.Repeat(name+",", len(name)%4), ",")
	cols[colClass], cols[colCode], cols[colHeight], cols[colModel] = class, code, height, model

	return strings.Join(cols, "\t") + "\n"
}

// dump is a zip of a file of lines.
func dump(t *testing.T, name string, lines ...string) string {
	t.Helper()

	path := filepath.Join(t.TempDir(), "dump.zip")

	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}

	zipped := zip.NewWriter(f)

	w, err := zipped.Create(name)
	if err != nil {
		t.Fatal(err)
	}

	_, err = w.Write([]byte(strings.Join(lines, "")))

	err = errors.Join(err, zipped.Close(), f.Close())
	if err != nil {
		t.Fatal(err)
	}

	return path
}

func TestRun(t *testing.T) {
	t.Parallel()

	folder := t.TempDir()
	from := dump(t, text,
		line("Low", "46.51", "10.01", "T", "PK", "2000", "1990"),
		line("High", "46.52", "10.02", "T", "MT", "", "2100"),
		line("Twin", "46.53", "10.03", "T", "PK", "2100", "2100"),
		line("Beside", "46.51", "10.06", "T", "VLC", "1500", "1500"),
		line("Pass", "46.51", "10.01", "T", "PASS", "1800", "1790"),
		line("Feet", "46.91", "10.01", "T", "PK", "6562", "2000"),
		line("No model", "46.96", "10.01", "T", "PK", "2000", "-9999"),
		line("Edge", "46.5", "180", "T", "PK", "1000", "1000"),
		line("Hill", "47.5", "10.01", "T", "HLL", "900", "900"),
		line("Town", "47.5", "10.01", "P", "PPL", "900", "900"),
		line("Mound", "47.5", "10.01", "T", "MT", "150", "150"),
		line("Nowhere", "97.5", "10.01", "T", "MT", "900", "900"),
		line("", "47.5", "10.01", "T", "MT", "900", "900"),
		line("Unknown", "47.5", "10.01", "T", "MT", "", ""),
		"cut off\n")

	told, err := run(from, folder)
	if err != nil || !strings.HasPrefix(told, "genpeaks: 6, ") {
		t.Fatalf("%q, %v", told, err)
	}

	var got []string

	for _, corner := range terrain.Corners() {
		data, err := os.ReadFile(filepath.Join(folder, corner.Name()))
		if err != nil {
			t.Fatal(err)
		}

		_, all, err := peaks.Decode(data)
		if err != nil {
			t.Fatal(err)
		}

		for _, one := range all {
			got = append(got, fmt.Sprintf("%s %s %d %t %d",
				corner.Name(), one.Name, one.Ft, one.IsPass, one.Names))
		}
	}

	want := []string{
		"N40W180.gz Edge 3281 false 0",
		"N40E000.gz Pass 5906 true 0",
		"N40E000.gz High 6890 false 0",
		"N40E000.gz Beside 4921 false 2",
		"N40E000.gz Feet 6562 false 0",
		"N40E000.gz No model 6562 false 0",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("%s", strings.Join(got, "\n"))
	}
}

func TestRunRefuses(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		path string
		want error
	}{
		"no file":      {filepath.Join(t.TempDir(), "none.zip"), os.ErrNotExist},
		"another file": {dump(t, "AT.txt", line("A", "46", "10", "T", "PK", "900", "")), errNoText},
		"no mountain":  {dump(t, text, line("A", "46", "10", "P", "PPL", "900", "")), errNone},
	} {
		_, err := run(tc.path, t.TempDir())
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestNameOf(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]string{ //nolint:gosec // names, no secrets
		"Uffiern, Pass d'":          "Pass d'Uffiern",
		"Terri, Fuorcla dil":        "Fuorcla dil Terri",
		"Fuorcla d' Urezzas":        "Fuorcla d'Urezzas",
		"Portes de l’ Hiver":        "Portes de l’Hiver",
		"Gråhøa,øvre":               "Øvre Gråhøa",
		"Mount White, Makarora":     "Mount White, Makarora",
		"Babylon Hill (historical)": "Babylon Hill",
		"A, B, C":                   "A, B, C",
		"Piz Buin":                  "Piz Buin",
		"Ends,":                     "Ends,",
	} {
		if got := nameOf(name); got != want {
			t.Errorf("%s: %q, want %q", name, got, want)
		}
	}
}
