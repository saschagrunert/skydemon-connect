package main

import (
	"errors"
	"fmt"
	"maps"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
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
		"updates\r\nroutes=E:\\R\r\n0123456789abcdefsecret\r\n"

	values, notes := parseSettings(text)

	want := map[string]string{
		"udp":        "127.0.0.1,192.168.1.23",
		"no-traffic": "true",
		"routes":     `E:\R`,
		"name":       "My Sim",
	}
	if !maps.Equal(values, want) {
		t.Errorf("values %v, want %v", values, want)
	}

	const left = "not one of the settings, left out: delete it, or correct it"

	wantNotes := []string{
		"line 7: " + left,
		"line 8: " + left,
		"line 9: updates without a value, left out",
		"line 11: " + left,
	}
	if !slices.Equal(notes, wantNotes) {
		t.Errorf("notes %q, want %q", notes, wantNotes)
	}

	if joined := strings.Join(notes, " "); strings.Contains(joined, "secret") ||
		strings.Contains(joined, "openaip") {
		t.Error("a note names an unknown line's text")
	}
}

// The settings fill in the options not given, each unless it is wrong
// alone or with those given; what was given stays, also what Start with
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
			map[string]string{"udp": ",", "name": "a,b", "routes": "Routes"},
			func(c *config) bool {
				return c.udp == targets.Auto && c.name == "MSFS" && c.routes == "" &&
					slices.Equal(c.unused, []string{"name", "routes", "udp"})
			},
			[]string{
				"name=a,b left out: " + errName.Error(),
				"routes=Routes left out: " + errRoutesPath.Error(),
				"udp=, left out: " + errEmptyUDP.Error(),
			},
		},
		{
			"with -test-traffic",
			[]string{"-test-traffic"},
			map[string]string{"no-traffic": "true"},
			// Right by itself: nothing to correct.
			func(c *config) bool { return !c.noTraffic && c.testTraffic && c.unused == nil },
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
		"settings.txt line 2: not one of the settings, left out: delete it, or correct it",
		"using udp=192.168.1.23",
	}; c.udp != "192.168.1.23" || !slices.Equal(c.notes, want) {
		t.Errorf("udp %q, notes %q, want %q", c.udp, c.notes, want)
	}
}

// An old exe.xml entry's options that the settings can hold: not local
// ones, nor those at their default. Those that don't work are
// dropped, as the line has them, with why; the others are read all the
// same, also with a value of their own.
func TestEntryOptions(t *testing.T) {
	t.Parallel()

	got, dropped, err := entryOptions(`-auto -udp=127.0.0.1,192.168.1.23 "-name=My Sim" ` +
		`-console -updates=releases -no-traffic`)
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
			"-auto -nope -udp 192.168.1.9 -no-route=maybe stray -no-traffic",
			[]settingsfile.Setting{
				{Name: "no-traffic", Value: "true"}, {Name: "udp", Value: "192.168.1.9"},
			},
			[]string{"-nope", "-no-route=maybe", "stray"},
			errNotOption,
		},
		// Read, but wrong by itself: a setting left out at each start.
		{
			"-auto -udp 192.168.1.9 -name=a,b -routes=Routes",
			[]settingsfile.Setting{{Name: "udp", Value: "192.168.1.9"}},
			[]string{"-name=a,b", "-routes=Routes"},
			errRoutesPath,
		},
		// Of a version that sent NMEA to a COM port, with UDP off.
		{
			"-auto -udp= -com COM11 -baud=9600 -name X-Plane",
			[]settingsfile.Setting{{Name: "name", Value: "X-Plane"}},
			nil, nil,
		},
		// A local option isn't saved anyway, read or not.
		{"-auto -demo-lat north", nil, nil, nil},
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
		{"udp", "auto", "auto", true},
		{"udp", "auto", "AUTO", false},
		{"no-traffic", "x", "x", true},
	} {
		if got := sameValue(tc.name, tc.a, tc.b); got != tc.want {
			t.Errorf("%s %q %q: %v", tc.name, tc.a, tc.b, got)
		}
	}
}

