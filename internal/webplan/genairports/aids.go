package main

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

const (
	// kindAid is a radio aid of OurAirports', of which many have long been
	// closed, and kindServed one in service: DFS's, and openAIP's VORs, as nearly
	// all of those in Europe are in the AIPs of open flightmaps. Of openAIP's NDBs
	// one in five isn't, so none is told to be: they are kindAid.
	kindAid    = "V"
	kindServed = "N"
	// openAIP's types of an NDB, and from a VOR to a DVORTAC: the lower ones are a
	// DME and a TACAN.
	typeNDB  = 2
	firstVOR = 3
	lastVOR  = 8
	// sameAidM is how near two radio aids of one ident are to be one, and
	// oneSiteM how near one is to what has taken its place.
	sameAidM = 2 * position.MetersPerNM
	oneSiteM = position.MetersPerNM / 2
)

// radioAids are those of another list than OurAirports', by what withAids makes
// of them.
type radioAids struct{ VORs, NDBs []place }

// aidsOf are openAIP's radio aids in folder. Without its list there are none.
func aidsOf(folder string) (radioAids, error) {
	var out radioAids

	items, _, err := itemsOf[openaipItem](filepath.Join(folder, "navaids.json"))
	if errors.Is(err, fs.ErrNotExist) {
		return out, nil
	}

	if err != nil {
		return out, err
	}

	for i := range items {
		one := &items[i]

		lat, lon, ok := one.at()
		if !ok || !codeRE.MatchString(one.Ident) {
			continue
		}

		aid := place{
			kind: kindServed, code: one.Ident, name: prose.OneLineAll(one.Name), lat: lat, lon: lon,
			elevation: "", ident: "", runways: "", country: "", radio: "", facts: "",
			hours: "", page: "", rank: 0, isVOR: false,
		}

		switch {
		case one.Type == typeNDB:
			aid.kind = kindAid
			out.NDBs = append(out.NDBs, aid)
		case one.Type >= firstVOR && one.Type <= lastVOR:
			out.VORs = append(out.VORs, aid)
		}
	}

	if len(out.VORs) == 0 {
		return out, fmt.Errorf("openAIP's VORs: %w", errNone)
	}

	return out, nil
}

// withMore is aids, OurAirports', with more, openAIP's, and DFS's, and DFS's
// waypoints of instrument flight.
func (l *lists) withMore(aids []place, more radioAids) ([]place, []place, error) {
	served, err := servedOf(l.DFS)
	if err != nil {
		return nil, nil, err
	}

	fixes, err := fixesOf(l.DFS)

	return withAids(withAids(aids, more), served), fixes, err
}

// withAids is aids, OurAirports', with more: one that both have is in service if
// it is there, and as OurAirports calls it, and where there is another VOR of
// more's now, OurAirports' old VOR goes.
func withAids(aids []place, more radioAids) []place {
	kept := slices.DeleteFunc(slices.Clone(aids), func(old place) bool {
		return old.kind == kindAid && old.isVOR &&
			slices.ContainsFunc(more.VORs, func(vor place) bool {
				return position.LatDistanceM(old.lat, vor.lat) <= oneSiteM &&
					old.code != vor.code &&
					position.DistanceM(old.lat, old.lon, vor.lat, vor.lon) <= oneSiteM
			})
	})

	return joined(joined(kept, more.VORs), more.NDBs)
}

// joined is aids, which it may change, with more: those that aids has already
// are only told to be in service if more says so.
func joined(aids, more []place) []place {
	byCode := map[string][]int{}
	for i := range aids {
		byCode[aids[i].code] = append(byCode[aids[i].code], i)
	}

	for i := range more {
		one, isKnown := &more[i], false

		for _, j := range byCode[one.code] {
			if position.DistanceM(one.lat, one.lon, aids[j].lat, aids[j].lon) > sameAidM {
				continue
			}

			isKnown = true

			if one.kind == kindServed {
				aids[j].kind = kindServed
			}
		}

		if !isKnown {
			aids = append(aids, *one)
		}
	}

	return aids
}
