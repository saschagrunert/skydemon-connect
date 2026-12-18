package plugin

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testPace is a Pace of a test: quick, with DefaultPace's counts.
func testPace() Pace {
	return Pace{
		Check: 10 * time.Millisecond, Retry: 10 * time.Millisecond,
		Quick: DefaultPace().Quick, Tries: DefaultPace().Tries,
	}
}

// oldUpkeep is an Upkeep of an MSFS installation whose plugin is an older
// build's, see changeScript, with MSFS running as running says, and the
// package's folder.
func oldUpkeep(t *testing.T, running func() bool) (*Upkeep, string) {
	t.Helper()

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	installOnce(t, user, "v1.0.0")
	changeScript(t, target)

	l, _ := testutil.Logger()

	return &Upkeep{
		Dirs: []string{user}, Version: "v1.0.0", Token: testToken,
		Running: running, Pace: testPace(), Log: l,
	}, target
}

// notRunning is MSFS closed.
func notRunning() bool { return false }

// lockedUpkeep is oldUpkeep's with a Community folder nothing can be
// created in, so that an update fails, and a func that unlocks it.
func lockedUpkeep(t *testing.T, running func() bool) (*Upkeep, string, func()) {
	t.Helper()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be written to")
	}

	u, target := oldUpkeep(t, running)
	community := filepath.Dir(target)

	err := os.Chmod(community, 0o500) // a folder: read and list only
	if err != nil {
		t.Fatal(err)
	}

	unlock := func() {
		err := os.Chmod(community, 0o700) // a folder, as it was
		if err != nil {
			t.Error(err)
		}
	}

	t.Cleanup(unlock)

	return u, target, unlock
}

// later runs u.Later until ctx is done, calling atEnd then, and returns a
// channel closed once it returned.
func later(ctx context.Context, u *Upkeep, atEnd func()) <-chan struct{} {
	done := make(chan struct{})

	go func() {
		u.Later(ctx, atEnd)
		close(done)
	}()

	return done
}

