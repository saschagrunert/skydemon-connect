package tray

import (
	"fmt"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/icon"
)

// The tray's portable parts: colours, state tracking, the menu and texts,
// tested on any OS.

// Menu command IDs.
const (
	idMSFS     = 100
	idLog      = 101
	idVATSIM   = 102
	idSimBrief = 103
	idImport   = 104
	idMSFSPlan = 105
	// idSettings is the Settings submenu's first item, the others
	// following it.
	idSettings = 200
	// idUpdates is the Updates submenu's first item, as idSettings.
	idUpdates = 300
	idQuit    = 999
)

// colour returns the icon colour of a state.
func colour(kind feed.Kind) icon.RGB {
	switch kind {
	case feed.Sending:
		return icon.Green
	case feed.Failed:
		return icon.Red
	case feed.Waiting:
	}

	return icon.Grey
}

// glyph returns the icon's shape for a state: an arrow for sending, a
// ring for waiting and a cross for a problem, so that none differs from
// another by its colour alone.
func glyph(kind feed.Kind) icon.Glyph {
	switch kind {
	case feed.Failed:
		return icon.Cross
	case feed.Waiting:
		return icon.Ring
	case feed.Sending:
	}

	return icon.Arrow
}

// tooltipTitle is the tooltip's title line, before the feed's status.
const tooltipTitle = feed.TooltipTitle

// tooltip is the tooltip text for a status, as feed.Status.String gives it.
func tooltip(status string) string { return tooltipTitle + status }

// kinds are the states, each with its icon.
func kinds() []feed.Kind { return []feed.Kind{feed.Waiting, feed.Sending, feed.Failed} }

// tracker follows the feed's state between refreshes.
type tracker struct {
	last    feed.Kind
	lastErr string
	shown   bool
}

// update records the state kind, with its error, and reports whether
// either changed: a change is logged, and a change to Failed, or to
// another problem, shown in a balloon.
func (t *tracker) update(kind feed.Kind, err string) bool {
	if t.shown && kind == t.last && err == t.lastErr {
		return false
	}

	t.shown, t.last, t.lastErr = true, kind, err

	return true
}

// IconHint tells where to find the icon, which Windows 11 hides at first.
const IconHint = "Its icon is in the system tray (click ^ if it is hidden)."

// Balloon texts.
const (
	welcomeTitle = "SkyDemonConnect is running"
	// welcomeConnect starts the welcome; welcomeText says to tick Start
	// with MSFS, welcomeStartsText that it is ticked.
	welcomeConnect = "In SkyDemon: Go Flying → Connect to X-Plane."
	welcomeText    = welcomeConnect + " To have MSFS start SkyDemonConnect, click this " +
		"icon in the system tray (^ if hidden) and tick Start with MSFS."
	welcomeStartsText = welcomeConnect + " MSFS starts SkyDemonConnect too: Start with MSFS " +
		"is ticked."
	problemTitle = "SkyDemonConnect: problem"
	addedTitle   = "Starts with MSFS"
	addedText    = "From the next MSFS start, MSFS launches it and it quits when MSFS closes. " +
		"Keep the exe in this folder."
	removedTitle = "No longer starts with MSFS"
	removedText  = "MSFS no longer launches SkyDemonConnect."
	// restartTitle and restartText follow the plugin's install while MSFS
	// runs, which loads it only at its next start.
	restartTitle = "MSFS plugin installed"
	restartText  = "Restart MSFS once: it loads SkyDemonConnect's route plugin and EFB " +
		"app only when it starts."
	// routesProblemTitle heads why the routes don't reach the avionics.
	routesProblemTitle = "SkyDemon routes not served"
	// noLogText is shown for Open log when no folder took the log.
	noLogText = "Can't save a log file, neither in the exe's folder nor in %LOCALAPPDATA%\\SkyDemonConnect."
)

// welcomeRestartText is the welcome while the plugin, just installed,
// waits for MSFS's restart: one balloon after the other would replace it.
const welcomeRestartText = welcomeText + " " + restartText

// note is what File on VATSIM, Plan in SimBrief, Import latest SimBrief
// plan or Save route for MSFS tells, from the goroutine it works on.
type note struct {
	text  string
	isErr bool
}

// noteTo is what becomes of a note: shown in a box, held while a box is
// open, or, once the tray is quitting, only logged.
type noteTo int

