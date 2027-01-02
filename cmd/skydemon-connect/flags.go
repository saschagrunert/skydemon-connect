package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"math"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/gdl90"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

const (
	defaultDemoLat = 51.4239 // Leipzig/Halle (EDDP)
	defaultDemoLon = 12.2364
	// The demo circle's longitude scale is 1/cos(lat), which grows without
	// bound towards the poles.
	maxDemoLat = 85.0
	maxLon     = 180.0

	// maxName keeps the messages short, as the ForeFlight specification
	// asks.
	maxName = 32
)

// appName is the app's name: of its folders, e.g. in %LOCALAPPDATA%
// and Documents, and of its options' set.
const appName = "SkyDemonConnect"

// The names of the options the settings file can hold, as define has
// them, and the settings and the settings window use.
const (
	optUDP       = "udp"
	optName      = "name"
	optNoXATT    = "no-xatt"
	optNoTraffic = "no-traffic"
	optNoGDL90   = "no-gdl90"
	optNoRoute   = "no-route"
	optRoutes    = "routes"
	optUpdates   = "updates"
	optEFBWindow = "efb-window"

	optNoSimBriefAuto = "no-simbrief-auto"
)

var (
	errEmptyUDP = errors.New("-udp needs a target, e.g. auto or 192.168.1.23")
	errArg      = errors.New("options start with a dash, e.g. -demo; -udp takes one" +
		" comma-separated list (in PowerShell, put it in quotes)")
	errUnknown     = errors.New("unknown option")
	errNoValue     = errors.New("needs a value")
	errNotNumber   = errors.New("needs a number")
	errNotBool     = errors.New("is on or off")
	errOutOfRange  = errors.New("is out of range")
	errQuiet       = errors.New("-quiet only works with -console")
	errDemoPlace   = errors.New("-demo-lat and -demo-lon only work with -demo")
	errTestTraffic = errors.New("-test-traffic doesn't work with -no-traffic")
	errRoutesPath  = errors.New(`-routes must be a full path, e.g. D:\SkyDemon\Routes`)
	errName        = fmt.Errorf(
		"-name must be 1 to %d printable ASCII characters, no commas",
		maxName,
	)
	errDemoLat = fmt.Errorf("-demo-lat must be within ±%g", maxDemoLat)
	errDemoLon = fmt.Errorf("-demo-lon must be within ±%g", maxLon)
)

type config struct {
	runState

	// spec is -udp, parsed.
	spec *targets.Spec
	// udp is -udp as given, or from the settings.
	udp string
	// notes are what the settings file did, see withSettings, and which
	// of removedOptions were given, logged as the feed starts.
	notes []string
	// unused is what of the settings file is wrong, and so not used: the
	// options' names, and "line 2" of a line that is no setting, see
	// unusedText. unreadable: the file couldn't be read, so this start
	// uses none of it.
	unused     []string
	unreadable bool
	name       string
	// routes is -routes, SkyDemon's own Routes folder when "".
	routes string
	// updates is -updates, checked.
	updates          update.Channel
	demoLat, demoLon float64
	noAttitude, demo bool
	noTraffic        bool
	noGDL90          bool
	testTraffic      bool
	noRoute          bool
	// noSimBriefAuto is -no-simbrief-auto, see simbriefimport.Import.Run.
	noSimBriefAuto bool
	// efbWindow is -efb-window, see pageWindow.follow.
	efbWindow      bool
	quiet, console bool
	auto           bool
	// logon is -logon: Windows started this copy at logon, see
	// logonStart.
	logon   bool
	version bool
	// finishUpdate is -finish-update, see finishUpdate.
	finishUpdate bool
}

