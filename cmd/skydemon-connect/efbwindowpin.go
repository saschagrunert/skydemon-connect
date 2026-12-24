package main

import (
	"errors"
	"io/fs"
	"log"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// The pin of the EFB app's page, which keeps its window on top of the
// others: SkyDemonConnect does that, as a page can't.

const (
	// pinFile, in appDir, holds "on" on its first line where the pilot left
	// the pin on: the next window opens so. Without the file it is off.
	pinFile = "efb-window-pin.txt"
	// pinClass and pinTitle are the class and title of the page's window
	// without tabs, by which it is found, with the browser's exe, see
	// showsAlone: with tabs, the title goes on with the browser's name.
	// The title is index.html's.
	pinClass = "Chrome_WidgetWin_1"
	pinTitle = "SkyDemonConnect"
	// directionMarks are what a browser in a language written from right to
	// left, e.g. Hebrew, puts around that title: the marks and embeddings
	// of Unicode, which don't show.
	directionMarks = "\u200e\u200f\u202a\u202b\u202c"
)

// Why the page's window isn't as the pin was clicked.
var (
	errNoPageWindow = errors.New("the EFB page's window isn't found")
	errPinIgnored   = errors.New("the window stayed as it was")
)

// windowCalls are what the pin asks of Windows, or a test's.
type windowCalls struct {
	// visible are the windows of a class that are shown, from front to
	// back, title is a window's, and exe the executable of its process, ""
	// if unknown.
	visible func(class string) []uintptr
	title   func(hwnd uintptr) string
	exe     func(hwnd uintptr) string
	// onTop reports whether a window is kept on top, and setOnTop has it
	// so, or no longer.
	onTop    func(hwnd uintptr) bool
	setOnTop func(hwnd uintptr, on bool) error
}

// windowPin is the pin of the page's window: of all of them, where several
// are open.
type windowPin struct {
	windowCalls

	log *log.Logger
	// dir holds pinFile, "" for none.
	dir string

	// mu has one look at the windows, or one click, at a time. known are
	// the windows there were at the last look.
	mu    sync.Mutex
	known []uintptr
}

// pinned reports whether the page's windows are kept on top, as Windows
// tells, not as the pin was clicked: another program may change it too. One
// opened since the last look first gets there where the pilot left the pin
// on.
func (p *windowPin) pinned() bool {
	p.mu.Lock()
	defer p.mu.Unlock()

	windows := p.find()
	opened := slices.DeleteFunc(slices.Clone(windows), func(hwnd uintptr) bool {
		return slices.Contains(p.known, hwnd)
	})
	p.known = windows

	if len(opened) > 0 && p.left() {
		err := p.set(opened, true)
		if err != nil {
			p.log.Printf("window: opened, and not kept on top: %s", prose.OneLineErr(err))
		}
	}

	beside := func(hwnd uintptr) bool { return !p.onTop(hwnd) }

	return len(windows) > 0 && !slices.ContainsFunc(windows, beside)
}

// pin keeps the page's windows on top, or no longer, as the pin was
// clicked, and has the next one open so; or it returns why it couldn't,
// logged too.
func (p *windowPin) pin(keep bool) error {
	p.mu.Lock()
	defer p.mu.Unlock()

	err := p.set(p.find(), keep)
	if err != nil {
		p.log.Printf("window: keep on top: %s, not done: %s",
			prose.OnOff(keep), prose.OneLineErr(err))

		return err
	}

	p.log.Printf("window: keep on top: %s", prose.OnOff(keep))

	if p.dir == "" {
		return nil
	}

	err = userfolders.WriteAppFile(p.dir, pinFile, prose.OnOff(keep)+"\n")
	if err != nil {
		p.log.Printf("window: keep on top: not saved for the next window: %v", err)
	}

	return nil
}

// find are the page's windows now, from front to back.
func (p *windowPin) find() []uintptr {
	return slices.DeleteFunc(p.visible(pinClass), func(hwnd uintptr) bool {
		return strings.Trim(p.title(hwnd), directionMarks) != pinTitle || !showsAlone(p.exe(hwnd))
	})
}

// set keeps windows, from front to back, on top, or no longer, and returns
// why one isn't so, or that there is none. Each gets in front of those set
// before, so the front one is the last: they stay in their order.
func (p *windowPin) set(windows []uintptr, keep bool) error {
	if len(windows) == 0 {
		return errNoPageWindow
	}

	var failed error

	for _, hwnd := range slices.Backward(windows) {
		err := p.setOnTop(hwnd, keep)
		if err == nil && p.onTop(hwnd) != keep {
			err = errPinIgnored
		}

		failed = errors.Join(failed, err)
	}

	return failed
}

// left reports whether the pilot left the pin on, not where that can't be
// read, which is logged.
func (p *windowPin) left() bool {
	if p.dir == "" {
		return false
	}

	text, err := userfolders.ReadAppFile(filepath.Join(p.dir, pinFile))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		p.log.Printf("window: opened, and not kept on top: %s: %v", pinFile, err)
	}

	return err == nil && userfolders.FirstLine(text) == prose.OnOff(true)
}
