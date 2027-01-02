package main

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// The tray's Open in the planner opens a short address of this PC, which leads
// the browser to the planner with the route, or says why it can't.
func TestOpenPlanner(t *testing.T) {
	t.Parallel()

	var opened []string

	l, logs := testutil.Logger()
	v := testLink(l)
	v.open = func(u string) error {
		opened = append(opened, u)
		if len(opened) > 1 {
			return errTestBrowser
		}

		return nil
	}

	if v.plannerForTray(true) != nil || v.plannerForTray(false) == nil {
		t.Error("plannerForTray")
	}

	tells := func(why, want string, wantErr bool) {
		t.Helper()

		if got, isErr := v.openPlanner(); got != want || isErr != wantErr {
			t.Errorf("%s: %q, %v, want %q", why, got, isErr, want)
		}
	}

	tells("not ready", formsReadyText, false)

	routes := t.TempDir()
	serveForms(v, &routeserver.Config{Dir: routes, Log: l})
	tells("no route", "No route for the planner: no route saved yet.", true)

	testutil.CopyFile(t, "../../internal/flightplan/testdata/Padova - TrevisoS.Angelo.flightplan",
		filepath.Join(routes, "Padova - TrevisoS.Angelo.flightplan"), time.Now())
	tells("without its window", plannerBadText, true)

	v.window = newPageWindow(l, nil)

	tells("before it is served", plannerNotYetText, false)
	v.window.setProblem(windowPortText)
	tells("its port in use", plannerPortText, true)
	v.window.setProblem(windowFailedText)
	tells("not served", plannerBadText, true)
	v.window.setProblem("")

	if len(opened) != 0 {
		t.Fatalf("opened %q", opened)
	}

	tells("opened", "", false)

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, opened[0], http.NoBody)
	rec := httptest.NewRecorder()
	v.window.ServeHTTP(rec, req)

	if to := rec.Header().Get("Location"); len(opened[0]) > 100 ||
		!strings.HasPrefix(opened[0], efbwindow.URL) || rec.Code != http.StatusFound ||
		!strings.HasPrefix(to, webplan.PageURL+"#open=") {
		t.Errorf("opened %s: %d to %.100s", opened[0], rec.Code, to)
	}

	// The log tells of it, without the flight itself.
	if text := logs.String(); !strings.Contains(text,
		`route: "Padova - TrevisoS.Angelo" opened in the planner`) ||
		strings.Contains(text, "#open=") {
		t.Errorf("log:\n%s", text)
	}

	tells("no browser", plannerNoBrowser, true)
}
