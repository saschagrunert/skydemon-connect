package main

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/appupdate"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// The tray gets the running feed's parts, and what the app was started
// with.
func TestTrayOptions(t *testing.T) {
	t.Parallel()

	c := flags(t, "-auto", "-udp", "127.0.0.1:49002")
	l := testutil.Log(t)
	quit := make(chan struct{})
	form := func(int, string, func(string, bool)) {}
	r := &running{
		feed:  feed.New(feed.Outputs{}, l),
		quit:  quit,
		forms: runningForms{simbrief: form, useRoute: form, window: func(func(string, bool)) {}},
		status: runningStatus{
			destinations:    func() []string { return nil },
			pluginInstalled: func() bool { return false },
		},
		settings: newLiveSettings(c, t.TempDir(), l),
	}

	exe := filepath.Join(t.TempDir(), "SkyDemonConnect.exe")
	updates := appupdate.New(updateConfig(c, exe, r.settings, func() bool { return false }, l))
	opts := trayOptions(c, r, updates, exe, "x.log", l)

	if opts.Feed != r.feed || opts.Quit != r.quit || opts.Log != l || !opts.Auto ||
		opts.Version != version || opts.MSFSStarts == nil ||
		opts.LogPath != "x.log" || opts.Help == nil || opts.Window == nil ||
		opts.Settings == nil || opts.Destinations == nil ||
		opts.Restart == nil ||
		opts.PluginInstalled == nil || opts.VATSIM != nil ||
		opts.SimBrief == nil || opts.UseRoute == nil ||
		opts.CheckUpdates == nil || opts.Greeting == nil || len(opts.Balloons) != 1 ||
		opts.Quiet == nil ||
		opts.UpdateDue == nil || opts.Started == nil {
		t.Errorf("options %+v", opts)
	}

	if f := opts.Settings().Form; f.Field(labelMSFS).Off == noExeText ||
		f.Field(labelChannel) == nil {
		t.Errorf("window %+v", f)
	}

	// Without the exe's own path, Start with MSFS and Start with Windows
	// have nothing to write, and there is nothing to start again.
	opts = trayOptions(c, r, updates, "", "x.log", l)
	if f := opts.Settings().Form; opts.MSFSStarts != nil || opts.Restart != nil ||
		f.Field(labelMSFS).Off != noExeText ||
		f.Field(labelWindows).Off != noExeText {
		t.Errorf("without the exe's path: %+v", opts)
	}

	// Started by Windows at logon: no welcome balloon either.
	if opts := trayOptions(flags(t, "-logon"), r, updates, exe, "x.log", l); !opts.Auto {
		t.Error("-logon: welcome balloon")
	}
}

// Help… opens the docs of this build, and tells the address if the browser
// doesn't open.
func TestHelpOpener(t *testing.T) {
	t.Parallel()

	page := docsURL("docs/troubleshooting.md", "common-problems")
	opened := make(chan string, 1)

	helpOpener(func(u string) error {
		opened <- u

		return nil
	}, testutil.Log(t))(func(text string, _ bool) { t.Errorf("told %q", text) })

	if got := <-opened; got != page {
		t.Errorf("opened %q, want %q", got, page)
	}

	told := make(chan string, 1)

	helpOpener(func(string) error { return errNoDocuments }, testutil.Log(t))(
		func(text string, isErr bool) {
			if isErr {
				told <- text
			}
		})

	if got := <-told; !strings.Contains(got, page) {
		t.Errorf("told %q", got)
	}
}

