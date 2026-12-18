// Package feed sends the newest aircraft position to the outputs at a fixed
// rate and reports its status to the UI.
package feed

import (
	"io"
	"log"
	"math"
	"net/netip"
	"slices"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/report"
)

// RateHz is the update rate. Real GPS receivers send 1-10 fixes a second; 30
// matches the sim's frame rate closely enough for a smooth moving map.
const RateHz = 30

// A position that doesn't change is sent as standing still: EFBs that
// extrapolate between fixes would otherwise move a frozen aircraft on at
// its last ground speed. A paused sim sends the same position again, which
// counts after staleFrames frames (half a second at 30 fps); a hung one
// sends nothing, which counts after staleAfter. The count, not a time, is
// used for frames, so that a sim that runs slowly isn't taken for paused.
const (
	staleFrames = 15
	staleAfter  = 2 * time.Second
)

// maxAhead caps how far a position is moved on to the time it is sent: a
// fix is sent at RateHz, whatever the sim's frame rate, so it is moved on
// along its track by the time since its frame came, or since it last moved. Without that, at 45
// fps the step between packets alternates between one and two frames, at
// 25 fps every sixth packet repeats one. Past maxAhead the sim is late,
// e.g. stuttering, and guessing further would only overshoot.
const maxAhead = 100 * time.Millisecond

// outputSettle is how long an output must keep failing before it counts as
// failing, logged and shown, and keep working before it counts as working
// again: one that flaps, e.g. a send failing every other time, doesn't log
// and pop a balloon on every flip.
const outputSettle = 2 * time.Second

// The Reporter keys of the outputs; each UDP target has its own, udpKey.
// keyUDP is the UDP output's own, when no target resolves: a subject of
// its own after udpPrefix, as the resolver logs "udp: no target
// resolves" too, and "udp: working again" wouldn't say what works.
const (
	udpPrefix = "udp"
	keyUDP    = udpPrefix + ": positions"
	keySerial = "nmea"
)

// UDPWriter sends a datagram; *net.UDPConn is one.
type UDPWriter interface {
	WriteToUDPAddrPort(b []byte, addr netip.AddrPort) (int, error)
}

// Outputs are the destinations of the feed; without any, as in tests, it
// sends nowhere. They don't change after New; the UDP destinations are set
// with SetTargets.
type Outputs struct {
	// UDP sends ForeFlight XGPS, XATT and XTRAFFIC messages to the
	// targets, and GDL90 to their addresses, see GDL90Targets. Leave it
	// nil (not a nil *net.UDPConn) when there is no UDP output.
	UDP UDPWriter
	// Name is the simulator name in the messages.
	Name       string
	NoAttitude bool
	// NoGDL90 starts the feed without GDL90, which SetGDL90 turns on.
	NoGDL90 bool
	// Serial receives NMEA sentences, e.g. a (virtual) COM port, called
	// SerialName in messages.
	Serial     io.Writer
	SerialName string
}

// fix holds a position to send, when it was taken and the feed's
// generation then, so the serial writer can drop outdated fixes.
type fix struct {
	at     time.Time
	sample position.Sample
	gen    uint64
}

// Feed holds the shared state between the simulator input, the senders
// and the UI. All methods are safe for concurrent use.
//
// A position is sent while the sim is live (connected and in a flight) and
// has sent one since it became live. A paused sim sends no new position,
// but a real GPS keeps reporting, so the last one is repeated, standing
// still, until the sim is no longer live.
type Feed struct {
	nmea chan fix
	errs *report.Reporter
	// flight follows the flight the sim runs, see Flight.
	flight flightTracker
	out    Outputs
	// moved is when sample came, or last moved: a new frame at the same
	// position doesn't make it fresh. same counts the frames since that
	// did not move.
	moved   time.Time
	same    int
	frames  frameRate
	targets []netip.AddrPort
	// named are the targets the user named, see SetTargets.
	named []netip.AddrPort
	// keys are the Reporter keys of targets, see udpKey, made once, not
	// for every send.
	keys []string
	// udpBuf holds the messages sendUDP sends, reused for every position:
	// only Run's loop calls it, one call at a time.
	udpBuf []byte
	// forgotten holds the gen at which each output's key was last
	// forgotten, gen counting up with each change that
	// forgets: an outcome of a send begun before, reported once its key
	// was forgotten, is forgotten again, so that it doesn't bring the key
	// back as it was. Those of targets no longer sent to go, see
	// pruneLocked.
	forgotten map[string]uint64
	gen       uint64
	// traffic are the other aircraft, sent at trafficHz; trafficFunc,
	// when set, makes them instead. told tracks when the sim reported
	// each target's position, by ICAO address, see SetTraffic.
	traffic     []position.Traffic
	told        map[uint32]toldAt
	trafficFunc TrafficFunc
	// err is the input's error, from SetError. Whether an output fails
	// is errs's to say.
	err    string
	sample position.Sample
	mu     sync.Mutex
	// have is true while sample is a position from the current session.
	have bool
	// live is true while the sim is connected and in a flight.
	live bool
	// connected is true while a session with the sim is up.
	connected bool
	// gdl90 is true while GDL90 is sent, see SetGDL90.
	gdl90 bool
	// gdl90Said is the log's last line on GDL90, see tellGDL90Locked.
	gdl90Said string
	// lines counts the lines said for the log, see lineLocked; logged,
	// under logMu, is the count of the last logged of each kind, see
	// logGDL90.
	lines  uint64
	logMu  sync.Mutex
	logged [lineKinds]uint64
	// weather is the sim's METARs, which go with GDL90, see SetMETARs.
	weather weather
	l       *log.Logger
}

