package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// While SkyDemonConnect runs, it looks for the SimBrief user's latest
// plan, see simbriefWatch, and imports one newer than the plan seen last,
// as Import latest SimBrief plan does: so the pilot needn't.

// How often the watch looks for a new plan: every autoEvery while the
// sim is connected, else only at the start and as it connects; and
// every autoFastEvery for plannedFastFor after SimBrief's dispatch page
// opened, as a plan is about to be made, and for flightFastFor after
// the EFB app asked first in a flight. A look that fails waits at least
// autoRetry, doubled up to autoRetryMax as it keeps failing.
// autoCheckEvery is how often the watch looks whether the sim connected,
// which asks SimBrief nothing. simConnectWait is how long its first look
// waits for the sim to connect, as SkyDemonConnect starts, e.g. again in
// flight: SimConnect may take that long to answer, and a flight not known
// yet only counts as one once it did, see flightState.
const (
	autoEvery      = 5 * time.Minute
	autoFastEvery  = 30 * time.Second
	plannedFastFor = 30 * time.Minute
	flightFastFor  = 2 * time.Minute
	autoRetry      = time.Minute
	autoRetryMax   = time.Hour
	autoCheckEvery = 30 * time.Second
	simConnectWait = 30 * time.Second
)

// Texts of a plan imported by itself.
const (
	// autoText starts what the EFB app is told, before what was saved.
	autoText = "New in SimBrief: "
	// autoTitle is the balloon's title, and autoSavedText its text, of
	// the plan, see simbrief.Plan.Name, and the file's name.
	autoTitle     = "SimBrief plan imported"
	autoSavedText = "Saved SimBrief's new plan %s as %s."
)

// autoShownFor is how long the EFB app is told of a plan imported by
// itself, see imported: its card says it in a flight starting soon
// after, not in one hours later.
const autoShownFor = 30 * time.Minute

// clockSkew is how far SimBrief's clock may be off the PC's: a plan made
// further ahead of the PC's clock is taken as made now, see madeAt, and
// one is stale only after staleAfter and that.
const clockSkew = 5 * time.Minute

// lastSeen is the plan seen last, and whether there is one, see
// seenPlans.last.
func (s *simbriefImport) lastSeen() (seenPlan, bool) { return s.seen.last(s.appDir, s.log) }

// noteSeen notes plan, of u, as the plan seen last, of which the watch
// imports only one newer, see seenPlans.note.
func (s *simbriefImport) noteSeen(plan *simbrief.Plan, u simbrief.User) {
	s.seen.note(seenOf(plan, u), s.appDir, s.log)
}

// autoOutcome is how the watch's look for a new plan went.
type autoOutcome int

const (
	// autoIdle: SimBrief wasn't asked, e.g. without a user set up, while
	// an import runs, or as the app stops, or the look was ended for an
	// import of the tray's or the EFB app's.
	autoIdle autoOutcome = iota
	// autoLooked: SimBrief answered with the latest plan, or that there
	// is none yet.
	autoLooked
	// autoFailed: SimBrief didn't, e.g. offline, or refused.
	autoFailed
)

// autoImport looks for a new plan, within ctx, and imports it, one at a
// time with the imports of the tray's and the EFB app's: none while one
// runs, nor once closed, nor unless on, the setting, tells it under the
// lock that endLook takes, so that turned off it either looks not at all
// or is ended; one asked for meanwhile ends it, see take.
func (s *simbriefImport) autoImport(parent context.Context, on func() bool) autoOutcome {
	s.mu.Lock()

	if s.closed || s.cancel != nil || !on() {
		s.mu.Unlock()

		return autoIdle
	}

	ctx, cancel := context.WithTimeout(parent, importWait)
	s.cancel, s.looking = cancel, make(chan struct{})
	s.mu.Unlock()

	defer func() {
		s.release()
		cancel()
	}()

	out := autoIdle

	s.work.runNow(func() { out = s.lookNow(ctx) })

	return out
}

