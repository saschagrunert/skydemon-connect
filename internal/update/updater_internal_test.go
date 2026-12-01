package update

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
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
// with its SHA256SUMS: the only release, or, of Unstable, a build of main
// before those there.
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

	f.mu.Lock()
	defer f.mu.Unlock()

	if f.releases == nil {
		f.releases, f.assets = map[Channel][]*Release{}, map[string][]byte{}
	}

	rel := &Release{Version: v, Tag: tag, Zips: []Asset{zip}, Sums: sums}

	if channel == Unstable {
		f.releases[channel] = append([]*Release{rel}, f.releases[channel]...)
	} else {
		f.releases[channel] = []*Release{rel}
	}

	f.assets[zip.URL] = data
	f.assets[sums.URL] = fmt.Appendf(nil, "%x  %s\n", sha256.Sum256(data), name)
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

func (c *channelOf) get() Channel {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.ch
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
		Source: src, Log: l, Channel: channel.get, Skip: func() string { return "" },
		Version: version, Dir: t.TempDir(),
	}), out
}

// A newer release is downloaded, checked and extracted a minute after
// the start, and checked for again every six hours.
func TestUpdaterStages(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		src := &fakeSource{}
		src.publish(t, Releases, "v1.1.0", appFiles()...)

		u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go u.Run(ctx)

		time.Sleep(FirstCheck - time.Second)
		synctest.Wait()

		if src.asked() != 0 || u.Staged() != nil {
			t.Fatal("checked before FirstCheck")
		}

		time.Sleep(time.Second)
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

		if n := u.Notice(); n != "" {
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

		if n := u.Notice(); !strings.Contains(n, "is newer than v0.6.0, the latest of Releases") {
			t.Errorf("notice %q", n)
		}

		channel.set(Unstable)
		u.CheckNow()
		synctest.Wait()

		if n := u.Notice(); n != "SkyDemonConnect v0.6.0-12-g95cce61 is up to date (Unstable)." {
			t.Errorf("notice %q", n)
		}

		// The next build of main, being published: its SHA256SUMS isn't
		// there yet, so the one before, still listed, is the newest; with
		// that one's gone too, none is complete. Then it is.
		src.publish(t, Unstable, "v0.6.0-13-gabcdef0", appFiles()...)

		newest, before := src.releases[Unstable][0], src.releases[Unstable][1]
		sums, beforeSums := src.assets[newest.Sums.URL], src.assets[before.Sums.URL]
		delete(src.assets, newest.Sums.URL)

		u.CheckNow()
		synctest.Wait()

		if s, n := u.Staged(), u.Notice(); s != nil || !strings.Contains(n, "is up to date") {
			t.Errorf("staged before it was complete: %+v, %q", s, n)
		}

		delete(src.assets, before.Sums.URL)

		u.CheckNow()
		synctest.Wait()

		if n := u.Notice(); !strings.Contains(n, "being published") {
			t.Errorf("notice %q", n)
		}

		src.assets[newest.Sums.URL], src.assets[before.Sums.URL] = sums, beforeSums

		u.CheckNow()
		synctest.Wait()

		if s := u.Staged(); s == nil || s.Version.String() != "v0.6.0-13-gabcdef0" {
			t.Errorf("staged %+v", s)
		}

		if n := u.Notice(); !strings.Contains(n, "v0.6.0-13-gabcdef0 is downloaded") {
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

// Errors are checked again sooner, and sooner still while the unstable
// release is replaced; GitHub's rate limit is waited out; asked, an
// error is told.
func TestUpdaterBackoff(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		err   error
		waits []time.Duration
	}{
		"offline": {
			errOffline,
			[]time.Duration{15 * time.Minute, 30 * time.Minute, time.Hour, 2 * time.Hour, 4 * time.Hour, Every, Every},
		},
		"busy":       {ErrBusy, []time.Duration{minBackoff, minBackoff}},
		"rate limit": {&RateLimitError{Wait: 50 * time.Minute}, []time.Duration{50 * time.Minute}},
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

			time.Sleep(FirstCheck)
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

			if n := u.Notice(); n != "" {
				t.Errorf("%s: told unasked: %q", name, n)
			}

			u.CheckNow()
			synctest.Wait()

			if n := u.Notice(); !strings.HasPrefix(n, "Couldn't check for updates: ") {
				t.Errorf("%s: notice %q", name, n)
			}

			if !strings.Contains(out.String(), "update: releases: ") {
				t.Errorf("%s: log\n%s", name, out)
			}
		})
	}
}

