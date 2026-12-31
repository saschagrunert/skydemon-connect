package plugin

import (
	"context"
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

// importGolden is the route server's answer to the EFB app's import, as
// it sends it, which import-simbrief.test.js gives the EFB app as its
// answer.
const importGolden = "jstest/testdata/import.golden.json"

// The route server answers an import with the JSON the EFB app reads: go
// test -update writes it anew.
func TestImportGolden(t *testing.T) {
	t.Parallel()

	s := routeserver.New(&routeserver.Config{
		Dir: t.TempDir(),
		Log: log.New(&strings.Builder{}, "", 0),
		Importer: func(context.Context) (routeserver.Imported, error) {
			return routeserver.Imported{
				Text: "Check it is the plan you want: it is more than 12 hours old.\n\nSaved " +
					"SimBrief's plan EDDK-EDLN, made 3 days ago, as SimBrief.flightplan " +
					"in SkyDemon's Routes folder: open it in SkyDemon. It is now the route the " +
					"avionics and the EFB app get.\n\nSID LAVAA5 via AAAAA to BBBBB (runway 10R), " +
					"STAR HELNS5 via SEA to CCCCC.\n" +
					"SimBrief's alternate EDDL is set as the route's alternate.",
				Brief: "Check it is the plan you want: it is more than 12 hours old.\n" +
					"SimBrief EDDK-EDLN imported, made 3 days ago.",
				Warns: true, Opens: true,
			}, nil
		},
	})

	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://"+routeserver.Addr+routeserver.ImportPath, nil)
	req.Header.Set("Origin", "coui://html_ui")
	req.Header.Set(routeserver.FileHeader, "1")

	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}

	got := rec.Body.Bytes()

	if *update {
		err := os.WriteFile(importGolden, got, 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	b, err := os.ReadFile(importGolden)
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
		t.Errorf("the import's answer changed, see go test ./internal/plugin -update, then "+
			"make format:\n%s", got)
	}
}
