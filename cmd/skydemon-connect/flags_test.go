package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/serial"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
)

func TestParseFlags(t *testing.T) {
	t.Parallel()

	c, _, err := parseFlags(nil)
	if err != nil || !strings.HasPrefix(c.spec.Describe(), "auto") || c.baud != 115200 ||
		c.name != "MSFS" {
		t.Fatalf("defaults: %+v %v", c, err)
	}

	c, _, err = parseFlags([]string{"-udp", "127.0.0.1:49002", "-com", "COM11", "-auto"})
	if err != nil || c.spec.Describe() != "127.0.0.1:49002" || c.com != "COM11" || !c.auto {
		t.Errorf("flags: %+v %v", c, err)
	}

	_, usage, err := parseFlags([]string{"-hz", "10"}) // removed: always 30 Hz
	if err == nil || !errors.Is(err, errUnknown) ||
		!strings.HasPrefix(usage, "unknown option -hz\n") ||
		!strings.HasSuffix(usage, "\n\n"+optionsHint()) {
		t.Errorf("unknown flag: %v, usage %q", err, usage)
	}

	// flag's own errors read as sentences.
	for _, tc := range []struct {
		args []string
		want string
		err  error
	}{
		{[]string{"-baud", "x"}, `-baud needs a whole number, not "x"`, errNotWhole},
		{[]string{"-baud=1.5"}, `-baud needs a whole number, not "1.5"`, errNotWhole},
		{
			[]string{"-baud=99999999999999999999"},
			`-baud: baud rate must be 300 to 12000000, e.g. 115200, not 99999999999999999999`,
			serial.ErrBaud,
		},
		{[]string{"-demo-lat=1e999"}, `-demo-lat must be within ±85, not 1e999`, errDemoLat},
		{[]string{"-demo-lon=-1e999"}, `-demo-lon must be within ±180, not -1e999`, errDemoLon},
		{[]string{"-demo-lat=north"}, `-demo-lat needs a number, not "north"`, errNotNumber},
		{[]string{"-demo=x"}, `-demo is on or off, e.g. -demo or -demo=false, not "x"`, errNotBool},
		{[]string{"-udp"}, "-udp needs a value", errNoValue},
	} {
		_, usage, err := parseFlags(tc.args)
		if !strings.HasPrefix(usage, tc.want+"\n") || !errors.Is(err, tc.err) {
			t.Errorf("%q: %v, usage %q", tc.args, err, usage)
		}
	}

	// The help is for a message box: no tab alignment, every option, says
	// where they go and where more is, and ends with -auto, -finish-update
	// and -version.
	_, usage, err = parseFlags([]string{"-help"})
	if !errors.Is(err, flag.ErrHelp) || strings.Contains(usage, "\t") ||
		!strings.HasPrefix(usage, helpIntro()) ||
		!strings.Contains(usage, "/docs/reference.md#options") ||
		!strings.Contains(usage, "\n-baud (default 115200):\n    COM port baud rate") ||
		!strings.Contains(usage, "\n-udp (default auto):\n") ||
		!strings.Contains(usage, "\n-udp (default auto):\n    comma-separated UDP targets "+
			"(host or host:port) for the ForeFlight messages, port 49002 if left out; -udp= "+
			"disables UDP (with -com). \"auto\" is this PC and every local network (Wi-Fi "+
			"tablets)\n\n-updates (default releases):\n") ||
		!strings.Contains(usage, "or off\n\n-auto:\n") ||
		!strings.HasSuffix(usage, "\n-version:\n    show the version and exit\n") {
		t.Errorf("-help: %v\n%s", err, usage)
	}

	c, _, err = parseFlags([]string{"-version"})
	if err != nil || !c.version {
		t.Errorf("-version: %v %+v", err, c)
	}
}

