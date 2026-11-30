package simbrief

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

const (
	// ext is SkyDemon's routes' extension.
	ext = ".flightplan"
	// namePrefix starts the files' names, e.g. "SimBrief EDDK-EDDM".
	namePrefix = "SimBrief "
	// maxCopies bounds the names tried, "SimBrief EDDK-EDDM (99)" the
	// last.
	maxCopies = 99
	// maxOwnFile is far more than a route this package writes.
	maxOwnFile = 4 << 20
	// declaration starts SkyDemon's files.
	declaration = `<?xml version="1.0" encoding="utf-8"?>` + "\n"
)

// errNoFreeName: every name up to maxCopies holds another file.
var errNoFreeName = errors.New("no free file name")

// FlightPlan is p as SkyDemon's .flightplan, for aircraft a, nil for none,
// from p's first point at its cruise altitude, as SkyDemon writes one:
//
//	<PrimaryRoute CourseType="GreatCircle" Start="N505157.30 E0070833.90" StartType="Aerodrome" Level="2300" Rules="Ifr">
//	  <RhumbLineRoute To="N504921.60 E0063811.50" ToType="RadioAid" Level="2300" LevelChange="B" />
//
// See ofp.go for what of it is CONFIRMED to open in SkyDemon.
func FlightPlan(p *Plan, a *flightplan.Aircraft) []byte {
	var b bytes.Buffer

	level := strconv.Itoa(p.LevelFt)

	b.WriteString(declaration + "<DivelementsFlightPlanner>\n")

	if a != nil {
		b.WriteString(`  <AircraftReference Name="` + attr(a.Name) + `" Registration="` +
			attr(a.Registration) + `" />` + "\n")
	}

	rules := rulesIFR
	if p.VFR {
		rules = rulesVFR
	}

	start := p.Points[0]
	b.WriteString(`  <PrimaryRoute CourseType="` + courseType + `" Start="` +
		Position(start.Lat, start.Lon) + `" StartType="` + attr(start.Type) + `" Level="` + level +
		`" Rules="` + rules + `">` + "\n")

	for _, pt := range p.Points[1:] {
		b.WriteString(`    <RhumbLineRoute To="` + Position(pt.Lat, pt.Lon) + `" ToType="` +
			attr(pt.Type) + `" Level="` + level + `" LevelChange="` + levelChange + `" />` + "\n")
	}

	b.WriteString("    <ReferencedAirfields />\n  </PrimaryRoute>\n</DivelementsFlightPlanner>\n")

	return b.Bytes()
}

// attr is s escaped for an attribute.
func attr(s string) string {
	var b strings.Builder

	_ = xml.EscapeText(&b, []byte(s)) // a Builder never fails

	return b.String()
}

const (
	secondsPerDegree = 3600
	// hundredths: SkyDemon writes seconds to two decimals.
	hundredths = 100
	// latDigits and lonDigits are the digits of their degrees.
	latDigits = 2
	lonDigits = 3
)

// Position is lat and lon as SkyDemon writes a position, to the
// hundredth of a second, e.g. "N505157.30 E0070833.90".
func Position(lat, lon float64) string {
	return angle(lat, 'N', 'S', latDigits) + " " + angle(lon, 'E', 'W', lonDigits)
}

// angle is v in degrees, of degDigits digits, minutes and seconds, after
// its hemisphere's letter.
func angle(v float64, pos, neg byte, degDigits int) string {
	hemisphere := pos
	if v < 0 {
		hemisphere, v = neg, -v
	}

	const perMinute, perDegree = 60 * hundredths, secondsPerDegree * hundredths

	total := int64(math.Round(v * perDegree))
	deg, rest := total/perDegree, total%perDegree
	minutes, sec := rest/perMinute, rest%perMinute

	return fmt.Sprintf("%c%0*d%02d%02d.%02d", hemisphere, degDigits, deg, minutes,
		sec/hundredths, sec%hundredths)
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

// Save writes p, for aircraft a, nil for none, as a .flightplan into
// SkyDemon's routes folder dir, and returns the file's name: fileBase's,
// else, while that holds a file the record at recordPath doesn't have as
// written here, as it is now, with " (2)", " (3)" and so on. Without a
// record, "", nothing is replaced. The file written goes into the
// record; that failing is ErrNotRecorded, with the file's name: the file
// is saved. A file made meanwhile by another program is left alone too.
func Save(dir string, p *Plan, a *flightplan.Aircraft, recordPath string) (string, error) {
	return save(dir, p, a, recordPath, func(string) {})
}

// save is Save, calling before as a file that isn't there is written:
// a test's, to make it meanwhile.
func save(
	dir string,
	p *Plan,
	a *flightplan.Aircraft,
	recordPath string,
	before func(path string),
) (string, error) {
	data := FlightPlan(p, a)
	base := fileBase(p)
	rec := readRecord(recordPath)

	for n := 1; n <= maxCopies; n++ {
		name := base + ext
		if n > 1 {
			name = fmt.Sprintf("%s (%d)%s", base, n, ext)
		}

		path := filepath.Join(dir, name)

		written, err := writeAs(rec.state(path), path, data, before)
		if err != nil {
			return "", fmt.Errorf("save %s: %w", name, err)
		}

		if !written {
			continue
		}

		if recordPath == "" {
			return name, nil
		}

		err = rec.add(path, data).write(recordPath)
		if err != nil {
			return name, fmt.Errorf("%w: %w", ErrNotRecorded, err)
		}

		return name, nil
	}

	return "", fmt.Errorf("%w for %s in %s", errNoFreeName, base, dir)
}

// writeAs writes data to path, which holds state, and reports whether it
// did: not over a file taken, nor over one made just before, before
// being called as there was none.
func writeAs(state fileState, path string, data []byte, before func(string)) (bool, error) {
	switch state {
	case taken:
		return false, nil
	case replaceable:
		return true, fileio.Write(path, data)
	case absent:
	}

	before(path)

	err := fileio.WriteNew(path, data)
	if errors.Is(err, fs.ErrExist) {
		return false, nil
	}

	return true, err
}

// Match is the aircraft in SkyDemon's folder of aircraft dir of the
// registration, whatever its dashes and case, e.g. DEXXX for D-EXXX: the
// first by its file's name. ok is false without, also for no
// registration or without the folder; the error tells of the files that
// couldn't be read.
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
