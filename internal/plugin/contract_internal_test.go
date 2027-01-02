package plugin

import (
	"encoding/json"
	"encoding/xml"
	"maps"
	"math"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/fisb"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/weatherpost"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
)

// script is the embedded script at path, as text.
func script(t *testing.T, path string) string {
	t.Helper()

	b, err := embedded.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	return string(b)
}

// The scripts ask the route server where it listens, by its paths, query
// parameters and headers, which they have as text of their own, as they
// have the texts of its answers they tell apart.
func TestScriptsMatchServer(t *testing.T) {
	t.Parallel()

	base := `"http://` + routeserver.Addr
	header := func(name, value string) string {
		return `const ` + name + ` = "` + value + `";`
	}
	both := []string{
		header("PLUGIN_HEADER", routeserver.PluginHeader),
		header("PLUGIN_UPDATING", routeserver.PluginUpdating),
		header("PLUGIN_REFUSED", routeserver.PluginRefused),
		header("PROOF_HEADER", routeserver.ProofHeader),
		header("NONCE_PARAM", routeserver.NonceParam),
		// The proof is of it too, see proofOf.
		header("G1000_HEADER", routeserver.G1000Header),
		// The longest answer read, which the server never exceeds.
		"const MAX_PROVEN = " + strconv.Itoa(routeserver.MaxProven) + ";",
		// Replaced as installed: see Token.
		header("TOKEN", tokenPlaceholder),
		// Told by in two parts, which the install leaves alone.
		`TOKEN === "` + strings.TrimSuffix(tokenPlaceholder, "TOKEN@") + `" + "TOKEN@"`,

		// Asked for as the sim's browser engine sends it, so that the
		// target hashed is RequestURI: see sentAs.
		"const target = sentAs(withNonce(url, newNonce()));",
		"const resp = await fetchWithin(target, options, ms);",
		"proven(resp, read.bytes, method, targetOf(target))",

		// The FIS of an airport, by its position and code.
		header("FIS_URL", "http://"+routeserver.Addr+routeserver.FISPath),
		`"?` + routeserver.LatParam + `=" +`,
		`"&` + routeserver.LonParam + `=" +`,
		`"&` + routeserver.ICAOParam + `=" +`,

		// The texts of what the cockpit set-up did that the log tells
		// apart: a set again, and the arrival presets.
		header("SET_AGAIN_HEAD", routeserver.SetAgainHead),
		header("ARRIVAL_HEAD", routeserver.ArrivalHead),
		// The notes of the hooks found, which the log tells apart.
		header("HOOKS_NOTE", routeserver.HooksNote),
		// The reasons without a route that say that the routes are off.
		`reason.startsWith("` + routeserver.RoutesOffHead + `")`,
		header("ERROR_NOTE", routeserver.ErrorNote),
		// What a script that didn't start tells, see reportStart.
		base + routeserver.ScriptErrorPath + "?" + routeserver.ScriptParam + `=" +`,
		`"&` + routeserver.ErrorParam + `=" +`,
		header("DO_LOAD", routeserver.DoLoad),
		header("DO_SETUP", routeserver.DoSetup),
	}

	for path, want := range map[string][]string{
		routeScript: append([]string{
			// Each text in the query encoded as RFC 3986 has it, which
			// the sim's browser engine leaves as it is, so that the
			// target proven is the one asked for: see queryValue.
			base + routeserver.RoutePath + "?" + routeserver.PluginParam + `=" + queryValue(PLUGIN_ID)`,
			`"&` + routeserver.ClientParam + `=" + queryValue(`,
			`"&` + routeserver.FailedParam + `=" +`,
			`"&` + routeserver.FailedWhyParam + `=" + queryValue(`,
			`"&` + routeserver.TooManyParam + `=" + queryValue(`,
			`"&` + routeserver.HoldsParam + `=" + queryValue(`,
			`"&` + routeserver.SetupDoneParam + `=" + queryValue(`,
			`"&` + routeserver.SetupRunParam + `=" +`,
			`"&` + routeserver.SetupPlanParam + `=" +`,
			`"&` + routeserver.SetupStateParam + `=" + queryValue(`,
			`"&` + routeserver.BugSetParam + `=" + queryValue(`,
			`"&` + routeserver.PlanParam + `=" + queryValue(`,
			`"&` + routeserver.ProceduresParam + `=" + queryValue(`,
			"const PLAN_TEXT_MAX = " + strconv.Itoa(routeserver.MaxPlan) + ";",
			`"&` + routeserver.RouteStateParam + `=" +`,
			`"&` + routeserver.RouteOfParam + `=" +`,
			`"&` + routeserver.RouteTextParam + `=" + queryValue(`,
			`"&` + routeserver.RouteChosenParam + `=1"`,
			`client: "` + routeserver.ClientG3000 + `",`,
			`client: "` + routeserver.ClientG3X + `",`,
			`reportStart("` + routeserver.ScriptRoutePlugin + `", `,
		}, both...),
		efbScript: append([]string{
			base + routeserver.RoutePath + "?" + routeserver.ClientParam + "=" +
				routeserver.ClientEFB + "&" + routeserver.PluginParam + `=" + queryValue(PLUGIN_ID)`,
			base + routeserver.VATSIMPath + `"`,
			base + routeserver.SimBriefPath + `"`,
			base + routeserver.ChartsPath + `"`,
			`reportStart("` + routeserver.ScriptEFB + `", `,
			header("FILE_HEADER", routeserver.FileHeader),
			// The notes of its pilot log, which the log tells apart.
			header("FLOWN_NOTE", routeserver.FlownNote),
			`"&` + routeserver.AltParam + `=" +`,
			header("ROUTE_PARAM", formopen.RouteParam),
			header("REVISION_PARAM", formopen.RevisionParam),
			"const MAX_ROUTE = " + strconv.Itoa(routeserver.MaxRoute) + ";",
			base + routeserver.PickPath + `"`,
			// The 429's texts that tell a page being opened from one
			// opened a moment ago, and both from any other 429.
			header("BEING_OPENED", formopen.ErrBeingOpened.Error()),
			header("JUST_OPENED", formopen.ErrJustOpened.Error()),
			base + routeserver.AskPluginPath + `"`,
			header("DO_PARAM", routeserver.DoParam),
			header("WANTED_ID_PARAM", routeserver.WantedIDParam),
			base + routeserver.AircraftPath + `"`,
			// The 429's text that tells an aircraft being made from one
			// made a moment ago.
			header("BEING_CREATED", routeserver.ErrBeingCreated.Error()),
			header("JUST_CREATED", routeserver.ErrJustCreated.Error()),
			base + routeserver.MeasuredPath + `"`,
			header("TITLE_PARAM", routeserver.TitleParam),
			base + routeserver.DistancesPath + `"`,
			"const MAX_LEVELS = " + strconv.Itoa(aircraft.MaxLevels) + ";",
			"const LEVEL_APART_FT = " + strconv.Itoa(aircraft.LevelApartFt) + ";",
			base + routeserver.ImportPath + `"`,
			base + routeserver.AnswerPath + `"`,
			header("ASK_PARAM", routeserver.AskParam),
			header("REPLACE_PARAM", routeserver.ReplaceParam),
			base + routeserver.OpenPath + `"`,
			base + routeserver.SetupPath + `"`,
			header("SETUP_PARAM", routeserver.SetupParam),
			header("SETUP_LOADS_PARAM", routeserver.SetupLoadsParam),
			header("SETUP_NEXT_PARAM", routeserver.SetupNextParam),
			header("SETUP_BUG_PARAM", routeserver.SetupBugParam),
			header("SETUP_REFUEL_PARAM", routeserver.SetupRefuelParam),
			base + routeserver.WeatherPath + `"`,
			header("WEATHER_SET_PARAM", weatherpost.SetParam),
			`WEATHER_URL + "?" + WEATHER_SET_PARAM + "=" + set`,
			header("WEATHER_NOTES_PARAM", weatherpost.NotesParam),
			`"&" + WEATHER_NOTES_PARAM + "=" + queryValue(notes)`,
			"const WEATHER_NOTES_MAX = " + strconv.Itoa(weatherpost.MaxNotes) + ";",
			"const MAX_METARS = " + strconv.Itoa(weatherpost.MaxMETARs) + ";",
			"const MAX_METAR_TEXT = " + strconv.Itoa(fisb.MaxText) + ";",
			// The 429's text of the hourly limit, which waits longer.
			"const TOO_MANY_METARS =\n    \"" + weatherpost.ErrTooMany.Error() + "\";",
			// What its own set-up does and its flight, for the log.
			`"&` + routeserver.SetupDoneParam + `=" + queryValue(`,
			`"&` + routeserver.FlightParam + `="`,
			// The highest ID of the notices it showed.
			`"&` + routeserver.SeenParam + `=" + queryValue(`,
			// The route it decided of, for a restart in flight.
			`"&` + routeserver.HoldsParam + `=" + queryValue(`,
			// The count of airports found in its notes, which the log
			// leaves out of the comparison.
			"const FOUND_COUNT = /" + feed.FoundCount.String() + "/;",
		}, both...),
	} {
		text := script(t, path)

		for _, w := range want {
			if !strings.Contains(text, w) {
				t.Errorf("%s: no %s", path, w)
			}
		}
	}

	// The avionics' SID, STAR and limits, and the approach behind them.
	longest := len("~")

	for _, name := range []string{"PROCEDURES_TEXT_MAX", "APPROACH_TEXT_MAX"} {
		value := regexp.MustCompile(`const ` + name + ` = (\d+);`).
			FindStringSubmatch(script(t, routeScript))
		if value == nil {
			t.Fatalf("%s: no %s", routeScript, name)
		}

		bytes, err := strconv.Atoi(value[1])
		if err != nil {
			t.Fatal(err)
		}

		longest += bytes
	}

	if longest > routeserver.MaxProcedures {
		t.Errorf("%s: %s of %d bytes, more than %d",
			routeScript, routeserver.ProceduresParam, longest, routeserver.MaxProcedures)
	}

	// The EFB's pilot log's leg and the GPS's waypoints, for the log, each
	// through queryValue, also where Prettier breaks the line before it.
	text := script(t, efbScript)

	for _, param := range []string{
		routeserver.LegParam, routeserver.GPSPrevParam, routeserver.GPSNextParam,
	} {
		re := regexp.MustCompile(`"&` + regexp.QuoteMeta(param) + `=" \+\s+queryValue\(`)
		if !re.MatchString(text) {
			t.Errorf("%s: no %s through queryValue", efbScript, param)
		}
	}

	// The departure's frequencies the cockpit set-up looked up, and what
	// it logged of how it set the cockpit, for the log, from both.
	for _, param := range []string{routeserver.FreqsParam, routeserver.NotesParam} {
		re := regexp.MustCompile(`"&` + regexp.QuoteMeta(param) + `=" \+\s+queryValue\(`)
		for _, path := range []string{routeScript, efbScript} {
			if !re.MatchString(script(t, path)) {
				t.Errorf("%s: no %s through queryValue", path, param)
			}
		}
	}
}

