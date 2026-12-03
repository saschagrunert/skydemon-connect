package simfixes

import (
	"cmp"
	"math"
	"slices"
	"sort"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// bandUnits is the height of a band of latitude the fixes are sorted
	// in, 0.1°, 11 km: a lookup reads the bands it needs only, and in each
	// the fixes of its longitudes, by a binary search.
	bandUnits = unitsPerDegree / 10
	// bands is how many cover the globe, from 90° S.
	bands = 180 * unitsPerDegree / bandUnits
	// southPole is 90° S in units.
	southPole = 90 * unitsPerDegree
	// metersPerDegree is a degree of latitude, on DistanceM's earth, made
	// a little shorter, so that the bands looked in reach a little
	// farther: each fix found is checked by DistanceM.
	metersPerDegree = 111000
	// maxLat and halfCircle are the globe's bounds, in degrees.
	maxLat     = 90
	halfCircle = 180
)

// Index is a list of fixes sorted for lookups by position: by band, then
// longitude. The zero value is empty; an Index isn't changed once made,
// so that any goroutine may look up in it.
type Index struct {
	fixes []Fix
	// starts are the index of each band's first fix, and len(fixes) last.
	starts []int
}

// NewIndex makes an Index of fixes, sorting them in place.
func NewIndex(fixes []Fix) *Index {
	slices.SortFunc(fixes, func(a, b Fix) int {
		return cmp.Or(cmp.Compare(bandOf(a.lat), bandOf(b.lat)), cmp.Compare(a.lon, b.lon))
	})

	starts := make([]int, bands+1)
	for b := range starts {
		starts[b] = sort.Search(len(fixes), func(i int) bool { return bandOf(fixes[i].lat) >= b })
	}

	return &Index{fixes: fixes, starts: starts}
}

// bandOf is the band of a latitude in units: 90° N is in the last.
func bandOf(lat int32) int { return min(int((int64(lat)+southPole)/bandUnits), bands-1) }

// Len is how many fixes x holds, 0 for nil.
func (x *Index) Len() int {
	if x == nil {
		return 0
	}

	return len(x.fixes)
}

// All are x's fixes, sorted, not to be changed; nil for nil.
func (x *Index) All() []Fix {
	if x == nil {
		return nil
	}

	return x.fixes
}

// Nearest is the fix of x nearest to lat, lon within maxM metres, and how
// far it is; ok is false without one, also for a nil x.
func (x *Index) Nearest(lat, lon, maxM float64) (Fix, float64, bool) {
	return x.NearestOf(lat, lon, maxM, nil)
}

// NearestOf is Nearest of the fixes keep keeps, all for a nil keep.
func (x *Index) NearestOf(lat, lon, maxM float64, keep func(*Fix) bool) (Fix, float64, bool) {
	if x == nil || len(x.fixes) == 0 || !position.ValidLatLon(lat, lon) {
		return Fix{}, 0, false
	}

	best := nearest{lat: lat, lon: lon, m: maxM, keep: keep}
	dLat := maxM / metersPerDegree
	south, north := bandOf(units(max(lat-dLat, -maxLat))), bandOf(units(min(lat+dLat, maxLat)))

	for _, r := range lonRanges(lat, lon, dLat) {
		from, until := units(r[0]), units(r[1])

		for b := south; b <= north; b++ {
			best.in(x.fixes[x.starts[b]:x.starts[b+1]], from, until)
		}
	}

	if !best.found {
		return Fix{}, 0, false
	}

	return best.fix, best.m, true
}

// nearest is the fix found nearest to lat, lon, of those keep keeps,
// all for a nil keep, and how far, within m before one is found.
type nearest struct {
	lat, lon float64
	keep     func(*Fix) bool
	fix      Fix
	m        float64
	found    bool
}

// in looks at the fixes of band, sorted by longitude, from and until
// longitudes in units.
func (n *nearest) in(band []Fix, from, until int32) {
	i := sort.Search(len(band), func(i int) bool { return band[i].lon >= from })

	for ; i < len(band) && band[i].lon <= until; i++ {
		f := &band[i]
		if m := position.DistanceM(n.lat, n.lon, f.Lat(), f.Lon()); m <= n.m &&
			(n.keep == nil || n.keep(f)) {
			n.fix, n.m, n.found = *f, m, true
		}
	}
}

// lonRanges are the ranges of longitude, from and to, within dLat degrees
// of latitude of lat, lon: one, or two across 180°, or all near the
// poles, where the cosine, of almost 0, makes dLon huge.
func lonRanges(lat, lon, dLat float64) [][2]float64 {
	dLon := dLat / math.Cos(math.Min(maxLat, math.Abs(lat)+dLat)*math.Pi/halfCircle)
	if dLon >= halfCircle {
		return [][2]float64{{-halfCircle, halfCircle}}
	}

	from, until := lon-dLon, lon+dLon

	switch {
	case from < -halfCircle:
		return [][2]float64{{-halfCircle, until}, {from + 2*halfCircle, halfCircle}}
	case until > halfCircle:
		return [][2]float64{{from, halfCircle}, {-halfCircle, until - 2*halfCircle}}
	}

	return [][2]float64{{from, until}}
}
