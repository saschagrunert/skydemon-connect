package main

import (
	"context"
	"errors"
	"io/fs"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// The setting Open the EFB page when MSFS starts: the window of the EFB
// app's page opens by itself, once in each run of MSFS, as SkyDemonConnect
// connects to it, and closes with MSFS.

const (
	// msfsStarts is how long ago MSFS may have started at most for the
	// window to open by itself, which takes the focus: SkyDemonConnect
	// connects within a minute or two, minutes before a pilot flies. A
	// SkyDemonConnect started later may find MSFS in a flight, which the sim
	// doesn't tell from its start: it reports a flight running, with a
	// position, for half a minute then too.
	msfsStarts = 5 * time.Minute
	// openedWait is how long a window that is open already gets to ask,
	// after SkyDemonConnect started or connected.
	openedWait = 2 * time.Second
	// msfsAsked is how often MSFS is looked at.
	msfsAsked = time.Second
	// closeWait is how long SkyDemonConnect, as it quits with MSFS, serves
	// the page on for its window to learn that it is to close, for which
	// it asks twice a second.
	closeWait = 1500 * time.Millisecond
)

// openedFile, in appDir, holds when the MSFS started that a window opened
// for last, see msfsStarted: a SkyDemonConnect started again while that
// MSFS runs opens no other.
const openedFile = "efb-window.txt"

// startUnknown is the start of an MSFS connected to which can't be told.
const startUnknown = -1

// configure has the window open as MSFS starts as c says, and settings
// change that from now on, with notices telling why one doesn't open.
func (p *pageWindow) configure(c *config, settings *liveSettings, notices *notice.Hub) {
	if p == nil {
		return
	}

	p.withMSFS.Store(c.efbWindow)
	p.warn = func(text string) { notices.Add(notice.RunWarning("", text)) }
	settings.useWindow = p.withMSFS.Store
}

// run serves the page, see serve, until ctx is done, and follows MSFS
// meanwhile, see follow, with the page served until that is done.
// connected reports whether a session with MSFS is up, nil for never, and
// closed whether the app stops as MSFS closed.
func (p *pageWindow) run(ctx context.Context, connected, closed func() bool) {
	serving, stop := context.WithCancel(context.WithoutCancel(ctx))

	var wg sync.WaitGroup

	wg.Go(func() { p.serve(serving) })

	if connected != nil {
		p.follow(ctx, connected, closed)
	} else {
		<-ctx.Done()
	}

	stop()
	wg.Wait()
}

// follow opens the window as MSFS starts, see starts, and has it closed
// once MSFS is, until ctx is done. A session lost while MSFS runs on is
// neither its end nor, once up again, its start.
func (p *pageWindow) follow(ctx context.Context, connected, closed func() bool) {
	tick := time.NewTicker(msfsAsked)
	defer tick.Stop()

	var (
		// started is when the MSFS connected to started, 0 for none, and
		// told, of one closed since, MSFSClosed's.
		started int64
		told    <-chan struct{}
	)

	for ctx.Err() == nil {
		switch up := connected(); {
		case up && started == 0:
			started, told = p.starts(ctx), nil
		case !up && started != 0 && p.gone(started):
			started, told = 0, p.MSFSClosed()
		}

		select {
		case <-tick.C:
		case <-ctx.Done():
		}
	}

	if started != 0 {
		told = p.closeAtQuit(started, closed)
	}

	waitClosed(told)
}

// closeAtQuit has the window closed as SkyDemonConnect quits, with the MSFS
// that started then: see Window.MSFSClosed, nil where that runs on.
func (p *pageWindow) closeAtQuit(started int64, closed func() bool) <-chan struct{} {
	if !closed() && !p.gone(started) {
		return nil
	}

	return p.MSFSClosed()
}

// waitClosed waits for the window to learn that it is to close, see
// Window.MSFSClosed, for closeWait at most, not at all for nil.
func waitClosed(told <-chan struct{}) {
	if told == nil {
		return
	}

	select {
	case <-told:
	case <-time.After(closeWait):
	}
}

// gone reports whether the MSFS that started then runs no more, not while
// that can't be told.
func (p *pageWindow) gone(started int64) bool {
	now, err := p.msfs()

	return err == nil && now != started
}

// starts is when the MSFS just connected to started, startUnknown where
// that can't be told, or it isn't an MSFS 2024. With the setting on, it
// opens the window for it, unless one is open, or did for that MSFS already,
// also closed since, or MSFS started longer ago than msfsStarts.
func (p *pageWindow) starts(ctx context.Context) int64 {
	p.MSFSStarted()

	started, err := p.msfs()
	if err != nil || started == 0 {
		p.logNoStart(err)

		return startUnknown
	}

	if !p.withMSFS.Load() || p.openedFor(started) {
		return started
	}

	if ago := time.Since(time.Unix(0, started)); ago >= msfsStarts {
		p.log.Printf("window: not opened by itself, as MSFS started %v ago already",
			ago.Round(time.Second))

		return started
	}

	select {
	case <-ctx.Done():
		return started
	case <-time.After(openedWait):
	}

	p.noteOpened(started)

	if p.Opened() {
		p.log.Print("window: MSFS started, and the EFB app's page is open already")

		return started
	}

	p.log.Print("window: MSFS started: opening the EFB app's page")
	p.openAt(efbwindow.MSFSURL, func(text string, _ bool) { p.warn(text) })

	return started
}

// logNoStart logs, with the setting on, why no window opens for an MSFS
// whose start err keeps from being told, nil where none runs.
func (p *pageWindow) logNoStart(err error) {
	switch {
	case !p.withMSFS.Load():
	case err != nil:
		p.log.Printf("window: not opened, as it can't be told when MSFS started: %v", err)
	default:
		p.log.Print("window: not opened by itself, as no MSFS 2024 runs on this PC")
	}
}

// openedFor reports whether a window opened for the MSFS that started then,
// also where that can't be read: rather none than one closed again.
func (p *pageWindow) openedFor(started int64) bool {
	if p.dir == "" {
		return false
	}

	text, err := userfolders.ReadAppFile(filepath.Join(p.dir, openedFile))
	if errors.Is(err, fs.ErrNotExist) {
		return false
	}

	if err != nil {
		p.log.Printf("window: not opened by itself: %s: %v", openedFile, err)

		return true
	}

	return userfolders.FirstLine(text) == strconv.FormatInt(started, 10)
}

// noteOpened notes for openedFor that a window opened for the MSFS that
// started then.
func (p *pageWindow) noteOpened(started int64) {
	if p.dir == "" {
		return
	}

	err := userfolders.WriteAppFile(p.dir, openedFile, strconv.FormatInt(started, 10)+"\n")
	if err != nil {
		p.log.Printf("window: opens again should SkyDemonConnect restart: %v", err)
	}
}