// The token is copied only once each installation holds the package with
// it: not while one that can't be told may still run it with the token
// before, which the copy would hide at the next start.
func TestUpkeepCopiesCurrent(t *testing.T) {
	t.Parallel()

	user, _ := msfs(t)
	unknown := t.TempDir()

	// A UserCfg.opt that can't be read: its MSFS may run the plugin.
	err := os.Mkdir(filepath.Join(unknown, userCfg), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	copied := filepath.Join(t.TempDir(), TokenCopyName)
	u := &Upkeep{
		Dirs: []string{unknown, user}, Version: "v1.0.0", Token: testToken, Copied: copied,
		Log: testutil.Log(t),
	}

	if st := u.Install(true); !st.Installed || st.Current || copiedToken(copied) != "" {
		t.Errorf("one unknown: %+v, copy %q", st, copiedToken(copied))
	}

	u.Dirs = []string{user}
	if st := u.Install(true); !st.Current || copiedToken(copied) != testToken {
		t.Errorf("each current: %+v, copy %q", st, copiedToken(copied))
	}
}

// An update found while MSFS closed is installed at once, as
// OnInstalled tells; one found while MSFS runs isn't.
func TestUpkeepInstalled(t *testing.T) {
	t.Parallel()

	for _, runs := range []bool{false, true} {
		u, _ := oldUpkeep(t, func() bool { return runs })

		var installed atomic.Int32

		u.OnInstalled = func() { installed.Add(1) }

		u.Start()

		if want := map[bool]int32{false: 1, true: 0}[runs]; installed.Load() != want {
			t.Errorf("MSFS runs %v: told %d times, want %d", runs, installed.Load(), want)
		}
	}
}

// An update found while MSFS runs waits until MSFS is closed, or until the
// app stops, which atEnd is then left to.
func TestUpkeepLater(t *testing.T) {
	t.Parallel()

	for _, closed := range []string{"while running", "at the end"} {
		synctest.Test(t, func(t *testing.T) {
			var running atomic.Bool

			running.Store(true)

			u, target := oldUpkeep(t, running.Load)

			var installed atomic.Int32

			u.OnInstalled = func() { installed.Add(1) }

			st, whileRunning := u.Start()
			if !st.Later || !u.Updating() || whileRunning || installed.Load() != 0 {
				t.Fatalf("%s: no update left for later: %+v", closed, st)
			}

			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()

			var ended atomic.Bool

			done := later(ctx, u, func() { ended.Store(true) })

			time.Sleep(u.Pace.Retry)
			synctest.Wait()

			if !changed(t, target) || !u.Updating() {
				t.Fatalf("%s: updated while MSFS runs", closed)
			}

			running.Store(false)

			if closed == "while running" {
				time.Sleep(u.Pace.Retry)
				synctest.Wait()

				if changed(t, target) || u.Updating() || u.Refused() || installed.Load() != 1 {
					t.Fatalf("%s: not updated once MSFS was closed", closed)
				}
			}

			cancel()
			<-done

			if ended.Load() != (closed == "at the end") {
				t.Errorf("%s: at the end %v", closed, ended.Load())
			}
		})
	}
}

// An update lands while MSFS restarts, closed for a few seconds only, not
// 30 s later, when MSFS runs again.
func TestUpkeepQuickRestart(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var running atomic.Bool

		running.Store(true)

		u, target := oldUpkeep(t, running.Load)
		u.Pace = DefaultPace()

		ctx, cancel := context.WithCancel(t.Context())
		done := later(ctx, u, func() {})

		time.Sleep(10 * time.Second)
		running.Store(false)
		time.Sleep(2 * time.Second)
		running.Store(true)
		synctest.Wait()

		cancel()
		<-done

		if changed(t, target) {
			t.Error("not updated while MSFS restarted")
		}
	})
}

// An update that failed is tried again at once when MSFS closes again, not
// only after Retry.
func TestUpkeepRetriesAfterMSFS(t *testing.T) {
	t.Parallel()

	var running atomic.Bool

	u, target, unlock := lockedUpkeep(t, running.Load)

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()
		u.Log = l
		u.Pace.Retry = time.Hour

		ctx, cancel := context.WithCancel(t.Context())
		done := later(ctx, u, func() {})

		// Tried once, and Quick times right after.
		time.Sleep(time.Duration(u.Pace.Quick+3) * u.Pace.Check)
		synctest.Wait()

		if n := strings.Count(out.String(), "MSFS plugin: install"); n != 1+u.Pace.Quick {
			t.Fatalf("tried %d times:\n%s", n, out.String())
		}

		running.Store(true)
		time.Sleep(5 * u.Pace.Check)
		unlock()
		running.Store(false)
		time.Sleep(5 * u.Pace.Check)
		synctest.Wait()

		if changed(t, target) {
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
func TestUpkeepQuickRetry(t *testing.T) {
	t.Parallel()

	var running atomic.Bool

	running.Store(true)

	u, target, unlock := lockedUpkeep(t, running.Load)

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()
		u.Log, u.Pace = l, DefaultPace()

		ctx, cancel := context.WithCancel(t.Context())
		done := later(ctx, u, func() {})

		time.Sleep(10*time.Second + u.Pace.Check/2)
		running.Store(false)
		time.Sleep(u.Pace.Check)
		synctest.Wait()

		if n := strings.Count(out.String(), "MSFS plugin: install"); n != 1 {
			t.Fatalf("tried %d times:\n%s", n, out.String())
		}

		// MSFS lets go of its files, and starts again 3 s after closing.
		unlock()
		time.Sleep(2 * u.Pace.Check)
		running.Store(true)
		synctest.Wait()

		if changed(t, target) {
			t.Errorf("not updated before MSFS ran again:\n%s", out.String())
		}

		cancel()
		<-done
	})
}

