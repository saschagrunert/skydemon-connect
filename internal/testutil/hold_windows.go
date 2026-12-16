//go:build windows

package testutil

import (
	"os"
	"sync"
	"syscall"
	"testing"
	"unsafe"
)

// lockWhole are LockFileEx's flags LOCKFILE_EXCLUSIVE_LOCK and
// LOCKFILE_FAIL_IMMEDIATELY, and allBytes either half of the length of a
// lock of any file's bytes.
const (
	lockWhole = 0x2 | 0x1
	allBytes  = 0xFFFFFFFF
)

// Hold keeps the file at path, which must not be empty, from being read
// until the function returned is called, or the test ends: its bytes are
// locked, as another program may have them, so that a read of them is
// ERROR_LOCK_VIOLATION. Not by a handle that shares nothing: on GitHub's
// Windows runners the file was read all the same.
func Hold(tb testing.TB, path string) func() {
	tb.Helper()

	f, err := os.Open(path)
	if err != nil {
		tb.Fatal(err)
	}

	letGo := sync.OnceFunc(func() { _ = f.Close() })
	tb.Cleanup(letGo)

	lock := syscall.NewLazyDLL("kernel32.dll").NewProc("LockFileEx")

	var at syscall.Overlapped

	ok, _, err := lock.Call(f.Fd(), lockWhole, 0, allBytes, allBytes,
		uintptr(unsafe.Pointer(&at)))
	if ok == 0 {
		tb.Fatalf("lock %s: %v", path, err)
	}

	_, err = os.ReadFile(path)
	if err == nil {
		tb.Fatalf("%s is read though locked", path)
	}

	return letGo
}
