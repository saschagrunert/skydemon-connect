package plugin

import (
	"encoding/json"
	"os"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// tankKindsFile holds names of tanks with their kinds, as the EFB app's
// tankKinds tells them, which import-simbrief.test.js checks.
const tankKindsFile = "jstest/testdata/tank-kinds.json"

// The SimBrief import tells the kinds of tank apart as the EFB app's Load
// does, the mains first, also of names such as "Main1" or "L_Main".
func TestTankKindsAsEFB(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(tankKindsFile)
	if err != nil {
		t.Fatal(err)
	}

	var cases []struct {
		Name  string   `json:"name"`
		Kinds []string `json:"kinds"`
	}

	err = json.Unmarshal(b, &cases)
	if err != nil || len(cases) == 0 {
		t.Fatal(err, len(cases))
	}

	for _, c := range cases {
		if kinds := simbrief.TankKinds(c.Name); !slices.Equal(kinds, c.Kinds) {
			t.Errorf("%q: kinds %q, the EFB's %q", c.Name, kinds, c.Kinds)
		}
	}
}

// seatKindsFile holds names of seats and holds with their kind and row,
// "" for none, as the EFB app's kindOf and rowOf tell them, which
// efb-app.test.js checks: the SimBrief import places its passengers by
// the same.
const seatKindsFile = "jstest/testdata/seat-kinds.json"

// The SimBrief import tells seats and holds apart as the EFB app's Load
// does, so that the pilot's seat a route keeps is the one Load fills.
func TestSeatKindsAsEFB(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(seatKindsFile)
	if err != nil {
		t.Fatal(err)
	}

	var cases []struct {
		Name   string `json:"name"`
		Behind bool   `json:"behind"`
		Kind   string `json:"kind"`
		Row    string `json:"row"`
	}

	err = json.Unmarshal(b, &cases)
	if err != nil || len(cases) == 0 {
		t.Fatal(err, len(cases))
	}

	for _, c := range cases {
		if kind := simbrief.SeatKind(c.Name, c.Behind); kind != c.Kind {
			t.Errorf("%q, behind %v: kind %q, the EFB's %q", c.Name, c.Behind, kind, c.Kind)
		}

		if row := simbrief.SeatRow(c.Name, c.Behind); row != c.Row {
			t.Errorf("%q, behind %v: row %q, the EFB's %q", c.Name, c.Behind, row, c.Row)
		}
	}
}
