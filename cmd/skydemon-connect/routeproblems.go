package main

import (
	"errors"
	"slices"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// routeProblem is a reason the routes don't reach the avionics, see
// routeProblems.
type routeProblem int

const (
	// problemToken: the plugin's token couldn't be read, see
	// tokenFailedText.
	problemToken routeProblem = iota
	// problemRefused: a copy run as administrator doesn't install or
	// update the plugin, see pluginRefusedText.
	problemRefused
	// problemPort: another program listens on the routes' port, see
	// portTakenText.
	problemPort
	// problemBehindLink: a copy run as administrator doesn't look in the
	// Community folder, behind a link others may have put there, see
	// pluginBehindLinkText.
	problemBehindLink
	// problemServe: the route server couldn't listen on the routes'
	// port for another reason than another program using it, or stopped
	// serving there, see serveFailedText.
	problemServe
	// problemNotInstalled: the plugin is in no installation of MSFS, and
	// couldn't be installed, see pluginNotInstalledText.
	problemNotInstalled
	// problemNoMSFS: no MSFS 2024 was found to install the plugin in.
	problemNoMSFS
	// problemForeign: another package of the plugin's name, a link, or a
	// newer SkyDemonConnect's, is in its place, and left alone.
	problemForeign
	// problemRestart: the plugin was installed while MSFS ran, which
	// loads it only as it starts, see untilRestart.
	problemRestart
)

// text is what is told of p as it starts, "" for one only listed in the
// menu, see line: of no MSFS 2024, e.g. on a PC with MSFS 2020, and of
// another package in the plugin's place, e.g. the pilot's own link, which
// last over every start, perhaps on purpose; and of MSFS to restart,
// which the welcome or a balloon of its own tells, see
// tray.Options.PluginInstalled.
func (p routeProblem) text() string {
	switch p {
	case problemToken:
		return tokenFailedText
	case problemRefused:
		return pluginRefusedText
	case problemPort:
		return portTakenText
	case problemBehindLink:
		return pluginBehindLinkText
	case problemServe:
		return serveFailedText
	case problemNotInstalled:
		return pluginNotInstalledText
	case problemNoMSFS, problemForeign, problemRestart:
	}

	return ""
}

// line is the tray menu's line of p while it lasts, "" for none: the
// token's lasts until MSFS restarts with the plugin installed anew, which
// this copy doesn't follow, so only its balloon tells it. Each is at most
// tray.MaxMenuLine long.
func (p routeProblem) line() string {
	switch p {
	case problemToken:
		return ""
	case problemRefused:
		return "MSFS plugin not updated: others may change Community"
	case problemPort:
		return "Routes not served: " + routeserver.Addr + " in use"
	case problemBehindLink:
		return "MSFS plugin not checked: others may move a folder above it"
	case problemServe:
		return "Routes not served: couldn't serve on " + routeserver.Addr
	case problemNotInstalled:
		return "MSFS plugin not installed: see Open log"
	case problemNoMSFS:
		return "MSFS plugin not installed: no MSFS 2024 found"
	case problemForeign:
		return "MSFS plugin not installed: another is in its place"
	case problemRestart:
		return "Restart MSFS once: it loads the plugin only as it starts"
	}

	return ""
}

// routeProblems are why the routes don't reach the avionics, for the
// tray: each is told as it starts, see notice.Hub, one after the other in
// the order they came, and listed in the menu while it lasts: the MFD and
// the EFB app point to the refused plugin's line.
type routeProblems struct {
	mu sync.Mutex
	// now are the problems that last, and untold those of them whose
	// balloon wasn't shown yet, the oldest first.
	now, untold []routeProblem
	// quiet: they are noted, for whether the EFB app can get the
	// notices, see blocking, but neither told nor listed, see mute.
	quiet bool
}

// mute has the problems noted from now on neither told nor listed: with
// SkyDemon routes off, which the pilot chose, a port another program
// uses is only logged, but still keeps the EFB app from the notices.
func (r *routeProblems) mute() {
	if r == nil {
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	r.quiet = true
}

// set notes that p started, unless it lasts already.
func (r *routeProblems) set(p routeProblem) {
	if r == nil {
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	if !slices.Contains(r.now, p) {
		r.now = append(r.now, p)

		if !r.quiet && p.text() != "" {
			r.untold = append(r.untold, p)
		}
	}
}

// portFree notes that the routes' port is free again, so that its
// problem is neither listed nor told, if it wasn't yet.
func (r *routeProblems) portFree() { r.end(problemPort) }

// restarted notes that MSFS closed, or has the plugin loaded, as it asks,
// so that it needs no restart for it.
func (r *routeProblems) restarted() { r.end(problemRestart) }

// end notes that p is over, e.g. the port free again, or the token
// installed anew, so that it is neither listed nor told, if it wasn't
// yet, nor keeps the EFB app from the notices.
func (r *routeProblems) end(p routeProblem) {
	if r == nil {
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	is := func(q routeProblem) bool { return q == p }
	r.now = slices.DeleteFunc(r.now, is)
	r.untold = slices.DeleteFunc(r.untold, is)
}

// installed notes what an install of the plugin told, st, see
// plugin.Upkeep.OnInstall, with MSFS 2024 found or not: that MSFS runs no
// plugin of SkyDemonConnect's, or that it does again.
func (r *routeProblems) installed(msfs bool, st plugin.Summary) {
	note := func(p routeProblem, is bool) {
		if is {
			r.set(p)
		} else {
			r.end(p)
		}
	}

	note(problemNoMSFS, !msfs)
	note(problemNotInstalled, st.Missing)
	note(problemForeign, st.Foreign)
}

// notice is the warning of the oldest problem not told yet, nil for
// none, once, see notice.Hub: one that ends, e.g. the port's, goes stale
// then.
func (r *routeProblems) notice() *notice.Notice {
	if r == nil {
		return nil
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	if len(r.untold) == 0 {
		return nil
	}

	p := r.untold[0]
	r.untold = r.untold[1:]

	return &notice.Notice{
		Title: tray.RoutesProblemTitle, Text: p.text(), Warning: true, NoEFB: p.blocksEFB(),
		Stale: func() bool { return !r.lasts(p) },
	}
}

// blocksEFB reports whether p keeps the EFB app from getting a proven
// answer, so that it can't tell p, see notice.Notice.NoEFB: the port another
// program holds, or that couldn't be served on, a token that couldn't
// be read, the Community folder not looked at, whose plugin's token
// isn't known, or no plugin, or none loaded before MSFS restarts, and so
// no EFB app. Not a refused update: the plugin there still has the token;
// nor another package in its place, which may be SkyDemonConnect's own,
// e.g. linked.
func (p routeProblem) blocksEFB() bool {
	switch p {
	case problemPort, problemServe, problemToken, problemBehindLink, problemNotInstalled,
		problemNoMSFS, problemRestart:
		return true
	case problemRefused, problemForeign:
	}

	return false
}

// blocking reports whether a problem that lasts keeps the EFB app from
// getting a proven answer, see blocksEFB.
func (r *routeProblems) blocking() bool {
	if r == nil {
		return false
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	return slices.ContainsFunc(r.now, routeProblem.blocksEFB)
}

// obstacle is why the EFB app can't hand its page over to the window of it,
// see efbwindow.Obstacle: of the problems that keep it from
// SkyDemonConnect, see blocksEFB, first one that MSFS's restart ends, also
// the token's, which has no line in the menu; with the routes off only one
// that ends without them on.
func (r *routeProblems) obstacle() efbwindow.Obstacle {
	if r == nil {
		return efbwindow.None
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	switch {
	case slices.Contains(r.now, problemRestart):
		return efbwindow.Restart
	case r.quiet:
		return efbwindow.RoutesOff
	case slices.Contains(r.now, problemToken):
		return efbwindow.Restart
	case slices.ContainsFunc(r.now, routeProblem.blocksEFB):
		return efbwindow.SeeTray
	}

	return efbwindow.None
}

// lasts reports whether p lasts.
func (r *routeProblems) lasts(p routeProblem) bool {
	if r == nil {
		return false
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	return slices.Contains(r.now, p)
}

// lines are the menu's lines of the problems that last, see line.
func (r *routeProblems) lines() []string {
	if r == nil {
		return nil
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	if r.quiet {
		return nil
	}

	var lines []string

	for _, p := range r.now {
		if line := p.line(); line != "" {
			lines = append(lines, line)
		}
	}

	return lines
}

// routeStatus is the tray's lines of the route handed out and of the
// GTN's files, see routeserver.Server.Status and gtn.Writer.Ready, with
// link's route server, none before it runs, and w, nil for no GTN, then
// those of the problems that last; each cut to tray.MaxMenuLine.
func routeStatus(link *serverLink, w *gtn.Writer, problems *routeProblems) func() []string {
	return func() []string {
		var lines []string

		if srv := link.current(); srv != nil {
			lines = append(lines, srv.Status())
		} else if line := link.offStatus(); line != "" {
			lines = append(lines, line)
		}

		if w != nil {
			lines = append(lines, w.Ready())
		}

		lines = append(lines, problems.lines()...)

		out := lines[:0]

		for _, line := range lines {
			if line != "" {
				out = append(out, prose.CutEllipsis(line, tray.MaxMenuLine))
			}
		}

		return out
	}
}

// refusalOf is the problem of why a copy run as administrator refused
// the plugin, see plugin.Upkeep.OnRefused.
func refusalOf(why error) routeProblem {
	if errors.Is(why, plugin.ErrExposedLink) {
		return problemBehindLink
	}

	return problemRefused
}
