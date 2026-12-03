package fileio

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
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
