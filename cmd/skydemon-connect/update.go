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
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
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
// it runs; otherwise it puts its own files back. An update not installed
// as the copy ends, e.g. as MSFS still runs, stays downloaded: a check
// after the next start that offers it again takes it, checked anew,
// without downloading it again, see update.Updater.Run.

const (
	// confirmWait is how long the old copy waits for the new one to
	// confirm that it runs: its tray's start, or the plugin's update of
	// -finish-update. confirmPoll is how often it looks, and killWait how
	// long it waits for a new copy it ended to be gone.
	confirmWait = time.Minute
	confirmPoll = 250 * time.Millisecond
	killWait    = 5 * time.Second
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
	renamedText     = "its program file isn't named " + update.ExeName
	checkNowText    = "Check now"
	checkingText    = "Checking for updates…"
	updatesOffOff   = "updates are off"
	// updatedText is told by the first tray of the new version: the
	// version and the channel.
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
)

var (
	errEnded  = errors.New("ended before it ran")
	errNotRun = errors.New("didn't run within a minute")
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
	// u is the updater, nil without the exe's path or with an exe of
	// another name, and unusable why, see updaterOff.
	u        *update.Updater
	unusable string
	c        *config
	settings *liveSettings
	l        *log.Logger
	// self is this copy's version, exe its exe, dir the exe's folder, and
	// logPath its log, which the journal names for -finish-update.
	self, exe, dir, logPath string
	// running reports whether MSFS runs, connected whether a session
	// with it is up, or the demo flies: a flight may be live. msfsClosed
	// reports whether the app ends as MSFS closed; nil never.
	running, connected, msfsClosed func() bool
	// start starts a copy of the exe, release lets go of the
	// single-instance mutex for it, retake takes it again, reporting
	// whether it could, as no other copy holds it, owner is this process,
	// for the journal, and swap is update.Swap: the real ones, or a
	// test's.
	start   func(exe string, args []string) (child, error)
	release func()
	retake  func() bool
	owner   func() update.Owner
	swap    func(dir, staging string, files []string, j *update.Journal) error
	// keys are a test's, nil for the app's own, see update.Config.
	keys *update.Keys
	// installing: the tray quit to install the update; ended: Windows
	// ends the session, when nothing is installed.
	installing, ended atomic.Bool
	// stop ends the checks and the cleanup of the update before, and
	// work is done once they ended.
	stop context.CancelFunc
	work sync.WaitGroup

	mu  sync.Mutex
	ctx context.Context //nolint:containedctx // the checks', until stopChecks
	// notes are what to tell in balloons, the first first: of the last
	// run, of the journal, e.g. of the update just installed.
	notes []string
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
	exe = longExe(exe)
	a := &appUpdate{
		c: c, settings: s, l: l, self: version, exe: exe, dir: filepath.Dir(exe),
		running: msfsRunning, connected: connected, start: startChild, release: releaseInstance,
		retake: retakeInstance, owner: selfOwner, swap: update.Swap,
	}

	a.unusable = updaterOff(exe, a.self)
	if a.unusable == "" {
		a.u = a.updater(update.NewClient(userAgent()))
	}

	return a
}

// longExe is exe by its long name, as os.Executable may give the short
// one, e.g. SKYDEM~1.EXE: the new exe the swap puts there may not get
// the old one's short name, and is started by exe. Only the updates take
// it; exe.xml keeps the path the copy was started by.
func longExe(exe string) string {
	if _, ok := exeDir(exe); !ok {
		return exe
	}

	long, _ := longName(exe)

	return long
}

