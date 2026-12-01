package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/throttle"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// The tray's updates, see internal/update: the updater checks, downloads
// and extracts the update in the background; once it is ready, a copy
// started by hand quits and starts the new version while MSFS isn't
// running and no flight is live, and one MSFS started, which ends with
// MSFS, installs it as it ends, through the new version's -finish-update.
// Either way the old copy swaps the files, renaming its own to *.old,
// starts the new one, and waits for it to confirm, in the journal, that
// it runs; otherwise it puts its own files back.

const (
	// confirmWait is how long the old copy waits for the new one to
	// confirm that it runs: its tray's start, or the plugin's update of
	// -finish-update. confirmPoll is how often it looks, and killWait how
	// long it waits for a new copy it ended to be gone.
	confirmWait = time.Minute
	confirmPoll = 250 * time.Millisecond
	killWait    = 5 * time.Second
	// cleanupEvery is how often the new copy tries to delete the old
	// files, which the old copy runs for a moment still, and cleanupTries
	// how often; what is left goes at the next start.
	cleanupEvery = 2 * time.Second
	cleanupTries = 60
	// restoreEvery is how often the old copy tries to put its files back
	// once the new one failed, which may hold them for a moment as it
	// ends, and restoreTries how often; what is left goes at the next
	// start.
	restoreEvery = time.Second
	restoreTries = 10
)

// Update texts.
const (
	devBuildText    = "development build"
	notWritableText = "its folder can't be written to"
	noExeText       = "can't find its own program file"
	checkNowText    = "Check now"
	checkingText    = "Checking for updates…"
	updatesOffOff   = "updates are off"
	// updatedText is told by the first tray of the new version: the
	// version and the channel.
	updatedText = "Updated to %s (%s)."
	// failedText is told by the old copy once it is back: the version
	// that couldn't be installed or didn't start, and its own. The copy
	// that tells it started a fresh log, so the one before says why.
	failedText = "The update to %s didn't work, so %s stays; " + previousLog + " says why."
	// heldText tells, once, that files of the update to a version that
	// failed can't be put back yet.
	heldText = "The update to %s didn't work, and some of its files are in use, e.g. by a " +
		"virus scanner: SkyDemonConnect puts the old ones back at its next start. If this " +
		"stays, restart Windows."
	// journalText tells that the journal can't be read.
	journalText = "Updates wait: %s next to SkyDemonConnect.exe can't be read. If no " +
		"update runs, delete it."
)

var (
	errNoUpdate = errors.New("no update to finish")
	errEnded    = errors.New("ended before it ran")
	errNotRun   = errors.New("didn't run within a minute")
	// errConfirmedLate is a new version that confirmed the update just
	// as it was ended for not confirming within a minute.
	errConfirmedLate = errors.New("confirmed as it was ended")
)

// child is a copy of the exe started: the new version, or the old one
// again.
type child interface {
	// Done is closed once it ended.
	Done() <-chan struct{}
	// Kill ends it.
	Kill() error
}

// execChild is a child process.
type execChild struct {
	p    *os.Process
	done chan struct{}
}

func (c *execChild) Done() <-chan struct{} { return c.done }

func (c *execChild) Kill() error { return c.p.Kill() }

// startChild starts exe with args, in this process's folder, as its own.
func startChild(exe string, args []string) (child, error) {
	cmd := exec.CommandContext(context.Background(), exe, args...) //nolint:gosec // our own exe
	if err := cmd.Start(); err != nil {                            //nolint:noinlineerr // short
		return nil, fmt.Errorf("start %s: %w", exe, err)
	}

	c := &execChild{p: cmd.Process, done: make(chan struct{})}

	go func() {
		_ = cmd.Wait()

		close(c.done)
	}()

	return c, nil
}

