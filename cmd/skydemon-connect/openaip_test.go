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

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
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
		{"spaces in environment", " \t", testOpenAIPKey, false, testOpenAIPKey, openAIPKeyFile, false},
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

		namer, _ := openAIPNamer(dir, env(tc.env), nil, nil, nil, l)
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
			namer, _ := openAIPNamer(dir, env(""), nil, nil, nil, l)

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

		return openAIPNamer(dir, env(""), nil, nil, nil, l)
	}, &changes)

	names, wait := n.Names(t.Context(), t.Context(), points)
	if names != nil || wait != keyRecheck || n.Kept(points) != nil || n.Peek(points) != nil ||
		n.Near(points) != nil || made != 1 {
		t.Errorf("without a key: %v, %v, made %d", names, wait, made)
	}

	fis, err := n.FIS(t.Context(), t.Context(), 47.8, 10.3, "")
	if !errors.Is(err, errNoOpenAIPKey) || fis.MHz != 0 {
		t.Errorf("FIS without a key: %+v, %v", fis, err)
	}

	err = os.WriteFile(filepath.Join(dir, openAIPKeyFile), []byte(testOpenAIPKey+"\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	// Saved, but not yet told: as it was.
	if n.Kept(points) != nil || made != 1 {
		t.Errorf("not told: made %d", made)
	}

	changes.Add(1)

	if kept := n.Kept(points); len(kept) != 1 || len(n.Peek(points)) != 1 || made != 2 {
		t.Errorf("with a key: kept %v, made %d", kept, made)
	}

	// Asked again: not made again. The FIS too is openAIP's namer's,
	// which tells no country without the sim's airports.
	n.Near(points)

	_, err = n.FIS(t.Context(), t.Context(), 47.8, 10.3, "")
	if err == nil || errors.Is(err, errNoOpenAIPKey) || made != 2 {
		t.Errorf("FIS with a key: %v, made %d", err, made)
	}
}

// The FIS of openAIP's namer goes to the route server as its frequency,
// its name, the station's, and its sector's: of the sectors kept, here,
// openAIP isn't asked.
func TestLiveOpenAIPFIS(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l := testutil.Log(t)

	err := openaip.NewCache(filepath.Join(dir, openAIPCache)).Put(openaip.Airspaces, "DE",
		[]openaip.Item{{
			ID: "1", Name: "FIS MUENCHEN", Lat: 47, Lon: 9, Type: 33,
			Sector: &openaip.Sector{
				MHz: 126.95, Station: "MUENCHEN INFORMATION",
				Lower: openaip.Limit{Ft: 0, Datum: openaip.DatumGND},
				Upper: openaip.Limit{Ft: 13000, Datum: openaip.DatumSTD},
				Rings: []position.Ring{{{47, 9}, {47, 11}, {49, 11}, {49, 9}}},
			},
		}})
	if err != nil {
		t.Fatal(err)
	}

	n := newLiveOpenAIP(func() (*openaip.Namer, bool) {
		return openAIPNamer(dir, env(testOpenAIPKey), func() []position.Airport {
			return []position.Airport{{Ident: "EDMK", Lat: 47.6928, Lon: 10.3381}}
		}, nil, nil, l)
	}, nil)

	got, err := n.FIS(t.Context(), t.Context(), 47.7987, 10.3397, "EDMK")
	if err != nil || got != (routeserver.FISAnswer{
		MHz: 126.95, Name: "MUENCHEN INFORMATION", Sector: "FIS MUENCHEN",
	}) {
		t.Errorf("FIS %+v, %v", got, err)
	}

	// Of an aircraft in flight there, with how far its edge and
	// its nearest limit are.
	got, err = n.FISAloft(t.Context(), t.Context(), 47.7987, 10.3397, 4500)
	if edge := got.EdgeNM; err != nil || edge < 26 || edge > 27 || got.MHz != 126.95 ||
		got.LimitFt != 4500 ||
		got.Name != "MUENCHEN INFORMATION" || got.Sector != "FIS MUENCHEN" {
		t.Errorf("FIS aloft %+v, %v", got, err)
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

			return openAIPNamer(dir, env(""), nil, nil, nil, l)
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

// A key openAIP refuses is told in a warning, by its end only, short
// enough for a balloon.
func TestOpenAIPRefused(t *testing.T) {
	t.Parallel()

	n := openAIPRefused("0123456789abcdef0123456789ab4f2a")
	if n == nil || !n.Warning || n.Title != tray.WarningTitle || len(n.Text) >= balloon.MaxText ||
		!strings.Contains(n.Text, "ending in 4f2a") || strings.Contains(n.Text, "0123") {
		t.Errorf("notice %+v", n)
	}
}

// The key is the same until the Settings change it; without a count of
// the changes, always.
func TestSameKey(t *testing.T) {
	t.Parallel()

	var changes atomic.Uint64

	same := sameKey(&changes)
	if !same() || !sameKey(nil)() {
		t.Error("changed at first")
	}

	changes.Add(1)

	if same() || !sameKey(&changes)() {
		t.Error("the same after a change, or a new one changed")
	}
}

// A namer's refused key is told once, however often openAIP refuses it;
// not once the key changed, as of a naming that started before.
func TestRefusedOnce(t *testing.T) {
	t.Parallel()

	notices := newNoticeHub(func() bool { return false }, testutil.Log(t))

	refusedOnce(testOpenAIPKey, notices, func() bool { return false })()

	if n := notices.Take(); n != nil {
		t.Errorf("of a key changed: %+v", n)
	}

	refused := refusedOnce(testOpenAIPKey, notices, func() bool { return true })

	refused()
	refused()

	if n := notices.Take(); n == nil || !strings.Contains(n.Text, "openAIP refused") {
		t.Errorf("first: %+v", n)
	}

	if n := notices.Take(); n != nil {
		t.Errorf("told twice: %+v", n)
	}
}

// A key file, or the variable, that holds no key is told once for each
// namer made, in a warning that names it; one that can't be read isn't,
// as it is read again.
func TestOpenAIPBadKey(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	testutil.WriteFiles(t, dir, map[string]string{openAIPKeyFile: "not a key\r\n"})

	l := testutil.Log(t)
	notices := newNoticeHub(func() bool { return false }, l)
	none := func(string) string { return "" }

	namer, retry := openAIPNamer(dir, none, nil, notices, nil, l)

	n := notices.Take()
	if namer != nil || retry || n == nil || !n.Warning || len(n.Text) >= balloon.MaxText ||
		!strings.Contains(n.Text, filepath.Join(dir, openAIPKeyFile)+" isn't an API key") ||
		notices.Take() != nil {
		t.Errorf("namer %v, retry %v, notice %+v", namer, retry, n)
	}

	env := func(string) string { return "bad key" }
	if namer, _ := openAIPNamer("", env, nil, notices, nil, l); namer != nil {
		t.Error("a namer of the variable's")
	}

	if n := notices.Take(); n == nil || len(n.Text) >= balloon.MaxText ||
		!strings.Contains(n.Text, openAIPKeyEnv+" isn't an API key") ||
		!strings.HasSuffix(n.Text, "Fix or remove the variable: it goes before the key in "+
			"Settings… in the tray menu.") {
		t.Errorf("the variable's: %+v", n)
	}

	testutil.WriteFiles(t, dir, map[string]string{openAIPKeyFile: testOpenAIPKey})

	if namer, _ := openAIPNamer(dir, none, nil, notices, nil, l); namer == nil ||
		notices.Take() != nil {
		t.Error("a key told")
	}

	// A key fixed before the warning showed drops it: it no longer holds.
	testutil.WriteFiles(t, dir, map[string]string{openAIPKeyFile: "not a key\r\n"})
	_, _ = openAIPNamer(dir, none, nil, notices, nil, l)
	testutil.WriteFiles(t, dir, map[string]string{openAIPKeyFile: testOpenAIPKey})

	namer, _ = openAIPNamer(dir, none, nil, notices, nil, l)
	if namer == nil || notices.Take() != nil {
		t.Error("the old key's warning held")
	}
}
