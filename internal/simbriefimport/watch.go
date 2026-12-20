package simbriefimport

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// While SkyDemonConnect runs, it looks for the SimBrief user's latest
// plan, see Watch, and imports one newer than the plan seen last,
// as Import latest SimBrief plan does: so the pilot needn't.

// How often the watch looks for a new plan: every autoEvery while the sim
// is connected; every autoIdleEvery without it, as a plan is made in
// SimBrief's page while SkyDemon is open as often, but each look fetches
// the whole OFP, some 300 KB, from SimBrief's fetcher without a key, all
// day long if the app runs so; and every autoFastEvery for plannedFastFor
// after SimBrief's dispatch page opened, as a plan is about to be made,
// and for flightFastFor after the EFB app asked first in a flight. A
// look that fails waits at least autoRetry, doubled up to autoRetryMax
// as it keeps failing. autoCheckEvery is how often the watch looks
// whether the sim connected, and whether a plan that waits for the
// flight may be imported now, which asks SimBrief nothing.
// simConnectWait is how long a new plan its first looks find waits for
// the sim to connect, as SkyDemonConnect starts, e.g. again in flight:
// SimConnect may take that long to answer, and a flight not known yet
// only counts as one once it did, see flightState. The first look asks
// SimBrief at once all the same.
const (
	autoEvery      = time.Minute
	autoIdleEvery  = 5 * time.Minute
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
	// keptCopyText follows what is told of a plan imported that replaced
	// the pilot's changes, of the file that keeps them, see keepChanges;
	// keptFailedText starts why it couldn't, which saves nothing, see
	// Import.keptFailedText, and notSavedText follows it but before
	// Controlled folder access's hint.
	keptCopyText   = " Your changed route is kept as %s."
	keptFailedText = "Couldn't keep your changes"
	notSavedText   = ", so SimBrief's plan isn't saved: "
	// keptNoticeText says that the pilot's changes to the plan are kept,
	// of the file's name and the plan: Check SimBrief now's, see
	// tellKept, and the answer keep to an import's question, see answer.
	keptNoticeText = "%s keeps your changes: SimBrief's plan %s is imported again only " +
		"when you generate a new one in SimBrief."
	// failedTitle is the title of the warning that a new plan couldn't be
	// saved, see autoSave, and refusedTitle of the one that SimBrief
	// refused the user, see tellRefused.
	failedTitle  = "SimBrief plan not imported"
	refusedTitle = "SimBrief plans not imported"
	// ownTitle is the title of the notice of a plan made from the route
	// sent to SimBrief's page, left there, and ownText its text, of the
	// plan, see leaveOwn: also what the EFB app's card says of it.
	ownTitle = "SimBrief plan left in SimBrief"
	ownText  = "SimBrief's plan %s, made from your SkyDemon route, wasn't imported: your " +
		"route stays. Import latest SimBrief plan brings it in."
)

// sentFor is how long after Plan in SimBrief opened SimBrief's page, or
// after the window was renewed by a plan left of the route, see
// leftFrom, a plan SimBrief makes of the route sent counts as made from
// it, see madeFrom: so that one made from the page, e.g. generated again
// with more fuel, or the next morning for fresh weather, isn't imported
// by itself, but one made of the same airports long after, e.g. days
// later, is the pilot's own plan. It counts by when SimBrief made the
// plan, see madeAt, not by when it is looked at, so a plan made from the
// page the evening before, and looked at the morning after, planned
// ahead, see plannedAhead, stays in SimBrief too.
const sentFor = staleAfter

// simbriefKey is the key of the notices of SimBrief's plans, see
// Notice.Key: the latest of them is told.
const simbriefKey = "simbrief"