// appUpdate is the updates of a tray's copy.
type appUpdate struct {
	// u is the updater, nil without the exe's path.
	u        *update.Updater
	c        *config
	settings *liveSettings
	l        *log.Logger
	// self is this copy's version, exe its exe, dir the exe's folder.
	self, exe, dir string
	// running reports whether MSFS runs, connected whether a session
	// with it is up, or the demo flies: a flight may be live. msfsClosed
	// reports whether the app ends as MSFS closed; nil never.
	running, connected, msfsClosed func() bool
	// start starts a copy of the exe, release lets go of the
	// single-instance mutex for it, retake takes it again, reporting
	// whether it could, as no other copy holds it, and swap is
	// update.Swap: the real ones, or a test's.
	start   func(exe string, args []string) (child, error)
	release func()
	retake  func() bool
	swap    func(dir, staging string, files []string, j *update.Journal) error
	// installing: the tray quit to install the update; ended: Windows
	// ends the session, when nothing is installed.
	installing, ended atomic.Bool
	// stop ends the checks and the cleanup of the update before, and
	// work is done once they ended.
	stop context.CancelFunc
	work sync.WaitGroup

	mu  sync.Mutex
	ctx context.Context //nolint:containedctx // the checks', until stopChecks
	// note is what the journal tells, e.g. of the update just installed,
	// for the tray, "" for nothing.
	note string
}

// newAppUpdate is the updates of the copy c, of exe, whose settings are
// s, asking GitHub, with connected telling whether a flight may be live.
func newAppUpdate(
	c *config,
	exe string,
	s *liveSettings,
	connected func() bool,
	l *log.Logger,
) *appUpdate {
	a := &appUpdate{
		c: c, settings: s, l: l, self: version, exe: exe, dir: filepath.Dir(exe),
		running: msfsRunning, connected: connected, start: startChild, release: releaseInstance,
		retake: retakeInstance, swap: update.Swap,
	}

	if _, ok := exeDir(exe); ok {
		a.u = a.updater(update.NewClient(userAgent()))
	}

	return a
}

// updater is the updater of a, asking source.
func (a *appUpdate) updater(source update.Source) *update.Updater {
	return update.New(&update.Config{
		Source: source, Log: a.l, Channel: a.channel, Skip: a.failed,
		Version: a.self, Dir: a.dir,
	})
}

// run starts the checks, until stopChecks.
func (a *appUpdate) run() {
	if a.u == nil {
		a.l.Printf("update: off: the exe's own path is unknown")

		return
	}

	a.work.Go(func() { a.u.Run(a.context()) })
}

// context is the context of the checks and the cleanup, made at the
// first.
func (a *appUpdate) context() context.Context {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.ctx == nil {
		a.ctx, a.stop = context.WithCancel(context.Background())
	}

	return a.ctx
}

// stopChecks ends the checks and the cleanup, and waits for them, so that
// nothing is downloaded, extracted or deleted while the update is
// installed.
func (a *appUpdate) stopChecks() {
	a.context()
	a.stop()
	a.work.Wait()
}

// channel is the updates' channel now: -updates, or the settings', see
// liveSettings.current.
func (a *appUpdate) channel() update.Channel {
	if a.settings == nil {
		return a.c.updates
	}

	now, _, err := a.settings.current()
	if err != nil {
		return a.c.updates
	}

	return now.updates
}

// failed is the version whose update failed, as the journal tells, not
// to try again, "" for none.
func (a *appUpdate) failed() string {
	j, err := update.ReadJournal(a.dir)
	if err != nil || j.State != update.Failed {
		return ""
	}

	return j.To
}

// checkOff is why Check now can't check, "" when it can.
func (a *appUpdate) checkOff() string {
	switch {
	case a.u == nil:
		return noExeText
	case errors.Is(a.u.Off(), update.ErrNotWritable):
		return notWritableText
	case a.u.Off() != nil:
		return devBuildText
	}

	return ""
}

// off is why the Updates items are greyed out, "" for none: why Check
// now can't check, or the setting can't be changed.
func (a *appUpdate) off() string {
	if off := a.checkOff(); off != "" {
		return off
	}

	if a.settings != nil {
		return a.settings.off("updates")
	}

	return noFolderText
}

// channelText is the item of channel in the menu.
func channelText(channel update.Channel) string {
	switch channel {
	case update.Unstable:
		return "Unstable: each build of main"
	case update.Releases, update.Off:
	}

	return channel.Title()
}

