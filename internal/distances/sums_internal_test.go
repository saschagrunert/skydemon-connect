package distances

import (
	"bytes"
	"encoding/json"
	"math"
	"math/rand/v2"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
)

// The aircraft of the tests: a DA40 D, by its handbook's table, a C172N, by
// its two basic figures, and one that is of no table.
func dieselStar() Aircraft {
	return Aircraft{Type: "DA40", Name: "DA40 TDI", MaxKg: 1150, FuelKgPerL: 0.8}
}

func skyhawk() Aircraft {
	return Aircraft{Type: "C172", Name: "Cessna 172N", MaxKg: 1043, FuelKgPerL: 0.72}
}

func trainer() Aircraft {
	return Aircraft{Type: "C152", Name: "Cessna 152", MaxKg: 757, FuelKgPerL: 0.72}
}

// strip is a runway of 1000 m of asphalt, level, in both directions.
func strip(names ...string) []End {
	out := make([]End, 0, len(names))

	for _, name := range names {
		e := End{Name: name, LengthM: 1000, Surface: Asphalt, UpPercent: new(0.0)}
		if n := e.number(); n > 0 {
			e.Course = new(float64(n * 10))
		}

		out = append(out, e)
	}

	return out
}

// field is a day at sea level at 20 °C, without wind.
func field(op Op, ends ...End) *Field {
	return &Field{
		Op: op, Kg: 1000, ElevationFt: new(0.0), QNH: new(1013.25), TempC: new(20.0),
		Wind: &Wind{}, State: Dry, Ends: ends,
	}
}

// lines are the steps of the first end, for a comparison.
func lines(t *testing.T, s Sums) string {
	t.Helper()

	if len(s.Ends) == 0 {
		return ""
	}

	b, err := json.Marshal(s.Ends[0].Steps)
	if err != nil {
		t.Fatal(err)
	}

	return string(b)
}

// A whole answer, for the pages: what is needed by the DA40 D's table on
// grass, uphill, in the wind, with each line of the sum.
func TestSums(t *testing.T) {
	t.Parallel()

	ends := strip("08", "26")
	for i, up := range []float64{1.2, -1.2} {
		ends[i].Surface, ends[i].UpPercent = Grass, &up
		ends[i].Course = new(84.0 + 180*float64(i))
	}

	ends[1].ThresholdM = 95.5
	at := field(Takeoff, ends...)
	at.Wind = &Wind{Deg: 60, Kt: 10}

	got := For(dieselStar(), Own{}).Sums(at)

	want := Sums{
		Why: ByWind, Assumed: []string{},
		By:     "By the DA40 D's handbook, revision 5",
		Source: "DA 40 D Flughandbuch 6.01.05, 2008, revision 5",
		Ends: []EndSums{
			{
				Name:       "08",
				Surface:    Grass,
				About:      "grass, 1.2 % up",
				Ground:     "grass",
				Slope:      "1.2 % up",
				LengthM:    1000,
				AvailableM: 1000,
				HeadKt:     new(9),
				CrossKt:    new(-4),
				NeedM:      540,
				RollM:      320,
				AdvisedM:   720,
				LeftM:      460,
				Verdict:    OK,
				Steps: []Step{
					{
						Text:  "Handbook, flaps T/O: 1,000 kg, 20 °C, 0 ft pressure altitude",
						M:     469,
						Total: true,
					},
					{Text: "Headwind 9 kt, half of it", M: -23},
					{Text: "Grass", M: 59},
					{Text: "Slope 1.2 % up", M: 31},
					{Text: "To clear 50 ft, 320 m of it on the ground", M: 540, Total: true},
					{Text: "Advised, 1.33 times that", M: 720, Total: true},
				},
			},
			{
				Name:       "26",
				Surface:    Grass,
				About:      "grass, 1.2 % down",
				Ground:     "grass",
				Slope:      "1.2 % down",
				LengthM:    1000,
				ThresholdM: 96,
				AvailableM: 1000,
				HeadKt:     new(-9),
				CrossKt:    new(4),
				Verdict:    None,
				Reason:     tooMuchTail,
				Steps:      []Step{},
			},
		},
	}

	a, err := json.MarshalIndent(got, "", " ")
	if err != nil {
		t.Fatal(err)
	}

	b, err := json.MarshalIndent(want, "", " ")
	if err != nil {
		t.Fatal(err)
	}

	if !bytes.Equal(a, b) {
		t.Errorf("got %s\nwant %s", a, b)
	}
}

// A landing starts at the threshold, a takeoff at the runway's start, and
// what is there is down to 10 m, less what the pilot leaves out.
func TestAvailable(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		op                Op
		length, threshold float64
		less, want        int
	}{
		{Takeoff, 1400, 230, 0, 1400},
		{Landing, 1400, 230, 0, 1170},
		{Landing, 1400, 0, 0, 1400},
		{Takeoff, 1409.9, 0, 0, 1400},
		{Landing, 1409.9, 100, 0, 1300},
		{Takeoff, 800, 0, 50, 750},
		{Landing, 800, 100, 50, 650},
		{Takeoff, 800, 0, -50, 800},
		{Landing, 800, -50, 0, 800},
		{Takeoff, 800, 0, 900, 0},
	} {
		e := strip("08")[0]
		e.LengthM, e.ThresholdM = tc.length, tc.threshold
		at := field(tc.op, e)
		at.LessM = tc.less

		got := For(dieselStar(), Own{}).Sums(at).Ends[0]
		if got.AvailableM != tc.want || got.LeftM != tc.want-got.NeedM {
			t.Errorf("%+v: %d m, %d left of %d", tc, got.AvailableM, got.LeftM, got.NeedM)
		}
	}
}

