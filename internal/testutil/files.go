package testutil

import (
	"bytes"
	"compress/gzip"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// fileMode is the mode of the files a test writes.
const fileMode = 0o600

// ReadFile is the content of the file at the path elem joins to, its
// slashes the OS's, "" if it isn't there.
func ReadFile(tb testing.TB, elem ...string) string {
	tb.Helper()

	b, err := os.ReadFile(filepath.FromSlash(filepath.Join(elem...)))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		tb.Fatal(err)
	}

	return string(b)
}

// WriteFile writes text to path.
func WriteFile(tb testing.TB, path, text string) {
	tb.Helper()

	err := os.WriteFile(path, []byte(text), fileMode)
	if err != nil {
		tb.Fatal(err)
	}
}

// WriteFileAt writes text to path, modified at mod.
func WriteFileAt(tb testing.TB, path, text string, mod time.Time) {
	tb.Helper()

	WriteFile(tb, path, text)

	err := os.Chtimes(path, mod, mod)
	if err != nil {
		tb.Fatal(err)
	}
}

// CopyFile copies the file src to dst, modified at mod.
func CopyFile(tb testing.TB, src, dst string, mod time.Time) {
	tb.Helper()

	b, err := os.ReadFile(src)
	if err != nil {
		tb.Fatal(err)
	}

	WriteFileAt(tb, dst, string(b), mod)
}

// Gzip is b, gzipped.
func Gzip(tb testing.TB, b []byte) []byte {
	tb.Helper()

	var out bytes.Buffer

	w := gzip.NewWriter(&out)

	_, err := w.Write(b)
	if err == nil {
		err = w.Close()
	}

	if err != nil {
		tb.Fatal(err)
	}

	return out.Bytes()
}
