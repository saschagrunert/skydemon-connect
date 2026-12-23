package simbrief

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Cruise is the cruise profile of SkyDemon's aircraft a route is planned
// with, see PickCruise: none without a Profile.
type Cruise struct {
	// Profile names it, as SkyDemon's routes do, e.g. "75 % (25/2500)".
	Profile string
	// Kt is its true airspeed at the route's level, LevelFt, a flight
	// level with FlightLevel, in knots.
	Kt          float64
	LevelFt     int
	FlightLevel bool
	// Below is whether that level is below those the profile has an
	// airspeed for: Kt is of its lowest then.
	Below bool
}

// PickCruise notes in p the cruise profile of SkyDemon's aircraft a as
// the route's CruiseProfile, see Cruise, and says which, and why, a
// sentence: newest's, the one the pilot's newest route with a names,
// see NewestCruise, the sentence naming a, see AircraftName, unless
// none; else the one whose true airspeed at the route's level is
// closest to SimBrief's planned one, p.CruiseKt, of two as close the
// first. Without the pilot's and SimBrief's airspeed or a profile of
// one, none is, as before, SkyDemonConnect and the EFB app then taking
// the aircraft's first, as SkyDemon does too, UNCONFIRMED. An indicated
// airspeed is made true by the usual 2 % per 1000 ft, see
// flightplan.CruiseProfile.TrueAirspeedAt. "" says nothing, also
// without SimBrief's airspeed for an aircraft of less than two profiles
// to pick from.
func PickCruise(p *Plan, a *flightplan.Aircraft, newest RouteCruise) string {
	p.Cruise = Cruise{}

	var (
		ok  bool
		why string
	)

	if newest.Profile != "" {
		p.Cruise, ok = sameCruise(a.Cruise, newest.Profile, p.LevelFt, p.FlightLevel)
	}

	switch {
	case ok:
		why = "as your newest route with " + AircraftName(a)
	case p.CruiseKt <= 0:
		if pickable(a.Cruise) < minPickable {
			return ""
		}

		return "SimBrief's plan gives no cruise airspeed, so the route names no cruise " +
			"profile: SkyDemonConnect takes the aircraft's first."
	default:
		p.Cruise, ok = closest(a.Cruise, p.LevelFt, p.FlightLevel, p.CruiseKt)
		if !ok {
			return ""
		}

		why = "closest to SimBrief's " + ktText(p.CruiseKt)
	}

	return "Cruise profile: " + p.Cruise.String() + ", " + why + "."
}

// RouteCruise is the cruise profile a route of the pilot's names, see
// NewestCruise, and the route's file: none without a Profile.
type RouteCruise struct {
	// Profile names it, as SkyDemon's routes do, e.g. "75 % (25/2500)";
	// File is the route's path.
	Profile, File string
}

// maxRoutesRead is how many of the pilot's routes NewestCruise and
// NewestAircraft read at most, the newest.
const maxRoutesRead = 50

// NewestCruise is the cruise profile of the newest route the pilot saved
// in SkyDemon's routes folder dir, or the folders below it, with aircraft
// a, by its name and registration, held or referred to, that names one of
// a's profiles of an airspeed: FileName as the import wrote it, and a
// route dated after until, e.g. synced from a PC whose clock is ahead,
// don't count, nor FileName at all while the record at recordPath
// doesn't have it, e.g. one that couldn't be written, as it may be the
// import's own; of the maxRoutesRead newest, but those whose data is
// in the cloud, see fileio.InCloud, which a read would download first,
// e.g. from OneDrive. Only their start is read, see
// flightplan.ReadPlanned, until ctx is done, which ends the look, its
// error. None without one, also of the files that can't be read; dir
// that can't be listed is an error.
func NewestCruise(
	ctx context.Context,
	dir, recordPath string,
	a *flightplan.Aircraft,
	until time.Time,
) (RouteCruise, error) {
	return newestCruise(ctx, dir, recordPath, a, until, fileio.InCloud)
}