// The log goes next to the exe in a folder of the user's own, else to
// the app's folder in %LOCALAPPDATA% first; of a copy run as
// administrator from a folder others may change, only there.
func TestLogDirsOf(t *testing.T) {
	t.Parallel()

	folder := filepath.Join(string(filepath.Separator), "SkyDemonConnect")
	exe := filepath.Join(folder, "SkyDemonConnect.exe")
	app := filepath.Join(string(filepath.Separator), "Users", "me", "SkyDemonConnect")
	trusted := func(string) bool { return true }
	untrusted := func(string) bool { return false }

	for _, tc := range []struct {
		exe, app string
		exposed  bool
		trusted  func(string) bool
		want     []string
	}{
		{exe, app, false, trusted, []string{folder, app}},
		{exe, app, false, untrusted, []string{app, folder}},
		{exe, app, true, trusted, []string{app}},
		{"", app, false, untrusted, []string{app}},
		{exe, "", false, untrusted, []string{folder}},
		{exe, "", true, trusted, nil},
	} {
		got := logDirsOf(tc.exe, tc.app, tc.exposed, tc.trusted)
		if !slices.Equal(got, tc.want) {
			t.Errorf("%q %q, exposed %v: %q, want %q", tc.exe, tc.app, tc.exposed, got, tc.want)
		}
	}
}

// testTray is a trayEnv of the tests' log folder, whose sim idles, and
// whose tray runs tray.
func testTray(t *testing.T, dir string, run func(*tray.Options) error) *trayEnv {
	t.Helper()

	return &trayEnv{
		logDirs:  []string{dir},
		elevated: func() (bool, error) { return true, nil },
		givesWay: func(string) (*update.Journal, bool) { return nil, false },
		recover:  func(string, *log.Logger) (string, appupdate.AtStart) { return "", appupdate.GoOn },
		start: func(string, []string) (update.Child, error) {
			t.Error("started a copy")

			return nil, errSim
		},
		release:    func() {},
		retake:     func() error { return nil },
		sim:        idleSim,
		routes:     func(context.Context, *config, routeLinks, *log.Logger) {},
		tray:       run,
		updates:    nil,
		sessionEnd: func(_, _ func()) error { return nil },
	}
}

// A start logs that it runs as administrator, tells first that the run
// before stopped unexpectedly, keeping its log, and ends its log with
// logfile.ByeLine, letting go of it.
func TestRunTrayWith(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	testutil.WriteFiles(
		t,
		dir,
		map[string]string{logfile.Name: "2026/12/02 10:00:00 start\npanic: boom\n"},
	)

	var greeting string

	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String())

	code := runTrayWith(c, exe, testTray(t, dir, func(o *tray.Options) error {
		if b := o.Greeting(); b != nil {
			greeting = b.Text
		}

		return nil
	}))

	got := testutil.ReadFile(t, dir, logfile.Name)
	if code != 0 || !strings.Contains(greeting, logfile.Crash) ||
		!strings.Contains(testutil.ReadFile(t, dir, logfile.Crash), "panic: boom") ||
		!strings.Contains(got, "startup: this copy runs as administrator") ||
		!strings.HasSuffix(got, " "+logfile.ByeLine+"\n") {
		t.Errorf("code %d, greeting %q, log:\n%s", code, greeting, got)
	}

	// Closed: the next start moves it aside.
	err := os.Rename(filepath.Join(dir, logfile.Name), filepath.Join(dir, logfile.Previous))
	if err != nil {
		t.Error(err)
	}
}

