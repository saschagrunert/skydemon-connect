package pln

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// maxCopies bounds the names tried, "<name> (99).pln" the last.
	maxCopies = 99
	// defaultName names the file of a route without a name.
	defaultName = "SkyDemon route"
	// badRunes can't be in a Windows file's name.
	badRunes = `<>:"/\|?*`
	// maxName is the longest name of a file, in UTF-16 units on Windows,
	// in bytes elsewhere. maxBase leaves room in it for " (99)", Ext and
	// the suffix of fileio's new file, "." and up to 10 digits and ".tmp":
	// in bytes, which are at least as many as UTF-16 units.
	maxName = 255
	maxBase = maxName - len(" (99)") - len(Ext) - len(".4294967295.tmp")
)

// errNoFreeName: every name up to maxCopies holds another file.
var errNoFreeName = errors.New("no free file name")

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
	case reserved(strings.TrimRight(device, " ")):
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
	names := make([]string, maxCopies)

	for i := range names {
		names[i] = base + Ext
		if i > 0 {
			names[i] = fmt.Sprintf("%s (%d)%s", base, i+1, Ext)
		}

		if holds(filepath.Join(dir, names[i]), data) {
			return names[i], nil
		}
	}

	for _, name := range names {
		path := filepath.Join(dir, name)

		before(path)

		err := fileio.WriteNew(path, data)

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

	return "", fmt.Errorf("%w for %s: delete old plans in %s", errNoFreeName, base, dir)
}

// holds reports whether the file at path holds data: not for a file that
// can't be read, which is left alone.
func holds(path string, data []byte) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, int64(len(data)))

	return err == nil && bytes.Equal(b, data)
}

// reserved reports whether name is one Windows keeps for a device, also
// with an extension, e.g. CON.txt: CON, PRN, AUX, NUL, COM1 to COM9 and
// LPT1 to LPT9, in any case. No file can have it.
func reserved(name string) bool {
	name = strings.ToUpper(name)

	switch name {
	case "CON", "PRN", "AUX", "NUL":
		return true
	}

	const portLen = len("COM1")

	port := strings.HasPrefix(name, "COM") || strings.HasPrefix(name, "LPT")

	return port && len(name) == portLen && name[portLen-1] >= '1' && name[portLen-1] <= '9'
}
