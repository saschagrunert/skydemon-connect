package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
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
)

// appDir is SkyDemonConnect's folder in %LOCALAPPDATA%, "" without one.
func appDir() string {
	dir, err := os.UserCacheDir()
	if err != nil {
		return ""
	}

	return filepath.Join(dir, "SkyDemonConnect")
}

// pluginTokenCopy is the file in appDir that keeps a copy of the plugin's
// token, see plugin.Token, "" without appDir.
func pluginTokenCopy() string {
	dir := appDir()
	if dir == "" {
		return ""
	}

	return filepath.Join(dir, plugin.TokenCopyName)
}

// readAppFile reads the small text file at path, one the pilot wrote,
// e.g. in Notepad, of maxAppFile bytes at most, see charset.DecodeText.
// A missing file is an error that is fs.ErrNotExist.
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

	return charset.DecodeText(b), nil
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