// The old version, put back as its update failed, replaces the plugin the
// new one installed meanwhile, by the journal next to the exe; not where
// others may change that folder. Not parallel: it sets the version.
func TestRunTrayAfterFailedUpdate(t *testing.T) {
	t.Setenv(msfsRestartEnv, "") // none, and not parallel

	was := version
	version = "v1.2.0"

	defer func() { version = was }()

	for exposed, want := range map[string]string{"": "v1.2.0", "Users": "v1.3.0"} {
		installs, community := withoutPlugin(t)
		stamped := func() string {
			return testutil.ReadFile(t, community, plugin.Name, "skydemon-connect.json")
		}

		newer := plugin.Upkeep{
			Dirs: userDirs(installs), Version: "v1.3.0", Token: testToken, Log: testutil.Log(t),
		}
		newer.Install(true)

		// Without it, it isn't this version's too, by its files alone.
		err := os.Remove(filepath.Join(community, plugin.Name, "layout.json"))
		if err != nil || !strings.Contains(stamped(), `"v1.3.0"`) {
			t.Fatalf("installed %s, %v", stamped(), err)
		}

		dir := t.TempDir()

		err = update.WriteJournal(dir,
			&update.Journal{From: version, To: "v1.3.0", State: update.Failed})
		if err != nil {
			t.Fatal(err)
		}

		routes := testEnv(installs, notRunning)
		addrs := listenedOn(&routes)

		env := testTray(t, dir, func(*tray.Options) error {
			<-addrs // the plugin is installed before

			return nil
		})
		env.exposed = exposed
		env.routes = func(ctx context.Context, c *config, links routeLinks, l *log.Logger) {
			runRoutesWith(ctx, c, links, l, routes)
		}

		c := flags(t, "-udp", testutil.ListenUDP(t).LocalAddr().String(), "-routes", t.TempDir())
		if code := runTrayWith(c, filepath.Join(dir, "SkyDemonConnect.exe"), env); code != 0 {
			t.Errorf("exposed %q: code %d", exposed, code)
		}

		if got := stamped(); !strings.Contains(got, `"`+want+`"`) {
			t.Errorf("exposed %q: the plugin is %s, want %s", exposed, got, want)
		}
	}
}

// What the tray didn't tell by the time the app quits, e.g. as MSFS
// closed, is kept for the next start, which tells it.
func TestRunTrayKeepsNotices(t *testing.T) {
	t.Parallel()

	dir, kept := t.TempDir(), t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	testutil.WriteFiles(
		t,
		dir,
		map[string]string{logfile.Name: "2026/12/02 10:00:00 start\npanic: boom\n"},
	)

	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String())
	env := testTray(t, dir, func(*tray.Options) error { return nil })
	env.noticesDir = kept

	if code := runTrayWith(c, exe, env); code != 0 {
		t.Fatalf("first: code %d", code)
	}

	if !strings.Contains(testutil.ReadFile(t, dir, logfile.Name),
		"notices: not told, kept for the next start: ") {
		t.Errorf("first: not kept:\n%s", testutil.ReadFile(t, dir, logfile.Name))
	}

	var told string

	env.tray = func(o *tray.Options) error {
		if b := o.Greeting(); b != nil {
			told = b.Text
		}

		return nil
	}

	if code := runTrayWith(c, exe, env); code != 0 || !strings.Contains(told, logfile.Crash) {
		t.Errorf("next: code %d, told %q", code, told)
	}

	_, err := os.Stat(filepath.Join(kept, notice.KeptFile))
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("left: %v", err)
	}
}

// A tray that fails keeps the notices not told for the next start all
// the same. Started by MSFS, -auto, with a log, which has the error: on
// Windows, a box would wait for a click.
func TestRunTrayFailedKeepsNotices(t *testing.T) {
	t.Parallel()

	dir, kept := t.TempDir(), t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	testutil.WriteFiles(
		t,
		dir,
		map[string]string{logfile.Name: "2026/12/02 10:00:00 start\npanic: boom\n"},
	)

	conn := testutil.ListenUDP(t)
	c := flags(t, "-auto", "-udp", conn.LocalAddr().String())
	env := testTray(t, dir, func(*tray.Options) error { return tray.ErrStopped })
	env.noticesDir = kept

	if code := runTrayWith(c, exe, env); code != exitError {
		t.Fatalf("code %d", code)
	}

	if !strings.Contains(testutil.ReadFile(t, kept, notice.KeptFile), logfile.Crash) {
		t.Errorf("not kept:\n%s", testutil.ReadFile(t, dir, logfile.Name))
	}
}

