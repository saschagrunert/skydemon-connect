package efbwindow

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"io/fs"
	"path"
)

// own are the page's own files: the page, its style, and what stands in
// for the EFB for the EFB app's script.
//
//go:embed page
var own embed.FS

const (
	pageFile   = "index.html"
	scriptType = "text/javascript; charset=utf-8"
	buildLen   = 16
)

// file is a file the page server serves: its content and type.
type file struct {
	content     []byte
	contentType string
}

// Files are the files of the page, by their path: its own, and the EFB
// app's script and icon.
type Files struct {
	files map[string]file
	// build tells these files from another version's.
	build string
}

// NewFiles are the page's files with the EFB app's in app, see
// plugin.EFBApp.
func NewFiles(app fs.FS) (*Files, error) {
	page, err := fs.Sub(own, "page")
	if err != nil {
		return nil, fmt.Errorf("the page's files: %w", err)
	}

	f := &Files{files: map[string]file{}}
	sum := sha256.New()

	for _, from := range []struct {
		dir               fs.FS
		name, contentType string
	}{
		{page, pageFile, "text/html; charset=utf-8"},
		{page, "page.css", "text/css; charset=utf-8"},
		{page, "page.js", scriptType},
		{app, "SkyDemonConnect.js", scriptType},
		{app, "icon.svg", "image/svg+xml"},
	} {
		content, err := fs.ReadFile(from.dir, from.name)
		if err != nil {
			return nil, fmt.Errorf("the page's file %s: %w", from.name, err)
		}

		// A hash doesn't fail.
		_, _ = sum.Write(content)
		f.files[path.Join("/", from.name)] = file{content: content, contentType: from.contentType}
	}

	f.files["/"] = f.files["/"+pageFile]
	delete(f.files, "/"+pageFile)
	f.build = hex.EncodeToString(sum.Sum(nil))[:buildLen]

	return f, nil
}
