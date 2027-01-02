package distances

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"
)

//go:embed tables/*.json
var files embed.FS

const (
	kgPerLb = 0.45359237
	mPerFt  = 0.3048
	// petrolKgPerL is the density below which a fuel is petrol: Avgas has
	// 0.72, Jet A-1 0.80 and diesel 0.84.
	petrolKgPerL = 0.76
	petrol       = "petrol"
	diesel       = "diesel"
	feetPounds   = "ft lb"
)

// table is a handbook's figures, a file of tables/, or the pilot's own.
type table struct {
	// Name is the aircraft's, in "By the DA40 D's handbook".
	Name string `json:"name"`
	// Handbook and Revision are "" where only its basic figures are known.
	Handbook string `json:"handbook"`
	Revision string `json:"revision"`
	// Units is feetPounds for a handbook in feet and pounds, else it is in
	// metres and kilograms. Altitudes are in feet in both.
	Units string `json:"units"`
	// WindCounted is that the wind factors have half of a headwind and one
	// and a half times a tailwind in them already.
	WindCounted bool  `json:"windCounted"`
	Match       match `json:"match"`
	// Check are cells to look up in the handbook, of a table others copied:
	// by and source say so.
	Check []string `json:"check"`
	// Longer is the revision that More makes up for, "" for one that makes up
	// for how well a chart can be read.
	Longer  string   `json:"longer"`
	Takeoff *figures `json:"takeoff"`
	Landing *figures `json:"landing"`
	// Rotates is at which speeds the nose wheel is lifted at takeoff, none
	// where nobody looked them up in the handbook.
	Rotates []rotates `json:"rotates"`
	// Finals is at which speeds it is flown to the threshold, with the flaps as
	// Landing has them, none as above.
	Finals []speedsAt `json:"finals"`
	// Examples are the handbook's worked ones, for the tests, and Corrected
	// what isn't as it is printed.
	Examples  []example `json:"examples"`
	Corrected []string  `json:"corrected"`

	// own is that the figures are the pilot's.
	own bool
}

// match is which aircraft a table is of.
type match struct {
	Type []string `json:"type"`
	Fuel string   `json:"fuel"`
	// MaxKg are the least and the most of its maximum mass.
	MaxKg []float64 `json:"maxKg"`
	// Word are those of which the aircraft's name must have one, where others
	// of the type, the fuel and the mass need another distance. Alone are the
	// maximum masses, within MaxKg, at which there is no such other.
	Word  []string  `json:"word"`
	Alone []float64 `json:"alone"`
	// Not are words of the name of such another.
	Not []string `json:"not"`
}

// figures are a table's for one operation, on a runway that is paved, dry
// and level, without wind.
type figures struct {
	// Setting is what else they hold for: the flaps, and how it is flown.
	Setting string `json:"setting"`
	// Temps are the temperatures the columns of Rows are for, none for a
	// table that has no such columns.
	Temps []float64 `json:"temps"`
	// Grass is how much longer grass makes the roll, in percent, Slope what
	// 1 % of slope against does to the whole. nil is by the general rules.
	Grass *float64 `json:"grass"`
	Slope *float64 `json:"slope"`
	// More is added at last, in percent, see table.Longer.
	More float64   `json:"more"`
	Wind *windRule `json:"wind"`
	Rows []row     `json:"rows"`
}

// windRule is what a wind along the runway does to the distance.
type windRule struct {
	// Kt are the winds, ascending, below 0 from behind, without 0.
	Kt []float64 `json:"kt"`
	// At has the factors for each of Kt, for distances without wind, Over,
	// ascending.
	At []windAt `json:"at"`
}

type windAt struct {
	Over  float64   `json:"over"`
	Times []float64 `json:"times"`
}

// row is a line of the handbook's table: at a mass and a pressure altitude
// the distance on the ground and that over 50 ft, a column for each
// temperature, nil where the handbook has none.
type row struct {
	Mass float64    `json:"mass"`
	Ft   float64    `json:"ft"`
	Roll []*float64 `json:"roll"`
	Over []*float64 `json:"over"`
}

// example is a worked one of a handbook: Head is all of its headwind.
type example struct {
	Op   Op      `json:"op"`
	Mass float64 `json:"mass"`
	Ft   float64 `json:"ft"`
	C    float64 `json:"c"`
	Head float64 `json:"head"`
	Over float64 `json:"over"`
}

// tables are those of tables/, read once. A file that can't be read is left
// out, which TestTables would find: the app goes on without its figures.
//
//nolint:gochecknoglobals // what is built in, read on first use
var tables = sync.OnceValue(func() []*table {
	names, _ := files.ReadDir("tables")
	all := make([]*table, 0, len(names))

	for _, name := range names {
		t, err := read(name.Name())
		if err != nil {
			continue
		}

		t.fill()

		all = append(all, t)
	}

	return all
})

// read is the table of a file of tables/, as it is there.
func read(name string) (*table, error) {
	b, err := files.ReadFile("tables/" + name)
	if err != nil {
		return nil, fmt.Errorf("reading a table: %w", err)
	}

	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()

	var t table

	err = dec.Decode(&t)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", name, err)
	}

	return &t, nil
}

