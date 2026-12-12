package feed

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
	"github.com/saschagrunert/skydemon-connect/internal/gdl90"
)

// The sim's METARs, which the EFB app hands over, see SetMETARs, go with
// GDL90 as FIS-B, the weather of ADS-B receivers, see fisb.Uplinks: in
// Uplink Data messages, while a flight runs, from a ground station placed
// where the own aircraft was as the flight's first uplink went: once a
// second, as a ground station broadcasts, which an EFB takes as in reach
// while they come, e.g. SkyDemon's antenna of it. It stays there for the
// flight: SkyDemon takes a station elsewhere for another one, which it
// would draw anew, the one before out of reach, as the aircraft moves.

const (
	// metarKeep is how long a METAR is kept after it came, if none of
	// its station comes meanwhile: the EFB app sends them every few
	// minutes.
	metarKeep = 2 * time.Hour
	// maxMETARs is the most kept, the oldest going first: more than the
	// EFB app sends at once.
	maxMETARs = 50
)

// heldMETAR is a METAR kept, and when it came.
type heldMETAR struct {
	at    time.Time
	metar fisb.METAR
}

// weather is the sim's METARs kept, under the feed's lock.
type weather struct {
	// metars are those kept, by station, of the sim's flight flight, see
	// Feed.SimFlight; said is the log's last line of them, see
	// stationsLine. The ground station is at lat and lon while placed,
	// see weatherDue. sessions counts the sessions with the sim that
	// ended or began, see WeatherSet.
	metars   map[string]heldMETAR
	said     string
	flight   int
	sessions int
	lat, lon float64
	placed   bool
}

// WeatherSet is the set of the sim's METARs kept, while they are sent, see
// SetMETARs, and so wanted: while GDL90 is, over UDP, and the sim runs a
// flight; 0 while not. It is 1 and more, one more with each session with
// the sim that ends or begins, see SetConnected, which drops those kept,
// so that the EFB app, whose answers tell it, hands them over anew, also
// where the session's flight has the number of the one before. A new
// flight in a session drops them too, which the EFB app tells by the
// sim's flight, see SimFlight.
func (f *Feed) WeatherSet() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.out.UDP == nil || !f.gdl90 || f.SimFlight() == 0 {
		return 0
	}

	return f.weather.sessions + 1
}

// SetMETARs keeps metars, the sim's METARs of its flight flight, see
// SimFlight, the latest of each station: of the flight the sim runs
// only, none of another, e.g. one before, nor while it runs none. Those
// of another flight before go, and so does each after metarKeep, the
// oldest beyond maxMETARs too. The log tells their stations as they
// change.
func (f *Feed) SetMETARs(flight int, metars []fisb.METAR) {
	f.mu.Lock()

	// Under f.mu, as weatherDue's: one read before it could prune the
	// METARs of a flight begun meanwhile.
	running, now := f.SimFlight(), time.Now()
	w := &f.weather
	w.pruneLocked(running, now)

	if running != 0 && flight == running {
		if w.metars == nil {
			w.metars = map[string]heldMETAR{}
		}

		for _, m := range metars {
			w.metars[m.Station] = heldMETAR{at: now, metar: m}
		}

		w.capLocked()
	}

	line := w.stationsLine(w.sortedLocked())
	f.mu.Unlock()

	f.logGDL90(line)
}

// pruneLocked drops the METARs of a flight before flight, the sim's now,
// and those kept for metarKeep by now.
func (w *weather) pruneLocked(flight int, now time.Time) {
	if flight != w.flight {
		w.flight = flight
		w.clearLocked()
	}

	for station, held := range w.metars {
		if now.Sub(held.at) >= metarKeep {
			delete(w.metars, station)
		}
	}
}

// clearLocked drops all the METARs, and the ground station's place: of a
// flight, or a session, before.
func (w *weather) clearLocked() {
	clear(w.metars)

	w.placed = false
}

// capLocked drops the oldest METARs beyond maxMETARs.
func (w *weather) capLocked() {
	for len(w.metars) > maxMETARs {
		var oldest string

		for station, held := range w.metars {
			if oldest == "" || held.at.Before(w.metars[oldest].at) {
				oldest = station
			}
		}

		delete(w.metars, oldest)
	}
}

// sortedLocked are the METARs kept, by station.
func (w *weather) sortedLocked() []fisb.METAR {
	out := make([]fisb.METAR, 0, len(w.metars))
	for _, held := range w.metars {
		out = append(out, held.metar)
	}

	slices.SortFunc(out, func(a, b fisb.METAR) int { return cmp.Compare(a.Station, b.Station) })

	return out
}

// stationsLine is the log's line of the stations of metars, those kept,
// by station, e.g. "gdl90: weather: 2 METARs of the sim's, as FIS-B
// uplinks: EDAQ, EDDP": "" while they are those it told last, or none
// were ever told.
func (w *weather) stationsLine(metars []fisb.METAR) string {
	stations := make([]string, len(metars))

	for i := range metars {
		stations[i] = metars[i].Station
	}

	line := ""

	switch len(metars) {
	case 0:
		if w.said != "" {
			line = "gdl90: weather: no METARs of the sim's left to send"
		}
	case 1:
		line = "gdl90: weather: 1 METAR of the sim's, as FIS-B uplinks: " + stations[0]
	default:
		line = fmt.Sprintf("gdl90: weather: %d METARs of the sim's, as FIS-B uplinks: %s",
			len(metars), strings.Join(stations, ", "))
	}

	if line == w.said || line == "" {
		return ""
	}

	w.said = line

	return line
}

// weatherDue are the Uplink Data messages of the METARs kept, to send at
// now, once a second, from the flight's ground station: placed at lat and
// lon, the own aircraft's, with the flight's first uplink, and kept there
// for it, see clearLocked. None while none is kept, e.g. of the flight, see
// SetMETARs.
func (f *Feed) weatherDue(lat, lon float64, now time.Time) [][]byte {
	f.mu.Lock()

	w := &f.weather
	w.pruneLocked(f.SimFlight(), now)

	metars := w.sortedLocked()
	line := w.stationsLine(metars)

	if len(metars) > 0 && !w.placed {
		w.lat, w.lon, w.placed = lat, lon, true
	}

	lat, lon = w.lat, w.lon
	f.mu.Unlock()

	f.logGDL90(line)

	payloads := fisb.Uplinks(metars, lat, lon, now)
	msgs := make([][]byte, len(payloads))

	for i, p := range payloads {
		msgs[i] = gdl90.Uplink(p, now)
	}

	return msgs
}
