package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

func TestInstallPlugin(t *testing.T) {
	t.Parallel()

	user, packages := t.TempDir(), t.TempDir()

	err := os.Mkdir(filepath.Join(packages, "Community"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(filepath.Join(user, "UserCfg.opt"),
		[]byte(`InstalledPackagesPath "`+packages+`"`+"\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	installs := exexml.Installs{
		filepath.Join(user, "exe.xml"),
		filepath.Join(t.TempDir(), "exe.xml"),
	}

	tokenCopy := filepath.Join(t.TempDir(), plugin.TokenCopyName)

	installPlugin(installs, tokenCopy, l, true)
	installPlugin(installs[:1], tokenCopy, l, true)

	_, err = os.Stat(filepath.Join(packages, "Community", plugin.Name, "manifest.json"))
	if err != nil {
		t.Error(err)
	}

	// The token installed is copied.
	b, err := os.ReadFile(tokenCopy)
	if err != nil || strings.TrimSpace(string(b)) != stampToken(t, filepath.Join(packages,
		"Community")) {
		t.Errorf("copy %q, %v", b, err)
	}

	for _, want := range []string{"installed in", "MSFS's settings", "up to date in"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("log without %q:\n%s", want, out.String())
		}
	}
}

// testToken is the token testInstall installs.
const testToken = "00112233445566778899aabbccddeeff"

// testInstall is installPlugin with testToken, not read: no wait for one
// that can't be read.
func testInstall(installs exexml.Installs, l *log.Logger, update bool) plugin.Summary {
	upkeep := plugin.Upkeep{Dirs: userDirs(installs), Version: version, Token: testToken, Log: l}

	return upkeep.Install(update)
}

// offSetup is the cockpit set-up turned off, as the pilot may have it:
// the route server tells it, not the default.
type offSetup struct{}

func (offSetup) On() bool { return false }

func (offSetup) SetOn(bool) (bool, error) { return false, nil }

// testEnv is a routeEnv with installs, MSFS running as running says, and
// the route server on a port of its own.
func testEnv(installs exexml.Installs, running func() bool) routeEnv {
	return routeEnv{
		msfsEnv: &msfsEnv{installs: installs, running: running},
		addr:    "127.0.0.1:0",
		pace: plugin.Pace{
			Check: 10 * time.Millisecond, Retry: 10 * time.Millisecond,
			Quick: plugin.DefaultPace().Quick, Tries: plugin.DefaultPace().Tries,
		},
		exitWait: 0,
		namer:    nil,
		towns:    nil,

		listening: &listening{
			listen: routeserver.Listen, retry: 10 * time.Millisecond, giveUp: 50 * time.Millisecond,
		},
	}
}

// notRunning is MSFS closed.
func notRunning() bool { return false }

// testLinks are the links of an app that is connected and doesn't stop
// because MSFS closed, with forms that keep no airports.
func testLinks(t *testing.T, w *gtn.Writer) routeLinks {
	t.Helper()

	server := testLink(testutil.Log(t))
	server.setup, server.setupLoads = offSetup{}, offSetup{}
	server.setupNext, server.setupBug = offSetup{}, offSetup{}
	server.setupRefuel = offSetup{}

	return routeLinks{
		gtn:        w,
		server:     server,
		msfsClosed: notRunning,
		connected:  func() bool { return true },
		installed:  new(atomic.Bool),
		problems:   new(routeProblems),
		notices:    newNoticeHub(notRunning, testutil.Log(t)),
	}
}

// oldPlugin makes an MSFS installation with an older plugin and returns it
// and the plugin's script.
func oldPlugin(t *testing.T) (exexml.Installs, string) {
	t.Helper()

	installs, community := withoutPlugin(t)
	testInstall(installs, testutil.Log(t), true)

	script := filepath.Join(community, plugin.Name, "html_ui", "SkyDemonConnect",
		"route-plugin.js")

	err := os.WriteFile(script, []byte("old"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return installs, script
}

// withoutPlugin makes an MSFS installation without the plugin and returns
// it and its Community folder.
func withoutPlugin(t *testing.T) (exexml.Installs, string) {
	t.Helper()

	user, packages := t.TempDir(), t.TempDir()
	community := filepath.Join(packages, "Community")

	err := os.Mkdir(community, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(filepath.Join(user, "UserCfg.opt"),
		[]byte(`InstalledPackagesPath "`+packages+`"`+"\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return exexml.Installs{filepath.Join(user, "exe.xml")}, community
}

// communityOf is the Community folder of oldPlugin's script, which is in
// the package however deep the package keeps it.
func communityOf(t *testing.T, script string) string {
	t.Helper()

	for dir := script; dir != filepath.Dir(dir); dir = filepath.Dir(dir) {
		if filepath.Base(dir) == plugin.Name {
			return filepath.Dir(dir)
		}
	}

	t.Fatalf("%s: not in the package", script)

	return ""
}

// isOld reports whether script is still the one oldPlugin wrote.
func isOld(t *testing.T, script string) bool {
	t.Helper()

	b, err := os.ReadFile(script)
	if err != nil {
		t.Fatal(err)
	}

	return string(b) == "old"
}

// At the end, an update pending waits for MSFS to be gone only when the
// app stops because MSFS closed; a Quit with MSFS running leaves it for the
// next start at once. MSFS seen gone is noted for the app's update, which
// then doesn't wait for it again; one that still runs isn't.
func TestUpdatePluginAtEnd(t *testing.T) {
	t.Parallel()

	for _, closed := range []bool{true, false} {
		installs, script := oldPlugin(t)

		synctest.Test(t, func(t *testing.T) {
			env := testEnv(installs, nil)
			env.pace.Check, env.exitWait = time.Hour, time.Second

			// MSFS takes 100 ms to close once the app stops.
			var stoppedAt time.Time

			env.running = func() bool {
				return stoppedAt.IsZero() || time.Since(stoppedAt) < 100*time.Millisecond
			}

			l, out := testutil.Logger()
			ctx, cancel := context.WithCancel(t.Context())
			done := make(chan struct{})

			links := routeLinks{
				msfsClosed: func() bool { return closed }, msfsGone: new(atomic.Bool),
			}

			go func() {
				upkeep := newUpkeep(env, links, "", l)
				upkeep.Later(ctx, func() { updateAtEnd(ctx, l, env, links, upkeep) })
				close(done)
			}()

			synctest.Wait()

			stoppedAt = time.Now()
			start := stoppedAt

			cancel()

			<-done

			b, _ := os.ReadFile(script)
			updated := string(b) != "old"

			// Closed: updated once MSFS is gone; else at once, not.
			took := time.Since(start)
			if updated != closed || (closed && took < 100*time.Millisecond) ||
				(!closed && took > 0) || links.msfsGone.Load() != closed {
				t.Errorf("MSFS closed %v: updated %v after %v, gone %v\n%s",
					closed, updated, took, links.msfsGone.Load(), out.String())
			}
		})
	}
}

// MSFS that still runs after the routes' end waited for it isn't noted
// as gone: the app's update waits for it once more.
func TestUpdatePluginAtEndMSFSStays(t *testing.T) {
	t.Parallel()

	installs, script := oldPlugin(t)

	synctest.Test(t, func(t *testing.T) {
		env := testEnv(installs, func() bool { return true })
		env.pace.Check, env.exitWait = time.Hour, time.Second

		l := testutil.Log(t)
		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		links := routeLinks{msfsClosed: func() bool { return true }, msfsGone: new(atomic.Bool)}

		go func() {
			upkeep := newUpkeep(env, links, "", l)
			upkeep.Later(ctx, func() { updateAtEnd(ctx, l, env, links, upkeep) })
			close(done)
		}()

		synctest.Wait()
		cancel()

		<-done

		if !isOld(t, script) || links.msfsGone.Load() {
			t.Errorf("updated %v, gone %v", !isOld(t, script), links.msfsGone.Load())
		}
	})
}

// As Windows ends the session, an update pending is left for the next
// start, also with MSFS closed: Windows may end the process halfway. The
// session's end may also come while the end, for another reason, waits
// for MSFS to close.
func TestUpdatePluginAtSessionEnd(t *testing.T) {
	t.Parallel()

	for _, during := range []bool{false, true} {
		installs, script := oldPlugin(t)

		synctest.Test(t, func(t *testing.T) {
			var running atomic.Bool

			running.Store(true)

			env := testEnv(installs, running.Load)
			env.pace.Check, env.exitWait = time.Hour, msfsExitWait

			l, out := testutil.Logger()
			ctx, ending := withEnding(t.Context())
			ctx, cancel := context.WithCancel(ctx)
			done := make(chan struct{})

			links := routeLinks{msfsClosed: func() bool { return true }}

			go func() {
				upkeep := newUpkeep(env, links, "", l)
				upkeep.Later(ctx, func() { updateAtEnd(ctx, l, env, links, upkeep) })
				close(done)
			}()

			synctest.Wait()

			if during {
				// MSFS still closing as the app stops.
				cancel()
				time.Sleep(time.Second)
			} else {
				running.Store(false)
			}

			start := time.Now()

			ending.signal()
			cancel()

			<-done

			want := "route: logoff or shutdown; MSFS plugin is updated the next time " +
				"SkyDemonConnect runs and MSFS is closed or closes"
			if !isOld(t, script) || time.Since(start) > msfsExitPoll ||
				!strings.Contains(out.String(), want) {
				t.Errorf("during %v: updated %v after %v\n%s", during, !isOld(t, script),
					time.Since(start), out.String())
			}
		})
	}
}

// listenedOn has env's listens tell their address on the channel it
// returns.
func listenedOn(env *routeEnv) <-chan string {
	addrs := make(chan string, 1)
	env.listening.listen = func(ctx context.Context, addr string) (net.Listener, error) {
		listener, err := routeserver.Listen(ctx, addr)
		if err == nil {
			addrs <- listener.Addr().String()
		}

		return listener, err
	}

	return addrs
}

// runRoutes serves until it is stopped, the forms with it.
func TestRunRoutes(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	c := flags(t, "-routes", t.TempDir())
	links := testLinks(t, nil)
	env := testEnv(nil, notRunning)
	addrs := listenedOn(&env)
	done := make(chan struct{})

	go func() {
		runRoutesWith(ctx, c, links, l, env)
		close(done)
	}()

	// It answers: none saved yet, with this copy's version.
	if _, answer := proofFrom(t, servedAt(t, addrs, out)); answer.Status !=
		http.StatusNotFound || !strings.Contains(string(answer.Body),
		`"version":"`+version+`"`) {
		t.Errorf("%d %s", answer.Status, answer.Body)
	}

	cancel()
	<-done

	want := "route: routes saved in " + c.routes + "; no avionics found"
	if !strings.Contains(out.String(), want) || strings.Contains(out.String(), "listen") {
		t.Errorf("log:\n%s", out.String())
	}

	links.server.mu.Lock()
	defer links.server.mu.Unlock()

	if links.server.srv == nil || links.server.off {
		t.Errorf("the forms have no server: off %v", links.server.off)
	}
}

// An older plugin found while MSFS runs is updated once MSFS closed, with
// the routes served meanwhile.
func TestRunRoutesUpdatesLater(t *testing.T) {
	t.Parallel()

	installs, script := oldPlugin(t)

	var running atomic.Bool

	running.Store(true)

	l, out := testutil.Logger()
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	links := testLinks(t, nil)

	go func() {
		runRoutesWith(ctx, flags(t, "-routes", t.TempDir()), links, l,
			testEnv(installs, running.Load))
		close(done)
	}()

	// Also when the test fails: the update must have ended before the
	// temporary folders are removed, which Windows refuses while a file in
	// them is open.
	t.Cleanup(func() {
		cancel()
		<-done
	})

	if !testutil.WaitFor(func() bool {
		return strings.Contains(out.String(),
			"go to the route plugin (G1000, G3000, G3X Touch) and the EFB")
	}) {
		t.Fatalf("not serving:\n%s", out.String())
	}

	if !isOld(t, script) {
		t.Error("updated while MSFS runs")
	}

	// The older plugin MSFS runs asks to quit MSFS itself.
	if links.installed.Load() {
		t.Error("an update left for later counts as installed")
	}

	running.Store(false)

	if !testutil.WaitFor(func() bool { return updated(script) }) {
		t.Fatalf("not updated once MSFS closed:\n%s", out.String())
	}
}

// A plugin installed while MSFS runs makes the tray say to restart MSFS,
// which loads it only at its next start; one installed with MSFS closed
// doesn't.
func TestRunRoutesInstalledWhileMSFSRuns(t *testing.T) {
	t.Parallel()

	for _, running := range []bool{true, false} {
		installs, community := withoutPlugin(t)
		links := testLinks(t, nil)

		ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
		runRoutesWith(ctx, flags(t, "-routes", t.TempDir()), links, testutil.Log(t),
			testEnv(installs, func() bool { return running }))
		cancel()

		_, err := os.Stat(filepath.Join(community, plugin.Name, "manifest.json"))
		if err != nil {
			t.Fatalf("MSFS running %v: %v", running, err)
		}

		if links.installed.Load() != running || links.problems.lasts(problemRestart) != running {
			t.Errorf("MSFS running %v: installed told %v", running, links.installed.Load())
		}
	}
}

// lateMSFS is an MSFS 2024 that runs for the first time while the routes
// run, for runRoutesWith's env: before are the installs at the start, and
// made those of an MSFS that ran.
type lateMSFS struct {
	before, made exexml.Installs
	// again: it starts again as it is looked for.
	again bool

	running, ran atomic.Bool
	asked        atomic.Int64
}

func (m *lateMSFS) isRunning() bool {
	m.asked.Add(1)

	return m.running.Load()
}

func (m *lateMSFS) find() exexml.Installs {
	if !m.ran.Load() {
		return m.before
	}

	m.running.Store(m.again)

	return m.made
}

// set has MSFS run, or closed, for long enough to be seen.
func (m *lateMSFS) set(t *testing.T, running bool) {
	t.Helper()
	m.running.Store(running)

	seen := m.asked.Load()

	if !testutil.WaitFor(func() bool { return m.asked.Load() > seen+2 }) {
		t.Fatal("MSFS isn't looked at")
	}
}

// An MSFS 2024 that runs for the first time while SkyDemonConnect does,
// also one whose folder was there without its settings, gets the plugin
// once it closed, not before: the menu's line goes, and nothing asks for
// a restart. One started again before SkyDemonConnect saw it closed gets
// it then too, and is to restart.
func TestRunRoutesInstallsLate(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name          string
		folder, again bool
		line          string
		then          []string
	}{
		{"no MSFS 2024", false, false, problemNoMSFS.line(), nil},
		{"never started", true, false, problemNotInstalled.line(), nil},
		{
			"started again at once", false, true, problemNoMSFS.line(),
			[]string{problemRestart.line()},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			made, community := withoutPlugin(t)
			manifest := filepath.Join(community, plugin.Name, "manifest.json")
			msfs := &lateMSFS{made: made, again: tc.again}

			if tc.folder {
				msfs.before = exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
			}

			links := testLinks(t, nil)
			env := testEnv(msfs.before, msfs.isRunning)
			env.find = msfs.find

			ctx, cancel := context.WithCancel(t.Context())
			done := make(chan struct{})

			go func() {
				runRoutesWith(ctx, flags(t, "-routes", t.TempDir()), links, testutil.Log(t), env)
				close(done)
			}()

			defer func() {
				cancel()
				<-done
			}()

			lists := func(want ...string) {
				t.Helper()

				if !testutil.WaitFor(func() bool {
					return slices.Equal(links.problems.lines(), want)
				}) {
					t.Fatalf("lines %q, want %q", links.problems.lines(), want)
				}
			}

			// A first run of MSFS that made nothing changes nothing.
			lists(tc.line)
			msfs.set(t, true)
			msfs.set(t, false)
			lists(tc.line)

			msfs.ran.Store(true)
			msfs.set(t, true)

			_, err := os.Stat(manifest)
			if !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("installed while MSFS runs: %v", err)
			}

			msfs.running.Store(false)
			lists(tc.then...)

			// Set right after the menu's line.
			told := testutil.WaitFor(func() bool {
				return links.installed.Load() == tc.again
			})

			_, err = os.Stat(manifest)
			if err != nil || !told {
				t.Errorf("%v, restart told %v", err, links.installed.Load())
			}

			msfs.running.Store(false)
			lists()
		})
	}
}

// A copy MSFS itself started, on its first run, which ends as MSFS closes,
// installs the plugin then; not one that ends otherwise, as MSFS runs.
func TestRunRoutesInstallsAtEnd(t *testing.T) {
	t.Parallel()

	for _, closed := range []bool{true, false} {
		made, community := withoutPlugin(t)
		msfs := &lateMSFS{
			before: exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}, made: made,
		}
		msfs.running.Store(true)
		msfs.ran.Store(true)

		links := testLinks(t, nil)
		links.msfsClosed = func() bool { return closed }

		env := testEnv(msfs.before, msfs.isRunning)
		env.find = msfs.find
		env.exitWait = time.Minute

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			runRoutesWith(ctx, flags(t, "-routes", t.TempDir()), links, testutil.Log(t), env)
			close(done)
		}()

		msfs.set(t, true)
		cancel()
		<-done

		_, err := os.Stat(filepath.Join(community, plugin.Name, "manifest.json"))
		if (err == nil) != closed {
			t.Errorf("MSFS closed %v: %v", closed, err)
		}
	}
}

// The tray's menu says to restart MSFS while the plugin, installed as
// MSFS runs, waits for it, and the EFB app, not there yet, gets no
// notices: until the plugin asks, also without a Routes folder, or MSFS
// closed. It isn't told besides, as the tray's own balloon tells it.
// With the routes off, as the copy before installed it, it isn't listed
// either, but ends the same.
func TestRestartListed(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, asks string
		noFolder   bool
		off        bool
	}{
		{"the route plugin asks", "&plugin=x", false, false},
		{"the EFB app asks", "&plugin=x&client=efb", false, false},
		{"no Routes folder", "&plugin=x&client=efb", true, false},
		{"MSFS closes", "", false, false},
		{"routes off, the EFB app asks", "&plugin=x&client=efb", false, true},
		{"routes off, MSFS closes", "", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			var running atomic.Bool

			running.Store(true)

			installs, _ := withoutPlugin(t)
			links := testLinks(t, nil)
			env := testEnv(installs, running.Load)
			addrs := listenedOn(&env)
			args := []string{"-routes", t.TempDir()}

			if tc.noFolder {
				args = nil
				env.documents = func() (string, error) { return "", errNoDocuments }
			}

			want := []string{problemRestart.line()}

			if tc.off {
				want = nil

				testInstall(installs, testutil.Log(t), true)

				env.started = func() (int64, error) {
					return time.Now().Add(-time.Minute).UnixNano(), nil
				}
			}

			ctx, cancel := context.WithCancel(t.Context())
			done := make(chan struct{})

			go func() {
				if tc.off {
					runRoutesOffWith(ctx, testutil.Log(t), env, links, "")
				} else {
					runRoutesWith(ctx, flags(t, args...), links, testutil.Log(t), env)
				}

				close(done)
			}()

			defer func() {
				cancel()
				<-done
			}()

			addr := <-addrs

			// A request that isn't the plugin's changes nothing.
			proofFrom(t, addr)

			problems := links.problems
			if got := problems.lines(); !slices.Equal(got, want) ||
				len(problemRestart.line()) > tray.MaxMenuLine || !problems.blocking() ||
				told(problems) != "" {
				t.Fatalf("lines %q, blocking %v", got, problems.blocking())
			}

			if tc.asks == "" {
				running.Store(false)
			} else {
				proofFromQuery(t, addr, tc.asks)
			}

			if !testutil.WaitFor(func() bool {
				return len(problems.lines()) == 0 && !problems.blocking()
			}) {
				t.Errorf("still listed: %q", problems.lines())
			}
		})
	}
}

