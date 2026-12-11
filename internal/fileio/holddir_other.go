//go:build !windows

package fileio

import (
	"errors"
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

// same returns ErrNotDir unless root, opened by path, is the folder
// looked at.
func (d *heldDir) same(root *os.Root) error {
	info, err := root.Stat(".")
	if err != nil || !os.SameFile(info, d.info) {
		return ErrNotDir
	}

	return nil
}

// placeHeld puts the new file tmp at name in h's folder, unless there
// is a file, as placeNew does by path, but through h's root: linked
// there, which fails if name exists; where the file system can't link,
// e.g. FAT, name is looked at once more and, if it surely holds nothing,
// tmp renamed to it.
func placeHeld(h *Held, tmp, name string) error {
	err := h.root.Link(tmp, name)
	if err == nil || errors.Is(err, fs.ErrExist) {
		return err
	}

	return renameIfFree(tmp, name, h.root.Lstat, h.root.Rename)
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
