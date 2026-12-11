//go:build windows

package win

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

// The procedures of the paths, the connections' sessions and the watch
// exist: NewProc only looks a name up on the first call.
func TestPathProcsExist(t *testing.T) {
	t.Parallel()

	for _, p := range []*syscall.LazyProc{
		procGetFinalPathNameByHandleW, procGetExtendedTCPTable, procProcessIDToSessionID,
		procCreateEventW, procSetEvent, procWaitForMultipleObjects,
	} {
		err := p.Find()
		if err != nil {
			t.Error(err)
		}
	}
}

// A folder's short name leads back to its long one, and an open file's
// final path is its own; a path that isn't there has no name.
func TestPaths(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "A folder with a long name")

	err := os.Mkdir(dir, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	short, err := ShortPath(dir)
	if err != nil {
		t.Fatal(err)
	}

	// The temporary folder may be a short name itself, e.g.
	// C:\Users\RUNNER~1\..., which LongPath leads back too.
	want, err := LongPath(dir)
	if err != nil {
		t.Fatal(err)
	}

	long, err := LongPath(short)
	if err != nil || !strings.EqualFold(long, want) ||
		filepath.Base(long) != "A folder with a long name" {
		t.Errorf("long name of %s: %s, %v; want %s", short, long, err, want)
	}

	_, err = LongPath(filepath.Join(dir, "missing"))
	if err == nil {
		t.Error("a missing path's long name")
	}

	f, err := os.Open(dir)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = f.Close() }()

	base := strings.ToLower(filepath.Base(dir))

	final, err := FinalPath(syscall.Handle(f.Fd()))
	if err != nil || !strings.HasSuffix(strings.ToLower(final), base) {
		t.Errorf("final path %s, %v", final, err)
	}

	calls := 0

	_, err = utf16Call(func(buf []uint16) (uint32, error) {
		calls++

		return uint32(len(buf) + 1), nil
	})
	if !errors.Is(err, errPathKeepsGrowing) || calls != maxPathTries {
		t.Errorf("growing: %v after %d calls", err, calls)
	}
}
