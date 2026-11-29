package openaip

// This file holds all that the package assumes about openAIP's Core API,
// so that it can be adjusted in one place once tried with a real key.
// What the copy of openAIP's spec says is noted as such; what only
// third-party clients and their recorded answers show is marked
// UNCONFIRMED.

import (
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	// defaultBaseURL is the spec's server.
	defaultBaseURL = "https://api.core.openaip.net/api"
	// keyHeader carries the API key: the spec also takes it as the query
	// parameter apiKey, which would put it into URLs, and so in errors
	// and logs. It is never sent that way.
	keyHeader = "X-Openaip-Api-Key"
	// pageLimit is the spec's limit, which it says usually defaults to
	// 1000; fields are the spec's names of what is used.
	pageLimit = 1000
	fields    = "_id,name,icaoCode,identifier,type,compulsory,airports,country,geometry"
	// posDist is the radius around a tile's centre for the pos/dist
	// query: a 0.25° tile's corners are at most 19.7 km from it.
	posDist = 20000
	// maxBody bounds a page: 1000 items take a few hundred KiB.
	maxBody = 16 << 20
)

// Endpoints of the Core API, the spec's paths without their slash.
const (
	Airports        Endpoint = "airports"
	Navaids         Endpoint = "navaids"
	ReportingPoints Endpoint = "reporting-points"
)

// errBadArea is a 400 to the area asked for: see listURL.
var errBadArea = errors.New("area not taken")

// listURL is the URL of one page of endpoint's items in t, asked for by bbox or,
// with byPos, by pos and dist.
//
// UNCONFIRMED: neither bbox nor pos/dist is in the copy of the spec.
// Third-party clients send bbox=minLon,minLat,maxLon,maxLat, and others
// pos=lat,lon&dist=metres, which openAIP's issue tracker names too; one
// measured dist working at 50 km and failing with 400 from 90 km. A 400 to
// bbox makes the client use pos/dist from then on.
func listURL(base string, endpoint Endpoint, t Tile, page int, byPos bool) string {
	query := url.Values{}
	query.Set("page", strconv.Itoa(page))
	query.Set("limit", strconv.Itoa(pageLimit))
	query.Set("fields", fields)

	minLat, minLon, maxLat, maxLon := t.Bounds()
	if byPos {
		query.Set("pos", coord(minLat+TileDeg/2)+","+coord(minLon+TileDeg/2))
		query.Set("dist", strconv.Itoa(posDist))
	} else {
		query.Set("bbox", coord(minLon)+","+coord(minLat)+","+coord(maxLon)+","+coord(maxLat))
	}

	return strings.TrimRight(base, "/") + "/" + string(endpoint) + "?" + query.Encode()
}

// coord is a coordinate as sent: a 0.25° tile's corners need 2 decimals,
// a centre 3.
func coord(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }

// apiPage is a page of a list.
//
// UNCONFIRMED: the shape is that of third-party recordings,
// {limit, totalCount, totalPages, nextPage, page, items}; the spec copy
// has no schema for it. A missing or null nextPage reads as 0, the last
// page.
type apiPage struct {
	Items      []apiItem `json:"items"`
	Page       int       `json:"page"`
	NextPage   int       `json:"nextPage"`
	TotalPages int       `json:"totalPages"`
}

// apiItem is an airport, navaid or reporting point of a page.
//
// UNCONFIRMED: the fields are those of third-party recordings. type is the
// spec's number (for navaids 2 NDB to 8 DVORTAC, see kind.takes); airports
// are the reporting point's airports' IDs, taken also as objects with an
// _id, should openAIP ever expand them.
type apiItem struct {
	ID         string            `json:"_id"` //nolint:tagliatelle // openAIP's name
	Name       string            `json:"name"`
	ICAOCode   string            `json:"icaoCode"`
	Identifier string            `json:"identifier"`
	Type       int               `json:"type"`
	Airports   []json.RawMessage `json:"airports"`
	Geometry   struct {
		Type string `json:"type"`
		// Coordinates are GeoJSON's: longitude first.
		Coordinates []float64 `json:"coordinates"`
	} `json:"geometry"`
}

