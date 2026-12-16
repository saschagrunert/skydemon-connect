package simbriefimport

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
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
// note and noteSent. Where simbriefSeenFile is there but can't be read
// now, what is noted meanwhile is kept, and added to the file's once it
// can, see load; until then the file isn't written.
type seenPlans struct {
	// writing is held while simbriefSeenFile is written, so that the
	// last written holds what was noted last: each writes what mu holds
	// as it starts.
	writing sync.Mutex

	mu sync.Mutex
	// seen is the plan seen last, nil for none, and own whether it was
	// left in SimBrief; sent are the routes sent, oldest first: the
	// file's too once read, and unsaved whether they were noted before.
	seen    *seenPlan
	own     bool
	sent    []sentRoute
	read    bool
	unsaved bool
	// unread is why the file can't be read now, "" for read, logged as it
	// changes; told: the pilot was told, see tell.
	unread report.Changes
	told   bool
}

// flush writes what was noted while simbriefSeenFile in dir couldn't be
// read, with what it holds, if it can be now, see load: as the app ends.
func (p *seenPlans) flush(dir string, l *log.Logger) {
	p.mu.Lock()
	unsaved := p.unsaved
	p.mu.Unlock()

	if unsaved {
		p.load(dir, l)
	}
}

// isRead reports whether simbriefSeenFile was read, see load.
func (p *seenPlans) isRead() bool {
	p.mu.Lock()
	defer p.mu.Unlock()

	return p.read
}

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
	p.load(dir, l)

	p.mu.Lock()
	defer p.mu.Unlock()

	return derefSeen(p.seen)
}

// leftLast reports whether seen is the plan seen last, left in SimBrief
// as made from the route sent, see Import.leaveOwn.
func (p *seenPlans) leftLast(seen seenPlan, dir string, l *log.Logger) bool {
	p.load(dir, l)

	p.mu.Lock()
	defer p.mu.Unlock()

	return p.own && p.seen != nil && *p.seen == seen
}

// sentRoutes are the routes sent, oldest first, see last.
func (p *seenPlans) sentRoutes(dir string, l *log.Logger) []sentRoute {
	p.load(dir, l)

	p.mu.Lock()
	defer p.mu.Unlock()

	return slices.Clone(p.sent)
}

// load reads simbriefSeenFile in dir once, and reports whether it was:
// nothing without the file, as at the first start, nor without dir, or
// for one that is none, corrupt, too big or a folder, which l logs, noted
// anew. What was noted meanwhile stays, as the newest. Where the file is
// there but can't be read now, e.g. while another program has it open,
// also when tried again for about a second, l logs that, once, and it is
// read again next time, those noted meanwhile then added and written.
func (p *seenPlans) load(dir string, l *log.Logger) bool {
	p.mu.Lock()
	read := p.read
	p.mu.Unlock()

	if read {
		return true
	}

	record, err := readSeen(dir, l)
	if err != nil {
		if p.unread.Changed(err.Error()) {
			l.Printf("simbrief: the plan seen last and the routes sent can't be read now, so no "+
				"plan is imported by itself until they can: %v", err)
		}

		return false
	}

	p.unread.Changed("")

	if p.merge(&record) {
		p.save(dir, l)
	}

	return true
}

// readSeen is what simbriefSeenFile in dir holds, see load: none without
// the file or dir, or for one that is none, which l logs; the error is
// why it can't be read now.
func readSeen(dir string, l *log.Logger) (seenRecord, error) {
	if dir == "" {
		return seenRecord{}, nil
	}

	var record seenRecord

	path := filepath.Join(dir, simbriefSeenFile)
	text, err := userfolders.ReadAppFileWhileInUse(path, userfolders.MaxAppFile)

	switch {
	case err == nil:
		err = json.Unmarshal([]byte(text), &record)
	case errors.Is(err, fs.ErrNotExist):
		return seenRecord{}, nil
	case !errors.Is(err, fileio.ErrTooBig) && fileio.IsFolder(path) != nil:
		return seenRecord{}, err //nolint:wrapcheck // the read's, which names the file
	}

	if err != nil {
		l.Printf("simbrief: %s can't be read, so the plan seen last is noted anew: %v", path, err)

		record = seenRecord{}
	}

	return record, nil
}