// A zip that doesn't match its SHA256SUMS isn't extracted; nor is the
// version that didn't start before; with updates off nothing is asked;
// a development build never checks.
func TestUpdaterRefuses(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		src := &fakeSource{}
		src.publish(t, Releases, "v1.1.0", appFiles()...)
		src.assets[src.releases[Releases][0].Sums.URL] = []byte(
			sum + "  SkyDemonConnect-v1.1.0.zip\n",
		)

		channel := &channelOf{ch: Releases}
		u, out := newTest(t, "v1.0.0", src, channel)

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go u.Run(ctx)

		u.CheckNow()
		synctest.Wait()

		if u.Staged() != nil || !strings.Contains(u.Notice(), "SHA-256 doesn't match") {
			t.Errorf("checksum mismatch staged\n%s", out)
		}

		_, err := os.Stat(filepath.Join(u.cfg.Dir, StagingName))
		if err == nil {
			t.Error("staging made")
		}

		src.publish(t, Releases, "v1.1.0", appFiles()...)

		u.cfg.Skip = func() string { return "v1.1.0" }

		u.CheckNow()
		synctest.Wait()

		if u.Staged() != nil || !strings.Contains(u.Notice(), "didn't start before") {
			t.Error("skipped version staged")
		}

		// No build of main at all: nothing to do, no error.
		channel.set(Unstable)
		u.CheckNow()
		synctest.Wait()

		if n := u.Notice(); n != "There is no build of main to update to yet." ||
			strings.Contains(out.String(), "unstable: "+ErrNoRelease.Error()) {
			t.Errorf("no build of main: %q\n%s", n, out)
		}

		channel.set(Off)

		asks := src.asked()

		u.CheckNow()
		synctest.Wait()

		if src.asked() != asks || u.Notice() != "Updates are off." {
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

// A folder the update can't write to is found before the download, told
// once, unasked, and ends the checks until the next start.
func TestUpdaterNotWritable(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		src := &fakeSource{}
		src.publish(t, Releases, "v1.1.0", appFiles()...)

		u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Releases})
		u.makeStaging = func(dir string) (string, error) {
			return "", fmt.Errorf("%w %s: %w", ErrNotWritable, dir, os.ErrPermission)
		}

		fetched := 0
		counting := &countingSource{Source: src, fetched: &fetched}
		u.cfg.Source = counting

		done := make(chan struct{})

		go func() {
			u.Run(t.Context())
			close(done)
		}()

		time.Sleep(FirstCheck)
		synctest.Wait()

		select {
		case <-done:
		default:
			t.Fatal("still checking")
		}

		// SHA256SUMS only, not the zip.
		if fetched != 1 || !errors.Is(u.Off(), ErrNotWritable) ||
			!strings.HasPrefix(u.Notice(), "Updates can't be installed: ") ||
			!strings.Contains(out.String(), "update: off until the next start") {
			t.Errorf("fetched %d, off %v\n%s", fetched, u.Off(), out)
		}
	})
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
	failures := 3

	wait, stop := u.check(t.Context(), false, &failures)
	if wait != minBackoff || stop || u.Staged() != nil ||
		!strings.Contains(out.String(), ErrBusy.Error()) {
		t.Errorf("wait %v, stop %v\n%s", wait, stop, out)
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
	u.check(t.Context(), true, &failures)

	// SHA256SUMS twice, the zip once.
	if fetched != 3 || u.Staged() == nil || !strings.Contains(u.Notice(), "is downloaded") {
		t.Errorf("fetched %d", fetched)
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

	u, out := newTest(t, "v1.0.0", src, &channelOf{ch: Unstable})
	failures := 0

	u.check(t.Context(), false, &failures)

	s := u.Staged()
	if s == nil || s.Version.String() != "v1.0.0-1-gabcdef0" ||
		!strings.Contains(out.String(), "unstable-v1.0.0-2-g1234567 isn't complete") {
		t.Errorf("staged %+v\n%s", s, out)
	}
}
