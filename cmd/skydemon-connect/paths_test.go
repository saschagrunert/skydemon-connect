package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// readAppFile leaves out a byte order mark, and its errors name the file,
// also one too large.
func TestReadAppFile(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "key.txt")

	err := os.WriteFile(path, []byte("\uFEFFkey\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	text, err := readAppFile(path)
	if err != nil || text != "key\r\n" {
		t.Errorf("%q, %v", text, err)
	}

	err = os.WriteFile(path, make([]byte, maxAppFile+1), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	_, err = readAppFile(path)
	if !errors.Is(err, fileio.ErrTooBig) || !strings.HasPrefix(err.Error(), path+": ") {
		t.Errorf("too large: %v", err)
	}

	_, err = readAppFile(filepath.Join(dir, "missing.txt"))
	if !errors.Is(err, fs.ErrNotExist) || !strings.Contains(err.Error(), "missing.txt") {
		t.Errorf("missing: %v", err)
	}
}

// The hint at Controlled folder access follows an access denied in the
// Documents folder, and nothing else: another error, a folder elsewhere,
// e.g. the routes set with -routes, or no Documents folder.
func TestBlockedText(t *testing.T) {
	t.Parallel()

	docs := filepath.Join(t.TempDir(), "Documents")
	plans := filepath.Join(docs, "SkyDemonConnect", "Flight plans")
	denied := &fs.PathError{Op: "open", Path: filepath.Join(plans, "a.pln"), Err: fs.ErrPermission}
	inDocs := func() (string, error) { return docs, nil }

	for _, tc := range []struct {
		name string
		err  error
		dir  string
		docs func() (string, error)
		want string
	}{
		{"denied in Documents", denied, plans, inDocs, blockedHint},
		{"denied, wrapped", fmt.Errorf("save a.pln: %w", denied), plans, inDocs, blockedHint},
		{"Documents itself", denied, docs, inDocs, blockedHint},
		{"another error", fs.ErrNotExist, plans, inDocs, ""},
		{"elsewhere", denied, filepath.Join(filepath.Dir(docs), "Routes"), inDocs, ""},
		{"beside Documents", denied, docs + "2", inDocs, ""},
		{"no folder", denied, "", inDocs, ""},
		{"no Documents", denied, plans, func() (string, error) { return "", errSim }, ""},
	} {
		if got := blockedText(tc.err, tc.dir, tc.docs); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// readOnly makes dir one this process can't write to, until the test
// ends; it skips where a mode can't do that: on Windows, whose folders
// it doesn't keep from writes, and as root, who writes anyway.
func readOnly(t *testing.T, dir string) {
	t.Helper()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("a folder's mode doesn't deny writes here")
	}

	err := os.Chmod(dir, 0o500) //nolint:gosec // a folder: read and list only
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) }) //nolint:gosec // a folder, as made
}

// The first line that isn't blank, trimmed, also after blank ones.
func TestFirstLine(t *testing.T) {
	t.Parallel()

	for text, want := range map[string]string{
		"":                        "",
		" \r\n\t\r\n":             "",
		"key\r\nnote":             "key",
		"\r\n  key  \r\nnote\r\n": "key",
		"\n\nkey":                 "key",
	} {
		if got := firstLine(text); got != want {
			t.Errorf("%q: %q, want %q", text, got, want)
		}
	}
}
