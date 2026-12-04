package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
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

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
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

// testEnv is a routeEnv with installs, MSFS running as running says, and
// the route server on a port of its own.
func testEnv(installs exexml.Installs, running func() bool) routeEnv {
	return routeEnv{
		installs: installs,
		running:  running,
		addr:     "127.0.0.1:0",
		check:    10 * time.Millisecond,
		retry:    10 * time.Millisecond,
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

	return routeLinks{
		gtn:        w,
		forms:      newForms("", testutil.Log(t)),
		msfsClosed: notRunning,
		connected:  func() bool { return true },
		installed:  new(atomic.Bool),
		problems:   new(routeProblems),
	}
}

// oldPlugin makes an MSFS installation with an older plugin and returns it
// and the plugin's script.
func oldPlugin(t *testing.T) (exexml.Installs, string) {
	t.Helper()

	installs, community := withoutPlugin(t)
	installPlugin(installs, "", testutil.Log(t), true)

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

// An update found while MSFS runs waits until MSFS is closed, or until the
// app stops with MSFS closed.
func TestUpdatePluginLater(t *testing.T) {
	t.Parallel()

	for _, closed := range []string{"while running", "at the end"} {
		installs, script := oldPlugin(t)

		synctest.Test(t, func(t *testing.T) {
			var running atomic.Bool

			running.Store(true)

			env := testEnv(installs, running.Load)
			l := testutil.Log(t)

			if !installPlugin(installs, "", l, !env.running()).Later {
				t.Fatalf("%s: no update left for later", closed)
			}

			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()

			done := make(chan struct{})

			var updated atomic.Bool

			go func() {
				updatePluginLater(ctx, l, env, routeLinks{msfsClosed: notRunning},
					func(refused bool) { updated.Store(!refused) })
				close(done)
			}()

			time.Sleep(env.retry)
			synctest.Wait()

			if !isOld(t, script) || updated.Load() {
				t.Fatalf("%s: updated while MSFS runs", closed)
			}

			running.Store(false)

			if closed == "while running" {
				time.Sleep(env.retry)
				synctest.Wait()

				if isOld(t, script) || !updated.Load() {
					t.Fatalf("%s: not updated once MSFS was closed", closed)
				}
			}

			cancel()
			<-done

			if isOld(t, script) {
				t.Errorf("%s: not updated once MSFS was closed", closed)
			}
		})
	}
}

// A copy started by hand updates the plugin while MSFS restarts, closed for
// a few seconds only, not 30 s later, when MSFS runs again.
func TestUpdatePluginQuickRestart(t *testing.T) {
	t.Parallel()

	installs, script := oldPlugin(t)

	synctest.Test(t, func(t *testing.T) {
		var running atomic.Bool

		running.Store(true)

		env := testEnv(installs, running.Load)
		env.check, env.retry = pluginCheck, pluginRetry

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			updatePluginLater(ctx, testutil.Log(t), env, routeLinks{msfsClosed: notRunning},
				func(bool) {})
			close(done)
		}()

		time.Sleep(10 * time.Second)
		running.Store(false)
		time.Sleep(2 * time.Second)
		running.Store(true)
		synctest.Wait()

		cancel()
		<-done

		if isOld(t, script) {
			t.Error("not updated while MSFS restarted")
		}
	})
}

// An update that failed is tried again at once when MSFS closes again, not
// only after pluginRetry.
func TestUpdatePluginRetriesAfterMSFS(t *testing.T) {
	t.Parallel()

	installs, script, unlock := lockedCommunity(t)

	synctest.Test(t, func(t *testing.T) {
		var running atomic.Bool

		l, out := testutil.Logger()
		env := testEnv(installs, running.Load)
		env.retry = time.Hour

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			updatePluginLater(ctx, l, env, routeLinks{msfsClosed: notRunning}, func(bool) {})
			close(done)
		}()

		// Tried once, and pluginQuick times right after.
		time.Sleep((pluginQuick + 3) * env.check)
		synctest.Wait()

		if n := strings.Count(out.String(), "MSFS plugin: install"); n != 1+pluginQuick {
			t.Fatalf("tried %d times:\n%s", n, out.String())
		}

		running.Store(true)
		time.Sleep(5 * env.check)
		unlock()
		running.Store(false)
		time.Sleep(5 * env.check)
		synctest.Wait()

		if isOld(t, script) {
			t.Errorf("not tried again once MSFS closed again:\n%s", out.String())
		}

		running.Store(true)
		cancel()
		<-done
	})
}