// lookNow asks SimBrief for the user's latest plan, quietly without one
// set up or while SimBrief has none yet, and imports it if new, see
// lookAt: also without a plan seen before, as at the first start, and
// after the SimBrief user changed, see lastSeenOf.
func (s *simbriefImport) lookNow(ctx context.Context) autoOutcome {
	u, _, err := simbriefUser(s.appDir)
	if err != nil {
		return autoIdle
	}

	plan, err := s.latest(ctx, u)

	switch {
	case err != nil && errors.Is(ctx.Err(), context.Canceled):
		// Ended for an import asked for, or as the app stops: not after
		// importWait without an answer, which failed.
		return autoIdle
	case errors.Is(err, simbrief.ErrNoPlan):
		return autoLooked
	case err != nil:
		s.log.Printf("simbrief: looking for a new plan: %v", err)

		return autoFailed
	}

	if last := s.lastSeenOf(u); seenOf(plan, u) != last {
		s.lookAt(ctx, plan, u, last)
	}

	return autoLooked
}

// lastSeenOf is the plan of u, the user, seen last, see lastSeen: none,
// the zero seenPlan, without one, as at the first start, or for one of
// another user, as after the SimBrief user changed, also while
// SkyDemonConnect didn't run. One noted without its user counts as u's.
func (s *simbriefImport) lastSeenOf(u simbrief.User) seenPlan {
	last, known := s.lastSeen()
	if !known || last.User != "" && last.User != u.Key() {
		return seenPlan{}
	}

	return last
}

// lookAt imports plan, the latest, not last, the plan seen last, none
// for the zero seenPlan, if new, see notNew. A plan not imported for good
// is noted as seen at once, one imported once saved: one not saved, e.g.
// without the Routes folder, is tried again at the next look. In flight,
// see flightState, a new plan waits for the end of the flight unseen, to
// be imported at a look after it if it is still the latest and new.
// Ended, ctx, before it saves, e.g. for an import asked for or the import
// turned off, it saves nothing.
func (s *simbriefImport) lookAt(
	ctx context.Context,
	plan *simbrief.Plan,
	u simbrief.User,
	last seenPlan,
) {
	seen := seenOf(plan, u)

	// Its own times first, so that an old plan is noted as seen also
	// without the Routes folder, not looked at again at each look.
	why, made := s.notNew(plan, last)
	if why == "" {
		dir, newest, err := s.newestRoute()

		s.mu.Lock()
		logged := s.noRoutes != nil && *s.noRoutes == seen
		s.noRoutes = nil

		if err != nil {
			s.noRoutes = &seen
		}
		s.mu.Unlock()

		switch {
		case err != nil && !logged:
			s.log.Printf("simbrief: plan %s %s not imported yet: SkyDemon's Routes folder: %v",
				orDash(plan.ID), plan.Name(), err)
		case err != nil:
		case made.Before(newest):
			why = "a route saved since is newer"
		default:
			s.importNew(ctx, dir, plan, u, seen)
		}

		if why == "" {
			return
		}
	}

	s.noteSeen(plan, u)
	s.log.Printf("simbrief: plan %s %s not imported: %s", orDash(plan.ID), plan.Name(), why)
}

// importNew imports plan, of u, new, seen as seen, into dir, unless in
// flight, see lookAt.
func (s *simbriefImport) importNew(
	ctx context.Context,
	dir string,
	plan *simbrief.Plan,
	u simbrief.User,
	seen seenPlan,
) {
	why := s.flightState()
	if why == "" && ctx.Err() != nil {
		// Ended, e.g. for an import asked for: not seen, so a look after
		// it sees it again.
		return
	}

	s.mu.Lock()
	waited := s.waiting != nil && *s.waiting == seen
	s.waiting = nil

	if why != "" {
		s.waiting = &seen
	}
	s.mu.Unlock()

	switch {
	case why == "":
		s.autoSave(ctx, dir, plan, u)
	case !waited:
		s.log.Printf("simbrief: plan %s %s waits %s", orDash(plan.ID), plan.Name(), why)
	}
}

// endLook ends a look of the watch's running, if any, before it saves:
// see lookAt.
func (s *simbriefImport) endLook() {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.looking != nil && s.cancel != nil {
		s.cancel()
	}
}

// newestRoute is SkyDemon's Routes folder, and when the pilot last saved
// a route there, see simbrief.NewestRoute: a route dated ahead of the
// PC's clock by more than SimBrief's may be is left out.
func (s *simbriefImport) newestRoute() (string, time.Time, error) {
	dir, err := s.routes()
	if err == nil {
		err = isFolder(dir)
	}

	if err != nil {
		return "", time.Time{}, err
	}

	newest, err := simbrief.NewestRoute(dir, recordFile(s.appDir), s.clock().Add(clockSkew))

	return dir, newest, err
}

