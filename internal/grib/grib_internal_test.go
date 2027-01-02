package grib

import (
	"encoding/binary"
	"errors"
	"math"
	"os"
	"slices"
	"testing"
)

// made is what testdata/made.grib2 has at i, which ecCodes packed: each way
// that CCSDS has to pack a block of 32, among them runs of blocks that are the
// same as the one before, up to the end of a segment of 64.
func made(i int) float32 {
	const size = 32

	switch block := i / size; block {
	case 10:
		return float32((i*40503 + 12345) % 65536)
	case 11:
		return float32(300 + i%2)
	case 12:
		// A few that differ by one, which pairs are for.
		return 300 + only(i%16 == 0, 1)
	case 13, 14, 15, 16, 17, 18, 19, 20:
		return float32(300 + (i*i)%(1<<(block-9)))
	case 22:
		return 300 + only(i%size == 5, 12)
	case 64, 65, 66, 67, 68, 69, 70:
		return float32(1000 + (i%size)*(block-60)*10)
	case 72, 75, 76, 80, 81, 82:
		return 7
	case 129:
		return float32(65535 - i%3)
	case 130:
		return float32((i * 7) % 11)
	default:
		return 300
	}
}

// only is value, or 0.
func only(is bool, value float32) float32 {
	if is {
		return value
	}

	return 0
}

const (
	madeCells = 4450
	// The first cell without a value, and how far apart they are.
	madeGap, madeGaps = 4100, 97
)

func file(t *testing.T, name string) []byte {
	t.Helper()

	data, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}

	return data
}

// at is where a section of a message begins.
func at(t *testing.T, data []byte, section byte) int {
	t.Helper()

	for i := headSize; i < len(data)-endSize; i += int(binary.BigEndian.Uint32(data[i:])) {
		if data[i+4] == section {
			return i
		}
	}

	t.Fatalf("no section %d", section)

	return 0
}

func TestRead(t *testing.T) {
	t.Parallel()

	got, err := Read(file(t, "made.grib2"))
	if err != nil {
		t.Fatal(err)
	}

	if len(got) != madeCells {
		t.Fatalf("%d cells, want %d", len(got), madeCells)
	}

	for i, one := range got {
		if i >= madeGap && (i-madeGap)%madeGaps == 0 {
			if !math.IsNaN(float64(one)) {
				t.Errorf("cell %d: %v, want none", i, one)
			}

			continue
		}

		if one != made(i) {
			t.Fatalf("cell %d: %v, want %v", i, one, made(i))
		}
	}
}

// A field that is the same everywhere has no samples at all.
func TestReadSame(t *testing.T) {
	t.Parallel()

	got, err := Read(file(t, "same.grib2"))
	if err != nil {
		t.Fatal(err)
	}

	if want := slices.Repeat([]float32{7.5}, 50); !slices.Equal(got, want) {
		t.Errorf("got %v", got)
	}
}

// The samples are scaled: by 2 to the power of -3 and 10 to that of 1, from -4
// on, which the decimal one divides, too.
func TestReadScaled(t *testing.T) {
	t.Parallel()

	data := file(t, "made.grib2")
	order := binary.BigEndian
	s := data[at(t, data, packing):]
	order.PutUint32(s[11:], math.Float32bits(-4))
	order.PutUint16(s[15:], 1<<15|3)
	order.PutUint16(s[17:], 1)

	got, err := Read(data)
	if err != nil {
		t.Fatal(err)
	}

	if want := float32((300.0/8 - 4) / 10); got[0] != want {
		t.Errorf("got %v, want %v", got[0], want)
	}
}

// What is no whole message, or one packed otherwise, is refused.
func TestReadRefused(t *testing.T) {
	t.Parallel()

	order := binary.BigEndian
	// with changes a byte of a section.
	with := func(section byte, offset int, to byte) func(*testing.T, []byte) []byte {
		return func(t *testing.T, data []byte) []byte {
			t.Helper()

			data[at(t, data, section)+offset] = to

			return data
		}
	}
	tests := map[string]struct {
		change func(*testing.T, []byte) []byte
		want   error
	}{
		"nothing": {func(*testing.T, []byte) []byte { return nil }, ErrFormat},
		"no end": {func(_ *testing.T, data []byte) []byte {
			return data[:len(data)-1]
		}, ErrFormat},
		"first format": {func(_ *testing.T, data []byte) []byte {
			data[7] = 1

			return data
		}, ErrFormat},
		"a section beyond the end": {
			with(values, 0, 0x7f), ErrFormat,
		},
		"a section of nothing": {func(t *testing.T, data []byte) []byte {
			t.Helper()
			order.PutUint32(data[at(t, data, packing):], 0)

			return data
		}, ErrFormat},
		"values that don't end": {func(t *testing.T, data []byte) []byte {
			t.Helper()
			clear(data[at(t, data, values)+sectionHead : len(data)-endSize])

			return data
		}, ErrFormat},
		"no packing":        {with(packing, 4, 9), ErrFormat},
		"no grid":           {with(grid, 4, 9), ErrFormat},
		"another grid":      {with(grid, 9, 9), ErrFormat},
		"no bitmap":         {with(bitmap, 4, 9), ErrFormat},
		"no values":         {with(values, 4, 9), ErrFormat},
		"another packing":   {with(packing, 10, 3), ErrPacking},
		"another bitmap":    {with(bitmap, 5, 1), ErrPacking},
		"8 bits":            {with(packing, 19, 8), ErrPacking},
		"24 bits":           {with(packing, 19, 24), ErrPacking},
		"other flags":       {with(packing, 21, 0), ErrPacking},
		"blocks of nothing": {with(packing, 22, 0), ErrPacking},
		"too many cells":    {with(packing, 5, 0x7f), ErrFormat},
		// The bitmap has fewer, and the data ends before.
		"more cells":  {with(packing, 7, 0x12), ErrFormat},
		"fewer cells": {with(packing, 7, 0x10), ErrFormat},
	}

	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			_, err := Read(test.change(t, file(t, "made.grib2")))
			if !errors.Is(err, test.want) {
				t.Errorf("got %v, want %v", err, test.want)
			}
		})
	}
}

// Nothing that DWD, or whoever is in its place, could send makes it panic or
// take for ever.
func FuzzRead(f *testing.F) {
	for _, name := range []string{"made.grib2", "same.grib2"} {
		data, err := os.ReadFile("testdata/" + name)
		if err != nil {
			f.Fatal(err)
		}

		f.Add(data)
	}

	f.Fuzz(func(_ *testing.T, data []byte) { _, _ = Read(data) })
}
