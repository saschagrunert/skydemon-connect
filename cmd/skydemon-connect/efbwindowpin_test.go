package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

const (
	testEdge    = `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`
	testFirefox = `C:\Program Files\Mozilla Firefox\firefox.exe`
)

var errSetWindowPos = errors.New("SetWindowPos: Access is denied")

// testWindow is a window of testWindows: its class, title and process's
// exe, whether it is kept on top, and what having it so does: fails, or
// nothing, with stays.
type testWindow struct {
	class, title, exe string
	onTop             bool
	err               error
	stays             bool
}

// pageAt is a window of the page of the browser exe.
func pageAt(exe string) *testWindow {
	return &testWindow{class: "Chrome_WidgetWin_1", title: "SkyDemonConnect", exe: exe}
}

// testWindows are a PC's windows from front to back, each its number from 1
// on, nil once closed.
type testWindows []*testWindow

// calls are the windowCalls of w.
func (w *testWindows) calls() windowCalls {
	numbered := func(hwnd uintptr) *testWindow { return (*w)[hwnd-1] }

	return windowCalls{
		visible: func(class string) []uintptr {
			var found []uintptr

			for i, of := range *w {
				if of != nil && of.class == class {
					found = append(found, uintptr(i+1))
				}
			}

			return found
		},
		title: func(hwnd uintptr) string { return numbered(hwnd).title },
		exe:   func(hwnd uintptr) string { return numbered(hwnd).exe },
		onTop: func(hwnd uintptr) bool { return numbered(hwnd).onTop },
		setOnTop: func(hwnd uintptr, on bool) error {
			if of := numbered(hwnd); of.err != nil || of.stays {
				return of.err
			}

			numbered(hwnd).onTop = on

			return nil
		},
	}
}

// onTop are the numbers of those kept on top.
func (w *testWindows) onTop() []int {
	var top []int

	for i, of := range *w {
		if of != nil && of.onTop {
			top = append(top, i+1)
		}
	}

	return top
}

// testPin is the app's window with w, whose pin is saved in dir.
func testPin(t *testing.T, w *testWindows, dir string) *pageWindow {
	t.Helper()

	p := newPageWindow(testutil.Log(t), nil)
	p.pin.windowCalls, p.pin.dir = w.calls(), dir

	return p
}

// showsPin is whether the page's pin is on, as p tells the page as it asks.
func showsPin(t *testing.T, p *pageWindow) bool {
	t.Helper()

	return askedState(t.Context(), p, efbwindow.URL).Get("Skydemonconnect-Pinned") != ""
}

// clickPin clicks the page's pin, and reports whether it did what it is for.
func clickPin(t *testing.T, p *pageWindow, on string) bool {
	t.Helper()

	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, efbwindow.URL+"pin",
		strings.NewReader(`{"on":`+on+`}`))
	r.Header.Set("Skydemonconnect-Window", "1")
	r.Header.Set("Origin", strings.TrimSuffix(efbwindow.URL, "/"))
	r.Header.Set("Content-Type", "application/json")

	rec := httptest.NewRecorder()
	p.ServeHTTP(rec, r)

	return rec.Code == http.StatusNoContent
}