// stampToken is the token in the stamp of the plugin in community.
func stampToken(t *testing.T, community string) string {
	t.Helper()

	b, err := os.ReadFile(filepath.Join(community, plugin.Name, "skydemon-connect.json"))
	if err != nil {
		t.Fatal(err)
	}

	var stamp struct {
		Token string `json:"token"`
	}

	err = json.Unmarshal(b, &stamp)
	if err != nil {
		t.Fatal(err)
	}

	return stamp.Token
}

// serveTestRoutes runs runRoutesWith with installs, MSFS running as running
// says, until the test ends, and returns where its route server listens,
// its log and when it is done.
func serveTestRoutes(
	t *testing.T,
	installs exexml.Installs,
	running func() bool,
) (string, *testutil.Buffer, <-chan struct{}, context.CancelFunc) {
	t.Helper()

	l, out := testutil.Logger()
	ctx, cancel := context.WithCancel(t.Context())
	addrs := make(chan string, 1)
	done := make(chan struct{})

	env := testEnv(installs, running)
	env.listening.listen = func(ctx context.Context, addr string) (net.Listener, error) {
		listener, err := routeserver.Listen(ctx, addr)
		if err == nil {
			addrs <- listener.Addr().String()
		}

		return listener, err
	}

	go func() {
		runRoutesWith(ctx, flags(t, "-routes", t.TempDir()), testLinks(t, nil), l, env)
		close(done)
	}()

	t.Cleanup(func() {
		cancel()
		<-done
	})

	return servedAt(t, addrs, out), out, done, cancel
}

