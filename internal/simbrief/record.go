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
	"slices"
	"strconv"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// maxRecorded is how many files the record keeps, the newest:
	// FileName, and those of the names earlier versions wrote, e.g.
	// "SimBrief EDDK-EDLN.flightplan"; one left out counts as the pilot's
	// route.
	maxRecorded = 20
	// maxRecordFile bounds the record, as read: far more than maxRecorded
	// files take, but as much as earlier versions wrote, whose entries held
	// the points of a plan's alternate too.
	maxRecordFile = 64 << 10
)

var (
	// ErrNotRecorded is a file saved, but not recorded as written here.
	ErrNotRecorded = errors.New("saved, but not recorded as SkyDemonConnect's")
	// ErrRecord is a record that is there but can't be read now, e.g. as
	// another program holds it: it isn't known then whether the pilot
	// changed FileName, which is not to be replaced, see KeepChanges and
	// Save. Not one that is none for good, corrupt, too large or a
	// folder, which the next Save begins anew.
	ErrRecord = errors.New("the note of the routes saved can't be read now")
)

// record is SkyDemonConnect's own record of the routes it wrote, kept
// beside its log, not in the routes: a route as written, by its SHA-256,
// is the import's, not the pilot's, see NewestCruise, until saved in
// SkyDemon or changed otherwise. Oldest first.
type record struct {
	Files []recorded `json:"files"`
}

// recorded is a route written, by its full path.
type recorded struct {
	Path   string `json:"path"`
	SHA256 string `json:"sha256"`
	// Name is the route's name, of its plan's airports, see RouteName, ""
	// for none, as of a file earlier versions wrote; Ends are the positions
	// of its first and last point, as SkyDemon saves them, see
	// flightplan.Position, none as of those; Plan is the plan written, see
	// planKey, "" for none, as of a file earlier versions wrote.
	Name string   `json:"name,omitempty"`
	Ends []string `json:"ends,omitempty"`
	Plan string   `json:"plan,omitempty"`
}

// readRecord is the record at path; empty without one, also for one that
// can't be read: every route is the pilot's then.
func readRecord(path string) record {
	r, _ := loadRecord(path)

	return r
}