// The pin keeps the page's own windows on top, all of them, and no other:
// neither one with tabs, which may show the page, nor another program's of
// that class or title. A browser in Hebrew or Arabic has marks around it.
func TestWindowPin(t *testing.T) {
	t.Parallel()

	w := testWindows{
		pageAt(testEdge),
		{
			class: "Chrome_WidgetWin_1",
			title: "SkyDemonConnect - Personal - Microsoft Edge",
			exe:   testEdge,
		},
		pageAt(`C:\Users\Tom\AppData\Local\Programs\Editor\Editor.exe`),
		pageAt(testFirefox),
		pageAt(""),
		{class: "SkyDemonConnect", title: "SkyDemonConnect", exe: `C:\SkyDemonConnect.exe`},
		pageAt(`C:\Program Files\Google\Chrome\Application\chrome.exe`),
		{class: "Chrome_WidgetWin_1", title: "\u202aSkyDemonConnect\u202c", exe: testEdge},
		{
			class: "Chrome_WidgetWin_1",
			title: "\u200f\u202aSkyDemonConnect\u202c\u200f",
			exe:   testEdge,
		},
	}
	p := testPin(t, &w, t.TempDir())

	// The browser titles the window as the page is.
	rec := httptest.NewRecorder()
	p.ServeHTTP(
		rec,
		httptest.NewRequestWithContext(t.Context(), http.MethodGet, efbwindow.URL, nil),
	)

	if !strings.Contains(rec.Body.String(), "<title>"+pinTitle+"</title>") {
		t.Errorf("the page isn't titled %q", pinTitle)
	}

	if showsPin(t, p) || w.onTop() != nil {
		t.Errorf("off at first: %v on top", w.onTop())
	}

	if !clickPin(t, p, "true") || !showsPin(t, p) || !slices.Equal(w.onTop(), []int{1, 7, 8, 9}) {
		t.Errorf("clicked: %v on top", w.onTop())
	}

	if !clickPin(t, p, "false") || showsPin(t, p) || w.onTop() != nil {
		t.Errorf("clicked again: %v on top", w.onTop())
	}
}

// The pin shows what Windows tells of the window, also where another
// program changed that, which stays so: a page loaded again changes nothing.
func TestWindowPinShowsTrue(t *testing.T) {
	t.Parallel()

	w := testWindows{pageAt(testEdge)}
	p := testPin(t, &w, t.TempDir())

	if showsPin(t, p) || !clickPin(t, p, "true") {
		t.Error("on before the click, or not after")
	}

	for _, onTop := range []bool{false, true, false} {
		w[0].onTop = onTop

		if got := showsPin(t, p); got != onTop || w[0].onTop != onTop {
			t.Errorf("on top %v, shown as %v, then on top %v", onTop, got, w[0].onTop)
		}
	}
}

// Several windows stay in their order, that clicked in front: Windows puts
// each it keeps on top, or no longer, in front of those before.
func TestWindowPinOrder(t *testing.T) {
	t.Parallel()

	w := testWindows{pageAt(testEdge), pageAt(testEdge), pageAt(testEdge)}
	p := testPin(t, &w, t.TempDir())
	setOnTop := p.pin.setOnTop

	for _, clicked := range []string{"true", "false"} {
		var set []uintptr

		p.pin.setOnTop = func(hwnd uintptr, on bool) error {
			set = append(set, hwnd)

			return setOnTop(hwnd, on)
		}

		if !clickPin(t, p, clicked) || !slices.Equal(set, []uintptr{3, 2, 1}) {
			t.Errorf("clicked %s: set in the order %v", clicked, set)
		}
	}
}

