package main

import (
	"os"
	"path/filepath"

	"github.com/saschagrunert/skydemon-connect/internal/plugin"
)

const (
	// maxSettingsFile bounds what is read of the settings, far more than
	// every option with a comment.
	maxSettingsKB   = 64
	maxSettingsFile = maxSettingsKB << 10
)

// appDir is SkyDemonConnect's folder in %LOCALAPPDATA%, "" without one.
func appDir() string {
	dir, err := os.UserCacheDir()
	if err != nil {
		return ""
	}

	return filepath.Join(dir, appName)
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

// userAgent is what the app tells the servers it asks, e.g.
// "SkyDemonConnect/v1.2.0".
func userAgent() string { return "SkyDemonConnect/" + version }