// numberRE finds a script's constant of a number, e.g. const POLL_MS = 3000;.
var numberRE = regexp.MustCompile(`(?m)^\s*const ([A-Z_]+) = (\d+);$`)

// The EFB app learns that the route plugin asks for routes for as long as
// it asked within routeserver.G1000Fresh: longer than the plugin takes
// between two requests, waiting FETCH_MS at most for an answer, which
// may fail, then POLL_MS, also after a failed request but from
// DOWN_POLLS in a row on, and, when it offers a route, NAME_MS at most
// for its name. fetchWithin's second FETCH_MS, for reading the body, is
// left out: the server writes each answer whole, of the length it tells,
// on this PC, so its body comes with its headers; one that takes that
// long means the instrument stalled, which no window covers.
func TestG1000AsksWhileFresh(t *testing.T) {
	t.Parallel()

	consts := map[string]int{}

	for _, match := range numberRE.FindAllStringSubmatch(script(t, routeScript), -1) {
		n, err := strconv.Atoi(match[2])
		if err != nil {
			t.Fatal(err)
		}

		consts[match[1]] = n
	}

	var between time.Duration

	for _, name := range []string{"FETCH_MS", "POLL_MS", "NAME_MS"} {
		n, ok := consts[name]
		if !ok {
			t.Fatalf("%s not found: %v", name, consts)
		}

		between += time.Duration(n) * time.Millisecond
	}

	if between >= routeserver.G1000Fresh {
		t.Errorf("the G1000 asks every %v at most, but counts as asking for %v only",
			between, routeserver.G1000Fresh)
	}

	if consts["DOWN_POLLS"] < 2 {
		t.Errorf("the G1000 asks less often after %d failed requests", consts["DOWN_POLLS"])
	}
}

