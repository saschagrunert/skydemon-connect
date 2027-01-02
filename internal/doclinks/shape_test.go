package doclinks_test

import (
	"bytes"
	"image/png"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/doclinks"
)

// noLimit is for a page where one looks a thing up, e.g. by its message or its
// rule.
const noLimit = 0

// mostWords is how long each page may get, in words, as strings.Fields counts
// them: some 200 more than it has.
func mostWords() map[string]int {
	return map[string]int{
		"CONTRIBUTING.md":         noLimit,
		"NOTICE.md":               noLimit,
		"README.md":               2550,
		"SECURITY.md":             noLimit,
		"docs/avionics.md":        1800,
		"docs/cockpit-setup.md":   4200,
		"docs/development.md":     noLimit,
		"docs/distances.md":       1550,
		"docs/efb.md":             7350,
		"docs/flight-plans.md":    1000,
		"docs/install.md":         1150,
		"docs/names.md":           1250,
		"docs/reference.md":       3300,
		"docs/routes.md":          1350,
		"docs/rules.md":           noLimit,
		"docs/simbrief.md":        1900,
		"docs/troubleshooting.md": noLimit,
		"docs/web.md":             7800,
	}
}

// A guide page doesn't grow with each change until nobody reads it.
func TestPagesLength(t *testing.T) {
	t.Parallel()

	limits := mostWords()

	for _, p := range pages(t) {
		most, ok := limits[p]
		if !ok {
			t.Errorf("%s: say in mostWords how long it may get", p)
		}

		words := len(strings.Fields(read(t, p)))
		if most != noLimit && words > most {
			t.Errorf("%s has %d words, over its %d: shorten it, and put exact rules "+
				"into docs/rules.md, before you raise the limit", p, words, most)
		}
	}
}

// unlisted are the headings that the page's list of contents leaves out on
// purpose: README.md's questions, which stand together under one it has.
func unlisted(page string) map[string]bool {
	if page != "README.md" {
		return nil
	}

	return map[string]bool{
		"why-does-skydemon-say-connect-to-x-plane": true,
		"does-it-work-with-msfs-2020":              true,
		"microsoft-store-or-steam":                 true,
		"which-skydemon-devices-work":              true,
		"which-aircraft-get-the-route":             true,
		"can-the-routes-points-have-names":         true,
	}
}

// contents are the anchors that page, a Markdown text, links before its first
// heading below its title, and those of its headings of the second and the
// third level.
func contents(page string) (map[string]bool, []string) {
	listed := map[string]bool{}
	first := 0

	var anchors []string

	for _, h := range doclinks.Headings(page) {
		if h.Level == 1 {
			continue
		}

		if first == 0 {
			first = h.Line
		}

		if h.Level <= 3 {
			anchors = append(anchors, h.Anchor)
		}
	}

	for _, l := range doclinks.Links(page) {
		if l.Line < first && strings.HasPrefix(l.Target, "#") {
			listed[l.Target[1:]] = true
		}
	}

	return listed, anchors
}

// A page that begins with a list of its contents lists all of them.
func TestPagesContents(t *testing.T) {
	t.Parallel()

	lists := 0

	for _, p := range pages(t) {
		listed, anchors := contents(read(t, p))
		if len(listed) == 0 {
			continue
		}

		lists++

		out := unlisted(p)

		for _, a := range anchors {
			if !listed[a] && !out[a] {
				t.Errorf("%s: its list of contents lacks #%s", p, a)
			}
		}
	}

	if lists < 10 {
		t.Errorf("only %d pages begin with a list of their contents", lists)
	}
}

// mostAlt is how many words a picture's alt text may have: the release zip
// shows it in the picture's place.
const mostAlt = 40

var (
	imageRE = regexp.MustCompile(`<img\s[^>]*>`)
	attrRE  = regexp.MustCompile(`(src|width|alt)="([^"]*)"`)
)

// Each picture of the pages is there, is sharp on a screen of two pixels for
// each of the page's, and has a short alt text.
func TestPagesPictures(t *testing.T) {
	t.Parallel()

	pictures := 0

	for _, p := range pages(t) {
		for _, tag := range imageRE.FindAllString(read(t, p), -1) {
			attrs := map[string]string{}
			for _, m := range attrRE.FindAllStringSubmatch(tag, -1) {
				attrs[m[1]] = m[2]
			}

			src := attrs["src"]
			if strings.Contains(src, "://") {
				continue
			}

			pictures++

			if words := len(strings.Fields(attrs["alt"])); words == 0 || words > mostAlt {
				t.Errorf("%s: %s has an alt text of %d words, not 1 to %d",
					p, src, words, mostAlt)
			}

			width, err := strconv.Atoi(attrs["width"])
			if err != nil {
				t.Errorf("%s: %s has no width: %v", p, src, err)
			}

			if px := pixels(t, path.Join(path.Dir(p), src)); 2*width > px {
				t.Errorf("%s: %s is %d px wide, too few for a width of %d",
					p, src, px, width)
			}
		}
	}

	if pictures < 20 {
		t.Errorf("only %d pictures found", pictures)
	}
}

// pixels is how wide the picture at p is, a path in the checkout with a slash.
func pixels(t *testing.T, p string) int {
	t.Helper()

	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(p)))
	if err != nil {
		t.Fatal(err)
	}

	config, err := png.DecodeConfig(bytes.NewReader(b))
	if err != nil {
		t.Fatalf("%s: %v", p, err)
	}

	return config.Width
}
