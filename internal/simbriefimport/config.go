// Package simbriefimport imports the pilot's latest SimBrief plan into
// SkyDemon's routes: for the tray's Import latest SimBrief plan, for the
// EFB app, through the route server, and by itself, as the watch finds a
// new plan, see Watch. The app hands it what it needs, see Config, and
// gets told of what it did through Notices.
package simbriefimport

import (
	"context"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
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
	// Save writes a plan into SkyDemon's routes folder: simbrief.Save.
	Save func(dir string, p *simbrief.Plan, a *flightplan.Aircraft, record string,
		l *log.Logger) error
	// Docs is the Documents folder, and Home the user's profile, see
	// userfolders.Hide.
	Docs, Home func() (string, error)
	// Served: SkyDemon routes are on, which hand the plan saved, the
	// newest route, to the avionics and the EFB app.
	Served bool
	// Flight is the sim's aircraft in its flight, as the route server
	// has it, nil for none.
	Flight func() (position.Flight, bool)
	// Notices is told of a plan imported by itself, of one that waits,
	// and replies to the tray's imports, nil for none.
	Notices Notices
	// Show shows a file in Explorer, nil for none.
	Show func(path string) error
}

// ErrConfig is a Config without what an Import needs: all but AppDir,
// Served, Flight and Notices.
var ErrConfig = errors.New("incomplete SimBrief import config")

// New is the import of c, made now: the plans it imports by itself are
// counted from now. ErrConfig without what it needs, as a nil one would
// fail only once used, e.g. Show as the pilot clicks a balloon.
func New(c Config) (*Import, error) {
	var missing []string

	for name, unset := range map[string]bool{
		"Log": c.Log == nil, "Routes": c.Routes == nil, "Latest": c.Latest == nil,
		"Save": c.Save == nil, "Docs": c.Docs == nil, "Home": c.Home == nil,
		"Show": c.Show == nil,
	} {
		if unset {
			missing = append(missing, name)
		}
	}

	if len(missing) > 0 {
		slices.Sort(missing)

		return nil, fmt.Errorf("%w: no %s", ErrConfig, strings.Join(missing, ", "))
	}

	return &Import{
		log:      c.Log,
		appDir:   c.AppDir,
		routes:   c.Routes,
		latest:   c.Latest,
		saveFile: c.Save,
		docs:     c.Docs,
		home:     c.Home,
		served:   c.Served,
		flight:   c.Flight,
		clock:    time.Now,
		since:    time.Now(),
		notices:  c.Notices,
		show:     c.Show,
	}, nil
}

// Notices is where an Import tells what the pilot is to hear of: the
// app's notices, for the tray's balloons and the EFB app's toasts.
type Notices interface {
	// Add holds n, in place of one of its key not shown yet, or as a
	// reply, see Notice.Reply.
	Add(n *Notice)
	// Reply holds b, a reply to the pilot's click, for the tray.
	Reply(b *tray.Balloon)
}

// Notice is what an Import tells the pilot, see Notices.
type Notice struct {
	// Key is what a newer notice of the same key replaces it by, while
	// it isn't shown yet.
	Key string
	// Title is its balloon's, Text what it says, a warning with Warning;
	// a click on its balloon calls Show, if set, which shows File in
	// Explorer.
	Title, Text string
	Warning     bool
	Show        func() error
	File        string
	// Stale, unless nil, reports whether it is no longer news, e.g. a
	// plan that no longer waits.
	Stale func() bool
	// Reply: it answers the pilot's click, Check SimBrief now.
	Reply bool
}

// tell adds n to the notices, if any.
func (s *Import) tell(n *Notice) {
	if s.notices != nil {
		s.notices.Add(n)
	}
}

// reply adds b to the notices' replies, if any.
func (s *Import) reply(b *tray.Balloon) {
	if s.notices != nil {
		s.notices.Reply(b)
	}
}

// showingFile is what shows file in Explorer with show, nil for "", for a
// balloon's click.
func showingFile(show func(string) error, file string) func() error {
	if file == "" {
		return nil
	}

	return func() error {
		err := show(file)
		if err != nil {
			return fmt.Errorf("couldn't show %s in Explorer: %w", file, err)
		}

		return nil
	}
}