// Enough is enough also for what is advised.
func TestVerdict(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		op      Op
		there   int
		want    Verdict
		advised int
	}{
		{Takeoff, 670, OK, 670},
		{Takeoff, 660, Tight, 670},
		{Takeoff, 500, Tight, 670},
		{Takeoff, 490, Short, 670},
		{Landing, 720, OK, 720},
		{Landing, 710, Tight, 720},
		{Landing, 500, Tight, 720},
		{Landing, 490, Short, 720},
	} {
		e := strip("08")[0]
		e.LengthM = float64(tc.there)
		at := field(tc.op, e)
		at.Kg, at.TempC = 757, new(15.0)

		got := For(trainer(), Own{TakeoffM: 500, LandingM: 500}).Sums(at).Ends[0]
		if got.Verdict != tc.want || got.NeedM != 500 || got.AdvisedM != tc.advised ||
			got.LeftM != tc.there-500 {
			t.Errorf("%+v: %+v", tc, got)
		}
	}
}

// What isn't known is counted to the long side, and said.
func TestAssumed(t *testing.T) {
	t.Parallel()

	known := field(Takeoff, strip("08")...)
	known.Kg, known.TempC, known.QNH = 1150, new(30.0), new(1013.0)
	want := For(dieselStar(), Own{}).Sums(known)

	if len(want.Assumed) != 0 {
		t.Errorf("assumed %q", want.Assumed)
	}

	unknown := field(Takeoff, strip("08")...)
	unknown.Kg, unknown.TempC, unknown.QNH, unknown.Wind = 0, nil, nil, nil
	got := For(dieselStar(), Own{}).Sums(unknown)

	if !slices.Equal(got.Assumed, []string{
		"wind not known, none counted", "temperature not known, 15 to 30 °C counted",
		"pressure not known, 1013 hPa counted", "weight not known, the maximum counted",
	}) || got.Ends[0].HeadKt != nil || got.Ends[0].CrossKt != nil {
		t.Errorf("assumed %q, %+v", got.Assumed, got.Ends[0])
	}

	if got.Ends[0].NeedM == 0 || lines(t, got) != lines(t, want) {
		t.Errorf("counted %s, not %s", lines(t, got), lines(t, want))
	}

	// No number is as good as none.
	unknown.Kg, unknown.TempC, unknown.QNH = math.NaN(), new(math.NaN()), new(math.Inf(1))
	if again := For(dieselStar(), Own{}).Sums(unknown); lines(t, again) != lines(t, want) ||
		len(again.Assumed) != 4 {
		t.Errorf("of NaN %q, %s", again.Assumed, lines(t, again))
	}

	// A wind on a runway of which the direction isn't known.
	yours := strip("yours")
	yours[0].Own = true

	for knots, said := range map[int][]string{0: {}, 8: {noCourse}} {
		asked := field(Takeoff, yours...)
		asked.Wind.Kt = knots

		if s := For(
			dieselStar(),
			Own{},
		).Sums(asked); !slices.Equal(s.Assumed, said) ||
			s.Ends[0].HeadKt != nil {
			t.Errorf("%d kt: %q, %+v", knots, s.Assumed, s.Ends[0])
		}
	}
}

// Where the temperature isn't known, what is needed at 15 °C is told beside
// it, but only where that is less, and there is a figure for 30 °C.
func TestCool(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		what        string
		a           Aircraft
		own         Own
		ft          float64
		tempC       *float64
		needM, cool int
	}{
		{"by the table", dieselStar(), Own{}, 0, nil, 730, 650},
		{"known", dieselStar(), Own{}, 0, new(30.0), 730, 0},
		{"above the table", dieselStar(), Own{}, 9500, nil, 0, 0},
		{"by the rules", trainer(), Own{TakeoffM: 500}, 0, nil, 580, 500},
		// Where the standard has it below 15 °C, that is a warm day, too.
		{"high up", trainer(), Own{TakeoffM: 500}, 5000, nil, 1080, 950},
		{"the same", trainer(), Own{TakeoffM: 51}, 0, nil, 60, 0},
	} {
		at := field(Takeoff, strip("08")...)
		at.Kg, at.ElevationFt, at.QNH, at.TempC = tc.a.MaxKg, &tc.ft, new(1013.25), tc.tempC

		got := For(tc.a, tc.own).Sums(at).Ends[0]
		if got.NeedM != tc.needM || got.CoolM != tc.cool {
			t.Errorf("%s: %d m, %d m, not %+v", tc.what, got.NeedM, got.CoolM, tc)
		}
	}
}

// checkCool fails unless asked, its temperature not known, is answered as at
// 30 °C, with what 15 °C needs beside it where that is another figure.
func checkCool(t *testing.T, f *Figures, asked *Field) {
	t.Helper()

	end := func(tempC *float64) EndSums {
		one := *asked
		one.TempC = tempC

		return f.Sums(&one).Ends[0]
	}
	got, hot, cool := end(nil), end(new(30.0)), end(new(15.0))

	want := hot
	if hot.Verdict != None && cool.NeedM != hot.NeedM {
		want.CoolM = cool.NeedM
	}

	if !reflect.DeepEqual(got, want) || got.CoolM > got.NeedM {
		t.Fatalf("%+v: %+v, not %+v", asked, got, want)
	}
}

