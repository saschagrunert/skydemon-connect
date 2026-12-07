package main

import (
	"errors"
	"maps"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// The file takes the options Start with MSFS passed on, as the command
// line does but without the dash, also with one, in quotes or on or off
// alone; comments and blank lines are left out, and lines that are wrong
// are noted, without the text of one that is no setting, which may be a
// key pasted into the wrong file.
func TestParseSettings(t *testing.T) {
	t.Parallel()

	text := "# comment\r\n\r\n udp = 127.0.0.1,192.168.1.23 \r\n-no-traffic\r\n" +
		"routes=\"D:\\My Routes\"\r\nname=My Sim\r\nopenaip-key=secret\r\ndemo=true\r\n" +
		"com\r\nbaud=9600\r\nbaud=19200\r\n0123456789abcdefsecret\r\n"

	values, notes := parseSettings(text)

	want := map[string]string{
		"udp":        "127.0.0.1,192.168.1.23",
		"no-traffic": "true",
		"routes":     `D:\My Routes`,
		"name":       "My Sim",
		"baud":       "19200",
	}
	if !maps.Equal(values, want) {
		t.Errorf("values %v, want %v", values, want)
	}

	wantNotes := []string{
		"line 7: no setting, left out",
		"line 8: no setting, left out",
		"line 9: com without a value, left out",
		"line 12: no setting, left out",
	}
	if !slices.Equal(notes, wantNotes) {
		t.Errorf("notes %q, want %q", notes, wantNotes)
	}

	if joined := strings.Join(notes, " "); strings.Contains(joined, "secret") ||
		strings.Contains(joined, "openaip") {
		t.Error("a note names an unknown line's text")
	}
}

// -com and -baud go first, which the others may need, then by name.
func TestSettingOrder(t *testing.T) {
	t.Parallel()

	values := map[string]string{"udp": "", "baud": "1", "com": "COM1", "name": "x", "no-route": "1"}
	if got, want := settingOrder(values), []string{
		"com", "baud", "name", "no-route", "udp",
	}; !slices.Equal(got, want) {
		t.Errorf("%q, want %q", got, want)
	}
}

// The settings fill in the options not given, each unless it is wrong
// alone or with those before; what was given stays, also what Start with
// MSFS passes on.
func TestWithSettings(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		args   []string
		values map[string]string
		check  func(c *config) bool
		notes  []string
	}{
		{
			"none", nil, nil,
			func(c *config) bool { return c.udp == targets.Auto && len(c.notes) == 0 },
			nil,
		},
		{
			"a tablet and no traffic", nil,
			map[string]string{"udp": "127.0.0.1,192.168.1.23", "no-traffic": "true"},
			func(c *config) bool {
				return c.udp == "127.0.0.1,192.168.1.23" && c.noTraffic && !c.spec.Dynamic() &&
					len(c.passOn) == 0 && len(c.given) == 0
			},
			[]string{"using no-traffic=true udp=127.0.0.1,192.168.1.23"},
		},
		{
			"the command line goes first",
			[]string{"-udp", "192.168.1.9", "-auto"},
			map[string]string{"udp": "192.168.1.23", "no-route": "true"},
			func(c *config) bool {
				return c.udp == "192.168.1.9" && c.noRoute && c.auto &&
					slices.Equal(c.passOn, []string{"-udp=192.168.1.9"}) &&
					slices.Equal(c.args, []string{"-udp", "192.168.1.9", "-auto"})
			},
			[]string{"using no-route=true", "udp=192.168.1.23 left out: -udp given"},
		},
		{
			"wrong values are left out", nil,
			map[string]string{"baud": "9600", "udp": "", "name": "a,b", "routes": "Routes"},
			func(c *config) bool {
				return c.udp == targets.Auto && c.baud == defaultBaud && c.name == "MSFS" &&
					c.routes == ""
			},
			[]string{
				"baud=9600 left out: -baud only works with -com",
				"name=a,b left out: " + errName.Error(),
				"routes=Routes left out: " + errRoutesPath.Error(),
				"udp= left out: " + errNoOut.Error(),
			},
		},
		{
			"-com first", nil,
			map[string]string{"baud": "9600", "udp": "", "com": "COM11"},
			func(c *config) bool { return c.com == "COM11" && c.baud == 9600 && c.spec.Empty() },
			[]string{"using com=COM11 baud=9600 udp="},
		},
		{
			"with -test-traffic",
			[]string{"-test-traffic"},
			map[string]string{"no-traffic": "true"},
			func(c *config) bool { return !c.noTraffic && c.testTraffic },
			[]string{"no-traffic=true left out: " + errTestTraffic.Error()},
		},
	} {
		c := withSettings(flags(t, tc.args...), tc.values)

		if !tc.check(&c) {
			t.Errorf("%s: %+v", tc.name, c)
		}

		if !slices.Equal(c.notes, tc.notes) {
			t.Errorf("%s: notes %q, want %q", tc.name, c.notes, tc.notes)
		}
	}
}

