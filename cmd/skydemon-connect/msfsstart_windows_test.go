package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// Removing the entry from one install's exe.xml but not the other's, a
// read-only one, says the other couldn't be changed, not that the app
// still starts with that MSFS, which can't be told.
func TestToggleMSFSPartlyRemoved(t *testing.T) {
	t.Parallel()

	steam := filepath.Join(t.TempDir(), "Microsoft Flight Simulator 2024", "exe.xml")
	store := filepath.Join(t.TempDir(), "Packages", "Microsoft.Limitless_8wekyb3d8bbwe",
		"LocalCache", "exe.xml")

	for _, path := range []string{steam, store} {
		err := os.MkdirAll(filepath.Dir(path), 0o750)
		if err != nil {
			t.Fatal(err)
		}
	}

	installs := exexml.Installs{store, steam}
	exe := `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	_, err := installs.Set(true, exe, nil)
	if err != nil {
		t.Fatal(err)
	}

	err = os.Chmod(store, 0o400)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(store, 0o600) })

	start := &msfsStart{
		exe: exe, installs: func() exexml.Installs { return installs }, log: testutil.Log(t),
	}

	told := start.toggle()

	want := "SkyDemonConnect no longer starts with Steam's MSFS, but the exe.xml of the " +
		"Microsoft Store's MSFS couldn't be changed:\n\n"
	if told.Title != "" || !strings.HasPrefix(told.Text, want) {
		t.Errorf("told %+v, want a box %q…", told, want)
	}
}