// loadRecord is readRecord, with why the record at path couldn't be read:
// nil for path "" or no file there, as before the first import. One
// another program has open is tried again for about a second, see
// fileio.ReadFileAtMost; one that still can't be read is ErrRecord.
func loadRecord(path string) (record, error) {
	if path == "" {
		return record{}, nil
	}

	b, err := fileio.ReadFileAtMost(path, maxRecordFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return record{}, nil
	case err != nil && (errors.Is(err, fileio.ErrTooBig) || fileio.IsFolder(path) == nil):
		return record{}, err
	case err != nil:
		return record{}, fmt.Errorf("%w: %w", ErrRecord, err)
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

// add is r with path, holding data, as its newest file, of maxRecorded
// files at most.
func (r record) add(path string, data []byte) record {
	files := make([]recorded, 0, len(r.Files)+1)

	for _, e := range r.Files {
		if !fileio.SamePath(e.Path, path) {
			files = append(files, e)
		}
	}

	files = append(files, recorded{Path: path, SHA256: sum(data)})

	return record{Files: files[max(len(files)-maxRecorded, 0):]}
}

// also is r with path, holding data, as its newest file, as add has it,
// but keeping the entry of the file at path before: the record of a file
// about to be written, while the one there before may still stay, see
// save.
func (r record) also(path string, data []byte) record {
	files := append(slices.Clone(r.Files), recorded{Path: path, SHA256: sum(data)})

	return record{Files: files[max(len(files)-maxRecorded, 0):]}
}

// named is r with its newest file of the route's name, see RouteName,
// and ends, see recorded.Ends, and of the plan, see planKey.
func (r record) named(name string, ends []string, plan string) record {
	files := slices.Clone(r.Files)
	if len(files) > 0 {
		f := &files[len(files)-1]
		f.Name, f.Ends, f.Plan = name, ends, plan
	}

	return record{Files: files}
}

// planKey is what tells p from other plans in the record: SimBrief's ID
// of it and when SimBrief made it, "" without either.
func planKey(p *Plan) string {
	if p.ID == "" || p.Generated.IsZero() {
		return ""
	}

	return p.ID + "@" + strconv.FormatInt(p.Generated.Unix(), 10)
}

// Edited reports whether FileName in SkyDemon's routes folder dir holds
// p, as the record at recordPath has the plan written there last, but
// changed since, e.g. saved in SkyDemon with another level: importing p
// again would undo the pilot's changes. Changed is as the record's entry
// of the file doesn't have it. A record of a write that may have failed,
// e.g. on a file held busy, with the entry of the file before still
// beside p's, see save, isn't: the file may still hold the plan before,
// changed by the pilot or not, and p was never written. A file the record
// doesn't have, or of another plan, or without a plan noted, as of an
// earlier version, isn't either; nor is one that can't be read, nor a
// link, which isn't followed, nor the file gone.
func Edited(dir, recordPath string, p *Plan) bool {
	key := planKey(p)
	if key == "" {
		return false
	}

	path, rec := filepath.Join(dir, FileName), readRecord(recordPath)
	if len(rec.entriesOf(path)) != 1 {
		return false
	}

	entry, _, changed, err := changedEntry(path, rec)

	return err == nil && changed && entry.Plan == key
}

// entriesOf are r's entries of the file at path, oldest first: one, but
// two or more after a save cut short, see save.
func (r record) entriesOf(path string) []recorded {
	var entries []recorded

	for _, entry := range r.Files {
		if fileio.SamePath(entry.Path, path) {
			entries = append(entries, entry)
		}
	}

	return entries
}

// changedEntry is r's newest entry of the file at path, which the import
// wrote, and the file's data, ok if the file changed since: not without
// an entry, nor for a file gone. Of several entries, as a save cut short
// leaves them, see save, it is changed if it is as none of them has it:
// which of them it was isn't known, as a rule the newest. The file is
// read as a regular one only, never through a link, and tried again for
// about a second while another program has it open, e.g. SkyDemon saving
// it, see fileio.ReadRegularWhileBusy. A file of an entry that still
// can't be read, e.g. one another program holds for longer, too large, in
// the cloud, offline, or a link, is the error: it may well hold the
// pilot's changes.
func changedEntry(path string, r record) (recorded, []byte, bool, error) {
	entries := r.entriesOf(path)
	if len(entries) == 0 {
		return recorded{}, nil, false, nil
	}

	b, err := fileio.ReadRegularWhileBusy(path, maxOwnFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return recorded{}, nil, false, nil
	case err != nil:
		return recorded{}, nil, false, fmt.Errorf("read %s: %w", FileName, err)
	}

	now := sum(b)
	same := func(e recorded) bool { return e.SHA256 == now }

	if slices.ContainsFunc(entries, same) {
		return recorded{}, nil, false, nil
	}

	return entries[len(entries)-1], b, true, nil
}

// keptSuffix ends the name of the routes of a copy KeepChanges keeps,
// and maxKept is how many copies it numbers, see keptName.
const (
	keptSuffix = " (your changes)"
	maxKept    = 99
)

// keptName is the name of the copy n, from 1, KeepChanges keeps: KeptName
// for the first, e.g. "SimBrief (your changes 2).flightplan" for the
// second.
func keptName(n int) string {
	if n == 1 {
		return KeptName
	}

	return "SimBrief (your changes " + strconv.Itoa(n) + ").flightplan"
}

// KeepChanges copies FileName in SkyDemon's routes folder dir, as the
// pilot changed it since the import wrote it, of whichever plan, as the
// record at recordPath has it, before a newer plan replaces FileName,
// and returns the copy's name, "" for none: KeptName, replacing an
// older copy of the record's, but not one the pilot saved since, e.g.
// in SkyDemon, nor any other file, which take the next of keptName's
// numbers; with all of them taken, the oldest copy, see keptPath. It
// writes the copy whole or not at all, as Save writes, and neither from
// nor over a link: FileName is read as a regular file only, see
// changedEntry. The copy keeps FileName's modification time unless too
// close to the next save or in the future, so that the import is the
// newest route, which the route server hands out; and it goes into the
// record as written here, named after its routes, e.g. "SimBrief
// EDDK-EDLN (your changes)", see RouteName, so that it isn't the
// pilot's newest route either, see NewestCruise, until saved in
// SkyDemon. A record that can't be written then is ErrNotRecorded: the
// copy is there. FileName of the record that can't be read, e.g. held
// by another program for more than a moment, is an error, as is any
// copy not written: FileName is then not to be replaced. Without an
// entry for FileName, e.g. after a move to a new PC or with a damaged
// record, it is copied too, without a name, unless it still matches
// this writer's last save.
func (w *Writer) KeepChanges(dir, recordPath string) (string, error) {
	return w.keepChanges(dir, recordPath, fileio.InCloud, record.write)
}

// keepChanges is KeepChanges, with inCloud telling a file in the cloud,
// fileio.InCloud, and write writing the record: a test's, to fail it.
func (w *Writer) keepChanges(
	dir, recordPath string,
	inCloud func(fs.FileInfo) bool,
	write func(r record, path string) error,
) (string, error) {
	path := filepath.Join(dir, FileName)

	info, err := os.Lstat(path)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", nil
	case err != nil:
		return "", err
	case !fileio.IsFile(info.Mode()):
		return "", nil
	}

	rec, entry, data, err := toKeep(path, recordPath)
	if err != nil || data == nil {
		return "", err
	}

	if w.unchanged(path, data) {
		return "", nil
	}

	kept, err := rec.keptPath(dir, inCloud)
	if err == nil {
		err = fileio.WriteDated(kept, data, copyTime(info.ModTime(), time.Now()))
	}

	if err != nil {
		return "", err
	}

	err = write(rec.add(kept, data).
		named(entry.copyName(), entry.Ends, ""), recordPath)
	if err != nil {
		return filepath.Base(kept), fmt.Errorf("%w: %w", ErrNotRecorded, err)
	}

	return filepath.Base(kept), nil
}

// unchanged recognises our last write even if the record is missing
// or a failed record write left an older entry for this path.
func (w *Writer) unchanged(path string, data []byte) bool {
	return w.checksum != "" && fileio.SamePath(w.path, path) && w.checksum == sum(data)
}

// copyName is the name to show for a copy, empty for its file name.
func (entry recorded) copyName() string {
	if entry.Name == "" {
		return ""
	}

	return entry.Name + keptSuffix
}

// copyTime dates the copy before the next import even on a file system
// with two-second timestamps, also for a synced route dated ahead of
// this PC's clock.
func copyTime(saved, now time.Time) time.Time {
	const resolution = 2 * time.Second

	if latest := now.Add(-resolution); saved.After(latest) {
		return latest
	}

	return saved
}

// toKeep is the record, entry and changed data of the file at path,
// nil for no changes. Without a usable entry, including on a PC where
// only the routes folder was synced, the file may be the pilot's.
func toKeep(path, recordPath string) (record, recorded, []byte, error) {
	rec, err := loadRecord(recordPath)

	switch {
	case errors.Is(err, ErrRecord):
		return record{}, recorded{}, nil, err
	case rec.has(path):
		entry, data, changed, readErr := changedEntry(path, rec)
		if readErr != nil || !changed {
			return record{}, recorded{}, nil, readErr
		}

		return rec, entry, nonNil(data), nil
	}

	data, err := fileio.ReadRegularWhileBusy(path, maxOwnFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return record{}, recorded{}, nil, nil
	case err != nil:
		return record{}, recorded{}, nil, fmt.Errorf("read %s: %w", FileName, err)
	}

	// With the file as it is now, so that it is told once changed again,
	// should the plan not be written after.
	return rec.add(path, data), recorded{}, nonNil(data), nil
}

// nonNil is data, not nil also where it is empty.
func nonNil(data []byte) []byte { return append([]byte{}, data...) }

// errNoKeptName is every name keptName gives in use by something other
// than a local regular file, e.g. a folder, a link or a cloud placeholder.
var errNoKeptName = fmt.Errorf("%s to %d of its numbers unavailable", KeptName,
	maxKept)

// keptPath is where KeepChanges keeps its copy in dir: the first of
// keptName's names that is free, or r's copy as written here, see
// matches. With none of those, the oldest copy, by its modification
// time, as the pilot saved it, the first by its number of those as old:
// copies drop out of r, e.g. as r begins anew or keeps its newest files
// only, and the pilot's own copies stay, so that the names would run
// out, and each import then fail. Never a folder, link or cloud-only
// file, which only a download could tell from the pilot's.
func (r record) keptPath(dir string, inCloud func(fs.FileInfo) bool) (string, error) {
	var (
		oldest   string
		oldestAt time.Time
	)

	for n := 1; n <= maxKept; n++ {
		path := filepath.Join(dir, keptName(n))

		info, err := os.Lstat(path)

		switch {
		case errors.Is(err, fs.ErrNotExist):
			return path, nil
		case err != nil || !fileio.IsFile(info.Mode()) || inCloud(info):
			continue
		case r.matches(path):
			return path, nil
		case oldest == "" || info.ModTime().Before(oldestAt):
			oldest, oldestAt = path, info.ModTime()
		}
	}

	if oldest == "" {
		return "", errNoKeptName
	}

	return oldest, nil
}

// RouteName is the name of the routes of the file at path, routes, as the
// record at recordPath has it, see nameOf: "" also for a record that can't
// be read, as in readRecord.
func RouteName(recordPath, path string, routes []flightplan.Route) string {
	return readRecord(recordPath).nameOf(path, routes)
}

// nameOf is the name of routes, those of the file at path, of the plan
// the import wrote there last, e.g. "SimBrief EDDK-EDLN" for FileName,
// also once saved in SkyDemon since: "", so that they keep their file's
// name, for a file r doesn't name, and once the first starts or ends
// elsewhere, see sameEnds, e.g. with another destination or as another
// route was saved over the file. One of an entry without ends, as earlier
// versions wrote, is named all the same.
func (r record) nameOf(path string, routes []flightplan.Route) string {
	for _, file := range slices.Backward(r.Files) {
		if !fileio.SamePath(file.Path, path) {
			continue
		}

		if len(file.Ends) == 0 || slices.ContainsFunc(routes, func(plan flightplan.Route) bool {
			return plan.Number == 1 && sameEnds(plan.Points, file.Ends)
		}) {
			return file.Name
		}
	}

	return ""
}

// endsM is how far a route's start and end may be from the recorded ends:
// they are aerodromes, which SkyDemon places by its own reference points,
// not SimBrief's, see position.AerodromeMatchM, also when it saves the
// file.
const endsM = position.AerodromeMatchM

// sameEnds reports whether points start and end within endsM of the first
// and the last of the positions recorded, see recorded.Ends, whatever lies
// between: false for fewer than two of either, or a position that can't be
// read.
func sameEnds(points []flightplan.Point, recorded []string) bool {
	if len(points) < 2 || len(recorded) < 2 {
		return false
	}

	return near(points[0], recorded[0]) && near(points[len(points)-1], recorded[len(recorded)-1])
}

// near reports whether pt is within endsM of the position
// recorded, see flightplan.ParsePosition.
func near(pt flightplan.Point, recorded string) bool {
	lat, lon, err := flightplan.ParsePosition(recorded)

	return err == nil && position.DistanceM(pt.Lat, pt.Lon, lat, lon) <= endsM
}

// has reports whether r has a file at path, as written or not.
func (r record) has(path string) bool {
	return slices.ContainsFunc(
		r.Files,
		func(e recorded) bool { return fileio.SamePath(e.Path, path) },
	)
}

// matches reports whether the file at path is one r has as written here,
// as it is now, by its checksum: only a file r names is read. One that
// can't be read, e.g. one another program holds, isn't.
func (r record) matches(path string) bool {
	if !r.has(path) {
		return false
	}

	b, err := fileio.ReadRegularFileAtMost(path, maxOwnFile)
	if err != nil {
		return false
	}

	now := sum(b)

	return slices.ContainsFunc(r.Files, func(e recorded) bool {
		return fileio.SamePath(e.Path, path) && e.SHA256 == now
	})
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
