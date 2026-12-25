package places

// townM is how far GeoNames' place may be from SkyDemon's town: a town's
// centre, which SkyDemon and GeoNames may put a few hundred metres apart,
// but less than the next village.
const townM = 1000

// Source is places to look for a town in: those whose countries Keep
// takes, all for a nil Keep.
type Source struct {
	Places *Places
	Keep   func(country string) bool
}

// Town is the place that SkyDemon's town at lat, lon is, and which of the
// sources it is of, by its index, -1 for no place: the best, see Best, of
// those of all sources within townM. The app and the planner's page name
// towns by it alike, see docs/rules.md.
func Town(lat, lon float64, sources ...Source) (Near, int) {
	var (
		near []Near
		from []int
	)

	for i, source := range sources {
		for _, one := range source.Places.Within(lat, lon, townM, source.Keep) {
			near, from = append(near, one), append(from, i)
		}
	}

	best := Best(near)
	if best < 0 {
		return Near{}, -1
	}

	return near[best], from[best]
}
