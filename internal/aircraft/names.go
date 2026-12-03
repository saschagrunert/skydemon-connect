package aircraft

import (
	"strconv"
	"strings"
	"unicode/utf8"
)

// MaxPointName bounds a loading point's name, in characters, as the EFB
// app's MAX_POINT_NAME does.
const MaxPointName = 40

// Invisible reports whether r is a character a name doesn't keep, as the
// EFB app's INVISIBLE has them, which contract_internal_test.go checks:
// control characters, those that format text unseen, e.g. a right-to-left
// mark or a zero-width space, the byte order mark, the specials at the
// end of the Basic Multilingual Plane, also the replacement character of
// what wasn't UTF-8 or a lone surrogate, and the tags, which can hide
// text.
func Invisible(r rune) bool {
	for _, span := range [][2]rune{
		{0x0000, 0x001F},
		{0x007F, 0x009F},
		{0x00AD, 0x00AD},
		{0x061C, 0x061C},
		{0x180E, 0x180E},
		{0x200B, 0x200F},
		{0x202A, 0x202E},
		{0x2060, 0x206F},
		{0xFEFF, 0xFEFF},
		{0xFFF9, 0xFFFF},
		{0xE0000, 0xE007F},
	} {
		if r >= span[0] && r <= span[1] {
			return true
		}
	}

	return false
}

// oneLine is s without what Invisible tells, its spaces single and none
// at either end.
func oneLine(s string) string {
	s = strings.Map(func(r rune) rune {
		if Invisible(r) {
			return ' '
		}

		return r
	}, s) // what isn't UTF-8 is utf8.RuneError, which Invisible tells

	return strings.Join(strings.Fields(s), " ")
}

// pointName is a loading point's name of name: on one line, see oneLine,
// at most MaxPointName characters.
func pointName(name string) string { return cut(oneLine(name), MaxPointName) }

// cut is name of at most n characters, without a space at its end.
func cut(name string, n int) string {
	if utf8.RuneCountInString(name) > n {
		name = strings.TrimSpace(string([]rune(name)[:n]))
	}

	return name
}

// PointNames are the loading points' names of tanks and stations, as the
// EFB app's pointNames makes them, so that its Load finds the stations by
// them: each as pointName makes it, "Tank 1" or "Station 2" for one
// without, by its number, and each once, as SkyDemon tells loading points
// by their names: one named as one before, the tanks first, gets " 2",
// " 3" and so on, its name cut to fit MaxPointName with it. Names made so
// are made the same again.
func PointNames(tanks, stations []string) ([]string, []string) {
	names := map[string]bool{}

	name := func(raw, kind string, i int) string {
		n := pointName(raw)
		if n == "" {
			n = kind + " " + strconv.Itoa(i+1)
		}

		out := n
		for k := 2; names[out]; k++ {
			suffix := " " + strconv.Itoa(k)
			out = cut(n, MaxPointName-len(suffix)) + suffix
		}

		names[out] = true

		return out
	}

	outTanks := make([]string, len(tanks))
	for i, t := range tanks {
		outTanks[i] = name(t, "Tank", i)
	}

	outStations := make([]string, len(stations))
	for i, s := range stations {
		outStations[i] = name(s, "Station", i)
	}

	return outTanks, outStations
}