// An update that fails, e.g. with files MSFS still held, is tried again.
func TestUpkeepRetries(t *testing.T) {
	t.Parallel()

	u, target, unlock := lockedUpkeep(t, notRunning)

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()
		u.Log = l

		if st, _ := u.Start(); !st.Later {
			t.Fatalf("update not left for later:\n%s", out.String())
		}

		done := later(t.Context(), u, func() {})

		unlock()
		time.Sleep(u.Pace.Retry)
		synctest.Wait()

		if changed(t, target) || !strings.Contains(out.String(), "MSFS plugin: install") {
			t.Errorf("not updated after a failure:\n%s", out.String())
		}

		<-done
	})
}

// An update that keeps failing is given up after Tries and the quick
// retries, until the next start: the plugin MSFS runs is still told that
// it waits, and OnGaveUp once.
func TestUpkeepGivesUp(t *testing.T) {
	t.Parallel()

	u, target, _ := lockedUpkeep(t, notRunning)

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()
		u.Log = l

		var gaveUp atomic.Int32

		u.OnGaveUp = func() { gaveUp.Add(1) }

		if st, _ := u.Start(); !st.Later {
			t.Fatalf("update not left for later:\n%s", out.String())
		}

		done := later(t.Context(), u, func() {})

		time.Sleep(time.Duration(u.Pace.Tries+u.Pace.Quick) * u.Pace.Retry)
		synctest.Wait()

		select {
		case <-done:
		default:
			t.Fatalf("still trying after %d tries:\n%s", u.Pace.Tries, out.String())
		}

		want := "route: MSFS plugin not updated after 10 tries; it is updated the next time " +
			"SkyDemonConnect starts and MSFS is closed or closes"
		if !changed(t, target) || !u.Updating() || !strings.Contains(out.String(), want) ||
			strings.Count(out.String(), "MSFS plugin: install") != 1+u.Pace.Tries+u.Pace.Quick ||
			gaveUp.Load() != 1 {
			t.Errorf("gave up %d times, log:\n%s", gaveUp.Load(), out.String())
		}
	})
}

// refusingOwners refuse every folder below the Community folder, as for
// a copy run as administrator with a Community folder others may
// replace, e.g. D:\Community.
func refusingOwners() *Owners {
	return &Owners{
		Linked: func(string) (bool, error) { return false, nil },
		Others: func(string) ([]string, error) {
			return []string{"S-1-5-11 (NT AUTHORITY\\Authenticated Users)"}, nil
		},
		Above: func(string) ([]string, error) { return nil, nil },
	}
}

// An update a copy run as administrator refuses is told, also while MSFS
// runs, before the update would come, and isn't tried again; refused
// once MSFS closed, it isn't tried again either.
func TestUpkeepRefused(t *testing.T) {
	t.Parallel()

	for _, running := range []bool{true, false} {
		u, target := oldUpkeep(t, func() bool { return running })
		u.Owners = refusingOwners()

		var told atomic.Int32

		u.OnRefused = func(error) { told.Add(1) }
		l, out := testutil.Logger()
		u.Log = l

		st, _ := u.Start()
		if st.Refused == nil || st.Later || u.Updating() || !u.Refused() || !changed(t, target) ||
			told.Load() != 1 || !strings.Contains(out.String(),
			"not installed or updated by this copy, run as administrator") {
			t.Errorf("running %v: %+v; log:\n%s", running, st, out.String())
		}
	}

	synctest.Test(t, func(t *testing.T) {
		var running atomic.Bool

		running.Store(true)

		u, target := oldUpkeep(t, running.Load)

		if st, _ := u.Start(); !st.Later {
			t.Fatalf("no update left for later: %+v", st)
		}

		u.Owners = refusingOwners()

		var told atomic.Int32

		u.OnRefused = func(error) { told.Add(1) }

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		done := later(ctx, u, func() {})

		running.Store(false)
		time.Sleep(u.Pace.Check)
		synctest.Wait()

		select {
		case <-done:
		default:
			t.Error("tried again")
		}

		if u.Updating() || !u.Refused() || !changed(t, target) || told.Load() != 1 {
			t.Errorf("updating %v, refused %v, told %d", u.Updating(), u.Refused(), told.Load())
		}
	})
}

