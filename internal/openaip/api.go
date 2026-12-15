package openaip

// This file holds all that the package assumes about openAIP's Core API,
// so that it can be adjusted in one place. What the copy of openAIP's
// spec says is noted as such, what was tried with a real key CONFIRMED,
// and what only third-party clients show UNCONFIRMED.

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// defaultBaseURL is the spec's server.
	defaultBaseURL = "https://api.core.openaip.net/api"
	// keyHeader carries the API key, CONFIRMED: the spec also takes it as
	// the query parameter apiKey, which would put it into URLs, and so in
	// errors and logs. It is never sent that way.
	keyHeader = "X-Openaip-Api-Key"
	// pageLimit is the spec's limit, which it says usually defaults to
	// 1000; sectorPageLimit is the airspaces', fewer, as each has a
	// polygon of up to thousands of corners, e.g. 1122 of a German FIS
	// sector (3P strata's recorded answer).
	pageLimit       = 1000
	sectorPageLimit = 100
	// maxBody bounds a page: 1000 items take a few hundred KiB.
	maxBody    = maxBodyMiB << 20
	maxBodyMiB = 16
	// maxID bounds an item's ID, and an airport's of a reporting point:
	// openAIP's are 24 hex digits. maxCode bounds an ICAO code or a
	// navaid's identifier, which have up to 5 characters, and
	// maxAirports a reporting point's airports. An item past them isn't
	// one openAIP sends: a server that does could fill the memory, and a
	// cache file the next start refuses as too large, see maxCached.
	maxID       = 64
	maxCode     = 16
	maxAirports = 16
)

// fisSectorType is the spec's airspace type of a FIS sector; 10 is an
// FIR's, which isn't asked for.
const fisSectorType = 33

// Endpoints of the Core API, the spec's paths without their slash.
const (
	Airports        Endpoint = "airports"
	Navaids         Endpoint = "navaids"
	ReportingPoints Endpoint = "reporting-points"
	// Airspaces are asked for as FIS sectors only, see listURL.
	Airspaces Endpoint = "airspaces"
)

// fieldsOf are the spec's names of what is used of endpoint's items, see
// apiItem: a field an item doesn't have is CONFIRMED taken, not refused.
func fieldsOf(endpoint Endpoint) string {
	switch endpoint {
	case Airports:
		return "_id,name,icaoCode,geometry"
	case Navaids:
		return "_id,name,identifier,type,geometry"
	case ReportingPoints:
		return "_id,name,airports,geometry"
	case Airspaces:
		return "_id,name,type,frequencies,lowerLimit,upperLimit,geometry"
	}

	return "_id,name,geometry"
}

// limitOf is the items asked for of endpoint's page.
func limitOf(endpoint Endpoint) int {
	if endpoint == Airspaces {
		return sectorPageLimit
	}

	return pageLimit
}

// listURL is the URL of one page of endpoint's items in a country, by
// its ISO 3166-1 alpha-2 code, e.g. DE.
//
// The spec's country parameter is CONFIRMED taken. Areas are never asked
// for: openAIP removed bbox and pos/dist from its public API in November
// 2026 (its issue #483), and a request with bbox is CONFIRMED to get
// Cloudflare's HTML 403, with any key. Points are matched here instead,
// against all of their countries' items.
//
// Airspaces are asked for of the type of a FIS sector, fisSectorType:
// the SPEC's type is an array, one value of which a query of the form it
// takes by default, type=33, is; UNCONFIRMED that openAIP filters by it,
// so the items of other types are left out here too, see apiItem.item.
func listURL(base string, endpoint Endpoint, country string, page int) string {
	query := url.Values{}
	query.Set("page", strconv.Itoa(page))
	query.Set("limit", strconv.Itoa(limitOf(endpoint)))
	query.Set("fields", fieldsOf(endpoint))
	query.Set("country", country)

	if endpoint == Airspaces {
		query.Set("type", strconv.Itoa(fisSectorType))
	}

	return strings.TrimRight(base, "/") + "/" + string(endpoint) + "?" + query.Encode()
}

