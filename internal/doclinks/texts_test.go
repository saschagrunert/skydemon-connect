package doclinks_test

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/balance/balancetest"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// messageList is the page that quotes the texts the app shows.
const messageList = "docs/troubleshooting.md"

const (
	// minSentence is how long a string of the code is at least, in bytes,
	// to count as a sentence for the pilot, minRun how long a run of it
	// without a value is to be looked up, and maxRun how much of that run
	// is: the page may cut a quote with "…" after it.
	minSentence = 40
	minRun      = 25
	maxRun      = 50
)

var (
	// sentenceRE is a sentence: a capital letter, or a value, at its
	// start, and a full stop at its end, or before another one, but not
	// that of e.g.
	sentenceRE = regexp.MustCompile(`^(?:\. )?(?:\p{Lu}|%s)(?s:.*)[^.]{2}\.(?:\s|$)`)
	// valueRE is where a value goes in a text.
	valueRE = regexp.MustCompile(`%[sdqvw]`)
)

// notShown are the starts of the sentences that aren't messages: the
// help of the options.
func notShown() []string {
	return []string{"SkyDemonConnect options.", "The options are explained at"}
}

// Each sentence of the code, which a balloon, a box or the EFB app shows,
// is quoted in the message list, with what to do: a new one, or one worded
// anew, fails until it is. The texts that are no sentences, e.g. the tray
// menu's lines and the MFD's, which the scripts have, aren't looked up.
func TestMessageListHasSentences(t *testing.T) {
	t.Parallel()

	page := strings.Join(strings.Fields(read(t, messageList)), " ")
	found := 0

	for _, file := range goFiles(t) {
		for _, text := range sentences(t, file) {
			found++

			if run := runOf(text); !strings.Contains(page, run) {
				t.Errorf("%s: no quote %q in %s, of %q", file, run, messageList, text)
			}
		}
	}

	if found < 50 {
		t.Errorf("only %d sentences found in the code", found)
	}
}

// So are those of a balance that isn't checked, which are put together: one
// for what the aircraft lacks, and one for loads without a place.
func TestMessageListHasUnchecked(t *testing.T) {
	t.Parallel()

	page := strings.Join(strings.Fields(read(t, messageList)), " ")

	for name, change := range map[string]func(f *balance.Flight){
		"an arm":             func(f *balance.Flight) { f.Plane.ArmsMM[1] = 0 },
		"a place":            func(f *balance.Flight) { f.Homeless, f.Unplaced = []string{"Dog"}, true },
		"SimBrief's payload": func(f *balance.Flight) { f.Placed = false },
	} {
		c := balancetest.Case{Seats: 157, Rear: 20, Fuel: []float64{98.6, 0}, Burned: 15.9}
		f := c.Flight()
		change(f)

		if text := balance.Pictured(f, 41, "L").Missing; text == "" ||
			!strings.Contains(page, "`"+text+"`") {
			t.Errorf("without %s: no quote of %q in %s", name, text, messageList)
		}
	}
}

// sentences are the sentences of the .go file at p, a path in the
// checkout with a slash, but those not shown.
func sentences(t *testing.T, p string) []string {
	t.Helper()

	file, err := parser.ParseFile(token.NewFileSet(), filepath.Join(root, filepath.FromSlash(p)),
		nil, parser.SkipObjectResolution)
	if err != nil {
		t.Fatal(err)
	}

	var out []string

	ast.Inspect(file, func(n ast.Node) bool {
		expr, ok := n.(ast.Expr)
		if !ok {
			return true
		}

		text, ok := textOf(expr)
		if !ok {
			return true
		}

		text = strings.TrimSpace(text)
		if len(text) < minSentence || !sentenceRE.MatchString(text) {
			return false
		}

		for _, start := range notShown() {
			if strings.HasPrefix(text, start) {
				return false
			}
		}

		out = append(out, text)

		return false
	})

	return out
}

// textOf is expr's text, and whether it is a string, or strings and
// values joined with +: each value is %s.
func textOf(expr ast.Expr) (string, bool) {
	switch expr := expr.(type) {
	case *ast.BasicLit:
		text, err := strconv.Unquote(expr.Value)

		return text, expr.Kind == token.STRING && err == nil
	case *ast.BinaryExpr:
		left, leftOK := textOf(expr.X)
		right, rightOK := textOf(expr.Y)

		if expr.Op != token.ADD || !leftOK && !rightOK {
			return "%s", false
		}

		return left + right, true
	}

	return "%s", false
}

// runOf is what to look up of text: the start of its first run of minRun
// or longer without a value, else of its longest.
func runOf(text string) string {
	longest := ""

	for _, run := range valueRE.Split(text, -1) {
		run = strings.Trim(strings.ReplaceAll(run, "%%", "%"), " .")
		if len(run) > len(longest) {
			longest = run
		}

		if len(longest) >= minRun {
			break
		}
	}

	return strings.TrimSpace(prose.CutBytes(longest, maxRun))
}

// So are what the planner's page says where it fails itself, when a pilot
// needs the list most: the first line of each notice of errors.js, and the
// words index.html has for a page that doesn't start. Its other notices say
// themselves what to do.
func TestMessageListHasPageErrors(t *testing.T) {
	t.Parallel()

	page := strings.Join(strings.Fields(read(t, messageList)), " ")

	for file, re := range map[string]*regexp.Regexp{
		"web/page/errors.js": regexp.MustCompile("lines: \\[[\"`]([^\"`$]+)"),
		"web/index.html":     regexp.MustCompile(`(?s)<p role="alert">.*?<span\s*>(.*?)</span\s*>`),
	} {
		found := re.FindAllStringSubmatch(read(t, file), -1)
		if len(found) == 0 {
			t.Errorf("%s: no notice found", file)
		}

		for _, m := range found {
			if text := strings.Join(strings.Fields(m[1]), " "); !strings.Contains(page, "`"+text) {
				t.Errorf("%s: no quote of %q in %s", file, text, messageList)
			}
		}
	}
}

// The issue forms that the docs and the planner's page lead to are there.
func TestIssueForms(t *testing.T) {
	t.Parallel()

	for file, re := range map[string]*regexp.Regexp{
		"docs/web.md":        regexp.MustCompile(`issues/new\?template=([\w-]+\.yml)`),
		messageList:          regexp.MustCompile(`issues/new\?template=([\w-]+\.yml)`),
		"web/page/errors.js": regexp.MustCompile(`template: "([\w-]+\.yml)"`),
	} {
		found := re.FindAllStringSubmatch(read(t, file), -1)
		if len(found) == 0 {
			t.Errorf("%s leads to no form", file)
		}

		for _, m := range found {
			if form := ".github/ISSUE_TEMPLATE/" + m[1]; !slices.Contains(githubFiles(t), form) {
				t.Errorf("%s: no form %s", file, form)
			}
		}
	}
}