// The run state comes through settings that parse the options anew, all
// of it.
func TestWithSettingsKeepsRunState(t *testing.T) {
	t.Parallel()

	c := flags(t, "-auto")
	c.settingsDir, c.prepared, c.waited, c.askedOther = "dir", errSim, time.Second, true
	c.msfs = fakeMSFS{exited: true}

	got := withSettings(c, map[string]string{"no-route": "true"})
	if !got.noRoute || !reflect.DeepEqual(got.runState, c.runState) {
		t.Errorf("run state %+v, want %+v", got.runState, c.runState)
	}
}

// A file that isn't there is no settings; one that is gives its values,
// and notes with its name.
func TestConfigure(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	c := configure(flags(t), dir)
	if c.udp != targets.Auto || len(c.notes) != 0 {
		t.Errorf("no file: %+v", c)
	}

	err := os.WriteFile(filepath.Join(dir, settingsfile.Name),
		[]byte("\uFEFFudp=192.168.1.23\nfoo=1\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	c = configure(flags(t), dir)
	if want := []string{
		"settings.txt line 2: no setting, left out", "using udp=192.168.1.23",
	}; c.udp != "192.168.1.23" || !slices.Equal(c.notes, want) {
		t.Errorf("udp %q, notes %q, want %q", c.udp, c.notes, want)
	}
}

// An old exe.xml entry's options that the settings can hold: not local
// ones, nor those at their default. Those that can't be read are
// dropped, as the line has them, with why; the others are read all the
// same, also with a value of their own.
func TestEntryOptions(t *testing.T) {
	t.Parallel()

	got, dropped, err := entryOptions(`-auto -udp=127.0.0.1,192.168.1.23 "-name=My Sim" ` +
		`-console -baud=115200 -no-traffic`)
	if err != nil || dropped != nil {
		t.Fatal(dropped, err)
	}

	want := []settingsfile.Setting{
		{Name: "name", Value: "My Sim"},
		{Name: "no-traffic", Value: "true"},
		{Name: "udp", Value: "127.0.0.1,192.168.1.23"},
	}
	if !slices.Equal(got, want) {
		t.Errorf("%+v, want %+v", got, want)
	}

	for _, tc := range []struct {
		line    string
		want    []settingsfile.Setting
		dropped []string
		err     error
	}{
		{"-auto -nope", nil, []string{"-nope"}, errUnknown},
		{"-auto -udp", nil, []string{"-udp"}, errNoValue},
		{
			"-auto -nope -udp 192.168.1.9 -baud fast stray -no-traffic",
			[]settingsfile.Setting{
				{Name: "no-traffic", Value: "true"}, {Name: "udp", Value: "192.168.1.9"},
			},
			[]string{"-nope", "-baud fast", "stray"},
			errNotOption,
		},
	} {
		got, dropped, err := entryOptions(tc.line)
		if !slices.Equal(got, tc.want) || !slices.Equal(dropped, tc.dropped) ||
			!errors.Is(err, tc.err) {
			t.Errorf("%q: %+v, dropped %q, %v", tc.line, got, dropped, err)
		}
	}
}

func TestSameValue(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, a, b string
		want       bool
	}{
		{"no-traffic", "true", "1", true},
		{"no-traffic", "true", "false", false},
		{"baud", "9600", "+9600", true},
		{"udp", "auto", "auto", true},
		{"udp", "auto", "AUTO", false},
		{"baud", "x", "x", true},
	} {
		if got := sameValue(tc.name, tc.a, tc.b); got != tc.want {
			t.Errorf("%s %q %q: %v", tc.name, tc.a, tc.b, got)
		}
	}
}

// A tablet's address goes with this PC's, empty is auto, this PC's own
// address is this PC alone and a list stays as typed; reading -udp back
// gives what was typed. Auto with a tablet, which would get every
// position twice, and nowhere are refused.
func TestTablet(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		typed, udp, back string
		err              error
	}{
		{"", targets.Auto, "", nil},
		{" 192.168.1.23 ", "127.0.0.1,192.168.1.23", "192.168.1.23", nil},
		{"ipad.local:49003", "127.0.0.1,ipad.local:49003", "ipad.local:49003", nil},
		{"auto", "auto", "", nil},
		{" AUTO ", "auto", "", nil},
		{"Auto:4000", "auto:4000", "", errAutoPort},
		{"127.0.0.1", "127.0.0.1", "127.0.0.1", nil},
		{"127.0.0.1:49002", "127.0.0.1:49002", "127.0.0.1:49002", nil},
		{"1.2.3.4,5.6.7.8", "1.2.3.4,5.6.7.8", "1.2.3.4,5.6.7.8", nil},
		{"auto,192.168.1.23", "auto,192.168.1.23", "auto,192.168.1.23", errTabletAuto},
		{
			"192.168.1.23,AUTO:49002", "192.168.1.23,AUTO:49002", "192.168.1.23,AUTO:49002",
			errTabletAuto,
		},
		{"bad host!", "127.0.0.1,bad host!", "bad host!", errNotAnAddr},
		{" , ", ",", ",", errNoTarget},
	} {
		udp := udpFor(tc.typed)
		if udp != tc.udp || tabletOf(udp) != tc.back {
			t.Errorf("%q: udp %q, back %q", tc.typed, udp, tabletOf(udp))
		}

		err := checkTablet(tc.typed)
		if !errors.Is(err, tc.err) {
			t.Errorf("%q: %v, want %v", tc.typed, err, tc.err)
		}
	}

	if got := tabletOf("127.0.0.1:49002, 192.168.1.23"); got != "192.168.1.23" {
		t.Errorf("with the port: %q", got)
	}

	want := `"192.168.1" isn't an IP address or host name, e.g. 192.168.1.23`

	err := checkTablet(" 192.168.1 ")
	if err == nil || err.Error() != want {
		t.Errorf("error %v, want %q", err, want)
	}

	for typed, want := range map[string]string{
		"":                "Sending to this PC and every local network",
		"192.168.1.23":    "Sending to 192.168.1.23 and this PC",
		"127.0.0.1":       "Sending to this PC only",
		"1.2.3.4,5.6.7.8": "Sending to 1.2.3.4,5.6.7.8",
		"AUTO":            "Sending to this PC and every local network",
	} {
		if got := sendingText(typed); got != want {
			t.Errorf("%q: %q, want %q", typed, got, want)
		}
	}
}

