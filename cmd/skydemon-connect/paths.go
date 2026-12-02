package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// dirMode is the permission of the folders the app makes: its own in
	// %LOCALAPPDATA%, and those below it, as fileio.WriteMkdir's.
	dirMode = fileio.DirMode
	// maxAppFile bounds what is read of a file the pilot puts in appDir,
	// far more than a key or a username; maxSettingsFile of the settings,
	// far more than every option with a comment.
	maxAppFile      = 4096
	maxSettingsKB   = 64
	maxSettingsFile = maxSettingsKB << 10
	// utf16Unit is the bytes of a UTF-16 code unit.
	utf16Unit = 2
)

// appDir is SkyDemonConnect's folder in %LOCALAPPDATA%, "" without one.
func appDir() string {
	dir, err := os.UserCacheDir()
	if err != nil {
		return ""
	}

	return filepath.Join(dir, "SkyDemonConnect")
}

// readAppFile reads the small text file at path, one the pilot wrote,
// e.g. in Notepad, of maxAppFile bytes at most, see appText. A missing
// file is an error that is fs.ErrNotExist.
func readAppFile(path string) (string, error) { return readAppFileAtMost(path, maxAppFile) }

// firstLine is the first line of text that isn't blank, trimmed, "" for
// none: a file's, such as the openAIP key's, which a note may follow, and
// a blank line may start, as written in Notepad.
func firstLine(text string) string {
	for line := range strings.Lines(text) {
		if line = strings.TrimSpace(line); line != "" {
			return line
		}
	}

	return ""
}

// readAppFileAtMost is readAppFile of a file of up to limit bytes.
func readAppFileAtMost(path string, limit int64) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}

	defer func() { _ = f.Close() }()

	// The tray tells of the error: one without the path, e.g. too large,
	// wouldn't say which file.
	b, err := fileio.ReadAtMost(f, limit)

	var pathErr *fs.PathError

	switch {
	case errors.As(err, &pathErr):
		return "", err
	case err != nil:
		return "", fmt.Errorf("%s: %w", path, err)
	}

	return appText(b), nil
}

// Byte order marks Notepad may start a file with: UTF-8's, and UTF-16's,
// little and big endian, which Notepad calls "UTF-16 LE" and "UTF-16 BE".
const (
	utf8BOM    = "\xEF\xBB\xBF"
	utf16LEBOM = "\xFF\xFE"
	utf16BEBOM = "\xFE\xFF"
)

// appText is the text of b, a file the pilot wrote, without its byte
// order mark: UTF-16 with one, or without one but with a NUL, which no
// text of UTF-8 or Windows-1252 holds, as exexml takes it too; else
// UTF-8, else, if it isn't valid UTF-8, the system's ANSI code page, as
// Notepad saved "ANSI", e.g. Windows-1250 on a Polish Windows, see
// charset.DecodeANSI.
func appText(b []byte) string {
	switch {
	case bytes.HasPrefix(b, []byte(utf8BOM)):
		b = b[len(utf8BOM):]
	case bytes.HasPrefix(b, []byte(utf16LEBOM)):
		return utf16Text(b[len(utf16LEBOM):], binary.LittleEndian)
	case bytes.HasPrefix(b, []byte(utf16BEBOM)):
		return utf16Text(b[len(utf16BEBOM):], binary.BigEndian)
	case bytes.IndexByte(b, 0) >= 0:
		return utf16Text(b, utf16Order(b))
	}

	if !utf8.Valid(b) {
		return charset.DecodeANSI(b)
	}

	return string(b)
}

// utf16Order is the byte order of b, UTF-16 without a byte order mark:
// big endian where more of its NULs, the high bytes of ASCII, are at even
// positions, else little endian, as Windows writes it.
func utf16Order(b []byte) binary.ByteOrder {
	var even, odd int

	for i, c := range b {
		switch {
		case c != 0:
		case i%utf16Unit == 0:
			even++
		default:
			odd++
		}
	}

	if even > odd {
		return binary.BigEndian
	}

	return binary.LittleEndian
}

// utf16Text is b as UTF-16 of the byte order; an odd byte at the end is
// left out.
func utf16Text(b []byte, order binary.ByteOrder) string {
	units := make([]uint16, len(b)/utf16Unit)
	for i := range units {
		units[i] = order.Uint16(b[utf16Unit*i:])
	}

	return string(utf16.Decode(units))
}

// blockedHint follows a write into the Documents folder that was denied:
// Windows Security's Controlled folder access, which guards Documents,
// blocks apps it doesn't know there with a bare "Access is denied".
const blockedHint = " Windows Security's Controlled folder access may have blocked it: " +
	"in Windows Security, open Virus & threat protection, Manage ransomware protection, " +
	"Allow an app through Controlled folder access, and add SkyDemonConnect.exe."

// blockedText is blockedHint when err denied access to dir, a folder in
// the Documents folder docs tells, and "" otherwise.
func blockedText(err error, dir string, docs func() (string, error)) string {
	if !errors.Is(err, fs.ErrPermission) {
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

	return blockedHint
}

// userAgent is what the app tells the servers it asks, e.g.
// "SkyDemonConnect/v1.2.0".
func userAgent() string { return "SkyDemonConnect/" + version }
