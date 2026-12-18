package update

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

var errOffline = errors.New("offline")

// fakeSource is a Source of releases by channel, newest first, with
// assets by URL, that counts the asks.
type fakeSource struct {
	mu       sync.Mutex
	releases map[Channel][]*Release
	assets   map[string][]byte
	err      error
	fetchErr error
	asks     int
}

func (f *fakeSource) Latest(_ context.Context, channel Channel) ([]*Release, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.asks++

	if f.err != nil {
		return nil, f.err
	}

	r, ok := f.releases[channel]
	if !ok {
		return nil, ErrNoRelease
	}

	return r, nil
}

func (f *fakeSource) Fetch(_ context.Context, a Asset, limit int64) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.fetchErr != nil {
		return nil, f.fetchErr
	}

	b, ok := f.assets[a.URL]
	if !ok || int64(len(b)) > limit {
		return nil, &statusError{code: http.StatusNotFound}
	}

	return b, nil
}

// publish puts version up as channel's newest release, its zip of files,
// with its SHA256SUMS, signed with the channel's test key: the only
// release, or, of Unstable, a build of main before those there.
func (f *fakeSource) publish(t *testing.T, channel Channel, version string, files ...zipFile) {
	t.Helper()

	tag := version
	if channel == Unstable {
		tag = unstablePrefix + version
	}

	v, err := ParseVersion(version)
	if err != nil {
		t.Fatal(err)
	}

	data := makeZip(t, files...)
	name := "SkyDemonConnect-" + version + ".zip"
	zip := Asset{Name: name, URL: downloadBase + tag + "/" + name, Size: int64(len(data))}
	sums := Asset{Name: sumsName, URL: downloadBase + tag + "/" + sumsName}
	sig := Asset{Name: SigName, URL: downloadBase + tag + "/" + SigName}

	f.mu.Lock()
	defer f.mu.Unlock()

	if f.releases == nil {
		f.releases, f.assets = map[Channel][]*Release{}, map[string][]byte{}
	}

	rel := &Release{Version: v, Tag: tag, Zips: []Asset{zip}, Sums: sums, Sig: sig}

	if channel == Unstable {
		f.releases[channel] = append([]*Release{rel}, f.releases[channel]...)
	} else {
		f.releases[channel] = []*Release{rel}
	}

	f.assets[zip.URL] = data
	f.assets[sums.URL] = fmt.Appendf(nil, "%x  %s\n", sha256.Sum256(data), name)

	key := testStable()
	if channel == Unstable {
		key = testUnstable()
	}

	f.assets[sig.URL] = Sign(key, f.assets[sums.URL])
}

// asked is how often Latest was asked.
func (f *fakeSource) asked() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.asks
}

// channelOf is a channel that can be changed while the updater runs.
type channelOf struct {
	mu sync.Mutex
	ch Channel
}

func (c *channelOf) get() (Channel, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.ch, true
}

func (c *channelOf) set(ch Channel) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.ch = ch
}

// newTest is an updater of version, in a folder of its own, of src, on
// channel.
func newTest(
	t *testing.T,
	version string,
	src Source,
	channel *channelOf,
) (*Updater, *testutil.Buffer) {
	t.Helper()

	l, out := testutil.Logger()

	return New(&Config{
		Source: src, Log: l, Channel: channel.get, Skip: func() (string, string) { return "", "" },
		Version: version, Dir: t.TempDir(), Keys: testKeys(),
	}), out
}

// A newer release is downloaded, checked and extracted as it starts,
// and checked for again every six hours.
func TestUpdaterStages(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		src := &fakeSource{}
		src.publish(t, Releases, "v1.1.0", appFiles()...)

		u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go u.Run(ctx)

		// At once, as it starts.
		synctest.Wait()

		s := u.Staged()
		if s == nil || s.Version.String() != "v1.1.0" || s.Channel != Releases ||
			len(s.Files) != len(appFiles()) {
			t.Fatalf("staged %+v\n%s", s, out)
		}

		b, err := os.ReadFile(filepath.Join(s.Dir, ExeName))
		if err != nil || string(b) != "MZ new exe" {
			t.Errorf("exe %q %v", b, err)
		}

		if n := u.noticeText(); n != "" {
			t.Errorf("told unasked: %q", n)
		}

		if !strings.Contains(out.String(), "has the SHA-256 of its SHA256SUMS") {
			t.Errorf("log:\n%s", out)
		}

		time.Sleep(Every)
		synctest.Wait()

		if src.asked() != 2 {
			t.Errorf("asked %d times", src.asked())
		}
	})
}

