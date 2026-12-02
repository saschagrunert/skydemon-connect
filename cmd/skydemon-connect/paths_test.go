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

	"github.com/saschagrunert/skydemon-connect/internal/charset"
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

// A file Notepad saved as UTF-16, little or big endian, or as ANSI, which
// isn't UTF-8, reads as its text. ANSI is the system's code page: e.g. Ł
// on a Polish Windows, see charset's tests; elsewhere than on Windows,
// Windows-1252's £.
func TestReadAppFileEncodings(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "user.txt")

	ansi := "£ukasz"
	if runtime.GOOS == "windows" {
		ansi = charset.DecodeANSI([]byte("\xA3ukasz"))
	}

	for _, tc := range []struct {
		name string
		data []byte
		want string
	}{
		{"UTF-8", []byte("Jürgen\r\n"), "Jürgen\r\n"},
		{"UTF-8 BOM", []byte("\xEF\xBB\xBFJürgen"), "Jürgen"},
		{"UTF-16 LE", []byte("\xFF\xFEJ\x00\xFC\x00r\x00\x3D\xD8\x00\xDE"), "Jür😀"},
		{"UTF-16 BE", []byte("\xFE\xFF\x00J\x00\xFC\x00r\x00"), "Jür"},
		{"UTF-16 odd byte", []byte("\xFF\xFEJ\x00r"), "J"},
		// Without a byte order mark, told by where its NULs are.
		{"UTF-16 LE, no BOM", []byte("k\x00e\x00y\x00\r\x00\n\x00"), "key\r\n"},
		{"UTF-16 BE, no BOM", []byte("\x00k\x00\xFC\x00y"), "k\u00FCy"},
		{"Windows-1252", []byte("J\xFCrgen \x80"), "Jürgen €"},
		{"ANSI", []byte("\xA3ukasz"), ansi},
	} {
		err := os.WriteFile(path, tc.data, 0o600)
		if err != nil {
			t.Fatal(err)
		}

		got, err := readAppFile(path)
		if err != nil || got != tc.want {
			t.Errorf("%s: %q, %v, want %q", tc.name, got, err, tc.want)
		}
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
