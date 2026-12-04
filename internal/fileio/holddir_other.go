//go:build !windows

package fileio

import (
	"fmt"
	"io/fs"
	"os"
)

// heldDir is a folder Hold checked: one, itself, not a link to one,
// which is an error that is ErrNotDir, as on Windows. There is no folder
// to hold open against a move elsewhere, and release does nothing; still
// looks again, by path.
type heldDir struct {
	path string
	info fs.FileInfo
}

func holdDir(path string) (*heldDir, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, fmt.Errorf("hold %s: %w", path, err)
	}

	if !info.IsDir() {
		return nil, fmt.Errorf("%s %w", path, ErrNotDir)
	}

	return &heldDir{path: path, info: info}, nil
}

func (*heldDir) release() {}

// still returns ErrNotDir if path is no longer the folder looked at.
func (d *heldDir) still() error {
	info, err := os.Lstat(d.path)
	if err != nil || !info.IsDir() || !os.SameFile(info, d.info) {
		return ErrNotDir
	}

	return nil
}

// IsLink reports whether the file or folder at path, itself, is a link
// to another, e.g. a symbolic link.
func IsLink(path string) (bool, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return false, err
	}

	return info.Mode()&fs.ModeSymlink != 0, nil
}