// From a build of main, the Releases channel offers only a newer
// release, not the tag it follows: no downgrade, told when asked.
func TestUpdaterNoDowngrade(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		src := &fakeSource{}
		src.publish(t, Releases, "v0.6.0", appFiles()...)
		src.publish(t, Unstable, "v0.6.0-12-g95cce61", appFiles()...)

		channel := &channelOf{ch: Releases}
		u, _ := newTest(t, "v0.6.0-12-g95cce61", src, channel)

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go u.Run(ctx)

		u.CheckNow()
		synctest.Wait()

		if u.Staged() != nil {
			t.Error("staged an older release")
		}

		if n := u.noticeText(); !strings.Contains(n,
			"is newer than v0.6.0, the latest of Releases") {
			t.Errorf("notice %q", n)
		}

		channel.set(Unstable)
		u.CheckNow()
		synctest.Wait()

		if n := u.noticeText(); n != "SkyDemonConnect v0.6.0-12-g95cce61 is up to date (Unstable)." {
			t.Errorf("notice %q", n)
		}

		// The next build of main, being published: its SHA256SUMS isn't
		// there yet, which is told, to check again soon, and not that
		// this copy is up to date. The one before, still listed, this
		// one, needs no SHA256SUMS, as it isn't installed. With that one
		// deleted, as each build of main deletes the one before, and the
		// next one's signature not there yet, none is complete. Then it
		// is.
		src.publish(t, Unstable, "v0.6.0-13-gabcdef0", appFiles()...)

		newest, before := src.releases[Unstable][0], src.releases[Unstable][1]
		sums, beforeSums := src.assets[newest.Sums.URL], src.assets[before.Sums.URL]
		delete(src.assets, newest.Sums.URL)

		u.CheckNow()
		synctest.Wait()

		if s, n := u.Staged(), u.noticeText(); s != nil || !strings.Contains(n, "being published") {
			t.Errorf("staged before it was complete: %+v, %q", s, n)
		}

		delete(src.assets, before.Sums.URL)

		u.CheckNow()
		synctest.Wait()

		if n := u.noticeText(); !strings.Contains(n, "being published") {
			t.Errorf("this one's SHA256SUMS gone: notice %q", n)
		}

		src.assets[newest.Sums.URL] = sums
		sig := src.assets[newest.Sig.URL]
		delete(src.assets, newest.Sig.URL)
		src.releases[Unstable] = src.releases[Unstable][:1]

		u.CheckNow()
		synctest.Wait()

		if n := u.noticeText(); !strings.Contains(n, "being published") {
			t.Errorf("notice %q", n)
		}

		src.assets[newest.Sig.URL], src.assets[before.Sums.URL] = sig, beforeSums

		u.CheckNow()
		synctest.Wait()

		if s := u.Staged(); s == nil || s.Version.String() != "v0.6.0-13-gabcdef0" {
			t.Errorf("staged %+v", s)
		}

		if n := u.noticeText(); !strings.Contains(n, "v0.6.0-13-gabcdef0 is downloaded") {
			t.Errorf("notice %q", n)
		}

		// Staged for Unstable only.
		channel.set(Releases)

		if s := u.Staged(); s != nil {
			t.Errorf("staged for another channel: %+v", s)
		}

		src.publish(t, Releases, "v0.6.1", appFiles()...)
		u.CheckNow()
		synctest.Wait()

		if s := u.Staged(); s == nil || s.Version.String() != "v0.6.1" {
			t.Errorf("staged %+v", s)
		}
	})
}

// Errors are checked again sooner, and while the unstable release is
// replaced, at first sooner still; GitHub's rate limit is waited out;
// asked, an error is told.
func TestUpdaterBackoff(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		err   error
		waits []time.Duration
	}{
		"offline": {
			errOffline,
			[]time.Duration{
				LaterCheck, 15 * time.Minute, 30 * time.Minute, time.Hour, 2 * time.Hour,
				4 * time.Hour, Every, Every,
			},
		},
		"busy": {
			ErrBusy,
			[]time.Duration{
				LaterCheck, 15 * time.Minute, 15 * time.Minute, 15 * time.Minute, 30 * time.Minute,
				time.Hour, 2 * time.Hour, 4 * time.Hour, Every,
			},
		},
		"rate limit": {
			&RateLimitError{Wait: 50 * time.Minute}, []time.Duration{50 * time.Minute},
		},
		"short limit": {
			&RateLimitError{Wait: time.Minute}, []time.Duration{minBackoff},
		},
	} {
		synctest.Test(t, func(t *testing.T) {
			src := &fakeSource{err: tc.err}
			u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})

			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()

			go u.Run(ctx)

			synctest.Wait()

			for i, wait := range tc.waits {
				asks := src.asked()

				time.Sleep(wait - time.Second)
				synctest.Wait()

				if src.asked() != asks {
					t.Errorf("%s: try %d before %v", name, i, wait)
				}

				time.Sleep(time.Second)
				synctest.Wait()

				if src.asked() != asks+1 {
					t.Errorf("%s: try %d not after %v", name, i, wait)
				}
			}

			if n := u.noticeText(); n != "" {
				t.Errorf("%s: told unasked: %q", name, n)
			}

			u.CheckNow()
			synctest.Wait()

			if n := u.noticeText(); !strings.HasPrefix(n, "Couldn't check for updates: ") {
				t.Errorf("%s: notice %q", name, n)
			}

			if !strings.Contains(out.String(), "update: releases: ") {
				t.Errorf("%s: log\n%s", name, out)
			}
		})
	}
}

