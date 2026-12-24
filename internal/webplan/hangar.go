package webplan

import (
	"bytes"
	"io/fs"
	"strconv"
	"strings"
	"time"
)

// hangar is a folder of the .aircraft files of aircraft, as SkyDemon has
// one, for what looks for a route's aircraft there, see
// flightplan.ParseRoutes: a file for each, named by its number, see file.
// That lists the folder by ReadDir and opens the files.
type hangar []*craft

// aircraftExt and routeExt end the names of SkyDemon's files.
const (
	aircraftExt = ".aircraft"
	routeExt    = ".flightplan"
)

// Open opens a file of the folder.
func (h hangar) Open(name string) (fs.File, error) {
	c := h.craft(name)
	if c == nil {
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrNotExist}
	}

	return &hangarFile{
		Reader: bytes.NewReader(c.XML),
		info:   hangarInfo{File: name, Bytes: int64(len(c.XML))},
	}, nil
}

// ReadDir lists the folder's files, see fs.ReadDirFS: there is no other
// folder.
func (h hangar) ReadDir(string) ([]fs.DirEntry, error) {
	out := make([]fs.DirEntry, 0, len(h))
	for i, c := range h {
		out = append(
			out,
			fs.FileInfoToDirEntry(hangarInfo{File: h.file(i), Bytes: int64(len(c.XML))}),
		)
	}

	return out, nil
}

// craft is the aircraft of the file of the name, nil for none.
func (h hangar) craft(name string) *craft {
	number, ok := strings.CutSuffix(name, aircraftExt)
	i, err := strconv.Atoi(number)

	if !ok || err != nil || i < 0 || i >= len(h) || h.file(i) != name {
		return nil
	}

	return h[i]
}

// file is the name of the i-th aircraft's file.
func (hangar) file(i int) string { return strconv.Itoa(i) + aircraftExt }

// hangarFile is an open file of a hangar.
type hangarFile struct {
	*bytes.Reader

	info hangarInfo
}

// Stat is the file's info.
func (f *hangarFile) Stat() (fs.FileInfo, error) { return f.info, nil }

// Close does nothing.
func (*hangarFile) Close() error { return nil }

// hangarInfo tells of a file of a hangar.
type hangarInfo struct {
	File  string
	Bytes int64
}

// Name is the file's name.
func (i hangarInfo) Name() string { return i.File }

// Size is its length in bytes.
func (i hangarInfo) Size() int64 { return i.Bytes }

// Mode is of a file to read.
func (hangarInfo) Mode() fs.FileMode {
	const readable = 0o444

	return readable
}

// ModTime is none.
func (hangarInfo) ModTime() time.Time { return time.Time{} }

// IsDir is false: it is a file.
func (hangarInfo) IsDir() bool { return false }

// Sys is nothing.
func (hangarInfo) Sys() any { return nil }

var _ fs.ReadDirFS = hangar(nil)
