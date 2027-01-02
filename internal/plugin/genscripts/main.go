// Command genscripts makes the package's two scripts, the route plugin and
// the EFB app, of the fragments in internal/plugin/src: each script is its
// fragments, in order, a blank line apart. MSFS loads each as one plain
// script, in an engine without modules, and the two run in instruments
// that share no code: the fragments of src/shared, e.g. the requests and
// the facilities, are in both. The style of the EFB app's page is a style
// sheet of its own, see styleScript. go generate runs it in internal/plugin,
// which it writes the scripts to, below package:
//
//	go generate ./internal/plugin
//
// A test of it fails while a script differs from what it would make.
//
// With -split, it writes what changed in the scripts back into their
// fragments, for make format, and with -strip and a folder, the scripts
// without their comments there, for the exe, see make build.
package main

import (
	"bytes"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// script is a script of the package, by its path in internal/plugin, and
// the fragments it is made of, by their path in src.
type script struct {
	path  string
	parts []string
}

// scripts are the package's scripts.
func scripts() []script {
	return []script{
		{path: "package/html_ui/SkyDemonConnect/route-plugin.js", parts: routePluginParts()},
		{
			path:  "package/html_ui/efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
			parts: efbParts(),
		},
	}
}

// routePluginParts are the fragments of the route plugin's script.
func routePluginParts() []string {
	return []string{
		"route-plugin/head.js",
		"shared/constants.js",
		"route-plugin/constants.js",
		"route-plugin/avionics.js",
		"route-plugin/message.js",
		"shared/requests.js",
		"shared/helpers.js",
		"shared/facilities.js",
		"route-plugin/users.js",
		"route-plugin/loaders.js",
		"route-plugin/levels.js",
		"route-plugin/direct-to.js",
		"route-plugin/avionics-plan.js",
		"route-plugin/approach.js",
		"shared/names.js",
		"shared/loads.js",
		"shared/power.js",
		"shared/courses.js",
		"shared/runways.js",
		"shared/frequencies.js",
		"shared/setup-vars.js",
		"shared/setup-routes.js",
		"shared/cockpit.js",
		"shared/set-again.js",
		"shared/recheck.js",
		"shared/setup-steps.js",
		"shared/arrival.js",
		"shared/standby.js",
		"shared/next-call.js",
		"shared/next-vor.js",
		"shared/heading-bug.js",
		"shared/blocks.js",
		"route-plugin/fuel-watch.js",
		"route-plugin/plugin.js",
		"shared/poll.js",
		"route-plugin/plugin-offers.js",
		"route-plugin/plugin-power.js",
		"route-plugin/plugin-wanted.js",
		"route-plugin/plugin-loads.js",
		"route-plugin/plans.js",
	}
}

// efbParts are the fragments of the EFB app's script.
func efbParts() []string {
	return append([]string{
		"efb/head.js",
		"shared/constants.js",
		"efb/constants.js",
		"efb/geo.js",
		"shared/requests.js",
		"efb/avionics.js",
		"shared/helpers.js",
		"shared/facilities.js",
		"efb/route.js",
		"shared/names.js",
		"shared/power.js",
		"shared/courses.js",
		"shared/runways.js",
		"shared/frequencies.js",
		"shared/setup-vars.js",
		"shared/setup-routes.js",
		"shared/cockpit.js",
		"shared/set-again.js",
		"shared/recheck.js",
		"shared/setup-steps.js",
		"shared/arrival.js",
		"shared/standby.js",
		"shared/next-call.js",
		"shared/next-vor.js",
		"shared/heading-bug.js",
		"efb/climb.js",
		"efb/legs.js",
		"shared/loads.js",
		"efb/loads.js",
		"shared/blocks.js",
		"efb/plan-log.js",
		"efb/planned-way.js",
		"efb/approach.js",
		"efb/tracker.js",
		"efb/course.js",
		"efb/errors.js",
		"efb/opener.js",
		"efb/asker.js",
		"efb/creator.js",
		"efb/touchdown.js",
		"efb/final.js",
		"efb/takeoff.js",
		"efb/measured.js",
		"efb/importer.js",
		"efb/notices.js",
		"efb/switch.js",
		"efb/tuning.js",
		"efb/fis.js",
		"efb/taxi-in.js",
		"efb/tanks.js",
		"efb/alert.js",
		"efb/descent.js",
		"efb/sun.js",
		"efb/weather.js",
		"efb/runway.js",
		"efb/fields.js",
		"efb/minima.js",
	}, efbPageParts()...)
}

// efbPageParts are the last, mostly those of its page.
func efbPageParts() []string {
	return []string{
		"efb/loader.js",
		"efb/steps.js",
		"efb/flight-airports.js",
		"efb/flights.js",
		"efb/sender.js",
		"shared/poll.js",
		"efb/sender-routes.js",
		"efb/sender-sends.js",
		"efb/window.js",
		"efb/html.js",
		"efb/draw.js",
		"efb/trip.js",
		"efb/runway-drawing.js",
		"efb/final-drawing.js",
		"efb/balance.js",
		"efb/cruise-before.js",
		styleFragment,
		"efb/pages.js",
		"efb/view.js",
	}
}

// styleFragment is the style of the EFB app's page.
const styleFragment = "efb/style.css"

var (
	errFragment = errors.New("must end in one line break, without a blank line at its start or end")
	errColours  = errors.New("must start with its colours, in a :root")
	errNoColour = errors.New("is no colour of its :root")
	errText     = errors.New("holds a character that a text of the script can't")
)

var (
	cssComment = regexp.MustCompile(`(?s)/\*.*?\*/`)
	cssRoot    = regexp.MustCompile(`^\s*:root \{([^}]*)\}\s*`)
	cssColour  = regexp.MustCompile(`(--[\w-]+):\s*([^;]+);`)
	cssVar     = regexp.MustCompile(`var\((--[\w-]+)\)`)
	cssSpace   = regexp.MustCompile(`\s+`)
)

// styleScript is css, the style of the EFB app's page, as the fragment that
// has it as the constant STYLE: a rule a line, without the comments, and
// with the colours its :root names in the place of their names, as
// nobody has tried CSS's variables in the EFB's engine, Coherent GT.
func styleScript(css []byte) ([]byte, error) {
	text := cssComment.ReplaceAllString(string(css), "")

	root := cssRoot.FindStringSubmatch(text)
	if root == nil {
		return nil, errColours
	}

	colours := map[string]string{}
	for _, m := range cssColour.FindAllStringSubmatch(root[1], -1) {
		colours[m[1]] = m[2]
	}

	var missing error

	text = cssVar.ReplaceAllStringFunc(text[len(root[0]):], func(name string) string {
		name = cssVar.FindStringSubmatch(name)[1]

		colour, ok := colours[name]
		if !ok {
			missing = fmt.Errorf("%s %w", name, errNoColour)
		}

		return colour
	})

	if missing != nil {
		return nil, missing
	}

	if strings.ContainsAny(text, "`\\$") {
		return nil, errText
	}

	text = strings.TrimSpace(cssSpace.ReplaceAllString(text, " "))

	return []byte("  // The page's style, made of src/" + styleFragment + ".\n" +
		"  const STYLE = `" + strings.ReplaceAll(text, "} ", "}\n") + "`;\n"), nil
}

// generate makes the scripts of the fragments in src, by their path in
// internal/plugin.
func generate(src fs.FS) (map[string][]byte, error) {
	out := map[string][]byte{}

	for _, s := range scripts() {
		var b bytes.Buffer

		for i, part := range s.parts {
			text, err := fs.ReadFile(src, part)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", s.path, err)
			}

			// The blank line between two is the generator's: one of their
			// own would make two, and be lost to an editor that trims it.
			if !bytes.HasSuffix(text, []byte("\n")) || bytes.HasSuffix(text, []byte("\n\n")) ||
				bytes.HasPrefix(text, []byte("\n")) {
				return nil, fmt.Errorf("%s: %s %w", s.path, part, errFragment)
			}

			if part == styleFragment {
				text, err = styleScript(text)
				if err != nil {
					return nil, fmt.Errorf("%s: %s: %w", s.path, part, err)
				}
			}

			if i > 0 {
				b.WriteByte('\n')
			}

			b.Write(text)
		}

		out[s.path] = b.Bytes()
	}

	return out, nil
}

func main() {
	dir := flag.String("dir", ".", "internal/plugin's `folder`")
	back := flag.Bool("split", false, "write the scripts' changes back into their fragments")
	bare := flag.String("strip", "", "write the scripts without comments into this `folder`")

	flag.Parse()

	var err error

	switch {
	case *back:
		err = split(*dir)
	case *bare != "":
		err = strip(*dir, *bare)
	default:
		err = write(*dir)
	}

	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "genscripts:", err)

		os.Exit(1)
	}
}

// write writes the scripts made of dir's src into dir, internal/plugin.
func write(dir string) error {
	made, err := generate(os.DirFS(filepath.Join(dir, "src")))
	if err != nil {
		return err
	}

	for path, b := range made {
		err = os.WriteFile(filepath.Join(dir, filepath.FromSlash(path)), b, fileMode)
		if err != nil {
			return fmt.Errorf("write: %w", err)
		}
	}

	return nil
}

const fileMode = 0o644
