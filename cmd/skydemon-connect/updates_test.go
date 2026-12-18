package main

import (
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/appupdate"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// testUpdates are the updates of a copy of version v1.0.0, of exe,
// started with args, whose settings are in a folder of their own, with
// the settings window of both, and the channel they read.
type testUpdates struct {
	*appupdate.Updates

	window  *testSettings
	channel func() (update.Channel, bool)
}

// newTestUpdates is testUpdates of exe, its settings in dir, "" for
// none.
func newTestUpdates(t *testing.T, exe, dir string, args ...string) *testUpdates {
	t.Helper()

	l := testutil.Log(t)
	c := flags(t, args...)
	s := newLiveSettings(c, dir, l)
	cfg := updateConfig(c, exe, s, func() bool { return false }, l)
	cfg.Version = "v1.0.0"
	a := appupdate.New(cfg)

	return &testUpdates{
		Updates: a,
		window: &testSettings{
			liveSettings: s, window: &settingsWindow{s: s, updates: a},
		},
		channel: cfg.Channel,
	}
}

// testUpdate is newTestUpdates of an exe in a folder of its own, its
// settings in another.
func testUpdate(t *testing.T, args ...string) *testUpdates {
	t.Helper()

	return newTestUpdates(t, filepath.Join(t.TempDir(), "SkyDemonConnect.exe"), t.TempDir(),
		args...)
}

// chosen is the channel a's updater would use, Off if unavailable.
func (a *testUpdates) chosen() update.Channel {
	ch, _ := a.channel()

	return ch
}

// channelField is the Channel field of a's settings window.
func (a *testUpdates) channelField(t *testing.T) win.FormField {
	t.Helper()

	return a.window.field(t, labelChannel)
}

// The settings window chooses the channel, saved in the settings, which
// the updates read, and checks at once; Releases, the default, takes the
// line out of the settings.
func TestUpdatesChannel(t *testing.T) {
	t.Parallel()

	a := testUpdate(t)

	f := a.channelField(t)
	if f.Off != "" || f.Chosen != 0 ||
		!slices.Equal(f.Choices, []string{"Releases", "Unstable", "Off"}) {
		t.Fatalf("channel %+v", f)
	}

	if msg := a.window.set(t, map[string]string{labelChannel: "1"}); msg !=
		"Saved: updates: Unstable, checking now." || a.chosen() != update.Unstable {
		t.Errorf("unstable: %q", msg)
	}

	if msg := a.window.set(t, map[string]string{labelChannel: "0"}); msg !=
		"Saved: updates: Releases, checking now." || a.chosen() != update.Releases {
		t.Errorf("releases: %q", msg)
	}

	values, _, err := readSettings(a.window.dir)
	if _, ok := values["updates"]; ok || err != nil {
		t.Errorf("settings %v %v", values, err)
	}

	if msg := a.window.set(t, map[string]string{labelChannel: "2"}); msg !=
		"Saved: updates off, staying at v1.0.0." || a.chosen() != update.Off {
		t.Errorf("off: %q", msg)
	}

	if cmd := a.CheckUpdates(); cmd.Off != "updates are off" || a.channelField(t).Chosen != 2 {
		t.Errorf("check off %q", cmd.Off)
	}
}

// The channel says why it can't be chosen: a development build, -updates
// given, no folder for the settings, where checking works all the same.
func TestUpdatesOff(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	c := flags(t)
	s := newLiveSettings(c, t.TempDir(), l)
	dev := appupdate.New(updateConfig(c, filepath.Join(t.TempDir(), "SkyDemonConnect.exe"), s,
		nil, l))
	window := &testSettings{liveSettings: s, window: &settingsWindow{s: s, updates: dev}}

	if off := window.field(t, labelChannel).Off; off != "development build" ||
		dev.CheckUpdates().Off != off {
		t.Errorf("dev build: %q", off)
	}

	a := testUpdate(t, "-updates=unstable")

	if f := a.channelField(t); f.Off != "-updates given at start" || f.Chosen != 1 ||
		a.CheckUpdates().Off != "" || a.chosen() != update.Unstable {
		t.Errorf("given: %+v", f)
	}

	a = newTestUpdates(t, filepath.Join(t.TempDir(), "SkyDemonConnect.exe"), "")

	if off := a.channelField(t).Off; off != noFolderText || a.CheckUpdates().Off != "" {
		t.Errorf("no folder: %q", off)
	}
}

// -updates given goes before the settings', which the window can't
// change then.
func TestUpdatesGiven(t *testing.T) {
	t.Parallel()

	a := testUpdate(t, "-updates=unstable")

	err := a.window.save(settingsfile.Setting{Name: "updates", Value: "off"})
	if err != nil {
		t.Fatal(err)
	}

	if a.chosen() != update.Unstable {
		t.Errorf("channel %v", a.chosen())
	}

	plain := testUpdate(t)

	err = plain.window.save(settingsfile.Setting{Name: "updates", Value: "off"})
	if err != nil {
		t.Fatal(err)
	}

	if plain.chosen() != update.Off {
		t.Errorf("settings' channel %v", plain.chosen())
	}
}

// Checks resume when the file can be read again. An explicit -updates
// takes precedence even while the file can't be read.
func TestChannelSettingsUnreadable(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(t.TempDir(), "SkyDemonConnect.exe")
	a := newTestUpdates(t, exe, dir)
	explicit := newTestUpdates(t, exe, dir, "-updates=unstable")

	testutil.WriteFiles(t, dir, map[string]string{
		settingsfile.Name: strings.Repeat("#", maxSettingsFile+1),
	})

	if a.chosen() != update.Off || explicit.chosen() != update.Unstable {
		t.Error("unreadable settings should only disable the implicit channel")
	}

	f := a.channelField(t)
	if f.Off != appupdate.SettingsOffText || a.CheckUpdates().Off != appupdate.SettingsOffText {
		t.Errorf("unreadable settings: channel %+v, check %q", f, a.CheckUpdates().Off)
	}

	testutil.WriteFiles(t, dir, map[string]string{settingsfile.Name: "x\x01\x02y\r\n"})

	if _, ok := a.channel(); ok {
		t.Error("used a channel from garbled settings")
	}

	testutil.WriteFiles(t, dir, map[string]string{settingsfile.Name: "updates=unstable\n"})

	if a.chosen() != update.Unstable {
		t.Error("channel didn't recover")
	}
}

// -finish-update updates the plugin, unless -no-route, confirms the
// update for now and adds to the old copy's log; without an update to
// finish it fails.
func TestFinishUpdate(t *testing.T) {
	t.Parallel()

	for _, noRoute := range []bool{false, true} {
		dir := t.TempDir()
		logs := t.TempDir()
		testutil.WriteFiles(t, logs, map[string]string{logfile.Name: "the old copy's log\n"})

		err := update.WriteJournal(dir, &update.Journal{
			From: "v1.0.0", To: version, State: update.Pending,
		})
		if err != nil {
			t.Fatal(err)
		}

		args := []string{"-finish-update"}
		if noRoute {
			args = append(args, "-no-route")
		}

		plugins := 0
		exe := filepath.Join(dir, "SkyDemonConnect.exe")

		// The plugin is updated once the update is confirmed, so that a
		// slow one can't make the old copy give up.
		plugin := func(*log.Logger) {
			plugins++

			j, err := update.ReadJournal(dir)
			if err != nil || j.State != update.Provisional {
				t.Errorf("plugin before the confirmation: %+v %v", j, err)
			}
		}

		code := finishUpdate(flags(t, args...), exe, plugin, logs)

		j, err := update.ReadJournal(dir)
		if code != 0 || err != nil || j.State != update.Provisional || j.Told ||
			plugins != map[bool]int{false: 1, true: 0}[noRoute] {
			t.Errorf("no-route %v: code %d, journal %+v %v, plugins %d", noRoute, code, j, err,
				plugins)
		}

		text := testutil.ReadFile(t, logs, logfile.Name)
		if !strings.HasPrefix(text, "the old copy's log\n") ||
			!strings.Contains(text, "MSFS starts it next time") {
			t.Errorf("log %q", text)
		}

		code = finishUpdate(flags(t, args...), exe, func(*log.Logger) { plugins++ }, logs)
		if code != exitError {
			t.Errorf("finished twice: %d", code)
		}
	}

	// An update to another version isn't this one's to finish.
	dir := t.TempDir()

	err := update.WriteJournal(
		dir,
		&update.Journal{From: "v1.0.0", To: "v9.9.9", State: update.Pending},
	)
	if err != nil {
		t.Fatal(err)
	}

	plugins := 0
	exe := filepath.Join(dir, "SkyDemonConnect.exe")

	code := finishUpdate(flags(t, "-finish-update"), exe, func(*log.Logger) { plugins++ }, dir)

	j, err := update.ReadJournal(dir)
	if code != exitError || plugins != 0 || err != nil || j.State != update.Pending {
		t.Errorf("another's: code %d, plugins %d, journal %+v %v", code, plugins, j, err)
	}
}

// -finish-update adds to the log the journal names, the installer's own
// as the main log was busy, if it is one of the logs; else to the main
// log.
func TestFinishUpdateLog(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, log, want string
	}{
		{"own", "SkyDemonConnect.123.log", "SkyDemonConnect.123.log"},
		{"main", logfile.Name, logfile.Name},
		{"not a log", "notes.txt", logfile.Name},
		{"none", "", logfile.Name},
	} {
		dir, logs := t.TempDir(), t.TempDir()
		testutil.WriteFiles(t, logs, map[string]string{
			"SkyDemonConnect.123.log": "own\n", logfile.Name: "main\n", "notes.txt": "mine\n",
		})

		path := ""
		if tc.log != "" {
			path = filepath.Join(logs, tc.log)
		}

		err := update.WriteJournal(dir, &update.Journal{
			From: "v1.0.0", To: version, State: update.Pending, Log: path,
		})
		if err != nil {
			t.Fatal(err)
		}

		code := finishUpdate(flags(t, "-finish-update", "-no-route"),
			filepath.Join(dir, "SkyDemonConnect.exe"), func(*log.Logger) {}, logs)

		got := testutil.ReadFile(t, logs, tc.want)
		notes := testutil.ReadFile(t, logs, "notes.txt")

		if code != 0 || !strings.Contains(got, "MSFS starts it next time") ||
			!strings.HasSuffix(got, " bye\n") || notes != "mine\n" {
			t.Errorf("%s: code %d, %s: %q", tc.name, code, tc.want, got)
		}
	}
}

