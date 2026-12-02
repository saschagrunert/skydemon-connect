package exexml

import (
	"encoding/xml"
	"fmt"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// commandLine is the entry's command line for args, each quoted as
// needed.
func commandLine(args []string) string {
	words := make([]string, 0, 1+len(args))
	words = append(words, autoArg)

	for _, a := range args {
		words = append(words, QuoteArg(a))
	}

	return strings.Join(words, " ")
}

// QuoteArg quotes s for a Windows command line, as CommandLineToArgvW and
// Go's flag parsing read it back, e.g. "-routes=D:\My Routes".
func QuoteArg(s string) string {
	if s != "" && !strings.ContainsAny(s, " \t\"") {
		return s
	}

	var b strings.Builder

	b.WriteByte('"')

	slashes := 0

	for _, r := range s {
		switch r {
		case '\\':
			slashes++
		case '"':
			b.WriteString(strings.Repeat(`\`, slashes+1))
			slashes = 0
		default:
			slashes = 0
		}

		b.WriteRune(r)
	}

	b.WriteString(strings.Repeat(`\`, slashes)) // before the closing quote
	b.WriteByte('"')

	return b.String()
}

// SplitArgs splits a Windows command line, e.g. an entry's, as Go's
// runtime does for os.Args, which the app's options come from: 2n
// backslashes before a quote are n backslashes, 2n+1 are n and a literal
// quote, other backslashes are literal, and quotes group; two quotes
// inside quotes are a literal quote, and end the quoted part, as
// CommandLineToArgvW did before 2008.
func SplitArgs(cmd string) []string {
	var args []string

	for {
		cmd = strings.TrimLeft(cmd, " \t")
		if cmd == "" {
			return args
		}

		var arg string

		arg, cmd = nextArg(cmd)
		args = append(args, arg)
	}
}

// nextArg is the argument cmd starts with, and the rest of cmd, see
// SplitArgs.
func nextArg(cmd string) (string, string) {
	var arg strings.Builder

	quoted := false

	for cmd != "" && (quoted || cmd[0] != ' ' && cmd[0] != '\t') {
		switch cmd[0] {
		case '\\':
			cmd = backslashes(cmd, &arg)
		case '"':
			if quoted && strings.HasPrefix(cmd, `""`) {
				arg.WriteByte('"')

				cmd = cmd[1:]
			}

			quoted = !quoted
			cmd = cmd[1:]
		default:
			arg.WriteByte(cmd[0])

			cmd = cmd[1:]
		}
	}

	return arg.String(), cmd
}

// backslashes writes the backslashes cmd starts with to arg, as they read
// before a quote or not, and returns the rest of cmd.
func backslashes(cmd string, arg *strings.Builder) string {
	// perQuote backslashes before a quote are one.
	const perQuote = 2

	n := len(cmd) - len(strings.TrimLeft(cmd, `\`))
	if n == len(cmd) || cmd[n] != '"' {
		arg.WriteString(cmd[:n])

		return cmd[n:]
	}

	arg.WriteString(strings.Repeat(`\`, n/perQuote))

	if n%perQuote == 1 {
		arg.WriteByte('"')

		return cmd[n+1:]
	}

	return cmd[n:]
}

// exe is the exe's path, and Windows' short name of it, see shortPath,
// "" for none, or where the path is ASCII and needs none.
type exe struct {
	path, short string
}

// exeOf is the exe at path, its short name, if it needs one, by short.
func exeOf(path string, short func(string) (string, error)) exe {
	if !strings.ContainsFunc(path, func(r rune) bool { return r >= utf8.RuneSelf }) {
		return exe{path: path, short: ""}
	}

	s, err := short(path)
	if err != nil {
		s = ""
	}

	return exe{path: path, short: s}
}

// in is the exe's path as written into a file of enc: the path itself,
// where enc holds it, else its short name, where enc holds that.
// errNoShortName without either: a character reference, which the file
// would else hold, is unverified to be read by MSFS.
func (e exe) in(enc encoding) (string, error) {
	holds := func(s string) bool {
		return !strings.ContainsFunc(s, func(r rune) bool { return !enc.holds(xmlRune(r)) })
	}

	switch {
	case holds(e.path):
		return e.path, nil
	case e.short != "" && holds(e.short):
		return e.short, nil
	}

	return "", errNoShortName
}

// entryState reports what doc says about our entry: none, one for exePath
// and commandLine and not disabled, or another. Comments inside the entry
// are ignored. Two entries of ours, e.g. one left from an older version,
// are another: Set then replaces both with one.
func entryState(doc, exePath, commandLine string) State {
	plain := withoutComments(doc)

	start, end := findEntry(doc, plain)
	if start < 0 {
		return Absent
	}

	if next, _ := findEntry(doc[end:], plain[end:]); next >= 0 {
		return Other
	}

	entry := plain[start:end]
	path, cmd := pathRE.FindStringSubmatch(entry), cmdRE.FindStringSubmatch(entry)

	if !disabledRE.MatchString(entry) && path != nil &&
		samePath(unescape(path[1]), exePath) && cmd != nil &&
		strings.TrimSpace(unescape(cmd[1])) == strings.Map(xmlRune, commandLine) {
		return Ours
	}

	return Other
}

// entryOptions returns the command lines of the entries of ours in doc
// other than -auto alone, or none. Commented-out entries don't count.
func entryOptions(doc string) []string {
	plain := withoutComments(doc)

	var out []string

	for pos := 0; ; {
		start, end := findEntry(doc[pos:], plain[pos:])
		if start < 0 {
			return out
		}

		cmd := cmdRE.FindStringSubmatch(plain[pos+start : pos+end])
		if cmd != nil {
			line := strings.TrimSpace(unescape(cmd[1]))
			if line != "" && line != autoArg {
				out = append(out, line)
			}
		}

		pos += end
	}
}

// samePath compares Windows paths, which are case-insensitive.
func samePath(a, b string) bool {
	return strings.EqualFold(filepath.Clean(strings.TrimSpace(a)), filepath.Clean(b))
}

// unescape resolves XML entities and character references in s, or
// returns s as it is if it isn't valid XML text.
func unescape(s string) string {
	var out string

	err := xml.Unmarshal([]byte("<p>"+s+"</p>"), &out)
	if err != nil {
		return s
	}

	return out
}

// withoutComments returns doc with every comment blanked out byte for byte,
// so that offsets into it are offsets into doc, and a commented-out entry
// is not found.
func withoutComments(doc string) string {
	b := []byte(doc)
	pos := 0

	for {
		i := strings.Index(doc[pos:], commentOpen)
		if i < 0 {
			return string(b)
		}

		i += pos

		j := strings.Index(doc[i+len(commentOpen):], commentClose)
		if j < 0 {
			j = len(doc) // unterminated: the rest is a comment
		} else {
			j += i + len(commentOpen) + len(commentClose)
		}

		for k := i; k < j; k++ {
			b[k] = ' '
		}

		pos = j
	}
}

// findEntry returns the byte range of our <Launch.Addon> block, including
// its indentation and line break, or -1, -1. Comments are skipped. Each
// closing tag pairs with the nearest opening tag before it, also one
// written with a space or attributes, so that a block never holds a second
// opening tag: an entry, ours or another add-on's, that lost its closing
// tag is not taken for part of the next one. A block counts as ours only if
// every <Name> in it is ours. plain is doc with its comments blanked, see
// withoutComments.
func findEntry(doc, plain string) (int, int) {
	pos := 0

	for {
		closing := addonCloseRE.FindStringIndex(plain[pos:])
		if closing == nil {
			return -1, -1
		}

		c, j := pos+closing[0], pos+closing[1]

		opens := addonOpenRE.FindAllStringIndex(plain[pos:c], -1)
		if len(opens) > 0 {
			i := pos + opens[len(opens)-1][0]

			if ours(plain[i:j]) {
				return lineStart(doc, i), lineEnd(doc, j)
			}
		}

		pos = j
	}
}

// ours reports whether an entry's block is ours: it has a <Name>, and every
// <Name> in it is SkyDemonConnect.
func ours(block string) bool {
	names := anyNameRE.FindAllStringSubmatch(block, -1)
	if len(names) == 0 {
		return false
	}

	for _, n := range names {
		if n[1] != entryName {
			return false
		}
	}

	return true
}

// lineStart moves i back over indentation to the start of its line.
func lineStart(doc string, i int) int {
	s := strings.LastIndex(doc[:i], "\n") + 1
	if strings.TrimSpace(doc[s:i]) != "" {
		return i
	}

	return s
}

// lineEnd moves j past a directly following line break.
func lineEnd(doc string, j int) int {
	if strings.HasPrefix(doc[j:], "\r\n") {
		return j + len("\r\n")
	}

	if strings.HasPrefix(doc[j:], "\n") {
		return j + 1
	}

	return j
}

// add returns doc with our entry for exePath and commandLine, replacing an
// existing one. Characters the file's encoding can't hold are written as
// character references.
func add(doc, exePath, commandLine string, enc encoding) (string, error) {
	doc = remove(doc)

	end := strings.LastIndex(withoutComments(doc), docClose)
	if end < 0 {
		return "", errNoDocClose
	}

	newline := "\n"
	if strings.Contains(doc, "\r\n") {
		newline = "\r\n"
	}

	block := strings.Join([]string{
		"\t" + addonOpen,
		"\t\t<Name>" + entryName + "</Name>",
		"\t\t<Disabled>False</Disabled>",
		"\t\t<Path>" + escape(exePath, enc.holds) + "</Path>",
		"\t\t<CommandLine>" + escape(commandLine, enc.holds) + "</CommandLine>",
		"\t" + addonClose,
	}, newline) + newline

	insertAt := lineStart(doc, end)
	if insertAt == end && (insertAt == 0 || doc[insertAt-1] != '\n') {
		// The closing tag shares its line with other content: insert the
		// entry inline, so that remove restores the file exactly.
		block = strings.TrimPrefix(strings.TrimSuffix(block, newline), "\t")
	}

	return doc[:insertAt] + block + doc[insertAt:], nil
}

// remove returns doc without our entry.
func remove(doc string) string {
	for {
		s, e := findEntry(doc, withoutComments(doc))
		if s < 0 {
			return doc
		}

		doc = doc[:s] + doc[e:]
	}
}

// escape escapes s for XML text: only &, < and >, which text can't hold
// as they are, so that quotes in options and apostrophes in paths stay
// literal. Runes holds rejects, which the file's encoding can't hold, are
// written as numeric character references; whether MSFS's parser resolves
// them is not verified on a real install, so the exe's path is written so
// only where it has no short name either, see exe.in.
func escape(s string, holds func(rune) bool) string {
	var out strings.Builder

	for _, r := range s {
		r = xmlRune(r)

		switch {
		case r == '&':
			out.WriteString("&amp;")
		case r == '<':
			out.WriteString("&lt;")
		case r == '>':
			out.WriteString("&gt;")
		case !holds(r):
			_, _ = fmt.Fprintf(&out, "&#x%X;", r)
		default:
			out.WriteRune(r)
		}
	}

	return out.String()
}

// xmlRune replaces a rune XML 1.0 doesn't allow in text with U+FFFD.
func xmlRune(r rune) rune {
	if r < ' ' && r != '\t' && r != '\n' && r != '\r' || r == 0xFFFE || r == 0xFFFF {
		return utf8.RuneError
	}

	return r
}
