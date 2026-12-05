package simbrief

import (
	"crypto/rand"
	"errors"
	"fmt"
	"io/fs"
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

// FlightPlan is p as SkyDemon's .flightplan, for
// aircraft a, nil for none, with loads as its weight and balance, see
// Loads, nil for none, from p's first point at its cruise altitude,
// a flight level or not, each leg at it too, an IFR plan as SkyDemon's
// IFR+VFR. See flightplan.Format for what of it is CONFIRMED to open in
// SkyDemon.
func FlightPlan(p *Plan, a *route.Aircraft, loads []route.Load) []byte {
	r := flightplan.Route{
		Points:           make([]flightplan.Point, 0, len(p.Points)),
		LevelFt:          p.LevelFt,
		FlightLevel:      p.FlightLevel,
		VFR:              p.VFR,
		Loads:            loads,
		AircraftReferred: a != nil,
	}

	if a != nil {
		r.Aircraft = *a
	}

	for i, pt := range p.Points {
		level := p.LevelFt
		if i == 0 {
			level = 0
		}

		r.Points = append(r.Points, flightplan.Point{
			Lat: pt.Lat, Lon: pt.Lon, LevelFt: level, FlightLevel: i > 0 && p.FlightLevel,
			Type: pt.Type,
		})
	}

	return flightplan.Format(&r)
}

// fileBase is the name of p's file without its extension, e.g. "SimBrief
// EDDK-EDDM". A code that is empty once cleaned is ZZZZ.
func fileBase(p *Plan) string {
	origin, destination := code(p.Origin, maxCode), code(p.Destination, maxCode)
	if origin == "" {
		origin = "ZZZZ"
	}

	if destination == "" {
		destination = "ZZZZ"
	}

	return namePrefix + origin + "-" + destination
}

// Save writes p, for aircraft a, nil for none, with loads, nil for none,
// as a .flightplan into
// SkyDemon's routes folder dir, and returns the file's name: fileBase's,
// else, while that holds a file the record at recordPath doesn't have as
// written here, as it is now, with " (2)", " (3)" and so on. Without a
// record, "", nothing is replaced. The file written goes into the
// record; that failing is ErrNotRecorded, with the file's name: the file
// is saved. A file made meanwhile by another program is left alone too.
func Save(
	dir string,
	p *Plan,
	a *route.Aircraft,
	loads []route.Load,
	recordPath string,
) (string, error) {
	return save(dir, FlightPlan(p, a, loads), fileBase(p), recordPath, func(string) {})
}

// save is Save of the file's data, named base and so on, calling before
// as path is about to be changed, after it was looked at, see writeAs: a
// test's, to make or change it meanwhile.
func save(
	dir string,
	data []byte,
	base string,
	recordPath string,
	before func(path string),
) (string, error) {
	rec := readRecord(recordPath)

	// Written once, for each name tried, before any file is moved aside,
	// see replaceOwn.
	f, err := fileio.NewTemp(filepath.Join(dir, base+ext), data)
	if err != nil {
		return "", fmt.Errorf("save %s: %w", base+ext, err)
	}

	defer f.Remove()

	name, err := fileio.FirstFree(dir, fileio.Copies(base, ext), func(path string) (bool, error) {
		return writeAs(rec, f, path, before)
	})

	switch {
	case errors.Is(err, fileio.ErrNoFreeName):
		return "", fmt.Errorf("%w for %s in %s", err, base, dir)
	case err != nil:
		return "", fmt.Errorf("save %w", err)
	case recordPath == "":
		return name, nil
	}

	err = rec.add(filepath.Join(dir, name), data).write(recordPath)
	if err != nil {
		return name, fmt.Errorf("%w: %w", ErrNotRecorded, err)
	}

	return name, nil
}

// writeAs puts f, the file written, at path, as rec tells what it holds,
// and reports whether it did: not over a file taken, nor over one made or
// changed just before, see replaceOwn. before is called before each step
// that changes path.
func writeAs(rec record, f *fileio.Temp, path string, before func(string)) (bool, error) {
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
func placeFree(f *fileio.Temp, path string, before func(string)) (bool, error) {
	before(path)

	err := f.PlaceAt(path)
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
// f is written and synced before the file at path is moved aside, so
// that path holds no route only for the check and two renames: meanwhile
// the newest route in the folder is the one saved before, which the
// route server would hand out.
func replaceOwn(rec record, f *fileio.Temp, path string, before func(string)) (bool, error) {
	aside := path + "." + strings.ToLower(rand.Text()[:asideLen]) + ".old"

	before(path)

	err := fileio.MoveNew(path, aside)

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

	before(path)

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
