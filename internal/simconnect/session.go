package simconnect

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/report"
)

// clientName is how SimConnect lists this client.
const clientName = "SkyDemonConnect"

// The connection loop's timing.
const (
	// retryInterval is the pause between sessions.
	retryInterval = 3 * time.Second
	// probeInterval: while no messages arrive (a paused sim, or a crashed
	// one, which sends no QUIT), the data request is re-issued this
	// often. It fails once the pipe is gone, so a crash is noticed within
	// about this time, during which the last position is still sent. A
	// sim that hangs with its pipe open looks paused until it closes.
	probeInterval = 2 * time.Second
	// openTimeout bounds the wait for the sim's answer to a connection.
	openTimeout = 30 * time.Second
	// maxWait is the longest wait for a message, which bounds how quickly
	// the loop notices that its context is done.
	maxWait = 100 * time.Millisecond
)

var (
	errOpen    = errors.New("open")
	errQuit    = errors.New("MSFS quit")
	errNoOpen  = errors.New("MSFS did not answer the connection")
	errWaiting = errors.New("waiting for MSFS")
)

// conn is one open SimConnect connection: the DLL on Windows, a fake in
// the tests.
type conn interface {
	// addVar adds a variable to the data definition define: defineID
	// for the user's aircraft, trafficDefineID for the traffic.
	addVar(define uint32, v simVar) error
	// requestTraffic asks once for the objects of objectType within
	// radius metres, answered with request.
	requestTraffic(request, objectType, radius uint32) error
	// requestAirports asks once for every airport of the world, answered
	// with request.
	requestAirports(request uint32) error
	// requestFixes asks once for every fix of the world of the
	// SIMCONNECT_FACILITY_LIST_TYPE listType, answered with request.
	requestFixes(listType, request uint32) error
	// subscribe asks for the system event name, sent with the event ID.
	subscribe(event uint32, name string) error
	// requestData asks for the user's aircraft every sim frame, answered
	// with requestID. It doubles as the probe of the connection: asked
	// again, it fails once the sim's pipe is gone.
	requestData() error
	// nextDispatch returns the next message, or nil when the queue is
	// empty. The slice is only valid until the next call.
	nextDispatch() []byte
	// lastSendID returns the ID SimConnect gave the packet of the last
	// call, which an exception names as its dwSendID.
	lastSendID() (uint32, error)
	// wait blocks until a message may be available, at most for maxWait.
	wait()
	// close ends the connection; nothing is called on it after.
	close()
}

// opener opens a connection to the sim. A *setupError is a problem the
// user must fix, reported through Handlers.Failed.
type opener func(name string) (conn, error)

// looper is the connection loop's state across sessions.
type looper struct {
	log  *log.Logger
	open opener
	h    Handlers
	rep  *report.Reporter
	// setup is the setup problem last passed to Failed, "" for none.
	setup string
	// live and connected are the states last passed to Live and
	// Connected.
	live, connected bool
	// traffic is whether the traffic last passed to Traffic had any.
	traffic bool
}

// loop connects to the sim and reconnects until ctx is done. Errors are
// logged when they change, so that a sim that is not running, or a broken
// setup, logs once and not every retry.
func loop(ctx context.Context, l *log.Logger, open opener, h Handlers) {
	state := &looper{log: l, open: open, h: h, rep: report.New(l)}

	for ctx.Err() == nil {
		connected, err := session(ctx, l, state.openConn, state.handlers())

		state.setLive(false)
		state.setConnected(false)
		state.clearTraffic()

		if ctx.Err() != nil {
			return
		}

		state.ended(connected, err)

		select {
		case <-ctx.Done():
		case <-time.After(retryInterval):
		}
	}
}

// handlers are the user's, with Live and Connected passed on only when
// they change.
func (lp *looper) handlers() Handlers {
	h := lp.h
	h.Live, h.Connected = lp.setLive, lp.setConnected

	if h.Traffic != nil {
		h.Traffic = lp.setTraffic
	}

	return h
}

func (lp *looper) setTraffic(t []position.Traffic) {
	lp.traffic = len(t) > 0
	lp.h.Traffic(t)
}

// clearTraffic tells Traffic that the session's traffic is gone, if it
// had any.
func (lp *looper) clearTraffic() {
	if lp.traffic {
		lp.setTraffic(nil)
	}
}

// openConn opens a connection. A setup problem is solved once one opens:
// say so then, not only when the session ends, which may be a whole
// flight later. errAdmin is solved only once MSFS answers, see
// setConnected: one that refuses this process may let it open, and never
// answer.
func (lp *looper) openConn(name string) (conn, error) {
	c, err := lp.open(name)
	if err == nil && lp.setup != errAdmin.Error() {
		lp.setSetup(nil)
	}

	return c, err
}

