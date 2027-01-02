package webplan

import (
	"fmt"
	"math"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The air at the airfields themselves, by the finest model that has it there:
// a second request, as all places of one share its models and values. Without
// its answer the air of the nearest corner counts, see groundAt.
const (
	// spotsPerDeg is how many places a degree has to ask for: enough to be
	// near an airfield, and to tell which one it is, as the page says.
	spotsPerDeg = 10
	// mostSpots is how many airfields are asked for at once.
	mostSpots = 24

	groundGust = "wind_gusts_10m"
)

// model is a weather model.
type model struct {
	// Asked is Open-Meteo's name for it, Name and By are the page's, for it
	// and for who runs it.
	Asked, Name, By string
	// Km is how wide its cells are.
	Km float64
	// Reach is how far ahead of its run it goes, by Open-Meteo's documentation.
	Reach time.Duration
}

// models are those to ask for the air at an airfield, the one to take first
// first. Their names must be true: "best_match" and all "seamless" ones don't
// tell what they took, and "dwd_icon_d2" also has the ICON-D2-RUC.
func models() []model {
	const day = 24 * time.Hour

	return []model{
		{"dwd_icon_d2_native", "ICON-D2", "the DWD", 2, 2 * day},
		{"dwd_icon_eu", "ICON-EU", "the DWD", 6.5, 5 * day},
		{"ecmwf_ifs", "ECMWF IFS", "ECMWF", 9, 15 * day},
		gfs(),
	}
}

// gfs is the model of the winds aloft, and of the ground at the corners.
func gfs() model {
	return model{"ncep_gfs_global", "GFS", "NOAA", 13, 16 * 24 * time.Hour}
}

// spot is the place of an airfield, in steps of a tenth of a degree.
type spot corner

func spotAt(p *flightplan.Point) spot { return spot(gridOf(p.Lat, p.Lon, spotsPerDeg)) }

// degrees are s's latitude and longitude.
func (s spot) degrees() (float64, float64) {
	return float64(s.Lat) / spotsPerDeg, float64(s.Lon) / spotsPerDeg
}

// spotsOf are the airfields of flights, each once, the shown one's first, as
// many as are asked for.
func spotsOf(all []going, shown *flight) []spot {
	var out []spot

	for _, isShown := range []bool{true, false} {
		for _, one := range all {
			if (one.Flight == shown) != isShown {
				continue
			}

			for _, r := range one.Flight.Routes {
				out = append(out, spotAt(r.start()), spotAt(r.end()))
				if way := r.diversion(); way != nil {
					out = append(out, spotAt(way.end()))
				}
			}
		}
	}

	seen := map[spot]bool{}
	out = slices.DeleteFunc(out, func(s spot) bool {
		was := seen[s]
		seen[s] = true

		return was
	})
	out = out[:min(len(out), mostSpots)]
	slices.SortFunc(out, func(a, b spot) int { return compareCorners(corner(a), corner(b)) })

	return out
}

// fieldsRequest is what is asked for of the airfields: Spots are in the order
// of request.Corners, and the hours are those of the request it goes with.
type fieldsRequest struct {
	Spots       []spot
	First, Last time.Time
}

// url is where r is asked for.
func (r *fieldsRequest) url() string {
	lats, lons := make([]string, len(r.Spots)), make([]string, len(r.Spots))

	for i, s := range r.Spots {
		lat, lon := s.degrees()
		lats[i], lons[i] = degreesText(lat), degreesText(lon)
	}

	asked := make([]string, 0, len(models()))
	for _, m := range models() {
		asked = append(asked, m.Asked)
	}

	return windsHost + strings.Join([]string{
		"latitude=" + strings.Join(lats, ","),
		"longitude=" + strings.Join(lons, ","),
		"cell_selection=land",
		"models=" + strings.Join(asked, ","),
		"hourly=" + strings.Join(append(groundValues(), groundGust, groundLow, groundCode), ","),
		"wind_speed_unit=" + unitSpeed,
		"timeformat=unixtime",
		"start_hour=" + r.First.Format(hourLayout),
		"end_hour=" + r.Last.Format(hourLayout),
	}, "&")
}

// fieldsRequestOf is the request of an address that url has made for the
// hours of another one: see requestOf.
func fieldsRequestOf(address string, with *request) (*fieldsRequest, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errNotAsked, err)
	}

	lats, lons, err := degreesOf(u.Query())
	if err != nil {
		return nil, err
	}

	out := &fieldsRequest{Spots: nil, First: with.First, Last: with.Last}
	for i := range lats {
		out.Spots = append(out.Spots, spot(gridOf(lats[i], lons[i], spotsPerDeg)))
	}

	if len(out.Spots) > mostSpots || out.url() != address {
		return nil, errNotAsked
	}

	return out, nil
}

