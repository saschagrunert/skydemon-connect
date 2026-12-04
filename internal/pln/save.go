package pln

import (
	"bytes"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// defaultName names the file of a route without a name.
	defaultName = "SkyDemon route"
	// maxName is the longest name of a file, in UTF-16 units on Windows,
	// in bytes elsewhere. maxBase leaves room in it for fileio's copy's
	// suffix, " (99)", Ext and the suffix of fileio's new file: in bytes,
	// which are at least as many as UTF-16 units.
	maxName = 255
	maxBase = maxName - fileio.MaxCopySuffix - len(Ext) - fileio.MaxTempSuffix
)

// FileBase is the name of a route's plan without its extension: the
// route's, as SkyDemon names it after its file, as a Windows file's name
// can hold it, see fileio.SafeName, cut to maxBase bytes at a character,
// and without the dots and spaces Windows drops at its end; defaultName
// for none. It is cleaned first: a byte that isn't UTF-8 becomes U+FFFD,
// of three.
func FileBase(name string) string {
	base := fileio.SafeName(name)
	for len(base) > maxBase {
		_, size := utf8.DecodeLastRuneInString(base)
		base = base[:len(base)-size]
	}

	base = strings.TrimRight(base, ". ")
	if base == "" {
		return defaultName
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

	name, err := fileio.FirstFree(dir, slices.Values(names), func(path string) (bool, error) {
		before(path)

		return f.TryAt(path, func(path string) bool { return holds(path, data) })
	})

	switch {
	case errors.Is(err, fileio.ErrNoFreeName):
		return "", fmt.Errorf("%w for %s: delete old plans in %s", err, base, dir)
	case err != nil:
		return "", fmt.Errorf("save %w", err)
	}

	return name, nil
}

// holds reports whether the file at path holds data: not for a file that
// can't be read, which is left alone.
func holds(path string, data []byte) bool {
	b, err := fileio.ReadFileAtMost(path, int64(len(data)))

	return err == nil && bytes.Equal(b, data)
}