// An update that fails just after MSFS closed, e.g. with files MSFS still
// held, is tried again each second for a few seconds, and lands before
// MSFS, restarted, runs again.
func TestUpdatePluginQuickRetry(t *testing.T) {
	t.Parallel()

	installs, script, unlock := lockedCommunity(t)

	synctest.Test(t, func(t *testing.T) {
		var running atomic.Bool

		running.Store(true)

		l, out := testutil.Logger()
		env := testEnv(installs, running.Load)
		env.check, env.retry = pluginCheck, pluginRetry

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			updatePluginLater(ctx, l, env, routeLinks{msfsClosed: notRunning}, func(bool) {})
			close(done)
		}()

		time.Sleep(10*time.Second + pluginCheck/2)
		running.Store(false)
		time.Sleep(pluginCheck)
		synctest.Wait()

		if n := strings.Count(out.String(), "MSFS plugin: install"); n != 1 {
			t.Fatalf("tried %d times:\n%s", n, out.String())
		}

		// MSFS lets go of its files, and starts again 3 s after closing.
		unlock()
		time.Sleep(2 * pluginCheck)
		running.Store(true)
		synctest.Wait()

		if isOld(t, script) {
			t.Errorf("not updated before MSFS ran again:\n%s", out.String())
		}

		cancel()
		<-done
	})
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

// lockedCommunity is oldPlugin's installation with a Community folder
// nothing can be created in, so that an update fails, and a func that
// unlocks it.
func lockedCommunity(t *testing.T) (exexml.Installs, string, func()) {
	t.Helper()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be written to")
	}

	installs, script := oldPlugin(t)
	community := communityOf(t, script)

	err := os.Chmod(community, 0o500) //nolint:gosec // a folder: read and list only
	if err != nil {
		t.Fatal(err)
	}

	unlock := func() {
		err := os.Chmod(community, 0o700) //nolint:gosec // a folder, as it was
		if err != nil {
			t.Error(err)
		}
	}

	t.Cleanup(unlock)

	return installs, script, unlock
}

// An update that fails, e.g. with files MSFS still held, is tried again.
func TestUpdatePluginRetries(t *testing.T) {
	t.Parallel()

	installs, script, unlock := lockedCommunity(t)

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()
		env := testEnv(installs, notRunning)

		if !installPlugin(installs, "", l, true).Later {
			t.Fatalf("update not left for later:\n%s", out.String())
		}

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		done := make(chan struct{})

		go func() {
			updatePluginLater(ctx, l, env, routeLinks{msfsClosed: notRunning}, func(bool) {})
			close(done)
		}()

		unlock()
		time.Sleep(env.retry)
		synctest.Wait()

		if isOld(t, script) || !strings.Contains(out.String(), "MSFS plugin: install") {
			t.Errorf("not updated after a failure:\n%s", out.String())
		}

		<-done
	})
}

// An update that keeps failing is given up after pluginTries and the
// quick retries, until the next start: the plugin MSFS runs is still told
// that it waits.
func TestUpdatePluginGivesUp(t *testing.T) {
	t.Parallel()

	installs, script, _ := lockedCommunity(t)

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()
		env := testEnv(installs, notRunning)
		done := make(chan struct{})

		var over atomic.Bool

		go func() {
			updatePluginLater(t.Context(), l, env, routeLinks{msfsClosed: notRunning},
				func(bool) { over.Store(true) })
			close(done)
		}()

		time.Sleep((pluginTries + pluginQuick) * env.retry)
		synctest.Wait()

		select {
		case <-done:
		default:
			t.Fatalf("still trying after %d tries:\n%s", pluginTries, out.String())
		}

		want := "route: MSFS plugin not updated after 10 tries; it is updated the next time " +
			"SkyDemonConnect starts and MSFS is closed or closes"
		if !isOld(t, script) || over.Load() || !strings.Contains(out.String(), want) ||
			strings.Count(out.String(), "MSFS plugin: install") != pluginTries+pluginQuick {
			t.Errorf("log:\n%s", out.String())
		}
	})
}

