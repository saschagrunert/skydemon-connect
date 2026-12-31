package simbriefimport

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync/atomic"
	"time"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// New plans by themselves, see Import.Run. SimBrief asks apps to fetch a
// plan only on the pilot's action: so it is asked seldom, not in flight,
// one request at a time with the pilot's imports, which go first, and
// left alone for an hour once it refuses.

const (
	// lookEvery is how often SimBrief is asked while MSFS runs, and the
	// least time between two looks, also over restarts; idleEvery how
	// often without MSFS, and the longest wait while a plan can't be
	// saved; maxHold the longest after other looks that failed, unless
	// SimBrief asks for more.
	lookEvery = time.Minute
	idleEvery = 5 * time.Minute
	maxHold   = simbrief.RefusedFor
	// tickEvery is how often Run checks whether a look is due. settleFor
	// is how long MSFS and its flight are the same before: a start in
	// flight doesn't know of either at once.
	tickEvery = 10 * time.Second
	settleFor = 30 * time.Second
	// maxSent is how many routes sent to SimBrief are noted.
	maxSent = 20
)

// What the pilot is told of plans by themselves, and ownWhy, why the log
// says one made from the pilot's route is left out.
const (
	newTitle    = "SimBrief plan imported"
	newText     = "Your new SimBrief plan %s is saved as %s: open it in SkyDemon."
	failedTitle = "New SimBrief plans not imported"
	ownTitle    = "SimBrief plan left in SimBrief"
	ownText     = "SimBrief's plan %s, made from your SkyDemon route, isn't imported: your route " +
		"stays. Import latest SimBrief plan brings it in."
	noFolderText = "SkyDemon's Routes folder isn't there or can't be read. Save a route in " +
		"SkyDemon once, or set the folder in Settings… in the tray menu and restart " +
		"SkyDemonConnect. Import latest SimBrief plan then brings the plan in."
	ownWhy = "it was made from the route sent to SimBrief"
)

// seenRecord is what simbrief-seen.json holds: when SimBrief made the
// latest plan an import saw, and its user's key; when a look asked last,
// or SimBrief said for how long none may follow, and the key of the user
// that is for, "" for any, see noteHold; and the routes sent to SimBrief,
// oldest first. Times are Unix ones.
type seenRecord struct {
	Generated int64         `json:"generated"`
	User      string        `json:"user,omitempty"`
	Asked     int64         `json:"asked,omitempty"`
	Hold      time.Duration `json:"hold,omitempty"`
	Unknown   string        `json:"unknown,omitempty"`
	Sent      []sentRoute   `json:"sent,omitempty"`
}

// sentRoute is a route Plan in SimBrief opened SimBrief's page with, by
// ICAO codes, "" for an end without one, and when.
type sentRoute struct {
	Departure   string `json:"departure"`
	Destination string `json:"destination"`
	Opened      int64  `json:"opened"`
}

// about names the file, see notes.
func (seenRecord) about() (string, string) {
	return "simbrief-seen.json", "the SimBrief plans seen"
}

// merged adds what imports of the pilot's and the pages opened noted, see
// notes: no look asks before the file is read.
func (r seenRecord) merged(noted seenRecord) seenRecord {
	if noted.User != "" {
		r.Generated, r.User = noted.Generated, noted.User
	}

	if noted.Hold != 0 {
		r = r.holding(noted)
	}

	r.Sent = append(r.Sent, noted.Sent...)

	return r
}

// left is how long r's hold still lasts at now, 0 for none, as after the
// clock was set back, which is no reason to wait.
func (r seenRecord) left(now time.Time) time.Duration {
	waited := now.Sub(time.Unix(r.Asked, 0))
	if waited < 0 {
		return 0
	}

	return max(0, r.Hold-waited)
}

// holding is r with the hold of noted, just asked for, unless its own, for
// any user, lasts longer: a refusal that gives no time doesn't shorten a
// Retry-After before.
func (r seenRecord) holding(noted seenRecord) seenRecord {
	if r.Unknown == "" && r.left(time.Unix(noted.Asked, 0)) > noted.Hold {
		return r
	}

	r.Asked, r.Hold, r.Unknown = noted.Asked, noted.Hold, noted.Unknown

	return r
}

