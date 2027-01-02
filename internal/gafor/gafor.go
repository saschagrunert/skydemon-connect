// Package gafor works out how well one can fly by sight where a GAFOR says so:
// in the areas of Germany, and along the routes of Austria and Switzerland.
// Those and their reference altitudes are the official ones, the forecast isn't:
// it is made of DWD's weather model, by the rules the forecasters have, as no
// official GAFOR may be shown by others.
//
// The class of an area is that of its clouds and its visibility where they are
// worse than in three quarters of it, so that one good half doesn't hide the
// other. Against DWD's own GAFOR of 2027-01-02, 12 to 18 UTC, that was the same
// class for 64 % of the areas' periods and no more than one off for 95 %.
package gafor

import (
	"encoding/json/v2"
	"errors"
	"fmt"
	"math"
	"slices"
)

const (
	// Germany is the one country with areas, and classes of its own.
	Germany = "DE"

	ftPerM = 1 / 0.3048
	// most is the ceiling that says that there is none: a GAFOR tells those below
	// FL 100.
	mostFt = 10_000
	// mostM is the visibility of 10 km or more.
	mostM = 10_000
	// stepFt and stepM are what both are rounded down to.
	stepFt, stepM = 100, 100
)

var errPlace = errors.New("neither an area nor a route")

// Place is an area or a route.
type Place struct {
	Country string `json:"country"`
	// Nr is its number, two digits, which is one's own only in its country.
	Nr   string `json:"nr"`
	Name string `json:"name"`
	// RefFt is the altitude its clouds are measured from, about that of its
	// highest ground.
	RefFt int `json:"refFt"`
	// Ring is the outline of an area, and Line the way of a route, in longitudes
	// and latitudes: one of them is empty.
	Ring [][2]float64 `json:"ring,omitempty"`
	Line [][2]float64 `json:"line,omitempty"`
}

// ID is what the forecast has it by, e.g. "DE45".
func (p *Place) ID() string { return p.Country + p.Nr }

// Places reads web/gafor/places.json.
func Places(data []byte) ([]Place, error) {
	var out []Place

	err := json.Unmarshal(data, &out)
	if err != nil {
		return nil, fmt.Errorf("places: %w", err)
	}

	for i := range out {
		const leastRing, leastLine = 3, 2

		one := &out[i]
		if (len(one.Ring) < leastRing) == (len(one.Line) < leastLine) {
			return nil, fmt.Errorf("%s: %w", one.ID(), errPlace)
		}
	}

	return out, nil
}

// Outlook is how one can fly by sight at a place for a period.
type Outlook struct {
	// Class is X, M, D, O or, in Germany alone, C, and there with the number
	// that says whether the clouds or the visibility make it M or D.
	Class string `json:"class"`
	// CeilingFt is that above Place.RefFt, below 0 where the ground is in the
	// clouds, null for none below some 10,000 ft.
	CeilingFt *int `json:"ceilingFt"`
	// VisibilityM is 10,000 for all from there on.
	VisibilityM int `json:"visibilityM"`
	// Weather is what there is beside that, as a METAR has it, e.g. "ISOL SHSN",
	// empty for nothing.
	Weather string `json:"weather"`
}

// class is the one for a ceiling above the reference and a visibility.
func class(country string, ceilingFt float64, visibilityM int) string {
	if country != Germany {
		return alpine(ceilingFt, visibilityM)
	}

	const (
		clearFt, openFt, hardFt, marginalFt = 5000, 2000, 1000, 500
		clearM, openM, hardM, marginalM     = 10_000, 8000, 5000, 1500
	)

	high := rank(ceilingFt, marginalFt, hardFt, openFt)
	far := rank(float64(visibilityM), marginalM, hardM, openM)

	if ceilingFt >= clearFt && visibilityM >= clearM {
		return "C"
	}

	// By the ceiling, from below 500 ft on, and the visibility, from below 1.5 km.
	return [4][4]string{
		{"X", "X", "X", "X"},
		{"X", "M8", "M5", "M2"},
		{"X", "M7", "D4", "D1"},
		{"X", "M6", "D3", "O"},
	}[high][far]
}

