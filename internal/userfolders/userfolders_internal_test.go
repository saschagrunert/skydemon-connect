package userfolders

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// errNoDocuments is the error of no Documents folder.
var errNoDocuments = errors.New("no Documents folder")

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
		{"denied in Documents", denied, plans, inDocs, BlockedHint},
		{"denied, wrapped", fmt.Errorf("save a.pln: %w", denied), plans, inDocs, BlockedHint},
		{"Documents itself", denied, docs, inDocs, BlockedHint},
		{"another error", fs.ErrNotExist, plans, inDocs, ""},
		{"elsewhere", denied, filepath.Join(filepath.Dir(docs), "Routes"), inDocs, ""},
		{"beside Documents", denied, docs + "2", inDocs, ""},
		{"no folder", denied, "", inDocs, ""},
		{"no Documents", denied, plans, func() (string, error) { return "", errNoDocuments }, ""},
	} {
		if got := BlockedText(tc.err, tc.dir, tc.docs); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// A folder below the Documents folder is told relative to it, one that
// isn't, not at all; an error's text loses the Documents folder's path,
// also in Windows' form of a long path.
func TestInDocuments(t *testing.T) {
	t.Parallel()

	docs := filepath.Join(t.TempDir(), "Documents")

	for _, tc := range []struct{ path, want string }{
		{filepath.Join(docs, "SkyDemon", "Aircraft"), filepath.Join("Documents", "SkyDemon", "Aircraft")},
		{docs, "Documents"},
		{filepath.Join(filepath.Dir(docs), "SkyDemon"), ""},
	} {
		if got := InDocuments(docs, tc.path); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.path, got, tc.want)
		}
	}

	if got := InDocuments("", docs); got != "" {
		t.Errorf("without the Documents folder: %q", got)
	}

	text := "make " + filepath.Join(docs, "x") + ": denied; " + `\\?\` + docs + `\y`
	want := "make " + filepath.Join("Documents", "x") + `: denied; Documents\y`

	if got := WithoutDocuments(text, docs); got != want {
		t.Errorf("%q, want %q", got, want)
	}

	if got := WithoutDocuments(text, ""); got != text {
		t.Errorf("without the Documents folder: %q", got)
	}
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
		if got := FirstLine(text); got != want {
			t.Errorf("%q: %q, want %q", text, got, want)
		}
	}
}

// ReadAppFile leaves out a byte order mark, and its errors name the file,
// also one too large.
func TestReadAppFile(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "key.txt")

	err := os.WriteFile(path, []byte("\uFEFFkey\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	text, err := ReadAppFile(path)
	if err != nil || text != "key\r\n" {
		t.Errorf("%q, %v", text, err)
	}

	err = os.WriteFile(path, make([]byte, MaxAppFile+1), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	_, err = ReadAppFile(path)
	if !errors.Is(err, fileio.ErrTooBig) || !strings.HasPrefix(err.Error(), path+": ") {
		t.Errorf("too large: %v", err)
	}

	_, err = ReadAppFile(filepath.Join(dir, "missing.txt"))
	if !errors.Is(err, fs.ErrNotExist) || !strings.Contains(err.Error(), "missing.txt") {
		t.Errorf("missing: %v", err)
	}
}