// The end of a copy MSFS started fits in what a copy MSFS starts again
// waits for it: the routes' wait for MSFS and the plugin's install, or,
// where MSFS didn't close in time, which installs nothing, that wait and
// the update's own, each with the update's checks and a moment to close.
func TestEndWithinInstanceWait(t *testing.T) {
	t.Parallel()

	for _, end := range []time.Duration{
		routesWait + checksWait + time.Second,
		msfsExitWait + checksWait + msfsExitWait + time.Second,
	} {
		if end > instanceWait {
			t.Errorf("an end of %v, but instanceWait is %v", end, instanceWait)
		}
	}
}

// The new version's -finish-update keeps -no-route given on the command
// line; not that of the settings: -finish-update reads them anew, which
// the Settings may have turned the routes on in since.
func TestFinishArgs(t *testing.T) {
	t.Parallel()

	if got := finishArgs(flags(t, "-auto", "-no-route")); !slices.Equal(got,
		[]string{"-finish-update", "-no-route"}) {
		t.Errorf("-no-route: finish args %q", got)
	}

	if got := finishArgs(flags(t)); !slices.Equal(got, []string{"-finish-update"}) {
		t.Errorf("finish args %q", got)
	}

	c := withSettings(flags(t, "-auto"), map[string]string{optNoRoute: "true"})
	if got := finishArgs(&c); !c.noRoute || !slices.Equal(got, []string{"-finish-update"}) {
		t.Errorf("settings' -no-route: finish args %q", got)
	}
}

// The updates are this copy's: owned by this process, recovering the
// journal next to its exe, and none without the exe's path.
func TestUpdatesOfThisCopy(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	c := flags(t)
	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")

	owner, err := updateConfig(c, exe, nil, nil, l).Owner()
	if err != nil || owner.PID != os.Getpid() {
		t.Errorf("owner %+v %v", owner, err)
	}

	testutil.WriteFiles(t, dir, map[string]string{update.JournalName: "{"})

	if note, next := recoverAtStart(exe, l); !strings.Contains(note, update.JournalName) ||
		next != appupdate.GoOn {
		t.Errorf("journal unread: %q %v", note, next)
	}

	if note, next := recoverAtStart("SkyDemonConnect.exe", l); note != "" ||
		next != appupdate.GoOn {
		t.Errorf("without a path: %q %v", note, next)
	}
}
