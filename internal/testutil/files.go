package testutil

import (
	"bytes"
	"compress/gzip"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

// fileMode is the mode of the files a test writes; readOnlyDirMode and
// dirMode those of a folder ReadOnly makes read-only, and gives back.
const (
	fileMode        = 0o600
	readOnlyDirMode = 0o500
	dirMode         = 0o700
)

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

// WriteFiles writes files, name to content, into dir, making the
// folders their names have.
func WriteFiles(tb testing.TB, dir string, files map[string]string) {
	tb.Helper()

	for name, body := range files {
		p := filepath.Join(dir, filepath.FromSlash(name))

		err := os.MkdirAll(filepath.Dir(p), dirMode)
		if err == nil {
			err = os.WriteFile(p, []byte(body), fileMode)
		}

		if err != nil {
			tb.Fatal(err)
		}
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

// Files are the names of the files in dir, by name.
func Files(tb testing.TB, dir string) []string {
	tb.Helper()

	entries, err := os.ReadDir(dir)
	if err != nil {
		tb.Fatal(err)
	}

	out := make([]string, 0, len(entries))
	for _, e := range entries {
		out = append(out, e.Name())
	}

	return out
}

// ReadOnly makes dir one this process can't write to, until the test
// ends; it skips where a mode can't do that: on Windows, whose folders
// it doesn't keep from writes, and as root, who writes anyway.
func ReadOnly(tb testing.TB, dir string) {
	tb.Helper()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		tb.Skip("a folder's mode doesn't deny writes here")
	}

	err := os.Chmod(dir, readOnlyDirMode)
	if err != nil {
		tb.Fatal(err)
	}

	tb.Cleanup(func() { _ = os.Chmod(dir, dirMode) })
}
