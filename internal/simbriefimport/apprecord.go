package simbriefimport

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"path/filepath"
	"slices"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// appRecord is what the app notes in a small JSON file of its own in its
// folder, dir, a T, see recordData: SimBrief's plan seen last, see
// seenPlans, or the pilot's airframes, see Airframes. The file is read
// once, as it is first needed, see load, and written whole at each
// change, see change. Its zero value is ready.
//
// Where the file is there but can't be read now, e.g. as another program
// holds it for more than a moment, what is noted meanwhile is kept, and
// merged with what the file holds once it can be read; until then the
// file isn't written, so that one unreadable for a while isn't replaced
// by what was noted since. A file that is none, corrupt, too big or a
// folder is noted anew: logged, and replaced by the next change. Without
// dir, nothing is read nor written.
//
// Each change replaces a slice of T rather than change it in place, as
// get hands out T as it is.
type appRecord[T recordData[T]] struct {
	// writing is held while the file is written, so that the last
	// written holds what was noted last: each writes what mu holds as it
	// starts.
	writing sync.Mutex

	mu sync.Mutex
	v  T
	// read: the file was read, or is none; dirty: v holds what the file
	// doesn't, noted before it was read, or not written since; changes
	// counts what was noted, so that a write of v as it was before
	// another change doesn't count as written.
	read, dirty bool
	changes     int
	// unread is why the file can't be read now, "" for read, logged as it
	// changes.
	unread report.Changes
	// again are the changes to make again once the file is read, see
	// changeAgain: the newest maxAgain.
	again []func(*T) bool
}

// maxAgain is how many changes are kept to make again once the file is
// read, see changeAgain: one per import while the file can't be read,
// far more than are made meanwhile, but not without end.
const maxAgain = 100

// recordData is what an appRecord keeps, as its file holds it.
type recordData[T any] interface {
	// merged is what is kept of it, the file's, read, and of what was
	// noted before, noted, the newer.
	merged(noted T) T
	// about tells of its file.
	about() recordAbout
}

// recordAbout is an appRecord's file's name, and the log's texts of it:
// why it can't be read now, of the error; that it can be read again
// after that; that it can't be read and is noted anew, of its path and
// why; and why it couldn't be written, of the error.
type recordAbout struct {
	name, unread, again, anew, failed string
}

// get is what is noted: what the file holds, see load, and what was
// noted since, also while the file can't be read now.
//
//nolint:ireturn // T is the record's data, not an interface
func (r *appRecord[T]) get(dir string, l *log.Logger) T {
	r.load(dir, l)

	r.mu.Lock()
	defer r.mu.Unlock()

	return r.v
}

// isRead reports whether the file was read, see load.
func (r *appRecord[T]) isRead() bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.read
}

// load reads the file once, and reports whether it was, see readIn: as
// it reads it, it writes what was noted while it couldn't be.
func (r *appRecord[T]) load(dir string, l *log.Logger) bool {
	if r.isRead() {
		return true
	}

	if !r.readIn(dir, l) {
		return false
	}

	if r.isDirty() {
		r.save(dir, l)
	}

	return true
}

// flush writes what was noted but not written, e.g. while the file
// couldn't be read, if it can be now: as the app ends.
func (r *appRecord[T]) flush(dir string, l *log.Logger) {
	if r.isDirty() && r.readIn(dir, l) && r.isDirty() {
		r.save(dir, l)
	}
}

// isDirty reports whether something noted isn't written.
func (r *appRecord[T]) isDirty() bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.dirty
}

// change calls noting with what is noted, under the lock, which changes
// it, or reports that it didn't, and writes it, see save: once the file
// was read, else with what the file holds once it can be, see load. What
// wasn't written before, e.g. as a write failed, is written now too.
func (r *appRecord[T]) change(dir string, l *log.Logger, noting func(*T) bool) {
	r.changeAgain(dir, l, noting, nil)
}

