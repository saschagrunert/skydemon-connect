package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"path/filepath"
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

// simbriefSeenFile, in appDir, notes the SimBrief plan seen last, by the
// import or the watch: the watch imports only a plan newer.
const simbriefSeenFile = "simbrief-seen.json"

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

// seenPlan is the plan seen last, as simbriefSeenFile holds it: SimBrief's
// ID of it and when SimBrief made it, in Unix time, 0 for not known, and
// the user's whose it is, see simbrief.User.Key, "" for not known, so
// that a user changed while SkyDemonConnect didn't run counts as changed.
type seenPlan struct {
	ID        string `json:"id"`
	Generated int64  `json:"generated"`
	User      string `json:"user,omitempty"`
}

// seenOf is plan of u, the user, as simbriefSeenFile notes it.
func seenOf(plan *simbrief.Plan, u simbrief.User) seenPlan {
	out := seenPlan{ID: plan.ID, Generated: 0, User: u.Key()}
	if !plan.Generated.IsZero() {
		out.Generated = plan.Generated.Unix()
	}

	return out
}

// seenFile is simbriefSeenFile in appDir, "" without.
func (s *simbriefImport) seenFile() string {
	if s.appDir == "" {
		return ""
	}

	return filepath.Join(s.appDir, simbriefSeenFile)
}

// lastSeen is the plan seen last, and whether there is one: noted since
// the app started, else of simbriefSeenFile, read once; none without the
// file, as at the first start, or for one that can't be read.
func (s *simbriefImport) lastSeen() (seenPlan, bool) {
	s.mu.Lock()
	seen, read := s.seen, s.seenRead
	s.mu.Unlock()

	path := s.seenFile()

	switch {
	case read:
		return derefSeen(seen)
	case path == "":
		return seenPlan{}, false
	}

	text, err := readAppFile(path)

	var plan seenPlan

	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		s.log.Printf("simbrief: %v", err)
	case json.Unmarshal([]byte(text), &plan) != nil:
		s.log.Printf("simbrief: %s can't be read, so the plan seen last is noted anew", path)
	default:
		seen = &plan
	}

	s.mu.Lock()
	if !s.seenRead {
		s.seen, s.seenRead = seen, true
	}
	s.mu.Unlock()

	return derefSeen(seen)
}

// derefSeen is *seen, and whether seen isn't nil.
func derefSeen(seen *seenPlan) (seenPlan, bool) {
	if seen == nil {
		return seenPlan{}, false
	}

	return *seen, true
}

// noteSeen notes plan, of u, as the plan seen last, of which the watch
// imports only one newer, also in simbriefSeenFile, for the next start,
// and logs why it can't.
func (s *simbriefImport) noteSeen(plan *simbrief.Plan, u simbrief.User) {
	s.noteSeenAs(seenOf(plan, u))
}

// noteSeenAs notes seen as the plan seen last, see noteSeen.
func (s *simbriefImport) noteSeenAs(seen seenPlan) {
	s.mu.Lock()
	s.seen, s.seenRead = &seen, true
	s.mu.Unlock()

	if s.seenFile() == "" {
		return
	}

	b, err := json.Marshal(seen)
	if err == nil {
		err = writeAppFile(s.appDir, simbriefSeenFile, string(b)+"\r\n")
	}

	if err != nil {
		s.log.Printf("simbrief: couldn't note the plan seen last: %v", err)
	}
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
// set up, and imports it if new, see lookAt. Without a plan seen before,
// as at the first start, after the SimBrief user changed, or once the
// import is turned on, see rebase, the latest is noted as seen, not
// imported.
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
		s.noPlan(u)

		return autoLooked
	case err != nil:
		s.log.Printf("simbrief: looking for a new plan: %v", err)

		return autoFailed
	}

	last, known := s.lastSeen()
	anew := s.lookedFor(u, last, known)

	switch {
	case anew != "":
		s.noteSeen(plan, u)
		s.log.Printf("simbrief: plan %s %s not imported: %s, so it is taken as seen",
			orDash(plan.ID), plan.Name(), anew)
	case seenOf(plan, u) != last:
		s.lookAt(ctx, plan, u, last)
	}

	return autoLooked
}

// noPlan notes that SimBrief has no plan of u, the user, yet, as a plan
// seen last of no ID and no time, so that its first is imported, also
// after the user changed, or the import was turned on.
func (s *simbriefImport) noPlan(u simbrief.User) {
	last, known := s.lastSeen()
	s.lookedFor(u, last, known)

	if none := (seenPlan{ID: "", Generated: 0, User: u.Key()}); !known || last != none {
		s.noteSeenAs(none)
	}
}