// That a wet runway counts as a dry one is said where the figure stands, but
// only where it does, and there is one.
func TestAssumedDry(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		op      Op
		surface Surface
		state   State
		tempC   float64
		want    []string
	}{
		{Takeoff, Asphalt, Wet, 15, []string{WetNotCounted}},
		{Takeoff, Asphalt, Dry, 15, []string{}},
		{Takeoff, Asphalt, Water, 15, []string{}},
		{Takeoff, Asphalt, Wet, 60, []string{}},
		{Takeoff, Grass, Wet, 15, []string{}},
		{Landing, Asphalt, Wet, 15, []string{}},
	} {
		ends := strip("08")
		ends[0].Surface = tc.surface
		asked := field(tc.op, ends...)
		asked.Kg, asked.State, asked.TempC = 1100, tc.state, &tc.tempC

		if s := For(dieselStar(), Own{}).Sums(asked); !slices.Equal(s.Assumed, tc.want) {
			t.Errorf("%+v: %q, %+v", tc, s.Assumed, s.Ends[0])
		}
	}
}

// An aircraft that may weigh more than the handbook's last weight, e.g. with
// tip tanks, has the handbook's figures up to that one, and none above.
func TestHeavierThanTheHandbook(t *testing.T) {
	t.Parallel()

	need := func(maxKg, kg float64) EndSums {
		asked := field(Takeoff, strip("08")...)
		asked.Kg = kg

		a := Aircraft{Type: "BE36", Name: "A36TC", MaxKg: maxKg, FuelKgPerL: 0.72}

		return For(a, Own{}).Sums(asked).Ends[0]
	}

	for _, kg := range []float64{1250, 1500, 1656} {
		if own, tips := need(1656, kg), need(1828, kg); tips.NeedM == 0 || tips.NeedM != own.NeedM {
			t.Errorf("%.0f kg: %d m, with tip tanks %d", kg, own.NeedM, tips.NeedM)
		}
	}

	// Without a weight the maximum counts.
	for _, kg := range []float64{1657, 1828, 0} {
		got := need(1828, kg)
		if got.NeedM != 0 || !strings.HasPrefix(got.Reason, "Above the handbook's table: 1,") {
			t.Errorf("%.0f kg: %d m, %q", kg, got.NeedM, got.Reason)
		}
	}
}

// Each reason there is no figure for an end, or for the field.
func TestReasons(t *testing.T) {
	t.Parallel()

	// change changes the usual field, or its one runway.
	type change func(f *Field, e *End)

	bonanza := Aircraft{Type: "BE36", Name: "Bonanza", MaxKg: 1656, FuelKgPerL: 0.72}
	skylane := Aircraft{Type: "C182", Name: "Skylane", MaxKg: 1406, FuelKgPerL: 0.72}

	for _, tc := range []struct {
		a      Aircraft
		own    Own
		op     Op
		change change
		end    string
		field  string
	}{
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(f *Field, _ *End) { f.TempC = new(40.2) },
			"Above the handbook's table: 41 °C", "",
		},
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(f *Field, _ *End) { f.ElevationFt = new(9500.0) },
			"Above the handbook's table: 9,500 ft", "",
		},
		{
			dieselStar(),
			Own{},
			Landing,
			func(f *Field, _ *End) { f.Kg = 1210 },
			"Above the handbook's table: 1,210 kg", "",
		},
		{
			dieselStar(),
			Own{},
			Landing,
			func(f *Field, _ *End) { f.Kg, f.TempC = 1210, new(45.0) },
			"Above the handbook's table: 1,210 kg, 45 °C", "",
		},
		// Beside the last cell of a row.
		{
			Aircraft{Type: "DA40", MaxKg: 1200, FuelKgPerL: 0.72},
			Own{},
			Takeoff, func(f *Field, _ *End) { f.Kg, f.ElevationFt, f.TempC = 1200, new(7900.0), new(35.0) },
			"Above the handbook's table: 7,900 ft, 35 °C", "",
		},
		{
			skyhawk(),
			Own{},
			Landing,
			func(f *Field, _ *End) { f.Kg = 1050 },
			"Above the handbook's table: 1,050 kg", "",
		},
		{
			trainer(),
			Own{TakeoffM: 500},
			Takeoff,
			func(f *Field, _ *End) { f.Kg = 760 },
			"Heavier than your own figure is for: 760 kg", "",
		},
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(f *Field, _ *End) { f.Wind = &Wind{Deg: 260, Kt: 7} },
			"Tailwind beyond the handbook", "",
		},
		{
			dieselStar(),
			Own{},
			Landing,
			func(f *Field, _ *End) { f.Wind = &Wind{Deg: 260, Kt: 7} },
			"Tailwind beyond the handbook", "",
		},
		{
			skyhawk(),
			Own{},
			Landing,
			func(f *Field, _ *End) { f.Wind = &Wind{Deg: 260, Kt: 7} },
			"Tailwind beyond the handbook", "",
		},
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(_ *Field, e *End) { e.Surface = Ice },
			"No figure for snow or ice as a surface", "",
		},
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(_ *Field, e *End) { e.Surface = Snow },
			"No figure for snow or ice as a surface", "",
		},
		// A slope that no rule is known for, by a table and by an own figure.
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(_ *Field, e *End) { e.UpPercent = new(4.7) },
			"4.7 % up: too steep for a figure", "",
		},
		{
			trainer(),
			Own{LandingM: 400},
			Landing,
			func(_ *Field, e *End) { e.UpPercent = new(-3.1) },
			"3.1 % down: too steep for a figure", "",
		},
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(f *Field, _ *End) { f.ElevationFt = nil },
			"Elevation not known", "",
		},
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(f *Field, _ *End) { f.State = "mud" },
			"No figure for this runway condition", "",
		},
		{dieselStar(), Own{}, Takeoff, func(f *Field, _ *End) { f.Ends = nil }, "", "No runway known"},
		{
			trainer(),
			Own{},
			Takeoff,
			func(*Field, *End) {},
			"", "No distances known for a Cessna 152: enter your own",
		},
		{
			trainer(),
			Own{LandingM: 400},
			Takeoff,
			func(*Field, *End) {},
			"", "No distances known for a Cessna 152: enter your own",
		},
		{
			Aircraft{Type: "C152"},
			Own{},
			Takeoff,
			func(*Field, *End) {},
			"", "No distances known for a C152: enter your own",
		},
		{
			Aircraft{},
			Own{},
			Takeoff,
			func(*Field, *End) {},
			"", "No distances known for this aircraft: enter your own",
		},
		{
			bonanza,
			Own{},
			Takeoff,
			func(*Field, *End) {},
			"", "No distances known: if it is an A36TC, name it so in SkyDemon, or enter your own",
		},
		{
			skylane,
			Own{},
			Takeoff,
			func(*Field, *End) {},
			"", "No distances known: if it is a Cessna 182T or a Cessna T182T, name it so in SkyDemon, or enter your own",
		},
	} {
		at := field(tc.op, strip("08")...)
		at.Kg = min(at.Kg, tc.a.MaxKg)
		tc.change(at, &at.Ends[0])

		got := For(tc.a, tc.own).Sums(at)
		if got.Reason != tc.field {
			t.Errorf("%+v: %q, not %q", tc.a, got.Reason, tc.field)
		}

		for _, e := range got.Ends {
			if e.Reason != tc.end || e.Verdict != None || e.NeedM != 0 || e.RollM != 0 ||
				e.AdvisedM != 0 || e.LeftM != 0 || len(e.Steps) != 0 || e.AvailableM != 1000 {
				t.Errorf("%+v: %q, not %q: %+v", tc.a, e.Reason, tc.end, e)
			}
		}
	}
}

