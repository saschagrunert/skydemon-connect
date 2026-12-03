package routeserver

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// The plugins get the route's points and performance as read, every field
// of them, as they share their types: the points without names, which
// come later, and the performance but for what the server logs.
func TestLoadedAsRead(t *testing.T) {
	t.Parallel()

	f, err := os.Open(filepath.Join("..", "flightplan", "testdata",
		"LeipzigHalle - Karlovy Vary.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = f.Close() }()

	plans, _, err := flightplan.ParseRoutes(f, nil)
	if err != nil {
		t.Fatal(err)
	}

	plan := plans[0]

	if plan.Performance == nil || len(plan.Performance.Entries) == 0 {
		t.Fatalf("no performance: %+v", plan)
	}

	r := loadedOf("LeipzigHalle - Karlovy Vary", &plan)

	if !reflect.DeepEqual(r.Points, plan.Points) {
		t.Errorf("points %+v, read %+v", r.Points, plan.Points)
	}

	if !reflect.DeepEqual(*r.Performance, plan.Performance.Performance) {
		t.Errorf("performance %+v, read %+v", *r.Performance, plan.Performance.Performance)
	}

	// A copy: the route's names and the plan's points stay apart.
	r.Points[0].Name = "x"
	r.Performance.Entries[0].Kt = -1

	if plan.Points[0].Name != "" || plan.Performance.Entries[0].Kt == -1 {
		t.Error("the plan changed with the route")
	}
}
