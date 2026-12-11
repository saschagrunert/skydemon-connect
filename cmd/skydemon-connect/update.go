package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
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

// Update texts.
const (
	devBuildText    = "development build"
	notWritableText = "its folder can't be written to"
	noExeText       = "can't find its own program file"
	renamedText     = "its program file isn't named " + update.ExeName
	checkingText    = "Checking for updates…"
	updatesOffOff   = "updates are off"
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
)

// updateNote is what the updates tell of themselves: text, and page, the
// page a click on it opens, "" for none, e.g. the release's.
type updateNote struct {
	text, page string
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
	// msfsGone reports whether the routes' end saw MSFS gone already, see
	// updateAtEnd, nil for never: finish doesn't wait for it again.
	msfsGone func() bool
	// start starts a copy of the exe, release lets go of the
	// single-instance mutex for it, retake takes it again, nil if it
	// could, see retakeInstance, owner is this process, for the journal,
	// or why it can't tell, and swap is update.SwapStaged: the real ones,
	// or a test's.
	start   func(exe string, args []string) (update.Child, error)
	release func()
	retake  func() error
	owner   func() (update.Owner, error)
	swap    func(dir string, s *update.Staged, j *update.Journal) error
	// keys are a test's, nil for the app's own, see update.Config.
	keys *update.Keys
	// open opens a page in the browser: openBrowser, or a test's.
	open func(url string) error
	// installing: the tray quit to install the update; ended: Windows
	// ends the session, when nothing is installed, see endSession;
	// noOwner: owner failed, which is logged once.
	installing, ended, noOwner atomic.Bool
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
		endedCh:   make(chan struct{}),
		c:         c,
		settings:  s,
		l:         l,
		self:      version,
		exe:       exe,
		dir:       filepath.Dir(exe),
		running:   msfsRunning,
		connected: connected,
		start:     update.StartChild,
		release:   releaseInstance,
		retake:    retakeInstance,
		owner:     selfOwner,
		swap:      update.SwapStaged,
		open:      openBrowser,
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
		// A copy MSFS started installs only as MSFS closes: no hurry
		// while MSFS starts.
		Later: a.c.auto,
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

// checksWait is how long stopChecks waits for the checks and the cleanup
// to end, which they do at once, as a rule, once told: within what
// instanceWait leaves over routesWait, less a moment to close and log,
// so that a copy MSFS started again meanwhile still finds this one gone.
const checksWait = instanceWait - routesWait - time.Second

// stopChecks ends the checks and the cleanup, and waits for them, for up
// to checksWait, so that nothing is downloaded, extracted or deleted
// while the update is installed, and reports whether they ended: if not,
// e.g. in a driver's write, nothing is installed.
func (a *appUpdate) stopChecks() bool {
	a.context()
	a.stop()

	return waitFor(&a.work, checksWait, a.endedCh, "update's checks", a.l)
}

// endSession notes that Windows ends the session, see ended, and
// reports whether it is the first to.
func (a *appUpdate) endSession() bool {
	first := a.ended.CompareAndSwap(false, true)
	a.endedOnce.Do(func() { close(a.endedCh) })

	return first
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

// off is why the settings window's Channel choice is greyed out, ""
// for none: why Check for updates now can't check, or the setting can't
// be changed, as values, the settings the window read, tell, see
// liveSettings.off.
func (a *appUpdate) off(values map[string]string) string {
	if off := a.checkOff(); off != "" {
		return off
	}

	if a.settings != nil {
		return a.settings.off(optUpdates, values)
	}

	return noFolderText
}

// checkUpdates is Check for updates now, greyed out while it can't check,
// or the updates are off.
func (a *appUpdate) checkUpdates() tray.Command {
	off := a.checkOff()
	if off == "" && a.channel() == update.Off {
		off = updatesOffOff
	}

	return tray.Command{Off: off, Run: func() string {
		a.u.CheckNow()

		return checkingText
	}}
}

// next is what the updates tell, nil for nothing, see noticeHub: the
// notes kept first, then the updater's, a reply where it answers Check
// for updates now; then, while MSFS runs, of a version a check not asked
// for downloaded, see downloadedText, for the EFB app only. All but the
// reply may greet, see notice.greets.
func (a *appUpdate) next() *notice {
	a.mu.Lock()

	var note *updateNote
	if len(a.notes) > 0 {
		note = &a.notes[0]
		a.notes = a.notes[1:]
	}

	a.mu.Unlock()

	switch {
	case note != nil:
		return &notice{
			title: tray.UpdatesTitle, text: note.text, show: a.opening(note.page),
			page: note.page, greets: true,
		}
	case a.u == nil:
		return nil
	}

	if text, asked := a.u.TakeNotice(); text != "" {
		return &notice{
			key: "update", title: tray.UpdatesTitle, text: text, reply: asked, greets: true,
		}
	}

	return a.downloadedNotice()
}

// downloadedNotice is the notice of the version a check not asked for
// downloaded, see downloadedText, once for each, nil for none, or while
// MSFS isn't running: stale once that version isn't the one to install,
// e.g. installed, or the channel changed.
func (a *appUpdate) downloadedNotice() *notice {
	v := a.u.Downloaded()
	if v == "" || !a.running() {
		return nil
	}

	a.mu.Lock()
	told := a.downloaded == v
	a.downloaded = v
	a.mu.Unlock()

	if told {
		return nil
	}

	return &notice{
		key: "update", title: tray.UpdatesTitle, text: fmt.Sprintf(downloadedText, v),
		efbOnly: true,
		stale: func() bool {
			s := a.u.Staged()

			return s == nil || s.Version.String() != v
		},
	}
}

// opening is what opens page in the browser, nil for "".
func (a *appUpdate) opening(page string) func() error { return openingPage(a.open, page) }

// due reports whether the update is to be installed now, for the tray,
// which then quits: one is ready, of the channel now, MSFS isn't running
// and no flight may be live, MSFS didn't start this copy, which ends with
// MSFS and installs it then, see finish, and no update before is left to
// finish. Nor while this copy can't tell when it started, which the
// install needs, see update.Installer.Install: the tray would quit and
// start again each minute.
func (a *appUpdate) due() bool {
	if a.u == nil || a.c.auto || a.connected() || a.u.Staged() == nil || a.running() ||
		update.Unfinished(a.dir) {
		return false
	}

	_, err := a.owner()
	if err != nil {
		if !a.noOwner.Swap(true) {
			a.l.Printf("update: not installed, as this copy can't tell %v", err)
		}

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
	start func(string, []string) (update.Child, error),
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

// tell keeps note to tell, unless "", after those kept before.
func (a *appUpdate) tell(note string) { a.tellNote(updateNote{text: note, page: ""}) }

// tellNote keeps note to tell, unless its text is "", after those kept
// before.
func (a *appUpdate) tellNote(note updateNote) {
	if note.text == "" {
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
	case update.Nothing, update.Forgotten, update.Restored:
		logRecovered(j, did, self, err, l)
	}

	return "", goOn
}

// logRecovered logs the outcome of update.Recover, did, and its error,
// at the start of version self, but for one recoverJournal tells of.
func logRecovered(
	j *update.Journal,
	did update.RecoverOutcome,
	self string,
	err error,
	l *log.Logger,
) {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return
	case did == update.Forgotten:
		l.Printf("update: the journal of an update from %s to %s forgotten: this is %s, "+
			"put in since", j.From, j.To, self)
	case did == update.Restored:
		l.Printf("update: the files of %s put back, as the update to %s was cut short or "+
			"failed", j.From, j.To)
	case j != nil && j.To == self && j.Starts > 0 &&
		(j.State == update.Pending || j.State == update.Provisional):
		// Counted until its tray confirms it; once confirmed, Starts
		// stays as it was.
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
	a.tellNote(note)

	if j != nil && j.State == update.Confirmed {
		ctx := a.context()

		a.work.Go(func() { cleanupOld(ctx, a.dir, j, a.l) })
	}
}

// confirmJournal confirms the update to this copy, of version self, in
// dir, see update.Started, and returns the journal and what to tell,
// once, of no text for nothing, naming the logs next to logPath, this
// copy's: of the update just installed, with the page of its release.
func confirmJournal(dir, self, logPath string, l *log.Logger) (*update.Journal, updateNote) {
	var none updateNote

	j, did, err := update.Started(dir, self)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, none
	case j == nil:
		logErr(err, l)

		return nil, none
	}

	logErr(err, l)

	switch did {
	case update.Updated:
		l.Printf("update: %s runs, updated from %s (%s)", self, j.From, j.Channel)

		return j, updateNote{
			text: fmt.Sprintf(updatedText, j.To, channelTitle(j.Channel)),
			page: update.ReleasePage(j.To, j.Channel),
		}
	case update.NotRun:
		return j, updateNote{text: fmt.Sprintf(failedText, j.To, j.From, logOf(j, logPath))}
	case update.NotSwapped:
		return j, updateNote{text: fmt.Sprintf(retryText, j.To, j.From, logOf(j, logPath))}
	case update.CutShort:
		return j, updateNote{text: fmt.Sprintf(cutText, j.To, j.From)}
	case update.NothingToTell:
	}

	return j, none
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

// finish installs the update ready, once the tray ended and the feed
// stopped: when the tray quit for it, starting the new version as this
// copy was started; or as a copy MSFS started ends, MSFS closed, through
// the new version's -finish-update, so that MSFS starts it next time.
// Nothing is installed as Windows ends the session; an update not
// installed stays for the next start. closeLog closes the log, which
// the new version opens, and reopen appends to it again, should the
// update fail, and returns how to close it again. It reports whether it
// went on to install or to start again, which closes the log, but for
// the install of a copy MSFS started whose swap failed, or didn't begin,
// see update.Installer.Install, which leaves the log open.
func (a *appUpdate) finish(closeLog func(), reopen func() (*log.Logger, func())) bool {
	if a.u == nil {
		return false
	}

	stopped := a.stopChecks()

	// As Windows ends the session, nothing is started, nor installed.
	restart := a.installing.Load()
	if a.ended.Load() || (!restart && !a.c.auto) {
		return false
	}

	s := a.u.Staged()
	if !stopped {
		// Still running, they may change its files: the copy started by
		// hand starts again, as without one to install.
		s = nil
	}

	h := &update.HandOff{Shut: closeLog, Reopen: reopen}

	defer h.Close()

	switch {
	case restart:
		a.restart(s, h)

		return true
	case s == nil:
		return false
	}

	msfsGone := gone(a.running, a.exitWait(), msfsExitPoll, a.endedCh)

	switch {
	case a.ended.Load():
		// Windows ends the session, which stopped the wait for MSFS.
		return false
	case !msfsGone:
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
func (a *appUpdate) restart(s *update.Staged, h *update.HandOff) {
	running := a.running()
	if s != nil && !running {
		a.install(s, true, h)

		return
	}

	a.l.Printf("update: none to install now, MSFS running %v; starting again", running)
	h.Shut()
	a.release()
	a.startAgain(h)
}

// exitWait is how long a copy MSFS started waits, as it ends, for MSFS
// to be gone: msfsExitWait as MSFS closed, which takes a moment; none
// after a Quit, while MSFS runs, nor once the routes' end saw it gone
// already, as it then updated the plugin, for up to pluginInstallWait:
// MSFS running by now was started again. Where the routes' end waited
// in vain, and so installed nothing, this waits once more, as within
// instanceWait: msfsExitWait, checksWait and msfsExitWait again, and a
// moment to close.
func (a *appUpdate) exitWait() time.Duration {
	if a.msfsGone != nil && a.msfsGone() {
		return 0
	}

	if a.msfsClosed != nil && a.msfsClosed() {
		return msfsExitWait
	}

	return 0
}

// installer installs an update over this copy, see update.Installer.
func (a *appUpdate) installer() *update.Installer {
	return &update.Installer{
		Dir: a.dir, Exe: a.exe, Self: a.self, LogPath: a.logPath,
		Args: a.c.args, Finish: finishArgs(a.c),
		Start: a.start, Release: a.release, Retake: a.retake, Owner: a.owner, Swap: a.swap,
		Log: a.l,
	}
}

// install swaps in s, starts it, and waits for it to confirm that it
// runs, see update.Installer.Install.
func (a *appUpdate) install(s *update.Staged, restart bool, h *update.HandOff) {
	a.installer().Install(s, restart, h)
}

// startAgain starts this copy's exe again, as it was started, see
// update.Installer.StartAgain.
func (a *appUpdate) startAgain(h *update.HandOff) {
	a.installer().StartAgain(h)
}

// finishArgs are the options of the new version's -finish-update, of
// the copy c: -no-route keeps the plugin as it is, if given on the
// command line; -finish-update reads the settings itself, which may have
// turned the routes on since this copy started.
func finishArgs(c *config) []string {
	args := []string{"-finish-update"}
	if c.noRoute && c.given[optNoRoute] {
		args = append(args, "-"+optNoRoute)
	}

	return args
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
