// Package feed sends the newest aircraft position to the outputs at a fixed
// rate and reports its status to the UI.
package feed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/netip"
	"slices"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/nmea"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/serial"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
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

// maxStopStep is the most of the time between two positions that counts
// as stopped, see flightLocked: the sim sends one each frame.
const maxStopStep = time.Second

// maxPause is how long a pause, see SetPaused, holds the time stopped at
// most: should the sim not say it ended, the aircraft counts as stopped
// again after it.
const maxPause = 10 * time.Minute

// pauseSettle is how long after a pause began a position that moved
// doesn't end it: one from a frame before it may still come.
const pauseSettle = time.Second

// outputSettle is how long an output must keep failing before it counts as
// failing, logged and shown, and keep working before it counts as working
// again: one that flaps, e.g. a send failing every other time, doesn't log
// and pop a balloon on every flip.
const outputSettle = 2 * time.Second

// The Reporter keys of the outputs; each UDP target has its own, udpKey.
const (
	keyUDP    = "feed: udp"
	keySerial = "feed: serial"
)

// What the tray says about failing UDP output; the details go to the log.
// Each fits MaxErrLen, as does namedFail's.
const (
	udpFailsText   = "UDP: sending to every target fails, see the log"
	namedFailsText = "UDP: sending to the targets you named fails, see the log"
	noTargetsText  = "UDP: no target host name resolves, see the log"
)

// errNoTargets is logged while no UDP target resolves.
var errNoTargets = errors.New("no target resolves")

// namedFail is what the tray says while sending fails to named, the
// targets the user named other than loopback: it lists them, without the
// default port, where they fit MaxErrLen.
func namedFail(named []netip.AddrPort) string {
	msg := "UDP: sending to " + targets.List(named).Format(foreflight.Port) +
		" fails, see the log"
	if len(msg) > MaxErrLen {
		return namedFailsText
	}

	return msg
}

// serialFails is what the tray says about a failing COM port, named name.
func serialFails(name string) string {
	if name == "" {
		name = "COM port"
	}

	return name + ": not working (is it plugged in, and an app reading the other end?), see the log"
}

// Kind is the coarse state the tray icon shows.
type Kind int

const (
	// Waiting means there is no position to send: the sim is not running,
	// loading or in its menu. Status.Connected tells which.
	Waiting Kind = iota
	// Sending means positions are being sent.
	Sending
	// Failed means a problem that needs the user, e.g. no SimConnect.dll,
	// or an output that every send fails on.
	Failed
)

// Status is a snapshot for the UI.
type Status struct {
	Sample position.Sample
	Err    string
	Kind   Kind
	// FrameRate is how many frames a second the sim sent over the last
	// second, 0 when not known: positions go out at RateHz regardless, so
	// this shows how often they are new.
	FrameRate int
	// Connected: a session with MSFS is up, in a flight or not.
	Connected bool
}

// errorPrefix starts the String of a Failed Status.
const errorPrefix = "Error: "

// The tray's tooltip: the title line, then the String of the Status, in
// TooltipRoom characters, NOTIFYICONDATAW's Tip less its NUL.
const (
	TooltipTitle = "SkyDemonConnect\n"
	TooltipRoom  = 127
)

// MaxErrLen is the room for Status.Err in the tray's tooltip. The failures
// the feed reports fit it.
const MaxErrLen = TooltipRoom - len(TooltipTitle) - len(errorPrefix)

// String is a one-line description, used for the console and the tooltip.
func (s Status) String() string {
	switch s.Kind {
	case Failed:
		return errorPrefix + s.Err
	case Sending:
		pos := fmt.Sprintf("%.0f ft · %.0f kt · trk %03.0f",
			s.Sample.AltM/position.FeetToMeters, s.Sample.GSKnots,
			position.RoundAngle(s.Sample.TrackTrue, 0))
		if s.FrameRate > 0 {
			return fmt.Sprintf("%d fps · %s", s.FrameRate, pos)
		}

		return pos
	case Waiting:
	}

	if s.Connected {
		return "Connected to MSFS, waiting for a flight"
	}

	return "Waiting for MSFS…"
}

// UDPWriter sends a datagram; *net.UDPConn is one.
type UDPWriter interface {
	WriteToUDPAddrPort(b []byte, addr netip.AddrPort) (int, error)
}

