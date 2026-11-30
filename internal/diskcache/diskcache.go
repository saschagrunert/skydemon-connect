// Package diskcache keeps what the namers fetched, openAIP's items and
// GeoNames' places, in a folder of files, one per key, written whole and
// deleted once old, and tells what is fresh.
package diskcache

import (
	"bytes"
	"compress/gzip"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// PartsFor is how old a file being made, left over, e.g. by a crash,
	// is to be deleted by Prune: one being made is never as old.
	PartsFor = 24 * time.Hour
	// dirMode keeps the folder the user's own.
	dirMode = 0o700
)

// Dir is a folder of files of one extension, e.g. ".json.gz", one per
// key, e.g. "airports_DE", which it creates when needed: "" keeps
// nothing. A file is deleted keepFor after it was written, see Prune.
type Dir struct {
	dir, ext string
	keepFor  time.Duration
}

// New returns the folder dir of files ending in ext, kept for keepFor.
func New(dir, ext string, keepFor time.Duration) Dir {
	return Dir{dir: dir, ext: ext, keepFor: keepFor}
}

// Keeps reports whether d keeps files: not without a folder.
func (d Dir) Keeps() bool { return d.dir != "" }

// Path is the file of key.
func (d Dir) Path(key string) string { return filepath.Join(d.dir, key+d.ext) }

// Make creates the folder if needed, and returns it: for files other
// than its own, e.g. downloads, to be put into it.
func (d Dir) Make() (string, error) { return d.dir, os.MkdirAll(d.dir, dirMode) }

// Put writes data as key's file, see fileio.Write, creating the folder
// if needed.
func (d Dir) Put(key string, data []byte) error {
	_, err := d.Make()
	if err != nil {
		return err
	}

	return fileio.Write(d.Path(key), data)
}

// Prune deletes the files written more than keepFor ago, by their
// modification time as of now, and those being written left over, see
// fileio.IsTemp, after PartsFor, and returns how many. more says how long
// to keep the other files of the folder, e.g. downloads left over, by
// their names, false for those it doesn't name; nil for none. See
// PruneDir.
func (d Dir) Prune(now time.Time, more func(name string) (time.Duration, bool)) int {
	return PruneDir(d.dir, now, func(name string) (time.Duration, bool) {
		if more != nil {
			if keep, ok := more(name); ok {
				return keep, true
			}
		}

		switch {
		case fileio.IsTemp(name, d.ext):
			return PartsFor, true
		case strings.HasSuffix(name, d.ext):
			return d.keepFor, true
		default:
			return 0, false
		}
	})
}

// PruneDir deletes the files in dir that keepFor takes, by their names,
// and that are older, by their modification time as of now, than it
// keeps them, those it keeps for 0 whatever their time, and returns how
// many. Folders stay. A file dated ahead stays: the clock may be behind
// now, e.g. not set yet, rather than it was ahead then, and Fresh takes
// it as stale, so that its next use writes it anew.
func PruneDir(dir string, now time.Time, keepFor func(name string) (time.Duration, bool)) int {
	if dir == "" {
		return 0
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0
	}

	pruned := 0

	for _, entry := range entries {
		keep, ok := keepFor(entry.Name())
		if !ok || entry.IsDir() {
			continue
		}

		info, err := entry.Info()
		if err != nil {
			continue
		}

		if keep > 0 && now.Sub(info.ModTime()) <= keep {
			continue
		}

		if os.Remove(filepath.Join(dir, entry.Name())) == nil {
			pruned++
		}
	}

	return pruned
}

// Fresh reports whether what was fetched at fetched is fresh as of now:
// younger than freshFor, and not of a time ahead, as by a clock that was
// wrong then, which would keep it fresh for that long more.
func Fresh(fetched, now time.Time, freshFor time.Duration) bool {
	age := now.Sub(fetched)

	return age >= 0 && age < freshFor
}

// Gzip is data compressed.
func Gzip(data []byte) ([]byte, error) {
	var b bytes.Buffer

	zw := gzip.NewWriter(&b)

	_, err := zw.Write(data)

	err = errors.Join(err, zw.Close())
	if err != nil {
		return nil, fmt.Errorf("gzip: %w", err)
	}

	return b.Bytes(), nil
}

// ReadGzip is the file at path uncompressed, at most maxSize bytes of
// it: more is fileio.ErrTooBig.
func ReadGzip(path string, maxSize int64) ([]byte, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}

	zr, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, fmt.Errorf("gunzip: %w", err)
	}

	return fileio.ReadAtMost(zr, maxSize)
}