// runState is what isn't an option's value: the command line as given,
// and what the start found and did. withSettings, which parses the
// options anew, keeps it as it was.
type runState struct {
	// passOn are the options "Start with MSFS" saves as settings, so that
	// MSFS starts the app as it was started now, e.g. "-name=My Sim".
	passOn []string
	// defaults are the options the settings can hold given at their
	// default, e.g. "-udp=auto": not passed on, but, as any option given,
	// they go before the settings, so that "Start with MSFS" saves them
	// where the settings have another value.
	defaults []string
	// args are the options as given, for the log.
	args []string
	// given are the names of the options given, which the settings don't
	// change.
	given map[string]bool
	// settingsDir holds the settings file, see configure; "" for none.
	settingsDir string
	// prepared is what prepare couldn't do, nil when it could, and waited
	// how long the start waited for another copy to end: both are logged
	// as the feed starts.
	prepared error
	waited   time.Duration
	// askedOther is whether the start asked another copy to quit, see
	// takeOver, and noMutex why it couldn't take the single-instance
	// mutex, nil if it could: logged as the feed starts too.
	askedOther bool
	noMutex    error
	// msfs is MSFS with -auto, opened before the wait for another copy,
	// so that MSFS closing meanwhile still ends this one; nil opens it as
	// the feed starts.
	msfs msfsProcess
	// failedUpdate is the version whose update of this copy failed, see
	// plugin.Upkeep.Failed, "" for none.
	failedUpdate string
}

// given are the options as given, which validate checks into a config.
type given struct {
	udp     udpValue
	updates string
	// set holds the names of the options given.
	set map[string]bool
	// rest are the arguments after the options.
	rest []string
}

// udpValue is -udp's value, checked by validateUDP: auto for a blank one,
// e.g. of an exe.xml entry that SkyDemonConnect up to v0.5.0 wrote for the
// COM port alone, and without the option.
type udpValue string

func (u *udpValue) String() string {
	if strings.TrimSpace(string(*u)) == "" {
		return targets.Auto
	}

	return string(*u)
}

// Set takes text.
func (u *udpValue) Set(text string) error {
	*u = udpValue(text)

	return nil
}

// The options gone after v0.10.0. They are still read, and do nothing:
// MSFS's entry in exe.xml, a shortcut or the settings file may have them,
// and an update by itself must not keep the app from starting.
const (
	optCOM  = "com"
	optBaud = "baud"
)

// removedOptions are those gone, see optCOM.
func removedOptions() []string { return []string{optCOM, optBaud} }

// leftOutText is what the log says of one of removedOptions, given at the
// start or in the settings file.
const leftOutText = " left out: no longer an option"

// parseFlags parses args. On -help it also returns the options' help, on
// an error the error and how to see that help.
func parseFlags(args []string) (config, string, error) {
	var (
		c    config
		opts given
	)

	fs := flag.NewFlagSet(appName, flag.ContinueOnError)
	fs.SetOutput(io.Discard) // the errors are returned, the help built below
	fs.Usage = func() {}

	local := define(fs, &c, &opts)
	c.args = args

	err := fs.Parse(args)
	if errors.Is(err, flag.ErrHelp) {
		return c, help(fs), err
	}

	// -version tells only the version, whatever else is given, e.g. a
	// -name that validate would refuse.
	if err == nil && c.version {
		return c, "", nil
	}

	opts.set, opts.rest = map[string]bool{}, fs.Args()
	c.given = opts.set

	fs.Visit(func(f *flag.Flag) {
		opts.set[f.Name] = true

		switch {
		case slices.Contains(removedOptions(), f.Name):
			c.notes = append(c.notes, "-"+f.Name+leftOutText)
		case local[f.Name]:
		// A flag given at its default changes nothing for a plain start:
		// leaving it out keeps exe.xml matching one. It still goes before
		// the settings, see liveSettings.unsaved.
		case f.Value.String() == f.DefValue:
			c.defaults = append(c.defaults, "-"+f.Name+"="+f.Value.String())
		default:
			c.passOn = append(c.passOn, "-"+f.Name+"="+f.Value.String())
		}
	})

	if err == nil {
		err = validate(&c, &opts)
	} else {
		err = friendly(err)
	}

	if err != nil {
		return c, usageText(err, autoGiven(args)), fmt.Errorf("parse flags: %w", err)
	}

	return c, "", nil
}

// usageText is what a wrong option, err, tells: why, what to do, of a
// start by MSFS with auto, and where the options are explained.
func usageText(err error, auto bool) string {
	todo := wrongOptionText
	if auto {
		todo = wrongEntryText
	}

	return err.Error() + "\n\n" + todo + "\n\n" + optionsHint()
}

