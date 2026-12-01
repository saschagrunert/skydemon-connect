package diskcache

import "sync"

// Loads lets one goroutine at a time load a key's file, e.g. a large
// country's, tens of MB to unpack and decode: another that asks for the
// same key meanwhile, e.g. for a newer route, waits for it and then finds
// it loaded, rather than loading it as well. Other keys don't wait. The
// zero value is ready.
type Loads[K comparable] struct {
	mu sync.Mutex
	// loading are the keys being loaded, each with its lock.
	loading map[K]*keyLoad
}

// keyLoad is a key's lock, and how many goroutines hold or wait for it.
// The lock is a channel of one, held while it holds a value: waiting for
// it blocks durably, as testing/synctest needs, which a mutex doesn't.
type keyLoad struct {
	held    chan struct{}
	holders int
}

// Lock waits until no other goroutine loads key, and returns the unlock
// to call once it has loaded it.
func (l *Loads[K]) Lock(key K) func() {
	l.mu.Lock()

	if l.loading == nil {
		l.loading = map[K]*keyLoad{}
	}

	lock := l.loading[key]
	if lock == nil {
		lock = &keyLoad{held: make(chan struct{}, 1), holders: 0}
		l.loading[key] = lock
	}

	lock.holders++
	l.mu.Unlock()

	lock.held <- struct{}{}

	return func() {
		<-lock.held

		l.mu.Lock()
		defer l.mu.Unlock()

		lock.holders--
		if lock.holders == 0 {
			delete(l.loading, key)
		}
	}
}