// A zip that doesn't match its SHA256SUMS, signed, isn't extracted; nor
// is the version to skip, but when asked; with updates off nothing is
// asked; a development build never checks.
func TestUpdaterRefuses(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		src := &fakeSource{}
		src.publish(t, Releases, "v1.1.0", appFiles()...)
		rel := src.releases[Releases][0]
		src.assets[rel.Sums.URL] = []byte(sum + "  SkyDemonConnect-v1.1.0.zip\n")
		src.assets[rel.Sig.URL] = Sign(testStable(), src.assets[rel.Sums.URL])

		channel := &channelOf{ch: Releases}
		u, out := newTest(t, "v1.0.0", src, channel)

		var skip atomic.Bool

		u.cfg.Skip = func() (string, string) {
			if skip.Load() {
				return "v1.1.0", "didn't start before"
			}

			return "", ""
		}

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go u.Run(ctx)

		u.CheckNow()
		synctest.Wait()

		if u.Staged() != nil || !strings.Contains(u.noticeText(), "SHA-256 doesn't match") {
			t.Errorf("checksum mismatch staged\n%s", out)
		}

		_, err := os.Stat(filepath.Join(u.cfg.Dir, StagingName))
		if err == nil {
			t.Error("staging made")
		}

		src.publish(t, Releases, "v1.1.0", appFiles()...)

		skip.Store(true)

		time.Sleep(Every)
		synctest.Wait()

		if u.Staged() != nil || !strings.Contains(out.String(),
			"v1.1.0 didn't start before; waiting for a newer one, or Check now") {
			t.Errorf("skipped version staged\n%s", out)
		}

		// Asked, it is tried again, and stays staged.
		u.CheckNow()
		synctest.Wait()

		if u.Staged() == nil || !strings.Contains(out.String(), "trying it again, as asked") {
			t.Errorf("not staged when asked\n%s", out)
		}

		time.Sleep(Every)
		synctest.Wait()

		if u.Staged() == nil {
			t.Error("dropped again")
		}

		// No build of main at all: nothing to do, no error.
		channel.set(Unstable)
		u.CheckNow()
		synctest.Wait()

		if n := u.noticeText(); n != "There is no build of main to update to yet." ||
			strings.Contains(out.String(), "unstable: "+ErrNoRelease.Error()) {
			t.Errorf("no build of main: %q\n%s", n, out)
		}

		channel.set(Off)

		asks := src.asked()

		u.CheckNow()
		synctest.Wait()

		if src.asked() != asks || u.noticeText() != "Updates are off." {
			t.Error("asked with updates off")
		}
	})

	src := &fakeSource{}
	u, out := newTest(t, "dev", src, &channelOf{ch: Releases})

	if !errors.Is(u.Off(), ErrNoVersion) {
		t.Errorf("dev: %v", u.Off())
	}

	u.Run(t.Context())

	if src.asked() != 0 || !strings.Contains(out.String(), "update: off for this build") {
		t.Errorf("dev build checked\n%s", out)
	}
}

// The first check waits LaterCheck where it may not hurry, as in a copy
// MSFS started, or a run before tried to install what is left in the
// staging folder, e.g. as its swap failed before it began, which starts
// the app again: else it would start and fail again and again. One only
// kept is checked for at once. A run whose ctx is done asks nothing.
func TestUpdaterLaterCheck(t *testing.T) {
	t.Parallel()

	for name, prepare := range map[string]func(t *testing.T, u *Updater){
		"later": func(_ *testing.T, u *Updater) { u.cfg.Later = true },
		"tried": func(t *testing.T, u *Updater) {
			t.Helper()

			staging := filepath.Join(u.cfg.Dir, StagingName)

			err := os.MkdirAll(staging, 0o700)
			if err != nil {
				t.Fatal(err)
			}

			markTried(staging)
		},
		// As a swap that failed before it began leaves it: the download
		// kept, the files extracted and the try marked.
		"tried and kept": func(t *testing.T, u *Updater) {
			t.Helper()

			src := &fakeSource{}
			src.publish(t, Releases, "v1.1.0", appFiles()...)

			u.cfg.Dir = keptBefore(t, src, Releases)
			markTried(filepath.Join(u.cfg.Dir, StagingName))
		},
	} {
		synctest.Test(t, func(t *testing.T) {
			src := &fakeSource{}
			src.publish(t, Releases, "v1.1.0", appFiles()...)

			u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})
			prepare(t, u)

			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()

			go u.Run(ctx)

			time.Sleep(LaterCheck - time.Second)
			synctest.Wait()

			if src.asked() != 0 {
				t.Fatalf("%s: checked before LaterCheck", name)
			}

			time.Sleep(time.Second)
			synctest.Wait()

			if u.Staged() == nil {
				t.Errorf("%s: not staged after LaterCheck\n%s", name, out)
			}
		})
	}

	// A download a run before only kept, e.g. as it was quit in flight,
	// is checked for at once, so that it may install before MSFS starts.
	synctest.Test(t, func(t *testing.T) {
		src := &fakeSource{}
		src.publish(t, Releases, "v1.1.0", appFiles()...)

		dir := keptBefore(t, src, Releases)
		u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})
		u.cfg.Dir = dir

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go u.Run(ctx)

		synctest.Wait()

		if u.Staged() == nil {
			t.Errorf("kept: not staged at once\n%s", out)
		}
	})

	src := &fakeSource{}
	u, _ := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	u.Run(ctx)

	if src.asked() != 0 {
		t.Errorf("asked %d times with ctx done", src.asked())
	}
}