// New returns a feed sending to out, logging output failures to l.
func New(out Outputs, l *log.Logger) *Feed {
	return &Feed{
		nmea:      make(chan fix, 1),
		out:       out,
		errs:      report.NewSettled(l, outputSettle),
		forgotten: map[string]uint64{},
		gdl90:     !out.NoGDL90,
		l:         l,
	}
}

// Update stores the newest sample from the sim. A sample at 0°/0° means
// that the sim is loading or in its menu: the feed stops sending until a
// real position arrives, so that the EFB doesn't show the last flight.
// Samples with NaN or infinite values, or off the globe, are dropped.
func (f *Feed) Update(s position.Sample) {
	if !s.IsFinite() || !position.ValidLatLon(s.Lat, s.Lon) {
		return
	}

	now := time.Now()
	f.flight.update(s, now)

	f.mu.Lock()
	defer f.mu.Unlock()

	if s.IsNullIsland() {
		if f.have {
			f.forgottenLocked([]string{keySerial})
		}

		f.have = false

		return
	}

	f.frames.count(now)

	if !f.have || !samePlace(&s, &f.sample) || s.AltM != f.sample.AltM {
		f.moved, f.same = now, 0
	} else {
		f.same++
	}

	f.sample, f.have, f.err = s, true, ""
}

// samePlace reports whether a and b are at the same latitude and
// longitude, as of a sim that sends the same position again, e.g. paused.
func samePlace(a, b *position.Sample) bool { return a.Lat == b.Lat && a.Lon == b.Lon }

// frameRate measures how many frames a second the sim sends, over windows
// of a second.
type frameRate struct {
	start, last time.Time
	frames      int
	perSecond   int
}

func (r *frameRate) count(now time.Time) {
	// After a gap, e.g. a pause, measure afresh: the frames from before it
	// over the whole gap would give a rate far too low.
	if r.start.IsZero() || now.Sub(r.last) > time.Second {
		r.start, r.frames, r.perSecond = now, 0, 0
	}

	if d := now.Sub(r.start); d >= time.Second {
		r.perSecond = int(math.Round(float64(r.frames) / d.Seconds()))
		r.start, r.frames = now, 0
	}

	r.frames++
	r.last = now
}

// at returns the rate at now: 0 once no frame came for a second.
func (r *frameRate) at(now time.Time) int {
	if now.Sub(r.last) > time.Second {
		return 0
	}

	return r.perSecond
}

// SetLive records whether the sim is connected and in a flight. Either
// change starts over: a new session doesn't repeat the previous one's last
// position, and an ended one stops the feed, so that the EFB shows the GPS
// as lost. Going live counts a new flight, see SimFlight, even on a
// restart without a position at 0°/0° between flights. A pause ends too.
// The sim tells it again as it goes live, see simconnect.Handlers.Paused.
func (f *Feed) SetLive(live bool) {
	f.flight.setLive(live)

	f.mu.Lock()

	if live == f.live {
		f.mu.Unlock()

		return
	}

	f.live, f.have = live, false

	// Outputs are judged afresh: an error from before, e.g. of a COM port
	// that came back meanwhile, would otherwise show as a new problem
	// until the next writes settle.
	keys := append([]string{keyUDP, keySerial}, f.keys...)
	f.forgottenLocked(keys)
	f.mu.Unlock()

	f.forget(keys)
}

// SetConnected records whether a session with the sim is up, in a flight
// or not, for Status. A session's end ends its flight, see Flight, and
// its pause, and the next counts its flights anew, see SimFlight; the
// sim's METARs go with either, see SetMETARs.
func (f *Feed) SetConnected(connected bool) {
	f.flight.setConnected(connected)

	f.mu.Lock()

	// A session's end, or a new one, which counts its flights from 1
	// again, leaves none of the sim's METARs: see SetMETARs.
	var line logLine

	if connected != f.connected {
		f.weather.clearLocked()
		f.weather.sessions++
		line = f.lineLocked(weatherKind, f.weather.stationsLine(nil))
	}

	f.connected = connected
	f.mu.Unlock()

	f.logGDL90(line)
}