// notNew is why plan, not last, the plan seen last, isn't imported by
// itself by its own times, "" for none, and when it was made, see
// madeAt: it doesn't say when SimBrief made it, it isn't newer than last,
// if any, by SimBrief's times, or it was made more than staleAfter ago.
// Nor is one made before the pilot last saved a route in SkyDemon, see
// simbrief.NewestRoute, by the PC's clock, which lookAt tells: that
// route stays the newest, which the avionics get. simbrief.FileName
// counts as the pilot's route once saved over, e.g. in SkyDemon.
func (s *simbriefImport) notNew(plan *simbrief.Plan, last seenPlan) (string, time.Time) {
	if plan.Generated.IsZero() {
		return "SimBrief doesn't say when it made it", time.Time{}
	}

	made := s.madeAt(plan)

	switch {
	case last.Generated != 0 && plan.Generated.Unix() <= last.Generated:
		return "it isn't newer than the plan seen last", made
	case s.clock().Sub(made) > staleAfter+clockSkew:
		return "it is more than 12 hours old", made
	}

	return "", made
}

// madeAt is when plan was made, for the watch's rules: SimBrief's time,
// but now for one made more than clockSkew ahead of the PC's clock,
// which is logged: its time can't be compared with the PC's.
func (s *simbriefImport) madeAt(plan *simbrief.Plan) time.Time {
	now := s.clock()
	if ahead := plan.Generated.Sub(now); ahead > clockSkew {
		s.log.Printf("simbrief: plan %s %s made %s ahead of the PC's clock, so taken as made now",
			orDash(plan.ID), plan.Name(), ahead.Round(time.Second))

		return now
	}

	return plan.Generated
}

// flightSettle is how long after the sim connected a flight not known
// yet counts as one, of which no position came yet, e.g. after a restart
// of SkyDemonConnect in flight, rather than none, as in the sim's menu.
const flightSettle = 2 * time.Minute

// flightState is why no new plan is imported now, as the sim has it, ""
// for none: the aircraft flies, or moves on the ground at TaxiKnots or
// faster, e.g. landing, "for the end of the flight"; or the flight isn't
// known yet, without a position, as the flight starts, or within
// flightSettle of the sim connecting, "until the sim tells of the
// flight". Not without a flight otherwise, e.g. in the sim's menu, nor
// without MSFS.
func (s *simbriefImport) flightState() string {
	const unknown = "until the sim tells of the flight"

	if s.flight == nil {
		return ""
	}

	f, ok := s.flight()

	s.mu.Lock()
	connected := s.connectedAt
	s.mu.Unlock()

	sample := f.Sample

	switch {
	case !ok && !connected.IsZero() && s.clock().Sub(connected) < flightSettle:
		return unknown
	case !ok:
		return ""
	case !position.ValidLatLon(sample.Lat, sample.Lon) || sample.IsNullIsland():
		return unknown
	case !sample.OnGround || sample.GSKnots >= position.TaxiKnots:
		return "for the end of the flight"
	}

	return ""
}

// simConnected notes whether the sim is connected, at now: since when,
// see flightState.
func (s *simbriefImport) simConnected(connected bool, now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.connectedAt = time.Time{}
	if connected {
		s.connectedAt = now
	}
}

// autoSave saves plan into SkyDemon's routes folder dir, as an import of
// the tray's does, within ctx, notes it as seen, and tells of it, see
// autoDone. Cancelled, ctx, before it writes, e.g. for an import asked
// for while it looks for the cruise profile, it saves nothing and leaves
// the plan unseen, as lookAt does; past importWait it saves, the cruise
// profile the closest, as the tray's import does.
func (s *simbriefImport) autoSave(
	ctx context.Context,
	dir string,
	plan *simbrief.Plan,
	u simbrief.User,
) {
	s.log.Printf("simbrief: a new plan %s %s, made %s: importing it by itself",
		orDash(plan.ID), plan.Name(), ageText(s.clock().Sub(plan.Generated)))
	s.log.Printf("simbrief: plan %s as read: %s", orDash(plan.ID), orDash(plan.Read))

	p := s.prepare(ctx, dir, plan)
	if errors.Is(ctx.Err(), context.Canceled) {
		s.log.Printf("simbrief: plan %s %s not imported by itself: the look was ended",
			orDash(plan.ID), plan.Name())

		return
	}

	done, isErr := s.write(dir, plan, p)
	if isErr {
		s.log.Printf("simbrief: plan %s not imported yet: %s", orDash(plan.ID), done.text)

		return
	}

	s.noteSeen(plan, u)
	s.log.Printf("simbrief: imported plan %s %s by itself as %s", orDash(plan.ID), plan.Name(),
		done.name)
	s.autoDone(plan, done)
}

