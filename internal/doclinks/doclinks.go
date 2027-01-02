// Package doclinks reads the links and the heading anchors of the
// project's Markdown pages as GitHub renders them, for the tests that
// check that each relative link of the pages, each to main's files on
// GitHub, and each anchor the workflows and the code point at, leads
// somewhere. It reads them as the project writes them: headings on one
// line, emphasis with * or _, fences of ``` or ~~~; not setext headings,
// nor HTML blocks.
package doclinks

import (
	"html"
	"regexp"
	"strconv"
	"strings"
)

var (
	headingRE = regexp.MustCompile(`^(#{1,6})\s+(.*?)\s*#*\s*$`)
	namedRE   = regexp.MustCompile(`<a\s+(?:name|id)="([^"]+)"`)
	tagRE     = regexp.MustCompile(`<[^>]+>`)
	inlineRE  = regexp.MustCompile(`\[([^\]]*)\]\([^)]*\)`)
	punctRE   = regexp.MustCompile(`[^\p{L}\p{M}\p{N}_\- ]`)
	// An underscore of emphasis: at a word's start or end, not within it.
	emStartRE = regexp.MustCompile(`(^|[^\p{L}\p{M}\p{N}_])_+`)
	emEndRE   = regexp.MustCompile(`_+([^\p{L}\p{M}\p{N}_]|$)`)
	linkRE    = regexp.MustCompile(`\]\(([^)\s]+)(?:\s+"[^"]*")?\)`)
	refRE     = regexp.MustCompile(`^\[[^\]]+\]:\s*(\S+)`)
	schemeRE  = regexp.MustCompile(`^[a-z][a-z0-9+.-]*:`)
)

// Link is a link of a page: Line, its line, from 1, and Target, as
// written, e.g. docs/cockpit-setup.md#the-switch.
type Link struct {
	Line   int
	Target string
}

// Relative is whether the link is to a file of the checkout, or an anchor
// of its own page, rather than to an address, e.g. https: or mailto:.
func (l Link) Relative() bool { return !schemeRE.MatchString(l.Target) }

// Slug is the anchor GitHub gives a heading of text: of the text it
// renders, without tags, emphasis and code marks, the text of its links,
// its entities as the characters, then without punctuation, lower case,
// its spaces hyphens. An underscore within a word, or in a code span,
// stays.
func Slug(text string) string {
	// Emphasis outside code spans, which keep their underscores.
	parts := strings.Split(text, "`")
	for i := 0; i < len(parts); i += 2 {
		parts[i] = emStartRE.ReplaceAllString(parts[i], "$1")
		parts[i] = emEndRE.ReplaceAllString(parts[i], "$1")
	}

	text = strings.Join(parts, "")
	text = tagRE.ReplaceAllString(text, "")
	text = inlineRE.ReplaceAllString(text, "$1")
	text = html.UnescapeString(text)
	text = strings.ToLower(strings.TrimSpace(text))
	text = punctRE.ReplaceAllString(text, "")

	return strings.ReplaceAll(text, " ", "-")
}

// Heading is a heading of a page: Line, its line, from 1, Level, from 1, and
// Anchor, the one GitHub gives it.
type Heading struct {
	Line, Level int
	Anchor      string
}

// Headings are md's headings outside code fences, in order, the anchors of
// those of the same name after the first numbered as GitHub numbers them.
func Headings(md string) []Heading {
	var headings []Heading

	seen := map[string]int{}

	lines(md, func(i int, line string) {
		match := headingRE.FindStringSubmatch(line)
		if match == nil {
			return
		}

		slug := Slug(match[2])
		n := seen[slug]
		seen[slug]++

		if n > 0 {
			slug += "-" + strconv.Itoa(n)
		}

		headings = append(headings, Heading{Line: i, Level: len(match[1]), Anchor: slug})
	})

	return headings
}

// Anchors are page's anchors: its headings', and those of <a name> or <a id>,
// outside code fences.
func Anchors(page string) map[string]bool {
	anchors := map[string]bool{}
	for _, h := range Headings(page) {
		anchors[h.Anchor] = true
	}

	lines(page, func(_ int, line string) {
		for _, m := range namedRE.FindAllStringSubmatch(line, -1) {
			anchors[m[1]] = true
		}
	})

	return anchors
}

// Links are md's links, inline and reference definitions, outside code
// fences, in order.
func Links(md string) []Link {
	var links []Link

	lines(md, func(i int, line string) {
		for _, m := range linkRE.FindAllStringSubmatch(line, -1) {
			links = append(links, Link{Line: i, Target: m[1]})
		}

		if m := refRE.FindStringSubmatch(line); m != nil {
			links = append(links, Link{Line: i, Target: m[1]})
		}
	})

	return links
}

// lines calls fn with each line of md outside code fences, and its
// number, from 1. A fence of ``` or ~~~ ends only with one of its own.
func lines(md string, fn func(i int, line string)) {
	fence := ""

	for i, line := range strings.Split(md, "\n") {
		trimmed := strings.TrimSpace(line)

		switch {
		case fence != "" && strings.HasPrefix(trimmed, fence):
			fence = ""
		case fence != "":
		case strings.HasPrefix(trimmed, "```"), strings.HasPrefix(trimmed, "~~~"):
			fence = trimmed[:3]
		default:
			fn(i+1, strings.TrimSuffix(line, "\r"))
		}
	}
}