// ended handles the end of a session, which connected or not, and why.
func (lp *looper) ended(connected bool, err error) {
	bad, isSetup := errors.AsType[*setupError](err)

	switch {
	case isSetup:
		lp.setSetup(bad.user)
	case !connected && lp.h.Unreachable != nil && lp.h.Unreachable():
		if lp.setup != errAdmin.Error() {
			lp.log.Printf("simconnect: this copy doesn't run as administrator: %v", errAdmin)
		}

		lp.setSetup(errAdmin)
	default:
		lp.setSetup(nil)
	}

	if connected {
		lp.log.Printf("simconnect: session ended: %v", err)
		lp.h.Ended()

		// A fresh start: the next problem is logged, even if it is the
		// one from before this session. A new Reporter, not Forget, which
		// would log the "waiting for MSFS" before the session as reset.
		lp.rep = report.New(lp.log)
	} else {
		lp.rep.Report("simconnect", failure(err))
	}
}

func (lp *looper) setLive(live bool) {
	if live != lp.live {
		lp.live = live
		lp.h.Live(live)
	}
}

func (lp *looper) setConnected(connected bool) {
	if connected && lp.setup == errAdmin.Error() {
		lp.setSetup(nil)
	}

	if connected != lp.connected {
		lp.connected = connected
		lp.h.Connected(connected)
	}
}

// setSetup passes a setup problem, such as a missing DLL, to Failed when it
// starts, changes or ends (nil).
func (lp *looper) setSetup(err error) {
	msg := ""
	if err != nil {
		msg = err.Error()
	}

	if msg != lp.setup {
		lp.setup = msg
		lp.h.Failed(err)
	}
}

// failure describes why a session that never connected ended.
func failure(err error) error {
	switch {
	case errors.Is(err, errNoSim):
		return errWaiting
	case errors.Is(err, errOpen):
		// Not the usual "no sim running": say what it was.
		return fmt.Errorf("%w (%w)", errWaiting, err)
	}

	return err
}

// session runs one connection. The bool reports whether the sim answered.
func session(ctx context.Context, l *log.Logger, open opener, h Handlers) (bool, error) {
	c, err := open(clientName)
	if err != nil {
		if _, isSetup := errors.AsType[*setupError](err); isSetup {
			return false, err
		}

		return false, fmt.Errorf("%w: %w", errOpen, err)
	}
	defer c.close()

	d := &dispatcher{log: l, h: h, own: ownAltitudes{pressureFt: math.NaN()}}

	for _, v := range simVars() {
		err = c.addVar(defineID, v)
		if err != nil {
			return false, fmt.Errorf("add %s: %w", v.name, err)
		}

		d.sends.record(c, "add "+v.name)
	}

	err = subscribe(c, &d.sends)
	if err != nil {
		return false, err
	}

	err = c.requestData()
	if err != nil {
		return false, fmt.Errorf("request data: %w", err)
	}

	d.sends.record(c, callRequestData)

	if h.Traffic != nil {
		err = defineTraffic(c, &d.sends)
		if err != nil {
			// Positions matter more: go on without traffic.
			l.Printf("simconnect: no traffic: %v", err)

			d.h.Traffic = nil
		}
	}

	return dispatch(ctx, c, d)
}

// subscribe asks c for the system events, noting the calls in s. The Sim
// event tells a flight from the menus, where a sim that sends no frames
// would otherwise look paused; Pause_EX1 whether the sim is paused, the
// active pause too, which the Sim event doesn't tell, see Handlers.Paused.
// Neither is verified against a real MSFS 2024: without Sim, the session
// is live from its OPEN on; without Pause_EX1, the sim counts as running.
func subscribe(c conn, s *sends) error {
	for _, event := range []struct {
		id   uint32
		name string
	}{{eventSim, "Sim"}, {eventPause, "Pause_EX1"}} {
		err := c.subscribe(event.id, event.name)
		if err != nil {
			return fmt.Errorf("subscribe %s: %w", event.name, err)
		}

		s.record(c, "subscribe "+event.name)
	}

	return nil
}

// callRequestData names requestData's calls in the log.
const callRequestData = "request data"

// maxSends is how many of the latest calls sends knows: an exception
// comes soon after its call.
const maxSends = 64

// sends knows what the latest calls were, by the IDs of their packets, so
// that an exception tells which call the sim rejected, e.g. "add VERTICAL
// SPEED (traffic)". The zero value is ready to use.
type sends struct {
	names map[uint32]string
	// order are the IDs in names, oldest first.
	order []uint32
}

