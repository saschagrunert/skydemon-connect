// Package zipname checks the names of a zip's entries for Windows, where
// SkyDemonConnect's zip is extracted: by make bundle's zipfiles as it
// writes the zip, and by the update as it extracts one.
package zipname

import (
	"io/fs"
	"path/filepath"
	"strings"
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
		if reserved(strings.TrimRight(base, " ")) {
			return false
		}
	}

	return true
}

// reserved reports whether base, a name without its extension, is a
// device's on Windows, in any case: COM and LPT go with 1 to 9, and with
// the superscript digits 1 to 3, which Windows takes for them too.
func reserved(base string) bool {
	switch base = strings.ToUpper(base); base {
	case "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$":
		return true
	}

	n, ok := strings.CutPrefix(base, "COM")
	if !ok {
		n, ok = strings.CutPrefix(base, "LPT")
	}

	return ok && ((len(n) == 1 && n[0] >= '1' && n[0] <= '9') ||
		n == "¹" || n == "²" || n == "³")
}

// Taken holds the names in a zip, and their folders', in lower case:
// Windows' file names ignore case, so that README.md and readme.md would
// be extracted into one file, and a file docs can't be beside a folder
// docs.
type Taken struct{ files, folders map[string]bool }

// NewTaken returns a Taken that holds no name yet.
func NewTaken() *Taken { return &Taken{files: map[string]bool{}, folders: map[string]bool{}} }

// Add takes name, a file's, and reports whether it and its folders were
// free.
func (t *Taken) Add(name string) bool {
	key := strings.ToLower(name)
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
