package route

import (
	"cmp"
	"slices"
)

// MaxCountries bounds the countries the namers fetch for one route: a
// GeoNames list, of up to tens of MB, or openAIP's items, of many pages,
// for each. A route of more, e.g. a shared one with a point in every
// country, would otherwise fetch them all, and hold them in memory. A
// long flight across Europe, with the neighbours of the points near a
// border, takes about as many.
const MaxCountries = 10

// Busiest are the countries in each, a point's each, of the most points
// first, at most MaxCountries, in the order the route first has them,
// and those left out, in that order too, nil for none. Of countries of
// as many points, the route's first ones are taken.
func Busiest(each [][]string) ([]string, []string) {
	var (
		order  []string
		points = map[string]int{}
	)

	for _, countries := range each {
		for _, code := range countries {
			if points[code] == 0 {
				order = append(order, code)
			}

			points[code]++
		}
	}

	if len(order) <= MaxCountries {
		return order, nil
	}

	// Stable: of as many points, the route's first stay first.
	byPoints := slices.Clone(order)
	slices.SortStableFunc(byPoints, func(a, b string) int {
		return cmp.Compare(points[b], points[a])
	})
	taken := byPoints[:MaxCountries]

	var kept, left []string

	for _, code := range order {
		if slices.Contains(taken, code) {
			kept = append(kept, code)
		} else {
			left = append(left, code)
		}
	}

	return kept, left
}
