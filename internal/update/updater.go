package update

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	// FirstCheck is how long after the start the first check waits: the
	// start, e.g. MSFS's, has more to do.
	FirstCheck = time.Minute
	// Every is how often it checks after that.
	Every = 6 * time.Hour
	// minBackoff is the wait after a check that failed, doubled with each
	// one after it, up to Every.
	minBackoff = 15 * time.Minute
)

// Source is where the releases come from: Client, or a test's.
type Source interface {
	// Latest are the releases channel offers, newest first.
	Latest(ctx context.Context, channel Channel) ([]*Release, error)
	// Fetch downloads a, of limit bytes at most.
	Fetch(ctx context.Context, a Asset, limit int64) ([]byte, error)
}

// Config is what an Updater works with.
type Config struct {
	Source Source
	Log    *log.Logger
	// Channel is the channel now, asked before each check, as the
	// settings may change it.
	Channel func() Channel
	// Skip is a version not to install, "" for none, and why, for the
	// log: one that didn't start before, or that couldn't be swapped in
	// lately. Check now takes it all the same.
	Skip func() (version, why string)
	// Version is this copy's, Dir its exe's folder.
	Version, Dir string
	// Keys are the keys SHA256SUMS must be signed with; nil for the
	// app's own, AppKeys, which only tests replace.
	Keys *Keys
}

// Staged is an update, checked and extracted, to swap in.
type Staged struct {
	Version Version
	Channel Channel
	// Dir is the folder it is extracted into, Files its files there, with
	// forward slashes.
	Dir   string
	Files []string
}

// Updater checks for updates, at the start and every so often, and
// downloads, checks and extracts the newest, for the app to swap in when
// it can: see Staged.
type Updater struct {
	cfg     Config
	current Version
	keys    Keys
	// off is why this copy never updates, nil when it may.
	off error
	// asks are the pilot's Check now, for Run.
	asks chan struct{}

	mu     sync.Mutex
	staged *Staged
	// notice is what to tell the pilot, "" for nothing.
	notice string
	// stopped is why Run stopped checking, nil while it checks.
	stopped error
	// refused is the last release refused for its signature, as logged,
	// so that each check after doesn't log it again.
	refused string
	// makeStaging is makeStaging, or a test's.
	makeStaging func(dir string) (string, error)
}

// New returns an updater of cfg. A copy whose version isn't one, e.g. a
// development build's, never updates: Off tells why.
func New(cfg *Config) *Updater {
	v, err := ParseVersion(cfg.Version)

	keys := AppKeys()
	if cfg.Keys != nil {
		keys = *cfg.Keys
	}

	return &Updater{
		cfg: *cfg, current: v, keys: keys, off: err, asks: make(chan struct{}, 1),
		makeStaging: makeStaging,
	}
}

// Off is why this copy doesn't update, nil when it may: it isn't a
// version, or its folder can't be written to, ErrNotWritable, which
// Run found.
func (u *Updater) Off() error {
	u.mu.Lock()
	defer u.mu.Unlock()

	if u.stopped != nil {
		return u.stopped
	}

	return u.off
}

// Run checks for updates, FirstCheck after it starts, then Every, at
// once when asked to by CheckNow, and after an error again sooner, until
// ctx is done.
func (u *Updater) Run(ctx context.Context) {
	if u.off != nil {
		u.cfg.Log.Printf("update: off for this build: %v", u.off)

		return
	}

	// Left from an update that never came to its swap.
	_ = os.RemoveAll(filepath.Join(u.cfg.Dir, StagingName))

	wait, failures := FirstCheck, 0

	for {
		timer := time.NewTimer(wait)
		asked := false

		select {
		case <-ctx.Done():
			timer.Stop()

			return
		case <-timer.C:
		case <-u.asks:
			timer.Stop()

			asked = true
		}

		var stop bool

		wait, stop = u.check(ctx, asked, &failures)
		if stop {
			return
		}
	}
}

