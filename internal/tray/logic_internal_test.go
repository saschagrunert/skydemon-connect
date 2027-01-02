package tray

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf16"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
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
		{welcomeTitle, welcomeRestartStartsText},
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
		destinations: []string{"UDP: 127.0.0.1", "UDP: 192.168.1.23"},
		routeStatus:  []string{"Route: EDDP-EDAC (route 2 of 3)", "GTN: SKYDEMON ready"},
		hasLog:       true,
		settings:     true,
		check:        true,
		report:       true,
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
			idVATSIM, idCopyPlan, idSimBrief, idImport, idMSFSPlan, idCharts, idPlanner,
			idWindow, idSettings, idCheck, idLog, idReport, idHelp, idQuit,
		}) {
		t.Errorf("command IDs %v", ids)
	}

	want := []string{
		"SkyDemonConnect v1.2.3",
		"Waiting for MSFS",
		"UDP: 127.0.0.1",
		"UDP: 192.168.1.23",
		"Route: EDDP-EDAC (route 2 of 3)",
		"GTN: SKYDEMON ready",
		"",
		vatsimText,
		copyPlanText,
		simbriefText,
		importText,
		msfsPlanText,
		chartsText,
		plannerText,
		"",
		windowText,
		settingsText,
		checkText,
		"Open log",
		reportText,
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

// With -no-route, File on VATSIM, Copy ICAO flight plan, right after it,
// and Plan in SimBrief, after that, are greyed out and say why.
func TestMenuVATSIM(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why              string
		file, copy, plan menuItem
	}{
		{
			"",
			menuItem{text: vatsimText, id: idVATSIM},
			menuItem{text: copyPlanText, id: idCopyPlan},
			menuItem{text: simbriefText, id: idSimBrief},
		},
		{
			routesOffText,
			menuItem{text: "File on VATSIM (SkyDemon routes are off)"},
			menuItem{text: "Copy ICAO flight plan (SkyDemon routes are off)"},
			menuItem{text: "Plan in SimBrief (SkyDemon routes are off)"},
		},
	} {
		items := menu(&menuState{noVATSIM: tc.why, noCopyPlan: tc.why, noSimBrief: tc.why})

		i := slices.IndexFunc(items, func(m menuItem) bool {
			return strings.HasPrefix(m.text, "File on VATSIM")
		})
		if want := []menuItem{tc.file, tc.copy, tc.plan}; i < 0 || i+3 > len(items) ||
			!slices.Equal(items[i:i+3], want) {
			t.Errorf("menu %+v, want %+v in it", items, want)
		}
	}

	// Each says for itself.
	items := menu(&menuState{noSimBrief: routesOffText})
	if !slices.Contains(items, menuItem{text: vatsimText, id: idVATSIM}) ||
		slices.ContainsFunc(items, func(m menuItem) bool { return m.id == idSimBrief }) {
		t.Errorf("menu %+v", items)
	}
}

// With -no-route, Open in Navigraph Charts and Open in the planner are greyed
// out alike; of several routes, the first is a submenu of them, and the second
// stays one item, as the planner opens the whole trip.
func TestMenuChartsAndPlanner(t *testing.T) {
	t.Parallel()

	two := []FormRoute{{Number: 1, Name: "EDMK-EDNV", Now: true}, {Number: 2}}

	items := menu(&menuState{routes: two})

	i := slices.IndexFunc(items, func(m menuItem) bool { return m.text == chartsRoutesText })
	if i < 0 || items[i].id != 0 || items[i].sub == nil ||
		!slices.Equal(items[i].sub.items, []menuItem{
			{text: "Route 1: EDMK-EDNV (handed out)", id: idChartsRoute + 1},
			{text: "Route 2", id: idChartsRoute + 2},
		}) || items[i+1] != (menuItem{text: plannerText, id: idPlanner}) {
		t.Errorf("menu %+v", items)
	}

	items = menu(&menuState{routes: two, noCharts: routesOffText, noPlanner: routesOffText})
	if !slices.Contains(items,
		menuItem{text: "Open in Navigraph Charts (SkyDemon routes are off)"}) ||
		!slices.Contains(items, menuItem{text: "Open in the planner (SkyDemon routes are off)"}) {
		t.Errorf("greyed out: menu %+v", items)
	}
}