// SetPaused records whether the sim is paused, the active pause too: the
// time the aircraft has stopped doesn't count meanwhile, see
// position.Flight.Stopped, for maxPause at most, and only until the
// aircraft moves, which a paused one doesn't, see pauseSettle; nor is the
// traffic moved on, see SetTraffic. The pause ends also as the sim goes
// live or not, and with the session or the flight.
func (f *Feed) SetPaused(paused bool) { f.flight.setPaused(paused) }

// SetError puts the feed into the Failed state until the next Update or
// SetError(nil).
func (f *Feed) SetError(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.err = ""
	if err != nil {
		f.err = err.Error()
	}
}

// Targets returns the UDP destinations.
func (f *Feed) Targets() []netip.AddrPort {
	f.mu.Lock()
	defer f.mu.Unlock()

	return slices.Clone(f.targets)
}

// FailingTargets returns the UDP destinations that sending to counts as
// failing, see outputSettle.
func (f *Feed) FailingTargets() []netip.AddrPort {
	f.mu.Lock()
	defer f.mu.Unlock()

	var failing []netip.AddrPort

	for i, t := range f.targets {
		if f.errs.Failing(f.keys[i]) {
			failing = append(failing, t)
		}
	}

	return failing
}

// SetTargets replaces the UDP destinations, e.g. after a network change.
// named are those of t the user named, e.g. a tablet, rather than auto
// added, see targets.Resolver.Named: UDP fails while sending to every one
// of them fails, see udpFailureLocked. The log tells where GDL90 goes
// from then on, if that changed, see tellGDL90Locked.
func (f *Feed) SetTargets(t, named []netip.AddrPort) {
	f.mu.Lock()

	// A target that comes back later and fails the same way is news.
	var gone []string

	for _, old := range f.targets {
		if !slices.Contains(t, old) {
			gone = append(gone, udpKey(old))
		}
	}

	f.targets, f.named, f.keys = t, named, make([]string, len(t))
	for i, to := range t {
		f.keys[i] = udpKey(to)
	}

	line := f.lineLocked(gdl90Kind, f.tellGDL90Locked())
	f.forgottenLocked(gone)
	f.mu.Unlock()

	f.forget(gone)
	f.logGDL90(line)
}

// Flight is the aircraft in the flight the sim runs, and whether there
// is one: none before its first position, after the main menu or
// loading, or once the session ended. A pause, including the Esc menu,
// leaves the flight in progress, see SimFlight.
func (f *Feed) Flight() (position.Flight, bool) { return f.flight.flight() }

// SimFlight counts the flights the sim started running in the session
// with it, as its Sim event tells, see SetLive: 1 for the first, one more
// with each after, also one MSFS restarted, which passes no menu. A new
// session counts from 1 again, see SetConnected: one that connected again
// during a flight, e.g. after the connection broke, is no new flight to
// the plugins, which take only a higher number for one. 0 while none
// runs: in a menu, loading, or without a session. A pause, also the Esc
// menu, doesn't count: the Sim event doesn't come with it.
func (f *Feed) SimFlight() int { return f.flight.simFlight() }

// state is what the feed does at one moment.
type state struct {
	sample position.Sample
	kind   Kind
	send   bool
}

// stateLocked is the one place that decides what the feed does: the sample
// at now, whether to send it and the Kind the UI shows, Sending also while
// an output fails, which Status tells: the positions are sent then too,
// so that it is retried, and each send needn't ask.
func (f *Feed) stateLocked(now time.Time) state {
	st := state{sample: f.sample, kind: Sending, send: f.err == "" && f.have && f.live}
	if f.same >= staleFrames || now.Sub(f.moved) > staleAfter {
		st.sample.GSKnots, st.sample.VSFpm = 0, 0
	}

	switch {
	case f.err != "":
		st.kind = Failed
	case !st.send:
		st.kind = Waiting
	}

	return st
}

// toSendLocked returns the position to send at now, moved on by up to
// maxAhead (see there) from when it last moved, and whether to send one.
// It moves as fast as the sim runs, see position.Sample.SimRate: its
// ground speed is of the sim's time.
// Once it counts as standing still it is sent with ground and vertical
// speed 0, see stateLocked, but still moved on with its own: it stays
// where the last packets put it instead of stepping back.
func (f *Feed) toSendLocked(now time.Time) (position.Sample, bool) {
	st := f.stateLocked(now)

	s := f.sample.Ahead(f.sample.SimDuration(min(now.Sub(f.moved), maxAhead)))
	s.GSKnots, s.VSFpm = st.sample.GSKnots, st.sample.VSFpm

	return s, st.send
}