// Outputs are the destinations of the feed; without any, as in tests, it
// sends nowhere. They don't change after New; the UDP destinations are set
// with SetTargets.
type Outputs struct {
	// UDP sends ForeFlight XGPS, XATT and XTRAFFIC messages to the
	// targets. Leave it nil (not a nil *net.UDPConn) when there is no UDP
	// output.
	UDP UDPWriter
	// Name is the simulator name in the messages.
	Name       string
	NoAttitude bool
	// Serial receives NMEA sentences, e.g. a (virtual) COM port, called
	// SerialName in messages.
	Serial     io.Writer
	SerialName string
}

// fix is a position to write as NMEA, and when it was taken, at the
// feed's gen then.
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
	out  Outputs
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
	// forgotten, gen counting up with each SetLive or SetTargets that
	// forgets: an outcome of a send begun before, reported once its key
	// was forgotten, is forgotten again, so that it doesn't bring the key
	// back as it was.
	forgotten map[string]uint64
	gen       uint64
	// traffic are the other aircraft, sent at trafficHz, as the sim told
	// at trafficAt; trafficFunc, when set, makes them instead. told is
	// where each target, by its ICAO address, was first told to be at
	// its latest position, made anew by each SetTraffic.
	traffic     []position.Traffic
	trafficAt   time.Time
	told        map[uint32]toldAt
	trafficFunc TrafficFunc
	// err is the input's error, from SetError. Whether an output fails
	// is errs's to say.
	err    string
	sample position.Sample
	mu     sync.Mutex
	// have is true while sample is a position from the current session.
	have bool
	// airborneAt is when the aircraft last flew in the flight the sim
	// runs, see position.Flight; newFlight that the next position starts
	// another flight: none came yet since the sim was in its menu or
	// loading, as a position at 0°/0° tells, or since a session ended.
	airborneAt time.Time
	newFlight  bool
	// stopped is how long of the sim's time the aircraft has been on the
	// ground below position.TaxiKnots, see position.Flight.Stopped, until
	// stoppedAt, when its last position came, zero while it isn't, or no
	// position came since the sim last went live. paused is whether the
	// sim is paused, the active pause too, since pausedAt: its time
	// doesn't count, see flightLocked.
	stopped   time.Duration
	stoppedAt time.Time
	paused    bool
	pausedAt  time.Time
	// live is true while the sim is connected and in a flight.
	live bool
	// connected is true while a session with the sim is up.
	connected bool
}

// New returns a feed sending to out, logging output failures to l.
func New(out Outputs, l *log.Logger) *Feed {
	return &Feed{
		nmea:      make(chan fix, 1),
		out:       out,
		errs:      report.NewSettled(l, outputSettle),
		forgotten: map[string]uint64{},
		newFlight: true,
	}
}

// Update stores the newest sample from the sim. A sample at 0°/0° means
// that the sim is loading or in its menu: the feed stops sending until a
// real position arrives, so that the EFB doesn't show the last flight.
// Samples with NaN or infinite values are dropped.
func (f *Feed) Update(s position.Sample) {
	if !s.IsFinite() {
		return
	}

	f.mu.Lock()
	defer f.mu.Unlock()

	if s.IsNullIsland() {
		f.have, f.newFlight, f.stopped, f.stoppedAt = false, true, 0, time.Time{}
		f.paused = false

		return
	}

	now := time.Now()
	f.frames.count(now)

	if f.newFlight {
		f.newFlight, f.airborneAt = false, time.Time{}
	}

	f.flightLocked(s, now)

	if !f.have || s.Lat != f.sample.Lat || s.Lon != f.sample.Lon {
		f.moved, f.same = now, 0
	} else {
		f.same++
	}

	f.sample, f.have, f.err = s, true, ""
}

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
// as lost. The aircraft counts as stopped anew from its next position: an
// Esc menu on a landing run isn't time stopped. A pause ends too: the sim
// tells it again as it goes live, see simconnect.Handlers.Paused.
func (f *Feed) SetLive(live bool) {
	f.mu.Lock()

	if live == f.live {
		f.mu.Unlock()

		return
	}

	f.live, f.have, f.stopped, f.stoppedAt, f.paused = live, false, 0, time.Time{}, false

	// Outputs are judged afresh: an error from before, e.g. of a COM port
	// that came back meanwhile, would otherwise show as a new problem
	// until the next writes settle.
	f.forgetLocked(append([]string{keyUDP, keySerial}, f.keys...))
}