// A new version that put the old one's files back starts the old one in
// its place, as it was started, and ends; one started while another
// copy installs an update ends at once. Neither starts the feed.
func TestRunTrayHandsOver(t *testing.T) {
	t.Parallel()

	for _, next := range []appupdate.AtStart{appupdate.HandBack, appupdate.GiveWay} {
		dir := t.TempDir()
		exe := filepath.Join(dir, "SkyDemonConnect.exe")
		env := testTray(t, dir, func(*tray.Options) error {
			t.Error("the tray ran")

			return nil
		})
		env.sim = func(context.Context, *log.Logger, simconnect.Handlers) {
			t.Error("the sim ran")
		}

		env.recover = func(string, *log.Logger) (string, appupdate.AtStart) { return "", next }

		var started [][]string

		released := false
		env.release = func() { released = true }
		env.start = func(path string, args []string) (update.Child, error) {
			if path != exe {
				t.Errorf("started %q", path)
			}

			started = append(started, args)

			// The log is closed: the old version moves it aside.
			err := os.Rename(filepath.Join(dir, logfile.Name), filepath.Join(dir, logfile.Previous))
			if err != nil {
				t.Error(err)
			}

			return &startedChild{done: make(chan struct{})}, nil
		}

		code := runTrayWith(flags(t, "-auto", "-no-route"), exe, env)

		want := map[appupdate.AtStart]int{appupdate.HandBack: 1, appupdate.GiveWay: 0}[next]
		logFile := map[appupdate.AtStart]string{appupdate.HandBack: logfile.Previous, appupdate.GiveWay: logfile.Name}[next]

		if code != 0 || len(started) != want || released != (want == 1) ||
			(want == 1 && !slices.Equal(started[0], []string{"-auto", "-no-route"})) ||
			!strings.HasSuffix(testutil.ReadFile(t, dir, logFile), " "+logfile.ByeLine+"\n") {
			t.Errorf("%v: code %d, started %q, released %v", next, code, started, released)
		}
	}
}

// A new version whose old one doesn't start takes the single-instance
// mutex again and goes on, with its log open again, which says why. If
// another copy took the mutex meanwhile, it ends for that one, saying so
// in logfile.Other, and leaves the log, that copy's now, alone.
func TestRunTrayHandBackFails(t *testing.T) {
	t.Parallel()

	for _, retaken := range []bool{true, false} {
		dir := t.TempDir()
		exe := filepath.Join(dir, "SkyDemonConnect.exe")
		conn := testutil.ListenUDP(t)
		c := flags(t, "-udp", conn.LocalAddr().String())

		var order []string

		ran := false
		env := testTray(t, dir, func(*tray.Options) error {
			ran = true

			return nil
		})
		env.recover = func(string, *log.Logger) (string, appupdate.AtStart) { return "", appupdate.HandBack }
		env.release = func() { order = append(order, "release") }
		env.start = func(string, []string) (update.Child, error) {
			order = append(order, "start")

			return nil, errSim
		}
		env.retake = func() error {
			order = append(order, "retake")

			if retaken {
				return nil
			}

			// The other copy moved the log aside as it started.
			err := os.Rename(filepath.Join(dir, logfile.Name),
				filepath.Join(dir, logfile.Previous))
			if err != nil {
				t.Error(err)
			}

			return errOtherCopy
		}

		code := runTrayWith(c, exe, env)

		if want := []string{"release", "start", "retake"}; code != 0 || ran != retaken ||
			!slices.Equal(order, want) {
			t.Errorf("retaken %v: code %d, ran %v, order %q", retaken, code, ran, order)
		}

		if retaken {
			got := testutil.ReadFile(t, dir, logfile.Name)
			if !strings.Contains(got, "the old version didn't start, so this copy goes on: "+
				errSim.Error()) || !strings.HasSuffix(got, " "+logfile.ByeLine+"\n") {
				t.Errorf("log:\n%s", got)
			}

			continue
		}

		_, err := os.Stat(filepath.Join(dir, logfile.Name))

		got := testutil.ReadFile(t, dir, logfile.Other)
		if !errors.Is(err, os.ErrNotExist) ||
			!strings.Contains(got, "and another copy started meanwhile; this copy ends") {
			t.Errorf("not retaken: log %v\n%s", err, got)
		}
	}
}