// Each line of the sum, as it is told.
func TestSteps(t *testing.T) {
	t.Parallel()

	newer := Aircraft{Type: "DA40", MaxKg: 1310, FuelKgPerL: 0.8}
	xlt := Aircraft{Type: "DA40", MaxKg: 1200, FuelKgPerL: 0.72}
	wind := func(deg, kt int) func(f *Field, e *End) {
		return func(f *Field, _ *End) { f.Wind = &Wind{Deg: deg, Kt: kt} }
	}
	state := func(s State) func(f *Field, e *End) { return func(f *Field, _ *End) { f.State = s } }

	for _, tc := range []struct {
		a      Aircraft
		own    Own
		op     Op
		change func(f *Field, e *End)
		// want are the texts between the figure and what is needed.
		first string
		want  []string
		last  string
	}{
		{
			dieselStar(),
			Own{},
			Takeoff, func(f *Field, _ *End) { f.Kg, f.ElevationFt = 1095.6, new(60.0) },
			"Handbook, flaps T/O: 1,096 kg, 20 °C, 60 ft pressure altitude", nil, "To clear 50 ft, 320 m of it on the ground",
		},
		// Below its first row and column the table counts as these.
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(f *Field, _ *End) { f.Kg, f.ElevationFt, f.TempC = 850, new(-200.0), new(-12.0) },
			"Handbook, flaps T/O: 1,000 kg, 0 °C, 0 ft pressure altitude", nil, "To clear 50 ft, 230 m of it on the ground",
		},
		{
			dieselStar(),
			Own{},
			Landing, wind(80, 8), "Handbook, flaps LDG: 1,000 kg, 20 °C, 0 ft pressure altitude",
			[]string{"Headwind 8 kt, half of it", "Added: a reading of the chart may be off"},
			"From 50 ft, 230 m of it on the ground",
		},
		{
			dieselStar(),
			Own{},
			Takeoff, wind(260, 4), "Handbook, flaps T/O: 1,000 kg, 20 °C, 0 ft pressure altitude",
			[]string{"Tailwind 4 kt, one and a half times"},
			"To clear 50 ft, 310 m of it on the ground",
		},
		{
			newer,
			Own{},
			Takeoff, wind(80, 8), "Handbook, flaps T/O: 1,100 kg, 20 °C, 0 ft pressure altitude",
			[]string{"Headwind 8 kt, as the handbook counts it"},
			"To clear 50 ft, 290 m of it on the ground",
		},
		{
			xlt,
			Own{},
			Takeoff, state(Water), "Handbook, flaps T/O: 1,000 kg, 20 °C, 0 ft pressure altitude",
			[]string{"Water or slush, 30 %, a general figure", "Added: revision 4 is longer"},
			"To clear 50 ft, 350 m of it on the ground",
		},
		{
			skyhawk(),
			Own{},
			Takeoff,
			func(f *Field, _ *End) { f.ElevationFt, f.Wind = new(1500.0), &Wind{Deg: 80, Kt: 8} },
			"Handbook, flaps up, short field: 1,043 kg",
			[]string{"Altitude", "Temperature, 20 °C", "Headwind 8 kt, not counted: no figure for it"},
			"To clear 50 ft, 310 m of it on the ground",
		},
		{
			trainer(),
			Own{TakeoffM: 480},
			Takeoff, func(f *Field, _ *End) { f.Kg, f.State = 700, Wet }, "Your figure, at 757 kg",
			[]string{"Temperature, 20 °C", "Wet: no figure for a takeoff, not counted"},
			"To clear 50 ft",
		},
		{
			Aircraft{},
			Own{LandingM: 480},
			Landing, state(Wet), "Your figure",
			[]string{"Temperature, 20 °C", "Wet"},
			"From 50 ft",
		},
		{
			dieselStar(),
			Own{},
			Landing,
			func(f *Field, e *End) { f.State, e.Surface, e.UpPercent = WetSnow, Gravel, new(-0.6) },
			"Handbook, flaps LDG: 1,000 kg, 20 °C, 0 ft pressure altitude",
			[]string{
				"Grass", "Slope 0.6 % down", "Wet snow, 50 %, a general figure",
				"Added: a reading of the chart may be off",
			},
			"From 50 ft, 490 m of it on the ground",
		},
		{
			dieselStar(),
			Own{},
			Takeoff,
			func(f *Field, e *End) { f.State, e.UpPercent = DrySnow, new(-0.6) },
			"Handbook, flaps T/O: 1,000 kg, 20 °C, 0 ft pressure altitude",
			[]string{"Dry snow, 25 %, a general figure"},
			"To clear 50 ft, 320 m of it on the ground",
		},
	} {
		at := field(tc.op, strip("08")...)
		tc.change(at, &at.Ends[0])

		steps := For(tc.a, tc.own).Sums(at).Ends[0].Steps

		got := make([]string, 0, len(steps))
		for _, s := range steps {
			got = append(got, s.Text)
		}

		advised := "Advised, 1.33 times that"
		if tc.op == Landing {
			advised = "Advised, 1.43 times that"
		}

		if want := append(
			append([]string{tc.first}, tc.want...),
			tc.last,
			advised,
		); !slices.Equal(
			got,
			want,
		) {
			t.Errorf("%q, not %q", got, want)
		}
	}
}

