package main

import (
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

	b, err := fileio.ReadAtMost(f, maxAppFile)
	if err != nil {
		return "", err
	}

	return strings.TrimPrefix(string(b), "\uFEFF"), nil
}

// userAgent is what the app tells the servers it asks, e.g.
// "SkyDemonConnect/v1.2.0".
func userAgent() string { return "SkyDemonConnect/" + version }