// servedAt is the address of addrs routes are served at, once they are: the
// plugin is installed first, which takes a busy Windows runner a while.
func servedAt(t *testing.T, addrs <-chan string, out *testutil.Buffer) string {
	t.Helper()

	addr := ""

	if !testutil.WaitFor(func() bool {
		select {
		case addr = <-addrs:
		default:
		}

		return addr != ""
	}) {
		t.Fatalf("not serving:\n%s", out.String())
	}

	return addr
}

// testNonce is the nonce of proofFrom's requests.
const testNonce = "00112233445566778899aabbccddeeff"

// proofFrom is the route server's proof of its answer to a request with
// testNonce, from the sim, at addr, and that answer.
func proofFrom(t *testing.T, addr string) (string, *routeserver.Answer) {
	t.Helper()

	return proofFromQuery(t, addr, "")
}

// proofFromQuery is proofFrom with query added to the request's, e.g.
// the EFB app's client.
func proofFromQuery(t *testing.T, addr, query string) (string, *routeserver.Answer) {
	t.Helper()

	target := routeserver.RoutePath + "?" + routeserver.NonceParam + "=" + testNonce + query
	req, _ := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+addr+target,
		http.NoBody)
	req.Header.Set("Origin", "coui://html_ui")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	body, err := io.ReadAll(resp.Body)
	_ = resp.Body.Close()

	if err != nil {
		t.Fatal(err)
	}

	return resp.Header.Get(routeserver.ProofHeader), &routeserver.Answer{
		Method: http.MethodGet,
		Target: target,
		Status: resp.StatusCode,
		Plugin: resp.Header.Get(routeserver.PluginHeader),
		G1000:  resp.Header.Get(routeserver.G1000Header),
		Body:   body,
	}
}

// The plugin is installed with a token, the same at the next start, by
// which the route server proves its answers.
func TestRunRoutesKeepsToken(t *testing.T) {
	t.Parallel()

	installs, community := withoutPlugin(t)

	tokens, proofs := make([]string, 0, 2), make([]string, 0, 2)
	answers := make([]*routeserver.Answer, 0, 2)

	for range 2 {
		addr, out, done, cancel := serveTestRoutes(t, installs, notRunning)
		proof, answer := proofFrom(t, addr)
		proofs, answers = append(proofs, proof), append(answers, answer)

		cancel()
		<-done

		tokens = append(tokens, stampToken(t, community))

		if len(tokens) == 2 &&
			!strings.Contains(out.String(), "route: MSFS plugin's token kept from") {
			t.Errorf("log:\n%s", out.String())
		}
	}

	if len(tokens[0]) != 32 || tokens[1] != tokens[0] {
		t.Errorf("token %q, then %q", tokens[0], tokens[1])
	}

	for i, p := range proofs {
		if p != routeserver.Proof(tokens[0], answers[i]) {
			t.Errorf("start %d: proof %q", i+1, p)
		}

		// The cockpit set-up's switch as the app keeps it.
		off := `"cockpitSetup":false,"cockpitLoads":false,"cockpitNext":false,"cockpitBug":false,` +
			`"cockpitRefuel":false`
		if !strings.Contains(string(answers[i].Body), off) {
			t.Errorf("start %d: %s", i+1, answers[i].Body)
		}
	}
}

// The reasons told here fit one line of the MFD, after "SkyDemonConnect: ",
// as routeserver's do.
func TestReasonsShort(t *testing.T) {
	t.Parallel()

	for _, reason := range []string{noDocumentsReason, noRouteGivenReason} {
		if n, ok := testutil.ReasonLine(reason); !ok {
			t.Errorf("%d characters: %s", n, reason)
		}
	}
}

// With SkyDemon routes off, the plugin, left as it is, is told so, with
// the proof of the token it was installed with, rather than that
// SkyDemonConnect doesn't run: to tick them in the Settings where they
// turned them off, that it was started so with -no-route given.
func TestRunRoutesOff(t *testing.T) {
	t.Parallel()

	fromSettings := withSettings(flags(t), map[string]string{optNoRoute: "true"})

	for _, tc := range []struct {
		name string
		c    *config
		want string
	}{
		{"settings", &fromSettings, routeserver.RoutesOffReason},
		{"given", flags(t, "-no-route"), noRouteGivenReason},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			if !tc.c.noRoute {
				t.Fatal("routes on")
			}

			testRunRoutesOff(t, offReason(tc.c), tc.want)
		})
	}
}

// testRunRoutesOff serves with the routes off, for reason, and checks
// that the plugin is told want.
func testRunRoutesOff(t *testing.T, reason, want string) {
	t.Helper()

	installs, script := oldPlugin(t)
	l, out := testutil.Logger()

	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})

	env := testEnv(installs, notRunning)
	addrs := listenedOn(&env)

	problems := new(routeProblems)
	link := testLink(l)
	link.simFlight = func() int { return 3 }
	link.setup, link.setupLoads = offSetup{}, offSetup{}
	link.setupNext, link.setupBug = offSetup{}, offSetup{}
	link.setupRefuel = offSetup{}

	go func() {
		runRoutesOffWith(ctx, l, env, routeLinks{server: link, problems: problems}, reason)
		close(done)
	}()

	defer func() {
		cancel()
		<-done
	}()

	addr := servedAt(t, addrs, out)

	proof, answer := proofFrom(t, addr)

	// It tells the cockpit set-up's switch, the sim's flight and the
	// version all the same.
	if answer.Status != http.StatusNotFound ||
		!strings.Contains(string(answer.Body), want) ||
		!strings.Contains(string(answer.Body), `"cockpitSetup":false,"cockpitLoads":false`) ||
		!strings.Contains(string(answer.Body), `"cockpitNext":false,"cockpitBug":false`) ||
		!strings.Contains(string(answer.Body), `"cockpitRefuel":false`) ||
		!strings.Contains(string(answer.Body), `"simFlight":3`) ||
		!strings.Contains(string(answer.Body), `"version":"`+version+`"`) ||
		proof != routeserver.Proof(stampToken(t, communityOf(t, script)), answer) {
		t.Errorf("%d %s, proof %q", answer.Status, answer.Body, proof)
	}

	if updated(script) || !strings.Contains(out.String(), "route: SkyDemon routes off") ||
		problems.blocking() {
		t.Errorf("updated %v, blocking %v; log:\n%s", updated(script), problems.blocking(),
			out.String())
	}
}

// With the routes off, a port that can't be served on is noted, muted:
// neither told nor listed, but the EFB app can't get the notices; it is
// listened on again until the app quits.
func TestRunRoutesOffUnserved(t *testing.T) {
	t.Parallel()

	installs, _ := oldPlugin(t)

	synctest.Test(t, func(t *testing.T) {
		l := testutil.Log(t)
		env := testEnv(installs, notRunning)
		env.listening.retry = time.Second

		var listens atomic.Int32

		env.listening.listen = func(context.Context, string) (net.Listener, error) {
			listens.Add(1)

			return nil, errListen
		}
		problems := new(routeProblems)
		link := testLink(l)
		link.setup, link.setupLoads = offSetup{}, offSetup{}
		link.setupNext, link.setupBug = offSetup{}, offSetup{}
		link.setupRefuel = offSetup{}

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			runRoutesOffWith(ctx, l, env, routeLinks{server: link, problems: problems}, "")
			close(done)
		}()

		time.Sleep(time.Minute)
		synctest.Wait()

		if !problems.blocking() || problems.lines() != nil || problems.notice() != nil ||
			listens.Load() < 2 {
			t.Errorf("blocking %v, lines %q, listens %d", problems.blocking(), problems.lines(),
				listens.Load())
		}

		cancel()
		<-done
	})
}