// What is said of a runway, and what it counts as.
func TestAbout(t *testing.T) {
	t.Parallel()

	sums := func(s Surface, state State, up *float64) *EndSums {
		e := strip("08")[0]
		e.Surface, e.UpPercent = s, up
		at := field(Landing, e)
		at.State = state

		return &For(dieselStar(), Own{}).Sums(at).Ends[0]
	}

	paved, grass := sums(Asphalt, Dry, new(0.0)).NeedM, sums(Grass, Dry, new(0.0)).NeedM
	if paved >= grass {
		t.Fatalf("%d m paved, %d on grass", paved, grass)
	}

	for _, tc := range []struct {
		surface Surface
		state   State
		up      *float64
		about   string
		need    int
	}{
		{Asphalt, Dry, new(0.0), "asphalt, level", paved},
		{Concrete, Dry, new(0.14), "concrete, level", paved},
		{Paved, Dry, nil, "paved, slope not known", paved},
		{Grass, Dry, new(0.3), "grass, 0.3 % up", grass},
		{Gravel, Dry, new(0.0), "gravel, as grass, level", grass},
		{Earth, Dry, new(0.0), "earth, as grass, level", grass},
		{Sand, Dry, new(0.0), "sand, as grass, level", grass},
		{Unknown, Dry, new(0.0), "surface not known, as grass, level", grass},
		{"moss", Dry, new(0.0), "surface not known, as grass, level", grass},
		{Asphalt, Wet, new(0.0), "asphalt, wet, level", 760},
		{Asphalt, Water, new(0.0), "asphalt, water or slush, level", 860},
		{Asphalt, WetSnow, new(0.0), "asphalt, wet snow, level", 990},
		{Asphalt, DrySnow, new(0.0), "asphalt, dry snow, level", 830},
		{Asphalt, Dry, new(-3.0), "asphalt, 3.0 % down", 760},
		{Asphalt, Dry, new(4.2), "asphalt, 4.2 % up", paved},
		{Asphalt, Dry, new(math.NaN()), "asphalt, slope not known", paved},
	} {
		got := sums(tc.surface, tc.state, tc.up)
		if got.About != tc.about || got.NeedM != tc.need || got.Surface != tc.surface {
			t.Errorf(
				"%q %q: %q, %d m, not %q, %d",
				tc.surface,
				tc.state,
				got.About,
				got.NeedM,
				tc.about,
				tc.need,
			)
		}

		// Its parts, by which the EFB app tells an unknown slope apart.
		parts := got.Ground + ", " + got.Slope
		if got.Slope == "" {
			parts = got.Ground + ", slope not known"
		}

		if parts != tc.about {
			t.Errorf("%q and %q, not of %q", got.Ground, got.Slope, tc.about)
		}
	}
}

// Whose the figures are, and where from.
func TestSources(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		a          Aircraft
		own        Own
		op         Op
		by, source string
	}{
		{
			Aircraft{Type: "DA40", MaxKg: 1200, FuelKgPerL: 0.72},
			Own{},
			Takeoff,
			"By the DA40-180's handbook, revision 10",
			"DA 40 AFM 6.01.01-E, 2023, revision 10; 13 % more, as revision 4 is longer by that",
		},
		{
			dieselStar(),
			Own{},
			Landing, "By the DA40 D's handbook, revision 5",
			"DA 40 D Flughandbuch 6.01.05, 2008, revision 5; 1 % more, for what a reading of its chart may be off",
		},
		{
			Aircraft{Type: "DA40", MaxKg: 1310, FuelKgPerL: 0.8},
			Own{},
			Landing,
			"By an unchecked copy of the DA40 NG's handbook, revision 3",
			"DA 40 NG AFM 6.01.15-E, revision 3; copied by others, not yet checked against the handbook",
		},
		{
			Aircraft{Type: "C182", Name: "T182T", MaxKg: 1406, FuelKgPerL: 0.72},
			Own{},
			Landing,
			"By an unchecked copy of the Cessna T182T's handbook",
			"T182T POH; copied by others, not yet checked against the handbook",
		},
		{
			skyhawk(),
			Own{},
			Landing,
			"By an unchecked copy of the two figures of the Cessna 172N's handbook and general rules",
			"Basic figures; copied by others, not yet checked against the handbook",
		},
		{
			dieselStar(),
			Own{TakeoffM: 700},
			Takeoff, "By your own figures and general rules", "Your own figures",
		},
		{dieselStar(), Own{TakeoffM: 700}, Landing, "By the DA40 D's handbook, revision 5", ""},
		{trainer(), Own{}, Landing, "", ""},
	} {
		got := For(tc.a, tc.own).Sums(field(tc.op, strip("08")...))
		if got.By != tc.by || tc.source != "" && got.Source != tc.source {
			t.Errorf(
				"%s %s: %q and %q, not %q and %q",
				tc.a.Type,
				tc.op,
				got.By,
				got.Source,
				tc.by,
				tc.source,
			)
		}
	}
}

