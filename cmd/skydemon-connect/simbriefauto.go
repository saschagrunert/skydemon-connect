package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// While SkyDemonConnect runs, it looks for the SimBrief user's latest
// plan, see simbriefWatch, and imports one newer than the plan seen last,
// as Import latest SimBrief plan does: so the pilot needn't.

// How often the watch looks for a new plan: every autoEvery, with MSFS
// or without, as a plan is made in SimBrief's page while SkyDemon is open
// as often; and every autoFastEvery for plannedFastFor after SimBrief's
// dispatch page opened, as a plan is about to be made, and for
// flightFastFor after the EFB app asked first in a flight. A look that
// fails waits at least autoRetry, doubled up to autoRetryMax as it keeps
// failing. autoCheckEvery is how often the watch looks whether the sim
// connected, and whether a plan that waits for the flight may be
// imported now, which asks SimBrief nothing. simConnectWait is how long
// its first look waits for the sim to connect, as SkyDemonConnect
// starts, e.g. again in flight: SimConnect may take that long to answer,
// and a flight not known yet only counts as one once it did, see
// flightState.
const (
	autoEvery      = time.Minute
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
	// autoTitle is the notice's title, and autoSavedText its text, of
	// the plan, see simbrief.Plan.Name, and the file's name.
	autoTitle     = "SimBrief plan imported"
	autoSavedText = "Saved SimBrief's new plan %s as %s."
	// waitsTitle is the title of the notice of a new plan that waits for
	// the end of the flight, see tellWaits, which says waitsText.
	waitsTitle = "SimBrief plan waits"
	// keptTitle is the title of the notice that the pilot's changes to
	// the plan are kept, and keptNoticeText its text, of the file's name
	// and the plan, see tellKept.
	keptTitle      = "Your SimBrief route kept"
	keptNoticeText = "%s keeps your changes: SimBrief's plan %s is imported again only " +
		"when you generate a new one in SimBrief."
	// failedTitle is the title of the warning that a new plan couldn't be
	// saved, see autoSave, and refusedTitle of the one that SimBrief
	// refused the user, see tellRefused.
	failedTitle  = "SimBrief plan not imported"
	refusedTitle = "SimBrief plans not imported"
)

// simbriefKey is the key of the notices of SimBrief's plans, see
// notice.key: the latest of them is told.
const simbriefKey = "simbrief"

