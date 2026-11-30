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

	// Renamed only where there is surely nothing: a path that can't be
	// looked at, e.g. denied, may hold a file.
	_, err = lstat(path)

	switch {
	case err == nil:
		return fmt.Errorf("%s: %w", filepath.Base(path), fs.ErrExist)
	case !errors.Is(err, fs.ErrNotExist):
		return err
	}

	return replace(tmp, path, replaceTries, os.Rename, busy, time.Sleep)
}

// moveNew moves the file at src to dst, unless there is a file: linked to
// dst as placeNew links, then src removed while it is still that file.
// Not one step, as Windows' moveNew is, which the app runs on: a file put
// at src in the moment between stays, beside dst.
func moveNew(src, dst string) error {
	err := placeNew(src, dst)
	if err != nil {
		return err
	}

	// Renamed, where the file system can't link: src is gone.
	from, err := os.Lstat(src)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}

	to, toErr := os.Lstat(dst)
	if err != nil || toErr != nil || !os.SameFile(from, to) {
		return errors.Join(err, toErr)
	}

	return os.Remove(src)
}