// An own figure takes the place of the handbook's for its operation, the
// other stays: it needs more as the general rules have it, and gets nothing
// off for a headwind, or for less mass.
func TestOwn(t *testing.T) {
	t.Parallel()

	f := For(dieselStar(), Own{TakeoffM: 700})
	asked := field(Takeoff, strip("08")...)
	asked.Kg, asked.TempC, asked.Wind = 900, new(15.0), &Wind{Deg: 80, Kt: 20}

	if got := f.Sums(asked).Ends[0]; got.NeedM != 700 || got.RollM != 0 {
		t.Errorf("own takeoff %d m, %d on the ground", got.NeedM, got.RollM)
	}

	// 1.1 for the first 1000 ft, 1 % for each degree above 13.02 °C, 20 % for
	// grass: 700 * 1.1 * 1.0198 * 1.2 = 942.3.
	asked.ElevationFt, asked.QNH, asked.Ends[0].Surface = new(1000.0), new(1013.25), Grass
	if got := f.Sums(asked).Ends[0]; got.NeedM != 950 {
		t.Errorf("own takeoff %d m at 1000 ft on grass", got.NeedM)
	}

	// Nothing off below sea level.
	asked.ElevationFt, asked.Ends[0].Surface, asked.TempC = new(-1000.0), Asphalt, new(16.0)
	if got := f.Sums(asked).Ends[0]; got.NeedM != 710 {
		t.Errorf("own takeoff %d m below sea level", got.NeedM)
	}

	asked = field(Landing, strip("08")...)
	if a, b := f.Sums(
		asked,
	), For(
		dieselStar(),
		Own{},
	).Sums(asked); lines(t, a) != lines(t, b) ||
		a.By != b.By {
		t.Errorf("the handbook's landing: %s, not %s", lines(t, a), lines(t, b))
	}

	// One that can't be a distance isn't taken.
	for _, m := range []int{-500, 1, 49, 5001} {
		if got := For(dieselStar(), Own{TakeoffM: m}); got.Known().Own != (Own{}) ||
			got.Sums(field(Takeoff, strip("08")...)).By != "By the DA40 D's handbook, revision 5" {
			t.Errorf("own %d m: %+v", m, got.Known())
		}
	}
}

func TestKnown(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		a    Aircraft
		own  Own
		want Known
	}{
		{dieselStar(), Own{LandingM: 800}, Known{
			By: "By the DA40 D's handbook, revision 5", MaxKg: 1150,
			Book: Own{TakeoffM: 650, LandingM: 750}, Own: Own{LandingM: 800},
		}},
		{skyhawk(), Own{}, Known{
			By:    "By an unchecked copy of the two figures of the Cessna 172N's handbook and general rules",
			MaxKg: 1043, Book: Own{TakeoffM: 440, LandingM: 390},
		}},
		// Its landing is up to 1338 kg only.
		{Aircraft{Type: "C182", Name: "182T", MaxKg: 1406, FuelKgPerL: 0.72}, Own{}, Known{
			By: "By the Cessna 182T's handbook, revision 3", MaxKg: 1406, Book: Own{TakeoffM: 470},
		}},
		{trainer(), Own{}, Known{MaxKg: 757}},
		{Aircraft{MaxKg: math.NaN()}, Own{}, Known{}},
	} {
		if got := For(tc.a, tc.own).Known(); got != tc.want {
			t.Errorf("%+v: %+v, not %+v", tc.a, got, tc.want)
		}
	}
}

func TestValid(t *testing.T) {
	t.Parallel()

	for own, want := range map[Own]bool{
		{}: true, {TakeoffM: 50}: true, {LandingM: 5000}: true, {TakeoffM: 49}: false,
		{LandingM: 5001}: false, {TakeoffM: -100, LandingM: 500}: false,
	} {
		if own.Valid() != want {
			t.Errorf("%+v: %v", own, !want)
		}
	}

	of := OwnOf{Name: "DA40", Registration: "D-EXXX"}
	if !of.Is("DA40", "d-exxx") || of.Is("DA40", "D-EXXA") || of.Is("DA40 D", "D-EXXX") ||
		(OwnOf{}).Is("", "") {
		t.Error("whose an own figure is")
	}

	if !Takeoff.Valid() || Op("").Valid() || !DrySnow.Valid() || State("").Valid() {
		t.Error("an operation or a state")
	}
}

