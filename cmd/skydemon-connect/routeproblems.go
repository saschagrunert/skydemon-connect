package main

import (
	"errors"
	"slices"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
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
)

// text is what is told of p as it starts.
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
	}

	return ""
}

// line is the tray menu's line of p while it lasts, "" for none: the
// token's lasts until MSFS restarts, which this copy doesn't follow, so
// only its balloon tells it. Each is at most tray.MaxMenuLine long.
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
	}

	return ""
}

// routeProblems are why the routes don't reach the avionics, for the
// tray: each is told as it starts, see noticeHub, one after the other in
// the order they came, and listed in the menu while it lasts: the MFD and
// the EFB app point to the refused plugin's line.
type routeProblems struct {
	mu sync.Mutex
	// now are the problems that last, and untold those of them whose
	// balloon wasn't shown yet, the oldest first.
	now, untold []routeProblem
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
		r.untold = append(r.untold, p)
	}
}

// portFree notes that the routes' port is free again, so that its
// problem, the only one that ends while the app runs, is neither listed
// nor told, if it wasn't yet.
func (r *routeProblems) portFree() {
	if r == nil {
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	is := func(p routeProblem) bool { return p == problemPort }
	r.now = slices.DeleteFunc(r.now, is)
	r.untold = slices.DeleteFunc(r.untold, is)
}

// notice is the warning of the oldest problem not told yet, nil for
// none, once, see noticeHub: one that ends, the port's, goes stale then.
func (r *routeProblems) notice() *notice {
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

	return &notice{
		title: tray.RoutesProblemTitle, text: p.text(), warning: true, noEFB: p.blocksEFB(),
		stale: func() bool { return !r.lasts(p) },
	}
}

// blocksEFB reports whether p keeps the EFB app from getting a proven
// answer, so that it can't tell p, see notice.noEFB: the port another
// program holds, a token that couldn't be read, or the Community folder
// not looked at, whose plugin's token isn't known. Not a refused update:
// the plugin there still has the token.
func (p routeProblem) blocksEFB() bool {
	switch p {
	case problemPort, problemToken, problemBehindLink:
		return true
	case problemRefused:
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

// lasts reports whether p lasts.
func (r *routeProblems) lasts(p routeProblem) bool {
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
		}

		if w != nil {
			lines = append(lines, w.Ready())
		}

		lines = append(lines, problems.lines()...)

		out := lines[:0]

		for _, line := range lines {
			if line != "" {
				out = append(out, balloonCut(line, tray.MaxMenuLine))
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