// number is the script's constant of a number named name: see numberRE.
func number(t *testing.T, path, name string) int {
	t.Helper()

	for _, match := range numberRE.FindAllStringSubmatch(script(t, path), -1) {
		if match[1] != name {
			continue
		}

		n, err := strconv.Atoi(match[2])
		if err != nil {
			t.Fatal(err)
		}

		return n
	}

	t.Fatalf("%s: no %s", path, name)

	return 0
}

// The EFB app tells that the avionics load the routes by the route
// plugin's requests: after a flight has started, it asks for its first
// route only once the plugin asked, so as not to send one the avionics
// are about to load.
func TestEFBWaitsForG1000(t *testing.T) {
	t.Parallel()

	g1000 := number(t, routeScript, "AFTER_START_MS")
	efb := number(t, efbScript, "AFTER_START_MS")

	if efb <= g1000 {
		t.Errorf("the EFB asks %d ms after a flight's start, not after the G1000's %d ms",
			efb, g1000)
	}
}

// After an answer that no longer says that the route plugin loads the
// routes, the EFB app holds the route for the plugin until its next
// request, also of one that waited for a route's name, and the app's own
// after it.
func TestEFBHoldsForG1000(t *testing.T) {
	t.Parallel()

	next := number(t, routeScript, "POLL_MS") + number(t, routeScript, "NAME_MS") +
		number(t, efbScript, "POLL_MS")
	if hold := number(t, efbScript, "PLUGIN_HOLD_MS"); hold < next {
		t.Errorf("the EFB app holds the route for %d ms, the G1000 may ask %d ms later", hold, next)
	}
}

// Both scripts take an airport for a heliport on its airfield as
// position.NearestAirport does, for the GTN's plan and the .pln.
func TestHelipadAsGo(t *testing.T) {
	t.Parallel()

	for _, path := range []string{routeScript, efbScript} {
		if got := number(t, path, "HELIPAD_M"); got != position.HelipadM {
			t.Errorf("%s: HELIPAD_M %d, position.HelipadM %d", path, got, position.HelipadM)
		}
	}
}

// The EFB waits for an answer to open VATSIM's or SimBrief's page as long
// as the route server takes a form as being opened.
func TestEFBWaitsForOpening(t *testing.T) {
	t.Parallel()

	efb := number(t, efbScript, "OPEN_MS")

	if want := int(formopen.OpeningFor.Milliseconds()); efb < want {
		t.Errorf("the EFB waits %d ms for a page to open, not the route server's %d ms",
			efb, want)
	}
}

