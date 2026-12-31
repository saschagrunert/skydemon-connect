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
	// Name is the plan's, of its airports, see Plan.Name and codesOf, ""
	// for none, as of a file earlier versions wrote; Ends are the positions
	// of its first and last point, as SkyDemon saves them, see
	// flightplan.Position, none as of those; Plan is the plan written, see
	// planKey, "" for none, as of a file earlier versions wrote.
	Name string   `json:"name,omitempty"`
	Ends []string `json:"ends,omitempty"`
	Plan string   `json:"plan,omitempty"`
	// Procedures are the plan's SID and STAR, see Writer.Planned, nil for
	// none, as of a file earlier versions wrote.
	Procedures *Procedures `json:"procedures,omitempty"`
	// Payload is the plan's, see Writer.Seated, nil as of a file earlier
	// versions wrote.
	Payload *Payload `json:"payload,omitempty"`
	// Before is what the plan replaced in FileName, nil for nothing, and for
	// the copies.
	Before *before `json:"before,omitempty"`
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

// add is r with path, holding data, as its newest file, see with.
func (r record) add(path string, data []byte) record {
	return r.with(recorded{Path: path, SHA256: sum(data)})
}

// with is r with written as its newest file, in place of the one at its
// path, of maxRecorded files at most.
func (r record) with(written recorded) record {
	files := make([]recorded, 0, len(r.Files)+1)

	for _, e := range r.Files {
		if !fileio.SamePath(e.Path, written.Path) {
			files = append(files, e)
		}
	}

	files = append(files, written)

	return record{Files: files[max(len(files)-maxRecorded, 0):]}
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
// of the file doesn't have it. A file the record doesn't have, or of
// another plan, or without a plan noted, as of an earlier version, isn't;
// nor is one that can't be read, nor a link, which isn't followed, nor the
// file gone.
func Edited(dir, recordPath string, p *Plan) bool {
	key := planKey(p)
	if key == "" {
		return false
	}

	entry, _, changed, err := changedEntry(filepath.Join(dir, FileName), readRecord(recordPath))

	return err == nil && changed && entry.Plan == key
}

// entryOf is r's newest entry of the file at path; ok is false without.
func (r record) entryOf(path string) (recorded, bool) {
	for _, entry := range slices.Backward(r.Files) {
		if fileio.SamePath(entry.Path, path) {
			return entry, true
		}
	}

	return recorded{}, false
}

// changedEntry is r's entry of the file at path, which the import wrote,
// and the file's data, ok if the file changed since: not without an
// entry, nor for a file gone. The file is read as a regular one only,
// never through a link, and tried again for about a second while another
// program has it open, e.g. SkyDemon saving it, see
// fileio.ReadRegularWhileBusy. A file of an entry that still can't be
// read, e.g. one another program holds for longer, too large, in the
// cloud, offline, or a link, is the error: it may well hold the pilot's
// changes.
func changedEntry(path string, r record) (recorded, []byte, bool, error) {
	entry, ok := r.entryOf(path)
	if !ok {
		return recorded{}, nil, false, nil
	}

	b, err := fileio.ReadRegularWhileBusy(path, maxOwnFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return recorded{}, nil, false, nil
	case err != nil:
		return recorded{}, nil, false, fmt.Errorf("read %s: %w", FileName, err)
	case sum(b) == entry.SHA256:
		return recorded{}, nil, false, nil
	}

	return entry, b, true, nil
}

// maxKept is how many copies KeepChanges numbers, see keptName.
const maxKept = 99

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
// record at recordPath has it, before a newer plan replaces FileName, and
// returns the copy's name, "" for none: the first free of keptName's,
// beside the earlier copies, of which the oldest makes room once there are
// maxOwnKept, but not one the pilot saved since, e.g. in SkyDemon, nor any
// other file while a name is free, see keptPath. It writes the copy whole
// or not at all, as Save writes, and neither from nor over a link:
// FileName is read as a regular file only, see changedEntry. The copy
// keeps FileName's modification time unless too close to the next save or
// in the future, so that the import is the newest route, which the route
// server hands out; and it goes into the record as written here, so that
// it isn't the pilot's newest route either, see NewestCruise, until saved
// in SkyDemon. A record that can't be written then is ErrNotRecorded: the
// copy is there. FileName of the record that can't be read, e.g. held by
// another program for more than a moment, is an error, as is any copy not
// written: FileName is then not to be replaced. Without an entry for
// FileName, e.g. after a move to a new PC or with a damaged record, it is
// copied too, its plan's airports not known, see EndCodes, unless it still
// matches this writer's last save.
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

	kept, err := rec.keptPath(dir, data, inCloud)
	if err == nil {
		err = fileio.WriteDated(kept, data, copyTime(info.ModTime(), time.Now()))
	}

	if err != nil {
		return "", err
	}

	err = write(rec.with(entry.ofCopy(kept, data)), recordPath)
	if err != nil {
		return filepath.Base(kept), fmt.Errorf("%w: %w", ErrNotRecorded, err)
	}

	return filepath.Base(kept), nil
}

