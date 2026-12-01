package routeserver

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

const (
	// maxFile is far more than any route: SkyDemon's are a few KiB.
	maxFile = 1 << 20
	ext     = ".flightplan"
	// retryLoad is when a route that couldn't be loaded is read again,
	// although its file's size and time didn't change: it may have been
	// read while SkyDemon was still writing it, and already had them.
	// Each read that fails again doubles it, up to maxRetryLoad, until the
	// file changes: one that stays broken isn't read every few seconds.
	retryLoad      = 3 * time.Second
	retryLoadGrows = 2
	maxRetryLoad   = time.Minute
)

var errTooBig = errors.New("larger than 1 MiB, not a SkyDemon route")

// file is what the newest route was read from, to read it only once.
type file struct {
	mod  time.Time
	path string
	size int64
}

func (f file) same(o file) bool {
	return f.path == o.path && f.size == o.size && f.mod.Equal(o.mod)
}

// Watch calls changed with the newest route whenever it changes, looking
// every interval while active says so, until ctx is done. With none left,
// what was handed on stays; with the newest deleted, the one saved before
// it is the newest, and handed on.
func (s *Server) Watch(
	ctx context.Context,
	every time.Duration,
	active func() bool,
	changed func(*route.Route),
) {
	tick := time.NewTicker(every)
	defer tick.Stop()

	last := ""

	for {
		// Inactive, e.g. with MSFS closed, the folder is left alone.
		if active() {
			if r := s.newestRoute(); r != nil && r.ID != last {
				last = r.ID
				changed(&r.Route)
			}
		}

		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// newestRoute is the newest route, nil without one, read again only when
// its file, its aircraft or what the local namers name by changed: of a
// file of several routes, the one the aircraft flies, see choose.
func (s *Server) newestRoute() *loaded {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.newestLocked()
}

// newestLocked is newestRoute, with mu held.
func (s *Server) newestLocked() *loaded {
	s.lookedAt = time.Now()

	f, err := newest(s.dir)
	if err != nil {
		if s.err == nil || s.err.Error() != err.Error() {
			s.log.Printf("route: %v", err)
		}

		s.err, s.routes, s.route, s.read, s.aircraft = err, nil, nil, file{}, aircraftState{}
		s.reason, s.held = s.folderReason(err), nil

		return nil
	}

	aircraft, local := s.aircraftNow(), s.localNow()
	changed := !f.same(s.read) || aircraft != s.aircraft || local != s.localState

	// A load that failed is retried, less often each time.
	switch {
	case changed:
		s.retryIn, s.localState = retryLoad, local
		s.loadLocked(f, true)
	case s.err != nil && time.Since(s.loadedAt) >= s.retryIn:
		s.retryIn = min(retryLoadGrows*s.retryIn, maxRetryLoad)
		s.loadLocked(f, false)
	}

	if s.route != nil {
		s.chooseLocked()
	}

	return s.route
}

// loadLocked loads the route of f, with mu held. An error is logged when
// f, its aircraft or what the local namers name by changed, else,
// retried, only if it is another. A changed f that fails leaves the
// plugins what they got before until its retry fails too: see held.
func (s *Server) loadLocked(f file, changed bool) {
	before := s.err

	got := shown{route: s.route, reason: s.reason}
	if s.held != nil {
		got = *s.held
	}

	s.held = nil
	skipped := s.readLocked(f)
	s.aircraft = s.aircraftNow()
	s.reason = reasonFor(f.path, s.err)

	switch {
	case s.err == nil:
		s.logRoutes(filepath.Base(f.path), skipped)
		s.nameLocked()
	case changed || before.Error() != s.err.Error():
		s.log.Printf("route: %s: %v", filepath.Base(f.path), s.err)
	}

	if s.err != nil && changed {
		s.held = &got
	}
}

// logRoutes logs what of the routes read from the file name is to know:
// their aircraft, see logAircraft, how many there are of a file of
// several, and why those skipped were left out.
func (s *Server) logRoutes(name string, skipped []error) {
	s.logAircraft(name, s.routes)

	if count := s.routes[0].RouteCount; count > 1 {
		s.log.Printf("route: %s: %d routes, one for each flight, each served from its "+
			"start, on the ground", name, count)
	}

	for _, err := range skipped {
		s.log.Printf("route: %s: %v; left out, the others are served", name, err)
	}
}

// readLocked reads the routes of f, with their local names, and sets the
// one to serve first, see firstLocked, with mu held; it returns why the
// routes left out were left out.
func (s *Server) readLocked(f file) []error {
	var skipped []error

	s.read, s.loadedAt = f, time.Now()
	s.routes, skipped, s.err = load(f.path, s.aircraftDir)
	s.route = nil

	for i, r := range s.routes {
		r.SavedAt = f.mod.UnixMilli()

		if len(s.locals) > 0 {
			r.local = s.localNames(r.Points)
			s.routes[i] = withNames(r, nil)
		}
	}

	if s.err == nil {
		s.firstLocked()
		s.good, s.goodRoutes = f, s.routes
		s.route = s.routes[s.chosen]
	}

	return skipped
}

var errNoRoutes = errors.New("no saved SkyDemon route yet")

// reasonFor is why there is no route, short for the MFD, by the error of
// the routes folder, or of the file at path: "" for none, or none saved
// yet. The log has the folder or the file.
func reasonFor(path string, err error) string {
	switch {
	case err == nil, errors.Is(err, errNoRoutes):
		return ""
	case path != "":
		return "the route saved last can't be read: see the log"
	case errors.Is(err, fs.ErrNotExist):
		return "SkyDemon's Routes folder not found"
	default:
		return "SkyDemon's Routes folder can't be read: see the log"
	}
}

// folderReason is reasonFor the routes folder's err, for the plugins: ""
// for SkyDemon's own folder that isn't there, see SetDefaultFolder.
func (s *Server) folderReason(err error) string {
	if s.defaultDir && errors.Is(err, fs.ErrNotExist) {
		return ""
	}

	return reasonFor("", err)
}

// maxDepth is how deep below dir routes are looked for: SkyDemon's route
// folders, and folders in them.
const maxDepth = 3

// errRoutesFolder is SkyDemon's Routes folder that isn't there or can't
// be read, as its error says, not a route.
var errRoutesFolder = errors.New("SkyDemon's Routes folder")

// newest is the .flightplan saved last in dir or the folders below it.
// dir that can't be listed, also a file, is errRoutesFolder, as one that
// isn't there.
func newest(dir string) (file, error) {
	_, err := os.Stat(dir)
	if err != nil {
		return file{}, fmt.Errorf("%w: %w", errRoutesFolder, err)
	}

	var best file

	root := walkRoot(dir)

	// Links to folders below root aren't followed: WalkDir doesn't.
	err = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return walkError(root, path, err)
		}

		if entry.IsDir() {
			return tooDeep(root, path)
		}

		f, ok := routeFile(path, entry)
		if ok && (best.path == "" || f.mod.After(best.mod)) {
			best = f
		}

		return nil
	})
	if err != nil {
		return file{}, fmt.Errorf("%w: %w", errRoutesFolder, err)
	}

	if best.path == "" {
		return file{}, fmt.Errorf("%w in %s", errNoRoutes, dir)
	}

	return best, nil
}

