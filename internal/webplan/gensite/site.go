package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"html"
	"maps"
	"path"
	"regexp"
	"slices"
	"strings"
)

const (
	index = "index.html"
	// sums lists the files of the folder with their SHA-256, as sha256sum
	// does.
	sums = "SHA256SUMS"
	// entry is the page's first script, which index.html starts.
	entry = "app.js"
	// planner is the page's Go part.
	planner = "planner.wasm"
	// headEnd is where index.html's head ends.
	headEnd = "  </head>\n"
	// hashLen is how many characters of the hash name the folder: enough
	// that no two versions share them.
	hashLen = 12
)

var (
	// linkRE is a link of index.html to a file, with its name: an empty
	// one leads to the page itself.
	linkRE = regexp.MustCompile(`\b(href|src)="([^"]+)"`)
	// importRE is a script's import of another, by its path from there.
	importRE = regexp.MustCompile(`(?m)^(?:import|export)\b(?:[^;"]*\bfrom)? "(\.[^"]+)"`)
	// versionRE is where index.html has the version.
	versionRE = regexp.MustCompile(`(<meta name="version" content=")[^"]*(" />)`)
	// sizeRE is where it has how many bytes planner.wasm is, for the page to
	// say how much of it came: the server only says it of what it packed.
	sizeRE = regexp.MustCompile(`(<meta name="planner-size" content=")[^"]*(" />)`)

	errNoIndex   = errors.New("no " + index)
	errNoVersion = errors.New(index + ` needs one <meta name="version" content="" />`)
	errNoHead    = errors.New(index + " needs one line " + strings.TrimSpace(headEnd))
	errNoFile    = errors.New("no such file of the page")
)

// shipped is whether the page needs the file of web at p, or only its
// checks do. The ground is given beside them, with the obstacles in it, see
// genobstacles.
func shipped(p string) bool {
	return !strings.HasPrefix(p, "test/") && !strings.HasPrefix(p, "terrain/") &&
		!strings.HasSuffix(p, ".d.ts") && p != "tsconfig.json"
}

// steady is whether the file name keeps its address in every version, see
// the command's comment.
func steady(name string) bool {
	return name == "manifest.webmanifest" || name == "social.png" || name == "sw.js" ||
		strings.HasPrefix(name, "icons/")
}

// site is the published folder of version, made of given, the page's files
// and those beside them, and the name of the folder in it with what is
// this version's own.
func site(given files, version string) (files, string, error) {
	page, ok := given[index]
	if !ok {
		return nil, "", errNoIndex
	}

	out, app := files{}, files{}

	for name, data := range given {
		switch {
		case name == index:
		case steady(name):
			out[name] = data
		default:
			app[name] = data
		}
	}

	list := app.list()
	folder := folderOf(list)

	made, err := pageOf(string(page), version, folder, out, app)
	if err != nil {
		return nil, "", err
	}

	out[index] = []byte(made)

	for name, data := range app {
		out[path.Join(folder, name)] = data
	}

	out[path.Join(folder, sums)] = list

	return out, folder, nil
}

// folderOf is the name of the folder of the files in list.
func folderOf(list []byte) string {
	sum := sha256.Sum256(list)

	return "app-" + hex.EncodeToString(sum[:])[:hashLen]
}

// list is SHA256SUMS of the files, whose own hash names the folder: so
// tools/ci/page.sh can get the folder from the published page, and check
// that each file is as it was made here.
func (f files) list() []byte {
	var list bytes.Buffer

	for _, name := range slices.Sorted(maps.Keys(f)) {
		_, _ = fmt.Fprintf(&list, "%x  %s\n", sha256.Sum256(f[name]), name)
	}

	return list.Bytes()
}

// imported are the scripts of f that the one named name imports, and those
// they import, each once.
func (f files) imported(name string) ([]string, error) {
	seen := map[string]bool{name: true}

	for next := []string{name}; len(next) > 0; next = next[1:] {
		for _, m := range importRE.FindAllSubmatch(f[next[0]], -1) {
			p := path.Join(path.Dir(next[0]), string(m[1]))
			if _, ok := f[p]; !ok {
				return nil, fmt.Errorf("%w: %s, which %s imports", errNoFile, p, next[0])
			}

			if !seen[p] {
				seen[p] = true
				next = append(next, p)
			}
		}
	}

	delete(seen, name)

	return slices.Sorted(maps.Keys(seen)), nil
}

// pageOf is index.html of version: its links to files of app lead to
// folder, those to files of out stay, and the scripts app.js imports are
// named too, so that the browser asks for all at once rather than for
// each once it read the one before.
func pageOf(page, version, folder string, out, app files) (string, error) {
	if len(versionRE.FindAllString(page, -1)) != 1 {
		return "", errNoVersion
	}

	if strings.Count(page, headEnd) != 1 {
		return "", errNoHead
	}

	page = versionRE.ReplaceAllStringFunc(page, func(tag string) string {
		around := versionRE.FindStringSubmatch(tag)

		return around[1] + html.EscapeString(version) + around[2]
	})

	page = sizeRE.ReplaceAllString(page, fmt.Sprintf("${1}%d${2}", len(app[planner])))

	var err error

	page = linkRE.ReplaceAllStringFunc(page, func(link string) string {
		parts := linkRE.FindStringSubmatch(link)
		attribute, name := parts[1], parts[2]

		// A place in the page itself, e.g. #plan, is no file.
		if _, ok := out[name]; ok || strings.HasPrefix(name, "https://") ||
			strings.HasPrefix(name, "#") {
			return link
		}

		if _, ok := app[name]; !ok {
			err = fmt.Errorf("%w: %q, which %s links", errNoFile, name, index)
		}

		return fmt.Sprintf(`%s="%s/%s"`, attribute, folder, name)
	})

	if err != nil {
		return "", err
	}

	scripts, err := app.imported(entry)
	if err != nil {
		return "", err
	}

	var preloads strings.Builder

	for _, name := range scripts {
		fmt.Fprintf(&preloads, "    <link rel=\"modulepreload\" href=\"%s/%s\" />\n", folder, name)
	}

	return strings.Replace(page, headEnd, preloads.String()+headEnd, 1), nil
}
