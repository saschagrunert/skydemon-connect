package tray

import (
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/icon"
)

func TestColour(t *testing.T) {
	t.Parallel()

	seen := map[[3]uint8]feed.Kind{}

	for _, kind := range kinds() {
		c := colour(kind)
		rgb := [3]uint8{c.R(), c.G(), c.B()}

		if other, ok := seen[rgb]; ok {
			t.Errorf("%v and %v share a colour", kind, other)
		}

		seen[rgb] = kind
	}

	if c := colour(feed.Sending); c.G() <= c.R() {
		t.Errorf("sending is not green: %06x", uint32(c))
	}

	if c := colour(feed.Failed); c.R() <= c.G() {
		t.Errorf("failed is not red: %06x", uint32(c))
	}
}

// Each state differs from the others by more than its colour.
func TestGlyph(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		kind feed.Kind
		want icon.Glyph
	}{
		{feed.Sending, icon.Arrow},
		{feed.Waiting, icon.Ring},
		{feed.Failed, icon.Cross},
	} {
		if got := glyph(tc.kind); got != tc.want {
			t.Errorf("%v: glyph %v, want %v", tc.kind, got, tc.want)
		}
	}
}

func TestTracker(t *testing.T) {
	t.Parallel()

	var trk tracker

	for i, step := range []struct {
		kind    feed.Kind
		err     string
		changed bool
	}{
		{feed.Waiting, "", true}, // the first state is logged
		{feed.Waiting, "", false},
		{feed.Sending, "", true},
		{feed.Failed, "a", true},
		{feed.Failed, "a", false}, // one balloon per problem
		{feed.Failed, "b", true},  // another problem gets its own
		{feed.Sending, "", true},
		{feed.Failed, "b", true},
	} {
		if changed := trk.update(step.kind, step.err); changed != step.changed {
			t.Errorf("step %d (%v): changed %v, want %v", i, step.kind, changed, step.changed)
		}
	}
}

// Balloon texts fit NOTIFYICONDATAW's Info (256) and InfoTitle (64), and
// say MSFS, not "the sim".
func TestBalloonTexts(t *testing.T) {
	t.Parallel()

	for _, b := range [][2]string{
		{welcomeTitle, welcomeText},
		{addedTitle, addedText},
		{removedTitle, removedText},
		{restartTitle, restartText},
		{routesProblemTitle, ""},
		{welcomeTitle, welcomeRestartText},
		{welcomeTitle, welcomeStartsText + " " + restartText},
		{problemTitle, ""},
		{"", noLogText}, // a message box, which allows more; checked as a balloon
	} {
		if len(b[0]) >= 64 || len(b[1]) >= 256 {
			t.Errorf("too long: %q", b)
		}

		if strings.Contains(b[0]+b[1], "sim ") {
			t.Errorf("says sim, not MSFS: %q", b)
		}
	}
}

func TestMenu(t *testing.T) {
	t.Parallel()

	items := menu(&menuState{
		version:      "v1.2.3",
		status:       "Waiting for MSFS",
		destinations: []string{"UDP: 127.0.0.1", "NMEA: COM11 at 115200"},
		msfs:         exexml.Ours,
		canStart:     true,
		msfsFound:    true,
		hasLog:       true,
	})

	var ids []int

	texts := make([]string, 0, len(items))

	for _, item := range items {
		if item.id != 0 {
			ids = append(ids, item.id)
		}

		if item.checked && item.id != idMSFS {
			t.Errorf("%q is checked", item.text)
		}

		texts = append(texts, item.text)
	}

	if !slices.Equal(ids,
		[]int{idVATSIM, idSimBrief, idImport, idMSFSPlan, idMSFS, idLog, idQuit}) {
		t.Errorf("command IDs %v", ids)
	}

	want := []string{
		"SkyDemonConnect v1.2.3", "Waiting for MSFS", "UDP: 127.0.0.1", "NMEA: COM11 at 115200",
		"", vatsimText, simbriefText, importText, msfsPlanText, startText, "Open log", "",
		"Quit",
	}
	if !slices.Equal(texts, want) {
		t.Errorf("menu %q, want %q", texts, want)
	}
}

