package fileio

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A folder is held; a file, a link to a folder, and what isn't there
// aren't.
func TestHoldDir(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	folder := filepath.Join(dir, "folder")
	file := filepath.Join(dir, "file")
	link := filepath.Join(dir, "link")

	err := os.Mkdir(folder, DirMode)
	if err == nil {
		err = os.WriteFile(file, []byte("x"), Mode)
	}

	if err != nil {
		t.Fatal(err)
	}

	release, err := HoldDir(folder)
	if err != nil {
		t.Fatalf("folder: %v", err)
	}

	release()

	for name, want := range map[string]error{file: ErrNotDir, filepath.Join(dir, "gone"): fs.ErrNotExist} {
		_, err := HoldDir(name)
		if !errors.Is(err, want) {
			t.Errorf("%s: %v, want %v", name, err, want)
		}
	}

	// Windows makes symbolic links only for an administrator, or in
	// developer mode; junctions are tested in holddir_windows.
	if os.Symlink(folder, link) != nil {
		return
	}

	_, err = HoldDir(link)
	if !errors.Is(err, ErrNotDir) {
		t.Errorf("link: %v", err)
	}

	for p, want := range map[string]bool{link: true, folder: false} {
		is, err := IsLink(p)
		if err != nil || is != want {
			t.Errorf("%s a link: %v, %v", p, is, err)
		}
	}
}

// A held folder's files are written by name only, and not once the
// folder is swapped for a link: the new file goes, the link's folder
// keeps nothing.
func TestHeldWrites(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	folder := filepath.Join(dir, "folder")
	elsewhere := filepath.Join(dir, "elsewhere")

	for _, d := range []string{folder, elsewhere} {
		err := os.Mkdir(d, DirMode)
		if err != nil {
			t.Fatal(err)
		}
	}

	h, err := Hold(folder)
	if err != nil {
		t.Fatal(err)
	}

	defer h.Release()

	err = h.WriteOnce("plan", []byte("once"))
	if err == nil {
		err = h.WriteNew("new", []byte("new"))
	}

	if err != nil {
		t.Fatal(err)
	}

	b, err := os.ReadFile(filepath.Join(folder, "plan"))
	if err != nil || string(b) != "once" {
		t.Errorf("plan %q, %v", b, err)
	}

	if !errors.Is(h.WriteNew("new", []byte("again")), fs.ErrExist) {
		t.Error("a file there was replaced")
	}

	for _, name := range []string{"", ".", "..", filepath.Join("sub", "plan")} {
		if !errors.Is(h.WriteOnce(name, nil), ErrNotRegular) {
			t.Errorf("%q written", name)
		}
	}

	// Windows holds the folder where it is; elsewhere, it is looked at
	// again, by path.
	moved := filepath.Join(dir, "moved")
	if os.Rename(folder, moved) != nil || os.Symlink(elsewhere, folder) != nil {
		return
	}

	for name, write := range map[string]func(string, []byte) error{
		"once": h.WriteOnce, "new": h.WriteNew,
	} {
		err := write("swapped", []byte(name))
		if !errors.Is(err, ErrNotDir) {
			t.Errorf("%s into a swapped folder: %v", name, err)
		}
	}

	entries, err := os.ReadDir(elsewhere)
	if err != nil || len(entries) != 0 {
		t.Errorf("the link's folder holds %v, %v", entries, err)
	}
}

// A held folder's new file is made in that folder, not by path: with the
// folder swapped for a link to another, it never shows up where the link
// leads, not even before the check finds the swap, and it is removed
// from the folder held.
func TestHeldWritesInFolder(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	folder := filepath.Join(dir, "folder")
	elsewhere := filepath.Join(dir, "elsewhere")
	moved := filepath.Join(dir, "moved")

	for _, d := range []string{folder, elsewhere} {
		err := os.Mkdir(d, DirMode)
		if err != nil {
			t.Fatal(err)
		}
	}

	h, err := Hold(folder)
	if err != nil {
		t.Fatal(err)
	}

	defer h.Release()

	// Windows holds the folder where it is.
	if os.Rename(folder, moved) != nil || os.Symlink(elsewhere, folder) != nil {
		t.Skip("the folder held can't be swapped for a link")
	}

	for name, write := range map[string]func(string, []byte, func() error) error{
		"once": h.writeOnce, "new": h.writeNew,
	} {
		var there []os.DirEntry

		err := write("plan", []byte(name), func() error {
			entries, err := os.ReadDir(elsewhere)
			if err != nil {
				t.Error(err)
			}

			there = entries

			return h.still()
		})
		if !errors.Is(err, ErrNotDir) {
			t.Errorf("%s into a swapped folder: %v", name, err)
		}

		if len(there) != 0 {
			t.Errorf("%s: the new file went where the link leads: %v", name, there)
		}
	}

	for _, d := range []string{elsewhere, moved} {
		entries, err := os.ReadDir(d)
		if err != nil || len(entries) != 0 {
			t.Errorf("%s holds %v, %v", d, entries, err)
		}
	}
}

