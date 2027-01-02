package tray

import (
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/icon"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// The tray's portable parts: colours, state tracking, the menu and texts,
// tested on any OS.

// Menu command IDs.
const (
	idSettings = 100
	idLog      = 101
	idVATSIM   = 102
	idSimBrief = 103
	idImport   = 104
	idMSFSPlan = 105
	idCheck    = 106
	idWindow   = 107
	idHelp     = 108
	idCopyPlan = 109
	idCharts   = 110
	idPlanner  = 111
	idReport   = 112
	idQuit     = 999
	// idVATSIMRoute, idSimBriefRoute, idUseRoute, idCopyRoute and
	// idChartsRoute are File on VATSIM's, Plan in SimBrief's, Route for the
	// avionics', Copy ICAO flight plan's and Open in Navigraph Charts'
	// items of the route of each number, see Options.FormRoutes, as their
	// IDs plus the number, which maxMenuRoute keeps below the next's.
	idVATSIMRoute   = 1000
	idSimBriefRoute = 2000
	idUseRoute      = 3000
	idCopyRoute     = 4000
	idChartsRoute   = 5000
	maxMenuRoute    = 999
)

// routeCommand is the submenu's ID and the route number of the command
// cmd of a route's item, see idVATSIMRoute, ok false for another command.
func routeCommand(cmd int) (int, int, bool) {
	for _, base := range []int{
		idVATSIMRoute, idSimBriefRoute, idUseRoute, idCopyRoute, idChartsRoute,
	} {
		if n := cmd - base; n >= 1 && n <= maxMenuRoute {
			return base, n, true
		}
	}

	return 0, 0, false
}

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

// tooltip is the tooltip text for a status, as feed.Status.String gives it.
func tooltip(status string) string { return feed.TooltipTitle + status }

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
	// with MSFS in the settings, which a click on it opens, see greet,
	// welcomeStartsText that it is ticked.
	welcomeConnect = "In SkyDemon: Go Flying → Connect to X-Plane."
	welcomeText    = welcomeConnect + " MSFS can start SkyDemonConnect: click here for " +
		"Settings… (or the tray menu, ^ if hidden) and tick Start with MSFS."
	welcomeStartsText = welcomeConnect + " MSFS starts SkyDemonConnect too: Start with MSFS " +
		"is ticked in Settings…"
	// welcomeRestartText and welcomeRestartStartsText are these two while
	// the plugin, just installed, waits for MSFS's restart: what nothing
	// works without first, as Windows may cut a balloon's end, and short.
	// One balloon after the other would replace it.
	welcomeRestartStartsText = "Restart MSFS once, for the route plugin and the EFB app. " +
		welcomeConnect
	welcomeRestartText = welcomeRestartStartsText + " To have MSFS start SkyDemonConnect, " +
		"click here and tick Start with MSFS."
	// ProblemTitle heads the feed's problem, see Options.Quiet.
	ProblemTitle = "SkyDemonConnect: problem"
	// restartTitle and restartText follow the plugin's install while MSFS
	// runs, which loads it only at its next start.
	restartTitle = "MSFS plugin installed"
	restartText  = "Restart MSFS once: it loads SkyDemonConnect's route plugin and EFB " +
		"app only when it starts."
	// RoutesProblemTitle heads why the routes don't reach the avionics,
	// and WarningTitle a warning, see balloon.Balloon.
	RoutesProblemTitle = "SkyDemon routes not served"
	WarningTitle       = "SkyDemonConnect warning"
	// noLogText is shown for Open log when no folder took the log.
	noLogText = "Can't save a log file in the exe's folder or in %LOCALAPPDATA%\\SkyDemonConnect."
)

// note is what File on VATSIM, Plan in SimBrief, Import latest SimBrief
// plan, Save route for MSFS or another that works in the background tells,
// from the goroutine it works on.
type note struct {
	text  string
	isErr bool
	// warns: text starts with a warning, which the box's icon shows.
	warns bool
	// folder is where the file the note tells of was saved, which the box
	// offers to open, "" for none.
	folder string
	// answer, unless nil, takes the reply to the question text asks, in
	// a box with Yes and No, and whether the pilot gave it: not for a note
	// never shown, see dropped, nor for a box answered as the tray quits.
	answer func(yes, answered bool)
}

// dropped answers n's question, if any, as never shown: not answered,
// see note.answer.
func (n note) dropped() {
	if n.answer != nil {
		n.answer(false, false)
	}
}

// line is n's text on one line, for the log: a box's may have several.
func (n note) line() string { return prose.OneLineAll(n.text) }