// merge takes record as the file's, read: its plan unless one was noted
// since the app started, and its routes sent before those noted since, at
// most maxSent. It reports whether any was noted since, which is to be
// written. Read already, by another load, it takes nothing.
func (p *seenPlans) merge(record *seenRecord) bool {
	p.mu.Lock()
	defer p.mu.Unlock()

	if p.read {
		return false
	}

	// A file noted with the routes sent alone holds the zero plan.
	if seen := record.seenPlan; p.seen == nil && seen != (seenPlan{}) {
		p.seen, p.own = &seen, record.Own
	}

	sent := slices.Concat(record.Sent, p.sent)
	p.sent = sent[max(0, len(sent)-maxSent):]

	unsaved := p.unsaved
	p.read, p.unsaved = true, false

	return unsaved
}

// record is what is noted, as simbriefSeenFile holds it: the zero plan
// without a plan seen.
func (p *seenPlans) record() seenRecord {
	p.mu.Lock()
	defer p.mu.Unlock()

	record := seenRecord{seenPlan: seenPlan{}, Own: p.own, Sent: slices.Clone(p.sent)}
	if p.seen != nil {
		record.seenPlan = *p.seen
	}

	return record
}

// derefSeen is *seen, and whether seen isn't nil.
func derefSeen(seen *seenPlan) (seenPlan, bool) {
	if seen == nil {
		return seenPlan{}, false
	}

	return *seen, true
}

// note notes seen as the plan seen last, left in SimBrief with own, also
// in simbriefSeenFile in dir, unless "", for the next start, with the
// route sent, see change.
func (p *seenPlans) note(seen seenPlan, own bool, dir string, l *log.Logger) {
	p.change(dir, l, func() bool {
		p.seen, p.own = &seen, own

		return true
	})
}

// renew renews sent, one of the routes sent, from left on, see leftFrom,
// unless renewed later already, as the one used last, and writes it, as
// note does: nothing for a route no longer kept.
func (p *seenPlans) renew(sent sentRoute, left time.Time, dir string, l *log.Logger) {
	p.change(dir, l, func() bool {
		i := slices.Index(p.sent, sent)
		if i < 0 {
			return false
		}

		sent.Left = max(sent.Left, left.Unix())
		p.sent = append(slices.Delete(slices.Clone(p.sent), i, i+1), sent)

		return true
	})
}

// noteSent notes sent as the newest route sent, see sentRoute, at now,
// as note does, with the plan seen last: those sent more than sentKept
// before now go, and of more than maxSent the oldest.
func (p *seenPlans) noteSent(sent sentRoute, now time.Time, dir string, l *log.Logger) {
	p.change(dir, l, func() bool {
		kept := slices.DeleteFunc(slices.Clone(p.sent), func(r sentRoute) bool {
			return now.Sub(r.since()) > sentKept
		})
		kept = append(kept, sent)
		p.sent = kept[max(0, len(kept)-maxSent):]

		return true
	})
}

// change calls noting, with mu held, which notes something, or reports
// that it didn't, and writes it, see save: once simbriefSeenFile was
// read, else with what the file holds once it can be, see load.
func (p *seenPlans) change(dir string, l *log.Logger, noting func() bool) {
	p.load(dir, l)

	p.mu.Lock()

	noted, read := noting(), p.read
	p.unsaved = p.unsaved || noted && !read
	p.mu.Unlock()

	if noted && read {
		p.save(dir, l)
	}
}

// save writes what is noted into simbriefSeenFile in dir, unless "", l
// logging why it can't: the plan seen last and the routes sent, see
// record.
func (p *seenPlans) save(dir string, l *log.Logger) {
	if dir == "" {
		return
	}

	p.writing.Lock()
	defer p.writing.Unlock()

	b, err := json.Marshal(p.record())
	if err == nil {
		err = userfolders.WriteAppFile(dir, simbriefSeenFile, string(b)+"\r\n")
	}

	if err != nil {
		l.Printf("simbrief: couldn't note the plan seen last: %v", err)
	}
}
