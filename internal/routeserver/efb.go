package routeserver

import (
	"net/url"
	"strconv"
	"time"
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

// maxEFBPauses is how often the log says at most that the EFB app
// stopped asking for the route, or asks again without that logged, see
// efbQuietFor: once that it stopped is, so is that it asks again.
const maxEFBPauses = 40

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
// its cockpit set-up does, see oneLine, again in another flight; and
// that it asks again after efbQuietFor or longer, see checkEFB.
func (s *Server) logEFB(query url.Values) {
	now := time.Now()

	gap, again := s.once.efbAsked(now, efbQuietFor, maxEFBPauses)
	if again {
		s.log.Printf("route: the EFB asks again, after %s without", gap.Round(time.Second))
	}

	if gap >= efbAnewAfter {
		s.once.changed(&s.once.efbFlight, "", now)
		s.once.changed(&s.once.efbSetup, "", now)
	}

	flight := efbFlight(query.Get(FlightParam))

	logIt, until := s.once.changed(&s.once.efbFlight, flight, now)
	if logIt {
		s.log.Printf("route: the EFB is in its flight %s, counted since the EFB app started",
			flight)
	}

	s.logCapped("the EFB's flight", until)

	setup := setupDone(query.Get(SetupDoneParam))

	key := setup
	if setup != "" {
		key = flight + "\n" + setup
	}

	logIt, until = s.once.changed(&s.once.efbSetup, key, now)
	if logIt {
		s.log.Printf("route: the EFB's cockpit set-up: %s", oneLine(setup))
	}

	s.logCapped("the EFB's cockpit set-up", until)
}

// logCapped logs that what changed, see logOnce.changed, isn't logged
// again until until, if it isn't zero.
func (s *Server) logCapped(what string, until time.Time) {
	if !until.IsZero() {
		s.log.Printf("route: %s changed %d times within an hour: not logged again until %s",
			what, maxSetupStates, until.Format("15:04:05"))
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