// The EFB waits for an answer to make a SkyDemon aircraft longer than the
// route server takes, sends no more tanks and stations than it takes, and
// takes a tap as done for as long as the route server makes the same
// aircraft once, formopen.OpenEvery.
func TestEFBWaitsForAircraft(t *testing.T) {
	t.Parallel()

	if efb, want := number(t, efbScript, "AIRCRAFT_MS"),
		int(routeserver.AircraftWait.Milliseconds()); efb <= want {
		t.Errorf("the EFB waits %d ms for an aircraft, not more than the route server's %d ms",
			efb, want)
	}

	if n := number(t, efbScript, "MAX_STATIONS"); n != aircraft.MaxStations {
		t.Errorf("the EFB sends %d stations, the route server takes %d", n, aircraft.MaxStations)
	}

	if n := number(t, efbScript, "MAX_FUELSYSTEM_TANKS"); n > aircraft.MaxTanks {
		t.Errorf("the EFB sends %d tanks, the route server takes %d", n, aircraft.MaxTanks)
	}

	if n, want := number(t, efbScript, "CREATE_AGAIN_MS"),
		int(formopen.OpenEvery.Milliseconds()); n != want {
		t.Errorf("the EFB takes a tap within %d ms as done, the route server makes an "+
			"aircraft again after %d ms", n, want)
	}
}

// A second tap for the route plugin waits after the first until the route
// server takes it.
func TestEFBAsksPluginAgain(t *testing.T) {
	t.Parallel()

	if n, want := number(t, efbScript, "ASK_EVERY_MS"),
		int(routeserver.AskEvery.Milliseconds()); n < want {
		t.Errorf("the EFB asks the plugin again after %d ms, the route server takes it after %d ms",
			n, want)
	}
}

// What a cockpit set-up did, of SETUP_DONE_MAX of JavaScript's
// characters at most, UTF-16 code units, each of 3 bytes at most in
// UTF-8, e.g. "…", and a pair of them of 4, of whatever script the
// points are named in, fits in what the route server takes.
func TestSetupDoneFits(t *testing.T) {
	t.Parallel()

	for _, path := range []string{routeScript, efbScript} {
		if n := number(t, path, "SETUP_DONE_MAX"); 3*n > routeserver.MaxSetupDone {
			t.Errorf("%s sends %d characters, the route server takes %d bytes",
				path, n, routeserver.MaxSetupDone)
		}
	}
}

// The departure's frequencies, of FREQS_MAX characters at most, as
// TestSetupDoneFits counts them, fit in what the route server takes.
func TestFreqsFit(t *testing.T) {
	t.Parallel()

	for _, path := range []string{routeScript, efbScript} {
		if n := number(t, path, "FREQS_MAX"); 3*n > routeserver.MaxFreqs {
			t.Errorf("%s sends %d characters, the route server takes %d bytes",
				path, n, routeserver.MaxFreqs)
		}
	}
}

// What a cockpit set-up logged of how it set the cockpit, of
// SETUP_NOTES_MAX characters at most, as TestSetupDoneFits counts them,
// with the script's errors, of ERROR_NOTES_MAX, on lines of their own,
// fits in what the route server takes, and so does an error's text.
func TestNotesFit(t *testing.T) {
	t.Parallel()

	for _, path := range []string{routeScript, efbScript} {
		n := number(t, path, "SETUP_NOTES_MAX") + 1 + number(t, path, "ERROR_NOTES_MAX")
		if 3*n > routeserver.MaxNotes {
			t.Errorf("%s sends %d characters, the route server takes %d bytes",
				path, n, routeserver.MaxNotes)
		}

		if n := number(t, path, "ERROR_NOTE_MAX"); 3*n > routeserver.MaxScriptError {
			t.Errorf("%s sends an error of %d characters, the route server takes %d bytes",
				path, n, routeserver.MaxScriptError)
		}
	}
}

// The pilot log's leg, of LEG_NOTE_MAX characters at most, and the
// GPS's waypoints, of GPS_IDENT_MAX each, as TestSetupDoneFits counts
// them, fit in what the route server takes.
func TestLegFits(t *testing.T) {
	t.Parallel()

	if n := number(t, efbScript, "LEG_NOTE_MAX"); 3*n > routeserver.MaxLeg {
		t.Errorf("the EFB sends %d characters of its leg, the route server takes %d bytes",
			n, routeserver.MaxLeg)
	}

	if n := number(t, efbScript, "GPS_IDENT_MAX"); 3*n > routeserver.MaxGPSIdent {
		t.Errorf("the EFB sends %d characters of an ident, the route server takes %d bytes",
			n, routeserver.MaxGPSIdent)
	}
}

// What the MFD said of the route, of ROUTE_TEXT_MAX characters at most,
// as TestSetupDoneFits counts them, fits in what the route server takes.
func TestRouteTextFits(t *testing.T) {
	t.Parallel()

	if n := number(t, routeScript, "ROUTE_TEXT_MAX"); 3*n > routeserver.MaxRouteText {
		t.Errorf("the route plugin sends %d characters, the route server takes %d bytes",
			n, routeserver.MaxRouteText)
	}
}

