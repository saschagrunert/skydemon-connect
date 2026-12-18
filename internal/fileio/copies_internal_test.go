package fileio

import (
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// The base name first, then the copies' up to (99); a caller may stop
// early.
func TestCopies(t *testing.T) {
	t.Parallel()

	names := slices.Collect(Copies("Route", ".pln"))
	if len(names) != maxCopies || names[0] != "Route.pln" || names[1] != "Route (2).pln" ||
		names[maxCopies-1] != "Route (99).pln" {
		t.Errorf("%q", names)
	}

	if n := len(fmt.Sprintf(copySuffix, maxCopies)); n != MaxCopySuffix {
		t.Errorf("the longest suffix is %d bytes, not %d", n, MaxCopySuffix)
	}

	for name := range Copies("Route", ".pln") {
		if name != "Route.pln" {
			t.Errorf("after the first: %q", name)
		}

		break
	}
}

// Numbered numbers the copies after a space, its suffix within
// MaxCopySuffix.
func TestNumbered(t *testing.T) {
	t.Parallel()

	names := slices.Collect(Numbered("Plane (D-EXXX)", ".aircraft"))
	if len(names) != maxCopies || names[0] != "Plane (D-EXXX).aircraft" ||
		names[1] != "Plane (D-EXXX) 2.aircraft" || names[maxCopies-1] != "Plane (D-EXXX) 99.aircraft" {
		t.Errorf("%q", names)
	}

	if n := len(fmt.Sprintf(numberSuffix, maxCopies)); n > MaxCopySuffix {
		t.Errorf("the longest suffix is %d bytes, more than %d", n, MaxCopySuffix)
	}
}

// MaxTempSuffix has room for the largest random number os.CreateTemp
// puts in a name.
func TestMaxTempSuffix(t *testing.T) {
	t.Parallel()

	if n := len(fmt.Sprintf(".%d%s", uint32(math.MaxUint32), tempExt)); n != MaxTempSuffix {
		t.Errorf("%d bytes, not %d", n, MaxTempSuffix)
	}
}

// WriteMkdir makes the folders, the user's own, and writes the file.
func TestWriteMkdir(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "a", "b")
	path := filepath.Join(dir, "f.txt")

	err := WriteMkdir(path, []byte("x"))
	if err != nil {
		t.Fatal(err)
	}

	b, err := os.ReadFile(path)
	if err != nil || string(b) != "x" {
		t.Errorf("%q, %v", b, err)
	}

	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		t.Fatalf("%v", err)
	}

	// Under a file, there is no folder to make.
	err = WriteMkdir(filepath.Join(path, "g.txt"), []byte("x"))
	if err == nil {
		t.Error("under a file: no error")
	}
}

// errTry is a try's of firstFree that fails.
var errTry = errors.New("broken")

// firstFree takes the first name try takes, and says why none was, or
// which name try failed at.
func TestFirstFree(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	names := slices.Values([]string{"a", "b", "c"})

	var tried []string

	name, err := firstFree(dir, names, func(path string) (bool, error) {
		tried = append(tried, path)

		return filepath.Base(path) == "b", nil
	})
	if err != nil || name != "b" ||
		!slices.Equal(tried, []string{filepath.Join(dir, "a"), filepath.Join(dir, "b")}) {
		t.Errorf("%q, %v, tried %q", name, err, tried)
	}

	_, err = firstFree(dir, names, func(string) (bool, error) { return false, nil })
	if !errors.Is(err, ErrNoFreeName) {
		t.Errorf("none free: %v", err)
	}

	_, err = firstFree(dir, names, func(string) (bool, error) { return false, errTry })
	if !errors.Is(err, errTry) || err.Error() != "a: broken" {
		t.Errorf("failed: %v", err)
	}
}

// tryAt puts the file at a free name, and over a taken one only reports
// what same says of it, leaving it as it is.
func TestStagedTryAt(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	taken := filepath.Join(dir, "taken")

	err := os.WriteFile(taken, []byte("other"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	f, err := newStaged(filepath.Join(dir, "free"), []byte("data"))
	if err != nil {
		t.Fatal(err)
	}

	defer f.remove()

	for _, same := range []func(string) bool{nil, func(string) bool { return false }} {
		took, err := f.tryAt(taken, same)
		if took || err != nil {
			t.Errorf("taken: %v, %v", took, err)
		}
	}

	took, err := f.tryAt(taken, func(string) bool { return true })
	if !took || err != nil {
		t.Errorf("the same: %v, %v", took, err)
	}

	took, err = f.tryAt(filepath.Join(dir, "free"), nil)
	if !took || err != nil {
		t.Errorf("free: %v, %v", took, err)
	}

	b, _ := os.ReadFile(taken)
	c, _ := os.ReadFile(filepath.Join(dir, "free"))

	if string(b) != "other" || string(c) != "data" {
		t.Errorf("taken %q, free %q", b, c)
	}
}

// errWritten is a written's of SaveFirstFree that fails.
var errWritten = errors.New("folder swapped")

// SaveFirstFree saves at the first free name, past taken ones, which keep
// what they hold, or takes one that same says holds the data already;
// written is called once the new file is there, before any name is
// tried, and its error ends the save. Nothing is left beside the files.
func TestSaveFirstFree(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	for _, name := range []string{"route.pln", "route (2).pln"} {
		err := os.WriteFile(filepath.Join(dir, name), []byte(name), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	holds := func(path string) bool {
		b, err := os.ReadFile(path)

		return err == nil && string(b) == "new"
	}

	var calls int

	written := func() error {
		calls++

		temps, err := filepath.Glob(filepath.Join(dir, "route.pln.*"+tempExt))
		if err != nil || len(temps) != 1 {
			t.Errorf("when written: new files %q, %v", temps, err)
		}

		return nil
	}

	name, err := SaveFirstFree(dir, Copies("route", ".pln"), []byte("new"), holds, written)
	if err != nil || name != "route (3).pln" || calls != 1 {
		t.Fatalf("%q, %v, written %d times", name, err, calls)
	}

	// Saved again, the same is at the same name, of any of them; without
	// same, it goes to the next free one.
	name, err = SaveFirstFree(dir, Copies("route", ".pln"), []byte("new"), holds, nil)
	if err != nil || name != "route (3).pln" {
		t.Errorf("again: %q, %v", name, err)
	}

	name, err = SaveFirstFree(dir, Copies("route", ".pln"), []byte("new"), nil, nil)
	if err != nil || name != "route (4).pln" {
		t.Errorf("without same: %q, %v", name, err)
	}

	_, err = SaveFirstFree(dir, Copies("route", ".pln"), []byte("x"), nil,
		func() error { return errWritten })
	if !errors.Is(err, errWritten) || !strings.HasPrefix(err.Error(), "route.pln: ") {
		t.Errorf("written failed: %v", err)
	}

	_, err = SaveFirstFree(dir, slices.Values([]string{"route.pln"}), []byte("x"), nil, nil)
	if !errors.Is(err, ErrNoFreeName) {
		t.Errorf("none free: %v", err)
	}

	_, err = SaveFirstFree(filepath.Join(dir, "gone"), Copies("route", ".pln"), []byte("x"),
		nil, nil)
	if err == nil {
		t.Error("no folder: no error")
	}

	for name, want := range map[string]string{
		"route.pln": "route.pln", "route (2).pln": "route (2).pln",
		"route (3).pln": "new", "route (4).pln": "new",
	} {
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || string(b) != want {
			t.Errorf("%s: %q, %v, want %q", name, b, err, want)
		}
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 4 {
		t.Errorf("files %v, %v", entries, err)
	}
}