// A copy started while another installs an update ends before it opens
// the log, which would move the installer's aside, and writes none.
func TestRunTrayGivesWay(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	testutil.WriteFiles(t, dir, map[string]string{logfile.Name: "the installer's\n"})

	env := testTray(t, dir, func(*tray.Options) error {
		t.Error("the tray ran")

		return nil
	})
	env.givesWay = func(string) (*update.Journal, bool) {
		return &update.Journal{To: "v1.1.0", Installer: update.Owner{PID: 42, Started: 1}}, true
	}

	code := runTrayWith(flags(t, "-auto"), exe, env)

	entries, err := os.ReadDir(dir)
	if code != 0 || err != nil || len(entries) != 1 ||
		testutil.ReadFile(t, dir, logfile.Name) != "the installer's\n" {
		t.Errorf("code %d, files %v, %v", code, entries, err)
	}
}

// Before the copy starts again, or the new version of an update, which
// opens the log anew, this copy lets go of its log, also of the handle
// the runtime keeps for a panic's stack: else Windows wouldn't let the
// copy started move it aside.
func TestRunTrayClosesLog(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String())

	var moved error

	env := testTray(t, dir, func(*tray.Options) error { return nil })
	env.updates = func(cfg *appupdate.Config) *appupdate.Updates {
		cfg.Release = func() {}
		cfg.Start = func(string, []string) (update.Child, error) {
			moved = os.Rename(
				filepath.Join(dir, logfile.Name),
				filepath.Join(dir, logfile.Previous),
			)

			return &startedChild{done: make(chan struct{})}, nil
		}
		// Quit for an update that is gone by then: started again.
		a := appupdate.New(cfg)
		a.QuitForUpdate()

		return a
	}

	code := runTrayWith(c, exe, env)

	if code != 0 || moved != nil ||
		!strings.Contains(testutil.ReadFile(t, dir, logfile.Previous), "none to install now") {
		t.Errorf("code %d, moved: %v\n%s", code, moved, testutil.ReadFile(t, dir, logfile.Previous))
	}
}

// Asked in the settings window, the copy starts again once the feed
// stopped, with the options it was given, not those of the settings, and
// with its log let go of.
func TestRunTrayRestart(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	conn := testutil.ListenUDP(t)
	args := []string{"-udp", conn.LocalAddr().String()}
	c := withSettings(flags(t, args...), map[string]string{optNoTraffic: "true"})

	var (
		started [][]string
		order   []string
	)

	env := testTray(t, dir, func(o *tray.Options) error {
		o.Restart()

		return nil
	})
	env.sim = func(ctx context.Context, _ *log.Logger, _ simconnect.Handlers) {
		<-ctx.Done()

		order = append(order, "stopped")
	}
	env.updates = func(cfg *appupdate.Config) *appupdate.Updates {
		cfg.Release = func() { order = append(order, "release") }
		cfg.Start = func(path string, args []string) (update.Child, error) {
			if path != exe {
				t.Errorf("started %q", path)
			}

			started, order = append(started, args), append(order, "start")

			err := os.Rename(filepath.Join(dir, logfile.Name), filepath.Join(dir, logfile.Previous))
			if err != nil {
				t.Error(err)
			}

			return &startedChild{done: make(chan struct{})}, nil
		}

		return appupdate.New(cfg)
	}

	code := runTrayWith(&c, exe, env)

	if code != 0 || len(started) != 1 || !slices.Equal(started[0], args) ||
		!slices.Equal(order, []string{"stopped", "release", "start"}) ||
		!strings.HasSuffix(testutil.ReadFile(t, dir, logfile.Previous), " "+logfile.ByeLine+"\n") {
		t.Errorf("code %d, started %q, order %q", code, started, order)
	}
}

