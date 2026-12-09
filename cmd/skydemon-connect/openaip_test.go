package main

import (
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

const testOpenAIPKey = "0123456789abcdef0123456789abcdef"

// env is a getenv with only the key's variable, set to key.
func env(key string) func(string) string {
	return func(name string) string {
		if name == openAIPKeyEnv {
			return key
		}

		return ""
	}
}

// The key comes from the environment, else from the file, which Notepad
// may have saved with a byte order mark and a line end.
func TestOpenAIPKey(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, env, file string
		noDir           bool
		key, from       string
		bad             bool
	}{
		{"none", "", "", false, "", "", false},
		{"no folder", "", "", true, "", "", false},
		{"environment", " " + testOpenAIPKey + "\n", "other", false, testOpenAIPKey, openAIPKeyEnv, false},
		{"file", "", "\ufeff" + testOpenAIPKey + "\r\n", false, testOpenAIPKey, openAIPKeyFile, false},
		{"empty file", "", "\r\n", false, "", "", false},
		{"lines below", "", testOpenAIPKey + "\r\nfrom openaip.net\r\n", false, testOpenAIPKey, openAIPKeyFile, false},
		{"empty first line", "", " \r\n\t\r\n" + testOpenAIPKey, false, testOpenAIPKey, openAIPKeyFile, false},
		{"two words", "", "my key", false, "", openAIPKeyFile, true},
		{"bad environment", "k\x00ey", "", false, "", openAIPKeyEnv, true},
		{"too long", "", strings.Repeat("k", maxKey+1), false, "", openAIPKeyFile, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dir := t.TempDir()
			if tc.file != "" {
				err := os.WriteFile(filepath.Join(dir, openAIPKeyFile), []byte(tc.file), 0o600)
				if err != nil {
					t.Fatal(err)
				}
			}

			if tc.noDir {
				dir = ""
			}

			key, from, err := openAIPKey(dir, env(tc.env))
			if key != tc.key || filepath.Base(from) != filepath.Base(tc.from) ||
				errors.Is(err, errBadKey) != tc.bad {
				t.Errorf("key %q from %q, %v", key, from, err)
			}
		})
	}
}

// The log says whether names come from openAIP, never the key.
func TestOpenAIPNamer(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	for _, tc := range []struct {
		name, env, want string
		on              bool
	}{
		{"off", "", "names from openAIP off: no API key in OPENAIP_API_KEY or " +
			filepath.Join(dir, openAIPKeyFile), false},
		{"bad", testOpenAIPKey + " x", "names from openAIP off: OPENAIP_API_KEY: not an API key", false},
		{"on", testOpenAIPKey, "names from openAIP on, with the API key from OPENAIP_API_KEY; " +
			"the routes' countries are asked of openAIP", true},
	} {
		l, out := testutil.Logger()

		namer, _ := openAIPNamer(dir, env(tc.env), nil, nil, l)
		if (namer != nil) != tc.on || !strings.Contains(out.String(), tc.want) ||
			strings.Contains(
				out.String(),
				testOpenAIPKey,
			) || strings.Count(out.String(), "\n") != 1 {
			t.Errorf("%s: namer %v, log:\n%s", tc.name, namer != nil, out)
		}

		// Names kept come from the disk only: none yet.
		if namer != nil {
			kept := namer.Kept([]route.Point{{Lat: 50, Lon: 8, Type: "ReportingPoint"}})
			if len(kept) != 1 || kept[0] != (route.Name{}) {
				t.Errorf("kept %+v", kept)
			}
		}
	}

	// Nothing is kept or asked for before a route comes.
	_, err := os.Stat(filepath.Join(dir, openAIPCache))
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("cache folder: %v", err)
	}
}

// The files of openAIP and GeoNames kept too long are deleted at the
// start also with their names off: without a key, or without the places.
func TestNamersPruneOff(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, file string
		off        func(dir string, l *log.Logger) bool
	}{
		{"openAIP", filepath.Join(openAIPCache, "airports_DE.json.gz"), func(dir string, l *log.Logger) bool {
			namer, _ := openAIPNamer(dir, env(""), nil, nil, l)

			return namer == nil
		}},
		{"GeoNames", filepath.Join(geoNamesCache, "AT.bin.gz"), func(dir string, l *log.Logger) bool {
			return townNamer("", dir, noGeoNames, l) == nil
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dir := t.TempDir()
			path := filepath.Join(dir, tc.file)
			old := time.Now().Add(-100 * 24 * time.Hour)

			err := os.MkdirAll(filepath.Dir(path), 0o700)
			if err == nil {
				err = os.WriteFile(path, []byte("kept"), 0o600)
			}

			if err == nil {
				err = os.Chtimes(path, old, old)
			}

			if err != nil {
				t.Fatal(err)
			}

			if !tc.off(dir, testutil.Log(t)) {
				t.Fatal("names on")
			}

			_, err = os.Stat(path)
			if !errors.Is(err, os.ErrNotExist) {
				t.Errorf("kept: %v", err)
			}
		})
	}
}

