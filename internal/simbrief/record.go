package simbrief

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// maxRecorded is how many files the record keeps, the newest: an
	// older one is never replaced, its name taken by a " (2)".
	maxRecorded = 20
	// maxRecordFile is far more than maxRecorded entries.
	maxRecordFile = 64 << 10
	// recordDirMode is the record's folder's, SkyDemonConnect's own.
	recordDirMode = 0o700
)

// ErrNotRecorded is a file saved, but not recorded as written here.
var ErrNotRecorded = errors.New("saved, but not recorded as SkyDemonConnect's")

// record is SkyDemonConnect's own record of the routes it wrote, kept
// beside its log, not in the routes: a route may only be replaced while
// it is as written, by its SHA-256, not after it was saved in SkyDemon or
// changed otherwise. Oldest first.
type record struct {
	Files []recorded `json:"files"`
}

// recorded is a route written, by its full path.
type recorded struct {
	Path   string `json:"path"`
	SHA256 string `json:"sha256"`
}

// readRecord is the record at path; empty without one, also for one that
// can't be read: nothing is replaced then.
func readRecord(path string) record {
	if path == "" {
		return record{}
	}

	f, err := os.Open(path)
	if err != nil {
		return record{}
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, maxRecordFile)
	if err != nil {
		return record{}
	}

	var r record
	if json.Unmarshal(b, &r) != nil {
		return record{}
	}

	return r
}

// sum is data's SHA-256, in hex.
func sum(data []byte) string {
	h := sha256.Sum256(data)

	return hex.EncodeToString(h[:])
}

// samePath reports whether a and b name the same file: Windows' names
// ignore case.
func samePath(a, b string) bool { return strings.EqualFold(filepath.Clean(a), filepath.Clean(b)) }

// fileState is what a route's path holds.
type fileState int

const (
	// absent: no file, so one may be made.
	absent fileState = iota
	// replaceable: a file the record has, as it is now.
	replaceable
	// taken: any other file, left alone.
	taken
)

// state is what path holds, as r tells: a file that can't be read, e.g.
// one another program holds, or of a size the record can't have
// written, is taken.
func (r record) state(path string) fileState { return r.stateOf(path, path) }

// stateOf is state of the file at file, as r has the one at path: of a
// file moved aside, to tell whether it is as written here still.
func (r record) stateOf(path, file string) fileState {
	f, err := os.Open(file)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return absent
	case err != nil:
		return taken
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, maxOwnFile)
	if err != nil {
		return taken
	}

	now := sum(b)
	for _, e := range r.Files {
		if samePath(e.Path, path) && e.SHA256 == now {
			return replaceable
		}
	}

	return taken
}

// add is r with path, holding data, as its newest file, of maxRecorded
// files at most.
func (r record) add(path string, data []byte) record {
	files := make([]recorded, 0, len(r.Files)+1)

	for _, e := range r.Files {
		if !samePath(e.Path, path) {
			files = append(files, e)
		}
	}

	files = append(files, recorded{Path: path, SHA256: sum(data)})

	return record{Files: files[max(len(files)-maxRecorded, 0):]}
}

// write writes r to path, whole or not at all, making its folder.
func (r record) write(path string) error {
	b, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return fmt.Errorf("record: %w", err)
	}

	err = os.MkdirAll(filepath.Dir(path), recordDirMode)
	if err != nil {
		return fmt.Errorf("record: %w", err)
	}

	return fileio.Write(path, append(b, '\n'))
}
