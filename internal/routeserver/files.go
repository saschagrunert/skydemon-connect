package routeserver

import (
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

const (
	// maxFile is far more than any route, see flightplan.MaxFile.
	maxFile = flightplan.MaxFile
	ext     = ".flightplan"
	// retryLoad is when a route that couldn't be loaded is read again,
	// although its file's size and time didn't change: it may have been
	// read while SkyDemon was still writing it, and already had them.
	// Each read that fails again doubles it, up to maxRetryLoad, until the
	// file changes: one that stays broken isn't read every few seconds.
	retryLoad    = 3 * time.Second
	maxRetryLoad = time.Minute
	// maxRetryAircraft is maxRetryLoad for a route whose aircraft's file
	// couldn't be read, see source.aircraftFailed: it is served
	// meanwhile, and each retry may read all of SkyDemon's aircraft.
	maxRetryAircraft = 10 * time.Minute
)

var errTooBig = errors.New("larger than 1 MiB, not a SkyDemon route")

// file is what the newest route was read from, to read it only once:
// mod is its modification time, and saved when it counts as saved, see
// ahead: mod, but for a file dated ahead of the PC's clock, the zero
// time for one of those not known when it came.
type file struct {
	mod   time.Time
	saved time.Time
	path  string
	size  int64
}

func (f file) same(o file) bool {
	return f.path == o.path && f.size == o.size && f.mod.Equal(o.mod)
}

// Watch calls changed with the newest route whenever it, or its points'
// names, change, looking every interval while active says so, until ctx
// is done, with named whether every namer answered for it, see
// namedLocked: the names may come after the route, see NameRoutes, and
// the GTN waits a while for them; and with file, the routes of its file
// the avionics may get, see fileRoutes, for the GTN's user waypoints,
// which it reads only as it starts. With none left, what was handed on
// stays; with the newest deleted, the one saved before it is the newest,
// and handed on. A route saved again unchanged is handed on again too, as
// the GTN's files may be gone.
func (s *Server) Watch(
	ctx context.Context,
	every time.Duration,
	active func() bool,
	changed func(r *route.Route, named bool, file []*route.Route),
) {
	tick := time.NewTicker(every)
	defer tick.Stop()

	last := ""

	var kept keptRoutes

	for {
		// Inactive, e.g. with MSFS closed, the folder is left alone.
		if active() {
			if r, named, routes := s.newestFile(); r != nil {
				file := kept.get(s, r, routes)
				if key := watched(&r.Route, named, file); key != last {
					last = key

					changed(&r.Route, named, file)
				}
			}
		}

		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// watched is what Watch hands on a route anew for: its ID, when it was
// saved, its points' names, see writeNames, whether they are all in,
// named, and the IDs and the points' names of the routes of its file,
// file.
func watched(r *route.Route, named bool, file []*route.Route) string {
	var b strings.Builder

	b.WriteString(r.ID + "\x00" + strconv.FormatInt(r.SavedAt, 10) + "\x00" +
		strconv.FormatBool(named))

	writeNames(&b, r)

	for _, f := range file {
		b.WriteString("\x00" + f.ID)
		writeNames(&b, f)
	}

	return b.String()
}

// writeNames writes the names of r's points to b, and the sim's fixes
// they are, which the GTN's files name them by.
func writeNames(b *strings.Builder, r *route.Route) {
	b.WriteString("\x00")

	for i := range r.Points {
		p := &r.Points[i]
		b.WriteString("\x00" + p.Ident + "\x00" + p.Name)

		if p.Fix != nil {
			b.WriteString("\x00" + p.Fix.Ident + "\x00" +
				strconv.FormatFloat(p.Fix.Lat, 'g', -1, 64) + "," +
				strconv.FormatFloat(p.Fix.Lon, 'g', -1, 64))
		}
	}
}

// newestFile is the newest route, nil without one, read again only when
// its file, its aircraft or what the local namers name by changed: of a
// file of several routes, the one the aircraft flies, see choose. A read
// that hangs leaves the route read before, see look. named is whether
// every namer answered for it, see namedLocked, as the route has the
// names, and routes those of its file: all are taken at once, so that
// names that come meanwhile aren't told before the route has them.
func (s *Server) newestFile() (*loaded, bool, []*loaded) {
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	if s.src.route == nil {
		return nil, false, nil
	}

	return s.src.route, s.namedLocked(s.src.route.ID), s.src.routes
}

// keptRoutes are Server.fileRoutes of the route served, kept so that the
// others' names aren't read at each look.
type keptRoutes struct {
	served *loaded
	routes []*route.Route
}

// get is s.fileRoutes of r and routes, anew only once r is another: as
// the file was read again, a namer answered or another of its routes is
// served.
func (f *keptRoutes) get(s *Server, r *loaded, routes []*loaded) []*route.Route {
	if r != f.served {
		f.served, f.routes = r, s.fileRoutes(r, routes)
	}

	return f.routes
}

// fileRoutes are routes, of the file of r, the route served, one of them,
// in the file's order: r, with its names, and the others, with the names
// kept for them, see peeked. Without mu held.
func (s *Server) fileRoutes(r *loaded, routes []*loaded) []*route.Route {
	file := make([]*route.Route, 0, len(routes))

	for _, l := range routes {
		if l.ID == r.ID {
			l = r
		} else {
			l = s.peeked(l)
		}

		file = append(file, &l.Route)
	}

	return file
}

// loadLocked sets the routes read of f, with mu held. An error is logged
// when f, its aircraft or what the local namers name by changed, else,
// retried, only if it is another. A changed f that fails leaves the
// plugins what they got before for heldFor, also through its retries
// meanwhile, but no route only until its first retry: see held.
func (s *Server) loadLocked(f file, changed bool, read *readRoutes) {
	src := &s.src
	before := src.err
	got, held := src.shown(), src.held

	src.held = nil

	s.readLocked(f, read)
	src.aircraft = read.aircraft
	src.reason = reasonFor(f.path, src.err)

	switch {
	case src.err == nil:
		s.logRoutes(filepath.Base(f.path), read)
		s.nameLocked()
	case changed || before == nil || before.Error() != src.err.Error():
		s.log.Printf("route: %s: %v", filepath.Base(f.path), src.err)
	}

	// A route is held through the retries; no route only until the first
	// retry, as SkyDemon may still be writing the first route saved: then
	// the plugins and the tray tell why.
	if src.err != nil && (changed || held != nil && got.route != nil) {
		src.hold(&got, held)
	}
}

// logRoutes logs what of the routes read from the file name is to know:
// their aircraft, see logAircraft, how many there are of a file of
// several, and why those skipped were left out.
func (s *Server) logRoutes(name string, read *readRoutes) {
	s.logAircraft(name, s.src.routes)

	if n := s.src.routes[0].RouteCount; n > 1 {
		s.log.Printf("route: %s: %d routes, one for each flight, each served from its "+
			"start, on the ground", name, n)
	}

	for _, err := range read.skipped {
		s.log.Printf("route: %s: %v; left out, the others are served", name, err)
	}
}

// readRoutes are the routes of a file, see load, with their local names,
// why those left out were, the error that left out all, when they were
// read, and the state of their aircraft then.
type readRoutes struct {
	routes   []*loaded
	skipped  []error
	err      error
	at       time.Time
	aircraft aircraftState
}

// sameAircraft reports whether the routes' aircraft, which they share, is
// of the same file as that of before, a route read before: also where both
// refer to one not found.
func (r *readRoutes) sameAircraft(before *loaded) bool {
	if len(r.routes) == 0 {
		return false
	}

	now, then := r.routes[0].plan, before.plan

	return now.AircraftReferred == then.AircraftReferred && now.AircraftFile == then.AircraftFile
}

// aircraftErr is what failed looking for the routes' aircraft, see
// flightplan.Route.AircraftFile.
func (r *readRoutes) aircraftErr() error {
	if len(r.routes) == 0 {
		return nil
	}

	return r.routes[0].plan.AircraftErr
}

// readRoutes reads the routes of f, with their local names, without mu
// held: the local namers lock themselves. record is the import record's
// path, see nameByEnds.
func (s *Server) readRoutes(f file, record string) readRoutes {
	got := readRoutes{at: time.Now()}

	s.looks.read(f.path + " and its aircraft in " + s.aircraftDir)
	got.err = got.load(f.path, s.aircraftDir)

	s.looks.read("the files of the local names of " + f.path)

	if simbrief.Imported(f.path) {
		s.nameByEnds(got.routes, simbrief.EndCodes(record, f.path))
		s.tellOver(got.routes, f.path)
		s.tellPlanned(got.routes, f.path)
		s.tellSeated(got.routes, f.path)
	}

	for i, r := range got.routes {
		r.SavedAt = savedAtMilli(f.saved)

		if len(s.locals) > 0 {
			r.local = s.localNames(r.Points)
			got.routes[i] = withNames(r, nil)
		}
	}

	// The routes of a file share their aircraft.
	if got.err == nil && len(got.routes) > 0 {
		got.aircraft = s.aircraftOf(got.routes[0])
	}

	return got
}

// nameByEnds names routes, those of an import's file, by the codes of
// where each starts and ends, e.g. "EDDK-EDLN": the sim's airport there,
// as far as known, as in routeLabel, else the plan's, by planned. One
// with an end of neither keeps the file's name.
func (s *Server) nameByEnds(routes []*loaded, planned func(p *route.Point) string) {
	airports := s.knownAirports()
	code := func(p *route.Point) string {
		return cmp.Or(airportAt(p, airports), planned(p))
	}

	for _, r := range routes {
		from, to := code(&r.Points[0]), code(&r.Points[len(r.Points)-1])
		if from != "" && to != "" {
			r.Name = from + "-" + to
		}
	}
}

// readLocked sets the routes read of f, and the one to serve first, see
// source.first, with mu held.
func (s *Server) readLocked(f file, read *readRoutes) {
	src := &s.src
	src.read, src.loadedAt = f, read.at
	src.routes, src.err = read.routes, read.err
	src.route = nil

	if src.err == nil {
		// Reading the same save again for names or aircraft data keeps
		// the pilot's selection, as does handing out another of its routes.
		if !src.good.same(f) {
			src.revision = rand.Text()
		}

		src.first(s.cfg.Flight)
		src.good, src.goodRoutes = f, src.routes
		src.serve()
	}
}

var errNoRoutes = errors.New("no saved SkyDemon route yet")

// unreadableReason is reasonFor a route that can't be read, also for the
// EFB app's forms, see formStatus.
const unreadableReason = "the route saved last can't be read: see the log"

// reasonFor is why there is no route, short for the MFD, by the error of
// the routes folder, or of the file at path: "" for none, or none saved
// yet. The log has the folder or the file.
func reasonFor(path string, err error) string {
	switch {
	case err == nil, errors.Is(err, errNoRoutes):
		return ""
	case path != "":
		return unreadableReason
	case errors.Is(err, fs.ErrNotExist):
		return "SkyDemon's Routes folder not found"
	default:
		return "SkyDemon's Routes folder can't be read: see the log"
	}
}

// folderReason is reasonFor the routes folder's err, for the plugins: ""
// for SkyDemon's own folder that isn't there, see Config.DefaultFolder.
func (s *Server) folderReason(err error) string {
	if s.cfg.DefaultFolder && errors.Is(err, fs.ErrNotExist) {
		return ""
	}

	return reasonFor("", err)
}

// errRoutesFolder is SkyDemon's Routes folder that isn't there or can't
// be read, as its error says, not a route.
var errRoutesFolder = errors.New("SkyDemon's Routes folder")

// newest is the .flightplan saved last in dir or the folders below it,
// by when each counts as saved at now, see ahead, which it updates. dir
// that can't be listed, also a file, is errRoutesFolder, as one that
// isn't there.
func newest(dir string, dated *ahead, now time.Time) (file, error) {
	_, err := os.Stat(dir)
	if err != nil {
		return file{}, fmt.Errorf("%w: %w", errRoutesFolder, err)
	}

	var best file

	seen := map[string]seenAhead{}

	skipped, err := flightplan.WalkRoutes(dir, func(path string, info fs.FileInfo) {
		f := file{mod: info.ModTime(), saved: info.ModTime(), path: path, size: info.Size()}

		f.saved = dated.savedAt(f, now, seen)
		if best.path == "" || newer(f, best) {
			best = f
		}
	})
	if err != nil {
		// What was seen before stays: the files may all still be there.
		return file{}, fmt.Errorf("%w: %w", errRoutesFolder, err)
	}

	dated.keep(seen, skipped)

	if best.path == "" {
		return file{}, fmt.Errorf("%w in %s", errNoRoutes, dir)
	}

	return best, nil
}

// newer reports whether f counts as saved after o, see newest: also as
// saved at the same time, e.g. now as both are a little ahead of the
// clock, see aheadTolerance, but dated after it.
func newer(f, o file) bool {
	return f.saved.After(o.saved) || f.saved.Equal(o.saved) && f.mod.After(o.mod)
}

// aircraftState is what a route's aircraft is read from: the folder's and
// the file's modification times and the file's size. A change, e.g. to
// the aircraft in SkyDemon, or one saved only after the route, reads the
// route again.
type aircraftState struct {
	folder, file time.Time
	size         int64
}

// aircraftOf is the state of the aircraft of r, a route read, now; zero
// for none, or a route that holds its aircraft.
func (s *Server) aircraftOf(r *loaded) aircraftState {
	var state aircraftState

	if r == nil || !r.plan.AircraftReferred {
		return state
	}

	info, err := os.Stat(s.aircraftDir)
	if err == nil {
		state.folder = info.ModTime()
	}

	if r.plan.AircraftFile != "" {
		info, err := os.Stat(filepath.Join(s.aircraftDir, r.plan.AircraftFile))
		if err == nil {
			state.file, state.size = info.ModTime(), info.Size()
		}
	}

	return state
}

// logAircraft logs where the aircraft of routes, read from the file
// name, that only refer to it came from, if they do, and a cruise profile
// the aircraft no longer has.
func (s *Server) logAircraft(name string, routes []*loaded) {
	for _, r := range routes {
		if p := r.plan.Performance; p != nil && p.CruiseMissing {
			s.log.Printf("route: %s: %s", inFile(name, &r.Route), cruiseMissing(&r.plan))
		}
	}

	// The routes share it.
	plan := &routes[0].plan
	registration := registrationOf(plan)

	switch {
	case !plan.AircraftReferred:
	case plan.AircraftFile != "":
		s.log.Printf("route: %s: aircraft %s from %s", name, registration,
			filepath.Join(s.aircraftDir, plan.AircraftFile))
	case plan.AircraftErr != nil:
		s.log.Printf("route: %s: aircraft %q (%s) not found in %s: %s", name, plan.Aircraft.Name,
			registration, s.aircraftDir, prose.OneLineErr(plan.AircraftErr))
	default:
		s.log.Printf("route: %s: aircraft %q (%s) not found in %s", name, plan.Aircraft.Name,
			registration, s.aircraftDir)
	}
}

// registrationOf is the registration of plan's aircraft on one line, to
// log: the route's attribute may hold a line break, e.g. as &#10;, which
// would start a line of its own in the log, e.g. a crash's.
func registrationOf(plan *flightplan.Route) string {
	r := plan.Aircraft.Registration

	return prose.OneLineAll(r)
}

// inFile is the file name for r, of the routes it holds: the name of a
// file of one, else, e.g., "route 2 of 3 of Padova - Venezia.flightplan".
func inFile(name string, r *route.Route) string {
	if r.RouteCount <= 1 {
		return name
	}

	return fmt.Sprintf("route %d of %d of %s", r.RouteNumber, r.RouteCount, name)
}

// cruiseMissing says that plan's cruise profile is none of its aircraft's,
// and what is used instead.
func cruiseMissing(plan *flightplan.Route) string {
	aircraft := "aircraft"
	if r := registrationOf(plan); r != "" {
		aircraft += " " + r
	}

	what := fmt.Sprintf("%s has no cruise profile %q", aircraft, plan.CruiseProfile)
	if plan.CruiseProfile == "" {
		what = "the route names no cruise profile of " + aircraft
	}

	if p := plan.Performance; p.Cruise != "" {
		return fmt.Sprintf("%s, using %q instead", what, p.Cruise)
	}

	return what + ", which has none"
}

// load reads the routes at path in order with their aircraft, named by
// the file.
func (r *readRoutes) load(path, aircraftDir string) error {
	b, err := fileio.ReadFileAtMost(path, maxFile)
	if errors.Is(err, fileio.ErrTooBig) {
		return errTooBig
	}

	if err != nil {
		return err
	}

	plans, skipped, err := flightplan.ParseRoutes(bytes.NewReader(b), os.DirFS(aircraftDir))
	if err != nil {
		return fmt.Errorf("parse: %w", err)
	}

	name := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	out := make([]*loaded, 0, len(plans))

	// The second of identical routes, and so on, is told apart from the
	// first by its count.
	same := map[string]int{}

	for i := range plans {
		one := loadedOf(name, &plans[i])
		first := one.ID
		same[first]++
		one.ID = routeID(&one.Route, same[first])

		out = append(out, one)
	}

	r.routes, r.skipped = out, skipped

	return nil
}

// importRecord is the state of the import record for path, empty for a
// file that isn't the import's.
func (s *Server) importRecord(path string) file {
	record := s.cfg.SimBriefRecord
	if record == "" || !simbrief.Imported(path) {
		return file{}
	}

	info, err := os.Stat(record)
	if err != nil {
		return file{path: record}
	}

	return file{path: record, size: info.Size(), mod: info.ModTime()}
}