// Texts of Check SimBrief now, in a balloon of checkTitle, but of a plan
// imported, which autoDone tells.
const (
	checkTitle = "SimBrief checked"
	// seenText is of the latest plan, see simbrief.Plan.Name, and its
	// age, see ageText, looked at before.
	seenText = "No new SimBrief plan: your latest, %s, made %s, was looked at before."
	// notNewText is of the plan and why it isn't imported, see notNew.
	notNewText = "SimBrief's latest plan %s isn't imported: %s."
	// waitsText is of the plan and what it waits for, see flightState.
	waitsText = "SimBrief's new plan %s waits %s, then it is imported."
	// noRoutesText is of the plan and the error of the Routes folder.
	noRoutesText = "SimBrief's new plan %s isn't imported yet: SkyDemon's Routes folder " +
		"isn't there: %s Save a route in SkyDemon once, or set the folder in Settings."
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

	// Seen, e.g. imported from the tray, or not new as a route saved since
	// is newer: no plan waits to be saved, whose warning goes stale.
	s.mu.Lock()
	s.failed = seenPlan{}
	s.mu.Unlock()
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

// looked is how a look of the watch's went, and what Check SimBrief now
// tells of it, "" for nothing, e.g. of a plan imported, which autoDone
// tells, or of a look ended; warn has it told as a warning, as a look
// that failed is.
type looked struct {
	outcome autoOutcome
	text    string
	warn    bool
}

// autoImport runs look, within ctx, which looks for a new plan and
// imports it, one at a time with the imports of the tray's and the EFB
// app's: none while one runs, nor once closed, nor unless on, the
// setting, tells it under the lock that endLook takes, so that turned off
// it either looks not at all or is ended; one asked for meanwhile ends
// it, see take.
func (s *simbriefImport) autoImport(
	parent context.Context,
	on func() bool,
	look func(context.Context) looked,
) looked {
	s.mu.Lock()

	if s.closed || s.cancel != nil || !on() {
		// An import of the tray's or the EFB app's runs: Check SimBrief
		// now says so, as Import latest SimBrief plan does.
		text := ""
		if !s.closed && s.cancel != nil && s.looking == nil {
			text = importingText
		}

		s.mu.Unlock()

		return looked{outcome: autoIdle, text: text, warn: false}
	}

	ctx, cancel := context.WithTimeout(parent, importWait)
	s.cancel, s.looking = cancel, make(chan struct{})
	s.mu.Unlock()

	defer func() {
		s.release()
		cancel()
	}()

	out := looked{outcome: autoIdle, text: "", warn: false}

	s.work.runNow(func() { out = look(ctx) })

	return out
}

// lookNow asks SimBrief for the user's latest plan, quietly without one
// set up or while SimBrief has none yet, and imports it if new, see
// lookAt: also without a plan seen before, as at the first start, and
// after the SimBrief user changed, see lastSeenOf. The plan seen last
// again is logged not at all. A plan that waits, see importNew, gives way
// to another latest.
func (s *simbriefImport) lookNow(ctx context.Context) looked {
	u, _, err := simbriefUser(s.appDir)
	if err != nil {
		s.forgetOthers("")

		return looked{outcome: autoIdle, text: userErrText(err), warn: true}
	}

	s.forgetOthers(u.Key())

	plan, err := s.latest(ctx, u)

	switch {
	case err != nil && errors.Is(ctx.Err(), context.Canceled):
		// Ended for an import asked for, or as the app stops: not after
		// importWait without an answer, which failed.
		return looked{outcome: autoIdle, text: "", warn: false}
	case err != nil && !errors.Is(err, simbrief.ErrNoPlan):
		s.log.Printf("simbrief: looking for a new plan: %v", err)
		s.tellRefused(ctx, u, err)

		return looked{outcome: autoFailed, text: fetchFailedText(err), warn: false}
	}

	// Got through, also without a plan yet: no refusal stands.
	s.mu.Lock()
	s.refusedTold = ""
	s.mu.Unlock()

	if err != nil {
		s.dropWaiting(seenPlan{})

		return looked{outcome: autoLooked, text: fetchFailedText(err), warn: false}
	}

	seen := seenOf(plan, u)
	s.dropWaiting(seen)

	last := s.lastSeenOf(u)
	if seen == last {
		if kept := s.tellKept(ctx, plan, u); kept != "" {
			return looked{outcome: autoLooked, text: kept, warn: false}
		}

		return looked{outcome: autoLooked, text: fmt.Sprintf(seenText, plan.Name(),
			ageText(s.clock().Sub(plan.Generated))), warn: false}
	}

	text, failed := s.lookAt(ctx, plan, u, last)
	if failed {
		// Backs off as a look that failed does: the folder may stay
		// blocked a while.
		return looked{outcome: autoFailed, text: text, warn: true}
	}

	return looked{outcome: autoLooked, text: text, warn: false}
}

// tellRefused tells, in a warning, once for each user and error, that
// SimBrief doesn't know u or refused it, err, so that no plan is
// imported by itself: the watch keeps backing off, unsaid otherwise. A
// look Check SimBrief now asked for, see askedFor, tells it by its reply.
func (s *simbriefImport) tellRefused(ctx context.Context, u simbrief.User, err error) {
	if !errors.Is(err, simbrief.ErrUnknownUser) && !errors.Is(err, simbrief.ErrRefused) {
		return
	}

	text := fetchFailedText(err)
	key := u.Key() + "\n" + text

	// A look that was under way as the user changed or was removed,
	// see forgetOthers, doesn't bring back its user's warning: checked
	// under mu, as in saveFailed.
	s.mu.Lock()

	now, _, userErr := simbriefUser(s.appDir)
	if userErr != nil || now.Key() != u.Key() {
		s.mu.Unlock()

		return
	}

	told := s.refusedTold == key
	s.refusedTold = key
	s.mu.Unlock()

	if told || askedFor(ctx) {
		return
	}

	// Stale once a look got through, or SimBrief refused another way.
	s.notices.add(&notice{
		key: simbriefKey, title: refusedTitle, text: text, warning: true,
		stale: func() bool { return !s.refusing(key) },
	})
}

// forgetOthers forgets SimBrief's refusal, see tellRefused, and the plan
// that couldn't be saved, see saveFailed, of another user than the one
// keyed user, "" for none set up: their warnings go stale, as the user
// changed or was removed.
func (s *simbriefImport) forgetOthers(user string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if refused, _, _ := strings.Cut(s.refusedTold, "\n"); refused != user {
		s.refusedTold = ""
	}

	if s.failed.User != user {
		s.failed = seenPlan{}
	}
}

// refusing reports whether key, see tellRefused, is still SimBrief's
// refusal at the last look.
func (s *simbriefImport) refusing(key string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.refusedTold == key
}

// retryWaiting imports the plan that waits, see importNew, as lookAt
// does, once the flight allows it, without asking SimBrief: the plan
// stays the latest until the next look says otherwise. It gives way, as
// the SimBrief user changed, or the plan was seen meanwhile, e.g. as an
// import of the tray's or the EFB app's saved it.
func (s *simbriefImport) retryWaiting(ctx context.Context) looked {
	s.mu.Lock()
	w := s.waiting
	s.mu.Unlock()

	none := looked{outcome: autoIdle, text: "", warn: false}

	if w == nil || s.flightState() == w.why {
		return none
	}

	u, _, err := simbriefUser(s.appDir)
	if err != nil || u.Key() != w.seen.User {
		s.dropWaiting(seenPlan{})

		return none
	}

	last := s.lastSeenOf(u)
	if w.seen == last {
		s.dropWaiting(seenPlan{})

		return none
	}

	_, _ = s.lookAt(ctx, w.plan, u, last)

	return none
}

// waits reports whether a plan waits, see importNew.
func (s *simbriefImport) waits() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.waiting != nil
}

