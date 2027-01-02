package distances

import (
	"os"
	"reflect"
	"slices"
	"testing"
)

// The speeds to rotate at are the handbooks', as they were compared with them,
// by mass, those between linear, and none above the last.
func TestRotates(t *testing.T) {
	t.Parallel()

	a36tc := Aircraft{Type: "BE36", Name: "A36TC", MaxKg: 1656, FuelKgPerL: 0.72}
	da40d := Aircraft{Type: "DA40", Name: "DA40 D", MaxKg: 1150, FuelKgPerL: 0.84}
	c182t := Aircraft{Type: "C182", Name: "Cessna 182T", MaxKg: 1406, FuelKgPerL: 0.72}
	c172s := Aircraft{Type: "C172", Name: "Cessna 172S", MaxKg: 1157, FuelKgPerL: 0.72}

	for _, test := range []struct {
		name  string
		plane Aircraft
		kg    float64
		want  []Rotate
	}{
		{"at the last mass", a36tc, 1656, []Rotate{{"flaps up", false, 74, 74}, {"", true, 68, 68}}},
		{
			"rounded above it", a36tc, 1656.4,
			[]Rotate{{"flaps up", false, 74, 74}, {"", true, 68, 68}},
		},
		{"above it", a36tc, 1700, []Rotate{}},
		{"between two", a36tc, 1406, []Rotate{{"flaps up", false, 70, 70}, {"", true, 63, 63}}},
		{"below the first", a36tc, 1100, []Rotate{{"flaps up", false, 67, 67}, {"", true, 57, 57}}},
		{"the maximum mass for none", da40d, 0, []Rotate{{"flaps T/O", true, 59, 59}}},
		{
			"in pounds", c182t, 2700 * kgPerLb,
			[]Rotate{{"", false, 50, 60}, {"flaps 20", true, 45, 60}},
		},
		{
			"at its rounded last mass", c172s, 1157,
			[]Rotate{{"", false, 55, 55}, {"flaps 10", true, 51, 55}},
		},
		{"no handbook", Aircraft{Type: "C152", MaxKg: 757, FuelKgPerL: 0.72}, 700, []Rotate{}},
		{
			"none looked up",
			Aircraft{Type: "DA40", Name: "DA40 NG", MaxKg: 1310, FuelKgPerL: 0.8},
			1200,
			[]Rotate{},
		},
	} {
		f := For(test.plane, Own{TakeoffM: 500})
		if got := f.Rotates(test.kg); got == nil || !slices.Equal(got, test.want) {
			t.Errorf("%s: %v, not %v", test.name, got, test.want)
		}
	}
}

// The speeds on final are the handbooks' too, as Rotates has those at takeoff,
// with the flaps of the landing distance, whose speeds they are.
func TestFinal(t *testing.T) {
	t.Parallel()

	a36tc := Aircraft{Type: "BE36", Name: "A36TC", MaxKg: 1656, FuelKgPerL: 0.72}
	da40d := Aircraft{Type: "DA40", Name: "DA40 D", MaxKg: 1150, FuelKgPerL: 0.84}
	da40180 := Aircraft{Type: "DA40", Name: "DA40-180", MaxKg: 1200, FuelKgPerL: 0.72}
	c182t := Aircraft{Type: "C182", Name: "Cessna 182T", MaxKg: 1406, FuelKgPerL: 0.72}
	da20 := Aircraft{Type: "DV20", Name: "DA20", MaxKg: 730, FuelKgPerL: 0.72}
	c172s := Aircraft{Type: "C172", Name: "Cessna 172S", MaxKg: 1157, FuelKgPerL: 0.72}

	for _, test := range []struct {
		name  string
		plane Aircraft
		kg    float64
		want  *Final
	}{
		{"at the last mass", a36tc, 1656, &Final{"flaps 30", 76, 76}},
		{"above it", a36tc, 1700, nil},
		{"faster below it, as it is printed", a36tc, 1451, &Final{"flaps 30", 78, 78}},
		{"below the first", a36tc, 1200, &Final{"flaps 30", 74, 74}},
		{"between two", da40d, 1046, &Final{"flaps LDG", 65, 65}},
		{"the maximum mass for none", da40180, 0, &Final{"flaps LDG", 73, 73}},
		{"a range", c182t, 1200, &Final{"full flaps", 60, 70}},
		{"at its rounded last mass", c172s, 1157, &Final{"full flaps", 60, 70}},
		{"the same for all", da20, 650, &Final{"flaps LDG", 57, 57}},
		{"no handbook", Aircraft{Type: "C152", MaxKg: 757, FuelKgPerL: 0.72}, 700, nil},
		{
			"none looked up",
			Aircraft{Type: "DA40", Name: "DA40 NG", MaxKg: 1310, FuelKgPerL: 0.8},
			1200, nil,
		},
	} {
		got := For(test.plane, Own{LandingM: 500}).Final(test.kg)
		if !reflect.DeepEqual(got, test.want) {
			t.Errorf("%s: %+v, not %+v", test.name, got, test.want)
		}
	}
}

// Each table's speeds rise with the mass, and the flaps are set or up once.
func TestRotatesShape(t *testing.T) {
	t.Parallel()

	names, err := os.ReadDir("tables")
	if err != nil {
		t.Fatal(err)
	}

	for _, name := range names {
		b, err := read(name.Name())
		if err != nil {
			t.Fatal(err)
		}

		if len(b.Rotates) == 2 && b.Rotates[0].Flaps == b.Rotates[1].Flaps || len(b.Rotates) > 2 {
			t.Errorf("%s: %+v", name.Name(), b.Rotates)
		}

		for _, r := range b.Rotates {
			if len(r.Rows) == 0 {
				t.Errorf("%s: no speeds", name.Name())
			}

			for i, row := range r.Rows {
				if row.Mass <= 0 || row.Kt[0] < 40 || row.Kt[1] > 80 || row.Kt[0] > row.Kt[1] ||
					i > 0 && (row.Mass <= r.Rows[i-1].Mass || row.Kt[0] < r.Rows[i-1].Kt[0]) {
					t.Errorf("%s: %+v", name.Name(), row)
				}
			}
		}
	}
}

// Those on final may fall with the mass, as the A36TC's are printed, and come
// with those at takeoff.
func TestFinalShape(t *testing.T) {
	t.Parallel()

	names, err := os.ReadDir("tables")
	if err != nil {
		t.Fatal(err)
	}

	for _, name := range names {
		b, err := read(name.Name())
		if err != nil {
			t.Fatal(err)
		}

		if len(b.Rotates) > 0 != (len(b.Finals) > 0) {
			t.Errorf("%s: speeds for the takeoff or the landing alone", name.Name())
		}

		for i, row := range b.Finals {
			if row.Kt[0] < 50 || row.Kt[1] > 80 || row.Kt[0] > row.Kt[1] ||
				i > 0 && row.Mass <= b.Finals[i-1].Mass {
				t.Errorf("%s: on final %+v", name.Name(), row)
			}
		}
	}
}
