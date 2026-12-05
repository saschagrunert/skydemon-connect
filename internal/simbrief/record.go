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

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

const (
	// maxRecorded is how many files the record keeps, the newest: an
	// older one is never replaced, its name taken by a " (2)".
	maxRecorded = 20
	// maxRecordFile is far more than maxRecorded entries.
	maxRecordFile = 64 << 10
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
	if path == "" {
		return record{}
	}

	b, err := fileio.ReadFileAtMost(path, maxRecordFile)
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
// changed, of another file, or without a record. The route server never
// hands it out by itself.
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

// positions are points' positions, as SkyDemon saves them, see
// flightplan.Position: a route's, as the record keeps the alternate's.
func positions(points []flightplan.Point) []string {
	out := make([]string, 0, len(points))
	for _, pt := range points {
		out = append(out, flightplan.Position(pt.Lat, pt.Lon))
	}

	return out
}

// write writes r to path, whole or not at all, making its folder.
func (r record) write(path string) error {
	b, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return fmt.Errorf("record: %w", err)
	}

	err = fileio.WriteMkdir(path, append(b, '\n'))
	if err != nil {
		return fmt.Errorf("record: %w", err)
	}

	return nil
}