// dropWaiting forgets the plan that waits, see importNew, unless it is
// keep.
func (s *simbriefImport) dropWaiting(keep seenPlan) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.waiting != nil && s.waiting.seen != keep {
		s.waiting = nil
	}
}

// lastSeenOf is the plan of u, the user, seen last, see lastSeen: none,
// the zero seenPlan, without one, as at the first start, or for one of
// another user, as after the SimBrief user changed, also while
// SkyDemonConnect didn't run. One noted without its user counts as u's.
// It is without seenPlan.Kept.
func (s *simbriefImport) lastSeenOf(u simbrief.User) seenPlan {
	last, known := s.lastSeen()
	if !known || last.User != "" && last.User != u.Key() {
		return seenPlan{}
	}

	return last.plan()
}

// tellKept tells, once for each plan, also across restarts, see
// seenPlan.Kept, that simbrief.FileName keeps the pilot's changes to
// plan, of u, the plan seen last, as the record says, see
// simbrief.Edited: so that the pilot knows why it isn't imported again.
// The watch asks at each look, which reads the record and the file, but
// asks SimBrief nothing more. Not of a plan made more than staleAfter
// ago, e.g. edited long before an update to a version that tells this,
// nor of one SimBrief doesn't say when it made, which, as notNew has it,
// isn't imported by itself, and which the record can't tell, see
// simbrief.Edited.
// A look Check SimBrief now asked for, see askedFor, gets the text to
// tell instead, "" for nothing, so that the click gets one answer.
func (s *simbriefImport) tellKept(
	ctx context.Context,
	plan *simbrief.Plan,
	u simbrief.User,
) string {
	seen := seenOf(plan, u)
	if last, known := s.lastSeen(); known && last.Kept && last.plan() == seen ||
		plan.Generated.IsZero() || s.clock().Sub(plan.Generated) > staleAfter+clockSkew {
		return ""
	}

	dir, err := s.routes()
	if err == nil {
		err = isFolder(dir)
	}

	if err != nil || !simbrief.Edited(dir, recordFile(s.appDir), plan) {
		return ""
	}

	return s.keptNow(ctx, plan, u)
}

