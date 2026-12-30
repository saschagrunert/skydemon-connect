package plugin

import (
	"encoding/json"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

// setupGolden is the route server's answer to the EFB app's switch of the
// cockpit set-up, turned off, as it sends it, which
// cockpit-switch.test.js gives the EFB app as its answer.
const setupGolden = "jstest/testdata/setup.golden.json"

// offSwitch is a Setup that is on until turned off.
type offSwitch struct{ off bool }

func (s *offSwitch) On() bool { return !s.off }

func (s *offSwitch) SetOn(on bool) (bool, error) {
	changed := s.off == on
	s.off = !on

	return changed, nil
}

// The route server answers the switch with the JSON the EFB app reads: go
// test -update writes it anew.
func TestSetupGolden(t *testing.T) {
	t.Parallel()

	s := routeserver.New(&routeserver.Config{
		Dir:   t.TempDir(),
		Log:   log.New(&strings.Builder{}, "", 0),
		Setup: &offSwitch{}, SetupLoads: &offSwitch{}, SetupNext: &offSwitch{},
		SetupBug: &offSwitch{}, SetupRefuel: &offSwitch{},
	})

	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://"+routeserver.Addr+routeserver.SetupPath+"?"+routeserver.SetupParam+"=0", nil)
	req.Header.Set("Origin", "coui://html_ui")
	req.Header.Set(routeserver.FileHeader, "1")

	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}

	got := rec.Body.Bytes()

	if *update {
		err := os.WriteFile(setupGolden, got, 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	b, err := os.ReadFile(setupGolden)
	if err != nil {
		t.Fatal(err)
	}

	// By value, not by text: Prettier may format the file otherwise.
	var gotJSON, wantJSON any

	err = json.Unmarshal(got, &gotJSON)
	if err == nil {
		err = json.Unmarshal(b, &wantJSON)
	}

	if err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(gotJSON, wantJSON) {
		t.Errorf("the switch's answer changed, see go test ./internal/plugin -update, then "+
			"make format:\n%s", got)
	}
}
