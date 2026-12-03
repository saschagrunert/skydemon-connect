package fileio

import (
	"errors"
	"fmt"
	"iter"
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
