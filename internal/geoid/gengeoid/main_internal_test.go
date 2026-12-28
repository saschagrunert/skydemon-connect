package main

import (
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

// The table has each whole degree's value, in metres rounded to the
// nearest, of the grid after a header of any length.
func TestTable(t *testing.T) {
	t.Parallel()

	header := []byte("P5\n1440 721\n65535\n")
	pgm := slices.Concat(header, make([]byte, gridBytes))
	set := func(row, col int, v uint16) {
		binary.BigEndian.PutUint16(pgm[len(header)+row*rowBytes+col*valueBytes:], v)
	}

	set(0, 0, 36000)      // 0 m, at 90° N 0° east
	set(0, 1, 60000)      // 15 minutes on, left out
	set(4, 8, 36500)      // 1.5 m, at 89° N 2° east
	set(4, 12, 35800)     // -0.6 m
	set(720, 1436, 64000) // 84 m, at 90° S 359° east

	got := table(pgm)
	if len(got) != rows*cols {
		t.Fatalf("%d bytes, want %d", len(got), rows*cols)
	}

	for _, tc := range []struct {
		row, col int
		want     int8
	}{
		{0, 0, 0},
		{0, 1, -108},
		{1, 2, 2},
		{1, 3, -1},
		{180, 359, 84},
	} {
		if v := int8(got[tc.row*cols+tc.col]); v != tc.want {
			t.Errorf("row %d, col %d: %d m, want %d", tc.row, tc.col, v, tc.want)
		}
	}
}

// Any other file is refused, and nothing written.
func TestRunRefusesOther(t *testing.T) {
	t.Parallel()

	source := filepath.Join(t.TempDir(), "egm96-15.pgm")
	out := filepath.Join(t.TempDir(), "egm96.bin")

	err := os.WriteFile(source, make([]byte, gridBytes), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = run(source, out)
	if !errors.Is(err, errSource) {
		t.Errorf("run = %v, want %v", err, errSource)
	}

	_, err = os.Stat(out)
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("wrote %s: %v", out, err)
	}

	err = run(filepath.Join(t.TempDir(), "none"), out)
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("run without the file = %v", err)
	}
}
