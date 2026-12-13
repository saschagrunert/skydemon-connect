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
	"strings"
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
// beside its log, not in the routes: a route as written, by its SHA-256,
// is the import's, not the pilot's, see NewestRoute, until saved in
// SkyDemon or changed otherwise; and its alternate's route is withheld,
// see Withheld. Oldest first.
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
	// Name is the route's name, of its plan's airports, see RouteName,
	// "" for none, as of a file earlier versions wrote; Plan is the plan
	// written, see planKey, "" for none, as of a file earlier versions
	// wrote.
	Name string `json:"name,omitempty"`
	Plan string `json:"plan,omitempty"`
}

// readRecord is the record at path; empty without one, also for one that
// can't be read: every route is the pilot's then.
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

// add is r with path, holding data, whose route alternate is the plan's
// alternate, nil for none, see recorded, as its newest file, of
// maxRecorded files at most.
func (r record) add(path string, data []byte, alternate []string) record {
	files := make([]recorded, 0, len(r.Files)+1)

	for _, e := range r.Files {
		if !fileio.SamePath(e.Path, path) {
			files = append(files, e)
		}
	}

	files = append(files, recorded{Path: path, SHA256: sum(data), Alternate: alternate})

	return record{Files: files[max(len(files)-maxRecorded, 0):]}
}

// also is r with path, holding data, of the plan's alternate's points,
// as its newest file, as add has it, but keeping the entry of the file at
// path before: the record of a file about to be written, while the one
// there before may still stay, see save.
func (r record) also(path string, data []byte, alternate []string) record {
	files := append(slices.Clone(r.Files),
		recorded{Path: path, SHA256: sum(data), Alternate: alternate})

	return record{Files: files[max(len(files)-maxRecorded, 0):]}
}

