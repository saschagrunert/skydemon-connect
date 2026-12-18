//go:build windows

package main

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/appupdate"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// The temporary folder counts by the name %TEMP% gives it, and by its
// long name.
func TestTempDirs(t *testing.T) {
	t.Parallel()

	temps := tempDirs()
	if len(temps) == 0 || temps[0] != os.TempDir() {
		t.Fatalf("%q", temps)
	}

	for _, temp := range temps {
		if !insideArchive(filepath.Join(temp, "7zO4C1B2A3D"), temps) {
			t.Errorf("%s: not inside an archive", temp)
		}
	}
}

// An exe by its short name, as os.Executable may give it, e.g.
// SKYDEM~1.EXE, updates as by its long one.
func TestUpdaterOffShortName(t *testing.T) {
	t.Parallel()

	exe := filepath.Join(t.TempDir(), "SkyDemonConnect.exe")

	err := os.WriteFile(exe, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	p, err := syscall.UTF16PtrFromString(exe)
	if err != nil {
		t.Fatal(err)
	}

	buf := make([]uint16, syscall.MAX_PATH)

	n, err := syscall.GetShortPathName(p, &buf[0], uint32(len(buf)))
	if err != nil || n == 0 {
		t.Fatal(n, err)
	}

	// Without 8.3 names on the volume, it is the long one. %TEMP% may
	// have short names itself, e.g. C:\Users\RUNNER~1.
	short := syscall.UTF16ToString(buf[:n])

	long := longExe(short)
	a := appupdate.New(&appupdate.Config{Log: testutil.Log(t), Version: "v1.0.0", Exe: long})

	if filepath.Base(long) != "SkyDemonConnect.exe" || a.CheckOff() != "" {
		t.Errorf("long name of %s: %q", short, long)
	}
}
