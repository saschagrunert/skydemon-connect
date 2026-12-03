package main

import (
	"context"
	"log"
	"path/filepath"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
)

// fixesName is the folder in appDir the sim's waypoints, VORs and NDBs
// are kept in.
const fixesName = "fixes"

// fixesFolder is where the sim's waypoints, VORs and NDBs are kept, as
// its airports are, see airportsFile: "" without appDir.
func fixesFolder() string {
	dir := appDir()
	if dir == "" {
		return ""
	}

	return filepath.Join(dir, fixesName)
}

// fixesNamer names the routes' points by the sim's waypoints, VORs and
// NDBs in store, waiting for them while msfs says MSFS is connected; nil
// without store.
func fixesNamer(store *simfixes.Store, msfs func() bool, l *log.Logger) *route.Namer {
	if store == nil {
		return nil
	}

	l.Printf("route: names from the sim's waypoints, VORs and NDBs on, as MSFS gives them " +
		"once a session")

	n := simfixes.NewNamer(store, msfs, l)

	return &route.Namer{Names: n.Names, Kept: n.Kept, Near: n.Near}
}

// sendFixes returns what hands the sim's lists of fixes to store, each
// kind's on its own, see newest: SimConnect's handlers must not block,
// and Set sorts a whole world's waypoints; and what tells it that their
// session ended, see simfixes.Store.Ended. Nil and nil without store.
func sendFixes(
	ctx context.Context, work *sync.WaitGroup, store *simfixes.Store,
) (func(simfixes.Kind, []simfixes.Fix), func()) {
	if store == nil {
		return nil, nil
	}

	var sends [simfixes.Kinds]func([]simfixes.Fix)

	for kind := range simfixes.Kinds {
		sends[kind] = newest(ctx, work, func(fixes []simfixes.Fix) { store.Set(kind, fixes) })
	}

	return func(kind simfixes.Kind, fixes []simfixes.Fix) {
		if kind < simfixes.Kinds {
			sends[kind](fixes)
		}
	}, store.Ended
}

// connectedTo is SimConnect's Connected handler that tells set, and
// ended, unless nil, as a session is no longer connected: the sim's
// lists of fixes it gave are then those of a session before, see
// simfixes.Store.Ended.
func connectedTo(set func(bool), ended func()) func(bool) {
	if ended == nil {
		return set
	}

	return func(connected bool) {
		set(connected)

		if !connected {
			ended()
		}
	}
}
