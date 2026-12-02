//go:build !windows

package exexml

import "errors"

var errNoShortNames = errors.New("short names are Windows'")

// shortPath is Windows' short name of path: none elsewhere.
func shortPath(string) (string, error) { return "", errNoShortNames }
