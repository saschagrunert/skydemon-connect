package simbriefimport

import (
	"errors"
	"log"
	"os"
	"runtime"
	"slices"
	"sync"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// noticeHub is the app's notices as far as the import's tests need them,
// as the app's hub holds them: a notice in place of one of its key, none
// while another of its title and text is held that isn't stale, replies
// first, and the others told in a balloon only while MSFS isn't
// running, as they wait for the EFB app while it runs.
type noticeHub struct {
	log *log.Logger
	// running reports whether MSFS runs.
	running func() bool

	mu      sync.Mutex
	held    []*Notice
	replies []*tray.Balloon
}

// newNoticeHub is a hub of MSFS running as running tells, logging to l.
func newNoticeHub(running func() bool, l *log.Logger) *noticeHub {
	return &noticeHub{log: l, running: running}
}

// Add is Notices.Add.
func (h *noticeHub) Add(n *Notice) {
	if n.Reply {
		h.Reply(balloonOf(n))

		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	if n.Key != "" {
		h.held = slices.DeleteFunc(h.held, func(held *Notice) bool { return held.Key == n.Key })
	}

	if slices.ContainsFunc(h.held, func(held *Notice) bool {
		return held.Title == n.Title && held.Text == n.Text && (held.Stale == nil || !held.Stale())
	}) {
		return
	}

	h.held = append(h.held, n)
}

// Reply is Notices.Reply: in place of one of its title not shown yet.
func (h *noticeHub) Reply(b *tray.Balloon) {
	h.mu.Lock()
	defer h.mu.Unlock()

	same := func(r *tray.Balloon) bool { return r.Title == b.Title }
	if i := slices.IndexFunc(h.replies, same); i >= 0 {
		h.replies[i] = b

		return
	}

	h.replies = append(h.replies, b)
}

// waiting reports whether notices are held.
func (h *noticeHub) waiting() bool {
	h.mu.Lock()
	defer h.mu.Unlock()

	return len(h.held) > 0
}

// next is the tray's next balloon, nil for none: a reply first, then,
// while MSFS isn't running, the oldest notice held that isn't stale.
func (h *noticeHub) next() *tray.Balloon {
	h.mu.Lock()

	if len(h.replies) > 0 {
		b := h.replies[0]
		h.replies = h.replies[1:]
		h.mu.Unlock()

		return b
	}

	held := slices.Clone(h.held)
	h.mu.Unlock()

	var fresh []*Notice

	for _, n := range held {
		if n.Stale == nil || !n.Stale() {
			fresh = append(fresh, n)
		}
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	h.held = slices.DeleteFunc(h.held, func(n *Notice) bool { return !slices.Contains(fresh, n) })

	if len(h.held) == 0 || h.running() {
		return nil
	}

	n := h.held[0]
	h.held = h.held[1:]

	return balloonOf(n)
}

// balloonOf is n's balloon.
func balloonOf(n *Notice) *tray.Balloon {
	return &tray.Balloon{
		Title: n.Title, Text: prose.CutEllipsis(n.Text, tray.MaxBalloon-1), Warning: n.Warning,
		Show: n.Show,
	}
}

// errNoExplorer is the tests' Show's: no Explorer to show a file in.
var errNoExplorer = errors.New("no Explorer to show a file in")

// hubOf is s's notices, the tests' hub.
func hubOf(s *Import) *noticeHub {
	h, _ := s.notices.(*noticeHub)

	return h
}

// takeNotice takes the oldest notice notices, the tests' hub, holds, nil
// for none.
func takeNotice(notices Notices) *Notice {
	h, _ := notices.(*noticeHub)

	h.mu.Lock()
	defer h.mu.Unlock()

	if len(h.held) == 0 {
		return nil
	}

	n := h.held[0]
	h.held = h.held[1:]

	return n
}

// readOnly makes dir one this process can't write to, until the test
// ends; it skips where a mode can't do that: on Windows, whose folders
// it doesn't keep from writes, and as root, who writes anyway.
func readOnly(t *testing.T, dir string) {
	t.Helper()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("a folder's mode doesn't deny writes here")
	}

	err := os.Chmod(dir, 0o500) //nolint:gosec // a folder: read and list only
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) }) //nolint:gosec // a folder, as made
}