// made reports whether plan is likely made from the page r opened, within
// simbrief.StaleAfter: an end the page got none for, e.g. a farm strip's,
// may be any, but not both, which would be any plan.
func (r sentRoute) made(plan *simbrief.Plan) bool {
	after := plan.Generated.Sub(time.Unix(r.Opened, 0))
	same := func(sent, planned string) bool { return sent == "" || strings.EqualFold(sent, planned) }

	return r.Departure+r.Destination != "" &&
		after >= -simbrief.ClockSkew && after <= simbrief.StaleAfter &&
		same(r.Departure, plan.Origin) && same(r.Destination, plan.Destination)
}

// NoteSent notes that Plan in SimBrief opened SimBrief's page with a route
// from departure to destination, see sentRoute: a plan made there isn't
// imported by itself, as the pilot has the route in SkyDemon.
func (s *Import) NoteSent(departure, destination string) {
	s.seen.use(s.appDir, s.log, func(r *seenRecord) bool {
		sent := append(slices.Clone(r.Sent), sentRoute{departure, destination, s.clock().Unix()})
		r.Sent = sent[max(0, len(sent)-maxSent):]

		return true
	})
}

// noteSeen notes plan of u as the latest seen. One imported is the pilot's
// route from then on: the routes sent that it was made from are forgotten,
// so that later plans of them come in too. Why the next one can't be saved
// is told again.
func (s *Import) noteSeen(plan *simbrief.Plan, u simbrief.User, imported bool) {
	s.fails.told.Changed("")
	s.seen.use(s.appDir, s.log, func(r *seenRecord) bool {
		r.Generated, r.User = plan.Generated.Unix(), u.Key()

		if imported {
			r.Sent = slices.DeleteFunc(slices.Clone(r.Sent),
				func(sent sentRoute) bool { return sent.made(plan) })
		}

		return true
	})
}

// noteHold notes how long no look may follow, as err, SimBrief's answer to
// a request for u just now, asks, and returns it, 0 for none: at least
// simbrief.RefusedFor after a refusal, for u alone if SimBrief doesn't
// know it. A longer one before stays, see holding.
func (s *Import) noteHold(u simbrief.User, err error) time.Duration {
	var hold time.Duration

	if asked, ok := errors.AsType[*simbrief.HoldError](err); ok {
		hold = asked.For
	}

	if refused(err) {
		hold = max(hold, simbrief.RefusedFor)
	}

	if hold == 0 {
		return 0
	}

	noted := seenRecord{Asked: s.clock().Unix(), Hold: hold}
	if errors.Is(err, simbrief.ErrUnknownUser) {
		noted.Unknown = u.Key()
	}

	s.seen.use(s.appDir, s.log, func(r *seenRecord) bool {
		*r = r.holding(noted)

		return true
	})

	return hold
}

// SetAuto turns the import of new plans by themselves on or off, at once.
func (s *Import) SetAuto(on bool) { s.auto.Store(on) }

// Run imports new plans by themselves, while that is on, until ctx ends.
func (s *Import) Run(ctx context.Context) {
	ticks := time.NewTicker(tickEvery)
	defer ticks.Stop()

	var w watch

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticks.C:
			s.tick(ctx, &w)
		}
	}
}

// watch is what Run keeps from tick to tick: whether MSFS runs and its
// aircraft flies, and since when that is so.
type watch struct {
	msfs, flying bool
	since        time.Time
}

// flying reports whether the sim's aircraft flies, takes off or lands.
func (s *Import) flying() bool {
	if s.flight == nil {
		return false
	}

	f, ok := s.flight()

	return ok && (!f.Sample.OnGround || f.Sample.GSKnots >= position.TaxiKnots)
}

// tick asks SimBrief for the latest plan if a look is due.
func (s *Import) tick(ctx context.Context, w *watch) {
	now, msfs, flying := s.clock(), s.msfs(), s.flying()
	if msfs != w.msfs || flying != w.flying || w.since.IsZero() {
		w.msfs, w.flying, w.since = msfs, flying, now
	}

	if !s.auto.Load() || flying || now.Sub(w.since) < settleFor {
		return
	}

	every := lookEvery
	if !msfs {
		every = idleEvery
	}

	if u, ok := s.due(now, every); ok {
		s.look(ctx, u)
	}
}

