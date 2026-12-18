package simbriefimport

import (
	"log"
	"slices"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// simbriefSeenFile, in appDir, notes the SimBrief plan seen last, by the
// import or the watch: the watch imports only a plan newer. It also notes
// the routes Plan in SimBrief sent lately, see sentRoute.
const simbriefSeenFile = "simbrief-seen.json"

// seenPlan is the plan seen last, as simbriefSeenFile holds it: SimBrief's
// ID of it and when SimBrief made it, in Unix time, 0 for not known, and
// the user's whose it is, see simbrief.User.Key, "" for not known, so
// that a user changed while SkyDemonConnect didn't run counts as changed.
// The file of an earlier version may also hold "kept", whether the pilot
// was told that simbrief.FileName keeps their changes, which is no longer
// told by itself: it is left out as read.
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

// sentRoute is a route SimBrief's dispatch page opened with, by Plan in
// SimBrief, see Import.noteSent: the departure and the destination
// the page was given, ICAO codes, "" for none, when it opened, in Unix
// time, and the key of the SimBrief user set up then, "" for none, which
// counts for any. A plan SimBrief made of it isn't imported by itself,
// see Import.fromRoute; Left, in Unix time, 0 for none, is from when the
// last plan left in SimBrief of it renews it, see leftFrom. Kept in
// simbriefSeenFile, it holds after a restart, as the first look would
// import the plan otherwise.
type sentRoute struct {
	Departure   string `json:"departure"`
	Destination string `json:"destination"`
	Opened      int64  `json:"opened"`
	Left        int64  `json:"left,omitempty"`
	User        string `json:"user,omitempty"`
}

// since is when r's window starts, see madeFrom, and from when it is
// kept, see seenPlans.noteSent: as the page opened, or as renewed by a
// plan left of it, see leftFrom, the later.
func (r sentRoute) since() time.Time { return time.Unix(max(r.Opened, r.Left), 0) }

// seenRecord is what simbriefSeenFile holds: the plan seen last, whether
// it was left in SimBrief as made from a route sent, Own, and the routes
// sent, oldest first, see sentRoute. The file of an earlier version holds
// the plan alone, and reads so; an earlier version reads the plan of this
// one's, and leaves out the rest.
type seenRecord struct {
	seenPlan

	Own  bool        `json:"own,omitempty"`
	Sent []sentRoute `json:"sent,omitempty"`
}

// How long a route sent is kept, and how many at most, see
// seenPlans.noteSent: one is kept as long as a plan made from it may be
// looked at, made within sentFor after its window starts, see
// sentRoute.since, and imported by itself up to maxPlannedAhead after it
// was made, and clockSkew; of more than maxSent, e.g. as the pilot taps
// Plan in SimBrief again and again, those used longest ago go, a route
// renewed counting as used then.
const (
	sentKept = sentFor + maxPlannedAhead + clockSkew
	maxSent  = 20
)

// seenPlans keeps the plan seen last, and the routes sent, see last,
// note and noteSent, in simbriefSeenFile, see appRecord: where the file
// is there but can't be read now, what is noted meanwhile is kept, and
// added to the file's once it can, see seenRecord.merged; until then the
// file isn't written. Its zero value is ready.
type seenPlans struct {
	file appRecord[seenRecord]

	mu sync.Mutex
	// told: the pilot was told that the file can't be read, see tell.
	told bool
}

// about is simbriefSeenFile's name and the log's texts of it.
func (seenRecord) about() recordAbout {
	return recordAbout{
		name: simbriefSeenFile,
		unread: "simbrief: the plan seen last and the routes sent can't be read now, so no " +
			"plan is imported by itself until they can: %v",
		again: "simbrief: the plan seen last and the routes sent can be read again, " +
			"with what was noted meanwhile",
		anew:   "simbrief: %s can't be read, so the plan seen last is noted anew: %v",
		failed: "simbrief: couldn't note the plan seen last: %v",
	}
}

// merged is file, simbriefSeenFile's record, read, with what was noted
// before, noted: its plan unless one was noted, and its routes sent
// before those noted, at most maxSent. The zero plan is none: a plan
// seen, of a user's key, never is, and a file noted with the routes sent
// alone holds it.
func (file seenRecord) merged(noted seenRecord) seenRecord {
	out := seenRecord{seenPlan: file.seenPlan, Own: file.Own, Sent: nil}
	if noted.seenPlan != (seenPlan{}) {
		out.seenPlan, out.Own = noted.seenPlan, noted.Own
	}

	sent := slices.Concat(file.Sent, noted.Sent)
	out.Sent = sent[max(0, len(sent)-maxSent):]

	return out
}

// flush writes what was noted while simbriefSeenFile in dir couldn't be
// read, with what it holds, if it can be now, see load: as the app ends.
func (p *seenPlans) flush(dir string, l *log.Logger) { p.file.flush(dir, l) }

// isRead reports whether simbriefSeenFile was read, see load.
func (p *seenPlans) isRead() bool { return p.file.isRead() }

// tell reports whether the pilot is to be told that simbriefSeenFile
// can't be read, see Import.tellUnread: once.
func (p *seenPlans) tell() bool {
	p.mu.Lock()
	defer p.mu.Unlock()

	told := p.told
	p.told = true

	return !told
}

// last is the plan seen last, and whether there is one: noted since the
// app started, else of simbriefSeenFile in dir, see load.
func (p *seenPlans) last(dir string, l *log.Logger) (seenPlan, bool) {
	seen := p.file.get(dir, l).seenPlan

	return seen, seen != (seenPlan{})
}

// leftLast reports whether seen is the plan seen last, left in SimBrief
// as made from the route sent, see Import.leaveOwn.
func (p *seenPlans) leftLast(seen seenPlan, dir string, l *log.Logger) bool {
	r := p.file.get(dir, l)

	return r.Own && seen != (seenPlan{}) && r.seenPlan == seen
}

// sentRoutes are the routes sent, oldest first, see last.
func (p *seenPlans) sentRoutes(dir string, l *log.Logger) []sentRoute {
	return slices.Clone(p.file.get(dir, l).Sent)
}

// load reads simbriefSeenFile in dir once, and reports whether it was,
// see appRecord.load: what was noted meanwhile stays, as the newest, and
// is written.
func (p *seenPlans) load(dir string, l *log.Logger) bool { return p.file.load(dir, l) }

// note notes seen as the plan seen last, left in SimBrief with own, also
// in simbriefSeenFile in dir, unless "", for the next start, with the
// routes sent, see appRecord.change.
func (p *seenPlans) note(seen seenPlan, own bool, dir string, l *log.Logger) {
	p.file.change(dir, l, func(r *seenRecord) bool {
		r.seenPlan, r.Own = seen, own

		return true
	})
}

// renew renews sent, one of the routes sent, from left on, see leftFrom,
// unless renewed later already, as the one used last, and writes it, as
// note does: nothing for a route no longer kept.
func (p *seenPlans) renew(sent sentRoute, left time.Time, dir string, l *log.Logger) {
	p.file.change(dir, l, func(r *seenRecord) bool {
		i := slices.Index(r.Sent, sent)
		if i < 0 {
			return false
		}

		sent.Left = max(sent.Left, left.Unix())
		r.Sent = append(slices.Delete(slices.Clone(r.Sent), i, i+1), sent)

		return true
	})
}

// forgetSent drops the routes sent that drop reports, and writes it, as
// note does, calling dropped with each. Where simbriefSeenFile can't be
// read now, those of the file are dropped once it can be, see
// appRecord.changeAgain, and dropped called then: else they would come
// back with it.
func (p *seenPlans) forgetSent(
	drop func(sentRoute) bool,
	dropped func(sentRoute),
	dir string,
	l *log.Logger,
) {
	forget := func(r *seenRecord) bool {
		var gone []sentRoute

		kept := slices.DeleteFunc(slices.Clone(r.Sent), func(sent sentRoute) bool {
			if drop(sent) {
				gone = append(gone, sent)

				return true
			}

			return false
		})

		if len(gone) == 0 {
			return false
		}

		r.Sent = kept

		for _, sent := range gone {
			dropped(sent)
		}

		return true
	}

	p.file.changeAgain(dir, l, forget, forget)
}

// noteSent notes sent as the newest route sent, see sentRoute, at now,
// as note does, with the plan seen last: those sent more than sentKept
// before now go, and of more than maxSent the oldest.
func (p *seenPlans) noteSent(sent sentRoute, now time.Time, dir string, l *log.Logger) {
	p.file.change(dir, l, func(r *seenRecord) bool {
		kept := slices.DeleteFunc(slices.Clone(r.Sent), func(r sentRoute) bool {
			return now.Sub(r.since()) > sentKept
		})
		kept = append(kept, sent)
		r.Sent = kept[max(0, len(kept)-maxSent):]

		return true
	})
}
