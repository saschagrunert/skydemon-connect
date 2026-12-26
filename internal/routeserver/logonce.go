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
	answerLogs toldLog
	// otherPlugin is whether another plugin was logged.
	otherPlugin bool
	// efbSetup is what the EFB's cockpit set-up does, with its flight,
	// efbFlight that flight, efbLeg and efbGPS the leg its pilot log
	// flies and the GPS's waypoints it reads, each with its flight,
	// pluginSetup what the route plugin's cockpit set-up does and
	// pluginDone what it did, pluginFailed the route it failed to load,
	// pluginTooMany the one of too many points for it, pluginRoute what
	// it did with its route, see RouteStateParam, pluginPlan whether the
	// avionics' flight plan is another, see PlanParam, efbFreqs and
	// pluginFreqs the departure's frequencies each set-up looked up,
	// sumsFrom, sumsTo and sumsAlternate the runway of each airfield the
	// distances were worked out for, with its verdict, see logSums, and
	// efbStart and pluginStart why each script didn't start, see
	// ScriptErrorPath, as last logged: see changed.
	efbSetup      toldLog
	efbFlight     toldLog
	efbLeg        toldLog
	efbGPS        toldLog
	pluginSetup   toldLog
	pluginDone    toldLog
	pluginFailed  toldLog
	pluginTooMany toldLog
	pluginRoute   toldLog
	pluginPlan    toldLog
	efbFreqs      toldLog
	pluginFreqs   toldLog
	sumsFrom      toldLog
	sumsTo        toldLog
	sumsAlternate toldLog
	efbStart      toldLog
	pluginStart   toldLog
	// notes counts the lines of each client's notes logged, and of its
	// errors apart from them, see noteTaken.
	notes map[string]*toldLog
	// efbAt is when the EFB app asked last, zero before; efbSilent is set
	// once it was logged that it hasn't for a while, and efbPauses counts
	// those lines and those that it asks again: see efbAsked and efbQuiet.
	efbAt     time.Time
	efbSilent bool
	efbPauses toldLog
}

// toldLog is what a plugin told of itself as last logged, "" after a
// request without, how often it was logged since since, and whether it
// was said since that it no longer is: see changed. It also counts other
// lines against their cap alone, without last, e.g. answerLogs and
// efbPauses: see take.
type toldLog struct {
	last   string
	count  int
	since  time.Time
	capped bool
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

// wasServed reports whether the route of ID id is the one served to client
// last, see servedFirst.
func (o *logOnce) wasServed(client, id string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()

	return id != "" && o.served[client] == id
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
// time, at now, of the first maxLogged of those within setupLogWindow,
// and notes it once logged, so that the answer at the end of a spell
// past those is logged then. A route just logged as served, see
// servedFirst, e.g. its first, is noted, but not logged again. The first
// change past those returns until, when they are logged again, else
// zero, see toldLog.take.
func (o *logOnce) answerChanged(
	client, none string,
	served bool,
	now time.Time,
	maxLogged int,
) (bool, time.Time) {
	o.mu.Lock()
	defer o.mu.Unlock()

	last, asked := o.answered[client]
	if served || none == last || !asked && none == "" {
		o.answered[client] = none

		return false, time.Time{}
	}

	logIt, until := o.answerLogs.take(now, maxLogged)
	if logIt {
		o.answered[client] = none
	}

	return logIt, until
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

// lastOf is what told keeps as last logged, "" for nothing, e.g. after a
// request without, as a plugin starts over: see changed.
func (o *logOnce) lastOf(told *toldLog) string {
	o.mu.Lock()
	defer o.mu.Unlock()

	return told.last
}

// changed reports whether a plugin tells value, of what told keeps, for
// the first time since it told another, at now, of the first
// maxSetupStates within setupLogWindow, and notes it: "" is never
// logged, but logs the same value again after it, e.g. in the next
// flight. The first change past those returns until, when they are
// logged again, else zero, so that the log says once why they stop.
func (o *logOnce) changed(told *toldLog, value string, now time.Time) (bool, time.Time) {
	o.mu.Lock()
	defer o.mu.Unlock()

	if value == "" {
		told.last = ""

		return false, time.Time{}
	}

	if value == told.last {
		return false, time.Time{}
	}

	logIt, until := told.take(now, maxSetupStates)
	if logIt {
		told.last = value
	}

	return logIt, until
}

// take reports whether told may log a line at now, of the first
// maxLogged within setupLogWindow, and counts it. The first past those
// returns until, when they are logged again, else zero.
func (t *toldLog) take(now time.Time, maxLogged int) (bool, time.Time) {
	if t.since.IsZero() || now.Sub(t.since) >= setupLogWindow {
		t.since, t.count, t.capped = now, 0, false
	}

	if t.count >= maxLogged {
		if t.capped {
			return false, time.Time{}
		}

		t.capped = true

		return false, t.since.Add(setupLogWindow)
	}

	t.count++

	return true, time.Time{}
}

// noteTaken reports whether a line of client's notes, see NotesParam,
// may be logged at now, see toldLog.take: each line is, also one the
// same as before, as the plugin sends each once.
func (o *logOnce) noteTaken(client string, now time.Time, maxLogged int) (bool, time.Time) {
	o.mu.Lock()
	defer o.mu.Unlock()

	if o.notes == nil {
		o.notes = map[string]*toldLog{}
	}

	told := o.notes[client]
	if told == nil {
		told = &toldLog{}
		o.notes[client] = told
	}

	return told.take(now, maxLogged)
}

// efbAsked notes that the EFB app asks at now, and returns how long it
// didn't before, 0 at first, and whether to log that it asks again: after
// quietFor or longer, always once efbQuiet logged that it stopped, else
// of the first maxLogged of those and of efbQuiet's within
// setupLogWindow. The first past those returns until, when they are
// logged again, else zero, see toldLog.take.
func (o *logOnce) efbAsked(
	now time.Time,
	quietFor time.Duration,
	maxLogged int,
) (time.Duration, bool, time.Time) {
	o.mu.Lock()
	defer o.mu.Unlock()

	last, silent := o.efbAt, o.efbSilent
	o.efbAt = now
	o.efbSilent = false

	if last.IsZero() {
		return 0, false, time.Time{}
	}

	gap := now.Sub(last)

	switch {
	case silent:
		return gap, true, time.Time{}
	case gap < quietFor:
		return gap, false, time.Time{}
	}

	logIt, until := o.efbPauses.take(now, maxLogged)

	return gap, logIt, until
}

// efbQuiet reports whether the EFB app, which asked, hasn't for quietFor
// or longer at now, for the first time since it asked, of the first
// maxLogged of those and of efbAsked's within setupLogWindow, with how
// long since. The first past those returns until, as efbAsked does.
func (o *logOnce) efbQuiet(
	now time.Time,
	quietFor time.Duration,
	maxLogged int,
) (time.Duration, bool, time.Time) {
	o.mu.Lock()
	defer o.mu.Unlock()

	gap := now.Sub(o.efbAt)
	if o.efbAt.IsZero() || o.efbSilent || gap < quietFor {
		return 0, false, time.Time{}
	}

	logIt, until := o.efbPauses.take(now, maxLogged)
	if !logIt {
		return 0, false, until
	}

	o.efbSilent = true

	return gap, true, time.Time{}
}
