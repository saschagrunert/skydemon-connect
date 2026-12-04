//go:build windows

package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime/debug"
	"slices"
	"strings"
	"syscall"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// Winsock's WSAEADDRINUSE is a port in use, also wrapped, and so is
// WSAEACCES, of a port another user's program or Windows holds; others
// aren't.
func TestAddrInUseWindows(t *testing.T) {
	t.Parallel()

	inUse := syscall.Errno(10048)

	for err, want := range map[error]bool{
		inUse:                           true,
		fmt.Errorf("listen: %w", inUse): true,
		syscall.Errno(10013):            true,
		syscall.EADDRINUSE:              false,
		syscall.Errno(10061):            false, // WSAECONNREFUSED
		errSim:                          false,
	} {
		if got := addrInUse(err); got != want {
			t.Errorf("%v: %v, want %v", err, got, want)
		}
	}
}

// The log goes next to the exe, or else to the app's own folder in
// %LOCALAPPDATA%; without the exe's path, only there, as for a copy run
// as administrator from a folder others may change. An exe that isn't
// there, whose access list can't be read, counts as one they may.
func TestLogDirs(t *testing.T) {
	t.Parallel()

	exe := filepath.Join(t.TempDir(), "SkyDemonConnect.exe")
	none := func(string) string { return "" }
	exposed := func(string) string { return filepath.Dir(exe) + ": S-1-1-0 (Everyone)" }

	want := []string{filepath.Dir(exe)}
	if dir := appDir(); dir != "" {
		want = append(want, dir)
	}

	if got := logDirsWith(exe, none); !slices.Equal(got, want) {
		t.Errorf("with the exe: %q, want %q", got, want)
	}

	if got := logDirsWith("", none); !slices.Equal(got, want[1:]) {
		t.Errorf("without the exe: %q, want %q", got, want[1:])
	}

	if got := logDirsWith(exe, exposed); !slices.Equal(got, want[1:]) {
		t.Errorf("exposed: %q, want %q", got, want[1:])
	}

	// The exe isn't there: as administrator, as others may change it.
	is, err := win.SelfElevated()
	if got := logDirs(exe); (is || err != nil) != !slices.Equal(got, want) {
		t.Errorf("no exe, as administrator %v: %q", is || err != nil, got)
	}

	writeFiles(t, filepath.Dir(exe), map[string]string{"SkyDemonConnect.exe": "MZ"})

	if got := logDirs(exe); !slices.Equal(got, want) {
		t.Errorf("the exe in the user's own folder: %q, want %q", got, want)
	}
}

// A start by MSFS that finds another copy still running says so in a log
// of its own next to the exe, with whether it asked that copy to quit.
func TestLogAlreadyRunning(t *testing.T) {
	t.Parallel()

	for _, asked := range []bool{false, true} {
		dir := t.TempDir()
		writeFiles(t, dir, map[string]string{"SkyDemonConnect.exe": "MZ"})

		logAlreadyRunning(filepath.Join(dir, "SkyDemonConnect.exe"), 15*time.Second, asked)

		got := readOwnLog(t, dir)
		if !strings.Contains(got, "another copy") ||
			!strings.Contains(got, "is running after waiting 15s; exiting") ||
			strings.Contains(got, "asked to quit") != asked {
			t.Errorf("asked %v: log %q", asked, got)
		}
	}
}

// A start by MSFS that can't start logs why next to the exe, instead of a
// box that would wait unseen.
func TestNotStartedLogged(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{"SkyDemonConnect.exe": "MZ"})

	notStarted(tempDirText, true, filepath.Join(dir, "SkyDemonConnect.exe"))

	if got := readOwnLog(t, dir); !strings.Contains(got, "not started: "+tempDirText) {
		t.Errorf("log %q", got)
	}
}

// readOwnLog reads the log of this process's own in dir.
func readOwnLog(t *testing.T, dir string) string {
	t.Helper()

	b, err := os.ReadFile(logfile.Own(dir))
	if err != nil {
		t.Fatal(err)
	}

	return string(b)
}

