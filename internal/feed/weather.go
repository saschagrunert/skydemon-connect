package feed

import (
	"cmp"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
	"github.com/saschagrunert/skydemon-connect/internal/gdl90"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The sim's METARs, which the EFB app hands over, see SetMETARs, go with
// GDL90 as FIS-B, the weather of ADS-B receivers, see fisb.Uplinks: in
// Uplink Data messages, while a flight runs, each from a ground station
// of its own at its airport, where the EFB app tells where that lies,
// see fisb.METAR.Place, so that SkyDemon draws an antenna at each; the
// others together from the flight's ground station, placed where the own
// aircraft was as the first of them went. Each station sends once a
// second, as a ground station broadcasts, which an EFB takes as in reach
// while they come, e.g. SkyDemon's antenna of it, and in a slot of its
// own. None ever moves: SkyDemon takes a station elsewhere for another
// one, which it would draw anew, the one before out of reach. One whose
// METAR is dropped stops, as a real one out of reach: SkyDemon shows it
// as such.

const (
	// metarKeep is how long a METAR is kept after it came, if none of
	// its station comes meanwhile: the EFB app sends them every few
	// minutes.
	metarKeep = 2 * time.Hour
	// flightSlot is the slot of the flight's ground station, see
	// fisb.GroundStation; the airports' have the others, one each, of
	// fisb.MaxMETARs kept at most, see capLocked. The EFB app sends as
	// many at most, some 14 as a rule, see routeserver.MaxMETARs.
	flightSlot = 1
)

// heldMETAR is a METAR kept, when it came, and seq, which counts up with
// each kept, see capLocked; slot is its airport's ground station's, while
// placed, see slotLocked.
type heldMETAR struct {
	at    time.Time
	metar fisb.METAR
	seq   int
	slot  int
}

// weather is the sim's METARs kept, under the feed's lock.
type weather struct {
	// metars are those kept, by station, of the sim's flight flight, see
	// Feed.SimFlight; said is the log's last line of them, see
	// stationsLine, and noted the last notes of how the EFB app's lookups
	// went, of the flight and session, but the count found, see
	// notesLine. The ground station is at lat
	// and lon while placed, see weatherDue. sessions counts the sessions
	// with the sim that ended or began, see WeatherSet; seq the METARs
	// kept, see heldMETAR. freed is when each slot was last freed, by
	// frees, which counts the slots freed, 0 for never, see slotLocked.
	metars   map[string]heldMETAR
	said     string
	noted    string
	flight   int
	sessions int
	seq      int
	frees    int
	freed    [fisb.MaxSlot + 1]int
	lat, lon float64
	placed   bool
}

// WeatherSet is the set of the sim's METARs kept, while they are sent, see
// SetMETARs, and so wanted: while GDL90 is, over UDP, to a target, see
// GDL90Targets, and the sim runs a flight; 0 while not. It is 1 and more,
// one more with each session with the sim that ends or begins, see
// SetConnected, which drops those kept, so that the EFB app, whose
// answers tell it, hands them over anew, also where the session's flight
// has the number of the one before. A new flight in a session drops them
// too, which the EFB app tells by the sim's flight, see SimFlight.
func (f *Feed) WeatherSet() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.out.UDP == nil || !f.gdl90 || len(GDL90Targets(f.targets)) == 0 || f.SimFlight() == 0 {
		return 0
	}

	return f.weather.sessions + 1
}

// SetMETARs keeps the latest METAR of each station for the current
// WeatherSet and SimFlight. A hand-over from a previous session can
// have the same flight number, but its set differs. A report goes with
// its ground station when the flight ends, after metarKeep or beyond
// fisb.MaxMETARs, see capLocked. The log names the stations as they
// change, and tells notes, how the EFB app's lookups went, see
// weatherpost.NotesParam, of those taken, after them, as they change:
// also of a hand-over without METARs, which changes none kept.
func (f *Feed) SetMETARs(set, flight int, metars []fisb.METAR, notes string) {
	f.mu.Lock()

	// Under f.mu, as weatherDue's: one read before it could prune the
	// METARs of a flight begun meanwhile.
	running, now := f.SimFlight(), time.Now()
	w := &f.weather
	w.pruneLocked(running, now)

	notesText := ""

	if running != 0 && flight == running && set == w.sessions+1 {
		if w.metars == nil {
			w.metars = map[string]heldMETAR{}
		}

		for _, m := range metars {
			w.keepLocked(m, now)
		}

		w.capLocked(f.sample, f.have)
		w.slotLocked()

		notesText = w.notesLine(notes)
	}

	line := f.lineLocked(weatherKind, w.stationsLine(w.sortedLocked()))

	// Said after the stations' line, as logged.
	var noted logLine
	if notesText != "" {
		noted = f.lineLocked(lookupsKind, notesText)
	}

	f.mu.Unlock()

	f.logGDL90(line)
	f.logGDL90(noted)
}