// items are the Updates submenu's items: the channels, one ticked, and
// Check now.
func (a *appUpdate) items() []tray.Setting {
	now, off := a.channel(), a.off()

	items := make([]tray.Setting, 0, len(update.Channels())+1)
	for _, ch := range update.Channels() {
		items = append(items, tray.Setting{
			Text: channelText(ch), Off: off, Radio: true, Checked: ch == now,
			Change: func(string) (string, error) { return a.choose(ch) },
		})
	}

	// Checking needs no settings, only an updater that runs.
	checkOff := a.checkOff()
	if checkOff == "" && now == update.Off {
		checkOff = updatesOffOff
	}

	return append(items, tray.Setting{
		Text: checkNowText, Off: checkOff, Separate: true,
		Change: func(string) (string, error) {
			a.u.CheckNow()

			return checkingText, nil
		},
	})
}

// choose saves channel, and checks it at once.
func (a *appUpdate) choose(channel update.Channel) (string, error) {
	err := a.settings.save(setting{
		name: "updates", value: channel.String(), remove: channel == update.Releases,
	})
	if err != nil {
		return "", err
	}

	if channel == update.Off {
		return "Updates off: SkyDemonConnect stays at " + a.self + ".", nil
	}

	a.u.CheckNow()

	return "Updates: " + channel.Title() + ". They install by themselves while MSFS isn't " +
		"running; checking now.", nil
}

// notice is what to tell in a balloon, "" for nothing: the journal's
// first, then the updater's.
func (a *appUpdate) notice() string {
	a.mu.Lock()
	n := a.note
	a.note = ""
	a.mu.Unlock()

	if n == "" && a.u != nil {
		n = a.u.Notice()
	}

	return n
}

// due reports whether the update is to be installed now, for the tray,
// which then quits: one is ready, of the channel now, MSFS isn't running
// and no flight may be live, MSFS didn't start this copy, which ends with
// MSFS and installs it then, see finish, and no update before is left to
// finish.
func (a *appUpdate) due() bool {
	if a.u == nil || a.c.auto || a.connected() || a.u.Staged() == nil || a.running() ||
		unfinished(a.dir) {
		return false
	}

	a.installing.Store(true)

	return true
}

// recoverAtStart finishes the update before of the copy of exe, as
// update.Recover does, before the app loads any of its files, e.g.
// SimConnect.dll, and returns what to tell, "" for nothing: that its
// files can't be put back yet, or that the journal can't be read, which
// keep updates from installing; see tell. It also reports whether this
// copy, of the new version, put the old one's exe back: it then starts
// that, see handOver, and ends.
func recoverAtStart(exe string, l *log.Logger) (string, bool) {
	dir, ok := exeDir(exe)
	if !ok {
		return "", false
	}

	return recoverJournal(dir, version, l)
}

// handOver starts exe, the old version this copy put back, with args,
// the options this copy was started with, once it let go of the
// single-instance mutex with release, and reports whether it could.
func handOver(
	exe string,
	args []string,
	start func(string, []string) (child, error),
	release func(),
	l *log.Logger,
) bool {
	l.Printf("update: the old version is back; starting it in this copy's place")
	release()

	_, err := start(exe, args)
	if err != nil {
		l.Printf("update: %v", err)

		return false
	}

	return true
}

// exeDir is the folder of exe, the app's, which the update replaces the
// files of, and whether it is known: exe is a full path.
func exeDir(exe string) (string, bool) {
	if !filepath.IsAbs(exe) {
		return "", false
	}

	return filepath.Dir(exe), true
}

// tell keeps note for the tray, before what the journal tells as it
// starts.
func (a *appUpdate) tell(note string) {
	a.mu.Lock()
	defer a.mu.Unlock()

	a.note = note
}

// recoverJournal is recoverAtStart in dir, for this copy, of version
// self.
func recoverJournal(dir, self string, l *log.Logger) (string, bool) {
	j, did, err := update.Recover(dir, self)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", false
	case j == nil:
		l.Printf("update: %v; no update is installed until it is deleted", err)

		return fmt.Sprintf(journalText, update.JournalName), false
	case did == update.Forgotten:
		l.Printf("update: the journal of an update from %s to %s forgotten: this is %s, "+
			"put in since", j.From, j.To, self)
	case did == update.Restored && self != j.From && exeBack(dir, j):
		// The new version, which runs here against the old one's files.
		l.Printf("update: %s put back the files of %s, as the update didn't work: %v", self,
			j.From, err)

		return "", true
	case j.State == update.Restoring:
		l.Printf("update: the files of %s not all back yet, as the update to %s didn't work; "+
			"tried again at the next start: %v", j.From, j.To, err)

		if !j.ToldHeld {
			j.ToldHeld = true
			logErr(update.WriteJournal(dir, j), l)

			return fmt.Sprintf(heldText, j.To), false
		}
	case err != nil:
		l.Printf("update: %v", err)
	}

	return "", false
}

