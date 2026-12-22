// Package simbriefimport imports the pilot's latest SimBrief plan into
// SkyDemon's routes: for the tray's Import latest SimBrief plan, and for
// the EFB app's, through the route server. SimBrief asks apps to fetch the
// latest plan only on the pilot's action, not to poll for new ones, and
// may block an app that does: so nothing asks it by itself. The app hands
// the import what it needs, see Config.
package simbriefimport

import (
	"context"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// Config is what an Import needs of the app.
type Config struct {
	// Log is where it logs.
	Log *log.Logger
	// AppDir is SkyDemonConnect's folder in %LOCALAPPDATA%, which holds
	// UserFile and the import's record, "" for none.
	AppDir string
	// Routes is the folder of SkyDemon's routes, or why there is none.
	Routes func() (string, error)
	// Latest fetches the user's latest plan: simbrief.Client's.
	Latest func(context.Context, simbrief.User) (*simbrief.Plan, error)
	// Docs is the Documents folder, and Home the user's profile, see
	// userfolders.Hide.
	Docs, Home func() (string, error)
	// Served: SkyDemon routes are on, which hand the plan saved, the
	// newest route, to the avionics and the EFB app.
	Served bool
	// Flight is the sim's aircraft in its flight, as the route server
	// has it, nil for none.
	Flight func() (position.Flight, bool)
	// Reply shows a balloon that answers the pilot's click in the tray,
	// nil for none.
	Reply func(b *balloon.Balloon)
}

// ErrConfig is a Config without what an Import needs: all but AppDir,
// Served, Flight and Reply.
var ErrConfig = errors.New("incomplete SimBrief import config")

// New is the import of c. ErrConfig without what it needs, as a nil one
// would fail only once used, e.g. Latest as the first plan is imported.
func New(c Config) (*Import, error) {
	var missing []string

	for name, unset := range map[string]bool{
		"Log": c.Log == nil, "Routes": c.Routes == nil, "Latest": c.Latest == nil,
		"Docs": c.Docs == nil, "Home": c.Home == nil,
	} {
		if unset {
			missing = append(missing, name)
		}
	}

	if len(missing) > 0 {
		slices.Sort(missing)

		return nil, fmt.Errorf("%w: no %s", ErrConfig, strings.Join(missing, ", "))
	}

	var writer simbrief.Writer

	return &Import{
		log:      c.Log,
		appDir:   c.AppDir,
		routes:   c.Routes,
		latest:   c.Latest,
		saveFile: writer.Save,
		keepFile: writer.KeepChanges,
		docs:     c.Docs,
		home:     c.Home,
		served:   c.Served,
		flight:   c.Flight,
		clock:    time.Now,
		reply:    c.Reply,
	}, nil
}