// keptNow notes, and tells, that simbrief.FileName keeps the pilot's
// changes to plan, of u, see tellKept: to a look Check SimBrief now asked
// for, by the text it returns, else in a notice, returning "".
func (s *simbriefImport) keptNow(
	ctx context.Context,
	plan *simbrief.Plan,
	u simbrief.User,
) string {
	s.noteKept(plan, u)
	s.log.Printf("simbrief: %s keeps the changes to plan %s %s; the pilot is told so",
		simbrief.FileName, orDash(plan.ID), plan.Name())

	text := fmt.Sprintf(keptNoticeText, simbrief.FileName, plan.Name())
	if askedFor(ctx) {
		return text
	}

	s.notices.add(&notice{key: simbriefKey, title: keptTitle, text: text})

	return ""
}

// askedKey is the key of a context's value that tells a look Check
// SimBrief now asked for, see askedFor.
type askedKey struct{}

// asking is ctx of a look Check SimBrief now asked for.
func asking(ctx context.Context) context.Context {
	return context.WithValue(ctx, askedKey{}, true)
}

// askedFor reports whether ctx is of a look Check SimBrief now asked for,
// see asking: what it finds is a reply to the click, see tell.
func askedFor(ctx context.Context) bool {
	asked, _ := ctx.Value(askedKey{}).(bool)

	return asked
}

// noteKept notes plan, of u, as the plan seen last, whose changes in
// simbrief.FileName the pilot was told are kept, see seenPlan.Kept.
func (s *simbriefImport) noteKept(plan *simbrief.Plan, u simbrief.User) {
	seen := seenOf(plan, u)
	seen.Kept = true

	s.seen.note(seen, s.appDir, s.log)
}

// lookAt imports plan, the latest, not last, the plan seen last, none
// for the zero seenPlan, if new, see notNew, and returns what Check
// SimBrief now tells of it. A plan not imported for good is noted as seen
// at once, one imported once saved: one not saved, e.g. without the
// Routes folder, is tried again at the next look. In flight, see
// flightState, a new plan waits for the end of the flight unseen, see
// importNew. Ended, ctx, before it saves, e.g. for an import asked for or
// the import turned off, it saves nothing. It also reports whether the
// plan couldn't be saved, see autoSave.
func (s *simbriefImport) lookAt(
	ctx context.Context,
	plan *simbrief.Plan,
	u simbrief.User,
	last seenPlan,
) (string, bool) {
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
		case made.Before(newest) && err == nil:
			why = "a route saved since is newer"
		case err == nil:
			return s.importNew(ctx, dir, plan, u, seen)
		}

		if why == "" {
			return fmt.Sprintf(noRoutesText, plan.Name(), prose.FullStop(err)), false
		}
	}

	s.dropWaiting(seenPlan{})
	s.noteSeen(plan, u)
	s.log.Printf("simbrief: plan %s %s not imported: %s", orDash(plan.ID), plan.Name(), why)

	return fmt.Sprintf(notNewText, plan.Name(), why), false
}

// waitingPlan is a new plan that waits, see importNew: of seen, its
// user's, and why it waits, see flightState.
type waitingPlan struct {
	plan *simbrief.Plan
	seen seenPlan
	why  string
}

