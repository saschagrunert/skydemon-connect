package openaip

import (
	"context"
	"fmt"
	"log"
	"math"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// How far openAIP's item may be from SkyDemon's point, by the point's
// type.
const (
	// aerodromeM is as for the sim's airports.
	aerodromeM = position.AerodromeMatchM
	// radioAidM is as for the sim's VOR or NDB.
	radioAidM = position.MetersPerNM / 4
	// reportingM is a guess: SkyDemon's and openAIP's positions of a
	// reporting point differ more than a navaid's. The log tells how far
	// each was, to tune it by.
	reportingM = 300
	// unknownM is for a point SkyDemon knows no type of: only one right
	// on a reporting point gets its name.
	unknownM = 100
	// edgeM is how close to a tile's edge a point brings in the tile
	// beyond it too: more than the radii above.
	edgeM = 2000
	// maxIdent is the avionics' longest ident; maxName the longest name
	// kept, e.g. for the EFB's column.
	maxIdent = 5
	maxName  = 40
	// retryLater is when to ask again after an error without a back-off,
	// e.g. offline; minRetry the least wait, also after a back-off of a
	// second.
	retryLater = 5 * time.Minute
	minRetry   = time.Minute
)

// Point is a route's point to name: its position and SkyDemon's type of
// it, e.g. Aerodrome, RadioAid, ReportingPoint or Unknown.
type Point struct {
	Lat, Lon float64
	Type     string
}

// Name is a point's name from openAIP: Name in full, e.g. "ECHO (EDQD)",
// and Ident for the avionics, e.g. "E", of 1 to 5 of A-Z and 0-9. Both are
// "" for a point openAIP has nothing at.
type Name struct {
	Name, Ident string
}

// kind is what a point is looked up as.
type kind int

const (
	kindUnknown kind = iota
	kindAerodrome
	kindRadioAid
	kindReporting
)

// kindOf is the kind of SkyDemon's type: any it doesn't name, e.g. a
// user's point, is Unknown.
func kindOf(typ string) kind {
	switch {
	case strings.EqualFold(typ, "Aerodrome"):
		return kindAerodrome
	case strings.EqualFold(typ, "RadioAid"):
		return kindRadioAid
	case strings.EqualFold(typ, "ReportingPoint"):
		return kindReporting
	default:
		return kindUnknown
	}
}

// endpoints are what a kind is looked up in: a reporting point's airports
// too, for their ICAO codes.
func (k kind) endpoints() []Endpoint {
	switch k {
	case kindAerodrome:
		return []Endpoint{Airports}
	case kindRadioAid:
		return []Endpoint{Navaids}
	case kindReporting, kindUnknown:
		return []Endpoint{ReportingPoints, Airports}
	}

	return nil
}

// radiusM is how far a kind's item may be.
func (k kind) radiusM() float64 {
	switch k {
	case kindAerodrome:
		return aerodromeM
	case kindRadioAid:
		return radioAidM
	case kindReporting:
		return reportingM
	case kindUnknown:
		return unknownM
	}

	return 0
}

// takes reports whether an item of endpoint can be a point of kind k: a radio
// aid is an NDB or a VOR of any sort (openAIP's types 2 to 8), not a DME
// or TACAN alone. Filtered here, not in the request, which then needs no
// array parameter.
func (k kind) takes(endpoint Endpoint, item *Item) bool {
	switch k {
	case kindAerodrome:
		return endpoint == Airports
	case kindRadioAid:
		const ndb, dvortac = 2, 8

		return endpoint == Navaids && item.Type >= ndb && item.Type <= dvortac
	case kindReporting, kindUnknown:
		return endpoint == ReportingPoints
	}

	return false
}

// lister is what a Namer asks: a Client, or a test's.
type lister interface {
	List(ctx context.Context, ep Endpoint, t Tile) ([]Item, error)
	// Backoff is how long it asks nothing more, 0 when it asks.
	Backoff() time.Duration
}

// Namer names points from openAIP: from the tiles kept, else asked for.
type Namer struct {
	client lister
	cache  *Cache
	log    *log.Logger

	mu sync.Mutex
	// lastErr is the text of the last naming's error, "" for none, and
	// lastNames the names logged last.
	lastErr   string
	lastNames []Name
}

// NewNamer returns a namer that asks c, keeping tiles in cache and logging
// to l.
func NewNamer(c *Client, cache *Cache, l *log.Logger) *Namer {
	return &Namer{client: c, cache: cache, log: l, mu: sync.Mutex{}, lastErr: "", lastNames: nil}
}

// need is a tile of an endpoint.
type need struct {
	ep   Endpoint
	tile Tile
}

// Kept is Names from the tiles kept only, fresh or not, without asking
// openAIP: quick, for a route about to be served. A point in a tile not
// kept has no name.
func (n *Namer) Kept(points []Point) []Name {
	items := map[Endpoint][]Item{}

	for _, want := range needsOf(points) {
		kept, _, _ := n.cache.Get(want.ep, want.tile)
		items[want.ep] = append(items[want.ep], kept...)
	}

	return n.match(points, items)
}

// Names is a name for each of points, empty for those openAIP has nothing
// at, and how long to wait before asking again, 0 for all named that
// openAIP has. Tiles are asked for only while openAIP answers: after an
// error, or with ctx done, the rest come from the cache, if kept, and the
// wait is the client's back-off, else retryLater; with ctx done it is 0.
func (n *Namer) Names(ctx context.Context, points []Point) ([]Name, time.Duration) {
	items := map[Endpoint][]Item{}

	var failed error

	for _, want := range needsOf(points) {
		got, err := n.tile(ctx, want, failed != nil)
		if err != nil && failed == nil {
			failed = err
		}

		items[want.ep] = append(items[want.ep], got...)
	}

	names := n.match(points, items)

	if failed == nil {
		n.failed("")
	}

	// Stopping, there is no one to tell, nor a reason to try again.
	if failed == nil || ctx.Err() != nil {
		return names, 0
	}

	retry := n.client.Backoff()
	if retry <= 0 {
		retry = retryLater
	}

	retry = max(retry, minRetry)

	// Tried again and again, e.g. with a key refused for good, the log
	// tells only of another error.
	if n.failed(failed.Error()) {
		n.log.Printf("route: names from openAIP: %v; using those kept only, trying again in %s",
			failed, retry.Round(time.Second))
	}

	return names, retry
}

// failed notes the error text of the last naming, "" for none, and
// reports whether it is another than before.
func (n *Namer) failed(text string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()

	changed := text != n.lastErr
	n.lastErr = text

	return changed
}

// needsOf is the tiles of each endpoint that points need.
func needsOf(points []Point) []need {
	var needs []need

	for _, p := range points {
		for _, ep := range kindOf(p.Type).endpoints() {
			for _, t := range tilesAround(p.Lat, p.Lon) {
				if want := (need{ep: ep, tile: t}); !slices.Contains(needs, want) {
					needs = append(needs, want)
				}
			}
		}
	}

	return needs
}

// tile is want's items: kept and fresh, else asked for unless offline,
// else kept, if stale. An error is the request's.
func (n *Namer) tile(ctx context.Context, want need, offline bool) ([]Item, error) {
	kept, fresh, ok := n.cache.Get(want.ep, want.tile)
	if (ok && fresh) || offline {
		return kept, nil
	}

	if ctx.Err() != nil {
		return kept, fmt.Errorf("openAIP: %w", ctx.Err())
	}

	got, err := n.client.List(ctx, want.ep, want.tile)
	if err != nil {
		return kept, err
	}

	err = n.cache.Put(want.ep, want.tile, got)
	if err != nil {
		n.log.Printf("route: names from openAIP: %v", err)
	}

	return got, nil
}

// match names each point by the nearest item it takes within its kind's
// radius, and logs how many were named, and how far each was, unless the
// names are those logged last.
func (n *Namer) match(points []Point, items map[Endpoint][]Item) []Name {
	icao := map[string]string{}

	for _, a := range items[Airports] {
		if a.ID != "" && validIdent(a.ICAO) {
			icao[a.ID] = a.ICAO
		}
	}

	names := make([]Name, len(points))
	dists := make([]float64, len(points))

	for i, p := range points {
		it, ep, dist := nearest(p, kindOf(p.Type), items)
		if it != nil {
			names[i], dists[i] = nameOf(it, ep, icao), dist
		}
	}

	n.mu.Lock()
	same := slices.Equal(names, n.lastNames)
	n.lastNames = names
	n.mu.Unlock()

	if !same {
		n.logNames(points, names, dists)
	}

	return names
}

// logNames logs the points named, how far openAIP's item was, and how
// many.
func (n *Namer) logNames(points []Point, names []Name, dists []float64) {
	named := 0

	for i, name := range names {
		if name.Name == "" {
			continue
		}

		named++

		n.log.Printf("route: point %d (%s) is openAIP's %q, %.0f m away",
			i+1, points[i].Type, name.Name, dists[i])
	}

	if named > 0 {
		n.log.Printf("route: names of %d of %d points from openAIP (www.openaip.net)",
			named, len(points))
	}
}

// nearest is the item nearest to p of those pointKind takes, within its
// radius, the item's endpoint and its distance in metres; nil without.
func nearest(p Point, pointKind kind, items map[Endpoint][]Item) (*Item, Endpoint, float64) {
	var (
		best   *Item
		bestEp Endpoint
	)

	bestM := pointKind.radiusM()

	for _, endpoint := range pointKind.endpoints() {
		for i := range items[endpoint] {
			item := &items[endpoint][i]
			if !pointKind.takes(endpoint, item) {
				continue
			}

			if d := position.DistanceM(p.Lat, p.Lon, item.Lat, item.Lon); d <= bestM {
				best, bestEp, bestM = item, endpoint, d
			}
		}
	}

	return best, bestEp, bestM
}

// nameOf is item's name, a reporting point's with the ICAO code of its
// first airport that has one, e.g. "ECHO (EDQD)". The ident is an
// airport's ICAO code or a navaid's identifier, else made from the name.
func nameOf(item *Item, endpoint Endpoint, icao map[string]string) Name {
	name := cleanName(item.Name)
	if name == "" {
		return Name{}
	}

	switch endpoint {
	case Airports:
		if validIdent(item.ICAO) {
			return Name{Name: name, Ident: item.ICAO}
		}
	case Navaids:
		if validIdent(item.Identifier) {
			return Name{Name: name, Ident: item.Identifier}
		}
	case ReportingPoints:
		for _, id := range item.Airports {
			if code := icao[id]; code != "" {
				return Name{Name: name + " (" + code + ")", Ident: identOf(name)}
			}
		}
	}

	return Name{Name: name, Ident: identOf(name)}
}

// tilesAround are the tiles a point's items may be in: its own, and
// those within edgeM of it.
func tilesAround(lat, lon float64) []Tile {
	const (
		mPerDeg = 2 * math.Pi * 6371008.8 / 360
		maxLat  = 90 - 1e-9
		halfLon = 180
		minCos  = 1e-6
	)

	dLat := edgeM / mPerDeg
	// Near the poles a degree of longitude is short: there, the tiles
	// around are all of the latitude's.
	dLon := min(dLat/math.Max(math.Cos(lat*math.Pi/halfLon), minCos), halfLon)

	var tiles []Tile

	for _, y := range []float64{lat - dLat, lat, lat + dLat} {
		y = math.Max(-maxLat, math.Min(y, maxLat))

		for _, x := range []float64{lon - dLon, lon, lon + dLon} {
			if t := TileOf(y, x); !slices.Contains(tiles, t) {
				tiles = append(tiles, t)
			}
		}
	}

	return tiles
}

// cleanName is a name on one line, without control characters, of at
// most maxName characters.
func cleanName(s string) string {
	s = strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || !unicode.IsPrint(r) && !unicode.IsSpace(r) {
			return -1
		}

		return r
	}, s)), " ")

	if r := []rune(s); len(r) > maxName {
		s = strings.TrimSpace(string(r[:maxName]))
	}

	return s
}