// A package that can't be looked at, e.g. denied, may be the plugin, and
// is tried again, as the log says.
func TestUpkeepDenied(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be searched")
	}

	u, target := oldUpkeep(t, notRunning)
	community := filepath.Dir(target)

	err := os.Chmod(community, 0o200) // a folder: neither listed nor searched
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(community, 0o700) }) // a folder, as it was

	l, out := testutil.Logger()
	u.Log = l

	st := u.Install(true)
	if !st.Later || st.Foreign || !st.Unsure || st.Ours {
		t.Errorf("%+v; log:\n%s", st, out.String())
	}

	if !strings.Contains(out.String(), "permission denied") {
		t.Errorf("log:\n%s", out.String())
	}
}

// Tokens of two installs that can't be read are told on one line of
// the log, which gives each line its time and prefix.
func TestReadTokenOneLine(t *testing.T) {
	t.Parallel()

	users := make([]string, 0, 2)

	for range 2 {
		user, community := msfs(t)
		installOnce(t, user, "v1.0.0")
		testutil.WriteFile(t, filepath.Join(community, Name, stampName), `{"version":`)

		users = append(users, user)
	}

	l, out := testutil.Logger()

	_, err := ReadToken(users, "", 0, nil, l)
	if got := out.String(); err == nil || strings.Count(got, "\n") != 1 ||
		strings.Count(got, stampName) != 2 || !strings.Contains(got, "; a new token is used") {
		t.Errorf("%v; log:\n%s", err, got)
	}
}

// A token that can't be read is told as failed, with a new one, not
// copied: the next time, again a new one. Once installed, it is copied,
// and used while the package can't be read, as the log says.
func TestReadToken(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	installOnce(t, user, "v1.0.0")
	testutil.WriteFile(t, filepath.Join(community, Name, stampName), `{"version":`)

	copied := filepath.Join(t.TempDir(), TokenCopyName)
	l, out := testutil.Logger()

	token, err := ReadToken([]string{user}, copied, 0, nil, l)
	if !tokenRE.MatchString(token) || err == nil || errors.Is(err, ErrExposedLink) ||
		!strings.Contains(out.String(), "; a new token is used") {
		t.Errorf("token %q, %v; log:\n%s", token, err, out.String())
	}

	l, out = testutil.Logger()

	again, err := ReadToken([]string{user}, copied, 0, nil, l)
	if again == token || err == nil || !strings.Contains(out.String(), "; a new token is used") {
		t.Errorf("again: token %q, first %q, %v; log:\n%s", again, token, err, out.String())
	}

	u := &Upkeep{Dirs: []string{user}, Version: "v1.0.1", Token: again, Copied: copied, Log: l}
	if st := u.Install(true); !st.Installed {
		t.Fatalf("not installed: %+v", st)
	}

	testutil.WriteFile(t, filepath.Join(community, Name, stampName), `{"version":`)

	l, out = testutil.Logger()

	got, err := ReadToken([]string{user}, copied, 0, nil, l)
	if got != again || err != nil ||
		!strings.Contains(out.String(), "; the token kept in "+copied) {
		t.Errorf("token %q, installed %q, %v; log:\n%s", got, again, err, out.String())
	}

	l, out = testutil.Logger()

	_, err = ReadToken([]string{t.TempDir()}, "", 0, nil, l)
	if err != nil || !strings.Contains(out.String(), "gets a new token") {
		t.Errorf("without a package: %v; log:\n%s", err, out.String())
	}
}
