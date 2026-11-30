package plugin

import (
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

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
// parameters and headers, which they have as text of their own.
func TestScriptsMatchServer(t *testing.T) {
	t.Parallel()

	base := `"http://` + routeserver.Addr
	header := func(name, value string) string {
		return `const ` + name + ` = "` + value + `";`
	}
	both := []string{
		header("PLUGIN_HEADER", routeserver.PluginHeader),
		header("PLUGIN_UPDATING", routeserver.PluginUpdating),
	}

	for path, want := range map[string][]string{
		g1000Script: append([]string{
			base + routeserver.RoutePath + "?" + routeserver.PluginParam + `=" + encodeURIComponent(PLUGIN_ID)`,
		}, both...),
		efbScript: append([]string{
			base + routeserver.RoutePath + "?" + routeserver.ClientParam + "=" +
				routeserver.ClientEFB + "&" + routeserver.PluginParam + `=" +`,
			base + routeserver.VATSIMPath + `"`,
			base + routeserver.SimBriefPath + `"`,
			header("G1000_HEADER", routeserver.G1000Header),
			header("FILE_HEADER", routeserver.FileHeader),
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

// The EFB app learns that the G1000 plugin asks for routes for as long as
// it asked within routeserver.G1000Fresh: longer than the plugin takes
// between two requests, waiting POLL_MS after each and, when it offers a
// route, NAME_MS at most for its name.
func TestG1000AsksWhileFresh(t *testing.T) {
	t.Parallel()

	consts := map[string]int{}

	for _, match := range numberRE.FindAllStringSubmatch(script(t, g1000Script), -1) {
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
