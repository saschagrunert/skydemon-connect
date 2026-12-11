package main

import (
	"fmt"

	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// next is what the updates tell, nil for nothing, see noticeHub: the
// notes kept first, then the updater's, a reply where it answers Check
// for updates now; then, while MSFS runs, of a version a check not asked
// for downloaded, see downloadedText, for the EFB app only. All but the
// reply may greet, see notice.greets.
func (a *appUpdate) next() *notice {
	a.mu.Lock()

	var note *updateNote
	if len(a.notes) > 0 {
		note = &a.notes[0]
		a.notes = a.notes[1:]
	}

	a.mu.Unlock()

	switch {
	case note != nil:
		return &notice{
			title: tray.UpdatesTitle, text: note.text, show: a.opening(note.page),
			page: note.page, greets: true,
		}
	case a.u == nil:
		return nil
	}

	if text, asked := a.u.TakeNotice(); text != "" {
		return &notice{
			key: "update", title: tray.UpdatesTitle, text: text, reply: asked, greets: true,
		}
	}

	return a.downloadedNotice()
}

// downloadedNotice is the notice of the version a check not asked for
// downloaded, see downloadedText, once for each, nil for none, or while
// MSFS isn't running: stale once that version isn't the one to install,
// e.g. installed, or the channel changed.
func (a *appUpdate) downloadedNotice() *notice {
	v := a.u.Downloaded()
	if v == "" || !a.running() {
		return nil
	}

	a.mu.Lock()
	told := a.downloaded == v
	a.downloaded = v
	a.mu.Unlock()

	if told {
		return nil
	}

	return &notice{
		key: "update", title: tray.UpdatesTitle, text: fmt.Sprintf(downloadedText, v),
		efbOnly: true,
		stale: func() bool {
			s := a.u.Staged()

			return s == nil || s.Version.String() != v
		},
	}
}

// opening is what opens page in the browser, nil for "".
func (a *appUpdate) opening(page string) func() error { return openingPage(a.open, page) }

// due reports whether the update is to be installed now, for the tray,
// which then quits: one is ready, of the channel now, MSFS isn't running
// and no flight may be live, MSFS didn't start this copy, which ends with
// MSFS and installs it then, see finish, and no update before is left to
// finish. Nor while this copy can't tell when it started, which the
// install needs, see update.Installer.Install: the tray would quit and
// start again each minute.
func (a *appUpdate) due() bool {
	if a.u == nil || a.c.auto || a.connected() || a.u.Staged() == nil || a.running() ||
		update.Unfinished(a.dir) {
		return false
	}

	_, err := a.owner()
	if err != nil {
		if !a.noOwner.Swap(true) {
			a.l.Printf("update: not installed, as this copy can't tell %v", err)
		}

		return false
	}

	a.installing.Store(true)

	return true
}

// tell keeps note to tell, unless "", after those kept before.
func (a *appUpdate) tell(note string) { a.tellNote(updateNote{text: note, page: ""}) }

// tellNote keeps note to tell, unless its text is "", after those kept
// before.
func (a *appUpdate) tellNote(note updateNote) {
	if note.text == "" {
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()

	a.notes = append(a.notes, note)
}
