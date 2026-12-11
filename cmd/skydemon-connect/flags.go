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
	"github.com/saschagrunert/skydemon-connect/internal/serial"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

const (
	defaultBaud    = 115200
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
	optUDP            = "udp"
	optCom            = "com"
	optBaud           = "baud"
	optName           = "name"
	optNoXATT         = "no-xatt"
	optNoTraffic      = "no-traffic"
	optNoGDL90        = "no-gdl90"
	optNoRoute        = "no-route"
	optNoSimBriefAuto = "no-simbrief-auto"
	optRoutes         = "routes"
	optUpdates        = "updates"
)

var (
	errNoOut = errors.New("an empty -udp turns UDP off, so give -com too, e.g. -com COM11")
	errArg   = errors.New("options start with a dash, e.g. -demo; -udp takes one" +
		" comma-separated list (in PowerShell, put it in quotes)")
	errUnknown     = errors.New("unknown option")
	errNoValue     = errors.New("needs a value")
	errNotNumber   = errors.New("needs a number")
	errNotWhole    = errors.New("needs a whole number")
	errNotBool     = errors.New("is on or off")
	errOutOfRange  = errors.New("is out of range")
	errQuiet       = errors.New("-quiet only works with -console")
	errBaudNoCom   = errors.New("-baud only works with -com")
	errDemoPlace   = errors.New("-demo-lat and -demo-lon only work with -demo")
	errTestTraffic = errors.New("-test-traffic doesn't work with -no-traffic")
	errTrafficUDP  = errors.New("-test-traffic needs UDP: NMEA has no traffic")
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
	// notes are what the settings file did, see withSettings, logged as
	// the feed starts.
	notes     []string
	name, com string
	// routes is -routes, SkyDemon's own Routes folder when "".
	routes string
	// updates is -updates, checked.
	updates update.Channel
	// baud is -baud, checked.
	baud             uint32
	demoLat, demoLon float64
	noAttitude, demo bool
	noTraffic        bool
	noGDL90          bool
	testTraffic      bool
	noRoute          bool
	quiet, console   bool
	auto             bool
	// noSimBriefAuto is -no-simbrief-auto: no new SimBrief plan is
	// imported by itself, see simbriefWatch.
	noSimBriefAuto bool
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
}

// given are the options as given, which validate checks into a config.
type given struct {
	udp, updates string
	baud         int
	// set holds the names of the options given.
	set map[string]bool
	// rest are the arguments after the options.
	rest []string
}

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
		err = friendly(err, fs)
	}

	if err != nil {
		return c, usageText(err), fmt.Errorf("parse flags: %w", err)
	}

	return c, "", nil
}

// usageText is what a wrong option, err, tells: why, and where the
// options are explained.
func usageText(err error) string { return err.Error() + "\n\n" + optionsHint() }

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

// checkCombined checks the options of c that need others, which the
// settings file may give: once withSettings merged them, so that, e.g.,
// -baud on the command line takes -com from the settings. parseFlags
// checks each option alone.
func checkCombined(c *config) error {
	switch {
	case c.testTraffic && c.noTraffic:
		return errTestTraffic
	case c.spec.Empty() && c.com == "":
		return errNoOut
	case c.testTraffic && c.spec.Empty():
		return errTrafficUDP
	case c.given[optBaud] && c.com == "":
		return errBaudNoCom
	}

	return nil
}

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

	fs.StringVar(&opts.udp, optUDP, targets.Auto,
		"comma-separated UDP targets (host or host:port) for the ForeFlight messages, port "+
			strconv.Itoa(foreflight.Port)+" if left out; -udp= disables UDP (with -com). "+
			`"auto" is this PC and every local network (Wi-Fi tablets)`)
	fs.BoolVar(&c.noAttitude, optNoXATT, false, "don't send XATT attitude messages")
	fs.BoolVar(&c.noTraffic, optNoTraffic, false,
		"don't send the aircraft around yours (XTRAFFIC) over UDP")
	fs.BoolVar(&c.noGDL90, optNoGDL90, false,
		"don't send GDL90 to port "+strconv.Itoa(gdl90.Port)+" of the UDP targets, for EFBs "+
			"that read it, e.g. SkyDemon's GDL90 Compatible device")
	fs.BoolVar(&c.noRoute, optNoRoute, false,
		"turn routes off: avionics, EFB app, File on VATSIM, Plan in SimBrief, "+
			"Save route for MSFS; the plugin isn't installed or updated")
	fs.BoolVar(&c.noSimBriefAuto, optNoSimBriefAuto, false,
		"don't import a new plan of the SimBrief user by itself; Import latest SimBrief plan "+
			"still does")
	fs.StringVar(
		&c.routes,
		optRoutes,
		"",
		`full path of the folder SkyDemon saves its routes to, if not its own "SkyDemon\Routes" in Documents; `+
			`aircraft and the names of user waypoints are read from "Aircraft" and "Waypoints" `+
			`beside the nearest folder named Routes, else beside this one. `+
			`Import latest SimBrief plan saves there too, also with -no-route`,
	)
	fs.StringVar(&c.name, optName, "MSFS",
		"simulator name in the ForeFlight messages, up to "+strconv.Itoa(maxName)+
			" ASCII characters, no commas")
	fs.StringVar(&c.com, optCom, "", "COM port for NMEA output, e.g. COM11")
	fs.IntVar(&opts.baud, optBaud, defaultBaud, "COM port baud rate (with -com)")
	fs.StringVar(&opts.updates, optUpdates, update.Releases.String(),
		"how it updates itself, while MSFS isn't running: releases (the latest release), "+
			"unstable (the latest build of main) or off")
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
			"errors logged rather than shown, while a log can be written; exit when MSFS closes")
	fs.BoolVar(&c.logon, localFlag("logon"), false,
		"used by Start with Windows; don't add it yourself. No welcome balloon")
	fs.BoolVar(&c.version, localFlag("version"), false, "show the version and exit")
	fs.BoolVar(&c.finishUpdate, localFlag("finish-update"), false,
		"used by the update itself; don't add it yourself")

	return local
}