// openFolderText ends a note's box that offers to open its folder.
const openFolderText = "Open the folder?"

// MaxMenuLine is the longest status line of the menu, see
// Options.RouteStatus, in bytes: a longer one would make the menu wide.
const MaxMenuLine = 64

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

// menuItem is one line of the tray menu; id 0 is a disabled line, but
// for one with sub, a submenu of its items, which it opens. A pointer, so
// that items stay comparable.
type menuItem struct {
	text      string
	id        int
	separator bool
	sub       *submenu
}

// submenu is the items of a menu item's submenu.
type submenu struct {
	items []menuItem
}

// Menu texts for items that can't be used: greyed out, so that they don't
// fail only after a click.
const (
	noLogMenuText = "Open log (can't save a log file)"
	// vatsimText opens VATSIM's flight plan form, filled in; greyed out,
	// it says why it can't, e.g. "File on VATSIM (SkyDemon routes are off)"
	// with -no-route, which the menu doesn't name: the docs do. Without a
	// route it tells only after the click: the menu doesn't read
	// SkyDemon's folder.
	vatsimText    = "File on VATSIM…"
	noVATSIMStart = "File on VATSIM ("
	// copyPlanText copies the ICAO flight plan of the route to the
	// clipboard, for the networks without a form here; greyed out as
	// vatsimText, and a submenu of the same text for several routes.
	copyPlanText    = "Copy ICAO flight plan"
	noCopyPlanStart = "Copy ICAO flight plan ("
	// simbriefText opens SimBrief's dispatch page, filled in, as
	// vatsimText VATSIM's form.
	simbriefText    = "Plan in SimBrief…"
	noSimBriefStart = "Plan in SimBrief ("
	// importText saves the pilot's latest SimBrief plan into SkyDemon's
	// routes, also with -no-route: it only needs the routes folder. It
	// tells what happened only after the click: the menu doesn't fetch.
	importText = "Import latest SimBrief plan"
	// chartsText opens Navigraph Charts with the route, as vatsimText
	// VATSIM's form.
	chartsText    = "Open in Navigraph Charts…"
	noChartsStart = "Open in Navigraph Charts ("
	// plannerText opens the planner's page with the route handed out, its
	// trip along, so without a submenu; greyed out as vatsimText.
	plannerText    = "Open in the planner…"
	noPlannerStart = "Open in the planner ("
	// msfsPlanText saves the newest route as a flight plan for MSFS's
	// World Map; greyed out as vatsimText, and it tells what happened only
	// after the click, as importText.
	msfsPlanText    = "Save route for MSFS"
	noMSFSPlanStart = "Save route for MSFS ("
	// vatsimRoutesText, simbriefRoutesText and chartsRoutesText are File on
	// VATSIM, Plan in SimBrief and Open in Navigraph Charts as submenus, of
	// the newest file's routes, each item e.g. "Route 2: EDNV-EDMK", the
	// route handed out marked with nowSuffix: see routeItems.
	vatsimRoutesText   = "File on VATSIM"
	simbriefRoutesText = "Plan in SimBrief"
	chartsRoutesText   = "Open in Navigraph Charts"
	nowSuffix          = " (handed out)"
	// useRoutesText is the submenu, alike, that picks the route handed out
	// to the avionics: only there with several.
	useRoutesText = "Route for the avionics"
	// windowText opens the EFB app's page in a window of the browser: also
	// without MSFS, where the page says what is missing.
	windowText = "Open the EFB page in a window"
	// reportText saves all logs, and what a bug report asks of the PC, as
	// one zip.
	reportText = "Save a problem report"
	// helpText opens the docs' page of problems in the browser.
	helpText = "Help…"
	// routesOffText is why none of these but importText can, with
	// -no-route.
	routesOffText = "SkyDemon routes are off"
)

