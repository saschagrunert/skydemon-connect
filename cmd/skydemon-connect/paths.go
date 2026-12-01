package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// dirMode is the permission of the folders the app makes: its own in
	// %LOCALAPPDATA%, and those below it.
	dirMode = 0o700
	// maxAppFile bounds what is read of a file the pilot puts in appDir,
	// far more than a key or a username.
	maxAppFile = 4096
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
// e.g. in Notepad, which may start it with a byte order mark: that is
// left out. A missing file is an error that is fs.ErrNotExist.
func readAppFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}

	defer func() { _ = f.Close() }()

	// The tray tells of the error: one without the path, e.g. too large,
	// wouldn't say which file.
	b, err := fileio.ReadAtMost(f, maxAppFile)

	var pathErr *fs.PathError

	switch {
	case errors.As(err, &pathErr):
		return "", err
	case err != nil:
		return "", fmt.Errorf("%s: %w", path, err)
	}

	return strings.TrimPrefix(string(b), "\uFEFF"), nil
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
