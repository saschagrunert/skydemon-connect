package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// strip writes the scripts in dir, internal/plugin, without their comments
// into out, and next to them overlay.json, with which go build embeds those
// in the place of the package's: nearly half of what the scripts are is for
// who reads them. The lines stay those of the scripts, so that the ones a
// pilot's log names do.
func strip(dir, out string) error {
	replace := map[string]string{}

	for _, s := range scripts() {
		from := filepath.Join(dir, filepath.FromSlash(s.path))
		bare := filepath.Join(out, filepath.FromSlash(s.path))

		b, err := fs.ReadFile(os.DirFS(dir), s.path)
		if err != nil {
			return fmt.Errorf("strip: %w", err)
		}

		text, err := withoutComments(string(b))
		if err != nil {
			return fmt.Errorf("%s: %w", s.path, err)
		}

		err = os.MkdirAll(filepath.Dir(bare), dirMode)
		if err == nil {
			err = os.WriteFile(bare, []byte(text), fileMode)
		}

		if err == nil {
			from, err = filepath.Abs(from)
		}

		if err == nil {
			replace[from], err = filepath.Abs(bare)
		}

		if err != nil {
			return fmt.Errorf("strip: %w", err)
		}
	}

	b, err := json.Marshal(map[string]any{"Replace": replace})
	if err == nil {
		err = os.WriteFile(filepath.Join(out, "overlay.json"), b, fileMode)
	}

	if err != nil {
		return fmt.Errorf("strip: %w", err)
	}

	return nil
}

const dirMode = 0o755

var errOpen = errors.New("a comment, a text or a regular expression without an end")

// beforeRegexp is what a slash starts a regular expression behind, else it
// divides: an operator, an opening bracket or a word such as return. Behind
// a closing bracket it divides, which holds for the scripts, as Prettier
// puts what an if does in braces.
var beforeRegexp = regexp.MustCompile(
	`(?:^|[-(,=:\[!&|?{};+*%~^<>]|\b(?:return|typeof|case|in|of|void|delete|throw|new|else|do))$`)

// withoutComments is the JavaScript text without its comments, nor the
// spaces that they leave at a line's end, on as many lines.
func withoutComments(text string) (string, error) {
	s := &stripper{in: text}

	err := s.code(false)
	if err != nil {
		return "", err
	}

	return trailing.ReplaceAllString(s.out.String(), "\n"), nil
}

// trailing is only ever a comment's: Prettier leaves none, but in a text of
// several lines, which the scripts have none with.
var trailing = regexp.MustCompile(`[ \t]+\n`)

// stripper reads in from at on.
type stripper struct {
	in  string
	at  int
	out strings.Builder
	// last is the end of the code written, with one space for several, for
	// beforeRegexp.
	last string
}

// code copies the code up to the text's end, or, inTemplate, up to the brace
// that closes a ${.
func (s *stripper) code(inTemplate bool) error {
	depth := 0

	for s.at < len(s.in) {
		switch s.in[s.at] {
		case '{':
			depth++
		case '}':
			if inTemplate && depth == 0 {
				return nil
			}

			depth--
		}

		err := s.next()
		if err != nil {
			return err
		}
	}

	if inTemplate {
		return errOpen
	}

	return nil
}

// next copies what is next in code: a text or a regular expression as a
// whole, a comment not, else one byte.
func (s *stripper) next() error {
	switch c := s.in[s.at]; c {
	case '"', '\'':
		return s.quoted(c)
	case '`':
		return s.template()
	case '/':
		return s.slash()
	}

	s.take(1)

	return nil
}

// slash is next at a slash: a comment, a regular expression or a division.
func (s *stripper) slash() error {
	rest := s.in[s.at:]

	switch {
	case strings.HasPrefix(rest, "//"):
		line, _, _ := strings.Cut(rest, "\n")
		s.at += len(line)
	case strings.HasPrefix(rest, "/*"):
		return s.block(rest)
	case beforeRegexp.MatchString(strings.TrimSuffix(s.last, " ")):
		return s.regexp()
	default:
		s.take(1)
	}

	return nil
}

// take copies the next n bytes.
func (s *stripper) take(n int) {
	const enough = 16

	part := s.in[s.at : s.at+n]
	s.out.WriteString(part)
	s.at += n

	// A word goes on over what was taken before, but not over a space.
	if strings.TrimSpace(part) == "" {
		if s.last != "" && !strings.HasSuffix(s.last, " ") {
			s.last += " "
		}

		return
	}

	last := s.last
	if trimmed := strings.TrimSuffix(last, " "); trimmed != last && !isWord(part[0]) {
		last = trimmed
	}

	last += part
	s.last = last[max(len(last)-enough, 0):]
}

func isWord(c byte) bool {
	return c == '_' || c == '$' || '0' <= c && c <= '9' || 'a' <= c|' ' && c|' ' <= 'z'
}

// block leaves out a comment of /* and */, but for its line breaks: a space
// takes the place of one within a line.
func (s *stripper) block(rest string) error {
	const open = 2

	end := strings.Index(rest[open:], "*/")
	if end < 0 {
		return errOpen
	}

	end += open + open

	if n := strings.Count(rest[:end], "\n"); n > 0 {
		s.out.WriteString(strings.Repeat("\n", n))
	} else {
		s.out.WriteByte(' ')
	}

	s.at += end

	return nil
}

// quoted copies a text in quotes.
func (s *stripper) quoted(quote byte) error {
	for i := s.at + 1; i < len(s.in) && s.in[i] != '\n'; i++ {
		switch s.in[i] {
		case '\\':
			i++
		case quote:
			s.take(i + 1 - s.at)

			return nil
		}
	}

	return errOpen
}

// regexp copies a regular expression: a slash in brackets doesn't end it.
func (s *stripper) regexp() error {
	inClass := false

	for i := s.at + 1; i < len(s.in) && s.in[i] != '\n'; i++ {
		switch c := s.in[i]; {
		case c == '\\':
			i++
		case c == '[':
			inClass = true
		case c == ']':
			inClass = false
		case c == '/' && !inClass:
			s.take(i + 1 - s.at)

			return nil
		}
	}

	return errOpen
}

// template copies a text in backticks, with the code in it.
func (s *stripper) template() error {
	s.take(1)

	for s.at < len(s.in) {
		switch rest := s.in[s.at:]; {
		case rest[0] == '\\' && len(rest) > 1:
			s.take(len(`\\`))
		case rest[0] == '`':
			s.take(1)

			return nil
		case strings.HasPrefix(rest, "${"):
			s.take(len("${"))

			err := s.code(true)
			if err != nil {
				return err
			}

			s.take(1)
		default:
			s.take(1)
		}
	}

	return errOpen
}