// A copy run as administrator where others may change its folder doesn't
// offer to start again: it would run what they put there.
func TestRunTrayRestartExposed(t *testing.T) {
	t.Parallel()

	for _, exposed := range []string{"", "S-1-5-11 (NT AUTHORITY\\Authenticated Users)"} {
		dir := t.TempDir()
		conn := testutil.ListenUDP(t)
		offered := false

		env := testTray(t, dir, func(o *tray.Options) error {
			offered = o.Restart != nil

			return nil
		})
		env.exposed = exposed

		code := runTrayWith(flags(t, "-udp", conn.LocalAddr().String()),
			filepath.Join(dir, "SkyDemonConnect.exe"), env)
		if code != 0 || offered != (exposed == "") {
			t.Errorf("exposed %q: code %d, offered %v", exposed, code, offered)
		}
	}
}

// The copy that restarts one that installed the plugin while MSFS ran
// goes on saying that MSFS must restart, without the balloon, and passes
// it on to the next, but not once the plugin asked, nor by itself. Not
// parallel: it sets the environment.
func TestRunTrayRestartKeepsMSFSRestart(t *testing.T) {
	t.Setenv(msfsRestartEnv, "") // put back as the test ends

	err := os.Unsetenv(msfsRestartEnv)
	if err != nil {
		t.Fatal(err)
	}

	installs, _ := withoutPlugin(t)

	// The starts of one exe after another, each in what the one before
	// left in the environment.
	for i, tc := range []struct {
		asks                bool
		balloon, says, left bool
	}{
		{asks: false, balloon: true, says: true, left: true},
		{asks: false, balloon: false, says: true, left: true},
		{asks: true, balloon: false, says: true, left: false},
		{asks: false, balloon: false, says: false, left: false},
	} {
		dir := t.TempDir()
		exe := filepath.Join(dir, "SkyDemonConnect.exe")
		conn := testutil.ListenUDP(t)
		routes := testEnv(installs, func() bool { return true })
		addrs := listenedOn(&routes)
		says := func(o *tray.Options) bool {
			return slices.Contains(o.RouteStatus(), problemRestart.line())
		}

		env := testTray(t, dir, func(opts *tray.Options) error {
			addr := <-addrs

			_, inherited := os.LookupEnv(msfsRestartEnv)
			if balloon := opts.PluginInstalled(); balloon != tc.balloon || says(opts) != tc.says ||
				inherited {
				t.Errorf("start %d: balloon %v, says %v, inherited %v", i, balloon, says(opts),
					inherited)
			}

			if tc.asks {
				proofFromQuery(t, addr, "&plugin=x")
			}

			opts.Restart()

			return nil
		})
		env.routes = func(ctx context.Context, c *config, links routeLinks, l *log.Logger) {
			runRoutesWith(ctx, c, links, l, routes)
		}
		env.updates = func(cfg *appupdate.Config) *appupdate.Updates {
			cfg.Release = func() {}
			cfg.Start = func(string, []string) (update.Child, error) {
				return &startedChild{done: make(chan struct{})}, nil
			}

			return appupdate.New(cfg)
		}

		c := flags(t, "-udp", conn.LocalAddr().String(), "-routes", t.TempDir())
		if code := runTrayWith(c, exe, env); code != 0 {
			t.Fatalf("start %d: code %d", i, code)
		}

		if _, left := os.LookupEnv(msfsRestartEnv); left != tc.left {
			t.Errorf("start %d: left for the next %v, want %v", i, left, tc.left)
		}
	}
}

// A start again that fails opens the log again to say so, and closes it
// once more, ending it with logfile.ByeLine.
func TestRunTrayStartAgainFails(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String())

	env := testTray(t, dir, func(*tray.Options) error { return nil })
	env.updates = func(cfg *appupdate.Config) *appupdate.Updates {
		cfg.Release = func() {}
		cfg.Start = func(string, []string) (update.Child, error) { return nil, errSim }
		a := appupdate.New(cfg)
		a.QuitForUpdate()

		return a
	}

	code := runTrayWith(c, exe, env)

	got := testutil.ReadFile(t, dir, logfile.Name)
	bye := " " + logfile.ByeLine + "\n"

	lines := strings.SplitAfter(strings.TrimSuffix(got, "\n"), "\n")
	if code != 0 || strings.Count(got, "update: start again: ") != 1 ||
		!strings.HasSuffix(got, bye) || len(lines) < 2 ||
		strings.HasSuffix(lines[len(lines)-2], bye) {
		t.Errorf("code %d, log:\n%s", code, got)
	}
}

