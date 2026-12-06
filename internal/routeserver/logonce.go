package routeserver

import (
	"sync"
	"time"
)

// maxRefused is how many refused origins are logged.
const maxRefused = 5

// logOnce tells what the server logs once: each its first time, under a
// lock of its own.
type logOnce struct {
	mu sync.Mutex
	// served is the ID last served to each client, logged once.
	served map[string]string
	// refused are the origins logged as refused, maxRefused at most.
	refused map[string]bool
	// asked are the clients that asked.
	asked map[string]bool
	// answered is whether each client got a route last, "", or why not,
	// and answerLogs counts the changes logged: see answerChanged.
	answered   map[string]string
	answerLogs int
	// otherPlugin is whether another plugin was logged.
	otherPlugin bool
	// efbSetup is what the EFB's cockpit set-up does, with its flight,
	// efbFlight that flight, efbWidth its page's width, pluginSetup what
	// the route plugin's cockpit set-up does and pluginDone what it did,
	// as last logged: see changed.
	efbSetup    toldLog
	efbFlight   toldLog
	efbWidth    toldLog
	pluginSetup toldLog
	pluginDone  toldLog
	// efbAt is when the EFB app asked last, zero before; efbSilent is set
	// once it was logged that it hasn't for a while, and efbPauses counts
	// those lines and those that it asks again: see efbAsked and efbQuiet.
	efbAt     time.Time
	efbSilent bool
	efbPauses int
}

// toldLog is what a plugin told of itself as last logged, "" after a
// request without, and how often it was logged.
type toldLog struct {
	last  string
	count int
}

func newLogOnce() logOnce {
	return logOnce{
		served: map[string]string{}, refused: map[string]bool{}, asked: map[string]bool{},
		answered: map[string]string{},
	}
}

// servedFirst reports whether the route of ID id is new to client, and
// notes it.
func (o *logOnce) servedFirst(client, id string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()

	if o.served[client] == id {
		return false
	}

	o.served[client] = id

	return true
}

// refusedFirst reports whether origin is refused for the first time, of
// the first maxRefused, and notes it.
func (o *logOnce) refusedFirst(origin string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()

	if o.refused[origin] || len(o.refused) >= maxRefused {
		return false
	}

	o.refused[origin] = true

	return true
}

// askedFirst reports whether client asks for the first time, and notes it.
func (o *logOnce) askedFirst(client string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()

	if o.asked[client] {
		return false
	}

	o.asked[client] = true

	return true
}

// answerChanged reports whether client gets a route, with none "", or
// none, with why not, since it last got the other, or none for the first
// time, of the first maxLogged of those, and notes it. Its first route
// is logged as served, see servedFirst.
func (o *logOnce) answerChanged(client, none string, maxLogged int) bool {
	o.mu.Lock()
	defer o.mu.Unlock()

	last, asked := o.answered[client]
	o.answered[client] = none

	if none == last || !asked && none == "" || o.answerLogs >= maxLogged {
		return false
	}

	o.answerLogs++

	return true
}

// otherPluginFirst reports whether another plugin is told of for the
// first time, and notes it.
func (o *logOnce) otherPluginFirst() bool {
	o.mu.Lock()
	defer o.mu.Unlock()

	first := !o.otherPlugin
	o.otherPlugin = true

	return first
}

// changed reports whether a plugin tells value, of what told keeps, for
// the first time since it told another, of the first maxLogged, and notes
// it: "" is never logged, but logs the same value again after it, e.g.
// in the next flight.
func (o *logOnce) changed(told *toldLog, value string, maxLogged int) bool {
	o.mu.Lock()
	defer o.mu.Unlock()

	if value == "" {
		told.last = ""

		return false
	}

	if value == told.last || told.count >= maxLogged {
		return false
	}

	told.last = value
	told.count++

	return true
}

// efbAsked notes that the EFB app asks at now, and returns how long it
// didn't before, 0 at first, and whether to log that it asks again: after
// quietFor or longer, always once efbQuiet logged that it stopped, else
// of the first maxLogged of those and of efbQuiet's.
func (o *logOnce) efbAsked(
	now time.Time,
	quietFor time.Duration,
	maxLogged int,
) (time.Duration, bool) {
	o.mu.Lock()
	defer o.mu.Unlock()

	last, silent := o.efbAt, o.efbSilent
	o.efbAt = now
	o.efbSilent = false

	if last.IsZero() {
		return 0, false
	}

	gap := now.Sub(last)

	switch {
	case silent:
		return gap, true
	case gap < quietFor || o.efbPauses >= maxLogged:
		return gap, false
	}

	o.efbPauses++

	return gap, true
}

// efbQuiet reports whether the EFB app, which asked, hasn't for quietFor
// or longer at now, for the first time since it asked, of the first
// maxLogged of those and of efbAsked's, with how long since.
func (o *logOnce) efbQuiet(
	now time.Time,
	quietFor time.Duration,
	maxLogged int,
) (time.Duration, bool) {
	o.mu.Lock()
	defer o.mu.Unlock()

	gap := now.Sub(o.efbAt)
	if o.efbAt.IsZero() || o.efbSilent || gap < quietFor || o.efbPauses >= maxLogged {
		return 0, false
	}

	o.efbSilent = true
	o.efbPauses++

	return gap, true
}
