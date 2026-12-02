package main

import "sync"

// background runs the tray's work in the background, e.g. reading the
// route and starting the browser or writing a file, which may take a
// while, until closed as the app stops.
type background struct {
	mu     sync.Mutex
	work   sync.WaitGroup
	closed bool
}

// run runs work in the background: what it returns to tell, if anything,
// goes to report, with whether it is an error. Once closed, it does
// nothing.
func (b *background) run(work func() (string, bool), report func(text string, isErr bool)) {
	b.mu.Lock()
	defer b.mu.Unlock()

	if b.closed {
		return
	}

	b.work.Go(func() {
		if text, isErr := work(); text != "" {
			report(text, isErr)
		}
	})
}

// close runs no more work, and returns once the work running is done.
func (b *background) close() {
	b.mu.Lock()
	b.closed = true
	b.mu.Unlock()

	b.work.Wait()
}
