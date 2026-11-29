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
)

const (
	// defaultBaseURL is the spec's server.
	defaultBaseURL = "https://api.core.openaip.net/api"
	// keyHeader carries the API key, CONFIRMED: the spec also takes it as
	// the query parameter apiKey, which would put it into URLs, and so in
	// errors and logs. It is never sent that way.
	keyHeader = "X-Openaip-Api-Key"
	// pageLimit is the spec's limit, which it says usually defaults to
	// 1000.
	pageLimit = 1000
	// maxBody bounds a page: 1000 items take a few hundred KiB; maxErrBody
	// an error's answer, of which only a web page's title is used.
	maxBody    = 16 << 20
	maxErrBody = 64 << 10
)

// Endpoints of the Core API, the spec's paths without their slash.
const (
	Airports        Endpoint = "airports"
	Navaids         Endpoint = "navaids"
	ReportingPoints Endpoint = "reporting-points"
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
	}

	return "_id,name,geometry"
}

// listURL is the URL of one page of endpoint's items in a country, by
// its ISO 3166-1 alpha-2 code, e.g. DE.
//
// The spec's country parameter is CONFIRMED taken. Areas are never asked
// for: openAIP removed bbox and pos/dist from its public API in November
// 2026 (its issue #483), and a request with bbox is CONFIRMED to get
// Cloudflare's HTML 403, with any key. Points are matched here instead,
// against all of their countries' items.
func listURL(base string, endpoint Endpoint, country string, page int) string {
	query := url.Values{}
	query.Set("page", strconv.Itoa(page))
	query.Set("limit", strconv.Itoa(pageLimit))
	query.Set("fields", fieldsOf(endpoint))
	query.Set("country", country)

	return strings.TrimRight(base, "/") + "/" + string(endpoint) + "?" + query.Encode()
}

// apiPage is a page of a list.
//
// CONFIRMED: {limit, totalCount, totalPages, nextPage, page, items}, with
// nextPage only when another page follows. Pages follow by nextPage, else
// by totalPages, always after the page asked for: see decodePage.
type apiPage struct {
	Items      []apiItem `json:"items"`
	Page       int       `json:"page"`
	NextPage   int       `json:"nextPage"`
	TotalPages int       `json:"totalPages"`
}

// apiItem is an airport, navaid or reporting point of a page.
//
// CONFIRMED: _id, name and geometry, a GeoJSON Point, longitude first;
// an airport's icaoCode, absent for a strip; a navaid's identifier and
// type, the spec's number (0 DME, 2 NDB to 8 DVORTAC, see kind.takes);
// and a reporting point's airports, their IDs, taken also as objects
// with an _id, should openAIP ever expand them. A field gone missing, by
// another name, makes no error: see Namer.checkFields.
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

// decodePage is the items of page n, and the next page's number, 0 for
// none: always more than n, whatever the answer says, so that pages
// end.
func decodePage(b []byte, n int) ([]Item, int, error) {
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

	next := 0

	switch {
	case len(p.Items) == 0:
	case p.NextPage > n:
		next = p.NextPage
	case n < p.TotalPages:
		next = n + 1
	}

	if p.TotalPages > 0 && next > p.TotalPages {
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

// statusError is the error of an answer other than 200 OK with JSON, as
// of now, with body, up to maxErrBody of it.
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
		return &RateLimitError{RetryAfter: retryAfter(resp.Header.Get("Retry-After"), now)}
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
	if code := oneLine(answer.Code, maxTitle); code != "" {
		text += fmt.Sprintf(", code %q", code)
	}

	if message := oneLine(answer.Message, maxTitle); message != "" {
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

	start := strings.Index(strings.ToLower(page), "<title")
	if start < 0 {
		return ""
	}

	open := strings.IndexByte(page[start:], '>')
	if open < 0 {
		return ""
	}

	title := page[start+open+1:]
	if end := strings.Index(strings.ToLower(title), "</title"); end >= 0 {
		title = title[:end]
	}

	return oneLine(html.UnescapeString(title), maxTitle)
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