// SetConnected records whether a session with the sim is up, in a flight
// or not, for Status. A session's end ends its pause.
func (f *Feed) SetConnected(connected bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.connected = connected
	if !connected {
		f.newFlight, f.paused = true, false
	}
}

// SetPaused records whether the sim is paused, the active pause too: the
// time the aircraft has stopped doesn't count meanwhile, see
// position.Flight.Stopped, for maxPause at most, and only until the
// aircraft moves, which a paused one doesn't, see pauseSettle; nor is the
// traffic moved on, see SetTraffic. The pause ends also as the sim goes
// live or not, and with the session or the flight.
func (f *Feed) SetPaused(paused bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if paused && !f.paused {
		f.pausedAt = time.Now()
	}

	f.paused = paused
}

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
// of them fails, see udpFailureLocked.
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

	f.forgetLocked(gone)
}

// Status returns a snapshot for the UI.
func (f *Feed) Status() Status {
	f.mu.Lock()
	defer f.mu.Unlock()

	now := time.Now()
	st := f.stateLocked(now)

	// Only the UI asks whether an output fails: the positions go out
	// either way, see stateLocked.
	why := f.err
	if st.kind == Sending {
		if w := f.outputFailureLocked(); w != outputsWork {
			st.kind, why = Failed, f.outputTextLocked(w)
		}
	}

	return Status{
		Sample:    st.sample,
		Err:       why,
		Kind:      st.kind,
		FrameRate: f.frames.at(now),
		Connected: f.connected,
	}
}

// Flight is the aircraft in the flight the sim runs, and whether there
// is one: none before its first position, after the main menu or
// loading, or once the session ended. The Esc menu, which isn't live,
// holds the flight: its last position stays, see position.Flight.Live.
func (f *Feed) Flight() (position.Flight, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	live := f.have && f.live

	var stopped time.Duration
	if live {
		stopped = f.stopped
	}

	return position.Flight{
		Sample: f.sample, AirborneAt: f.airborneAt, Stopped: stopped, Live: live,
	}, !f.newFlight
}

// trafficHz is how often the other aircraft are sent. Traffic receivers
// report each target about once a second.
const trafficHz = 1

// maxTrafficAge caps how far the other aircraft are moved on to the time
// they are sent, see SetTraffic: the sim answers for aircraft and for
// helicopters once a second each, so an answer is a second old at most,
// unless the sim is late, e.g. stuttering, and guessing further would
// only overshoot.
const maxTrafficAge = 2 * time.Second

// stillAfter is how long the sim's answers keep a target's position
// before it counts as still, see SetTraffic: the sim answers for each
// target about once a second, with a new position while it moves.
const stillAfter = 2 * time.Second

// maxTraffic is how many of the other aircraft are sent, see nearest: a
// busy airport with injected traffic can have hundreds.
const maxTraffic = 50

// parkedKnots is the ground speed below which a target on the ground
// counts as parked.
const parkedKnots = 1.0

// How much a target matters, see nearest.
const (
	rankAirborne = iota
	rankMoving
	rankParked
)

// toldAt is a target's position, and when the sim first told it.
type toldAt struct {
	lat, lon float64
	at       time.Time
}

// SetTraffic replaces the other aircraft sent while positions are. They
// are sent where they are by then, moved on along their tracks by the
// time since, see maxTrafficAge, as the own position is; but not while
// the sim is paused, see SetPaused, nor a target whose position the sim
// kept for stillAfter, as paused, also in a pause the sim didn't tell.
func (f *Feed) SetTraffic(t []position.Traffic) {
	now := time.Now()

	f.mu.Lock()
	defer f.mu.Unlock()

	told := make(map[uint32]toldAt, len(t))

	for _, target := range t {
		was, ok := f.told[target.ICAO]
		if !ok || was.lat != target.Lat || was.lon != target.Lon {
			was = toldAt{lat: target.Lat, lon: target.Lon, at: now}
		}

		told[target.ICAO] = was
	}

	f.traffic, f.trafficAt, f.told = t, now, told
}

