package update

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"time"
)

const (
	// confirmWait is how long awaitConfirm waits for the new version to confirm
	// that it runs: its tray's start, or the plugin's update of
	// -finish-update. confirmPoll is how often it looks, confirmPolls
	// how many times in confirmWait, and killWait how long it waits for a
	// new copy it ended to be gone.
	confirmWait  = time.Minute
	confirmPoll  = 250 * time.Millisecond
	confirmPolls = int(confirmWait / confirmPoll)
	killWait     = 5 * time.Second
	// restoreEvery is how often restoreGuarded tries to put the old files
	// back once the new version failed, which may hold them for a moment
	// as it ends, and restoreTries how often; what is left goes at the
	// next start.
	restoreEvery = time.Second
	restoreTries = 10
)

var (
	errEnded  = errors.New("ended before it ran")
	errNotRun = errors.New("didn't run within a minute")
	// ErrConfirmedLate is a new version that confirmed the update just
	// as awaitConfirm ended it for not confirming within a minute.
	ErrConfirmedLate = errors.New("confirmed as it was ended")
)

// Child is a copy of the exe started: the new version, or the old one
// again.
type Child interface {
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

// StartChild starts exe with args as a child of its own, in this
// process's working folder, not exe's.
func StartChild(exe string, args []string) (Child, error) {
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

// awaitConfirm waits until p, the new version started in dir, confirmed the
// update to version want, see Ran, or ended, or confirmWait passed, when
// it is ended: ErrConfirmedLate if it confirmed just then.
func awaitConfirm(dir string, p Child, want string) error {
	tick := time.NewTicker(confirmPoll)
	defer tick.Stop()

	return awaitPolls(dir, p, want, tick.C)
}

// awaitPolls is awaitConfirm, looking at each of polls, confirmPolls of
// them at most. It counts them rather than take the time: Windows' clock
// goes on while the PC sleeps, e.g. as the pilot closes MSFS, which lets
// the update in, and then the laptop. The new version, which slept too,
// would be ended as the PC wakes, and the version never be tried again;
// a ticker gives one tick for the time asleep.
func awaitPolls(dir string, p Child, want string, polls <-chan time.Time) error {
	for n := 0; ; {
		ended := false

		select {
		case <-p.Done():
			ended = true
		case <-polls:
			n++
		}

		switch {
		case Ran(dir, want):
			return nil
		case ended:
			return errEnded
		case n >= confirmPolls:
			err := kill(p)

			// It may have confirmed just before it ended.
			if Ran(dir, want) {
				return ErrConfirmedLate
			}

			return errors.Join(errNotRun, err)
		}
	}
}

// kill ends p, and waits for it to be gone, killWait at most.
func kill(p Child) error {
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

// restoreGuarded puts back the files that j's update replaced or
// removed, and removes those it added, see restore, trying again every
// restoreEvery, restoreTries times in all, so for (restoreTries-1) ×
// restoreEvery, 9 seconds, as the new copy may hold the files for a
// moment as it ends: the journal then says Failed, the version not tried
// again, or else Restoring, for a later start to finish. An update its
// new version confirmed meanwhile stays: ErrConfirmed, not tried again
// either. Nothing is put back or removed through a folder that is a
// link, see guard, nor tried again then.
func restoreGuarded(dir string, j *Journal) error {
	return restoreRetrying(dir, j, guard(dir, osOps()))
}

// restoreRetrying is restoreGuarded with fops.
func restoreRetrying(dir string, j *Journal, fops ops) error {
	var err error

	for try := range restoreTries {
		if try > 0 {
			fops.sleep(restoreEvery)
		}

		// A folder that is a link stays one, a confirmed update so.
		err = restore(dir, j, fops)
		if err == nil || errors.Is(err, errLinkedFolder) || errors.Is(err, ErrConfirmed) {
			break
		}
	}

	return err
}
