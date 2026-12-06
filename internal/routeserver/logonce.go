package routeserver

import "sync"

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
	// otherPlugin is whether another plugin was logged.
	otherPlugin bool
	// efbSetup is what the EFB's cockpit set-up does, efbWidth its page's
	// width, pluginSetup what the route plugin's cockpit set-up does and
	// pluginDone what it did, as last logged: see changed.
	efbSetup    toldLog
	efbWidth    toldLog
	pluginSetup toldLog
	pluginDone  toldLog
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