// The traffic goes to the feed unless -test-traffic, UDP off or
// -no-traffic; with the settings' switch it is asked for and dropped
// while off.
func TestTrafficOf(t *testing.T) {
	t.Parallel()

	var sending atomic.Bool

	f := feed.New(feed.Outputs{}, testutil.Log(t))

	for _, tc := range []struct {
		args    []string
		sending *atomic.Bool
		want    bool
	}{
		{nil, nil, true},
		{[]string{"-no-traffic"}, nil, false},
		{[]string{"-no-traffic"}, &sending, true},
		{[]string{"-test-traffic"}, &sending, false},
		{[]string{"-udp=", "-com", "COM11"}, &sending, false},
	} {
		if got := trafficOf(flags(t, tc.args...), tc.sending, f) != nil; got != tc.want {
			t.Errorf("%q, switch %v: %v", tc.args, tc.sending != nil, got)
		}
	}

	// What the switch lets through, the feed gets: all while on, none
	// while off.
	traffic := []position.Traffic{{Callsign: "D-EABC", ICAO: 1}}
	got := trafficOf(flags(t), &sending, f)

	for _, on := range []bool{true, false, true} {
		sending.Store(on)
		got(traffic)

		if n := len(f.Traffic()); n != len(traffic) && on || n != 0 && !on {
			t.Errorf("sending %v: feed has %d targets", on, n)
		}
	}

	// Without the switch, all.
	trafficOf(flags(t), nil, f)(traffic)

	if n := len(f.Traffic()); n != 1 {
		t.Errorf("without a switch: feed has %d targets", n)
	}
}

// The settings turn the traffic off at once: the switch, and the feed's
// traffic, which would else go on until the next answer; on again, the
// next answer goes to the feed.
func TestLiveOutputsTraffic(t *testing.T) {
	t.Parallel()

	var sending atomic.Bool

	sending.Store(true)

	f := feed.New(feed.Outputs{}, testutil.Log(t))
	s := newLiveSettings(flags(t), t.TempDir(), testutil.Log(t))
	liveOutputs(s, &outputs{}, nil, &sending, f)

	if s.useUDP != nil || s.useGDL90 != nil || s.useTraffic == nil {
		t.Fatalf("UDP off: useUDP set %v, useGDL90 set %v, useTraffic set %v", s.useUDP != nil,
			s.useGDL90 != nil, s.useTraffic != nil)
	}

	f.SetTraffic([]position.Traffic{{Callsign: "D-EABC", ICAO: 1}})
	s.useTraffic(false)

	if sending.Load() || len(f.Traffic()) != 0 {
		t.Errorf("off: switch %v, feed %v", sending.Load(), f.Traffic())
	}

	s.useTraffic(true)

	if !sending.Load() {
		t.Error("on: switch off")
	}

	// Without the switch, the settings can't.
	off := newLiveSettings(flags(t), t.TempDir(), testutil.Log(t))
	liveOutputs(off, &outputs{}, nil, nil, f)

	if off.useTraffic != nil {
		t.Error("useTraffic without a switch")
	}
}