// A folder the update can't write to is found before the download, told
// once, unasked, and ends the checks until the next start.
func TestUpdaterNotWritable(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		src := &fakeSource{}
		src.publish(t, Releases, "v1.1.0", appFiles()...)

		u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})
		// One error per file, see emptyBut.
		u.makeStaging = func(dir string, _ bool) (string, error) {
			return "", fmt.Errorf("%w %s: %w", ErrNotWritable, dir,
				errors.Join(os.ErrPermission, os.ErrExist))
		}

		fetched := 0
		counting := &countingSource{Source: src, fetched: &fetched}
		u.cfg.Source = counting

		done := make(chan struct{})

		go func() {
			u.Run(t.Context())
			close(done)
		}()

		synctest.Wait()

		select {
		case <-done:
		default:
			t.Fatal("still checking")
		}

		// SHA256SUMS and its signature only, not the zip; told by itself.
		n, asked := u.TakeNotice()
		if fetched != 2 || !errors.Is(u.Off(), ErrNotWritable) || asked ||
			!strings.HasPrefix(n, "Updates can't be installed: ") ||
			strings.Contains(n, u.cfg.Dir) ||
			!strings.Contains(out.String(), "update: off until the next start") ||
			!eachLineLogged(out.String()) {
			t.Errorf("fetched %d, off %v\n%s", fetched, u.Off(), out)
		}
	})
}

// eachLineLogged reports whether each line of out is an entry of the
// log's, with its prefix: none the later line of a joined error.
func eachLineLogged(out string) bool {
	for l := range strings.Lines(out) {
		if !strings.HasPrefix(l, "update: ") {
			return false
		}
	}

	return true
}

// A staging folder that can't be made anew, in a folder that can be
// written to, e.g. as a virus scanner holds a file of the one before, is
// an error like another: tried again later, the checks go on.
func TestUpdaterStagingHeld(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Releases, "v1.1.0", appFiles()...)

	u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})
	u.makeStaging = func(dir string, _ bool) (string, error) {
		return "", fmt.Errorf("staging folder %s: %w", dir,
			errors.Join(os.ErrPermission, os.ErrExist))
	}

	failures := 0

	wait, stop := u.check(t.Context(), true, &failures)
	if wait != minBackoff || stop || u.Off() != nil ||
		!strings.HasPrefix(u.noticeText(), "Couldn't check for updates: ") ||
		strings.Contains(out.String(), "off until the next start") ||
		!eachLineLogged(out.String()) {
		t.Errorf("wait %v, stop %v, off %v\n%s", wait, stop, u.Off(), out)
	}

	u.makeStaging = makeStaging

	u.check(t.Context(), false, &failures)

	if u.Staged() == nil {
		t.Errorf("not staged once it could be\n%s", out)
	}
}

// countingSource counts the downloads of a Source.
type countingSource struct {
	Source

	fetched *int
}

func (c *countingSource) Fetch(ctx context.Context, a Asset, limit int64) ([]byte, error) {
	*c.fetched++

	return c.Source.Fetch(ctx, a, limit)
}

// A build of main whose zip doesn't match its SHA256SUMS may be one being
// replaced: tried again soon, as being published.
func TestUpdaterUnstableMismatch(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Unstable, "v1.0.0-1-gabcdef0", appFiles()...)

	rel := src.releases[Unstable][0]
	src.assets[rel.Zips[0].URL] = makeZip(t, appFiles()[1:]...)
	rel.Zips[0].Size = int64(len(src.assets[rel.Zips[0].URL]))

	u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Unstable})
	failures := 1

	wait, stop := u.check(t.Context(), false, &failures)
	if wait != minBackoff || stop || u.Staged() != nil ||
		!strings.Contains(out.String(), ErrBusy.Error()) {
		t.Errorf("wait %v, stop %v\n%s", wait, stop, out)
	}

	// Once more and again: one whose zip never matches isn't downloaded
	// every minBackoff for good.
	u.check(t.Context(), false, &failures)

	wait, _ = u.check(t.Context(), false, &failures)
	if wait != 2*minBackoff {
		t.Errorf("fourth: wait %v", wait)
	}

	// The same of a release is an error, waited out longer, as the
	// failures before it double the wait.
	src.publish(t, Releases, "v1.1.0", appFiles()...)
	rel = src.releases[Releases][0]
	src.assets[rel.Zips[0].URL] = makeZip(t, appFiles()[1:]...)
	rel.Zips[0].Size = int64(len(src.assets[rel.Zips[0].URL]))

	u, _ = newTest(t, "v1.0.0", src, &channelOf{ch: Releases})

	wait, _ = u.check(t.Context(), false, &failures)
	if wait <= minBackoff {
		t.Errorf("release: wait %v", wait)
	}
}