// A plugin of an older SkyDemonConnect, without a token, found while MSFS
// runs gets the token the route server proves with meanwhile, once MSFS
// closed.
func TestRunRoutesTokenLater(t *testing.T) {
	t.Parallel()

	installs, script := oldPlugin(t)
	community := communityOf(t, script)

	err := os.WriteFile(filepath.Join(community, plugin.Name, "skydemon-connect.json"),
		[]byte(`{"version":"v0.1.0"}`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	var running atomic.Bool

	running.Store(true)

	addr, out, _, _ := serveTestRoutes(t, installs, running.Load)
	proof, answer := proofFrom(t, addr)

	running.Store(false)

	if !testutil.WaitFor(func() bool { return updated(script) }) {
		t.Fatalf("not updated once MSFS closed:\n%s", out.String())
	}

	if !strings.Contains(out.String(), "route: MSFS plugin gets a new token") ||
		proof != routeserver.Proof(stampToken(t, community), answer) {
		t.Errorf("proof %q, stamp %q; log:\n%s", proof, stampToken(t, community), out.String())
	}
}

// updated reports whether script was replaced by the update. While the
// update swaps the package's folders, the file is briefly missing, or on
// Windows open: that is not updated yet.
func updated(script string) bool {
	b, err := os.ReadFile(script)

	return err == nil && string(b) != "old"
}

// Where routes go, as the log names it.
func TestRoutesText(t *testing.T) {
	t.Parallel()

	const (
		missing = "not to the route plugin and the EFB: SkyDemonConnect's MSFS plugin isn't " +
			"installed, see above"
		unsure = "may not reach the route plugin and the EFB: see above"
	)

	for _, tc := range []struct {
		plugin pluginState
		gtn    bool
		want   string
	}{
		{pluginOurs, true, `routes saved in D:\R go to the route plugin (G1000, G3000, G3X Touch), the EFB and the GTN`},
		{pluginNoMSFS, true, `routes saved in D:\R go to the GTN`},
		{pluginOurs, false, `routes saved in D:\R go to the route plugin (G1000, G3000, G3X Touch) and the EFB`},
		{pluginNoMSFS, false, `routes saved in D:\R; no avionics found (neither MSFS 2024 nor the TDS GTNXi)`},
		// MSFS 2024 found, but no Community folder.
		{pluginMissing, true, `routes saved in D:\R go to the GTN, ` + missing},
		{pluginMissing, false, `routes saved in D:\R go nowhere yet, ` + missing},
		// A failed update, which may leave the older package, or another
		// package of the name, e.g. a link to SkyDemonConnect's own.
		{pluginUnsure, true, `routes saved in D:\R go to the GTN, and ` + unsure},
		{pluginUnsure, false, `routes saved in D:\R ` + unsure},
	} {
		if got := routesText(`D:\R`, tc.plugin, tc.gtn); got != tc.want {
			t.Errorf("plugin %v, GTN %v: %q, want %q", tc.plugin, tc.gtn, got, tc.want)
		}
	}
}

// The plugin's state: SkyDemonConnect's package anywhere, else whatever
// was found in a Community folder, a failed update, which may leave the
// older package, or another package of the name, else nothing.
func TestPluginOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		msfs bool
		st   plugin.Summary
		want pluginState
	}{
		{false, plugin.Summary{}, pluginNoMSFS},
		{true, plugin.Summary{Ours: true, Unsure: true}, pluginOurs},
		{true, plugin.Summary{Later: true, Unsure: true}, pluginUnsure},
		{true, plugin.Summary{Foreign: true, Unsure: true}, pluginUnsure},
		{true, plugin.Summary{Later: true}, pluginMissing},
	} {
		if got := pluginOf(tc.msfs, tc.st); got != tc.want {
			t.Errorf("%+v: %v, want %v", tc.st, got, tc.want)
		}
	}

	// As installPlugin finds them.
	ours, _ := oldPlugin(t)
	l := testutil.Log(t)

	// A packages folder without its Community folder.
	user := t.TempDir()

	err := os.WriteFile(filepath.Join(user, "UserCfg.opt"),
		[]byte(`InstalledPackagesPath "`+t.TempDir()+`"`+"\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name     string
		installs exexml.Installs
		want     pluginState
	}{
		{"ours", ours, pluginOurs},
		{"ours and another's", exexml.Installs{foreignInstall(t), ours[0]}, pluginOurs},
		{"another's", exexml.Installs{foreignInstall(t)}, pluginUnsure},
		{"no Community folder", exexml.Installs{filepath.Join(user, "exe.xml")}, pluginMissing},
		{"no settings", exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}, pluginMissing},
	} {
		st := testInstall(tc.installs, l, false)
		if got := pluginOf(true, st); got != tc.want {
			t.Errorf("%s: %v, want %v (%+v)", tc.name, got, tc.want, st)
		}
	}
}

// refusingOwners refuse every folder below the Community folder, as for
// a copy run as administrator with a Community folder others may
// replace, e.g. D:\Community.
func refusingOwners() *plugin.Owners {
	return &plugin.Owners{
		Linked: func(string) (bool, error) { return false, nil },
		Others: func(string) ([]string, error) {
			return []string{"S-1-5-11 (NT AUTHORITY\\Authenticated Users)"}, nil
		},
		Above: func(string) ([]string, error) { return nil, nil },
	}
}

// An update a copy run as administrator refuses is told once in the tray,
// with what to do: see plugin.TestUpkeepRefused for the update itself.
func TestInstallPluginRefused(t *testing.T) {
	t.Parallel()

	installs, script := oldPlugin(t)
	links := testLinks(t, nil)
	links.owners = refusingOwners()
	l, out := testutil.Logger()

	st, _ := newUpkeep(testEnv(installs, notRunning), links, "", l).Start()
	if st.Refused == nil || !isOld(t, script) || told(links.problems) != pluginRefusedText ||
		told(links.problems) != "" {
		t.Errorf("%+v; log:\n%s", st, out.String())
	}

	for _, text := range []string{gtn.RefusedText, gtn.LinkedText, gtn.UncheckedText} {
		if len(text) >= balloon.MaxText {
			t.Errorf("the GTN's too long for a balloon: %d", len(text))
		}
	}

	if len(pluginRefusedText) >= balloon.MaxText {
		t.Errorf("too long for a balloon: %d", len(pluginRefusedText))
	}
}

// A Community folder a copy run as administrator doesn't look in, behind
// a link others may change, is told with what clears that: not a start
// without administrator rights.
func TestInstallPluginBehindLink(t *testing.T) {
	t.Parallel()

	installs, script := oldPlugin(t)
	links := testLinks(t, nil)
	links.owners = behindLink(script)
	l, out := testutil.Logger()

	// Nor is the token read there: without a copy of it, a new one, which
	// the refusal covers.
	st, _ := newUpkeep(testEnv(installs, notRunning), links, "", l).Start()
	if !errors.Is(st.Refused, plugin.ErrExposedLink) ||
		told(links.problems) != pluginBehindLinkText || told(links.problems) != "" {
		t.Errorf("%+v; log:\n%s", st, out.String())
	}
}

// behindLink are the owners of a copy run as administrator, for which the
// Packages folder above the plugin's script is a link, and others may
// move the folder above it.
func behindLink(script string) *plugin.Owners {
	packages := filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(script)))))

	return &plugin.Owners{
		Linked: func(p string) (bool, error) { return p == packages, nil },
		Others: func(string) ([]string, error) { return nil, nil },
		Above: func(p string) ([]string, error) {
			if p != filepath.Dir(packages) {
				return nil, nil
			}

			return []string{"S-1-5-11 (NT AUTHORITY\\Authenticated Users)"}, nil
		},
	}
}

// With the routes off, the token is read as links' owners say: a
// Community folder behind a link is noted, not looked in.
func TestRunRoutesOffOwners(t *testing.T) {
	t.Parallel()

	installs, script := oldPlugin(t)
	l, out := testutil.Logger()
	problems := new(routeProblems)
	link := testLink(l)
	link.setup, link.setupLoads = offSetup{}, offSetup{}
	link.setupNext, link.setupBug = offSetup{}, offSetup{}
	link.setupRefuel = offSetup{}

	// Done at once: only the token is read, and nothing served.
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	runRoutesOffWith(ctx, l, testEnv(installs, notRunning),
		routeLinks{server: link, problems: problems, owners: behindLink(script)}, "")

	if !problems.lasts(problemBehindLink) || problems.lasts(problemToken) {
		t.Errorf("behind a link %v, token %v; log:\n%s", problems.lasts(problemBehindLink),
			problems.lasts(problemToken), out.String())
	}
}

// A route port another program listens on may be another copy's, as the
// log says, and the tray once, after a while of listening again.
func TestRunRoutesPortTaken(t *testing.T) {
	t.Parallel()

	taken, err := new(net.ListenConfig).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = taken.Close() })

	l, out := testutil.Logger()
	env := testEnv(nil, notRunning)
	env.addr = taken.Addr().String()

	links := testLinks(t, nil)
	links.server.open = func(u string) error {
		t.Errorf("opened %s", u)

		return nil
	}

	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})

	go func() {
		runRoutesWith(ctx, flags(t, "-routes", t.TempDir()), links, l, env)
		close(done)
	}()

	first := ""

	if !testutil.WaitFor(func() bool {
		first = told(links.problems)

		return first != ""
	}) {
		t.Fatalf("not told:\n%s", out.String())
	}

	cancel()
	<-done

	// Stopped without ever serving: no form opens from the tray.
	form := vatsimTray()
	if text, _ := links.server.fileNow(&form, 0, ""); !strings.HasSuffix(text,
		"SkyDemonConnect is stopping.") {
		t.Errorf("after the end: %q", text)
	}

	want := "; another program listens there, e.g. another copy of SkyDemonConnect"
	if !strings.Contains(out.String(), "route: listen on "+env.addr) ||
		strings.Count(out.String(), want) != 1 ||
		strings.Count(out.String(), "trying again") != 1 {
		t.Errorf("log:\n%s", out.String())
	}

	if again := told(links.problems); first != portTakenText || again != "" {
		t.Errorf("told %q, then %q", first, again)
	}

	// A balloon's text, which NOTIFYICONDATAW's Info holds.
	if len(portTakenText) >= 256 {
		t.Errorf("too long for a balloon: %d", len(portTakenText))
	}
}

// fakeListener accepts nothing until closed.
type fakeListener struct {
	closed chan struct{}
	once   sync.Once
}

func (f *fakeListener) Accept() (net.Conn, error) {
	<-f.closed

	return nil, net.ErrClosed
}

func (f *fakeListener) Close() error {
	f.once.Do(func() { close(f.closed) })

	return nil
}

func (*fakeListener) Addr() net.Addr {
	return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 49080}
}

// addrInUseErr is the error of a listen on a port in use, as this system
// gives it.
func addrInUseErr(t *testing.T) error {
	t.Helper()

	config := net.ListenConfig{}

	taken, err := config.Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = taken.Close() }()

	_, err = config.Listen(t.Context(), "tcp", taken.Addr().String())
	if !addrInUse(err) {
		t.Fatalf("not in use: %v", err)
	}

	return err
}

