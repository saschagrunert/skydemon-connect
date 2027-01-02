package tiles_test

import (
	"encoding/binary"
	"errors"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/terrain"
	"github.com/saschagrunert/skydemon-connect/internal/tiles"
)

const magic = "SDCTEST\x01"

// A file is read as it was written, gzipped or not.
func TestThereAndBack(t *testing.T) {
	t.Parallel()

	corner := terrain.Corner{Lat: -20, Lon: 160}
	raw := tiles.Text(binary.AppendVarint(tiles.Start(magic, corner), -7), "Köln")

	zipped, err := tiles.Zip(raw)
	if err != nil {
		t.Fatal(err)
	}

	for name, data := range map[string][]byte{"gzipped": zipped, "not": raw} {
		got, file, err := tiles.Open(magic, data)
		if err != nil || got != corner {
			t.Fatalf("%s: %v, %v", name, got, err)
		}

		if n, text := file.Number(), file.Text(); n != -7 || text != "Köln" || file.End() != nil {
			t.Errorf("%s: %d, %q, %v", name, n, text, file.End())
		}
	}
}

func TestDamaged(t *testing.T) {
	t.Parallel()

	start := tiles.Start(magic, terrain.Corner{Lat: 40, Lon: 0})

	other, err := tiles.Zip([]byte("SDCOTHER\x01\x02\x00"))
	if err != nil {
		t.Fatal(err)
	}

	cut, err := tiles.Zip(start)
	if err != nil {
		t.Fatal(err)
	}

	for name, data := range map[string][]byte{
		"none": nil, "another": other, "cut off": cut[:len(cut)-9], "no corner": []byte(magic),
	} {
		_, _, err := tiles.Open(magic, data)
		if err == nil {
			t.Errorf("%s: opened", name)
		}
	}

	for name, read := range map[string]func(*tiles.Reader){
		"more than it has":   func(r *tiles.Reader) { r.Bytes(4) },
		"a list too long":    func(r *tiles.Reader) { r.Count() },
		"no number":          func(r *tiles.Reader) { r.Bytes(2); r.Number() },
		"less than it has":   func(r *tiles.Reader) { r.Bytes(1) },
		"a number too large": func(r *tiles.Reader) { r.Number() },
	} {
		rest := []byte{0x7f, 0x80, 0x80}
		if name == "a number too large" {
			rest = binary.AppendVarint(nil, 1<<40)
		}

		_, file, err := tiles.Open(magic, append(slices.Clip(start), rest...))
		if err != nil {
			t.Fatal(err)
		}

		read(file)

		err = file.End()
		if !errors.Is(err, tiles.ErrFormat) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// After an error there is nothing more to read, and it stays the one told.
func TestFail(t *testing.T) {
	t.Parallel()

	_, file, err := tiles.Open(magic,
		append(tiles.Start(magic, terrain.Corner{Lat: 0, Lon: 0}), 2, 2, 2))
	if err != nil || file.Number() != 1 || file.Failed() {
		t.Fatalf("%v, %v", err, file.End())
	}

	file.Fail(tiles.ErrValue)

	if n := file.Number() + file.Count() + len(file.Text()); n != 0 || !file.Failed() ||
		!errors.Is(file.End(), tiles.ErrValue) {
		t.Errorf("%d, %v", n, file.End())
	}
}