// decodePage is the items of a page, and the next page's number, 0 for
// none.
func decodePage(b []byte) ([]Item, int, error) {
	var p apiPage

	err := json.Unmarshal(b, &p)
	if err != nil {
		return nil, 0, fmt.Errorf("answer: %w", err)
	}

	items := make([]Item, 0, len(p.Items))

	for i := range p.Items {
		it, ok := p.Items[i].item()
		if ok {
			items = append(items, it)
		}
	}

	next := p.NextPage
	if next <= p.Page || (p.TotalPages > 0 && next > p.TotalPages) || len(p.Items) == 0 {
		next = 0
	}

	return items, next, nil
}

// item is a as kept, and whether it has a name and a position.
func (a *apiItem) item() (Item, bool) {
	c := a.Geometry.Coordinates
	if a.Name == "" || len(c) < 2 || c[1] < -90 || c[1] > 90 || c[0] < -180 || c[0] > 180 {
		return Item{}, false
	}

	item := Item{
		ID: a.ID, Name: a.Name, Lat: c[1], Lon: c[0],
		ICAO: a.ICAOCode, Identifier: a.Identifier, Type: a.Type, Airports: nil,
	}

	for _, raw := range a.Airports {
		var id string
		if json.Unmarshal(raw, &id) != nil {
			var obj struct {
				ID string `json:"_id"` //nolint:tagliatelle // openAIP's name
			}

			_ = json.Unmarshal(raw, &obj)
			id = obj.ID
		}

		if id != "" {
			item.Airports = append(item.Airports, id)
		}
	}

	return item, true
}

// Back-offs after an error.
const (
	// authBackoff follows a refused key: it won't work again soon.
	authBackoff = time.Hour
	// rateBackoff follows a 429 without a Retry-After; maxRetryAfter
	// bounds one with.
	rateBackoff   = 15 * time.Minute
	maxRetryAfter = 24 * time.Hour
)

// statusError is the error of an answer other than 200 OK, as of now.
//
// UNCONFIRMED: the spec copy lists no error answers. A refused or unknown
// key is taken to be 401 or 403; openAIP's issue tracker had Cloudflare
// answer every request with an HTML 403, which counts the same. A rate
// limit is taken to be 429, with Retry-After in seconds or as a date, as
// third-party clients handle it. Bodies aren't read: their shape is
// unknown, and they are no use to the pilot.
func statusError(resp *http.Response, now time.Time) error {
	switch resp.StatusCode {
	case http.StatusBadRequest:
		return fmt.Errorf("%w: status %d", errBadArea, resp.StatusCode)
	case http.StatusUnauthorized, http.StatusForbidden:
		if isHTML(resp.Header.Get("Content-Type")) {
			return fmt.Errorf("%w: status %d, a web page instead of the API's answer",
				ErrAuth, resp.StatusCode)
		}

		return fmt.Errorf("%w: status %d", ErrAuth, resp.StatusCode)
	case http.StatusTooManyRequests:
		return &RateLimitError{RetryAfter: retryAfter(resp.Header.Get("Retry-After"), now)}
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther,
		http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
		// Not followed, with the key: where to isn't told either, as its
		// URL may hold anything.
		return fmt.Errorf("%w %d, a redirect, not followed", errStatus, resp.StatusCode)
	default:
		return fmt.Errorf("%w %d", errStatus, resp.StatusCode)
	}
}

var errStatus = errors.New("status")

// isHTML reports whether a Content-Type is a web page's.
func isHTML(contentType string) bool {
	media, _, _ := mime.ParseMediaType(contentType)

	return media == "text/html"
}

// retryAfter is how long a Retry-After says to wait, rateBackoff without
// one, at most maxRetryAfter.
func retryAfter(v string, now time.Time) time.Duration {
	d := rateBackoff

	secs, err := strconv.Atoi(strings.TrimSpace(v))
	if err == nil {
		// Bounded first: a huge number would overflow a Duration.
		d = time.Duration(min(secs, int(maxRetryAfter/time.Second))) * time.Second
	} else if at, err := http.ParseTime(v); err == nil { //nolint:noinlineerr // the else's
		d = at.Sub(now)
	}

	return min(max(d, time.Second), maxRetryAfter)
}