// At the end, an update pending waits for MSFS to be gone only when the
// app stops because MSFS closed; a Quit with MSFS running leaves it for the
// next start at once.
func TestUpdatePluginAtEnd(t *testing.T) {
	t.Parallel()

	for _, closed := range []bool{true, false} {
		installs, script := oldPlugin(t)

		synctest.Test(t, func(t *testing.T) {
			env := testEnv(installs, nil)
			env.check, env.retry, env.exitWait = time.Hour, time.Hour, time.Second

			// MSFS takes 100 ms to close once the app stops.
			var stoppedAt time.Time

			env.running = func() bool {
				return stoppedAt.IsZero() || time.Since(stoppedAt) < 100*time.Millisecond
			}

			l, out := testutil.Logger()
			ctx, cancel := context.WithCancel(t.Context())
			done := make(chan struct{})

			links := routeLinks{msfsClosed: func() bool { return closed }}

			go func() {
				updatePluginLater(ctx, l, env, links, func(bool) {})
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
				(!closed && took > 0) {
				t.Errorf("MSFS closed %v: updated %v after %v\n%s",
					closed, updated, took, out.String())
			}
		})
	}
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
			env.check, env.retry, env.exitWait = time.Hour, time.Hour, msfsExitWait

			l, out := testutil.Logger()
			ctx, ending := withEnding(t.Context())
			ctx, cancel := context.WithCancel(ctx)
			done := make(chan struct{})

			links := routeLinks{msfsClosed: func() bool { return true }}

			go func() {
				updatePluginLater(ctx, l, env, links, func(bool) {})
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

// runRoutes serves until it is stopped, the forms with it.
func TestRunRoutes(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()

	c := flags(t, "-routes", t.TempDir())
	links := testLinks(t, nil)
	runRoutesWith(ctx, c, links, l, testEnv(nil, notRunning))

	want := "route: routes saved in " + c.routes + "; no avionics found"
	if !strings.Contains(out.String(), want) || strings.Contains(out.String(), "listen") {
		t.Errorf("log:\n%s", out.String())
	}

	links.forms.mu.Lock()
	defer links.forms.mu.Unlock()

	if links.forms.srv == nil || links.forms.failed {
		t.Errorf("the forms have no server: failed %v", links.forms.failed)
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

	if !testutil.WaitFor(5*time.Second, func() bool {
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

	if !testutil.WaitFor(5*time.Second, func() bool { return updated(script) }) {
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

		if links.installed.Load() != running {
			t.Errorf("MSFS running %v: installed told %v", running, links.installed.Load())
		}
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

	select {
	case addr := <-addrs:
		return addr, out, done, cancel
	case <-time.After(5 * time.Second):
		t.Fatalf("not serving:\n%s", out.String())
	}

	return "", nil, nil, nil
}

// proofFrom is the route server's proof of its answer to a request with
// nonce, from the sim, at addr, and that answer.
func proofFrom(t *testing.T, addr, nonce string) (string, *routeserver.Answer) {
	t.Helper()

	target := routeserver.RoutePath + "?" + routeserver.NonceParam + "=" + nonce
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

	const nonce = "00112233445566778899aabbccddeeff"

	installs, community := withoutPlugin(t)

	tokens, proofs := make([]string, 0, 2), make([]string, 0, 2)
	answers := make([]*routeserver.Answer, 0, 2)

	for range 2 {
		addr, out, done, cancel := serveTestRoutes(t, installs, notRunning)
		proof, answer := proofFrom(t, addr, nonce)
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
	}
}

// With SkyDemon routes off, the plugin, left as it is, is told so, with
// the proof of the token it was installed with, rather than that
// SkyDemonConnect doesn't run.
func TestRunRoutesOff(t *testing.T) {
	t.Parallel()

	const nonce = "00112233445566778899aabbccddeeff"

	installs, script := oldPlugin(t)
	l, out := testutil.Logger()

	ctx, cancel := context.WithCancel(t.Context())
	addrs := make(chan string, 1)
	done := make(chan struct{})

	env := testEnv(installs, notRunning)
	env.listening.listen = func(ctx context.Context, addr string) (net.Listener, error) {
		listener, err := routeserver.Listen(ctx, addr)
		if err == nil {
			addrs <- listener.Addr().String()
		}

		return listener, err
	}

	go func() {
		runRoutesOffWith(ctx, l, env)
		close(done)
	}()

	defer func() {
		cancel()
		<-done
	}()

	var addr string

	select {
	case addr = <-addrs:
	case <-time.After(5 * time.Second):
		t.Fatalf("not serving:\n%s", out.String())
	}

	proof, answer := proofFrom(t, addr, nonce)

	if answer.Status != http.StatusNotFound ||
		!strings.Contains(string(answer.Body), routeserver.RoutesOffReason) ||
		proof != routeserver.Proof(stampToken(t, communityOf(t, script)), answer) {
		t.Errorf("%d %s, proof %q", answer.Status, answer.Body, proof)
	}

	if updated(script) || !strings.Contains(out.String(), "route: SkyDemon routes off") {
		t.Errorf("updated %v; log:\n%s", updated(script), out.String())
	}
}

// A plugin of an older SkyDemonConnect, without a token, found while MSFS
// runs gets the token the route server proves with meanwhile, once MSFS
// closed.
func TestRunRoutesTokenLater(t *testing.T) {
	t.Parallel()

	const nonce = "00112233445566778899aabbccddeeff"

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
	proof, answer := proofFrom(t, addr, nonce)

	running.Store(false)

	if !testutil.WaitFor(5*time.Second, func() bool { return updated(script) }) {
		t.Fatalf("not updated once MSFS closed:\n%s", out.String())
	}

	if !strings.Contains(out.String(), "route: MSFS plugin gets a new token") ||
		proof != routeserver.Proof(stampToken(t, community), answer) {
		t.Errorf("proof %q, stamp %q; log:\n%s", proof, stampToken(t, community), out.String())
	}
}

// A token that couldn't be read is logged and told: the plugin MSFS runs
// may refuse the new one. Once copied, the copy's is used instead.
func TestPluginTokenUnreadable(t *testing.T) {
	t.Parallel()

	installs, script := oldPlugin(t)

	err := os.WriteFile(filepath.Join(communityOf(t, script), plugin.Name,
		"skydemon-connect.json"), []byte(`{"version":`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	problem := new(routeProblems)
	tokenCopy := filepath.Join(t.TempDir(), plugin.TokenCopyName)

	token := pluginToken(installs, tokenCopy, 0, problem, l)
	if len(token) != 32 || told(problem) != tokenFailedText ||
		!strings.Contains(out.String(), "; a new token is used") {
		t.Errorf("token %q; log:\n%s", token, out.String())
	}

	// The next time, the copy kept of it, without a problem.
	l, out = testutil.Logger()

	if got := pluginToken(installs, tokenCopy, 0, problem, l); got != token ||
		told(problem) != "" || !strings.Contains(out.String(), "; the token kept in "+tokenCopy) {
		t.Errorf("token %q, kept %q; log:\n%s", got, token, out.String())
	}

	if len(tokenFailedText) >= 256 {
		t.Errorf("too long for a balloon: %d", len(tokenFailedText))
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
		st := installPlugin(tc.installs, "", l, false)
		if got := pluginOf(true, st); got != tc.want {
			t.Errorf("%s: %v, want %v (%+v)", tc.name, got, tc.want, st)
		}
	}
}

// A package that can't be looked at, e.g. denied, may be the plugin, and
// is tried again, as the log says.
func TestInstallPluginDenied(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be searched")
	}

	installs, script := oldPlugin(t)
	community := communityOf(t, script)

	err := os.Chmod(community, 0o200) // a folder: neither listed nor searched
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(community, 0o700) }) //nolint:gosec // a folder, as it was

	l, out := testutil.Logger()

	st := installPlugin(installs, "", l, true)
	if got := pluginOf(true, st); got != pluginUnsure || !st.Later || st.Foreign {
		t.Errorf("%v, %+v; log:\n%s", got, st, out.String())
	}

	if !strings.Contains(out.String(), "permission denied") {
		t.Errorf("log:\n%s", out.String())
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
// with what to do, also while MSFS runs, before the update would come;
// it isn't tried again, and the plugin MSFS runs is told to quit MSFS
// meanwhile, not to restart it, which wouldn't update it.
func TestInstallPluginRefused(t *testing.T) {
	t.Parallel()

	for _, running := range []bool{true, false} {
		installs, script := oldPlugin(t)
		env := testEnv(installs, func() bool { return running })
		links := testLinks(t, nil)
		links.owners = refusingOwners()
		l, out := testutil.Logger()

		st := installAtStart(env, links, l)

		if st.Refused == nil || st.Later || !isOld(t, script) ||
			told(links.problems) != pluginRefusedText || told(links.problems) != "" ||
			!strings.Contains(out.String(), "not installed or updated by this copy, run as "+
				"administrator") {
			t.Errorf("running %v: %+v; log:\n%s", running, st, out.String())
		}
	}

	// Refused once MSFS closed: not tried again.
	synctest.Test(t, func(t *testing.T) {
		installs, script := oldPlugin(t)
		env := testEnv(installs, notRunning)
		links := testLinks(t, nil)
		links.owners = refusingOwners()

		var updated, refused atomic.Bool

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		done := make(chan struct{})

		go func() {
			updatePluginLater(ctx, testutil.Log(t), env, links, func(isRefused bool) {
				refused.Store(isRefused)
				updated.Store(!isRefused)
			})
			close(done)
		}()

		time.Sleep(env.check)
		synctest.Wait()

		select {
		case <-done:
		default:
			t.Error("tried again")
		}

		if updated.Load() || !refused.Load() || !isOld(t, script) ||
			told(links.problems) != pluginRefusedText {
			t.Errorf("updated %v, refused %v", updated.Load(), refused.Load())
		}
	})

	if len(gtn.RefusedText) >= tray.MaxBalloon {
		t.Errorf("the GTN's too long for a balloon: %d", len(gtn.RefusedText))
	}

	if len(pluginRefusedText) >= tray.MaxBalloon {
		t.Errorf("too long for a balloon: %d", len(pluginRefusedText))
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
	links.forms.open = func(u string) error {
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

	if !testutil.WaitFor(5*time.Second, func() bool {
		first = told(links.problems)

		return first != ""
	}) {
		t.Fatalf("not told:\n%s", out.String())
	}

	cancel()
	<-done

	// Stopped without ever serving: no form opens from the tray.
	form := vatsimTray()
	if text, _ := links.forms.fileNow(&form); !strings.HasSuffix(text,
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

// gone waits for MSFS to close, but not forever.
func TestGone(t *testing.T) {
	t.Parallel()

	calls := 0
	closing := func() bool {
		calls++

		return calls < 3
	}

	if !gone(closing, time.Second, time.Millisecond, nil) || calls != 3 {
		t.Errorf("closing: %d calls", calls)
	}

	if gone(func() bool { return true }, 5*time.Millisecond, time.Millisecond, nil) {
		t.Error("still running, yet gone")
	}
}

// A copy run as administrator writes for the TDS GTNXi only while its
// check finds the folder safe, asked before each write, of the plan into
// FPL and of the user waypoints into GTNXi, and logs why not: the user
// waypoints wait for the plan.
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

	w := newGTN(programData, check, l)
	if w == nil {
		t.Fatal("no GTN")
	}

	defer w.Close()

	plan := filepath.Join(fpl, gtn.Name+".gfp")
	gtnxi := filepath.Dir(fpl)
	waypoints := filepath.Join(gtnxi, gtn.WaypointsName)

	w.SetNamedRoute(
		&route.Route{Name: "Safe", Points: []route.Point{{Lat: 51, Lon: 12}, {Lat: 52, Lon: 13}}},
		true,
	)

	_, err = os.Stat(plan)
	_, wptErr := os.Stat(waypoints)

	if err != nil || wptErr != nil || !slices.Equal(checked, []string{fpl, gtnxi}) {
		t.Errorf("a safe folder: %v, %v, checked %q", err, wptErr, checked)
	}

	_ = os.Remove(plan)
	safe = false

	w.SetNamedRoute(
		&route.Route{Name: "Unsafe", Points: []route.Point{{Lat: 50, Lon: 12}, {Lat: 52, Lon: 13}}},
		true,
	)

	_, err = os.Stat(plan)
	if err == nil || len(checked) != 3 ||
		!strings.Contains(out.String(), "not written as administrator: "+fpl+" is a link") ||
		!strings.Contains(out.String(), "checked before each write") {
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

		w.SetAirports([]position.Airport{
			{Ident: "LIPU", Lat: 45.3958, Lon: 11.8478},
			{Ident: "LIPH", Lat: 45.6484, Lon: 12.1944},
		})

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

	st := installPlugin(exexml.Installs{foreignInstall(t), ours[0]}, "", l, false)
	if st.Foreign || !st.Ours {
		t.Error("foreign with one installation of ours")
	}

	others := exexml.Installs{foreignInstall(t), foreignInstall(t)}
	if st := installPlugin(others, "", l, false); !st.Foreign || st.Ours {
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
	if st := installPlugin(withGone, "", l, false); !st.Foreign || st.Ours {
		t.Error("an installation without a Community folder counted")
	}
}

// What an older plugin is told of its update: to quit MSFS while it
// waits, to see the tray once refused, at the start or later, and
// nothing once done.
func TestPluginUpdate(t *testing.T) {
	t.Parallel()

	var p pluginUpdate

	state := func() [2]bool { return [2]bool{p.updating.Load(), p.refused.Load()} }

	p.start(plugin.Summary{Later: true})

	if got := state(); got != [2]bool{true, false} {
		t.Errorf("waiting: %v", got)
	}

	p.settle(true)

	if got := state(); got != [2]bool{false, true} {
		t.Errorf("refused later: %v", got)
	}

	p.settle(false)

	if got := state(); got != [2]bool{false, false} {
		t.Errorf("done: %v", got)
	}

	p.start(plugin.Summary{Refused: os.ErrPermission})

	if got := state(); got != [2]bool{false, true} {
		t.Errorf("refused at the start: %v", got)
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
		links.forms.srv.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(),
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

// told is the text of the balloon of p's oldest problem not told yet, ""
// for none, see routeProblems.take.
func told(p *routeProblems) string {
	if b := p.take(); b != nil {
		return b.Text
	}

	return ""
}

// Route problems are each told once, the oldest first, as they start,
// and listed while they last; one over before it was told isn't told.
func TestRouteProblems(t *testing.T) {
	t.Parallel()

	var none *routeProblems

	none.set(problemPort)
	none.portFree()

	if none.take() != nil || none.lines() != nil {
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

	b := p.take()
	if b == nil || b.Title != tray.RoutesProblemTitle || !b.Warning || b.Text != pluginRefusedText {
		t.Fatalf("first %+v", b)
	}

	// Over before it was told: neither told nor listed.
	p.portFree()

	if got := told(p); got != "" || len(p.lines()) != 1 {
		t.Errorf("told %q, lines %q", got, p.lines())
	}

	// The token's is told, but not listed: it lasts until MSFS restarts.
	p.set(problemToken)

	if got := told(p); got != tokenFailedText || len(p.lines()) != 1 {
		t.Errorf("token: told %q, lines %q", got, p.lines())
	}

	for _, problem := range []routeProblem{problemToken, problemRefused, problemPort} {
		if problem.text() == "" || len(problem.line()) > tray.MaxMenuLine ||
			len(problem.text()) >= tray.MaxBalloon {
			t.Errorf("problem %d: %q, %q", problem, problem.text(), problem.line())
		}
	}
}

// A balloonSlot hands out the latest balloon given, once.
func TestBalloonSlot(t *testing.T) {
	t.Parallel()

	var none *balloonSlot

	none.add(warningBalloon("x"))

	if none.take() != nil {
		t.Error("nil slot took a balloon")
	}

	slot := new(balloonSlot)
	slot.add(nil)
	slot.add(warningBalloon("1"))
	slot.add(warningBalloon("2"))

	if b := slot.take(); b == nil || b.Text != "2" {
		t.Errorf("took %+v", b)
	}

	if slot.take() != nil {
		t.Error("took it twice")
	}
}