// A port in use, as Windows may keep it a while after the copy before
// quit, is listened on again, ever less often: told as taken only after
// listenGiveUp, and served once free.
func TestServeRoutesRetries(t *testing.T) {
	t.Parallel()

	refusals := map[string]error{"in use": addrInUseErr(t)}
	if runtime.GOOS == "windows" {
		// WSAEACCES: another user's program listens on all addresses, or
		// Windows keeps the port.
		refusals["access"] = fmt.Errorf("listen: %w", syscall.Errno(10013))
	}

	for name, inUse := range refusals {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				l, out := testutil.Logger()
				start := time.Now()

				var tries atomic.Int32

				env := testEnv(nil, notRunning)
				env.listening.retry, env.listening.giveUp = listenRetry, listenGiveUp
				env.listening.listen = func(context.Context, string) (net.Listener, error) {
					tries.Add(1)

					if time.Since(start) < 50*time.Second {
						return nil, inUse
					}

					return &fakeListener{closed: make(chan struct{})}, nil
				}

				problem := new(routeProblems)
				srv := routeserver.New(&routeserver.Config{Dir: t.TempDir(), Log: l})
				ctx, cancel := context.WithCancel(t.Context())
				done := make(chan struct{})

				go func() {
					serveRoutes(ctx, srv, &env, problem, l)
					close(done)
				}()

				time.Sleep(listenGiveUp - time.Second)
				synctest.Wait()

				// At 0, 1, 3, 7, 15, 25 and 35 s.
				if got := told(problem); got != "" || tries.Load() != 7 {
					t.Errorf("told %q after %d tries:\n%s", got, tries.Load(), out.String())
				}

				time.Sleep(2 * time.Second)
				synctest.Wait()

				if got := told(problem); got != portTakenText {
					t.Errorf("told %q:\n%s", got, out.String())
				}

				// Free at 50 s, listened on at 55 s.
				time.Sleep(10 * time.Second)
				synctest.Wait()

				if !strings.Contains(out.String(), "route: listening on 127.0.0.1:0 now") ||
					strings.Count(out.String(), "trying again") != 1 {
					t.Errorf("log:\n%s", out.String())
				}

				// Over: no longer in the menu.
				if lines := problem.lines(); len(lines) != 0 {
					t.Errorf("still listed: %q", lines)
				}

				cancel()
				<-done
			})
		})
	}
}

// A copy writes for the TDS GTNXi only while its check finds the folder
// safe, asked before each write, of the plan into FPL and of the user
// waypoints into GTNXi, and logs why not: the user waypoints wait for the
// plan. The log tells the check as it tells itself.
func TestNewGTNChecked(t *testing.T) {
	t.Parallel()

	programData := t.TempDir()
	fpl := filepath.Join(programData, "TDS", "GTNXi", "FPL")

	err := os.MkdirAll(fpl, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	var checked []string

	safe := true
	check := func(dir string) error {
		checked = append(checked, dir)

		if !safe {
			return fmt.Errorf("%s %w", dir, gtn.ErrLinked)
		}

		return nil
	}

	l, out := testutil.Logger()

	w := newGTN(programData, &folderCheck{safe: check, told: "for links before each write"}, l)
	if w == nil {
		t.Fatal("no GTN")
	}

	defer w.Close()

	plan := filepath.Join(fpl, gtn.Name+".gfp")
	gtnxi := filepath.Dir(fpl)
	waypoints := filepath.Join(gtnxi, gtn.WaypointsName)

	started := "route: routes go to the TDS GTNXi too, as " + gtn.Name + " in " + fpl +
		", their points' names as " + gtn.WaypointsName + " in " + gtnxi +
		", its folder checked for links before each write\n"
	if !strings.Contains(out.String(), started) {
		t.Errorf("not logged %q; log:\n%s", started, out.String())
	}

	w.SetFileRoute(
		&route.Route{Name: "Safe", Points: []route.Point{{Lat: 51, Lon: 12}, {Lat: 52, Lon: 13}}},
		true,
		nil,
	)

	_, err = os.Stat(plan)
	_, wptErr := os.Stat(waypoints)

	if err != nil || wptErr != nil || !slices.Equal(checked, []string{fpl, gtnxi}) {
		t.Errorf("a safe folder: %v, %v, checked %q", err, wptErr, checked)
	}

	_ = os.Remove(plan)
	safe = false

	w.SetFileRoute(
		&route.Route{Name: "Unsafe", Points: []route.Point{{Lat: 50, Lon: 12}, {Lat: 52, Lon: 13}}},
		true,
		nil,
	)

	_, err = os.Stat(plan)
	if err == nil || len(checked) != 3 ||
		!strings.Contains(out.String(), "not written: the folder isn't safe: "+fpl+" is a link") {
		t.Errorf("an unsafe folder: %v, checked %q; log:\n%s", err, checked, out.String())
	}
}

// With the TDS GTNXi, a saved route is written for it, also when another
// copy serves the G1000: routes go on reaching it until the end.
func TestRunRoutesGTN(t *testing.T) {
	t.Parallel()

	programData, routes := t.TempDir(), t.TempDir()
	fpl := filepath.Join(programData, "TDS", "GTNXi", "FPL")

	err := os.MkdirAll(fpl, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	// Outside the bubble, whose clock starts in 2000.
	saved := time.Now()
	copyRoute(t, "Padova - TrevisoS.Angelo.flightplan", routes, saved)

	// Another copy's route server. The port must stay taken: a server
	// listening inside the bubble blocks in Accept, which synctest.Wait
	// would wait for until the test times out.
	taken, err := new(net.ListenConfig).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = taken.Close() })

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()

		if newGTN(t.TempDir(), nil, l) != nil {
			t.Error("a GTN without the TDS GTNXi")
		}

		w := newGTN(programData, nil, l)
		if w == nil {
			t.Fatal("no GTN")
		}

		// Without a check, e.g. outside Windows, the log tells none.
		started := "route: routes go to the TDS GTNXi too, as " + gtn.Name + " in " + fpl +
			", their points' names as " + gtn.WaypointsName + " in " + filepath.Dir(fpl) + "\n"
		if !strings.Contains(out.String(), started) {
			t.Errorf("not logged %q; log:\n%s", started, out.String())
		}

		w.SetAirports([]position.Airport{
			{Ident: "LIPU", Lat: 45.3958, Lon: 11.8478},
			{Ident: "LIPH", Lat: 45.6484, Lon: 12.1944},
		}, false)

		env := testEnv(nil, notRunning)
		env.addr = taken.Addr().String()

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		done := make(chan struct{})

		go func() {
			runRoutesWith(ctx, flags(t, "-routes", routes), testLinks(t, w), l, env)
			close(done)
		}()

		synctest.Wait()

		plan := filepath.Join(fpl, gtn.Name+".gfp")

		got, err := os.ReadFile(plan)
		if err != nil || string(got) != "FPN/RI:F:LIPU,N45238E011509:F:LIPH,N45390E012119" ||
			!strings.Contains(out.String(), "route: listen on "+env.addr) {
			t.Errorf("plan %q, %v\n%s", got, err, out.String())
		}

		_, err = os.Stat(filepath.Join(filepath.Dir(fpl), gtn.WaypointsName))
		if !os.IsNotExist(err) {
			t.Errorf("user waypoints of airports only: %v", err)
		}

		// A route saved later still reaches the GTN.
		copyRoute(t, "LeipzigHalle - Holzdorf.flightplan", routes, saved.Add(time.Minute))
		time.Sleep(routeCheck)
		synctest.Wait()

		later, err := os.ReadFile(plan)
		if err != nil || len(later) == 0 || bytes.Equal(later, got) {
			t.Errorf("later plan %q, %v\n%s", later, err, out.String())
		}

		// Its points that aren't airports the sim has get their names, as
		// user waypoints; Padova's had none.
		wpt, err := os.ReadFile(filepath.Join(filepath.Dir(fpl), gtn.WaypointsName))
		if err != nil || !strings.HasPrefix(string(wpt), "VRP01,SDC VRP01,") {
			t.Errorf("user waypoints %q, %v\n%s", wpt, err, out.String())
		}

		cancel()
		<-done
	})
}

// A route just saved at the desk is told of in a balloon, by the airports
// kept, where MSFS has no airfield, but not if it has it by then, nor an
// hour after the last save.
func TestRunRoutesNoAirfield(t *testing.T) {
	t.Parallel()

	// As in TestRunRoutesGTN: nothing listens inside the bubble.
	taken, err := new(net.ListenConfig).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = taken.Close() })

	routes := t.TempDir()

	synctest.Test(t, func(t *testing.T) {
		env, links := testEnv(nil, notRunning), testLinks(t, nil)
		env.addr = taken.Addr().String()
		airports := slices.Repeat([]position.Airport{{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364}},
			position.WholeWorld)
		ctx, cancel := context.WithCancel(t.Context())

		var wg sync.WaitGroup

		wg.Go(func() {
			runRoutesWith(ctx, flags(t, "-routes", routes), links, testutil.Log(t), env)
		})

		saved := func(name string, airports []position.Airport) {
			links.server.airports.set(airports)
			copyRoute(t, name, routes, time.Now())
			time.Sleep(airfieldCheck)
			synctest.Wait()
		}

		saved("LeipzigHalle - Holzdorf.flightplan", airports)

		if b := links.notices.Next(); b == nil || !b.Warning ||
			b.Text != "MSFS has no airfield at the destination, the nearest is EDDP, 40 NM" {
			t.Errorf("told %+v", b)
		}

		saved("LeipzigHalle - Karlovy Vary.flightplan", airports)
		saved("LeipzigHalle - Karlovy Vary.flightplan",
			append(airports, position.Airport{Ident: "LKKV", Lat: 50.2030, Lon: 12.9150}))

		if b := links.notices.Next(); b != nil {
			t.Errorf("told though MSFS has it %+v", b)
		}

		for _, again := range []bool{false, true} {
			saved("Meerane - Altenburg.flightplan", airports)
			time.Sleep(50 * time.Minute)

			if again {
				saved("Meerane - Altenburg.flightplan", airports)
			}

			time.Sleep(10 * time.Minute)

			if b := links.notices.Next(); (b != nil) != again {
				t.Errorf("saved again %t, told an hour later %+v", again, b)
			}
		}

		cancel()
		wg.Wait()
	})
}