// testSettings are live settings in a folder of their own, of a copy
// started with args, with what they applied.
type testSettings struct {
	*liveSettings

	udp     []string
	traffic []bool
	gdl90   []bool
	opened  []string
}

func newTestSettings(t *testing.T, args ...string) *testSettings {
	t.Helper()

	c := configure(flags(t, args...), t.TempDir())
	live := &testSettings{liveSettings: newLiveSettings(&c, t.TempDir(), testutil.Log(t))}
	live.useUDP = func(spec *targets.Spec) { live.udp = append(live.udp, spec.Describe()) }
	live.useTraffic = func(on bool) { live.traffic = append(live.traffic, on) }
	live.useGDL90 = func(on bool) { live.gdl90 = append(live.gdl90, on) }
	live.open = func(path string) error {
		live.opened = append(live.opened, path)

		return nil
	}
	live.getenv = func(string) string { return "" }

	return live
}

// item is the setting of s's menu whose text starts with prefix.
func item(t *testing.T, s *liveSettings, prefix string) tray.Setting {
	t.Helper()

	items := s.items()

	i := slices.IndexFunc(items, func(it tray.Setting) bool {
		return strings.HasPrefix(it.Text, prefix)
	})
	if i < 0 {
		t.Fatalf("no item %q in %+v", prefix, items)
	}

	return items[i]
}

// change changes the setting of the item prefix to text, and returns
// what it tells.
func change(t *testing.T, s *liveSettings, prefix, text string) string {
	t.Helper()

	got := item(t, s, prefix)
	if got.Off != "" {
		t.Fatalf("%s is off: %s", prefix, got.Off)
	}

	if got.Ask != nil && got.Ask.Check != nil {
		err := got.Ask.Check(text)
		if err != nil {
			t.Fatalf("%s: %q: %v", prefix, text, err)
		}
	}

	msg, err := got.Change(text)
	if err != nil {
		t.Fatalf("%s: %v", prefix, err)
	}

	return msg
}

func (ts *testSettings) file(t *testing.T, name string) string {
	t.Helper()

	b, err := os.ReadFile(filepath.Join(ts.dir, name))
	if errors.Is(err, os.ErrNotExist) {
		return ""
	}

	if err != nil {
		t.Fatal(err)
	}

	return string(b)
}

// Send to a tablet, Send traffic and Send GDL90 apply at once, and are
// saved.
func TestSettingsLive(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	if it := item(t, s.liveSettings, "Send to a tablet"); it.Ask.Text != "" {
		t.Errorf("tablet at first: %q", it.Ask.Text)
	}

	if msg := change(t, s.liveSettings, "Send to a tablet", "192.168.1.23"); msg !=
		"Sending to 192.168.1.23 and this PC." {
		t.Errorf("tablet: %q", msg)
	}

	if it := item(t, s.liveSettings, "Send to a tablet"); it.Ask.Text != "192.168.1.23" {
		t.Errorf("tablet then: %q", it.Ask.Text)
	}

	change(t, s.liveSettings, "Send to a tablet", "")

	if !strings.HasSuffix(s.file(t, settingsfile.Name), "\r\n") ||
		strings.Contains(s.file(t, settingsfile.Name), "\nudp=") {
		t.Errorf("file %q", s.file(t, settingsfile.Name))
	}

	if it := item(t, s.liveSettings, "Send traffic"); !it.Checked {
		t.Error("traffic off at first")
	}

	if msg := change(t, s.liveSettings, "Send traffic", ""); msg !=
		"Not sending the aircraft around yours." {
		t.Errorf("traffic: %q", msg)
	}

	if it := item(t, s.liveSettings, "Send traffic"); it.Checked {
		t.Error("traffic still on")
	}

	change(t, s.liveSettings, "Send traffic", "")

	want := []string{"udp 127.0.0.1:49002, 192.168.1.23:49002", "auto"}
	if len(s.udp) != 2 || !strings.HasPrefix(s.udp[1], "auto") ||
		!strings.Contains(s.udp[0], "192.168.1.23") {
		t.Errorf("udp %q, want like %q", s.udp, want)
	}

	if !slices.Equal(s.traffic, []bool{false, true}) {
		t.Errorf("traffic %v", s.traffic)
	}

	if it := item(t, s.liveSettings, "Send GDL90"); !it.Checked {
		t.Error("GDL90 off at first")
	}

	if msg := change(t, s.liveSettings, "Send GDL90", ""); msg != "Not sending GDL90." {
		t.Errorf("GDL90: %q", msg)
	}

	if it := item(t, s.liveSettings, "Send GDL90"); it.Checked ||
		!strings.Contains(s.file(t, settingsfile.Name), "no-gdl90=true") {
		t.Errorf("GDL90 still on, file %q", s.file(t, settingsfile.Name))
	}

	if msg := change(t, s.liveSettings, "Send GDL90", ""); msg !=
		"Sending GDL90 on port 4000 too." {
		t.Errorf("GDL90 on: %q", msg)
	}

	if !slices.Equal(s.gdl90, []bool{false, true}) ||
		strings.Contains(s.file(t, settingsfile.Name), "no-gdl90") {
		t.Errorf("GDL90 %v, file %q", s.gdl90, s.file(t, settingsfile.Name))
	}
}