// CheckNow asks Run to check at once, and to tell what it found.
func (u *Updater) CheckNow() {
	select {
	case u.asks <- struct{}{}:
	default:
	}
}

// Staged is the update ready to swap in, of the channel now, nil for
// none.
func (u *Updater) Staged() *Staged {
	u.mu.Lock()
	s := u.staged
	u.mu.Unlock()

	if s == nil || s.Channel != u.cfg.Channel() {
		return nil
	}

	return s
}

// Notice is what to tell the pilot, once, "" for nothing.
func (u *Updater) Notice() string {
	u.mu.Lock()
	defer u.mu.Unlock()

	n := u.notice
	u.notice = ""

	return n
}

// tell notes text for Notice, replacing one not taken yet.
func (u *Updater) tell(text string) {
	u.mu.Lock()
	defer u.mu.Unlock()

	u.notice = text
}

// check checks for an update once, as Run does, telling what it found
// if asked, and returns when to check next, or whether to stop: the
// exe's folder can't be written to, which this run won't change, and
// each check would download all again.
func (u *Updater) check(ctx context.Context, asked bool, failures *int) (time.Duration, bool) {
	channel := u.cfg.Channel()
	if channel == Off {
		u.drop()

		if asked {
			u.tell("Updates are off.")
		}

		return Every, false
	}

	err := u.update(ctx, channel, asked)

	switch {
	case err == nil:
		*failures = 0

		return Every, false
	case ctx.Err() != nil:
		return Every, false
	case errors.Is(err, ErrSignature):
		// Not the network's fault: asking again sooner won't help.
		*failures = 0

		u.refuse(channel, err, asked)

		return Every, false
	case errors.Is(err, ErrNotWritable):
		u.cfg.Log.Printf("update: off until the next start: %v", err)
		u.tell("Updates can't be installed: " + sentence(err) + " Move SkyDemonConnect to a " +
			`folder of your own, e.g. %LOCALAPPDATA%\Programs\SkyDemonConnect.`)

		u.mu.Lock()
		u.stopped = err
		u.mu.Unlock()

		return 0, true
	}

	*failures++

	u.cfg.Log.Printf("update: %s: %v", channel, err)

	if asked {
		u.tell("Couldn't check for updates: " + sentence(err))
	}

	return backoff(*failures, err), false
}

// refuse logs and tells, once, that channel's update isn't installed, as
// err, ErrSignature, says; again if asked.
func (u *Updater) refuse(channel Channel, err error, asked bool) {
	u.drop()

	key := channel.String() + ": " + err.Error()

	u.mu.Lock()
	again := u.refused == key
	u.refused = key
	u.mu.Unlock()

	if again && !asked {
		return
	}

	u.cfg.Log.Printf("update: %s: not installed: %v; it may not be SkyDemonConnect's",
		channel, err)
	u.tell("SkyDemonConnect doesn't install the update, as its signature is wrong: " +
		sentence(err) + " It stays at " + u.current.String() + ".")
}

// backoff is how long to wait after failures checks that failed, the
// last with err.
func backoff(failures int, err error) time.Duration {
	if rl, ok := errors.AsType[*RateLimitError](err); ok {
		return max(rl.Wait, minBackoff)
	}

	if errors.Is(err, ErrBusy) {
		return minBackoff
	}

	d := minBackoff
	for range min(failures-1, 8) { //nolint:mnd // 15 min doubled 8 times is beyond Every
		d *= 2
	}

	return min(d, Every)
}