// The route SkyDemon saved over a SimBrief plan is told of in a balloon,
// once, and no longer once the plan is back before it is shown.
func TestRunRoutesSavedOver(t *testing.T) {
	t.Parallel()

	// As in TestRunRoutesGTN: nothing listens inside the bubble.
	taken, err := new(net.ListenConfig).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = taken.Close() })

	routes := t.TempDir()

	synctest.Test(t, func(t *testing.T) {
		env, links := testEnv(nil, notRunning), testLinks(t, nil)
		env.addr = taken.Addr().String()
		ctx, cancel := context.WithCancel(t.Context())

		var over atomic.Bool

		links.server.over = func(path string) string {
			if !over.Load() || filepath.Base(path) != simbrief.FileName {
				return ""
			}

			return "EDXA-EDXB"
		}

		var wg sync.WaitGroup

		wg.Go(func() {
			runRoutesWith(ctx, flags(t, "-routes", routes), links, testutil.Log(t), env)
		})

		saved := func(isOver bool) {
			over.Store(isOver)
			testutil.CopyFile(t, filepath.Join("..", "..", "internal", "flightplan", "testdata",
				"LeipzigHalle - Holzdorf.flightplan"), filepath.Join(routes, simbrief.FileName),
				time.Now())
			time.Sleep(airfieldCheck)
			synctest.Wait()
		}

		saved(false)

		if b := links.notices.Next(); b != nil {
			t.Errorf("told of the plan %+v", b)
		}

		saved(true)

		if b := links.notices.Next(); b == nil || !b.Warning ||
			b.Title != "SimBrief plan saved over" || b.Text != "SkyDemon saved an older route "+
			"over your SimBrief plan EDXA-EDXB. Close it in SkyDemon, then import again." {
			t.Errorf("told %+v", b)
		}

		saved(true)

		if b := links.notices.Next(); b != nil {
			t.Errorf("told again %+v", b)
		}

		saved(false)
		saved(true)
		saved(false)

		if b := links.notices.Next(); b != nil {
			t.Errorf("told with the plan back %+v", b)
		}

		cancel()
		wg.Wait()
	})
}

// copyRoute copies the flightplan name of the testdata into routes, saved
// at mod.
func copyRoute(t *testing.T, name, routes string, mod time.Time) {
	t.Helper()

	testutil.CopyFile(t, filepath.Join("..", "..", "internal", "flightplan", "testdata", name),
		filepath.Join(routes, name), mod)
}

