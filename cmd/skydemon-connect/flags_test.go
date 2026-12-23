package main

import (
	"errors"
	"flag"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/targets"
)

func TestParseFlags(t *testing.T) {
	t.Parallel()

	c, _, err := parseFlags(nil)
	if err != nil || !strings.HasPrefix(c.spec.Describe(), "auto") || c.name != "MSFS" {
		t.Fatalf("defaults: %+v %v", c, err)
	}

	c, _, err = parseFlags([]string{"-udp", "127.0.0.1:49002", "-auto"})
	if err != nil || c.spec.Describe() != "127.0.0.1:49002" || !c.auto {
		t.Errorf("flags: %+v %v", c, err)
	}

	_, usage, err := parseFlags([]string{"-hz", "10"}) // removed: always 30 Hz
	if err == nil || !errors.Is(err, errUnknown) ||
		usage != "unknown option -hz\n\n"+wrongOptionText+"\n\n"+optionsHint() {
		t.Errorf("unknown flag: %v, usage %q", err, usage)
	}

	// MSFS's start, also with the option before -auto, says how to mend
	// its entry: one an earlier version wrote may have an option this one
	// no longer has.
	for _, args := range [][]string{{"-auto", "-hz=10"}, {"-hz=10", "-auto"}} {
		_, usage, _ = parseFlags(args)
		if usage != "unknown option -hz\n\n"+wrongEntryText+"\n\n"+optionsHint() {
			t.Errorf("%q: usage %q", args, usage)
		}
	}

	// flag's own errors read as sentences.
	for _, tc := range []struct {
		args []string
		want string
		err  error
	}{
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
		!strings.Contains(usage, "\n-udp (default auto):\n") ||
		!strings.Contains(usage, "\n-udp (default auto):\n    comma-separated UDP targets "+
			"(host or host:port) for the ForeFlight messages, port 49002 if left out; "+
			"\"auto\" is this PC and every local network (Wi-Fi "+
			"tablets)\n\n-updates (default releases):\n") ||
		!strings.Contains(usage, "or off\n\n-auto:\n") ||
		!strings.HasSuffix(usage, "\n-version:\n    show the version and exit\n") ||
		strings.Contains(usage, "\n-com") || strings.Contains(usage, "\n-baud") {
		t.Errorf("-help: %v\n%s", err, usage)
	}

	c, _, err = parseFlags([]string{"-version"})
	if err != nil || !c.version {
		t.Errorf("-version: %v %+v", err, c)
	}
}

// An exe.xml entry of an earlier version still starts the app after an
// update, with an option gone since, which only the log tells and Start
// with MSFS doesn't save, and with the empty -udp that went with -com,
// which is auto. A value of its own is no argument of -com's.
func TestParseFlagsRemoved(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		args, notes, defaults []string
	}{
		{
			[]string{"-auto", "-com", "COM11", "-baud=9600"},
			[]string{"-baud" + leftOutText, "-com" + leftOutText},
			nil,
		},
		{[]string{"-auto", "-udp="}, nil, []string{"-udp=auto"}},
		{[]string{"-auto", "-udp", " "}, nil, []string{"-udp=auto"}},
	} {
		c, usage, err := parseFlags(tc.args)
		if err != nil || usage != "" || !c.auto || c.udp != targets.Auto || c.passOn != nil ||
			!slices.Equal(c.notes, tc.notes) || !slices.Equal(c.defaults, tc.defaults) {
			t.Errorf("%q: %v, notes %q, defaults %q, %+v", tc.args, err, c.notes, c.defaults, c)
		}

		// Once also with settings, which parse the options anew.
		got := withSettings(&c, map[string]string{"no-route": "true"})
		want := slices.Concat(tc.notes, []string{"using no-route=true"})

		if !slices.Equal(got.notes, want) {
			t.Errorf("%q: notes %q, want %q", tc.args, got.notes, want)
		}
	}
}

// The help and docs/rules.md tell how long -auto waits for another copy
// as it does, also after asking it to quit, and docs/rules.md how long
// any other start does.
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
		"docs/rules.md": {
			"waits up to " + secs + " seconds for one still ending",
			"Any other start waits up to " + other + " seconds",
			"then waits up to " + takeOver + " seconds for it",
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
		{errEmptyUDP, []string{"-udp", " , "}},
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
		{errRoutesPath, []string{"-routes", `Routes`}},
	} {
		_, usage, err := parseFlags(tc.args)
		if !errors.Is(err, tc.want) ||
			!strings.Contains(strings.SplitN(usage, "\n", 2)[0], tc.want.Error()) ||
			!strings.HasSuffix(usage, optionsHint()) {
			t.Errorf("%v: %v, usage %q", tc.args, err, usage)
		}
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
		{`C:\Users\a\AppData\Local\Temp\e739eca4-f42e-450e-90ab-5b6c4bfadcc5_SkyDemonConnect-v1.0.0.zip.cc5`, true},
		{`C:\Users\a\AppData\Local\Temp\e739eca4-f42e-450e-90ab-5b6c4bfadcc5_x (1).zip.cc5\SkyDemonConnect`, true},
		{`C:\Users\a\AppData\Local\Temp\E739ECA4-F42E-450E-90AB-5B6C4BFADCC5_SKYDEMONCONNECT-V1.0.0.ZIP.CC5`, true},
		{`C:\Users\ADMINI~1\AppData\Local\Temp\7zO4C1B2A3D`, true},
		{`C:\Users\a\AppData\Local\Temp\Rar$EXa1234.5678`, true},
		{`C:\Tools\SkyDemonConnect`, false},
		{`C:\Users\a\AppData\Local\Temp\go-build123\b001\exe`, false}, // go run
		{`C:\Users\a\Downloads\SkyDemonConnect.zip`, false},
		{`C:\Users\a\Downloads\Temp1_SkyDemonConnect.zip`, false},
		{`C:\Tools\7zO4C1B2A3D`, false},
		{`C:\Users\a\AppData\Local\Temp\backup.zip`, false},
		{`C:\Users\a\AppData\Local\Temp\backup.zip.old`, false},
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

	// Nor does a test ask SimBrief, with the user of the PC it runs on.
	c.noSimBriefAuto = true

	return &c
}

func TestPassOn(t *testing.T) {
	t.Parallel()

	c := flags(t, "-auto", "-console", "-demo", "-test-traffic", "-udp", "auto,192.168.1.23:49002",
		"-name", `My "Sim"`, "-no-route=1", "-updates", "releases")

	// Raw, unquoted; -updates at its default is left out.
	want := []string{`-name=My "Sim"`, `-no-route=true`, `-udp=auto,192.168.1.23:49002`}
	if !slices.Equal(c.passOn, want) {
		t.Errorf("passOn %q, want %q", c.passOn, want)
	}

	routes := filepath.Join(t.TempDir(), "My Routes")
	c = flags(t, "-no-traffic", "-no-gdl90", "-efb-window", "-routes", routes)

	want = []string{`-efb-window=true`, `-no-gdl90=true`, `-no-traffic=true`, `-routes=` + routes}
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

// A value too large for an option names its limits; one without limits
// of its own, as an option added later may be, says so in general.
func TestOutOfRange(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, value, want string
		err               error
	}{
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
	_, _, err := parseFlags([]string{"-version", "-demo-lat=x"})
	if !errors.Is(err, errNotNumber) {
		t.Errorf("-version -demo-lat=x: %v", err)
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
		{[]string{"-name=My Sim", "-udp", "auto"}, `options "-name=My Sim" -udp auto`},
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
		{[]string{"-demo=x", "--auto"}, true},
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
