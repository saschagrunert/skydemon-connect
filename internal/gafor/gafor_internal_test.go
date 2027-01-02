package gafor

import (
	"math"
	"os"
	"regexp"
	"testing"
)

func TestClass(t *testing.T) {
	t.Parallel()

	const austria, swiss = "AT", "CH"

	tests := []struct {
		country    string
		ceiling    float64
		visibility int
		want       string
	}{
		{Germany, math.Inf(1), 10_000, "C"},
		{Germany, 5000, 10_000, "C"},
		{Germany, 4900, 10_000, "O"},
		{Germany, 5000, 9900, "O"},
		{Germany, 2000, 8000, "O"},
		{Germany, 2000, 7900, "D3"},
		{Germany, 1900, 8000, "D1"},
		{Germany, 1900, 7900, "D4"},
		{Germany, 1000, 5000, "D4"},
		{Germany, 2000, 4900, "M6"},
		{Germany, 1900, 4900, "M7"},
		{Germany, 900, 8000, "M2"},
		{Germany, 900, 7900, "M5"},
		{Germany, 500, 1500, "M8"},
		{Germany, 400, 10_000, "X"},
		{Germany, -300, 10_000, "X"},
		{Germany, 9000, 1400, "X"},
		{austria, math.Inf(1), 10_000, "O"},
		{austria, 2000, 8000, "O"},
		{austria, 1900, 8000, "D"},
		{swiss, 2000, 7900, "D"},
		{swiss, 1500, 5000, "D"},
		{austria, 1400, 10_000, "M"},
		{austria, 2000, 4900, "M"},
		{swiss, 1000, 2000, "M"},
		{austria, 900, 10_000, "X"},
		{swiss, 9000, 1900, "X"},
	}

	for _, test := range tests {
		got := class(test.country, test.ceiling, test.visibility)
		if got != test.want {
			t.Errorf("%s, %v ft, %d m: got %s, want %s",
				test.country, test.ceiling, test.visibility, got, test.want)
		}
	}
}

// The visibility by the humidity, and by what is in the air.
func TestVisibility(t *testing.T) {
	t.Parallel()

	nan := float32(math.NaN())
	hour := &Hour{
		//                dry  damp  fog    rain   snow  nothing is known
		Humidity: []float32{60, 95, 100, 95, 95, nan},
		Cloud:    []float32{0, 0, 2e-4, 0, 0, nan},
		Rain:     []float32{0, 0, 0, 1e-3, 0, nan},
		Snow:     []float32{0, 0, 0, 0, 3e-4, nan},
	}
	want := [][2]float64{
		{30_000, 32_000},
		{10_500, 11_500},
		{50, 150},
		{4000, 8000},
		{500, 1500},
		{40_000, 50_000},
	}

	for cell, limits := range want {
		if got := hour.visibility(cell); got < limits[0] || got > limits[1] {
			t.Errorf("cell %d: %.0f m, want %v", cell, got, limits)
		}
	}
}

// squares is a grid of 10 by 10 cells, 0.01° apart, from 50° north and 8° east on,
// whose ground is at 100 m, but in the last row at 900 m.
func squares() *Grid {
	const side = 10

	out := &Grid{}

	for cell := range side * side {
		ground := float32(100)
		if cell/side == side-1 {
			ground = 900
		}

		out.Lat = append(out.Lat, 50+float32(cell/side)/100)
		out.Lon = append(out.Lon, 8+float32(cell%side)/100)
		out.Ground = append(out.Ground, ground)
	}

	return out
}

// sunny is an hour that is the same in each of the cells: clouds at 1,000 m,
// dry air.
func sunny() *Hour {
	const cells = 100

	out := &Hour{
		Cloud: make([]float32, cells), Rain: make([]float32, cells),
		Snow: make([]float32, cells), Weather: make([]float32, cells),
	}

	for range cells {
		out.Ceiling = append(out.Ceiling, 1000)
		out.Humidity = append(out.Humidity, 60)
	}

	return out
}

// box is an outline around all of squares but its first column.
func box() [][2]float64 {
	return [][2]float64{{8.005, 49.9}, {8.2, 49.9}, {8.2, 50.2}, {8.005, 50.2}}
}

func site(t *testing.T, p *Place) *Site {
	t.Helper()

	out, err := squares().Site(p)
	if err != nil {
		t.Fatal(err)
	}

	return out
}

// An area has the cells in its outline, but not its summits, above the
// reference altitude.
func TestSiteArea(t *testing.T) {
	t.Parallel()

	got := site(t, &Place{Country: Germany, Nr: "45", RefFt: 1000, Ring: box()})

	if len(got.parts) != 1 || len(got.parts[0]) != 9*9 {
		t.Errorf("got %v", got.parts)
	}

	// Where nearly all is above it, all counts.
	got = site(t, &Place{Country: Germany, Nr: "45", RefFt: 100, Ring: box()})

	if len(got.parts[0]) != 9*10 {
		t.Errorf("got %d cells", len(got.parts[0]))
	}
}

