//go:build windows

package exexml

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"
)

// The short name of a folder with a Polish name is the same folder: its
// own name in ASCII where its volume makes short names, else as it is.
// The folders above may get short names either way.
func TestShortPath(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "Łukasz Kowalski")

	err := os.Mkdir(dir, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	short, err := shortPath(dir)
	if err != nil {
		t.Fatal(err)
	}

	base := filepath.Base(short)

	ascii := !strings.ContainsFunc(base, func(r rune) bool { return r >= utf8.RuneSelf })
	if base != filepath.Base(dir) && !ascii {
		t.Errorf("short name %q of %q", short, dir)
	}

	a, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}

	b, err := os.Stat(short)
	if err != nil || !os.SameFile(a, b) {
		t.Errorf("%q isn't %q: %v", short, dir, err)
	}

	_, err = shortPath(filepath.Join(dir, "missing"))
	if err == nil {
		t.Error("a short name of a file that isn't there")
	}
}
