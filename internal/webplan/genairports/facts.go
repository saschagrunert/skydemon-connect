package main

import (
	"cmp"
	"encoding/json/v2"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// metresOf are openAIP's of a length, which are always metres.
type metresOf struct {
	Value float64 `json:"value"`
}

// openaipRunway is one of an airport's in a direction as openAIP has it.
type openaipRunway struct {
	Name string `json:"designator"`
	// Operations is 0 for one in use.
	Operations int `json:"operations"`
	// Turn is which way aircraft turn after takeoff and to land, nil for not
	// said: 0 is right, and 1 left. 2 is both, which nearly all in Europe have,
	// also where the AIP has a side.
	Turn      *int  `json:"turnDirection"`
	Lights    []int `json:"lightingSystem"`
	Dimension struct {
		Length metresOf `json:"length"`
	} `json:"dimension"`
	Declared struct {
		Takeoff metresOf `json:"tora"`
		Landing metresOf `json:"lda"`
	} `json:"declaredDistance"`
}

// openaipServices are what an airport has.
type openaipServices struct {
	Fuel []int `json:"fuelTypes"`
	// Launches are how gliders get into the air there.
	Launches []int `json:"gliderTowing"`
}

// openaipField is what openAIP has of an airport but its codes and frequencies.
type openaipField struct {
	PPR, Skydive, WinchOnly bool
	Services                openaipServices
	Runways                 []openaipRunway
}

// field is that of i. What isn't as expected is left out, as it is no reason to
// go without the frequencies, and of no airport there is nothing.
func (i *openaipItem) field() *openaipField {
	if i == nil {
		i = &openaipItem{}
	}

	out := &openaipField{
		PPR: i.PPR, Skydive: i.Skydive, WinchOnly: i.WinchOnly,
		Services: openaipServices{Fuel: nil, Launches: nil}, Runways: nil,
	}

	if json.Unmarshal(i.Services, &out.Services) != nil {
		out.Services = openaipServices{Fuel: nil, Launches: nil}
	}

	if json.Unmarshal(i.Runways, &out.Runways) != nil {
		out.Runways = nil
	}

	out.Runways = slices.DeleteFunc(out.Runways, func(one openaipRunway) bool {
		return one.Operations != 0
	})

	return out
}

// The words of an airfield's facts in the file, see webplan's factsOf.
const (
	factPPR     = "P"
	factSkydive = "S"
	factWinch   = "W"
	factFuel    = "F"
	factLit     = "L"
	factRight   = "R"
	factTakeoff = "T"
	factLanding = "N"
)

// The countries that are told apart: of germany's airfields DFS knows more, and
// for america's openAIP has Super Plus, which nobody there sells, where they
// have avgas.
const (
	germany = "DE"
	america = "US"
)

// The numbers of openAIP's: of Super Plus and avgas, of the last of its kinds of
// fuel, and of winches among its launches.
const (
	superPlus = 0
	avgas     = 1
	lastFuel  = 6
	byWinch   = 1
)

// fuels are the numbers of those that s has in a country, as the file has them,
// "" for none.
func (s *openaipServices) fuels(country string) string {
	var kinds []int

	for _, kind := range s.Fuel {
		if kind == superPlus && country == america {
			kind = avgas
		}

		if kind >= 0 && kind <= lastFuel {
			kinds = append(kinds, kind)
		}
	}

	slices.Sort(kinds)

	var out strings.Builder
	for _, kind := range slices.Compact(kinds) {
		_, _ = out.WriteString(strconv.Itoa(kind))
	}

	return out.String()
}

// factsText are an airport's facts as the file has them, without the declared
// distances, in a country and for the runways whose ends are of these names.
func (f *openaipField) factsText(country string, names []string) []string {
	var out []string

	for word, isSo := range map[string]bool{
		factPPR:     f.PPR,
		factSkydive: f.Skydive,
		factWinch:   f.WinchOnly || slices.Contains(f.Services.Launches, byWinch),
		factLit: slices.ContainsFunc(f.Runways, func(one openaipRunway) bool {
			return len(one.Lights) > 0
		}),
	} {
		if isSo {
			out = append(out, word)
		}
	}

	if fuel := f.Services.fuels(country); fuel != "" {
		out = append(out, factFuel+fuel)
	}

	for _, one := range f.Runways {
		if one.Turn != nil && *one.Turn == 0 && slices.Contains(names, one.Name) {
			out = append(out, factRight+one.Name)
		}
	}

	return out
}

// declaredOf is what openAIP has declared of a runway at its end of the name, as
// some airports have two of one: that of the same length, more or less.
func (f *openaipField) declaredOf(own *runway, name string) declared {
	// alike is by how much of it a length may be off, and least how much of it
	// is declared but by a slip.
	const alike, least = 0.1, 0.5

	long := float64(own.lengthM)

	for _, one := range f.Runways {
		if one.Name != name || math.Abs(one.Dimension.Length.Value-long) > alike*long {
			continue
		}

		sane := func(of metresOf) int {
			if of.Value < least*long {
				return 0
			}

			return int(math.Round(min(of.Value, long)))
		}

		return declared{
			Takeoff: sane(one.Declared.Takeoff), Landing: sane(one.Declared.Landing),
		}
	}

	return declared{Takeoff: 0, Landing: 0}
}

// knownFields are how many airfields got what.
type knownFields struct{ Facts, Hours, Pages, Shorter int }

// told is what to tell of k.
func (k *knownFields) told() string {
	return fmt.Sprintf("%d airfields with facts, %d with hours, %d with a page of the AIP and "+
		"%d with less runway declared than it has", k.Facts, k.Hours, k.Pages, k.Shorter)
}

// withFacts gives the airfields what openAIP knows of the one of the same code
// there, see withRadio, whether OurAirports has lights there, and DFS's hours, pages
// and declared distances.
func withFacts(
	fields []place, runways []runway, airports []openaipItem, german map[string]*dfsField,
) knownFields {
	var out knownFields

	byIdent := map[string][]runway{}
	for _, one := range runways {
		byIdent[one.ident] = append(byIdent[one.ident], one)
	}

	byCode := byCodes(airports)

	for i := range fields {
		one := &fields[i]
		own := byIdent[one.ident]

		// Elsewhere a local code may be the same.
		var theirs *dfsField
		if one.country == germany {
			theirs = german[one.code]
		}

		if theirs != nil {
			one.hours, one.page = theirs.Hours, theirs.Page
		}

		var words []string
		if slices.ContainsFunc(own, func(r runway) bool { return r.isLit }) {
			words = append(words, factLit)
		}

		from := nearestOf(one, byCode[one.code]).field()
		less := declaredText(own, func(r *runway, name string) declared {
			if theirs != nil && theirs.Declared[name] != (declared{}) {
				return theirs.Declared[name]
			}

			return from.declaredOf(r, name)
		})
		words = slices.Concat(words, from.factsText(one.country, namesOf(own)), less)
		slices.Sort(words)

		one.facts = strings.Join(slices.Compact(words), " ")
		out.Shorter += min(len(less), 1)
		out.Facts += min(len(one.facts), 1)
		out.Hours += min(len(one.hours), 1)
		out.Pages += min(len(one.page), 1)
	}

	return out
}

// namesOf are the names of the ends of runways.
func namesOf(runways []runway) []string {
	var out []string
	for i := range runways {
		out = append(out, runways[i].names()...)
	}

	return out
}

// byCodes are airports by their codes.
func byCodes(airports []openaipItem) map[string][]*openaipItem {
	out := map[string][]*openaipItem{}

	for i := range airports {
		one := &airports[i]
		if code := one.code(); code != "" {
			out[code] = append(out[code], one)
		}
	}

	return out
}

// nearestOf is the one of airports that is nearest to a field, nil without one
// within fieldWithinM, as a local code may be of others elsewhere, too.
func nearestOf(field *place, airports []*openaipItem) *openaipItem {
	away := func(one *openaipItem) float64 {
		lat, lon, ok := one.at()
		if !ok {
			return fieldWithinM + 1
		}

		return position.DistanceM(lat, lon, field.lat, field.lon)
	}

	if len(airports) == 0 {
		return nil
	}

	nearest := slices.MinFunc(airports, func(a, b *openaipItem) int {
		return cmp.Compare(away(a), away(b))
	})
	if away(nearest) > fieldWithinM {
		return nil
	}

	return nearest
}
