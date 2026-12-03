package routeserver

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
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

// Watch calls changed with the newest route whenever it, or its points'
// names, change, looking every interval while active says so, until ctx
// is done, and with named whether every namer answered for it, see
// namedLocked: the names may come after the route, see NameRoutes, and
// the GTN waits a while for them. With none left, what was handed on
// stays; with the newest deleted, the one saved before it is the newest,
// and handed on.
func (s *Server) Watch(
	ctx context.Context,
	every time.Duration,
	active func() bool,
	changed func(r *route.Route, named bool),
) {
	tick := time.NewTicker(every)
	defer tick.Stop()

	last := ""

	for {
		// Inactive, e.g. with MSFS closed, the folder is left alone.
		if active() {
			if r, named := s.newestNamed(); r != nil {
				if key := watched(&r.Route, named); key != last {
					last = key

					changed(&r.Route, named)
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

// watched is what Watch hands on a route anew for: its ID, its points'
// names, and whether they are all in, named.
func watched(r *route.Route, named bool) string {
	var b strings.Builder

	b.WriteString(r.ID + "\x00" + strconv.FormatBool(named))

	for _, p := range r.Points {
		b.WriteString("\x00" + p.Ident + "\x00" + p.Name)
	}

	return b.String()
}

// newestNamed is the newest route, nil without one, read again only when
// its file, its aircraft or what the local namers name by changed: of a
// file of several routes, the one the aircraft flies, see choose. A read
// that hangs leaves the route read before, see look. named is whether
// every namer answered for it, see namedLocked, as the route has the
// names: both are taken at once, so that names that come meanwhile
// aren't told before the route has them.
func (s *Server) newestNamed() (*loaded, bool) {
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	r := s.src.route
	if r == nil {
		return nil, false
	}

	return r, s.namedLocked(r.ID)
}

// How long a look for the newest route is waited for, see look, and when
// one still running is logged.
const (
	// lookFor is how long a request, Watch or a tray action waits for a
	// look: well within the plugins' wait for an answer, FETCH_MS, 10
	// seconds.
	lookFor = 2 * time.Second
	// firstLookFor is lookFor until a look ended: before, there is no
	// route to hand out instead, and the plugins would get none, and File
	// on VATSIM would say that none was saved yet. Still within the
	// plugins' wait, with room for the answer.
	firstLookFor = 8 * time.Second
	// slowLook is when a look still running is logged, as the routes
	// served stay as they were until it ends.
	slowLook = 10 * time.Second
)

// looks runs the looks for the newest route one at a time, see look. Its
// zero value is ready.
type looks struct {
	mu sync.Mutex
	// running is closed once the look running ends, nil without one.
	running chan struct{}
	// looked: a look ended.
	looked bool
	// reading is what the look running reads, for the log, see read, and
	// slow whether it was logged as slow.
	reading string
	slow    bool
	// wait, first and slowAfter are lookFor, firstLookFor and slowLook,
	// for 0; shorter in tests.
	wait, first, slowAfter time.Duration
}

// look looks for the newest route, see lookNow, on a goroutine of its
// own, one look at a time: one running is waited for first, as it may
// have looked before the change asked about. It waits lookFor at most,
// firstLookFor until a look ended, also for the one before: a read that
// hangs, e.g. of a file OneDrive is still downloading, holds up no
// request, Watch or tray action for longer, nor anything else of the
// server, as mu isn't held while reading. Meanwhile they get what was
// read before, and once the look ends, what it read.
func (s *Server) look() {
	l := &s.looks

	l.mu.Lock()

	wait := cmp.Or(l.wait, lookFor)
	if !l.looked {
		wait = cmp.Or(l.first, firstLookFor)
	}

	slowAfter := cmp.Or(l.slowAfter, slowLook)
	l.mu.Unlock()

	deadline := time.NewTimer(wait)
	defer deadline.Stop()

	for {
		l.mu.Lock()
		running := l.running

		if running == nil {
			done := make(chan struct{})
			l.running = done
			l.mu.Unlock()

			go func() {
				defer close(done)

				s.runLook(done, slowAfter)
			}()

			select {
			case <-done:
			case <-deadline.C:
			}

			return
		}

		l.mu.Unlock()

		select {
		case <-running:
		case <-deadline.C:
			return
		}
	}
}

// runLook is the look of look's goroutine, done closed once it ended: it
// is logged once should it run longer than slowAfter, with what it reads,
// and as it ends then, so that the log tells why the routes didn't
// change meanwhile.
func (s *Server) runLook(done chan struct{}, slowAfter time.Duration) {
	l := &s.looks
	start := time.Now()

	slow := time.AfterFunc(slowAfter, func() {
		l.mu.Lock()
		defer l.mu.Unlock()

		// Ended meanwhile.
		if l.running != done {
			return
		}

		l.slow = true
		s.log.Printf("route: still reading %s after %s; the route served stays as it was "+
			"until that ends", l.reading, time.Since(start).Round(time.Second))
	})

	s.lookNow()
	slow.Stop()

	l.mu.Lock()
	l.running, l.looked = nil, true
	logged, what := l.slow, l.reading
	l.slow, l.reading = false, ""
	l.mu.Unlock()

	if logged {
		s.log.Printf("route: reading %s ended after %s", what,
			time.Since(start).Round(time.Second))
	}
}

// read notes what the look running reads, for the log.
func (l *looks) read(what string) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.reading = what
}

// lookNow looks for the newest route, holding mu only to take what was
// read before and to set what it found, see saw: the folder, the files
// and the local namers are read without it. Only look calls it, one at a
// time, so that what was read before stays meanwhile.
func (s *Server) lookNow() {
	s.mu.Lock()
	s.src.lookedAt = time.Now()
	was, local := s.src, s.localState
	s.mu.Unlock()

	got := s.see(&was, local)

	s.mu.Lock()
	defer s.mu.Unlock()

	s.saw(&got)
}

// sight is what a look found, see Server.see.
type sight struct {
	// f is the newest file, or err the folder's error.
	f   file
	err error
	// hold: the file read is gone, see replaced, for less than goneFor:
	// nothing else is read yet.
	hold bool
	// aircraft and local are the states of the route's aircraft and of
	// what the local namers name by.
	aircraft aircraftState
	local    string
	// changed: f, its aircraft or local changed, and retry: f is read
	// again after a load that failed; then read is what was read.
	changed, retry bool
	read           readRoutes
}

// goneFor is how long the route of a file that is gone is still served,
// while the newest file is one saved before it, see replaced: for one
// retry of the plugins.
const goneFor = retryLoad

// see looks for the newest route, given what was read before, was, and
// the state of what the local namers named it by then, local, and reads
// it if needed: when its file, its aircraft or what the local namers
// name by changed, or a load that failed is due to be retried, less
// often each time. Without mu held.
func (s *Server) see(was *source, local string) sight {
	s.looks.read("SkyDemon's Routes folder " + s.dir)

	f, err := newest(s.dir)
	if holds(was, f, err) {
		return sight{f: f, err: err, hold: true}
	}

	if err != nil {
		return sight{f: f, err: err}
	}

	s.looks.read("the aircraft folder " + s.aircraftDir)

	got := sight{f: f, aircraft: s.aircraftOf(was.route)}

	s.looks.read("the files of the local names, e.g. " + WaypointsFolder(s.dir))
	got.local = s.localNow()
	got.changed = !f.same(was.read) || got.aircraft != was.aircraft || got.local != local
	got.retry = !got.changed && was.err != nil && time.Since(was.loadedAt) >= was.retryIn

	if got.changed || got.retry {
		got.read = s.readRoutes(f)
	}

	return got
}

// holds reports whether the route served, as was has it, is still served
// as its file is gone, see replaced: for goneFor since that was found.
func holds(was *source, f file, err error) bool {
	return replaced(was, f, err) && (was.goneAt.IsZero() || time.Since(was.goneAt) < goneFor)
}

// replaced reports whether the file of the route served, as was has it,
// is gone, while the newest file now, f, else err, is one saved before
// it, or none: as while SkyDemonConnect's SimBrief import replaces it,
// for a moment, or after it was deleted. The route is then served for
// goneFor more, before the one saved before it, so that a replaced
// route's plugins don't get that one meanwhile.
func replaced(was *source, f file, err error) bool {
	switch {
	case was.route == nil:
		return false
	case err != nil:
		if !errors.Is(err, errNoRoutes) {
			return false
		}
	case f.path == was.read.path || f.mod.After(was.read.mod):
		return false
	}

	_, statErr := os.Lstat(was.read.path)

	return errors.Is(statErr, fs.ErrNotExist)
}

// saw sets what a look found, with mu held. A folder that failed is
// logged when its error is another.
func (s *Server) saw(got *sight) {
	src := &s.src

	if !got.hold {
		src.goneAt = time.Time{}
	}

	switch {
	case got.hold:
		if src.goneAt.IsZero() {
			src.goneAt = time.Now()
		}
	case got.err != nil:
		if src.err == nil || src.err.Error() != got.err.Error() {
			s.log.Printf("route: %v", got.err)
		}

		src.clear(got.err, s.folderReason(got.err))

		return
	case got.changed:
		src.retryIn, s.localState = retryLoad, got.local
		s.loadLocked(got.f, true, &got.read)
	case got.retry:
		src.retryIn = min(retryLoadGrows*src.retryIn, maxRetryLoad)

		s.loadLocked(got.f, false, &got.read)
	}

	if src.route != nil {
		s.chooseLocked()
	}
}

// loadLocked sets the routes read of f, with mu held. An error is logged
// when f, its aircraft or what the local namers name by changed, else,
// retried, only if it is another. A changed f that fails leaves the
// plugins what they got before until its retry fails too: see held.
func (s *Server) loadLocked(f file, changed bool, read *readRoutes) {
	src := &s.src
	before := src.err

	got := src.shown()

	src.held = nil

	s.readLocked(f, read)
	src.aircraft = read.aircraft
	src.reason = reasonFor(f.path, src.err)

	switch {
	case src.err == nil:
		s.logRoutes(filepath.Base(f.path), read.skipped)
		s.nameLocked()
	case changed || before.Error() != src.err.Error():
		s.log.Printf("route: %s: %v", filepath.Base(f.path), src.err)
	}

	if src.err != nil && changed {
		src.held = &got
	}
}

// logRoutes logs what of the routes read from the file name is to know:
// their aircraft, see logAircraft, how many there are of a file of
// several, and why those skipped were left out.
func (s *Server) logRoutes(name string, skipped []error) {
	s.logAircraft(name, s.src.routes)

	if count := s.src.routes[0].RouteCount; count > 1 {
		s.log.Printf("route: %s: %d routes, one for each flight, each served from its "+
			"start, on the ground", name, count)
	}

	for _, err := range skipped {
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

// readRoutes reads the routes of f, with their local names, without mu
// held: the local namers lock themselves.
func (s *Server) readRoutes(f file) readRoutes {
	got := readRoutes{at: time.Now()}

	s.looks.read(f.path + " and its aircraft in " + s.aircraftDir)
	got.routes, got.skipped, got.err = load(f.path, s.aircraftDir)

	s.looks.read("the files of the local names of " + f.path)

	for i, r := range got.routes {
		r.SavedAt = f.mod.UnixMilli()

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

// readLocked sets the routes read of f, and the one to serve first, see
// source.first, with mu held.
func (s *Server) readLocked(f file, read *readRoutes) {
	src := &s.src
	src.read, src.loadedAt = f, read.at
	src.routes, src.err = read.routes, read.err
	src.route = nil

	if src.err == nil {
		src.first(s.flight)
		src.good, src.goodRoutes = f, src.routes
		src.route = src.routes[src.chosen]
	}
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
		s.log.Printf("route: %s: aircraft %q (%s) not found in %s: %v", name, plan.Aircraft.Name,
			registration, s.aircraftDir, plan.AircraftErr)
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

	return ident.OneLine(r, len(r))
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
