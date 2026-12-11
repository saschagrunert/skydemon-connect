package simbrief

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"path/filepath"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
)

const (
	// FileName is the file in SkyDemon's routes folder that each import
	// writes, replacing it, see Save, as the GTN's SKYDEMON flight plan.
	FileName = "SimBrief.flightplan"
	// maxOwnFile is far more than a route this package writes, of a few
	// KiB to some tens of KiB for a long IFR route: what the route server
	// reads of one too, see flightplan.MaxFile.
	maxOwnFile = flightplan.MaxFile
)

// FlightPlan is p as SkyDemon's .flightplan, for aircraft a, nil for
// none, from p's first point at its cruise altitude, a flight level or
// not, each leg at it too, an IFR plan as SkyDemon's IFR+VFR, with p's
// cruise profile, if any, see PickCruise, and its departure time. Its
// weight and balance and planned fuel are a's defaults, see
// flightplan.Aircraft.Defaults, as SkyDemon loads the aircraft for a
// route planned in it, not SimBrief's fuel and payload; without a, none
// is written. p's alternate, if any, is a second route after it, from
// the destination, as SkyDemon saves a plan of several flights, at its
// own cruise altitude, with its own cruise profile and the same
// defaults, without a time; the route server hands out the first at the
// departure. See flightplan.FormatRoutes for what of it is CONFIRMED to
// open in SkyDemon.
func FlightPlan(p *Plan, a *flightplan.Aircraft) []byte {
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
// none, loaded by its defaults, at its cruise profile, "" for none.
func routeOf(
	points []Point,
	levelFt int,
	atFlightLevel, vfr bool,
	a *flightplan.Aircraft,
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
		r.Aircraft, r.Loads = a.Aircraft, slices.Clone(a.Defaults)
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

// Save writes p, for aircraft a, nil for none, see FlightPlan, into
// SkyDemon's routes folder dir as FileName, whole, replacing the file
// there, also one the pilot changed since, e.g. saved in SkyDemon: a plan
// is kept by saving it as another route in SkyDemon. The file written
// goes into the record at recordPath, "" for none, with its alternate's
// route, see Withheld, and its route's name, see RouteName, so that
// NewestRoute and NewestCruise tell it from the pilot's routes; that
// failing is ErrNotRecorded: the file is saved. A record there that
// can't be read is logged to l, see save.
func Save(dir string, p *Plan, a *flightplan.Aircraft, recordPath string, l *log.Logger) error {
	var alternate []string
	if p.Alternate != nil {
		alternate = alternatePositions(p.Alternate)
	}

	return save(dir, FlightPlan(p, a), alternate, routeName(p), planKey(p), recordPath, l,
		record.write)
}

// namePrefix starts a route's name, see routeName.
const namePrefix = "SimBrief "

// routeName is the name of p's route, its file's, see RouteName, e.g.
// "SimBrief EDDK-EDLN", as earlier versions named the files: a code that
// is empty once cleaned is ZZZZ.
func routeName(p *Plan) string {
	return namePrefix + cmp.Or(ident.Code(p.Origin, maxCode), noCode) + "-" +
		cmp.Or(ident.Code(p.Destination, maxCode), noCode)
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

// save is Save of the file's data, of the plan's alternate's positions,
// nil for none, its route's name, see routeName, the plan, see planKey,
// and so on, with
// write writing the record: a test's, to fail it.
//
// The record has the file before it is at its path: the route server,
// which may read it at once, then finds its alternate, see Withheld. The
// entry of the file there before stays until the file is replaced, see
// record.also: should the write fail, e.g. on a file held busy, that file
// is still the import's, and its alternate withheld; the record before is
// then written back, so that the plan not written isn't taken as the
// file's, see Edited. Should only the
// record written once saved fail, the one written before, of the same
// file, does: it is recorded.
//
// A record there that can't be read, e.g. of an older version, larger
// than maxRecordFile, is logged to l: the record written begins anew, so
// that the files of the record before count as the pilot's.
func save(
	dir string,
	data []byte,
	alternate []string,
	name, plan, recordPath string,
	l *log.Logger,
	write func(r record, path string) error,
) error {
	rec, err := loadRecord(recordPath)
	if err != nil {
		l.Printf("simbrief: the record of the routes written can't be read, so it begins anew: %v",
			err)
	}

	path := filepath.Join(dir, FileName)
	early := recordPath != "" &&
		write(rec.also(path, data, alternate).named(name, plan), recordPath) == nil

	err = fileio.Write(path, data)
	if err != nil {
		if early {
			// The file there is still the one before: so is the record,
			// see Edited. Should this fail too, the entry before still
			// stays beside it.
			_ = write(rec, recordPath)
		}

		return fmt.Errorf("save %s: %w", FileName, err)
	}

	if recordPath == "" {
		return nil
	}

	err = write(rec.add(path, data, alternate).named(name, plan), recordPath)
	if err != nil && !early {
		return fmt.Errorf("%w: %w", ErrNotRecorded, err)
	}

	return nil
}

// Match is the aircraft in SkyDemon's folder of aircraft dir of the
// registration, whatever its dashes and case, e.g. DEXXX for D-EXXX, with
// how it is loaded: the first by its file's name. ok is false without,
// also for no registration or without the folder; the error tells of the
// files that couldn't be read.
func Match(dir fs.FS, registration string) (flightplan.Aircraft, bool, error) {
	want := ident.PlainRegistration(registration)
	if want == "" {
		return flightplan.Aircraft{}, false, nil
	}

	all, err := flightplan.AircraftIn(dir)
	if len(all) == 0 && errors.Is(err, fs.ErrNotExist) {
		return flightplan.Aircraft{}, false, nil
	}

	for _, a := range all {
		if ident.PlainRegistration(a.Registration) == want {
			return a, true, err
		}
	}

	return flightplan.Aircraft{}, false, err
}