// exeBack reports whether the exe of j's update, in dir, is the old
// one's again.
func exeBack(dir string, j *update.Journal) bool {
	_, err := os.Lstat(filepath.Join(dir, update.ExeName+update.OldExt))

	return slices.Contains(j.Replaced, update.ExeName) && errors.Is(err, fs.ErrNotExist)
}

// logErr logs err, unless nil.
func logErr(err error, l *log.Logger) {
	if err != nil {
		l.Printf("update: %v", err)
	}
}

// started confirms the update to this version, once the tray runs, and
// deletes the old files in the background, and keeps what to tell.
func (a *appUpdate) started() {
	if a.u == nil {
		return
	}

	j, note := confirmJournal(a.dir, a.self, a.l)

	a.mu.Lock()
	if a.note == "" {
		a.note = note
	}
	a.mu.Unlock()

	if j != nil && j.State == update.Confirmed {
		ctx := a.context()

		a.work.Go(func() { cleanupOld(ctx, a.dir, j, a.l) })
	}
}

// unfinished reports whether the journal in dir is of an update swapped
// in or being undone, which Swap won't cut short, or one that can't be
// read, which it won't either.
func unfinished(dir string) bool {
	j, err := update.ReadJournal(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return false
	}

	return err != nil || j.State == update.Pending || j.State == update.Restoring
}

// confirmJournal confirms the update to this copy, of version self, in
// dir, and returns the journal and what to tell, once, "" for nothing: of
// the update to self, or of one that failed, from self.
func confirmJournal(dir, self string, l *log.Logger) (*update.Journal, string) {
	j, confirmed, err := update.Confirm(dir, self)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, ""
	case err != nil:
		l.Printf("update: %v", err)

		return nil, ""
	case confirmed:
		l.Printf("update: %s runs, updated from %s (%s)", self, j.From, j.Channel)
	}

	note := noteOf(j, self)
	if note != "" {
		j.Told = true
		logErr(update.WriteJournal(dir, j), l)
	}

	return j, note
}

// noteOf is what to tell of j, for this copy, of version self, "" for
// nothing: told already, or of other versions. A new version that put
// the old one's files back, as the old copy couldn't, tells too.
func noteOf(j *update.Journal, self string) string {
	switch {
	case j.Told:
	case j.State == update.Confirmed && j.To == self:
		return fmt.Sprintf(updatedText, j.To, channelTitle(j.Channel))
	case j.State == update.Failed && (j.From == self || j.To == self):
		return fmt.Sprintf(failedText, j.To, j.From)
	}

	return ""
}

// channelTitle is the title of the channel named name, as the journal
// has it.
func channelTitle(name string) string {
	ch, err := update.ParseChannel(name)
	if err != nil {
		return name
	}

	return ch.Title()
}

// cleanupOld deletes the old files of j, confirmed, in dir, trying again
// every cleanupEvery, as the old copy runs for a moment still, and the
// journal once they are gone, until ctx is done, as an update is
// installed.
func cleanupOld(ctx context.Context, dir string, j *update.Journal, l *log.Logger) {
	var err error

	for try := range cleanupTries {
		if try > 0 && throttle.Sleep(ctx, cleanupEvery) != nil {
			return
		}

		err = update.Cleanup(dir, j)
		if err == nil {
			l.Printf("update: the old files of %s deleted", j.From)

			err = update.RemoveJournal(dir, j)
			if err != nil {
				l.Printf("update: %v", err)
			}

			return
		}
	}

	l.Printf("update: the old files of %s are left, deleted at the next start: %v", j.From, err)
}

