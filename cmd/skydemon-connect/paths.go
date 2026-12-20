package main

import (
	"os"
	"path/filepath"
	"strings"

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

// simbriefApp is how the app names itself to SimBrief, in each request's
// client=, as SimBrief asks, see simbriefAppOf.
func simbriefApp() string { return simbriefAppOf(version) }

// simbriefAppOf is the app's name and v, its version, without the v of a
// release's tag, as SimBrief's example has it, e.g.
// "SkyDemonConnect-1.2.0" of "v1.2.0".
func simbriefAppOf(v string) string { return appName + "-" + strings.TrimPrefix(v, "v") }