// autoDone tells of plan imported by itself, as done: the EFB app, which
// shows it as its own import's for autoShownFor, without what goes stale,
// e.g. the plan's age, see imported, and the tray, in a balloon.
func (s *simbriefImport) autoDone(plan *simbrief.Plan, done saved) {
	text := autoText + s.efbText(fmt.Sprintf(savedText, plan.Name(), done.name)+done.notes)

	s.mu.Lock()
	s.autoCount++
	// Counted from the start's time, so that an EFB app that saw those
	// of the copy before, e.g. before an update, sees this one as new.
	s.auto = &route.Imported{ID: s.since.UnixMilli() + s.autoCount, Text: text}
	s.autoAt = s.clock()
	s.mu.Unlock()

	s.notices.add(&tray.Balloon{
		Title: autoTitle, Warning: false, Show: nil,
		Text: balloonCut(fmt.Sprintf(autoSavedText, plan.Name(), done.name), tray.MaxBalloon-1),
	})
}

// imported is the plan last imported by itself, for the route server's
// answers to the EFB app, nil for none, after autoShownFor, or since an
// import of the tray's or the EFB app's.
func (s *simbriefImport) imported() *route.Imported {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.auto != nil && s.clock().Sub(s.autoAt) > autoShownFor {
		s.auto = nil
	}

	return s.auto
}

// seenNow notes plan, of u, which an import of the tray's or the EFB app's
// saved, as seen, so that the watch doesn't import it again, and forgets
// the plan imported by itself, which the EFB app no longer shows.
func (s *simbriefImport) seenNow(plan *simbrief.Plan, u simbrief.User) {
	s.noteSeen(plan, u)

	s.mu.Lock()
	s.auto = nil
	s.mu.Unlock()
}

// simbriefWatch looks for the SimBrief user's new plans while the app
// runs, see run.
type simbriefWatch struct {
	imports *simbriefImport
	log     *log.Logger
	// on is the setting, Import new SimBrief plans.
	on atomic.Bool
	// wake cuts a wait short, as the setting or fastUntil changed.
	wake chan struct{}
	// clock is the time: time.Now, or a test's; connected whether the
	// sim is connected.
	clock     func() time.Time
	connected func() bool

	mu sync.Mutex
	// fastUntil is until when the watch looks every autoFastEvery, and
	// reset whether a back-off ends, see update.
	fastUntil time.Time
	reset     bool
}

// newSimBriefWatch is the watch of imports, on or off, while the sim is
// connected as connected says, or not.
func newSimBriefWatch(
	imports *simbriefImport,
	enable bool,
	connected func() bool,
	l *log.Logger,
) *simbriefWatch {
	w := &simbriefWatch{
		imports: imports, log: l, wake: make(chan struct{}, 1), clock: imports.clock,
		connected: connected,
	}
	w.on.Store(enable)

	return w
}

// run looks for a new plan until ctx is done, while on and a SimBrief
// user is set up: at once, then as pace tells; the first look once the
// sim connected, or simConnectWait after the start without it.
func (w *simbriefWatch) run(ctx context.Context) {
	start := w.clock()
	p := pace{failures: throttle.Backoff{Min: autoRetry, Max: autoRetryMax}, due: start}

	for {
		if w.sleepUntil(ctx, p.wakeAt(w.clock())) {
			return
		}

		now := w.clock()
		w.update(&p, now)

		if wait := start.Add(simConnectWait); p.last.IsZero() && !p.connected &&
			now.Before(wait) {
			// Its connecting looks at once, see update.
			p.due = wait
		}

		if p.due.IsZero() || now.Before(p.due) {
			continue
		}

		outcome := w.imports.autoImport(ctx, w.on.Load)

		now = w.clock()
		p.looked(now, w.every(now, p.connected), outcome)
	}
}

// sleepUntil waits until next, or until wakeUp, and reports whether ctx
// ended it.
func (w *simbriefWatch) sleepUntil(ctx context.Context, next time.Time) bool {
	timer := time.NewTimer(next.Sub(w.clock()))
	defer timer.Stop()

	select {
	case <-ctx.Done():
		return true
	case <-w.wake:
	case <-timer.C:
	}

	return false
}

