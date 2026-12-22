package plugin

import (
	"context"
	"errors"
	"log"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// Pace is how an update of the plugin that waits for MSFS to close looks
// for it, see Upkeep.Later: every Check, often, so that it lands while
// MSFS restarts, which may take a few seconds only; a look at the
// processes is cheap. Just after MSFS closed it may still hold files: a
// failed update is then tried again Quick times at Check, which don't
// count as tries. After that, Retry is how long after a failed update it
// is tried again, or as soon as MSFS closes again, at most Tries times
// once MSFS is closed.
type Pace struct {
	Check, Retry time.Duration
	Quick, Tries int
}

const (
	defaultCheck = time.Second
	defaultRetry = 30 * time.Second
	defaultQuick = 4
	defaultTries = 10
)

// DefaultPace is the app's Pace.
func DefaultPace() Pace {
	return Pace{Check: defaultCheck, Retry: defaultRetry, Quick: defaultQuick, Tries: defaultTries}
}

// Upkeep keeps the plugin current in MSFS's user folders over a run: it
// installs it at the start, an update only while MSFS is closed, see
// Start, and an update left for later once MSFS closes, see Later.
type Upkeep struct {
	// Dirs are MSFS's user folders, those of its exe.xml files.
	Dirs []string
	// Version is the app's, Token the one the plugin is installed with,
	// see Token.
	Version, Token string
	// Failed is the version whose update of this copy failed, so that this
	// one was put back, "" for none: the package it installed meanwhile is
	// replaced as an older one is, though newer.
	Failed string
	// Copied is the file that keeps a copy of the token, see Token, ""
	// for none: Install writes Token there once the package with it is
	// current in each installation, see Summary.Current.
	Copied string
	// Owners are as for installAs, nil for a copy not run as administrator.
	Owners *Owners
	// Running reports whether MSFS runs.
	Running func() bool
	// OnRefused, unless nil, is called once a copy run as administrator
	// refused to install or update the plugin, at the start or later, with
	// why, see Result.Refused, for the tray to say what to do: e.g. of
	// ErrExposedLink, which a start without administrator rights doesn't
	// clear.
	OnRefused func(why error)
	// OnGaveUp, unless nil, is called once Later gave up after its tries,
	// see Pace, for the tray to say so: the update is left to the app's
	// next start.
	OnGaveUp func()
	// OnInstalled, unless nil, is called once the package was installed
	// or replaced with Token while MSFS was closed, at the start or
	// later, and is then current in each installation, see
	// Summary.Current: MSFS's next start loads the plugin with that
	// token.
	OnInstalled func()
	// OnInstall, unless nil, is called with what each install told, see
	// Install: at the start and at each try later.
	OnInstall func(st Summary)
	// Pace paces Later.
	Pace Pace
	Log  *log.Logger

	// updating is whether an update waits for MSFS to close, while the
	// plugin MSFS runs is still the older one; given up, it stays so: the
	// update is left to the app's next start, which a restart of MSFS
	// alone doesn't bring either. refused is whether a copy run as
	// administrator refuses it, which quitting MSFS doesn't change.
	updating, refused atomic.Bool
}

// Install installs or, with update, updates the plugin in each of u.Dirs,
// i.e. for each MSFS 2024 installation, and logs what it did there.
func (u *Upkeep) Install(update bool) Summary {
	own := thisCopy{version: u.Version, token: u.Token, failed: u.Failed}

	results := installAs(own, u.Dirs, update, u.Owners)
	for _, r := range results {
		logResult(r, u.Log)
	}

	// Not while another installation may run the plugin with the token
	// before: the copy would hide that at the next start.
	st := Summarize(results)
	if st.Current {
		keepCopy(u.Copied, u.Token)
	}

	if u.OnInstall != nil {
		u.OnInstall(st)
	}

	return st
}

// Start installs or updates the plugin, an update only while MSFS is
// closed, and reports whether it was installed while MSFS runs, which
// loads it only at its next start. An update it leaves for later is for
// Later.
func (u *Upkeep) Start() (Summary, bool) {
	running := u.Running()

	st := u.Install(!running)
	u.updating.Store(st.Later)
	u.refused.Store(st.Refused != nil)

	if st.Refused != nil {
		u.told(st.Refused)
	}

	if !running {
		u.done(st)
	}

	return st, running && st.Installed
}

// Updating reports whether an update waits for MSFS to close.
func (u *Upkeep) Updating() bool { return u.updating.Load() }

// Refused reports whether a copy run as administrator refused the update.
func (u *Upkeep) Refused() bool { return u.refused.Load() }

// Later updates the plugin once MSFS is closed, and tries again when that
// fails, e.g. with files MSFS held just after it closed, as u.Pace says,
// until it is up to date, or a copy run as administrator refuses it. When
// ctx is done it calls atEnd instead, which may update it as the app
// stops.
func (u *Upkeep) Later(ctx context.Context, atEnd func()) {
	tick := time.NewTicker(u.Pace.Check)
	defer tick.Stop()

	// next is when a failed update is tried again, unless MSFS ran in
	// between: zero for at once. quick are the quick retries left since
	// MSFS closed.
	var next time.Time

	quick := u.Pace.Quick

	for tries := 0; tries < u.Pace.Tries; {
		select {
		case <-ctx.Done():
			atEnd()

			return
		case now := <-tick.C:
			// A tick that comes with the end goes to it.
			if ctx.Err() != nil {
				continue
			}

			if u.Running() {
				next, quick = time.Time{}, u.Pace.Quick

				continue
			}

			if now.Before(next) {
				continue
			}

			st := u.Install(true)

			switch {
			case st.Refused != nil: // not tried again
				u.told(st.Refused)
				u.settle(true)

				return
			case !st.Later:
				u.settle(false)
				u.done(st)

				return
			}

			// At the next tick.
			if quick > 0 {
				quick--

				continue
			}

			tries++
			next = now.Add(u.Pace.Retry)
		}
	}

	u.gaveUp()
}

// gaveUp logs that Later gave up, and tells OnGaveUp, if any.
func (u *Upkeep) gaveUp() {
	u.Log.Printf("route: MSFS plugin not updated after %d tries; it is updated the next time "+
		"SkyDemonConnect starts and MSFS is closed or closes", u.Pace.Tries)

	if u.OnGaveUp != nil {
		u.OnGaveUp()
	}
}

// done tells OnInstalled, if any, of st, an install while MSFS was closed,
// that installed or replaced the package, with the package then current
// in each installation: one that failed, e.g. its package unreadable,
// may still run the plugin with the token before.
func (u *Upkeep) done(st Summary) {
	if u.OnInstalled != nil && st.Installed && st.Current {
		u.OnInstalled()
	}
}

// told tells OnRefused, if any, why.
func (u *Upkeep) told(why error) {
	if u.OnRefused != nil {
		u.OnRefused(why)
	}
}

// settle notes that the update that waited is done, or, refused, that a
// copy run as administrator refused it.
func (u *Upkeep) settle(refused bool) {
	u.refused.Store(refused)
	u.updating.Store(false)
}

// ReadToken is Token of dirs, MSFS's user folders, read again wait apart,
// else taken from, and copied to, the file copied, and logs whether it
// was kept, with owners as Token takes them. Its error is why the plugin
// MSFS runs now may refuse the token, a new one, nil if it was read or
// taken from the copy: ErrExposedLink, wrapped, for a Community folder
// behind a link it doesn't look through, which the install's refusal
// tells of, else why it could be read neither from the plugin nor from
// the copy.
func ReadToken(
	dirs []string,
	copied string,
	wait time.Duration,
	owners *Owners,
	l *log.Logger,
) (string, error) {
	token, from, err := Token(dirs, copied, wait, owners)

	switch {
	case err != nil && from != "":
		l.Printf("route: %s; the token kept in %s is used", prose.OneLineErr(err), from)

		return token, nil
	case errors.Is(err, ErrExposedLink):
		// The install's refusal tells of it, see logResult.
		l.Printf("route: %s; a new token is used", prose.OneLineErr(err))
	case err != nil:
		l.Printf("route: %s; a new token is used, which the plugin MSFS runs now, if any, "+
			"refuses until MSFS restarts with the plugin updated", prose.OneLineErr(err))
	case from != "":
		l.Printf("route: MSFS plugin's token kept from %s", from)
	case len(dirs) > 0:
		l.Printf("route: MSFS plugin gets a new token")
	}

	return token, err
}

// logResult logs what Install did in one installation.
func logResult(r Result, l *log.Logger) {
	switch {
	case errors.Is(r.Refused, ErrExposedLink):
		l.Printf("route: MSFS plugin in %s not looked at by this copy, run as administrator: "+
			"%v; remove other users' Modify and Full control on the folder others may move",
			r.Community, r.Refused)
	case r.Refused != nil:
		l.Printf("route: MSFS plugin in %s not installed or updated by this copy, run as "+
			"administrator: %v; start SkyDemonConnect once yourself, not as administrator, "+
			"while MSFS is closed, or remove other users' Modify and Full control on that "+
			"folder", r.Community, r.Refused)
	case r.Err != nil:
		l.Printf("route: MSFS plugin: %v", r.Err)
	case r.Outdated:
		l.Printf("route: MSFS plugin in %s is updated once MSFS is closed; "+
			"MSFS loads the new one at its next start", r.Community)
	case r.Changed:
		l.Printf("route: MSFS plugin installed in %s; MSFS loads it at its next start",
			r.Community)
	default:
		l.Printf("route: MSFS plugin up to date in %s", r.Community)
	}
}