// Without UDP at the start, Send GDL90 is saved for the next start.
func TestSettingsGDL90NextStart(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)
	s.useGDL90 = nil

	if msg := change(t, s.liveSettings, "Send GDL90", ""); msg !=
		"Not sending GDL90. "+restartText {
		t.Errorf("GDL90: %q", msg)
	}

	if !strings.Contains(s.file(t, settingsfile.Name), "no-gdl90=true") {
		t.Errorf("file %q", s.file(t, settingsfile.Name))
	}
}

// A file changed by hand applies from the next start: the menu shows it,
// but nothing is applied.
func TestSettingsByHand(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	err := writeAppFile(s.dir, settingsfile.Name, "no-traffic=true\nno-gdl90\nudp=192.168.1.9\n")
	if err != nil {
		t.Fatal(err)
	}

	if item(t, s.liveSettings, "Send traffic").Checked ||
		item(t, s.liveSettings, "Send GDL90").Checked ||
		item(t, s.liveSettings, "Send to a tablet").Ask.Text != "192.168.1.9" {
		t.Error("the menu doesn't show the file")
	}

	if len(s.udp) != 0 || len(s.traffic) != 0 || len(s.gdl90) != 0 {
		t.Errorf("applied: udp %q, traffic %v, GDL90 %v", s.udp, s.traffic, s.gdl90)
	}
}

// With UDP off in the settings, the tablet's box says so, and an empty
// field keeps it off.
func TestSettingsUDPOff(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	err := writeAppFile(s.dir, settingsfile.Name, "com=COM11\nudp=\n")
	if err != nil {
		t.Fatal(err)
	}

	box := item(t, s.liveSettings, "Send to a tablet").Ask
	if box.Text != "" || !strings.HasSuffix(box.Prompt, udpOffText) {
		t.Errorf("box %+v", box)
	}

	if msg := change(t, s.liveSettings, "Send to a tablet", ""); msg != "UDP stays off." {
		t.Errorf("empty: %q", msg)
	}

	if got := s.file(t, settingsfile.Name); got != "com=COM11\nudp=\n" || len(s.udp) != 0 {
		t.Errorf("file %q, udp %q", got, s.udp)
	}

	change(t, s.liveSettings, "Send to a tablet", "192.168.1.23")

	if values, _, _ := readSettings(s.dir); values["udp"] != "127.0.0.1,192.168.1.23" {
		t.Errorf("values %v", values)
	}
}

// Each box's prompt fits the room the box has for it, also with the
// most it says.
func TestSettingsPromptRoom(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)
	s.getenv = func(string) string { return "set" }

	err := writeAppFile(s.dir, settingsfile.Name, "com=COM11\nudp=\n")
	if err != nil {
		t.Fatal(err)
	}

	for _, it := range s.items() {
		if it.Ask != nil && utf8.RuneCountInString(it.Ask.Prompt) > win.PromptRoom {
			t.Errorf("%s: %d characters, room for %d: %q", it.Text,
				utf8.RuneCountInString(it.Ask.Prompt), win.PromptRoom, it.Ask.Prompt)
		}
	}
}

// A change that applies after a restart tells so whole, also of a folder
// too long for the balloon with it: the folder is cut short instead.
func TestWhenTextFits(t *testing.T) {
	t.Parallel()

	long := "SkyDemon's Routes folder: D:\\" + strings.Repeat("Ü", 200)

	for _, live := range []bool{true, false} {
		got := whenText(long, live)
		if len(got) >= tray.MaxBalloon || !utf8.ValidString(got) ||
			!strings.HasPrefix(got, "SkyDemon's Routes folder: D:\\ÜÜ") ||
			live != strings.HasSuffix(got, "….") || !live && !strings.HasSuffix(got, restartText) {
			t.Errorf("live %v: %d bytes: %q", live, len(got), got)
		}
	}

	if got := whenText("Traffic on", true); got != "Traffic on." {
		t.Errorf("short: %q", got)
	}
}