// Traffic returns the other aircraft SetTraffic set last, as the sim
// told them.
func (f *Feed) Traffic() []position.Traffic {
	f.mu.Lock()
	defer f.mu.Unlock()

	return slices.Clone(f.traffic)
}

// TrafficFunc makes the other aircraft around own, the position about to
// be sent at now.
type TrafficFunc func(own position.Sample, now time.Time) []position.Traffic

// SetTrafficFunc makes the traffic sent with fn, from Run's traffic
// goroutine, one call at a time, instead of SetTraffic's.
func (f *Feed) SetTrafficFunc(fn TrafficFunc) {
	f.mu.Lock()
	f.trafficFunc = fn
	f.mu.Unlock()
}

// Run sends until ctx is done, and returns once nothing writes to the
// outputs anymore, so they can be closed.
func (f *Feed) Run(ctx context.Context) {
	var wg sync.WaitGroup
	defer wg.Wait()

	if f.out.Serial != nil {
		// A slow or unread COM port must not delay UDP, so NMEA is
		// written apart from the ticker.
		wg.Go(func() { f.runSerial(ctx) })
	}

	if f.out.UDP != nil {
		// Hundreds of datagrams a second, should writes block, must not
		// delay the positions either.
		wg.Go(func() { f.runTraffic(ctx) })
	}

	tick := time.NewTicker(time.Second / RateHz)
	defer tick.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-tick.C:
			f.mu.Lock()
			s, send := f.toSendLocked(now)
			f.mu.Unlock()

			if send {
				f.send(s, now)
			}
		}
	}
}

// flightLocked notes when the aircraft of s, at now, flew and how long it
// has stopped, see position.Flight, with mu held. Of the time since the
// position before, only the sim's counts: none while it is paused, see
// SetPaused, at most maxStopStep, as a sim that sends nothing doesn't
// run, and as fast as the sim runs, see position.Sample.SimRate.
func (f *Feed) flightLocked(s position.Sample, now time.Time) {
	if !s.OnGround && s.GSKnots >= position.TaxiKnots {
		f.airborneAt = now
	}

	switch {
	case !s.OnGround || s.GSKnots >= position.TaxiKnots:
		f.stopped, f.stoppedAt = 0, time.Time{}
	case f.stoppedAt.IsZero():
		f.stoppedAt = now
	default:
		f.stopped += f.stopStepLocked(s, now)
		f.stoppedAt = now
	}
}

// stopStepLocked is how much of the time from the position before to s,
// at now, the aircraft stopped counts, see flightLocked, with mu held.
func (f *Feed) stopStepLocked(s position.Sample, now time.Time) time.Duration {
	// A paused aircraft doesn't move: one that does isn't, once the
	// positions sent before the pause have come.
	if f.paused && now.Sub(f.pausedAt) >= pauseSettle &&
		(s.Lat != f.sample.Lat || s.Lon != f.sample.Lon) {
		f.paused = false
	}

	if f.paused && now.Sub(f.pausedAt) < maxPause {
		return 0
	}

	return s.SimDuration(min(now.Sub(f.stoppedAt), maxStopStep))
}

// forgetLocked forgets the errors of keys, and unlocks f.mu: errs.Forget
// is called without the lock, as it may log, which mustn't hold up the
// senders.
func (f *Feed) forgetLocked(keys []string) {
	f.gen++
	for _, k := range keys {
		f.forgotten[k] = f.gen
	}

	f.mu.Unlock()

	for _, k := range keys {
		f.errs.Forget(k)
	}
}

// report reports err for key, of a send begun at gen. A key forgotten
// since is forgotten again: the outcome is of before. Nothing was, while
// gen is still the feed's, which saves looking up the key on every send.
func (f *Feed) report(key string, gen uint64, err error) {
	f.errs.Report(key, err)

	f.mu.Lock()
	late := f.gen > gen && f.forgotten[key] > gen
	f.mu.Unlock()

	if late {
		f.errs.Forget(key)
	}
}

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
		st.sample.GSKnots = 0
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
// Once it counts as standing still it is sent with ground speed 0, but
// still moved on with its own: it stays where the last packets put it
// instead of stepping back.
func (f *Feed) toSendLocked(now time.Time) (position.Sample, bool) {
	st := f.stateLocked(now)

	s := f.sample.Ahead(f.sample.SimDuration(min(now.Sub(f.moved), maxAhead)))
	s.GSKnots = st.sample.GSKnots

	return s, st.send
}

