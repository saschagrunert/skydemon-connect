// Package zipname checks the names of a zip's entries for Windows, where
// SkyDemonConnect's zip is extracted: by make bundle's zipfiles as it
// writes the zip, and by the update as it extracts one.
package zipname

import (
	"io/fs"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// Valid reports whether name, of a zip's entry, with forward slashes, is
// one Windows extracts where it says: relative, without . or .. elements
// or a backslash, which Windows takes for a folder's, nor characters or
// names Windows refuses, see windowsName.
func Valid(name string) bool {
	return fs.ValidPath(name) && name != "." && !strings.Contains(name, `\`) &&
		filepath.IsLocal(filepath.FromSlash(name)) && windowsName(name)
}

// windowsName reports whether Windows can extract the zip's entry name,
// which the zip is for, also when it is made on another system: without
// a drive or stream's ":", other characters Windows refuses, an element
// named as a device, e.g. NUL or com1.txt, or one ending in a dot or a
// space, which Windows drops.
func windowsName(name string) bool {
	if strings.ContainsFunc(name, func(r rune) bool {
		return r < ' ' || strings.ContainsRune(`:*?"<>|`, r)
	}) {
		return false
	}

	for elem := range strings.SplitSeq(name, "/") {
		if strings.HasSuffix(elem, ".") || strings.HasSuffix(elem, " ") {
			return false
		}

		base, _, _ := strings.Cut(elem, ".")
		if fileio.Reserved(strings.TrimRight(base, " ")) {
			return false
		}
	}

	return true
}

// Taken holds the names in a zip, and their folders', in upper case:
// Windows' file names ignore case, so that README.md and readme.md would
// be extracted into one file, and a file docs can't be beside a folder
// docs. NTFS compares names upper-cased, by a table of one character for
// each, as strings.ToUpper does: in lower case, ς.txt and σ.txt would
// differ, where both are Σ.TXT to NTFS. A name strings.ToUpper folds and
// NTFS doesn't, e.g. one outside the BMP, is refused rather than let
// through.
type Taken struct{ files, folders map[string]bool }

// NewTaken returns a Taken that holds no name yet.
func NewTaken() *Taken { return &Taken{files: map[string]bool{}, folders: map[string]bool{}} }

// Add takes name, a file's, and reports whether it and its folders were
// free.
func (t *Taken) Add(name string) bool {
	key := strings.ToUpper(name)
	if t.files[key] || t.folders[key] {
		return false
	}

	var folders []string

	for i, r := range key {
		if r == '/' {
			folders = append(folders, key[:i])
		}
	}

	for _, folder := range folders {
		if t.files[folder] {
			return false
		}
	}

	t.files[key] = true

	for _, folder := range folders {
		t.folders[folder] = true
	}

	return true
}