// The states the route plugin tells of the route are the route server's,
// each of which the EFB app's page has a text for.
func TestRouteStatesAsServer(t *testing.T) {
	t.Parallel()

	told := map[string]bool{}
	tells := regexp.MustCompile(`(?:\.tells\w*\([^;]*?, |state: )"(\w+)"`)

	for _, m := range tells.FindAllStringSubmatch(script(t, routeScript), -1) {
		told[m[1]] = true
	}

	shown := map[string]bool{}

	_, page, _ := strings.Cut(script(t, efbScript), "function pluginRouteText(")
	page, _, _ = strings.Cut(page, "\n  }\n")

	for _, m := range regexp.MustCompile(`case "(\w+)":`).FindAllStringSubmatch(page, -1) {
		shown[m[1]] = true
	}

	want := map[string]bool{}
	for state := range routeserver.RouteStates() {
		want[state] = true
	}

	if !maps.Equal(told, want) {
		t.Errorf("told %v, the route server's %v", told, want)
	}

	// Not one failed, for which the route server doesn't name the
	// avionics: the page says it with Send to avionics.
	delete(want, "failed")

	if !maps.Equal(shown, want) {
		t.Errorf("shown %v, the route server's %v", shown, want)
	}
}

// The EFB waits for an answer to import the latest SimBrief plan longer
// than the route server takes.
func TestEFBWaitsForImport(t *testing.T) {
	t.Parallel()

	if efb, want := number(t, efbScript, "IMPORT_MS"),
		int(routeserver.ImportWait.Milliseconds()); efb <= want {
		t.Errorf("the EFB waits %d ms for an import, not more than the route server's %d ms",
			efb, want)
	}
}

// Both scripts wait for an answer with a FIS longer than the route server
// takes.
func TestWaitsForFIS(t *testing.T) {
	t.Parallel()

	want := int(routeserver.FISWait.Milliseconds())

	for _, path := range []string{routeScript, efbScript} {
		if got := number(t, path, "FIS_MS"); got <= want {
			t.Errorf("%s: waits %d ms for a FIS, not more than the route server's %d ms",
				path, got, want)
		}
	}
}

// The EFB asks an import's question for less than the route server takes
// its answer, so that an answer at the end still comes in time.
func TestEFBAsksWhileOpen(t *testing.T) {
	t.Parallel()

	if efb, want := number(t, efbScript, "ANSWER_MS"),
		int(routeserver.AnswerWait.Milliseconds()); efb >= want {
		t.Errorf("the EFB asks for %d ms, the route server takes the answer for only %d ms",
			efb, want)
	}
}

// The avionics load the route plugin for the targets they ask the plugin
// system for, as their sources have them: the G1000 NXi's MFD,
// WTG1000_MFD.tsx's, and that of MSFS 2020's copy, the G3000's GTC,
// WTG3000GtcInstrument.tsx's, and the G3X Touch's, G3XTouchFsInstrument's.
func TestPluginTargets(t *testing.T) {
	t.Parallel()

	var list struct {
		Plugins []struct {
			Target string `xml:"target,attr"`
			Path   string `xml:",chardata"`
		} `xml:"Plugin"`
	}

	err := xml.Unmarshal([]byte(script(t, root+"/html_ui/Plugins/"+pluginsXML)), &list)
	if err != nil {
		t.Fatal(err)
	}

	paths := map[string]string{}
	for _, p := range list.Plugins {
		paths[p.Target] = p.Path
	}

	want := []string{"AS1000_MFD", "AS1000v2_MFD", "G3XTouchv2", "WTG3000v2_GTC"}
	if got := slices.Sorted(maps.Keys(paths)); !slices.Equal(got, want) {
		t.Errorf("targets %v, want %v", got, want)
	}

	for target, p := range paths {
		if p != "coui://html_ui/"+routeScript[len(root+"/html_ui/"):] {
			t.Errorf("%s: %s, not the route plugin", target, p)
		}
	}
}

// The route server serves the route of a file of several at its start
// where the route plugin loads a route by itself, and the EFB app sends
// one: within routeserver.NearStartNM, so that a route served at its
// start loads there.
func TestNearStartAsServer(t *testing.T) {
	t.Parallel()

	want := "const NEAR_START_M = " + strconv.Itoa(routeserver.NearStartNM) + " * METERS_PER_NM;"

	for _, path := range []string{routeScript, efbScript} {
		if !strings.Contains(script(t, path), want) {
			t.Errorf("%s: no %s", path, want)
		}
	}
}

// nullIslandRE finds the scripts' NULL_ISLAND_DEG, in degrees.
var nullIslandRE = regexp.MustCompile(`(?m)^\s*const NULL_ISLAND_DEG = ([\d.e-]+);$`)

