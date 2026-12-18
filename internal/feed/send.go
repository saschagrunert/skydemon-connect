package feed

import (
	"context"
	"errors"
	"net/netip"
	"slices"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/nmea"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/serial"
)

// errNoTargets is logged while no UDP target resolves.
var errNoTargets = errors.New("no target resolves")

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
		wg.Go(func() { f.runGDL90(ctx) })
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
			gen := f.gen
			f.mu.Unlock()

			if send {
				f.send(fix{sample: s, at: now, gen: gen})
			}
		}
	}
}

// forgottenLocked notes keys as forgotten, at a new gen, see forgotten,
// with f.mu held; forget forgets their errors then.
func (f *Feed) forgottenLocked(keys []string) {
	f.gen++
	for _, k := range keys {
		f.forgotten[k] = f.gen
	}
}

// forget forgets the errors of keys, which forgottenLocked noted, without
// f.mu held: errs.Forget may log, which mustn't hold up the senders.
func (f *Feed) forget(keys []string) {
	for _, k := range keys {
		f.errs.Forget(k)
	}
}

// pruneLocked drops what forgotten holds of the targets no longer sent
// to, which would otherwise pile up over a long session of changing
// networks: only sendUDP reports them, one call at a time, so that once
// it begins again, no outcome of a send before is still to come.
func (f *Feed) pruneLocked() {
	// Besides the targets', keyUDP and keySerial.
	if len(f.forgotten) <= len(f.keys)+2 {
		return
	}

	for k := range f.forgotten {
		if k != keyUDP && k != keySerial && !slices.Contains(f.keys, k) {
			delete(f.forgotten, k)
		}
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

// send sends x to every output. NMEA goes out at the full rate too, not
// the 1-10 Hz of GPS receivers: a smooth map is the point, and a slow port
// limits itself, since only the newest fix waits for it.
func (f *Feed) send(x fix) {
	if f.out.UDP != nil {
		f.sendUDP(x.sample)
	}

	if f.out.Serial != nil {
		f.queueNMEA(x)
	}
}

// udpKey is the Reporter key of the sends to t.
func udpKey(t netip.AddrPort) string { return udpPrefix + ": " + t.String() }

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
	f.pruneLocked()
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

// runSerial writes the fixes queueNMEA hands it until ctx is done.
func (f *Feed) runSerial(ctx context.Context) {
	// buf holds the sentences, reused for every fix: a writer doesn't keep
	// what it is given.
	var buf []byte

	for {
		select {
		case <-ctx.Done():
			return
		case x := <-f.nmea:
			// A blocked port can leave a fix queued past the end of
			// its flight. A change to UDP targets alone keeps it valid.
			f.mu.Lock()
			stale := f.forgotten[keySerial] > x.gen
			f.mu.Unlock()

			if stale {
				continue
			}

			buf = nmea.AppendSentences(buf[:0], x.sample, x.at)

			_, err := f.out.Serial.Write(buf)
			if serial.Working(err) {
				err = nil
			}

			f.report(keySerial, x.gen, err)
		}
	}
}