// As Windows ends the session, the log notes it at once, before the
// window procedure returns, after which Windows may end the process
// before logfile.ByeLine: the next start doesn't take that for a crash.
// The notices not told are kept then, as at a quit.
func TestRunTraySessionEnd(t *testing.T) {
	t.Parallel()

	dir, kept := t.TempDir(), t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	testutil.WriteFiles(
		t,
		dir,
		map[string]string{logfile.Name: "2026/12/02 10:00:00 start\npanic: boom\n"},
	)

	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String())

	var noted, keptThen bool

	env := testTray(t, dir, func(o *tray.Options) error {
		o.SessionEnd()

		logged := testutil.ReadFile(t, dir, logfile.Name)
		noted = strings.Contains(logged, " "+logfile.SessionEndLine+"\n")

		_, err := os.Stat(filepath.Join(kept, notice.KeptFile))
		keptThen = err == nil

		return nil
	})
	env.noticesDir = kept
	code := runTrayWith(c, exe, env)

	logged := testutil.ReadFile(t, dir, logfile.Name)
	if code != 0 || !noted || !keptThen || logfile.Crashed([]byte(logged)) {
		t.Errorf("code %d, noted %v, kept %v\n%s", code, noted, keptThen, logged)
	}

	// The crash of the run before, a warning of its own, is among them.
	if got := testutil.ReadFile(t, kept, notice.KeptFile); !strings.Contains(got,
		`"title":"`+crashedTitle+`"`) || !strings.Contains(got, `"warning":true`) {
		t.Errorf("kept %s", got)
	}
}

// The crash of the run before whose log couldn't be kept, e.g. as a
// folder is in the way, isn't kept for the next start: its warning names
// the log before, which that start renames.
func TestRunTrayCrashNotKept(t *testing.T) {
	t.Parallel()

	dir, kept := t.TempDir(), t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	testutil.WriteFiles(
		t,
		dir,
		map[string]string{
			logfile.Name:             "2026/12/02 10:00:00 start\npanic: boom\n",
			logfile.Crash + "/x.txt": "in the way",
		},
	)

	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String())

	env := testTray(t, dir, func(o *tray.Options) error {
		o.SessionEnd()

		return nil
	})
	env.noticesDir = kept

	if code := runTrayWith(c, exe, env); code != 0 {
		t.Fatalf("code %d", code)
	}

	logged := testutil.ReadFile(t, dir, logfile.Name)
	if !strings.Contains(logged, "its log couldn't be kept as "+logfile.Crash) {
		t.Errorf("log:\n%s", logged)
	}

	if got := testutil.ReadFile(t, kept, notice.KeptFile); strings.Contains(got, crashedTitle) {
		t.Errorf("kept %s", got)
	}
}

