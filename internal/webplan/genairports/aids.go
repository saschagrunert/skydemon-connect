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
	// closed, and kindServed a VOR that openAIP has, too, which are in service:
	// nearly all of those in Europe are in the AIPs of open flightmaps. Of its
	// NDBs one in five isn't, so none is told to be.
	kindAid    = "V"
	kindServed = "N"
	// openAIP's types from a VOR to a DVORTAC: the lower ones are a DME, a TACAN
	// and an NDB.
	firstVOR = 3
	lastVOR  = 8
	// sameAidM is how near two radio aids of one ident are to be one, and
	// oneSiteM how near one is to what has taken its place.
	sameAidM = 2 * position.MetersPerNM
	oneSiteM = position.MetersPerNM / 2
)

// vorsOf are openAIP's VORs in folder. Without its list there are none.
func vorsOf(folder string) ([]place, error) {
	items, _, err := itemsOf[openaipItem](filepath.Join(folder, "navaids.json"))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}

	if err != nil {
		return nil, err
	}

	kept := make([]place, 0, len(items))

	for i := range items {
		one := &items[i]

		lat, lon, ok := one.at()
		if !ok || one.Type < firstVOR || one.Type > lastVOR || !codeRE.MatchString(one.Ident) {
			continue
		}

		kept = append(kept, place{
			kind: kindServed, code: one.Ident, name: prose.OneLineAll(one.Name), lat: lat, lon: lon,
			elevation: "", ident: "", runways: "", country: "", radio: "", rank: 0, isVOR: false,
		})
	}

	if len(kept) == 0 {
		return nil, fmt.Errorf("openAIP's VORs: %w", errNone)
	}

	return kept, nil
}

// withVORs is aids, OurAirports', with the VORs, openAIP's: one that both have is
// in service, and as OurAirports calls it, and where there is another one of
// openAIP's now, OurAirports' old VOR goes.
func withVORs(aids, vors []place) []place {
	byCode := map[string][]int{}
	for i := range aids {
		byCode[aids[i].code] = append(byCode[aids[i].code], i)
	}

	out := slices.Clone(aids)
	added := make([]place, 0, len(vors))

	for i := range vors {
		vor, isKnown := &vors[i], false

		for _, j := range byCode[vor.code] {
			if position.DistanceM(vor.lat, vor.lon, aids[j].lat, aids[j].lon) <= sameAidM {
				out[j].kind, isKnown = kindServed, true
			}
		}

		if !isKnown {
			added = append(added, *vor)
		}
	}

	out = slices.DeleteFunc(out, func(old place) bool {
		return old.kind == kindAid && old.isVOR && slices.ContainsFunc(vors, func(vor place) bool {
			return position.LatDistanceM(old.lat, vor.lat) <= oneSiteM &&
				position.DistanceM(old.lat, old.lon, vor.lat, vor.lon) <= oneSiteM
		})
	})

	return slices.Concat(out, added)
}
