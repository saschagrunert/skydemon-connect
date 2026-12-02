package plugin

import (
	"encoding/xml"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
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
	}

	for path, want := range map[string][]string{
		routeScript: append([]string{
			base + routeserver.RoutePath + "?" + routeserver.PluginParam + `=" + encodeURIComponent(PLUGIN_ID)`,
			`"&` + routeserver.ClientParam + `="`,
			`"&` + routeserver.FailedParam + `="`,
			`client: "` + routeserver.ClientG3000 + `",`,
			`client: "` + routeserver.ClientG3X + `",`,
		}, both...),
		efbScript: append([]string{
			base + routeserver.RoutePath + "?" + routeserver.ClientParam + "=" +
				routeserver.ClientEFB + "&" + routeserver.PluginParam + `=" +`,
			base + routeserver.VATSIMPath + `"`,
			base + routeserver.SimBriefPath + `"`,
			header("FILE_HEADER", routeserver.FileHeader),
			// The 429's text that tells a page being opened from one
			// opened a moment ago.
			header("BEING_OPENED", routeserver.ErrBeingOpened.Error()),
		}, both...),
	} {
		text := script(t, path)

		for _, w := range want {
			if !strings.Contains(text, w) {
				t.Errorf("%s: no %s", path, w)
			}
		}
	}
}

// numberRE finds a script's constant of a number, e.g. const POLL_MS = 3000;.
var numberRE = regexp.MustCompile(`(?m)^\s*const ([A-Z_]+) = (\d+);$`)

// The EFB app learns that the route plugin asks for routes for as long as
// it asked within routeserver.G1000Fresh: longer than the plugin takes
// between two requests, waiting POLL_MS after each and, when it offers a
// route, NAME_MS at most for its name.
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

	poll, okPoll := consts["POLL_MS"]
	name, okName := consts["NAME_MS"]

	if !okPoll || !okName {
		t.Fatalf("POLL_MS or NAME_MS not found: %v", consts)
	}

	between := time.Duration(poll+name) * time.Millisecond
	if between >= routeserver.G1000Fresh {
		t.Errorf("the G1000 asks every %v at most, but counts as asking for %v only",
			between, routeserver.G1000Fresh)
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

// After SkyDemonConnect was back, the EFB sends no route by itself until
// the route plugin asked again: by its own RETRY_MS and FETCH_MS, which
// are to be at least the plugin's, the plugin's last request failing
// after FETCH_MS at most and the next coming RETRY_MS after it.
func TestEFBSettlesForG1000(t *testing.T) {
	t.Parallel()

	for _, name := range []string{"RETRY_MS", "FETCH_MS"} {
		g1000 := number(t, routeScript, name)
		efb := number(t, efbScript, name)

		if efb < g1000 {
			t.Errorf("%s: the EFB's %d ms, less than the G1000's %d ms", name, efb, g1000)
		}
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

	if want := int(routeserver.OpeningFor.Milliseconds()); efb < want {
		t.Errorf("the EFB waits %d ms for a page to open, not the route server's %d ms",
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