// outputFailure is which output fails, see outputFailureLocked.
type outputFailure int

const (
	outputsWork outputFailure = iota
	// failNoTargets: there is no UDP target, and no serial output.
	failNoTargets
	// failUDP: sending to every UDP target fails.
	failUDP
	// failNamed: sending to every target the user named other than
	// loopback fails, see udpFailureLocked.
	failNamed
	// failSerial: writing to the COM port fails.
	failSerial
)

// outputFailureLocked is the output that fails, outputsWork while they
// work: UDP fails as udpFailureLocked tells, or while there is no target
// and no serial output either. Only Status asks.
func (f *Feed) outputFailureLocked() outputFailure {
	if f.out.UDP != nil {
		switch {
		case len(f.targets) == 0:
			// keyUDP fails only without serial output, see sendUDP.
			if f.errs.Failing(keyUDP) {
				return failNoTargets
			}
		default:
			if w := f.udpFailureLocked(); w != outputsWork {
				return w
			}
		}
	}

	if f.out.Serial != nil && f.errs.Failing(keySerial) {
		return failSerial
	}

	return outputsWork
}

// outputTextLocked is what the UI says about failure w. It doesn't change
// while w doesn't, as the tray shows each new text in a balloon: a
// target that fails or works again, e.g. one of auto's broadcasts, only
// changes its mark in the menu, see FailingTargets.
func (f *Feed) outputTextLocked(w outputFailure) string {
	switch w {
	case failNoTargets:
		return noTargetsText
	case failUDP:
		return udpFailsText
	case failNamed:
		return namedFail(slices.DeleteFunc(slices.Clone(f.named), isLoopback))
	case failSerial:
		return serialFails(f.out.SerialName)
	case outputsWork:
	}

	return ""
}

// udpFailureLocked is how UDP fails, if it does: while sending to every
// target the user named other than loopback fails, e.g. a tablet, which
// a firewall or VPN may block, or to every target. Loopback, 127.0.0.1, takes a
// send also with nothing listening, so it tells nothing of the tablet.
// auto's broadcasts don't count alone: SkyDemon on this PC still gets the
// positions while the network is blocked, and the menu marks them, see
// FailingTargets.
func (f *Feed) udpFailureLocked() outputFailure {
	all, others, works := true, false, false

	for i, t := range f.targets {
		failing := f.errs.Failing(f.keys[i])
		all = all && failing

		if !isLoopback(t) && slices.Contains(f.named, t) {
			others = true
			works = works || !failing
		}
	}

	switch {
	case others && !works:
		return failNamed
	case all:
		return failUDP
	}

	return outputsWork
}

// isLoopback reports whether t is this PC by a loopback address.
func isLoopback(t netip.AddrPort) bool { return t.Addr().Unmap().IsLoopback() }

// send sends s to every output. NMEA goes out at the full rate too, not
// the 1-10 Hz of GPS receivers: a smooth map is the point, and a slow port
// limits itself, since only the newest fix waits for it.
func (f *Feed) send(s position.Sample, now time.Time) {
	if f.out.UDP != nil {
		f.sendUDP(s)
	}

	if f.out.Serial != nil {
		f.mu.Lock()
		gen := f.gen
		f.mu.Unlock()

		f.queueNMEA(fix{sample: s, at: now, gen: gen})
	}
}

// udpKey is the Reporter key of the sends to t.
func udpKey(t netip.AddrPort) string { return keyUDP + " " + t.String() }

// sendUDP sends s to every target. When UDP counts as failing, see
// outputFailureLocked.
func (f *Feed) sendUDP(s position.Sample) {
	buf := foreflight.AppendXGPS(f.udpBuf[:0], f.out.Name, s)

	n := len(buf)
	if !f.out.NoAttitude {
		buf = foreflight.AppendXATT(buf, f.out.Name, s)
	}

	f.udpBuf = buf
	gps, att := buf[:n], buf[n:]

	f.mu.Lock()
	dests, keys, gen := f.targets, f.keys, f.gen
	f.mu.Unlock()

	for i, t := range dests {
		_, err := f.out.UDP.WriteToUDPAddrPort(gps, t)
		if err == nil && len(att) > 0 {
			_, err = f.out.UDP.WriteToUDPAddrPort(att, t)
		}

		f.report(keys[i], gen, err)
	}

	// Having no target is a failure only without serial output.
	var none error
	if len(dests) == 0 && f.out.Serial == nil {
		none = errNoTargets
	}

	f.report(keyUDP, gen, none)
}

