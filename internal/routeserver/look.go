package routeserver

import (
	"cmp"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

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

// waitLooks waits for the look running, if one is, for up to wait: Serve
// returns once it ended, so that it doesn't read the folder, or log, as
// the app ends or an update replaces its files, but not later than wait
// for a read that hangs. A look started meanwhile, e.g. by the tray's
// Status, isn't waited for.
func (s *Server) waitLooks(wait time.Duration) {
	s.looks.mu.Lock()
	running := s.looks.running
	s.looks.mu.Unlock()

	if running == nil {
		return
	}

	timer := time.NewTimer(wait)
	defer timer.Stop()

	select {
	case <-running:
	case <-timer.C:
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
	record   file
	local    string
	// changed: f, its aircraft, record or local changed. On retry f is read
	// again after a load that failed; then read is what was read. With
	// keep, f was read again for its aircraft, see
	// source.aircraftFailed, or its record, in vain, or only its record
	// failed, see readAgain: what was read before stays.
	changed, retry, keep bool
	read                 readRoutes
}

// goneFor is how long the route of a file that is gone is still served,
// while the newest file is one saved before it, see replaced: for one
// retry of the plugins.
const goneFor = retryLoad

// see looks for the newest route, given what was read before, was, and
// the state of what the local namers named it by then, local, and reads
// it if needed: when its file, save time, import record, aircraft or
// local names changed, or a load that failed, or failed to read its
// aircraft, is due to be retried, less often each time. Without mu held.
func (s *Server) see(was *source, local string) sight {
	s.looks.read("SkyDemon's Routes folder " + s.cfg.Dir)

	before := s.ahead
	f, err := newest(s.cfg.Dir, &s.ahead, s.now())
	s.logAhead(f, before)
	s.keepAhead(before)

	if holds(was, f, err) {
		return sight{f: f, err: err, hold: true}
	}

	if err != nil {
		return sight{f: f, err: err}
	}

	s.looks.read("the aircraft folder " + s.aircraftDir)

	got := sight{f: f, aircraft: s.aircraftOf(was.route)}

	s.looks.read("the files of the local names, e.g. " + flightplan.WaypointsFolder(s.cfg.Dir))
	got.local = s.localNow()
	got.record = s.importRecord(f.path)
	got.changed = !f.same(was.read) || !f.saved.Equal(was.read.saved) ||
		!got.record.same(was.record) || got.aircraft != was.aircraft || got.local != local
	got.retry = !got.changed && was.retryDue()

	if got.changed || got.retry {
		s.readAgain(&got, was)
	}

	return got
}

// readAgain reads got's file, changed or retried since was, into got,
// with what the import record had of its routes before, should the record
// fail now, see recordFailedOnly: also on a retry, e.g. one that reads the
// aircraft at last while the record still fails, so that the routes stay
// those the record had, and the route chosen with them.
func (s *Server) readAgain(got *sight, was *source) {
	var kept *recordInfo
	if sameRoutes(got, was) {
		kept = was.info
	}

	got.read = s.readRoutes(got.f, got.record.path, kept)

	// The aircraft's state from before the read, where it is of the same
	// file: one saved since is then read again, not missed.
	if was.route != nil && got.read.sameAircraft(was.route) {
		got.read.aircraft = got.aircraft
	}

	// Keep serving the previous result if the retry recovered nothing, or
	// if only the import record failed, see recordFailedOnly.
	got.keep = got.retry && was.err == nil && !recovered(got, was) ||
		got.changed && recordFailedOnly(got, was)
}

// recovered reports whether got, read again on retry, recovered what
// failed before, as was has it: the aircraft and the import record can
// recover independently.
func recovered(got *sight, was *source) bool {
	recordRecovered := was.recordFailed && got.read.recordErr == nil
	aircraftRecovered := was.aircraftFailed() && got.read.aircraftErr() == nil

	return got.read.err == nil && (recordRecovered || aircraftRecovered)
}

// recordFailedOnly reports whether got, read as it changed, failed only
// for its import record, while its file is the one served, as was has it,
// unchanged, and was read with the record: its first route alone, which
// the record's failing leaves, would take the place of the route chosen,
// e.g. route 2 in flight, also once the record is read again. The routes
// are read then as the record had them before, see readAgain, the route
// chosen kept, with the aircraft and the local names now.
func recordFailedOnly(got *sight, was *source) bool {
	return got.read.err == nil && got.read.recordErr != nil && was.info != nil &&
		sameRoutes(got, was)
}

// sameRoutes reports whether got's file is the one of the route served,
// as was has it, unchanged.
func sameRoutes(got *sight, was *source) bool {
	return was.err == nil && was.route != nil && was.good.same(got.f) &&
		got.f.saved.Equal(was.read.saved)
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
	case f.path == was.read.path || f.saved.After(was.read.saved):
		return false
	}

	_, statErr := os.Lstat(was.read.path)

	return errors.Is(statErr, fs.ErrNotExist)
}

// retriesOf are the waits before a file just read, with err, is read
// again, see source.retryDue.
func retriesOf(err error) throttle.Backoff {
	if err == nil {
		return throttle.Backoff{Min: retryLoad, Max: maxRetryAircraft}
	}

	return throttle.Backoff{Min: retryLoad, Max: maxRetryLoad}
}

// keepRead keeps the routes served, as got, read again, recovered
// nothing, or the route chosen, as only its import record failed, see
// recordFailedOnly: then the routes are those read, as the record had
// them, and the file is read again as after a load that failed, which
// the log says once, with what of the routes is to know, e.g. an
// aircraft picked meanwhile, see logRoutes. With mu held.
func (s *Server) keepRead(got *sight) {
	src := &s.src

	if !got.changed {
		src.loadedAt, src.retryIn = got.read.at, src.retries.Next()

		return
	}

	src.record, src.aircraft = got.record, got.read.aircraft
	src.retries, s.localState = retriesOf(got.read.recordErr), got.local
	src.retryIn = src.retries.Next()

	// The same file, of as many routes: the route chosen stays, see first.
	failed := src.recordFailed

	s.readLocked(got.f, &got.read)
	s.logRoutes(filepath.Base(got.f.path), &got.read, failed)
	s.nameLocked()
}

// saw sets what a look found, with mu held. A folder that failed is
// logged when its error is another.
func (s *Server) saw(got *sight) {
	src := &s.src

	if !got.hold {
		src.goneAt = time.Time{}
	}

	src.expireHeld()

	switch {
	case got.hold:
		src.goneAt = cmp.Or(src.goneAt, time.Now())
	case got.err != nil:
		if src.err == nil || src.err.Error() != got.err.Error() {
			s.log.Printf("route: %v", got.err)
		}

		src.clear(got.err, s.folderReason(got.err))

		return
	case got.keep:
		s.keepRead(got)
	case got.changed:
		src.record = got.record
		src.retries = retriesOf(cmp.Or(got.read.err, got.read.recordErr))
		src.retryIn, s.localState = src.retries.Next(), got.local
		s.loadLocked(got.f, true, &got.read)
	case got.retry:
		src.retryIn = src.nextRetry(cmp.Or(got.read.err, got.read.recordErr))

		s.loadLocked(got.f, false, &got.read)
	}

	if src.route != nil {
		s.chooseLocked()
	}
}