// The next window opens as the pilot left the pin, also after
// SkyDemonConnect started again, and beside one open already.
func TestWindowPinRemembered(t *testing.T) {
	t.Parallel()

	w, dir := testWindows{pageAt(testEdge)}, t.TempDir()
	p := testPin(t, &w, dir)

	opens := func(when string, want bool) {
		t.Helper()

		w = append(w, pageAt(testEdge))

		if got := showsPin(t, p); got != want || w[len(w)-1].onTop != want {
			t.Errorf("%s: pin on %v, on top %v, want %v", when, got, w[len(w)-1].onTop, want)
		}
	}

	opens("never clicked", false)
	clickPin(t, p, "true")
	opens("a second one", true)

	// SkyDemonConnect started again, the windows still open.
	p = testPin(t, &w, dir)
	if !showsPin(t, p) || len(w.onTop()) != 3 {
		t.Errorf("started again: %v on top", w.onTop())
	}

	// Another program took one off the top: the next leaves it so, and the
	// pin, which is for all, is off.
	w[0].onTop = false
	w = append(w, pageAt(testEdge))

	if showsPin(t, p) || !slices.Equal(w.onTop(), []int{2, 3, 4}) {
		t.Errorf("beside one taken off: %v on top", w.onTop())
	}

	// No window is open, then the one that opens with MSFS.
	w = testWindows{nil, nil, nil, nil}

	if showsPin(t, p) {
		t.Error("on without a window")
	}

	opens("once those closed", true)

	clickPin(t, p, "false")
	opens("clicked off", false)

	// Without a folder, or with one that can't be written, for as long as
	// the window is open.
	p.pin.dir = ""
	if !clickPin(t, p, "true") {
		t.Error("without a folder: not done")
	}

	opens("without a folder", false)

	p.pin.dir = filepath.Join(dir, pinFile)
	if !clickPin(t, p, "true") || !showsPin(t, p) {
		t.Error("not saved: not done")
	}

	// Read, not on: as the pilot wrote it.
	p.pin.dir = dir

	for text, want := range map[string]bool{"on": true, "\r\n on\r\n# mine\r\n": true, "off\n": false, "": false} {
		err := os.WriteFile(filepath.Join(dir, pinFile), []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		w = nil

		showsPin(t, p)
		opens(text, want)
	}
}

// A click that does nothing says so, is logged with why, and isn't
// remembered: without a window, where Windows refuses it, or leaves the
// window as it was.
func TestWindowPinNotDone(t *testing.T) {
	t.Parallel()

	refused, stays := pageAt(testEdge), pageAt(testEdge)
	refused.err, stays.stays = errSetWindowPos, true

	for _, tc := range []struct {
		name    string
		windows testWindows
		why     string
	}{
		{"no window", testWindows{pageAt(testFirefox)}, "the EFB page's window isn't found"},
		{"refused", testWindows{refused}, "SetWindowPos: Access is denied"},
		{"the first of two", testWindows{refused, pageAt(testEdge)}, "SetWindowPos: Access is denied"},
		{"the second of two", testWindows{pageAt(testEdge), refused}, "SetWindowPos: Access is denied"},
		{"left as it was", testWindows{stays}, "the window stayed as it was"},
		{
			"both, on one line",
			testWindows{stays, refused},
			"SetWindowPos: Access is denied; the window stayed as it was",
		},
	} {
		logger, out := testutil.Logger()
		p := testPin(t, &tc.windows, t.TempDir())
		p.pin.log = logger

		if clickPin(t, p, "true") || showsPin(t, p) {
			t.Errorf("%s: done", tc.name)
		}

		if want := "window: keep on top: on, not done: " + tc.why + "\n"; out.String() != want {
			t.Errorf("%s: logged %q, want %q", tc.name, out, want)
		}

		if p.pin.left() {
			t.Errorf("%s: remembered", tc.name)
		}
	}
}

// Windows opened that Windows doesn't keep on top are logged once, on one
// line, not with each ask, and shown as they are; and so is a pin that can't
// be read.
func TestWindowPinOpenedNotDone(t *testing.T) {
	t.Parallel()

	refused := pageAt(testEdge)
	refused.err = errSetWindowPos

	for _, tc := range []struct {
		name  string
		saved func(path string) error
		why   string
	}{
		{
			"refused", func(path string) error { return os.WriteFile(path, []byte("on\n"), 0o600) },
			"SetWindowPos: Access is denied; SetWindowPos: Access is denied\n",
		},
		{"not read", func(path string) error { return os.Mkdir(path, 0o700) }, pinFile + ": "},
	} {
		logger, out := testutil.Logger()
		w := testWindows{refused, refused}
		p := testPin(t, &w, t.TempDir())
		p.pin.log = logger

		err := tc.saved(filepath.Join(p.pin.dir, pinFile))
		if err != nil {
			t.Fatal(err)
		}

		for range 2 {
			if showsPin(t, p) {
				t.Errorf("%s: shown on top", tc.name)
			}
		}

		if got := out.String(); strings.Count(got, "\n") != 1 ||
			!strings.HasPrefix(got, "window: opened, and not kept on top: "+tc.why) {
			t.Errorf("%s: logged %q", tc.name, got)
		}
	}
}