const (
	// wrongOptionText is what to do about a wrong option.
	wrongOptionText = "SkyDemonConnect didn't start: take the option out, or correct it, " +
		"in the shortcut's Target or where you typed it."
	// wrongEntryText is what to do about one in MSFS's start entry: Start
	// with MSFS replaces the entry, see saveOptions.
	wrongEntryText = "MSFS couldn't start SkyDemonConnect with this option of its entry in " +
		"exe.xml. To mend it, start SkyDemonConnect yourself and tick Start with MSFS in " +
		"Settings… of its tray menu."
)

// define defines the options on fs, into c and opts. It returns the local
// ones.
func define(fs *flag.FlagSet, c *config, opts *given) map[string]bool {
	// local marks the options that only make sense for this start, not for
	// MSFS's: "Start with MSFS" doesn't pass them on.
	local := map[string]bool{}
	localFlag := func(name string) string {
		local[name] = true

		return name
	}

	fs.Var(&opts.udp, optUDP,
		"comma-separated UDP targets (host or host:port) for the ForeFlight messages, port "+
			strconv.Itoa(foreflight.Port)+` if left out; "auto" `+
			`is this PC and every local network (Wi-Fi tablets)`)
	fs.BoolVar(&c.noAttitude, optNoXATT, false, "don't send XATT attitude messages")
	fs.BoolVar(&c.noTraffic, optNoTraffic, false,
		"don't send the aircraft around yours over UDP (XTRAFFIC and GDL90)")
	fs.BoolVar(&c.noGDL90, optNoGDL90, false,
		"don't send GDL90 to port "+strconv.Itoa(gdl90.Port)+" of the UDP targets, for EFBs "+
			"that read it, e.g. SkyDemon's GDL90 Compatible device")
	fs.BoolVar(&c.noRoute, optNoRoute, false,
		"turn routes off: avionics, EFB app, File on VATSIM, "+
			"Copy ICAO flight plan, Plan in SimBrief, Navigraph Charts, the planner, "+
			"Save route for MSFS; "+
			"the plugin isn't installed or updated")
	fs.StringVar(&c.routes, optRoutes, "",
		`full path of the folder SkyDemon saves its routes to, if not its own "SkyDemon\Routes" `+
			`in Documents; aircraft and the names of user waypoints are read from "Aircraft" and `+
			`"Waypoints" beside the nearest folder named Routes, else beside this one. `+
			`SimBrief plans are saved there too, also with -no-route`)
	fs.StringVar(&c.name, optName, "MSFS",
		"simulator name in the ForeFlight messages, up to "+strconv.Itoa(maxName)+
			" ASCII characters, no commas")
	fs.StringVar(&opts.updates, optUpdates, update.Releases.String(),
		"how it updates itself, while MSFS isn't running: releases (the latest release), "+
			"unstable (the latest build of main) or off")
	fs.BoolVar(&c.efbWindow, optEFBWindow, false,
		"open the EFB app's page in a window of the PC's browser when MSFS starts")
	fs.BoolVar(&c.noSimBriefAuto, optNoSimBriefAuto, false,
		"don't import new SimBrief plans by themselves, only when asked")
	fs.BoolVar(&c.demo, localFlag("demo"), false,
		"fly a 100 kt circle without MSFS, to test SkyDemon")
	fs.Float64Var(&c.demoLat, localFlag("demo-lat"), defaultDemoLat, "demo circle centre latitude")
	fs.Float64Var(&c.demoLon, localFlag("demo-lon"), defaultDemoLon, "demo circle centre longitude")
	fs.BoolVar(&c.testTraffic, localFlag("test-traffic"), false,
		"send three made-up aircraft around your own, to test traffic in SkyDemon")
	fs.BoolVar(&c.quiet, localFlag("quiet"), false, "with -console: no status line")
	fs.BoolVar(&c.console, localFlag("console"), false, "show a console instead of the tray icon")
	fs.BoolVar(&c.auto, localFlag("auto"), false,
		"used by Start with MSFS; don't add it yourself. No welcome balloon; wait up to "+
			strconv.Itoa(int(instanceWait/time.Second))+" s for another copy to end, or "+
			strconv.Itoa(int(takeOverWait/time.Second))+" s after asking it to quit; "+
			"errors logged rather than shown, while a log can be written, but a wrong option "+
			"also shown; "+
			"exit when MSFS closes")
	fs.BoolVar(&c.logon, localFlag("logon"), false,
		"used by Start with Windows; don't add it yourself. No welcome balloon")
	fs.BoolVar(&c.version, localFlag("version"), false, "show the version and exit")
	fs.BoolVar(&c.finishUpdate, localFlag("finish-update"), false,
		"used by the update itself; don't add it yourself")
	defineRemoved(fs, localFlag)

	return local
}