// ofCopy is the entry of the copy at path, holding data, of e's file: named
// as the plan, with its procedures and its payload but for an older plan, see
// older, or as a route of before it, where that is there again.
func (e *recorded) ofCopy(path string, data []byte) recorded {
	named := recorded{
		Path: path, SHA256: sum(data), Name: e.Name, Ends: e.Ends, Procedures: e.Procedures,
		Payload: e.Payload,
	}

	held := routesIn(data)
	if len(held) == 0 || joins(&held[0], e.Ends) {
		if len(held) > 0 && e.older(&held[0]) {
			named.Procedures, named.Payload = nil, nil
		}

		return named
	}

	for _, f := range e.formers() {
		if joins(&held[0], f.ends()) {
			named.Name, named.Ends = f.Name, f.ends()
			named.Procedures, named.Payload = nil, nil

			break
		}
	}

	return named
}

// unchanged recognises our last write even if the record is missing
// or a failed record write left an older entry for this path.
func (w *Writer) unchanged(path string, data []byte) bool {
	w.mu.Lock()
	defer w.mu.Unlock()

	return w.last.SHA256 != "" && fileio.SamePath(w.last.Path, path) &&
		w.last.SHA256 == sum(data)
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

// maxOwnKept is how many copies written here, unchanged since, KeepChanges
// leaves beside each other, before the oldest of them makes room: enough
// for the plans of a day, fewer than maxRecorded, beyond which r wouldn't
// know its own.
const maxOwnKept = 5

// keptPath is where KeepChanges keeps its copy of data in dir: r's copy
// that holds the same, else the first of keptName's names that is free,
// but with maxOwnKept of r's copies as written here, see matches, the
// oldest of those. With no name free, the oldest copy, r's own first, by
// its modification time, as the pilot saved it, the first by its number of
// those as old: copies drop out of r, e.g. as r begins anew or keeps its
// newest files only, and the pilot's own copies stay, so that the names
// would run out, and each import then fail. Never a folder, link or
// cloud-only file, which only a download could tell from the pilot's.
func (r record) keptPath(dir string, data []byte, inCloud func(fs.FileInfo) bool) (string, error) {
	names, same := r.namesIn(dir, data, inCloud)

	switch {
	case same != "":
		return same, nil
	case names.own.count >= maxOwnKept, names.free == "" && names.own.count > 0:
		return names.own.path, nil
	case names.free != "":
		return names.free, nil
	case names.others.count > 0:
		return names.others.path, nil
	}

	return "", errNoKeptName
}

// keptNames are what keptName's names in a folder hold: the first free, "" for
// none, r's own copies as written here, and the others that may be replaced.
type keptNames struct {
	free        string
	own, others oldest
}

// namesIn are keptName's names in dir, and the path of the copy of r's that
// holds data already, "" for none.
func (r record) namesIn(
	dir string, data []byte, inCloud func(fs.FileInfo) bool,
) (keptNames, string) {
	var names keptNames

	for n := 1; n <= maxKept; n++ {
		path := filepath.Join(dir, keptName(n))

		info, err := os.Lstat(path)

		switch {
		case errors.Is(err, fs.ErrNotExist):
			if names.free == "" {
				names.free = path
			}
		case err != nil || !fileio.IsFile(info.Mode()) || inCloud(info):
			continue
		case !r.matches(path):
			names.others.add(path, info.ModTime())
		default:
			if entry, _ := r.entryOf(path); entry.SHA256 == sum(data) {
				return names, path
			}

			names.own.add(path, info.ModTime())
		}
	}

	return names, ""
}

// oldest is the oldest of some files, the first added of those as old, and
// how many there are.
type oldest struct {
	path  string
	at    time.Time
	count int
}

func (o *oldest) add(path string, at time.Time) {
	if o.count == 0 || at.Before(o.at) {
		o.path, o.at = path, at
	}

	o.count++
}

// Imported reports whether the file at path is the import's by its name,
// FileName or one of the copies', see keptName, also once saved in
// SkyDemon since: its routes are named by where they start and end.
func Imported(path string) bool {
	name := filepath.Base(path)

	for n := 1; n <= maxKept; n++ {
		if strings.EqualFold(name, keptName(n)) {
			return true
		}
	}

	return strings.EqualFold(name, FileName)
}

// EndCodes gives the code of the airport at a point where a route of the
// file at path starts or ends, by the plan the import wrote there last, as
// the record at recordPath has it, else by those there before, see former:
// "" away from the ends of them all, and for a record that can't be read,
// as in readRecord.
func EndCodes(recordPath, path string) func(p *flightplan.Point) string {
	r := readRecord(recordPath)

	return func(p *flightplan.Point) string { return r.endCode(path, p) }
}

// endCode is EndCodes' of r.
func (r record) endCode(path string, p *flightplan.Point) string {
	for _, file := range slices.Backward(r.Files) {
		if !fileio.SamePath(file.Path, path) {
			continue
		}

		if code := codeAt(p, file.Name, file.Ends); code != "" {
			return code
		}

		for _, f := range file.formers() {
			if code := codeAt(p, f.Name, f.ends()); code != "" {
				return code
			}
		}
	}

	return ""
}

// codeAt is the code of the one of ends, of the route of name, that p is
// at, "" for none.
func codeAt(p *flightplan.Point, name string, ends []string) string {
	codes := codesOf(name)
	if len(ends) != len(codes) {
		return ""
	}

	for i, end := range ends {
		if codes[i] != noCode && near(p, end) {
			return codes[i]
		}
	}

	return ""
}

// codesOf are the codes of the plan's name, see recorded.Name, in which
// earlier versions wrote more, e.g. "SimBrief EDDK-EDLN (your changes)".
func codesOf(name string) []string {
	name, _, _ = strings.Cut(strings.TrimPrefix(name, "SimBrief "), " ")

	return strings.Split(name, "-")
}

// endsM is how far a route's start and end may be from the recorded ends:
// they are aerodromes, which SkyDemon places by its own reference points,
// not SimBrief's, see position.AerodromeMatchM, also when it saves the
// file.
const endsM = position.AerodromeMatchM

// near reports whether pt is within endsM of the position
// recorded, see flightplan.ParsePosition.
func near(pt *flightplan.Point, recorded string) bool {
	lat, lon, err := flightplan.ParsePosition(recorded)

	return err == nil && position.DistanceM(pt.Lat, pt.Lon, lat, lon) <= endsM
}

// has reports whether r has a file at path, as written or not.
func (r record) has(path string) bool {
	_, ok := r.entryOf(path)

	return ok
}

// matches reports whether the file at path is one r has as written here,
// as it is now, by its checksum: only a file r names is read. One that
// can't be read, e.g. one another program holds, isn't.
func (r record) matches(path string) bool {
	entry, ok := r.entryOf(path)
	if !ok {
		return false
	}

	b, err := fileio.ReadRegularFileAtMost(path, maxOwnFile)

	return err == nil && sum(b) == entry.SHA256
}

// write writes r to path, whole or not at all, making its folder.
func (r record) write(path string) error {
	// Not indented, which takes a third more of maxRecordFile.
	b, err := json.Marshal(r)
	if err != nil {
		return fmt.Errorf("record: %w", err)
	}

	err = fileio.WriteMkdir(path, append(b, '\n'))
	if err != nil {
		return fmt.Errorf("record: %w", err)
	}

	return nil
}
