package simbrief

import (
	"crypto/rand"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

const (
	// ext is SkyDemon's routes' extension.
	ext = ".flightplan"
	// namePrefix starts the files' names, e.g. "SimBrief EDDK-EDDM".
	namePrefix = "SimBrief "
	// maxOwnFile is far more than a route this package writes.
	maxOwnFile = 4 << 20
	// asideLen is how many random letters and digits name a file moved
	// aside, see replaceOwn.
	asideLen = 8
)

// FlightPlan is p as SkyDemon's .flightplan, for aircraft a, nil for
// none, from p's first point at its cruise altitude, a flight level or
// not, each leg at it too, an IFR plan as SkyDemon's IFR+VFR, with p's
// cruise profile, if any, see PickCruise, and its departure time. No
// weight and balance nor planned fuel is written: SkyDemon loads the
// aircraft with its defaults, as for a route planned in it. p's
// alternate, if any, is a second route after it, from the destination,
// as SkyDemon saves a plan of several flights, at its own cruise
// altitude, with its own cruise profile, without a time; the route
// server hands out the first at the departure. See
// flightplan.FormatRoutes for what of it is CONFIRMED to open in
// SkyDemon.
func FlightPlan(p *Plan, a *route.Aircraft) []byte {
	main := routeOf(p.Points, p.LevelFt, p.FlightLevel, p.VFR, a, p.Cruise.Profile)
	main.Departure = p.Departure

	if p.Alternate == nil {
		return flightplan.FormatRoutes(&main)
	}

	alt := p.Alternate
	second := routeOf(alt.Points, alt.LevelFt, alt.FlightLevel, p.VFR, a, alt.Cruise.Profile)

	return flightplan.FormatRoutes(&main, &second)
}

// routeOf is a route of points, from the first at levelFt, a flight
// level or not, each leg at it too, VFR or not, for aircraft a, nil for
// none, at its cruise profile, "" for none.
func routeOf(
	points []Point,
	levelFt int,
	atFlightLevel, vfr bool,
	a *route.Aircraft,
	cruise string,
) flightplan.Route {
	r := flightplan.Route{
		Points:           make([]flightplan.Point, 0, len(points)),
		LevelFt:          levelFt,
		FlightLevel:      atFlightLevel,
		VFR:              vfr,
		CruiseProfile:    cruise,
		AircraftReferred: a != nil,
	}

	if a != nil {
		r.Aircraft = *a
	}

	for i, pt := range points {
		level := levelFt
		if i == 0 {
			level = 0
		}

		r.Points = append(r.Points, flightplan.Point{
			Lat: pt.Lat, Lon: pt.Lon, LevelFt: level, FlightLevel: i > 0 && atFlightLevel,
			Type: pt.Type,
		})
	}

	return r
}

// fileBase is the name of p's file without its extension, e.g. "SimBrief
// EDDK-EDDM". A code that is empty once cleaned is ZZZZ.
func fileBase(p *Plan) string {
	return namePrefix + orZZZZ(code(p.Origin, maxCode)) + "-" +
		orZZZZ(code(p.Destination, maxCode))
}

// FileName is the name Save gives p's file while it is free, or holds
// the import's own file unchanged, e.g. "SimBrief EDDK-EDDM.flightplan".
func FileName(p *Plan) string { return fileBase(p) + ext }

// Save writes p, for aircraft a, nil for none, see FlightPlan, as a
// .flightplan into SkyDemon's routes folder dir, and returns the file's
// name: fileBase's, else, while that holds a file the record at recordPath
// doesn't have as written here, as it is now, with " (2)", " (3)" and so
// on. Without a record, "", nothing is replaced. The file written goes
// into the record, with its alternate's route, see Withheld; that failing
// is ErrNotRecorded, with the file's name: the file is saved. A file made
// meanwhile by another program is left alone too. A record there that
// can't be read is logged to l, see save.
func Save(
	dir string,
	p *Plan,
	a *route.Aircraft,
	recordPath string,
	l *log.Logger,
) (string, error) {
	var alternate []string
	if p.Alternate != nil {
		alternate = alternatePositions(p.Alternate)
	}

	return save(dir, FlightPlan(p, a), fileBase(p), alternate, recordPath, l,
		saveHooks{before: func(string) error { return nil }, write: record.write})
}

// saveHooks are what save calls: before as a path is about to be changed,
// after it was looked at, see writeAs, whose error ends the save there,
// and write to write the record: a test's, to make or change a file
// meanwhile, or fail the save or a write.
type saveHooks struct {
	before func(path string) error
	write  func(r record, path string) error
}

// alternatePositions are the positions of a's points, as FlightPlan
// writes them, for the record, see Withheld.
func alternatePositions(a *Alternate) []string {
	out := make([]string, 0, len(a.Points))
	for _, pt := range a.Points {
		out = append(out, flightplan.Position(pt.Lat, pt.Lon))
	}

	return out
}

// save is Save of the file's data, named base, of the plan's alternate's
// positions, nil for none, and so on, with hooks, see saveHooks.
//
// The record has the file before it is at path: the route server, which
// may read it at once, then finds its alternate, see Withheld. The entry
// of the file there before stays until the file is placed, see
// record.also: should the save fail, e.g. on a file held busy, that file
// is still replaceable, and its alternate withheld. A file that isn't
// placed there, e.g. one made meanwhile, has another checksum, so the
// new entry is of no file. Should only the record written once saved
// fail, the one written before, of the same file, does: it is recorded.
//
// A record there that can't be read, e.g. of an older version, larger
// than maxRecordFile, is logged to l: none of its files is replaced then,
// the import's taking a new name, but the record written after begins
// anew, so that only this once.
func save(
	dir string,
	data []byte,
	base string,
	alternate []string,
	recordPath string,
	l *log.Logger,
	hooks saveHooks,
) (string, error) {
	rec, err := loadRecord(recordPath)
	if err != nil {
		l.Printf("simbrief: the record of the routes written can't be read, so it begins anew: %v",
			err)
	}

	early := &earlyRecord{
		rec: rec, data: data, alternate: alternate, recordPath: recordPath, hooks: hooks,
	}

	hook := hooks.before
	if recordPath != "" {
		hook = early.before
	}

	// Written once, for each name tried, before any file is moved aside,
	// see replaceOwn.
	f, err := fileio.NewTemp(filepath.Join(dir, base+ext), data)
	if err != nil {
		return "", fmt.Errorf("save %s: %w", base+ext, err)
	}

	defer f.Remove()

	name, err := fileio.FirstFree(dir, fileio.Copies(base, ext), func(path string) (bool, error) {
		return writeAs(rec, f, path, hook)
	})

	switch {
	case errors.Is(err, fileio.ErrNoFreeName):
		return "", fmt.Errorf("%w for %s in %s", err, base, dir)
	case err != nil:
		return "", fmt.Errorf("save %w", err)
	case recordPath == "":
		return name, nil
	}

	path := filepath.Join(dir, name)

	err = hooks.write(rec.add(path, data, alternate), recordPath)
	if err != nil && early.recorded != path {
		return name, fmt.Errorf("%w: %w", ErrNotRecorded, err)
	}

	return name, nil
}

// earlyRecord writes save's record before the file is placed, see save.
type earlyRecord struct {
	rec        record
	data       []byte
	alternate  []string
	recordPath string
	hooks      saveHooks
	// hooked is the path the record was last written for, once, at the
	// first step of its: not again, e.g. while the file there is moved
	// aside, see replaceOwn. recorded is it once written, "" for none or
	// after a failure.
	hooked, recorded string
}

// before is save's before of path: the hooks', then, at the first step
// of path, the record written with the file, keeping the one there
// before, see record.also.
func (e *earlyRecord) before(path string) error {
	err := e.hooks.before(path)
	if err != nil || path == e.hooked {
		return err
	}

	e.hooked, e.recorded = path, ""
	if e.hooks.write(e.rec.also(path, e.data, e.alternate), e.recordPath) == nil {
		e.recorded = path
	}

	return nil
}

// writeAs puts f, the file written, at path, as rec tells what it holds,
// and reports whether it did: not over a file taken, nor over one made or
// changed just before, see replaceOwn. before is called before each step
// that changes path; its error ends it there.
func writeAs(rec record, f *fileio.Temp, path string, before func(string) error) (bool, error) {
	switch rec.state(path) {
	case taken:
		return false, nil
	case replaceable:
		return replaceOwn(rec, f, path, before)
	case absent:
	}

	return placeFree(f, path, before)
}

// placeFree puts f, the file written, at path, which held no file, and
// reports whether it did: not if a file was made there meanwhile.
func placeFree(f *fileio.Temp, path string, before func(string) error) (bool, error) {
	err := before(path)
	if err != nil {
		return false, err
	}

	err = f.PlaceAt(path)
	if errors.Is(err, fs.ErrExist) {
		return false, nil
	}

	return err == nil, err
}

// replaceOwn replaces the file at path, which rec has as written here,
// with f, the file written, and reports whether it did. A route SkyDemon saves at path
// in the meantime is never replaced: the file is moved aside first, as
// path.<random>.old, without replacing a file there, and checked again
// against rec. One that changed since it was looked at goes back, and
// path counts as taken. Then data goes to path, without replacing a file
// either: one made there meanwhile keeps the name, and the file moved
// aside, this program's own as written, goes.
//
// Windows can't move a file and check what it moved in one step: a
// program that opened the file before the move, letting it be moved,
// could write to it after the check, into the file moved aside, which
// goes. One that opened it without, as most do, makes the move fail as
// busy: it is tried again for about a second, then path stays as it is,
// with an error. A file left aside, e.g. by a crash, is no route: it
// ends in .old.
//
// f is written and synced before the file at path is moved aside, and
// save's record at the first call of before, so that path holds no route
// only for the check and two renames: meanwhile the newest route in the
// folder is the one saved before, which the route server would hand out.
func replaceOwn(
	rec record,
	f *fileio.Temp,
	path string,
	before func(string) error,
) (bool, error) {
	aside := path + "." + strings.ToLower(rand.Text()[:asideLen]) + ".old"

	err := before(path)
	if err != nil {
		return false, err
	}

	err = fileio.MoveNew(path, aside)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		// Deleted meanwhile, e.g. in SkyDemon: a free name.
		return placeFree(f, path, before)
	case err != nil:
		return false, err
	}

	switch rec.stateOf(path, aside) {
	case replaceable:
	case absent:
		// Gone meanwhile, e.g. taken by a virus scanner: a free name.
		return placeFree(f, path, before)
	case taken:
		return false, putBack(aside, path)
	}

	err = before(path)
	if err != nil {
		return false, errors.Join(err, putBack(aside, path))
	}

	err = f.PlaceAt(path)

	switch {
	case errors.Is(err, fs.ErrExist):
		_ = os.Remove(aside)

		return false, nil
	case err != nil:
		return false, errors.Join(err, putBack(aside, path))
	}

	_ = os.Remove(aside) // replaced: a virus scanner's may stay, ending in .old

	return true, nil
}

