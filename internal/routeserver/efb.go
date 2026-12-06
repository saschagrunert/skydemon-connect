package routeserver

import (
	"net/url"
	"slices"
	"strconv"
	"time"
)

// The EFB app's requests for the route also tell, for the log, what its
// own cockpit set-up does, by SetupDoneParam, as setupDone takes the
// route plugin's, e.g. that it waits for the avionics' power, and how
// wide its page is, in px, by WidthParam, measured by WidthByParam, one
// of WidthSources: the EFB's tablet differs from what a window on the
// PC shows, and its page only from the sim. FlightParam is the number of
// flights it has seen start, of 1 to MaxFlight, so that the log tells a
// flight left and started again, which the same set-up's state again
// would hide.
const (
	WidthParam   = "width"
	WidthByParam = "by"
	MaxWidth     = 20000
	FlightParam  = "flight"
	MaxFlight    = 100000
)

// WidthSources are what the EFB app measures its page's width by, see
// SkyDemonConnectView.areaWidth: its area, the box the EFB puts it in,
// the EFB's panel, or the EFB's window. The script has them as text: a
// test checks that they match.
//
//nolint:gochecknoglobals // fixed, as a constant
var WidthSources = []string{"area", "container", "panel", "window"}

// maxEFBWidths is how often the EFB app's page's width is logged at
// most, see maxSetupStates, and maxEFBPauses how often that it stopped
// asking for the route, or asks again without that logged, see
// efbQuietFor: once that it stopped is, so is that it asks again.
const (
	maxEFBWidths = 20
	maxEFBPauses = 40
)

// efbQuietFor is how long the EFB app may not ask for the route before
// the log says so, and efbCheckEvery how often Serve looks. In a flight
// it asks every few seconds, by a timer, also while its page isn't
// shown; between flights it doesn't ask, and while it counts
// SkyDemonConnect as down, after a few answers it took for failures,
// only every 30 s. After efbAnewAfter without, its flight and what its
// cockpit set-up does are logged again, even if the same: MSFS may have
// restarted meanwhile, counting the flights from 1 again.
const (
	efbQuietFor   = 30 * time.Second
	efbCheckEvery = 5 * time.Second
	efbAnewAfter  = 2 * time.Minute
)

// logEFB logs what the EFB app's request of query tells of it, each as it
// changes, see logOnce.changed: the flight it is in, see efbFlight, what
// its cockpit set-up does, see oneLine, again in another flight, and its
// page's width, see efbWidth; and that it asks again after efbQuietFor
// or longer, see checkEFB.
func (s *Server) logEFB(query url.Values) {
	gap, again := s.once.efbAsked(time.Now(), efbQuietFor, maxEFBPauses)
	if again {
		s.log.Printf("route: the EFB asks again, after %s without", gap.Round(time.Second))
	}

	if gap >= efbAnewAfter {
		s.once.changed(&s.once.efbFlight, "", maxSetupStates)
		s.once.changed(&s.once.efbSetup, "", maxSetupStates)
	}

	flight := efbFlight(query.Get(FlightParam))
	if s.once.changed(&s.once.efbFlight, flight, maxSetupStates) {
		s.log.Printf("route: the EFB is in its flight %s, counted since the EFB app started",
			flight)
	}

	setup := setupDone(query.Get(SetupDoneParam))

	key := setup
	if setup != "" {
		key = flight + "\n" + setup
	}

	if s.once.changed(&s.once.efbSetup, key, maxSetupStates) {
		s.log.Printf("route: the EFB's cockpit set-up: %s", oneLine(setup))
	}

	width := efbWidth(query.Get(WidthParam), query.Get(WidthByParam))
	if s.once.changed(&s.once.efbWidth, width, maxEFBWidths) {
		s.log.Printf("route: the EFB app's page is %s", width)
	}
}

// checkEFB logs that the EFB app, which asked for the route, hasn't for
// efbQuietFor at now, once until it asks again, see logEFB: whether its
// polls pause, as it takes the flight for left, or SkyDemonConnect for
// down, see efbQuietFor.
func (s *Server) checkEFB(now time.Time) {
	if gap, quiet := s.once.efbQuiet(now, efbQuietFor, maxEFBPauses); quiet {
		s.log.Printf("route: the EFB hasn't asked for the route for %s",
			gap.Round(time.Second))
	}
}

// efbFlight is the EFB app's FlightParam as the log says it: "" for
// none, or one not a number of 1 to MaxFlight as the app writes it.
func efbFlight(flight string) string {
	n, err := strconv.Atoi(flight)
	if err != nil || n < 1 || n > MaxFlight || strconv.Itoa(n) != flight {
		return ""
	}

	return flight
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