// importNew imports plan, of u, new, seen as seen, into dir, unless the
// flight holds it up, see flightState, and returns what Check SimBrief
// now tells of it. Held up, it waits unseen, logged once for each reason,
// and the watch tries it again every autoCheckEvery, see retryWaiting,
// without asking SimBrief, and at each look while it is the latest. It
// also reports whether the plan couldn't be saved, see autoSave.
func (s *simbriefImport) importNew(
	ctx context.Context,
	dir string,
	plan *simbrief.Plan,
	u simbrief.User,
	seen seenPlan,
) (string, bool) {
	why := s.flightState()
	if why == "" && ctx.Err() != nil {
		// Ended, e.g. for an import asked for: not seen, so a look after
		// it sees it again.
		return "", false
	}

	s.mu.Lock()
	told := s.waiting != nil && s.waiting.seen == seen && s.waiting.why == why
	s.waiting = nil

	if why != "" {
		s.waiting = &waitingPlan{plan: plan, seen: seen, why: why}
	}
	s.mu.Unlock()

	switch {
	case why == "":
		return s.autoSave(ctx, dir, plan, u)
	case !told:
		s.log.Printf("simbrief: plan %s %s waits %s", orDash(plan.ID), plan.Name(), why)
	}

	if why == waitsFlight {
		s.tellWaits(ctx, plan, seen)
	}

	return fmt.Sprintf(waitsText, plan.Name(), why), false
}

// tellWaits tells, once for each plan, that plan, seen as seen, waits
// for the end of the flight: not that it waits until the aircraft is
// placed, which lasts seconds while a flight loads. The notice goes
// stale once it no longer waits, e.g. imported, which is told instead,
// or as another plan came. A look Check SimBrief now asked for, see
// askedFor, tells it by its reply, counted as told.
func (s *simbriefImport) tellWaits(ctx context.Context, plan *simbrief.Plan, seen seenPlan) {
	s.mu.Lock()
	told := s.waitTold == seen
	s.waitTold = seen
	s.mu.Unlock()

	if told || askedFor(ctx) {
		return
	}

	s.notices.add(&notice{
		key: simbriefKey, title: waitsTitle, text: fmt.Sprintf(waitsText, plan.Name(), waitsFlight),
		stale: func() bool { return !s.waitsAs(seen) },
	})
}

// waitsAs reports whether the plan seen as seen waits, see importNew.
func (s *simbriefImport) waitsAs(seen seenPlan) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.waiting != nil && s.waiting.seen == seen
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
// which is logged, once for each plan: its time can't be compared with
// the PC's.
func (s *simbriefImport) madeAt(plan *simbrief.Plan) time.Time {
	now := s.clock()

	ahead := plan.Generated.Sub(now)
	if ahead <= clockSkew {
		return plan.Generated
	}

	key := plan.ID + "@" + plan.Generated.UTC().Format(time.RFC3339)

	s.mu.Lock()
	logged := s.aheadLogged == key
	s.aheadLogged = key
	s.mu.Unlock()

	if !logged {
		s.log.Printf("simbrief: plan %s %s made %s ahead of the PC's clock, so taken as made now",
			orDash(plan.ID), plan.Name(), ahead.Round(time.Second))
	}

	return now
}

// flightSettle is how long after the sim connected a flight not known
// yet counts as one, of which no position came yet, e.g. after a restart
// of SkyDemonConnect in flight, rather than none, as in the sim's menu.
const flightSettle = 2 * time.Minute

// What a new plan waits for, see flightState.
const (
	waitsFlight = "for the end of the flight"
	waitsPlaced = "until the aircraft is placed"
)

