package main

import (
	"errors"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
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

		namer := openAIPNamer(dir, env(tc.env), nil, l)
		if (namer != nil) != tc.on || !strings.Contains(out.String(), tc.want) ||
			strings.Contains(
				out.String(),
				testOpenAIPKey,
			) || strings.Count(out.String(), "\n") != 1 {
			t.Errorf("%s: namer %v, log:\n%s", tc.name, namer != nil, out)
		}

		// Names kept come from the disk only: none yet.
		if namer != nil {
			kept := namer.Kept([]routeserver.Point{{Lat: 50, Lon: 8, Type: "ReportingPoint"}})
			if len(kept) != 1 || kept[0] != (routeserver.Name{}) {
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

// openAIP's names reach the route server as from openAIP, for the EFB
// to credit; a point openAIP has nothing at as from nowhere.
func TestNamesOf(t *testing.T) {
	t.Parallel()

	got := namesOf([]openaip.Name{
		{Name: "ECHO (EDQD)", Ident: "E", Code: ""},
		{Name: "FRANKFURT/MAIN", Ident: "EDDF", Code: "EDDF"},
		{Name: "", Ident: "", Code: ""},
	})

	want := []routeserver.Name{
		{Name: "ECHO (EDQD)", Ident: "E", Code: "", From: routeserver.FromOpenAIP},
		{Name: "FRANKFURT/MAIN", Ident: "EDDF", Code: "EDDF", From: routeserver.FromOpenAIP},
		{Name: "", Ident: "", Code: "", From: ""},
	}
	if !slices.Equal(got, want) {
		t.Errorf("%+v", got)
	}
}

// Without a namer the routes go out without names.
func TestNamerOf(t *testing.T) {
	t.Parallel()

	env := testEnv(nil, notRunning)
	if namerOf(env, testutil.Log(t)) != nil {
		t.Error("a namer without one")
	}

	want := &routeserver.Namer{Names: nil, Kept: nil}
	env.namer = func(*log.Logger) *routeserver.Namer { return want }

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

	v := newForms("", testutil.Log(t))
	v.setAirports([]position.Airport{{Ident: "EDDP", Lat: 51.4, Lon: 12.2}})

	if a := airportsOf(v)(); len(a) != 1 || a[0].Ident != "EDDP" {
		t.Errorf("airports %+v", a)
	}
}