func TestMenuStartWithMSFS(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		msfs      exexml.State
		canStart  bool
		msfsFound bool
		text      string
		id        int
		checked   bool
	}{
		{exexml.Ours, true, true, startText, idMSFS, true},
		{exexml.Absent, true, true, startText, idMSFS, false},
		{exexml.Other, true, true, otherText, idMSFS, false}, // a click replaces it
		{exexml.Ours, false, true, noExeText, 0, false},      // disabled
		{exexml.Absent, true, false, notFoundText, 0, false}, // disabled
		{exexml.Absent, false, false, noExeText, 0, false},   // the exe path first
	} {
		items := menu(&menuState{msfs: tc.msfs, canStart: tc.canStart, msfsFound: tc.msfsFound})

		i := slices.IndexFunc(items, func(m menuItem) bool {
			return m.id == idMSFS || m.text == noExeText || m.text == notFoundText
		})
		if i < 0 {
			t.Fatalf("%v: no Start with MSFS item", tc.msfs)
		}

		if got := items[i]; got.text != tc.text || got.id != tc.id || got.checked != tc.checked {
			t.Errorf("%v, canStart %v, found %v: %+v", tc.msfs, tc.canStart, tc.msfsFound, got)
		}
	}
}

// Without a log, Open log is greyed out instead of failing after a click.
func TestMenuNoLog(t *testing.T) {
	t.Parallel()

	for _, hasLog := range []bool{true, false} {
		items := menu(&menuState{hasLog: hasLog})

		i := slices.IndexFunc(items, func(m menuItem) bool {
			return m.id == idLog || m.text == noLogMenuText
		})

		switch {
		case i < 0:
			t.Fatalf("hasLog %v: no Open log item", hasLog)
		case hasLog && (items[i].id != idLog || items[i].text != "Open log"):
			t.Errorf("with a log: %+v", items[i])
		case !hasLog && items[i].id != 0:
			t.Errorf("without a log: %+v is enabled", items[i])
		}
	}
}

// With -no-route, File on VATSIM and Plan in SimBrief, right after it, are
// greyed out and say why.
func TestMenuVATSIM(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why        string
		file, plan menuItem
	}{
		{"", menuItem{text: vatsimText, id: idVATSIM}, menuItem{text: simbriefText, id: idSimBrief}},
		{
			routesOffText,
			menuItem{text: "File on VATSIM (SkyDemon routes are off)"},
			menuItem{text: "Plan in SimBrief (SkyDemon routes are off)"},
		},
	} {
		items := menu(&menuState{noVATSIM: tc.why, noSimBrief: tc.why})

		i := slices.IndexFunc(items, func(m menuItem) bool {
			return strings.HasPrefix(m.text, "File on VATSIM")
		})
		if i < 0 || i+1 >= len(items) || items[i] != tc.file || items[i+1] != tc.plan {
			t.Errorf("menu %+v, want %+v and %+v", items, tc.file, tc.plan)
		}
	}

	// Each says for itself.
	items := menu(&menuState{noSimBrief: routesOffText})
	if !slices.Contains(items, menuItem{text: vatsimText, id: idVATSIM}) ||
		slices.ContainsFunc(items, func(m menuItem) bool { return m.id == idSimBrief }) {
		t.Errorf("menu %+v", items)
	}
}

// Import latest SimBrief plan comes right after Plan in SimBrief, also
// with -no-route, as it only needs SkyDemon's routes folder; without the
// app's import it is greyed out.
func TestMenuImport(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		state menuState
		want  menuItem
	}{
		{"on", menuState{}, menuItem{text: importText, id: idImport}},
		{
			"routes off",
			menuState{noVATSIM: routesOffText, noSimBrief: routesOffText},
			menuItem{text: importText, id: idImport},
		},
		{"no import", menuState{noImport: true}, menuItem{text: importText}},
	} {
		items := menu(&tc.state)

		i := slices.IndexFunc(items, func(m menuItem) bool {
			return strings.HasPrefix(m.text, "Plan in SimBrief")
		})
		if i < 0 || i+1 >= len(items) || items[i+1] != tc.want {
			t.Errorf("%s: menu %+v, want %+v after Plan in SimBrief", tc.name, items, tc.want)
		}
	}
}

// Save route for MSFS comes right after Import latest SimBrief plan, and
// is greyed out with -no-route, saying why.
func TestMenuMSFSPlan(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		state menuState
		want  menuItem
	}{
		{"on", menuState{}, menuItem{text: msfsPlanText, id: idMSFSPlan}},
		{
			"routes off",
			menuState{noMSFSPlan: routesOffText},
			menuItem{text: "Save route for MSFS (SkyDemon routes are off)"},
		},
	} {
		items := menu(&tc.state)

		i := slices.IndexFunc(items, func(m menuItem) bool { return m.text == importText })
		if i < 0 || i+1 >= len(items) || items[i+1] != tc.want {
			t.Errorf("%s: menu %+v, want %+v after the import", tc.name, items, tc.want)
		}
	}
}

// A note is shown, held while a box is open, and only logged once the
// tray is quitting, also with a box open.
func TestRouteNote(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		boxOpen, quitting bool
		want              noteTo
	}{
		{false, false, noteShown},
		{true, false, noteHeld},
		{false, true, noteLogged},
		{true, true, noteLogged},
	} {
		if got := routeNote(tc.boxOpen, tc.quitting); got != tc.want {
			t.Errorf("box open %v, quitting %v: %v, want %v", tc.boxOpen, tc.quitting, got, tc.want)
		}
	}
}

