package simbrief

import (
	"cmp"
	"context"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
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
}

// PickCruise notes in p the cruise profile of SkyDemon's aircraft a as
// the route's CruiseProfile, see Cruise, and says which, and why, a
// sentence: newest's, the one the pilot's newest route with a names, see
// NewestCruise, the sentence naming a, see AircraftName, unless none;
// else the one whose true airspeed at the route's level is closest to
// SimBrief's planned one, p.CruiseKt, of two as close the first. p's
// alternate, if any, is flown at the same profile, rather than at the
// one closest to SimBrief's airspeed at its level, as a rule lower,
// which would be of more power and burn; only where that profile has no
// airspeed at its level, at the closest. Without the pilot's and
// SimBrief's airspeed or a profile of one, none is, as before,
// SkyDemonConnect and the EFB app then taking the aircraft's first, as
// SkyDemon does too, UNCONFIRMED. An indicated airspeed is made true by
// the usual 2 % per 1000 ft, see flightplan.CruiseProfile.TrueAirspeedAt.
// "" says nothing, also without SimBrief's airspeed for an aircraft of
// less than two profiles to pick from.
func PickCruise(p *Plan, a *flightplan.Aircraft, newest RouteCruise) string {
	p.Cruise = Cruise{}
	if p.Alternate != nil {
		p.Alternate.Cruise = Cruise{}
	}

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

	alternateCruise(p, a)

	return "Cruise profile: " + p.Cruise.String() + ", " + why + "."
}

// alternateCruise notes in p's alternate, if any, the cruise profile of
// aircraft a: the route's, at the alternate's level, else, without an
// airspeed there, the one closest to SimBrief's, see PickCruise.
func alternateCruise(p *Plan, a *flightplan.Aircraft) {
	alt := p.Alternate
	if alt == nil {
		return
	}

	var ok bool

	alt.Cruise, ok = sameCruise(a.Cruise, p.Cruise.Profile, alt.LevelFt, alt.FlightLevel)
	if !ok && p.CruiseKt > 0 {
		alt.Cruise, _ = closest(a.Cruise, alt.LevelFt, alt.FlightLevel, p.CruiseKt)
	}
}

// RouteCruise is the cruise profile a route of the pilot's names, see
// NewestCruise, and the route's file: none without a Profile.
type RouteCruise struct {
	// Profile names it, as SkyDemon's routes do, e.g. "75 % (25/2500)";
	// File is the route's path.
	Profile, File string
}

// maxCruiseRoutes is how many of the pilot's routes NewestCruise reads at
// most, the newest.
const maxCruiseRoutes = 50

// NewestCruise is the cruise profile of the newest route the pilot saved
// in SkyDemon's routes folder dir, or the folders below it, with aircraft
// a, by its name and registration, held or referred to, that names one of
// a's profiles of an airspeed: of the routes NewestRoute counts, see
// pilotsRoutes, so that FileName as the import wrote it, and a route
// dated after until, don't count, nor FileName at all while the record
// at recordPath doesn't have it, e.g. one that couldn't be written, as it
// may be the import's own; of the maxCruiseRoutes newest, but those whose
// data is in the cloud, see fileio.InCloud, which a read would download
// first, e.g. from OneDrive. Only their start is read, see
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
	routes, err := cruiseRoutes(dir, recordPath, until, inCloud)
	if err != nil {
		return RouteCruise{}, err
	}

	for _, r := range routes[:min(len(routes), maxCruiseRoutes)] {
		err := ctx.Err()
		if err != nil {
			return RouteCruise{}, fmt.Errorf("routes not all read: %w", err)
		}

		planned, err := readPlanned(r.path)
		if err == nil && planned.Name == a.Name && planned.Registration == a.Registration &&
			hasAirspeed(a.Cruise, planned.CruiseProfile) {
			return RouteCruise{Profile: planned.CruiseProfile, File: r.path}, nil
		}
	}

	return RouteCruise{}, nil
}

// savedRoute is a route of the pilot's, by its path, saved at at.
type savedRoute struct {
	path string
	at   time.Time
}

// cruiseRoutes are the routes newestCruise may read, see there, newest
// first.
func cruiseRoutes(
	dir, recordPath string,
	until time.Time,
	inCloud func(fs.FileInfo) bool,
) ([]savedRoute, error) {
	var routes []savedRoute

	rec := readRecord(recordPath)
	own := filepath.Join(dir, FileName)

	err := rec.pilotsRoutes(dir, until, inCloud, func(path string, info fs.FileInfo) {
		// Not a pipe or a device, whose read may never end; a file
		// OneDrive syncs is irregular too, see flightplan.WalkRoutes.
		if info.Mode().Type()&(fs.ModeNamedPipe|fs.ModeSocket|fs.ModeDevice) == 0 &&
			!inCloud(info) && (!fileio.SamePath(path, own) || rec.has(path)) {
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
// flightplan.ReadPlanned.
func readPlanned(path string) (flightplan.Planned, error) {
	f, err := os.Open(path)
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

	return Cruise{Profile: c.Name, Kt: tas, LevelFt: levelFt, FlightLevel: atFlightLevel}, true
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

	return thousands(ft) + " ft"
}

// thousandsGroup is how many digits thousands groups.
const thousandsGroup = 3

// thousands is n with its thousands set apart, e.g. "6,000" or
// "-1,500".
func thousands(n int) string {
	s, sign := strconv.Itoa(n), ""
	if n < 0 {
		s, sign = s[1:], "-"
	}

	for i := len(s) - thousandsGroup; i > 0; i -= thousandsGroup {
		s = s[:i] + "," + s[i:]
	}

	return sign + s
}