// due is the user to ask SimBrief for now, once every after the last look,
// and after the wait for it if that failed, see lookedAt, or SimBrief asked
// for one, see noteHold: not before simbrief-seen.json, which tells, could
// be read, nor without a user. Failures long before, e.g. of the evening
// before, as the PC slept since, don't count for the wait.
func (s *Import) due(now time.Time, every time.Duration) (simbrief.User, bool) {
	seen := s.seen.use(s.appDir, s.log, nil)
	waited := now.Sub(time.Unix(seen.Asked, 0))

	wait := max(every, s.fails.wait)
	if waited > wait+wait {
		s.fails.wait = 0
	}

	// Negative after the clock was set back, see left.
	if !s.seen.isRead() || waited >= 0 && waited < wait {
		return simbrief.User{}, false
	}

	u, _, err := User(s.appDir)
	held := seen.left(now) > 0 && (seen.Unknown == "" || seen.Unknown == u.Key())

	return u, err == nil && !held
}

// look asks SimBrief for the latest plan of u, and imports it if new,
// unless an import of the pilot's runs; one asked for meanwhile ends it.
func (s *Import) look(ctx context.Context, u simbrief.User) {
	ctx, cancel := context.WithTimeout(ctx, importWait)
	defer cancel()

	s.mu.Lock()

	// Also while an import has s.cancel set, but not s.turn yet, see take.
	taken := s.cancel != nil || !s.turn.TryLock()
	if !taken {
		s.endLook = cancel
	}
	s.mu.Unlock()

	if taken {
		return
	}

	defer s.turn.Unlock()

	// Before it is asked, should the app end meanwhile.
	s.seen.use(s.appDir, s.log, func(r *seenRecord) bool {
		r.Asked, r.Hold, r.Unknown = s.clock().Unix(), 0, ""

		return true
	})

	plan, err := s.latest(ctx, u)

	switch {
	case errors.Is(ctx.Err(), context.Canceled):
		return
	case err == nil:
		err = s.consider(ctx, plan, u)
	case errors.Is(err, simbrief.ErrNoPlan):
		err = nil
	}

	s.lookedAt(u, err)
}

// consider imports plan, the latest of u, if it is new: made after the one
// seen last and after the pilot last saved a route, and not left out, see
// leftOut. One that isn't imported is seen then, but for one that waits, so
// that the next look finds it again: see importNew, or, the error to tell,
// for SkyDemon's Routes folder or a file that can't be read or written.
func (s *Import) consider(ctx context.Context, plan *simbrief.Plan, u simbrief.User) error {
	seen := s.seen.use(s.appDir, s.log, nil)
	if plan.Generated.IsZero() || seen.User == u.Key() && plan.Generated.Unix() <= seen.Generated {
		return nil
	}

	why := s.leftOut(plan, seen.Sent)
	if why == "" {
		dir, err := s.routesFolder()
		if err != nil {
			return fmt.Errorf("%w (%w)", importError(noFolderText), err)
		}

		saved, err := simbrief.NewestRoute(dir, RecordFile(s.appDir),
			s.clock().Add(simbrief.ClockSkew))
		if err != nil {
			return importError(s.saveFailedText(err, dir))
		}

		if !saved.After(plan.Generated) {
			return s.importNew(ctx, dir, plan, u)
		}

		why = "a route was saved in SkyDemon since"
	}

	if why == ownWhy {
		s.tell(&balloon.Balloon{Title: ownTitle, Text: fmt.Sprintf(ownText, plan.Name())},
			s.importedSince())
	}

	s.noteSeen(plan, u, false)
	s.log.Printf(
		"simbrief: new plan %s %s not imported: %s",
		cmp.Or(plan.ID, "-"),
		plan.Name(),
		why,
	)

	return nil
}

// leftOut is why plan isn't imported by itself, whatever the pilot saved,
// "" for none: made long ago, see simbrief.Plan.Stale, or it doesn't say
// when, or from one of sent, the pilot's own routes.
func (s *Import) leftOut(plan *simbrief.Plan, sent []sentRoute) string {
	switch {
	case plan.Generated.IsZero() || plan.Stale(s.clock()):
		return "it is more than 12 hours old"
	case slices.ContainsFunc(sent, func(r sentRoute) bool { return r.made(plan) }):
		return ownWhy
	}

	return ""
}