// apiPage is a page of a list.
//
// CONFIRMED: {limit, totalCount, totalPages, nextPage, page, items}, with
// nextPage only when another page follows. Pages follow by nextPage, else
// by totalPages, always after the page asked for: see decodePage. An
// answer without items, e.g. {"message":...}, is no page, and the items
// of all pages, also those left out, must be totalCount: see Client.List.
type apiPage struct {
	Items      *[]apiItem `json:"items"`
	Page       int        `json:"page"`
	NextPage   int        `json:"nextPage"`
	TotalPages int        `json:"totalPages"`
	TotalCount *int       `json:"totalCount"`
}

// apiItem is an airport, navaid, reporting point or airspace of a page.
//
// CONFIRMED: _id, name and geometry, a GeoJSON Point, longitude first;
// an airport's icaoCode, absent for a strip; a navaid's identifier and
// type, the spec's number (0 DME, 2 NDB to 8 DVORTAC, see kind.takes);
// and a reporting point's airports, their IDs, taken also as objects
// with an _id, should openAIP ever expand them. A field gone missing, by
// another name, makes no error: see Namer.checkFields.
//
// An airspace's type is the SPEC's number, 33 a FIS sector's. Its
// frequencies, lowerLimit and upperLimit and its geometry, a GeoJSON
// Polygon, are 3P: of strata's recorded answer of openAIP's and
// enrouteServer's openAIP2.py; a MultiPolygon is UNCONFIRMED, taken as
// its polygons' rings. See apiItem.sector.
type apiItem struct {
	ID          string            `json:"_id"`
	Name        string            `json:"name"`
	ICAOCode    string            `json:"icaoCode"`
	Identifier  string            `json:"identifier"`
	Type        int               `json:"type"`
	Airports    []json.RawMessage `json:"airports"`
	Frequencies []apiFrequency    `json:"frequencies"`
	LowerLimit  *apiLimit         `json:"lowerLimit"`
	UpperLimit  *apiLimit         `json:"upperLimit"`
	Geometry    struct {
		Type string `json:"type"`
		// Coordinates are GeoJSON's, longitude first: a Point's
		// position, a Polygon's rings of them, a MultiPolygon's
		// polygons; decoded by Type, see point and rings.
		Coordinates json.RawMessage `json:"coordinates"`
	} `json:"geometry"`
}

// apiFrequency is a frequency of an airspace, 3P: its value, a text in
// MHz, e.g. "126.950", unit 2, or in kHz, unit 1, also taken as a number
// (UNCONFIRMED); its name, e.g. "LANGEN INFORMATION", and whether it is
// the airspace's primary one.
type apiFrequency struct {
	Value   json.RawMessage `json:"value"`
	Unit    *int            `json:"unit"`
	Name    string          `json:"name"`
	Primary bool            `json:"primary"`
}

// apiLimit is an airspace's lower or upper limit, 3P: its value, in the
// unit, 0 metres, 1 feet, 6 a flight level, above the referenceDatum, 0
// GND, 1 MSL, 2 STD.
type apiLimit struct {
	Value          float64 `json:"value"`
	Unit           int     `json:"unit"`
	ReferenceDatum int     `json:"referenceDatum"`
}

// Errors of an answer that isn't all of a list.
var (
	// errNoItems: an answer without items, e.g. a message.
	errNoItems = errors.New("answer without items")
	// errIncomplete: the pages had more or fewer items than the answer
	// counts, or one before the last had none.
	errIncomplete = errors.New("not all of the list")
	// errNoneUsable: none of a list's items has a name and a position,
	// as when openAIP calls a field otherwise.
	errNoneUsable = errors.New("items without a name or a position")
)

// listPage is a page decoded: its items kept, the next page's number, 0
// for none, how many items it had, also those left out, the answer's
// totalCount, -1 without one, and about how many bytes its items take
// in a cache file, see Item.size.
type listPage struct {
	items []Item
	next  int
	raw   int
	total int
	size  int
}

