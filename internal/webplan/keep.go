package webplan

import (
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// keep answers keep.
func (p *Planner) keep(arg AircraftArg) (Kept, []byte, error) {
	c, err := p.craftOf(arg.Aircraft)
	if err != nil {
		return Kept{}, nil, err
	}

	kept := *c
	kept.Head.File = nil
	kept.Data = c.file()

	p.store(&kept, p.storedAs(&kept))

	return Kept{Aircraft: kept.Head, Name: kept.Stored, List: p.listing()}, kept.Data, nil
}

// restore answers restore.
func (p *Planner) restore(arg RestoreArg, data []byte) (Kept, error) {
	c, err := restored(data)
	if err != nil {
		return Kept{}, about(arg.Name, err)
	}

	p.store(c, arg.Name)

	return Kept{Aircraft: c.Head, Name: c.Stored, List: p.listing()}, nil
}

// restored is the aircraft of data, as keep gave it.
func restored(data []byte) (*craft, error) {
	kind, err := fileKind(data)
	if err != nil {
		return nil, err
	}

	if kind != FileAircraft {
		return nil, problem(ProblemNotSkyDemon, "no aircraft")
	}

	return readCraft(data)
}

// store keeps c under the name, in the place of the version of it kept
// before, see same.
func (p *Planner) store(c *craft, name string) {
	c.Stored = name

	i := slices.IndexFunc(p.kept, func(o *craft) bool { return same(o, c) })
	if i < 0 {
		p.kept = append(p.kept, c)
	} else {
		p.kept[i] = c
	}

	p.regroup()
}

// storedAs is the name to store c under: that of the version kept before,
// else the one SkyDemon would give its file, with a number where another
// aircraft has it already, e.g. one whose name differs in a character no
// file's name can have.
func (p *Planner) storedAs(c *craft) string {
	taken := map[string]bool{}

	for _, o := range p.kept {
		if same(o, c) {
			return o.Stored
		}

		taken[o.Stored] = true
	}

	last := ""
	if c.Head.Registration != "" {
		last = "(" + c.Head.Registration + ")"
	}

	name := fileName(c.Head.Name, last, aircraftExt)

	for n := 2; taken[name]; n++ {
		name = fileName(c.Head.Name, strings.TrimSpace(last+" "+strconv.Itoa(n)), aircraftExt)
	}

	return name
}

// file is c's .aircraft file: the pilot's, byte for byte, or made of the
// element a route holds, as SkyDemon writes one, with a byte order mark.
func (c *craft) file() []byte {
	if c.Data != nil {
		return c.Data
	}

	return slices.Concat(
		[]byte(charset.UTF8BOM+`<?xml version="1.0" encoding="utf-8"?>`+"\r\n"),
		c.XML,
	)
}

// forget answers forget.
func (p *Planner) forget(arg AircraftArg) (Listing, error) {
	i := slices.IndexFunc(p.kept, func(c *craft) bool { return c.Head.ID == arg.Aircraft })
	if i < 0 {
		return Listing{}, problem(ProblemGone, "kept aircraft "+arg.Aircraft)
	}

	p.kept = slices.Delete(p.kept, i, i+1)
	p.regroup()

	return p.listing(), nil
}

// markKept notes in the head of each aircraft whether it is kept.
func (p *Planner) markKept() {
	for _, c := range p.kept {
		c.Head.Kept = KeptSame
	}

	for _, f := range p.files {
		if f.Craft == nil {
			continue
		}

		f.Craft.Head.Kept = KeptNo

		for _, c := range p.kept {
			switch {
			case c.Head.ID == f.Craft.Head.ID:
				f.Craft.Head.Kept = KeptSame
			case same(c, f.Craft):
				f.Craft.Head.Kept = KeptOther
			}
		}
	}
}