// update checks channel for a newer version than this copy's, and
// downloads, checks and extracts it, telling what it found if asked.
func (u *Updater) update(ctx context.Context, channel Channel, asked bool) error {
	rels, err := u.cfg.Source.Latest(ctx, channel)

	switch {
	case channel == Unstable && errors.Is(err, ErrNoRelease):
		// No build of main at all is no error: there is nothing to do.
		u.cfg.Log.Printf("update: %s: no build of main yet", channel)

		if asked {
			u.tell("There is no build of main to update to yet.")
		}

		return nil
	case err != nil:
		return err
	}

	c, sums, err := u.pick(ctx, rels, channel)
	if err != nil {
		return err
	}

	if !u.wanted(c, channel, asked) {
		return nil
	}

	// Only now, for a version to install: one that isn't, e.g. older, is
	// no reason to complain of its signature.
	err = u.signed(ctx, c, sums, channel)
	if err != nil {
		return err
	}

	err = u.download(ctx, c, sums, channel)
	if err != nil {
		return err
	}

	if asked {
		u.tell(readyText(c.Version))
	}

	return nil
}

// wanted reports whether c of channel is to be downloaded: newer than this
// copy, not staged yet, and not the version to skip, unless asked to
// check. Otherwise it logs why, and tells it if asked.
func (u *Updater) wanted(c *Candidate, channel Channel, asked bool) bool {
	var skip, why string
	if u.cfg.Skip != nil {
		skip, why = u.cfg.Skip()
	}

	var text string

	switch {
	case c.Version.Compare(u.current) <= 0:
		u.drop()
		u.cfg.Log.Printf("update: %s: %s is the latest, this is %s", channel, c.Version, u.current)
		text = upToDate(u.current, c.Version, channel)
	case u.isStaged(c.Version, channel):
		text = readyText(c.Version)
	case c.Version.String() == skip && asked:
		u.cfg.Log.Printf("update: %s: %s %s; trying it again, as asked", channel, c.Version, why)

		return true
	case c.Version.String() == skip:
		u.drop()
		u.cfg.Log.Printf("update: %s: %s %s; waiting for a newer one, or Check now", channel,
			c.Version, why)
	default:
		return true
	}

	if asked {
		u.tell(text)
	}

	return false
}

// pick is the newest of rels, of channel, that is complete, with its
// SHA256SUMS: of Releases, the one; of Unstable, the newest build of
// main whose SHA256SUMS is there and lists its zip, or else ErrBusy. Any
// other error, e.g. offline, fails the check: an older build isn't taken
// for it.
func (u *Updater) pick(
	ctx context.Context,
	rels []*Release,
	channel Channel,
) (*Candidate, []byte, error) {
	err := fmt.Errorf("%w: none of %s", ErrNoRelease, channel)

	for _, rel := range rels {
		var (
			sums []byte
			c    *Candidate
		)

		sums, err = u.cfg.Source.Fetch(ctx, rel.Sums, maxSums)
		if err == nil {
			c, err = candidate(rel, sums, channel)
		}

		switch {
		case err == nil:
			return c, sums, nil
		case channel != Unstable || (!missing(err) && !errors.Is(err, ErrBusy)):
			return nil, nil, err
		}

		u.cfg.Log.Printf("update: %s: %s isn't complete: %v", channel, rel.Tag, err)
	}

	if channel == Unstable && !errors.Is(err, ErrBusy) {
		err = fmt.Errorf("%w: %w", ErrBusy, err)
	}

	return nil, nil, err
}

// signed checks that sums, c's SHA256SUMS, is signed with a key of
// channel, before its checksum is trusted. Without the signature, e.g.
// while a release made by hand gets its assets, the release isn't
// complete yet: ErrNoRelease, or ErrBusy of a build of main, which are
// tried again later, and told only if asked. A signature that is there
// but wrong is ErrSignature.
func (u *Updater) signed(ctx context.Context, c *Candidate, sums []byte, channel Channel) error {
	notReady := ErrNoRelease
	if channel == Unstable {
		notReady = ErrBusy
	}

	if c.Sig.Name == "" {
		return fmt.Errorf("%w: %s has no %s yet", notReady, c.Tag, SigName)
	}

	sig, err := u.cfg.Source.Fetch(ctx, c.Sig, maxSig)

	switch {
	case missing(err):
		return fmt.Errorf("%w: %s: %w", notReady, c.Tag, err)
	case err != nil:
		return err
	}

	err = checkSignature(sums, sig, u.keys.of(channel))
	if err != nil {
		return fmt.Errorf("%s: %w", c.Tag, err)
	}

	return nil
}