// newestCruise is NewestCruise, with inCloud telling a file in the cloud:
// fileio.InCloud, or a test's.
func newestCruise(
	ctx context.Context,
	dir, recordPath string,
	a *flightplan.Aircraft,
	until time.Time,
	inCloud func(fs.FileInfo) bool,
) (RouteCruise, error) {
	rec := readRecord(recordPath)
	own := filepath.Join(dir, FileName)

	planned, file, err := newestPlanned(ctx, dir, until, inCloud, func(path string) bool {
		return (!fileio.SamePath(path, own) || rec.has(path)) && !rec.matches(path)
	}, func(planned flightplan.Planned) bool {
		return planned.Name == a.Name && planned.Registration == a.Registration &&
			hasAirspeed(a.Cruise, planned.CruiseProfile)
	})

	return RouteCruise{Profile: planned.CruiseProfile, File: file}, err
}

// NewestAircraft is the index of the one of alike, SkyDemon's aircraft,
// that the newest route in SkyDemon's routes folder dir with one of them
// has, by its name and registration, and the route's file: looked for as
// NewestCruise does, but the import's own count too, as the pilot may have
// picked the aircraft in one before. -1 without.
func NewestAircraft(
	ctx context.Context, dir string, alike []flightplan.Aircraft, until time.Time,
) (int, string, error) {
	found := -1

	_, file, err := newestPlanned(ctx, dir, until, fileio.InCloud,
		func(string) bool { return true }, func(planned flightplan.Planned) bool {
			found = slices.IndexFunc(alike, func(a flightplan.Aircraft) bool {
				return planned.Name == a.Name && planned.Registration == a.Registration
			})

			return found >= 0
		})

	return found, file, err
}

// NewestRoute is when the newest route the pilot saved in dir was, see
// NewestCruise, of any aircraft: the zero time for none. ErrRecord while
// it can't be told which are the import's own.
func NewestRoute(dir, recordPath string, until time.Time) (time.Time, error) {
	rec, err := loadRecord(recordPath)
	if errors.Is(err, ErrRecord) {
		return time.Time{}, err
	}

	routes, err := savedRoutes(dir, until, fileio.InCloud,
		func(path string) bool { return !rec.matches(path) })
	if err != nil || len(routes) == 0 {
		return time.Time{}, err
	}

	return routes[0].at, nil
}

// newestPlanned is what the newest route in dir that counts, by its path,
// and that is one looked for, see takes, is planned with, and its file,
// see NewestCruise: none without.
func newestPlanned(
	ctx context.Context,
	dir string,
	until time.Time,
	inCloud func(fs.FileInfo) bool,
	counts func(path string) bool,
	takes func(planned flightplan.Planned) bool,
) (flightplan.Planned, string, error) {
	routes, err := savedRoutes(dir, until, inCloud, counts)
	if err != nil {
		return flightplan.Planned{}, "", err
	}

	for _, r := range routes[:min(len(routes), maxRoutesRead)] {
		err := ctx.Err()
		if err != nil {
			return flightplan.Planned{}, "", fmt.Errorf("routes not all read: %w", err)
		}

		planned, err := readPlanned(r.path)
		if err == nil && takes(planned) {
			return planned, r.path, nil
		}
	}

	return flightplan.Planned{}, "", nil
}

// savedRoute is a route in SkyDemon's folder, by its path, saved at at.
type savedRoute struct {
	path string
	at   time.Time
}

// savedRoutes are the routes newestPlanned may read, see there, newest
// first.
func savedRoutes(
	dir string,
	until time.Time,
	inCloud func(fs.FileInfo) bool,
	counts func(path string) bool,
) ([]savedRoute, error) {
	var routes []savedRoute

	_, err := flightplan.WalkRoutes(dir, func(path string, info fs.FileInfo) {
		// Not a pipe or a device, whose read may never end; a file
		// OneDrive syncs is irregular too, see flightplan.WalkRoutes.
		if info.Mode().Type()&(fs.ModeNamedPipe|fs.ModeSocket|fs.ModeDevice) == 0 &&
			!info.ModTime().After(until) && !inCloud(info) && counts(path) {
			routes = append(routes, savedRoute{path: path, at: info.ModTime()})
		}
	})
	if err != nil {
		return nil, err
	}

	slices.SortFunc(routes, func(x, y savedRoute) int {
		return cmp.Or(y.at.Compare(x.at), strings.Compare(x.path, y.path))
	})

	return routes, nil
}