// importNew imports plan of u into dir, as an import of the pilot's does,
// and tells so: the error is why it couldn't. Where the aircraft took off,
// or that was turned off, since SimBrief was asked, it doesn't, nor while
// the aircraft stands elsewhere than at the plan's departure, see awayNM:
// likely ready for another flight, whose route the plan would take from
// the avionics.
func (s *Import) importNew(
	ctx context.Context, dir string, plan *simbrief.Plan, u simbrief.User,
) error {
	if !s.auto.Load() || s.flying() {
		return nil
	}

	if _, away := s.awayNM(plan); away {
		text := fmt.Sprintf("simbrief: new plan %s %s waits: the aircraft is on the ground, but "+
			"not at its departure", cmp.Or(plan.ID, "-"), plan.Name())
		if s.fails.waits.Changed(text) {
			s.log.Print(text)
		}

		return nil
	}

	out := s.save(ctx, dir, plan)
	if out.isErr {
		return importError(out.text)
	}

	s.log.Printf("simbrief: new plan %s as read: %s", cmp.Or(plan.ID, "-"), cmp.Or(plan.Read, "-"))
	s.noteSeen(plan, u, true)

	// Where the pilot's changes are is news also after another import.
	since := s.importedSince()

	b := &balloon.Balloon{Title: newTitle, Text: newPlanText(plan, out.kept, out.urgent)}
	if out.opens {
		b.Show = s.Open
	}

	s.tell(b, func() bool { return out.kept == "" && since() })

	return nil
}

// newPlanText is a balloon's of plan, imported by itself, with kept, see
// outcome, and as many of notes as fit, which the log all has.
func newPlanText(plan *simbrief.Plan, kept string, notes urgent) string {
	text := fmt.Sprintf(newText, plan.Name(), simbrief.FileName) + kept
	for _, note := range notes {
		if len(text)+len(note) < balloon.MaxText {
			text += note
		}
	}

	return text
}

// importedSince reports whether a plan was imported since now: what is
// told of a look, but not shown yet, is over then, as e.g. the route it
// says stays is replaced, or what kept plans from being saved is mended.
func (s *Import) importedSince() func() bool {
	saves := s.saves.Load()

	return func() bool { return s.saves.Load() != saves }
}

// lookFails is what is kept of looks that failed: whether the last did,
// why, for the log, what the pilot was told last, and how long none
// follows, which only Run's goroutine has; and what the log said last of a
// plan that waits, see importNew.
type lookFails struct {
	now              atomic.Bool
	why, told, waits report.Changes
	wait             time.Duration
}

// refused reports whether err is SimBrief refusing the request or its
// user, or asking to wait as long.
func refused(err error) bool {
	hold, ok := errors.AsType[*simbrief.HoldError](err)

	return errors.Is(err, simbrief.ErrRefused) || errors.Is(err, simbrief.ErrUnknownUser) ||
		ok && hold.For >= simbrief.RefusedFor
}

// lookedAt notes how long no look follows one for u that ended with err,
// nil for one that got through: lookEvery, and twice as long after each
// further failure, to maxHold, or idleEvery where the plan couldn't be
// saved; and as long as SimBrief asks for, see noteHold. The log says why
// as that changes; the pilot is told once, of what a look by itself won't
// mend: a plan that can't be saved, or a refusal.
func (s *Import) lookedAt(u simbrief.User, err error) {
	s.fails.now.Store(err != nil)

	if err == nil {
		s.fails.wait = 0

		if s.fails.why.Changed("") {
			s.log.Print("simbrief: looking for new plans works again")
		}

		return
	}

	text, tell, most := FetchFailedText(err), refused(err), maxHold

	same := text
	if why, ok := errors.AsType[importError](err); ok {
		text, tell, most = string(why), true, idleEvery
		same = unnumbered(text)
	}

	s.fails.wait = min(max(s.fails.wait+s.fails.wait, lookEvery), most)
	wait := max(s.noteHold(u, err), s.fails.wait)

	if s.fails.why.Changed(same) {
		s.log.Printf("simbrief: looking for a new plan: %v; not again for %s", err, wait)
	}

	if tell && s.fails.told.Changed(same) {
		since := s.importedSince()
		s.tell(&balloon.Balloon{Title: failedTitle, Text: text, Warning: true}, func() bool {
			return !s.fails.now.Load() || !s.auto.Load() || since()
		})
	}
}

// unnumbered is text without its digits, to compare it: the error of a
// file that couldn't be written names the new file it was written to, of
// another number at each try, see fileio.Write.
func unnumbered(text string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsDigit(r) {
			return -1
		}

		return r
	}, text)
}
