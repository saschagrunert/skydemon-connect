//go:build windows

package update

import (
	"bytes"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

// helperEnv makes a copy of the test binary, started by
// TestSwapHeldWindows, wait until killed, holding its exe as a running
// program does.
const helperEnv = "SKYDEMON_UPDATE_HELPER"

// copyFile copies from to dst, with tail added: a program or a DLL with
// bytes after its end still runs or loads, and tells the copies apart.
func copyFile(t *testing.T, from, dst, tail string) {
	t.Helper()

	src, err := os.Open(from)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = src.Close() }()

	err = os.MkdirAll(filepath.Dir(dst), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	out, err := os.Create(dst)
	if err == nil {
		_, err = io.Copy(out, src)
	}

	if err == nil {
		_, err = out.WriteString(tail)
	}

	err = errors.Join(err, out.Close())
	if err != nil {
		t.Fatal(err)
	}
}

// startHelper starts exe, a copy of the test binary, which waits, and
// kills it as the test ends; the returned func kills it before.
func startHelper(t *testing.T, exe string) func() {
	t.Helper()

	cmd := exec.CommandContext(t.Context(), exe, "-test.run=^TestSwapHeldWindows$")

	cmd.Env = append(os.Environ(), helperEnv+"=1")

	err := cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	stop := func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	}

	t.Cleanup(stop)

	return stop
}

// endsWith reports whether the file name in dir ends with tail.
func endsWith(t *testing.T, dir, name, tail string) bool {
	t.Helper()

	b, err := os.ReadFile(filepath.Join(dir, name))

	return err == nil && bytes.HasSuffix(b, []byte(tail))
}

// On Windows, the running exe and the DLL it loaded can be renamed, not
// replaced nor deleted: swap moves them aside; restore, with the new exe
// running, moves that aside to put the old one back; removeDiscarded
// deletes it once it ended.
func TestSwapHeldWindows(t *testing.T) {
	if os.Getenv(helperEnv) == "1" {
		time.Sleep(10 * time.Minute)

		return
	}

	t.Parallel()

	dll := filepath.Join(os.Getenv("SystemRoot"), "System32", "version.dll")
	dir := t.TempDir()
	staging := filepath.Join(dir, StagingName)

	copyFile(t, os.Args[0], filepath.Join(dir, ExeName), "old")
	copyFile(t, dll, filepath.Join(dir, DLLName), "old")
	copyFile(t, os.Args[0], filepath.Join(staging, ExeName), "new")
	copyFile(t, dll, filepath.Join(staging, DLLName), "new")

	// The old copy runs, with the old DLL loaded.
	startHelper(t, filepath.Join(dir, ExeName))

	loaded, err := syscall.LoadDLL(filepath.Join(dir, DLLName))
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = loaded.Release() }()

	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err = swapUnchecked(dir, staging, []string{DLLName, ExeName}, j)
	if err != nil || !endsWith(t, dir, ExeName, "new") || !endsWith(t, dir, DLLName, "new") ||
		!endsWith(t, dir, ExeName+OldExt, "old") || !endsWith(t, dir, DLLName+OldExt, "old") {
		t.Fatalf("swap: %v", err)
	}

	// The new version runs, and didn't confirm: undone.
	stopNew := startHelper(t, filepath.Join(dir, ExeName))

	err = restore(dir, j, osOps())
	if err != nil || j.State != Failed || !endsWith(t, dir, ExeName, "old") ||
		!endsWith(t, dir, DLLName, "old") || !endsWith(t, dir, ExeName+DiscardExt, "new") {
		t.Fatalf("restore: %v %+v", err, j)
	}

	err = removeDiscarded(dir, j, osOps())
	if err == nil {
		t.Error("deleted a running exe")
	}

	stopNew()

	// Windows may hold the exe a moment after the process ended.
	for range 50 {
		err = removeDiscarded(dir, j, osOps())
		if err == nil {
			break
		}

		time.Sleep(100 * time.Millisecond)
	}

	_, statErr := os.Stat(filepath.Join(dir, ExeName+DiscardExt))
	if err != nil || statErr == nil {
		t.Errorf("discarded: %v %v", err, statErr)
	}
}
