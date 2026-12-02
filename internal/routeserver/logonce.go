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
