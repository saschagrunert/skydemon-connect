package update

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

const (
	// LaterCheck is how long the first check waits where it may not
	// hurry, see Config.Later, or the start found that a run before
	// tried to install what is left in the staging folder, see
	// triedName, e.g. as its swap failed before it began, which starts
	// the app again: else it would start, extract and fail again and
	// again. A download a run before only kept, e.g. as it was quit in
	// flight, is checked for at once. It is also the wait after the first check, should
	// that fail, e.g. as the network isn't up yet at logon.
	LaterCheck = time.Minute
	// Every is how often it checks after that.
	Every = 6 * time.Hour
	// minBackoff is the wait after a check that failed, doubled with each
	// one after it, up to Every.
	minBackoff = 15 * time.Minute
	// busyTries is how many checks in a row that found the build of main
	// being published wait minBackoff only, see backoff.
	busyTries = 3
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
	// Channel is the channel now, asked before each check and install.
	// While the settings can't be read, ok is false and both wait.
	Channel func() (ch Channel, ok bool)
	// Skip is a version not to install, "" for none, and why, for the
	// log: one that didn't start before, or that couldn't be swapped in
	// lately. Check now takes it all the same.
	Skip func() (version, why string)
	// Version is this copy's, Dir its exe's folder.
	Version, Dir string
	// Keys are the keys SHA256SUMS must be signed with; nil for the
	// app's own, AppKeys, which only tests replace.
	Keys *Keys
	// Later: the first check waits LaterCheck, e.g. in a copy MSFS
	// started, which installs only as MSFS closes, while MSFS starts.
	Later bool
}