// Both scripts take a position at 0°/0° for none as position.NullIsland
// does, which SkyDemonConnect's feed ends a flight at: closer to it than
// NULL_ISLAND_DEG in both, the comparison positionKnown makes.
func TestNullIslandAsGo(t *testing.T) {
	t.Parallel()

	for _, path := range []string{routeScript, efbScript} {
		match := nullIslandRE.FindStringSubmatch(script(t, path))
		if match == nil {
			t.Fatalf("%s: no NULL_ISLAND_DEG", path)
		}

		deg, err := strconv.ParseFloat(match[1], 64)
		if err != nil {
			t.Fatal(err)
		}

		below := math.Nextafter(deg, 0)
		if !position.NullIsland(below, -below) || position.NullIsland(deg, 0) ||
			position.NullIsland(0, -deg) {
			t.Errorf("%s: NULL_ISLAND_DEG %v, not position.NullIsland's", path, deg)
		}
	}
}

// Both scripts take an aircraft for flying, and one on the ground for at
// a route's start, by position.TaxiKnots, as SkyDemonConnect's flight
// and the route server do.
func TestTaxiAsGo(t *testing.T) {
	t.Parallel()

	for _, path := range []string{routeScript, efbScript} {
		if got := number(t, path, "TAXI_KT"); got != position.TaxiKnots {
			t.Errorf("%s: TAXI_KT %d, position.TaxiKnots %d", path, got, position.TaxiKnots)
		}
	}
}

// jsRegexpRE finds a script's constant of a regular expression without
// flags, e.g. const AIRPORT_IDENT = /^[A-Z0-9]{1,9}$/;, also on the line
// after the name.
var jsRegexpRE = regexp.MustCompile(`(?m)^\s*const ([A-Z_]+) =\s+/(.+)/;$`)

// jsRegexp is the source of the script's regular expression named name,
// which Go's regexp takes as it is for the simple ones the scripts have.
func jsRegexp(t *testing.T, path, name string) string {
	t.Helper()

	for _, match := range jsRegexpRE.FindAllStringSubmatch(script(t, path), -1) {
		if match[1] == name {
			return match[2]
		}
	}

	t.Fatalf("%s: no %s", path, name)

	return ""
}

// The EFB app tells a tank by its name, never a seat, by the words
// SkyDemonConnect tells fuel by without the aircraft's tanks.
func TestTankNameAsGo(t *testing.T) {
	t.Parallel()

	got := strings.Split(jsRegexp(t, efbScript, "TANK_NAME"), "|")
	want := flightplan.FuelWords()

	slices.Sort(got)
	slices.Sort(want)

	if !slices.Equal(got, want) {
		t.Errorf("TANK_NAME's words %v, flightplan.FuelWords %v", got, want)
	}
}

// Both scripts take an airport's code as position.IsIdent does, for the
// GTN's plan and the .pln.
func TestAirportIdentAsGo(t *testing.T) {
	t.Parallel()

	codes := []string{
		"", "A", "EDDP", "K1G4", "eddp", "DE-0123", "ED DP", "Ä",
		strings.Repeat("A", position.MaxIdent), strings.Repeat("A", position.MaxIdent+1),
	}

	for _, path := range []string{routeScript, efbScript} {
		re := regexp.MustCompile(jsRegexp(t, path, "AIRPORT_IDENT"))

		for _, code := range codes {
			if got, want := re.MatchString(code), position.IsIdent(code); got != want {
				t.Errorf(
					"%s: AIRPORT_IDENT takes %q: %v, position.IsIdent %v",
					path,
					code,
					got,
					want,
				)
			}
		}
	}
}

// matchRE finds the script's AERODROME_MATCH_M, in nautical miles.
var matchRE = regexp.MustCompile(`(?m)^\s*const AERODROME_MATCH_M = ([\d.]+) \* METERS_PER_NM;$`)

// Both scripts take the sim's airport for SkyDemon's aerodrome as far off
// as position.NearestAirport does.
func TestAerodromeMatchAsGo(t *testing.T) {
	t.Parallel()

	for _, path := range []string{routeScript, efbScript} {
		match := matchRE.FindStringSubmatch(script(t, path))
		if match == nil {
			t.Fatalf("%s: no AERODROME_MATCH_M", path)
		}

		nm, err := strconv.ParseFloat(match[1], 64)
		if err != nil {
			t.Fatal(err)
		}

		got := nm * float64(number(t, path, "METERS_PER_NM"))
		if got != position.AerodromeMatchM {
			t.Errorf("%s: AERODROME_MATCH_M %v m, position.AerodromeMatchM %v m", path, got,
				float64(position.AerodromeMatchM))
		}
	}
}

// nmRE finds a script's constant of nautical miles, e.g.
// "const FIX_MATCH_M = 0.1 * METERS_PER_NM;".
var nmRE = regexp.MustCompile(`(?m)^\s*const ([A-Z_]+) = ([\d.]+) \* METERS_PER_NM;$`)

// nmConst is the script's constant name of nautical miles, in metres.
func nmConst(t *testing.T, path, name string) float64 {
	t.Helper()

	for _, match := range nmRE.FindAllStringSubmatch(script(t, path), -1) {
		if match[1] != name {
			continue
		}

		nm, err := strconv.ParseFloat(match[2], 64)
		if err != nil {
			t.Fatal(err)
		}

		return nm * float64(number(t, path, "METERS_PER_NM"))
	}

	t.Fatalf("%s: no %s", path, name)

	return 0
}