// Texts of Check SimBrief now, in a balloon of CheckTitle, but of a plan
// imported, which autoDone tells.
const (
	CheckTitle = "SimBrief checked"
	// unreadText is of the plan seen last and the routes sent that can't
	// be read now, see lookNow: also a warning's, see tellUnread.
	unreadText = "SimBrief's new plans aren't imported by themselves now: " + simbriefSeenFile +
		", which notes those seen, can't be read. SkyDemonConnect tries again; its log says why."
	// seenText is of the latest plan, see simbrief.Plan.Name, and its
	// age, see ageText, looked at before.
	seenText = "No new SimBrief plan: your latest, %s, made %s, was looked at before."
	// notNewText is of the plan and why it isn't imported, see notNew.
	notNewText = "SimBrief's latest plan %s isn't imported: %s."
	// waitsText is of the plan and what it waits for, see flightState.
	waitsText = "SimBrief's new plan %s waits %s, then it is imported."
	// noRoutesText is of the plan, without the error of the Routes
	// folder, which the log has: its path may be long, and the balloon
	// would cut what to do.
	noRoutesText = "SimBrief's new plan %s isn't imported yet: SkyDemon's Routes folder " +
		"isn't there. Save a route in SkyDemon once, or set the Routes folder in Settings… " +
		"in the tray menu and restart SkyDemonConnect."
	// cantReadRoutesText is noRoutesText of a Routes folder that is
	// there, but can't be read, e.g. denied: saving a route wouldn't help.
	cantReadRoutesText = "SimBrief's new plan %s isn't imported yet: SkyDemon's Routes " +
		"folder can't be read: see the log."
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
func (s *Import) lastSeen() (seenPlan, bool) { return s.seen.last(s.appDir, s.log) }

// noteSeen notes plan, of u, as the plan seen last, of which the watch
// imports only one newer, see seenPlans.note.
func (s *Import) noteSeen(plan *simbrief.Plan, u simbrief.User) { s.markSeen(plan, u, false) }

// markSeen is noteSeen, of a plan left in SimBrief with own, see
// leaveOwn.
func (s *Import) markSeen(plan *simbrief.Plan, u simbrief.User, own bool) {
	s.seen.note(seenOf(plan, u), own, s.appDir, s.log)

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
func (s *Import) autoImport(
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

	s.work.RunNow(func() { out = look(ctx) })

	return out
}

// lookNow asks SimBrief for the user's latest plan, quietly without one
// set up or while SimBrief has none yet, and imports it if new, see
// lookAt: also without a plan seen before, as at the first start, and
// after the SimBrief user changed, see lastSeenOf. The plan seen last
// again is logged not at all. A plan that waits, see importNew, gives way
// to another latest. While the plan seen last and the routes sent can't
// be read, see seenPlans.load, it looks for none, as it can't tell a plan
// made of the pilot's route from a new one, see fromRoute: tried again as
// a look that failed.
func (s *Import) lookNow(ctx context.Context) looked {
	u, _, err := User(s.appDir)
	if err != nil {
		s.forgetOthers("")

		return looked{outcome: autoIdle, text: userErrText(err), warn: true}
	}

	s.forgetOthers(u.Key())

	if !s.seen.load(s.appDir, s.log) {
		s.tellUnread(ctx)

		return looked{outcome: autoFailed, text: unreadText, warn: true}
	}

	plan, err := s.latest(ctx, u)

	switch {
	case err != nil && errors.Is(ctx.Err(), context.Canceled):
		// Ended for an import asked for, or as the app stops: not after
		// importWait without an answer, which failed.
		return looked{outcome: autoIdle, text: "", warn: false}
	case err != nil && !errors.Is(err, simbrief.ErrNoPlan):
		s.log.Printf("simbrief: looking for a new plan: %v", err)
		s.tellRefused(ctx, u, err)

		return looked{outcome: autoFailed, text: FetchFailedText(err), warn: false}
	}

	// Got through, also without a plan yet: no refusal stands.
	s.mu.Lock()
	s.refusedTold = ""
	s.mu.Unlock()

	if err != nil {
		s.dropWaiting(seenPlan{})

		return looked{outcome: autoLooked, text: FetchFailedText(err), warn: false}
	}

	seen := seenOf(plan, u)
	s.dropWaiting(seen)

	last := s.lastSeenOf(u)
	if seen == last {
		return looked{outcome: autoLooked, text: s.seenText(ctx, plan, u), warn: false}
	}

	text, failed := s.lookAt(ctx, plan, u, last)
	if failed {
		// Backs off as a look that failed does: the folder may stay
		// blocked a while.
		return looked{outcome: autoFailed, text: text, warn: true}
	}

	return looked{outcome: autoLooked, text: text, warn: false}
}

// seenText is what Check SimBrief now tells of plan, of u, the plan seen
// last: that it was left in SimBrief, see leaveOwn, told once by itself,
// while recent, as tellKept tells, that simbrief.FileName keeps the
// pilot's changes to it, see tellKept, else that it was looked at
// before. A look of the watch's own tells nothing, see tellKept.
func (s *Import) seenText(ctx context.Context, plan *simbrief.Plan, u simbrief.User) string {
	if askedFor(ctx) && s.recent(plan) && s.seen.leftLast(seenOf(plan, u), s.appDir, s.log) {
		return fmt.Sprintf(ownText, plan.Name())
	}

	if kept := s.tellKept(ctx, plan, u); kept != "" {
		return kept
	}

	return fmt.Sprintf(seenText, plan.Name(), ageText(s.clock().Sub(plan.Generated)))
}

// tellRefused tells, in a warning, once for each user and error, that
// SimBrief doesn't know u or refused it, err, so that no plan is
// imported by itself: the watch keeps backing off, unsaid otherwise. A
// look Check SimBrief now asked for, see askedFor, tells it by its reply.
func (s *Import) tellRefused(ctx context.Context, u simbrief.User, err error) {
	if !errors.Is(err, simbrief.ErrUnknownUser) && !errors.Is(err, simbrief.ErrRefused) {
		return
	}

	text := FetchFailedText(err)
	key := u.Key() + "\n" + text

	// A look that was under way as the user changed or was removed,
	// see forgetOthers, doesn't bring back its user's warning: checked
	// under mu, as in saveFailed.
	s.mu.Lock()

	now, _, userErr := userNow(s.appDir)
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
	s.tell(&Notice{
		Key: simbriefKey, Title: refusedTitle, Text: text, Warning: true,
		Stale: func() bool { return !s.refusing(key) },
	})
}

// tellUnread tells, in a warning, once until they can be, that the plan
// seen last and the routes sent can't be read, so that no plan is
// imported by itself, see lookNow. A look Check SimBrief now asked for,
// see askedFor, tells it by its reply.
func (s *Import) tellUnread(ctx context.Context) {
	if askedFor(ctx) || !s.seen.tell() {
		return
	}

	s.tell(&Notice{
		Key: simbriefKey, Title: refusedTitle, Text: unreadText, Warning: true,
		Stale: func() bool { return s.seen.isRead() },
	})
}

// forgetOthers forgets SimBrief's refusal, see tellRefused, and the plan
// that couldn't be saved, see saveFailed, of another user than the one
// keyed user, "" for none set up: their warnings go stale, as the user
// changed or was removed.
func (s *Import) forgetOthers(user string) {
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
func (s *Import) refusing(key string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.refusedTold == key
}

// retryWaiting imports the plan that waits, see importNew, as lookAt
// does, once the flight allows it, without asking SimBrief: the plan
// stays the latest until the next look says otherwise. It gives way, as
// the SimBrief user changed, or the plan was seen meanwhile, e.g. as an
// import of the tray's or the EFB app's saved it.
func (s *Import) retryWaiting(ctx context.Context) looked {
	s.mu.Lock()
	w := s.waiting
	s.mu.Unlock()

	none := looked{outcome: autoIdle, text: "", warn: false}

	if w == nil || s.flightState() == w.why {
		return none
	}

	u, _, err := User(s.appDir)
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
func (s *Import) waits() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.waiting != nil
}

// dropWaiting forgets the plan that waits, see importNew, unless it is
// keep.
func (s *Import) dropWaiting(keep seenPlan) {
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
func (s *Import) lastSeenOf(u simbrief.User) seenPlan {
	last, known := s.lastSeen()
	if !known || last.User != "" && last.User != u.Key() {
		return seenPlan{}
	}

	return last
}

// tellKept is what Check SimBrief now tells, as a look it asked for, see
// askedFor, of plan, of u, the plan seen last, which simbrief.FileName
// keeps the pilot's changes to, as the record says, see simbrief.Edited:
// so that the pilot knows why it isn't imported again; "" for nothing. A
// look of the watch's own tells no one: the log says it, once for each
// plan while the app runs, after which such a look reads neither the
// record nor the file again, and asks SimBrief nothing more. Not of a
// plan made more than staleAfter ago, e.g. edited long before, nor of one
// SimBrief doesn't say when it made, which, as notNew has it, isn't
// imported by itself, and which the record can't tell, see
// simbrief.Edited.
func (s *Import) tellKept(
	ctx context.Context,
	plan *simbrief.Plan,
	u simbrief.User,
) string {
	seen := seenOf(plan, u)
	asked := askedFor(ctx)

	s.mu.Lock()
	logged := s.keptLogged == seen
	s.mu.Unlock()

	if logged && !asked || !s.recent(plan) {
		return ""
	}

	dir, err := s.routes()
	if err == nil {
		err = fileio.IsFolder(dir)
	}

	if err != nil || !simbrief.Edited(dir, RecordFile(s.appDir), plan) {
		return ""
	}

	return s.keptNow(ctx, plan, u)
}

// recent reports whether plan is one the watch would still import by
// itself by its age, see notNew, by when SimBrief made it: made within
// staleAfter, or planned ahead, see plannedAhead; not one SimBrief
// doesn't say when it made.
func (s *Import) recent(plan *simbrief.Plan) bool {
	return !plan.Generated.IsZero() && (s.clock().Sub(plan.Generated) <= staleAfter+clockSkew ||
		s.plannedAhead(plan, plan.Generated))
}

// keptNow logs, once for each plan, that simbrief.FileName keeps the
// pilot's changes to plan, of u, see tellKept, and returns what a look
// Check SimBrief now asked for tells of it, "" for another.
func (s *Import) keptNow(
	ctx context.Context,
	plan *simbrief.Plan,
	u simbrief.User,
) string {
	seen := seenOf(plan, u)

	s.mu.Lock()
	logged := s.keptLogged == seen
	s.keptLogged = seen
	s.mu.Unlock()

	if !logged {
		s.log.Printf("simbrief: %s keeps the changes to plan %s %s", simbrief.FileName,
			orDash(plan.ID), plan.Name())
	}

	if !askedFor(ctx) {
		return ""
	}

	return fmt.Sprintf(keptNoticeText, simbrief.FileName, plan.Name())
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

// lookAt imports plan, the latest, not last, the plan seen last, none
// for the zero seenPlan, if new, see notNew, and returns what Check
// SimBrief now tells of it. A plan not imported for good is noted as seen
// at once, one imported once saved: one not saved, e.g. without the
// Routes folder, is tried again at the next look. A new plan made from
// the route Plan in SimBrief sent, see fromRoute, is left in SimBrief,
// see leaveOwn. In flight, see flightState, a new plan waits for the end
// of the flight unseen, see importNew. Ended, ctx, before it saves, e.g.
// for an import asked for or the import turned off, it saves nothing. It
// also reports whether the plan couldn't be saved, see autoSave.
func (s *Import) lookAt(
	ctx context.Context,
	plan *simbrief.Plan,
	u simbrief.User,
	last seenPlan,
) (string, bool) {
	// Its own times first, so that an old plan is noted as seen also
	// without the Routes folder, not looked at again at each look.
	why, made := s.notNew(plan, last)
	if why == "" {
		text, failed, older := s.lookAtNew(ctx, plan, u, made)
		if older == "" {
			return text, failed
		}

		why = older
	}

	s.dropWaiting(seenPlan{})
	s.noteSeen(plan, u)
	s.log.Printf("simbrief: plan %s %s not imported: %s", orDash(plan.ID), plan.Name(), why)

	return fmt.Sprintf(notNewText, plan.Name(), why), false
}

// lookAtNew is lookAt of plan, of u, new by its own times, made at made,
// see madeAt: left in SimBrief, see leaveOwn, or imported, see
// importNew, unless older than the pilot's newest route, which it
// reports, see notNew, or SkyDemon's Routes folder isn't there, or the
// import's record can't be read now, see simbrief.ErrRecord. It
// returns what Check SimBrief now tells of it, and whether the plan
// couldn't be saved, see lookAt.
func (s *Import) lookAtNew(
	ctx context.Context,
	plan *simbrief.Plan,
	u simbrief.User,
	made time.Time,
) (string, bool, string) {
	if sent, own := s.fromRoute(plan, u, made); own {
		s.leaveOwn(ctx, plan, u, sent, made)

		return "", false, ""
	}

	seen := seenOf(plan, u)
	dir, newest, err := s.newestRoute()

	if errors.Is(err, simbrief.ErrRecord) {
		// Not known which routes are the pilot's, nor whether they changed
		// simbrief.FileName: tried again, as a plan that couldn't be saved.
		done := saved{text: s.keptFailedText(err, dir), err: err}
		s.saveFailed(ctx, plan, seen, done)

		return done.text, true, ""
	}

	logged := s.noRoutesNoted(seen, err)

	switch {
	case err != nil && !logged:
		s.log.Printf("simbrief: plan %s %s not imported yet: SkyDemon's Routes folder: %v",
			orDash(plan.ID), plan.Name(), err)
	case made.Before(newest) && err == nil:
		return "", false, "a route saved since is newer"
	case err == nil:
		text, failed := s.importNew(ctx, dir, plan, u, seen)

		return text, failed, ""
	}

	text := noRoutesText
	if routesUnreadable(dir, err) {
		text = cantReadRoutesText
	}

	return fmt.Sprintf(text, plan.Name()), false, ""
}

// routesUnreadable reports whether err, of SkyDemon's Routes folder dir,
// "" while it isn't known, e.g. without a Documents folder, is of one
// that is there, but can't be read, e.g. denied, or is a file: not one
// that isn't there, which saving a route in SkyDemon makes.
func routesUnreadable(dir string, err error) bool {
	return dir != "" && err != nil && !errors.Is(err, fs.ErrNotExist)
}

// noRoutesNoted notes whether the plan seen as seen isn't imported for
// want of SkyDemon's Routes folder, err, nil for there, and reports
// whether it was noted so before, and logged.
func (s *Import) noRoutesNoted(seen seenPlan, err error) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	logged := s.noRoutes != nil && *s.noRoutes == seen
	s.noRoutes = nil

	if err != nil {
		s.noRoutes = &seen
	}

	return logged
}

// fromRoute is the route Plan in SimBrief sent, see sentRoute, the
// newest, that plan, of u, made at made, see madeAt, was made from, and
// whether there is one, of those noted, see seenPlans.noteSent: so that
// a plan generated again in the tab of a route sent before another is
// made from it too. See madeFrom.
func (s *Import) fromRoute(plan *simbrief.Plan, u simbrief.User, made time.Time) (
	sentRoute, bool,
) {
	for _, sent := range slices.Backward(s.seen.sentRoutes(s.appDir, s.log)) {
		if madeFrom(plan, u, made, sent) {
			return sent, true
		}
	}

	return sentRoute{}, false
}

// madeFrom reports whether plan, of u, made at made, was made from sent:
// of its departure and its destination, both known, whatever their case,
// made after the page opened, or within clockSkew before, as SimBrief's
// clock may be behind the PC's, and within sentFor after its window
// starts, see sentRoute.since; of the user set up as it opened, or of
// any, of none. The ICAO type doesn't count: the
// pilot may pick another airframe in SimBrief, which also asks for one
// where the route gave none. A plan of another departure or destination
// is another plan.
func madeFrom(plan *simbrief.Plan, u simbrief.User, made time.Time, sent sentRoute) bool {
	if sent.Departure == "" || sent.Destination == "" ||
		sent.User != "" && sent.User != u.Key() ||
		!strings.EqualFold(sent.Departure, plan.Origin) ||
		!strings.EqualFold(sent.Destination, plan.Destination) {
		return false
	}

	opened := time.Unix(sent.Opened, 0)

	return !made.Before(opened.Add(-clockSkew)) && made.Sub(sent.since()) <= sentFor
}

// leftFrom is when plan, made at made, left in SimBrief, renews the
// window of the route it was made from, see madeFrom: so that a plan
// generated again later, e.g. the next morning for fresh weather, is
// left too. From when it was made, or from its off-block time, see
// simbrief.Plan.Departure, if later, but no more than maxPlannedAhead
// after it was made: so that a plan made the evening before for the
// morning is renewed until 12 hours after the departure.
func leftFrom(plan *simbrief.Plan, made time.Time) time.Time {
	switch d := plan.Departure; {
	case d.After(made.Add(maxPlannedAhead)):
		return made.Add(maxPlannedAhead)
	case d.After(made):
		return d
	}

	return made
}

// leaveOwn leaves plan, of u, new, made from the route sent, see
// fromRoute, in SimBrief: SimBrief's plan of the pilot's route is for
// SimBrief, e.g. for BeyondATC, and importing it would replace the
// pilot's route with it, the newest, which the avionics and the EFB app
// get. It is noted as seen, as left so, so that it is told once, logged,
// in a notice, not a warning, and by the EFB app's card, as a plan
// imported by itself is, see imported: a look Check SimBrief now asked
// for, see askedFor, tells it by its reply. Import latest SimBrief plan
// imports it, as any. Ended, ctx, e.g. for an import asked for, it leaves
// it unseen and tells nothing, as importNew does; the notice goes stale
// once another plan is seen, e.g. as an import asked for meanwhile saved
// this one. A plan that waits, see importNew, and is left now is dropped
// by retryWaiting, as seen. made, when the plan was made, see madeAt,
// renews the route sent's window, see leftFrom.
func (s *Import) leaveOwn(ctx context.Context, plan *simbrief.Plan, u simbrief.User,
	sent sentRoute, made time.Time,
) {
	if ctx.Err() != nil {
		return
	}

	seen := seenOf(plan, u)

	s.seen.renew(sent, leftFrom(plan, made), s.appDir, s.log)
	s.markSeen(plan, u, true)
	s.log.Printf("simbrief: plan %s %s not imported by itself: made from the route sent to "+
		"SimBrief's page at %s, so it stays in SimBrief; Import latest SimBrief plan imports it",
		orDash(plan.ID), plan.Name(), time.Unix(sent.Opened, 0).UTC().Format("15:04Z"))

	text := fmt.Sprintf(ownText, plan.Name())

	s.mu.Lock()
	s.autoCount++
	s.auto = &route.Imported{ID: s.since.UnixMilli() + s.autoCount, Text: text}
	s.autoAt = s.clock()
	s.mu.Unlock()

	// Stale once another plan is seen, e.g. this one imported from the
	// tray.
	s.tell(&Notice{
		Key: simbriefKey, Title: ownTitle, Text: text, Warning: false,
		Stale: func() bool { return !s.seen.leftLast(seen, s.appDir, s.log) },
		Reply: askedFor(ctx),
	})
}

// noteSent notes that SimBrief's dispatch page opened now, by Plan in
// SimBrief of the tray or the EFB app, with the route from departure to
// destination, ICAO codes, "" for none, see sentRoute: a plan SimBrief
// makes of it is left there, see fromRoute, also once another route is
// sent, see seenPlans.noteSent.
func (s *Import) noteSent(departure, destination string) {
	key := ""

	u, _, err := User(s.appDir)
	if err == nil {
		key = u.Key()
	}

	now := s.clock()
	s.seen.noteSent(sentRoute{
		Departure: departure, Destination: destination, Opened: now.Unix(), User: key,
	}, now, s.appDir, s.log)

	name := cmp.Or(departure, unknownICAO) + "-" + cmp.Or(destination, unknownICAO)
	if departure == "" || destination == "" {
		s.log.Printf("simbrief: SimBrief's page opened with %s: without both ICAO codes, a "+
			"plan SimBrief makes of it is imported by itself as any other new plan", name)

		return
	}

	s.log.Printf("simbrief: SimBrief's page opened with %s: a plan SimBrief makes of it "+
		"isn't imported by itself", name)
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
// told no one else, and the watch tries it again every autoCheckEvery,
// see retryWaiting, without asking SimBrief, and at each look while it is
// the latest. It also reports whether the plan couldn't be saved, see
// autoSave.
func (s *Import) importNew(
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

	return fmt.Sprintf(waitsText, plan.Name(), why), false
}

// endLook ends a look of the watch's running, if any, before it saves:
// see lookAt.
func (s *Import) endLook() {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.looking != nil && s.cancel != nil {
		s.cancel()
	}
}

// newestRoute is SkyDemon's Routes folder, "" while it isn't known, and
// when the pilot last saved a route there, see simbrief.NewestRoute: a
// route dated ahead of the PC's clock by more than SimBrief's may be is
// left out.
func (s *Import) newestRoute() (string, time.Time, error) {
	dir, err := s.routes()
	if err != nil {
		return "", time.Time{}, err
	}

	err = fileio.IsFolder(dir)
	if err != nil {
		return dir, time.Time{}, err
	}

	newest, err := simbrief.NewestRoute(dir, RecordFile(s.appDir), s.clock().Add(clockSkew))

	return dir, newest, err
}

// notNew is why plan, not last, the plan seen last, isn't imported by
// itself by its own times, "" for none, and when it was made, see
// madeAt: it doesn't say when SimBrief made it, it isn't newer than last,
// if any, by SimBrief's times, or it was made more than staleAfter ago,
// unless planned ahead, see plannedAhead.
// Nor is one made before the pilot last saved a route in SkyDemon, see
// simbrief.NewestRoute, by the PC's clock, which lookAt tells: that
// route stays the newest, which the avionics get. simbrief.FileName
// counts as the pilot's route once saved over, e.g. in SkyDemon.
func (s *Import) notNew(plan *simbrief.Plan, last seenPlan) (string, time.Time) {
	if plan.Generated.IsZero() {
		return "SimBrief doesn't say when it made it", time.Time{}
	}

	made := s.madeAt(plan)

	switch {
	case last.Generated != 0 && plan.Generated.Unix() <= last.Generated:
		return "it isn't newer than the plan seen last", made
	case s.clock().Sub(made) > staleAfter+clockSkew && !s.plannedAhead(plan, made):
		return "it is more than 12 hours old", made
	}

	return "", made
}

// plannedAhead reports whether plan, made at made, more than staleAfter
// ago, is imported by itself all the same, as planned ahead, e.g. the
// evening before: made within maxPlannedAhead, and its off-block time,
// see departsSoon, still ahead, or passed within departedFor. clockSkew
// is added to both, as to staleAfter.
func (s *Import) plannedAhead(plan *simbrief.Plan, made time.Time) bool {
	return s.clock().Sub(made) <= maxPlannedAhead+clockSkew && s.departsSoon(plan)
}

// departsSoon reports whether plan's off-block time, see
// simbrief.Plan.Departure, is ahead within maxPlannedAhead, or passed
// within departedFor, each and clockSkew: not without one.
func (s *Import) departsSoon(plan *simbrief.Plan) bool {
	since := s.clock().Sub(plan.Departure)

	return !plan.Departure.IsZero() && since <= departedFor+clockSkew &&
		-since <= maxPlannedAhead+clockSkew
}

// aheadLog is what the log adds to a plan imported by itself, made more
// than staleAfter ago, of its off-block time, see plannedAhead, e.g. ",
// its off-block time 09:00Z still ahead": "" for one made since.
func (s *Import) aheadLog(plan *simbrief.Plan) string {
	now := s.clock()
	if plan.Generated.IsZero() || now.Sub(plan.Generated) <= staleAfter+clockSkew ||
		plan.Departure.IsZero() {
		return ""
	}

	text := ", its off-block time " + plan.Departure.UTC().Format("15:04Z")
	if passed := now.Sub(plan.Departure); passed >= time.Minute {
		return text + " passed " + ageText(passed)
	}

	return text + " still ahead"
}

// madeAt is when plan was made, for the watch's rules: SimBrief's time,
// but now for one made more than clockSkew ahead of the PC's clock,
// which is logged, once for each plan: its time can't be compared with
// the PC's.
func (s *Import) madeAt(plan *simbrief.Plan) time.Time {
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
	// waitsStart: MSFS may connect within simConnectWait of the start.
	waitsStart = "up to 30 seconds for MSFS to connect"
)

// flightState is why no new plan is imported now, as the sim has it, ""
// for none: the aircraft flies, or moves on the ground at TaxiKnots or
// faster, e.g. landing, waitsFlight; or the flight isn't known yet,
// waitsPlaced: without a position, as the flight starts, or within
// flightSettle of the sim connecting, or in the air before the sim placed
// the aircraft, see position.Flight.Placed, as MSFS loads the flight; or,
// waitsStart, within simConnectWait of the watch's start without the sim,
// which may be about to connect. Not without a flight
// otherwise, e.g. in the sim's menu, nor without MSFS once that passed,
// nor on the ground below TaxiKnots, e.g. as the flight starts at an
// airport.
func (s *Import) flightState() string {
	if s.flight == nil {
		return ""
	}

	f, ok := s.flight()

	if ok {
		return flightWaits(f)
	}

	s.mu.Lock()
	connected, started := s.connectedAt, s.startedAt
	s.mu.Unlock()

	now := s.clock()

	switch {
	case !connected.IsZero() && now.Sub(connected) < flightSettle:
		return waitsPlaced
	case connected.IsZero() && !started.IsZero() && now.Sub(started) < simConnectWait:
		return waitsStart
	}

	return ""
}

// watchStarted notes that the watch started at now, see flightState.
func (s *Import) watchStarted(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.startedAt = now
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
func (s *Import) simConnected(connected bool, now time.Time) {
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
func (s *Import) autoSave(
	ctx context.Context,
	dir string,
	plan *simbrief.Plan,
	u simbrief.User,
) (string, bool) {
	if simbrief.Edited(dir, RecordFile(s.appDir), plan) {
		// Check SimBrief now tells the text, which says it too; else only
		// the log, once, see keptNow.
		s.noteSeen(plan, u)
		s.keptNow(ctx, plan, u)

		return fmt.Sprintf(keptText, plan.Name(), simbrief.FileName), false
	}

	seen := seenOf(plan, u)

	if !s.failing(seen) {
		s.log.Printf("simbrief: a new plan %s %s, made %s%s: importing it by itself",
			orDash(plan.ID), plan.Name(), ageText(s.clock().Sub(plan.Generated)),
			s.aheadLog(plan))
		s.log.Printf("simbrief: plan %s as read: %s", orDash(plan.ID), orDash(plan.Read))
	}

	p := s.prepare(ctx, dir, plan)
	if errors.Is(ctx.Err(), context.Canceled) {
		s.log.Printf("simbrief: plan %s %s not imported by itself: the look was ended",
			orDash(plan.ID), plan.Name())

		return "", false
	}

	kept, err := s.keepChanges(dir)
	if err != nil {
		done := saved{text: s.keptFailedText(err, dir), err: err}
		s.saveFailed(ctx, plan, seen, done)

		return done.text, true
	}

	done, isErr := s.write(dir, plan, p)
	if isErr {
		s.saveFailed(ctx, plan, seen, done)

		return done.text, true
	}

	done.kept = kept

	s.noteSeen(plan, u)
	s.log.Printf("simbrief: imported plan %s %s by itself as %s", orDash(plan.ID), plan.Name(),
		done.name)
	s.autoDone(plan, done, askedFor(ctx))

	return "", false
}

// keepChanges keeps the pilot's changes to simbrief.FileName in SkyDemon's
// routes folder dir, before a newer plan replaces it, see
// simbrief.Writer.KeepChanges, and returns the copy's name, logged, "" for none;
// the error is why it couldn't, which keeps the file from being replaced.
// A copy not recorded, logged, is kept all the same.
func (s *Import) keepChanges(dir string) (string, error) {
	kept, err := s.keepFile(dir, RecordFile(s.appDir))

	switch {
	case errors.Is(err, simbrief.ErrNotRecorded):
		s.log.Printf("simbrief: %s: %v", kept, err)
	case err != nil:
		s.log.Printf("simbrief: couldn't keep the changes to %s, so it isn't replaced: %v",
			simbrief.FileName, err)

		return "", err
	case kept == "":
		return "", nil
	}

	s.log.Printf("simbrief: %s, changed since it was written, kept as %s before it is replaced",
		simbrief.FileName, kept)

	return kept, nil
}

// keptFailedText is what to tell of err, why the pilot's changes to
// simbrief.FileName in dir couldn't be kept, see keepChanges, which saved
// nothing: where Controlled folder access may have blocked it, the hint
// alone, which says how to allow the app, within what a balloon holds;
// the log has the error.
func (s *Import) keptFailedText(err error, dir string) string {
	if hint := s.blockedText(err, dir); hint != "" {
		return keptFailedText + "." + hint
	}

	return keptFailedText + notSavedText + prose.FullStop(err)
}

// blockedText is userfolders.BlockedText of err, of a read or a write in
// SkyDemon's routes folder dir: none of simbrief.ErrRecord, whose file
// isn't there, but in the app's folder, which Controlled folder access
// leaves alone.
func (s *Import) blockedText(err error, dir string) string {
	if errors.Is(err, simbrief.ErrRecord) {
		return ""
	}

	return userfolders.BlockedText(err, dir, s.docs)
}

// saveFailed logs, and tells in a warning, that plan, seen as seen,
// couldn't be saved, as done says: once for each plan, as the watch tries
// it again at each look, whose errors differ only in the name of the
// temporary file. A look Check SimBrief now asked for, see askedFor,
// tells it by its reply, counted as told.
func (s *Import) saveFailed(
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

	now, _, err := userNow(s.appDir)
	if errors.Is(err, ErrNoUserFile) || (err == nil && now.Key() != seen.User) {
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

	s.tell(&Notice{
		Key: simbriefKey, Title: failedTitle, Text: done.text, Warning: true,
		Stale: func() bool { return !s.failing(seen) },
	})
}

// failing reports whether the plan seen as seen still couldn't be saved
// at the last try, see autoSave.
func (s *Import) failing(seen seenPlan) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.failed == seen
}

// autoDone tells of plan imported by itself, as done: the EFB app, whose
// card shows it as its own import's for autoShownFor, without what goes
// stale, e.g. the plan's age, see imported, and the notices: a reply,
// with asked, to Check SimBrief now, see askedFor. A warning that the
// plan may not be the one flown, see check, goes first, as for the
// tray's import.
func (s *Import) autoDone(plan *simbrief.Plan, done saved, asked bool) {
	warning := s.check(plan)

	prefix := ""
	if warning != "" {
		prefix = warning + " "
	}

	kept := ""
	if done.kept != "" {
		kept = fmt.Sprintf(keptCopyText, done.kept)
	}

	text := autoText + s.efbText(prefix+fmt.Sprintf(savedText, plan.Name(), done.name)+
		done.notes+kept)

	s.mu.Lock()
	s.autoCount++
	// Counted from the start's time, so that an EFB app that saw those
	// of the copy before, e.g. before an update, sees this one as new.
	s.auto = &route.Imported{ID: s.since.UnixMilli() + s.autoCount, Text: text}
	s.autoAt = s.clock()
	s.mu.Unlock()

	s.tell(&Notice{
		Key: simbriefKey, Title: autoTitle,
		Text:    prefix + fmt.Sprintf(autoSavedText, plan.Name(), done.name) + kept,
		Warning: warning != "",
		Reply:   asked,
	})
}

// imported is the plan last imported by itself, or left in SimBrief,
// see leaveOwn, for the route server's answers to the EFB app, nil for
// none, after autoShownFor, or since an import of the tray's or the EFB
// app's.
func (s *Import) imported() *route.Imported {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.auto != nil && s.clock().Sub(s.autoAt) > autoShownFor {
		s.auto = nil
	}

	return s.auto
}

// seenNow notes plan, of u, which an import of the tray's or the EFB app's
// took up, saved, see savedNow, or left as the pilot's changed
// SimBrief.flightplan, as seen, so that the watch doesn't import it
// again, and forgets the plan imported by itself, which the EFB app no
// longer shows.
func (s *Import) seenNow(plan *simbrief.Plan, u simbrief.User) {
	s.noteSeen(plan, u)
	s.dropWaiting(seenPlan{})

	s.mu.Lock()
	s.auto = nil
	s.mu.Unlock()
}

// savedNow is seenNow of plan, of u, which an import of the tray's or the
// EFB app's saved into SkyDemon's Routes folder: the pilot's newest route
// now, it ends each route sent it was made from, see madeFrom, so that
// later plans of that route are imported as any new plan, not left in
// SimBrief as made from the pilot's route, see leaveOwn, which this
// plan replaced. Plan in SimBrief notes the route anew.
func (s *Import) savedNow(plan *simbrief.Plan, u simbrief.User) {
	s.seenNow(plan, u)

	made := s.madeAt(plan)
	s.seen.forgetSent(func(sent sentRoute) bool { return madeFrom(plan, u, made, sent) },
		func(sent sentRoute) {
			s.log.Printf("simbrief: plan %s %s imported, so later plans of the route sent "+
				"at %s are imported as any new plan", orDash(plan.ID), plan.Name(),
				time.Unix(sent.Opened, 0).UTC().Format("15:04Z"))
		}, s.appDir, s.log)
}

// Watch looks for the SimBrief user's new plans while the app
// runs, see run.
type Watch struct {
	imports *Import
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
	// SimBrief now asked for a look, see CheckNow.
	fastUntil time.Time
	reset     bool
	check     bool
}

// NewWatch is the watch of imports, on or off, while the sim is
// connected as connected says, or not.
func NewWatch(
	imports *Import,
	enable bool,
	connected func() bool,
	l *log.Logger,
) *Watch {
	w := &Watch{
		imports: imports, log: l, wake: make(chan struct{}, 1), clock: imports.clock,
		connected: connected,
	}
	w.on.Store(enable)

	return w
}

// Run looks for a new plan until ctx is done, while on and a SimBrief
// user is set up: at once, then as pace tells, again as the sim connects.
// A new plan found before the sim connected waits for it up to
// simConnectWait, see flightState. Between looks, a plan that waits for
// the flight is tried again each time it wakes, see retryWaiting.
func (w *Watch) Run(ctx context.Context) {
	start := w.clock()
	w.imports.watchStarted(start)

	p := pace{failures: throttle.Backoff{Min: autoRetry, Max: autoRetryMax}, due: start}

	for {
		if w.sleepUntil(ctx, p.wakeAt(w.clock())) {
			return
		}

		now := w.clock()
		check := w.update(&p, now)

		if now.Before(p.due) {
			if w.imports.waits() {
				w.imports.autoImport(ctx, w.on.Load, w.imports.retryWaiting)
			}

			continue
		}

		out := w.imports.autoImport(ctx, w.on.Load, w.lookFor(check))

		now = w.clock()
		p.looked(now, w.every(now, p.connected), out.outcome)

		if check {
			w.tell(out)
		}
	}
}

// Configure has the route server of cfg tell the watch that SimBrief's
// page opened, see planned, and that the EFB app asked first in a
// flight, see flightStarted, and answer the plan imported by itself, or
// left in SimBrief.
func (w *Watch) Configure(cfg *routeserver.Config) {
	cfg.SimBriefOpened, cfg.EFBFlight, cfg.Imported = w.planned, w.flightStarted,
		w.imports.imported
}

// UserChanged is the settings' SimBrief user changed: the watch looks
// within autoFastEvery of the last look, also while failing, for the new
// user's latest plan, as at the first start, see lastSeenOf. The
// warnings of the user before go stale at once, see forgetOthers.
func (w *Watch) UserChanged() {
	key := ""

	u, _, err := User(w.imports.appDir)
	if err == nil {
		key = u.Key()
	}

	w.imports.forgetOthers(key)
	w.fast(0, true)
}

// SetOn turns the watch on or off, the setting Import new SimBrief plans:
// on, it looks within autoFastEvery of the last look, also while failing,
// and imports a plan made while off by the usual rules, see notNew; off,
// a look running ends, see endLook.
func (w *Watch) SetOn(enable bool) {
	w.on.Store(enable)

	if !enable {
		w.imports.endLook()
	}

	w.log.Printf("settings: importing new SimBrief plans %s", prose.OnOff(enable))
	w.fast(0, enable)
}

// CheckNow is Check SimBrief now of the tray: while the setting is on, a
// look at once, also while failing, the back-off ended, which tells what
// it found in a balloon, see tell; while off, an import of the latest
// plan, as Import latest SimBrief plan, told as that tells it, see
// Import.trayTell: in a balloon what fits one whole, else in a box,
// through report. It doesn't block.
func (w *Watch) CheckNow(report func(text string, isErr bool)) {
	if !w.on.Load() {
		w.imports.start(w.imports.trayTell(CheckTitle, report))

		return
	}

	w.mu.Lock()
	w.check = true
	w.mu.Unlock()

	w.wakeUp()
}

// planned is the route server's SimBriefOpened, of the route from
// departure to destination: a plan is about to be made in SimBrief, of
// that route, see Import.noteSent, which ends a back-off.
func (w *Watch) planned(departure, destination string) {
	w.imports.noteSent(departure, destination)
	w.fast(plannedFastFor, true)
}

// flightStarted is the route server's EFBFlight.
func (w *Watch) flightStarted() { w.fast(flightFastFor, false) }

// lookFor is the look for a new plan, see Import.lookNow: one
// Check SimBrief now asked for with check, see asking.
func (w *Watch) lookFor(check bool) func(context.Context) looked {
	if !check {
		return w.imports.lookNow
	}

	return func(ctx context.Context) looked { return w.imports.lookNow(asking(ctx)) }
}

// sleepUntil waits until next, or until wakeUp, and reports whether ctx
// ended it.
func (w *Watch) sleepUntil(ctx context.Context, next time.Time) bool {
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
func (w *Watch) update(p *pace, now time.Time) bool {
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
// while looking fast, see fast, else autoEvery with the sim connected,
// else autoIdleEvery.
func (w *Watch) every(now time.Time, connected bool) time.Duration {
	w.mu.Lock()
	defer w.mu.Unlock()

	switch {
	case now.Before(w.fastUntil):
		return autoFastEvery
	case connected:
		return autoEvery
	}

	return autoIdleEvery
}

// fast has the watch look every autoFastEvery for d from now, the next
// time within autoFastEvery of the last; with reset also while failing,
// the back-off ended.
func (w *Watch) fast(d time.Duration, reset bool) {
	until := w.clock().Add(d)

	w.mu.Lock()
	if until.After(w.fastUntil) {
		w.fastUntil = until
	}

	w.reset = w.reset || reset
	w.mu.Unlock()

	w.wakeUp()
}

// tell tells what a look for Check SimBrief now found, out, in a balloon,
// as tellText.
func (w *Watch) tell(out looked) {
	w.tellText(out.text, out.warn || out.outcome == autoFailed)
}

// tellText tells text, unless "", in a balloon of CheckTitle, a warning
// with isErr: a reply to the pilot's click, see Notices.Reply.
func (w *Watch) tellText(text string, isErr bool) {
	if text == "" {
		return
	}

	w.imports.reply(&balloon.Balloon{
		Title: CheckTitle, Warning: isErr, Show: nil,
		Text: prose.CutEllipsis(text, balloon.MaxText-1),
	})
}

// wakeUp cuts the watch's wait short, see run.
func (w *Watch) wakeUp() {
	select {
	case w.wake <- struct{}{}:
	default:
	}
}