// flightState is why no new plan is imported now, as the sim has it, ""
// for none: the aircraft flies, or moves on the ground at TaxiKnots or
// faster, e.g. landing, waitsFlight; or the flight isn't known yet,
// waitsPlaced: without a position, as the flight starts, or within
// flightSettle of the sim connecting, or in the air before the sim placed
// the aircraft, see position.Flight.Placed, as MSFS loads the flight. Not
// without a flight otherwise, e.g. in the sim's menu, nor without MSFS,
// nor on the ground below TaxiKnots, e.g. as the flight starts at an
// airport.
func (s *simbriefImport) flightState() string {
	if s.flight == nil {
		return ""
	}

	f, ok := s.flight()

	switch {
	case ok:
		return flightWaits(f)
	case s.settling():
		return waitsPlaced
	}

	return ""
}

// settling reports whether the sim connected within flightSettle.
func (s *simbriefImport) settling() bool {
	s.mu.Lock()
	connected := s.connectedAt
	s.mu.Unlock()

	return !connected.IsZero() && s.clock().Sub(connected) < flightSettle
}

// flightWaits is what a new plan waits for in f, the sim's flight, see
// flightState, "" for nothing.
func flightWaits(f position.Flight) string {
	sample := f.Sample

	switch {
	case !position.ValidLatLon(sample.Lat, sample.Lon) || sample.IsNullIsland():
		return waitsPlaced
	case sample.OnGround && sample.GSKnots < position.TaxiKnots:
		return ""
	case !f.Placed:
		return waitsPlaced
	}

	return waitsFlight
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
// autoDone; it returns why it saved nothing, "" for saved, for Check
// SimBrief now. Cancelled, ctx, before it writes, e.g. for an import
// asked for while it looks for the cruise profile, it saves nothing and
// leaves the plan unseen, as lookAt does; past importWait it saves, the
// cruise profile the closest, as the tray's import does. A plan that
// couldn't be saved, e.g. as Windows Security's Controlled folder access
// blocked the write, stays unseen, tried again at the next look, which
// backs off as one that failed: that is logged and told in a warning
// once for each plan, and reported.
func (s *simbriefImport) autoSave(
	ctx context.Context,
	dir string,
	plan *simbrief.Plan,
	u simbrief.User,
) (string, bool) {
	if text, kept := s.keep(dir, plan); kept {
		// Check SimBrief now tells the text, which says it too.
		s.keptNow(ctx, plan, u)

		return text, false
	}

	seen := seenOf(plan, u)

	if !s.failing(seen) {
		s.log.Printf("simbrief: a new plan %s %s, made %s: importing it by itself",
			orDash(plan.ID), plan.Name(), ageText(s.clock().Sub(plan.Generated)))
		s.log.Printf("simbrief: plan %s as read: %s", orDash(plan.ID), orDash(plan.Read))
	}

	p := s.prepare(ctx, dir, plan)
	if errors.Is(ctx.Err(), context.Canceled) {
		s.log.Printf("simbrief: plan %s %s not imported by itself: the look was ended",
			orDash(plan.ID), plan.Name())

		return "", false
	}

	done, isErr := s.write(dir, plan, p)
	if isErr {
		s.saveFailed(ctx, plan, seen, done)

		return done.text, true
	}

	s.noteSeen(plan, u)
	s.log.Printf("simbrief: imported plan %s %s by itself as %s", orDash(plan.ID), plan.Name(),
		done.name)
	s.autoDone(dir, plan, done, askedFor(ctx))

	return "", false
}

// saveFailed logs, and tells in a warning, that plan, seen as seen,
// couldn't be saved, as done says: once for each plan, as the watch tries
// it again at each look, whose errors differ only in the name of the
// temporary file. A look Check SimBrief now asked for, see askedFor,
// tells it by its reply, counted as told.
func (s *simbriefImport) saveFailed(
	ctx context.Context,
	plan *simbrief.Plan,
	seen seenPlan,
	done saved,
) {
	// A look that was under way as the user changed or was removed,
	// see forgetOthers, doesn't bring back its user's warning: checked
	// under mu, so that forgetOthers, after the user file changed, comes
	// before or after it all. A user file that can't be read now, e.g. as
	// it is being saved, leaves it the plan's.
	s.mu.Lock()

	now, _, err := simbriefUser(s.appDir)
	if errors.Is(err, errNoUserFile) || (err == nil && now.Key() != seen.User) {
		s.mu.Unlock()
		s.log.Printf("simbrief: plan %s of a user no longer set up not imported: %v",
			orDash(plan.ID), done.err)

		return
	}

	told := s.failed == seen
	s.failed = seen
	s.mu.Unlock()

	if told {
		return
	}

	s.log.Printf("simbrief: plan %s not imported yet, tried again at the next looks: %v",
		orDash(plan.ID), done.err)

	if askedFor(ctx) {
		return
	}

	s.notices.add(&notice{
		key: simbriefKey, title: failedTitle, text: done.text, warning: true,
		stale: func() bool { return !s.failing(seen) },
	})
}

// failing reports whether the plan seen as seen still couldn't be saved
// at the last try, see autoSave.
func (s *simbriefImport) failing(seen seenPlan) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.failed == seen
}