// Both scripts take the sim's navaid or waypoint for a route's point as
// far off as simfixes' namer does, which names the point by it for the
// GTN, the forms and the EFB app, so that they name it as the G1000 loads
// it.
func TestFixMatchAsGo(t *testing.T) {
	t.Parallel()

	for _, path := range []string{routeScript, efbScript} {
		for name, want := range map[string]float64{
			"NAVAID_MATCH_M": simfixes.NavaidMatchM,
			"FIX_MATCH_M":    simfixes.FixMatchM,
		} {
			if got := nmConst(t, path, name); math.Abs(got-want) > 1e-9 {
				t.Errorf("%s: %s %v m, simfixes' %v m", path, name, got, want)
			}
		}

		if got := number(t, path, "FIX_TIE_M"); got != simfixes.FixTieM {
			t.Errorf("%s: FIX_TIE_M %v m, simfixes.FixTieM %v m", path, got, simfixes.FixTieM)
		}
	}
}

// cruiseGolden is what VATSIM's form gets of routes' cruise, which
// jstest's contract.test.js checks the EFB app's pilot log against.
const cruiseGolden = "jstest/testdata/cruise.golden.json"

// cruiseCase is a route, as the scripts get it, with the true airspeed
// and the endurance VATSIM's form gets of it.
type cruiseCase struct {
	Route        route.Route `json:"route"`
	SpeedKt      int         `json:"speedKt"`
	EnduranceMin int         `json:"enduranceMin"`
}

// cruiseRoute is a route of two points, at level, the second's at legFt,
// of the cruise entries given, true or indicated, with fuel, taxi fuel
// and unusable fuel.
func cruiseRoute(
	level, legFt int,
	trueAirspeed bool,
	entries []route.CruiseEntry,
	fuel, taxi, unusable float64,
) flightplan.Route {
	return flightplan.Route{
		Points: []flightplan.Point{
			{Lat: 50, Lon: 7, Aerodrome: true},
			{Lat: 50.5, Lon: 7.5, LevelFt: legFt, Aerodrome: true},
		},
		LevelFt: level,
		Loads:   []route.Load{{Name: "Fuel", Fuel: true, Amount: fuel}},
		Performance: &flightplan.Performance{
			TrueAirspeed: trueAirspeed, Entries: entries, TaxiFuel: taxi,
		},
		Profile: &route.Profile{FuelUnusable: unusable},
	}
}

