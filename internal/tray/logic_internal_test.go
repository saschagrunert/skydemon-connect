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

	if !slices.Equal(ids, []int{idVATSIM, idSimBrief, idMSFS, idLog, idQuit}) {
		t.Errorf("command IDs %v", ids)
	}

	want := []string{
		"SkyDemonConnect v1.2.3", "Waiting for MSFS", "UDP: 127.0.0.1", "NMEA: COM11 at 115200",
		"", vatsimText, simbriefText, startText, "Open log", "", "Quit",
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

// An error of feed.MaxErrLen characters fills the tooltip exactly, as feed's
// status puts it, after the title: feed's budget is this layout.
func TestTooltipBudget(t *testing.T) {
	t.Parallel()

	st := feed.Status{Kind: feed.Failed, Err: strings.Repeat("x", feed.MaxErrLen)}
	if n := len(tooltip(st.String())); n != tooltipRoom {
		t.Errorf("a %d-character error makes a %d-character tooltip, room for %d",
			feed.MaxErrLen, n, tooltipRoom)
	}
}

func TestAddedMessage(t *testing.T) {
	t.Parallel()

	args := []string{"-udp=auto,192.168.1.23:49002", "-com=COM11"}

	for _, tc := range []struct {
		name       string
		args       []string
		hadOptions bool
		want       string
	}{
		// A new entry without options needs no options line.
		{"no options, none before", nil, false, addedText},
		// Replacing one, e.g. with -udp, says that its options are gone.
		{"no options, some before", nil, true, "Options: none (the old entry's options are removed). " + addedText},
		{"options, none before", args, false, "Options: -udp=auto,192.168.1.23:49002 -com=COM11. " + addedText},
		{"options, some before", args, true, "Options: -udp=auto,192.168.1.23:49002 -com=COM11. " + addedText},
	} {
		got := addedMessage(tc.args, tc.hadOptions)
		if got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}

		if len(got) >= 256 {
			t.Errorf("%s: too long for a balloon: %q", tc.name, got)
		}
	}
}