// upToDate says that this copy, of version cur, is the latest of channel,
// whose latest is v: or newer, as for a build of main after the latest
// release, which isn't replaced by an older one.
func upToDate(cur, v Version, channel Channel) string {
	if v.Compare(cur) < 0 {
		return fmt.Sprintf("SkyDemonConnect %s is newer than %s, the latest of %s: it "+
			"updates once a newer one comes.", cur, v, channel.Title())
	}

	return fmt.Sprintf("SkyDemonConnect %s is up to date (%s).", cur, channel.Title())
}

// readyText says that v is ready to install.
func readyText(v Version) string {
	return "SkyDemonConnect " + v.String() + " is downloaded: it installs by itself " +
		"once MSFS isn't running."
}

// isStaged reports whether v of channel is staged already.
func (u *Updater) isStaged(v Version, channel Channel) bool {
	u.mu.Lock()
	defer u.mu.Unlock()

	return u.staged != nil && u.staged.Channel == channel && u.staged.Version.String() == v.String()
}

// drop forgets the update staged, if any, and removes its folder.
func (u *Updater) drop() {
	u.mu.Lock()
	s := u.staged
	u.staged = nil
	u.mu.Unlock()

	if s != nil {
		_ = os.RemoveAll(s.Dir)
	}
}

// download downloads c's zip, checks it against sums, the release's
// SHA256SUMS, and extracts it, for channel.
func (u *Updater) download(
	ctx context.Context,
	c *Candidate,
	sums []byte,
	channel Channel,
) error {
	// Whatever was staged is replaced, and gone if this fails.
	u.drop()

	dir, err := u.makeStaging(u.cfg.Dir)
	if err != nil {
		return err
	}

	u.cfg.Log.Printf("update: %s: %s is newer than %s; downloading %s", channel, c.Version,
		u.current, c.Zip.Name)

	data, err := u.cfg.Source.Fetch(ctx, c.Zip, maxZip)
	if err == nil {
		err = verify(data, sums, c.Zip.Name, c.Zip.Digest)
	}

	if err != nil {
		_ = os.RemoveAll(dir)

		// The build of main may have been replaced meanwhile.
		if channel == Unstable && (errors.Is(err, ErrChecksum) || errors.Is(err, errSize)) {
			return fmt.Errorf("%w: %w", ErrBusy, err)
		}

		return err
	}

	files, err := stage(data, dir)
	if err != nil {
		return err
	}

	u.mu.Lock()
	u.staged = &Staged{Version: c.Version, Channel: channel, Dir: dir, Files: files}
	u.mu.Unlock()

	u.cfg.Log.Printf("update: %s: %s, of %d bytes, has the SHA-256 of its SHA256SUMS, %x, "+
		"which is signed; extracted into %s: %s", channel, c.Zip.Name, len(data), sha256.Sum256(data), dir,
		strings.Join(files, " "))

	return nil
}

// sentence is err's text as a sentence: capitalised, but for a version
// it starts with, and with a full stop.
func sentence(err error) string {
	s := err.Error()
	if s == "" {
		return s
	}

	// Not a version's v, e.g. of "v1.2.0: ...".
	if !versionStart(s) {
		s = strings.ToUpper(s[:1]) + s[1:]
	}

	if !strings.HasSuffix(s, ".") {
		s += "."
	}

	return s
}

// versionStart reports whether s starts with a version, v and a digit,
// as a tag does.
func versionStart(s string) bool {
	return len(s) > 1 && s[0] == 'v' && s[1] >= '0' && s[1] <= '9'
}