// Without a namer the routes go out without names.
func TestNamerOf(t *testing.T) {
	t.Parallel()

	env := testEnv(nil, notRunning)
	if namerOf(env, testutil.Log(t)) != nil {
		t.Error("a namer without one")
	}

	want := keptNamer("X")
	env.namer = func(*log.Logger) route.Namer { return want }

	if namerOf(env, testutil.Log(t)) != want {
		t.Error("not env's namer")
	}
}

// The namer gets the airports the form keeps; without a form, none.
func TestAirportsOf(t *testing.T) {
	t.Parallel()

	if airportsOf(nil) != nil {
		t.Error("airports without a form")
	}

	v := testLink(testutil.Log(t))
	v.airports.set([]position.Airport{{Ident: "EDDP", Lat: 51.4, Lon: 12.2}})

	if a := airportsOf(v.airports)(); len(a) != 1 || a[0].Ident != "EDDP" {
		t.Errorf("airports %+v", a)
	}
}

// The routes' namer reads the openAIP key anew once the Settings changed
// it, without a restart: without a key it names nothing, and the route
// again after keyRecheck; with one, openAIP's namer names.
func TestLiveOpenAIP(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l := testutil.Log(t)
	made := 0
	points := []route.Point{{Lat: 50, Lon: 8, Type: "ReportingPoint"}}

	var changes atomic.Uint64

	n := newLiveOpenAIP(func() (*openaip.Namer, bool) {
		made++

		return openAIPNamer(dir, env(""), nil, nil, l)
	}, &changes)

	names, wait := n.Names(t.Context(), t.Context(), points)
	if names != nil || wait != keyRecheck || n.Kept(points) != nil || n.Near(points) != nil ||
		made != 1 {
		t.Errorf("without a key: %v, %v, made %d", names, wait, made)
	}

	err := os.WriteFile(filepath.Join(dir, openAIPKeyFile), []byte(testOpenAIPKey+"\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	// Saved, but not yet told: as it was.
	if n.Kept(points) != nil || made != 1 {
		t.Errorf("not told: made %d", made)
	}

	changes.Add(1)

	if kept := n.Kept(points); len(kept) != 1 || made != 2 {
		t.Errorf("with a key: kept %v, made %d", kept, made)
	}

	// Asked again: not made again.
	n.Near(points)

	if made != 2 {
		t.Errorf("made %d times", made)
	}
}

// A key file that can't be read, e.g. held by a virus scanner, is read
// again after keyRetry, then after twice the wait before, without a
// change in the Settings; once read, not again.
func TestLiveOpenAIPRetry(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		path := filepath.Join(dir, openAIPKeyFile)
		l := testutil.Log(t)
		made := 0
		points := []route.Point{{Lat: 50, Lon: 8, Type: "ReportingPoint"}}

		// A folder in its place: it can't be read.
		err := os.Mkdir(path, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		n := newLiveOpenAIP(func() (*openaip.Namer, bool) {
			made++

			return openAIPNamer(dir, env(""), nil, nil, l)
		}, nil)

		for _, tc := range []struct {
			after time.Duration
			made  int
		}{
			{keyRetry - time.Second, 1},
			{time.Second, 2},
			{keyRetry, 2},
			{keyRetry, 3},
		} {
			time.Sleep(tc.after)

			if n.Kept(points) != nil || made != tc.made {
				t.Fatalf("after %v more: made %d, want %d", tc.after, made, tc.made)
			}
		}

		err = os.Remove(path)
		if err == nil {
			err = os.WriteFile(path, []byte(testOpenAIPKey+"\r\n"), 0o600)
		}

		if err != nil {
			t.Fatal(err)
		}

		time.Sleep(4 * keyRetry)

		if kept := n.Kept(points); len(kept) != 1 || made != 4 {
			t.Errorf("readable: kept %v, made %d", kept, made)
		}

		time.Sleep(keyRetryMax)
		n.Kept(points)

		if made != 4 {
			t.Errorf("read: made %d times", made)
		}
	})
}

// A key openAIP refuses is told in a warning balloon, by its end only,
// short enough for one.
func TestOpenAIPRefused(t *testing.T) {
	t.Parallel()

	b := openAIPRefused("0123456789abcdef0123456789ab4f2a")
	if b == nil || !b.Warning || b.Title != tray.WarningTitle || len(b.Text) >= tray.MaxBalloon ||
		!strings.Contains(b.Text, "ending in 4f2a") || strings.Contains(b.Text, "0123") {
		t.Errorf("balloon %+v", b)
	}
}

// A namer's refused key is told once, however often openAIP refuses it.
func TestRefusedOnce(t *testing.T) {
	t.Parallel()

	notices := new(balloonQueue)
	refused := refusedOnce(testOpenAIPKey, notices)

	refused()
	refused()

	if b := notices.take(); b == nil || !strings.Contains(b.Text, "openAIP refused") {
		t.Errorf("first: %+v", b)
	}

	if b := notices.take(); b != nil {
		t.Errorf("told twice: %+v", b)
	}
}
