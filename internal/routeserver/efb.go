package routeserver

import (
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// The EFB app's requests for the route also tell, for the log, what its
// own cockpit set-up does, by SetupDoneParam, as setupDone takes the
// route plugin's, e.g. that it waits for the avionics' power.
// FlightParam is the number of flights it has seen start, of 1 to
// MaxFlight, so that the log tells a flight left and started again,
// which the same set-up's state again would hide. The width of its page
// that older ones send, by "width" and "by", is ignored.
const (
	FlightParam = "flight"
	MaxFlight   = 100000
)

// LegParam is the EFB app's pilot log's last change of the leg flown,
// e.g. "on the leg to OSMOX (passed LOMED at 08:02Z)", and GPSPrevParam
// and GPSNextParam the idents of the sim's GPS's last and next
// waypoints, as the app reads them, "" for none, for the log only: the
// pilot log may follow them, and the log tells whether the avionics
// give them. At most MaxLeg and MaxGPSIdent bytes are taken, on a line.
const (
	LegParam     = "leg"
	GPSPrevParam = "gpsPrev"
	GPSNextParam = "gpsNext"
	MaxLeg       = 1024
	MaxGPSIdent  = 64
)

// SeenParam is the highest ID of the notices the EFB app showed, see
// route.Notice, which are done then, see Config.Notices: a whole number
// of 1 or more as the app writes it; none, or another, for none.
const SeenParam = "seen"

// noticesFor are the notices for the EFB app's request of query, see
// Config.Notices, nil for another client's: the route plugin shows none.
func (s *Server) noticesFor(query url.Values) []route.Notice {
	if s.cfg.Notices == nil || clientOf(query.Get(ClientParam)) != clientEFB {
		return nil
	}

	return s.cfg.Notices(seenOf(query.Get(SeenParam)))
}

// seenOf is the EFB app's SeenParam, 0 for none, or one that isn't a
// whole number of 1 or more as the app writes it.
func seenOf(param string) int64 {
	n, err := strconv.ParseInt(param, 10, 64)
	if err != nil || n < 1 || strconv.FormatInt(n, 10) != param {
		return 0
	}

	return n
}

// maxEFBPauses is how often the log says at most within setupLogWindow
// that the EFB app stopped asking for the route, or asks again without
// that logged, see efbQuietFor: once that it stopped is, so is that it
// asks again.
const maxEFBPauses = 40

// efbQuietFor is how long the EFB app may not ask for the route before
// the log says so, and efbCheckEvery how often Serve looks. In a flight
// it asks every few seconds, by a timer, also while its page isn't
// shown; between flights it doesn't ask, and while it counts
// SkyDemonConnect as down, after a few answers it took for failures,
// only every 30 s. After efbAnewAfter without, its flight, what its
// cockpit set-up does, its pilot log's leg, the GPS's waypoints and the
// departure's frequencies, see logFreqs, are logged again, even if the
// same: MSFS may have restarted meanwhile,
// counting the flights from 1 again.
const (
	efbQuietFor   = 30 * time.Second
	efbCheckEvery = 5 * time.Second
	efbAnewAfter  = 2 * time.Minute
)

// logEFB logs what the EFB app's request of query tells of it, each as it
// changes, see logOnce.changed: the flight it is in, see efbFlight, what
// its cockpit set-up does, see oneLine, the leg its pilot log flies and
// the GPS's waypoints it reads, see efbGPS, each again in another
// flight; and that it asks again after efbQuietFor or longer, see
// checkEFB.
func (s *Server) logEFB(query url.Values) {
	now := time.Now()

	gap, again, capped := s.once.efbAsked(now, efbQuietFor, maxEFBPauses)
	if again {
		s.log.Printf("route: the EFB asks again, after %s without", gap.Round(time.Second))
	}

	s.logCapped("the EFB's pauses", maxEFBPauses, capped)

	if gap >= efbAnewAfter {
		s.once.changed(&s.once.efbFlight, "", now)
		s.once.changed(&s.once.efbSetup, "", now)
		s.once.changed(&s.once.efbLeg, "", now)
		s.once.changed(&s.once.efbGPS, "", now)
		s.once.changed(&s.once.efbFreqs, "", now)
	}

	flight := efbFlight(query.Get(FlightParam))
	s.efbStarted(flight, gap)

	logIt, until := s.once.changed(&s.once.efbFlight, flight, now)
	if logIt {
		s.log.Printf("route: the EFB is in its flight %s, counted since the EFB app started",
			flight)
	}

	s.logCapped("the EFB's flight", maxSetupStates, until)

	setup := setupDone(query.Get(SetupDoneParam))

	logIt, until = s.once.changed(&s.once.efbSetup, flightKey(flight, setup), now)
	if logIt {
		s.log.Printf("route: the EFB's cockpit set-up: %s", oneLine(setup))
	}

	s.logCapped("the EFB's cockpit set-up", maxSetupStates, until)

	leg := lineOf(query.Get(LegParam), MaxLeg)

	logIt, until = s.once.changed(&s.once.efbLeg, flightKey(flight, leg), now)
	if logIt {
		s.log.Printf("route: the EFB's pilot log: %s", leg)
	}

	s.logCapped("the EFB's pilot log", maxSetupStates, until)

	gps := efbGPS(query)

	logIt, until = s.once.changed(&s.once.efbGPS, flightKey(flight, gps), now)
	if logIt {
		s.log.Printf("route: the EFB reads the GPS's waypoints: %s", gps)
	}

	s.logCapped("the GPS's waypoints the EFB reads", maxSetupStates, until)
}

// efbSeen is the EFB app's flight it asked in last, see efbStarted,
// under a lock of its own.
type efbSeen struct {
	mu     sync.Mutex
	asked  bool
	flight string
}

// efbStarted calls Config's EFBFlight, if any, as the EFB app asks in
// flight, see efbFlight, first: its first request, one in another
// flight, or one after gap, efbAnewAfter or more, without, as MSFS may
// have restarted meanwhile.
func (s *Server) efbStarted(flight string, gap time.Duration) {
	if s.cfg.EFBFlight == nil {
		return
	}

	seen := &s.efbSeen

	seen.mu.Lock()
	first := !seen.asked || flight != seen.flight || gap >= efbAnewAfter
	seen.asked, seen.flight = true, flight
	seen.mu.Unlock()

	if first {
		s.cfg.EFBFlight()
	}
}

// flightKey is the key text is logged by in the EFB's flight, see
// logOnce.changed: "" for none, so that the same text is logged again in
// another flight.
func flightKey(flight, text string) string {
	if text == "" {
		return ""
	}

	return flight + "\n" + text
}

// lineOf is a plugin's text of one line for the log, see cleanText, of
// maxBytes at most, its line breaks spaces, trimmed.
func lineOf(text string, maxBytes int) string {
	return strings.TrimSpace(strings.ReplaceAll(cleanText(text, maxBytes), "\n", " "))
}

// efbGPS is what the EFB app's request of query tells of the sim's GPS's
// waypoints, for the log, e.g. "from LOMED to OSMOX", each "none" where
// it reads none: "" without GPSPrevParam and GPSNextParam, from an EFB
// app that doesn't read them, or outside a flight.
func efbGPS(query url.Values) string {
	if !query.Has(GPSPrevParam) && !query.Has(GPSNextParam) {
		return ""
	}

	ident := func(param string) string {
		id := lineOf(query.Get(param), MaxGPSIdent)
		if id == "" {
			return "none"
		}

		return id
	}

	return "from " + ident(GPSPrevParam) + " to " + ident(GPSNextParam)
}

// logCapped logs that what changed, see logOnce.changed, n times, isn't
// logged again until until, if it isn't zero.
func (s *Server) logCapped(what string, n int, until time.Time) {
	if !until.IsZero() {
		s.log.Printf("route: %s changed %d times within an hour: not logged again until %s",
			what, n, until.Format("15:04:05"))
	}
}

// checkEFB logs that the EFB app, which asked for the route, hasn't for
// efbQuietFor at now, once until it asks again, see logEFB: whether its
// polls pause, as it takes the flight for left, or SkyDemonConnect for
// down, see efbQuietFor.
func (s *Server) checkEFB(now time.Time) {
	gap, quiet, until := s.once.efbQuiet(now, efbQuietFor, maxEFBPauses)
	if quiet {
		s.log.Printf("route: the EFB hasn't asked for the route for %s",
			gap.Round(time.Second))
	}

	s.logCapped("the EFB's pauses", maxEFBPauses, until)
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
