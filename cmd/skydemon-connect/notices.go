package main

import (
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// balloonQueue holds the balloons for the tray to show, see
// tray.Options.Balloons, in the order given, one per title: one not shown
// yet gives way to a newer one of its title, in its place, so that each
// producer's latest waits, never one of another's. Its producers are the
// openAIP namer, which tells once that openAIP refused the key, and the
// SimBrief import by itself, which tells of each plan.
type balloonQueue struct {
	mu sync.Mutex
	bs []*tray.Balloon
}

// add holds b, unless nil, after those not shown yet, in place of the
// one of its title.
func (q *balloonQueue) add(b *tray.Balloon) {
	if q == nil || b == nil {
		return
	}

	q.mu.Lock()
	defer q.mu.Unlock()

	for i, held := range q.bs {
		if held.Title == b.Title {
			q.bs[i] = b

			return
		}
	}

	q.bs = append(q.bs, b)
}

// take is the first balloon held, nil for none, once.
func (q *balloonQueue) take() *tray.Balloon {
	if q == nil {
		return nil
	}

	q.mu.Lock()
	defer q.mu.Unlock()

	if len(q.bs) == 0 {
		return nil
	}

	b := q.bs[0]
	q.bs = q.bs[1:]

	return b
}
