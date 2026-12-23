package appupdate

import (
	"fmt"

	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// Next is what the updates tell, nil for nothing, see notice.Hub: the
// notes kept first, then the updater's, a reply where it answers Check
// for updates now; then, while MSFS runs, of a version a check not asked
// for downloaded, see downloadedText, for the EFB app only. All but the
// reply may greet, see notice.Notice.Greets.
func (a *Updates) Next() *notice.Notice {
	a.mu.Lock()

	var note *updateNote
	if len(a.notes) > 0 {
		note = &a.notes[0]
		a.notes = a.notes[1:]
	}

	a.mu.Unlock()

	switch {
	case note != nil:
		return &notice.Notice{
			Title: tray.UpdatesTitle, Text: note.text, Show: a.opening(note.page),
			Page: note.page, Greets: true,
		}
	case a.u == nil:
		return nil
	}

	if text, asked := a.u.TakeNotice(); text != "" {
		return &notice.Notice{
			Key: "update", Title: tray.UpdatesTitle, Text: text, Reply: asked, Greets: true,
		}
	}

	return a.downloadedNotice()
}

// downloadedNotice is the notice of the version a check not asked for
// downloaded, see downloadedText, once for each, nil for none, or while
// MSFS isn't running: stale once that version isn't the one to install,
// e.g. installed, or the channel changed.
func (a *Updates) downloadedNotice() *notice.Notice {
	v := a.u.Downloaded()
	if v == "" || !a.cfg.Running() {
		return nil
	}

	a.mu.Lock()
	told := a.downloaded == v
	a.downloaded = v
	a.mu.Unlock()

	if told {
		return nil
	}

	return &notice.Notice{
		Key: "update", Title: tray.UpdatesTitle, Text: fmt.Sprintf(downloadedText, v),
		EFBOnly: true,
		Stale: func() bool {
			s := a.u.Staged()

			return s == nil || s.Version.String() != v
		},
	}
}

// opening is what opens page in the browser, nil for "".
func (a *Updates) opening(page string) func() error { return notice.OpeningPage(a.cfg.Open, page) }

// Due reports whether the update is to be installed now, for the tray,
// which then quits: one is ready, of the channel now, MSFS isn't running
// and no flight may be live, MSFS didn't start this copy, which ends with
// MSFS and installs it then, see Finish, and no update before is left to
// finish. Nor while this copy can't tell when it started, which the
// install needs, see update.Installer.Install: the tray would quit and
// start again each minute.
func (a *Updates) Due() bool {
	if a.u == nil || a.cfg.Auto || a.cfg.Connected() || a.u.Staged() == nil || a.cfg.Running() ||
		update.Unfinished(a.dir) {
		return false
	}

	_, err := a.cfg.Owner()
	if err != nil {
		if !a.noOwner.Swap(true) {
			a.l.Printf("update: not installed, as this copy can't tell %v", err)
		}

		return false
	}

	a.installing.Store(true)

	return true
}

// Tell keeps note to tell, unless "", after those kept before.
func (a *Updates) Tell(note string) { a.tellNote(updateNote{text: note, page: ""}) }

// tellNote keeps note to tell, unless its text is "", after those kept
// before.
func (a *Updates) tellNote(note updateNote) {
	if note.text == "" {
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()

	a.notes = append(a.notes, note)
}

// QuitForUpdate notes that the tray quit to install the update, as Due
// does once it reports it due, but without Due's checks. Only tests call
// it, for the app's end after such a quit, e.g. that it closes its log
// before it starts again: the app itself quits for an update by Due.
func (a *Updates) QuitForUpdate() { a.installing.Store(true) }
