package webplan

import (
	"cmp"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// A route as text is what a pilot types, EDKB EDFE, or pastes of another program,
// as Navigraph Charts has it or a flight plan: EDKB DCT 503338N0071029E DCT EDFE.
// It becomes a file for open, see quickMade, by the points the page knows:
// airfields, radio aids, reporting points and positions. It has no airways, and
// of the waypoints of instrument flight those of Germany and of files opened, and
// tells which words it didn't know, as nobody would see a point left out.

// markPastedRoute is behind the root's end of a pasted route, see markRE.
const markPastedRoute = "\n<!-- SkyDemonConnect: pasted route -->"

// pastedName is behind the title in the name of a pasted route's file.
const pastedName = "pasted"

const (
	// maxText is how much of a text is read: no flight plan is as long.
	maxText = 20000
	// mostWords is how many words the longest name has that is looked for.
	mostWords = 3
)

var (
	// messageRE is a flight plan as it is filed: its departure, its route and its
	// destination, each with the time behind it, or with none.
	messageRE = regexp.MustCompile(
		`(?is)\(FPL.*?-\s*([A-Z]{4})(?:\d{4})?\s*-\s*` +
			`([KNM]\d{3,4}.*?)-\s*([A-Z]{4})(?:\d{4})?[\s)-]`)
	// speedRE is a speed with the altitude in a flight plan: N0110A045, M078F330,
	// N0110VFR, or K0200S0150 in metres, which isn't read.
	speedRE = regexp.MustCompile(
		`^(?:[KN]\d{4}|M\d{3})(?:([AF])(\d{3})|[MS]\d{4}|VFR)$`)
	// airwayRE is an airway: Z850, UL603, T161Z.
	airwayRE = regexp.MustCompile(`^[UKST]?[A-Z]\d{1,3}[A-Z]?$`)
	// behindRE is the runway behind an airfield, as Charts has it: EDKB/29.
	behindRE = regexp.MustCompile(`^(?:RW)?\d{2}[LCR]?$`)
	// singleRE is what no code is: a single character but for a letter, as E is the
	// reporting point of many airfields.
	singleRE = regexp.MustCompile(`^[^A-Z]?$`)
	// plainRE are the words between the points that say nothing of them.
	plainRE = regexp.MustCompile(`^(?:DCT|DIRECT|VIA|VFR|IFR|GAT|OAT)$`)
	// betweenRE is what parts the words.
	betweenRE = regexp.MustCompile(`[\s,;>→–—|()]+`)
)

// pastedText is what a text says, its points at the altitudes it has, 0 for
// none.
type pastedText struct {
	Points  []RoutePoint
	Unknown []string
	// Whole is whether its first and its last word are points.
	Whole bool
}

// routeText answers routeText.
func (p *Planner) routeText(arg RouteTextArg) (RouteText, error) {
	read := p.readText(arg.Text)
	out := RouteText{
		Points: read.Points, Unknown: read.Unknown, Whole: read.Whole, NM: 0,
	}

	for i := 1; i < len(out.Points); i++ {
		a, b := &out.Points[i-1], &out.Points[i]
		nm := position.DistanceM(a.Lat, a.Lon, b.Lat, b.Lon) / position.MetersPerNM
		b.NM = tenth(nm)
		out.NM += nm
	}

	out.NM = tenth(out.NM)

	return out, nil
}

// paste answers paste.
func (p *Planner) paste(arg PasteArg) (PastedFile, []byte, error) {
	c, err := p.pastedIn(arg)
	if err != nil {
		return PastedFile{}, nil, err
	}

	read := p.readText(arg.Text)
	if n := len(read.Points); !read.Whole || n < minPoints || n > maxPoints {
		return PastedFile{}, nil, problem(ProblemBadCall, strconv.Itoa(n)+" points")
	}

	points := make([]flightplan.Point, len(read.Points))
	for i := range read.Points {
		one := &read.Points[i]
		points[i] = *filePoint(one.Lat, one.Lon, one.Kind)
		points[i].LevelFt, points[i].FlightLevel = one.LevelFt, one.FlightLevel
	}

	kind := mark{Pasted: true}

	if len(points) == minPoints {
		if near(&points[0], &points[1]) {
			return PastedFile{}, nil, problem(ProblemBadCall, "too near")
		}

		kind = mark{Direct: true}
	}

	r := p.quickRoute(c, points)
	r.LevelFt, r.FlightLevel = points[1].LevelFt, points[1].FlightLevel

	return p.quickMade(r, c, read.Points[0].ID+"-"+read.Points[len(points)-1].ID, kind)
}

// pastedIn is the aircraft that arg asks for.
func (p *Planner) pastedIn(arg PasteArg) (*craft, error) {
	if arg.Aircraft == "" && arg.Ready != "" {
		return readyCraft(arg.Ready)
	}

	return p.craftOf(arg.Aircraft)
}

// readText reads a route as text.
func (p *Planner) readText(text string) pastedText {
	words := wordsOf(text)
	if len(words) == 0 {
		return pastedText{}
	}

	return p.readWords(words, p.named(words))
}

// readWords reads the words of a route, one or more, by the points that they may
// be.
func (p *Planner) readWords(words []string, named map[string][]candidate) pastedText {
	t := &textReader{
		Planner: p, Words: words, Named: named, First: 0, Last: 0, From: nil, Dest: nil,
		Level: 0, IsFL: false, Out: pastedText{Points: nil, Unknown: nil, Whole: true},
	}
	t.ends()

	for i := 0; i < len(t.Words); {
		i += t.take(i)
	}

	t.levels()

	return t.Out
}

// wordsOf are the words of a route, without what says nothing of its points: of
// a flight plan as filed from the departure to the destination.
func wordsOf(text string) []string {
	text = text[:min(len(text), maxText)]
	if part := messageRE.FindStringSubmatch(text + "\n"); part != nil {
		text = part[1] + " " + part[2] + " " + part[3]
	}

	words := betweenRE.Split(strings.ToUpper(text), -1)

	for i := range words {
		words[i] = strings.Trim(words[i], "-.:/")
	}

	return slices.DeleteFunc(words, func(word string) bool {
		return word == "" || plainRE.MatchString(word)
	})
}

// withoutRunway is the word of an airfield without its runway.
func withoutRunway(word string) string {
	before, after, has := strings.Cut(word, "/")
	if has && behindRE.MatchString(after) {
		return before
	}

	return word
}

// textReader reads the words of a route one after the other.
type textReader struct {
	*Planner

	Words []string
	// Named are the points that may be meant, see named.
	Named map[string][]candidate
	// First and Last are where the first and the last word are that aren't of the
	// altitude, and From and Dest the airfields of these, nil for none.
	First, Last int
	From, Dest  *place
	// Level is the altitude from here on, 0 for none yet, and IsFL whether that
	// is a flight level.
	Level int
	IsFL  bool
	Out   pastedText
}

// ends finds the airfields of the first and the last word. Of one whose code
// another has, too, it is the nearest to the other end, and one of that name comes
// before a code that is none of an airfield, or of one on another continent.
func (t *textReader) ends() {
	t.First, t.Last = 0, len(t.Words)-1
	for t.First < t.Last && speedRE.MatchString(t.Words[t.First]) {
		t.First++
	}

	for t.First < t.Last && speedRE.MatchString(t.Words[t.Last]) {
		t.Last--
	}

	first, last := withoutRunway(t.Words[t.First]), withoutRunway(t.Words[t.Last])
	t.From, t.Dest = t.places.ends(first, last)
	t.Dest = t.orNamed(t.Dest, last, t.From)
	t.From = t.orNamed(t.From, first, t.Dest)
}

// orNamed is the airfield of a code at an end of the route, or else the nearest to
// the one at its other end, nil for not known, whose whole name that is.
func (t *textReader) orNamed(coded *place, word string, other *place) *place {
	nmTo := func(lat, lon float64) float64 {
		if other == nil {
			return 0
		}

		return position.DistanceM(lat, lon, other.Lat, other.Lon) / position.MetersPerNM
	}

	if coded != nil && nmTo(coded.Lat, coded.Lon) <= farthestNM {
		return coded
	}

	best, least := coded, math.Inf(1)

	for i := range t.Named[word] {
		one := &t.Named[word][i]
		if one.Kind != PointAerodrome || one.Small || one.Match != matchName {
			continue
		}

		if nm := nmTo(one.Point.Lat, one.Point.Lon); nm <= farthestNM && nm < least {
			best, least = t.places.at(one.Point.Lat, one.Point.Lon, PointAerodrome), nm
		}
	}

	return best
}

// take reads the words at i, and says how many it took.
func (t *textReader) take(i int) int {
	word := t.Words[i]
	if t.takeLevel(word) {
		return 1
	}

	for n := min(mostWords, len(t.Words)-i); n > 0; n-- {
		if t.takePoint(strings.Join(t.Words[i:i+n], " "), i, n) {
			return n
		}
	}

	if t.takeBehind(word, i) {
		return 1
	}

	// EDKB-SGB-EDFE.
	if parts := strings.Split(word, "-"); len(parts) > 1 {
		t.split(i, parts)

		return 0
	}

	t.leaveOut(word, i)

	return 1
}

// leaveOut notes that the word at i isn't known.
func (t *textReader) leaveOut(word string, i int) {
	// The altitude changes at a point that isn't known, too.
	if before, after, has := strings.Cut(word, "/"); has && t.takeLevel(after) {
		word = before
	}

	if !slices.Contains(t.Out.Unknown, word) {
		t.Out.Unknown = append(t.Out.Unknown, word)
	}

	if i == t.First || i == t.Last {
		t.Out.Whole = false
	}
}

// split has parts in the place of the word at i.
func (t *textReader) split(i int, parts []string) {
	isEnd := i == t.First || i == t.Last

	t.Words = slices.Replace(t.Words, i, i+1, parts...)
	t.Last += len(parts) - 1

	if isEnd {
		t.ends()
	}
}

// takeBehind takes a point with its altitude or an airfield with its runway
// behind it, and says whether the word is one.
func (t *textReader) takeBehind(word string, i int) bool {
	before, after, has := strings.Cut(word, "/")
	if !has || !speedRE.MatchString(after) && !behindRE.MatchString(after) ||
		!t.takePoint(before, i, 1) {
		return false
	}

	// That point is where it changes, so it is that of the legs behind it.
	t.takeLevel(after)

	return true
}

// takeLevel takes the altitude of a word as a flight plan has it, and says
// whether it is one: without an altitude, as N0110VFR, it stays.
func (t *textReader) takeLevel(word string) bool {
	part := speedRE.FindStringSubmatch(word)
	if part == nil {
		return false
	}

	level, _ := strconv.Atoi(part[2])
	if level > 0 {
		t.Level, t.IsFL = level*feetPerFlightLevel, part[1] == "F"
	}

	return true
}

// takePoint takes the point that text is, n words from i on, and says whether it
// is one.
func (t *textReader) takePoint(text string, i, n int) bool {
	one := t.pointAt(text, i, n)
	if one == nil {
		return false
	}

	name := t.pointOf(one.Point)
	out := RoutePoint{
		Own: nil, Lat: one.Point.Lat, Lon: one.Point.Lon, Kind: name.Kind,
		ID: cmp.Or(name.ID, one.Ident), Coded: name.Coded, Name: name.Name,
		LevelFt: 0, FlightLevel: false, LevelAtEnd: false, NM: 0,
	}

	if n := len(t.Out.Points); n > 0 {
		if last := &t.Out.Points[n-1]; last.isSame(&out) {
			// EDKB EDKB/29, or an airfield behind the radio aid on it.
			if !last.hides(&out) {
				out.LevelFt, out.FlightLevel = last.LevelFt, last.FlightLevel
				*last = out
			}

			return true
		}

		out.LevelFt, out.FlightLevel = t.Level, t.IsFL
	}

	t.Out.Points = append(t.Out.Points, out)

	return true
}

// pointAt is the point that text is, n words from i on, nil for none: of several
// of a code or a name the one that is meant, see nearest, but none far off the way.
func (t *textReader) pointAt(text string, i, n int) *candidate {
	lat, lon, ok := positionOf(text)
	if ok {
		return &candidate{
			Point: filePoint(lat, lon, PointWaypoint), Kind: PointWaypoint, Ident: text,
		}
	}

	if field := t.endAt(i, n); field != nil {
		return field.candidate()
	}

	isEnd := i == t.First || i+n-1 == t.Last

	one := t.nearest(t.Named[text], !isEnd && airwayRE.MatchString(text), isEnd)
	if one != nil && one.Match == matchName && one.Kind == PointRadioAid {
		return t.orItsField(one, text)
	}

	return one
}

// orItsField is the airfield that one, a radio aid of the name, is beside, if it
// has that in its name, else one: only the radio aid of "Frankfurt-Hahn" is called
// "Hahn" alone, but who types that means the airfield.
func (t *textReader) orItsField(one *candidate, name string) *candidate {
	field := t.places.at(one.Point.Lat, one.Point.Lon, PointAerodrome)
	if want := newSought(name); field == nil || field.Small ||
		want.matchesNames(field) == noMatch {
		return one
	}

	return field.candidate()
}

// candidate is the airfield a as what its code is typed for.
func (a *place) candidate() *candidate {
	return &candidate{Point: a.point(), Kind: a.Kind, Ident: a.Code}
}

// nearest is the one of several that is meant, nil for none: the nearest, see
// away, but a reporting point for an airfield of the text before others,
// as each airfield has an E, and an airfield before the radio aid of its name. What
// looks like an airway is one but for reporting points for one of the text. At an end
// of the route an airfield is before all others.
func (t *textReader) nearest(all []candidate, isAirway, isEnd bool) *candidate {
	var best *candidate

	for i := range all {
		one := &all[i]
		if isAirway && t.fieldsOf(one) != fieldsHere {
			continue
		}

		away, ok := t.away(one.Point)
		one.Off = away

		if ok && (best == nil || cmp.Or(cmp.Compare(one.Match, best.Match),
			compareBools(one.Small, best.Small),
			compareBools(isEnd && !one.IsField, isEnd && !best.IsField),
			cmp.Compare(t.fieldsOf(one), t.fieldsOf(best)),
			cmp.Compare(one.off(), best.off())) < 0) {
			best = one
		}
	}

	return best
}

// ofFields is whether a point is a reporting point for an airfield of the text,
// the best first.
type ofFields int

const (
	fieldsHere ofFields = iota
	// noFields is any other kind, and one that nobody knows the airfields of.
	noFields
	fieldsElsewhere
)

func (t *textReader) fieldsOf(one *candidate) ofFields {
	if one.Fields == "" {
		return noFields
	}

	fields := strings.Fields(one.Fields)

	if slices.ContainsFunc(t.Words, func(word string) bool {
		// Without the runway or the altitude behind it.
		code, _, _ := strings.Cut(word, "/")

		return slices.Contains(fields, code)
	}) {
		return fieldsHere
	}

	return fieldsElsewhere
}

// endAt is the airfield of the first or the last word, nil for none and for any
// other word.
func (t *textReader) endAt(i, n int) *place {
	switch {
	case n != 1:
		return nil
	case i == t.First:
		return t.From
	case i == t.Last:
		return t.Dest
	}

	return nil
}

// away is how far one is from the point before, in NM, with how much longer it
// makes the way from there to the destination, as nobody turns back for a point:
// the least is meant. And whether it may be meant, see farthestNM. The first point
// is the nearest to the destination.
func (t *textReader) away(one *flightplan.Point) (float64, bool) {
	if len(t.Out.Points) == 0 {
		if t.Dest == nil {
			return 0, true
		}

		return position.DistanceM(one.Lat, one.Lon, t.Dest.Lat, t.Dest.Lon) /
			position.MetersPerNM, true
	}

	before := &t.Out.Points[len(t.Out.Points)-1]
	away := position.DistanceM(before.Lat, before.Lon, one.Lat, one.Lon) / position.MetersPerNM

	if t.Dest == nil {
		return away, away <= farthestNM
	}

	_, more := leastDetour(one, []RoutePoint{
		*before, {Lat: t.Dest.Lat, Lon: t.Dest.Lon},
	})

	return away + more, more <= farthestNM
}

// levels has the points before the first altitude at that one.
func (t *textReader) levels() {
	all := t.Out.Points

	first := slices.IndexFunc(all, func(one RoutePoint) bool { return one.LevelFt > 0 })
	for i := 1; i < first; i++ {
		all[i].LevelFt, all[i].FlightLevel = all[first].LevelFt, all[first].FlightLevel
	}
}

// named are the points whose code or whole name is one of the words, or some of
// them that follow each other, of each of the routes: all in one go, as there are
// tens of thousands.
func (p *Planner) named(routes ...[]string) map[string][]candidate {
	all := wantedTexts{
		Found: make(map[string][]candidate), Names: make(map[[2]byte][]wantedName),
	}

	for _, words := range routes {
		all.wantWords(words)
	}

	p.eachPoint(all.take)

	return all.Found
}

// wantedTexts are texts that may be points, and the points they are.
type wantedTexts struct {
	Found map[string][]candidate
	// Names are those that may be names, by their first two letters.
	Names map[[2]byte][]wantedName
}

// wantedName is a text that may be a name, as names are compared.
type wantedName struct{ Text, Plain string }

// wantWords has what may be points of the words of a route looked for.
func (w *wantedTexts) wantWords(words []string) {
	for i, word := range words {
		for n := 1; n <= mostWords && i+n <= len(words); n++ {
			w.want(strings.Join(words[i:i+n], " "))
		}

		for _, part := range strings.FieldsFunc(word, func(r rune) bool {
			return r == '/' || r == '-'
		}) {
			w.want(part)
		}
	}
}

// want has a text looked for.
func (w *wantedTexts) want(text string) {
	if _, has := w.Found[text]; has || singleRE.MatchString(text) {
		return
	}

	w.Found[text] = nil

	for _, name := range plainNames(text) {
		if len(name) >= leastName {
			start := [2]byte{name[0], name[1]}
			w.Names[start] = append(w.Names[start], wantedName{Text: text, Plain: name})
		}
	}
}

// take notes a point with the texts that are it.
func (w *wantedTexts) take(point *place) {
	one := candidate{
		likely: likelyOf(point, matchCode, false, 0), Point: nil, Kind: point.Kind,
		Ident: cmp.Or(point.Code, point.Name), Fields: point.Fields, At: 0,
	}

	code := strings.ToUpper(point.Code)
	if _, has := w.Found[code]; has {
		one.Point = filePoint(point.Lat, point.Lon, point.Kind)
		w.Found[code] = append(w.Found[code], one)
	}

	w.takeNamed(point, point.Name, &one)

	for _, name := range point.Also {
		w.takeNamed(point, name, &one)
	}
}

// takeNamed notes a point with the texts that are a name of it, but for its code,
// as one.
func (w *wantedTexts) takeNamed(point *place, name string, one *candidate) {
	if len(name) < leastName {
		return
	}

	if name[0] >= utf8.RuneSelf || name[1] >= utf8.RuneSelf {
		name = ident.Plain(name, ident.MaxName)
		if len(name) < leastName {
			return
		}
	}

	for _, want := range w.Names[[2]byte{capital(name[0]), capital(name[1])}] {
		word, whole := wordAt(name, want.Plain)
		if !strings.EqualFold(want.Text, point.Code) && word == 0 && whole {
			named := *one
			named.Point = filePoint(point.Lat, point.Lon, point.Kind)
			// Also of a radio aid that may be no more: another of its name far off is
			// less likely to be meant.
			named.Match = matchName
			w.Found[want.Text] = append(w.Found[want.Text], named)
		}
	}
}
