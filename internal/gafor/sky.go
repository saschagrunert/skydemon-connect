package gafor

// kinds are the kinds of weather that are told, the worst first, by the code
// the model has for each, of the WMO's table 4677.
//
//nolint:gochecknoglobals // a table
var kinds = []struct {
	words string
	codes []int
}{
	{"TS", []int{95, 96, 97, 99}},
	{"FZRA", []int{56, 57, 66, 67}},
	{"SN", []int{71, 73, 75, 77}},
	{"SHSN", []int{85, 86}},
	{"FG", []int{45, 48}},
	{"RA", []int{61, 63, 65}},
	{"SHRA", []int{80, 81, 82}},
	{"DZ", []int{51, 53, 55}},
}

// counts is how many cells have each of kinds, by its place there, and all.
type counts struct {
	of  [8]int
	all int
}

func (c *counts) add(code float32) {
	c.all++

	for i := range kinds {
		for _, one := range kinds[i].codes {
			if float32(one) == code {
				c.of[i]++
			}
		}
	}
}

// words is the worst that a tenth or more of a place has, and how much of it
// has that, as a GAFOR says it: isolated, occasional or frequent.
func (c *counts) words() string {
	const least, half, most = 0.1, 0.5, 0.75

	for i, count := range c.of {
		switch share := float64(count) / float64(max(c.all, 1)); {
		case share > most:
			return "FRQ " + kinds[i].words
		case share >= half:
			return "OCNL " + kinds[i].words
		case share >= least:
			return "ISOL " + kinds[i].words
		}
	}

	return ""
}