// Staged is an update, checked and extracted, to swap in.
type Staged struct {
	Version Version
	Channel Channel
	// Dir is the folder it is extracted into, Files its files there, with
	// forward slashes, and Sums their SHA-256 as extracted, of the zip
	// checked against the signed SHA256SUMS, by their names: SwapStaged
	// checks them again.
	Dir   string
	Files []string
	Sums  map[string][sha256.Size]byte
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
	// notice is what to tell the pilot, "" for nothing, and asked whether
	// it answers Check now; downloaded is the version downloaded by a
	// check not asked for, "" for none, see Downloaded.
	notice     string
	asked      bool
	downloaded string
	// stopped is why Run stopped checking, nil while it checks.
	stopped error
	// refused is the last release refused for its signature, as logged,
	// so that each check after doesn't log it again.
	refused string
	// makeStaging is makeStaging, or a test's.
	makeStaging func(dir string, keep bool) (string, error)
	// soon: a check that fails is tried again LaterCheck later, for the
	// first of a run only, see check.
	soon bool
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

// Run checks for updates as it starts, so that one found may install
// before MSFS starts, else LaterCheck after, see LaterCheck, then Every,
// at once when asked to by CheckNow, and after an error again sooner,
// until ctx is done. The download of an update a run before didn't
// install stays for a check that offers it again, see tidy.
func (u *Updater) Run(ctx context.Context) {
	if u.off != nil {
		u.cfg.Log.Printf("update: off for this build: %v", u.off)

		return
	}

	// Left from an update that never came to its swap.
	tried := u.tidy()

	var (
		wait     time.Duration
		failures int
	)

	if u.cfg.Later || tried {
		wait = LaterCheck
	}

	u.soon = true

	for {
		// Done ends it before a check also with no wait, the first, where
		// the select could take either.
		if ctx.Err() != nil {
			return
		}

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
		u.soon = false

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

	if s == nil {
		return nil
	}

	if ch, ok := u.cfg.Channel(); !ok || s.Channel != ch {
		return nil
	}

	return s
}

// TakeNotice is what to tell the pilot, once, "" for nothing, and
// whether it answers Check now, see CheckNow: else the updater tells it
// by itself, e.g. that the folder can't be written to.
func (u *Updater) TakeNotice() (string, bool) {
	u.mu.Lock()
	defer u.mu.Unlock()

	n, asked := u.notice, u.asked
	u.notice, u.asked = "", false

	return n, asked
}

// Downloaded is the version a check not asked for downloaded, once, ""
// for none: what Check now finds is told by TakeNotice instead.
func (u *Updater) Downloaded() string {
	u.mu.Lock()
	defer u.mu.Unlock()

	v := u.downloaded
	u.downloaded = ""

	return v
}

// tell notes text for TakeNotice, replacing one not taken yet, as told
// by itself.
func (u *Updater) tell(text string) { u.tellAs(text, false) }

// tellAs notes text for TakeNotice, as an answer to Check now with asked,
// replacing one not taken yet.
func (u *Updater) tellAs(text string, asked bool) {
	u.mu.Lock()
	defer u.mu.Unlock()

	u.notice, u.asked = text, asked
}

// check checks for an update once, as Run does, telling what it found
// if asked, and returns when to check next, or whether to stop: the
// exe's folder can't be written to, which this run won't change, and
// each check would download all again.
func (u *Updater) check(ctx context.Context, asked bool, failures *int) (time.Duration, bool) {
	channel, ok := u.cfg.Channel()
	if !ok {
		// Keep an earlier download until we know the channel again.
		if asked {
			u.tellAs("Updates wait because the settings file couldn't be read.", true)
		}

		return LaterCheck, false
	}

	if channel == Off {
		u.drop()

		if asked {
			u.tellAs("Updates are off.", true)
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
		u.cfg.Log.Printf("update: off until the next start: %s", prose.OneLineErr(err))
		// The error, with its folder twice, is logged: told, it would
		// push the advice out of the balloon.
		u.tell("Updates can't be installed: SkyDemonConnect can't write to its folder. Move it " +
			`to a folder of your own, e.g. %LOCALAPPDATA%\Programs\SkyDemonConnect.`)

		u.mu.Lock()
		u.stopped = err
		u.mu.Unlock()

		return 0, true
	}

	return u.retryAfter(channel, err, asked, failures), false
}

// retryAfter reports a failed check and schedules its next attempt.
func (u *Updater) retryAfter(channel Channel, err error, asked bool, failures *int) time.Duration {
	*failures++

	u.cfg.Log.Printf("update: %s: %s", channel, prose.OneLineErr(err))

	if asked {
		u.tellAs("Couldn't check for updates: "+sentence(err), true)
	}

	// The first of a run, e.g. as the network isn't up yet at logon:
	// again soon, not after minBackoff, so that an update may still come
	// before MSFS starts, counting for none of the failures after it. Not
	// as GitHub limits the requests.
	if _, limited := errors.AsType[*RateLimitError](err); u.soon && !limited {
		*failures = 0

		return LaterCheck
	}

	return backoff(*failures, err)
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
	u.tellAs("SkyDemonConnect doesn't install the update, as its signature is wrong: "+
		sentence(err)+" It stays at "+u.current.String()+".", asked)
}

// backoff is how long to wait after failures checks that failed, the
// last with err. A build of main being published waits minBackoff for
// busyTries failures, as it is complete within seconds, and then longer,
// as another error does: one whose zip never matches would otherwise be
// downloaded each time.
func backoff(failures int, err error) time.Duration {
	if rl, ok := errors.AsType[*RateLimitError](err); ok {
		return max(rl.Wait, minBackoff)
	}

	if errors.Is(err, ErrBusy) {
		failures = max(failures-busyTries+1, 1)
	}

	// Doubled with each failure after the first, up to Every: 8 times at
	// most, beyond Every already, so that the shift never overflows.
	return min(minBackoff<<min(failures-1, 8), Every) //nolint:mnd // see above
}

// update checks channel for a newer version than this copy's, and
// downloads, checks and extracts it, telling what it found if asked.
func (u *Updater) update(ctx context.Context, channel Channel, asked bool) error {
	rels, err := u.cfg.Source.Latest(ctx, channel)

	switch {
	case channel == Unstable && errors.Is(err, ErrNoRelease):
		// No build of main at all is no error: there is nothing to do,
		// nor to install, e.g. as the builds were withdrawn.
		u.drop()
		u.cfg.Log.Printf("update: %s: no build of main", channel)

		if asked {
			u.tellAs("There is no build of main to update to yet.", true)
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

	err = u.download(ctx, c, sums, channel)
	if err != nil {
		return err
	}

	u.mu.Lock()
	u.downloaded = ""

	if !asked {
		u.downloaded = c.Version.String()
	}
	u.mu.Unlock()

	if asked {
		u.tellAs(readyText(c.Version), true)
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
		u.tellAs(text, true)
	}

	return false
}

// pick is the newest of rels, of channel, that is complete, with its
// SHA256SUMS, signed, see signed, which is checked before anything in
// it is read: of Releases, the one; of Unstable, the newest build of
// main whose SHA256SUMS is there, signed, and lists its zip, or else
// ErrBusy. A release no newer than this copy is picked as it is, without
// its zip: its signature and SHA256SUMS don't matter, as it isn't
// installed; but not after a newer build of main that isn't complete,
// which is ErrBusy, to check again soon. Any other error, e.g. offline,
// or a signature that is wrong, fails the check: an older build isn't
// taken for it.
func (u *Updater) pick(
	ctx context.Context,
	rels []*Release,
	channel Channel,
) (*Candidate, []byte, error) {
	err := fmt.Errorf("%w: none of %s", ErrNoRelease, channel)

	for i, rel := range rels {
		if rel.Version.Compare(u.current) <= 0 {
			if i > 0 {
				break
			}

			return &Candidate{Version: rel.Version}, nil, nil
		}

		var (
			sums []byte
			c    *Candidate
		)

		c, sums, err = u.signedCandidate(ctx, rel, channel)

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

// signedCandidate is the candidate of rel, see candidate, of its
// SHA256SUMS, which it returns, once signed checked it.
func (u *Updater) signedCandidate(
	ctx context.Context,
	rel *Release,
	channel Channel,
) (*Candidate, []byte, error) {
	sums, err := u.cfg.Source.Fetch(ctx, rel.Sums, maxSums)
	if err != nil {
		return nil, nil, err
	}

	err = u.signed(ctx, rel, sums, channel)
	if err != nil {
		return nil, nil, err
	}

	c, err := candidate(rel, sums, channel)

	return c, sums, err
}

// signed checks that sums, rel's SHA256SUMS, is signed with a key of
// channel, before anything in it is read. Without the signature, e.g.
// while a release made by hand gets its assets, the release isn't
// complete yet: ErrNoRelease, or ErrBusy of a build of main, which are
// tried again later, and told only if asked. A signature that is there
// but wrong is ErrSignature.
func (u *Updater) signed(ctx context.Context, rel *Release, sums []byte, channel Channel) error {
	notReady := ErrNoRelease
	if channel == Unstable {
		notReady = ErrBusy
	}

	if rel.Sig.Name == "" {
		return fmt.Errorf("%w: %s has no %s yet", notReady, rel.Tag, SigName)
	}

	sig, err := u.cfg.Source.Fetch(ctx, rel.Sig, maxSig)

	switch {
	case missing(err):
		return fmt.Errorf("%w: %s: %w", notReady, rel.Tag, err)
	case err != nil:
		return err
	}

	err = checkSignature(sums, sig, u.keys.of(channel))
	if err != nil {
		return fmt.Errorf("%s: %w", rel.Tag, err)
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

// drop forgets the update staged, if any, and removes the staging
// folder, with the download it keeps, see keptName: a check offered
// another version, or none to install.
func (u *Updater) drop() {
	u.mu.Lock()
	u.staged = nil
	u.mu.Unlock()

	_ = os.RemoveAll(filepath.Join(u.cfg.Dir, StagingName))
}

// download downloads c's zip, or takes the one kept, see kept, checks it
// against sums, the release's SHA256SUMS, signed, keeps it with sums for
// a later start, and extracts it, for channel.
func (u *Updater) download(ctx context.Context, c *Candidate, sums []byte, channel Channel) error {
	// Whatever was staged is replaced, and gone if this fails.
	u.mu.Lock()
	u.staged = nil
	u.mu.Unlock()

	data, reused := u.kept(c, sums)

	dir, err := u.makeStaging(u.cfg.Dir, reused)
	if err != nil {
		return err
	}

	if reused {
		u.cfg.Log.Printf("update: %s: %s is newer than %s; %s kept from before, with the same %s",
			channel, c.Version, u.current, c.Zip.Name, sumsName)
	} else {
		u.cfg.Log.Printf("update: %s: %s is newer than %s; downloading %s", channel, c.Version,
			u.current, c.Zip.Name)

		data, err = u.cfg.Source.Fetch(ctx, c.Zip, maxZip)
		if err == nil {
			err = verify(data, sums, c.Zip.Name, c.Zip.Digest)
		}

		if err == nil {
			err = writeKept(dir, c.Zip.Name, data, sums)
		}
	}

	if err != nil {
		_ = os.RemoveAll(dir)

		// The build of main may have been replaced meanwhile.
		if channel == Unstable && (errors.Is(err, ErrChecksum) || errors.Is(err, errSize)) {
			return fmt.Errorf("%w: %w", ErrBusy, err)
		}

		return err
	}

	files, fileSums, err := stage(data, dir)
	if err != nil {
		return err
	}

	u.mu.Lock()
	u.staged = &Staged{
		Version: c.Version, Channel: channel, Dir: dir, Files: files, Sums: fileSums,
	}
	u.mu.Unlock()

	u.cfg.Log.Printf("update: %s: %s, of %d bytes, has the SHA-256 of its SHA256SUMS, %x, "+
		"which is signed; extracted into %s: %s", channel, c.Zip.Name, len(data),
		sha256.Sum256(data), dir, strings.Join(files, " "))

	return nil
}

// kept is c's zip as the staging folder keeps it, see keptName, and
// whether it is there: only with sums, c's SHA256SUMS, signed, the same
// bytes as the one kept with it, and of the SHA-256 that sums gives, and
// GitHub's digest. What a check doesn't offer so is never taken.
func (u *Updater) kept(c *Candidate, sums []byte) ([]byte, bool) {
	dir := filepath.Join(u.cfg.Dir, StagingName, keptName)

	keptSums, err := fileio.ReadFileAtMost(filepath.Join(dir, sumsName), maxSums)
	if err != nil || !bytes.Equal(keptSums, sums) {
		return nil, false
	}

	data, err := fileio.ReadFileAtMost(filepath.Join(dir, c.Zip.Name), maxZip)
	if err != nil || verify(data, sums, c.Zip.Name, c.Zip.Digest) != nil {
		return nil, false
	}

	return data, true
}

// tidy removes what is left in the staging folder from an update that
// never came to its swap, as a run starts: its files, extracted, but not
// the download kept, see keptName, which a check that offers it again
// takes, see download, and one that offers anything else removes. The
// staging folder is held meanwhile, see fileio.HoldDir; one that is a
// link, e.g. a junction, is removed, the link only. It reports whether
// an install of it was tried, see triedName and LaterCheck.
func (u *Updater) tidy() bool {
	staging := filepath.Join(u.cfg.Dir, StagingName)

	_, err := os.Lstat(filepath.Join(staging, triedName))
	tried := err == nil

	release, err := fileio.HoldDir(staging)
	if err != nil {
		_ = os.RemoveAll(staging)

		return tried
	}

	entries, err := os.ReadDir(staging)
	if err != nil || !slices.ContainsFunc(entries, isKept) {
		release()

		_ = os.RemoveAll(staging)

		return tried
	}

	for _, e := range entries {
		if !isKept(e) {
			_ = os.RemoveAll(filepath.Join(staging, e.Name()))
		}
	}

	release()

	u.cfg.Log.Printf("update: a download kept from before, taken if a check offers it again")

	return tried
}

// isKept reports whether e is the folder keptName.
func isKept(e fs.DirEntry) bool { return e.IsDir() && e.Name() == keptName }

// writeKept writes data, the zip of the name, and sums, its SHA256SUMS,
// into keptName in staging, held meanwhile, see fileio.HoldDir, for a
// later start, see kept.
func writeKept(staging, name string, data, sums []byte) error {
	release, err := fileio.HoldDir(staging)
	if err != nil {
		return err
	}

	defer release()

	dir := filepath.Join(staging, keptName)

	err = os.Mkdir(dir, dirMode)
	if err == nil {
		err = fileio.WriteNew(filepath.Join(dir, name), data)
	}

	if err == nil {
		err = fileio.WriteNew(filepath.Join(dir, sumsName), sums)
	}

	return err
}

// sentence is err's text as a sentence: capitalised, but for a version
// it starts with, and with a full stop, see prose.Sentence.
func sentence(err error) string {
	switch s := err.Error(); {
	case s == "":
		return s
	case versionStart(s):
		// Not a version's v, e.g. of "v1.2.0: ...".
		return prose.FullStop(err)
	default:
		return prose.Sentence(err)
	}
}

// versionStart reports whether s starts with a version, v and a digit,
// as a tag does.
func versionStart(s string) bool {
	return len(s) > 1 && s[0] == 'v' && s[1] >= '0' && s[1] <= '9'
}