// menuState is what the tray menu shows.
type menuState struct {
	version, status string
	// destinations are where positions go, e.g. "UDP: 127.0.0.1", and
	// routeStatus the lines of the route handed out and the GTN's files.
	destinations, routeStatus []string
	// hasLog: there is a log file to open.
	hasLog bool
	// noVATSIM is why File on VATSIM can't work, "" when it can, and
	// noSimBrief why Plan in SimBrief can't.
	noVATSIM, noSimBrief string
	// noCopyPlan is why Copy ICAO flight plan can't work, "" when it can.
	noCopyPlan string
	// routes are the newest file's routes for the forms, see
	// Options.FormRoutes: with two or more, each form's item is a submenu.
	routes []FormRoute
	// useRoute: one of routes can be picked for the avionics.
	useRoute bool
	// noImport: Import latest SimBrief plan can't work, without the
	// app's import.
	noImport bool
	// noMSFSPlan is why Save route for MSFS can't work, "" when it can.
	noMSFSPlan string
	// noCharts is why Open in Navigraph Charts can't work, "" when it can,
	// and noPlanner why Open in the planner can't.
	noCharts, noPlanner string
	// report: there is Save a problem report.
	report bool
	// settings: there is a settings window. check: there is Check for
	// updates now, greyed out with checkOff, why it can't.
	settings, check bool
	checkOff        string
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

	for _, d := range append(slices.Clone(s.destinations), s.routeStatus...) {
		items = append(items, menuItem{text: d})
	}

	openLog := menuItem{text: "Open log", id: idLog}
	if !s.hasLog {
		openLog = menuItem{text: noLogMenuText}
	}

	items = append(items, menuItem{separator: true})
	items = append(append(items, planItems(s)...),
		menuItem{separator: true},
		menuItem{text: windowText, id: idWindow},
	)

	items = append(append(items, settingsItems(s)...), openLog)
	if s.report {
		items = append(items, menuItem{text: reportText, id: idReport})
	}

	return append(items,
		menuItem{text: helpText, id: idHelp},
		menuItem{separator: true},
		menuItem{text: "Quit", id: idQuit},
	)
}

// planItems are the items of the route: which one the avionics get, and where
// else it may go.
func planItems(s *menuState) []menuItem {
	var items []menuItem

	file := formItem(menuItem{text: vatsimText, id: idVATSIM}, noVATSIMStart, s.noVATSIM,
		vatsimRoutesText, idVATSIMRoute, s.routes)
	copyPlan := formItem(menuItem{text: copyPlanText, id: idCopyPlan}, noCopyPlanStart,
		s.noCopyPlan, copyPlanText, idCopyRoute, s.routes)
	plan := formItem(menuItem{text: simbriefText, id: idSimBrief}, noSimBriefStart,
		s.noSimBrief, simbriefRoutesText, idSimBriefRoute, s.routes)

	importPlan := menuItem{text: importText, id: idImport}
	if s.noImport {
		importPlan = menuItem{text: importText}
	}

	charts := formItem(menuItem{text: chartsText, id: idCharts}, noChartsStart,
		s.noCharts, chartsRoutesText, idChartsRoute, s.routes)
	// One item also of several routes: the planner opens them all.
	planner := formItem(menuItem{text: plannerText, id: idPlanner}, noPlannerStart,
		s.noPlanner, "", 0, nil)

	msfsPlan := menuItem{text: msfsPlanText, id: idMSFSPlan}
	if s.noMSFSPlan != "" {
		msfsPlan = menuItem{text: noMSFSPlanStart + s.noMSFSPlan + ")"}
	}

	if s.useRoute && len(s.routes) > 1 {
		items = append(items,
			menuItem{text: useRoutesText, sub: routeItems(idUseRoute, s.routes)})
	}

	return append(items,
		file,
		copyPlan,
		plan,
		importPlan,
		msfsPlan,
		charts,
		planner,
	)
}

// formItem is a form's item, e.g. File on VATSIM's or Plan in SimBrief's:
// plain, greyed out with why it can't, after noStart, or, of a file of
// several routes, the submenu of routes, see routeItems, of routesText,
// their IDs from base.
func formItem(
	plain menuItem, noStart, why, routesText string, base int, routes []FormRoute,
) menuItem {
	switch {
	case why != "":
		return menuItem{text: noStart + why + ")"}
	case len(routes) > 1:
		return menuItem{text: routesText, sub: routeItems(base, routes)}
	}

	return plain
}

// routeItems is the submenu of routes, a form's or the avionics', each
// item's ID base plus its number, see idVATSIMRoute, e.g. "Route 1:
// EDMK-EDNV (handed out)" and "Route 2: EDNV-EDMK", "Route 2" alone
// without a name. A route of a number beyond maxMenuRoute is left out.
func routeItems(base int, routes []FormRoute) *submenu {
	sub := &submenu{}

	for _, r := range routes {
		if r.Number < 1 || r.Number > maxMenuRoute {
			continue
		}

		text := "Route " + strconv.Itoa(r.Number)
		if r.Name != "" {
			text += ": " + r.Name
		}

		if r.Now {
			text += nowSuffix
		}

		sub.items = append(sub.items, menuItem{text: text, id: base + r.Number})
	}

	return sub
}
