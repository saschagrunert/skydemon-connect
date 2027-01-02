package tray

import "time"

// closeMenu closes the menu open.
func (t *tray) closeMenu() {
	t.ui.endMenu()
}

// showMenu shows the menu, and runs the command picked.
func (t *tray) showMenu() {
	state := &menuState{
		version:  t.opts.Version,
		status:   t.opts.Feed.Status().String(),
		hasLog:   t.opts.LogPath != "",
		settings: t.opts.Settings != nil,
	}

	if t.opts.Destinations != nil {
		state.destinations = t.opts.Destinations()
	}

	if t.opts.RouteStatus != nil {
		state.routeStatus = t.opts.RouteStatus()
	}

	var revision string

	if t.opts.FormRoutes != nil {
		state.routes, revision = t.opts.FormRoutes()
	}

	t.offItems(state)

	t.check = Command{Run: nil, Off: ""}
	if t.opts.CheckUpdates != nil {
		t.check = t.opts.CheckUpdates()
		state.check, state.checkOff = true, t.check.Off
	}

	// The menu's loop dispatches posted messages: a click on the icon or
	// a note then waits, as with a box open.
	t.modal, t.menuOpen = true, true
	cmd := t.ui.menu(menu(state))
	t.modal, t.menuOpen = false, false

	// The tray may have quit meanwhile, e.g. with MSFS: a command picked
	// as the menu closed isn't run then.
	if !t.quitting {
		t.menuCommand(cmd, revision)
	}

	// A note that came while the menu was open, unless the command
	// opened a box, which showed it as it closed.
	t.showHeld()
}

// offItems notes in state which items can't work, as the app gave the tray
// nothing to run for them.
func (t *tray) offItems(state *menuState) {
	off := func(isOff bool) string {
		if isOff {
			return routesOffText
		}

		return ""
	}

	state.noVATSIM = off(t.opts.VATSIM == nil)
	state.noCopyPlan = off(t.opts.CopyPlan == nil)
	state.noSimBrief = off(t.opts.SimBrief == nil)
	state.noMSFSPlan = off(t.opts.MSFSPlan == nil)
	state.noCharts = off(t.opts.Charts == nil)
	state.noPlanner = off(t.opts.Planner == nil)
	state.useRoute = t.opts.UseRoute != nil
	state.noImport = t.opts.Import == nil
	state.report = t.opts.Report != nil
}

// menuCommand uses the revision shown when the menu opened, even if a
// background refresh has since found a newer file.
func (t *tray) menuCommand(cmd int, revision string) {
	base, number, ok := routeCommand(cmd)
	switch {
	case !ok:
		t.command(cmd)
	case base == idVATSIMRoute:
		t.fileOnVATSIM(number, revision)
	case base == idUseRoute:
		t.useRoute(number, revision)
	case base == idCopyRoute:
		t.copyPlan(number, revision)
	case base == idChartsRoute:
		t.openInCharts(number, revision)
	default:
		t.planInSimBrief(number, revision)
	}
}

// command runs a command outside the route submenus.
func (t *tray) command(cmd int) {
	run := map[int]func(){
		idSettings: t.openSettings,
		idCheck:    t.checkUpdates,
		idLog:      t.openLog,
		idWindow:   t.openWindow,
		idHelp:     t.openHelp,
		idVATSIM:   func() { t.fileOnVATSIM(0, "") },
		idCopyPlan: func() { t.copyPlan(0, "") },
		idSimBrief: func() { t.planInSimBrief(0, "") },
		idImport:   t.importFromSimBrief,
		idCharts:   func() { t.openInCharts(0, "") },
		idPlanner:  t.openInPlanner,
		idMSFSPlan: t.saveForMSFS,
		idReport:   t.saveReport,
		idQuit:     t.quit,
	}[cmd]
	if run != nil {
		run()
	}
}

// openSettings opens the settings window, and, once OK took it,
// applies it and tells what it did, or why it couldn't. While it is open,
// tray clicks are ignored and notes held, as with owned.
func (t *tray) openSettings() {
	if t.opts.Settings == nil {
		return
	}

	w := t.opts.Settings()

	t.modal = true
	ok, err := t.ui.form(w.Form)
	t.modal = false

	defer t.showHeld()

	switch {
	case t.quitting:
		// The window closed as the tray quits, e.g. with MSFS: nothing is
		// changed, nor told.
		return
	case err != nil:
		t.opts.Log.Printf("tray: settings: %v", err)
		t.owned("Couldn't open the settings: "+err.Error(), true)

		return
	case !ok:
		return
	}

	told := w.Apply(w.Form)
	if told.Restart && t.opts.Restart != nil {
		t.askRestart(told)

		return
	}

	t.tell(told)
}