// update takes in, at now, what changed since the watch last woke: the
// sim connected, which ends a back-off and looks at once; a reset, see
// fast, which ends one too; a look due within autoFastEvery of the last,
// unless failing, while looking fast or after a reset.
func (w *simbriefWatch) update(p *pace, now time.Time) {
	w.mu.Lock()
	reset, fast := w.reset, now.Before(w.fastUntil)
	w.reset = false
	w.mu.Unlock()

	if connected := w.connected(); connected != p.connected {
		p.connected = connected
		w.imports.simConnected(connected, now)

		if connected {
			reset = true

			p.soon(now)
		}
	}

	if reset {
		p.failing = false

		p.failures.Reset()
	}

	if !p.failing && (fast || reset) {
		p.soon(p.last.Add(autoFastEvery))
	}
}

// pace is when the watch looks next: due, zero for no look due, last
// its last look, failing whether that failed, failures how long it waits
// after one that did, and connected whether the sim was connected when
// it last woke.
type pace struct {
	failures           throttle.Backoff
	failing, connected bool
	last, due          time.Time
}

// soon has a look due at t at the latest.
func (p *pace) soon(t time.Time) {
	if p.due.IsZero() || t.Before(p.due) {
		p.due = t
	}
}

// wakeAt is when the watch wakes after now: as a look is due, but within
// autoCheckEvery, to see whether the sim connected.
func (p *pace) wakeAt(now time.Time) time.Time {
	check := now.Add(autoCheckEvery)
	if !p.due.IsZero() && p.due.Before(check) {
		return p.due
	}

	return check
}

// looked notes a look at now, of outcome, the next due after every, none
// for 0, or longer after one that failed, see autoRetry.
func (p *pace) looked(now time.Time, every time.Duration, outcome autoOutcome) {
	switch outcome {
	case autoFailed:
		p.failing = true

		if every > 0 {
			every = max(every, p.failures.Next())
		}
	case autoLooked:
		p.failing = false

		p.failures.Reset()
	case autoIdle:
	}

	p.last, p.due = now, time.Time{}
	if every > 0 {
		p.due = now.Add(every)
	}
}

// every is how long the watch waits at now after a look, the sim
// connected or not: autoFastEvery while looking fast, see fast,
// autoEvery while connected, else 0, for no look until the next change,
// e.g. as the sim connects.
func (w *simbriefWatch) every(now time.Time, connected bool) time.Duration {
	w.mu.Lock()
	defer w.mu.Unlock()

	switch {
	case now.Before(w.fastUntil):
		return autoFastEvery
	case connected:
		return autoEvery
	}

	return 0
}

// fast has the watch look every autoFastEvery for d from now, the next
// time within autoFastEvery of the last; with reset also while failing,
// the back-off ended.
func (w *simbriefWatch) fast(d time.Duration, reset bool) {
	until := w.clock().Add(d)

	w.mu.Lock()
	if until.After(w.fastUntil) {
		w.fastUntil = until
	}

	w.reset = w.reset || reset
	w.mu.Unlock()

	w.wakeUp()
}

// planned is the route server's SimBriefOpened: a plan is about to be
// made in SimBrief, which ends a back-off.
func (w *simbriefWatch) planned() { w.fast(plannedFastFor, true) }

// flightStarted is the route server's EFBFlight.
func (w *simbriefWatch) flightStarted() { w.fast(flightFastFor, false) }

// userChanged is the settings' SimBrief user changed: the watch looks
// within autoFastEvery of the last look, also while failing, for the new
// user's latest plan, as at the first start, see lastSeenOf.
func (w *simbriefWatch) userChanged() { w.fast(0, true) }

// setOn turns the watch on or off, the setting Import new SimBrief plans:
// on, it looks within autoFastEvery of the last look, also while failing,
// and imports a plan made while off by the usual rules, see notNew; off,
// a look running ends, see endLook.
func (w *simbriefWatch) setOn(enable bool) {
	w.on.Store(enable)

	if !enable {
		w.imports.endLook()
	}

	w.log.Printf("settings: importing new SimBrief plans %s", onOff(enable))
	w.fast(0, enable)
}

// wakeUp cuts the watch's wait short, see run.
func (w *simbriefWatch) wakeUp() {
	select {
	case w.wake <- struct{}{}:
	default:
	}
}
