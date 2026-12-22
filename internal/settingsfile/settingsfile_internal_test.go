package settingsfile

import (
	"maps"
	"slices"
	"strings"
	"testing"
)

// The file takes the options named, as the command line does but without
// the dash, also with one, in quotes or on or off alone; comments and
// blank lines are left out, and lines that are wrong are noted, without
// the text of one that is no setting, which may be a key pasted into the
// wrong file.
func TestParse(t *testing.T) {
	t.Parallel()

	text := "# comment\r\n\r\n udp = 127.0.0.1,192.168.1.23 \r\n-no-traffic\r\n" +
		"routes=\"D:\\My Routes\"\r\nname\r\nupdates=on\r\nupdates=off\r\nsecret\r\n"

	values, notes := Parse(text, map[string]bool{
		"udp": false, "no-traffic": true, "routes": false, "name": false, "updates": false,
	})

	want := map[string]string{
		"udp":        "127.0.0.1,192.168.1.23",
		"no-traffic": "true",
		"routes":     `D:\My Routes`,
		"updates":    "off",
	}
	if !maps.Equal(values, want) {
		t.Errorf("values %v, want %v", values, want)
	}

	wantNotes := []string{
		"line 6: name without a value, left out",
		"line 9: not one of the settings, left out: delete it, or correct it",
	}
	if !slices.Equal(notes, wantNotes) || strings.Contains(strings.Join(notes, " "), "secret") {
		t.Errorf("notes %q, want %q", notes, wantNotes)
	}
}

// A byte order mark around a line, e.g. of a file pasted in from
// another, is taken as a space.
func TestParseByteOrderMark(t *testing.T) {
	t.Parallel()

	values, notes := Parse("udp=auto\r\n\uFEFFname=Sim\uFEFF\r\n\uFEFF\r\n"+
		"routes=\uFEFF\"D:\\R\"\r\n", map[string]bool{"udp": false, "name": false, "routes": false})
	if want := map[string]string{
		"udp":    "auto",
		"name":   "Sim",
		"routes": `D:\R`,
	}; !maps.Equal(
		values,
		want,
	) ||
		len(notes) != 0 {
		t.Errorf("values %v, notes %q", values, notes)
	}
}

// A setting replaces its line, or is added, and is removed with all its
// lines; other lines stay, and a new file gets the header.
func TestSet(t *testing.T) {
	t.Parallel()

	const old = "# mine\r\nudp=auto\r\nfoo=bar\r\nudp=1.2.3.4\r\n\r\n"

	for _, tc := range []struct {
		name, text, set, value string
		remove                 bool
		want                   string
	}{
		{"new file", "", "udp", "1.2.3.4", false, Header + "udp=1.2.3.4\r\n"},
		{"replaced", old, "udp", "5.6.7.8", false, "# mine\r\nudp=5.6.7.8\r\nfoo=bar\r\n"},
		{"added", old, "no-route", "true", false, strings.TrimSuffix(old, "\r\n") +
			"no-route=true\r\n"},
		{"removed", old, "udp", "", true, "# mine\r\nfoo=bar\r\n"},
		{"removed, not there", "udp=1\n", "name", "", true, "udp=1\r\n"},
		{"last removed", "udp=1\n", "udp", "", true, Header},
	} {
		got := Set(tc.text, Setting{Name: tc.set, Value: tc.value, Remove: tc.remove})
		if got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// A passed-on option is its setting, with its value or without.
func TestOfOption(t *testing.T) {
	t.Parallel()

	for option, want := range map[string]Setting{
		"-udp=auto":    {Name: "udp", Value: "auto"},
		"--udp=auto":   {Name: "udp", Value: "auto"},
		"-no-traffic":  {Name: "no-traffic"},
		"--no-traffic": {Name: "no-traffic"},
	} {
		if got := OfOption(option); got != want {
			t.Errorf("%q: %+v, want %+v", option, got, want)
		}
	}
}

// A name is read in any case, and set over in its place; a # in a value
// is a part of it, as only a line that starts with one is a comment.
func TestCase(t *testing.T) {
	t.Parallel()

	text := "UDP=auto\r\nNo-Traffic\r\nroutes=D:\\Flying #1\\Routes\r\n"

	values, notes := Parse(text, map[string]bool{"udp": false, "no-traffic": true, "routes": false})

	want := map[string]string{"udp": "auto", "no-traffic": "true", "routes": `D:\Flying #1\Routes`}
	if !maps.Equal(values, want) || len(notes) > 0 {
		t.Errorf("values %v, notes %q, want %v", values, notes, want)
	}

	got := Set(text, Setting{Name: "udp", Value: "1.2.3.4"})
	if !strings.HasPrefix(got, "udp=1.2.3.4\r\n") ||
		strings.Count(strings.ToLower(got), "udp") != 1 {
		t.Errorf("set: %q", got)
	}
}

// What Set writes, Parse reads back: a value without a line break, or a
// pair of quotes around it, which Unquote takes off, as it was.
func FuzzSetParse(f *testing.F) {
	f.Add("udp", "127.0.0.1,192.168.1.23")
	f.Add("routes", `D:\Flying #1\Routes`)
	f.Add("name", " My Sim ")
	f.Add("name", "a=b")

	f.Fuzz(func(t *testing.T, name, value string) {
		name = strings.ToLower(name)
		if !validName(name) || strings.ContainsAny(value, "\r\n\"") {
			t.Skip()
		}

		values, _ := Parse(
			Set("# mine\r\n", Setting{Name: name, Value: value}),
			map[string]bool{name: false},
		)
		if got, want := values[name], strings.TrimSpace(value); got != want {
			t.Errorf("%q=%q read back as %q", name, value, got)
		}
	})
}

// validName reports whether name is an option's name, as the flags are.
func validName(name string) bool {
	if name == "" || strings.HasPrefix(name, "-") {
		return false
	}

	for _, c := range name {
		if (c < 'a' || c > 'z') && c != '-' && (c < '0' || c > '9') {
			return false
		}
	}

	return true
}