// finish installs the update ready, once the tray ended and the feed
// stopped: when the tray quit for it, starting the new version as this
// copy was started; or as a copy MSFS started ends, MSFS closed, through
// the new version's -finish-update, so that MSFS starts it next time.
// Nothing is installed as Windows ends the session. closeLog closes the
// log, which the new version opens, and reopen appends to it again,
// should the update fail. It reports whether it closed the log.
func (a *appUpdate) finish(closeLog func(), reopen func() *log.Logger) bool {
	if a.u == nil {
		return false
	}

	a.stopChecks()

	// As Windows ends the session, nothing is started, nor installed.
	restart := a.installing.Load()
	if a.ended.Load() || (!restart && !a.c.auto) {
		return false
	}

	s := a.u.Staged()

	switch {
	case restart:
		a.restart(s, closeLog, reopen)

		return true
	case s == nil:
		return false
	case !gone(a.running, a.exitWait(), msfsExitPoll, nil):
		a.l.Printf("update: MSFS still runs, so %s is installed later", s.Version)

		return false
	}

	a.install(s, false, closeLog, reopen)

	return true
}

// restart installs s, for a copy started by hand whose tray quit for it,
// and starts the new version; or, if there is none to install any more,
// e.g. as the channel changed in the settings file, or MSFS started
// meanwhile, starts this one again: it waits for the next time.
func (a *appUpdate) restart(s *update.Staged, closeLog func(), reopen func() *log.Logger) {
	running := a.running()
	if s != nil && !running {
		a.install(s, true, closeLog, reopen)

		return
	}

	a.l.Printf("update: none to install now, MSFS running %v; starting again", running)
	closeLog()
	a.release()
	a.startAgain(reopen)
}

// exitWait is how long a copy MSFS started waits, as it ends, for MSFS
// to be gone: msfsExitWait as MSFS closed, which takes a moment; none
// after a Quit, while MSFS runs.
func (a *appUpdate) exitWait() time.Duration {
	if a.msfsClosed != nil && a.msfsClosed() {
		return msfsExitWait
	}

	return 0
}

// startAgain starts this copy's exe again, as it was started.
func (a *appUpdate) startAgain(reopen func() *log.Logger) {
	_, err := a.start(a.exe, a.c.args)
	if err != nil {
		reopen().Printf("update: %v", err)
	}
}

// install swaps in s, starts it, and waits for it to confirm that it
// runs; otherwise it puts the old files back, and, with restart, starts
// this version again.
func (a *appUpdate) install(
	s *update.Staged,
	restart bool,
	closeLog func(),
	reopen func() *log.Logger,
) {
	j := &update.Journal{From: a.self, To: s.Version.String(), Channel: s.Channel.String()}

	err := a.swap(a.dir, s.Dir, s.Files, j)
	if err != nil {
		a.swapFailed(s, j, err)

		if restart {
			closeLog()
			a.release()
			a.startAgain(reopen)
		}

		return
	}

	args := a.c.args
	if !restart {
		args = finishArgs(a.c)
	}

	a.l.Printf("update: swapped in %s: replaced %s, added %s, the old files kept with %s "+
		"until it runs; starting %s %s", s.Version, listText(j.Replaced), listText(j.Added),
		update.OldExt, a.exe, strings.Join(args, " "))
	closeLog()
	a.release()

	err = a.watch(args)
	if err != nil {
		a.watchFailed(s, j, err, restart, reopen)
	}
}

// watchFailed undoes the update of s, of j, whose new version didn't
// confirm it, with err, and starts this version again, with restart:
// unless the new version confirmed it after all, or another copy started
// meanwhile, which settles it itself.
func (a *appUpdate) watchFailed(
	s *update.Staged,
	j *update.Journal,
	err error,
	restart bool,
	reopen func() *log.Logger,
) {
	switch {
	case errors.Is(err, errConfirmedLate):
		// It stays, but doesn't run: started anew, as it was.
		reopen().Printf("update: %s %v", s.Version, err)

		if restart {
			a.startAgain(reopen)
		}

		return
	case !a.retake():
		// A copy started meanwhile, the new version, as the files are,
		// which settles the journal itself: it confirms or undoes it.
		reopen().Printf("update: %s %v; another copy started meanwhile and settles it", s.Version,
			err)

		return
	}

	err = errors.Join(err, a.undo(j))

	if j.State == update.Restoring {
		reopen().Printf("update: %s not all back yet, as %s %v; the next start puts back the "+
			"rest", a.self, s.Version, err)
	} else {
		reopen().Printf("update: %s back, as %s %v", a.self, s.Version, err)
	}

	if restart {
		a.release()
		a.startAgain(reopen)
	}
}