// The help, docs/reference.md and docs/troubleshooting.md tell how long
// -auto waits for another copy as it does, also after asking it to quit,
// and docs/reference.md how long any other start does.
func TestInstanceWaitTold(t *testing.T) {
	t.Parallel()

	secs := strconv.Itoa(int(instanceWait / time.Second))
	other := strconv.Itoa(int(startWait / time.Second))
	takeOver := strconv.Itoa(int(takeOverWait / time.Second))

	_, usage, _ := parseFlags([]string{"-help"})
	for _, want := range []string{
		"wait up to " + secs + " s for another copy",
		"or " + takeOver + " s after asking it to quit",
	} {
		if !strings.Contains(strings.Join(strings.Fields(usage), " "), want) {
			t.Errorf("-help doesn't say %q:\n%s", want, usage)
		}
	}

	for page, wants := range map[string][]string{
		"docs/reference.md": {
			"waits up to " + secs + " seconds for one still ending",
			"Any other start waits up to " + other + " seconds",
			"then waits up to " + takeOver + " seconds for it",
		},
		"docs/troubleshooting.md": {
			"still running after " + secs + " seconds, or " + takeOver +
				" seconds if it was asked to quit",
		},
	} {
		b, err := os.ReadFile(filepath.Join("..", "..", filepath.FromSlash(page)))
		if err != nil {
			t.Fatal(err)
		}

		for _, want := range wants {
			if !strings.Contains(strings.Join(strings.Fields(string(b)), " "), want) {
				t.Errorf("%s doesn't say %q", page, want)
			}
		}
	}
}

func TestParseFlagsValidates(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		want error
		args []string
	}{
		{errArg, []string{"-udp", "192.168.1.20:49002,", "192.168.1.21:49002"}},
		{serial.ErrBaud, []string{"-com", "COM1", "-baud", "0"}},
		{serial.ErrBaud, []string{"-com", "COM1", "-baud", "12000001"}},
		{serial.ErrBaud, []string{"-com", "COM1", "-baud", "4294967296"}},
		{errBaudNoCom, []string{"-baud", "9600"}},
		{errNoOut, []string{"-udp="}},
		{errNoOut, []string{"-udp", " , "}},
		{errName, []string{"-name", "MS,FS"}},
		{errName, []string{"-name="}},
		{errName, []string{"-name", "Flugsimulator für zu Hause"}},
		{errName, []string{"-name", strings.Repeat("x", maxName+1)}},
		{errDemoLat, []string{"-demo", "-demo-lat", "90"}},
		{errDemoLat, []string{"-demo", "-demo-lat", "NaN"}},
		{errDemoLon, []string{"-demo", "-demo-lon", "-181"}},
		{errDemoPlace, []string{"-demo-lat", "50"}},
		{errDemoPlace, []string{"-demo-lon", "10"}},
		{errTestTraffic, []string{"-test-traffic", "-no-traffic"}},
		{errTrafficUDP, []string{"-test-traffic", "-udp=", "-com", "COM11"}},
		{errRoutesPath, []string{"-routes", `Routes`}},
	} {
		_, usage, err := parseChecked(tc.args)
		if !errors.Is(err, tc.want) ||
			!strings.Contains(strings.SplitN(usage, "\n", 2)[0], tc.want.Error()) ||
			!strings.HasSuffix(usage, optionsHint()) {
			t.Errorf("%v: %v, usage %q", tc.args, err, usage)
		}
	}
}

