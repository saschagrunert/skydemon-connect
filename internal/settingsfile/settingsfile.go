// Package settingsfile reads and edits the text of the settings file: an
// option a line, as the command line takes it but without the dash, e.g.
// "udp=127.0.0.1,192.168.1.23", an option on or off also alone, e.g.
// "no-traffic", with comments and blank lines, as Notepad keeps them.
package settingsfile

import (
	"fmt"
	"strings"
	"unicode"
)

const (
	// Name is the settings file's name, in the app's folder.
	Name = "settings.txt"
	// TrueValue turns an option on.
	TrueValue = "true"
	// Header starts a settings file the app makes. It points to main's
	// page on GitHub, which shows it formatted: the file outlives the
	// updates, which a release's page wouldn't follow.
	Header = "# SkyDemonConnect's settings. The tray menu's settings window\r\n" +
		"# changes them; you may edit them here too, which applies at the next\r\n" +
		"# start. One option a line, as on the command line but without the\r\n" +
		"# dash, e.g. udp=127.0.0.1,192.168.1.23 or no-traffic=true. See\r\n" +
		"# Settings at\r\n" +
		"# https://github.com/saschagrunert/skydemon-connect/blob/main/docs/reference.md#settings\r\n" +
		"# or in docs\\reference.md in the zip.\r\n"
)

// Setting is an option of the settings file, without its dash; Remove
// takes it out of the file.
type Setting struct {
	Name, Value string
	Remove      bool
}

// String is the setting as the file and the log have it, e.g. "udp=auto".
func (s Setting) String() string { return s.Name + "=" + s.Value }

// OfOption is the setting of an option as the command line has it, e.g.
// "-udp=auto" or "--udp=auto": its name without dashes, as a line's, see
// settingLine.
func OfOption(option string) Setting {
	name, value, _ := strings.Cut(strings.TrimLeft(option, "-"), "=")

	return Setting{Name: name, Value: value}
}

// Parse reads a settings file's text, of the options names, each with
// whether it is on or off: a setting a line, name=value, an option on or
// off also alone, e.g. "no-traffic"; blank lines and those starting with
// # are left out. It returns the values by name, the last of each, and
// what is wrong with the other lines, for the log, which names no unknown
// line's text: it may be, e.g., a key pasted into the wrong file.
func Parse(text string, names map[string]bool) (map[string]string, []string) {
	values := map[string]string{}

	var notes []string

	for i, line := range strings.Split(text, "\n") {
		name, value, hasValue, ok := settingLine(line)
		if !ok {
			continue
		}

		isBool, known := names[name]

		switch {
		case !known:
			notes = append(notes, fmt.Sprintf(
				"line %d: not one of the settings, left out: delete it, or correct it", i+1))
		case !hasValue && !isBool:
			notes = append(notes, fmt.Sprintf("line %d: %s without a value, left out", i+1, name))
		case !hasValue:
			values[name] = TrueValue
		default:
			values[name] = value
		}
	}

	return values, notes
}

// settingLine is a line's setting: its name, without dashes, in lower
// case, as the options are, and value, without spaces around or quotes,
// whether it has one, and whether the line has a setting at all. A byte
// order mark, U+FEFF, around it counts as a space, e.g. of a file pasted
// in from another, whose mark DecodeText doesn't take out.
func settingLine(line string) (string, string, bool, bool) {
	line = strings.TrimFunc(line, isSpace)
	if line == "" || strings.HasPrefix(line, "#") {
		return "", "", false, false
	}

	name, value, hasValue := strings.Cut(line, "=")

	return strings.ToLower(strings.TrimLeft(strings.TrimFunc(name, isSpace), "-")),
		Unquote(value), hasValue, true
}

// isSpace reports whether r is a space, see settingLine.
func isSpace(r rune) bool { return unicode.IsSpace(r) || r == byteOrderMark }

// byteOrderMark is U+FEFF, a byte order mark, see settingLine.
const byteOrderMark = '\uFEFF'

// Unquote is s without spaces around, also U+FEFF, see settingLine, and
// without one pair of quotes around it, e.g. of a path Explorer's Copy
// as path gives.
func Unquote(s string) string {
	s = strings.TrimFunc(s, isSpace)
	if len(s) >= 2 && s[0] == '"' && s[len(s)-1] == '"' {
		s = s[1 : len(s)-1]
	}

	return s
}

// Set is a settings file's text with s set, in place of its line, or
// added at the end, or without its lines if s removes it, keeping the
// other lines. A file without any is started with Header. Lines end in
// CR LF, for Notepad.
func Set(text string, s Setting) string {
	line := s.String()
	if s.Remove {
		line = ""
	}

	out := replaceLine(strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n"), s.Name, line)

	if len(out) == 0 {
		return Header
	}

	joined := strings.Join(out, "\r\n") + "\r\n"
	if strings.TrimSpace(text) == "" {
		joined = Header + joined
	}

	return joined
}

// replaceLine is lines with the first of the setting name replaced by
// line, or line added at the end, and the others of name left out, as
// are blank lines at the end; "" for line leaves out all of name.
func replaceLine(lines []string, name, line string) []string {
	var out []string

	for _, l := range lines {
		got, _, _, ok := settingLine(l)

		switch {
		case !ok || got != name:
			out = append(out, l)
		case line != "":
			out = append(out, line)
			line = ""
		}
	}

	for len(out) > 0 && strings.TrimSpace(out[len(out)-1]) == "" {
		out = out[:len(out)-1]
	}

	if line != "" {
		out = append(out, line)
	}

	return out
}