// changeAgain is change, but while the file can't be read, again, unless
// nil, is called too once it is, see readIn, with what the file holds
// only, not what was noted meanwhile: for a change that drops what the
// file may hold, e.g. a route sent, which noting, of what was noted
// meanwhile only, can't drop then, while what was noted after it stays.
// Of more than maxAgain such, the oldest is dropped.
func (r *appRecord[T]) changeAgain(dir string, l *log.Logger, noting, again func(*T) bool) {
	r.readIn(dir, l)

	r.mu.Lock()

	if noting(&r.v) {
		r.dirty = true
		r.changes++
	}

	// Written with the file once it is read, see load and flush.
	if !r.read && again != nil {
		if len(r.again) == maxAgain {
			r.again = slices.Delete(r.again, 0, 1)
		}

		r.again = append(r.again, again)
		r.dirty = true
		r.changes++
	}

	write := r.read && r.dirty
	r.mu.Unlock()

	if write {
		r.save(dir, l)
	}
}

// readIn reads the file once, making the changes of changeAgain again on
// what it holds, and merging that with what was noted, and reports
// whether it was: nothing without the file, as at the first start, nor
// without dir, or for one that is none, corrupt, too big or a folder,
// which l logs, noted anew. Where the file is there but can't be read
// now, also when tried again for about a second, as another program may
// hold it for a moment, l logs that, once while it is the same, and it
// is read again next time; once it is read after that, l logs that too.
func (r *appRecord[T]) readIn(dir string, l *log.Logger) bool {
	if r.isRead() {
		return true
	}

	// The texts are of T, not of r.v, which change writes under mu.
	var zero T

	file, err := readRecordFile[T](dir, l)
	if err != nil {
		if r.unread.Changed(err.Error()) {
			l.Printf(zero.about().unread, err)
		}

		return false
	}

	if r.unread.Changed("") {
		l.Print(zero.about().again)
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	// Another read it meanwhile.
	if !r.read {
		// Of the file's only: what was noted meanwhile, e.g. a route sent
		// after an import by hand, is newer than the change.
		for _, again := range r.again {
			if again(&file) {
				r.dirty = true
				r.changes++
			}
		}

		r.v, r.read, r.again = file.merged(r.v), true, nil
	}

	return true
}

// readRecordFile is what the file of a T in dir holds, see
// appRecord.readIn: none without the file or dir, or for one that is
// none, which l logs; the error is why it can't be read now.
//
//nolint:ireturn // T is the record's data, not an interface
func readRecordFile[T recordData[T]](dir string, l *log.Logger) (T, error) {
	var file T

	if dir == "" {
		return file, nil
	}

	path := filepath.Join(dir, file.about().name)
	text, err := userfolders.ReadAppFileWhileInUse(path, userfolders.MaxAppFile)

	switch {
	case err == nil:
		err = json.Unmarshal([]byte(text), &file)
	case errors.Is(err, fs.ErrNotExist):
		return file, nil
	case !errors.Is(err, fileio.ErrTooBig) && fileio.IsFolder(path) != nil:
		return file, err //nolint:wrapcheck // the read's, which names the file
	}

	if err != nil {
		l.Printf(file.about().anew, path, err)

		var none T

		return none, nil
	}

	return file, nil
}

// save writes what is noted into the file in dir, unless "", l logging
// why it can't, so that it is written at the next change.
func (r *appRecord[T]) save(dir string, l *log.Logger) {
	if dir == "" {
		return
	}

	r.writing.Lock()
	defer r.writing.Unlock()

	r.mu.Lock()
	b, err := json.Marshal(r.v)
	changes, about := r.changes, r.v.about()
	r.mu.Unlock()

	if err == nil {
		err = userfolders.WriteAppFile(dir, about.name, string(b)+"\r\n")
	}

	if err != nil {
		l.Printf(about.failed, err)

		return
	}

	r.mu.Lock()
	// Those noted meanwhile are written by their own save.
	if r.changes == changes {
		r.dirty = false
	}
	r.mu.Unlock()
}