// defineRemoved defines removedOptions on fs, local ones by localFlag,
// their values thrown away.
func defineRemoved(fs *flag.FlagSet, localFlag func(name string) string) {
	fs.String(localFlag(optCOM), "", leftOutText)
	fs.String(localFlag(optBaud), "", leftOutText)
}

// flagValueRE matches flag's error for a value an option can't take, e.g.
// `invalid value "x" for flag -demo-lat: parse error`, with the value, the
// option and why.
var flagValueRE = regexp.MustCompile(`^invalid (boolean )?value (".*") for (?:flag )?(-\S+): (.*)$`)

// friendly rewords flag's own errors as plain sentences: an option that
// doesn't exist, one without its value, a value it can't take.
func friendly(err error) error {
	const (
		undefined = "flag provided but not defined: "
		noValue   = "flag needs an argument: "
	)

	msg := err.Error()

	if name, ok := strings.CutPrefix(msg, undefined); ok {
		return fmt.Errorf("%w %s", errUnknown, name)
	}

	if name, ok := strings.CutPrefix(msg, noValue); ok {
		return fmt.Errorf("%s %w", name, errNoValue)
	}

	match := flagValueRE.FindStringSubmatch(msg)
	if match == nil {
		return err
	}

	isBool, value, name, why := match[1] != "", match[2], match[3], match[4]

	switch {
	case isBool:
		return fmt.Errorf("%s %w, e.g. %s or %s=false, not %s", name, errNotBool, name, name, value)
	case strings.HasSuffix(why, "value out of range"):
		return outOfRange(name, value)
	default:
		return fmt.Errorf("%s %w, not %s", name, errNotNumber, value)
	}
}

// outOfRange is the error of a value too large for the option name, with
// its dash, to take at all, saying its limits. value is quoted, as flag
// gives it, and unquoted here.
func outOfRange(name, value string) error {
	unquoted, err := strconv.Unquote(value)
	if err == nil {
		value = unquoted
	}

	switch name {
	case "-demo-lat":
		return fmt.Errorf("%w, not %s", errDemoLat, value)
	case "-demo-lon":
		return fmt.Errorf("%w, not %s", errDemoLon, value)
	}

	// None other takes a number yet, but one added later may.
	return fmt.Errorf("%s %w: %s", name, errOutOfRange, value)
}

// optionsHint follows a wrong option: a shortcut's Target is no place for
// -help, whose box the pilot would have to find first. It points to the
// page on GitHub, which shows it formatted, and to the copy in the zip,
// as Explorer shows its path, for when offline.
func optionsHint() string {
	return "The options are explained at " + docsURL("docs/reference.md", "options") +
		`, and in docs\reference.md in the zip.`
}

// helpIntro starts -help: where options go, and where they are explained.
func helpIntro() string {
	return "SkyDemonConnect options. Add them after the exe in a shortcut's Target, or " +
		`in PowerShell, e.g. .\SkyDemonConnect.exe -demo. More at ` +
		docsURL("docs/reference.md", "options") + `, and in docs\reference.md in the zip.` +
		"\n"
}

// docsRepo is the repository the docs are in, on GitHub.
const docsRepo = "https://github.com/saschagrunert/skydemon-connect"

// docsURL is the address of page, e.g. docs/reference.md, at its heading
// anchor, on GitHub, as of this build, see docsURLOf.
func docsURL(page, anchor string) string { return docsURLOf(version, page, anchor) }

// docsURLOf is docsURL of the build of version: a release's at its tag,
// any other build's, e.g. of main, at main.
func docsURLOf(version, page, anchor string) string {
	ref := "main"

	v, err := update.ParseVersion(version)
	if err == nil && v.Release() {
		ref = v.String()
	}

	return docsRepo + "/blob/" + ref + "/" + page + "#" + anchor
}

// helpLast are the options -help lists last: -auto is MSFS's, -logon
// Windows', -finish-update the update's, -version tells only the version.
func helpLast() []string { return []string{"auto", "logon", "finish-update", "version"} }