// Losing access to settings holds a download until the channel can be
// confirmed again. No request goes out in the meantime.
func TestUpdaterWaitsForChannel(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Releases, "v1.1.0", appFiles()...)

	channel := &channelOf{ch: Releases}
	u, _ := newTest(t, "v1.0.0", src, channel)
	failures := 0

	u.check(t.Context(), false, &failures)

	staged := u.Staged()
	if staged == nil {
		t.Fatal("not staged")
	}

	u.cfg.Channel = func() (Channel, bool) { return Releases, false }

	wait, stop := u.check(t.Context(), true, &failures)
	if stop || wait != LaterCheck || u.Staged() != nil || src.asked() != 1 {
		t.Errorf("wait %v, stop %v, staged %v, checks %d", wait, stop, u.Staged(), src.asked())
	}

	if msg, asked := u.TakeNotice(); !asked || !strings.Contains(msg, "settings file") {
		t.Errorf("notice %q, asked %v", msg, asked)
	}

	u.cfg.Channel = channel.get
	if u.Staged() != staged {
		t.Error("download lost")
	}
}

// Turned off, the update ready is dropped, its folder removed, and not
// installed once turned on again until it is checked for again.
func TestUpdaterOffDrops(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Releases, "v1.1.0", appFiles()...)

	channel := &channelOf{ch: Releases}
	u, _ := newTest(t, "v1.0.0", src, channel)
	failures := 0

	u.check(t.Context(), false, &failures)

	s := u.Staged()
	if s == nil {
		t.Fatal("not staged")
	}

	channel.set(Off)
	u.check(t.Context(), false, &failures)
	channel.set(Releases)

	if u.Staged() != nil {
		t.Error("still staged")
	}

	_, err := os.Stat(s.Dir)
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("staging left: %v", err)
	}
}

// An update staged isn't downloaded again at the next check.
func TestUpdaterStagedOnce(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Releases, "v1.1.0", appFiles()...)

	fetched := 0
	u, _ := newTest(
		t,
		"v1.0.0",
		&countingSource{Source: src, fetched: &fetched},
		&channelOf{ch: Releases},
	)
	failures := 0

	u.check(t.Context(), false, &failures)

	// Downloaded by a check not asked for: told by Downloaded, once, not
	// by Notice.
	if v, n := u.Downloaded(), u.noticeText(); v != "v1.1.0" || n != "" || u.Downloaded() != "" {
		t.Errorf("downloaded %q, notice %q", v, n)
	}

	u.check(t.Context(), true, &failures)

	// SHA256SUMS and its signature twice, checked before anything in it
	// is read, the zip once. What Check now found answers it.
	n, asked := u.TakeNotice()
	if fetched != 5 || u.Staged() == nil || !strings.Contains(n, "is downloaded") || !asked ||
		u.Downloaded() != "" {
		t.Errorf("fetched %d, notice %q, asked %v", fetched, n, asked)
	}

	if n, asked := u.TakeNotice(); n != "" || asked {
		t.Errorf("told twice: %q, %v", n, asked)
	}
}

// A folder left from an update that never came to its swap goes as the
// checks start.
func TestUpdaterRemovesStaging(t *testing.T) {
	t.Parallel()

	u, _ := newTest(t, "v1.0.0", &fakeSource{}, &channelOf{ch: Off})
	write(t, filepath.Join(u.cfg.Dir, StagingName), map[string]string{ExeName: "left"})

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	u.Run(ctx)

	_, err := os.Stat(filepath.Join(u.cfg.Dir, StagingName))
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("left: %v", err)
	}
}

// keptBefore is a folder where an updater of v1.0.0 staged the newest
// of src on channel, as a run before left it, which never installed it.
func keptBefore(t *testing.T, src Source, channel Channel) string {
	t.Helper()

	u, out := newTest(t, "v1.0.0", src, &channelOf{ch: channel})
	failures := 0

	u.check(t.Context(), false, &failures)

	if u.Staged() == nil {
		t.Fatalf("not staged\n%s", out)
	}

	return u.cfg.Dir
}

// restarted is an updater of v1.0.0 on channel, started in dir as Run
// starts, asking src, and how often it downloaded.
func restarted(
	t *testing.T,
	dir string,
	src Source,
	channel Channel,
) (*Updater, *testutil.Buffer, *int) {
	t.Helper()

	fetched := 0
	u, out := newTest(t, "v1.0.0", &countingSource{Source: src, fetched: &fetched},
		&channelOf{ch: channel})
	u.cfg.Dir = dir

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	u.Run(ctx)

	return u, out, &fetched
}

// keptZip is the path of the zip of version kept in dir.
func keptZip(dir, version string) string {
	return filepath.Join(dir, StagingName, keptName, zipPrefix+version+zipExt)
}

