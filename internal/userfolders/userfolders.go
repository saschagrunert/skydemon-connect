// Package userfolders names the user's folders in what the app tells
// others, e.g. the EFB app, without the user's name a full path holds,
// says how to allow a write that Windows Security blocked there, and
// reads and writes the small files the app keeps in its folder in
// %LOCALAPPDATA%, some of which the pilot writes.
package userfolders

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// DocumentsName stands for the Documents folder in what the EFB app
	// is told, see InDocuments.
	DocumentsName = "Documents"
	// LocalAppName stands for SkyDemonConnect's folder in %LOCALAPPDATA%
	// in what the EFB app is told, see Hide.
	LocalAppName = `%LOCALAPPDATA%\SkyDemonConnect`
	// ProfileName stands for the user's profile in what the EFB app is
	// told, see Hide.
	ProfileName = "%USERPROFILE%"
)

// ErrNoAppDir is SkyDemonConnect's folder in %LOCALAPPDATA% missing, as
// %LOCALAPPDATA% isn't set, for the files the app keeps there.
var ErrNoAppDir = errors.New(`no folder for the settings: %LOCALAPPDATA% isn't set`)

// InDocuments is path, a folder below docs, the Documents folder, as
// relative to it after DocumentsName, e.g.
// Documents\SkyDemonConnect\Aircraft, "" for one that isn't below it: the
// EFB app shows it, and any program on this PC that asks as it does
// reads it, without the user's name a full path holds.
func InDocuments(docs, path string) string {
	if docs == "" {
		return ""
	}

	rel, err := filepath.Rel(docs, path)
	if err != nil || !filepath.IsLocal(rel) {
		return ""
	}

	return filepath.Join(DocumentsName, rel)
}

// WithoutDocuments is text, an error's, with docs, the Documents
// folder, also in Windows' \\?\ form of a long path, as DocumentsName,
// see InDocuments.
func WithoutDocuments(text, docs string) string {
	return withoutFolder(text, docs, DocumentsName)
}

// Hide is text with docs, the Documents folder, as DocumentsName, app,
// SkyDemonConnect's folder in %LOCALAPPDATA%, as LocalAppName and home,
// the user's profile, which holds both as a rule, as ProfileName, also
// in Windows' \\?\ form of a long path, each "" for none: no path in it
// holds the Windows user name, e.g. one of a Routes folder that isn't
// there, for the EFB app, as any MSFS package may ask as it does, and
// read the answer.
func Hide(text, docs, app, home string) string {
	text = WithoutDocuments(text, docs)
	text = withoutFolder(text, app, LocalAppName)

	return withoutFolder(text, home, ProfileName)
}

// withoutFolder is text with dir, also in Windows' \\?\ form of a long
// path, as name, whatever its case, as Windows takes a path typed in
// another; text as it is without dir.
func withoutFolder(text, dir, name string) string {
	if dir == "" {
		return text
	}

	text = replaceFold(text, `\\?\`+dir, name)

	return replaceFold(text, dir, name)
}

// replaceFold is text with each old, whatever its case and its separators,
// see foldedLen, as repl, where old ends at a folder's end, see endsFolder:
// C:\Users\Al isn't in C:\Users\Alice, nor is a Documents folder in
// Documents2.
func replaceFold(text, old, repl string) string {
	var b strings.Builder

	for i := 0; i < len(text); {
		if n := foldedLen(text[i:], old); n > 0 && endsFolder(old, text[i+n:]) {
			b.WriteString(repl)

			i += n

			continue
		}

		b.WriteByte(text[i])
		i++
	}

	return b.String()
}

// foldedLen is how many bytes old takes at the start of text, 0 where text
// doesn't start with it, whatever its case. A separator of old may be a slash
// there, as a pilot may write one in settings.txt, or two backslashes, as in a
// text quoted by %q.
func foldedLen(text, old string) int {
	taken := 0

	for part := range strings.SplitAfterSeq(old, `\`) {
		name := strings.TrimSuffix(part, `\`)
		if len(text)-taken < len(name) || !strings.EqualFold(text[taken:taken+len(name)], name) {
			return 0
		}

		taken += len(name)
		if name == part {
			continue
		}

		switch rest := text[taken:]; {
		// The first two of \\?\ stand as they are, one for each of old's.
		case name != "" && strings.HasPrefix(rest, `\\`):
			taken += len(`\\`)
		case strings.HasPrefix(rest, `\`), strings.HasPrefix(rest, "/"):
			taken++
		default:
			return 0
		}
	}

	return taken
}

// nameEnd are the characters that may end a name in a text, e.g. a
// sentence's dot or a closing quote, which a name may also hold, e.g.
// Al.CONTOSO, a profile's of a domain: see endsFolder.
const nameEnd = `.,;!)]}'`