// Of a file of several routes, File on VATSIM, Copy ICAO flight plan and
// Plan in SimBrief are submenus of them, one item for each, the route handed out marked, one
// without a name by its number alone; of one, plain items as before;
// greyed out, as before, whatever the routes.
func TestMenuRoutes(t *testing.T) {
	t.Parallel()

	two := []FormRoute{
		{Number: 1, Name: "EDMK-EDNV", Now: true},
		{Number: 2, Name: "EDNV-EDMK"},
		{Number: 3},
	}

	items := menu(&menuState{routes: two})

	i := slices.IndexFunc(items, func(m menuItem) bool { return m.text == vatsimRoutesText })
	if i < 0 || i+2 >= len(items) || items[i].id != 0 || items[i].sub == nil ||
		items[i+1].text != copyPlanText || items[i+1].sub == nil ||
		items[i+2].text != simbriefRoutesText || items[i+2].sub == nil {
		t.Fatalf("menu %+v", items)
	}

	for _, tc := range []struct {
		item menuItem
		base int
	}{{items[i], idVATSIMRoute}, {items[i+1], idCopyRoute}, {items[i+2], idSimBriefRoute}} {
		want := []menuItem{
			{text: "Route 1: EDMK-EDNV (handed out)", id: tc.base + 1},
			{text: "Route 2: EDNV-EDMK", id: tc.base + 2},
			{text: "Route 3", id: tc.base + 3},
		}
		if !slices.Equal(tc.item.sub.items, want) {
			t.Errorf("%s: %+v, want %+v", tc.item.text, tc.item.sub.items, want)
		}
	}

	// Above them, one that picks the route handed out, where it can.
	items = menu(&menuState{routes: two, useRoute: true})

	i = slices.IndexFunc(items, func(m menuItem) bool { return m.text == useRoutesText })
	if i < 1 || items[i].id != 0 || items[i].sub == nil || !items[i-1].separator ||
		items[i+1].text != vatsimRoutesText || !slices.Equal(items[i].sub.items, []menuItem{
		{text: "Route 1: EDMK-EDNV (handed out)", id: idUseRoute + 1},
		{text: "Route 2: EDNV-EDMK", id: idUseRoute + 2},
		{text: "Route 3", id: idUseRoute + 3},
	}) {
		t.Errorf("to pick the route handed out: menu %+v", items)
	}

	// One route, as without: plain items, and none to pick.
	for _, routes := range [][]FormRoute{nil, two[:1]} {
		items := menu(&menuState{routes: routes, useRoute: true})
		if slices.ContainsFunc(items, func(m menuItem) bool { return m.sub != nil }) ||
			!slices.Contains(items, menuItem{text: vatsimText, id: idVATSIM}) ||
			!slices.Contains(items, menuItem{text: simbriefText, id: idSimBrief}) {
			t.Errorf("%d routes: menu %+v", len(routes), items)
		}
	}

	// Greyed out, each says why, without a submenu.
	items = menu(&menuState{routes: two, noVATSIM: routesOffText, noSimBrief: routesOffText})
	if !slices.Contains(items, menuItem{text: "File on VATSIM (SkyDemon routes are off)"}) ||
		!slices.Contains(items, menuItem{text: "Plan in SimBrief (SkyDemon routes are off)"}) {
		t.Errorf("greyed out: menu %+v", items)
	}

	// A number no item's ID holds is left out.
	sub := routeItems(
		idVATSIMRoute,
		[]FormRoute{{Number: 0}, {Number: maxMenuRoute + 1}, {Number: 2}},
	)
	if !slices.Equal(sub.items, []menuItem{{text: "Route 2", id: idVATSIMRoute + 2}}) {
		t.Errorf("items %+v", sub.items)
	}
}

// The command of a route's item is its form and number; any other none.
func TestRouteCommand(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		cmd, base, number int
		ok                bool
	}{
		{idVATSIMRoute + 1, idVATSIMRoute, 1, true},
		{idVATSIMRoute + maxMenuRoute, idVATSIMRoute, maxMenuRoute, true},
		{idSimBriefRoute + 2, idSimBriefRoute, 2, true},
		{idVATSIMRoute, 0, 0, false},
		{idSimBriefRoute, 0, 0, false},
		{idUseRoute + 3, idUseRoute, 3, true},
		{idCopyRoute, 0, 0, false},
		{idCopyRoute + 4, idCopyRoute, 4, true},
		{idCopyRoute + maxMenuRoute + 1, 0, 0, false},
		{idChartsRoute + 1, idChartsRoute, 1, true},
		{idVATSIM, 0, 0, false},
		{idQuit, 0, 0, false},
	} {
		base, number, ok := routeCommand(tc.cmd)
		if base != tc.base || number != tc.number || ok != tc.ok {
			t.Errorf("%d: %d, %d, %v", tc.cmd, base, number, ok)
		}
	}
}

// Import latest SimBrief plan comes right after Plan in SimBrief, also
// with -no-route, as it only needs SkyDemon's routes folder; without the
// app's import, it is greyed out.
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

// Save route for MSFS comes right after Import latest SimBrief plan, and is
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
		{`Routes: C:\Users\Tom & Jerry`, `Routes: C:\Users\Tom && Jerry`},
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
	if n != balloon.MaxText-1 || !strings.HasSuffix(noIcon.nid.info, "…") {
		t.Errorf("text of %d units: %q", n, noIcon.nid.info)
	}

	if n := len(utf16.Encode([]rune(noIcon.nid.infoTitle))); n != maxBalloonTitle-1 {
		t.Errorf("title of %d units: %q", n, noIcon.nid.infoTitle)
	}

	if noIcon.pending.text != long || noIcon.pending.title != long {
		t.Errorf("kept cut: %+v", noIcon.pending)
	}
}
