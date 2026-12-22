package tray

// report hands a note to the tray's thread, from any goroutine, and lets
// the window show it. A note without the window, before Run made it or
// once it quits, isn't queued, so that it doesn't show up later or keep
// the next out; one while another waits is dropped, and one the window
// couldn't be told of is taken back. All are only logged.
func (t *tray) report(text string, isErr bool) {
	t.reportNote(note{text: text, isErr: isErr, warns: false, folder: "", answer: nil})
}

// warn reports text, which starts with a warning, as report does.
func (t *tray) warn(text string) {
	t.reportNote(note{text: text, isErr: false, warns: true, folder: "", answer: nil})
}

// reportSaved reports text, which tells of a file saved in folder, as
// report does: the box offers to open folder.
func (t *tray) reportSaved(text, folder string) {
	t.reportNote(note{text: text, isErr: false, warns: false, folder: folder, answer: nil})
}

// ask reports text, a question, as report does, in a box with Yes and No,
// and hands answer the reply, on the tray's thread; a note not shown, as
// report has it, is answered as not answered, from where it was dropped.
func (t *tray) ask(text string, answer func(yes, answered bool)) {
	t.reportNote(note{text: text, isErr: false, warns: false, folder: "", answer: answer})
}

// reportNote is report of n.
func (t *tray) reportNote(n note) {
	hwnd := t.window.Load()
	if hwnd == 0 {
		t.opts.Log.Printf("tray: not shown, the tray is closed: %s", n.line())
		n.dropped()

		return
	}

	select {
	case t.notes <- n:
	default:
		t.opts.Log.Printf("tray: not shown, another note waits: %s", n.line())
		n.dropped()

		return
	}

	if !t.ui.post(hwnd, wmNote) {
		t.dropNote("the window wasn't told")
	}
}

// dropNote logs the note waiting, if any, as not shown, for why, and
// takes it out of the way of the next.
func (t *tray) dropNote(why string) {
	select {
	case n := <-t.notes:
		t.opts.Log.Printf("tray: not shown, %s: %s", why, n.line())
		n.dropped()
	default:
	}
}

// showNote shows the note waiting, in a box the window owns. With a box
// or the menu open already, it is held until that closed, so that boxes
// don't stack: e.g. an import's result after its "being imported".
func (t *tray) showNote() {
	select {
	case n := <-t.notes:
		switch routeNote(t.modal, t.quitting) {
		case noteShown:
			t.show(n)
		case noteHeld:
			if old := t.held.hold(n); old != nil {
				t.opts.Log.Printf("tray: not shown, a newer note came: %s", old.line())
				old.dropped()
			}
		case noteLogged:
			t.opts.Log.Printf("tray: not shown, quitting: %s", n.line())
			n.dropped()
		}
	default:
	}
}

// show shows n in a box, one that asks its question, if it has one, or
// that offers to open its folder, if it has one.
func (t *tray) show(n note) {
	switch {
	case n.answer != nil:
		t.modal = true
		// No is the default: Enter keeps what the pilot has.
		yes := t.ui.confirmNo(n.text)
		t.modal = false

		n.answer(yes && !t.quitting, !t.quitting)
		t.showHeld()

		return
	case n.warns:
		t.whileOpen(func() { t.ui.warning(n.text) })

		return
	case n.folder == "":
		t.owned(n.text, n.isErr)

		return
	}

	t.modal = true
	yes := t.ui.confirm(n.text + "\n\n" + openFolderText)
	t.modal = false

	if yes && !t.quitting {
		err := t.ui.open(n.folder)
		if err != nil {
			t.opts.Log.Printf("tray: open folder %s: %v", n.folder, err)
			t.owned("Couldn't open the folder "+n.folder+".", true)

			return
		}
	}

	t.showHeld()
}

// showHeld shows the note held while a box or the menu was open, if
// any, once none is; quitting, it only logs it.
func (t *tray) showHeld() {
	if t.modal && !t.quitting {
		return
	}

	n := t.held.take()

	switch {
	case n == nil:
	case t.quitting:
		t.opts.Log.Printf("tray: not shown, quitting: %s", n.line())
		n.dropped()
	default:
		t.show(*n)
	}
}