// The options that need others are checked once the settings are merged:
// -baud or an empty -udp on the command line takes -com from the
// settings.
func TestCombinedAfterSettings(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		args   []string
		values map[string]string
		want   error
	}{
		{[]string{"-baud", "9600"}, map[string]string{optCom: "COM11"}, nil},
		{[]string{"-udp="}, map[string]string{optCom: "COM11"}, nil},
		{[]string{"-udp="}, map[string]string{optName: "X-Plane"}, errNoOut},
		{[]string{"-baud", "9600"}, nil, errBaudNoCom},
		{[]string{"-test-traffic"}, map[string]string{optUDP: ""}, nil},
		// A setting that fails another way is left out: the error is
		// the command line's.
		{[]string{"-test-traffic", "-udp="}, map[string]string{optNoTraffic: "true"}, errNoOut},
	} {
		c, _, err := parseFlags(tc.args)
		if err != nil {
			t.Fatalf("%v: %v", tc.args, err)
		}

		merged := withSettings(&c, tc.values)

		err = checkCombined(&merged)
		if !errors.Is(err, tc.want) {
			t.Errorf("%v with %v: %v, want %v; notes %q", tc.args, tc.values, err, tc.want,
				merged.notes)
		}
	}

	// As it starts: without settings, the command line alone fails.
	for _, tc := range []struct {
		want error
		args []string
	}{
		{errBaudNoCom, []string{"-baud", "9600"}},
		{errNoOut, []string{"-udp="}},
	} {
		_, err := configured(flags(t, tc.args...), t.TempDir())
		if !errors.Is(err, tc.want) {
			t.Errorf("%v: configured %v, want %v", tc.args, err, tc.want)
		}
	}

	_, err := configured(flags(t, "-baud", "9600", "-com", "COM11"), t.TempDir())
	if err != nil {
		t.Errorf("-com given: configured %v", err)
	}

	// The settings' -com, merged first, makes them pass.
	dir := t.TempDir()

	err = os.WriteFile(filepath.Join(dir, settingsfile.Name), []byte("com=COM11\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	for _, args := range [][]string{{"-baud", "9600"}, {"-udp="}} {
		out, err := configured(flags(t, args...), dir)
		if err != nil || out.com != "COM11" {
			t.Errorf("%v with com=COM11: configured %v, com %q", args, err, out.com)
		}
	}

	// Unrelated settings are still taken while the command line needs
	// one it doesn't get.
	c := flags(t, "-udp=")

	merged := withSettings(c, map[string]string{optName: "X-Plane"})
	if merged.name != "X-Plane" {
		t.Errorf("name %q, notes %q", merged.name, merged.notes)
	}
}

// -quiet only changes the console's status line; outside Windows the
// console mode is the only one.
func TestParseFlagsQuiet(t *testing.T) {
	t.Parallel()

	_, _, err := parseFlags([]string{"-quiet"})
	if want := runtime.GOOS == "windows"; errors.Is(err, errQuiet) != want {
		t.Errorf("-quiet alone: %v", err)
	}

	_, _, err = parseFlags([]string{"-quiet", "-console"})
	if err != nil {
		t.Errorf("-quiet -console: %v", err)
	}
}

// A bad -udp target is a usage error, not one at startup.
func TestParseFlagsValidatesUDP(t *testing.T) {
	t.Parallel()

	_, usage, err := parseFlags([]string{"-udp", "192.168.1.300:49002"})
	if err == nil || !strings.HasPrefix(usage, "-udp: ") {
		t.Errorf("%v, usage %q", err, usage)
	}
}