// endsFolder reports whether dir, a folder's path, ends a folder in a
// text where rest follows it: rest is "", or starts with a separator, a
// character no file name holds, e.g. a quote or a colon, or a space, or
// with characters of nameEnd followed by one of those, or by "". A space
// ends it, though a name may hold one, e.g. Al Smith: an error's text
// names a folder followed by a space, e.g. C:\Users\Al is not a folder,
// whose user's name Hide hides, at the cost of another user's
// C:\Users\Al Smith shown as %USERPROFILE% Smith. A dir that ends in a
// separator, e.g. C:\, ends a folder anywhere.
func endsFolder(dir, rest string) bool {
	if strings.HasSuffix(dir, `\`) || strings.HasSuffix(dir, "/") {
		return true
	}

	after := strings.TrimLeft(rest, nameEnd)
	if after == "" {
		return true
	}

	r, _ := utf8.DecodeRuneInString(after)

	return r < ' ' || unicode.IsSpace(r) || strings.ContainsRune(`\/<>:"|?*`, r)
}

// BlockedHint follows a write into the Documents folder that was denied:
// Windows Security's Controlled folder access, which guards Documents,
// blocks apps it doesn't know there with a bare "Access is denied".
const BlockedHint = " Windows Security's Controlled folder access may have blocked it: " +
	"in Windows Security, open Virus & threat protection, Manage ransomware protection, " +
	"Allow an app through Controlled folder access, and add SkyDemonConnect.exe."

// BlockedText is BlockedHint when err denied access to dir, a folder in
// the Documents folder docs tells, and "" otherwise: also where a new file
// was written there, but couldn't take the place of the one there, an
// *os.LinkError, which is read-only or open in another program, as
// Controlled folder access blocks the new file already.
func BlockedText(err error, dir string, docs func() (string, error)) string {
	_, placing := errors.AsType[*os.LinkError](err)
	if placing || !errors.Is(err, fs.ErrPermission) {
		return ""
	}

	d, docsErr := docs()
	if docsErr != nil || d == "" {
		return ""
	}

	rel, relErr := filepath.Rel(d, dir)
	if relErr != nil || !filepath.IsLocal(rel) {
		return ""
	}

	return BlockedHint
}

// MaxAppFile bounds what is read of a file the pilot puts in the app's
// folder, far more than a key or a username.
const MaxAppFile = 4096

// ReadAppFile reads the small text file at path, one the pilot wrote,
// e.g. in Notepad, of MaxAppFile bytes at most, see charset.DecodeText.
// A missing file is an error that is fs.ErrNotExist. One another program
// has open for a moment, e.g. a virus scanner as Windows starts, is read
// again for about a second, see fileio.ReadFileAtMost.
func ReadAppFile(path string) (string, error) { return ReadAppFileAtMost(path, MaxAppFile) }

// ReadAppFileAtMost is ReadAppFile of a file of up to limit bytes.
func ReadAppFileAtMost(path string, limit int64) (string, error) {
	return decoded(fileio.ReadFileAtMost(path, limit))
}

// ReadAppFileOnce is ReadAppFile read once, without waiting for a file
// another program has open, see fileio.ReadFileAtMostOnce.
func ReadAppFileOnce(path string) (string, error) {
	return decoded(fileio.ReadFileAtMostOnce(path, MaxAppFile))
}

// decoded is the text of b, a file's bytes, see charset.DecodeText, or
// err, the read's.
func decoded(b []byte, err error) (string, error) {
	if err != nil {
		return "", err // the caller tells of it, and it names the file
	}

	return charset.DecodeText(b), nil
}

// FirstLine is the first line of text that isn't blank, trimmed, "" for
// none: a file's, such as the openAIP key's, which a note may follow, and
// a blank line may start, as written in Notepad.
func FirstLine(text string) string {
	for line := range strings.Lines(text) {
		if line = strings.TrimSpace(line); line != "" {
			return line
		}
	}

	return ""
}

// WriteAppFile writes text to the file name in dir, which it makes if
// needed, whole or not at all.
func WriteAppFile(dir, name, text string) error {
	return fileio.WriteMkdir(filepath.Join(dir, name), []byte(text))
}

// RemoveAppFile removes the file name in dir, if it is there.
func RemoveAppFile(dir, name string) error {
	err := os.Remove(filepath.Join(dir, name))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}

	return err
}