// Windows ending the session, told by the tray's window and then by the
// session's own, as both get it, or by the session's own only, once the
// tray quit and the app stops, cuts the end short to sessionEndWait,
// which the second call waits for too, logs that once and installs no
// update.
func TestRunTraySessionEndTwice(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)

	for _, from := range []string{"tray and session", "session while stopping"} {
		synctest.Test(t, func(t *testing.T) {
			stuck := make(chan struct{})
			defer close(stuck)

			dir := t.TempDir()
			exe := filepath.Join(dir, "SkyDemonConnect.exe")
			c := flags(t, "-udp", conn.LocalAddr().String())
			ends := make(chan func(), 1)

			var updates *appupdate.Updates

			env := testTray(t, dir, func(o *tray.Options) error {
				if from == "tray and session" {
					o.SessionEnd()
				}

				return nil
			})
			env.routes = func(ctx context.Context, _ *config, _ routeLinks, _ *log.Logger) {
				<-ctx.Done()
				<-stuck
			}
			env.sessionEnd = func(end, _ func()) error {
				ends <- end

				return nil
			}
			env.updates = func(cfg *appupdate.Config) *appupdate.Updates {
				updates = appupdate.New(cfg)

				return updates
			}

			start := time.Now()
			code := make(chan int)

			go func() { code <- runTrayWith(c, exe, env) }()

			end := <-ends

			time.Sleep(time.Second)
			end()

			ended := time.Since(start)
			want := sessionEndWait

			if from == "session while stopping" {
				want += time.Second
			}

			got := testutil.ReadFile(t, dir, logfile.Name)
			if <-code != 0 || ended != want || updates.EndSession() ||
				strings.Count(got, logfile.SessionEndLine) != 1 {
				t.Errorf("%s: ended after %v, want %v; log:\n%s", from, ended, want, got)
			}
		})
	}
}

// A copy run as administrator from a folder others may change leaves
// the journal there alone, at the start and as it ends on an error of
// its own, turns its updates off and says so once; another copy does
// neither.
func TestRunTrayExposed(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	env := testTray(t, dir, nil)
	env.exposed = "S-1-5-11 (NT AUTHORITY\\Authenticated Users)"

	recovered := false
	env.recover = func(string, *log.Logger) (string, appupdate.AtStart) {
		recovered = true

		return "", appupdate.GoOn
	}

	// A journal that names an installer running right now, which others
	// may have put there, ends nothing.
	env.givesWay = func(string) (*update.Journal, bool) {
		return &update.Journal{To: "v1.1.0", Installer: update.Owner{PID: 42, Started: 1}}, true
	}

	var updates *appupdate.Updates

	env.updates = func(cfg *appupdate.Config) *appupdate.Updates {
		updates = appupdate.New(cfg)

		return updates
	}

	var notices []string

	env.tray = func(o *tray.Options) error {
		for b := o.Greeting(); b != nil; b = o.Greeting() {
			// A warning of its own, not the updates'.
			if b.Title == exposedTitle && b.Warning {
				notices = append(notices, b.Text)
			}
		}

		return nil
	}

	conn := testutil.ListenUDP(t)

	// CheckOff tells exposedOffText only once the updater is gone: a
	// development build's would tell that instead.
	code := runTrayWith(flags(t, "-udp", conn.LocalAddr().String()), exe, env)
	if code != 0 || recovered || updates == nil || updates.CheckOff() != exposedOffText ||
		!slices.Contains(notices, exposedNote) {
		t.Errorf("code %d, recovered %v, notices %q", code, recovered, notices)
	}

	// Its end on an error of its own counts nothing in the journal.
	j := &update.Journal{From: "v0.0.1", To: version, State: update.Pending, Starts: 1}

	err := update.WriteJournal(dir, j)
	if err != nil {
		t.Fatal(err)
	}

	env.endedCleanly(exe, testutil.Log(t))

	got, err := update.ReadJournal(dir)
	if err != nil || got.Starts != 1 {
		t.Errorf("exposed: journal %+v, %v", got, err)
	}

	env.exposed = ""
	env.endedCleanly(exe, testutil.Log(t))

	got, err = update.ReadJournal(dir)
	if err != nil || got.Starts != 0 {
		t.Errorf("not exposed: journal %+v, %v", got, err)
	}

	if _, next := env.recoverAt(exe, testutil.Log(t)); next != appupdate.GoOn || !recovered {
		t.Errorf("not exposed: recovered %v", recovered)
	}
}

// startedChild is a copy started, which runs on.
type startedChild struct{ done chan struct{} }

// Done is update.Child.Done.
func (c *startedChild) Done() <-chan struct{} { return c.done }

// Kill is update.Child.Kill.
func (*startedChild) Kill() error { return nil }