// foreignInstall makes an MSFS installation whose Community folder holds
// another package of the plugin's name.
func foreignInstall(t *testing.T) string {
	t.Helper()

	user, packages := t.TempDir(), t.TempDir()
	target := filepath.Join(packages, "Community", plugin.Name)

	err := os.MkdirAll(target, 0o700)
	if err == nil {
		err = os.WriteFile(filepath.Join(target, "manifest.json"),
			[]byte(`{"creator":"Someone"}`), 0o600)
	}

	if err == nil {
		err = os.WriteFile(filepath.Join(user, "UserCfg.opt"),
			[]byte(`InstalledPackagesPath "`+packages+`"`+"\r\n"), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	return filepath.Join(user, "exe.xml")
}

// Only when every installation holds another package is what MSFS runs
// surely not SkyDemonConnect's.
func TestInstallPluginForeign(t *testing.T) {
	t.Parallel()

	ours, _ := oldPlugin(t)
	l := testutil.Log(t)

	st := testInstall(exexml.Installs{foreignInstall(t), ours[0]}, l, false)
	if st.Foreign || !st.Ours {
		t.Error("foreign with one installation of ours")
	}

	others := exexml.Installs{foreignInstall(t), foreignInstall(t)}
	if st := testInstall(others, l, false); !st.Foreign || st.Ours {
		t.Error("not foreign with others' packages only")
	}

	// An installation whose Community folder is gone tells nothing.
	gone := t.TempDir()

	err := os.WriteFile(filepath.Join(gone, "UserCfg.opt"),
		[]byte(`InstalledPackagesPath "`+filepath.Join(gone, "removed")+`"`+"\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	withGone := exexml.Installs{foreignInstall(t), filepath.Join(gone, "exe.xml")}
	if st := testInstall(withGone, l, false); !st.Foreign || st.Ours {
		t.Error("an installation without a Community folder counted")
	}
}

// The plugin's ID goes with the routes only where MSFS may run
// SkyDemonConnect's own package: with others' packages alone, the one
// MSFS runs mustn't be asked to restart for ours; where a copy run as
// administrator refused to update ours, it is asked to see the tray,
// which says how to update it. The log says where the routes go.
func TestRunRoutesForeign(t *testing.T) {
	t.Parallel()

	ours, _ := oldPlugin(t)
	refused, _ := oldPlugin(t)

	for _, tc := range []struct {
		name     string
		installs exexml.Installs
		owners   *plugin.Owners
		id, log  string
	}{
		{"ours", ours, nil, plugin.ID(), " go to the route plugin (G1000, G3000, G3X Touch) and the EFB\n"},
		{"others'", exexml.Installs{foreignInstall(t)}, nil, "", " may not reach the route plugin and the EFB: see above"},
		{
			"refused", refused, refusingOwners(), routeserver.PluginRefused,
			" may not reach the route plugin and the EFB: see above",
		},
	} {
		// A port of its own, known before: the server answers only a
		// request to the address it listens on.
		free, err := new(net.ListenConfig).Listen(t.Context(), "tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}

		env := testEnv(tc.installs, notRunning)
		env.addr = free.Addr().String()
		_ = free.Close()

		ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
		l, out := testutil.Logger()
		c := flags(t, "-routes", t.TempDir())
		links := testLinks(t, nil)
		links.owners = tc.owners

		runRoutesWith(ctx, c, links, l, env)
		cancel()

		rec := httptest.NewRecorder()
		links.server.srv.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(),
			http.MethodGet, "http://"+env.addr+"/route", nil))

		if got := rec.Header().Get(routeserver.PluginHeader); got != tc.id ||
			!strings.Contains(out.String(), tc.log) {
			t.Errorf("%s: plugin ID %q, want %q; log:\n%s", tc.name, got, tc.id, out.String())
		}
	}
}

// The pilot's user waypoints are named from SkyDemon's Waypoints folder
// beside its Routes folder, again when it changes, and the towns by the
// towns' local namer, with or without the other namers.
func TestSetNamers(t *testing.T) {
	t.Parallel()

	skyDemon := t.TempDir()
	routes, wpts := filepath.Join(skyDemon, "Routes"), filepath.Join(skyDemon, "Waypoints")

	for _, d := range []string{routes, wpts} {
		err := os.Mkdir(d, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	// The route's first point, a user waypoint, is at N504928.00
	// E0122745.00; its fifth is a town.
	now := time.Now()
	copyRoute(t, "Meerane - Altenburg.flightplan", routes, now)

	path := filepath.Join(wpts, "NoSync_SkyDemon Waypoints.userwaypoints.gpx")
	write := func(name string, mod time.Time) {
		err := os.WriteFile(path, []byte(`<gpx version="1.1" creator="SkyDemon" `+
			`xmlns="http://www.topografix.com/GPX/1/1">`+
			`<wpt lat="50.82444444" lon="12.46250000"><name>`+name+`</name>`+
			`<extensions><identifier /><category /></extensions></wpt></gpx>`), 0o600)
		if err == nil {
			err = os.Chtimes(path, mod, mod)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	write("Startfeld", now)

	towns := &townNames{
		local: localFunc(func(points []route.Point) []route.Name {
			names := make([]route.Name, len(points))
			for i, p := range points {
				if p.Type == "Town" {
					names[i] = route.Name{
						Name: "Testhausen", Ident: "TESTH", From: route.FromGeoNames,
					}
				}
			}

			return names
		}),
		namer: nil,
	}

	l, out := testutil.Logger()
	cfg := routeserver.Config{Dir: routes, Log: l}
	setNamers(&cfg, routeEnv{towns: func(*log.Logger) *townNames { return towns }}, nil, l)

	srv := routeserver.New(&cfg)

	get := func() string {
		t.Helper()

		req := httptest.NewRequestWithContext(t.Context(), http.MethodGet,
			"http://"+routeserver.Addr+routeserver.RoutePath+"?"+routeserver.PluginParam+"=x", nil)
		req.Host = routeserver.Addr
		req.Header.Set("Origin", "coui://html_ui")

		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)

		return rec.Body.String()
	}

	if body := get(); !strings.Contains(body,
		`"name":"Startfeld","ident":"START","nameFrom":"skydemon"`) ||
		!strings.Contains(body, `"name":"Testhausen","ident":"TESTH","nameFrom":"geonames"`) ||
		!strings.Contains(out.String(), "names of your user waypoints in SkyDemon on: 1 in "+
			"NoSync_SkyDemon Waypoints.userwaypoints.gpx, in "+wpts) {
		t.Errorf("%s\nlog:\n%s", body, out)
	}

	// Renamed in SkyDemon: the next answer has the new name.
	write("Zielfeld", now.Add(time.Second))

	if body := get(); !strings.Contains(body, `"name":"Zielfeld","ident":"ZIELF"`) {
		t.Errorf("renamed: %s\nlog:\n%s", body, out)
	}
}

// The route server tells the FIS of openAIP's namer, none of another.
func TestSetNamersFIS(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	live := newLiveOpenAIP(func() (*openaip.Namer, bool) { return nil, false }, nil)

	cfg := routeserver.Config{Dir: t.TempDir(), Log: l}
	setNamers(&cfg, routeEnv{namer: func(*log.Logger) route.Namer { return live }}, nil, l)

	if cfg.FIS == nil {
		t.Fatal("no FIS")
	}

	_, err := cfg.FIS(t.Context(), t.Context(), 47.8, 10.3, "EDMK")
	if !errors.Is(err, errNoOpenAIPKey) {
		t.Errorf("FIS: %v", err)
	}

	_, err = cfg.FISAloft(t.Context(), t.Context(), 47.8, 10.3, 4500)
	if !errors.Is(err, errNoOpenAIPKey) {
		t.Errorf("FIS aloft: %v", err)
	}

	other := routeserver.Config{Dir: t.TempDir(), Log: l}
	setNamers(&other, routeEnv{namer: func(*log.Logger) route.Namer { return keptNamer("X") }},
		nil, l)

	if other.FIS != nil || other.FISAloft != nil {
		t.Error("a FIS of another namer")
	}
}

// localFunc is a routeserver.LocalNamer of a func.
type localFunc func(points []route.Point) []route.Name

func (f localFunc) Local(points []route.Point) []route.Name { return f(points) }

// The routes dated ahead are kept in SkyDemonConnect's own folder, and
// nowhere without one.
func TestAheadFile(t *testing.T) {
	t.Parallel()

	if got := aheadFile(""); got != "" {
		t.Errorf("without a folder: %q", got)
	}

	if got := aheadFile("app"); got != filepath.Join("app", aheadRoutesFile) {
		t.Errorf("%q", got)
	}
}

// told is the text of the notice of p's oldest problem not told yet, ""
// for none, see routeProblems.notice.
func told(p *routeProblems) string {
	if n := p.notice(); n != nil {
		return n.Text
	}

	return ""
}

// Route problems are each told once, the oldest first, as they start,
// and listed while they last; one over before it was told isn't told,
// and one over before its notice was shown goes stale.
func TestRouteProblems(t *testing.T) {
	t.Parallel()

	var none *routeProblems

	none.set(problemPort)
	none.portFree()

	if none.notice() != nil || none.lines() != nil {
		t.Error("nil problems told")
	}

	p := new(routeProblems)
	p.set(problemRefused)
	p.set(problemPort)
	p.set(problemRefused)

	if got := p.lines(); len(got) != 2 || got[0] != problemRefused.line() ||
		got[1] != problemPort.line() {
		t.Errorf("lines %q", got)
	}

	n := p.notice()
	if n == nil || n.Title != tray.RoutesProblemTitle || !n.Warning || n.NoEFB ||
		n.Text != pluginRefusedText || n.Stale() {
		t.Fatalf("first %+v", n)
	}

	// Over before it was told: neither told nor listed.
	p.portFree()

	if got := told(p); got != "" || len(p.lines()) != 1 {
		t.Errorf("told %q, lines %q", got, p.lines())
	}

	// Over after its notice was taken, before it was shown: stale.
	p.set(problemPort)

	// The EFB app can't get it: a balloon also while MSFS runs.
	port := p.notice()
	if port == nil || port.Stale() || !port.NoEFB {
		t.Fatalf("port %+v", port)
	}

	p.portFree()

	if !port.Stale() || n.Stale() {
		t.Error("the port's notice not stale once over, or the refusal's")
	}

	// The token's is told, but not listed: it lasts until MSFS restarts.
	p.set(problemToken)

	if got := told(p); got != tokenFailedText || len(p.lines()) != 1 {
		t.Errorf("token: told %q, lines %q", got, p.lines())
	}

	for _, problem := range []routeProblem{
		problemToken, problemRefused, problemPort, problemBehindLink, problemServe,
		problemNotInstalled,
	} {
		if problem.text() == "" || len(problem.line()) > tray.MaxMenuLine ||
			len(problem.text()) >= balloon.MaxText {
			t.Errorf("problem %d: %q, %q", problem, problem.text(), problem.line())
		}
	}
}

// A plugin that couldn't be installed, or that isn't SkyDemonConnect's, is
// listed in the tray's menu while it lasts; one that failed is also told,
// once, and no update said to have failed. Installed later, it is over.
func TestPluginNotInstalledTold(t *testing.T) {
	t.Parallel()

	noCommunity := func(t *testing.T) (exexml.Installs, string) {
		t.Helper()

		installs, community := withoutPlugin(t)

		err := os.Remove(community)
		if err != nil {
			t.Fatal(err)
		}

		return installs, community
	}

	for _, tc := range []struct {
		name     string
		installs func(t *testing.T) (exexml.Installs, string)
		problem  routeProblem
		text     string
		blocks   bool
	}{
		{
			"no MSFS", func(*testing.T) (exexml.Installs, string) { return nil, "" },
			problemNoMSFS, "", true,
		},
		{"no Community folder", noCommunity, problemNotInstalled, pluginNotInstalledText, true},
		{"another package", func(t *testing.T) (exexml.Installs, string) {
			t.Helper()

			installs, community := withoutPlugin(t)

			err := os.Mkdir(filepath.Join(community, plugin.Name), 0o700)
			if err != nil {
				t.Fatal(err)
			}

			testutil.WriteFile(t, filepath.Join(community, plugin.Name, "manifest.json"),
				`{"title":"mine"}`)

			return installs, community
		}, problemForeign, "", false},
	} {
		installs, community := tc.installs(t)
		links := testLinks(t, nil)
		upkeep := newUpkeep(testEnv(installs, notRunning), links, "", testutil.Log(t))
		upkeep.Start()

		if got := links.problems.lines(); !slices.Equal(got, []string{tc.problem.line()}) ||
			len(tc.problem.line()) > tray.MaxMenuLine || told(links.problems) != tc.text ||
			links.problems.blocking() != tc.blocks {
			t.Errorf("%s: lines %q, blocking %v", tc.name, got, links.problems.blocking())
		}

		upkeep.OnGaveUp()

		if n := links.notices.Take(); (n == nil) != (tc.problem == problemNotInstalled) {
			t.Errorf("%s: given up, told %+v", tc.name, n)
		}

		if tc.problem != problemNotInstalled {
			continue
		}

		err := os.Mkdir(community, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		upkeep.Install(true)

		if got := links.problems.lines(); len(got) > 0 || links.problems.blocking() {
			t.Errorf("%s, installed later: lines %q", tc.name, got)
		}
	}
}

// A token that can't be read is told in the tray: the plugin MSFS runs
// may refuse the new one until MSFS restarts.
func TestTokenUnreadableTold(t *testing.T) {
	t.Parallel()

	installs, script := oldPlugin(t)

	err := os.WriteFile(filepath.Join(communityOf(t, script), plugin.Name,
		"skydemon-connect.json"), []byte(`{"version":`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	links := testLinks(t, nil)

	newUpkeep(testEnv(installs, notRunning), links, "", testutil.Log(t))

	if got := told(links.problems); got != tokenFailedText {
		t.Errorf("told %q", got)
	}

	if len(tokenFailedText) >= balloon.MaxText {
		t.Errorf("too long for a balloon: %d", len(tokenFailedText))
	}
}

// An update of the plugin given up after its tries is told once, in a
// warning short enough for a balloon.
func TestPluginGaveUpTold(t *testing.T) {
	t.Parallel()

	links := testLinks(t, nil)
	upkeep := newUpkeep(testEnv(nil, notRunning), links, "", testutil.Log(t))
	upkeep.OnGaveUp()

	if n := links.notices.Take(); n == nil || !n.Warning || n.Text != pluginNotUpdatedText ||
		len(n.Text) >= balloon.MaxText || links.notices.Take() != nil {
		t.Errorf("told %+v", n)
	}

	if len(noRoutesFolderText) >= balloon.MaxText {
		t.Errorf("too long for a balloon: %d", len(noRoutesFolderText))
	}
}

// The route server imports for the EFB app with the import it is given,
// the app's, as the tray does, and answers its question with the answer
// it is given.
func TestRunRoutesImports(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	links := testLinks(t, nil)
	links.server.importer = func(context.Context) (routeserver.Imported, error) {
		return routeserver.Imported{Text: "imported"}, nil
	}
	links.server.answer = func(
		_ context.Context,
		ask string,
		replace bool,
	) (routeserver.Imported, error) {
		return routeserver.Imported{Text: fmt.Sprint("answered ", ask, " ", replace)}, nil
	}

	addrs := make(chan string, 1)
	env := testEnv(nil, notRunning)
	env.listening.listen = func(ctx context.Context, addr string) (net.Listener, error) {
		listener, err := routeserver.Listen(ctx, addr)
		if err == nil {
			addrs <- listener.Addr().String()
		}

		return listener, err
	}

	c := flags(t, "-routes", t.TempDir())
	done := make(chan struct{})

	go func() {
		defer close(done)

		runRoutesWith(ctx, c, links, testutil.Log(t), env)
	}()

	t.Cleanup(func() {
		cancel()
		<-done
	})

	addr := <-addrs

	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://"+addr+routeserver.ImportPath, http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	req.Header.Set("Origin", "coui://html_ui")
	req.Header.Set(routeserver.FileHeader, "1")

	var (
		resp *http.Response
		got  routeserver.Imported
	)

	// Until it serves, which follows its listening at once.
	for range 100 {
		resp, err = http.DefaultClient.Do(req)
		if err == nil {
			break
		}

		time.Sleep(10 * time.Millisecond)
	}

	if err != nil {
		t.Fatal(err)
	}

	err = json.NewDecoder(resp.Body).Decode(&got)
	_ = resp.Body.Close()

	if resp.StatusCode != http.StatusOK || err != nil || got.Text != "imported" {
		t.Errorf("%d %+v, %v", resp.StatusCode, got, err)
	}

	req, err = http.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://"+addr+routeserver.AnswerPath+"?ask=Q1&replace=1", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	req.Header.Set("Origin", "coui://html_ui")
	req.Header.Set(routeserver.FileHeader, "1")

	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	got = routeserver.Imported{}
	err = json.NewDecoder(resp.Body).Decode(&got)
	_ = resp.Body.Close()

	if resp.StatusCode != http.StatusOK || err != nil || got.Text != "answered Q1 true" {
		t.Errorf("answer: %d %+v, %v", resp.StatusCode, got, err)
	}
}

// A listen that fails as the app quits isn't logged: whatever it failed
// with, e.g. the port in use while it was retried, doesn't matter then.
func TestListenForQuitting(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	l, out := testutil.Logger()
	inUse := addrInUseErr(t)
	listens := &listening{
		listen: func(context.Context, string) (net.Listener, error) {
			cancel()

			return nil, inUse
		},
		retry: time.Millisecond, giveUp: time.Second,
	}

	got := listens.listenFor(ctx, "127.0.0.1:0", new(routeProblems), l)
	if got != nil || out.String() != "" {
		t.Errorf("listener %v, log %q", got, out)
	}
}

// errNoDocuments is Windows not telling where the Documents folder is.
var errNoDocuments = errors.New("no Documents")

// errListen is a listen's failure for another reason than the port in
// use.
var errListen = errors.New("no sockets")

// A listen that fails for another reason than the port in use is logged
// and noted as a problem, which keeps the EFB app from the notices.
func TestListenForFailed(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	listens := &listening{
		listen: func(context.Context, string) (net.Listener, error) {
			return nil, errListen
		},
		retry: time.Millisecond, giveUp: time.Second,
	}
	problems := new(routeProblems)

	got := listens.listenFor(t.Context(), "127.0.0.1:0", problems, l)
	if got != nil || !strings.Contains(out.String(), "route: no sockets") ||
		!problems.lasts(problemServe) || !problems.blocking() ||
		told(problems) != serveFailedText {
		t.Errorf("listener %v, log %q, lines %q", got, out, problems.lines())
	}

	// After the port was told as taken: that is over, as it isn't tried
	// again.
	inUse := addrInUseErr(t)
	tries := 0
	listens.giveUp = 0
	listens.listen = func(context.Context, string) (net.Listener, error) {
		tries++
		if tries == 1 {
			return nil, inUse
		}

		return nil, errListen
	}
	problems = new(routeProblems)

	_ = listens.listenFor(t.Context(), "127.0.0.1:0", problems, l)
	if problems.lasts(problemPort) || !problems.lasts(problemServe) ||
		!slices.Equal(problems.lines(), []string{problemServe.line()}) {
		t.Errorf("after the port taken: lines %q", problems.lines())
	}
}

// Muted, with SkyDemon routes off, a problem is neither told nor listed,
// but keeps the EFB app from the notices all the same.
func TestRouteProblemsMuted(t *testing.T) {
	t.Parallel()

	p := new(routeProblems)
	p.mute()
	p.set(problemPort)

	if !p.blocking() || p.lines() != nil || p.notice() != nil {
		t.Errorf("muted: blocking %v, lines %q", p.blocking(), p.lines())
	}
}

// failingListener fails at once, as a listener Windows took away might.
type failingListener struct{ fakeListener }

func (*failingListener) Accept() (net.Conn, error) { return nil, errListen }

// failingAfter fails after it served for after, unless closed before.
type failingAfter struct {
	fakeListener

	after time.Duration
}

func (f *failingAfter) Accept() (net.Conn, error) {
	select {
	case <-time.After(f.after):
		return nil, errListen
	case <-f.closed:
		return nil, net.ErrClosed
	}
}

// A route server that served a while before it stopped serving waits as
// little as at first before it listens again: its failure is a new one,
// whose problem is told anew, not ended at once.
func TestServeRoutesFailsAgainLater(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		l := testutil.Log(t)
		env := testEnv(nil, notRunning)
		env.listening.retry = time.Second

		var (
			timesMu sync.Mutex
			times   []time.Duration
		)

		start := time.Now()
		env.listening.listen = func(context.Context, string) (net.Listener, error) {
			timesMu.Lock()

			times = append(times, time.Since(start))
			n := len(times)

			timesMu.Unlock()

			closed := make(chan struct{})

			switch n {
			case 1, 2:
				return &failingListener{fakeListener{closed: closed}}, nil
			case 3:
				return &failingAfter{fakeListener{closed: closed}, 2 * servedWhile}, nil
			}

			return &fakeListener{closed: closed}, nil
		}

		problems := new(routeProblems)
		srv := routeserver.New(&routeserver.Config{Dir: t.TempDir(), Log: l})

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			serveRoutes(ctx, srv, &env, problems, l)
			close(done)
		}()

		// Failed at 0 and 1 s, served from 3 s for two minutes, failing
		// then: listened on again a second later, not after four.
		time.Sleep(3*time.Second + 2*servedWhile)
		synctest.Wait()

		if !problems.lasts(problemServe) {
			t.Error("the failure after serving a while not noted")
		}

		time.Sleep(time.Second)
		synctest.Wait()

		timesMu.Lock()
		got := slices.Clone(times)
		timesMu.Unlock()

		want := []time.Duration{0, time.Second, 3 * time.Second, 4*time.Second + 2*servedWhile}
		if !slices.Equal(got, want) {
			t.Errorf("listened at %v, want %v", got, want)
		}

		cancel()
		<-done
	})
}

// A route server that stops serving before the app quits is logged,
// noted as a problem, and listened on again, backing off, also after a
// listen that fails then; the problem ends once it served servedWhile:
// its forms stay, e.g. for the tray.
func TestServeRoutesFailed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()
		env := testEnv(nil, notRunning)
		env.listening.retry = time.Second

		var listens atomic.Int32

		served := make(chan struct{})
		env.listening.listen = func(context.Context, string) (net.Listener, error) {
			switch listens.Add(1) {
			case 1:
				return &failingListener{fakeListener{closed: make(chan struct{})}}, nil
			case 2:
				return nil, errListen
			}

			close(served)

			return &fakeListener{closed: make(chan struct{})}, nil
		}

		problems := new(routeProblems)
		srv := routeserver.New(&routeserver.Config{
			Dir: t.TempDir(), Log: l, Open: func(string) error { return nil },
		})

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			serveRoutes(ctx, srv, &env, problems, l)
			close(done)
		}()

		synctest.Wait()

		if !problems.lasts(problemServe) || !strings.Contains(out.String(), "no sockets") ||
			errors.Is(srv.OpenVATSIMRoute("the tray", 0, ""), routeserver.ErrStopping) {
			t.Errorf("lines %q, log:\n%s", problems.lines(), out.String())
		}

		// Again after a second, then two.
		time.Sleep(time.Second)
		synctest.Wait()

		if listens.Load() != 2 {
			t.Errorf("listened %d times", listens.Load())
		}

		time.Sleep(2 * time.Second)
		<-served
		synctest.Wait()

		if !problems.lasts(problemServe) {
			t.Error("over as soon as it listens")
		}

		time.Sleep(servedWhile)
		synctest.Wait()

		if problems.lasts(problemServe) {
			t.Errorf("serving again: lines %q", problems.lines())
		}

		cancel()
		<-done
	})
}

// Without a Documents folder, and without -routes, there are no routes:
// the log says to set -routes, the forms that no server runs, the tray's
// menu why, and a warning that the routes aren't served; the route
// plugin and the EFB app are told why, not that SkyDemonConnect doesn't
// run, with the sim's flight, the notices, which the EFB app gets, and
// that the sim's METARs are wanted.
func TestRunRoutesNoDocuments(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	links := testLinks(t, nil)
	links.server.simFlight = func() int { return 2 }
	weather := feed.New(feed.Outputs{UDP: discardUDP{}, Name: "T"}, l)
	weather.SetTargets([]netip.AddrPort{netip.MustParseAddrPort("127.0.0.1:49002")}, nil)
	weather.SetLive(true)
	links.server.weather = weather
	// MSFS runs: the notices are held for the EFB app, unless it can't
	// get them.
	links.notices = newNoticeHub(func() bool { return true }, l)
	notices := noticesOf(&links)
	installs, _ := withoutPlugin(t)
	env := testEnv(installs, notRunning)
	env.documents = func() (string, error) { return "", errNoDocuments }
	addrs := listenedOn(&env)

	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})

	go func() {
		runRoutesWith(ctx, &config{}, links, l, env)
		close(done)
	}()

	defer func() {
		cancel()
		<-done
	}()

	addr := servedAt(t, addrs, out)

	_, answer := proofFromQuery(t, addr,
		"&"+routeserver.PluginParam+"=efb&"+routeserver.ClientParam+"="+routeserver.ClientEFB)
	body := string(answer.Body)

	if answer.Status != http.StatusNotFound || !strings.Contains(body, noDocumentsReason) ||
		!strings.Contains(body, `"simFlight":2`) || !strings.Contains(body, noRoutesFolderText) ||
		!strings.Contains(body, `"gdl90Weather":1`) ||
		!strings.Contains(body, `"version":"`+version+`"`) {
		t.Errorf("%d %s", answer.Status, body)
	}

	failed, srv := links.server.wontRun(), links.server.current()

	status := routeStatus(links.server, nil, links.problems)()

	if !failed || srv != nil || notices.Unreachable() ||
		!slices.Equal(status, []string{noDocumentsLine}) ||
		!strings.Contains(out.String(), "set -routes to SkyDemon's Routes folder") {
		t.Errorf("failed %v, server %v, unreachable %v, status %q, log:\n%s", failed, srv,
			notices.Unreachable(), status, out.String())
	}
}

