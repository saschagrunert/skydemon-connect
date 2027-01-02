package webplan

import (
	"archive/zip"
	"bytes"
	"encoding/json/v2"
	"errors"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// A backup is one file of what the page keeps and SkyDemon may not have: a zip of
// the aircraft kept, each as the .aircraft file that SkyDemon opens, too, and of
// one file with what the pilot typed in. It has no flights, as SkyDemon has those,
// and no names of points, nor any sign-in.

const (
	// figuresFile is the file in it with the pilot's own figures.
	figuresFile = "figures.json"
	// backupVersion is that of a backup's form: a page that is older than it
	// doesn't read one of a later.
	backupVersion = 1
	// mostBackedUp is how many bytes of a backup's files are read in all: far more
	// than hundreds of aircraft have, as a small zip can hold more than a tablet has
	// room for.
	mostBackedUp = 16 << 20
)

// figures is what figuresFile has.
type figures struct {
	Version  int    `json:"version"`
	Saved    int64  `json:"saved"`
	Currency string `json:"currency"`
	Mine     Mine   `json:"mine"`
}

// backup answers backup.
func (p *Planner) backup(arg BackupArg) ( //nolint:gocritic // as all calls take theirs
	Backup, []byte, error,
) {
	arg.Mine.clean()

	has := figures{
		Version: backupVersion, Saved: arg.Saved, Currency: arg.Currency, Mine: arg.Mine,
	}

	text, err := json.Marshal(has)
	if err != nil {
		return Backup{}, nil, problem(ProblemInternal, err.Error())
	}

	files := []zipped{{Name: figuresFile, Data: text}}
	for _, c := range p.kept {
		files = append(files, zipped{Name: c.Stored, Data: c.file()})
	}

	data, err := zipOf(files, "")
	if err != nil {
		return Backup{}, nil, err
	}

	return p.inBackup(&has, p.kept), data, nil
}

// readBackup answers readBackup.
func (p *Planner) readBackup(_ None, data []byte) (Backup, error) {
	has, crafts, err := unpacked(data)
	if err != nil {
		return Backup{}, err
	}

	return p.inBackup(has, crafts), nil
}

// restoreBackup answers restoreBackup.
func (p *Planner) restoreBackup(_ None, data []byte) (Restored, error) {
	_, crafts, err := unpacked(data)
	if err != nil {
		return Restored{}, err
	}

	out := Restored{Aircraft: make([]string, 0, len(crafts))}

	for _, c := range crafts {
		p.store(c, p.storedAs(c))
		out.Aircraft = append(out.Aircraft, c.Head.ID)
	}

	return out, nil
}

// inBackup is what a backup of the figures and the aircraft holds.
func (p *Planner) inBackup(has *figures, crafts []*craft) Backup {
	out := Backup{
		Saved: has.Saved, Currency: has.Currency, Mine: has.Mine,
		Aircraft: make([]BackedUp, 0, len(crafts)),
	}

	for _, c := range crafts {
		one := BackedUp{
			Name: c.Head.Name, Registration: c.Head.Registration, Kept: KeptNo,
		}

		for _, o := range p.kept {
			switch {
			case bytes.Equal(o.file(), c.file()):
				one.Kept = KeptSame
			case same(o, c) && one.Kept == KeptNo:
				one.Kept = KeptOther
			}
		}

		out.Aircraft = append(out.Aircraft, one)
	}

	return out
}

// unpacked are the figures and the aircraft of a backup. An error is a
// problemError, of any other file ProblemNotSkyDemon's. What is no aircraft, e.g.
// what a computer adds to a zip made anew, is left out.
func unpacked(data []byte) (*figures, []*craft, error) {
	files, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, nil, problem(ProblemNotSkyDemon, "no zip")
	}

	out := unpacking{Has: nil, Crafts: nil, Left: mostBackedUp}

	for _, f := range files.File {
		err = out.take(f)
		if err != nil {
			return nil, nil, err
		}
	}

	if out.Has == nil {
		return nil, nil, problem(ProblemNotSkyDemon, "no backup")
	}

	return out.Has, out.Crafts, nil
}

// unpacking is what was read so far of a backup, and how many bytes may be.
type unpacking struct {
	Has    *figures
	Crafts []*craft
	Left   int64
}

// take reads a file of a backup, where it is one of its own.
func (u *unpacking) take(f *zip.File) error {
	name := f.Name[strings.LastIndex(f.Name, "/")+1:]
	isCraft := strings.HasSuffix(strings.ToLower(name), aircraftExt)

	if strings.HasPrefix(name, ".") || name != figuresFile && !isCraft {
		return nil
	}

	text, err := unzipped(f, u.Left)
	if err != nil {
		return err
	}

	u.Left -= int64(len(text))

	if !isCraft {
		u.Has, err = readFigures(text)

		return err
	}

	c, err := restored(text)
	if err != nil {
		return about(name, err)
	}

	u.Crafts = append(u.Crafts, c)

	return nil
}

// readFigures reads figuresFile.
func readFigures(text []byte) (*figures, error) {
	var has figures

	err := json.Unmarshal(text, &has)

	switch {
	case err != nil:
		return nil, problem(ProblemDamaged, err.Error())
	case has.Version != backupVersion:
		return nil, problem(ProblemDamaged, "a backup of another version")
	}

	has.Mine.clean()

	return &has, nil
}

// unzipped is the content of a file in a zip, of no more than one may have that
// is opened by itself, nor than is left.
func unzipped(f *zip.File, left int64) ([]byte, error) {
	in, err := f.Open()
	if err != nil {
		return nil, problem(ProblemDamaged, err.Error())
	}

	text, err := fileio.ReadAtMost(in, min(left, flightplan.MaxFile))

	switch {
	case errors.Is(err, fileio.ErrTooBig):
		return nil, problem(ProblemTooLarge, "")
	case err != nil:
		return nil, problem(ProblemDamaged, err.Error())
	}

	return text, nil
}
