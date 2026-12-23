package feed

import (
	"context"
	"errors"
	"net/netip"
	"slices"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// errNoTargets is logged while no UDP target resolves.
var errNoTargets = errors.New("no target resolves")

// Run sends until ctx is done, and returns once nothing writes to the
// outputs anymore, so they can be closed.
func (f *Feed) Run(ctx context.Context) {
	var wg sync.WaitGroup
	defer wg.Wait()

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
			f.mu.Unlock()

			if send && f.out.UDP != nil {
				f.sendUDP(s)
			}
		}
	}
}

// forget forgets the errors of keys, without f.mu held: errs.Forget may
// log, which mustn't hold up the senders.
func (f *Feed) forget(keys []string) {
	for _, k := range keys {
		f.errs.Forget(k)
	}
}

// report reports err for key, of a send begun at lives. One begun before
// the outputs were judged afresh, or of a target no longer sent to, is
// forgotten again, so that it doesn't bring the key back as it was.
func (f *Feed) report(key string, lives uint64, err error) {
	f.errs.Report(key, err)

	f.mu.Lock()
	late := f.lives != lives || key != keyUDP && !slices.Contains(f.keys, key)
	f.mu.Unlock()

	if late {
		f.errs.Forget(key)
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
	dests, keys, lives := f.targets, f.keys, f.lives
	f.mu.Unlock()

	for i, t := range dests {
		_, err := f.out.UDP.WriteToUDPAddrPort(gps, t)
		if err == nil && len(att) > 0 {
			_, err = f.out.UDP.WriteToUDPAddrPort(att, t)
		}

		f.report(keys[i], lives, err)
	}

	var none error
	if len(dests) == 0 {
		none = errNoTargets
	}

	f.report(keyUDP, lives, none)
}
