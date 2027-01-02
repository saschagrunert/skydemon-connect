package position

import (
	"math"
	"slices"
)

// Ring is a ring of a polygon: its corners, each its latitude, then its
// longitude, in degrees. The last may repeat the first, as GeoJSON's
// does; it is closed either way.
type Ring [][2]float64

// MinRing is the fewest corners of a ring: fewer cover nothing.
const MinRing = 3

// onEdgeDeg is how close to a polygon's edge, in degrees, a position
// counts as on it, about 10 cm: a corner's position is rounded, so one
// on an edge may come out a hair off either side.
const onEdgeDeg = 1e-6

// InPolygon reports whether lat, lon is in the polygon of rings, by the
// even-odd rule: a ring inside another is a hole, and rings apart are
// parts of one area, as a GeoJSON MultiPolygon's are. A position on an
// edge or a corner is in it. Each ring, and lon, are taken by their
// longitudes as they lie from the ring's first corner, within 180° east
// or west of it, so that a ring over the antimeridian is one too; a ring
// wider than that can't be.
func InPolygon(lat, lon float64, rings []Ring) bool {
	inside := false

	for _, ring := range rings {
		n := len(ring)
		if n < MinRing {
			continue
		}

		lon0 := ring[0][1]
		pointLon := lon0 + Norm180(lon-lon0)

		for i := range n {
			aLat, aLon := ring[i][0], lon0+Norm180(ring[i][1]-lon0)
			j := (i + 1) % n
			bLat, bLon := ring[j][0], lon0+Norm180(ring[j][1]-lon0)

			if segmentDeg(lat, pointLon, aLat, aLon, bLat, bLon, 1) <= onEdgeDeg {
				return true
			}

			// The edge crosses the parallel of lat, east of the position:
			// each crossing flips in and out. A corner on the parallel
			// counts for the edge above it only, so that it counts once.
			if (aLat > lat) != (bLat > lat) &&
				pointLon < aLon+(lat-aLat)*(bLon-aLon)/(bLat-aLat) {
				inside = !inside
			}
		}
	}

	return inside
}

// EdgeM is about how many metres lat, lon is from the nearest edge of
// the polygon of rings, as InPolygon takes them, whether in it or out of
// it, on a plane the latitude scales: good to a few percent within some
// 100 km, enough to tell when an aircraft may leave it. Infinite without
// a ring.
func EdgeM(lat, lon float64, rings []Ring) float64 {
	scale := math.Cos(lat / DegPerRad)
	nearest := math.Inf(1)

	for _, ring := range rings {
		n := len(ring)
		if n < MinRing {
			continue
		}

		lon0 := ring[0][1]
		pointLon := lon0 + Norm180(lon-lon0)

		for i := range n {
			a, b := ring[i], ring[(i+1)%n]
			nearest = min(nearest, segmentDeg(lat, pointLon, a[0], lon0+Norm180(a[1]-lon0),
				b[0], lon0+Norm180(b[1]-lon0), scale))
		}
	}

	return nearest / DegPerRad * earthRadius
}

// segmentDeg is how far lat, lon is from the edge from a to b, in degrees
// of latitude, a degree of longitude being scale of them.
func segmentDeg(lat, lon, aLat, aLon, bLat, bLon, scale float64) float64 {
	dLat, dLon := bLat-aLat, (bLon-aLon)*scale
	pLat, pLon := lat-aLat, (lon-aLon)*scale

	t := 0.0
	if l := dLat*dLat + dLon*dLon; l > 0 {
		t = math.Max(0, math.Min(1, (pLat*dLat+pLon*dLon)/l))
	}

	return math.Hypot(pLat-t*dLat, pLon-t*dLon)
}

// AreaKm2 is about how many square kilometres the polygon of rings
// covers, as InPolygon takes them: each ring's area, by the shoelace
// formula on a plane its first corner's latitude scales, the holes' and
// the outer rings' alike. Enough to tell a small polygon from a larger
// one, not to measure either.
func AreaKm2(rings []Ring) float64 {
	const (
		kmPerDeg = earthRadius / DegPerRad / 1000
		half     = 0.5
	)

	area := 0.0

	for _, ring := range rings {
		n := len(ring)
		if n < MinRing {
			continue
		}

		lon0 := ring[0][1]
		scale := math.Cos(ring[0][0] / DegPerRad)
		twice := 0.0

		for i := range n {
			j := (i + 1) % n
			x1, x2 := Norm180(ring[i][1]-lon0)*scale, Norm180(ring[j][1]-lon0)*scale
			twice += x1*ring[j][0] - x2*ring[i][0]
		}

		area += math.Abs(twice) * half
	}

	return area * kmPerDeg * kmPerDeg
}

// Thinned is a ring without the corners that are at most withinM metres
// off the line between those kept, and without a last that repeats the
// first: its first corner always stays. Fewer than MinRing are left of
// one that covers next to nothing, and none of one of fewer.
func (r Ring) Thinned(withinM float64) Ring {
	if len(r) < MinRing {
		return nil
	}

	// Both ends are one corner: the farthest from it parts the ring.
	if r[0] != r[len(r)-1] {
		r = append(slices.Clip(r), r[0])
	}

	kept := make([]bool, len(r))
	kept[0] = true
	r.keepBetween(kept, 0, len(r)-1, withinM)

	out := make(Ring, 0, len(r))

	for i, corner := range r {
		if kept[i] {
			out = append(out, corner)
		}
	}

	return out
}

// keepBetween keeps the corner farthest from the line between two kept,
// where it is too far to go without, and then those between it and each
// of them.
func (r Ring) keepBetween(kept []bool, from, until int, withinM float64) {
	farthest, most := -1, withinM

	for i := from + 1; i < until; i++ {
		if m := lineM(r[i], r[from], r[until]); m > most {
			farthest, most = i, m
		}
	}

	if farthest < 0 {
		return
	}

	kept[farthest] = true
	r.keepBetween(kept, from, farthest, withinM)
	r.keepBetween(kept, farthest, until, withinM)
}

// lineM is about how many metres a position is from the line between two
// others, as EdgeM has it.
func lineM(p, a, b [2]float64) float64 {
	return segmentDeg(p[0], 0, a[0], Norm180(a[1]-p[1]), b[0], Norm180(b[1]-p[1]),
		math.Cos(p[0]/DegPerRad)) / DegPerRad * earthRadius
}
