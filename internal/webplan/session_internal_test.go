package webplan

import "testing"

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
