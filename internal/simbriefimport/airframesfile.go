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

// airframesFile is AirframesFile in the app's folder, dir, and what it
// holds, see Airframes. The file is read once, as it is first needed, see
// load, and written whole at each change, see change. Its zero value is
// ready.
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
// as get hands out the record as it is.
type airframesFile struct {
	// writing is held while the file is written, so that the last
	// written holds what was noted last: each writes what mu holds as it
	// starts.
	writing sync.Mutex

	mu sync.Mutex
	v  airframesRecord
	// read: the file was read, or is none; dirty: v holds what the file
	// doesn't, noted before it was read, or not written since; changes
	// counts what was noted, so that a write of v as it was before
	// another change doesn't count as written.
	read, dirty bool
	changes     int
	// unread is why the file can't be read now, "" for read, logged as it
	// changes.
	unread report.Changes
}

// get is what is noted: what the file holds, see load, and what was
// noted since, also while the file can't be read now.
func (r *airframesFile) get(dir string, l *log.Logger) airframesRecord {
	r.load(dir, l)

	r.mu.Lock()
	defer r.mu.Unlock()

	return r.v
}

// isRead reports whether the file was read, see load.
func (r *airframesFile) isRead() bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.read
}

// load reads the file once, see readIn: as it reads it, it writes what
// was noted while it couldn't be.
func (r *airframesFile) load(dir string, l *log.Logger) {
	if !r.isRead() && r.readIn(dir, l) && r.isDirty() {
		r.save(dir, l)
	}
}

// flush writes what was noted but not written, e.g. while the file
// couldn't be read, if it can be now: as the app ends.
func (r *airframesFile) flush(dir string, l *log.Logger) {
	if r.isDirty() && r.readIn(dir, l) && r.isDirty() {
		r.save(dir, l)
	}
}

// isDirty reports whether something noted isn't written.
func (r *airframesFile) isDirty() bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.dirty
}

// change calls noting with what is noted, under the lock, which changes
// it, or reports that it didn't, and writes it, see save: once the file
// was read, else with what the file holds once it can be, see load. What
// wasn't written before, e.g. as a write failed, is written now too.
func (r *airframesFile) change(dir string, l *log.Logger, noting func(*airframesRecord) bool) {
	r.readIn(dir, l)

	r.mu.Lock()

	if noting(&r.v) {
		r.dirty = true
		r.changes++
	}

	write := r.read && r.dirty
	r.mu.Unlock()

	if write {
		r.save(dir, l)
	}
}

// readIn reads the file once, merging what it holds with what was noted,
// and reports whether it was: nothing without the file, as at the first
// start, nor without dir, or for one that is none, corrupt, too big or a
// folder, which l logs, noted anew. Where the file is there but can't be read
// now, also when tried again for about a second, as another program may
// hold it for a moment, l logs that, once while it is the same, and it
// is read again next time; once it is read after that, l logs that too.
func (r *airframesFile) readIn(dir string, l *log.Logger) bool {
	if r.isRead() {
		return true
	}

	file, err := readAirframesFile(dir, l)
	if err != nil {
		if r.unread.Changed(err.Error()) {
			l.Printf("simbrief: the SimBrief airframes can't be read now, those noted are "+
				"kept until they can: %v", err)
		}

		return false
	}

	if r.unread.Changed("") {
		l.Print("simbrief: the SimBrief airframes can be read again, with those noted meanwhile")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	// Another read it meanwhile.
	if !r.read {
		r.v, r.read = file.merged(r.v), true
	}

	return true
}

// readAirframesFile is what AirframesFile in dir holds, see
// airframesFile.readIn: none without the file or dir, or for one that is
// none, which l logs; the error is why it can't be read now.
func readAirframesFile(dir string, l *log.Logger) (airframesRecord, error) {
	var file airframesRecord

	if dir == "" {
		return file, nil
	}

	path := filepath.Join(dir, AirframesFile)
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
		l.Printf("simbrief: %s can't be read, so the SimBrief airframes are noted anew: %v",
			path, err)

		return airframesRecord{}, nil
	}

	return file, nil
}

// save writes what is noted into the file in dir, unless "", l logging
// why it can't, so that it is written at the next change.
func (r *airframesFile) save(dir string, l *log.Logger) {
	if dir == "" {
		return
	}

	r.writing.Lock()
	defer r.writing.Unlock()

	r.mu.Lock()
	b, err := json.Marshal(r.v)
	changes := r.changes
	r.mu.Unlock()

	if err == nil {
		err = userfolders.WriteAppFile(dir, AirframesFile, string(b)+"\r\n")
	}

	if err != nil {
		l.Printf("simbrief: couldn't note the SimBrief airframe: %v", err)

		return
	}

	r.mu.Lock()
	// Those noted meanwhile are written by their own save.
	if r.changes == changes {
		r.dirty = false
	}
	r.mu.Unlock()
}
