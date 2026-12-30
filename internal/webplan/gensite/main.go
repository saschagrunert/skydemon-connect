// Command gensite makes the folder that is published as the planner's
// page, see make web:
//
//	gensite <out> <version> <web> [<file or folder>=<name>]...
//
// It takes the page's own files of the folder web, but those only the
// checks need, and each file or folder given beside them, e.g.
// build/planner.wasm=planner.wasm, under that name. airports.txt has to be
// among them, and the planner able to read it. It removes nothing of a build
// before from out.
//
// The scripts, the styles and all they load go to a folder named by the
// hash of what is in it, app-<hash>, and index.html, whose links are led
// there, beside it: a browser that still has an earlier version's files
// can't mix the two, and one that has this version's needs none of them
// again. Once published, the folder can stay beside the next version's, for
// a page still open: tools/ci/page.sh gets it by its list, SHA256SUMS. What
// others keep the address of stays outside the folder, under the same
// address in every version: the manifest and the icons, which an installed
// page has, sw.js, which browsers ask for anew there, and social.png, which
// links to the page show. So it needs no
// bundler, and the scripts import each other as they are in web: only
// their comments stay behind, see barejs.
package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/barejs"
)

const (
	// minArgs are the program's name, out, the version and web.
	minArgs   = 4
	exitUsage = 2
	// dirMode and fileMode are those of what is published, which anyone
	// may read.
	dirMode  = 0o755
	fileMode = 0o644
)

const usage = "usage: gensite <out> <version> <web> [<file or folder>=<name>]..."

var (
	errArg  = errors.New("not <file or folder>=<name>")
	errName = errors.New("not a name in the page's folder")
	errTwo  = errors.New("two files of the name")
)

func main() {
	if len(os.Args) < minArgs {
		_, _ = fmt.Fprintln(os.Stderr, usage)

		os.Exit(exitUsage)
	}

	made, err := run(os.Args[1], os.Args[2], os.Args[3], os.Args[minArgs:])
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "gensite:", err)

		os.Exit(1)
	}

	_, _ = fmt.Fprintln(os.Stdout, made)
}

// run writes the page of version into out, of the folder web and of more,
// the arguments after it, and says what it made.
func run(out, version, web string, more []string) (string, error) {
	given, err := gather(web, more)
	if err != nil {
		return "", err
	}

	err = given.readable(version)
	if err != nil {
		return "", err
	}

	for name, data := range icons() {
		err = given.add(name, data)
		if err != nil {
			return "", err
		}
	}

	page, folder, err := site(given, version)
	if err != nil {
		return "", err
	}

	err = page.write(out)
	if err != nil {
		return "", err
	}

	return fmt.Sprintf("gensite: %s, %d files, version %s in %s",
		out, len(page), version, folder), nil
}

// gather reads the page's own files of web, and those more names.
func gather(web string, more []string) (files, error) {
	given := files{}

	err := given.addTree(web, "", shipped)
	if err != nil {
		return nil, err
	}

	err = given.bare()
	if err != nil {
		return nil, err
	}

	for _, arg := range more {
		from, name, ok := strings.Cut(arg, "=")
		if !ok {
			return nil, fmt.Errorf("%w: %q", errArg, arg)
		}

		if !fs.ValidPath(name) || name == "." {
			return nil, fmt.Errorf("%w: %q", errName, name)
		}

		err = given.addTree(from, name, func(string) bool { return true })
		if err != nil {
			return nil, err
		}
	}

	return given, nil
}

// files are a folder's, by their paths in it with a slash.
type files map[string][]byte

// bare takes the comments out of the scripts, the page's own by now: a
// third of them is for who reads web, and a browser would load it with
// every version. Their lines stay, for an error that names one.
func (f files) bare() error {
	for name, data := range f {
		if path.Ext(name) != ".js" {
			continue
		}

		text, err := barejs.WithoutComments(string(data))
		if err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}

		f[name] = []byte(text)
	}

	return nil
}

// add adds one, unless there is one of its name.
func (f files) add(name string, data []byte) error {
	if _, ok := f[name]; ok {
		return fmt.Errorf("%w %s", errTwo, name)
	}

	f[name] = data

	return nil
}

// addTree adds the file at from under name, or those of the folder there
// in name, "" for none, whose paths in it ship takes.
func (f files) addTree(from, name string, ship func(p string) bool) error {
	tree := os.DirFS(filepath.Dir(from))
	base := filepath.Base(from)

	err := fs.WalkDir(tree, base, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}

		rel := strings.TrimPrefix(strings.TrimPrefix(p, base), "/")
		if !ship(rel) {
			return nil
		}

		data, err := fs.ReadFile(tree, p)
		if err != nil {
			return fmt.Errorf("read: %w", err)
		}

		return f.add(path.Join(name, rel), data)
	})
	if err != nil {
		return fmt.Errorf("%s: %w", from, err)
	}

	return nil
}

// write writes them into the folder out, over those of a build before.
func (f files) write(out string) error {
	for name, data := range f {
		p := filepath.Join(out, filepath.FromSlash(name))

		err := os.MkdirAll(filepath.Dir(p), dirMode)
		if err != nil {
			return fmt.Errorf("make: %w", err)
		}

		err = os.WriteFile(p, data, fileMode)
		if err != nil {
			return fmt.Errorf("write: %w", err)
		}
	}

	return nil
}
