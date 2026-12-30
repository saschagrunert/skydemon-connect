package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The scripts of the package are stripped into a folder, on their lines,
// and the overlay names each in the place of the package's.
func TestStrip(t *testing.T) {
	t.Parallel()

	out := t.TempDir()

	err := strip("..", out)
	if err != nil {
		t.Fatal(err)
	}

	b, err := fs.ReadFile(os.DirFS(out), "overlay.json")
	if err != nil {
		t.Fatal(err)
	}

	var overlay struct {
		Replace map[string]string `json:"Replace"` //nolint:tagliatelle // As go build has it.
	}

	err = json.Unmarshal(b, &overlay)
	if err != nil {
		t.Fatal(err)
	}

	for _, s := range scripts() {
		from, err := filepath.Abs(filepath.Join("..", filepath.FromSlash(s.path)))
		if err != nil {
			t.Fatal(err)
		}

		if want := filepath.Join(out, filepath.FromSlash(s.path)); overlay.Replace[from] != want {
			t.Errorf("%s: %q in its place, want %q", from, overlay.Replace[from], want)
		}

		was, err := fs.ReadFile(os.DirFS(".."), s.path)
		if err != nil {
			t.Fatal(err)
		}

		got, err := fs.ReadFile(os.DirFS(out), s.path)
		if err != nil {
			t.Fatal(err)
		}

		if a, b := strings.Count(string(was), "\n"), strings.Count(string(got), "\n"); a != b {
			t.Errorf("%s: %d lines, want %d", s.path, b, a)
		}

		if strings.Contains(string(got), "@param") || len(got) > len(was)*2/3 {
			t.Errorf("%s: %d bytes of %d, with comments", s.path, len(got), len(was))
		}
	}

	err = strip(t.TempDir(), out)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("without scripts: %v", err)
	}
}
