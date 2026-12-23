package simbriefimport

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"path/filepath"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// notes are what a noteFile holds: see airframesRecord and seenRecord.
type notes[T any] interface {
	// merged is what the file held, read, with noted, noted before.
	merged(noted T) T
	// about is the file's name, and what the log calls its notes.
	about() (name, what string)
}

// noteFile is a file of notes in the app's folder, dir, and what it
// holds. The file is read once, as it is first needed, and
// written whole at each change, see use. Its zero value is ready.
//
// Where the file is there but can't be read now, e.g. as another program
// holds it for more than a moment, what is noted meanwhile is kept, and
// merged with what the file holds once it can be read; until then the
// file isn't written, so that one unreadable for a while isn't replaced
// by what was noted since. A file that is none, corrupt, too big or a
// folder is noted anew: logged, and replaced by the next change. Without
// dir, nothing is read nor written.
//
// Each change replaces the record's slice rather than change it in place,
// as use hands out the record as it is.
type noteFile[T notes[T]] struct {
	mu sync.Mutex
	v  T
	// read: the file was read, or is none; dirty: v holds what the file
	// doesn't, noted before it was read, or not written since.
	read, dirty bool
	// failed: the last write did, logged once.
	failed bool
	// unread is why the file can't be read now, "" for read, logged as it
	// changes.
	unread report.Changes
}

// use returns what is noted: what the file holds, see readLocked, and
// what was noted since, also while the file can't be read now. noting,
// unless nil, is called with it first, and changes it, or reports that it
// didn't. What the file doesn't hold is written once it was read, also
// what wasn't before, e.g. as a write failed.
//
//nolint:ireturn // T is a file's record, not an interface
func (r *noteFile[T]) use(dir string, l *log.Logger, noting func(*T) bool) T {
	r.mu.Lock()
	defer r.mu.Unlock()

	r.readLocked(dir, l)

	if noting != nil && noting(&r.v) {
		r.dirty = true
	}

	if r.read && r.dirty && dir != "" {
		r.writeLocked(dir, l)
	}

	return r.v
}

// flush writes what was noted but not written, e.g. while the file
// couldn't be read, if it can be now: as the app ends.
func (r *noteFile[T]) flush(dir string, l *log.Logger) {
	r.mu.Lock()
	dirty := r.dirty
	r.mu.Unlock()

	if dirty {
		r.use(dir, l, nil)
	}
}

// readLocked reads the file once, merging what it holds with what was
// noted: nothing without the file, as at the first start, nor without
// dir, or for one that is none, corrupt, too big or a folder, which l
// logs, noted anew. Where the file is there but can't be read now, also
// when tried again for about a second, as another program may hold it for
// a moment, l logs that, once while it is the same, and it is read again
// next time; once it is read after that, l logs that too.
func (r *noteFile[T]) readLocked(dir string, l *log.Logger) {
	if r.read {
		return
	}

	_, what := r.v.about()

	file, err := readNotes[T](dir, l)
	if err != nil {
		if r.unread.Changed(err.Error()) {
			l.Printf("simbrief: %s can't be read now, those noted are kept until they can: %v",
				what, err)
		}

		return
	}

	if r.unread.Changed("") {
		l.Printf("simbrief: %s can be read again, with those noted meanwhile", what)
	}

	r.v, r.read = file.merged(r.v), true
}

// isRead reports whether the file was read, or is none.
func (r *noteFile[T]) isRead() bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.read
}

// readNotes is what T's file in dir holds, see noteFile.readLocked: none
// without the file or dir, or for one that is none, which l logs; the
// error is why it can't be read now.
//
//nolint:ireturn // T is a file's record, not an interface
func readNotes[T notes[T]](dir string, l *log.Logger) (T, error) {
	var file, none T

	if dir == "" {
		return file, nil
	}

	name, what := none.about()
	path := filepath.Join(dir, name)
	text, err := userfolders.ReadAppFile(path)

	switch {
	case err == nil:
		err = json.Unmarshal([]byte(text), &file)
	case errors.Is(err, fs.ErrNotExist):
		return file, nil
	case !errors.Is(err, fileio.ErrTooBig) && fileio.IsFolder(path) != nil:
		return file, err //nolint:wrapcheck // the read's, which names the file
	}

	if err != nil {
		l.Printf("simbrief: %s can't be read, so %s are noted anew: %v", path, what, err)

		return none, nil
	}

	return file, nil
}

// writeLocked writes what is noted into the file in dir, l logging why it
// can't, once until it can, so that it is written at the next use.
func (r *noteFile[T]) writeLocked(dir string, l *log.Logger) {
	name, what := r.v.about()

	b, err := json.Marshal(r.v)
	if err == nil {
		err = userfolders.WriteAppFile(dir, name, string(b)+"\r\n")
	}

	if err != nil && !r.failed {
		l.Printf("simbrief: couldn't note %s: %v", what, err)
	}

	r.failed, r.dirty = err != nil, err != nil
}