// pruneLocked drops the METARs of a flight before flight, the sim's now,
// and those kept for metarKeep by now.
func (w *weather) pruneLocked(flight int, now time.Time) {
	if flight != w.flight {
		w.flight = flight
		w.clearLocked()
	}

	// By station, so that their slots are freed in an order of their own,
	// see slotLocked.
	for _, station := range slices.Sorted(maps.Keys(w.metars)) {
		if now.Sub(w.metars[station].at) >= metarKeep {
			w.dropLocked(station)
		}
	}
}

// clearLocked drops all the METARs, and the ground station's place: of a
// flight, or a session, before; and the notes told of them, so that the
// next flight's are told, also the same.
func (w *weather) clearLocked() {
	for _, station := range slices.Sorted(maps.Keys(w.metars)) {
		w.dropLocked(station)
	}

	w.placed = false
	w.noted = ""
}

// dropLocked drops the METAR of station, and frees its slot, if any.
func (w *weather) dropLocked(station string) {
	if slot := w.metars[station].slot; slot != 0 {
		w.frees++
		w.freed[slot] = w.frees
	}

	delete(w.metars, station)
}

// keepLocked keeps metar, come at now, in place of its station's before,
// if any: one placed before stays where it was, in its slot, as an
// airport's ground station never moves, also where metar isn't placed, or
// is elsewhere.
func (w *weather) keepLocked(metar fisb.METAR, now time.Time) {
	w.seq++
	held := heldMETAR{at: now, metar: metar, seq: w.seq}

	if before, ok := w.metars[metar.Station]; ok && before.metar.Placed {
		held.metar.Lat, held.metar.Lon, held.metar.Placed = before.metar.Lat, before.metar.Lon, true
		held.slot = before.slot
	}

	w.metars[metar.Station] = held
}

// capLocked drops the METARs beyond fisb.MaxMETARs: those of the oldest
// hand-over first, so that none of a later one goes while one of an
// earlier is kept, e.g. the destination's, which a hand-over after
// lacked, for nearby airports since passed; of one hand-over, the
// farthest from own, the own aircraft, first, while have, else the last
// kept, as the EFB app sends the route's first.
func (w *weather) capLocked(own position.Sample, have bool) {
	for len(w.metars) > fisb.MaxMETARs {
		var drop string

		for station := range w.metars {
			if drop == "" || w.dropsBefore(w.metars[station], w.metars[drop], own, have) {
				drop = station
			}
		}

		w.dropLocked(drop)
	}
}

// dropsBefore reports whether capLocked drops a before b, see there.
func (w *weather) dropsBefore(a, b heldMETAR, own position.Sample, have bool) bool {
	if !a.at.Equal(b.at) {
		return a.at.Before(b.at)
	}

	if have {
		if da, db := w.awayM(a, own), w.awayM(b, own); da != db {
			return da > db
		}
	}

	return a.seq > b.seq
}

// awayM is how far held's ground station is from own, in meters: its
// airport's, else the flight's, which is placed at the own aircraft
// while not yet placed.
func (w *weather) awayM(held heldMETAR, own position.Sample) float64 {
	switch {
	case held.metar.Placed:
		return position.DistanceM(own.Lat, own.Lon, held.metar.Lat, held.metar.Lon)
	case w.placed:
		return position.DistanceM(own.Lat, own.Lon, w.lat, w.lon)
	}

	return 0
}

// slotLocked gives each METAR placed without a slot its airport's ground
// station's, by station: of the slots after flightSlot that none kept
// has, the one freed longest ago, any never used first, the lowest first,
// so that a slot is another station's as late as can be. fisb.MaxMETARs
// kept at most leave one.
func (w *weather) slotLocked() {
	var used [fisb.MaxSlot + 1]bool

	for _, held := range w.metars {
		used[held.slot] = true
	}

	for _, station := range slices.Sorted(maps.Keys(w.metars)) {
		held := w.metars[station]
		if !held.metar.Placed || held.slot != 0 {
			continue
		}

		for slot := flightSlot + 1; slot <= fisb.MaxSlot; slot++ {
			if !used[slot] && (held.slot == 0 || w.freed[slot] < w.freed[held.slot]) {
				held.slot = slot
			}
		}

		used[held.slot] = true
		w.metars[station] = held
	}
}

// sortedLocked are the METARs kept, by station.
func (w *weather) sortedLocked() []heldMETAR {
	out := slices.Collect(maps.Values(w.metars))

	slices.SortFunc(out, func(a, b heldMETAR) int {
		return cmp.Compare(a.metar.Station, b.metar.Station)
	})

	return out
}