// help lists the options for -help, readable in a message box too: flag's
// own layout aligns with tabs, which a dialog's font doesn't.
func help(fs *flag.FlagSet) string {
	var (
		b    strings.Builder
		last []*flag.Flag
	)

	b.WriteString(helpIntro())

	write := func(f *flag.Flag) {
		b.WriteString("\n-" + f.Name)

		if f.DefValue != "" && f.DefValue != "false" {
			b.WriteString(" (default " + f.DefValue + ")")
		}

		b.WriteString(":\n    " + f.Usage + "\n")
	}

	fs.VisitAll(func(f *flag.Flag) {
		switch {
		case slices.Contains(removedOptions(), f.Name):
		case slices.Contains(helpLast(), f.Name):
			last = append(last, f)
		default:
			write(f)
		}
	})

	for _, name := range helpLast() {
		if i := slices.IndexFunc(last, func(f *flag.Flag) bool { return f.Name == name }); i >= 0 {
			write(last[i])
		}
	}

	return b.String()
}

// validate checks the options opts and completes c from them.
func validate(c *config, opts *given) error {
	switch {
	case len(opts.rest) > 0:
		return fmt.Errorf("unexpected argument %q: %w", opts.rest[0], errArg)
	case c.quiet && !c.console && runtime.GOOS == "windows":
		return errQuiet
	case !validName(c.name):
		return errName
	}

	err := validateFeatures(c)
	if err != nil {
		return err
	}

	c.updates, err = update.ParseChannel(opts.updates)
	if err != nil {
		return fmt.Errorf("-updates %w", err)
	}

	err = validateDemo(c, opts)
	if err != nil {
		return err
	}

	return validateUDP(c, opts)
}

// validateFeatures checks the options that turn features on and off.
func validateFeatures(c *config) error {
	if c.testTraffic && c.noTraffic {
		return errTestTraffic
	}

	// -routes is kept with -no-route: Import latest SimBrief plan saves
	// there. MSFS starts the exe in its own folder: a relative path would
	// point elsewhere then.
	if c.routes != "" && !filepath.IsAbs(c.routes) {
		return errRoutesPath
	}

	return nil
}

// validateDemo checks -demo-lat and -demo-lon.
func validateDemo(c *config, opts *given) error {
	switch {
	case (opts.set["demo-lat"] || opts.set["demo-lon"]) && !c.demo:
		return errDemoPlace
	case math.IsNaN(c.demoLat) || math.Abs(c.demoLat) > maxDemoLat:
		return errDemoLat
	case math.IsNaN(c.demoLon) || math.Abs(c.demoLon) > maxLon:
		return errDemoLon
	}

	return nil
}

// validateUDP checks -udp into c.
func validateUDP(c *config, opts *given) error {
	spec, err := targets.Parse(opts.udp.String(), foreflight.Port)
	if err != nil {
		return fmt.Errorf("-udp: %w", err)
	}

	if spec.Empty() {
		return errEmptyUDP
	}

	c.spec, c.udp = spec, opts.udp.String()

	return nil
}

// autoGiven reports whether args have -auto, also where they couldn't be
// parsed, e.g. when an option before it is wrong: a start by MSFS is told
// otherwise, see usageText and reportUsage.
func autoGiven(args []string) bool {
	for _, a := range args {
		name, value, hasValue := strings.Cut(strings.TrimLeft(a, "-"), "=")
		if !strings.HasPrefix(a, "-") || name != "auto" {
			continue
		}

		on, err := strconv.ParseBool(value)

		return !hasValue || err == nil && on
	}

	return false
}

// optionsText names the options c was started with, for the log, quoted
// as exe.xml has them, e.g. `options -auto "-name=My Sim"`, or "no
// options": with them, e.g. -no-route from exe.xml, the log tells why a
// feature is off.
func optionsText(c *config) string {
	if len(c.args) == 0 {
		return "no options"
	}

	quoted := make([]string, len(c.args))
	for i, a := range c.args {
		quoted[i] = exexml.QuoteArg(a)
	}

	return "options " + strings.Join(quoted, " ")
}

// validName reports whether name fits the ForeFlight messages: printable
// ASCII without the field separator.
func validName(name string) bool {
	return name != "" && len(name) <= maxName &&
		!strings.ContainsFunc(name, func(r rune) bool { return r == ',' || r < ' ' || r > '~' })
}
