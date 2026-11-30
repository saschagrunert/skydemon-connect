//go:build windows

package fileio

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Absolute paths from maxShortPath bytes get the \\?\ form, made full;
// others are left as they are.
func TestLongPath(t *testing.T) {
	t.Parallel()

	deep := strings.Repeat(`folder\`, 40) + "route.flightplan"

	for _, tc := range []struct{ name, in, want string }{
		{"short", `C:\Routes\a.flightplan`, `C:\Routes\a.flightplan`},
		{"long", `C:\` + deep, `\\?\C:\` + deep},
		{"long, slashes", `C:/` + strings.ReplaceAll(deep, `\`, "/"), `\\?\C:\` + deep},
		{"long, dots", `C:\x\..\.\` + deep, `\\?\C:\` + deep},
		{"long UNC", `\\server\share\` + deep, `\\?\UNC\server\share\` + deep},
		{"long, prefixed", `\\?\C:\` + deep, `\\?\C:\` + deep},
		{"long device", `\\.\C:\` + deep, `\\.\C:\` + deep},
		{"long relative", deep, deep},
	} {
		if got := longPath(tc.in); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// A file is moved into a folder whose path is longer than MAX_PATH. Where
// Windows has long paths enabled, as on GitHub's runners, Go makes the
// process take them, and this passes without longPath too: TestLongPath
// checks the \\?\ form.
func TestMoveNewLongPath(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), strings.Repeat("d", 100), strings.Repeat("e", 100),
		strings.Repeat("f", 100))

	err := os.MkdirAll(dir, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	src, dst := filepath.Join(dir, "new.tmp"), filepath.Join(dir, "route.flightplan")

	err = os.WriteFile(src, []byte("new"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = moveNew(src, dst)
	if err != nil {
		t.Fatal(err)
	}

	b, err := os.ReadFile(dst)
	if err != nil || string(b) != "new" {
		t.Errorf("moved %q, %v", b, err)
	}
}

// A file moved to a path that holds one fails as there, and leaves both
// as they were; to a free path it is moved.
func TestMoveNew(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	src, dst := filepath.Join(dir, "new.tmp"), filepath.Join(dir, "route.flightplan")

	for p, text := range map[string]string{src: "new", dst: "old"} {
		err := os.WriteFile(p, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	err := moveNew(src, dst)
	if !errors.Is(err, fs.ErrExist) {
		t.Errorf("onto a file: %v", err)
	}

	b, err := os.ReadFile(dst)
	if err != nil || string(b) != "old" {
		t.Errorf("file %q, %v", b, err)
	}

	free := filepath.Join(dir, "free.flightplan")

	err = moveNew(src, free)
	if err != nil {
		t.Fatal(err)
	}

	b, err = os.ReadFile(free)
	if err != nil || string(b) != "new" {
		t.Errorf("moved %q, %v", b, err)
	}

	_, err = os.Stat(src)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("left %s: %v", src, err)
	}
}
