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
	// ErrRecord is a record that is there but can't be read now, e.g. as
	// another program holds it: it isn't known then whether the pilot
	// changed FileName, which is not to be replaced, see KeepChanges and
	// Save. Not one that is none for good, corrupt, too large or a
	// folder, which the next Save begins anew.
	ErrRecord = errors.New("the note of the routes saved can't be read now")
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
// nil for path "" or no file there, as before the first import. One
// another program has open is tried again for about a second, see
// fileio.WhileInUse; one that still can't be read is ErrRecord.
func loadRecord(path string) (record, error) {
	if path == "" {
		return record{}, nil
	}

	var b []byte

	err := fileio.WhileInUse(func() error {
		var err error

		b, err = fileio.ReadFileAtMost(path, maxRecordFile)

		return err
	})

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
// keeps FileName's modification time unless too close to the next
// save or in the future, so that the import is the newest route, which
// the route server hands out; and it goes into the record as written
// here, its alternate withheld as FileName's was, see Withheld, and
// named after its routes, e.g. "SimBrief EDDK-EDLN (your changes)", see
// RouteName, so that it isn't the pilot's newest route either, see
// NewestRoute, until saved in SkyDemon. A record that can't be written
// then is ErrNotRecorded: the copy is there. FileName of the record that
// can't be read, e.g. held by another program for more than a moment, is
// an error, as is any copy not written: FileName is then not to be
// replaced. Without an entry for FileName, e.g. after a move to a new
// PC or with a damaged record, it is copied too, without a name,
// unless it still matches this writer's last save.
func (w *Writer) KeepChanges(dir, recordPath string) (string, error) {
	return w.keepChanges(dir, recordPath, fileio.InCloud, record.write)
}

// keepChanges is KeepChanges, with inCloud telling a file in the cloud,
// see record.own, and write writing the record: a test's, to fail it.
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

	err = write(rec.add(kept, data, entry.Alternate).named(entry.copyName(), ""), recordPath)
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
	return rec.add(path, data, nil), recorded{}, nonNil(data), nil
}

// nonNil is data, not nil also where it is empty.
func nonNil(data []byte) []byte { return append([]byte{}, data...) }

// errNoKeptName is every name keptName gives in use by something other
// than a local regular file, e.g. a folder, a link or a cloud placeholder.
var errNoKeptName = fmt.Errorf("%s to %d of its numbers unavailable", KeptName,
	maxKept)

// keptPath is where KeepChanges keeps its copy in dir: the first of
// keptName's names that is free, or r's copy as written here, see own.
// With none of those, the oldest copy, by its modification time, as the
// pilot saved it, the first by its number of those as old: copies drop
// out of r, e.g. as r begins anew or keeps its newest files only, see
// fitted, and the pilot's own copies stay, so that the names would run
// out, and each import then fail. Never a folder, link or cloud-only
// file: own skips downloading those while looking for routes, which
// cannot establish whether the pilot changed a copy.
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

// RouteInfo reads the name and alternate of a route from the same
// record. A temporarily unreadable record is retried by the route
// server. A missing or damaged one has no entries, as in readRecord.
func RouteInfo(recordPath, path string, routes []flightplan.Route) (string, []int, error) {
	rec, err := loadRecord(recordPath)
	if errors.Is(err, ErrRecord) {
		return "", nil, err
	}

	return rec.nameOf(path), rec.withheld(path, routes), nil
}

// RouteName is the name of the routes of the file at path, as the record
// at recordPath has it, of the plan the import wrote there last, e.g.
// "SimBrief EDDK-EDLN" for FileName, also once saved in SkyDemon since:
// "" for a file the record doesn't name, also without a record or for one
// that can't be read, which keeps its file's name.
func RouteName(recordPath, path string) string {
	return readRecord(recordPath).nameOf(path)
}

// nameOf is RouteName in r.
func (r record) nameOf(path string) string {
	for _, e := range slices.Backward(r.Files) {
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
	return readRecord(recordPath).withheld(path, routes)
}

// withheld is Withheld in r.
func (r record) withheld(path string, routes []flightplan.Route) []int {
	var out []int

	for _, file := range r.Files {
		if len(file.Alternate) == 0 || !fileio.SamePath(file.Path, path) {
			continue
		}

		for i := range routes {
			plan := &routes[i]
			if plan.Number > 1 && sameEnds(plan.Points, file.Alternate) &&
				!slices.Contains(out, plan.Number) {
				out = append(out, plan.Number)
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
// The zero time without one; dir that can't be listed is an error, as is
// a record that can't be read now, ErrRecord, without which the import's
// files would count.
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

	rec, err := loadRecord(recordPath)
	if errors.Is(err, ErrRecord) {
		return time.Time{}, err
	}

	err = rec.pilotsRoutes(dir, until, inCloud, func(_ string, info fs.FileInfo) {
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
	if inCloud(info) {
		return r.has(path)
	}

	return r.matches(path)
}

// matches verifies a file against its checksum before replacing a copy.
// A name in the record alone only suffices for discovery, see own.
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
