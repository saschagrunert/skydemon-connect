package plugin

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/balance/balancetest"
)

// balanceGolden is what the route server answers of the balance of made-up
// flights, one for each state and each limit, by the names of
// balancetest.Cases: for the EFB app's tests and its screenshots to draw.
const balanceGolden = "jstest/testdata/balance.golden.json"

// The golden file has the answers as they are now, and go test -update writes
// it anew, see TestRouteGolden.
func TestBalanceGolden(t *testing.T) {
	t.Parallel()

	answers := map[string]*balance.Answer{}
	for _, c := range balancetest.Cases() {
		answers[c.Name] = balance.Pictured(c.Flight(), c.Minutes, "L")
	}

	got, err := json.MarshalIndent(answers, "", "  ")
	if err != nil {
		t.Fatal(err)
	}

	if *update {
		err := os.WriteFile(balanceGolden, append(got, '\n'), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	b, err := os.ReadFile(balanceGolden)
	if err != nil {
		t.Fatal(err)
	}

	// By value, not by text: Prettier formats the file otherwise.
	var want map[string]*balance.Answer

	err = json.Unmarshal(b, &want)
	if err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(answers, want) {
		t.Errorf("the balances changed, see go test ./internal/plugin -update, then "+
			"make format:\n%s", got)
	}
}