// The download of an update not installed is kept as a run starts, its
// files extracted go, and nothing is staged until a check offers it
// again: then it is taken, not downloaded again, the zip kept as it is,
// and extracted anew. A newer one offered after it replaces it.
func TestUpdaterKeeps(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Releases, "v1.1.0", appFiles()...)

	dir := keptBefore(t, src, Releases)
	staging := filepath.Join(dir, StagingName)

	before, err := os.Stat(keptZip(dir, "v1.1.0"))
	if err != nil {
		t.Fatal(err)
	}

	u, out, fetched := restarted(t, dir, src, Releases)

	entries, err := os.ReadDir(staging)
	if u.Staged() != nil || *fetched != 0 || err != nil || len(entries) != 1 ||
		entries[0].Name() != keptName {
		t.Fatalf(
			"at the start: staged %+v, fetched %d, left %v %v",
			u.Staged(),
			*fetched,
			entries,
			err,
		)
	}

	failures := 0
	u.check(t.Context(), false, &failures)

	// SHA256SUMS and its signature, not the zip.
	s := u.Staged()
	if s == nil || s.Version.String() != "v1.1.0" || *fetched != 2 ||
		!strings.Contains(out.String(), "SkyDemonConnect-v1.1.0.zip kept from before") {
		t.Fatalf("staged %+v, fetched %d\n%s", s, *fetched, out)
	}

	b, err := os.ReadFile(filepath.Join(s.Dir, ExeName))
	if err != nil || string(b) != "MZ new exe" {
		t.Errorf("exe %q %v", b, err)
	}

	after, err := os.Stat(keptZip(dir, "v1.1.0"))
	if err != nil || !os.SameFile(before, after) || !after.ModTime().Equal(before.ModTime()) {
		t.Errorf("the zip kept written anew: %v", err)
	}

	// A newer one is downloaded, and kept in its place.
	src.publish(t, Releases, "v1.2.0", appFiles()...)

	u, _, fetched = restarted(t, dir, src, Releases)
	u.check(t.Context(), false, &failures)

	_, err = os.Stat(keptZip(dir, "v1.1.0"))
	if s := u.Staged(); s == nil || s.Version.String() != "v1.2.0" || *fetched != 3 ||
		!errors.Is(err, os.ErrNotExist) {
		t.Errorf("newer: staged %+v, fetched %d, v1.1.0 kept %v", s, *fetched, err)
	}

	_, err = os.Stat(keptZip(dir, "v1.2.0"))
	if err != nil {
		t.Errorf("v1.2.0 not kept: %v", err)
	}
}

// What is kept is installed only if a check offers it, as it was: not a
// release deleted since, nor one GitHub no longer has as its latest, a
// pre-release, nor a build of main replaced since, nor one whose
// SHA256SUMS changed, or whose signature is no longer one this copy
// takes; a zip kept that changed is downloaded again.
func TestUpdaterKeptNotOffered(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, version, want string
		channel             Channel
		change              func(t *testing.T, src *fakeSource, dir string)
		fetched             int
		staged              bool
	}{
		{
			name: "deleted", version: "v1.1.0", channel: Releases,
			change: func(t *testing.T, src *fakeSource, _ string) {
				t.Helper()
				src.publish(t, Releases, "v1.0.0", appFiles()...)
			},
		},
		{
			// GitHub's latest is never a pre-release, see parseLatest.
			name: "pre-release", version: "v1.1.0-rc.1", channel: Releases,
			change: func(*testing.T, *fakeSource, string) {},
		},
		{
			name: "replaced", version: "v1.0.0-1-gabcdef0", want: "v1.0.0-2-g1234567",
			channel: Unstable,
			change: func(t *testing.T, src *fakeSource, _ string) {
				t.Helper()
				src.publish(t, Unstable, "v1.0.0-2-g1234567", appFiles()...)
			},
			fetched: 3, staged: true,
		},
		{
			name: "other sums", version: "v1.1.0", want: "v1.1.0", channel: Releases,
			change: func(t *testing.T, src *fakeSource, _ string) {
				t.Helper()
				src.publish(t, Releases, "v1.1.0", appFiles()[:2]...)
			},
			fetched: 3, staged: true,
		},
		{
			name: "zip changed", version: "v1.1.0", want: "v1.1.0", channel: Releases,
			change: func(t *testing.T, _ *fakeSource, dir string) {
				t.Helper()

				err := os.WriteFile(keptZip(dir, "v1.1.0"), []byte("PK changed"), 0o600)
				if err != nil {
					t.Fatal(err)
				}
			},
			fetched: 3, staged: true,
		},
		{
			name: "other key", version: "v1.1.0", channel: Releases,
			change: func(_ *testing.T, src *fakeSource, _ string) {
				src.sign(src.releases[Releases][0], testOther())
			},
			fetched: 2,
		},
	} {
		src := &fakeSource{}
		src.publish(t, tc.channel, tc.version, appFiles()...)

		dir := keptBefore(t, src, tc.channel)

		if tc.name == "pre-release" {
			// As GitHub's latest release, which isn't one.
			src.releases[Releases] = nil
		}

		tc.change(t, src, dir)

		u, out, fetched := restarted(t, dir, src, tc.channel)
		failures := 0

		u.check(t.Context(), false, &failures)

		s := u.Staged()
		if (s != nil) != tc.staged || (s != nil && s.Version.String() != tc.want) ||
			*fetched != tc.fetched {
			t.Errorf("%s: staged %+v, fetched %d\n%s", tc.name, s, *fetched, out)
		}

		if tc.staged {
			continue
		}

		_, err := os.Stat(keptZip(dir, tc.version))
		if tc.name != "pre-release" && !errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s: still kept: %v", tc.name, err)
		}
	}
}