// flagValueRE matches flag's error for a value an option can't take, e.g.
// `invalid value "x" for flag -baud: parse error`, with the value, the
// option and why.
var flagValueRE = regexp.MustCompile(`^invalid (boolean )?value (".*") for (?:flag )?(-\S+): (.*)$`)

// friendly rewords flag's own errors of fs as plain sentences: an option
// that doesn't exist, one without its value, a value it can't take.
func friendly(err error, fs *flag.FlagSet) error {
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
	case isInt(fs, name):
		return fmt.Errorf("%s %w, not %s", name, errNotWhole, value)
	default:
		return fmt.Errorf("%s %w, not %s", name, errNotNumber, value)
	}
}

// outOfRange is the error of a value too large for the option name, with
// its dash, to take at all, saying its limits. value is quoted, as flag
// gives it, and unquoted here, as CheckBaud and validateDemo give values.
func outOfRange(name, value string) error {
	unquoted, err := strconv.Unquote(value)
	if err == nil {
		value = unquoted
	}

	switch name {
	case "-baud":
		return fmt.Errorf("-baud: %w, not %s", serial.ErrBaud, value)
	case "-demo-lat":
		return fmt.Errorf("%w, not %s", errDemoLat, value)
	case "-demo-lon":
		return fmt.Errorf("%w, not %s", errDemoLon, value)
	}

	// None other takes a number yet, but one added later may.
	return fmt.Errorf("%s %w: %s", name, errOutOfRange, value)
}

// isInt reports whether the option name, with its dash, of fs takes an int.
func isInt(fs *flag.FlagSet, name string) bool {
	f := fs.Lookup(strings.TrimPrefix(name, "-"))
	if f == nil {
		return false
	}

	getter, ok := f.Value.(flag.Getter)
	if !ok {
		return false
	}

	_, isInt := getter.Get().(int)

	return isInt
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
		if slices.Contains(helpLast(), f.Name) {
			last = append(last, f)

			return
		}

		write(f)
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

	return validateOutputs(c, opts)
}

// validateFeatures checks the options that turn features on and off;
// checkCombined those that need others.
func validateFeatures(c *config) error {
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

// validateOutputs checks -udp and -baud into c; checkCombined whether
// anything is sent at all, and -baud's -com.
func validateOutputs(c *config, opts *given) error {
	spec, err := targets.Parse(opts.udp, foreflight.Port)
	if err != nil {
		return fmt.Errorf("-udp: %w", err)
	}

	c.spec, c.udp = spec, opts.udp

	c.baud, err = serial.CheckBaud(opts.baud)
	if err != nil {
		return fmt.Errorf("-baud: %w", err)
	}

	return nil
}

// autoGiven reports whether args have -auto, also where they couldn't be
// parsed, e.g. when an option before it is wrong: a start by MSFS shows no
// box, see reportUsage.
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
