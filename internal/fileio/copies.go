package fileio

import (
	"errors"
	"fmt"
	"io/fs"
	"iter"
	"path/filepath"
)

const (
	// maxCopies bounds the names Copies yields, "base (99).ext" the last.
	maxCopies = 99
	// copySuffix is what Copies puts between base and ext, of a number,
	// numberSuffix what Numbered puts.
	copySuffix   = " (%d)"
	numberSuffix = " %d"
	// MaxCopySuffix is the longest copySuffix Copies puts between base
	// and ext, " (99)", for a caller to leave room for in a name.
	MaxCopySuffix = len(" (99)")
)

// ErrNoFreeName is every name Copies yields taken.
var ErrNoFreeName = errors.New("no free file name")

// Copies yields the names to try for a file that mustn't replace another,
// in turn: "base.ext", "base (2).ext", "base (3).ext" and so on up to
// "base (99).ext". A caller that found none free returns ErrNoFreeName.
func Copies(base, ext string) iter.Seq[string] { return copies(base, ext, copySuffix) }

// Numbered is Copies with the number after a space, "base 2.ext", for a
// base that ends in parentheses of its own, e.g. SkyDemon's aircraft's
// "Cessna 172S (D-EXXX)": "Cessna 172S (D-EXXX) 2.aircraft". Its suffix is
// no longer than MaxCopySuffix.
func Numbered(base, ext string) iter.Seq[string] { return copies(base, ext, numberSuffix) }

// copies is Copies with suffix, of a number, between base and ext.
func copies(base, ext, suffix string) iter.Seq[string] {
	return func(yield func(string) bool) {
		if !yield(base + ext) {
			return
		}

		for n := 2; n <= maxCopies; n++ {
			if !yield(base + fmt.Sprintf(suffix, n) + ext) {
				return
			}
		}
	}
}

// SaveFirstFree writes data into dir under the first of names, e.g.
// Copies', that is free, and returns that name: as WriteNew does, never
// over a file, also one made meanwhile by another program, but where
// same, unless nil, tells that the file at a name holds data already,
// e.g. of a save just before, that is the name, and the file is left as
// it is. data is written once, to a new file named after the first name,
// synced, for each name tried; written, unless nil, is called once it is
// there, before any name is tried, and its error ends the save, e.g. a
// check of dir that the new file in it settles. An error names the name
// it is of; none free is ErrNoFreeName.
func SaveFirstFree(
	dir string,
	names iter.Seq[string],
	data []byte,
	same func(path string) bool,
	written func() error,
) (string, error) {
	var f *staged

	defer func() {
		if f != nil {
			f.remove()
		}
	}()

	return firstFree(dir, names, func(path string) (bool, error) {
		if f == nil {
			var err error

			f, err = newStaged(path, data)
			if err == nil && written != nil {
				err = written()
			}

			if err != nil {
				return false, err
			}
		}

		return f.tryAt(path, same)
	})
}

// firstFree tries names in dir in turn with try, which reports whether
// it took path, e.g. as tryAt does, and returns the first name it took.
// An error of try ends it, with the name; none taken is ErrNoFreeName.
func firstFree(
	dir string,
	names iter.Seq[string],
	try func(path string) (bool, error),
) (string, error) {
	for name := range names {
		took, err := try(filepath.Join(dir, name))

		switch {
		case err != nil:
			return "", fmt.Errorf("%s: %w", name, err)
		case took:
			return name, nil
		}
	}

	return "", ErrNoFreeName
}

// tryAt is placeAt for firstFree: it reports whether f is at path now,
// or same, unless nil, tells that the file there holds the same already,
// e.g. of a save just before: false for any other file there, which
// placeAt never replaces.
func (f *staged) tryAt(path string, same func(path string) bool) (bool, error) {
	err := f.placeAt(path)

	switch {
	case errors.Is(err, fs.ErrExist):
		return same != nil && same(path), nil
	case err != nil:
		return false, err
	}

	return true, nil
}