// swapFailed logs, and undoes, a swap of s, of j, that failed with err.
func (a *appUpdate) swapFailed(s *update.Staged, j *update.Journal, err error) {
	if j.State == update.Restoring {
		err = errors.Join(err, a.undo(j))
	}

	switch j.State {
	case update.Failed:
		a.l.Printf("update: couldn't swap in %s, so %s stays, and %s isn't tried again: %v",
			s.Version, a.self, s.Version, err)
	case update.Restoring:
		a.l.Printf("update: couldn't swap in %s, and the files of %s aren't all back yet; "+
			"the next start puts back the rest: %v", s.Version, a.self, err)
	case update.Pending, update.Confirmed, "":
		a.l.Printf("update: %s waits: %v", s.Version, err)
	}
}

// undo puts the old files of j back, see update.Restore, trying again
// for a while, as the new copy may hold them for a moment as it ends:
// the journal then says Failed, the version not tried again, or else
// Restoring, for a later start to finish.
func (a *appUpdate) undo(j *update.Journal) error {
	var err error

	for try := range restoreTries {
		if try > 0 {
			time.Sleep(restoreEvery)
		}

		err = update.Restore(a.dir, j)
		if err == nil {
			break
		}
	}

	return err
}

// finishArgs are the options of the new version's -finish-update, of
// the copy c: -no-route keeps the plugin as it is.
func finishArgs(c *config) []string {
	args := []string{"-finish-update"}
	if c.noRoute {
		args = append(args, "-no-route")
	}

	return args
}

// watch starts the new version with args and waits until it confirmed
// the update, or ended, or confirmWait passed, when it is ended.
func (a *appUpdate) watch(args []string) error {
	p, err := a.start(a.exe, args)
	if err != nil {
		return err
	}

	deadline := time.NewTimer(confirmWait)
	defer deadline.Stop()

	tick := time.NewTicker(confirmPoll)
	defer tick.Stop()

	for {
		var ended, late bool

		select {
		case <-p.Done():
			ended = true
		case <-tick.C:
		case <-deadline.C:
			late = true
		}

		switch {
		case confirmed(a.dir):
			return nil
		case ended:
			return errEnded
		case late:
			err = kill(p)

			// It may have confirmed just before it ended.
			if confirmed(a.dir) {
				return errConfirmedLate
			}

			return errors.Join(errNotRun, err)
		}
	}
}

// kill ends p, and waits for it to be gone, killWait at most.
func kill(p child) error {
	err := p.Kill()

	select {
	case <-p.Done():
	case <-time.After(killWait):
	}

	if err != nil {
		return fmt.Errorf("end it: %w", err)
	}

	return nil
}

// confirmed reports whether the update's journal in dir is no longer
// pending: the new version confirmed it.
func confirmed(dir string) bool {
	j, err := update.ReadJournal(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return true
	}

	return err == nil && j.State != update.Pending
}

// finishUpdate is -finish-update: the new version, started by the old as
// it ended with MSFS, updates the plugin, unless -no-route, while MSFS
// is closed, and confirms the update, logging to the log of dirs the old
// one wrote. It shows nothing.
func finishUpdate(c *config, exe string, plugin func(*log.Logger), dirs ...string) int {
	l, closeLog := appendLog(dirs...)
	defer closeLog()

	dir := filepath.Dir(exe)

	j, err := update.ReadJournal(dir)
	if err == nil && (j.State != update.Pending || j.To != version) {
		err = fmt.Errorf("%w: the journal is %s, to %s", errNoUpdate, j.State, j.To)
	}

	if err != nil {
		l.Printf("update: %s -finish-update: %v", version, err)

		return exitError
	}

	// Confirmed first: the old copy waits for that, and a slow update of
	// the plugin mustn't make it give up.
	j.State = update.Confirmed

	err = update.WriteJournal(dir, j)
	if err != nil {
		l.Printf("update: %v", err)

		return exitError
	}

	l.Printf("update: %s confirmed, updated from %s; MSFS starts it next time", version,
		j.From)

	if !c.noRoute {
		plugin(l)
	}

	return 0
}