const (
	noteShown noteTo = iota
	noteHeld
	noteLogged
)

// routeNote is what becomes of a note, with a box open or not, and the
// tray quitting or not: no box is opened as the app ends.
func routeNote(boxOpen, quitting bool) noteTo {
	switch {
	case quitting:
		return noteLogged
	case boxOpen:
		return noteHeld
	}

	return noteShown
}

// heldNote is the note that came while a box was open, the latest, to
// show once it closed: a box is all that tells what a click did.
type heldNote struct {
	n *note
}

// hold keeps n, and returns the note it replaces, nil for none.
func (h *heldNote) hold(n note) *note {
	old := h.n
	h.n = &n

	return old
}

// take is the note held, nil for none, which is then no longer held.
func (h *heldNote) take() *note {
	n := h.n
	h.n = nil

	return n
}

// menuItem is one line of the tray menu; id 0 is a disabled line.
type menuItem struct {
	text      string
	id        int
	checked   bool
	separator bool
	// settings: the item opens the Settings submenu, of settingsMenu;
	// updates the Updates submenu, of updatesMenu.
	settings, updates bool
	// radio: the item is one of a choice, ticked with a dot. separate: a
	// line goes before it.
	radio, separate bool
}

// Menu texts for items that can't be used: greyed out, so that they don't
// fail only after a click.
const (
	noLogMenuText = "Open log (can't save a log file)"
	// notFoundText: neither the Microsoft Store's nor Steam's MSFS 2024
	// folder is there, which MSFS makes when it first starts. MSFS 2020
	// doesn't count: its exe.xml isn't written.
	notFoundText = "Start with MSFS (MSFS 2024 not found: start it once first)"
	// vatsimText opens VATSIM's flight plan form, filled in; greyed out,
	// it says why it can't, e.g. "File on VATSIM (SkyDemon routes are off)"
	// with -no-route, which the menu doesn't name: the docs do. Without a
	// route it tells only after the click: the menu doesn't read
	// SkyDemon's folder.
	vatsimText    = "File on VATSIM…"
	noVATSIMStart = "File on VATSIM ("
	// simbriefText opens SimBrief's dispatch page, filled in, as
	// vatsimText VATSIM's form.
	simbriefText    = "Plan in SimBrief…"
	noSimBriefStart = "Plan in SimBrief ("
	// importText saves the pilot's latest SimBrief plan into SkyDemon's
	// routes, also with -no-route: it only needs the routes folder. It
	// tells what happened only after the click: the menu doesn't fetch.
	importText = "Import latest SimBrief plan"
	// msfsPlanText saves the newest route as a flight plan for MSFS's
	// World Map; greyed out as vatsimText, and it tells what happened only
	// after the click, as importText.
	msfsPlanText    = "Save route for MSFS"
	noMSFSPlanStart = "Save route for MSFS ("
	// routesOffText is why none of these but importText can, with
	// -no-route.
	routesOffText = "SkyDemon routes are off"
)

// Start with MSFS menu texts.
const (
	startText = "Start with MSFS"
	// otherText: an entry exists, but for another copy or other options,
	// or disabled, or only in some of the exe.xml files; clicking sets
	// this copy's up everywhere.
	otherText = "Start with MSFS (set up differently, click to use this copy)"
	// noExeText: without the exe's own path, there is nothing to write.
	noExeText = "Start with MSFS (can't find its own program file)"
)

// menuState is what the tray menu shows.
type menuState struct {
	version, status string
	// destinations are where positions go, e.g. "UDP: 127.0.0.1".
	destinations []string
	msfs         exexml.State
	// canStart: the exe's path is known, so Start with MSFS can work.
	canStart bool
	// msfsFound: an MSFS 2024 install, with its exe.xml folder, exists.
	msfsFound bool
	// hasLog: there is a log file to open.
	hasLog bool
	// noVATSIM is why File on VATSIM can't work, "" when it can, and
	// noSimBrief why Plan in SimBrief can't.
	noVATSIM, noSimBrief string
	// noImport: Import latest SimBrief plan can't work, without the
	// app's import.
	noImport bool
	// noMSFSPlan is why Save route for MSFS can't work, "" when it can.
	noMSFSPlan string
	// settings: the Settings submenu has items; updates: the Updates
	// submenu has.
	settings, updates bool
}

