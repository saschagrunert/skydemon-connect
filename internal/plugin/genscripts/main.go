// Command genscripts makes the package's two scripts, the route plugin and
// the EFB app, of the fragments in internal/plugin/src: each script is its
// fragments, in order, a blank line apart. MSFS loads each as one plain
// script, in an engine without modules, and the two run in instruments
// that share no code: the fragments of src/shared, e.g. the requests and
// the facilities, are in both. go generate runs it in internal/plugin,
// which it writes the scripts to, below package:
//
//	go generate ./internal/plugin
//
// A test of it fails while a script differs from what it would make.
//
// With -lcov, it maps the scripts' coverage in an LCOV report, as node's
// tests write it, onto their fragments, in place, for Codecov, run in the
// checkout, see mapLCOV:
//
//	go run ./internal/plugin/genscripts -lcov build/js-lcov.info
package main

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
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
		"shared/names.js",
		"shared/loads.js",
		"shared/power.js",
		"shared/courses.js",
		"shared/frequencies.js",
		"shared/setup-vars.js",
		"shared/setup-routes.js",
		"shared/cockpit.js",
		"shared/set-again.js",
		"shared/recheck.js",
		"shared/setup-steps.js",
		"shared/arrival.js",
		"shared/blocks.js",
		"route-plugin/fuel-watch.js",
		"route-plugin/plugin.js",
		"shared/poll.js",
		"route-plugin/plugin-offers.js",
		"route-plugin/plugin-loads.js",
		"route-plugin/plans.js",
	}
}

// efbParts are the fragments of the EFB app's script.
func efbParts() []string {
	return []string{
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
		"shared/frequencies.js",
		"shared/setup-vars.js",
		"shared/setup-routes.js",
		"shared/cockpit.js",
		"shared/set-again.js",
		"shared/recheck.js",
		"shared/setup-steps.js",
		"shared/arrival.js",
		"efb/legs.js",
		"shared/loads.js",
		"efb/loads.js",
		"shared/blocks.js",
		"efb/tracker.js",
		"efb/errors.js",
		"efb/opener.js",
		"efb/creator.js",
		"efb/importer.js",
		"efb/notices.js",
		"efb/switch.js",
		"efb/weather.js",
		"efb/loader.js",
		"efb/sender.js",
		"shared/poll.js",
		"efb/sender-routes.js",
		"efb/sender-sends.js",
		"efb/html.js",
		"efb/view.js",
	}
}

var errFragment = errors.New("must end in one line break, without a blank line at its start or end")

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

			if i > 0 {
				b.WriteByte('\n')
			}

			b.Write(text)
		}

		out[s.path] = b.Bytes()
	}

	return out, nil
}

// exitUsage is the exit code of a wrong use; lcovArgs is how many
// arguments -lcov takes, with the command's name.
const (
	exitUsage = 2
	lcovArgs  = 3
)

func main() {
	var err error

	switch {
	case len(os.Args) == 1:
		err = write(".")
	case len(os.Args) == lcovArgs && os.Args[1] == "-lcov":
		err = mapFile(os.Args[2], ".")
	default:
		_, _ = fmt.Fprintln(os.Stderr, "usage: genscripts, in internal/plugin, or "+
			"genscripts -lcov <file>, in the checkout")

		os.Exit(exitUsage)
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
