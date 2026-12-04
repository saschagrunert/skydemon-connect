//go:build !windows

package fileio

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

var errNoLinks = errors.New("no links")

// placeWith is writeNew's place by linkOrRename with link and lstat.
func placeWith(
	link func(string, string) error,
	lstat func(string) (fs.FileInfo, error),
) func(string, string) error {
	return func(tmp, path string) error { return linkOrRename(tmp, path, link, lstat) }
}

// A new file is linked, or without links renamed once nothing was found
// there; a file there, also one made just before, is left as it is. No
// new file is left behind.
func TestLinkOrRename(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		link func(string, string) error
	}{
		{"link", os.Link},
		{"no links", func(string, string) error { return errNoLinks }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dir := t.TempDir()
			path := filepath.Join(dir, "route.flightplan")

			err := writeNew(path, []byte("new"), placeWith(tc.link, os.Lstat), nil)
			if err != nil {
				t.Fatal(err)
			}

			err = writeNew(path, []byte("newer"), placeWith(tc.link, os.Lstat), nil)
			if !errors.Is(err, fs.ErrExist) {
				t.Errorf("again: %v", err)
			}

			b, err := os.ReadFile(path)
			if err != nil || string(b) != "new" {
				t.Errorf("file %q, %v", b, err)
			}

			entries, err := os.ReadDir(dir)
			if err != nil || len(entries) != 1 {
				t.Errorf("files %v, %v", entries, err)
			}
		})
	}
}

// Without links, a path that can't be looked at, e.g. denied, isn't
// written: it may hold a file.
func TestLinkOrRenameUnknown(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "route.flightplan")

	err := writeNew(path, []byte("new"), placeWith(
		func(string, string) error { return errNoLinks },
		func(string) (fs.FileInfo, error) { return nil, errOther },
	), nil)
	if !errors.Is(err, errOther) {
		t.Errorf("written: %v", err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 0 {
		t.Errorf("files %v, %v", entries, err)
	}
}