// validIdent reports whether s can be an ident in the avionics: 1 to 5 of
// A-Z and 0-9.
func validIdent(s string) bool {
	return s != "" && len(s) <= maxIdent && strings.IndexFunc(s, func(r rune) bool {
		return !isIdentRune(r)
	}) < 0
}

func isIdentRune(r rune) bool { return r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' }

// phonetic is the ICAO spelling alphabet, with the spellings in use: each
// word stands for its first letter.
const phonetic = "ALFA ALPHA BRAVO CHARLIE DELTA ECHO FOXTROT GOLF HOTEL INDIA JULIET " +
	"JULIETT KILO LIMA MIKE NOVEMBER OSCAR PAPA QUEBEC ROMEO SIERRA TANGO UNIFORM " +
	"VICTOR WHISKEY WHISKY XRAY YANKEE ZULU"

// maxDigits is how many digits at a name's end an ident keeps.
const maxDigits = 3

// identOf is an ident made from a name, "" for none: what is in brackets
// is left out, letters are folded to A-Z, e.g. Ä to A, spelled letters
// shortened, e.g. "NOVEMBER 1" to N1, and the rest cut to 5 characters,
// keeping a number at the end, e.g. "AUTOBAHN 3" to AUTO3.
func identOf(name string) string {
	s := fold(strings.ToUpper(dropBrackets(name)))
	s = strings.ReplaceAll(s, "X-RAY", "XRAY")

	words := strings.FieldsFunc(s, func(r rune) bool { return !isIdentRune(r) })
	spelled := strings.Fields(phonetic)

	for i, w := range words {
		if slices.Contains(spelled, w) {
			words[i] = w[:1]
		}
	}

	id := strings.Join(words, "")
	if len(id) <= maxIdent {
		return id
	}

	last := words[len(words)-1]
	if len(words) > 1 && len(last) <= maxDigits && strings.Trim(last, "0123456789") == "" {
		return id[:maxIdent-len(last)] + last
	}

	return id[:maxIdent]
}

// dropBrackets is s without what is in round brackets.
func dropBrackets(s string) string {
	var b strings.Builder

	depth := 0

	for _, r := range s {
		switch {
		case r == '(':
			depth++
		case r == ')' && depth > 0:
			depth--
		case depth == 0:
			b.WriteRune(r)
		}
	}

	return b.String()
}

// fold replaces the capital letters of European alphabets with A-Z.
func fold(s string) string {
	return strings.NewReplacer(
		"À", "A", "Á", "A", "Â", "A", "Ã", "A", "Ä", "A", "Å", "A", "Ą", "A", "Ă", "A",
		"Æ", "AE", "Ç", "C", "Ć", "C", "Č", "C", "Ď", "D", "Đ", "D",
		"È", "E", "É", "E", "Ê", "E", "Ë", "E", "Ę", "E", "Ě", "E", "Ğ", "G",
		"Ì", "I", "Í", "I", "Î", "I", "Ï", "I", "İ", "I",
		"Ł", "L", "Ľ", "L", "Ĺ", "L", "Ñ", "N", "Ń", "N", "Ň", "N",
		"Ò", "O", "Ó", "O", "Ô", "O", "Õ", "O", "Ö", "O", "Ø", "O", "Ő", "O", "Œ", "OE",
		"Ř", "R", "Ŕ", "R", "Ś", "S", "Š", "S", "Ş", "S", "ß", "SS", "ẞ", "SS",
		"Ť", "T", "Ţ", "T", "Þ", "TH",
		"Ù", "U", "Ú", "U", "Û", "U", "Ü", "U", "Ů", "U", "Ű", "U",
		"Ý", "Y", "Ÿ", "Y", "Ź", "Z", "Ż", "Z", "Ž", "Z",
	).Replace(s)
}
