package simbrief

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"path/filepath"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

const (
	// FileName is the file in SkyDemon's routes folder that each import
	// writes, replacing it, see Save, as the GTN's SKYDEMON flight plan.
	FileName = "SimBrief.flightplan"
	// KeptName is the file in SkyDemon's routes folder that keeps the
	// pilot's changes to FileName as a newer plan replaces it, see
	// KeepChanges.
	KeptName = "SimBrief (your changes).flightplan"
	// maxOwnFile is far more than a route this package writes, of a few
	// KiB to some tens of KiB for a long IFR route: what the route server
	// reads of one too, see flightplan.MaxFile.
	maxOwnFile = flightplan.MaxFile
)

// FlightPlan is p as SkyDemon's .flightplan, for aircraft a, nil for
// none, from p's first point at its cruise altitude, a flight level or
// not, each leg at it too, an IFR plan as SkyDemon's IFR+VFR, with p's
// cruise profile, if any, see PickCruise, and its departure time. Its
// weight and balance and planned fuel are SimBrief's block fuel and
// payload, in a's tanks and on its seats and baggage points, else a's
// defaults, see Loads; without a, none is written. p's alternate, if
// any, is a second route after it, from the destination, as SkyDemon
// saves a plan of several flights, at its own cruise altitude, with its
// own cruise profile and the same payload, with SimBrief's fuel at the
// destination, see AlternateLoads, without a time; the route server
// hands out the first at the departure. See
// flightplan.FormatRoutes for what of it is CONFIRMED to open in
// SkyDemon.
func FlightPlan(p *Plan, a *flightplan.Aircraft) []byte {
	var loads, altLoads []route.Load
	if a != nil {
		loads, _ = Loads(p, a)
		altLoads, _ = AlternateLoads(p, a)
	}

	main := routeOf(p.Points, p.LevelFt, p.FlightLevel, p.VFR, a, loads, p.Cruise.Profile)
	main.Departure = p.Departure

	if p.Alternate == nil {
		return flightplan.FormatRoutes(&main)
	}

	alt := p.Alternate
	second := routeOf(alt.Points, alt.LevelFt, alt.FlightLevel, p.VFR, a, altLoads,
		alt.Cruise.Profile)

	return flightplan.FormatRoutes(&main, &second)
}

