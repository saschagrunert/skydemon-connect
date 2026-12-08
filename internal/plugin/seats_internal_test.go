package plugin

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// seatKindsFile holds names of seats and holds with their kind and row,
// "" for none, as the EFB app's kindOf and rowOf tell them, which
// import-simbrief.test.js checks: Plan in SimBrief counts the passengers
// by the same.
const seatKindsFile = "jstest/testdata/seat-kinds.json"

// Plan in SimBrief tells seats and holds apart as the EFB app's Load
// does, so that the passengers it counts are those Load seats.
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