// modelAir is the air at the ground by a model.
type modelAir struct {
	Of  model
	Air *ground
}

// fieldWinds answers fieldWinds. It reads all before it changes the forecast.
func (p *Planner) fieldWinds(arg FieldWindsArg, data []byte) (None, error) {
	i := slices.IndexFunc(p.forecasts, func(w *winds) bool { return w.Head.ID == arg.Winds })
	if i < 0 {
		return None{}, problem(ProblemWindGone, "winds "+arg.Winds)
	}

	w := p.forecasts[i]

	asked, err := fieldsRequestOf(arg.URL, w.Asked)
	if err != nil {
		return None{}, problem(ProblemBadCall, err.Error())
	}

	err = answeredBy(arg.Status, data)
	if err != nil {
		return None{}, err
	}

	fields, err := asked.read(data, w)
	if err != nil {
		return None{}, problem(ProblemWindAnswer, err.Error())
	}

	w.Fields = fields

	return None{}, nil
}

// read is the answer to r, which goes with a forecast, by the airfield and the
// model. An airfield that isn't told of as asked has none.
func (r *fieldsRequest) read(data []byte, with *winds) (map[spot][]modelAir, error) {
	if tooDeep(data) {
		return nil, errTooDeep
	}

	all, err := forecastsOf(data)
	if err != nil {
		return nil, err
	}

	if len(all) != len(r.Spots) {
		return nil, fmt.Errorf("%w: %d places, not %d", errForecast, len(all), len(r.Spots))
	}

	out := map[spot][]modelAir{}

	for i, s := range r.Spots {
		out[s] = nil

		if !all[i].isNear(s.degrees()) || with.Asked.sameHours(all[i].Hourly["time"]) != nil {
			continue
		}

		for _, one := range models() {
			// Only what is named as the model's is: with one model the names
			// have no end, and nothing would tell whose the values are.
			air, err := all[i].ground(with.Asked.hours(), "_"+one.Asked)
			if err == nil {
				air.endAfter(one.hoursOf(with))
				out[s] = append(out[s], modelAir{Of: one, Air: air})
			}
		}
	}

	return out, nil
}

// hoursOf is how many of w's hours are within m's reach, counted from when w
// came, as no run of m is later. Open-Meteo may fill the hours beyond a model's
// reach with another one's values, and m's name would be untrue there.
func (m model) hoursOf(w *winds) int {
	ahead := time.UnixMilli(w.Head.Got).Add(m.Reach).Sub(w.Asked.First)

	return min(int(max(ahead+time.Hour, 0)/time.Hour), w.Asked.hours())
}

// fieldAirs is the air at a place of w at an hour and a part of the way to the
// next, by each model that has all that makes a figure, the one that counts
// first. All values of each are of that model.
func (w *winds) fieldAirs(place *flightplan.Point, hour int, part float64) []*airfieldAir {
	var out []*airfieldAir

	for _, one := range w.Fields[spotAt(place)] {
		air := one.Air.at(hour, part)
		if air.TempC == nil || air.QNH == nil || air.Wind == nil {
			continue
		}

		air.Of, air.Near = one.Of, true
		out = append(out, air)
	}

	return out
}

// lacks reports whether w has some airfields' own air, but not that of each of
// spots, as with a flight opened later. Where none came at all it lacks
// nothing: asking again at once would hardly bring it.
func (w *winds) lacks(spots []spot) bool {
	return w.Fields != nil && slices.ContainsFunc(spots, func(s spot) bool {
		_, ok := w.Fields[s]

		return !ok
	})
}

// told is a for the page, nil where its wind isn't known.
func (a *airfieldAir) told() *FieldAir {
	if a == nil || a.Wind == nil {
		return nil
	}

	return &FieldAir{
		Model: a.Of.Name, By: a.Of.By, Km: a.Of.Km, Near: a.Near,
		Wind: *a.wind(),
	}
}

// wind is a's for the page, nil for not known.
func (a *airfieldAir) wind() *FieldWind {
	if a == nil || a.Wind == nil {
		return nil
	}

	return &FieldWind{From: a.Wind.Deg, Kt: a.Wind.Kt, GustKt: a.gustKt()}
}

// gustKt is a's gust, never less than its wind, nil for not known.
func (a *airfieldAir) gustKt() *int {
	if a.Gust == nil {
		return nil
	}

	return new(max(whole(*a.Gust), a.Wind.Kt))
}

// gridOf is the place nearest to a position of a grid with so many steps to a
// degree.
func gridOf(lat, lon float64, perDeg int) corner {
	out := corner{
		Lat: whole(lat * float64(perDeg)),
		Lon: whole(math.Remainder(lon, position.FullCircle) * float64(perDeg)),
	}

	// 180° west is 180° east.
	west := whole(-180 * float64(perDeg))
	if out.Lon == west {
		out.Lon = -west
	}

	return out
}