// walkRoot is dir as newest walks it, ending in a separator: WalkDir
// takes its root by Lstat, so that a Routes folder that is a link, or on
// Windows a junction, would be no folder, but Lstat follows a path that
// ends in one, on Windows as on POSIX. filepath.EvalSymlinks would follow
// no junction.
func walkRoot(dir string) string {
	if os.IsPathSeparator(dir[len(dir)-1]) {
		return dir
	}

	return dir + string(filepath.Separator)
}

// walkError is err of path in newest's walk of dir: dir's, which can't
// be listed, ends it; one below, e.g. of a folder gone since the listing,
// skips that part only.
func walkError(dir, path string, err error) error {
	if path == dir {
		return err
	}

	return nil
}

// tooDeep is filepath.SkipDir for a folder more than maxDepth-1 below dir.
func tooDeep(dir, path string) error {
	rel, _ := filepath.Rel(dir, path)
	if rel != "." && strings.Count(rel, string(filepath.Separator)) >= maxDepth-1 {
		return filepath.SkipDir
	}

	return nil
}

// route is the file at path, if it is a route.
func routeFile(path string, entry fs.DirEntry) (file, bool) {
	// Not IsRegular: in a Documents folder synced by OneDrive the files are
	// reparse points, which Go reports as irregular.
	if !strings.EqualFold(filepath.Ext(path), ext) {
		return file{}, false
	}

	info, err := entry.Info()
	if err != nil || info.IsDir() {
		return file{}, false // gone since the listing, or a link to a folder
	}

	return file{mod: info.ModTime(), path: path, size: info.Size()}, true
}