// named is r with its newest file of the route's name, see RouteName,
// and of the plan, see planKey.
func (r record) named(name, plan string) record {
	files := slices.Clone(r.Files)
	if len(files) > 0 {
		files[len(files)-1].Name, files[len(files)-1].Plan = name, plan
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

	entry, _, changed, err := changedEntry(filepath.Join(dir, FileName), readRecord(recordPath))

	return err == nil && changed && entry.Plan == key
}

// changedEntry is r's one entry of the file at path, which the import
// wrote, and the file's data, ok if the file changed since, see Edited:
// not without one entry, nor for a file gone. The file is read as a
// regular one only, never through a link, and tried again for about a
// second while another program has it open, e.g. SkyDemon saving it, see
// fileio.ReadRegularWhileBusy. A file of an entry that still can't be
// read, e.g. one another program holds for longer, too large, in the
// cloud, offline, or a link, is the error: it may well hold the pilot's
// changes.
func changedEntry(path string, r record) (recorded, []byte, bool, error) {
	var entries []recorded

	for _, entry := range r.Files {
		if fileio.SamePath(entry.Path, path) {
			entries = append(entries, entry)
		}
	}

	if len(entries) != 1 {
		return recorded{}, nil, false, nil
	}

	b, err := fileio.ReadRegularWhileBusy(path, maxOwnFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return recorded{}, nil, false, nil
	case err != nil:
		return recorded{}, nil, false, fmt.Errorf("read %s: %w", FileName, err)
	case entries[0].SHA256 == sum(b):
		return recorded{}, nil, false, nil
	}

	return entries[0], b, true, nil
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

// isKept reports whether path is of a copy KeepChanges keeps, by its
// name, see keptName.
func isKept(path string) bool {
	middle, ok := strings.CutPrefix(filepath.Base(path), "SimBrief (your changes")
	if !ok {
		return false
	}

	middle, ok = strings.CutSuffix(middle, ").flightplan")

	switch {
	case !ok:
		return false
	case middle == "":
		return true
	}

	number, ok := strings.CutPrefix(middle, " ")
	n, err := strconv.Atoi(number)

	return ok && err == nil && keptName(n) == filepath.Base(path) && n > 1 && n <= maxKept
}

// KeepChanges copies FileName in SkyDemon's routes folder dir, as the
// pilot changed it since the import wrote it, of whichever plan, as the
// record at recordPath has it, before a newer plan replaces FileName, and
// returns the copy's name, "" for none: KeptName, replacing an older copy
// of the record's, but not one the pilot saved since, e.g. in SkyDemon,
// nor any other file, which take the next of keptName's numbers; with
// all of them taken, the oldest copy, see keptPath. It writes the copy
// whole or not at all, as Save writes, and neither from nor over a link:
// FileName is read as a regular file only, see changedEntry. The copy
// keeps FileName's modification time, as the pilot saved it, from the
// start, so that FileName written after it is the newest route, which
// the route server hands out; and it goes into the record as written
// here, its alternate withheld as FileName's was, see Withheld, and
// named after its routes, e.g. "SimBrief EDDK-EDLN (your changes)", see
// RouteName, so that it isn't the pilot's newest route either, see
// NewestRoute, until saved in SkyDemon. A record that can't be written
// then is ErrNotRecorded: the copy is there. FileName of the record that
// can't be read, e.g. held by another program for more than a moment, is
// an error, as is any copy not written: FileName is then not to be
// replaced.
func KeepChanges(dir, recordPath string) (string, error) {
	return keepChanges(dir, recordPath, fileio.InCloud, record.write)
}

// keepChanges is KeepChanges, with inCloud telling a file in the cloud,
// see record.own, and write writing the record: a test's, to fail it.
func keepChanges(
	dir, recordPath string,
	inCloud func(fs.FileInfo) bool,
	write func(r record, path string) error,
) (string, error) {
	path := filepath.Join(dir, FileName)

	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		// None to keep, e.g. gone, or not the import's: a link.
		return "", nil //nolint:nilerr // nothing to keep
	}

	rec := readRecord(recordPath)

	entry, data, changed, err := changedEntry(path, rec)

	switch {
	case err != nil:
		return "", err
	case !changed:
		return "", nil
	}

	kept, err := rec.keptPath(dir, inCloud)
	if err == nil {
		err = fileio.WriteDated(kept, data, info.ModTime())
	}

	if err != nil {
		return "", err
	}

	name := entry.Name
	if name != "" {
		name += keptSuffix
	}

	err = write(rec.add(kept, data, entry.Alternate).named(name, ""), recordPath)
	if err != nil {
		return filepath.Base(kept), fmt.Errorf("%w: %w", ErrNotRecorded, err)
	}

	return filepath.Base(kept), nil
}

// errNoKeptName is every name keptName gives in use by something other
// than a regular file, e.g. a folder or a link.
var errNoKeptName = fmt.Errorf("%s to %d of its numbers taken by folders or links", KeptName,
	maxKept)

// keptPath is where KeepChanges keeps its copy in dir: the first of
// keptName's names that is free, or r's copy as written here, see own.
// With none of those, the oldest copy, by its modification time, as the
// pilot saved it, the first by its number of those as old: copies drop
// out of r, e.g. as r begins anew or keeps its newest files only, see
// fitted, and the pilot's own copies stay, so that the names would run
// out, and each import then fail. Never a folder, nor a link.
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
		case err != nil || !info.Mode().IsRegular():
			continue
		case r.own(path, info, inCloud):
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

// RouteName is the name of the routes of the file at path, as the record
// at recordPath has it, of the plan the import wrote there last, e.g.
// "SimBrief EDDK-EDLN" for FileName, also once saved in SkyDemon since:
// "" for a file the record doesn't name, also without a record or for one
// that can't be read, which keeps its file's name.
func RouteName(recordPath, path string) string {
	for _, e := range slices.Backward(readRecord(recordPath).Files) {
		if fileio.SamePath(e.Path, path) {
			return e.Name
		}
	}

	return ""
}

// alternateEndsM is how far a route's start and end may be from the
// recorded alternate's to be it: they are aerodromes, the destination
// and the alternate, which SkyDemon places by its own reference points,
// not SimBrief's, see position.AerodromeMatchM, also when it saves the
// file.
const alternateEndsM = position.AerodromeMatchM

// Withheld are the numbers of routes, those of the file at path, that are
// its plan's alternate, as the record at recordPath has it, see Save: a
// route after the first that still starts and ends where the alternate's
// did as written, within alternateEndsM, whatever else of the file
// changed, e.g. saved in SkyDemon with its aircraft picked or the route
// itself changed, the alternate's points moved to SkyDemon's positions
// of them, or one added, moved or removed between its ends. None whose
// start or end moved further, of another file, or without a record, also
// one that can't be read: not logged here, at each read of a routes file,
// but by the next Save, which writes it anew. The route server never
// hands it out by itself.
func Withheld(recordPath, path string, routes []flightplan.Route) []int {
	var out []int

	for _, file := range readRecord(recordPath).Files {
		if len(file.Alternate) == 0 || !fileio.SamePath(file.Path, path) {
			continue
		}

		for i := range routes {
			r := &routes[i]
			if r.Number > 1 && sameEnds(r.Points, file.Alternate) &&
				!slices.Contains(out, r.Number) {
				out = append(out, r.Number)
			}
		}
	}

	return out
}

// sameEnds reports whether points start and end within alternateEndsM
// of the first and the last of the positions recorded, see
// alternatePositions, whatever lies between: false for fewer than two of
// either, or a position that can't be read.
func sameEnds(points []flightplan.Point, recorded []string) bool {
	if len(points) < 2 || len(recorded) < 2 {
		return false
	}

	return near(points[0], recorded[0]) && near(points[len(points)-1], recorded[len(recorded)-1])
}

// near reports whether pt is within alternateEndsM of the position
// recorded, see flightplan.ParsePosition.
func near(pt flightplan.Point, recorded string) bool {
	lat, lon, err := flightplan.ParsePosition(recorded)

	return err == nil && position.DistanceM(pt.Lat, pt.Lon, lat, lon) <= alternateEndsM
}

// NewestRoute is when the route the pilot saved last in SkyDemon's routes
// folder dir, or the folders below it, was saved, by its file's
// modification time, see pilotsRoutes: so that FileName as the import
// wrote it doesn't count, but as saved over since, e.g. in SkyDemon, does.
// The zero time without one; dir that can't be listed is an error.
func NewestRoute(dir, recordPath string, until time.Time) (time.Time, error) {
	return newestRoute(dir, recordPath, until, fileio.InCloud)
}

// newestRoute is NewestRoute, with inCloud telling a file in the cloud:
// fileio.InCloud, or a test's.
func newestRoute(
	dir, recordPath string,
	until time.Time,
	inCloud func(fs.FileInfo) bool,
) (time.Time, error) {
	var newest time.Time

	rec := readRecord(recordPath)

	err := rec.pilotsRoutes(dir, until, inCloud, func(_ string, info fs.FileInfo) {
		if saved := info.ModTime(); saved.After(newest) {
			newest = saved
		}
	})
	if err != nil {
		return time.Time{}, err
	}

	return newest, nil
}

// pilotsRoutes calls route with the path and the info of each route the
// pilot saved in SkyDemon's routes folder dir, or the folders below it,
// see flightplan.WalkRoutes: each but those r has as written here, as
// they are now, which only reads the files r names. One dated after
// until, e.g. synced from a PC whose clock is ahead, doesn't count
// either: else no plan would be newer until then. A file r names whose
// data is in the cloud, as inCloud tells, e.g. OneDrive's, counts as
// written here unread, see own. dir that can't be listed is the error.
func (r record) pilotsRoutes(
	dir string,
	until time.Time,
	inCloud func(fs.FileInfo) bool,
	route func(string, fs.FileInfo),
) error {
	_, err := flightplan.WalkRoutes(dir, func(path string, info fs.FileInfo) {
		if !info.ModTime().After(until) && !r.own(path, info, inCloud) {
			route(path, info)
		}
	})

	// The callers say it is SkyDemon's Routes folder.
	return err
}

// has reports whether r has a file at path, as written or not.
func (r record) has(path string) bool {
	return slices.ContainsFunc(
		r.Files,
		func(e recorded) bool { return fileio.SamePath(e.Path, path) },
	)
}

// own reports whether the file at path is one r has as written here, as
// it is now: only a file r names is read. One that can't be read, e.g.
// one another program holds, isn't. One r names whose data is in the
// cloud, as inCloud tells of info, is, unread: a read would download it
// first, or fail offline, and the file r names was written here.
func (r record) own(path string, info fs.FileInfo, inCloud func(fs.FileInfo) bool) bool {
	if !r.has(path) {
		return false
	}

	if inCloud(info) {
		return true
	}

	b, err := fileio.ReadFileAtMost(path, maxOwnFile)
	if err != nil {
		return false
	}

	now := sum(b)

	return slices.ContainsFunc(r.Files, func(e recorded) bool {
		return fileio.SamePath(e.Path, path) && e.SHA256 == now
	})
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
// maxRecordFile: the copies of the pilot's changes, see KeepChanges, after
// the others, so that one isn't taken for the pilot's newest route while
// a file of an older plan is still noted; the newest file never.
func (r record) fitted() ([]byte, error) {
	for files := slices.Clone(r.Files); ; {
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

		older := files[:len(files)-1]

		// Of none but copies, the oldest copy.
		drop := max(slices.IndexFunc(older, func(e recorded) bool { return !isKept(e.Path) }), 0)

		files = slices.Delete(files, drop, drop+1)
	}
}
