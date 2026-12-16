package routeserver

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// The circuit at A must stay selected before departure, even if MSFS
// reported speed while loading or restarted a previous flight in the air.
func TestCircuitBeforeDeparture(t *testing.T) {
	t.Parallel()

	for _, name := range []string{"restart", "loading"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				f := feed.New(feed.Outputs{}, testutil.Log(t))
				f.SetConnected(true)
				f.SetLive(true)

				since := time.Now()

				time.Sleep(time.Second)

				p := position.Sample{Lat: 51, Lon: 12, GSKnots: 120}
				f.Update(p)

				if name == "restart" {
					p.Lat += .02
					f.Update(p)
					f.SetLive(false)
					f.SetLive(true)
				} else {
					f.Update(p)
				}

				ground := position.Sample{Lat: 51, Lon: 12, OnGround: true}
				for range 21 {
					f.Update(ground)
					time.Sleep(time.Second)
				}

				current, ok := f.Flight()
				if !ok || !current.Live || current.Stopped < stopFor {
					t.Fatalf("no stopped flight: %+v", current)
				}

				a, b := route.Point{Lat: 51, Lon: 12}, route.Point{Lat: 51.5, Lon: 12}

				i, next := choose(routesVia(a, a, b), 0, since, current, ok)
				if i != 0 || next {
					t.Errorf("flight %d: chose %d, next %v before departure: %+v",
						f.SimFlight(), i, next, current)
				}
			})
		})
	}
}