// AircraftFolder is SkyDemon's folder of aircraft for its routes in dir:
// Aircraft beside Routes, the nearest folder of that name dir is in, else
// beside dir.
func AircraftFolder(dir string) string { return besideRoutes(dir, "Aircraft") }

// WaypointsFolder is SkyDemon's folder of the pilot's user waypoints for
// its routes in dir, as AircraftFolder: Waypoints beside Routes, the
// nearest folder of that name dir is in, else beside dir.
func WaypointsFolder(dir string) string { return besideRoutes(dir, "Waypoints") }

// besideRoutes is SkyDemon's folder name beside its Routes folder, the
// nearest folder of that name dir is in, else beside dir.
func besideRoutes(dir, name string) string {
	for d := filepath.Clean(dir); ; {
		if strings.EqualFold(filepath.Base(d), "Routes") {
			return filepath.Join(filepath.Dir(d), name)
		}

		up := filepath.Dir(d)
		if up == d {
			return filepath.Join(filepath.Dir(filepath.Clean(dir)), name)
		}

		d = up
	}
}

// aircraftState is what a route's aircraft is read from: the folder's and
// the file's modification times and the file's size. A change, e.g. to
// the aircraft in SkyDemon, or one saved only after the route, reads the
// route again.
type aircraftState struct {
	folder, file time.Time
	size         int64
}

// aircraftNow is the state of the aircraft of the route read, with mu
// held; zero for a route that holds its aircraft.
func (s *Server) aircraftNow() aircraftState {
	var state aircraftState

	if s.route == nil || !s.route.plan.AircraftReferred {
		return state
	}

	info, err := os.Stat(s.aircraftDir)
	if err == nil {
		state.folder = info.ModTime()
	}

	if s.route.plan.AircraftFile != "" {
		info, err := os.Stat(filepath.Join(s.aircraftDir, s.route.plan.AircraftFile))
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

	switch {
	case !plan.AircraftReferred:
	case plan.AircraftFile != "":
		s.log.Printf("route: %s: aircraft %s from %s", name, plan.Aircraft.Registration,
			filepath.Join(s.aircraftDir, plan.AircraftFile))
	case plan.AircraftErr != nil:
		s.log.Printf("route: %s: aircraft %q (%s) not found in %s: %v", name, plan.Aircraft.Name,
			plan.Aircraft.Registration, s.aircraftDir, plan.AircraftErr)
	default:
		s.log.Printf("route: %s: aircraft %q (%s) not found in %s", name, plan.Aircraft.Name,
			plan.Aircraft.Registration, s.aircraftDir)
	}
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
	if plan.Aircraft.Registration != "" {
		aircraft += " " + plan.Aircraft.Registration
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

// load reads the routes of the file at path, in its order, with their
// aircraft from aircraftDir if they only refer to it, and why those left
// out were, see flightplan.ParseRoutes.
func load(path, aircraftDir string) ([]*loaded, []error, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, nil, fmt.Errorf("open: %w", err)
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, maxFile)
	if errors.Is(err, fileio.ErrTooBig) {
		return nil, nil, errTooBig
	}

	if err != nil {
		return nil, nil, err
	}

	plans, skipped, err := flightplan.ParseRoutes(bytes.NewReader(b), os.DirFS(aircraftDir))
	if err != nil {
		return nil, nil, fmt.Errorf("parse: %w", err)
	}

	name := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	out := make([]*loaded, 0, len(plans))

	// The second of identical routes, and so on, is told apart from the
	// first by its count.
	same := map[string]int{}

	for i := range plans {
		r := loadedOf(name, &plans[i])
		first := r.ID
		same[first]++
		r.ID = routeID(&r.Route, same[first])

		out = append(out, r)
	}

	return out, skipped, nil
}
