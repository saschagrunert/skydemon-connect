package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// testAid is one of openAIP's radio aids.
func testAid(code, position string, typ int) string {
	return fmt.Sprintf(`{"_id":"%s","name":"New\t%s","identifier":"%s","type":%d,`+
		`"geometry":{"type":"Point","coordinates":[%s]}}`, code, code, code, typ, position)
}

// putAids puts openAIP's radio aids into folder, as fetchopenaip does.
func putAids(t *testing.T, folder string, items ...string) string {
	t.Helper()

	err := os.WriteFile(filepath.Join(folder, "navaids.json"),
		[]byte(`{"items":[`+strings.Join(items, ",")+`]}`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return folder
}

// openAIP's VORs are in service, whether OurAirports has them or not, and one of
// its old ones goes where there is another now. Other radio aids stay as they
// are, and openAIP's NDBs that OurAirports doesn't have come with them.
func TestWithAids(t *testing.T) {
	t.Parallel()

	const tacan, dvorDME = 1, 7

	more, err := aidsOf(putAids(
		t,
		t.TempDir(),
		testAid("BTH", "7.01,50", firstVOR),
		testAid("NEW", "7.001,51", dvorDME),
		testAid("NDB", "7.01,52", typeNDB),
		testAid("NDB", "7,55", typeNDB),
		testAid("TAC", "7,54", tacan),
		testAid("FAR", "7,53.1", lastVOR),
		testAid("", "7,54", firstVOR),
		testAid("BAD", "7", firstVOR),
		testAid("ILS", "7,54", lastVOR+1),
	))
	if err != nil {
		t.Fatal(err)
	}

	aid := func(code string, lat float64, isVOR bool) place {
		return place{kind: kindAid, code: code, name: "Old " + code, lat: lat, lon: 7, isVOR: isVOR}
	}
	old := []place{
		aid("BTH", 50, true), aid("OLD", 51, true), aid("LOC", 51, false), aid("NDB", 52, false),
		aid("FAR", 53, true),
	}

	got := make([]string, 0, len(old))
	for _, one := range withAids(old, more) {
		got = append(got, fmt.Sprintf("%s %s %s %v", one.kind, one.code, one.name, one.lat))
	}

	want := []string{
		"N BTH Old BTH 50", "V LOC Old LOC 51", "V NDB Old NDB 52", "V FAR Old FAR 53",
		"N NEW New NEW 51", "N FAR New FAR 53.1", "V NDB New NDB 55",
	}
	if !slices.Equal(got, want) {
		t.Errorf("%q, want %q", got, want)
	}

	if !slices.ContainsFunc(
		old,
		func(p place) bool { return p.code == "BTH" && p.kind == kindAid },
	) {
		t.Error("the list given was changed")
	}
}

// Without the list there are no VORs, but one without any is an error.
func TestAidsOfErrors(t *testing.T) {
	t.Parallel()

	got, err := aidsOf(t.TempDir())
	if len(got.VORs)+len(got.NDBs) != 0 || err != nil {
		t.Errorf("without a list: %v, %v", got, err)
	}

	_, err = aidsOf(putAids(t, t.TempDir()))
	if !errors.Is(err, errNone) {
		t.Errorf("an empty one: %v", err)
	}

	_, err = aidsOf(putAids(t, t.TempDir(), "{"))
	if err == nil || errors.Is(err, errNone) {
		t.Errorf("one cut: %v", err)
	}
}
