package main

import (
	"bytes"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

const (
	routePlugin = "package/html_ui/SkyDemonConnect/route-plugin.js"
	efbApp      = "package/html_ui/efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js"
)

// What changed in a script goes back into its fragment: nothing, a line of
// one of its own, one of a shared fragment in one script or both. What the
// two change differently, or the style, or where a fragment starts, does
// not.
func TestChangedParts(t *testing.T) {
	t.Parallel()

	src := os.DirFS(filepath.Join("..", "src"))

	const (
		own    = "class FlightAirports {"
		shared = "class LookupTries {"
	)

	replace := func(old, by string) func([]byte) []byte {
		return func(b []byte) []byte { return bytes.Replace(b, []byte(old), []byte(by), 1) }
	}

	for name, c := range map[string]struct {
		change map[string]func([]byte) []byte
		parts  []string
		err    error
	}{
		"nothing": {},
		"its own": {
			change: map[string]func([]byte) []byte{efbApp: replace(own, own+" //")},
			parts:  []string{"efb/flight-airports.js"},
		},
		"shared, in one": {
			change: map[string]func([]byte) []byte{routePlugin: replace(shared, shared+" //")},
			parts:  []string{"shared/facilities.js"},
		},
		"shared, in both": {
			change: map[string]func([]byte) []byte{
				routePlugin: replace(shared, shared+" //"), efbApp: replace(shared, shared+" //"),
			},
			parts: []string{"shared/facilities.js"},
		},
		"shared, differently": {
			change: map[string]func([]byte) []byte{
				routePlugin: replace(shared, shared+" //"), efbApp: replace(shared, shared+" ///"),
			},
			err: errBoth,
		},
		"the style": {
			change: map[string]func([]byte) []byte{efbApp: replace("const STYLE = `", "const STYLE = `a")},
			err:    errStyle,
		},
		"a start": {
			change: map[string]func([]byte) []byte{
				efbApp: replace("// ---- shared: facilities ----", "// ---- facilities ----"),
			},
			err: errStart,
		},
	} {
		made, err := generate(src)
		if err != nil {
			t.Fatal(err)
		}

		for path, change := range c.change {
			was := made[path]

			made[path] = change(was)
			if bytes.Equal(made[path], was) {
				t.Fatalf("%s: %s: nothing changed", name, path)
			}
		}

		got, err := changedParts(src, made)
		if !errors.Is(err, c.err) {
			t.Errorf("%s: %v, want %v", name, err, c.err)
		}

		if parts := slices.Sorted(maps.Keys(got)); !slices.Equal(parts, c.parts) {
			t.Errorf("%s: %q changed, want %q", name, parts, c.parts)
		}
	}
}

// split writes the fragment changed, and both scripts of it.
func TestSplit(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	err := os.CopyFS(dir, os.DirFS(".."))
	if err != nil {
		t.Fatal(err)
	}

	files := os.DirFS(dir)

	b, err := fs.ReadFile(files, routePlugin)
	if err != nil {
		t.Fatal(err)
	}

	const line, changed = "class LookupTries {", "class LookupTries { //"

	b = bytes.Replace(b, []byte(line), []byte(changed), 1)

	err = os.WriteFile(filepath.Join(dir, filepath.FromSlash(routePlugin)), b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = split(dir)
	if err != nil {
		t.Fatal(err)
	}

	for _, path := range []string{"src/shared/facilities.js", routePlugin, efbApp} {
		b, err := fs.ReadFile(files, path)
		if err != nil || !bytes.Contains(b, []byte(changed)) {
			t.Errorf("%s: not changed, %v", path, err)
		}
	}

	err = split(t.TempDir())
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("without scripts: %v", err)
	}
}