// stationsLine is the log's line of the stations of metars, those kept,
// by station, e.g. "gdl90: weather: 3 METARs of the sim's, as FIS-B
// uplinks from their airports: EDAQ, EDDP; from the flight's ground
// station: EDCK": "" while it is the one it told last, or none were ever
// told.
func (w *weather) stationsLine(metars []heldMETAR) string {
	line := ""

	switch len(metars) {
	case 0:
		if w.said != "" {
			line = "gdl90: weather: no METARs of the sim's left to send"
		}
	case 1:
		line = "gdl90: weather: 1 METAR of the sim's, as FIS-B uplinks " + fromText(metars)
	default:
		line = fmt.Sprintf("gdl90: weather: %d METARs of the sim's, as FIS-B uplinks %s",
			len(metars), fromText(metars))
	}

	if line == w.said || line == "" {
		return ""
	}

	w.said = line

	return line
}

// FoundCount is, in the notes of the EFB app's lookups, how many airports
// its search found, which notesLine leaves out of the comparison, e.g.
// ", of 42 found within 50 NM": the EFB app's FOUND_COUNT, as
// contract_internal_test.go checks.
var FoundCount = regexp.MustCompile(`, of \d+ found within \d+ NM`)

// notesLine is the log's line of notes, how the EFB app's lookups of the
// METARs went, see weatherpost.NotesParam, e.g. "gdl90: weather:
// lookups: nearby, nearest first: EDDP EDAC's METAR, EDAQ none; stopped
// after 30 lookups, of 42 found within 50 NM": "" for none, or while it
// is the one told last but for the count found, see FoundCount, which
// changes as the aircraft flies, nearly with each hand-over, and is told
// only with another change.
func (w *weather) notesLine(notes string) string {
	if notes == "" {
		return ""
	}

	noted := FoundCount.ReplaceAllString(notes, "")
	if noted == w.noted {
		return ""
	}

	w.noted = noted

	return "gdl90: weather: lookups: " + notes
}

// fromText is the log's text of where metars, by station, go from, e.g.
// "from their airports: EDAQ, EDDP; from the flight's ground station:
// EDCK", see stationsLine.
func fromText(metars []heldMETAR) string {
	var airports, flight []string

	for i := range metars {
		if metars[i].metar.Placed {
			airports = append(airports, metars[i].metar.Station)
		} else {
			flight = append(flight, metars[i].metar.Station)
		}
	}

	var from []string

	switch {
	case len(airports) == 1:
		from = append(from, "from its airport: "+airports[0])
	case len(airports) > 0:
		from = append(from, "from their airports: "+strings.Join(airports, ", "))
	}

	if len(flight) > 0 {
		from = append(from, "from the flight's ground station: "+strings.Join(flight, ", "))
	}

	return strings.Join(from, "; ")
}

// weatherDue are the Uplink Data messages of the METARs kept, to send at
// now, once a second: each placed from its airport's ground station, see
// SetMETARs, the others from the flight's, placed at lat and lon, the own
// aircraft's, with the first of them, and kept there for the flight, see
// clearLocked; each station's in uplinks of its own, the flight's first.
// None while none is kept, e.g. of the flight, see SetMETARs.
func (f *Feed) weatherDue(lat, lon float64, now time.Time) [][]byte {
	f.mu.Lock()

	w := &f.weather
	w.pruneLocked(f.SimFlight(), now)

	metars := w.sortedLocked()
	line := f.lineLocked(weatherKind, w.stationsLine(metars))

	if !w.placed && slices.ContainsFunc(metars, func(h heldMETAR) bool { return !h.metar.Placed }) {
		w.lat, w.lon, w.placed = lat, lon, true
	}

	flight := fisb.GroundStation{Lat: w.lat, Lon: w.lon, Slot: flightSlot}
	f.mu.Unlock()

	f.logGDL90(line)

	var (
		unplaced []fisb.METAR
		airports [][]byte
	)

	for _, held := range metars {
		if !held.metar.Placed {
			unplaced = append(unplaced, held.metar)

			continue
		}

		at := fisb.GroundStation{Lat: held.metar.Lat, Lon: held.metar.Lon, Slot: held.slot}
		airports = append(airports, fisb.Uplinks([]fisb.METAR{held.metar}, at, now)...)
	}

	payloads := append(fisb.Uplinks(unplaced, flight, now), airports...)
	msgs := make([][]byte, len(payloads))

	for i, p := range payloads {
		msgs[i] = gdl90.Uplink(p, now)
	}

	return msgs
}
