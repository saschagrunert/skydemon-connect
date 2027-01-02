package distances

import (
	"encoding/json"
	"math"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// each calls do with each file of tables/, and each of its operations.
func each(t *testing.T, check func(t *testing.T, name string, b *table, task Op, f *figures)) {
	t.Helper()

	names, err := os.ReadDir("tables")
	if err != nil || len(names) == 0 {
		t.Fatal(names, err)
	}

	for _, name := range names {
		b, err := read(name.Name())
		if err != nil {
			t.Fatal(err)
		}

		for _, task := range []Op{Takeoff, Landing} {
			if f := b.of(task); f != nil {
				check(t, strings.TrimSuffix(name.Name(), ".json"), b, task, f)
			}
		}
	}
}

// aFile is the table of a file of tables/, by its name, filled, see fill.
func aFile(t *testing.T, name string) *table {
	t.Helper()

	b, err := read(name + ".json")
	if err != nil {
		t.Fatal(err)
	}

	b.fill()

	return b
}

// Each file is read, none has a key that isn't known, and each says what it
// is of.
func TestTables(t *testing.T) {
	t.Parallel()

	names, err := os.ReadDir("tables")
	if err != nil {
		t.Fatal(err)
	}

	for _, name := range names {
		b, err := read(name.Name())
		if err != nil {
			t.Error(err)

			continue
		}

		match := &b.Match
		if b.Name == "" || len(match.Type) == 0 || match.Fuel != petrol && match.Fuel != diesel ||
			len(
				match.MaxKg,
			) != 2 || match.MaxKg[0] > match.MaxKg[1] || b.Units != "" && b.Units != feetPounds ||
			b.Takeoff == nil || b.Takeoff.Setting == "" ||
			b.Landing == nil || b.Landing.Setting == "" || (b.Handbook == "") != b.basic() ||
			b.basic() && len(b.Check) == 0 {
			t.Errorf("%s: %+v", name.Name(), b)
		}

		// hasWord looks for capitals.
		for _, word := range slices.Concat(match.Word, match.Not) {
			if word == "" || word != strings.ToUpper(word) {
				t.Errorf("%s: the word %q", name.Name(), word)
			}
		}
	}

	if got := len(tables()); got != len(names) {
		t.Errorf("%d tables of %d files", got, len(names))
	}
}

// Each table has a row for each of its masses and altitudes, as long as its
// temperatures, with distances that an aircraft can fly.
func TestTablesShape(t *testing.T) {
	t.Parallel()

	each(t, func(t *testing.T, name string, b *table, task Op, f *figures) {
		t.Helper()

		masses := axis(f.Rows, func(r *row) float64 { return r.Mass })
		fts := axis(f.Rows, func(r *row) float64 { return r.Ft })

		if len(f.Rows) != len(masses)*len(fts) || fts[0] != 0 || !slices.IsSorted(f.Temps) {
			t.Errorf(
				"%s %s: %d rows of %v kg and %v ft, %v °C",
				name,
				task,
				len(f.Rows),
				masses,
				fts,
				f.Temps,
			)
		}

		for _, r := range f.Rows {
			if n := max(
				len(f.Temps),
				1,
			); len(r.Over) != n || len(r.Roll) != n ||
				f.row(r.Mass, r.Ft) == nil {
				t.Errorf(
					"%s %s %v kg %v ft: %d and %d cells",
					name,
					task,
					r.Mass,
					r.Ft,
					len(r.Roll),
					len(r.Over),
				)
			}

			// 50 ft higher in 60 m or less is no climb and no approach.
			for i, over := range r.Over {
				if roll := r.Roll[i]; over != nil && roll != nil && (*over-*roll)*b.metres() < 60 {
					t.Errorf("%s %s %v kg %v ft: %v over 50 ft, %v on the ground",
						name, task, r.Mass, r.Ft, *over, *roll)
				}
			}
		}
	})
}

// The cells of each table together are those of its handbook, as they were
// compared with it: a slip in a single one shows here.
func TestTablesSums(t *testing.T) {
	t.Parallel()

	type sums struct{ roll, over float64 }

	want := map[string]sums{
		"a36tc takeoff": {22360, 36481}, "a36tc landing": {13508, 24725},
		"c172n takeoff": {805, 1440}, "c172n landing": {520, 1250},
		"c172s takeoff": {172170, 298950}, "c172s landing": {30645, 67630},
		"c182t takeoff": {116220, 228450}, "c182t landing": {31450, 68900},
		"da20-a1 takeoff": {24874, 22261}, "da20-a1 landing": {1476, 2998},
		"da40-180 takeoff": {31914, 44179}, "da40-180 landing": {21387, 48124},
		"da40d takeoff": {20190, 39216}, "da40d landing": {15805, 41063},
		"da40ng takeoff": {132040, 186980}, "da40ng landing": {96010, 183420},
		"t182t takeoff": {105020, 181200}, "t182t landing": {31450, 68900},
	}

	all := func(cells []*float64) float64 {
		sum := 0.0

		for _, cell := range cells {
			if cell != nil {
				sum += *cell
			}
		}

		return sum
	}

	each(t, func(t *testing.T, name string, _ *table, task Op, f *figures) {
		t.Helper()

		var got sums
		for _, r := range f.Rows {
			got.roll += all(r.Roll)
			got.over += all(r.Over)
		}

		if got != want[name+" "+string(task)] {
			t.Errorf("%s %s: %+v, not %+v", name, task, got, want[name+" "+string(task)])
		}
	})
}

// The factors of a wind are of its winds, above 1 only from behind.
func TestTablesWind(t *testing.T) {
	t.Parallel()

	each(t, func(t *testing.T, name string, _ *table, task Op, f *figures) {
		t.Helper()

		if f.Wind == nil {
			return
		}

		if len(f.Wind.At) == 0 || !slices.IsSorted(f.Wind.Kt) || slices.Contains(f.Wind.Kt, 0) {
			t.Errorf("%s %s: winds %v", name, task, f.Wind.Kt)
		}

		for i, drawn := range f.Wind.At {
			if len(drawn.Times) != len(f.Wind.Kt) || i > 0 && drawn.Over <= f.Wind.At[i-1].Over ||
				!slices.IsSortedFunc(
					drawn.Times,
					func(a, b float64) int { return int(math.Copysign(1, b-a)) },
				) {
				t.Errorf("%s %s: factors %+v", name, task, drawn)
			}

			for j, kt := range f.Wind.Kt {
				if (kt < 0) != (drawn.Times[j] > 1) {
					t.Errorf("%s %s: %v at %v kt", name, task, drawn.Times[j], kt)
				}
			}
		}
	})
}

// A distance never falls as it gets higher, hotter or heavier, but for the
// A36TC's landing, which is faster the lighter it is: a misprint, as the
// 182T's landing at 1000 ft has one, falls.
func TestTablesNeverFall(t *testing.T) {
	t.Parallel()

	each(t, func(t *testing.T, name string, _ *table, task Op, f *figures) {
		t.Helper()

		masses := axis(f.Rows, func(r *row) float64 { return r.Mass })
		fts := axis(f.Rows, func(r *row) float64 { return r.Ft })

		for i, mass := range masses {
			for j, altitude := range fts {
				here := f.row(mass, altitude)
				notBelow(t, name, task, here, here, 1)

				if j > 0 {
					notBelow(t, name, task, f.row(mass, fts[j-1]), here, 0)
				}

				if i > 0 && (name != "a36tc" || task != Landing) {
					notBelow(t, name, task, f.row(masses[i-1], altitude), here, 0)
				}
			}
		}
	})
}

// notBelow reports each cell of more below that of less so many columns to
// the left.
func notBelow(t *testing.T, name string, task Op, less, more *row, left int) {
	t.Helper()

	for _, cells := range [][2][]*float64{{less.Over, more.Over}, {less.Roll, more.Roll}} {
		for i := left; i < len(cells[1]); i++ {
			if a, b := cells[0][i-left], cells[1][i]; a != nil && b != nil && *b < *a {
				t.Errorf("%s %s, %v kg, %v ft, column %d: %v is below %v kg, %v ft",
					name, task, more.Mass, more.Ft, i, *b, less.Mass, less.Ft)
			}
		}
	}
}

// The handbooks' own worked examples come out within 5 %, with all of their
// wind, and with what a table is made longer by none is short.
func TestExamples(t *testing.T) {
	t.Parallel()

	seen := 0

	each(t, func(t *testing.T, name string, b *table, task Op, f *figures) {
		t.Helper()
		b.fill()

		for _, worked := range b.Examples {
			if worked.Op != task {
				continue
			}

			seen++

			s, reason := b.sum(task, &conditions{
				Kg:         worked.Mass * b.kg(),
				PressureFt: worked.Ft,
				TempC:      worked.C,
				HeadKt:     worked.Head,
				State:      Dry,
			}, worked.Head)
			if reason != "" {
				t.Errorf("%s %+v: %s", name, worked, reason)

				continue
			}

			want := worked.Over * b.metres()
			if off := s.Over*b.metres()/want - 1; math.Abs(off) > 0.05 {
				t.Errorf("%s %+v: %.0f m, %+.1f %%", name, worked, s.Over*b.metres(), off*percent)
			}

			if got := float64(s.upTen(s.Over * (1 + f.More/percent))); got < want {
				t.Errorf("%s %+v: %v m, short of %.0f", name, worked, got, want)
			}
		}
	})

	if seen < 13 {
		t.Errorf("%d examples", seen)
	}
}

// The cells to look up in the handbooks of the tables that others copied:
// go test -v -run TestCheckCells lists them. They are those of the rows.
func TestCheckCells(t *testing.T) {
	t.Parallel()

	cell := regexp.MustCompile(
		`^(\w+) (\d+) (?:kg|lb), (\d+) ft, (\d+) C: (\d+) and (\d+) (?:m|ft)$`,
	)

	for name, cells := range map[string]int{"c172n": 2, "da40ng": 5, "t182t": 3} {
		b := aFile(t, name)
		if len(b.Check) != cells {
			t.Errorf("%s: %d cells, not %d", name, len(b.Check), cells)
		}

		for _, line := range b.Check {
			t.Logf("%s: %s", b.Name, line)

			found := cell.FindStringSubmatch(line)
			if found == nil {
				t.Fatalf("%s: %q", name, line)
			}

			var n [5]float64

			for i := range n {
				var err error

				n[i], err = strconv.ParseFloat(found[i+2], 64)
				if err != nil {
					t.Fatal(err)
				}
			}

			f := b.of(Op(found[1]))
			r, i := f.row(n[0], n[1]), slices.Index(f.Temps, n[2])

			// A basic figure is at the standard temperature.
			if b.basic() && n[2] == isaC {
				i = 0
			}

			if r == nil || i < 0 || *r.Roll[i] != n[3] || *r.Over[i] != n[4] {
				t.Errorf("%s: %s, not %+v", name, line, r)
			}
		}
	}
}

// A cell left out on the cool side counts as the smaller of the next warmer
// and the next heavier one, one on the warm side stays out.
func TestFill(t *testing.T) {
	t.Parallel()

	b := aFile(t, "da40-180")

	for _, tc := range []struct {
		mass, ft float64
		at       int
		want     float64
	}{
		// 487 is the next warmer one, 483 the next heavier.
		{1150, 0, 2, 483},
		{1150, 0, 1, 430},
		{1150, 0, 0, 399},
		// 369 is the next warmer one, the heavier are longer.
		{1000, 0, 2, 369},
		{1000, 0, 0, 369},
		{1000, 2000, 0, 366},
	} {
		if got := b.Takeoff.row(tc.mass, tc.ft).Over[tc.at]; got == nil || *got != tc.want {
			t.Errorf("%v kg, %v ft, column %d: %v, not %v", tc.mass, tc.ft, tc.at, got, tc.want)
		}
	}

	if got := b.Takeoff.row(1200, 8000).Over[3]; got != nil {
		t.Errorf("a cell on the warm side: %v", *got)
	}
}

// An aircraft gets the table of its type, fuel and mass, and of its name
// where these are another's too: none where that doesn't tell.
func TestFind(t *testing.T) {
	t.Parallel()

	const (
		avgas = 0.72
		jet   = 0.80
	)

	for _, tc := range []struct {
		typ, name string
		maxKg     float64
		fuel      float64
		want      string
		named     string
	}{
		{"DA40", "Diamond Star", 1200, avgas, "DA40-180", ""},
		{"da40", "Diamond Star", 1200, avgas, "DA40-180", ""},
		{"DA40", "Diamond DA40 XLT", 1150, avgas, "DA40-180", ""},
		{"DA40", "diamond da40 xl", 1150, avgas, "DA40-180", ""},
		{"DA40", "DA40-180", 1150, avgas, "DA40-180", ""},
		// The DA40 F, whose propeller is fixed, is of the same type, fuel and
		// mass, and needs more.
		{"DA40", "DA40", 1150, avgas, "", "DA40-180"},
		{"DA40", "DA40F", 1150, avgas, "", ""},
		{"DA40", "DA40-180 FP", 1150, avgas, "", ""},
		{"DA40", "Diamond DA40 F", 1200, avgas, "", ""},
		{"DA40", "DA40F", 1200, avgas, "", ""},
		{"DA40", "Diamond DA40FP", 1200, avgas, "", ""},
		{"DA40", "DA 40F D-EXXX", 1200, avgas, "", ""},
		{"DA40", "DA40-F", 1200, avgas, "", ""},
		{"DA40", "DA40", 1150, jet, "DA40 D", ""},
		{"DA40", "DA40", 1150, 0.84, "DA40 D", ""},
		{"DA40", "DA40", 1280, jet, "DA40 NG", ""},
		{"DA40", "DA40", 1310.4, jet, "DA40 NG", ""},
		{"DA40", "DA40", 1311, jet, "", ""},
		{"DA40", "DA40", 1200, jet, "", ""},
		{"DA40", "DA40 XLT", 1310, avgas, "", ""},
		{"DA40", "DA40 XLT", 0, avgas, "", ""},
		{"DA40", "DA40 XLT", 1200, 0, "", ""},
		{"DV20", "Katana", 730, avgas, "DA20-A1", ""},
		{"DA20", "Katana", 730, avgas, "DA20-A1", ""},
		{"DV20", "DA20-C1", 750, avgas, "", ""},
		{"BE36", "Beech A36TC", 1656, avgas, "A36TC", ""},
		// With tip tanks it may weigh more.
		{"BE36", "Beech A36TC", 1828, avgas, "A36TC", ""},
		{"BE36", "Bonanza", 1828, avgas, "", "A36TC"},
		{"BE36", "Beech A36TC", 1831, avgas, "", ""},
		{"BE36", "Bonanza G36", 1656, avgas, "", "A36TC"},
		{"BE36", "Bonanza B36TC", 1656, avgas, "", "A36TC"},
		{"C182", "Cessna 182T", 1406, avgas, "Cessna 182T", ""},
		{"C182", "C182T D-EXXX", 1406, avgas, "Cessna 182T", ""},
		{"C182", "Cessna T182T", 1406, avgas, "Cessna T182T", ""},
		{"T182", "T182T", 1406, avgas, "Cessna T182T", ""},
		{"C82S", "T182T", 1406, avgas, "Cessna T182T", ""},
		{"C182", "Skylane", 1406, avgas, "", "Cessna 182T, Cessna T182T"},
		{"C182", "182T or T182T", 1406, avgas, "", ""},
		{"C172", "Cessna 172N", 1043.26, avgas, "Cessna 172N", ""},
		{"C172", "Cessna 172S", 1043, avgas, "", "Cessna 172N"},
		{"C172", "Cessna 172NX", 1043, avgas, "", "Cessna 172N"},
		{"C172", "Cessna 172S", 1156.66, avgas, "Cessna 172S", ""},
		{"C172", "Cessna C172SP", 1160, avgas, "Cessna 172S", ""},
		{"C172", "Cessna 172", 1157, avgas, "", "Cessna 172S"},
		{"C42", "Ikarus C42B", 472.5, avgas, "", ""},
		{"C152", "Cessna 152", 757, avgas, "", ""},
		{"", "", 1200, avgas, "", ""},
	} {
		found, named := find(
			&Aircraft{Type: tc.typ, Name: tc.name, MaxKg: tc.maxKg, FuelKgPerL: tc.fuel},
		)

		got := ""
		if found != nil {
			got = found.Name
		}

		names := make([]string, 0, len(named))
		for _, n := range named {
			names = append(names, n.Name)
		}

		if all := strings.Join(names, ", "); got != tc.want || all != tc.named {
			t.Errorf("%+v: %q and %q", tc, got, all)
		}
	}
}

// No aircraft is of two files, whatever the word of its name, at any of
// their maximum masses.
func TestNoTwoFit(t *testing.T) {
	t.Parallel()

	fits := func(a *Aircraft) []string {
		var out []string

		for _, b := range tables() {
			if b.Match.fits(a) && b.Match.told(a) {
				out = append(out, b.Name)
			}
		}

		return out
	}

	for _, b := range tables() {
		density := 0.72
		if b.Match.Fuel == diesel {
			density = 0.8
		}

		for _, word := range append([]string{""}, b.Match.Word...) {
			for kg := b.Match.MaxKg[0]; kg <= b.Match.MaxKg[1]; kg++ {
				for _, typ := range b.Match.Type {
					craft := Aircraft{Type: typ, Name: word, MaxKg: kg, FuelKgPerL: density}
					if got := fits(&craft); len(got) > 1 {
						t.Errorf("%+v: %q", craft, got)
					}
				}
			}
		}
	}
}

// golden are the cases of testdata/golden.json: made by another program of
// the same rules, HeadKt as it blows, NeedM and RollM of the same tables, or
// what a case is beyond.
type golden struct {
	Table     string  `json:"table"`
	Op        Op      `json:"op"`
	Kg        float64 `json:"kg"`
	Ft        float64 `json:"ft"`
	C         float64 `json:"c"`
	HeadKt    float64 `json:"headKt"`
	Grass     bool    `json:"grass"`
	UpPercent float64 `json:"upPercent"`
	State     State   `json:"state"`
	NeedM     int     `json:"needM"`
	RollM     int     `json:"rollM"`
	Beyond    string  `json:"beyond"`
}

func TestGolden(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("testdata/golden.json")
	if err != nil {
		t.Fatal(err)
	}

	var all []golden

	err = json.Unmarshal(b, &all)
	if err != nil || len(all) < 250 {
		t.Fatal(len(all), err)
	}

	files := map[string]*table{}

	for _, tc := range all {
		f := files[tc.Table]
		if f == nil {
			f = aFile(t, tc.Table)
			files[tc.Table] = f
		}

		n, reason := f.needed(tc.Op, &conditions{
			Kg: tc.Kg, PressureFt: tc.Ft, TempC: tc.C, HeadKt: tc.HeadKt,
			Grass: tc.Grass, UpPercent: tc.UpPercent, State: tc.State,
		})
		if n == nil {
			n = &need{}
		}

		if n.NeedM != tc.NeedM || n.RollM != tc.RollM || (reason != "") != (tc.Beyond != "") ||
			(reason == tooMuchTail) != (tc.Beyond == "tailwind") ||
			strings.HasSuffix(reason, tooSteep) != (tc.Beyond == "slope") {
			t.Errorf("%+v: %d and %d m, %q", tc, n.NeedM, n.RollM, reason)
		}
	}
}
