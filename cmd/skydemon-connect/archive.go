package main

import (
	"regexp"
	"slices"
	"strings"
)

// guidZip is the folder Explorer runs an exe from inside a zip in since
// 2024, in lower case, see insideArchive.
var guidZip = regexp.MustCompile(
	`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}_.*\.zip\.[0-9a-f]{3}$`)

// insideArchive reports whether dir is where an archiver runs an exe opened
// from inside an archive, in a folder of its own directly in one of temps,
// the temporary folder as Windows names it, long or short: Explorer's
// Temp1_SkyDemonConnect.zip, or, since 2024, a GUID before the zip's name
// and its last three digits after it, e.g.
// e739eca4-f42e-450e-90ab-5b6c4bfadcc5_SkyDemonConnect.zip.cc5, 7-Zip's 7zO
// and hex digits, e.g. 7zO4C1B2A3D, or WinRAR's Rar$EX..., or a folder
// below it. A folder named so elsewhere, e.g. a zip's own folder in
// Downloads, is none.
func insideArchive(dir string, temps []string) bool {
	parts := pathParts(dir)

	return slices.ContainsFunc(temps, func(temp string) bool {
		t := pathParts(temp)

		return len(t) > 0 && len(parts) > len(t) && slices.Equal(parts[:len(t)], t) &&
			archiveFolder(parts[len(t)])
	})
}

// pathParts are the folders of path, in lower case, as Windows compares
// them.
func pathParts(path string) []string {
	return strings.FieldsFunc(strings.ToLower(path), func(r rune) bool {
		return r == '\\' || r == '/'
	})
}

// archiveFolder reports whether name, in lower case, is a folder an
// archiver extracts an archive's exe to, see insideArchive.
func archiveFolder(name string) bool {
	const (
		digits = "0123456789"
		hex    = digits + "abcdef"
	)

	if rest, ok := strings.CutPrefix(name, "7zo"); ok {
		return rest != "" && strings.Trim(rest, hex) == ""
	}

	if rest, ok := strings.CutPrefix(name, "temp"); ok && strings.HasSuffix(rest, ".zip") {
		n, _, found := strings.Cut(rest, "_")

		return found && n != "" && strings.Trim(n, digits) == ""
	}

	return strings.HasPrefix(name, "rar$ex") || guidZip.MatchString(name)
}
