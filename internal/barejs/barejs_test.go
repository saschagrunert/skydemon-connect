package barejs_test

import (
	"errors"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/barejs"
)

// Only the comments go, on as many lines: not what looks like one in a
// text, a template or a regular expression.
func TestWithoutComments(t *testing.T) {
	t.Parallel()

	for text, want := range map[string]string{
		"a(); // b\nc();\n":            "a();\nc();\n",
		"// all\n":                     "\n",
		"// no line break":             "",
		"/** one\n * two\n */\na;\n":   "\n\n\na;\n",
		"a /* b */ c;\n":               "a   c;\n",
		"a = \"// b\"; // c\n":         "a = \"// b\";\n",
		`a = '\'// b';` + "\n":         `a = '\'// b';` + "\n",
		"a = `// ${b(/* c */)} /*`;\n": "a = `// ${b( )} /*`;\n",
		"a = `${{ b: `//${c}` }}//`;":  "a = `${{ b: `//${c}` }}//`;",
		"a = `\\`//`; // b\n":          "a = `\\`//`;\n",
		"a = b / c; // d / e\n":        "a = b / c;\n",
		"a = (b) / c / d; // e\n":      "a = (b) / c / d;\n",
		"a.replace(/[/*\"]/g); // b\n": "a.replace(/[/*\"]/g);\n",
		"a = /\\/\\//; // b\n":         "a = /\\/\\//;\n",
		"return /'/.test(a); // b\n":   "return /'/.test(a);\n",
		"areturn /1; // b\n":           "areturn /1;\n",
	} {
		got, err := barejs.WithoutComments(text)
		if err != nil || got != want {
			t.Errorf("%q: %q, %v, want %q", text, got, err, want)
		}
	}

	for _, in := range []string{
		"/* a", "a = \"b\n\";", "a = 'b", "a = `b", "a = `${b", "a = /b\n/;", "a = `${/* b}`",
	} {
		_, err := barejs.WithoutComments(in)
		if !errors.Is(err, barejs.ErrOpen) {
			t.Errorf("%q: %v", in, err)
		}
	}
}
