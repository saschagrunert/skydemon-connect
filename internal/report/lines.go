package report

import (
	"log"
	"sync"
)

// Lines are lines for the log, said under a caller's lock and written
// outside it, in the order said: a slow log then holds up no one who
// takes that lock. Once every Write returned, each line said before its
// Write is in the log. Use NewLines. It is safe for concurrent use.
type Lines struct {
	log *log.Logger
	// queue holds the lines said until whoever holds logMu writes them.
	queue []string
	mu    sync.Mutex
	// logMu is held while writing the queue, so that the lines go out in
	// order. It is never waited for: a slow write of one line holds up
	// neither a caller with nothing to log nor one with another line.
	logMu sync.Mutex
}

// NewLines returns Lines written to l.
func NewLines(l *log.Logger) *Lines { return &Lines{log: l} }

// Say queues line, "" for none, for the next Write.
func (q *Lines) Say(line string) {
	if line == "" {
		return
	}

	q.mu.Lock()
	defer q.mu.Unlock()

	q.queue = append(q.queue, line)
}

// Write writes the lines said, unless another goroutine is writing: that
// one then writes those said meanwhile too, as it looks again after
// letting go of logMu.
func (q *Lines) Write() {
	for q.said() && q.logMu.TryLock() {
		q.mu.Lock()
		lines := q.queue
		q.queue = nil
		q.mu.Unlock()

		for _, l := range lines {
			q.log.Print(l)
		}

		q.logMu.Unlock()
	}
}

// said reports whether there are lines to write.
func (q *Lines) said() bool {
	q.mu.Lock()
	defer q.mu.Unlock()

	return len(q.queue) > 0
}
