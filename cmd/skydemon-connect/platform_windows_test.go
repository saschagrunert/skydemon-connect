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
	"slices"
	"strings"
	"syscall"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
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
	elevated := win.ElevatedOrUnknown()
	if got := logDirs(exe); elevated != !slices.Equal(got, want) {
		t.Errorf("no exe, as administrator %v: %q", elevated, got)
	}

	testutil.WriteFiles(t, filepath.Dir(exe), map[string]string{"SkyDemonConnect.exe": "MZ"})

	if got := logDirs(exe); !slices.Equal(got, want) {
		t.Errorf("the exe in the user's own folder: %q, want %q", got, want)
	}
}

// A start by MSFS that can't start logs why next to the exe, instead of a
// box that would wait unseen.
func TestNotStartedLogged(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	testutil.WriteFiles(t, dir, map[string]string{"SkyDemonConnect.exe": "MZ"})

	notStarted(tempDirText, true, filepath.Join(dir, "SkyDemonConnect.exe"))

	if got := testutil.ReadFile(t, dir, logfile.Other); !strings.Contains(got,
		"not started: "+tempDirText) {
		t.Errorf("log %q", got)
	}
}

// Every copy checks the GTN's folder before writing there, one run as
// administrator, or that can't tell, also its owners: one of this user's
// is safe, one below a junction isn't. The log says which it checks for.
func TestGTNCheckOf(t *testing.T) {
	t.Parallel()

	programData := t.TempDir()
	fpl := filepath.Join(programData, "TDS", "GTNXi", "FPL")

	err := os.MkdirAll(fpl, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	linked := linkedProgramData(t, programData)

	for elevated, told := range map[bool]string{
		false: ", its folder checked for links before each write\n",
		true: ", its folder checked for links and other owners before each write, " +
			"as this copy runs as administrator or can't tell whether it does\n",
	} {
		err = gtnCheckOf(elevated, programData).safe(fpl)
		if err != nil {
			t.Errorf("elevated %v: this user's folder: %v", elevated, err)
		}

		err = gtnCheckOf(elevated, linked).safe(filepath.Join(linked, "TDS", "GTNXi", "FPL"))
		if !errors.Is(err, gtn.ErrLinked) {
			t.Errorf("elevated %v: below a junction: %v", elevated, err)
		}

		l, out := testutil.Logger()

		w := newGTN(programData, gtnCheckOf(elevated, programData), l)
		if w == nil {
			t.Fatal("no GTN")
		}

		w.Close()

		if !strings.Contains(out.String(), told) {
			t.Errorf("elevated %v: log %q", elevated, out.String())
		}
	}
}

// Only a copy run as administrator asks of links and owners below the
// Community folder, and a real install with them, all of this user's,
// goes ahead.
func TestPluginOwnersOf(t *testing.T) {
	t.Parallel()

	if pluginOwnersOf(false) != nil {
		t.Error("asked without running as administrator")
	}

	user, packages := t.TempDir(), t.TempDir()

	err := os.Mkdir(filepath.Join(packages, "Community"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	testutil.WriteFile(t, filepath.Join(user, "UserCfg.opt"),
		"InstalledPackagesPath \""+packages+"\"\r\n")

	upkeep := plugin.Upkeep{
		Dirs: []string{user}, Version: "v1.0.0", Owners: pluginOwnersOf(true), Log: testutil.Log(t),
	}
	if st := upkeep.Install(true); !st.Installed || !st.Current {
		t.Errorf("install as administrator: %+v", st)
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

// A start checks the GTN's folder before each write, run as administrator
// or not: a %PROGRAMDATA% whose TDS is a junction gets no plan. Not
// parallel: it sets %PROGRAMDATA%.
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

		links.gtn.SetFileRoute(&route.Route{
			Name:   "Test",
			Points: []route.Point{{Lat: 51, Lon: 12}, {Lat: 52, Lon: 13}},
		}, true, nil)
		links.gtn.Close()
	}

	r, err := startWatched(t.Context(), c, idleSim, routes, l)
	if err != nil {
		t.Fatal(err)
	}

	<-written
	r.stop()

	_, err = os.Stat(filepath.Join(fpl, gtn.Name+".gfp"))
	if err == nil || !strings.Contains(logs.String(), "not written: the folder isn't safe") {
		t.Errorf("plan %v; log:\n%s", err, logs.String())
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
	testutil.WriteFiles(t, dir, map[string]string{"SkyDemonConnect.exe": "MZ"})

	return startEnv{
		exe: filepath.Join(dir, "SkyDemonConnect.exe"),
		alreadyRunning: func() (bool, error) {
			others--

			return others >= 0, nil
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

	const (
		running        = "show: SkyDemonConnect is already running. " + tray.IconHint
		runningOptions = "show: SkyDemonConnect is already running; quit it to start it " +
			"with these options. " + tray.IconHint
		noIcon = "show: SkyDemonConnect is already running, but without a tray icon, " +
			"e.g. in a console window, or it is still starting or ending: close it, or wait " +
			"a moment,"
		noIconOptions = noIcon + " to start it with these options."
	)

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
		// Without the other copy's tray window, e.g. in a console window
		// or as it ends, the box doesn't send the user to its icon.
		{"runs", nil, 1000, false, noIcon + " first.", true},
		{"runs, shown", nil, 1000, true, running, false},
		{"shown, mutex free", nil, 0, true, "tray", false},
		{"runs, options", []string{"-name", "x"}, 1000, false, noIconOptions, true},
		{"runs, options, shown", []string{"-name", "x"}, 1000, true, runningOptions, false},
		{"finish", []string{"-finish-update"}, 1000, true, "finish", false},
		// Started by Windows at logon, or by MSFS: no box, the other log
		// says why.
		{"runs, logon", []string{"-logon"}, 1000, false, "", true},
		{"runs, auto", []string{"-auto"}, 1000, true, "", true},
	} {
		synctest.Test(t, func(t *testing.T) {
			var ran []string

			c := flags(t, tc.args...)
			start := time.Now()

			env := testStart(t, tc.others, &ran)
			env.trayShown = func() bool { return tc.shown }

			want := []string{tc.want}
			if tc.want == "" {
				want = nil
			}

			code := runWith(c, env)
			if code != 0 || !slices.Equal(ran, want) ||
				(time.Since(start) > 0) != tc.waited {
				t.Errorf("%s: code %d, ran %q after %v", tc.name, code, ran, time.Since(start))
			}

			_, err := os.Stat(filepath.Join(filepath.Dir(env.exe), logfile.Other))
			if logged := err == nil; logged != (tc.want == "") {
				t.Errorf("%s: logged %v, %v", tc.name, logged, err)
			}
		})
	}
}

// A single-instance mutex the start can't tell of isn't taken for another
// copy, which would keep this one from ever starting: it runs at once,
// and notes why for the log.
func TestRunWithNoMutex(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var ran []string

		c := flags(t)
		start := time.Now()

		env := testStart(t, 0, &ran)
		env.alreadyRunning = func() (bool, error) { return false, errSim }

		code := runWith(c, env)
		if code != 0 || !slices.Equal(ran, []string{"tray"}) || time.Since(start) > 0 ||
			!errors.Is(c.noMutex, errSim) {
			t.Errorf("code %d, ran %q after %v, %v", code, ran, time.Since(start), c.noMutex)
		}
	})
}

// The test's own folder is the user's.
func TestTrustedDir(t *testing.T) {
	t.Parallel()

	if !trustedDir(t.TempDir()) {
		t.Error("the user's folder isn't trusted")
	}
}