// Random conditions: the lines add up to what is needed, up to 10 m, which
// never is less than they come to, and worse conditions never need less, nor
// a cooler day more.
func TestNeverShort(t *testing.T) {
	t.Parallel()

	r := rand.New(rand.NewPCG(1, 2)) //nolint:gosec // the same cases each time

	craft := []Aircraft{
		dieselStar(), skyhawk(),
		{Type: "DA40", MaxKg: 1200, FuelKgPerL: 0.72},
		{Type: "DA40", MaxKg: 1310, FuelKgPerL: 0.8},
		{Type: "DV20", MaxKg: 730, FuelKgPerL: 0.72},
		{Type: "BE36", Name: "A36TC", MaxKg: 1656, FuelKgPerL: 0.72},
		{Type: "C182", Name: "182T", MaxKg: 1406, FuelKgPerL: 0.72},
		{Type: "C182", Name: "T182T", MaxKg: 1406, FuelKgPerL: 0.72},
	}
	figured := 0

	for range 20_000 {
		a := craft[r.IntN(len(craft))]
		f := For(a, Own{})
		asked := field([]Op{Takeoff, Landing}[r.IntN(2)], strip("08")...)
		asked.Kg = a.MaxKg * (0.8 + 0.2*r.Float64())
		asked.ElevationFt, asked.TempC = new(6000*r.Float64()), new(-10+45*r.Float64())
		asked.Wind = &Wind{Deg: r.IntN(360), Kt: r.IntN(15)}
		asked.State = []State{Dry, Wet, Water, WetSnow, DrySnow}[r.IntN(5)]
		asked.Ends[0].Surface = []Surface{Asphalt, Grass}[r.IntN(2)]
		asked.Ends[0].UpPercent = new(-3.5 + 7*r.Float64())

		checkCool(t, f, asked)

		got := f.Sums(asked).Ends[0]
		if got.Verdict == None {
			continue
		}

		figured++

		sum, last := 0, len(got.Steps)-2
		for _, s := range got.Steps[:last] {
			sum += s.M
		}

		if up := got.NeedM - sum; !got.Steps[0].Total || got.Steps[last].M != got.NeedM ||
			got.Steps[last+1].M != got.AdvisedM || up < 0 || up > tenM ||
			got.RollM <= 0 || got.RollM >= got.NeedM {
			t.Fatalf("%s %+v: %+v", a.Type, asked, got)
		}

		worse := *asked
		worse.Ends = slices.Clone(asked.Ends)

		switch r.IntN(5) {
		case 0:
			worse.ElevationFt = new(*asked.ElevationFt + 300)
		case 1:
			worse.TempC = new(*asked.TempC + 4)
		case 2:
			if a.Type != "BE36" {
				worse.Kg = min(asked.Kg+20, a.MaxKg)
			}
		case 3:
			against := 0.3
			if asked.Op == Landing {
				against = -against
			}

			worse.Ends[0].UpPercent = new(*asked.Ends[0].UpPercent + against)
		default:
			worse.Wind = &Wind{Deg: asked.Wind.Deg, Kt: asked.Wind.Kt}
			if got.HeadKt != nil && *got.HeadKt > 0 {
				worse.Wind.Kt = max(asked.Wind.Kt-3, 0)
			}
		}

		// More of it from behind, or a higher and hotter day, may be beyond the
		// table.
		if w := f.Sums(&worse).Ends[0]; w.Verdict != None && w.NeedM < got.NeedM {
			t.Fatalf("%s %+v: %d m, but %d of %+v", a.Type, asked, got.NeedM, w.NeedM, worse)
		}
	}

	if figured < 5000 {
		t.Errorf("%d cases with a figure", figured)
	}
}

// An answer has no null in it for a list, whatever is asked.
func TestNoNullLists(t *testing.T) {
	t.Parallel()

	for _, a := range []Aircraft{{}, dieselStar(), trainer()} {
		for _, ends := range [][]End{nil, strip("08"), strip("08", "26")} {
			for _, asked := range []*Field{field(Takeoff, ends...), {Ends: ends}} {
				b, err := json.Marshal(For(a, Own{}).Sums(asked))
				if err != nil {
					t.Fatal(err)
				}

				for _, list := range []string{"ends", "assumed", "steps"} {
					if strings.Contains(string(b), `"`+list+`":null`) {
						t.Errorf("%+v: %s", a, b)
					}
				}
			}
		}
	}
}

// The runway the wind favours is the one the EFB app names below the METAR,
// by the cases it is tested with too: of two that are alike one of them.
func TestFavoured(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("testdata/favoured.json")
	if err != nil {
		t.Fatal(err)
	}

	var all []struct {
		What    string `json:"what"`
		Wind    Wind   `json:"wind"`
		Ends    []End  `json:"ends"`
		Favours string `json:"favours"`
		HeadKt  int    `json:"headKt"`
		CrossKt int    `json:"crossKt"`
	}

	err = json.Unmarshal(b, &all)
	if err != nil || len(all) < 20 {
		t.Fatal(len(all), err)
	}

	for _, tc := range all {
		there := field(Landing, tc.Ends...)
		there.Wind = &tc.Wind
		got := For(dieselStar(), Own{}).Sums(there)

		if tc.Favours == "" {
			if got.Why == ByWind || Favoured(there) != "" {
				t.Errorf("%s: %s", tc.What, got.Ends[0].Name)
			}

			continue
		}

		first := &got.Ends[0]
		if Favoured(there) != first.Name || *first.Across(there.Wind) != *first.CrossKt {
			t.Errorf("%s: %s, %d across", tc.What, Favoured(there), *first.Across(there.Wind))
		}

		if got.Why != ByWind || !slices.Contains(strings.Split(tc.Favours, "/"), first.Name) ||
			*first.HeadKt != tc.HeadKt || *first.CrossKt != tc.CrossKt {
			t.Errorf("%s: %s of %q, %d kt ahead, %d across", tc.What, first.Name, got.Why,
				*first.HeadKt, *first.CrossKt)
		}
	}
}

