package routeserver

import (
	"net/url"
	"slices"
	"strconv"
)

// The EFB app's requests for the route also tell, for the log, what its
// own cockpit set-up does, by SetupDoneParam, as setupDone takes the
// route plugin's, e.g. that it waits for the avionics' power, and how
// wide its page is, in px, by WidthParam, measured by WidthByParam, one
// of WidthSources: the EFB's tablet differs from what a window on the
// PC shows, and its page only from the sim.
const (
	WidthParam   = "width"
	WidthByParam = "by"
	MaxWidth     = 20000
)

// WidthSources are what the EFB app measures its page's width by, see
// SkyDemonConnectView.areaWidth: its area, the box the EFB puts it in,
// the EFB's panel, or the EFB's window. The script has them as text: a
// test checks that they match.
//
//nolint:gochecknoglobals // fixed, as a constant
var WidthSources = []string{"area", "container", "panel", "window"}

// maxEFBWidths is how often the EFB app's page's width is logged at
// most, see maxSetupStates.
const maxEFBWidths = 20

// logEFB logs what the EFB app's request of query tells of it, each as it
// changes, see logOnce.changed: what its cockpit set-up does, see
// oneLine, and its page's width, see efbWidth.
func (s *Server) logEFB(query url.Values) {
	setup := setupDone(query.Get(SetupDoneParam))
	if s.once.changed(&s.once.efbSetup, setup, maxSetupStates) {
		s.log.Printf("route: the EFB's cockpit set-up: %s", oneLine(setup))
	}

	width := efbWidth(query.Get(WidthParam), query.Get(WidthByParam))
	if s.once.changed(&s.once.efbWidth, width, maxEFBWidths) {
		s.log.Printf("route: the EFB app's page is %s", width)
	}
}

// efbWidth is the EFB app's page's width, of its WidthParam, in px, and
// its WidthByParam, source, as the log says it, e.g. "935 px wide,
// measured by its area": "" for none, one not a number of 1 to
// MaxWidth, as the app writes it, or measured by none of WidthSources.
func efbWidth(width, source string) string {
	n, err := strconv.Atoi(width)
	if err != nil || n < 1 || n > MaxWidth || strconv.Itoa(n) != width ||
		!slices.Contains(WidthSources, source) {
		return ""
	}

	return width + " px wide, measured by its " + source
}