// autoDone tells of plan imported by itself into dir, as done: the EFB
// app, whose card shows it as its own import's for autoShownFor, without
// what goes stale, e.g. the plan's age, see imported, and the notices,
// whose balloon's click shows the file in Explorer: a reply, with asked,
// to Check SimBrief now, see askedFor. A warning that the plan may not be
// the one flown, see check, goes first, as for the tray's import.
func (s *simbriefImport) autoDone(dir string, plan *simbrief.Plan, done saved, asked bool) {
	warning := s.check(plan)

	prefix := ""
	if warning != "" {
		prefix = warning + " "
	}

	text := autoText + s.efbText(prefix+fmt.Sprintf(savedText, plan.Name(), done.name)+
		done.notes)

	s.mu.Lock()
	s.autoCount++
	// Counted from the start's time, so that an EFB app that saw those
	// of the copy before, e.g. before an update, sees this one as new.
	s.auto = &route.Imported{ID: s.since.UnixMilli() + s.autoCount, Text: text}
	s.autoAt = s.clock()
	s.mu.Unlock()

	s.notices.add(&notice{
		key: simbriefKey, title: autoTitle,
		text: prefix + fmt.Sprintf(autoSavedText, plan.Name(), done.name), warning: warning != "",
		show: s.showing(filepath.Join(dir, done.name)), file: filepath.Join(dir, done.name),
		reply: asked,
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
	s.dropWaiting(seenPlan{})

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
	// reset whether a back-off ends, see update; check whether Check
	// SimBrief now asked for a look, see checkNow.
	fastUntil time.Time
	reset     bool
	check     bool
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
// sim connected, or simConnectWait after the start without it, unless
// Check SimBrief now asks first. Between looks, a plan that waits for the
// flight is tried again each time it wakes, see retryWaiting.
func (w *simbriefWatch) run(ctx context.Context) {
	start := w.clock()
	p := pace{failures: throttle.Backoff{Min: autoRetry, Max: autoRetryMax}, due: start}

	for {
		if w.sleepUntil(ctx, p.wakeAt(w.clock())) {
			return
		}

		now := w.clock()
		check := w.update(&p, now)

		if wait := start.Add(simConnectWait); p.last.IsZero() && !p.connected && !check &&
			now.Before(wait) {
			// Its connecting looks at once, see update.
			p.due = wait
		}

		if now.Before(p.due) {
			if w.imports.waits() {
				w.imports.autoImport(ctx, w.on.Load, w.imports.retryWaiting)
			}

			continue
		}

		out := w.imports.autoImport(ctx, w.on.Load, w.lookFor(check))

		now = w.clock()
		p.looked(now, w.every(now), out.outcome)

		if check {
			w.tell(out)
		}
	}
}

// lookFor is the look for a new plan, see simbriefImport.lookNow: one
// Check SimBrief now asked for with check, see asking.
func (w *simbriefWatch) lookFor(check bool) func(context.Context) looked {
	if !check {
		return w.imports.lookNow
	}

	return func(ctx context.Context) looked { return w.imports.lookNow(asking(ctx)) }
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
// unless failing, while looking fast or after a reset; and Check SimBrief
// now, which ends a back-off and looks at once, which it reports.
func (w *simbriefWatch) update(p *pace, now time.Time) bool {
	w.mu.Lock()
	reset, fast, check := w.reset || w.check, now.Before(w.fastUntil), w.check
	w.reset, w.check = false, false
	w.mu.Unlock()

	if check {
		p.soon(now)
	}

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

	return check
}

// pace is when the watch looks next: due, last its last look, failing
// whether that failed, failures how long it waits after one that did,
// and connected whether the sim was connected when it last woke.
type pace struct {
	failures           throttle.Backoff
	failing, connected bool
	last, due          time.Time
}

// soon has a look due at t at the latest.
func (p *pace) soon(t time.Time) {
	if t.Before(p.due) {
		p.due = t
	}
}

// wakeAt is when the watch wakes after now: as a look is due, but within
// autoCheckEvery, to see whether the sim connected, and to try a plan
// that waits again.
func (p *pace) wakeAt(now time.Time) time.Time {
	check := now.Add(autoCheckEvery)
	if p.due.Before(check) {
		return p.due
	}

	return check
}

// looked notes a look at now, of outcome, the next due after every, or
// longer after one that failed, see autoRetry.
func (p *pace) looked(now time.Time, every time.Duration, outcome autoOutcome) {
	switch outcome {
	case autoFailed:
		p.failing = true
		every = max(every, p.failures.Next())
	case autoLooked:
		p.failing = false

		p.failures.Reset()
	case autoIdle:
	}

	p.last, p.due = now, now.Add(every)
}

// every is how long the watch waits at now after a look: autoFastEvery
// while looking fast, see fast, else autoEvery.
func (w *simbriefWatch) every(now time.Time) time.Duration {
	w.mu.Lock()
	defer w.mu.Unlock()

	if now.Before(w.fastUntil) {
		return autoFastEvery
	}

	return autoEvery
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
// user's latest plan, as at the first start, see lastSeenOf. The
// warnings of the user before go stale at once, see forgetOthers.
func (w *simbriefWatch) userChanged() {
	key := ""

	u, _, err := simbriefUser(w.imports.appDir)
	if err == nil {
		key = u.Key()
	}

	w.imports.forgetOthers(key)
	w.fast(0, true)
}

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

// checkNow is Check SimBrief now of the tray: while the setting is on, a
// look at once, also while failing, the back-off ended, which tells what
// it found in a balloon, see tell; while off, an import of the latest
// plan, as Import latest SimBrief plan, told in a balloon too. It doesn't
// block.
func (w *simbriefWatch) checkNow() {
	if !w.on.Load() {
		w.imports.start(func(text string, isErr bool) { w.tellText(text, isErr) })

		return
	}

	w.mu.Lock()
	w.check = true
	w.mu.Unlock()

	w.wakeUp()
}

// tell tells what a look for Check SimBrief now found, out, in a balloon,
// as tellText.
func (w *simbriefWatch) tell(out looked) {
	w.tellText(out.text, out.warn || out.outcome == autoFailed)
}

// tellText tells text, unless "", in a balloon of checkTitle, a warning
// with isErr: a reply to the pilot's click, see noticeHub.reply.
func (w *simbriefWatch) tellText(text string, isErr bool) {
	if text == "" {
		return
	}

	w.imports.notices.reply(&tray.Balloon{
		Title: checkTitle, Warning: isErr, Show: nil,
		Text: prose.CutEllipsis(text, tray.MaxBalloon-1),
	})
}

// wakeUp cuts the watch's wait short, see run.
func (w *simbriefWatch) wakeUp() {
	select {
	case w.wake <- struct{}{}:
	default:
	}
}
