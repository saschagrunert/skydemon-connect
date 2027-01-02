package main

import (
	"cmp"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

const (
	// kindReporting is a reporting point.
	kindReporting = "R"
	// onePointM is how near two points of one name are to be one, as those of two
	// airfields beside each other.
	onePointM = 200
	// pointDecimals are those of a reporting point's position, to 10 m: it is
	// looked for a few hundred metres around.
	pointDecimals = 4
	// maxJSON is far more than either of openAIP's lists here has.
	maxJSON = 256 << 20
	// axes are those of a position.
	axes = 2
)

// openaipItem is a reporting point, an airport or a radio aid of openAIP's.
type openaipItem struct {
	ID   string `json:"_id"`
	Name string `json:"name"`
	// Airports are the IDs of those a reporting point is for.
	Airports []string `json:"airports"`
	// ICAO and Other are an airport's codes, "" for none.
	ICAO        string           `json:"icaoCode"`
	Other       string           `json:"altIdentifier"`
	Frequencies []jsontext.Value `json:"frequencies"`
	// PPR and what follows it are an airport's, see field.
	PPR       bool           `json:"ppr"`
	Skydive   bool           `json:"skydiveActivity"`
	WinchOnly bool           `json:"winchOnly"`
	Services  jsontext.Value `json:"services"`
	Runways   jsontext.Value `json:"runways"`
	// Ident and Type are a radio aid's, see aidsOf.
	Ident    string `json:"identifier"`
	Type     int    `json:"type"`
	Geometry struct {
		// At is the longitude and the latitude.
		At []float64 `json:"coordinates"`
	} `json:"geometry"`
}

// at is the latitude and the longitude of i, not ok without.
func (i *openaipItem) at() (float64, float64, bool) {
	where := i.Geometry.At
	if len(where) < axes || !position.ValidLatLon(where[1], where[0]) {
		return 0, 0, false
	}

	return where[1], where[0], true
}

// code is an airport's, "" for none.
func (i *openaipItem) code() string {
	if code := cmp.Or(i.ICAO, i.Other); codeRE.MatchString(code) {
		return code
	}

	return ""
}

// openaip is what there is of openAIP's for the file.
type openaip struct {
	Points   []place
	Airports []openaipItem
	Aids     radioAids
	// Sectors are the lines of the FIS.
	Sectors []string
	// Left is how many points and sectors were left out.
	Left int
}

// told is what to tell of o, of which so many airfields got frequencies.
func (o *openaip) told(radios int) string {
	return fmt.Sprintf("%d reporting points, %d airfields with frequencies and %d sectors of "+
		"the FIS, %d left out", len(o.Points), radios, len(o.Sectors), o.Left)
}

// openaipOf is what fetchopenaip wrote into folder, nothing where it didn't.
func openaipOf(folder string) (*openaip, error) {
	points, left, err := itemsOf[openaipItem](filepath.Join(folder, "reporting-points.json"))
	if errors.Is(err, fs.ErrNotExist) {
		return &openaip{
			Points:   nil,
			Airports: nil,
			Aids:     radioAids{VORs: nil, NDBs: nil},
			Sectors:  nil,
			Left:     0,
		}, nil
	}

	if err != nil {
		return nil, err
	}

	airports, _, err := itemsOf[openaipItem](filepath.Join(folder, "airports.json"))
	if err != nil {
		return nil, err
	}

	kept, others, err := pointsOf(points, airports)
	if err != nil {
		return nil, err
	}

	aids, err := aidsOf(folder)
	if err != nil {
		return nil, err
	}

	sectors, without, err := sectorsOf(folder)
	if err != nil {
		return nil, err
	}

	return &openaip{
		Points:   kept,
		Airports: airports,
		Aids:     aids,
		Sectors:  sectors,
		Left:     left + others + without,
	}, nil
}

// pointsOf are openAIP's reporting points as places, and how many were left out.
func pointsOf(points, airports []openaipItem) ([]place, int, error) {
	// By their IDs, and by themselves.
	codes := make(map[string]string, len(airports))

	for i := range airports {
		one := &airports[i]
		if code := one.code(); code != "" {
			codes[one.ID], codes[code] = code, code
		}
	}

	kept := make([]place, 0, len(points))

	for i := range points {
		if one, ok := pointOf(&points[i], codes); ok {
			kept = append(kept, one)
		}
	}

	if len(kept) == 0 {
		return nil, 0, fmt.Errorf("openAIP's reporting points: %w", errNone)
	}

	kept = withoutSame(kept)

	return kept, len(points) - len(kept), nil
}

// itemsOf are the items of a list that fetchopenaip wrote, and how many were left
// out: one that isn't as the others is no reason to go without them, but it is an
// error if all are.
func itemsOf[T openaipItem | sector](path string) ([]T, int, error) {
	data, err := fileio.ReadFileAtMost(path, maxJSON)
	if err != nil {
		return nil, 0, fmt.Errorf("read: %w", err)
	}

	var list struct {
		Items []jsontext.Value `json:"items"`
	}

	err = json.Unmarshal(data, &list)
	if err != nil {
		return nil, 0, fmt.Errorf("%s: %w", path, err)
	}

	out := make([]T, 0, len(list.Items))

	for _, raw := range list.Items {
		var one T

		err = json.Unmarshal(raw, &one)
		if err == nil {
			out = append(out, one)
		}
	}

	left := len(list.Items) - len(out)
	if left > 0 && len(out) == 0 {
		return nil, 0, fmt.Errorf("%s: %w", path, err)
	}

	return out, left, nil
}

// inBrackets matches an airfield's code at the end of a point's name, e.g. that
// of "ECHO (EDXY)".
var inBrackets = regexp.MustCompile(`^(.*\S)\s*\(([A-Z0-9]{2,7})\)$`)

// codeFirst matches a point's code before the name of its place, as Italy's
// have it, e.g. "XYN1 MADE UP TOWN".
var codeFirst = regexp.MustCompile(`^([A-Z]{2,4}\d) (.+)$`)

// nameOf is what a reporting point is called, of openAIP's name of it: by its
// letters where these are spelled, as SkyDemon and the charts do, e.g. N1 for
// "NOVEMBER 1", else by its code, with the name of its place, or by the name
// alone. And the code of an airfield of codes that stands behind it, "" for none.
func nameOf(text string, codes map[string]string) (string, string, string) {
	name, field := prose.OneLineAll(text), ""

	parts := inBrackets.FindStringSubmatch(name)
	if len(parts) > 0 && codes[parts[2]] != "" {
		name, field = parts[1], parts[2]
	}

	code, ok := ident.Spelled(name)
	if ok && !strings.Contains(name, "(") {
		return code, "", field
	}

	name = ident.Clean(name)
	if parts := codeFirst.FindStringSubmatch(name); len(parts) > 0 {
		return parts[1], parts[2], field
	}

	return name, "", field
}

// pointOf is a reporting point as the file has it, by the codes of the airports,
// see pointsOf. It is not ok without a position or a name, also where that is a
// mere number, as the page has for a point without one.
func pointOf(raw *openaipItem, codes map[string]string) (place, bool) {
	lat, lon, ok := raw.at()
	if !ok {
		return place{}, false
	}

	code, name, beside := nameOf(raw.Name, codes)

	var fields []string

	for _, id := range raw.Airports {
		if field := codes[id]; field != "" && !slices.Contains(fields, field) {
			fields = append(fields, field)
		}
	}

	slices.Sort(fields)

	return place{
		kind:      kindReporting,
		code:      code,
		name:      name,
		lat:       lat,
		lon:       lon,
		elevation: "",
		ident:     "",
		radio:     "",
		runways:   cmp.Or(strings.Join(fields, " "), beside),
		rank:      0,
	}, strings.Trim(code, "0123456789 .") != ""
}

// withoutSame is points with each that is there for two airfields once, for
// both.
func withoutSame(points []place) []place {
	byCode := map[string][]int{}
	out := make([]place, 0, len(points))

	for i := range points {
		one := &points[i]

		nth := slices.IndexFunc(byCode[one.code], func(j int) bool {
			return position.DistanceM(out[j].lat, out[j].lon, one.lat, one.lon) <= onePointM
		})
		if nth < 0 {
			byCode[one.code] = append(byCode[one.code], len(out))
			out = append(out, *one)

			continue
		}

		same := &out[byCode[one.code][nth]]
		// The codes of airfields, which stand where others have their runways.
		fields := slices.Concat(strings.Fields(same.runways), strings.Fields(one.runways))
		slices.Sort(fields)

		same.runways = strings.Join(slices.Compact(fields), " ")
	}

	return out
}
