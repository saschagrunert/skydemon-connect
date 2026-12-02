package pln

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

// User waypoints are numbered as the G1000 plugin numbers them: 01 to 99,
// then 0A to 9Z and A0 to ZZ, none after.
func TestUserNumber(t *testing.T) {
	t.Parallel()

	for n, want := range map[int]string{
		1: "01", 9: "09", 99: "99", 100: "0A", 125: "0Z", 126: "1A", 359: "9Z", 360: "A0",
		395: "AZ", 396: "B0", maxUser: "ZZ", maxUser + 1: "",
	} {
		if got := userNumber(n); got != want {
			t.Errorf("%d: %q, want %q", n, got, want)
		}
	}

	seen := map[string]bool{}

	for n := 1; n <= maxUser; n++ {
		id := userNumber(n)
		if len(id) != 2 || seen[id] {
			t.Fatalf("%d: %q", n, id)
		}

		seen[id] = true
	}
}

// A name's ident goes first, with a digit where it is taken, also by an
// airport of the plan; the others are numbered by kind past the idents
// taken, as the G1000 plugin's.
func TestUserIdents(t *testing.T) {
	t.Parallel()

	got, err := userIdents(
		[]string{"VRP", "", "VRP", "VRP", "TWN", "VRP", "WPT", "VRP", "AD"},
		[]string{"VRP01", "EDKB", "E", "E", "ABCDE", "ABCDE", "", "bad", "EDKB"},
		[]string{"EDKB"},
	)

	want := []string{"VRP01", "", "E", "E2", "ABCDE", "ABCD2", "WPT01", "VRP02", "EDKB2"}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("%q, %v, want %q", got, err, want)
	}

	many := make([]string, maxUser+1)
	for i := range many {
		many[i] = "WPT"
	}

	_, err = userIdents(many, make([]string, len(many)), nil)
	if err == nil {
		t.Error("too many: no error")
	}

	got, err = userIdents(many[1:], make([]string, maxUser), nil)
	if err != nil || got[maxUser-1] != "WPTZZ" {
		t.Errorf("as many as can be: %v", err)
	}
}

// userIdentsTable is the table of idents that the G1000 plugin's
// userIdents is checked against too, by openaip-names.test.js.
const userIdentsTable = "../plugin/jstest/testdata/user-idents.json"

// The idents are the G1000 plugin's, of the cases of userIdentsTable: an
// airport of the plan, the plan's only, takes its code where wantPln
// says.
func TestUserIdentsAsPlugin(t *testing.T) {
	t.Parallel()

	raw, err := os.ReadFile(userIdentsTable)
	if err != nil {
		t.Fatal(err)
	}

	var cases []struct {
		Name     string   `json:"name"`
		Prefixes []string `json:"prefixes"`
		Names    []string `json:"names"`
		Airports []string `json:"airports"`
		Want     []string `json:"want"`
		WantPln  []string `json:"wantPln"`
	}

	err = json.Unmarshal(raw, &cases)
	if err != nil || len(cases) == 0 {
		t.Fatalf("%s: %d cases, %v", userIdentsTable, len(cases), err)
	}

	for _, tc := range cases {
		want := tc.Want
		if tc.WantPln != nil {
			want = tc.WantPln
		}

		got, err := userIdents(tc.Prefixes, tc.Names, tc.Airports)
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("%s: %q, %v, want %q", tc.Name, got, err, want)
		}
	}
}

// Names are on one line, a tab a space, their &, < and > escaped, an
// attribute's quotes too.
func TestEscape(t *testing.T) {
	t.Parallel()

	if got := escapeText("A & B\t<C>  \"D\"\x00"); got != `A &amp; B &lt;C&gt; "D"` {
		t.Errorf("text %q", got)
	}

	if got := escapeAttr(`"A" & <B>`); got != `&quot;A&quot; &amp; &lt;B&gt;` {
		t.Errorf("attribute %q", got)
	}
}

// A plan that another save wrote in the moment before this one's is the
// file, rather than a copy of it under the next name.
func TestSaveMeanwhile(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	meanwhile := func(path string) {
		if filepath.Base(path) == "Route.pln" {
			err := os.WriteFile(path, []byte("plan"), 0o600)
			if err != nil {
				t.Error(err)
			}
		}
	}

	got, err := save(dir, "Route", []byte("plan"), meanwhile)
	if err != nil || got != "Route.pln" {
		t.Errorf("%q, %v", got, err)
	}

	files, err := os.ReadDir(dir)
	if err != nil || len(files) != 1 {
		t.Errorf("files %v, %v", files, err)
	}
}