// The EFB app's pilot log works out a route's true airspeed, between the
// cruise entries, and its endurance as VATSIM's form gets them: go test
// -update writes what the form gets anew, which contract.test.js then
// checks the EFB app against.
func TestCruiseAsVATSIM(t *testing.T) {
	t.Parallel()

	two := []route.CruiseEntry{
		{LevelFt: 2000, Kt: 100, Burn: 20},
		{LevelFt: 6000, Kt: 121, Burn: 31},
	}

	routes := []flightplan.Route{
		// Indicated, between the entries, at the route's level.
		cruiseRoute(4500, 4500, false, two, 100, 5, 10),
		// At the leg's, as none is at the route's.
		cruiseRoute(4500, 3000, false, two, 100, 5, 10),
		// True, above the highest entry, at the highest leg's.
		cruiseRoute(0, 7500, true, two, 50, 0, 0),
		// Indicated, below the lowest.
		cruiseRoute(1000, 0, false, two, 80, 3, 2),
		// One entry; no more fuel than taxiing takes and is unusable.
		cruiseRoute(3000, 0, false, two[:1], 9, 5, 4),
		// No burn.
		cruiseRoute(3000, 0, true, []route.CruiseEntry{{LevelFt: 3000, Kt: 90}}, 60, 2, 0),
	}

	cases := make([]cruiseCase, 0, len(routes))

	for _, r := range routes {
		plan, err := forms.Draft(&r, nil, nil, time.Now())
		if err != nil {
			t.Fatal(err)
		}

		cases = append(cases, cruiseCase{
			Route: route.Route{
				Points: r.Points, LevelFt: r.LevelFt, Loads: r.Loads,
				Performance: &r.Performance.Performance, Profile: r.Profile,
			},
			SpeedKt:      plan.SpeedKt,
			EnduranceMin: int(plan.Endurance.Minutes()),
		})
	}

	got, err := json.MarshalIndent(cases, "", "  ")
	if err != nil {
		t.Fatal(err)
	}

	if *update {
		err := os.WriteFile(cruiseGolden, append(got, '\n'), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	b, err := os.ReadFile(cruiseGolden)
	if err != nil {
		t.Fatal(err)
	}

	// By value, not by text: Prettier may format the file otherwise.
	var gotJSON, wantJSON any

	err = json.Unmarshal(got, &gotJSON)
	if err == nil {
		err = json.Unmarshal(b, &wantJSON)
	}

	if err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(gotJSON, wantJSON) {
		t.Errorf("VATSIM's cruise changed, see go test ./internal/plugin -update, then "+
			"make format:\n%s", got)
	}
}

// The scripts' typings of the server's JSON, typecheck/server.d.ts, name
// the keys of the Go types as their json tags do: each and no other, a
// key optional where it is omitempty.
func TestServerTypes(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("typecheck/server.d.ts")
	if err != nil {
		t.Fatal(err)
	}

	types := map[string]reflect.Type{
		"ServerRoute":         reflect.TypeFor[route.Route](),
		"ServerPoint":         reflect.TypeFor[route.Point](),
		"ServerAircraft":      reflect.TypeFor[route.Aircraft](),
		"ServerLoad":          reflect.TypeFor[route.Load](),
		"ServerCruiseEntry":   reflect.TypeFor[route.CruiseEntry](),
		"ServerCruiseProfile": reflect.TypeFor[route.CruiseProfile](),
		"ServerPerformance":   reflect.TypeFor[route.Performance](),
		"ServerProfile":       reflect.TypeFor[route.Profile](),
		"ServerTakeoff":       reflect.TypeFor[route.Takeoff](),
		"ServerWanted":        reflect.TypeFor[route.Wanted](),
		"ServerNotice":        reflect.TypeFor[route.Notice](),
		"ServerAlternate":     reflect.TypeFor[route.Alternate](),
		"ServerProcedures":    reflect.TypeFor[route.Procedures](),
		"ServerFormRoute":     reflect.TypeFor[route.FormRoute](),
		"SimAircraft":         reflect.TypeFor[aircraft.Sim](),
		"SimTank":             reflect.TypeFor[aircraft.SimTank](),
		"SimStation":          reflect.TypeFor[aircraft.SimStation](),
		"MeasuredCruise":      reflect.TypeFor[aircraft.Measured](),
		"MeasuredLevel":       reflect.TypeFor[aircraft.Level](),
		"AircraftResult":      reflect.TypeFor[aircraft.Result](),
		"ImportResult":        reflect.TypeFor[routeserver.Imported](),
		"SetupResult":         reflect.TypeFor[routeserver.SetupState](),
		"ServerFIS":           reflect.TypeFor[routeserver.FISAnswer](),
		"BalanceAnswer":       reflect.TypeFor[balance.Answer](),
		"BalancePicture":      reflect.TypeFor[balance.Picture](),
		"BalancePart":         reflect.TypeFor[balance.Part](),
		"BalancePlace":        reflect.TypeFor[balance.Place](),
		"WeatherPost":         reflect.TypeFor[weatherpost.Post](),
		"SimMETAR":            reflect.TypeFor[weatherpost.PostedMETAR](),
		"DistancesOwn":        reflect.TypeFor[distances.Own](),
		"DistancesWind":       reflect.TypeFor[distances.Wind](),
		"DistancesEnd":        reflect.TypeFor[distances.End](),
		"DistancesField":      reflect.TypeFor[distances.Field](),
		"DistancesAsk":        reflect.TypeFor[routeserver.DistancesAsk](),
		"DistancesStep":       reflect.TypeFor[distances.Step](),
		"DistancesEndSums":    reflect.TypeFor[distances.EndSums](),
		"DistancesSums":       reflect.TypeFor[distances.Sums](),
		"DistancesKnown":      reflect.TypeFor[distances.Known](),
		"DistancesRotate":     reflect.TypeFor[distances.Rotate](),
		"DistancesFinal":      reflect.TypeFor[distances.Final](),
		"DistancesFinals":     reflect.TypeFor[routeserver.DistancesFinals](),
		"DistancesAnswer":     reflect.TypeFor[routeserver.DistancesAnswer](),
	}

	interfaceRE := regexp.MustCompile(`(?s)\ninterface (\w+) \{\n(.*?)\n\}`)
	keyRE := regexp.MustCompile(`(?m)^ {2}(\w+)(\??):`)
	seen := map[string]bool{}

	for _, iface := range interfaceRE.FindAllStringSubmatch(string(b), -1) {
		name, body := iface[1], iface[2]

		typ, ok := types[name]
		if !ok {
			t.Errorf("%s: no Go type", name)

			continue
		}

		seen[name] = true
		got := map[string]bool{}

		for _, k := range keyRE.FindAllStringSubmatch(body, -1) {
			got[k[1]] = k[2] == "?"
		}

		if want := jsonKeys(typ); !maps.Equal(got, want) {
			t.Errorf("%s: keys %v, %s's %v", name, got, typ, want)
		}
	}

	for name := range types {
		if !seen[name] {
			t.Errorf("%s: not in server.d.ts", name)
		}
	}
}

// jsonKeys are the JSON keys of the struct typ, as its json tags name
// them, and of the structs embedded in it, each whether it is omitempty.
func jsonKeys(typ reflect.Type) map[string]bool {
	keys := map[string]bool{}

	for f := range typ.Fields() {
		name, opts, _ := strings.Cut(f.Tag.Get("json"), ",")
		if name == "-" || !f.IsExported() {
			continue
		}

		if f.Anonymous {
			maps.Copy(keys, jsonKeys(f.Type))

			continue
		}

		if name == "" {
			name = f.Name
		}

		keys[name] = opts == "omitempty"
	}

	return keys
}
