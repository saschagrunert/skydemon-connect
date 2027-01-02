package main

import (
	"encoding/xml"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// kindFix is a waypoint of instrument flight.
const kindFix = "I"

// fixRE matches the ident of one: the others of DFS's waypoints, e.g. DF403 or
// RW25, are parts of procedures.
var fixRE = regexp.MustCompile(`^[A-Z]{5}$`)

// aixmPoint is a point of a data set of DFS's: the designator, the name and the
// position, in degrees with a space between, on the ground or above it.
type aixmPoint struct {
	Code  string `xml:"designator"`
	Name  string `xml:"name"`
	Flat  string `xml:"location>Point>pos"`
	Above string `xml:"location>ElevatedPoint>pos"`
}

// aixmMember is what a data set has one after the other, of which each is one of
// these or none.
type aixmMember struct {
	Waypoint *aixmPoint `xml:"DesignatedPoint>timeSlice>DesignatedPointTimeSlice"`
	VOR      *aixmPoint `xml:"VOR>timeSlice>VORTimeSlice"`
	NDB      *aixmPoint `xml:"NDB>timeSlice>NDBTimeSlice"`
	// Of airfields.xml and runways.xml, see dfsFields.
	Airfield  *aixmAirfield  `xml:"AirportHeliport>timeSlice>AirportHeliportTimeSlice"`
	Runway    *aixmRunway    `xml:"Runway"`
	Direction *aixmDirection `xml:"RunwayDirection"`
	Declared  *aixmDeclared  `xml:"RunwayCentrelinePoint>timeSlice>RunwayCentrelinePointTimeSlice"`
}

// fixesOf are DFS's waypoints of instrument flight in folder. Without the folder
// there are none.
func fixesOf(folder string) ([]place, error) {
	members, err := membersOf(filepath.Join(folder, "waypoints.xml"))
	if members == nil || err != nil {
		return nil, err
	}

	var out []place

	for i := range members {
		one, ok := members[i].Waypoint.place(kindFix)
		if !ok || !fixRE.MatchString(one.code) {
			continue
		}

		// ROMEO is a reporting point for VFR, which openAIP has as R.
		if _, isSpelled := ident.Spelled(one.code); isSpelled {
			continue
		}

		// The name is the code again, or how far it is from a DME.
		one.name = ""
		out = append(out, one)
	}

	if len(out) == 0 {
		return nil, fmt.Errorf("DFS's waypoints: %w", errNone)
	}

	return out, nil
}

// servedOf are DFS's radio aids in folder, all in service. Without the folder
// there are none.
func servedOf(folder string) (radioAids, error) {
	var out radioAids

	members, err := membersOf(filepath.Join(folder, "navaids.xml"))
	if members == nil || err != nil {
		return out, err
	}

	for i := range members {
		if one, ok := members[i].VOR.place(kindServed); ok {
			out.VORs = append(out.VORs, one)
		}

		if one, ok := members[i].NDB.place(kindServed); ok {
			out.NDBs = append(out.NDBs, one)
		}
	}

	if len(out.VORs) == 0 || len(out.NDBs) == 0 {
		return out, fmt.Errorf("DFS's radio aids: %w", errNone)
	}

	return out, nil
}

// readIfThere is the file at path, nil where there is none.
func readIfThere(path string) ([]byte, error) {
	data, err := fileio.ReadFileAtMost(path, maxList)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	return data, nil
}

// membersOf are those of the data set at path, nil where there is no file.
func membersOf(path string) ([]aixmMember, error) {
	data, err := readIfThere(path)
	if data == nil || err != nil {
		return nil, err
	}

	all := struct {
		Members []aixmMember `xml:"hasMember"`
	}{Members: []aixmMember{}}

	err = xml.Unmarshal(data, &all)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	return all.Members, nil
}

// place is a as the file has it, not ok for nil and without a code or a
// position.
func (a *aixmPoint) place(kind string) (place, bool) {
	if a == nil || !codeRE.MatchString(a.Code) {
		return place{}, false
	}

	north, east, _ := strings.Cut(strings.TrimSpace(a.Flat+a.Above), " ")
	lat, latErr := strconv.ParseFloat(north, degreesBits)
	lon, lonErr := strconv.ParseFloat(east, degreesBits)

	return place{
		kind: kind, code: a.Code, name: inSmall(prose.OneLineAll(a.Name)), lat: lat, lon: lon,
		elevation: "", ident: "", runways: "", country: "", radio: "", facts: "", hours: "",
		page: "", rank: 0, isVOR: false,
	}, latErr == nil && lonErr == nil && position.ValidLatLon(lat, lon)
}

// inSmall is a name that is all in capitals with only the first letter of each
// word as one, as OurAirports has it.
func inSmall(name string) string {
	before := ' '

	return strings.Map(func(r rune) rune {
		out := r
		if unicode.IsLetter(before) {
			out = unicode.ToLower(r)
		}

		before = r

		return out
	}, name)
}
