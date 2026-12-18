package fileio

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	// leftoverAge is how old a new file of Write's must be to count as
	// left over, e.g. by a crash between its write and its rename: a
	// write's takes seconds, also one of a large file, so one this old
	// is no write going on, e.g. another SkyDemonConnect's.
	leftoverAge = time.Hour
	// maxTempDigits is the most digits of os.CreateTemp's random number,
	// of a uint32, see MaxTempSuffix.
	maxTempDigits = len("4294967295")
)

// leftovers removes the new files of Write's left over beside the files
// written, see temp: one for the app, as its folders are.
var leftovers = newSweeper(leftoverAge, time.Now) //nolint:gochecknoglobals // see above

// sweeper removes the new files of Write's left over in a folder, e.g. by
// a crash between a write and its rename, which nothing else removes in
// the folders of other programs: MSFS's exe.xml's, SkyDemon's routes', the
// GTN's, also those of a Held folder's writes, see Held.sweep, which list
// and remove through the folder held. Each folder is listed once, as the
// first file is written in it, so that writing a file again and again,
// e.g. ahead.json, lists none again; a file left over of a name is
// removed as that name is first written, and only then: a file of
// another program that happens to be named alike, or another file's left
// over, is left alone. A new file of this app's is made after its folder
// was listed, and so is never taken for one left over, also one
// WriteDated dates back.
type sweeper struct {
	// age is leftoverAge, now time.Now, a test's.
	age time.Duration
	now func() time.Time

	mu   sync.Mutex
	dirs map[string]*sweptDir
}

// sweptDir is a folder of sweeper's: once lists it, into left, by the
// name of the file each was written for, e.g. ahead.json, the names of
// the new files left over of it, until they are removed.
type sweptDir struct {
	once sync.Once
	left map[string][]string
}

// newSweeper returns a sweeper of new files older than age, by now.
func newSweeper(age time.Duration, now func() time.Time) *sweeper {
	return &sweeper{age: age, now: now, dirs: map[string]*sweptDir{}}
}

// sweep removes the new files of Write's left over of path, which is about
// to be written, listing its folder first if it is the first written in
// it. A file that can't be removed, e.g. one a virus scanner still has
// open, is left: the write goes on, as no other program reads it.
func (s *sweeper) sweep(path string) {
	dir, name := filepath.Split(path)

	from := dir
	if from == "" {
		from = "."
	}

	open := func() (*os.File, error) { return os.Open(from) }
	lstat := func(tmp string) (fs.FileInfo, error) {
		return os.Lstat(filepath.Join(from, tmp))
	}

	for _, tmp := range s.take(dir, name, open, lstat) {
		_ = os.Remove(filepath.Join(dir, tmp))
	}
}

// take is the names of the new files of Write's left over of name in
// dir, the folder's path, which the caller removes, listing the folder
// first if it is the first written in it: opened by open, its files
// looked at by lstat, by their names.
func (s *sweeper) take(
	dir, name string,
	open func() (*os.File, error),
	lstat func(string) (fs.FileInfo, error),
) []string {
	s.mu.Lock()

	d := s.dirs[dir]
	if d == nil {
		d = &sweptDir{}
		s.dirs[dir] = d
	}

	s.mu.Unlock()

	d.once.Do(func() { d.left = s.list(open, lstat) })

	s.mu.Lock()
	defer s.mu.Unlock()

	left := d.left[name]
	delete(d.left, name)

	return left
}

// list is the new files of Write's in the folder open opens older than
// s.age, by the name of the file each was written for; none for a folder
// that can't be read, e.g. one not made yet.
func (s *sweeper) list(
	open func() (*os.File, error),
	lstat func(string) (fs.FileInfo, error),
) map[string][]string {
	f, err := open()
	if err != nil {
		return nil
	}

	names, err := f.Readdirnames(-1)
	_ = f.Close()

	if err != nil {
		return nil
	}

	left := map[string][]string{}

	for _, tmp := range names {
		name, ok := tempOf(tmp)
		if !ok {
			continue
		}

		info, err := lstat(tmp)
		if err == nil && IsFile(info.Mode()) && s.now().Sub(info.ModTime()) > s.age {
			left[name] = append(left[name], tmp)
		}
	}

	return left
}

// tempOf is the name of the file that tmp, a file's name, is a new file
// of Write's of, see temp: false for any other name, e.g. a .tmp file of
// another program's not named so.
func tempOf(tmp string) (string, bool) {
	rest, ok := strings.CutSuffix(tmp, tempExt)
	i := strings.LastIndexByte(rest, '.')

	if !ok || i <= 0 || len(rest)-i-1 > maxTempDigits {
		return "", false
	}

	digits := rest[i+1:]
	if digits == "" ||
		strings.ContainsFunc(digits, func(r rune) bool { return r < '0' || r > '9' }) {
		return "", false
	}

	return rest[:i], true
}