// A download that can't be kept fails the check, and leaves no staging
// folder.
func TestUpdaterKeepFails(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Releases, "v1.1.0", appFiles()...)

	u, _ := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})
	u.makeStaging = func(dir string, keep bool) (string, error) {
		staging, err := makeStaging(dir, keep)
		if err == nil {
			// Where the download goes, a file.
			write(t, staging, map[string]string{keptName: "x"})
		}

		return staging, err
	}

	failures := 0

	wait, _ := u.check(t.Context(), false, &failures)

	_, err := os.Stat(filepath.Join(u.cfg.Dir, StagingName))
	if wait != minBackoff || u.Staged() != nil || !errors.Is(err, os.ErrNotExist) {
		t.Errorf("wait %v, staged %+v, staging %v", wait, u.Staged(), err)
	}
}

// A build of main whose SHA256SUMS can't be fetched, e.g. offline, fails
// the check: an older one isn't taken for it, as for one being published.
func TestUpdaterUnstableOffline(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Unstable, "v1.0.0-1-gabcdef0", appFiles()...)
	src.publish(t, Unstable, "v1.0.0-2-g1234567", appFiles()...)
	src.fetchErr = errOffline

	u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Unstable})
	failures := 0

	wait, _ := u.check(t.Context(), false, &failures)
	if wait != minBackoff || u.Staged() != nil || strings.Contains(out.String(), ErrBusy.Error()) ||
		strings.Contains(out.String(), "isn't complete") {
		t.Errorf("wait %v\n%s", wait, out)
	}
}

// A build of main whose SHA256SUMS doesn't list its zip yet isn't
// complete: the older one, complete, is taken.
func TestUpdaterUnstableFallsBack(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Unstable, "v1.0.0-1-gabcdef0", appFiles()...)
	src.publish(t, Unstable, "v1.0.0-2-g1234567", appFiles()...)

	newest := src.releases[Unstable][0]
	src.assets[newest.Sums.URL] = []byte(sum + "  SkyDemonConnect-v1.0.0-1-gabcdef0.zip\n")
	src.sign(newest, testUnstable())

	u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Unstable})
	failures := 0

	u.check(t.Context(), false, &failures)

	s := u.Staged()
	if s == nil || s.Version.String() != "v1.0.0-1-gabcdef0" ||
		!strings.Contains(out.String(), "unstable-v1.0.0-2-g1234567 isn't complete") {
		t.Errorf("staged %+v\n%s", s, out)
	}
}

// A build of main newer than this copy that isn't complete yet isn't
// passed over for an older one, which would say this copy is up to date
// and check again only after Every: it is tried again soon.
func TestUpdaterUnstableBusyNotUpToDate(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Unstable, "v1.0.0-1-gabcdef0", appFiles()...)
	src.publish(t, Unstable, "v1.0.0-2-g1234567", appFiles()...)

	newest := src.releases[Unstable][0]
	src.assets[newest.Sums.URL] = []byte(sum + "  SkyDemonConnect-v1.0.0-1-gabcdef0.zip\n")
	src.sign(newest, testUnstable())

	u, out := newTest(t, "v1.0.0-1-gabcdef0", src, &channelOf{ch: Unstable})
	failures := 0

	wait, _ := u.check(t.Context(), false, &failures)
	if wait != minBackoff || u.Staged() != nil || strings.Contains(out.String(), "is the latest") ||
		!strings.Contains(out.String(), ErrBusy.Error()) {
		t.Errorf("wait %v, staged %+v\n%s", wait, u.Staged(), out)
	}
}

// A build of main staged is dropped once no build of main is out at all,
// e.g. as the builds were withdrawn: it isn't installed.
func TestUpdaterUnstableWithdrawnDrops(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Unstable, "v1.0.0-1-gabcdef0", appFiles()...)

	u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Unstable})
	failures := 0

	u.check(t.Context(), false, &failures)

	if u.Staged() == nil {
		t.Fatalf("not staged\n%s", out)
	}

	src.mu.Lock()
	delete(src.releases, Unstable)
	src.mu.Unlock()

	u.check(t.Context(), false, &failures)

	_, err := os.Stat(filepath.Join(u.cfg.Dir, StagingName))
	if u.Staged() != nil || !errors.Is(err, os.ErrNotExist) {
		t.Errorf("staged %+v, staging %v\n%s", u.Staged(), err, out)
	}
}

