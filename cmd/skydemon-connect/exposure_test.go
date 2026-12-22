package main

import (
	"context"
	"errors"
	"log"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/appupdate"
	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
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

// accessOf is the access of others, of the exe and its folder, above,
// of the folders above, and the links in links, see othersOf.
func accessOf(others, above func(string) ([]string, error), links ...string) access {
	return access{
		change: others, move: above,
		linked: func(p string) (bool, error) { return slices.Contains(links, p), nil },
	}
}

// Who else may change the exe, or its folder, or move a folder above, is
// named by each, and a link on the way; one that can't be told counts
// too; without the exe's path, none.
func TestExposure(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "SkyDemonConnect")
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	parent := filepath.Dir(dir)
	root := filepath.VolumeName(dir) + string(filepath.Separator)
	users := "S-1-5-11 (NT AUTHORITY\\Authenticated Users)"
	none := othersOf(nil)

	for _, tc := range []struct {
		name string
		exe  string
		a    access
		want string
	}{
		{"none", exe, accessOf(none, none), ""},
		{"the folder", exe, accessOf(othersOf(map[string][]string{dir: {users}}), none), dir + ": " + users},
		{
			"both", exe,
			accessOf(othersOf(map[string][]string{dir: {users}, exe: {"owner S-1-5-21-1-2-3-1001", users}}), none),
			dir + ": " + users + "; " + exe + ": owner S-1-5-21-1-2-3-1001, " + users,
		},
		{"unknown", exe, accessOf(othersOf(nil, exe), none), exe + ": can't tell (" + errACL.Error() + ")"},
		{"a folder above", exe, accessOf(none, othersOf(map[string][]string{parent: {users}})), parent + ": " + users},
		{"the root", exe, accessOf(none, othersOf(map[string][]string{root: {users}})), root + ": " + users},
		{"above unknown", exe, accessOf(none, othersOf(nil, parent)), parent + ": can't tell (" + errACL.Error() + ")"},
		{"a link on the way", exe, accessOf(none, none, parent), parent + ": a link"},
		{"the folder a link", exe, accessOf(none, none, dir), dir + ": a link"},
		{"no path", "SkyDemonConnect.exe", accessOf(othersOf(nil, "SkyDemonConnect.exe", "."), none), ""},
	} {
		if got := exposure(tc.exe, tc.a); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}

	linkFails := access{
		change: none, move: none,
		linked: func(p string) (bool, error) {
			if p == parent {
				return false, errACL
			}

			return false, nil
		},
	}
	if got, want := exposure(
		exe,
		linkFails,
	), parent+": can't tell ("+errACL.Error()+")"; got != want {
		t.Errorf("link unknown: %q, want %q", got, want)
	}

	exposed := accessOf(othersOf(map[string][]string{dir: {users}}), none)

	for _, tc := range []struct {
		name     string
		elevated bool
		exposed  bool
	}{
		{"as administrator, or can't tell", true, true},
		{"as the user", false, false},
	} {
		if got := elevatedExposure(exe, tc.elevated, exposed); (got != "") != tc.exposed {
			t.Errorf("%s: %q", tc.name, got)
		}
	}

	if len(exposedNote) >= balloon.MaxText {
		t.Errorf("the note is %d bytes, too long for a balloon", len(exposedNote))
	}
}

// Updates turned off for others who may change the folder grey out the
// channel and Check for updates now, saying so, and drop the updater of
// a copy that could update: nothing is installed, even after the tray
// quit for an update, and no journal is written.
func TestExposedOff(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l := testutil.Log(t)
	c := flags(t)
	s := newLiveSettings(c, t.TempDir(), l)
	cfg := updateConfig(c, filepath.Join(dir, "SkyDemonConnect.exe"), s,
		func() bool { return false }, l)
	cfg.Version, cfg.Source = "v1.0.0", refusingSource{}
	a := appupdate.New(cfg)
	window := &testSettings{liveSettings: s, window: &settingsWindow{s: s, updates: a}}

	if off := a.CheckOff(); off != "" {
		t.Fatalf("off before: %q", off)
	}

	a.TurnOff(exposedOffText)

	if off := window.field(t, labelChannel).Off; off != exposedOffText ||
		a.CheckUpdates().Off != exposedOffText || a.CheckOff() != exposedOffText {
		t.Errorf("channel off %q, check off %q", off, a.CheckUpdates().Off)
	}

	a.Run()
	a.Started()
	a.QuitForUpdate()

	reopen := func() (*log.Logger, func()) { return testutil.Log(t), func() {} }
	if a.Due() || a.Finish(func() {}, reopen) {
		t.Error("finished an update")
	}

	_, err := update.ReadJournal(dir)
	if err == nil {
		t.Error("a journal written")
	}
}

// refusingSource is an update.Source that never answers: no test asks
// GitHub, also where updates that should be off check after all.
type refusingSource struct{}

// Latest is update.Source.Latest.
func (refusingSource) Latest(context.Context, update.Channel) ([]*update.Release, error) {
	return nil, errSim
}

// Fetch is update.Source.Fetch.
func (refusingSource) Fetch(context.Context, update.Asset, int64) ([]byte, error) {
	return nil, errSim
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
		!told.Warns || installs.State(exe, nil) != exexml.Ours {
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