// A link in a held folder, of a file's name, leads nothing outside it:
// WriteOnce replaces the link itself, WriteNew finds the name taken.
func TestHeldLinkInFolder(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	folder := filepath.Join(dir, "folder")
	outside := filepath.Join(dir, "outside")

	err := os.Mkdir(folder, DirMode)
	if err == nil {
		err = os.WriteFile(outside, []byte("outside"), Mode)
	}

	if err != nil {
		t.Fatal(err)
	}

	// Windows makes symbolic links only for an administrator, or in
	// developer mode.
	for _, name := range []string{"once", "new"} {
		if os.Symlink(outside, filepath.Join(folder, name)) != nil {
			t.Skip("no symbolic links")
		}
	}

	h, err := Hold(folder)
	if err != nil {
		t.Fatal(err)
	}

	defer h.Release()

	err = h.WriteOnce("once", []byte("written"))
	if err != nil {
		t.Fatal(err)
	}

	if !errors.Is(h.WriteNew("new", []byte("written")), fs.ErrExist) {
		t.Error("a link there was replaced")
	}

	b, err := os.ReadFile(outside)
	if err != nil || string(b) != "outside" {
		t.Errorf("outside %q, %v", b, err)
	}

	info, err := os.Lstat(filepath.Join(folder, "once"))
	if err != nil || !info.Mode().IsRegular() {
		t.Errorf("once is %v, %v", info, err)
	}
}

// holdTemp holds a new folder in the test's. Release it once: on
// Windows, a second release would close a handle another test may have
// been given since.
func holdTemp(t *testing.T) *Held {
	t.Helper()

	folder := filepath.Join(t.TempDir(), "folder")

	err := os.Mkdir(folder, DirMode)
	if err != nil {
		t.Fatal(err)
	}

	h, err := Hold(folder)
	if err != nil {
		t.Fatal(err)
	}

	return h
}

// The root of the folder held is the one held; another folder's isn't.
func TestHeldDirSame(t *testing.T) {
	t.Parallel()

	h := holdTemp(t)
	defer h.Release()

	err := h.dir.same(h.root)
	if err != nil {
		t.Errorf("own root: %v", err)
	}

	other, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = other.Close() }()

	err = h.dir.same(other)
	if !errors.Is(err, ErrNotDir) {
		t.Errorf("other root: %v", err)
	}
}

// Once released, a new file left in the folder is removed by path, as its
// removal goes on in the background.
func TestHeldRemoveReleased(t *testing.T) {
	t.Parallel()

	h := holdTemp(t)
	path := filepath.Join(h.Path(), "plan.1.tmp")

	err := os.WriteFile(path, []byte("x"), Mode)
	if err != nil {
		t.Fatal(err)
	}

	h.Release()

	err = h.remove("plan.1.tmp")
	if err != nil {
		t.Fatal(err)
	}

	_, err = os.Lstat(path)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("still there: %v", err)
	}
}

// A write's error names the folder, whose root's errors name a file in
// it only; that the folder moved names it already.
func TestHeldWriteErrNamesFolder(t *testing.T) {
	t.Parallel()

	h := holdTemp(t)
	defer h.Release()

	err := h.WriteOnce("plan", []byte("old"))
	if err != nil {
		t.Fatal(err)
	}

	err = h.WriteNew("plan", []byte("new"))
	if !errors.Is(err, fs.ErrExist) || !strings.HasPrefix(err.Error(), "write in "+h.Path()+": ") {
		t.Errorf("exists: %v", err)
	}

	moved := fmt.Errorf("%s %w", h.Path(), ErrNotDir)

	err = h.writeErr(moved, fs.ErrPermission)
	if !errors.Is(err, ErrNotDir) || errors.Is(err, fs.ErrPermission) ||
		err.Error() != "write: "+moved.Error() {
		t.Errorf("moved: %v", err)
	}
}