// One with no cell, as abroad, has no forecast.
func TestSiteNone(t *testing.T) {
	t.Parallel()

	_, err := squares().Site(&Place{Line: [][2]float64{{9, 50}, {9, 51}}})
	if err == nil {
		t.Error("it has one")
	}
}

// Of an area its worse quarter counts.
func TestOfArea(t *testing.T) {
	t.Parallel()

	area := site(t, &Place{Country: Germany, Nr: "45", RefFt: 1000, Ring: box()})
	hour := sunny()

	got := area.Of([]*Hour{hour, hour})
	// 1,000 m are 3,280 ft, and 1,000 ft of them below the reference.
	if got.Class != "O" || got.CeilingFt == nil || *got.CeilingFt != 2200 ||
		got.VisibilityM != 10_000 || got.Weather != "" {
		t.Errorf("got %+v", got)
	}

	// Two rows of nine are less than a quarter, three are more.
	for row, want := range []string{"O", "O", "X"} {
		for cell := row * 10; cell < row*10+10; cell++ {
			hour.Ceiling[cell] = 300
			hour.Weather[cell] = 73
		}

		got = area.Of([]*Hour{hour})
		if got.Class != want {
			t.Errorf("%d rows: got %+v, want %s", row+1, got, want)
		}
	}

	if got.Weather != "ISOL SN" {
		t.Errorf("got %q", got.Weather)
	}

	if got.CeilingFt == nil || *got.CeilingFt != -100 {
		t.Errorf("got %+v", got)
	}

	// Later it is over, which doesn't help: all hours count.
	if got = area.Of([]*Hour{hour, sunny()}); got.Class != "O" {
		t.Errorf("half an hour's: got %+v", got)
	}
}

// Without clouds there is no ceiling.
func TestOfClear(t *testing.T) {
	t.Parallel()

	hour := sunny()
	for cell := range hour.Ceiling {
		hour.Ceiling[cell] = float32(math.NaN())
	}

	got := site(t, &Place{Country: Germany, RefFt: 1000, Ring: box()}).Of([]*Hour{hour})
	if got.Class != "C" || got.CeilingFt != nil {
		t.Errorf("got %+v", got)
	}
}

// Of a route its worst part counts, however short it is.
func TestOfRoute(t *testing.T) {
	t.Parallel()

	route := site(t, &Place{
		Country: "CH", Nr: "01", RefFt: 1000, Line: [][2]float64{{8, 50}, {8.09, 50.09}},
	})
	hour := sunny()

	if got := route.Of([]*Hour{hour}); got.Class != "O" {
		t.Errorf("got %+v", got)
	}

	for cell := range 30 {
		hour.Ceiling[cell] = 700
	}

	if got := route.Of([]*Hour{hour}); got.Class != "M" {
		t.Errorf("got %+v", got)
	}
}

// A GAFOR tells the worst of the weather, and how much of the place has it.
func TestWords(t *testing.T) {
	t.Parallel()

	tests := map[string]map[float32]int{
		"":         {0: 91, 95: 9},
		"ISOL TS":  {0: 85, 95: 10, 63: 5},
		"OCNL RA":  {0: 41, 61: 20, 63: 30, 95: 9},
		"FRQ FZRA": {0: 20, 66: 80},
	}

	for want, codes := range tests {
		sky := counts{}

		for code, count := range codes {
			for range count {
				sky.add(code)
			}
		}

		if got := sky.words(); got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}

// The places of the page are whole: 68 areas, and the routes of two countries.
func TestPlaces(t *testing.T) {
	t.Parallel()

	data, err := os.ReadFile("../../web/gafor/places.json")
	if err != nil {
		t.Fatal(err)
	}

	places, err := Places(data)
	if err != nil {
		t.Fatal(err)
	}

	count := map[string]int{}
	seen := map[string]bool{}
	digits := regexp.MustCompile(`^\d\d$`)

	for i := range places {
		one := &places[i]
		count[one.Country]++

		if seen[one.ID()] || !digits.MatchString(one.Nr) || one.Name == "" ||
			one.RefFt < 0 || one.RefFt > 13_000 ||
			(one.Country == Germany) != (one.Ring != nil) {
			t.Errorf("%s %s, %d ft", one.ID(), one.Name, one.RefFt)
		}

		seen[one.ID()] = true

		for _, at := range append(one.Ring, one.Line...) {
			if at[0] < 5 || at[0] > 18 || at[1] < 45 || at[1] > 56 {
				t.Errorf("%s: %v", one.ID(), at)
			}
		}
	}

	if count[Germany] != 68 || count["AT"] != 48 || count["CH"] != 27 {
		t.Errorf("got %v", count)
	}
}

func TestPlacesRefused(t *testing.T) {
	t.Parallel()

	for _, text := range []string{
		"", `[{"country":"DE","nr":"45"}]`,
		`[{"ring":[[8,50],[9,50],[9,51]],"line":[[8,50],[9,50]]}]`,
	} {
		_, err := Places([]byte(text))
		if err == nil {
			t.Errorf("%q is taken", text)
		}
	}
}