// A release whose SHA256SUMS is signed, but not by a key its channel
// takes, or isn't what was signed, isn't downloaded: that is logged and told once, not at each
// check, which goes on as usual, and told again when asked.
func TestUpdaterSignature(t *testing.T) {
	t.Parallel()

	for name, change := range map[string]func(f *fakeSource, rel *Release){
		"other key": func(f *fakeSource, rel *Release) { f.sign(rel, testOther()) },
		"unstable key": func(f *fakeSource, rel *Release) {
			f.sign(rel, testUnstable())
		},
		"garbled": func(f *fakeSource, rel *Release) { f.assets[rel.Sig.URL] = []byte("x") },
		// Checked before SHA256SUMS is read: not taken for one that
		// lists no zip.
		"sums changed": func(f *fakeSource, rel *Release) {
			f.assets[rel.Sums.URL] = []byte("not a line of a zip\n")
		},
	} {
		synctest.Test(t, func(t *testing.T) {
			src := &fakeSource{}
			src.publish(t, Releases, "v1.1.0", appFiles()...)
			change(src, src.releases[Releases][0])

			u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})

			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()

			go u.Run(ctx)

			time.Sleep(2 * Every)
			synctest.Wait()

			if u.Staged() != nil || src.asked() != 3 {
				t.Fatalf("%s: staged %+v, asked %d\n%s", name, u.Staged(), src.asked(), out)
			}

			if n := strings.Count(
				out.String(),
				"not installed: v1.1.0: "+ErrSignature.Error(),
			); n != 1 {
				t.Errorf("%s: logged %d times\n%s", name, n, out)
			}

			if n := u.noticeText(); !strings.Contains(n, "signature is wrong") {
				t.Errorf("%s: notice %q", name, n)
			}

			u.CheckNow()
			synctest.Wait()

			if n := u.noticeText(); !strings.Contains(n, "signature is wrong") {
				t.Errorf("%s: asked: notice %q", name, n)
			}
		})
	}

	// The unstable key signs builds of main.
	synctest.Test(t, func(t *testing.T) {
		src := &fakeSource{}
		src.publish(t, Unstable, "v1.0.0-1-gabcdef0", appFiles()...)

		u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Unstable})

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go u.Run(ctx)

		u.CheckNow()
		synctest.Wait()

		if u.Staged() == nil || !strings.Contains(out.String(), "which is signed") {
			t.Errorf("not staged\n%s", out)
		}
	})
}

// sign signs rel's SHA256SUMS anew with key.
func (f *fakeSource) sign(rel *Release, key ed25519.PrivateKey) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.assets[rel.Sig.URL] = Sign(key, f.assets[rel.Sums.URL])
}

// A release without its signature yet, e.g. one made by hand that gets
// its assets, isn't complete: tried again sooner, and told only if asked;
// once signed, it is staged.
func TestUpdaterUnsignedYet(t *testing.T) {
	t.Parallel()

	for _, channel := range []Channel{Releases, Unstable} {
		synctest.Test(t, func(t *testing.T) {
			version := map[Channel]string{Releases: "v1.1.0", Unstable: "v1.0.0-1-gabcdef0"}[channel]

			src := &fakeSource{}
			src.publish(t, channel, version, appFiles()...)

			rel := src.releases[channel][0]
			sig := rel.Sig
			rel.Sig = Asset{}

			u, out := newTest(t, "v1.0.0", src, &channelOf{ch: channel})
			failures := 0

			wait, _ := u.check(t.Context(), false, &failures)
			if wait != minBackoff || u.Staged() != nil || u.noticeText() != "" ||
				!strings.Contains(out.String(), "has no SHA256SUMS.sig yet") {
				t.Errorf("%s: wait %v, staged %+v\n%s", channel, wait, u.Staged(), out)
			}

			u.check(t.Context(), true, &failures)

			if n := u.noticeText(); !strings.HasPrefix(n, "Couldn't check for updates: ") ||
				strings.Contains(n, "signature is wrong") {
				t.Errorf("%s: asked: notice %q", channel, n)
			}

			// Listed, but not downloadable yet: the same.
			rel.Sig = sig
			body := src.assets[sig.URL]
			delete(src.assets, sig.URL)

			u.check(t.Context(), false, &failures)

			if u.Staged() != nil || u.noticeText() != "" {
				t.Errorf("%s: not there: staged", channel)
			}

			src.assets[sig.URL] = body

			u.check(t.Context(), false, &failures)

			if u.Staged() == nil {
				t.Errorf("%s: not staged once signed\n%s", channel, out)
			}
		})
	}
}

// The signature isn't looked at for a release not to install: one no
// newer than this copy says nothing of it.
func TestUpdaterUnsignedOlder(t *testing.T) {
	t.Parallel()

	src := &fakeSource{}
	src.publish(t, Releases, "v1.0.0", appFiles()...)
	src.releases[Releases][0].Sig = Asset{}

	u, out := newTest(t, "v1.0.0-3-gabcdef0", src, &channelOf{ch: Releases})
	failures := 0

	u.check(t.Context(), true, &failures)

	if n := u.noticeText(); !strings.Contains(n, "is newer than v1.0.0") ||
		strings.Contains(out.String(), SigName) {
		t.Errorf("notice %q\n%s", n, out)
	}
}

// A sentence of an error starts with a capital, but for a version.
func TestSentence(t *testing.T) {
	t.Parallel()

	for text, want := range map[string]string{
		"offline":                  "Offline.",
		"v1.0.0: SHA256SUMS isn't": "v1.0.0: SHA256SUMS isn't.",
		"vanished.":                "Vanished.",
		"":                         "",
	} {
		if got := sentence(errors.New(text)); got != want { //nolint:err113 // a test's text
			t.Errorf("%q: %q, want %q", text, got, want)
		}
	}
}

// noticeText is the text of TakeNotice.
func (u *Updater) noticeText() string {
	n, _ := u.TakeNotice()

	return n
}
