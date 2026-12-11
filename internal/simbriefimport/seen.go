package simbriefimport

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"path/filepath"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// simbriefSeenFile, in appDir, notes the SimBrief plan seen last, by the
// import or the watch: the watch imports only a plan newer.
const simbriefSeenFile = "simbrief-seen.json"

// seenPlan is the plan seen last, as simbriefSeenFile holds it: SimBrief's
// ID of it and when SimBrief made it, in Unix time, 0 for not known, and
// the user's whose it is, see simbrief.User.Key, "" for not known, so
// that a user changed while SkyDemonConnect didn't run counts as changed.
// Kept: the pilot was told that simbrief.FileName keeps their changes to
// it, see Import.tellKept, also before a restart; never set but
// in the file, and in what last gives, see plan.
type seenPlan struct {
	ID        string `json:"id"`
	Generated int64  `json:"generated"`
	User      string `json:"user,omitempty"`
	Kept      bool   `json:"kept,omitempty"`
}

// plan is p without Kept, which tells no plan from another.
func (p seenPlan) plan() seenPlan {
	p.Kept = false

	return p
}

// seenOf is plan of u, the user, as simbriefSeenFile notes it.
func seenOf(plan *simbrief.Plan, u simbrief.User) seenPlan {
	out := seenPlan{ID: plan.ID, Generated: 0, User: u.Key()}
	if !plan.Generated.IsZero() {
		out.Generated = plan.Generated.Unix()
	}

	return out
}

// seenPlans keeps the plan seen last, see last and note.
type seenPlans struct {
	mu sync.Mutex
	// seen is the plan seen last, nil for none, once read.
	seen *seenPlan
	read bool
}

// last is the plan seen last, and whether there is one: noted since the
// app started, else of simbriefSeenFile in dir, read once, l logging why
// it can't be; none without the file, as at the first start, or for one
// that can't be read.
func (p *seenPlans) last(dir string, l *log.Logger) (seenPlan, bool) {
	p.mu.Lock()
	seen, read := p.seen, p.read
	p.mu.Unlock()

	switch {
	case read:
		return derefSeen(seen)
	case dir == "":
		return seenPlan{}, false
	}

	path := filepath.Join(dir, simbriefSeenFile)
	text, err := userfolders.ReadAppFile(path)

	var plan seenPlan

	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		l.Printf("simbrief: %v", err)
	case json.Unmarshal([]byte(text), &plan) != nil:
		l.Printf("simbrief: %s can't be read, so the plan seen last is noted anew", path)
	default:
		seen = &plan
	}

	p.mu.Lock()
	if !p.read {
		p.seen, p.read = seen, true
	}
	p.mu.Unlock()

	return derefSeen(seen)
}

// derefSeen is *seen, and whether seen isn't nil.
func derefSeen(seen *seenPlan) (seenPlan, bool) {
	if seen == nil {
		return seenPlan{}, false
	}

	return *seen, true
}

// note notes seen as the plan seen last, also in simbriefSeenFile in
// dir, unless "", for the next start, l logging why it can't.
func (p *seenPlans) note(seen seenPlan, dir string, l *log.Logger) {
	p.mu.Lock()
	p.seen, p.read = &seen, true
	p.mu.Unlock()

	if dir == "" {
		return
	}

	b, err := json.Marshal(seen)
	if err == nil {
		err = userfolders.WriteAppFile(dir, simbriefSeenFile, string(b)+"\r\n")
	}

	if err != nil {
		l.Printf("simbrief: couldn't note the plan seen last: %v", err)
	}
}