// SkyDemon routes and their folder apply from the next start, and say so,
// but when back to how the app runs.
func TestSettingsNextStart(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	if msg := change(t, s.liveSettings, "SkyDemon routes", ""); msg !=
		"SkyDemon routes off. "+restartText {
		t.Errorf("routes off: %q", msg)
	}

	if msg := change(t, s.liveSettings, "SkyDemon routes", ""); msg != "SkyDemon routes on." {
		t.Errorf("routes on: %q", msg)
	}

	dir := t.TempDir()

	check := item(t, s.liveSettings, "SkyDemon's Routes folder").Ask.Check

	err := check("Routes")
	if !errors.Is(err, errNotFull) {
		t.Errorf("relative folder: %v", err)
	}

	err = check(filepath.Join(dir, "none"))
	if err == nil {
		t.Error("a folder that isn't there was taken")
	}

	if msg := change(t, s.liveSettings, "SkyDemon's Routes folder", dir); msg !=
		"SkyDemon's Routes folder: "+dir+". "+restartText {
		t.Errorf("folder: %q", msg)
	}

	if it := item(t, s.liveSettings, "SkyDemon's Routes folder"); it.Ask.Text != dir {
		t.Errorf("folder then: %q", it.Ask.Text)
	}

	if len(s.udp) != 0 || len(s.traffic) != 0 {
		t.Errorf("applied at once: %q %v", s.udp, s.traffic)
	}

	// In quotes, as Explorer's Copy as path gives it: taken without.
	quoted := ` "` + dir + `" `

	if msg := change(t, s.liveSettings, "SkyDemon's Routes folder", quoted); msg !=
		"SkyDemon's Routes folder: "+dir+". "+restartText {
		t.Errorf("quoted: %q", msg)
	}

	if values, _, _ := readSettings(s.dir); values["routes"] != dir {
		t.Errorf("quoted, saved: %q", values["routes"])
	}
}

// A routes folder whose check doesn't answer in time, e.g. on a server
// switched off, is taken, and said to be unchecked, rather than hold the
// box and the tray; one that answers is checked.
func TestSettingsFolderUnchecked(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)
	s.folderWait = time.Millisecond

	answer := make(chan error)
	s.isFolder = func(string) error { return <-answer }

	t.Cleanup(func() { close(answer) })

	// A full path on Windows too, as \\server\Routes is.
	offline := filepath.Join(t.TempDir(), "Routes")

	if msg := change(t, s.liveSettings, "SkyDemon's Routes folder", offline); msg !=
		"SkyDemon's Routes folder, "+uncheckedText+": "+offline+". "+restartText {
		t.Errorf("unchecked: %q", msg)
	}

	if values, _, _ := readSettings(s.dir); values["routes"] != offline {
		t.Errorf("saved %q", values["routes"])
	}

	// A folder too long for the balloon is cut short, not the note.
	long := filepath.Join(t.TempDir(), strings.Repeat("Routes", 40))

	if msg := change(t, s.liveSettings, "SkyDemon's Routes folder", long); !strings.HasPrefix(
		msg, "SkyDemon's Routes folder, "+uncheckedText+": ") || !strings.HasSuffix(msg,
		"…. "+restartText) {
		t.Errorf("long, unchecked: %q", msg)
	}

	unchecked, err := checkFolder(
		offline,
		func(string) error { return fileio.ErrNotDir },
		time.Hour,
	)
	if unchecked || !errors.Is(err, fileio.ErrNotDir) {
		t.Errorf("answered: unchecked %v, %v", unchecked, err)
	}
}

// The SimBrief user and the openAIP key go to their own files, which are
// removed when emptied; a key is never told in full.
func TestSettingsFiles(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	err := item(t, s.liveSettings, "SimBrief user").Ask.Check("not a user")
	if err == nil {
		t.Error("a wrong user was taken")
	}

	change(t, s.liveSettings, "SimBrief user", "pilot_1")

	if got := s.file(t, simbriefUserFile); got != "pilot_1\r\n" {
		t.Errorf("user file %q", got)
	}

	_, _, err = simbriefUser(s.dir)
	if err != nil {
		t.Errorf("user: %v", err)
	}

	const key = "0123456789abcdef4f2a"

	err = item(t, s.liveSettings, "openAIP key").Ask.Check("two words")
	if !errors.Is(err, errBadKey) {
		t.Errorf("a wrong key: %v", err)
	}

	msg := change(t, s.liveSettings, "openAIP key", key)
	if strings.Contains(msg, key[:keyHidden]) || !strings.Contains(msg, "ending in 4f2a") ||
		!strings.Contains(msg, restartText) || strings.Contains(msg, "…") {
		t.Errorf("key told as %q", msg)
	}

	// With the routes, it applies at once: they read it anew.
	changes := 0
	s.keyChanged = func() { changes++ }

	msg = change(t, s.liveSettings, "openAIP key", key)
	if changes != 1 || strings.Contains(msg, restartText) || strings.Contains(msg, "…") ||
		!strings.Contains(msg, "from the next route on") {
		t.Errorf("live: %d changes, told %q", changes, msg)
	}

	box := item(t, s.liveSettings, "openAIP key").Ask
	if !box.Secret || box.Text != key {
		t.Errorf("key box %+v", box)
	}

	got, from, err := openAIPKey(s.dir, func(string) string { return "" })
	if got != key || err != nil {
		t.Errorf("key %q from %s: %v", got, from, err)
	}

	if msg := change(t, s.liveSettings, "openAIP key", ""); changes != 2 ||
		msg != "openAIP key removed." {
		t.Errorf("removed: %d changes, told %q", changes, msg)
	}

	change(t, s.liveSettings, "SimBrief user", "")

	if s.file(t, openAIPKeyFile) != "" || s.file(t, simbriefUserFile) != "" {
		t.Error("files not removed")
	}

	if strings.Contains(s.file(t, settingsfile.Name), key) {
		t.Error("the key is in the settings")
	}

	change(t, s.liveSettings, "Open settings file", "")

	if !slices.Equal(s.opened, []string{filepath.Join(s.dir, settingsfile.Name)}) ||
		s.file(t, settingsfile.Name) != settingsfile.Header {
		t.Errorf("opened %q: %q", s.opened, s.file(t, settingsfile.Name))
	}
}