// updaterOff is why the copy of exe, by its long name, see longExe, of
// version self, can't update, "" when it can: its path is unknown, or it
// was renamed. The zip installs update.ExeName, and the old copy starts
// the new one by its own path to confirm it: a renamed exe would start
// itself again, the old version, so each update would be put back as
// one that didn't start. A development build, which never updates, says
// so instead, see checkOff.
func updaterOff(exe, self string) string {
	if _, ok := exeDir(exe); !ok {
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

// updater is the updater of a, asking source.
func (a *appUpdate) updater(source update.Source) *update.Updater {
	return update.New(&update.Config{
		Source: source, Log: a.l, Channel: a.channel, Skip: a.skip,
		Version: a.self, Dir: a.dir, Keys: a.keys,
	})
}

// run starts the checks, until stopChecks.
func (a *appUpdate) run() {
	if a.u == nil {
		a.l.Printf("update: off: %s", a.unusable)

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

// skip is the version the journal keeps from installing now, and why, ""
// for none: one that didn't start before, or couldn't be put in place
// lately, see update.Journal.Skip.
func (a *appUpdate) skip() (string, string) {
	j, err := update.ReadJournal(a.dir)
	if err != nil {
		return "", ""
	}

	return j.Skip(time.Now())
}

// checkOff is why Check now can't check, "" when it can.
func (a *appUpdate) checkOff() string {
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
	err := a.settings.save(settingsfile.Setting{
		Name: "updates", Value: channel.String(), Remove: channel == update.Releases,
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

// notice is what to tell in a balloon, "" for nothing: the notes kept
// first, then the updater's.
func (a *appUpdate) notice() string {
	a.mu.Lock()

	var n string
	if len(a.notes) > 0 {
		n, a.notes = a.notes[0], a.notes[1:]
	}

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
		update.Unfinished(a.dir) {
		return false
	}

	a.installing.Store(true)

	return true
}

// atStart is what a start does once recoverAtStart looked at the
// journal.
type atStart int

const (
	// goOn starts as usual.
	goOn atStart = iota
	// handBack starts the old version, whose files this copy, of the new
	// one, put back, in its place, see handOver.
	handBack
	// giveWay ends this copy at once: another copy installs an update
	// right now, whose new version is to start.
	giveWay
)

// recoverAtStart finishes the update before of the copy of exe, as
// update.Recover does, before the app loads any of its files, e.g.
// SimConnect.dll, and returns what to tell, "" for nothing: that its
// files can't be put back yet, or that the journal can't be read, which
// keep updates from installing; see tell. It also says whether to go on,
// hand back to the old version, or give way to a new one.
func recoverAtStart(exe string, l *log.Logger) (string, atStart) {
	dir, ok := exeDir(exe)
	if !ok {
		return "", goOn
	}

	return recoverJournal(dir, version, processAlive, l)
}

// handOver starts exe, the old version this copy put back, with args,
// the options this copy was started with, once it let go of the
// single-instance mutex, and of its log, with release, and returns why
// it couldn't: the caller logs that, as the log may be closed.
func handOver(
	exe string,
	args []string,
	start func(string, []string) (child, error),
	release func(),
	l *log.Logger,
) error {
	l.Printf("update: the old version is back; starting it in this copy's place")
	release()

	_, err := start(exe, args)

	return err
}

// endedCleanly notes, for the copy of exe, that its start ended on its
// own before its tray, e.g. on an error of its settings, see
// update.EndedCleanly: that doesn't count toward putting the old version
// back, as a crash does.
func endedCleanly(exe string, l *log.Logger) {
	dir, ok := exeDir(exe)
	if !ok {
		return
	}

	took, err := update.EndedCleanly(dir, version)
	logErr(err, l)

	if took {
		l.Printf("update: this start of %s ended on an error of its own; it doesn't count "+
			"toward putting the old version back", version)
	}
}

// exeDir is the folder of exe, the app's, which the update replaces the
// files of, and whether it is known: exe is a full path.
func exeDir(exe string) (string, bool) {
	if !filepath.IsAbs(exe) {
		return "", false
	}

	return filepath.Dir(exe), true
}

// tell keeps note for a balloon, unless "", after those kept before.
func (a *appUpdate) tell(note string) {
	if note == "" {
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()

	a.notes = append(a.notes, note)
}

// recoverJournal is recoverAtStart in dir, for this copy, of version
// self, with alive telling whether an update's installer still runs.
func recoverJournal(
	dir, self string,
	alive func(update.Owner) bool,
	l *log.Logger,
) (string, atStart) {
	j, did, err := update.Recover(dir, self, alive)

	switch did {
	case update.Unreadable:
		l.Printf("update: %v; no update is installed until it is deleted", err)

		return fmt.Sprintf(journalText, update.JournalName), goOn
	case update.Installing:
		l.Printf("update: process %d installs %s right now; this copy ends for it",
			j.Installer.PID, j.To)

		return "", giveWay
	case update.HandOver:
		// The new version, which runs here against the old one's files.
		l.Printf("update: %s put back the files of %s, as the update didn't work: %v", self,
			j.From, err)

		return "", handBack
	case update.Held, update.StillHeld:
		l.Printf("update: the files of %s not all back yet, as the update to %s didn't work; "+
			"tried again at the next start: %v", j.From, j.To, err)

		if did == update.Held {
			return fmt.Sprintf(heldText, j.To), goOn
		}
	case update.Nothing, update.Forgotten, update.Restored, update.Updated, update.NotRun,
		update.NotSwapped, update.CutShort:
		logRecovered(j, did, self, err, l)
	}

	return "", goOn
}

// logRecovered logs the outcome of update.Recover, did, and its error,
// at the start of version self, but for one recoverJournal tells of.
func logRecovered(j *update.Journal, did update.Outcome, self string, err error, l *log.Logger) {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return
	case did == update.Forgotten:
		l.Printf("update: the journal of an update from %s to %s forgotten: this is %s, "+
			"put in since", j.From, j.To, self)
	case did == update.Restored:
		l.Printf("update: the files of %s put back, as the update to %s was cut short", j.From,
			j.To)
	case j != nil && j.To == self && j.Starts > 0:
		l.Printf("update: start %d of %s since the update from %s, which its tray confirms",
			j.Starts, self, j.From)
	}

	logErr(err, l)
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

	j, note := confirmJournal(a.dir, a.self, a.logPath, a.l)
	a.tell(note)

	if j != nil && j.State == update.Confirmed {
		ctx := a.context()

		a.work.Go(func() { cleanupOld(ctx, a.dir, j, a.l) })
	}
}

// confirmJournal confirms the update to this copy, of version self, in
// dir, see update.Started, and returns the journal and what to tell,
// once, "" for nothing, naming the logs next to logPath, this copy's.
func confirmJournal(dir, self, logPath string, l *log.Logger) (*update.Journal, string) {
	j, did, err := update.Started(dir, self)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, ""
	case j == nil:
		logErr(err, l)

		return nil, ""
	}

	logErr(err, l)

	switch did {
	case update.Updated:
		l.Printf("update: %s runs, updated from %s (%s)", self, j.From, j.Channel)

		return j, fmt.Sprintf(updatedText, j.To, channelTitle(j.Channel))
	case update.NotRun:
		return j, fmt.Sprintf(failedText, j.To, j.From, logOf(j, logPath))
	case update.NotSwapped:
		return j, fmt.Sprintf(retryText, j.To, j.From, logOf(j, logPath))
	case update.CutShort:
		return j, fmt.Sprintf(cutText, j.To, j.From)
	case update.Nothing, update.Forgotten, update.Unreadable, update.Installing,
		update.Restored, update.HandOver, update.Held, update.StillHeld:
	}

	return j, ""
}

// logOf is the name of the log that says why j's update failed: of one
// undone after starts of its new version that didn't get as far as its
// tray, the crash log, if one was kept then, next to logPath, this
// copy's log, as the log before is of the short start that put the old
// version back; else the one before of the copy that started anew
// since, or the installer's own, as the main log was busy.
func logOf(j *update.Journal, logPath string) string {
	if j.Starts > 0 && logPath != "" {
		info, err := os.Stat(filepath.Join(filepath.Dir(logPath), logfile.Crash))
		if err == nil && !info.ModTime().Before(j.At.Add(-time.Minute)) {
			return logfile.Crash
		}
	}

	if name := filepath.Base(j.Log); j.Log != "" && !strings.EqualFold(name, logfile.Name) {
		return name
	}

	return logfile.Previous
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

// cleanupOld deletes the old files of j, confirmed, in dir, see
// update.Tidy, until ctx is done, as an update is installed.
func cleanupOld(ctx context.Context, dir string, j *update.Journal, l *log.Logger) {
	err := update.Tidy(ctx, dir, j)

	switch {
	case err == nil:
		l.Printf("update: the old files of %s deleted", j.From)
	case ctx.Err() != nil:
	default:
		l.Printf("update: the old files of %s are left, deleted at the next start: %v", j.From,
			err)
	}
}

// handOff is the log of a copy that installs an update: closed before
// the new version starts, which opens it anew, and opened again to add
// to, should the update fail, and closed once more before this version
// starts again, or as the copy ends.
type handOff struct {
	shut   func()
	reopen func() (*log.Logger, func())
	l      *log.Logger
	done   func()
}

// again is a logger to the log, opened again once.
func (h *handOff) again() *log.Logger {
	if h.l == nil {
		h.l, h.done = h.reopen()
	}

	return h.l
}

// close closes the log opened again, if it is.
func (h *handOff) close() {
	if h.done != nil {
		h.done()
	}

	h.l, h.done = nil, nil
}

// finish installs the update ready, once the tray ended and the feed
// stopped: when the tray quit for it, starting the new version as this
// copy was started; or as a copy MSFS started ends, MSFS closed, through
// the new version's -finish-update, so that MSFS starts it next time.
// Nothing is installed as Windows ends the session; an update not
// installed stays for the next start. closeLog closes the
// log, which the new version opens, and reopen appends to it again,
// should the update fail, and returns how to close it again. It reports
// whether it closed the log.
func (a *appUpdate) finish(closeLog func(), reopen func() (*log.Logger, func())) bool {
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
	h := &handOff{shut: closeLog, reopen: reopen}

	defer h.close()

	switch {
	case restart:
		a.restart(s, h)

		return true
	case s == nil:
		return false
	case !gone(a.running, a.exitWait(), msfsExitPoll, nil):
		a.l.Printf("update: MSFS still runs, so %s is installed later: it stays downloaded for "+
			"the next start", s.Version)

		return false
	}

	a.install(s, false, h)

	return true
}

// restart installs s, for a copy started by hand whose tray quit for it,
// and starts the new version; or, if there is none to install any more,
// e.g. as the channel changed in the settings file, or MSFS started
// meanwhile, starts this one again: it waits for the next time.
func (a *appUpdate) restart(s *update.Staged, h *handOff) {
	running := a.running()
	if s != nil && !running {
		a.install(s, true, h)

		return
	}

	a.l.Printf("update: none to install now, MSFS running %v; starting again", running)
	h.shut()
	a.release()
	a.startAgain(h)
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

// startAgain starts this copy's exe again, as it was started, with the
// log closed, which the copy started opens.
func (a *appUpdate) startAgain(h *handOff) {
	h.close()

	_, err := a.start(a.exe, a.c.args)
	if err != nil {
		h.again().Printf("update: start again: %v", err)
	}
}

// install swaps in s, starts it, and waits for it to confirm that it
// runs; otherwise it puts the old files back, and, with restart, starts
// this version again.
func (a *appUpdate) install(s *update.Staged, restart bool, h *handOff) {
	j := &update.Journal{
		From: a.self, To: s.Version.String(), Channel: s.Channel.String(), Installer: a.owner(),
		Log: a.logPath,
	}

	err := a.swap(a.dir, s.Dir, s.Files, j)
	if err != nil {
		a.swapFailed(s, j, err)

		if restart {
			h.shut()
			a.release()
			a.startAgain(h)
		}

		return
	}

	args := a.c.args
	if !restart {
		args = finishArgs(a.c)
	}

	a.l.Printf("update: swapped in %s: replaced %s, added %s, removed %s, the old files kept "+
		"with %s until it runs; starting %s %s", s.Version, listText(j.Replaced),
		listText(j.Added), listText(j.Removed), update.OldExt, a.exe, strings.Join(args, " "))
	h.shut()
	a.release()

	err = a.watch(args, j.To)
	if err != nil {
		a.watchFailed(s, j, err, restart, h)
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
	h *handOff,
) {
	switch {
	case errors.Is(err, errConfirmedLate):
		// It stays, but doesn't run: started anew, as it was.
		h.again().Printf("update: %s %v", s.Version, err)

		if restart {
			a.startAgain(h)
		}

		return
	case !a.retake():
		// A copy started meanwhile holds the mutex: the new version, as
		// the files are, which confirms the update or, after its starts
		// failed, undoes it; or another copy of this one, which gives way
		// while this process runs, and puts the old files back at the
		// next start once it ended.
		h.again().Printf("update: %s %v; another copy started meanwhile and settles it",
			s.Version, err)

		return
	}

	err = errors.Join(err, a.undo(j))

	if j.State == update.Restoring {
		h.again().Printf("update: %s not all back yet, as %s %v; the next start puts back the "+
			"rest", a.self, s.Version, err)
	} else {
		h.again().Printf("update: %s back, as %s %v", a.self, s.Version, err)
	}

	if restart {
		a.release()
		a.startAgain(h)
	}
}

// swapFailed logs, and undoes, a swap of s, of j, that failed with err.
func (a *appUpdate) swapFailed(s *update.Staged, j *update.Journal, err error) {
	if j.State == update.Restoring {
		err = errors.Join(err, a.undo(j))
	}

	switch j.State {
	case update.Failed:
		next, why := j.Skip(time.Now())
		if next == "" {
			why = "is tried again"
		}

		a.l.Printf("update: couldn't swap in %s, so %s stays, and %s %s: %v", s.Version,
			a.self, s.Version, why, err)
	case update.Restoring:
		a.l.Printf("update: couldn't swap in %s, and the files of %s aren't all back yet; "+
			"the next start puts back the rest: %v", s.Version, a.self, err)
	case update.Pending, update.Provisional, update.Confirmed, update.Done, "":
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
// the update to version want, or ended, or confirmWait passed, when it
// is ended.
func (a *appUpdate) watch(args []string, want string) error {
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
		case update.Ran(a.dir, want):
			return nil
		case ended:
			return errEnded
		case late:
			err = kill(p)

			// It may have confirmed just before it ended.
			if update.Ran(a.dir, want) {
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

// finishUpdate is -finish-update: the new version, started by the old as
// it ended with MSFS, confirms the update for now, see
// update.ConfirmFinish, and updates the plugin, unless -no-route, while
// MSFS is closed, logging to the log the old one wrote, as the journal
// names it, or else to that of dirs. It shows nothing. The update is
// confirmed for good by the first start that gets as far as its tray,
// and undone after a few that don't.
func finishUpdate(c *config, exe string, plugin func(*log.Logger), dirs ...string) int {
	dir := filepath.Dir(exe)
	j, readErr := update.ReadJournal(dir)

	path := ""
	if readErr == nil {
		path = j.Log
	}

	l, closeLog := logfile.AppendIn(path, dirs...)
	defer closeLog()

	// Confirmed first: the old copy waits for that, and a slow update of
	// the plugin mustn't make it give up.
	j, err := update.ConfirmFinish(dir, version)
	if err != nil {
		l.Printf("update: %s -finish-update: %v", version, err)

		return exitError
	}

	l.Printf("update: %s ran, updated from %s; MSFS starts it next time, which confirms it",
		version, j.From)

	if !c.noRoute {
		plugin(l)
	}

	return 0
}
