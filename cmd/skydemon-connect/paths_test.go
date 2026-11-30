package main

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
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