// A settings file of up to 64 KB is read; a larger one isn't, which Open
// settings file tells, and still opens, to be made shorter. Why it isn't
// read is logged once, not each time the menu opens.
func TestSettingsFileTooLarge(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)
	l, logs := testutil.Logger()
	s.l = l
	path := filepath.Join(s.dir, settingsfile.Name)

	long := "udp=192.168.1.23\r\n# " + strings.Repeat("x", 8000) + "\r\n"

	err := os.WriteFile(path, []byte(long), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if it := item(t, s.liveSettings, "Send to a tablet"); it.Ask.Text != "192.168.1.23" {
		t.Errorf("8 KB: tablet %q", it.Ask.Text)
	}

	err = os.WriteFile(path, []byte(long+strings.Repeat("#\r\n", maxSettingsFile)), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	for range 3 {
		if it := item(t, s.liveSettings, "Open settings file"); it.Text !=
			"Open settings file (not used: over 64 KB)" {
			t.Errorf("too large: %q", it.Text)
		}
	}

	if n := strings.Count(logs.String(), "settings: "+path+": file too large"); n != 1 {
		t.Errorf("logged %d times: %q", n, logs)
	}

	change(t, s.liveSettings, "Open settings file", "")

	if !slices.Equal(s.opened, []string{path}) {
		t.Errorf("opened %q", s.opened)
	}

	err = os.WriteFile(path, []byte("udp=192.168.1.23\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if it := item(t, s.liveSettings, "Open settings file"); it.Text != "Open settings file" {
		t.Errorf("shortened: %q", it.Text)
	}
}

// An option given at the start greys its item out, as do -test-traffic
// and UDP off the traffic's, and UDP off GDL90's; without a folder, all
// are.
func TestSettingsOff(t *testing.T) {
	t.Parallel()

	// A full path on Windows too, which "/x" isn't.
	routes := t.TempDir()

	for _, tc := range []struct {
		args       []string
		prefix, of string
	}{
		{[]string{"-udp", "192.168.1.23"}, "Send to a tablet", "-udp given at start"},
		{[]string{"-no-traffic"}, "Send traffic", "-no-traffic given at start"},
		{[]string{"-test-traffic"}, "Send traffic", "-test-traffic given at start"},
		{[]string{"-udp=", "-com", "COM1"}, "Send traffic", "UDP is off"},
		{[]string{"-no-gdl90"}, "Send GDL90", "-no-gdl90 given at start"},
		{[]string{"-udp=", "-com", "COM1"}, "Send GDL90", "UDP is off"},
		{[]string{"-test-traffic"}, "Send GDL90", ""},
		{[]string{"-no-route"}, "SkyDemon routes", "-no-route given at start"},
		{[]string{"-routes", routes}, "SkyDemon's Routes folder", "-routes given at start"},
		{nil, "Send to a tablet", ""},
		{[]string{"-auto", "-udp", "192.168.1.23"}, "Send to a tablet", fromEntryText},
	} {
		s := newTestSettings(t, tc.args...)
		if got := item(t, s.liveSettings, tc.prefix).Off; got != tc.of {
			t.Errorf("%q: %s off %q, want %q", tc.args, tc.prefix, got, tc.of)
		}
	}

	// Once a click on Start with MSFS moved the entry's options into the
	// settings, and replaced the entry, the item says so, rather than to
	// click again, which would remove the entry; until they are gone from
	// the settings. Saved, but with the entry not replaced, e.g. as
	// exe.xml couldn't be changed, it still says to click.
	moved := newTestSettings(t, "-auto", "-udp", "192.168.1.23")

	_, err := moved.saveOptions(nil)
	if err != nil {
		t.Fatal(err)
	}

	if got := item(t, moved.liveSettings, "Send to a tablet").Off; got != fromEntryText {
		t.Errorf("saved, entry not replaced: %q, want %q", got, fromEntryText)
	}

	moved.optionsMoved(true)

	if got := item(t, moved.liveSettings, "Send to a tablet").Off; got != movedText {
		t.Errorf("moved: %q, want %q", got, movedText)
	}

	// Unticked again: the entry is gone, and with it what moved.
	moved.optionsMoved(false)

	if got := item(t, moved.liveSettings, "Send to a tablet").Off; got != fromEntryText {
		t.Errorf("moved, then removed: %q, want %q", got, fromEntryText)
	}

	moved.optionsMoved(true)

	err = removeAppFile(moved.dir, settingsfile.Name)
	if err != nil {
		t.Fatal(err)
	}

	if got := item(t, moved.liveSettings, "Send to a tablet").Off; got != fromEntryText {
		t.Errorf("moved, then gone: %q, want %q", got, fromEntryText)
	}

	none := newLiveSettings(flags(t), "", testutil.Log(t))
	for _, it := range none.items() {
		if it.Off != noFolderText {
			t.Errorf("without a folder: %+v", it)
		}
	}
}

// Start with MSFS saves this copy's options, and the old entries' but for
// those the settings have with another value, which it names; until then
// they aren't saved.
func TestSaveOptions(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t, "-auto", "-name", "My Sim", "-no-traffic")

	if s.optionsSaved() {
		t.Error("saved at first")
	}

	change(t, s.liveSettings, "SkyDemon routes", "")

	got, err := s.saveOptions([]string{
		"-auto -udp=127.0.0.1,192.168.1.23 -name=Old -no-route=false -console",
		"-auto -udp=192.168.1.9 -no-route -name=\"My Sim\"",
	})
	if err != nil {
		t.Fatal(err)
	}

	want := []string{"name=My Sim", "no-traffic=true", "udp=127.0.0.1,192.168.1.23"}
	if !slices.Equal(got.Saved, want) {
		t.Errorf("saved %q, want %q", got.Saved, want)
	}

	if want := []string{"name=Old", "udp=192.168.1.9"}; !slices.Equal(got.Skipped, want) ||
		got.Dropped != nil {
		t.Errorf("left out %q, want %q; dropped %q", got.Skipped, want, got.Dropped)
	}

	values, _, _ := readSettings(s.dir)
	if values["no-route"] != "true" || values["udp"] != "127.0.0.1,192.168.1.23" ||
		values["name"] != "My Sim" || !s.optionsSaved() {
		t.Errorf("values %v", values)
	}

	// Saved already: nothing more.
	got, err = s.saveOptions(nil)
	if err != nil || got.Saved != nil || got.Skipped != nil {
		t.Errorf("again: %+v, %v", got, err)
	}

	if !newTestSettings(t).optionsSaved() {
		t.Error("no options: not saved")
	}
}

// The options of an entry that can't be read are dropped, named and
// logged, and the others saved, so that the entry, which MSFS can't start
// the app with, can be replaced, and then removed.
func TestSaveOptionsUnreadable(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t, "-name", "My Sim")

	var logs *testutil.Buffer

	s.l, logs = testutil.Logger()

	got, err := s.saveOptions([]string{"-auto -udp=192.168.1.9", "-auto -nope -no-route -udp"})
	if err != nil {
		t.Fatal(err)
	}

	if want := []string{"name=My Sim", "udp=192.168.1.9", "no-route=true"}; !slices.Equal(
		got.Saved, want) || !slices.Equal(got.Dropped, []string{"-nope", "-udp"}) {
		t.Errorf("saved %q, want %q; dropped %q", got.Saved, want, got.Dropped)
	}

	if !strings.Contains(logs.String(), `the old entry "-auto -nope -no-route -udp": `+
		"dropped what can't be read: -nope -udp (") {
		t.Errorf("log %q", logs)
	}
}

// The settings file is read at the start, and Send to a tablet in the
// running app's menu sends there at once.
func TestStartFeedSettings(t *testing.T) {
	t.Parallel()

	first, second := testutil.ListenUDP(t), testutil.ListenUDP(t)
	dir := t.TempDir()

	err := writeAppFile(dir, settingsfile.Name, "udp="+first.LocalAddr().String()+"\n")
	if err != nil {
		t.Fatal(err)
	}

	c := configure(flags(t, "-demo"), dir)

	r, err := startFeed(t.Context(), &c, input{sim: simconnect.Run, settingsDir: dir},
		testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}
	defer r.stop()

	received := func(conn net.PacketConn) bool {
		t.Helper()

		err := conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		if err != nil {
			t.Fatal(err)
		}

		buf := make([]byte, 512)
		_, _, err = conn.ReadFrom(buf)

		return err == nil
	}

	if !received(first) {
		t.Fatal("nothing sent to the settings' target")
	}

	change(t, r.settings, "Send to a tablet", second.LocalAddr().String())

	if !received(second) {
		t.Error("nothing sent to the tablet set in the menu")
	}
}
