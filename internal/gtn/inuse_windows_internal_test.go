//go:build windows

package gtn

import (
	"errors"
	"syscall"
	"testing"
)

// A GTN folder open in another program for a moment, as a check tells,
// isn't a write refused: the next write asks again, and the tray isn't
// told of a refusal for it. One the check can't tell of otherwise is.
func TestCheckDirInUse(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	_, err := checkDir(dir, func(string) error { return syscall.Errno(32) })
	if err == nil || errors.Is(err, errRefused) {
		t.Errorf("in use: %v", err)
	}

	_, err = checkDir(dir, func(string) error { return syscall.Errno(5) })
	if !errors.Is(err, errRefused) {
		t.Errorf("access denied: %v", err)
	}
}
