package pln

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// defaultName names the file of a route without a name.
	defaultName = "SkyDemon route"
	// badRunes can't be in a Windows file's name.
	badRunes = `<>:"/\|?*`
	// maxName is the longest name of a file, in UTF-16 units on Windows,
	// in bytes elsewhere. maxBase leaves room in it for fileio's copy's
	// suffix, " (99)", Ext and the suffix of fileio's new file: in bytes,
	// which are at least as many as UTF-16 units.
	maxName = 255
	maxBase = maxName - fileio.MaxCopySuffix - len(Ext) - fileio.MaxTempSuffix
)

// FileBase is the name of a route's plan without its extension: the
// route's, as SkyDemon names it after its file, with what a Windows file's
// name can't hold, e.g. a slash, as "_", cut to maxBase bytes at a
// character, and without the dots and spaces Windows drops at its end;
// one of the reserved names gets a "_" before it; defaultName for none.
func FileBase(name string) string {
	base := strings.Map(func(r rune) rune {
		if r < ' ' || r == 0x7f || strings.ContainsRune(badRunes, r) {
			return '_'
		}

		return r
	}, name)

	for len(base) > maxBase {
		_, size := utf8.DecodeLastRuneInString(base)
		base = base[:len(base)-size]
	}

	base = strings.TrimRight(strings.TrimSpace(base), ". ")

	device, _, _ := strings.Cut(base, ".")

	switch {
	case base == "":
		return defaultName
	case fileio.Reserved(strings.TrimRight(device, " ")):
		return "_" + base
	}

	return base
}

// Save writes data into the folder dir as base.pln, and returns the file's
// name. A file is never replaced: one of that name that holds other
// data, e.g. a plan saved in the sim, or one changed since, keeps it, and
// data goes into "base (2).pln", "base (3).pln" and so on, the first
// free one. Where any of these holds data already, also one after a
// free name, e.g. one deleted since, that is the file, left as it is, so
// that saving the same route twice makes no copy; so is a file of data
// that another save made in the moment before this one's.
func Save(dir, base string, data []byte) (string, error) {
	return save(dir, base, data, func(string) {})
}

// save is Save, calling before as a file is about to be written at path:
// a test's, to make one there meanwhile.
func save(dir, base string, data []byte, before func(path string)) (string, error) {
	names := slices.Collect(fileio.Copies(base, Ext))

	for _, name := range names {
		if holds(filepath.Join(dir, name), data) {
			return name, nil
		}
	}

	// Written once, for each name tried.
	f, err := fileio.NewTemp(filepath.Join(dir, names[0]), data)
	if err != nil {
		return "", fmt.Errorf("save %s: %w", names[0], err)
	}

	defer f.Remove()

	for _, name := range names {
		path := filepath.Join(dir, name)

		before(path)

		err := f.PlaceAt(path)

		switch {
		case errors.Is(err, fs.ErrExist):
			if holds(path, data) {
				return name, nil
			}

			continue
		case err != nil:
			return "", fmt.Errorf("save %s: %w", name, err)
		}

		return name, nil
	}

	return "", fmt.Errorf("%w for %s: delete old plans in %s", fileio.ErrNoFreeName, base, dir)
}

// holds reports whether the file at path holds data: not for a file that
// can't be read, which is left alone.
func holds(path string, data []byte) bool {
	b, err := fileio.ReadFileAtMost(path, int64(len(data)))

	return err == nil && bytes.Equal(b, data)
}
