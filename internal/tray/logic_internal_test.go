package tray

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf16"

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
		{restartTitle, restartText},
		{RoutesProblemTitle, ""},
		{welcomeTitle, welcomeRestartText},
		{welcomeTitle, welcomeStartsText + " " + restartText},
		{ProblemTitle, ""},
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
		routeStatus:  []string{"Route: EDDP-EDAC (route 2 of 3)", "GTN: SKYDEMON ready"},
		hasLog:       true,
		settings:     true,
		check:        true,
	})

	var ids []int

	texts := make([]string, 0, len(items))

	for _, item := range items {
		if item.id != 0 {
			ids = append(ids, item.id)
		}

		texts = append(texts, item.text)
	}

	if !slices.Equal(ids,
		[]int{
			idVATSIM, idSimBrief, idImport, idLook, idMSFSPlan, idSettings, idCheck, idLog,
			idHelp, idQuit,
		}) {
		t.Errorf("command IDs %v", ids)
	}

	want := []string{
		"SkyDemonConnect v1.2.3",
		"Waiting for MSFS",
		"UDP: 127.0.0.1",
		"NMEA: COM11 at 115200",
		"Route: EDDP-EDAC (route 2 of 3)",
		"GTN: SKYDEMON ready",
		"",
		vatsimText,
		simbriefText,
		importText,
		lookText,
		msfsPlanText,
		"",
		settingsText,
		checkText,
		"Open log",
		helpText,
		"",
		"Quit",
	}
	if !slices.Equal(texts, want) {
		t.Errorf("menu %q, want %q", texts, want)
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

// Import latest SimBrief plan comes right after Plan in SimBrief, and
// Check SimBrief now after it, also with -no-route, as they only need
// SkyDemon's routes folder; without the app's import, or its watch, each
// is greyed out.
func TestMenuImport(t *testing.T) {
	t.Parallel()

	look := menuItem{text: lookText, id: idLook}

	for _, tc := range []struct {
		name       string
		state      menuState
		want, then menuItem
	}{
		{"on", menuState{}, menuItem{text: importText, id: idImport}, look},
		{
			"routes off",
			menuState{noVATSIM: routesOffText, noSimBrief: routesOffText},
			menuItem{text: importText, id: idImport},
			look,
		},
		{"no import", menuState{noImport: true}, menuItem{text: importText}, look},
		{
			"no watch",
			menuState{noLook: true},
			menuItem{text: importText, id: idImport},
			menuItem{text: lookText},
		},
	} {
		items := menu(&tc.state)

		i := slices.IndexFunc(items, func(m menuItem) bool {
			return strings.HasPrefix(m.text, "Plan in SimBrief")
		})
		if i < 0 || i+2 >= len(items) || items[i+1] != tc.want || items[i+2] != tc.then {
			t.Errorf("%s: menu %+v, want %+v and %+v after Plan in SimBrief", tc.name, items,
				tc.want, tc.then)
		}
	}
}

// Save route for MSFS comes right after Check SimBrief now, and is
// greyed out with -no-route, saying why.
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

		i := slices.IndexFunc(items, func(m menuItem) bool { return m.text == lookText })
		if i < 0 || i+1 >= len(items) || items[i+1] != tc.want {
			t.Errorf("%s: menu %+v, want %+v after the check", tc.name, items, tc.want)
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

	if n := h.take(); n == nil || n.text != "b" || !n.isErr || h.take() != nil {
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

// A balloon's title and text longer than NOTIFYICONDATAW holds are cut
// with an ellipsis, counted in UTF-16 units, never in the middle of a
// character, rather than cut by Windows without one.
func TestFitUTF16(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		in   string
		size int
		want string
	}{
		{"", 4, ""},
		{"abc", 4, "abc"},
		{"abcd", 4, "ab…"},
		{"äöüß", 4, "äö…"},
		{"a😀b", 4, "a…"}, // the emoji is two units
		{"ab😀", 4, "ab…"},
	} {
		if got := fitUTF16(tc.in, tc.size); got != tc.want {
			t.Errorf("fitUTF16(%q, %d) = %q, want %q", tc.in, tc.size, got, tc.want)
		}
	}

	// Cut for Windows only: the balloon kept to show stays whole, as the
	// problem it tells is compared with it.
	long := strings.Repeat("x", 300)
	noIcon := &tray{}
	noIcon.balloonWith(balloonText{title: long, text: long}, nil)

	n := len(utf16.Encode([]rune(noIcon.nid.info)))
	if n != MaxBalloon-1 || !strings.HasSuffix(noIcon.nid.info, "…") {
		t.Errorf("text of %d units: %q", n, noIcon.nid.info)
	}

	if n := len(utf16.Encode([]rune(noIcon.nid.infoTitle))); n != maxBalloonTitle-1 {
		t.Errorf("title of %d units: %q", n, noIcon.nid.infoTitle)
	}

	if noIcon.pending.text != long || noIcon.pending.title != long {
		t.Errorf("kept cut: %+v", noIcon.pending)
	}
}
