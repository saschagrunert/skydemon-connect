// Package appupdate is the tray's updates, see internal/update: the
// updater checks, downloads and extracts the update in the background;
// once it is ready, a copy started by hand quits and starts the new
// version while MSFS isn't running and no flight is live, and one MSFS
// started, which ends with MSFS, installs it as it ends, through the new
// version's -finish-update. Either way the old copy swaps the files,
// renaming its own to *.old, starts the new one, and waits for it to
// confirm, in the journal, that it runs; otherwise it puts its own files
// back. An update not installed as the copy ends, e.g. as MSFS still
// runs, stays downloaded: a check after the next start that offers it
// again takes it, checked anew, without downloading it again, see
// update.Updater.Run.
package appupdate

import (
	"context"
	"errors"
	"log"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/background"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// Update texts.
const (
	devBuildText    = "development build"
	notWritableText = "its folder can't be written to"
	// noExeText greys out the updates without the exe's own path, which
	// can't be found.
	noExeText     = "can't find its own program file"
	renamedText   = "its program file isn't named " + update.ExeName
	checkingText  = "Checking for updates…"
	updatesOffOff = "updates are off"
	// SettingsOffText greys out what needs the settings file, which
	// can't be read.
	SettingsOffText = "can't read the settings file"
	// updatedText is told by the first tray of the new version: the
	// version and the channel. A click on its balloon opens the release's
	// page.
	updatedText = "Updated to %s (%s)."
	// failedText is told once the old version is back: the version that
	// didn't start, its own, and the log that says why.
	failedText = "The update to %s didn't work, so %s stays; %s says why."
	// retryText is told so of a version that couldn't be put in place,
	// cutText of one whose install was cut short.
	retryText = "The update to %s couldn't be put in place, e.g. as a virus scanner held a " +
		"file, so %s stays for now; it is tried again later. %s says why."
	cutText = "Installing %s was cut short, e.g. as Windows shut down, so %s stays for now; " +
		"it is tried again later."
	// heldText tells, once, that files of the update to a version that
	// failed can't be put back yet.
	heldText = "The update to %s didn't work, and some of its files are in use, e.g. by a " +
		"virus scanner: SkyDemonConnect puts the old ones back at its next start. If this " +
		"stays, restart Windows."
	// journalText tells that the journal can't be read.
	journalText = "Updates wait: %s next to SkyDemonConnect.exe can't be read. If no " +
		"update runs, delete it."
	// downloadedText is told, once for each version, of one a check not
	// asked for downloaded while MSFS runs, which installs once it is
	// closed: while it isn't, it installs at once, and updatedText
	// follows.
	downloadedText = "SkyDemonConnect %s is downloaded: it installs once MSFS is closed."
	// notRestartedText tells that this copy couldn't be started again,
	// see RestartAtEnd.
	notRestartedText = "SkyDemonConnect couldn't restart: start it yourself."
)

// updateNote is what the updates tell of themselves: text, and page, the
// page a click on it opens, "" for none, e.g. the release's.
type updateNote struct {
	text, page string
}

// Config is what the updates of a tray's copy work with. Log, Version
// and Exe are needed by any copy; one that can update, see updaterOff,
// needs all but MSFSClosed, MSFSGone and ShowError, which may be nil, and
// Waits of more than 0: none for Checks gives the checks no time to end,
// so nothing installs, and none for MSFSPoll asks for MSFS without a
// pause.
type Config struct {
	Log *log.Logger
	// Version is this copy's version; Exe its exe, by its long name, as
	// the new exe the swap puts there may not get the old one's short
	// name, and is started by it; LogPath its log, which the journal
	// names for -finish-update.
	Version, Exe, LogPath string
	// Auto: MSFS started this copy, which ends with MSFS and installs the
	// update then, through the new version's -finish-update.
	Auto bool
	// Args are the options this copy was started with, which it is
	// started with again; FinishArgs those of the new version's
	// -finish-update.
	Args, FinishArgs []string
	// Channel is the updates' channel now, and whether it could be told:
	// while the settings can't be read, neither check nor install a
	// download.
	Channel func() (update.Channel, bool)
	// Running reports whether MSFS runs, Connected whether a session
	// with it is up, or the demo flies: a flight may be live.
	// MSFSClosed reports whether the app ends as MSFS closed, MSFSGone
	// whether the routes' end saw MSFS gone already, see exitWait; nil
	// never.
	Running, Connected, MSFSClosed, MSFSGone func() bool
	// Source is where the updates come from: GitHub, or a test's.
	Source update.Source
	// Start starts a copy of the exe, Release lets go of the
	// single-instance mutex for it, Retake takes it again, nil if it
	// could, Owner is this process, for the journal, or why it can't
	// tell, and Swap is update.SwapStaged: the real ones, or a test's.
	Start   func(exe string, args []string) (update.Child, error)
	Release func()
	Retake  func() error
	Owner   func() (update.Owner, error)
	Swap    func(dir string, s *update.Staged, j *update.Journal) error
	// Open opens a page in the browser.
	Open func(url string) error
	// ShowError shows an error in a box, nil for none, see finishAgain.
	ShowError func(text string)
	// Waits are how long the end waits.
	Waits Waits
}

// Waits are how long the end of a tray's copy waits: Checks for the
// checks and the cleanup to end, see stopChecks, but SessionEnd at most
// once Windows ends the session; MSFSExit, as MSFS closed, for MSFS to
// be gone, asked every MSFSPoll, see exitWait.
type Waits struct {
	Checks, SessionEnd, MSFSExit, MSFSPoll time.Duration
}

// Updates is the updates of a tray's copy.
type Updates struct {
	// u is the updater, nil without the exe's path or with an exe of
	// another name, and unusable why, see updaterOff.
	u        *update.Updater
	unusable string
	l        *log.Logger
	// self is this copy's version, exe its exe, dir the exe's folder, and
	// logPath its log; auto, args, finishArgs and readChannel, the
	// Channel, are Config's.
	self, exe, dir, logPath string
	auto                    bool
	args, finishArgs        []string
	readChannel             func() (update.Channel, bool)
	// running, connected, msfsClosed and msfsGone are Config's, nil for
	// never but the first two.
	running, connected, msfsClosed, msfsGone func() bool
	// start, release, retake, owner, swap, open and showError are
	// Config's, or a test's.
	start   func(exe string, args []string) (update.Child, error)
	release func()
	retake  func() error
	owner   func() (update.Owner, error)
	swap    func(dir string, s *update.Staged, j *update.Journal) error
	open    func(url string) error

	showError func(text string)
	// keys are a test's, nil for the app's own, see update.Config.
	keys  *update.Keys
	waits Waits
	// installing: the tray quit to install the update; again: it quit to
	// start this copy again, see RestartAtEnd; ended: Windows ends the
	// session, when nothing is installed, see EndSession; noOwner: owner
	// failed, which is logged once.
	installing, again, ended, noOwner atomic.Bool
	// endedCh is closed as ended is set, so that the end's waits stop.
	endedCh   chan struct{}
	endedOnce sync.Once
	// stop ends the checks and the cleanup of the update before, and
	// work is done once they ended.
	stop context.CancelFunc
	work sync.WaitGroup

	mu  sync.Mutex
	ctx context.Context //nolint:containedctx // the checks', until stopChecks
	// notes are what to tell, the first first: of the last run, of the
	// journal, e.g. of the update just installed; downloaded is the
	// version last told as downloaded, see downloadedText.
	notes      []updateNote
	downloaded string
}

// New is the updates of the copy of c.
func New(c *Config) *Updates {
	a := &Updates{
		endedCh:     make(chan struct{}),
		l:           c.Log,
		self:        c.Version,
		exe:         c.Exe,
		dir:         filepath.Dir(c.Exe),
		logPath:     c.LogPath,
		auto:        c.Auto,
		args:        c.Args,
		finishArgs:  c.FinishArgs,
		readChannel: c.Channel,
		running:     c.Running,
		connected:   c.Connected,
		msfsClosed:  c.MSFSClosed,
		msfsGone:    c.MSFSGone,
		start:       c.Start,
		release:     c.Release,
		retake:      c.Retake,
		owner:       c.Owner,
		swap:        c.Swap,
		open:        c.Open,
		showError:   c.ShowError,
		waits:       c.Waits,
	}

	a.unusable = updaterOff(c.Exe, a.self)
	if a.unusable == "" {
		a.u = a.updater(c.Source)
	}

	return a
}

// updaterOff is why the copy of exe, by its long name, see Config.Exe, of
// version self, can't update, "" when it can: its path is unknown, or it
// was renamed. The zip installs update.ExeName, and the old copy starts
// the new one by its own path to confirm it: a renamed exe would start
// itself again, the old version, so each update would be put back as
// one that didn't start. A development build, which never updates, says
// so instead, see CheckOff.
func updaterOff(exe, self string) string {
	if _, ok := ExeDir(exe); !ok {
		return noExeText
	}

	_, err := update.ParseVersion(self)
	if err != nil {
		return ""
	}

	// Windows' names are alike in any case.
	if !strings.EqualFold(filepath.Base(exe), update.ExeName) {
		return renamedText
	}

	return ""
}

// Run starts the checks, until the end, see Finish.
func (a *Updates) Run() {
	if a.u == nil {
		a.l.Printf("update: off: %s", a.unusable)

		return
	}

	a.work.Go(func() { a.u.Run(a.context()) })
}

// EndSession notes that Windows ends the session, see ended, and
// reports whether it is the first to.
func (a *Updates) EndSession() bool {
	first := a.ended.CompareAndSwap(false, true)
	a.endedOnce.Do(func() { close(a.endedCh) })

	return first
}

// CheckOff is why Check now can't check, "" when it can.
func (a *Updates) CheckOff() string {
	switch {
	case a.u == nil:
		return a.unusable
	case errors.Is(a.u.Off(), update.ErrNotWritable):
		return notWritableText
	case a.u.Off() != nil:
		return devBuildText
	}

	return ""
}

// CheckUpdates is Check for updates now, greyed out while it can't check,
// or the updates are off.
func (a *Updates) CheckUpdates() tray.Command {
	off := a.CheckOff()
	if off == "" {
		ch, ok := a.readChannel()
		switch {
		case !ok:
			off = SettingsOffText
		case ch == update.Off:
			off = updatesOffOff
		}
	}

	return tray.Command{Off: off, Run: func() string {
		a.CheckNow()

		return checkingText
	}}
}

// CheckNow checks at once, e.g. as the settings window changed the
// channel, see update.Updater.CheckNow; nothing while the updates are
// off, see CheckOff.
func (a *Updates) CheckNow() {
	if a.u != nil {
		a.u.CheckNow()
	}
}

// Version is this copy's version.
func (a *Updates) Version() string { return a.self }

// TurnOff turns the updates off for this run, as why says, e.g. as
// others may change the exe's folder: the updater would write, run and
// delete there as administrator. It is called before Run, and before
// the tray asks for anything, as it takes no lock.
func (a *Updates) TurnOff(why string) {
	a.u, a.unusable = nil, why
}

// updater is the updater of a, asking source.
func (a *Updates) updater(source update.Source) *update.Updater {
	return update.New(&update.Config{
		Source: source, Log: a.l, Channel: a.readChannel, Skip: a.skip,
		Version: a.self, Dir: a.dir, Keys: a.keys,
		// A copy MSFS started installs only as MSFS closes: no hurry
		// while MSFS starts.
		Later: a.auto,
	})
}

// context is the context of the checks and the cleanup, made at the
// first.
func (a *Updates) context() context.Context {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.ctx == nil {
		a.ctx, a.stop = context.WithCancel(context.Background())
	}

	return a.ctx
}

// stopChecks ends the checks and the cleanup, and waits for them, for up
// to Waits.Checks, so that nothing is downloaded, extracted or deleted
// while the update is installed. It reports whether they ended: if not,
// e.g. in a driver's write, nothing is installed.
func (a *Updates) stopChecks() bool {
	a.cancelChecks()

	return background.WaitFor(&a.work, a.waits.Checks, a.waits.SessionEnd, a.endedCh,
		"update's checks", a.l)
}

// cancelChecks tells the checks and the cleanup to end, without waiting:
// for an end that installs nothing.
func (a *Updates) cancelChecks() {
	a.context()
	a.stop()
}

// skip is the version the journal keeps from installing now, and why, ""
// for none: one that didn't start before, or couldn't be put in place
// lately, see update.Journal.Skip.
func (a *Updates) skip() (string, string) {
	j, err := update.ReadJournal(a.dir)
	if err != nil {
		return "", ""
	}

	return j.Skip(time.Now())
}
