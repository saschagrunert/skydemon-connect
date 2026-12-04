package fileio

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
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
