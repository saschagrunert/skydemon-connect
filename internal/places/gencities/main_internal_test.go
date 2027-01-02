package main

import (
	"archive/zip"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// line is one of GeoNames', made up.
func line(name, lat, lon, code, people string) string {
	cols := make([]string, 19)
	cols[colName], cols[colLat], cols[colLon] = name, lat, lon
	cols[colCode], cols[colPeople] = code, people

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

	file := filepath.Join(t.TempDir(), "cities.txt")
	from := dump(t, text,
		line("Third", "50.5", "7.9", "PPL", "20000"),
		line("Second", "50.1", "7.1", "PPLA", "30000"),
		line("Largest", "50.934", "7.006", "PPLC", "900000"),
		line("Section", "50.5", "7.5", "PPLX", "500000"),
		line("Beside", "50.5", "8.1", "PPL", "10000"),
		line("South", "-0.5", "-0.25", "PPL", "40000"),
		line("Small", "60.5", "8.1", "PPL", "9999"),
		line("Nowhere", "97.5", "8.1", "PPL", "90000"),
		line("", "61.5", "8.1", "PPL", "90000"),
		line("Unknown", "62.5", "8.1", "PPL", ""),
		"cut off\n")

	count, err := run(from, file)
	if err != nil || count != 4 {
		t.Fatalf("%d, %v", count, err)
	}

	got, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}

	want := "Largest\t50.93\t7.01\nSouth\t-0.50\t-0.25\nSecond\t50.10\t7.10\nBeside\t50.50\t8.10\n"
	if string(got) != want {
		t.Errorf("%q", got)
	}
}

func TestRunRefuses(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		path string
		want error
	}{
		"no file":      {filepath.Join(t.TempDir(), "none.zip"), os.ErrNotExist},
		"another file": {dump(t, "AT.txt", line("A", "46", "10", "PPL", "90000")), errNoText},
		"none":         {dump(t, text, line("A", "46", "10", "PPL", "9")), errNone},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			_, err := run(tc.path, filepath.Join(t.TempDir(), "cities.txt"))
			if !errors.Is(err, tc.want) {
				t.Errorf("%v, want %v", err, tc.want)
			}
		})
	}
}
