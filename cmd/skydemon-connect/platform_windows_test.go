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
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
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
// %LOCALAPPDATA%; without the exe's path, only there.
func TestLogDirs(t *testing.T) {
	t.Parallel()

	exe := filepath.Join(t.TempDir(), "SkyDemonConnect.exe")

	want := []string{filepath.Dir(exe)}
	if dir := appDir(); dir != "" {
		want = append(want, dir)
	}

	if got := logDirs(exe); !slices.Equal(got, want) {
		t.Errorf("with the exe: %q, want %q", got, want)
	}

	if got := logDirs(""); !slices.Equal(got, want[1:]) {
		t.Errorf("without the exe: %q, want %q", got, want[1:])
	}
}

// A start by MSFS that finds another copy still running says so in a log
// of its own next to the exe, with whether it asked that copy to quit.
func TestLogAlreadyRunning(t *testing.T) {
	t.Parallel()

	for _, asked := range []bool{false, true} {
		dir := t.TempDir()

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

	notStarted(tempDirText, true, filepath.Join(dir, "SkyDemonConnect.exe"))

	if got := readOwnLog(t, dir); !strings.Contains(got, "not started: "+tempDirText) {
		t.Errorf("log %q", got)
	}
}

// readOwnLog reads the log of this process's own in dir.
func readOwnLog(t *testing.T, dir string) string {
	t.Helper()

	b, err := os.ReadFile(ownLog(dir))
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
		opts.Version != version || opts.ExePath != `C:\SkyDemonConnect\SkyDemonConnect.exe` ||
		opts.LogPath != `C:\x.log` || opts.Settings == nil || opts.OptionsSaved == nil ||
		opts.SaveOptions == nil || opts.Destinations == nil || opts.PluginInstalled == nil || opts.VATSIM != nil ||
		opts.Updates == nil || opts.Notice == nil || opts.UpdateDue == nil || opts.Started == nil {
		t.Errorf("options %+v", opts)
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

		links.gtn.SetRoute(&route.Route{
			Name:   "Test",
			Points: []route.Point{{Lat: 51, Lon: 12}, {Lat: 52, Lon: 13}},
		})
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
