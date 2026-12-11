package feed

import (
	"fmt"
	"net/netip"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
)

// What the tray says about failing UDP output; the details go to the log.
// Each fits MaxErrLen, as does namedFail's.
const (
	udpFailsText   = "UDP: sending to every target fails, see the log"
	namedFailsText = "UDP: sending to the targets you named fails, see the log"
	noTargetsText  = "UDP: no target host name resolves, see the log"
)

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
			position.Round(s.Sample.AltM/position.FeetToMeters, 0), s.Sample.GSKnots,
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