// runRoutes, and with -no-route runRoutesOff, set up as the app does,
// return once ctx is done, here at once: what they start ends with it.
// Not parallel: the user's folders are the test's, so that nothing is
// written to the real ones.
func TestRunRoutesCancelled(t *testing.T) {
	if len(exexml.Find()) > 0 {
		t.Skip("MSFS is installed here, whose plugin runRoutes would update")
	}

	home := t.TempDir()
	for _, env := range []string{"HOME", "USERPROFILE", "XDG_CACHE_HOME", "LOCALAPPDATA"} {
		t.Setenv(env, home)
	}

	t.Setenv(openAIPKeyEnv, "")

	for _, args := range [][]string{
		{"-routes", t.TempDir()},
		{"-no-route"},
	} {
		ctx, cancel := context.WithCancel(t.Context())
		cancel()

		// The EFB app's page is served, with the routes on or off.
		var listened atomic.Int32

		links := testLinks(t, nil)
		links.server.window = newPageWindow(testutil.Log(t), nil)
		links.server.window.listen = func(context.Context, string) (net.Listener, error) {
			listened.Add(1)

			return nil, errNoIPv6
		}

		done := make(chan struct{})

		go func() {
			runRoutes(ctx, flags(t, args...), links, testutil.Log(t))
			close(done)
		}()

		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Fatalf("%q: still running", args)
		}

		if listened.Load() == 0 {
			t.Errorf("%q: the EFB app's page isn't served", args)
		}
	}
}

// -routes is the routes folder, else SkyDemon's own in Documents.
func TestRoutesFolder(t *testing.T) {
	t.Parallel()

	dir, err := routesFolder(&config{routes: `D:\Routes`}, nil)
	if err != nil || dir != `D:\Routes` {
		t.Errorf("-routes: %q, %v", dir, err)
	}

	dir, err = routesFolder(&config{}, nil)
	if err == nil && !strings.HasSuffix(dir, filepath.Join("SkyDemon", "Routes")) {
		t.Errorf("default: %q", dir)
	}
}
