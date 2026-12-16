//go:build windows

package fileio

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

func TestBusy(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		err  error
		want bool
	}{
		{syscall.Errno(5), true},  // access denied
		{syscall.Errno(32), true}, // sharing violation
		{syscall.Errno(33), true}, // lock violation
		{syscall.Errno(2), false}, // file not found
		{&os.LinkError{Op: "rename", Old: "a", New: "b", Err: syscall.Errno(32)}, true},
	} {
		if got := busy(tc.err); got != tc.want {
			t.Errorf("busy(%v) = %v", tc.err, got)
		}
	}
}

func TestInUse(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		err  error
		want bool
	}{
		{syscall.Errno(5), false}, // access denied
		{syscall.Errno(32), true}, // sharing violation
		{syscall.Errno(33), true}, // lock violation
		{&os.PathError{Op: "open", Path: "a", Err: syscall.Errno(32)}, true},
	} {
		if got := InUse(tc.err); got != tc.want {
			t.Errorf("InUse(%v) = %v", tc.err, got)
		}
	}
}

// A file another program holds open without sharing, as a virus scanner
// may for a moment, is replaced once it lets go. The other program lets go
// during the first wait, so the test doesn't depend on how long the
// retries take on a slow machine.
func TestReplaceWaitsForBusyFile(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path, tmp := filepath.Join(dir, "exe.xml"), filepath.Join(dir, "exe.xml.new")

	for p, text := range map[string]string{path: "old", tmp: "new"} {
		err := os.WriteFile(p, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		t.Fatal(err)
	}

	h, err := syscall.CreateFile(name, syscall.GENERIC_READ, 0, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatal(err)
	}

	waits := 0
	letGo := func(time.Duration) {
		if waits == 0 {
			_ = syscall.CloseHandle(h)
		}

		waits++
	}

	err = replace(tmp, path, replaceTries, os.Rename, busy, letGo)
	if err != nil || waits == 0 {
		t.Fatalf("replace once the file is free: %v after %d waits", err, waits)
	}

	b, err := os.ReadFile(path)
	if err != nil || string(b) != "new" {
		t.Errorf("file holds %q, %v", b, err)
	}
}

// WhileInUse tries a read of a file another program has open without
// sharing again, until it lets go.
func TestWhileInUseWaits(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "settings.txt")

	err := os.WriteFile(path, []byte("udp=auto"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	letGo := testutil.Hold(t, path)
	calls := 0

	err = WhileInUse(func() error {
		calls++
		if calls == 3 {
			letGo()
		}

		_, err := ReadFileAtMost(path, 16)

		return err
	})
	if err != nil || calls != 3 {
		t.Errorf("%v after %d calls", err, calls)
	}
}