// runTraffic sends the traffic at trafficHz while positions are sent,
// until ctx is done.
func (f *Feed) runTraffic(ctx context.Context) {
	tick := time.NewTicker(time.Second / trafficHz)
	defer tick.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-tick.C:
			f.mu.Lock()
			own, send := f.toSendLocked(now)
			traffic, answered, fn, dests := f.traffic, f.trafficAt, f.trafficFunc, f.targets
			told, paused := f.told, f.paused
			f.mu.Unlock()

			if !send {
				continue
			}

			if fn != nil {
				f.sendTraffic(nearest(own, fn(own, now)), dests)

				continue
			}

			age := own.SimDuration(min(max(now.Sub(answered), 0), maxTrafficAge))
			if paused {
				age = 0
			}

			moving := func(t *position.Traffic) bool {
				return answered.Sub(told[t.ICAO].at) < stillAfter
			}

			f.sendTraffic(movedOn(nearest(own, traffic), age, moving), dests)
		}
	}
}

// nearest returns the maxTraffic targets in traffic that matter most to
// own, or all of them if they are no more: the airborne ones, then those moving on
// the ground, then the parked ones, each nearest first. Hundreds parked at
// a big airport would otherwise push out the aircraft on final, and a
// real receiver doesn't see most of them, their transponders off.
func nearest(own position.Sample, traffic []position.Traffic) []position.Traffic {
	if len(traffic) <= maxTraffic {
		return traffic
	}

	rank := func(t position.Traffic) int {
		switch {
		case t.Airborne:
			return rankAirborne
		case t.GSKnots >= parkedKnots:
			return rankMoving
		default:
			return rankParked
		}
	}

	// Flat, and squared: only the order counts.
	k := math.Cos(own.Lat / position.DegPerRad)
	dist := func(t position.Traffic) float64 {
		dLat, dLon := t.Lat-own.Lat, position.Norm180(t.Lon-own.Lon)*k

		return dLat*dLat + dLon*dLon
	}

	sorted := slices.Clone(traffic)
	slices.SortFunc(sorted, func(a, b position.Traffic) int {
		return cmp.Or(cmp.Compare(rank(a), rank(b)), cmp.Compare(dist(a), dist(b)))
	})

	return sorted[:maxTraffic]
}

// movedOn returns the targets in traffic that moving takes moved on for
// d, see position.Traffic.Ahead, the others as they are, leaving traffic
// as it is: it is shared.
func movedOn(
	traffic []position.Traffic,
	d time.Duration,
	moving func(*position.Traffic) bool,
) []position.Traffic {
	out := slices.Clone(traffic)
	for i := range out {
		if d > 0 && moving(&out[i]) {
			out[i] = out[i].Ahead(d)
		}
	}

	return out
}

// sendTraffic sends every target in traffic to dests. Failures show in the
// position sends, which go to the same destinations.
func (f *Feed) sendTraffic(traffic []position.Traffic, dests []netip.AddrPort) {
	for _, tr := range traffic {
		msg := []byte(foreflight.XTRAFFIC(f.out.Name, tr))

		for _, t := range dests {
			_, _ = f.out.UDP.WriteToUDPAddrPort(msg, t)
		}
	}
}

// queueNMEA hands x to the serial writer. While the writer is still busy,
// x replaces the fix waiting for it, so that the next write is the newest
// position rather than one that was queued a write earlier.
func (f *Feed) queueNMEA(x fix) {
	select {
	case <-f.nmea:
	default:
	}

	// send is the only sender, so there is room now.
	f.nmea <- x
}

func (f *Feed) runSerial(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case x := <-f.nmea:
			_, err := io.WriteString(f.out.Serial, nmea.Sentences(x.sample, x.at))
			if serial.Working(err) {
				err = nil
			}

			f.report(keySerial, x.gen, err)
		}
	}
}