// decodePage is page n: its next page always more than n, whatever the
// answer says, so that pages end. An answer without items, or a page
// without any before the last, is an error.
func decodePage(b []byte, n int) (listPage, error) {
	var p apiPage

	err := json.Unmarshal(b, &p)
	if err != nil {
		return listPage{}, fmt.Errorf("answer: %w", err)
	}

	if p.Items == nil {
		return listPage{}, errNoItems
	}

	raw := *p.Items
	if len(raw) == 0 && n < p.TotalPages {
		return listPage{}, fmt.Errorf("%w: page %d of %d without items", errIncomplete, n,
			p.TotalPages)
	}

	got := listPage{items: make([]Item, 0, len(raw)), next: p.next(n), raw: len(raw), total: -1}

	if p.TotalCount != nil {
		got.total = *p.TotalCount
	}

	for i := range raw {
		it, ok := raw[i].item()
		if ok {
			got.items = append(got.items, it)
			got.size += it.size()
		}
	}

	return got, nil
}

// next is the number of the page after p, page n, 0 for none: always
// more than n, and none after an empty page or past the total.
func (p *apiPage) next(n int) int {
	next := 0

	switch {
	case len(*p.Items) == 0:
	case p.NextPage > n:
		next = p.NextPage
	case n < p.TotalPages:
		next = n + 1
	}

	if p.TotalPages > 0 && next > p.TotalPages {
		next = 0
	}

	return next
}

// onGlobe reports whether c, GeoJSON's coordinates, longitude first, are
// a position.
func onGlobe(c []float64) bool {
	return len(c) >= 2 && position.ValidLatLon(c[1], c[0])
}

// sized reports whether a's ID and airports are of the sizes openAIP's
// have, see maxID.
func (a *apiItem) sized() bool { return len(a.ID) <= maxID && len(a.Airports) <= maxAirports }

// point is a's position, GeoJSON's coordinates of a Point, longitude
// first; nil for none.
func (a *apiItem) point() []float64 {
	var c []float64
	if json.Unmarshal(a.Geometry.Coordinates, &c) != nil {
		return nil
	}

	return c
}

// item is a as kept, and whether it has a name and a position, and
// fields of the sizes openAIP's have, see maxID: its name Clean, its
// codes on one line. An airspace, of a Polygon or MultiPolygon, is a FIS
// sector's, see sector.
func (a *apiItem) item() (Item, bool) {
	if a.Geometry.Type == geoPolygon || a.Geometry.Type == geoMultiPolygon {
		return a.sector()
	}

	c := a.point()
	name := ident.Clean(a.Name)

	if name == "" || !a.sized() || !onGlobe(c) {
		return Item{}, false
	}

	item := Item{
		ID: a.ID, Name: name, Lat: c[1], Lon: c[0],
		ICAO: prose.OneLine(a.ICAOCode, maxCode), Identifier: prose.OneLine(a.Identifier, maxCode),
		Type: a.Type,
	}

	for _, raw := range a.Airports {
		var id string
		if json.Unmarshal(raw, &id) != nil {
			var obj struct {
				ID string `json:"_id"`
			}

			_ = json.Unmarshal(raw, &obj)
			id = obj.ID
		}

		if id != "" && len(id) <= maxID {
			item.Airports = append(item.Airports, id)
		}
	}

	return item, true
}

// Back-offs after an error.
const (
	// authBackoff follows a refused key: it won't work again soon.
	authBackoff = time.Hour
)

// statusError is the error of an answer other than 200 OK with JSON, as
// of now, with body, as much of it as fetch.ErrBody reads.
//
// A web page, e.g. Cloudflare's, CONFIRMED for a request it blocks, with
// 401, 403 or 200, or another answer to them that isn't JSON, is
// openAIP's site blocking the request, not a refused key: ErrBlocked,
// with the page's title and Cloudflare's cf-ray, which tell what blocked
// it. Other statuses, e.g. Cloudflare's 502 to 524 while openAIP's server
// is down, are errors like any other.
//
// A missing key is CONFIRMED a 403 in JSON, e.g. {"message":"No
// authenticated user found. Verify user first!","status":403,
// "code":"auth/forbidden"}; a refused key is taken to be a 401 or 403 in
// JSON too: ErrAuth, with the message and code.
//
// UNCONFIRMED: a rate limit is taken to be 429, with Retry-After in
// seconds or as a date, as third-party clients handle it.
func statusError(resp *http.Response, body []byte, now time.Time) error {
	contentType := resp.Header.Get("Content-Type")
	key := resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden

	switch {
	case resp.StatusCode >= 300 && resp.StatusCode < 400:
		// Not followed, with the key: where to isn't told either, as its
		// URL may hold anything.
		return fmt.Errorf("%w %d, a redirect, not followed", errStatus, resp.StatusCode)
	case resp.StatusCode == http.StatusTooManyRequests:
		// Also Cloudflare's page of it.
		return &throttle.WaitError{
			Err: errRateLimit, Wait: throttle.RetryAfter(resp.Header.Get("Retry-After"), now),
		}
	case key && isJSON(contentType):
		return fmt.Errorf("%w: status %d%s", ErrAuth, resp.StatusCode, refusal(body))
	case key || resp.StatusCode == http.StatusOK:
		return blockedError(resp, body)
	default:
		return otherError(resp, body)
	}
}