// Which runway is the first of the answer, and why, in the order these
// count; the others stay as they were given.
func TestTaken(t *testing.T) {
	t.Parallel()

	rising := func(ends []End, percent float64) []End {
		ends[0].UpPercent, ends[1].UpPercent = new(percent), new(-percent)

		return ends
	}
	long := func(ends []End, m float64) []End {
		for i := range ends {
			ends[i].LengthM = m
		}

		return ends
	}
	own := func(ends []End) []End {
		for i := range ends {
			ends[i].Own = true
		}

		return ends
	}
	large := func() []End {
		return slices.Concat(
			strip("07C", "07R", "18"),
			long(strip("07L", "25R"), 900),
			strip("25L", "25C"),
		)
	}
	four := func() []End { return slices.Concat(strip("08", "26"), long(strip("17", "35"), 1400)) }

	for _, tc := range []struct {
		what          string
		ends          []End
		wind          *Wind
		pick, planned string
		want          string
		why           Why
	}{
		{"picked", four(), &Wind{Deg: 80, Kt: 10}, "26", "17", "26 08 17 35", Picked},
		{
			"picked over an own", slices.Concat(four(), own(strip("yours"))), nil,
			"26", "", "26 08 17 35 yours", Picked,
		},
		{"no such pick", four(), nil, "09", "26", "26 08 17 35", Planned},
		{
			"own", slices.Concat(four(), own(strip("12", "30"))), &Wind{Deg: 80, Kt: 10},
			"", "26", "12 08 26 17 35 30", Typed,
		},
		{"own, by the wind", own(strip("12", "30")), &Wind{Deg: 300, Kt: 2}, "", "", "30 12", Typed},
		{"own, uphill", own(rising(strip("12", "30"), -1)), nil, "", "", "30 12", Typed},
		{
			"own, short", slices.Concat(four(), own(long(strip("yours"), 100))), nil,
			"", "", "yours 08 26 17 35", Typed,
		},
		{"planned", four(), &Wind{Deg: 80, Kt: 10}, "", "26", "26 08 17 35", Planned},
		{"wind", four(), &Wind{Deg: 80, Kt: 10}, "", "", "08 26 17 35", ByWind},
		{"no such plan", four(), &Wind{Deg: 80, Kt: 10}, "", "09", "08 26 17 35", ByWind},
		{"longest, little wind", four(), &Wind{Deg: 350, Kt: 4}, "", "", "35 08 26 17", Longest},
		{
			"longest, uphill", slices.Concat(strip("08", "26"), rising(long(strip("17", "35"), 1400), -1)), nil,
			"", "", "35 08 26 17", Longest,
		},
		{"longest, alike", four(), nil, "", "", "17 08 26 35", Longest},
		{"longest, straight across", strip("08", "26"), &Wind{Deg: 170, Kt: 20}, "", "", "08 26", NoneOfThem},
		{
			"of parallel ones its own other end", rising(strip("08L", "08R", "26L", "26R"), 0), &Wind{Deg: 260, Kt: 3},
			"", "", "26R 08L 08R 26L", FromAhead,
		},
		{
			"helipads left out", slices.Concat(long(strip("01", "19"), 149), strip("26")), nil,
			"01", "", "26", NoneOfThem,
		},
		// The only runway is no longest one: the wind has it, or nothing.
		{"the only one, little wind", strip("08", "26"), &Wind{Deg: 280, Kt: 3}, "", "", "26 08", FromAhead},
		{"the only one, hardly any wind", strip("08", "26"), &Wind{Deg: 345, Kt: 2}, "", "", "26 08", NoneOfThem},
		{"the only one, no wind", strip("08", "26"), nil, "", "", "08 26", NoneOfThem},
		{"the only one, uphill", rising(strip("08", "26"), -1), nil, "", "", "26 08", NoneOfThem},
		{"without a number", strip(""), nil, "", "", "", NoneOfThem},
		{"two as long", strip("08", "26", "17", "35"), nil, "", "", "08 26 17 35", NoneOfThem},
		{"two as long, and a shorter one", large(), nil, "", "", "07C 07R 18 07L 25R 25L 25C", NoneOfThem},
		{"the same, little wind", large(), &Wind{Deg: 250, Kt: 3}, "", "", "25C 07C 07R 18 07L 25R 25L", FromAhead},
		{
			"the same, more of it on another one", large(), &Wind{Deg: 180, Kt: 3},
			"", "", "25C 07C 07R 18 07L 25R 25L", NoneOfThem,
		},
	} {
		at := field(Takeoff, tc.ends...)
		at.Wind, at.Pick, at.Planned = tc.wind, tc.pick, tc.planned

		got := For(dieselStar(), Own{}).Sums(at)

		names := make([]string, 0, len(got.Ends))
		for i, e := range got.Ends {
			names = append(names, e.Name)

			if i > 0 && len(e.Steps) > 0 {
				t.Errorf("%s: %s has %d steps", tc.what, e.Name, len(e.Steps))
			}
		}

		if all := strings.Join(names, " "); all != tc.want || got.Why != tc.why {
			t.Errorf("%s: %s of %q, not %s of %q", tc.what, all, got.Why, tc.want, tc.why)
		}
	}
}

// A landing may take a runway from the side that has less of it.
func TestTakenDisplaced(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		otherM float64
		want   Why
	}{{900, FromAhead}, {600, Longest}} {
		ends := strip("08", "26", "17", "35")
		ends[1].ThresholdM = 300
		ends[2].LengthM, ends[3].LengthM = tc.otherM, tc.otherM

		landing := field(Landing, ends...)
		landing.Wind = &Wind{Deg: 260, Kt: 3}

		if got := For(
			dieselStar(),
			Own{},
		).Sums(landing); got.Ends[0].Name != "26" ||
			got.Why != tc.want {
			t.Errorf(
				"beside %v m: %s of %q, not 26 of %q",
				tc.otherM,
				got.Ends[0].Name,
				got.Why,
				tc.want,
			)
		}
	}
}