// record records the call just made on c, which worked, as name.
func (s *sends) record(c conn, name string) {
	id, err := c.lastSendID()
	if err != nil {
		return
	}

	if s.names == nil {
		s.names = map[uint32]string{}
	}

	if _, ok := s.names[id]; !ok {
		s.order = append(s.order, id)
	}

	s.names[id] = name

	if len(s.order) > maxSends {
		delete(s.names, s.order[0])
		s.order = s.order[1:]
	}
}

// name is what the call that sent id was, "" if not known.
func (s *sends) name(id uint32) string { return s.names[id] }

// airportsTick asks for the airports, if wanted, once the session is
// connected, and again when a flight starts without a whole list yet.
// Without them positions and traffic go on.
func airportsTick(c conn, d *dispatcher) {
	if d.h.Airports == nil || !d.connected {
		return
	}

	d.airports.retryLost(time.Now())

	if d.airports.asked {
		return
	}

	err := c.requestAirports(d.airports.nextID())
	if err != nil {
		d.log.Printf("simconnect: no airports: %v", err)

		d.h.Airports = nil

		return
	}

	d.sends.record(c, "request airports")
	d.airports.ask(time.Now())
}

// trafficCallSuffix ends the names of the traffic definition's calls, e.g.
// "add VERTICAL SPEED (traffic)".
const trafficCallSuffix = " (traffic)"

// defineTraffic sets up the traffic definition, recording the calls in s.
func defineTraffic(c conn, s *sends) error {
	for _, v := range trafficVars() {
		err := c.addVar(trafficDefineID, v)
		if err != nil {
			return fmt.Errorf("add %s: %w", v.name, err)
		}

		s.record(c, "add "+v.name+trafficCallSuffix)
	}

	return nil
}

// trafficTick asks for traffic when it is time to, while live and wanted.
// In the menus or loading there is none: the last flight's is dropped, and
// the next flight's asked for as it runs; so too while it isn't wanted,
// see Handlers.TrafficWanted, until it is again. A request that fails ends
// the traffic until the session is live again, e.g. the next flight, not
// the session: positions matter more. A broken pipe, the usual reason,
// ends it anyway once the next data request fails.
func trafficTick(c conn, d *dispatcher, now time.Time) {
	if d.h.Traffic == nil {
		return
	}

	if !d.trafficWanted() {
		if d.traffic.reset() {
			d.h.Traffic(nil)
		}

		if !d.live() {
			d.trafficOff = false
		}

		return
	}

	if d.trafficOff {
		return
	}

	changed, err := d.traffic.due(now, func(id, objectType uint32) error {
		err := c.requestTraffic(id, objectType, trafficRadiusM)
		if err == nil {
			d.sends.record(c, "request traffic")
		}

		return err
	})

	switch {
	case err != nil:
		d.log.Printf("simconnect: no traffic until the next flight: request traffic: %v", err)
		d.traffic.reset()
		d.h.Traffic(nil)
		d.trafficOff = true
	case changed:
		d.h.Traffic(d.traffic.all())
	}
}

// trafficWanted reports whether to ask for traffic: while live, and
// wanted, see Handlers.TrafficWanted.
func (d *dispatcher) trafficWanted() bool {
	return d.live() && (d.h.TrafficWanted == nil || d.h.TrafficWanted())
}

// dispatch handles messages until the session ends or ctx is done. The
// bool reports whether the sim answered.
func dispatch(ctx context.Context, c conn, d *dispatcher) (bool, error) {
	start := time.Now()
	lastMsg, lastProbe := start, start

	for ctx.Err() == nil {
		d.tick(time.Now())

		trafficTick(c, d, time.Now())
		airportsTick(c, d)
		fixesTick(c, d)

		buf := c.nextDispatch()
		if buf == nil {
			now := time.Now()

			if !d.connected && now.Sub(start) > openTimeout {
				return false, errNoOpen
			}

			// Probed before the sim answered too: one that dies before
			// its OPEN would otherwise be waited for until the timeout.
			if now.Sub(lastMsg) > probeInterval && now.Sub(lastProbe) > probeInterval {
				lastProbe = now

				err := c.requestData()
				if err != nil {
					return d.connected, fmt.Errorf("connection lost: %w", err)
				}

				d.sends.record(c, callRequestData)
			}

			c.wait()

			continue
		}

		lastMsg = time.Now()

		if d.handle(buf) {
			// The sim quit; connected is false for a QUIT before OPEN.
			return d.connected, errQuit
		}
	}

	return d.connected, nil
}