// otherError is errStatus for resp, with its page's title, e.g. of
// Cloudflare's page of openAIP's server being down, which passes.
func otherError(resp *http.Response, body []byte) error {
	if title := pageTitle(body); title != "" && isHTML(resp.Header.Get("Content-Type")) {
		return fmt.Errorf("%w %d, page %q", errStatus, resp.StatusCode, title)
	}

	return fmt.Errorf("%w %d", errStatus, resp.StatusCode)
}

var errStatus = errors.New("status")

// isHTML reports whether a Content-Type is a web page's.
func isHTML(contentType string) bool {
	media, _, _ := mime.ParseMediaType(contentType)

	return media == "text/html"
}

// isJSON reports whether a Content-Type is JSON's.
func isJSON(contentType string) bool {
	media, _, _ := mime.ParseMediaType(contentType)

	return media == "application/json" || strings.HasSuffix(media, "+json")
}

// maxTitle bounds the title of a web page logged; maxRay Cloudflare's
// cf-ray, e.g. 8f1c2b3a4d5e6f70-FRA.
const (
	maxTitle = 80
	maxRay   = 40
)

// refusal is what a refusal of the key says, e.g. `, code
// "auth/forbidden", "No authenticated user found. Verify user first!"`
// (CONFIRMED for a missing key), "" for nothing.
func refusal(body []byte) string {
	var answer struct {
		Message string `json:"message"`
		Code    string `json:"code"`
	}

	if json.Unmarshal(body, &answer) != nil {
		return ""
	}

	text := ""
	if code := prose.OneLine(answer.Code, maxTitle); code != "" {
		text += fmt.Sprintf(", code %q", code)
	}

	if message := prose.OneLine(answer.Message, maxTitle); message != "" {
		text += fmt.Sprintf(", %q", message)
	}

	return text
}

// blockedError is ErrBlocked for resp, a web page or another answer
// that isn't the API's, with its status, cf-ray and title, if any.
func blockedError(resp *http.Response, body []byte) error {
	text := fmt.Sprintf("status %d", resp.StatusCode)

	ray := strings.Map(func(r rune) rune {
		if r == '-' || r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' {
			return r
		}

		return -1
	}, resp.Header.Get("Cf-Ray"))
	if ray != "" {
		text += ", cf-ray " + ray[:min(len(ray), maxRay)]
	}

	if title := pageTitle(body); title != "" {
		text += fmt.Sprintf(", page %q", title)
	}

	return fmt.Errorf("%w: %s", ErrBlocked, text)
}

// pageTitle is the title of a web page, on one line, of at most maxTitle
// characters, "" without one.
func pageTitle(body []byte) string {
	page := string(body)
	lower := lowerASCII(page)

	start := strings.Index(lower, "<title")
	if start < 0 {
		return ""
	}

	open := strings.IndexByte(page[start:], '>')
	if open < 0 {
		return ""
	}

	from := start + open + 1
	title := page[from:]

	if end := strings.Index(lower[from:], "</title"); end >= 0 {
		title = title[:end]
	}

	return prose.OneLine(html.UnescapeString(title), maxTitle)
}

// lowerASCII is s with A-Z in lower case and all else as it is, so that
// its offsets are s's: strings.ToLower changes the length of some
// letters, e.g. İ, and of bytes that aren't UTF-8.
func lowerASCII(s string) string {
	b := []byte(s)

	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + 'a' - 'A'
		}
	}

	return string(b)
}
