//go:build !windows

package fileio

import (
	"fmt"
	"os"
)

// HoldDir checks that the folder at path is one, itself, not a link to
// one, which is an error that is ErrNotDir, as on Windows; it has no
// folder to hold open against a move elsewhere, and release does
// nothing.
func HoldDir(path string) (func(), error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, fmt.Errorf("hold %s: %w", path, err)
	}

	if !info.IsDir() {
		return nil, fmt.Errorf("%s %w", path, ErrNotDir)
	}

	return func() {}, nil
}
