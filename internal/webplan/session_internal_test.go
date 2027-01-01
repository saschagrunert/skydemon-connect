package webplan

import (
	"encoding/json"
	"os"
	"testing"
)

// Two versions of an aircraft are one by their name and registration, but
// two that have neither are only where they don't differ.
func TestSame(t *testing.T) {
	t.Parallel()

	made := func(id, name, registration string) *craft {
		return &craft{Head: Aircraft{ID: id, Name: name, Registration: registration}}
	}

	for _, tc := range []struct {
		name string
		a, b *craft
		want bool
	}{
		{"none", nil, nil, true},
		{"one", made("a1", "DA40D", "D-EXXX"), nil, false},
		{"versions", made("a1", "DA40D", "D-EXXX"), made("a2", "DA40D", "d-exxx"), true},
		{"names", made("a1", "DA40D", "D-EXXX"), made("a2", "DA40D IFR", "D-EXXX"), false},
		{"registrations", made("a1", "DA40D", "D-EXXX"), made("a2", "DA40D", "D-EYYY"), false},
		{"no registration", made("a1", "DA40D", ""), made("a2", "DA40D", ""), true},
		{"neither", made("a1", "", ""), made("a2", "", ""), false},
		{"neither, the same", made("a1", "", ""), made("a1", "", ""), true},
	} {
		if same(tc.a, tc.b) != tc.want || same(tc.b, tc.a) != tc.want {
			t.Errorf("%s: %t, want %t", tc.name, !tc.want, tc.want)
		}
	}
}

// The page tells two aircraft apart as the Go part does, see isSameCraft of
// carry.js, which its own test holds to the same file: else it kept one in the
// place of another without a word.
func TestSameAsThePage(t *testing.T) {
	t.Parallel()

	data, err := os.ReadFile("testdata/registrations.json")
	if err != nil {
		t.Fatal(err)
	}

	var all [][3]any

	err = json.Unmarshal(data, &all)
	if err != nil {
		t.Fatal(err)
	}

	made := func(id string, registration any) *craft {
		text, _ := registration.(string)

		return &craft{Head: Aircraft{ID: id, Name: "DA40D", Registration: text}}
	}

	for _, one := range all {
		a, b := made("a1", one[0]), made("a2", one[1])
		if got := same(a, b); got != one[2] || same(b, a) != got {
			t.Errorf("%q and %q: %t", one[0], one[1], got)
		}
	}
}
