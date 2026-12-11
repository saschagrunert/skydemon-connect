//go:build !windows

package fileio

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// placeNew puts the new file tmp at path, unless there is a file: linked
// to path, which fails if path exists. Where the file system can't link,
// e.g. FAT, exFAT or some network and synced folders, path is looked at
// once more and, if it surely holds nothing, tmp renamed to it, as Write
// does: a file made in the moment between is replaced, as by Write.
func placeNew(tmp, path string) error { return linkOrRename(tmp, path, os.Link, os.Lstat) }

// linkOrRename is placeNew, with link and lstat os.Link's and os.Lstat's,
// or a test's.
func linkOrRename(
	tmp, path string,
	link func(string, string) error,
	lstat func(string) (fs.FileInfo, error),
) error {
	err := link(tmp, path)

	switch {
	case err == nil:
		return nil
	case errors.Is(err, fs.ErrExist):
		return err
	}

	return renameIfFree(tmp, path, lstat, os.Rename)
}

// renameIfFree renames tmp to path, with rename, where lstat finds
// surely nothing at path: a path that can't be looked at, e.g. denied,
// may hold a file.
func renameIfFree(
	tmp, path string,
	lstat func(string) (fs.FileInfo, error),
	rename func(string, string) error,
) error {
	_, err := lstat(path)

	switch {
	case err == nil:
		return fmt.Errorf("%s: %w", filepath.Base(path), fs.ErrExist)
	case !errors.Is(err, fs.ErrNotExist):
		return err
	}

	return replace(tmp, path, replaceTries, rename, busy, time.Sleep)
}