// The tray gets the running feed's parts, and what the app was started
// with.
func TestTrayOptions(t *testing.T) {
	t.Parallel()

	c := flags(t, "-auto", "-udp", "127.0.0.1:49002")
	l := testutil.Log(t)
	quit := make(chan struct{})
	r := &running{
		feed:            feed.New(feed.Outputs{}, l),
		quit:            quit,
		destinations:    func() []string { return nil },
		pluginInstalled: func() bool { return false },
		settings:        newLiveSettings(c, t.TempDir(), l),
	}

	exe := `C:\SkyDemonConnect\SkyDemonConnect.exe`
	updates := newAppUpdate(c, exe, r.settings, func() bool { return false }, l)
	opts := trayOptions(c, r, updates, exe, `C:\x.log`, l)

	if opts.Feed != r.feed || opts.Quit != r.quit || opts.Log != l || !opts.Auto ||
		opts.Version != version || opts.MSFSStart == nil || opts.ToggleMSFS == nil ||
		opts.LogPath != `C:\x.log` || opts.Settings == nil || opts.Destinations == nil ||
		opts.PluginInstalled == nil || opts.VATSIM != nil ||
		opts.Updates == nil || opts.Greeting == nil || len(opts.Balloons) != 5 ||
		opts.UpdateDue == nil || opts.Started == nil {
		t.Errorf("options %+v", opts)
	}

	// Without the exe's own path, Start with MSFS has nothing to write.
	if opts := trayOptions(c, r, updates, "", `C:\x.log`, l); opts.MSFSStart != nil ||
		opts.ToggleMSFS != nil {
		t.Errorf("without the exe's path: %+v", opts)
	}
}