// readPlanned is what the route at path is planned with, see
// flightplan.ReadPlanned. One another program has open, e.g. SkyDemon
// saving it, is tried again for about a second, see fileio.Open.
func readPlanned(path string) (flightplan.Planned, error) {
	f, err := fileio.Open(path)
	if err != nil {
		return flightplan.Planned{}, err
	}

	defer func() { _ = f.Close() }()

	return flightplan.ReadPlanned(f)
}

// hasAirspeed reports whether profiles name has a name and an airspeed at
// any level: the first of the name, as a route of the name is planned
// with, see flightplan.ParseRoutes.
func hasAirspeed(profiles []flightplan.CruiseProfile, name string) bool {
	i := slices.IndexFunc(profiles, func(c flightplan.CruiseProfile) bool { return c.Name == name })

	return name != "" && i >= 0 && slices.ContainsFunc(profiles[i].Entries,
		func(e route.CruiseEntry) bool { return e.Kt > 0 })
}

// minPickable is how many profiles make a pick: of one, there is none to
// tell.
const minPickable = 2

// pickable is how many of profiles closest can pick: those of a name and
// an airspeed, at any level.
func pickable(profiles []flightplan.CruiseProfile) int {
	n := 0

	for i := range profiles {
		if profiles[i].Name != "" && slices.ContainsFunc(profiles[i].Entries,
			func(e route.CruiseEntry) bool { return e.Kt > 0 }) {
			n++
		}
	}

	return n
}

// sameCruise is the first of profiles of the name, as a route names it,
// at levelFt, a flight level or not; ok is false without an airspeed
// there.
func sameCruise(
	profiles []flightplan.CruiseProfile,
	name string,
	levelFt int,
	atFlightLevel bool,
) (Cruise, bool) {
	i := slices.IndexFunc(profiles, func(c flightplan.CruiseProfile) bool { return c.Name == name })
	if i < 0 {
		return Cruise{}, false
	}

	return cruiseAt(&profiles[i], levelFt, atFlightLevel)
}

// cruiseAt is the profile c at levelFt, a flight level or not; ok is false
// without an airspeed there.
func cruiseAt(c *flightplan.CruiseProfile, levelFt int, atFlightLevel bool) (Cruise, bool) {
	tas, ok := c.TrueAirspeedAt(levelFt)
	if !ok {
		return Cruise{}, false
	}

	return Cruise{
		Profile: c.Name, Kt: tas, LevelFt: levelFt, FlightLevel: atFlightLevel,
		Below: levelFt < c.Entries[0].LevelFt,
	}, true
}

// closest is the one of profiles whose true airspeed at levelFt, a flight
// level or not, is closest to plannedKt, of two as close the first; ok is
// false without one of an airspeed there. One without a name, which no
// route can name, is none, as is one of a name of one before, as a route
// of the name is planned with the first, see flightplan.ParseRoutes.
func closest(
	profiles []flightplan.CruiseProfile,
	levelFt int,
	atFlightLevel bool,
	plannedKt float64,
) (Cruise, bool) {
	var (
		best  Cruise
		off   = math.Inf(1)
		found bool
		seen  = map[string]bool{}
	)

	for i := range profiles {
		name := profiles[i].Name
		if name == "" || seen[name] {
			continue
		}

		seen[name] = true

		c, ok := cruiseAt(&profiles[i], levelFt, atFlightLevel)
		if !ok || math.Abs(c.Kt-plannedKt) >= off {
			continue
		}

		best, off, found = c, math.Abs(c.Kt-plannedKt), true
	}

	return best, found
}

// String is c as the import tells it, e.g. "75 % (25/2500), 183 kt at
// 6,000 ft", or at "FL75": "" for none.
func (c Cruise) String() string {
	if c.Profile == "" {
		return ""
	}

	return c.Profile + ", " + ktText(c.Kt) + " at " + levelText(c.LevelFt, c.FlightLevel)
}

// ktText is an airspeed in whole knots, e.g. "183 kt".
func ktText(kt float64) string {
	return strconv.Itoa(int(math.Round(kt))) + " kt"
}

// feetPerLevel are the feet of a flight level.
const feetPerLevel = 100

// levelText is a level of ft feet as SkyDemon shows it, as the EFB app's
// levelText: "6,000 ft", or with flightLevel "FL75".
func levelText(ft int, flightLevel bool) string {
	if flightLevel {
		return "FL" + strconv.Itoa(int(math.Round(float64(ft)/feetPerLevel)))
	}

	return prose.Thousands(ft) + " ft"
}