// menuText is text as a menu item shows it literally: a "&" there marks
// the next character as the item's key, so that e.g. a log in
// "C:\Users\Tom & Jerry" would show as "Tom _Jerry"; "&&" is one "&".
func menuText(text string) string { return strings.ReplaceAll(text, "&", "&&") }

// menu returns the tray menu.
func menu(s *menuState) []menuItem {
	items := []menuItem{
		{text: "SkyDemonConnect " + s.version},
		{text: s.status},
	}

	for _, d := range s.destinations {
		items = append(items, menuItem{text: d})
	}

	start := menuItem{text: startText, id: idMSFS, checked: s.msfs == exexml.Ours}

	switch {
	case !s.canStart:
		start = menuItem{text: noExeText}
	case !s.msfsFound:
		start = menuItem{text: notFoundText}
	case s.msfs == exexml.Other:
		start.text = otherText
	}

	openLog := menuItem{text: "Open log", id: idLog}
	if !s.hasLog {
		openLog = menuItem{text: noLogMenuText}
	}

	file := menuItem{text: vatsimText, id: idVATSIM}
	if s.noVATSIM != "" {
		file = menuItem{text: noVATSIMStart + s.noVATSIM + ")"}
	}

	plan := menuItem{text: simbriefText, id: idSimBrief}
	if s.noSimBrief != "" {
		plan = menuItem{text: noSimBriefStart + s.noSimBrief + ")"}
	}

	importPlan := menuItem{text: importText, id: idImport}
	if s.noImport {
		importPlan = menuItem{text: importText}
	}

	msfsPlan := menuItem{text: msfsPlanText, id: idMSFSPlan}
	if s.noMSFSPlan != "" {
		msfsPlan = menuItem{text: noMSFSPlanStart + s.noMSFSPlan + ")"}
	}

	items = append(items,
		menuItem{separator: true},
		file,
		plan,
		importPlan,
		msfsPlan,
		start,
	)

	return append(append(append(items, settingsItem(s)...), updatesItem(s)...),
		openLog,
		menuItem{separator: true},
		menuItem{text: "Quit", id: idQuit},
	)
}

// addedMessage is the balloon text after Start with MSFS added its entry,
// with -auto alone, and saved the options this copy was started with, and
// those of the entry it replaced, as settings, but for those skipped, as
// the settings have others, and those dropped, as they can't be read. All
// are shown first, as they are, or counted, with the log to see, where
// that leaves no room for the general text, which goes then.
func addedMessage(saved SavedOptions) string {
	var lists, counts strings.Builder

	for _, part := range []struct {
		options      []string
		start, count string
	}{
		{saved.Saved, addedSaved, addedSavedCount},
		{saved.Skipped, addedSkipped, addedSkippedCount},
		{saved.Dropped, addedDropped, addedDroppedCount},
	} {
		if len(part.options) > 0 {
			lists.WriteString(part.start + strings.Join(part.options, " ") + ". ")
			_, _ = fmt.Fprintf(&counts, part.count, len(part.options))
		}
	}

	for _, text := range []string{
		lists.String() + addedText, lists.String(), counts.String() + addedText,
	} {
		if len(text) < MaxBalloon {
			return text
		}
	}

	return counts.String()
}

// partlyLog stands in for the options of old entries left out or dropped
// after a Start with MSFS that changed some exe.xml files only.
const partlyLog = "The log names the options of the old entries left out or dropped."

// partlySaved is what the box after a Start with MSFS that changed some
// exe.xml files only says of saved, as addedMessage does, but in full:
// the options saved, and those of the old entries left out or dropped
// only if all these entries were replaced, done; else the log names them,
// as those in a file left as it is still hold them.
func partlySaved(saved SavedOptions, done bool) string {
	var lists strings.Builder

	parts := []struct {
		options []string
		start   string
	}{
		{saved.Saved, addedSaved},
		{saved.Skipped, addedSkipped},
		{saved.Dropped, addedDropped},
	}

	inLog := !done && len(saved.Skipped)+len(saved.Dropped) > 0
	if inLog {
		parts = parts[:1]
	}

	for _, part := range parts {
		if len(part.options) > 0 {
			lists.WriteString(part.start + strings.Join(part.options, " ") + ". ")
		}
	}

	if inLog {
		lists.WriteString(partlyLog)
	}

	return strings.TrimSpace(lists.String())
}