// A text to go after others starts lower case; none stays none.
func TestLowerFirst(t *testing.T) {
	t.Parallel()

	for text, want := range map[string]string{
		"Sending to this PC only": "sending to this PC only", "Ärger": "ärger", "": "",
	} {
		if got := lowerFirst(text); got != want {
			t.Errorf("%q: %q, want %q", text, got, want)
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

// The traffic goes to the feed unless -test-traffic or -no-traffic; with
// the settings' switch it is asked for and dropped while off.
func TestTrafficOf(t *testing.T) {
	t.Parallel()

	var sending atomic.Bool

	f := new(fakeFeed)

	for _, tc := range []struct {
		args    []string
		sending *atomic.Bool
		want    bool
	}{
		{nil, nil, true},
		{[]string{"-no-traffic"}, nil, false},
		{[]string{"-no-traffic"}, &sending, true},
		{[]string{"-test-traffic"}, &sending, false},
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

		if n := len(f.traffic()); n != len(traffic) && on || n != 0 && !on {
			t.Errorf("sending %v: feed has %d targets", on, n)
		}
	}

	// Without the switch, all.
	trafficOf(flags(t), nil, f)(traffic)

	if n := len(f.traffic()); n != 1 {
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

	f := new(fakeFeed)
	s := newLiveSettings(flags(t), t.TempDir(), testutil.Log(t))
	liveOutputs(s, nil, &sending, f)

	if s.useTraffic == nil {
		t.Fatal("useTraffic not set")
	}

	f.SetTraffic([]position.Traffic{{Callsign: "D-EABC", ICAO: 1}})
	s.useTraffic(false)

	if sending.Load() || len(f.traffic()) != 0 {
		t.Errorf("off: switch %v, feed %v", sending.Load(), f.traffic())
	}

	s.useTraffic(true)

	if !sending.Load() {
		t.Error("on: switch off")
	}

	// Without the switch, the settings can't.
	off := newLiveSettings(flags(t), t.TempDir(), testutil.Log(t))
	liveOutputs(off, nil, nil, f)

	if off.useTraffic != nil {
		t.Error("useTraffic without a switch")
	}
}

// fakeFeed is the feed's switches, see outputSwitches, keeping the
// traffic set last.
type fakeFeed struct {
	mu   sync.Mutex
	last []position.Traffic
}

func (f *fakeFeed) SetTraffic(t []position.Traffic) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.last = slices.Clone(t)
}

func (*fakeFeed) SetGDL90(bool) {}

// traffic is the traffic set last.
func (f *fakeFeed) traffic() []position.Traffic {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.last
}

// testSettings are live settings in a folder of their own, of a copy
// started with args, with what they applied, and their window.
type testSettings struct {
	*liveSettings

	window  *settingsWindow
	udp     []string
	traffic []bool
	gdl90   []bool
	windows []bool
	plans   []bool
	opened  []string
}

func newTestSettings(t *testing.T, args ...string) *testSettings {
	t.Helper()

	c := configure(flags(t, args...), t.TempDir())
	live := &testSettings{liveSettings: newLiveSettings(&c, t.TempDir(), testutil.Log(t))}
	live.window = &settingsWindow{s: live.liveSettings, msfs: nil, logon: nil, updates: nil}
	live.useUDP = func(spec *targets.Spec) { live.udp = append(live.udp, spec.Describe()) }
	live.useTraffic = func(on bool) { live.traffic = append(live.traffic, on) }
	live.useGDL90 = func(on bool) { live.gdl90 = append(live.gdl90, on) }
	live.useWindow = func(on bool) { live.windows = append(live.windows, on) }
	live.useNewPlans = func(on bool) { live.plans = append(live.plans, on) }
	live.open = func(path string) error {
		live.opened = append(live.opened, path)

		return nil
	}
	live.getenv = func(string) string { return "" }

	return live
}

// field is the field labelled label of the window as it opens now.
func (ts *testSettings) field(t *testing.T, label string) win.FormField {
	t.Helper()

	f := ts.window.window().Form.Field(label)
	if f == nil {
		t.Fatalf("no field %q", label)
	}

	return *f
}

// ok opens the window, changes it with edit, and takes it as OK would:
// the Check of each text field changed, then the form's, whose error it
// returns, else what applying it tells.
func (ts *testSettings) ok(t *testing.T, edit func(f *win.Form)) (tray.Told, error) {
	t.Helper()

	w := ts.window.window()
	before := cloneForm(w.Form)
	edit(w.Form)

	for g := range w.Form.Groups {
		for i := range w.Form.Groups[g].Fields {
			field := &w.Form.Groups[g].Fields[i]

			was := before.Groups[g].Fields[i]
			if field.Off != "" && (field.Text != was.Text || field.Checked != was.Checked ||
				field.Chosen != was.Chosen) {
				t.Fatalf("%s changed, greyed out: %s", field.Label, field.Off)
			}

			if field.Kind == win.FieldText && field.Check != nil && field.Text != was.Text {
				err := field.Check(field.Text)
				if err != nil {
					return tray.Told{}, err
				}
			}
		}
	}

	if w.Form.Check != nil {
		err := w.Form.Check(w.Form)
		if err != nil {
			return tray.Told{}, err
		}
	}

	return w.Apply(w.Form), nil
}

// set is ok of the fields labelled as the keys set to the values: the
// text of a text field, "true" or "false" for a checkbox, the index of a
// choice; it fails the test on an error, and returns what it tells.
func (ts *testSettings) set(t *testing.T, values map[string]string) string {
	t.Helper()

	told, err := ts.ok(t, func(f *win.Form) {
		for label, value := range values {
			field := f.Field(label)
			if field == nil {
				t.Fatalf("no field %q", label)
			}

			switch field.Kind {
			case win.FieldText:
				field.Text = value
			case win.FieldCheck:
				field.Checked = value == "true"
			case win.FieldChoice:
				field.Chosen, _ = strconv.Atoi(value)
			}
		}
	})
	if err != nil {
		t.Fatalf("%v: %v", values, err)
	}

	if told.Text != "" && told.Title != tray.SettingsTitle {
		t.Errorf("%v: told in a box: %q", values, told.Text)
	}

	return told.Text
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

// later is what a change that applies from the next start tells.
func later(what string) string { return laterStart + what + "." }

// Tablet address, Send traffic and Send GDL90 apply at once, and are
// saved; changes made together are saved in one go, and told in one
// balloon.
func TestSettingsLive(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	if got := s.field(t, labelTablet).Text; got != "" {
		t.Errorf("tablet at first: %q", got)
	}

	if msg := s.set(t, map[string]string{labelTablet: "192.168.1.23"}); msg !=
		"Saved: sending to 192.168.1.23 and this PC." {
		t.Errorf("tablet: %q", msg)
	}

	if got := s.field(t, labelTablet).Text; got != "192.168.1.23" {
		t.Errorf("tablet then: %q", got)
	}

	s.set(t, map[string]string{labelTablet: ""})

	if !strings.HasSuffix(s.file(t, settingsfile.Name), "\r\n") ||
		strings.Contains(s.file(t, settingsfile.Name), "\nudp=") {
		t.Errorf("file %q", s.file(t, settingsfile.Name))
	}

	if !s.field(t, labelTraffic).Checked || !s.field(t, labelGDL90).Checked {
		t.Error("traffic or GDL90 off at first")
	}

	if msg := s.set(t, map[string]string{labelTraffic: "false", labelGDL90: "false"}); msg !=
		"Saved: traffic off, GDL90 off." {
		t.Errorf("traffic and GDL90: %q", msg)
	}

	if s.field(t, labelTraffic).Checked || s.field(t, labelGDL90).Checked ||
		!strings.Contains(s.file(t, settingsfile.Name), "no-gdl90=true") {
		t.Errorf("still on, file %q", s.file(t, settingsfile.Name))
	}

	if msg := s.set(t, map[string]string{labelTraffic: "true", labelGDL90: "true"}); msg !=
		"Saved: traffic on, GDL90 on." {
		t.Errorf("on again: %q", msg)
	}

	want := []string{"udp 127.0.0.1:49002, 192.168.1.23:49002", "auto"}
	if len(s.udp) != 2 || !strings.HasPrefix(s.udp[1], "auto") ||
		!strings.Contains(s.udp[0], "192.168.1.23") {
		t.Errorf("udp %q, want like %q", s.udp, want)
	}

	if !slices.Equal(s.traffic, []bool{false, true}) ||
		!slices.Equal(s.gdl90, []bool{false, true}) {
		t.Errorf("traffic %v, GDL90 %v", s.traffic, s.gdl90)
	}

	if got := s.file(t, settingsfile.Name); strings.Contains(got, "\nno-") {
		t.Errorf("file %q", got)
	}

	// Nothing changed: nothing is told.
	if msg := s.set(t, nil); msg != "" {
		t.Errorf("unchanged: %q", msg)
	}
}

// Import new SimBrief plans is on by default, applies at once, and is
// saved as versions before had it.
func TestSettingsNewPlans(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	for _, tc := range []struct{ was, on, msg, file string }{
		{"true", "false", "Saved: importing new SimBrief plans off.", "no-simbrief-auto=true"},
		{"false", "true", "Saved: importing new SimBrief plans on.", ""},
	} {
		if was := strconv.FormatBool(s.field(t, labelNewPlans).Checked); was != tc.was {
			t.Errorf("checked %s, want %s", was, tc.was)
		}

		if msg := s.set(t, map[string]string{labelNewPlans: tc.on}); msg != tc.msg {
			t.Errorf("told %q, want %q", msg, tc.msg)
		}

		if got := s.file(t, settingsfile.Name); !strings.Contains(got, tc.file) ||
			tc.file == "" && strings.Contains(got, optNoSimBriefAuto) {
			t.Errorf("file %q, want %q", got, tc.file)
		}
	}

	if !slices.Equal(s.plans, []bool{false, true}) {
		t.Errorf("applied %v", s.plans)
	}
}

// Open the EFB page when MSFS starts is off by default, applies at once,
// and is saved, also without a window, which can't be made.
func TestSettingsEFBWindow(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	if s.field(t, labelWindow).Checked {
		t.Error("on at first")
	}

	if msg := s.set(t, map[string]string{labelWindow: "true"}); msg !=
		"Saved: the EFB page opens when MSFS starts." {
		t.Errorf("on: %q", msg)
	}

	if !s.field(t, labelWindow).Checked ||
		!strings.Contains(s.file(t, settingsfile.Name), "efb-window=true") {
		t.Errorf("not on, file %q", s.file(t, settingsfile.Name))
	}

	if msg := s.set(t, map[string]string{labelWindow: "false"}); msg !=
		"Saved: the EFB page doesn't open by itself." {
		t.Errorf("off: %q", msg)
	}

	if strings.Contains(s.file(t, settingsfile.Name), "\nefb-window") ||
		!slices.Equal(s.windows, []bool{true, false}) {
		t.Errorf("applied %v, file %q", s.windows, s.file(t, settingsfile.Name))
	}

	s.useWindow = nil

	if msg := s.set(t, map[string]string{labelWindow: "true"}); msg == "" {
		t.Error("nothing told without a window")
	}
}

// A file changed by hand applies from the next start: the window shows
// it, but nothing is applied.
func TestSettingsByHand(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	err := userfolders.WriteAppFile(s.dir, settingsfile.Name,
		"no-traffic=true\nno-gdl90\nudp=192.168.1.9\n")
	if err != nil {
		t.Fatal(err)
	}

	if s.field(t, labelTraffic).Checked || s.field(t, labelGDL90).Checked ||
		s.field(t, labelTablet).Text != "192.168.1.9" {
		t.Error("the window doesn't show the file")
	}

	if len(s.udp) != 0 || len(s.traffic) != 0 || len(s.gdl90) != 0 {
		t.Errorf("applied: udp %q, traffic %v, GDL90 %v", s.udp, s.traffic, s.gdl90)
	}
}

// A SimBrief user's or openAIP key's file that is there but can't be
// read leaves its field empty, which says so, rather than look not set
// up, as one that isn't there does, with its own cue; the log says why,
// once, not each time the window opens, without the file's text. Left
// empty, the file stays; typed, it is replaced.
func TestSettingsAccountFileUnreadable(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	l, out := testutil.Logger()
	s.l = l

	// No file yet is no error: the field is empty, with its cue.
	for label, cue := range map[string]string{
		labelSimBrief: "username or pilot ID",
		labelOpenAIP:  "API key, from your profile on openaip.net",
	} {
		if f := s.field(t, label); f.Text != "" || f.Cue != cue {
			t.Errorf("%s without a file: text %q, cue %q", label, f.Text, f.Cue)
		}
	}

	if out.String() != "" {
		t.Errorf("without files logged %q", out)
	}

	tooBig := "pilot42\r\n" + strings.Repeat("#", userfolders.MaxAppFile)

	err := os.WriteFile(filepath.Join(s.dir, simbriefimport.UserFile), []byte(tooBig), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = os.Mkdir(filepath.Join(s.dir, openAIPKeyFile), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	for label, name := range map[string]string{
		labelSimBrief: simbriefimport.UserFile,
		labelOpenAIP:  openAIPKeyFile,
	} {
		f := s.field(t, label)
		if want := "can't read " + name + ": see the log"; f.Text != "" || f.Cue != want {
			t.Errorf("%s: text %q, cue %q, want %q", label, f.Text, f.Cue, want)
		}

		if !strings.Contains(out.String(), name) {
			t.Errorf("%s not logged: %q", name, out)
		}
	}

	if logged := out.String(); !strings.Contains(logged, fileio.ErrTooBig.Error()) ||
		strings.Contains(logged, "pilot42") {
		t.Errorf("logged %q", logged)
	}

	s.field(t, labelSimBrief)

	for _, name := range []string{simbriefimport.UserFile, openAIPKeyFile} {
		if n := strings.Count(out.String(), name); n != 1 {
			t.Errorf("%s logged %d times: %q", name, n, out)
		}
	}

	if msg := s.set(t, map[string]string{labelTraffic: "false"}); msg == "" ||
		s.file(t, simbriefimport.UserFile) != tooBig {
		t.Errorf("left empty: %q, file %q", msg, s.file(t, simbriefimport.UserFile))
	}

	s.set(t, map[string]string{labelSimBrief: "pilot43"})

	if got := s.file(t, simbriefimport.UserFile); got != "pilot43\r\n" {
		t.Errorf("typed: file %q", got)
	}

	if f := s.field(t, labelSimBrief); f.Text != "pilot43" || f.Cue != "username or pilot ID" {
		t.Errorf("read again: %+v", f)
	}
}

// A settings file from when NMEA went to a COM port, with UDP off: its
// lines are left out, which only the log tells, and UDP runs on auto, as
// the window says; its choice to import no new SimBrief plans counts.
func TestSettingsOfCOMPort(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	err := userfolders.WriteAppFile(s.dir, settingsfile.Name,
		"com=COM11\nbaud=9600\nudp=\nname=My Sim\nno-simbrief-auto\n")
	if err != nil {
		t.Fatal(err)
	}

	c := configure(flags(t), s.dir)
	if c.udp != targets.Auto || c.name != "My Sim" || !c.noSimBriefAuto ||
		s.field(t, labelNewPlans).Checked {
		t.Errorf("udp %q, name %q, no new SimBrief plans %v", c.udp, c.name, c.noSimBriefAuto)
	}

	if want := []string{
		"using name=My Sim no-simbrief-auto=true udp=", "baud" + leftOutText, "com" + leftOutText,
	}; !slices.Equal(c.notes, want) || settingsWarning(&c) != nil {
		t.Errorf("notes %q, want %q, unused %q", c.notes, want, c.unused)
	}

	if note := s.window.window().Form.Note; note != "" {
		t.Errorf("the window notes %q", note)
	}

	if f := s.field(t, labelTablet); f.Text != "" || f.Off != "" ||
		f.Cue != "empty: this PC and every local network" {
		t.Errorf("tablet %+v", f)
	}
}

// What of the settings file isn't used is told at the start and in the
// window, by the option's name or the line's number, but not where the
// option given at the start goes first; and so is a file that can't be
// read.
func TestSettingsUnused(t *testing.T) {
	t.Parallel()

	const none = "Not used in settings.txt: "

	for _, tc := range []struct {
		text, want string
		args       []string
	}{
		{"udp=192.168.1,23\n", none + "udp.", nil},
		{"udp=192.168.1\n", none + "udp.", nil},
		{"udp 192.168.1.23\nroutes D:\\Flying\n", none + "line 1, line 2.", nil},
		{"no-route=yes\nno-traffic=on\nno-gdl90=true\n", none + "no-route, no-traffic.", nil},
		{
			"foo\n\nname\nudp=,\nupdates=x\nroutes=x\n",
			none + "line 1, line 3, routes and 2 more.", nil,
		},
		{"udp=192.168.1,23\n", "", []string{"-udp=192.168.1.9"}},
		{"no-traffic\nudp=127.0.0.1,192.168.1.9\n# a note\n", "", nil},
	} {
		s := newTestSettings(t)

		err := userfolders.WriteAppFile(s.dir, settingsfile.Name, tc.text)
		if err != nil {
			t.Fatal(err)
		}

		c := configure(flags(t, tc.args...), s.dir)
		s.started = &c

		told := ""
		if n := settingsWarning(&c); n != nil {
			told = n.Text

			if !n.Greets || !n.Warning || n.Stale == nil || len(told) >= balloon.MaxText {
				t.Errorf("%q: warning %+v", tc.text, n)
			}
		}

		want := ""
		if tc.want != "" {
			want = tc.want + " " + correctSettingsText
		}

		if note := s.window.window().Form.Note; told != want || note != tc.want {
			t.Errorf("%q: told %q, note %q, want %q", tc.text, told, note, tc.want)
		}
	}

	s := newTestSettings(t)

	err := os.Mkdir(filepath.Join(s.dir, settingsfile.Name), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	c := configure(flags(t), s.dir)
	if n := settingsWarning(&c); n == nil || n.Text != settingsUnreadText {
		t.Errorf("unreadable: %+v", n)
	}
}

// A tablet that gets the position alone looks like one with this PC in
// its field: the window's note tells them apart, of the tablet only.
func TestSettingsTabletAlone(t *testing.T) {
	t.Parallel()

	for udp, want := range map[string]bool{
		"192.168.1.23": true, "ipad.local:4000": true,
		"127.0.0.1,192.168.1.23": false, "192.168.1.23,192.168.1.24": false,
		"auto": false, "": false, "127.0.0.1": false, "127.0.0.1:49002": false,
		"localhost": false, "Localhost:49002": false,
		"127.0.0.1:50000": false, "127.0.0.2": false,
	} {
		s := newTestSettings(t)

		err := userfolders.WriteAppFile(s.dir, settingsfile.Name, "udp="+udp+"\n")
		if err != nil {
			t.Fatal(err)
		}

		if note := s.window.window().Form.Note; (note == tabletAloneNote) != want ||
			!want && note != "" {
			t.Errorf("%q: note %q", udp, note)
		}
	}

	// Followed, the note goes.
	s := newTestSettings(t)
	s.set(t, map[string]string{labelTablet: "192.168.1.23"})
	s.set(t, map[string]string{labelTablet: thisPC + ",192.168.1.23"})

	if note := s.window.window().Form.Note; note != "" {
		t.Errorf("both: note %q", note)
	}
}

// The note at the top fits its room, also with the most it says.
func TestSettingsNoteRoom(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)
	s.getenv = func(string) string { return "set" }
	s.window.logon = &logonStart{
		read: func(string) (string, bool, error) {
			return `"D:\Old\SkyDemonConnect.exe"`, false, nil
		},
		set: nil, remove: nil, exposed: nil, tidied: nil, log: testutil.Log(t),
		exe: `C:\New\SkyDemonConnect.exe`,
	}

	err := os.WriteFile(filepath.Join(s.dir, settingsfile.Name),
		[]byte(strings.Repeat("#\r\n", maxSettingsFile)), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	note := s.window.window().Form.Note
	for _, want := range []string{logonOtherNote, openAIPEnvNote, "over 64 KB"} {
		if !strings.Contains(note, want) {
			t.Errorf("note %q without %q", note, want)
		}
	}

	if most := note + " " + msfsOtherNote; utf8.RuneCountInString(most) > win.NoteRoom {
		t.Errorf("%d characters, room for %d: %q", utf8.RuneCountInString(most), win.NoteRoom,
			most)
	}

	// Of a file that is read, with the longest text of Start with Windows,
	// a tablet alone and settings that aren't used.
	key := &fakeLogon{command: `"D:\SkyDemonConnect.exe" -logon`}
	s.window.logon = key.start(t, `D:\SkyDemonConnect.exe`)
	s.window.logon.saved = func() bool { return false }

	testutil.WriteFile(t, filepath.Join(s.dir, settingsfile.Name), "udp=192.168.1.23\n"+
		"efb-window=x\nno-traffic=x\nno-gdl90=x\n"+strings.Repeat("x\n", 20))

	most := s.window.window().Form.Note + " " + msfsOtherNote
	for _, want := range []string{logonDiffersNote, openAIPEnvNote, tabletAloneNote, " and 20 more."} {
		if !strings.Contains(most, want) {
			t.Errorf("note %q without %q", most, want)
		}
	}

	if n := utf8.RuneCountInString(most); n > win.NoteRoom {
		t.Errorf("%d characters, room for %d: %q", n, win.NoteRoom, most)
	}
}

// What changed goes in a balloon, or whole in a box of information when
// too long for one, so that what applies from the next start isn't cut
// off; with errors, in an error box after them.
func TestSettingsToldFits(t *testing.T) {
	t.Parallel()

	done := applied{now: []string{"traffic off"}, later: []string{"SkyDemon routes off"}}
	if got := done.told(); got != (tray.Told{
		Title: tray.SettingsTitle,
		Text:  "Saved: traffic off. " + laterStart + "SkyDemon routes off.",
	}) {
		t.Errorf("short: %+v", got)
	}

	long := `D:\` + strings.Repeat("Ü", 200)
	done = applied{now: []string{"sending to " + long}, later: []string{"SkyDemon routes off"}}

	got := done.told()
	if got.Title != "" || !got.Info || !strings.Contains(got.Text, long) ||
		!strings.HasSuffix(got.Text, laterStart+"SkyDemon routes off.") {
		t.Errorf("long: %+v", got)
	}

	done.boxes = []string{"It starts from Downloads."}
	if got := done.told(); got.Title != "" || got.Info || !got.Warns {
		t.Errorf("warning %+v", got)
	}

	done.boxes = nil
	done.fail(errTestLogon)

	if got := done.told(); got.Title != "" || got.Info || got.Warns {
		t.Errorf("error %+v", got)
	}

	done.boxes = []string{"Couldn't save openaip-key.txt."}
	if got := done.told(); got.Title != "" || got.Info || !strings.HasSuffix(got.Text,
		"routes off.\n\nCouldn't save openaip-key.txt.") {
		t.Errorf("box %+v", got)
	}
}

// SkyDemon routes and their folder apply from the next start, and say so,
// but when back to how the app runs.
func TestSettingsNextStart(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	if msg := s.set(t, map[string]string{labelRoutes: "false"}); msg !=
		later("SkyDemon routes off") {
		t.Errorf("routes off: %q", msg)
	}

	if msg := s.set(t, map[string]string{labelRoutes: "true"}); msg !=
		"Saved: SkyDemon routes on." {
		t.Errorf("routes on: %q", msg)
	}

	dir := t.TempDir()

	check := s.field(t, labelFolder).Check

	err := check("Routes")
	if !errors.Is(err, errNotFull) {
		t.Errorf("relative folder: %v", err)
	}

	err = check(filepath.Join(dir, "none"))
	if err == nil {
		t.Error("a folder that isn't there was taken")
	}

	if msg := s.set(t, map[string]string{labelFolder: dir}); msg != later("routes folder "+dir) {
		t.Errorf("folder: %q", msg)
	}

	if got := s.field(t, labelFolder).Text; got != dir {
		t.Errorf("folder then: %q", got)
	}

	if len(s.udp) != 0 || len(s.traffic) != 0 {
		t.Errorf("applied at once: %q %v", s.udp, s.traffic)
	}

	// In quotes, as Explorer's Copy as path gives it: taken without.
	if msg := s.set(t, map[string]string{labelFolder: ` "` + dir + `" `}); msg != "" {
		t.Errorf("quoted, the same: %q", msg)
	}

	if values, _, _ := readSettings(s.dir); values["routes"] != dir {
		t.Errorf("quoted, saved: %q", values["routes"])
	}

	if msg := s.set(t, map[string]string{labelFolder: ""}); msg !=
		"Saved: SkyDemon's own routes folder." {
		t.Errorf("SkyDemon's own: %q", msg)
	}
}

// The settings window asks for a restart where a change waits for one,
// not for what applies at once or isn't saved, nor for the openAIP key,
// which only waits while no routes are served.
func TestSettingsRestart(t *testing.T) {
	t.Parallel()

	folder := t.TempDir()

	for _, tc := range []struct {
		name  string
		edit  func(f *win.Form)
		noDir bool
		want  bool
	}{
		{"routes", func(f *win.Form) { f.Field(labelRoutes).Checked = false }, false, true},
		{"folder", func(f *win.Form) { f.Field(labelFolder).Text = folder }, false, true},
		{"folder and traffic", func(f *win.Form) {
			f.Field(labelFolder).Text, f.Field(labelTraffic).Checked = folder, false
		}, false, true},
		{"traffic", func(f *win.Form) { f.Field(labelTraffic).Checked = false }, false, false},
		{"openAIP key", func(f *win.Form) {
			f.Field(labelOpenAIP).Text = "0123456789abcdef0123456789abcdef"
		}, false, false},
		{"nothing", func(*win.Form) {}, false, false},
		{"not saved", func(f *win.Form) { f.Field(labelRoutes).Checked = false }, true, false},
	} {
		s := newTestSettings(t)

		told, err := s.ok(t, func(f *win.Form) {
			tc.edit(f)

			if tc.noDir {
				s.dir = ""
			}
		})
		if err != nil || told.Restart != tc.want || (told.Text == "") != (tc.name == "nothing") {
			t.Errorf("%s: %+v, %v", tc.name, told, err)
		}
	}
}

// A routes folder whose check doesn't answer in time, e.g. on a server
// switched off, is taken, and said to be unchecked, rather than hold the
// window and the tray; one that answers is checked.
func TestSettingsFolderUnchecked(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)
	s.folderWait = time.Millisecond

	answer := make(chan error)
	s.isFolder = func(string) error { return <-answer }

	t.Cleanup(func() { close(answer) })

	// A full path on Windows too, as \\server\Routes is.
	offline := filepath.Join(t.TempDir(), "Routes")

	if msg := s.set(t, map[string]string{labelFolder: offline}); msg !=
		later("routes folder "+offline+" ("+uncheckedText+")") {
		t.Errorf("unchecked: %q", msg)
	}

	if values, _, _ := readSettings(s.dir); values["routes"] != offline {
		t.Errorf("saved %q", values["routes"])
	}

	unchecked, err := checkFolder(
		offline,
		func(string) error { return fileio.ErrNotDir },
		time.Hour,
	)
	if unchecked || !errors.Is(err, fileio.ErrNotDir) {
		t.Errorf("answered: unchecked %v, %v", unchecked, err)
	}

	// Spaces around, also inside the quotes, are left out.
	if got := typedFolder(`" ` + offline + ` "`); got != offline {
		t.Errorf("typed %q", got)
	}

	unchecked, err = checkFolder("  ", nil, time.Hour)
	if unchecked || err != nil {
		t.Errorf("spaces: unchecked %v, %v", unchecked, err)
	}
}

// An openAIP key in the environment of only spaces, e.g. "cleared" by
// setx, is none: the key saved is used, and neither the window nor saving
// says that the variable goes first.
func TestSettingsOpenAIPEnvSpaces(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)
	s.getenv = func(string) string { return " \t" }

	if note := s.window.window().Form.Note; strings.Contains(note, openAIPEnvNote) {
		t.Errorf("note %q", note)
	}

	if msg := s.set(t, map[string]string{labelOpenAIP: "0123456789abcdef4f2a"}); msg !=
		later("openAIP key ending in 4f2a") {
		t.Errorf("told %q", msg)
	}
}

// The SimBrief user and the openAIP key go to their own files, which are
// removed when emptied; a key is hidden, and never told in full.
func TestSettingsFiles(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	err := s.field(t, labelSimBrief).Check("not a user")
	if err == nil {
		t.Error("a wrong user was taken")
	}

	if msg := s.set(t, map[string]string{labelSimBrief: "pilot_1"}); msg !=
		"Saved: SimBrief user pilot_1." {
		t.Errorf("user: %q", msg)
	}

	if got := s.file(t, simbriefimport.UserFile); got != "pilot_1\r\n" {
		t.Errorf("user file %q", got)
	}

	_, _, err = simbriefimport.User(s.dir)
	if err != nil {
		t.Errorf("user: %v", err)
	}

	const key = "0123456789abcdef4f2a"

	err = s.field(t, labelOpenAIP).Check("two words")
	if !errors.Is(err, errBadKey) {
		t.Errorf("a wrong key: %v", err)
	}

	if msg := s.set(t, map[string]string{labelOpenAIP: key}); strings.Contains(msg,
		key[:keyHidden]) || msg != later("openAIP key ending in 4f2a") {
		t.Errorf("key told as %q", msg)
	}

	// With the routes, it applies at once: they read it anew.
	changes, served := 0, false
	s.keyChanged = func() bool {
		changes++

		return served
	}

	// Without a namer, e.g. without a Documents folder, it applies later.
	if msg := s.set(t, map[string]string{labelOpenAIP: key + "1"}); changes != 1 ||
		msg != later("openAIP key ending in f2a1") {
		t.Errorf("no namer: %d changes, told %q", changes, msg)
	}

	changes, served = 0, true

	if msg := s.set(t, map[string]string{labelOpenAIP: key + "0"}); changes != 1 ||
		msg != "Saved: openAIP key ending in f2a0." {
		t.Errorf("live: %d changes, told %q", changes, msg)
	}

	if f := s.field(t, labelOpenAIP); !f.Secret || f.Text != key+"0" {
		t.Errorf("key field %+v", f)
	}

	// The key in the environment goes first, which saving one says too.
	s.getenv = func(string) string { return "env" }

	if msg := s.set(t, map[string]string{labelOpenAIP: key}); msg != "Saved: openAIP key "+
		"ending in 4f2a ("+openAIPKeyEnv+" goes first)." {
		t.Errorf("with %s: told %q", openAIPKeyEnv, msg)
	}

	s.getenv = func(string) string { return "" }

	if msg := s.set(t, map[string]string{labelOpenAIP: key + "0"}); changes != 3 ||
		msg != "Saved: openAIP key ending in f2a0." {
		t.Errorf("again: %d changes, told %q", changes, msg)
	}

	got, from, err := openAIPKey(s.dir, func(string) string { return "" })
	if got != key+"0" || err != nil {
		t.Errorf("key %q from %s: %v", got, from, err)
	}

	if msg := s.set(t, map[string]string{labelOpenAIP: "", labelSimBrief: ""}); changes != 4 ||
		msg != "Saved: SimBrief user removed, openAIP key removed." {
		t.Errorf("removed: %d changes, told %q", changes, msg)
	}

	if s.file(t, openAIPKeyFile) != "" || s.file(t, simbriefimport.UserFile) != "" {
		t.Error("files not removed")
	}

	if strings.Contains(s.file(t, settingsfile.Name), key) {
		t.Error("the key is in the settings")
	}

	w := s.window.window().Form
	if w.Button != openFileText {
		t.Fatalf("button %q", w.Button)
	}

	err = w.Click()
	if err != nil || !slices.Equal(s.opened, []string{filepath.Join(s.dir, settingsfile.Name)}) ||
		s.file(t, settingsfile.Name) != settingsfile.Header {
		t.Errorf("opened %q, %v: %q", s.opened, err, s.file(t, settingsfile.Name))
	}
}

// A SimBrief user that can't be saved is told in a box.
func TestSettingsUserNotSaved(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	// A folder in the user file's place, which can't be written over.
	err := os.MkdirAll(filepath.Join(s.dir, simbriefimport.UserFile, "x"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	told, err := s.ok(t, func(f *win.Form) { f.Field(labelSimBrief).Text = "pilot_2" })
	if err != nil || told.Title != "" ||
		!strings.HasPrefix(told.Text, "Couldn't save "+simbriefimport.UserFile) {
		t.Errorf("told %+v, %v", told, err)
	}
}

// A settings file of up to 64 KB is read; a larger one isn't, which the
// window's note tells, and Open settings file still opens, to be made
// shorter. Why it isn't read is logged once, not each time the window
// opens.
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

	if got := s.field(t, labelTablet).Text; got != "192.168.1.23" {
		t.Errorf("8 KB: tablet %q", got)
	}

	err = os.WriteFile(path, []byte(long+strings.Repeat("#\r\n", maxSettingsFile)), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	for range 3 {
		if note := s.window.window().Form.Note; note != fmt.Sprintf(tooBigNote, maxSettingsKB) {
			t.Errorf("too large: %q", note)
		}
	}

	if n := strings.Count(logs.String(), "settings: "+path+": file too large"); n != 1 {
		t.Errorf("logged %d times: %q", n, logs)
	}

	err = s.window.window().Form.Click()
	if err != nil || !slices.Equal(s.opened, []string{path}) {
		t.Errorf("opened %q, %v", s.opened, err)
	}

	err = os.WriteFile(path, []byte("udp=127.0.0.1,192.168.1.23\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if note := s.window.window().Form.Note; note != "" {
		t.Errorf("shortened: %q", note)
	}
}

// A save must leave a file the next start can read, including when
// converting LF to CRLF takes the file past the limit.
func TestSettingsSaveLimit(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	const line = "no-traffic=true\r\n"

	for _, text := range []string{
		"updates=off\n" + strings.Repeat("#aaa\n", 12000),
		"#" + strings.Repeat("x", maxSettingsFile-len(line)-2) + "\r\n",
	} {
		testutil.WriteFiles(t, s.dir, map[string]string{settingsfile.Name: text})

		told, err := s.ok(t, func(f *win.Form) { f.Field(labelTraffic).Checked = false })
		if err != nil || told.Title != "" || !strings.Contains(told.Text, "over 64 KB") ||
			len(s.traffic) != 0 || s.file(t, settingsfile.Name) != text {
			t.Errorf("saved a file too large: %+v, %v, traffic %v", told, err, s.traffic)
		}
	}

	text := "#" + strings.Repeat("x", maxSettingsFile-len(line)-3) + "\r\n"
	testutil.WriteFiles(t, s.dir, map[string]string{settingsfile.Name: text})
	s.set(t, map[string]string{labelTraffic: "false"})

	values, _, err := readSettings(s.dir)
	if err != nil || values[optNoTraffic] != settingsfile.TrueValue ||
		s.file(t, settingsfile.Name) != text+line {
		t.Errorf("at the limit: %v, %v", values, err)
	}
}

// An option given at the start greys its field out, as does -test-traffic
// the traffic's; without a folder, all are, and nothing opens the file.
func TestSettingsOff(t *testing.T) {
	t.Parallel()

	// A full path on Windows too, which "/x" isn't.
	routes := t.TempDir()

	for _, tc := range []struct {
		args      []string
		label, of string
	}{
		{[]string{"-udp", "192.168.1.23"}, labelTablet, "-udp given at start"},
		{[]string{"-no-traffic"}, labelTraffic, "-no-traffic given at start"},
		{[]string{"-test-traffic"}, labelTraffic, "-test-traffic given at start"},
		{[]string{"-no-gdl90"}, labelGDL90, "-no-gdl90 given at start"},
		{[]string{"-efb-window"}, labelWindow, "-efb-window given at start"},
		{[]string{"-no-simbrief-auto"}, labelNewPlans, "-no-simbrief-auto given at start"},
		{[]string{"-test-traffic"}, labelGDL90, ""},
		{[]string{"-no-route"}, labelRoutes, "-no-route given at start"},
		{[]string{"-routes", routes}, labelFolder, "-routes given at start"},
		{nil, labelTablet, ""},
		{nil, labelMSFS, noExeText},
		{nil, labelWindows, noExeText},
		{[]string{"-auto", "-udp", "192.168.1.23"}, labelTablet, fromEntryText},
	} {
		s := newTestSettings(t, tc.args...)
		if got := s.field(t, tc.label).Off; got != tc.of {
			t.Errorf("%q: %s off %q, want %q", tc.args, tc.label, got, tc.of)
		}
	}

	// Once Start with MSFS moved the entry's options into the settings,
	// and replaced the entry, the field says so, rather than to tick it
	// again, which would remove the entry; until they are gone from the
	// settings. Saved, but with the entry not replaced, e.g. as exe.xml
	// couldn't be changed, it still says to tick it.
	moved := newTestSettings(t, "-auto", "-udp", "192.168.1.23")

	_, err := moved.saveOptions(nil)
	if err != nil {
		t.Fatal(err)
	}

	if got := moved.field(t, labelTablet).Off; got != fromEntryText {
		t.Errorf("saved, entry not replaced: %q, want %q", got, fromEntryText)
	}

	moved.optionsMoved(true)

	if got := moved.field(t, labelTablet).Off; got != movedText {
		t.Errorf("moved: %q, want %q", got, movedText)
	}

	// Unticked again: the entry is gone, and with it what moved.
	moved.optionsMoved(false)

	if got := moved.field(t, labelTablet).Off; got != fromEntryText {
		t.Errorf("moved, then removed: %q, want %q", got, fromEntryText)
	}

	moved.optionsMoved(true)

	err = userfolders.RemoveAppFile(moved.dir, settingsfile.Name)
	if err != nil {
		t.Fatal(err)
	}

	if got := moved.field(t, labelTablet).Off; got != fromEntryText {
		t.Errorf("moved, then gone: %q, want %q", got, fromEntryText)
	}

	// With the settings unreadable, whether the option moved can't be
	// told, and a tick couldn't save it: the field says only that it was
	// given, moved or not.
	err = os.Mkdir(filepath.Join(moved.dir, settingsfile.Name), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	for _, was := range []bool{true, false} {
		moved.optionsMoved(was)

		if got := moved.field(t, labelTablet).Off; got != "-udp given at start" {
			t.Errorf("moved %v, unreadable: %q", was, got)
		}
	}

	none := &settingsWindow{s: newLiveSettings(flags(t), "", testutil.Log(t))}
	none.s.getenv = func(string) string { return "" }

	f := none.window().Form
	for _, g := range f.Groups[1:] {
		for _, field := range g.Fields {
			if field.Off != noFolderText {
				t.Errorf("without a folder: %+v", field)
			}
		}
	}

	if f.Button != "" || f.Click != nil {
		t.Errorf("without a folder: button %q", f.Button)
	}
}

var (
	errTestLogon      = errors.New("access denied")
	errTestParagraphs = errors.New("first\n\nsecond")
	errTestCRLF       = errors.New("third\r\n\tfourth")
)

// Ticking Start with Windows saves the options first: should the Run key
// then refuse, the error says they are saved all the same, as they apply
// from the next start.
func TestLogonSavedRunKeyFails(t *testing.T) {
	t.Parallel()

	const exe = `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	key := &fakeLogon{err: errTestLogon}
	logon := key.start(t, exe)
	logon.save = func([]string) (savedOptions, error) {
		return savedOptions{Saved: []string{"udp=192.168.1.23"}}, nil
	}

	_, _, err := logon.change(true)
	if !errors.Is(err, errTestLogon) ||
		!strings.Contains(err.Error(), addedSaved+"udp=192.168.1.23.") {
		t.Errorf("%v", err)
	}
}

// The same exe, as Windows compares paths, in any case; a share's path
// is compared as it is, without asking the share for its long name.
func TestSameExe(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		a, b string
		want bool
	}{
		{`C:\Tools\SkyDemonConnect.exe`, `c:\tools\skydemonconnect.exe`, true},
		{`\\nas\tools\SkyDemonConnect.exe`, `\\NAS\Tools\SkyDemonConnect.exe`, true},
		{`\\nas\tools\SkyDemonConnect.exe`, `\\nas\apps\SkyDemonConnect.exe`, false},
		{`C:\Tools\SkyDemonConnect.exe`, `D:\Tools\SkyDemonConnect.exe`, false},
	} {
		if got := sameExe(tc.a, tc.b); got != tc.want {
			t.Errorf("sameExe(%q, %q) = %v", tc.a, tc.b, got)
		}
	}
}

// fakeLogon is the user's Run key of a test: the command of logonName,
// and whether Task Manager turned it off.
type fakeLogon struct {
	err     error
	command string
	off     bool
}

func (k *fakeLogon) start(t *testing.T, exe string) *logonStart {
	t.Helper()

	return &logonStart{
		read: func(name string) (string, bool, error) {
			if name != logonName {
				t.Errorf("read %q", name)
			}

			return k.command, k.off, k.err
		},
		set: func(_, command string) error {
			k.command, k.off = command, false

			return k.err
		},
		remove: func(string) error {
			k.command, k.off = "", false

			return k.err
		},
		exposed: nil, tidied: nil, log: testutil.Log(t), exe: exe,
	}
}

// Start with Windows is ticked for this copy's entry, with -logon, and
// unticked otherwise: for another copy's, or one Task Manager turned off,
// which the note tells, and ticking replaces or turns on. Others who may
// change the exe are warned of in a box.
func TestSettingsStartWithWindows(t *testing.T) {
	t.Parallel()

	const exe = `C:\Users\Tom & Jerry\SkyDemonConnect\SkyDemonConnect.exe`

	s := newTestSettings(t)
	key := &fakeLogon{}
	s.window.logon = key.start(t, exe)

	if f := s.field(t, labelWindows); f.Checked || f.Off != "" {
		t.Errorf("at first %+v", f)
	}

	if msg := s.set(t, map[string]string{labelWindows: "true"}); msg !=
		"Saved: starts with Windows." || key.command != `"`+exe+`" -logon` {
		t.Errorf("ticked: %q, command %q", msg, key.command)
	}

	if !s.field(t, labelWindows).Checked || s.window.window().Form.Note != "" {
		t.Error("not ticked")
	}

	for _, tc := range []struct {
		command string
		off     bool
		note    string
	}{
		{`"D:\Old\SkyDemonConnect.exe" -logon`, false, logonOtherNote},
		{`D:\Old\SkyDemonConnect.exe`, false, logonOtherNote},
		{`"` + strings.ToUpper(exe) + `" -logon`, true, logonOffNote},
	} {
		key.command, key.off = tc.command, tc.off

		if w := s.window.window().Form; w.Field(labelWindows).Checked || w.Note != tc.note {
			t.Errorf("%q, off %v: ticked, note %q", tc.command, tc.off, w.Note)
		}

		s.set(t, map[string]string{labelWindows: "true"})

		if key.command != `"`+exe+`" -logon` || key.off {
			t.Errorf("%q: then %q, off %v", tc.command, key.command, key.off)
		}
	}

	if msg := s.set(t, map[string]string{labelWindows: "false"}); msg !=
		"Saved: no longer starts with Windows." || key.command != "" {
		t.Errorf("unticked: %q, command %q", msg, key.command)
	}

	s.window.logon.exposed = func() string { return `BUILTIN\Users` }

	told, err := s.ok(t, func(f *win.Form) { f.Field(labelWindows).Checked = true })
	if err != nil || told.Title != "" || !strings.HasSuffix(told.Text,
		logonExposedText+`BUILTIN\Users`) || !told.Warns {
		t.Errorf("exposed: %+v, %v", told, err)
	}

	key.err = errTestLogon

	if s.window.logon.state() != logonOther {
		t.Error("an entry that can't be read isn't another's")
	}

	told, _ = s.ok(t, func(f *win.Form) { f.Field(labelWindows).Checked = true })
	if told.Title != "" || !strings.Contains(told.Text, "Couldn't change the programs Windows "+
		"starts") {
		t.Errorf("failed: %+v", told)
	}
}

// Start with Windows of this copy, while the settings lack the options it
// was started with, stays ticked, as it runs this copy, and the note
// tells how to save them: unticking removes it, as ever, and ticking
// saves them first, or, should that fail, leaves the Run key as it is. A
// copy run as another user greys it out.
func TestSettingsStartWithWindowsOptions(t *testing.T) {
	t.Parallel()

	const exe = `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	s := newTestSettings(t)
	key := &fakeLogon{command: `"` + exe + `" -logon`}
	logon := key.start(t, exe)
	saved := false

	var saveErr error

	logon.saved = func() bool { return saved }
	logon.save = func(entries []string) (savedOptions, error) {
		if entries != nil {
			t.Errorf("entries %q", entries)
		}

		if saveErr != nil {
			return savedOptions{}, saveErr
		}

		saved = true

		return savedOptions{Saved: []string{"udp=192.168.1.23"}}, nil
	}
	s.window.logon = logon

	saveErr = errTestLogon
	key.command = ""

	if w := s.window.window().Form; w.Field(labelWindows).Checked || w.Note != "" {
		t.Errorf("absent: note %q", w.Note)
	}

	told, _ := s.ok(t, func(f *win.Form) { f.Field(labelWindows).Checked = true })
	if key.command != "" || !strings.Contains(told.Text, "Start with Windows is left as it is") {
		t.Errorf("save failed: %+v, command %q", told, key.command)
	}

	saveErr = nil
	key.command = `"` + exe + `" -logon`

	// Ticked, as it runs this copy: applied as it is, it changes nothing.
	if w := s.window.window().Form; !w.Field(labelWindows).Checked ||
		w.Note != logonDiffersNote {
		t.Errorf("differs: note %q", w.Note)
	}

	if msg := s.set(t, map[string]string{labelWindows: "true"}); msg != "" || saved ||
		key.command == "" {
		t.Errorf("differs, kept ticked: %q, saved %v, command %q", msg, saved, key.command)
	}

	// Unticked, it is removed, without saving the options.
	if msg := s.set(t, map[string]string{labelWindows: "false"}); msg !=
		"Saved: no longer starts with Windows." || saved || key.command != "" {
		t.Errorf("differs, unticked: %q, saved %v, command %q", msg, saved, key.command)
	}

	if msg := s.set(t, map[string]string{labelWindows: "true"}); msg != "Saved: starts with "+
		"Windows, with the options saved as settings: udp=192.168.1.23." || !saved {
		t.Errorf("ticked: %q", msg)
	}

	if !s.field(t, labelWindows).Checked {
		t.Error("not ticked")
	}

	logon.off = func() string {
		return logonOff(func() bool { return true },
			func() bool { return false })
	}

	if f := s.field(t, labelWindows); f.Off != logonOtherUserText {
		t.Errorf("as another user: %+v", f)
	}

	for _, tc := range []struct{ elevated, self bool }{{false, false}, {true, true}} {
		if off := logonOff(func() bool { return tc.elevated },
			func() bool { return tc.self }); off != "" {
			t.Errorf("%+v: %q", tc, off)
		}
	}
}

// Start with MSFS is ticked for this copy's entry, greyed out without an
// MSFS, and set up differently noted at the top; changed alone, it tells
// what it always told, and with others, after them.
func TestSettingsStartWithMSFS(t *testing.T) {
	t.Parallel()

	const exe = `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	s := newTestSettings(t)
	installs := exexml.Installs{}
	s.window.msfs = &msfsStart{
		exe: exe, installs: func() exexml.Installs { return installs }, saved: nil,
		save: nil, moved: nil, exposed: nil, tidied: nil, log: testutil.Log(t),
	}

	if f := s.field(t, labelMSFS); f.Off != msfsNotFoundText {
		t.Errorf("no MSFS: %+v", f)
	}

	installs = exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}

	if f := s.field(t, labelMSFS); f.Off != "" || f.Checked {
		t.Errorf("MSFS: %+v", f)
	}

	told, err := s.ok(t, func(f *win.Form) { f.Field(labelMSFS).Checked = true })
	if err != nil || told.Title != addedTitle || installs.State(exe, nil) != exexml.Ours {
		t.Errorf("ticked: %+v, %v", told, err)
	}

	if !s.field(t, labelMSFS).Checked {
		t.Error("not ticked")
	}

	if msg := s.set(t, map[string]string{labelMSFS: "false", labelTraffic: "false"}); msg !=
		"Saved: traffic off. "+removedTitle+". "+removedText {
		t.Errorf("with traffic: %q", msg)
	}

	// Changed meanwhile, e.g. removed by another copy's window: as
	// unticked now, unticking does nothing, rather than add the entry.
	_, err = installs.Set(true, exe, nil)
	if err != nil {
		t.Fatal(err)
	}

	w := s.window.window()
	if !w.Form.Field(labelMSFS).Checked {
		t.Fatal("not ticked")
	}

	_, err = installs.Set(false, exe, nil)
	if err != nil {
		t.Fatal(err)
	}

	w.Form.Field(labelMSFS).Checked = false

	if told := w.Apply(w.Form); told.Text != "" || installs.State(exe, nil) != exexml.Absent {
		t.Errorf("unticked, already so: %+v, %v", told, installs.State(exe, nil))
	}

	// One that isn't changed is an error's box.
	s.window.msfs.save = func([]string) (savedOptions, error) {
		return savedOptions{}, errTestLogon
	}

	told, err = s.ok(t, func(f *win.Form) { f.Field(labelMSFS).Checked = true })
	if err != nil || told.Info || told.Warns || !strings.Contains(told.Text, "Couldn't save") {
		t.Errorf("not ticked: %+v, %v", told, err)
	}

	s.window.msfs.save = nil

	// Ticked from Downloads, it works, and warns; an error besides, e.g.
	// of the key's file, makes it an error's box.
	s.window.msfs.tidied = func() string { return "Downloads" }

	told, err = s.ok(t, func(f *win.Form) { f.Field(labelMSFS).Checked = true })
	if err != nil || !told.Warns || !strings.Contains(told.Text, "from Downloads") {
		t.Errorf("tidied: %+v, %v", told, err)
	}

	_, err = installs.Set(false, exe, nil)
	if err != nil {
		t.Fatal(err)
	}

	err = os.MkdirAll(filepath.Join(s.dir, openAIPKeyFile, "x"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	told, err = s.ok(t, func(f *win.Form) {
		f.Field(labelMSFS).Checked = true
		f.Field(labelOpenAIP).Text = strings.Repeat("0123456789abcdef", 2)
	})
	if err != nil || told.Warns || !strings.Contains(told.Text, "from Downloads") ||
		!strings.Contains(told.Text, "Couldn't save") {
		t.Errorf("tidied, with an error: %+v, %v", told, err)
	}

	_, err = installs.Set(true, `D:\Old\SkyDemonConnect.exe`, nil)
	if err != nil {
		t.Fatal(err)
	}

	if w := s.window.window().Form; w.Field(labelMSFS).Checked || w.Note != msfsOtherNote {
		t.Errorf("another copy's: ticked, note %q", w.Note)
	}
}

// testMSFS is Start with MSFS of s for exe, with an exe.xml of its own,
// which saves options into s's settings.
func testMSFS(t *testing.T, s *testSettings, exe string) exexml.Installs {
	t.Helper()

	installs := exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
	s.window.msfs = &msfsStart{
		exe: exe, installs: func() exexml.Installs { return installs },
		saved: s.optionsSaved, save: s.saveOptions, moved: s.optionsMoved,
		exposed: nil, tidied: nil, log: testutil.Log(t),
	}

	return installs
}

// Ticked with other changes, Start with MSFS goes first: an option it
// moves from an old entry doesn't undo one the window removes. What it
// tells comes after what else changed, in a box when too long for a
// balloon, with all the options it moved.
func TestSettingsMSFSFirst(t *testing.T) {
	t.Parallel()

	const exe = `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	s := newTestSettings(t)
	installs := testMSFS(t, s, exe)

	err := userfolders.WriteAppFile(s.dir, settingsfile.Name, "no-traffic=true\n")
	if err != nil {
		t.Fatal(err)
	}

	_, err = installs.Set(true, `D:\Old\SkyDemonConnect.exe`,
		[]string{"-auto", "-no-traffic", "-name=Old Sim"})
	if err != nil {
		t.Fatal(err)
	}

	told, err := s.ok(t, func(f *win.Form) {
		f.Field(labelMSFS).Checked = true
		f.Field(labelTraffic).Checked = true
	})
	if err != nil || installs.State(exe, nil) != exexml.Ours {
		t.Fatalf("ticked: %+v, %v", told, err)
	}

	values, _, err := readSettings(s.dir)
	if err != nil || values["name"] != "Old Sim" {
		t.Errorf("values %v, %v", values, err)
	}

	if _, ok := values["no-traffic"]; ok {
		t.Errorf("no-traffic undone: %v", values)
	}

	if !strings.HasPrefix(told.Text, "Saved: traffic on. "+addedTitle+". ") ||
		!strings.Contains(told.Text, "name=Old Sim") {
		t.Errorf("told %+v", told)
	}

	// Long, it goes in a box, whole.
	done := applied{
		now:  []string{"traffic on"},
		msfs: tray.Told{Title: addedTitle, Text: strings.Repeat(" name=Old Sim", 30)},
	}
	if got := done.told(); got.Title != "" || !got.Info ||
		!strings.HasSuffix(got.Text, "name=Old Sim") || len(got.Text) < 300 {
		t.Errorf("long: %+v", got)
	}
}

// A change that fails keeps none of the others from being made, and the
// box says what failed after what changed.
func TestSettingsFailedChange(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)
	key := &fakeLogon{}
	s.window.logon = key.start(t, `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`)

	// Too large: the settings file can't be saved.
	err := os.WriteFile(filepath.Join(s.dir, settingsfile.Name),
		[]byte(strings.Repeat("#\r\n", maxSettingsFile)), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	told, err := s.ok(t, func(f *win.Form) {
		f.Field(labelTraffic).Checked = false
		f.Field(labelSimBrief).Text = "pilot_1"
		f.Field(labelWindows).Checked = true
	})
	if err != nil || told.Title != "" || key.command == "" ||
		s.file(t, simbriefimport.UserFile) != "pilot_1\r\n" || len(s.traffic) != 0 ||
		!strings.HasPrefix(told.Text, "Saved: SimBrief user pilot_1, starts with Windows.\n\n") {
		t.Errorf("told %+v, %v, command %q, traffic %v", told, err, key.command, s.traffic)
	}
}

// What failed is logged as well as told: each failure on a line of its
// own, also one told in paragraphs.
func TestSettingsFailuresLogged(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t)

	var logs *testutil.Buffer

	s.l, logs = testutil.Logger()
	key := &fakeLogon{err: errTestLogon}
	s.window.logon = key.start(t, `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`)
	s.window.logon.save = func([]string) (savedOptions, error) {
		return savedOptions{Saved: []string{"udp=192.168.1.23"}}, nil
	}

	// A folder in the settings file's place: it can't be read, nor saved.
	path := filepath.Join(s.dir, settingsfile.Name)

	err := os.Mkdir(path, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	told, err := s.ok(t, func(f *win.Form) {
		f.Field(labelTraffic).Checked = false
		f.Field(labelWindows).Checked = true
	})
	if err != nil || told.Title != "" || !strings.Contains(told.Text, "\n\n"+addedSaved) {
		t.Fatalf("told %+v, %v", told, err)
	}

	var failed []string

	for line := range strings.Lines(logs.String()) {
		if strings.Contains(line, "settings: couldn't") {
			failed = append(failed, line)
		}
	}

	if len(failed) != 2 || !strings.Contains(failed[0], "settings: couldn't save the settings: ") ||
		!strings.Contains(failed[1], "settings: "+errLogon.Error()+": "+
			errTestLogon.Error()+" "+addedSaved+"udp=192.168.1.23.") {
		t.Errorf("logged %q", logs)
	}

	// One of lines, e.g. joined, is on one line too, also with CRLF and
	// tabs.
	l, out := testutil.Logger()
	a := applied{log: l}
	a.fail(errors.Join(errTestLogon, errTestParagraphs, errTestCRLF))

	if want := "settings: access denied first second third fourth\n"; out.String() != want {
		t.Errorf("logged %q, want %q", out, want)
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

	s.set(t, map[string]string{labelRoutes: "false"})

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

	// Without a folder for the settings, options to save fail, so that
	// MSFS's list of programs keeps them; without any, nothing to save.
	c := configure(flags(t, "-auto", "-name", "My Sim"), "")
	none := newLiveSettings(&c, "", testutil.Log(t))

	got, err = none.saveOptions([]string{"-auto -udp=192.168.1.9"})
	if !errors.Is(err, errNoAppDir) || got.Saved != nil {
		t.Errorf("no folder, options: %+v, %v", got, err)
	}

	plain := configure(flags(t, "-auto"), "")

	got, err = newLiveSettings(&plain, "", testutil.Log(t)).saveOptions([]string{"-auto"})
	if err != nil || got.Saved != nil {
		t.Errorf("no folder, no options: %+v, %v", got, err)
	}
}

// An option given at its default goes before the settings all the same:
// where they have another value, it isn't saved until Start with MSFS
// saves it; where they have none, the default is theirs too.
func TestSaveOptionsAtDefault(t *testing.T) {
	t.Parallel()

	s := newTestSettings(t, "-udp", "auto")

	if !s.optionsSaved() {
		t.Error("the default, without the setting: not saved")
	}

	err := s.save(settingsfile.Setting{Name: optUDP, Value: "192.168.1.23"})
	if err != nil {
		t.Fatal(err)
	}

	if s.optionsSaved() {
		t.Error("another value in the settings: saved")
	}

	got, err := s.saveOptions(nil)
	if err != nil || !slices.Equal(got.Saved, []string{"udp=auto (setting removed)"}) {
		t.Errorf("saved %+v, %v", got, err)
	}

	values, _, _ := readSettings(s.dir)
	if _, has := values[optUDP]; has || !s.optionsSaved() {
		t.Errorf("values %v", values)
	}

	// An old entry's other value is left out: this copy's default went
	// first, as the settings' value would, which the log says.
	var logs fmt.Stringer

	s.l, logs = testutil.Logger()

	got, err = s.saveOptions([]string{"-udp 192.168.1.5"})
	if err != nil || len(got.Saved) != 0 ||
		!slices.Equal(got.Skipped, []string{"udp=192.168.1.5"}) {
		t.Errorf("old entry: saved %+v, %v", got, err)
	}

	if want := "udp=192.168.1.5 of the old entry left out: this copy was started with " +
		"udp=auto"; !strings.Contains(logs.String(), want) {
		t.Errorf("old entry: log %q", logs)
	}

	// Of two old entries, the first's goes first.
	s.l, logs = testutil.Logger()

	got, err = s.saveOptions([]string{"-name A", "-name B"})

	want := "name=B of the old entry left out: the settings get name=A"
	if err != nil || !slices.Equal(got.Skipped, []string{"name=B"}) ||
		!strings.Contains(logs.String(), want) {
		t.Errorf("two entries: %+v, %v, log %q", got, err, logs)
	}

	values, _, _ = readSettings(s.dir)
	if _, has := values[optUDP]; has {
		t.Errorf("old entry: values %v", values)
	}
}

// Settings that can't be read now, e.g. held by a virus scanner, don't
// stop Start with MSFS where there are no options to save: the options
// count as saved, as whether they are isn't known, and none is saved;
// with options to save, saving fails as before.
func TestSaveOptionsSettingsUnreadable(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		args    []string
		entries []string
		saved   bool
		fails   bool
	}{
		{nil, []string{"-auto"}, true, false},
		{nil, []string{"-auto -udp=192.168.1.9"}, true, true},
		{nil, []string{"-auto -nope"}, true, true},
		{[]string{"-name", "My Sim"}, []string{"-auto"}, true, true},
	} {
		s := newTestSettings(t, tc.args...)

		// A folder in its place: it can't be read.
		path := filepath.Join(s.dir, settingsfile.Name)

		err := os.RemoveAll(path)
		if err == nil {
			err = os.Mkdir(path, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		if saved := s.optionsSaved(); saved != tc.saved {
			t.Errorf("%q: saved %v", tc.args, saved)
		}

		got, err := s.saveOptions(tc.entries)
		if (err != nil) != tc.fails || got.Saved != nil {
			t.Errorf("%q %q: %+v, %v", tc.args, tc.entries, got, err)
		}
	}
}

// While the settings can't be read, the starts of this copy, started with
// options, show as ticked, the window noting the file alone, rather than
// ask to tick them again, which would fail for the same reason; unticked,
// they are removed.
func TestSettingsStartsSettingsUnreadable(t *testing.T) {
	t.Parallel()

	const exe = `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	s := newTestSettings(t, "-name", "My Sim")
	installs := testMSFS(t, s, exe)
	key := &fakeLogon{command: `"` + exe + `" -logon`}
	s.window.logon = key.start(t, exe)
	s.window.logon.saved, s.window.logon.save = s.optionsSaved, s.saveOptions

	_, err := installs.Set(true, exe, nil)
	if err == nil {
		err = os.Mkdir(filepath.Join(s.dir, settingsfile.Name), 0o700)
	}

	if err != nil {
		t.Fatal(err)
	}

	w := s.window.window().Form
	if !strings.Contains(w.Note, unreadableNote) || strings.Contains(w.Note, logonDiffersNote) ||
		strings.Contains(w.Note, msfsOtherNote) {
		t.Errorf("note %q", w.Note)
	}

	if !w.Field(labelMSFS).Checked || !w.Field(labelWindows).Checked {
		t.Errorf("not ticked: %+v", w.Groups[0].Fields)
	}

	told, err := s.ok(t, func(f *win.Form) { f.Field(labelMSFS).Checked = false })
	if err != nil || told.Title != removedTitle || installs.State(exe, nil) != exexml.Absent ||
		key.command == "" {
		t.Errorf("unticked: %+v, %v, %v, command %q", told, err, installs.State(exe, nil),
			key.command)
	}
}

// A settings file none of whose lines reads, garbled, e.g. saved in an
// encoding that isn't read, isn't written over, which would lose its
// settings for good; one of comments alone, of settings no longer known
// only, or of a setting that reads, is.
func TestSaveKeepsUnreadSettings(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		text  string
		fails bool
	}{
		{"\xFF\xFE\x00\xD8garbled", true},
		{"secret\r\n", false},
		{"x\x01\x02y\r\n", true},
		{"# comment\r\n", false},
		{"secret\r\nudp=auto\r\n", false},
	} {
		s := newTestSettings(t)
		path := filepath.Join(s.dir, settingsfile.Name)

		err := os.WriteFile(path, []byte(tc.text), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		err = s.save(settingsfile.Setting{Name: "no-traffic", Value: settingsfile.TrueValue})
		if (err != nil) != tc.fails || tc.fails && !errors.Is(err, errNoSettingRead) {
			t.Errorf("%q: %v", tc.text, err)
		}

		got, err := os.ReadFile(path)
		if err != nil || tc.fails && string(got) != tc.text {
			t.Errorf("%q: now %q, %v", tc.text, got, err)
		}
	}
}

// The options of an entry that don't work are dropped, named and
// logged, and the others saved, so that the entry, which MSFS can't start
// the app with, can be replaced, and then removed.
func TestSaveOptionsDropped(t *testing.T) {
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

	// Why each doesn't work, on the one line.
	if !strings.Contains(logs.String(), `the old entry "-auto -nope -no-route -udp": `+
		"dropped what doesn't work: -nope -udp (unknown option -nope; -udp needs a value)\n") {
		t.Errorf("log %q", logs)
	}
}

// The settings file is read at the start, and Tablet address in the
// running app's settings window sends there at once.
func TestStartFeedSettings(t *testing.T) {
	t.Parallel()

	first, second := testutil.ListenUDP(t), testutil.ListenUDP(t)
	dir := t.TempDir()

	err := userfolders.WriteAppFile(dir, settingsfile.Name, "udp="+first.LocalAddr().String()+"\n")
	if err != nil {
		t.Fatal(err)
	}

	c := configure(flags(t, "-demo"), dir)
	// No GDL90 to port 4000, nor SimBrief asked, which the settings' parse
	// turned on again.
	c.noGDL90, c.noSimBriefAuto = true, true

	r, err := startFeed(t.Context(), &c, input{sim: simconnect.Run, settingsDir: dir},
		testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}
	defer r.stop()

	received := func(conn net.PacketConn) bool {
		t.Helper()

		err := conn.SetReadDeadline(time.Now().Add(udpReadWait))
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

	ts := &testSettings{liveSettings: r.settings, window: &settingsWindow{s: r.settings}}
	ts.set(t, map[string]string{labelTablet: second.LocalAddr().String()})

	if !received(second) {
		t.Error("nothing sent to the tablet set in the window")
	}
}