// An archiver's folder counts directly in the temporary folder, as
// Windows names it long or short, also with the exe below it.
func TestInsideArchive(t *testing.T) {
	t.Parallel()

	temps := []string{`C:\Users\a\AppData\Local\Temp`, `C:\Users\ADMINI~1\AppData\Local\Temp\`}

	for _, tc := range []struct {
		dir  string
		want bool
	}{
		{`C:\Users\a\AppData\Local\Temp\Temp1_SkyDemonConnect-v1.0.0.zip`, true},
		{`C:\Users\a\AppData\Local\Temp\Temp1_x.ZIP\SkyDemonConnect`, true},
		{`c:\users\A\appdata\local\temp\Temp12_x.zip`, true},
		{`C:\Users\ADMINI~1\AppData\Local\Temp\7zO4C1B2A3D`, true},
		{`C:\Users\a\AppData\Local\Temp\Rar$EXa1234.5678`, true},
		{`C:\Tools\SkyDemonConnect`, false},
		{`C:\Users\a\AppData\Local\Temp\go-build123\b001\exe`, false}, // go run
		{`C:\Users\a\Downloads\SkyDemonConnect.zip`, false},
		{`C:\Users\a\Downloads\Temp1_SkyDemonConnect.zip`, false},
		{`C:\Tools\7zO4C1B2A3D`, false},
		{`C:\Users\a\AppData\Local\Temp\backup.zip`, false},
		{`C:\Users\a\AppData\Local\Temp\Temp_x.zip`, false},
		{`C:\Users\a\AppData\Local\Temp\7zOtools`, false},
		{`C:\Users\a\AppData\Local\Temp\sub\7zO4C1B2A3D`, false},
		{`C:\Users\a\AppData\Local\Temp`, false},
		{`/tmp/zip/skydemon`, false},
	} {
		if got := insideArchive(tc.dir, temps); got != tc.want {
			t.Errorf("insideArchive(%q) = %v", tc.dir, got)
		}
	}
}

// parseChecked is parseFlags, then checkCombined: the options of args
// alone, without the settings file's.
func parseChecked(args []string) (config, string, error) {
	c, usage, err := parseFlags(args)
	if err != nil {
		return c, usage, err
	}

	err = checkCombined(&c)
	if err != nil {
		return c, usageText(err), fmt.Errorf("parse flags: %w", err)
	}

	return c, "", nil
}

// flags returns the config for args, as parseFlags makes it.
func flags(t *testing.T, args ...string) *config {
	t.Helper()

	c, usage, err := parseFlags(args)
	if err != nil {
		t.Fatalf("%v: %v\n%s", args, err, usage)
	}

	// No GDL90 to every local network's port 4000 from a test that
	// doesn't ask for it: not passed on, nor counted as given, so that
	// the options read as the test gave them. The settings parse the args
	// anew, see withSettings: a test that starts the feed after them
	// turns GDL90 off again.
	if !slices.ContainsFunc(args, func(a string) bool { return strings.Contains(a, "gdl90") }) {
		c.noGDL90 = true
	}

	return &c
}

func TestPassOn(t *testing.T) {
	t.Parallel()

	c := flags(t, "-auto", "-console", "-demo", "-test-traffic", "-udp", "auto,192.168.1.23:49002",
		"-name", `My "Sim"`, "-com=COM11", "-baud", "115200")

	// Raw, unquoted; -baud at its default is left out.
	want := []string{`-com=COM11`, `-name=My "Sim"`, `-udp=auto,192.168.1.23:49002`}
	if !slices.Equal(c.passOn, want) {
		t.Errorf("passOn %q, want %q", c.passOn, want)
	}

	routes := filepath.Join(t.TempDir(), "My Routes")
	c = flags(t, "-no-traffic", "-no-gdl90", "-routes", routes)

	want = []string{`-no-gdl90=true`, `-no-traffic=true`, `-routes=` + routes}
	if !slices.Equal(c.passOn, want) || !c.noGDL90 {
		t.Errorf("passOn %q, want %q; noGDL90 %v", c.passOn, want, c.noGDL90)
	}

	if c := flags(t, "-udp=auto"); c.passOn != nil {
		t.Errorf("an option at its default: passOn %q", c.passOn)
	}

	// -routes goes with -no-route too: the import from SimBrief saves
	// there.
	c = flags(t, "-no-route", "-routes", routes)

	want = []string{`-no-route=true`, `-routes=` + routes}
	if !slices.Equal(c.passOn, want) || c.routes != routes || !c.noRoute {
		t.Errorf("with -no-route: passOn %q, routes %q", c.passOn, c.routes)
	}
}

// -no-simbrief-auto of earlier versions, e.g. from their exe.xml entry,
// still starts, but does nothing: it is neither passed on nor saved as a
// setting.
func TestNoSimBriefAutoTaken(t *testing.T) {
	t.Parallel()

	if c := flags(t, "-no-simbrief-auto", "-udp", "127.0.0.1"); c.passOn == nil ||
		slices.ContainsFunc(c.passOn, func(o string) bool {
			return strings.Contains(o, "simbrief")
		}) {
		t.Errorf("passOn %q", c.passOn)
	}

	got, dropped, err := entryOptions("-auto -no-simbrief-auto")
	if len(got) != 0 || dropped != nil || err != nil {
		t.Errorf("entry: %+v, dropped %q, %v", got, dropped, err)
	}
}

// A value too large for an option names its limits; one without limits
// of its own, as an option added later may be, says so in general.
func TestOutOfRange(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, value, want string
		err               error
	}{
		{"-baud", `"1e99"`, "-baud: baud rate must be", serial.ErrBaud},
		{"-demo-lat", `"1e999"`, "-demo-lat must be within ±85, not 1e999", errDemoLat},
		{"-demo-lon", `"1e999"`, "-demo-lon must be within ±180, not 1e999", errDemoLon},
		{"-other", `"1e999"`, "-other is out of range: 1e999", errOutOfRange},
	} {
		err := outOfRange(tc.name, tc.value)
		if !errors.Is(err, tc.err) || !strings.HasPrefix(err.Error(), tc.want) {
			t.Errorf("%s: %v, want %q", tc.name, err, tc.want)
		}
	}
}

// -version tells the version, whatever else is given, also options that
// validate would refuse.
func TestParseFlagsVersion(t *testing.T) {
	t.Parallel()

	for _, args := range [][]string{
		{"-version"}, {"-version", "-udp="}, {"-udp=", "-version"}, {"-version", "-quiet"},
	} {
		c, usage, err := parseFlags(args)
		if err != nil || usage != "" || !c.version {
			t.Errorf("%q: %v, %q, %+v", args, err, usage, c)
		}
	}

	// One that flag itself can't parse is still an error.
	_, _, err := parseFlags([]string{"-version", "-baud=x"})
	if !errors.Is(err, errNotWhole) {
		t.Errorf("-version -baud=x: %v", err)
	}
}

// The log names the options as given, quoted where needed.
func TestOptionsText(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		args []string
		want string
	}{
		{nil, "no options"},
		{[]string{"-auto", "-no-route"}, "options -auto -no-route"},
		{[]string{"-name=My Sim", "-udp=", "-com", "COM11"}, `options "-name=My Sim" -udp= -com COM11`},
		// Windows' quoting, as exe.xml's: backslashes stay single.
		{[]string{`-name=D:\My Sim`}, `options "-name=D:\My Sim"`},
	} {
		if got := optionsText(flags(t, tc.args...)); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.args, got, tc.want)
		}
	}
}

// -auto is found also in options that can't be parsed.
func TestAutoGiven(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		args []string
		want bool
	}{
		{nil, false},
		{[]string{"-auto"}, true},
		{[]string{"-baud=x", "--auto"}, true},
		{[]string{"-auto=true"}, true},
		{[]string{"-auto=false"}, false},
		{[]string{"-auto=x"}, false},
		{[]string{"-autox", "auto"}, false},
	} {
		if got := autoGiven(tc.args); got != tc.want {
			t.Errorf("%q: %v, want %v", tc.args, got, tc.want)
		}
	}
}

// The docs' address is a release's at its tag, any other build's at main.
func TestDocsURL(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ version, ref string }{
		{"v1.2.0", "v1.2.0"},
		{"v1.3.0-rc.1", "main"},
		{"v1.2.0-12-g95cce61", "main"},
		{"dev", "main"},
	} {
		want := docsRepo + "/blob/" + tc.ref + "/docs/reference.md#options"
		if got := docsURLOf(tc.version, "docs/reference.md", "options"); got != want {
			t.Errorf("%s: %s", tc.version, got)
		}
	}
}