// lookedFor notes u as the user the watch looks for, and returns why the
// plan it got is taken as seen without being imported, "" for none: no
// plan seen before, known, as at the first start, u not the user of the
// look before, nor, before one, of last, the plan seen last, or what
// rebase gave. A plan waiting for the end of the flight is forgotten
// then.
func (s *simbriefImport) lookedFor(u simbrief.User, last seenPlan, known bool) string {
	s.mu.Lock()
	defer s.mu.Unlock()

	anew := s.anew

	switch {
	case s.user != nil && *s.user != u,
		s.user == nil && known && last.User != "" && last.User != u.Key():
		anew = "the SimBrief user changed"
	case anew == "" && !known:
		anew = "no plan seen before"
	}

	s.user, s.anew = &u, ""
	if anew != "" {
		s.waiting = nil
	}

	return anew
}

// lookAt imports plan, the latest, not last, the plan seen last, if new,
// see notNew. A plan not imported for good is noted as seen at once, one
// imported once saved: one not saved, e.g. without the Routes folder, is
// tried again at the next look. In flight, see flightState, a new plan
// waits for the end of the flight unseen, to be imported at a look after
// it if it is still the latest and new. Ended, ctx, before it saves,
// e.g. for an import asked for or the import turned off, it saves nothing.
func (s *simbriefImport) lookAt(
	ctx context.Context,
	plan *simbrief.Plan,
	u simbrief.User,
	last seenPlan,
) {
	dir, newest, err := s.newestRoute()
	if err != nil {
		s.log.Printf("simbrief: plan %s %s not imported yet: SkyDemon's Routes folder: %v",
			orDash(plan.ID), plan.Name(), err)

		return
	}

	if why := s.notNew(plan, last, newest); why != "" {
		s.noteSeen(plan, u)
		s.log.Printf("simbrief: plan %s %s not imported: %s", orDash(plan.ID), plan.Name(), why)

		return
	}

	seen := seenOf(plan, u)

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
		s.autoSave(dir, plan, u)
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

// rebase has the watch's next look take the latest plan as seen, without
// importing it, as at the first start, for why, e.g. the import turned
// on: no plan made meanwhile comes as a surprise.
func (s *simbriefImport) rebase(why string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.anew = why
}

// notNew is why plan, not last, the plan seen last, isn't imported by
// itself, "" for none: it doesn't say when SimBrief made it, it isn't
// newer than last, by SimBrief's times, it was made more than staleAfter
// ago, or before newest, when the pilot last saved a route in SkyDemon,
// see simbrief.NewestRoute, by the PC's clock: that route stays the
// newest, which the avionics get.
func (s *simbriefImport) notNew(plan *simbrief.Plan, last seenPlan, newest time.Time) string {
	if plan.Generated.IsZero() {
		return "SimBrief doesn't say when it made it"
	}

	made := s.madeAt(plan)

	switch {
	case last.Generated != 0 && plan.Generated.Unix() <= last.Generated:
		return "it isn't newer than the plan seen last"
	case s.clock().Sub(made) > staleAfter+clockSkew:
		return "it is more than 12 hours old"
	case made.Before(newest):
		return "a route saved since is newer"
	}

	return ""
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
// the tray's does, notes it as seen, and tells of it, see autoDone.
func (s *simbriefImport) autoSave(dir string, plan *simbrief.Plan, u simbrief.User) {
	s.log.Printf("simbrief: a new plan %s %s, made %s: importing it by itself",
		orDash(plan.ID), plan.Name(), ageText(s.clock().Sub(plan.Generated)))
	s.log.Printf("simbrief: plan %s as read: %s", orDash(plan.ID), orDash(plan.Read))

	done, isErr := s.save(dir, plan)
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
// within autoFastEvery of the last look, also while failing, and takes
// the new user's latest plan as seen, see lookedFor.
func (w *simbriefWatch) userChanged() { w.fast(0, true) }

// setOn turns the watch on or off, the setting Import new SimBrief plans:
// on, it looks within autoFastEvery of the last look, also while failing,
// taking the latest plan as seen, see rebase; off, a look running ends,
// see endLook.
func (w *simbriefWatch) setOn(enable bool) {
	was := w.on.Swap(enable)

	switch {
	case enable && !was:
		w.imports.rebase("importing new plans was turned on")
	case !enable:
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