// The note held while a box is open is the newest; taking it leaves none.
func TestHeldNote(t *testing.T) {
	t.Parallel()

	var h heldNote

	if h.take() != nil || h.hold(note{text: "a", isErr: false}) != nil {
		t.Fatal("not empty")
	}

	if old := h.hold(note{text: "b", isErr: true}); old == nil || old.text != "a" {
		t.Errorf("replaced %+v", old)
	}

	if n := h.take(); n == nil || *n != (note{text: "b", isErr: true}) || h.take() != nil {
		t.Errorf("took %+v", n)
	}
}

// An error of feed.MaxErrLen characters fills the tooltip exactly, as feed's
// status puts it, after the title: feed's budget is this layout.
func TestTooltipBudget(t *testing.T) {
	t.Parallel()

	st := feed.Status{Kind: feed.Failed, Err: strings.Repeat("x", feed.MaxErrLen)}
	if n := len(tooltip(st.String())); n != feed.TooltipRoom {
		t.Errorf("a %d-character error makes a %d-character tooltip, room for %d",
			feed.MaxErrLen, n, feed.TooltipRoom)
	}
}

func TestAddedMessage(t *testing.T) {
	t.Parallel()

	saved := []string{"udp=127.0.0.1,192.168.1.23", "com=COM11"}
	skipped := []string{"udp=192.168.1.9"}
	many := make([]string, 12)

	for i := range many {
		many[i] = "routes=D:\\SkyDemon\\Routes" + strings.Repeat("x", i)
	}

	for _, tc := range []struct {
		name    string
		options SavedOptions
		want    string
	}{
		// A new entry, or options saved already, needs no settings line.
		{"none saved", SavedOptions{}, addedText},
		{
			"some saved",
			SavedOptions{Saved: saved},
			"Saved as settings: udp=127.0.0.1,192.168.1.23 com=COM11. " + addedText,
		},
		{
			"some left out",
			SavedOptions{Saved: saved, Skipped: skipped},
			"Saved as settings: udp=127.0.0.1,192.168.1.23 com=COM11. " +
				"Left out, as the settings have others: udp=192.168.1.9. " + addedText,
		},
		{
			"some dropped",
			SavedOptions{Dropped: []string{"-nope", "-udp"}},
			"Dropped, as they can't be read: -nope -udp. " + addedText,
		},
		{
			"too many",
			SavedOptions{Saved: many, Skipped: many},
			"Options saved as settings: 12. " +
				"Options left out, as the settings have others: 12 (see the log). " + addedText,
		},
		// Counted, all three leave no room for the general text.
		{
			"too many of each",
			SavedOptions{Saved: many, Skipped: many, Dropped: many},
			"Options saved as settings: 12. " +
				"Options left out, as the settings have others: 12 (see the log). " +
				"Options dropped, as they can't be read: 12 (see the log). ",
		},
	} {
		got := addedMessage(tc.options)
		if got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}

		if len(got) >= MaxBalloon {
			t.Errorf("%s: too long for a balloon: %q", tc.name, got)
		}
	}
}

// After a Start with MSFS that changed some files only, the box names the
// options saved, and those left out or dropped only if every old entry
// was replaced: else the log does.
func TestPartlySaved(t *testing.T) {
	t.Parallel()

	all := SavedOptions{
		Saved: []string{"name=My Sim"}, Skipped: []string{"udp=192.168.1.9"},
		Dropped: []string{"-nope"},
	}

	for _, tc := range []struct {
		name  string
		saved SavedOptions
		done  bool
		want  string
	}{
		{"none", SavedOptions{}, false, ""},
		{
			"all replaced", all, true, "Saved as settings: name=My Sim. Left out, as the " +
				"settings have others: udp=192.168.1.9. Dropped, as they can't be read: -nope.",
		},
		{"one left", all, false, "Saved as settings: name=My Sim. " + partlyLog},
		{"one left, saved only", SavedOptions{Saved: all.Saved}, false, "Saved as settings: name=My Sim."},
	} {
		if got := partlySaved(tc.saved, tc.done); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// A "&" in a menu's text, e.g. of a folder, shows as one, not as the
// next character's key.
func TestMenuText(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ in, want string }{
		{"Open log", "Open log"},
		{`NMEA: C:\Users\Tom & Jerry`, `NMEA: C:\Users\Tom && Jerry`},
		{"&&", "&&&&"},
		{"", ""},
	} {
		if got := menuText(tc.in); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.in, got, tc.want)
		}
	}
}