// alpine is the class that Austria and Switzerland have.
func alpine(ceilingFt float64, visibilityM int) string {
	const (
		openFt, hardFt, marginalFt = 2000, 1500, 1000
		openM, hardM, marginalM    = 8000, 5000, 2000
	)

	high := rank(ceilingFt, marginalFt, hardFt, openFt)
	far := rank(float64(visibilityM), marginalM, hardM, openM)

	return "XMDO"[min(high, far):][:1]
}

// rank is how many of limits, the lowest first, value reaches.
func rank(value float64, limits ...float64) int {
	return len(limits) - len(slices.DeleteFunc(slices.Clone(limits),
		func(limit float64) bool { return value >= limit }))
}

// Hour is the model's weather of an hour: a value for each of its cells, as
// Grid has them, NaN for none.
type Hour struct {
	// Ceiling is the lowest height above the sea that clouds cover more than half
	// of the sky at, in m.
	Ceiling []float32
	// Humidity is the relative one 2 m above the ground, in percent.
	Humidity []float32
	// Cloud is the water of clouds just above the ground, in kg per kg: fog.
	Cloud []float32
	// Rain and Snow are what falls, in kg per m² and s.
	Rain, Snow []float32
	// Weather is its code of the WMO's table 4677.
	Weather []float32
}

// visibility is how far one sees in a cell, in m: by the light that the haze,
// fog, rain and snow in the air take, each as Stoelinga and Warner have it
// (Nonhydrostatic, Mesobeta-Scale Model Simulations of Cloud Ceiling and
// Visibility, 1999), but for the haze, which grows with the humidity: 22 km at
// 80 %, 11 km at 95 %. The model itself has no visibility.
func (h *Hour) visibility(cell int) float64 {
	const (
		// airG is what a cubic meter of air weighs, and waterG one of g per kg.
		airG  = 1250
		perH  = 3600
		mPerK = 1000
		// threshold is the contrast of 2 % that an eye still sees.
		threshold = 3.912
		// haze is that of dry air, per km, and damp the most humidity counted: fog
		// has its own.
		haze, damp = 0.08, 0.995
		// rainMS and snowMS are how fast both fall, by which the air holds them.
		rainMS, snowMS = 5, 1
	)

	humidity := min(value(h.Humidity, cell)/100, damp) //nolint:mnd // percent
	fog := value(h.Cloud, cell) * airG
	rain := value(h.Rain, cell) * mPerK / rainMS
	snow := value(h.Snow, cell) * mPerK / snowMS

	taken := haze/math.Sqrt(1-humidity) +
		144.7*math.Pow(fog, 0.88) + //nolint:mnd // Stoelinga and Warner's
		1.1*math.Pow(rain, 0.75) + //nolint:mnd // likewise
		10.4*math.Pow(snow, 0.78) //nolint:mnd // likewise

	return threshold / taken * mPerK
}

// value is that of a cell, 0 for none.
func value(field []float32, cell int) float64 {
	if one := float64(field[cell]); one > 0 {
		return one
	}

	return 0
}

// Of is how one can fly at a place during some hours, all of which count.
func (s *Site) Of(hours []*Hour) Outlook {
	ceiling, visibility := math.Inf(1), math.Inf(1)
	sky := counts{}

	// Along a route the worst part of it counts.
	for _, cells := range s.parts {
		high := make([]float64, 0, len(cells)*len(hours))
		far := make([]float64, 0, len(cells)*len(hours))

		for _, hour := range hours {
			for _, cell := range cells {
				up := float64(hour.Ceiling[cell]) * ftPerM
				if math.IsNaN(up) {
					up = math.Inf(1)
				}

				high = append(high, up)
				far = append(far, hour.visibility(cell))
				sky.add(hour.Weather[cell])
			}
		}

		ceiling = min(ceiling, quantile(high, s.share))
		visibility = min(visibility, quantile(far, s.share))
	}

	above := math.Floor((ceiling-float64(s.RefFt))/stepFt) * stepFt
	seen := int(min(visibility, mostM)/stepM) * stepM
	out := Outlook{
		Class: class(s.Country, above, seen), VisibilityM: seen, Weather: sky.words(),
	}

	if above < mostFt {
		out.CeilingFt = new(int(above))
	}

	return out
}

// quantile is the value that a share of all are below. It sorts them.
func quantile(all []float64, share float64) float64 {
	slices.Sort(all)

	return all[min(int(float64(len(all))*share), len(all)-1)]
}