// putBack moves the file moved aside back to path, without replacing a
// file made there meanwhile: then it stays aside, as the error says.
func putBack(aside, path string) error {
	err := fileio.MoveNew(aside, path)
	if err != nil {
		return fmt.Errorf("%s kept as %s: %w", filepath.Base(path), filepath.Base(aside), err)
	}

	return nil
}

// Match is the aircraft in SkyDemon's folder of aircraft dir of the
// registration, whatever its dashes and case, e.g. DEXXX for D-EXXX, with
// how it is loaded: the first by its file's name. ok is false without,
// also for no registration or without the folder; the error tells of the
// files that couldn't be read.
func Match(dir fs.FS, registration string) (flightplan.Aircraft, bool, error) {
	want := plainRegistration(registration)
	if want == "" {
		return flightplan.Aircraft{}, false, nil
	}

	all, err := flightplan.AircraftIn(dir)
	if len(all) == 0 && errors.Is(err, fs.ErrNotExist) {
		return flightplan.Aircraft{}, false, nil
	}

	for _, a := range all {
		if plainRegistration(a.Registration) == want {
			return a, true, err
		}
	}

	return flightplan.Aircraft{}, false, err
}

// plainRegistration is r without dashes and spaces, in capitals.
func plainRegistration(r string) string {
	return strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(r))
}
