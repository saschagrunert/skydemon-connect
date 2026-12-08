package simbrief

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

const (
	// maxRecorded is how many files the record keeps, the newest: an
	// older one is never replaced, its name taken by a " (2)".
	maxRecorded = 20
	// maxRecordFile bounds the record, as read and as written: an entry
	// of an alternate of maxFixes points takes some 34 KiB, so that write
	// keeps fewer than maxRecorded files of long alternates.
	maxRecordFile = 64 << 10
)

var (
	// ErrNotRecorded is a file saved, but not recorded as written here.
	ErrNotRecorded = errors.New("saved, but not recorded as SkyDemonConnect's")
	// errTooLarge is a record whose newest file alone is more than
	// maxRecordFile.
	errTooLarge = fmt.Errorf("a file's entry of more than %d bytes", maxRecordFile)
)

// record is SkyDemonConnect's own record of the routes it wrote, kept
// beside its log, not in the routes: a route may only be replaced while
// it is as written, by its SHA-256, not after it was saved in SkyDemon or
// changed otherwise. Oldest first.
type record struct {
	Files []recorded `json:"files"`
}

// recorded is a route written, by its full path, with the points of its
// plan's alternate's route, as SkyDemon saves positions, see
// flightplan.Position, none without.
type recorded struct {
	Path      string   `json:"path"`
	SHA256    string   `json:"sha256"`
	Alternate []string `json:"alternate,omitempty"`
}

// readRecord is the record at path; empty without one, also for one that
// can't be read: nothing is replaced then.
func readRecord(path string) record {
	r, _ := loadRecord(path)

	return r
}

// loadRecord is readRecord, with why the record at path couldn't be read:
// nil for path "" or no file there, as before the first import.
func loadRecord(path string) (record, error) {
	if path == "" {
		return record{}, nil
	}

	b, err := fileio.ReadFileAtMost(path, maxRecordFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return record{}, nil
	case err != nil:
		return record{}, err
	}

	var r record

	err = json.Unmarshal(b, &r)
	if err != nil {
		return record{}, fmt.Errorf("%s: %w", path, err)
	}

	return r, nil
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
	b, err := fileio.ReadFileAtMost(file, maxOwnFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return absent
	case err != nil:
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

// add is r with path, holding data, whose route alternate is the plan's
// alternate, nil for none, see recorded, as its newest file, of
// maxRecorded files at most.
func (r record) add(path string, data []byte, alternate []string) record {
	files := make([]recorded, 0, len(r.Files)+1)

	for _, e := range r.Files {
		if !samePath(e.Path, path) {
			files = append(files, e)
		}
	}

	files = append(files, recorded{Path: path, SHA256: sum(data), Alternate: alternate})

	return record{Files: files[max(len(files)-maxRecorded, 0):]}
}

// also is r with path, holding data, of the plan's alternate's points,
// as its newest file, as add has it, but keeping the entry of the file at
// path before: the record of a file about to be placed, while the one
// there before may still stay, see save.
func (r record) also(path string, data []byte, alternate []string) record {
	files := append(slices.Clone(r.Files),
		recorded{Path: path, SHA256: sum(data), Alternate: alternate})

	return record{Files: files[max(len(files)-maxRecorded, 0):]}
}

// Withheld are the numbers of routes, those of the file at path, that are
// its plan's alternate, as the record at recordPath has it, see Save: a
// route after the first whose points are still the alternate's, by their
// positions as SkyDemon saves them, whatever else of the file changed,
// e.g. saved in SkyDemon with its aircraft picked; none whose points
// changed, of another file, or without a record, also one that can't be
// read: not logged here, at each read of a routes file, but by the next
// Save, which writes it anew. The route server never hands it out by
// itself.
func Withheld(recordPath, path string, routes []flightplan.Route) []int {
	var out []int

	for _, file := range readRecord(recordPath).Files {
		if len(file.Alternate) == 0 || !samePath(file.Path, path) {
			continue
		}

		for i := range routes {
			r := &routes[i]
			if r.Number > 1 && slices.Equal(positions(r.Points), file.Alternate) &&
				!slices.Contains(out, r.Number) {
				out = append(out, r.Number)
			}
		}
	}

	return out
}

// NewestRoute is when the route the pilot saved last in SkyDemon's routes
// folder dir, or the folders below it, was saved, by its file's
// modification time, see flightplan.WalkRoutes: of a route the record at
// recordPath doesn't have as written here, as it is now, so that a file
// the import wrote doesn't count, but one saved over it since, e.g. in
// SkyDemon, does. Only the files the record names are read, to tell. A
// file dated after until, e.g. synced from a PC whose clock is ahead,
// doesn't count either: else no plan would be newer until then. The zero
// time without one; dir that can't be listed is an error.
func NewestRoute(dir, recordPath string, until time.Time) (time.Time, error) {
	rec := readRecord(recordPath)

	var newest time.Time

	_, err := flightplan.WalkRoutes(dir, func(path string, info fs.FileInfo) {
		if saved := info.ModTime(); saved.After(newest) && !saved.After(until) &&
			!rec.own(path) {
			newest = saved
		}
	})
	if err != nil {
		// The caller says it is SkyDemon's Routes folder.
		return time.Time{}, err
	}

	return newest, nil
}

// own reports whether the file at path is one r has as written here, as
// it is now: only a file r names is read.
func (r record) own(path string) bool {
	return slices.ContainsFunc(r.Files, func(e recorded) bool { return samePath(e.Path, path) }) &&
		r.state(path) == replaceable
}

// positions are points' positions, as SkyDemon saves them, see
// flightplan.Position: a route's, as the record keeps the alternate's.
func positions(points []flightplan.Point) []string {
	out := make([]string, 0, len(points))
	for _, pt := range points {
		out = append(out, flightplan.Position(pt.Lat, pt.Lon))
	}

	return out
}

// write writes r to path, whole or not at all, making its folder: of
// its newest files only, as many as fit maxRecordFile, which readRecord
// reads; one more and the whole record would be lost. A newest file that
// alone doesn't fit is errTooLarge, nothing written.
func (r record) write(path string) error {
	b, err := r.fitted()
	if err != nil {
		return fmt.Errorf("record: %w", err)
	}

	err = fileio.WriteMkdir(path, b)
	if err != nil {
		return fmt.Errorf("record: %w", err)
	}

	return nil
}

// fitted is r as write writes it, its oldest files dropped until it fits
// maxRecordFile.
func (r record) fitted() ([]byte, error) {
	for files := r.Files; ; files = files[1:] {
		b, err := json.MarshalIndent(record{Files: files}, "", "  ")
		if err != nil {
			return nil, err //nolint:wrapcheck // write says what failed
		}

		b = append(b, '\n')

		switch {
		case len(b) <= maxRecordFile:
			return b, nil
		case len(files) <= 1:
			return nil, errTooLarge
		}
	}
}