// Only a copy run as administrator checks the GTN's folder before writing
// there: one of this user's is safe, one below a junction isn't.
func TestGTNCheckOf(t *testing.T) {
	t.Parallel()

	programData := t.TempDir()
	fpl := filepath.Join(programData, "TDS", "GTNXi", "FPL")

	err := os.MkdirAll(fpl, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	notElevated := func() (bool, error) { return false, nil }
	elevated := func() (bool, error) { return true, nil }
	unknown := func() (bool, error) { return false, errSim }

	if gtnCheckOf(notElevated, programData) != nil {
		t.Error("checked without running as administrator")
	}

	for _, as := range []func() (bool, error){elevated, unknown} {
		check := gtnCheckOf(as, programData)
		if check == nil {
			t.Fatal("not checked as administrator, or when that can't be told")
		}

		err = check(fpl)
		if err != nil {
			t.Errorf("this user's folder: %v", err)
		}
	}

	linked := linkedProgramData(t, programData)

	err = gtnCheckOf(elevated, linked)(filepath.Join(linked, "TDS", "GTNXi", "FPL"))
	if !errors.Is(err, gtn.ErrLinked) {
		t.Errorf("below a junction: %v", err)
	}
}

// Only a copy run as administrator asks of links and owners below the
// Community folder, and a real install with them, all of this user's,
// goes ahead.
func TestPluginOwnersOf(t *testing.T) {
	t.Parallel()

	notElevated := func() (bool, error) { return false, nil }
	elevated := func() (bool, error) { return true, nil }
	unknown := func() (bool, error) { return false, errSim }

	if pluginOwnersOf(notElevated) != nil {
		t.Error("asked without running as administrator")
	}

	if pluginOwnersOf(unknown) == nil {
		t.Error("not asked when that can't be told")
	}

	user, packages := t.TempDir(), t.TempDir()

	err := os.Mkdir(filepath.Join(packages, "Community"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	testutil.WriteFile(t, filepath.Join(user, "UserCfg.opt"),
		"InstalledPackagesPath \""+packages+"\"\r\n")

	for _, r := range plugin.Install([]string{user}, "v1.0.0", "", true, pluginOwnersOf(elevated)) {
		if r.Err != nil || !r.Changed {
			t.Errorf("install as administrator: %+v", r)
		}
	}
}

// linkedProgramData is a folder whose TDS is a junction to programData's.
func linkedProgramData(t *testing.T, programData string) string {
	t.Helper()

	linked := t.TempDir()

	//nolint:gosec // the test's own folders
	out, err := exec.CommandContext(t.Context(), "cmd", "/c", "mklink", "/J",
		filepath.Join(linked, "TDS"), filepath.Join(programData, "TDS")).CombinedOutput()
	if err != nil {
		t.Skipf("junctions can't be made: %v: %s", err, out)
	}

	return linked
}

// A start checks the GTN's folder before each write when it runs as
// administrator, or can't tell, as on CI: a %PROGRAMDATA% whose TDS is a
// junction gets no plan then. Not parallel: it sets %PROGRAMDATA%.
func TestStartWatchedChecksGTN(t *testing.T) {
	programData := t.TempDir()
	fpl := filepath.Join(programData, "TDS", "GTNXi", "FPL")

	err := os.MkdirAll(fpl, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	t.Setenv("PROGRAMDATA", linkedProgramData(t, programData))

	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String(), "-routes", t.TempDir())
	l, logs := testutil.Logger()
	written := make(chan struct{})

	routes := func(_ context.Context, _ *config, links routeLinks, _ *log.Logger) {
		defer close(written)

		if links.gtn == nil {
			t.Error("no GTN")

			return
		}

		links.gtn.SetNamedRoute(&route.Route{
			Name:   "Test",
			Points: []route.Point{{Lat: 51, Lon: 12}, {Lat: 52, Lon: 13}},
		}, true)
		links.gtn.Close()
	}

	r, err := startWatched(t.Context(), c, idleSim, routes, l)
	if err != nil {
		t.Fatal(err)
	}

	<-written
	r.stop()

	is, elevatedErr := win.SelfElevated()
	checked := is || elevatedErr != nil

	_, err = os.Stat(filepath.Join(fpl, gtn.Name+".gfp"))
	if (err == nil) == checked ||
		strings.Contains(logs.String(), "not written as administrator") != checked {
		t.Errorf("checked %v: plan %v; log:\n%s", checked, err, logs.String())
	}
}

// The Documents folder is found, as an absolute path.
func TestDocumentsDir(t *testing.T) {
	t.Parallel()

	dir, err := documentsDir()
	if err != nil || !filepath.IsAbs(dir) {
		t.Errorf("Documents: %q, %v", dir, err)
	}
}

// The log goes next to the exe in a folder of the user's own, else to
// the app's folder in %LOCALAPPDATA% first; of a copy run as
// administrator from a folder others may change, only there.
func TestLogDirsOf(t *testing.T) {
	t.Parallel()

	exe := `C:\SkyDemonConnect\SkyDemonConnect.exe`
	app := `C:\Users\me\AppData\Local\SkyDemonConnect`
	trusted := func(string) bool { return true }
	untrusted := func(string) bool { return false }

	for _, tc := range []struct {
		exe, app string
		exposed  bool
		trusted  func(string) bool
		want     []string
	}{
		{exe, app, false, trusted, []string{`C:\SkyDemonConnect`, app}},
		{exe, app, false, untrusted, []string{app, `C:\SkyDemonConnect`}},
		{exe, app, true, trusted, []string{app}},
		{"", app, false, untrusted, []string{app}},
		{exe, "", false, untrusted, []string{`C:\SkyDemonConnect`}},
		{exe, "", true, trusted, nil},
	} {
		got := logDirsOf(tc.exe, tc.app, tc.exposed, tc.trusted)
		if !slices.Equal(got, tc.want) {
			t.Errorf("%q %q, exposed %v: %q, want %q", tc.exe, tc.app, tc.exposed, got, tc.want)
		}
	}

	// The test's own folder is the user's.
	if !trustedDir(t.TempDir()) {
		t.Error("the user's folder isn't trusted")
	}
}

// testStart is a startEnv of an exe in a folder of its own, with another
// copy running for as many looks as others says, which notes what it
// runs and shows.
func testStart(t *testing.T, others int, ran *[]string) startEnv {
	t.Helper()

	runs := func(what string) func(*config, string) int {
		return func(*config, string) int {
			*ran = append(*ran, what)

			return 0
		}
	}

	// There, as an exe that isn't counts as one others may change, see
	// exposure, whose logs would go to %LOCALAPPDATA% instead.
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{"SkyDemonConnect.exe": "MZ"})

	return startEnv{
		exe: filepath.Join(dir, "SkyDemonConnect.exe"),
		alreadyRunning: func() bool {
			others--

			return others >= 0
		},
		elevated:     func() bool { return false },
		quitOther:    func() bool { return false },
		trayShown:    func() bool { return false },
		openMSFS:     func() msfsProcess { return fakeMSFS{} },
		show:         func(text string) { *ran = append(*ran, "show: "+text) },
		finishUpdate: runs("finish"),
		tray:         runs("tray"),
		console:      runs("console"),
	}
}

// A start waits for another copy to end, a moment, and then runs; with
// that copy still running it says so and ends, at once when that copy's
// tray window is there. -finish-update doesn't look at the other copy,
// which is the one that waits for it.
func TestRunWith(t *testing.T) {
	t.Parallel()

	const running = "show: SkyDemonConnect is already running. " + tray.IconHint

	for _, tc := range []struct {
		name   string
		args   []string
		others int
		shown  bool
		want   string
		waited bool
	}{
		{"none", nil, 0, false, "tray", false},
		{"ends", nil, 2, false, "tray", true},
		{"console", []string{"-console"}, 0, false, "console", false},
		{"runs", nil, 1000, false, running, true},
		{"runs, shown", nil, 1000, true, running, false},
		{"shown, mutex free", nil, 0, true, "tray", false},
		{"runs, options", []string{"-name", "x"}, 1000, false, "show: SkyDemonConnect is " +
			"already running; quit it to start it with these options. " + tray.IconHint, true},
		{"finish", []string{"-finish-update"}, 1000, true, "finish", false},
	} {
		synctest.Test(t, func(t *testing.T) {
			var ran []string

			c := flags(t, tc.args...)
			start := time.Now()

			env := testStart(t, tc.others, &ran)
			env.trayShown = func() bool { return tc.shown }

			code := runWith(c, env)
			if code != 0 || !slices.Equal(ran, []string{tc.want}) ||
				(time.Since(start) > 0) != tc.waited {
				t.Errorf("%s: code %d, ran %q after %v", tc.name, code, ran, time.Since(start))
			}
		})
	}
}

// testTray is a trayEnv of the tests' log folder, whose sim idles, and
// whose tray runs tray.
func testTray(t *testing.T, dir string, run func(*tray.Options) error) trayEnv {
	t.Helper()

	return trayEnv{
		logDirs:  []string{dir},
		elevated: func() (bool, error) { return true, nil },
		givesWay: func(string) (*update.Journal, bool) { return nil, false },
		recover:  func(string, *log.Logger) (string, atStart) { return "", goOn },
		start: func(string, []string) (update.Child, error) {
			t.Error("started a copy")

			return nil, errSim
		},
		release: func() {},
		retake:  func() bool { return true },
		sim:     idleSim,
		routes:  func(context.Context, *config, routeLinks, *log.Logger) {},
		tray:    run,
		updates: nil,
	}
}

// A start logs that it runs as administrator, tells first that the run
// before stopped unexpectedly, keeping its log, and ends its log with
// logfile.ByeLine, letting go of it.
func TestRunTrayWith(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	writeFiles(t, dir, map[string]string{logfile.Name: "2026/12/02 10:00:00 start\npanic: boom\n"})

	var notice string

	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String())

	code := runTrayWith(c, exe, testTray(t, dir, func(o *tray.Options) error {
		if b := o.Greeting(); b != nil {
			notice = b.Text
		}

		return nil
	}))

	got := testutil.ReadFile(t, dir, logfile.Name)
	if code != 0 || !strings.Contains(notice, logfile.Crash) ||
		!strings.Contains(testutil.ReadFile(t, dir, logfile.Crash), "panic: boom") ||
		!strings.Contains(got, "startup: this copy runs as administrator") ||
		!strings.HasSuffix(got, " "+logfile.ByeLine+"\n") {
		t.Errorf("code %d, notice %q, log:\n%s", code, notice, got)
	}

	// Closed: the next start moves it aside.
	err := os.Rename(filepath.Join(dir, logfile.Name), filepath.Join(dir, logfile.Previous))
	if err != nil {
		t.Error(err)
	}
}

// A new version that put the old one's files back starts the old one in
// its place, as it was started, and ends; one started while another
// copy installs an update ends at once. Neither starts the feed.
func TestRunTrayHandsOver(t *testing.T) {
	t.Parallel()

	for _, next := range []atStart{handBack, giveWay} {
		dir := t.TempDir()
		exe := filepath.Join(dir, "SkyDemonConnect.exe")
		env := testTray(t, dir, func(*tray.Options) error {
			t.Error("the tray ran")

			return nil
		})
		env.sim = func(context.Context, *log.Logger, simconnect.Handlers) {
			t.Error("the sim ran")
		}

		env.recover = func(string, *log.Logger) (string, atStart) { return "", next }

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

			return &fakeChild{done: make(chan struct{})}, nil
		}

		code := runTrayWith(flags(t, "-auto", "-no-route"), exe, env)

		want := map[atStart]int{handBack: 1, giveWay: 0}[next]
		logFile := map[atStart]string{handBack: logfile.Previous, giveWay: logfile.Name}[next]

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
// in a log of its own, and leaves the log, that copy's now, alone.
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
		env.recover = func(string, *log.Logger) (string, atStart) { return "", handBack }
		env.release = func() { order = append(order, "release") }
		env.start = func(string, []string) (update.Child, error) {
			order = append(order, "start")

			return nil, errSim
		}
		env.retake = func() bool {
			order = append(order, "retake")

			// The other copy moved the log aside as it started.
			if !retaken {
				err := os.Rename(filepath.Join(dir, logfile.Name),
					filepath.Join(dir, logfile.Previous))
				if err != nil {
					t.Error(err)
				}
			}

			return retaken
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
		if !errors.Is(err, os.ErrNotExist) || !strings.Contains(readOwnLog(t, dir),
			"another copy started meanwhile; this copy ends for it") {
			t.Errorf("not retaken: log %v", err)
		}
	}
}

// A copy started while another installs an update ends before it opens
// the log, which would move the installer's aside: a log of its own says
// why.
func TestRunTrayGivesWay(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	writeFiles(t, dir, map[string]string{logfile.Name: "the installer's\n"})

	env := testTray(t, dir, func(*tray.Options) error {
		t.Error("the tray ran")

		return nil
	})
	env.givesWay = func(string) (*update.Journal, bool) {
		return &update.Journal{To: "v1.1.0", Installer: update.Owner{PID: 42, Started: 1}}, true
	}

	code := runTrayWith(flags(t, "-auto"), exe, env)

	if code != 0 || testutil.ReadFile(t, dir, logfile.Name) != "the installer's\n" ||
		testutil.ReadFile(t, dir, logfile.Previous) != "" ||
		!strings.Contains(readOwnLog(t, dir), "process 42 installs v1.1.0 right now") {
		t.Errorf("code %d", code)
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
	env.updates = func(a *appUpdate) {
		// Quit for an update that is gone by then: started again.
		a.installing.Store(true)
		a.release = func() {}
		a.start = func(string, []string) (update.Child, error) {
			moved = os.Rename(
				filepath.Join(dir, logfile.Name),
				filepath.Join(dir, logfile.Previous),
			)

			return &fakeChild{done: make(chan struct{})}, nil
		}
	}

	code := runTrayWith(c, exe, env)

	if code != 0 || moved != nil ||
		!strings.Contains(testutil.ReadFile(t, dir, logfile.Previous), "none to install now") {
		t.Errorf("code %d, moved: %v\n%s", code, moved, testutil.ReadFile(t, dir, logfile.Previous))
	}
}

// logfile.CloseFile lets go of the log, also of the runtime's handle for a
// panic's stack.
func TestCloseLogFile(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	f := logfile.Open(dir).File
	if f == nil {
		t.Fatal("no log")
	}

	_ = debug.SetCrashOutput(f, debug.CrashOptions{})

	logfile.CloseFile(f)

	err := os.Rename(filepath.Join(dir, logfile.Name), filepath.Join(dir, logfile.Previous))
	if err != nil {
		t.Error(err)
	}
}

// As Windows ends the session, the log notes it at once, before the
// window procedure returns, after which Windows may end the process
// before logfile.ByeLine: the next start doesn't take that for a crash.
func TestRunTraySessionEnd(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, "SkyDemonConnect.exe")
	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String())

	var noted bool

	code := runTrayWith(c, exe, testTray(t, dir, func(o *tray.Options) error {
		o.SessionEnd()

		logged := testutil.ReadFile(t, dir, logfile.Name)
		noted = strings.Contains(logged, " "+logfile.SessionEndLine+"\n")

		return nil
	}))

	logged := testutil.ReadFile(t, dir, logfile.Name)
	if code != 0 || !noted || logfile.Crashed([]byte(logged)) {
		t.Errorf("code %d, noted %v\n%s", code, noted, logged)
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
	env.recover = func(string, *log.Logger) (string, atStart) {
		recovered = true

		return "", goOn
	}

	var updates *appUpdate

	env.updates = func(a *appUpdate) { updates = a }

	var notices []string

	env.tray = func(o *tray.Options) error {
		for b := o.Greeting(); b != nil; b = o.Greeting() {
			notices = append(notices, b.Text)
		}

		return nil
	}

	conn := testutil.ListenUDP(t)

	code := runTrayWith(flags(t, "-udp", conn.LocalAddr().String()), exe, env)
	if code != 0 || recovered || updates == nil || updates.u != nil ||
		updates.unusable != exposedOffText || !slices.Contains(notices, exposedNote) {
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

	if _, next := env.recoverAt(exe, testutil.Log(t)); next != goOn || !recovered {
		t.Errorf("not exposed: recovered %v", recovered)
	}
}