// fill is figures.fill of all of t's.
func (t *table) fill() {
	for _, f := range []*figures{t.Takeoff, t.Landing} {
		if f != nil {
			f.fill()
		}
	}
}

// fill gives the cells a chart leaves out on their cool side a distance: its
// lines start later there, so it is shorter than the next warmer one and
// than the next heavier one, and the smaller of these is taken. Those left
// out on their warm side stay so: there is no figure.
func (f *figures) fill() {
	masses := axis(f.Rows, func(r *row) float64 { return r.Mass })

	// From the heaviest on, so that the next heavier one is filled.
	for i, mass := range slices.Backward(masses) {
		for _, ft := range axis(f.Rows, func(r *row) float64 { return r.Ft }) {
			r := f.row(mass, ft)

			// The heaviest is its own, which has nothing for what is left out.
			heavier := f.row(masses[min(i+1, len(masses)-1)], ft)

			fillCells(r.Over, slices.Clone(heavier.Over))
			fillCells(r.Roll, slices.Clone(heavier.Roll))
		}
	}
}

// fillCells fills those of cells, from the warmest on, of the ones beside
// them and heavier, see fill.
func fillCells(cells, heavier []*float64) {
	var warmer *float64

	for i, cell := range slices.Backward(cells) {
		if cell == nil && warmer != nil {
			cell = warmer
			if heavier[i] != nil && *heavier[i] < *cell {
				cell = heavier[i]
			}
		}

		cells[i], warmer = cell, cell
	}
}

// axis are the values of rows, each once, ascending.
func axis(rows []row, of func(r *row) float64) []float64 {
	all := make([]float64, 0, len(rows))
	for i := range rows {
		all = append(all, of(&rows[i]))
	}

	slices.Sort(all)

	return slices.Compact(all)
}

// row is that of a mass and an altitude of the table, nil for none.
func (f *figures) row(mass, ft float64) *row {
	i := slices.IndexFunc(f.Rows, func(r row) bool { return r.Mass == mass && r.Ft == ft })
	if i < 0 {
		return nil
	}

	return &f.Rows[i]
}

// of are t's figures for task, nil for none.
func (t *table) of(task Op) *figures {
	switch {
	case t == nil:
		return nil
	case task == Takeoff:
		return t.Takeoff
	}

	return t.Landing
}

// kg and metres are what t's units of a mass and a distance are in.
func (t *table) kg() float64 {
	if t.Units == feetPounds {
		return kgPerLb
	}

	return 1
}

func (t *table) metres() float64 {
	if t.Units == feetPounds {
		return mPerFt
	}

	return 1
}

// basic reports whether t has a handbook's basic figures only.
func (t *table) basic() bool { return !t.own && t.Handbook == "" && t.Revision == "" }

// ownTable is the table of the pilot's own figure m for task, at maxKg.
func ownTable(m int, maxKg float64) *table {
	over := float64(m)
	f := &figures{Rows: []row{{Mass: maxKg, Roll: []*float64{nil}, Over: []*float64{&over}}}}

	return &table{own: true, Takeoff: f, Landing: f}
}

// find is the table of a, nil for none, or where more than one would do:
// none is guessed. Then the others are those that a would have with one of
// their words in its name.
func find(a *Aircraft) (*table, []*table) {
	var fit, named []*table

	for _, t := range tables() {
		switch {
		case !t.Match.fits(a):
		case t.Match.told(a):
			fit = append(fit, t)
		default:
			named = append(named, t)
		}
	}

	if len(fit) == 1 {
		return fit[0], nil
	}

	return nil, named
}

// fits reports whether a is of the type, the fuel and the maximum mass of m,
// and isn't named as another one.
func (m *match) fits(a *Aircraft) bool {
	fuel := ""

	switch {
	case !(a.FuelKgPerL > 0):
	case a.FuelKgPerL < petrolKgPerL:
		fuel = petrol
	default:
		fuel = diesel
	}

	return fuel == m.Fuel && within(a.MaxKg, m.MaxKg) &&
		slices.ContainsFunc(m.Type, func(t string) bool { return strings.EqualFold(t, a.Type) }) &&
		!hasWord(a.Name, m.Not)
}

// told reports whether a, which fits m, is told from others that do.
func (m *match) told(a *Aircraft) bool {
	return len(m.Word) == 0 || within(a.MaxKg, m.Alone) || hasWord(a.Name, m.Word)
}

// within reports whether kg, to the whole kilogram, is one of limits, the
// least and the most, nil for none.
func within(kg float64, limits []float64) bool {
	const both = 2

	kg = math.Round(kg)

	return len(limits) == both && kg >= limits[0] && kg <= limits[1]
}

// hasWord reports whether name has one of words, in any case, between signs
// that are neither letters nor digits: "T182T" hasn't "182T".
func hasWord(name string, words []string) bool {
	name = " " + strings.ToUpper(name) + " "
	partOf := func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }

	return slices.ContainsFunc(words, func(word string) bool {
		for from := 0; ; from++ {
			i := strings.Index(name[from:], word)
			if i < 0 {
				return false
			}

			from += i
			before, _ := utf8.DecodeLastRuneInString(name[:from])
			after, _ := utf8.DecodeRuneInString(name[from+len(word):])

			if !partOf(before) && !partOf(after) {
				return true
			}
		}
	})
}