// routeOf is a route of points, from the first at levelFt, a flight
// level or not, each leg at it too, VFR or not, for aircraft a, nil for
// none, loaded as loads has it, at its cruise profile, "" for none.
func routeOf(
	points []Point,
	levelFt int,
	atFlightLevel, vfr bool,
	a *flightplan.Aircraft,
	loads []route.Load,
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
		r.Aircraft, r.Loads = a.Aircraft, slices.Clone(loads)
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

// Writer remembers the last route this import wrote, even without a
// writable record. Use one per importer, one import at a time.
type Writer struct {
	path, checksum string
}

// Save writes p, for aircraft a, nil for none, see FlightPlan, into
// SkyDemon's routes folder dir as FileName, whole, replacing the file
// there, also one the pilot changed since, e.g. saved in SkyDemon: a plan
// is kept by saving it as another route in SkyDemon. The file written
// goes into the record at recordPath, "" for none, with its alternate's
// route and its route's name, see RouteInfo, so that NewestCruise tells
// it from the pilot's routes; that failing is ErrNotRecorded: the file
// is saved. A record there that is none, e.g. corrupt, is logged to l,
// and one that can't be read now is ErrRecord, nothing saved, see save.
func (w *Writer) Save(
	dir string, p *Plan, a *flightplan.Aircraft, recordPath string, l *log.Logger,
) error {
	var alternate []string
	if p.Alternate != nil {
		alternate = alternatePositions(p.Alternate)
	}

	data := FlightPlan(p, a)

	err := save(dir, data, alternate, routeName(p), endsOf(p), planKey(p), recordPath, l,
		record.write)
	if err == nil || errors.Is(err, ErrNotRecorded) {
		w.path, w.checksum = filepath.Join(dir, FileName), sum(data)
	}

	return err
}

// namePrefix starts a route's name, see routeName.
const namePrefix = "SimBrief "

// routeName is the name of p's route, its file's, see RouteInfo, e.g.
// "SimBrief EDDK-EDLN", as earlier versions named the files: of p's
// name, see Plan.Name.
func routeName(p *Plan) string { return namePrefix + p.Name() }

// endsOf are the positions of the first and the last point of p's route,
// for the record, see recorded.Ends, nil for none.
func endsOf(p *Plan) []string {
	if len(p.Points) == 0 {
		return nil
	}

	return positions([]Point{p.Points[0], p.Points[len(p.Points)-1]})
}

// alternatePositions are the positions of a's points, for the record, see
// RouteInfo.
func alternatePositions(a *Alternate) []string { return positions(a.Points) }

// positions are the positions of points, as FlightPlan writes them.
func positions(points []Point) []string {
	out := make([]string, 0, len(points))
	for _, pt := range points {
		out = append(out, flightplan.Position(pt.Lat, pt.Lon))
	}

	return out
}

// save is Save of the file's data, of the plan's alternate's positions,
// nil for none, its route's name and ends, see routeName and endsOf, the
// plan, see planKey, and so on, with write writing the record: a test's,
// to fail it.
//
// The record has the file before it is at its path: the route server,
// which may read it at once, then finds its alternate, see RouteInfo. The
// entry of the file there before stays until the file is replaced, see
// record.also: should the write fail, e.g. on a file held busy, that file
// is still the import's, and its alternate withheld; the record before is
// then written back, so that the plan not written isn't taken as the
// file's, see Edited. Should only the
// record written once saved fail, the one written before, of the same
// file, does: it is recorded.
//
// A record there that is none for good, e.g. of an older version, larger
// than maxRecordFile, is logged to l: the record written begins
// anew, so that the files of the record before count as the pilot's. One
// that can't be read now, ErrRecord, is the error, nothing written: the
// files it has would be lost from it.
func save(
	dir string,
	data []byte,
	alternate []string,
	name string, ends []string, plan, recordPath string,
	l *log.Logger,
	write func(r record, path string) error,
) error {
	rec, err := loadRecord(recordPath)

	switch {
	case errors.Is(err, ErrRecord):
		return fmt.Errorf("save %s: %w", FileName, err)
	case err != nil:
		l.Printf("simbrief: the record of the routes written can't be read, so it begins anew: %v",
			err)
	}

	path := filepath.Join(dir, FileName)
	early := recordPath != "" &&
		write(rec.also(path, data, alternate).named(name, ends, plan), recordPath) == nil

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

	err = write(rec.add(path, data, alternate).named(name, ends, plan), recordPath)
	if err != nil && !early {
		return fmt.Errorf("%w: %w", ErrNotRecorded, err)
	}

	return nil
}

// Matched is the aircraft of SkyDemon's that Match picked, and why.
type Matched struct {
	flightplan.Aircraft

	// Registered is how many of SkyDemon's aircraft have the plan's
	// registration, the one picked among them; 0 for one picked by its
	// type alone. OfType is how many of those are of the plan's type, the
	// one picked the first of them by its file's name.
	Registered, OfType int
	// ByType is whether its type is the plan's: of those of the
	// registration, the one of the type, else, without one of the
	// registration, the only one of the type. ByModel is whether, of
	// those of the registration, none of the type, it is the only one of
	// the type's model, see SameModel, by its type or its name.
	ByType, ByModel bool
}

// AircraftName is a as the import names it, on one line: its name and
// registration, e.g. "Cessna 182 (D-EGRU)", either alone without the
// other, "" without both.
func AircraftName(a *flightplan.Aircraft) string {
	name, registration := prose.OneLineAll(a.Name), prose.OneLineAll(a.Registration)

	switch {
	case registration == "":
		return name
	case name == "":
		return registration
	}

	return name + " (" + registration + ")"
}

// Match is the aircraft in SkyDemon's folder of aircraft dir of the
// registration, whatever its dashes and case, e.g. DEXXX for D-EXXX, with
// how it is loaded. Of several, e.g. a pilot's profiles of one
// registration for each aircraft MSFS has of it, the one whose Type is
// icaoType, the plan's ICAO type designator, whatever its case, else the
// only one of its model, see SameModel, by its Type or its Name, e.g. a
// T182 or a Cessna T182T for a C182, else the first, each by its file's
// name. Without one of the registration, the only one of icaoType itself,
// not of its model, as an aircraft of another registration is a guess
// already, e.g. for SimBrief's default airframe of its own registration,
// N040SB for a DA40, but not with files that couldn't be read, of which
// one may be another. ok is false without, also without the folder; the
// error tells of the files that couldn't be read.
func Match(dir fs.FS, registration, icaoType string) (Matched, bool, error) {
	want, typ := ident.PlainRegistration(registration), ident.Code(icaoType, maxCode)
	if want == "" && typ == "" {
		return Matched{}, false, nil
	}

	all, err := flightplan.AircraftIn(dir)
	if len(all) == 0 && errors.Is(err, fs.ErrNotExist) {
		return Matched{}, false, nil
	}

	if matched, ok := byRegistration(all, want, typ); ok {
		return matched, true, err
	}

	if err != nil {
		return Matched{}, false, err
	}

	matched, ok := onlyOfType(all, typ)

	return matched, ok, nil
}

// byRegistration is the one of all of the registration want, plain, see
// ident.PlainRegistration, of the type typ, see ofType, else the only one
// of its model, see ofModel, else the first; ok is false without one of
// want.
func byRegistration(all []flightplan.Aircraft, want, typ string) (Matched, bool) {
	var registered []flightplan.Aircraft

	for i := range all {
		if want != "" && ident.PlainRegistration(all[i].Registration) == want {
			registered = append(registered, all[i])
		}
	}

	if len(registered) == 0 {
		return Matched{}, false
	}

	matched := Matched{
		Aircraft: registered[0], Registered: len(registered), OfType: 0, ByType: false,
		ByModel: false,
	}

	for i := range registered {
		if !ofType(&registered[i], typ) {
			continue
		}

		if matched.OfType == 0 {
			matched.Aircraft, matched.ByType = registered[i], true
		}

		matched.OfType++
	}

	if !matched.ByType {
		if i, ok := onlyWhere(registered, typ, ofModel); ok {
			matched.Aircraft, matched.ByModel = registered[i], true
		}
	}

	return matched, true
}

// onlyOfType is the only one of all of the type typ, see ofType; ok is
// false without, or of several.
func onlyOfType(all []flightplan.Aircraft, typ string) (Matched, bool) {
	i, ok := onlyWhere(all, typ, ofType)
	if !ok {
		return Matched{}, false
	}

	return Matched{Aircraft: all[i], Registered: 0, OfType: 0, ByType: true, ByModel: false}, true
}

// onlyWhere is the index of the only one of all that is of the type typ
// as is tells; ok is false without, or of several.
func onlyWhere(
	all []flightplan.Aircraft,
	typ string,
	is func(a *flightplan.Aircraft, typ string) bool,
) (int, bool) {
	only := -1

	for i := range all {
		if !is(&all[i], typ) {
			continue
		}

		if only >= 0 {
			return 0, false
		}

		only = i
	}

	return only, only >= 0
}

// minModelDigits is how many digits of a type's model make one: of a
// single digit, e.g. the 2 of a PA28's, many types share it. Those of
// minMakerlessDigits or more make one whatever the type's maker, e.g.
// 182 of a C182 and a T182, but fewer only of one maker: a BE20 is no
// PA20.
const (
	minModelDigits     = 2
	minMakerlessDigits = 3
)

// SameModel reports whether the ICAO types a and b, e.g. C182 and T182,
// or C182 and C82T, are of one model, see sameRuns: of a run of digits
// alike, of at least minMakerlessDigits, e.g. 182, or, of one first
// letter, as of one maker, of a run of at least minModelDigits in one of
// the other's, e.g. C82T's 82 in C182's 182; not BE36's 36 and C182's,
// nor DA40's 40 and C340's 340.
func SameModel(a, b string) bool {
	return sameRuns(digitRuns(a), digitRuns(b), initials(a), initials(b))
}

// sameRuns reports whether a run of digits of xs and one of ys are of
// one model: alike, of at least minMakerlessDigits, or, of names or types
// of one maker, as their initials share a letter, see initials, the
// shorter, of at least minModelDigits, in the longer.
func sameRuns(xs, ys []string, xInitials, yInitials string) bool {
	maker := strings.ContainsAny(xInitials, yInitials)

	for _, x := range xs {
		for _, y := range ys {
			short, long := x, y
			if len(short) > len(long) {
				short, long = long, short
			}

			switch {
			case len(short) < minModelDigits:
			case maker && strings.Contains(long, short),
				short == long && len(short) >= minMakerlessDigits:
				return true
			}
		}
	}

	return false
}

// initials are the makers' first letters of s, a type or a name, in
// capitals: of its first word, the maker's in a name, and of each word
// with a run of digits nameRuns takes, a type, e.g. "BG" of Beechcraft
// Bonanza G36, "PP" of Piper PA-31 Navajo Chieftain, "B" of BE36. Not of
// its other words, e.g. a Chieftain's C.
func initials(s string) string {
	var out []byte

	for i, word := range strings.Fields(s) {
		if i > 0 && len(nameRuns(word)) == 0 {
			continue
		}

		if c := word[0] &^ ('a' - 'A'); c >= 'A' && c <= 'Z' {
			out = append(out, c)
		}
	}

	return string(out)
}

// digitRuns are the runs of digits of s, e.g. 182 of C182 and of Cessna
// T182T.
func digitRuns(s string) []string {
	return strings.FieldsFunc(s, notDigit)
}

// notDigit reports whether r isn't an ASCII digit.
func notDigit(r rune) bool { return r < '0' || r > '9' }

// maxNameDigits is the most digits of a type's model in a name: more,
// e.g. a year, is no type. minAvionicsDigits is the fewest of avionics
// after a G, e.g. G500 or G1000: fewer are of a model, e.g. a Bonanza
// G36's.
const (
	maxNameDigits     = 4
	minAvionicsDigits = 3
)

// nameRuns are the runs of digits of name that may be a type's model, as
// digitRuns: of at most maxNameDigits, and not of avionics, which many
// types have: of minAvionicsDigits or more right after a G, e.g. G1000,
// or after one of the avionics names ofAvionics knows, e.g. GTN 650; nor
// of an engine's power, e.g. 180 hp. E.g. 172 of Cessna 172 G1000, 36 of
// Beechcraft Bonanza G36, 40 of DA40 GTN 650, 172 of Cessna 172 (180 hp).
func nameRuns(name string) []string {
	var out []string

	for rest := name; rest != ""; {
		start := strings.IndexFunc(rest, func(r rune) bool { return !notDigit(r) })
		if start < 0 {
			break
		}

		end := start + strings.IndexFunc(rest[start:], notDigit)
		if end < start {
			end = len(rest)
		}

		run := rest[start:end]
		if len(run) <= maxNameDigits && !ofAvionics(rest[:start], run) &&
			!wordAfter(rest[end:], "HP") {
			out = append(out, run)
		}

		rest = rest[end:]
	}

	return out
}

// ofAvionics reports whether run, a run of digits of a name after before,
// is of avionics, see nameRuns: of minAvionicsDigits or more right after a
// G, e.g. G1000, or after an avionics' name whose models follow it, e.g.
// GTN 650 or GNS530, of no type's, e.g. a C650's.
func ofAvionics(before, run string) bool {
	if strings.HasSuffix(before, "G") || strings.HasSuffix(before, "g") {
		return len(run) >= minAvionicsDigits
	}

	return slices.ContainsFunc([]string{"GTN", "GNS", "GTX", "GFC", "GMA"}, func(w string) bool {
		return wordBefore(before, w)
	})
}

// wordBefore reports whether s ends in the word w, whatever its case, and
// the spaces or dashes after it, if any: of "Cessna 172 GTN " and GTN.
func wordBefore(s, w string) bool {
	s = strings.TrimRight(s, " -")

	return len(s) >= len(w) && strings.EqualFold(s[len(s)-len(w):], w) &&
		(len(s) == len(w) || !isLetter(s[len(s)-len(w)-1]))
}

// wordAfter reports whether s starts with the word w, whatever its case,
// after spaces, if any: of " hp)" and HP.
func wordAfter(s, w string) bool {
	s = strings.TrimLeft(s, " ")

	return len(s) >= len(w) && strings.EqualFold(s[:len(w)], w) &&
		(len(s) == len(w) || !isLetter(s[len(w)]))
}

// isLetter reports whether c is an ASCII letter.
func isLetter(c byte) bool { return c|('a'-'A') >= 'a' && c|('a'-'A') <= 'z' }

// TypeOf is a's Type as Match compares it, an ICAO type designator as
// ident.Code has it, e.g. T182.
func TypeOf(a *flightplan.Aircraft) string { return ident.Code(a.Type, maxCode) }

// ofModel reports whether a is of the model of the type typ, see
// SameModel, by its Type, e.g. T182 for a C182, or by its Name, of the
// runs of digits nameRuns takes, e.g. Cessna T182T: never for typ "".
func ofModel(a *flightplan.Aircraft, typ string) bool {
	return typ != "" &&
		(SameModel(TypeOf(a), typ) ||
			sameRuns(nameRuns(a.Name), digitRuns(typ), initials(a.Name), initials(typ)))
}

// ofType reports whether a's Type is typ, an ICAO type designator as
// ident.Code has it, e.g. C182, whatever a's case: never for typ "".
func ofType(a *flightplan.Aircraft, typ string) bool {
	return typ != "" && TypeOf(a) == typ
}
