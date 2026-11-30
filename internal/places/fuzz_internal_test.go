package places

import (
	"testing"
)

// Any bytes are places or an error, never a panic, and places read can
// be looked in.
func FuzzDecode(f *testing.F) {
	f.Add(written(f, []Place{place("Testhausen", 50.1, 8.1), place("Mühlwiese", -90, 180)}))
	f.Add(written(f, nil))
	f.Add([]byte("not gzip"))

	f.Fuzz(func(t *testing.T, b []byte) {
		p, err := decode(b)
		if err != nil {
			return
		}

		for _, at := range [][2]float64{{50.1, 8.1}, {90, 0}, {-90, 180}, {0, 0}} {
			for _, near := range p.Within(at[0], at[1], maxSearchM, nil) {
				if !(near.M >= 0 && near.M <= maxSearchM+roundingM) {
					t.Errorf("%v: %f m", at, near.M)
				}
			}
		}
	})
}
