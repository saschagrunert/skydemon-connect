package main

import (
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

var errACL = errors.New("access denied")

// othersOf tells who else may change each path, as win.OthersWhoCanChange
// does: users of each, else none; failing for one in failing.
func othersOf(users map[string][]string, failing ...string) func(string) ([]string, error) {
	return func(p string) ([]string, error) {
		if slices.Contains(failing, p) {
			return nil, errACL
		}

		return users[p], nil
	}
}

// Who else may change the exe, or its folder, is named by each; one that
// can't be told counts too; without the exe's path, none.
func TestExposure(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "SkyDemonConnect")
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	users := "S-1-5-11 (NT AUTHORITY\\Authenticated Users)"

	for _, tc := range []struct {
		name   string
		exe    string
		others func(string) ([]string, error)
		want   string
	}{
		{"none", exe, othersOf(nil), ""},
		{"the folder", exe, othersOf(map[string][]string{dir: {users}}), dir + ": " + users},
		{
			"both", exe,
			othersOf(map[string][]string{dir: {users}, exe: {"owner S-1-5-21-1-2-3-1001", users}}),
			dir + ": " + users + "; " + exe + ": owner S-1-5-21-1-2-3-1001, " + users,
		},
		{"unknown", exe, othersOf(nil, exe), exe + ": can't tell (" + errACL.Error() + ")"},
		{"no path", "SkyDemonConnect.exe", othersOf(nil, "SkyDemonConnect.exe", "."), ""},
	} {
		if got := exposure(tc.exe, tc.others); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}

	exposed := othersOf(map[string][]string{dir: {users}})

	for _, tc := range []struct {
		name     string
		elevated func() (bool, error)
		exposed  bool
	}{
		{"as administrator", func() (bool, error) { return true, nil }, true},
		{"can't tell", func() (bool, error) { return false, errACL }, true},
		{"as the user", func() (bool, error) { return false, nil }, false},
	} {
		if got := elevatedExposure(exe, tc.elevated, exposed); (got != "") != tc.exposed {
			t.Errorf("%s: %q", tc.name, got)
		}
	}

	if len(exposedNote) >= tray.MaxBalloon {
		t.Errorf("the note is %d bytes, too long for a balloon", len(exposedNote))
	}
}

// Updates turned off for others who may change the folder grey out the
// Updates items, saying so, and check nothing.
func TestExposedOff(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	a, _ := testUpdate(t, dir, &starts{dir: dir})
	a.u = a.updater(newAppSource(t))
	a.exposedOff()

	for _, item := range a.items() {
		if item.Off != exposedOffText {
			t.Errorf("%q: off %q", item.Text, item.Off)
		}
	}

	if a.u != nil || a.checkOff() != exposedOffText {
		t.Errorf("updater %v, check off %q", a.u, a.checkOff())
	}

	a.run()
	a.started()

	if a.finish(func() {}, nil) {
		t.Error("finished an update")
	}

	_, err := update.ReadJournal(dir)
	if err == nil {
		t.Error("a journal written")
	}
}

// Start with MSFS added for an exe others may change says so in a box,
// naming who, and the options saved; else in a balloon.
func TestToggleMSFSExposed(t *testing.T) {
	t.Parallel()

	installs := exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
	exe := `D:\SkyDemonConnect\SkyDemonConnect.exe`
	who := `D:\SkyDemonConnect: S-1-5-11 (NT AUTHORITY\Authenticated Users)`

	start := &msfsStart{
		exe:      exe,
		installs: func() exexml.Installs { return installs },
		save: func([]string) (savedOptions, error) {
			return savedOptions{Saved: []string{"name=My Sim"}}, nil
		},
		exposed: func() string { return who },
		log:     testutil.Log(t),
	}

	told := start.toggle()
	if told.Title != "" || !strings.HasPrefix(told.Text, exposedStartText+who) ||
		!strings.HasSuffix(told.Text, "Saved as settings: name=My Sim.") ||
		installs.State(exe, nil) != exexml.Ours {
		t.Errorf("exposed: %+v", told)
	}

	// Removed: no warning.
	if told = start.toggle(); told.Title != removedTitle {
		t.Errorf("removed: %+v", told)
	}

	start.exposed = func() string { return "" }

	if told = start.toggle(); told.Title != addedTitle {
		t.Errorf("not exposed: %+v", told)
	}
}
