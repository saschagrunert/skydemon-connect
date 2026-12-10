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
		"routes=\"D:\\My Routes\"\r\ncom\r\nbaud=9600\r\nbaud=19200\r\nsecret\r\n"

	values, notes := Parse(text, map[string]bool{
		"udp": false, "no-traffic": true, "routes": false, "com": false, "baud": false,
	})

	want := map[string]string{
		"udp":        "127.0.0.1,192.168.1.23",
		"no-traffic": "true",
		"routes":     `D:\My Routes`,
		"baud":       "19200",
	}
	if !maps.Equal(values, want) {
		t.Errorf("values %v, want %v", values, want)
	}

	wantNotes := []string{"line 6: com without a value, left out", "line 9: no setting, left out"}
	if !slices.Equal(notes, wantNotes) || strings.Contains(strings.Join(notes, " "), "secret") {
		t.Errorf("notes %q, want %q", notes, wantNotes)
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