// askRestart tells told, of a change that waits for the app's next
// start, and asks in the same box, after an error's or a warning's own,
// whether to restart now: never without asking, as SkyDemon loses the
// position meanwhile, and with No the default, which an Enter too many,
// after the settings window's, clicks.
func (t *tray) askRestart(told Told) {
	text := restartNowText

	switch {
	case told.Text == "":
	case told.Title == "" && !told.Info:
		t.tell(told)
	default:
		text = told.Text + "\n\n" + text
	}

	// The tray may have quit meanwhile, e.g. with MSFS.
	if t.quitting {
		return
	}

	t.modal = true
	yes := t.ui.confirmNo(text)
	t.modal = false

	if !yes || t.quitting {
		return
	}

	t.opts.Log.Printf("tray: quitting to start again, for the settings")
	t.opts.Restart()
	t.quit()
}

// checkUpdates runs Check for updates now, unless the menu greyed it
// out, and tells what it says in a balloon.
func (t *tray) checkUpdates() {
	if t.check.Run == nil || t.check.Off != "" {
		return
	}

	if text := t.check.Run(); text != "" {
		t.balloon(UpdatesTitle, text, niifInfo)
		// A placeholder: its answer may replace it at the next tick.
		t.shownAt = time.Time{}
	}
}

// tell tells told: in a balloon, or, without its title, in a box.
func (t *tray) tell(told Told) {
	switch {
	case told.Text == "":
	case told.Title == "" && told.Warns:
		t.whileOpen(func() { t.ui.warning(told.Text) })
	case told.Title == "":
		t.owned(told.Text, !told.Info)
	default:
		t.balloon(told.Title, told.Text, niifInfo)
	}
}

// openLog opens the log in the program registered for .log files.
func (t *tray) openLog() {
	if t.opts.LogPath == "" {
		t.owned(noLogText, true)

		return
	}

	err := t.ui.open(t.opts.LogPath)
	if err != nil {
		t.opts.Log.Printf("tray: open log %s: %v", t.opts.LogPath, err)
		t.owned("Couldn't open the log "+t.opts.LogPath+".", true)
	}
}

// openHelp opens the docs in the default browser, in the background.
func (t *tray) openHelp() {
	if t.opts.Help != nil {
		t.opts.Help(t.report)
	}
}

// openWindow opens the EFB app's page in a window of the default browser,
// in the background.
func (t *tray) openWindow() {
	if t.opts.Window != nil {
		t.opts.Window(t.report)
	}
}

// fileOnVATSIM opens VATSIM's flight plan form, filled in with the newest
// route, or that of the newest file numbered route, 0 for none, in the
// default browser, in the background.
func (t *tray) fileOnVATSIM(route int, revision string) {
	if t.opts.VATSIM != nil {
		t.opts.VATSIM(route, revision, t.report)
	}
}

// copyPlan copies the ICAO flight plan of the newest route, or that
// numbered route, as fileOnVATSIM, to the clipboard, in the background.
func (t *tray) copyPlan(route int, revision string) {
	if t.opts.CopyPlan != nil {
		t.opts.CopyPlan(route, revision, t.report)
	}
}

// planInSimBrief opens SimBrief's dispatch page, filled in with the
// newest route, or that numbered route, as fileOnVATSIM, in the default
// browser, in the background.
func (t *tray) planInSimBrief(route int, revision string) {
	if t.opts.SimBrief != nil {
		t.opts.SimBrief(route, revision, t.report)
	}
}

// openInCharts opens Navigraph Charts with the newest route, or that
// numbered route, as fileOnVATSIM, in the default browser, in the
// background.
func (t *tray) openInCharts(route int, revision string) {
	if t.opts.Charts != nil {
		t.opts.Charts(route, revision, t.report)
	}
}

// openInPlanner opens the planner's page with the route handed out, in the
// default browser, in the background.
func (t *tray) openInPlanner() {
	if t.opts.Planner != nil {
		t.opts.Planner(t.report)
	}
}

// saveReport saves the logs, and what a bug report asks, in the background.
func (t *tray) saveReport() {
	if t.opts.Report != nil {
		t.opts.Report(t.report, t.reportSaved)
	}
}

// useRoute hands out the route of the newest file numbered route to the
// avionics, in the background.
func (t *tray) useRoute(route int, revision string) {
	if t.opts.UseRoute != nil {
		t.opts.UseRoute(route, revision, t.report)
	}
}

// importFromSimBrief saves the pilot's latest SimBrief plan into
// SkyDemon's routes, in the background.
func (t *tray) importFromSimBrief() {
	if t.opts.Import != nil {
		t.opts.Import(t.report, t.warn, t.ask)
	}
}

// saveForMSFS saves the newest route as a flight plan for MSFS's World
// Map, in the background.
func (t *tray) saveForMSFS() {
	if t.opts.MSFSPlan != nil {
		t.opts.MSFSPlan(t.report, t.reportSaved)
	}
}
