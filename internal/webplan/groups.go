package webplan

import (
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The groups of a METAR and of a part of a TAF in plain words, see
// reports.go. A word is read only if all of it is one of a group. Any other
// one is told as it was sent, at its place, and never guessed: a pilot must be
// able to trust what is said, and see that there is more.

const (
	nbsp  = "\u00a0"
	minus = "\u2212"

	metresPerKm   = 1000
	metresPerMile = 1609.344
	// msToKt is a metre a second in knots.
	msToKt = float64(secondsPerHour) / position.MetersPerNM
	// hPaPerInHg is an inch of mercury in hPa.
	hPaPerInHg = 33.8639
	// ftPerLevel is what a height of clouds counts, in feet.
	ftPerLevel = 100
	farM       = 9999
	leastSeenM = 50
	hundred    = 100

	// mostUnread is how many words nobody knows a line has, as sent, each of
	// longestUnread characters at most: more of them it only mentions.
	mostUnread    = 3
	longestUnread = 12
	// gustyKt is how much more than their wind gusts are that stand beside
	// the compass, as the page's isGusty has it.
	gustyKt = 5
)

// slot is a place in the line, in the order of what matters to a pilot.
type slot int

const (
	slotWind slot = iota
	slotSight
	slotWeather
	slotRecent
	slotClouds
	slotShear
	slotTemp
	slotPressure
)

// blowing is the wind of a report.
type blowing struct {
	// From is nil where it isn't known, and with Any, from any side.
	From *int
	Any  bool
	// Kt is nil for not known, and Over is that it is more than that.
	Kt   *int
	Over bool
	// Gust is nil for none, and GustOver as Over.
	Gust     *int
	GustOver bool
	// Between is between which directions it is, clockwise, nil for not told.
	Between *[2]int
}

// counted is w for the distances, nil where it can't be counted. One from any
// side blows neither from ahead nor from behind.
func (w *blowing) counted() *distances.Wind {
	switch {
	case w == nil || w.Kt == nil || w.Over:
		return nil
	case w.Any:
		return &distances.Wind{Deg: 0, Kt: 0}
	case w.From == nil && *w.Kt > 0:
		return nil
	case w.From == nil:
		return &distances.Wind{Deg: 0, Kt: 0}
	}

	return &distances.Wind{Deg: *w.From, Kt: *w.Kt}
}

// mostKt is w at its strongest: a report without gusts says that there are
// none.
func (w *blowing) mostKt() *int {
	if w.Gust == nil {
		return w.Kt
	}

	return w.Gust
}

// layer is one of clouds, or of a vertical visibility.
type layer struct {
	// Amount is e.g. "few", or "" for not known how many.
	Amount string
	// Ft is above the ground, nil for not known.
	Ft *int
	// Kind is "CB" or "TCU", or "" for none, and Unsure is that it isn't known.
	Kind   string
	Unsure bool
}

// ceils reports whether l is a ceiling.
func (l *layer) ceils() bool {
	return l.Amount == overcast || l.Amount == broken || l.Amount == vertical
}

const (
	broken   = "broken"
	overcast = "overcast"
	vertical = "vertical visibility"

	noClouds = "no significant clouds"
	farWords = "10" + nbsp + "km or more"
)

// unread is a word nobody here knows, and where it stands.
type unread struct {
	At   slot
	Word string
}

// reading is what a METAR, or a part of a TAF, says: nil is what it doesn't.
type reading struct {
	Wind *blowing
	// Turns is between which directions the wind is, "" for not told.
	Turns string
	// CAVOK is that Sight, Weather and Clouds are its three.
	CAVOK bool
	// Sight has the visibility, then that to a side where it is less.
	Sight []string
	// SightM is the least of these, in metres, mostVisibilityM for 10 km or
	// more, nil for not known.
	SightM *int
	// Weather and Recent are empty for one that is over, see NSW.
	Weather, Recent []phenomenon
	// Clouds are in the text's order, and Sky what is said of none.
	Clouds []layer
	Sky    string
	Shear  bool
	// Temp and Pressure are the words of TempC and QNH, which are nil also
	// where they are only known not to be known.
	Temp, Pressure string
	TempC, QNH     *int
	Unread         []unread
	// More has what is in the text and isn't told, each once.
	More []string
}

// readGroups are the words of a METAR behind its time, or of a part of a TAF.
func readGroups(words []string) *reading {
	r := &reading{}
	last := slotWind

	for i := 0; i < len(words); {
		if name := restNamed(words[i]); name != "" {
			r.also(name)

			// Of a trend only the remarks behind it are named as well.
			if slices.Contains(words[i:], remarks) {
				r.also("remarks")
			}

			break
		}

		n, slot := r.take(words[i:])
		if n == 0 {
			r.Unread = append(r.Unread, unread{At: last, Word: words[i]})
			i++

			continue
		}

		if slot != nil {
			last = *slot
		}

		i += n
	}

	return r
}

const remarks = "RMK"

var trendRE = regexp.MustCompile(`^(?:BECMG|TEMPO|INTER|PROB\d\d|(?:FM|TL|AT)\d{4})$`)

// restNamed is what a word begins that isn't the present weather any more, ""
// for one that doesn't.
func restNamed(word string) string {
	switch {
	case word == remarks:
		return "remarks"
	case trendRE.MatchString(word):
		return "trend"
	}

	return ""
}

func (r *reading) also(name string) {
	if !slices.Contains(r.More, name) {
		r.More = append(r.More, name)
	}
}

// take reads the group that words start with: how many of them it has, 0 for
// one it doesn't know, and where it stands, nil for one that isn't told.
func (r *reading) take(words []string) (int, *slot) {
	for _, one := range []struct {
		at   slot
		read func([]string) int
	}{
		{slotWind, r.takeWind},
		{slotSight, r.takeSight},
		{slotClouds, r.takeClouds},
		{slotWeather, r.takeWeather},
		{slotShear, r.takeShear},
		{slotTemp, r.takeTemp},
		{slotPressure, r.takePressure},
	} {
		if n := one.read(words); n > 0 {
			return n, &one.at
		}
	}

	return r.takeUntold(words[0]), nil
}

var (
	windRE  = regexp.MustCompile(`^(\d{3}|VRB|///)(P?)(\d{2,3}|//)(?:G(P?)(\d{2,3}))?(KT|MPS)$`)
	turnsRE = regexp.MustCompile(`^(\d{3})V(\d{3})$`)
)

func (r *reading) takeWind(words []string) int {
	if r.Wind != nil {
		return r.takeTurns(words[0])
	}

	parts := windRE.FindStringSubmatch(words[0])
	if parts == nil {
		return 0
	}

	const from, over, speed, gustOver, gust, unit = 1, 2, 3, 4, 5, 6

	wind, ok := windOf(parts[from], parts[speed], parts[gust], parts[unit] == "MPS")
	if !ok || wind.Kt == nil && parts[over] != "" {
		return 0
	}

	wind.Over, wind.GustOver = parts[over] != "", parts[gustOver] != ""
	r.Wind = wind

	return 1
}

func (r *reading) takeTurns(word string) int {
	m := turnsRE.FindStringSubmatch(word)
	if m == nil || r.Turns != "" {
		return 0
	}

	from, until := numberOf(m[1]), numberOf(m[2])
	if !isCourse(from) || !isCourse(until) {
		return 0
	}

	r.Turns = turnsText(from, until)
	r.Wind.Between = &[2]int{from, until}

	return 1
}

// turnsText is e.g. "250° to 330°".
func turnsText(from, to int) string {
	return degreesOfWind(from) + " to" + nbsp + degreesOfWind(to)
}

func isCourse(deg int) bool { return deg > 0 && deg <= 360 }

// notKnown is what stands for a direction or a height that isn't known.
const notKnown = "///"

// windOf is the wind of a group's parts, each as sent, gust "" for none.
func windOf(from, speed, gust string, mps bool) (*blowing, bool) {
	out := &blowing{Any: from == "VRB"}

	if speed == "//" {
		return out, from == notKnown && gust == ""
	}

	out.Kt = knotsOf(speed, mps)
	if gust != "" {
		out.Gust = knotsOf(gust, mps)
	}

	if *out.Kt > mostWindKt ||
		out.Gust != nil && (*out.Gust <= *out.Kt || *out.Gust > mostWindKt) {
		return nil, false
	}

	ok := out.takeFrom(from)

	return out, ok
}

// takeFrom takes where w is from as sent, and reports whether it is anywhere:
// 000 is only a calm's.
func (w *blowing) takeFrom(from string) bool {
	if w.Any || from == notKnown {
		return true
	}

	w.From = new(numberOf(from))

	return isCourse(*w.From) || *w.From == 0 && *w.Kt == 0
}

func knotsOf(speed string, mps bool) *int {
	v := float64(numberOf(speed))
	if mps {
		v *= msToKt
	}

	return new(whole(v))
}

// numberOf is a text of digits, 0 for another one.
func numberOf(digits string) int {
	n, err := strconv.Atoi(digits)
	if err != nil {
		return 0
	}

	return n
}

var (
	metresRE = regexp.MustCompile(`^(\d{4})(?:NDV|(N|NE|E|SE|S|SW|W|NW))?$`)
	milesRE  = regexp.MustCompile(`^([MP]?)(\d{1,2})(?:/(\d{1,2}))?SM$`)
	wholeRE  = regexp.MustCompile(`^\d{1,2}$`)
)

func (r *reading) takeSight(words []string) int {
	word := words[0]

	switch {
	case word == "CAVOK":
		return r.takeCAVOK()
	case word == "////" && r.Sight == nil:
		r.Sight = []string{"visibility not known"}

		return 1
	}

	parts := metresRE.FindStringSubmatch(word)
	if parts == nil {
		return r.takeMiles(words)
	}

	// One to a side is behind that to most.
	metres := numberOf(parts[1])
	if (r.Sight == nil) != (parts[2] == "") || r.CAVOK || !isSight(metres) {
		return 0
	}

	text := metresText(metres)
	if parts[2] != "" {
		text += " in the" + nbsp + sideOf(parts[2])
	}

	r.Sight = append(r.Sight, text)
	r.sees(metres)

	return 1
}

func (r *reading) takeCAVOK() int {
	if r.Sight != nil || r.Weather != nil || r.hasSky() {
		return 0
	}

	r.CAVOK, r.Sight, r.Weather, r.Sky = true, []string{farWords}, []phenomenon{}, noClouds
	r.sees(mostVisibilityM)

	return 1
}

// takeMiles reads a visibility in statute miles, also of two words, "1 1/2SM".
func (r *reading) takeMiles(words []string) int {
	number, more := 1, 0

	if len(words) > 1 && wholeRE.MatchString(words[0]) {
		number, more = 2, numberOf(words[0])
	}

	parts := milesRE.FindStringSubmatch(words[number-1])
	if parts == nil || r.Sight != nil {
		return 0
	}

	miles, ok := milesOf(parts[2], parts[3])
	if !ok || more > 0 && (parts[1] != "" || parts[3] == "") {
		return 0
	}

	before := map[string]string{"M": "under" + nbsp, "P": overText(true)}[parts[1]]
	metres := int((float64(more) + miles) * metresPerMile)
	r.Sight = []string{before + shortText(metres)}
	// More than that is as far as such a station says, and less isn't that.
	r.sees(map[string]int{"P": mostVisibilityM, "M": metres - 1, "": metres}[parts[1]])

	return number
}

// sees notes a visibility for SightM: 10 km or more are 10 km.
func (r *reading) sees(metres int) {
	if metres >= farM {
		metres = mostVisibilityM
	}

	if r.SightM != nil {
		metres = min(metres, *r.SightM)
	}

	r.SightM = &metres
}

// milesOf are so many miles, or parts of one, "" for whole ones.
func milesOf(number, partsOfOne string) (float64, bool) {
	miles := numberOf(number)
	if partsOfOne == "" {
		return float64(miles), miles > 0
	}

	parts := numberOf(partsOfOne)

	return float64(miles) / float64(max(parts, 1)), miles > 0 && miles < parts
}

// isSight reports whether a visibility is in the steps of a METAR's: another
// one may be a part of another group.
func isSight(metres int) bool {
	const (
		fine, finely     = 50, 800
		middle, middling = 100, 5000
		coarse           = 1000
	)

	switch {
	case metres < finely:
		return metres%fine == 0
	case metres < middling:
		return metres%middle == 0
	}

	return metres%coarse == 0 || metres == farM
}

// metresText is a visibility as a METAR has it in metres.
func metresText(metres int) string {
	switch {
	case metres == farM:
		return farWords
	case metres < leastSeenM:
		return "under" + nbsp + strconv.Itoa(leastSeenM) + nbsp + "m"
	case metres < metresPerKm:
		return strconv.Itoa(metres) + nbsp + "m"
	}

	return shortText(metres)
}

// shortText is a distance down to 0.1 km, below 1 km to 100 m.
func shortText(metres int) string {
	hundreds := metres / hundred
	if metres < metresPerKm {
		return strconv.Itoa(hundreds*hundred) + nbsp + "m"
	}

	return strconv.FormatFloat(float64(hundreds)/tenths, 'f', -1, 64) + nbsp + "km"
}

func sideOf(side string) string {
	return map[string]string{
		"N": "north", "NE": "northeast", "E": "east", "SE": "southeast",
		"S": "south", "SW": "southwest", "W": "west", "NW": "northwest",
	}[side]
}

func (r *reading) hasSky() bool { return r.Clouds != nil || r.Sky != "" }

var cloudsRE = regexp.MustCompile(`^(FEW|SCT|BKN|OVC|VV|///)(\d{3}|///)(CB|TCU|///)?$`)

func (r *reading) takeClouds(words []string) int {
	none := map[string]string{
		"NSC": noClouds, "NCD": "no clouds detected", "CLR": "no clouds detected",
		"SKC": "clear sky",
	}[words[0]]

	if none != "" {
		if r.hasSky() {
			return 0
		}

		r.Sky = none

		return 1
	}

	parts := cloudsRE.FindStringSubmatch(words[0])
	if parts == nil || r.Sky != "" || parts[1] == "VV" && parts[3] != "" {
		return 0
	}

	one := layer{
		Amount: map[string]string{
			"FEW": "few", "SCT": "scattered", "BKN": broken, "OVC": overcast, "VV": vertical,
		}[parts[1]],
		Ft: nil, Kind: strings.Trim(parts[3], "/"), Unsure: parts[3] == notKnown,
	}
	if parts[2] != notKnown {
		one.Ft = new(numberOf(parts[2]) * ftPerLevel)
	}

	r.Clouds = append(r.Clouds, one)

	return 1
}

var shearRE = regexp.MustCompile(`^WS\d{3}/(?:\d{3}|VRB)\d{2,3}KT$`)

// runwayPattern is a runway as a report names it.
const runwayPattern = `R(?:WY)?\d{2}[LCR]?`

var shearedRE = regexp.MustCompile(`^` + runwayPattern + `$`)

func (r *reading) takeShear(words []string) int {
	n := 0

	switch {
	case shearRE.MatchString(words[0]):
		n = 1
	case words[0] != "WS" || len(words) == 1:
	case shearedRE.MatchString(words[1]):
		n = 2
	case strings.HasPrefix(strings.Join(words[1:], " ")+" ", "ALL RWY "):
		n = 3
	}

	r.Shear = r.Shear || n > 0

	return n
}

const (
	unknownTemp = "temperature not known"
	unknownQNH  = "pressure not known"
)

var (
	// tempRE has nothing of a temperature that isn't known.
	tempRE     = regexp.MustCompile(`^(?:(M?)(\d{2})/(?:M?\d{2}|//)?|///(?:M?\d{2}|//))$`)
	pressureRE = regexp.MustCompile(`^([QA])(\d{4}|////)$`)
)

func (r *reading) takeTemp(words []string) int {
	parts := tempRE.FindStringSubmatch(words[0])

	switch {
	case parts == nil || r.Temp != "":
		return 0
	case parts[2] == "":
		r.Temp = unknownTemp

		return 1
	}

	deg, sign := numberOf(parts[2]), ""
	if parts[1] != "" && deg > 0 {
		deg, sign = -deg, minus
	}

	if deg < leastTempC || deg > mostTempC {
		return 0
	}

	r.TempC, r.Temp = &deg, sign+strconv.Itoa(max(deg, -deg))+nbsp+"°C"

	return 1
}

func (r *reading) takePressure(words []string) int {
	parts := pressureRE.FindStringSubmatch(words[0])

	switch {
	case parts == nil || r.Pressure != "":
		return 0
	case parts[2] == "////":
		r.Pressure = unknownQNH

		return 1
	}

	hPa := numberOf(parts[2])
	if parts[1] == "A" {
		hPa = int(math.Floor(float64(hPa) / hundred * hPaPerInHg))
	}

	if hPa < leastQNH || hPa > mostQNH {
		return 0
	}

	r.QNH, r.Pressure = &hPa, strconv.Itoa(hPa)+nbsp+"hPa"

	return 1
}

var (
	rangeRE = regexp.MustCompile(
		`^` + runwayPattern + `/(?:////|[PM]?\d{4}(?:V[PM]?\d{4})?)(?:FT)?/?[UDN]?$`)
	stateRE = regexp.MustCompile(
		`^(?:` + runwayPattern + `/(?:[\d/]{6}|CLRD(?:\d\d|//))|(?:R/)?SNOCLO)$`)
	// highRE is the highest or the lowest temperature of a TAF.
	highRE = regexp.MustCompile(`^T[XN]M?\d{2}/\d{4}Z$`)
)

// takeUntold is 1 for a word that is known and isn't told: some are named as
// more, the others change nothing.
func (r *reading) takeUntold(word string) int {
	switch word {
	case "NOSIG", "AUTO", "COR", "AMD", "NDV", "BLU", "WHT", "GRN", "YLO", "AMB", "RED":
		return 1
	}

	switch {
	case rangeRE.MatchString(word):
		r.also("RVR")
	case stateRE.MatchString(word):
		r.also("runway state")
	case !highRE.MatchString(word):
		return 0
	}

	return 1
}

// change is r with what a later part of the TAF names in place of its own:
// wind, visibility, weather and clouds each by itself.
func (r *reading) change(other *reading) {
	if other.Wind != nil {
		r.Wind, r.Turns = other.Wind, other.Turns
	}

	if other.Sight != nil {
		r.Sight, r.SightM, r.CAVOK = other.Sight, other.SightM, other.CAVOK
	}

	// Of CAVOK are all three, or none.
	if other.Weather != nil {
		r.Weather, r.CAVOK = other.Weather, other.CAVOK
	}

	if other.hasSky() {
		r.Clouds, r.Sky, r.CAVOK = other.Clouds, other.Sky, other.CAVOK
	}

	r.Shear = r.Shear || other.Shear
	r.Unread = slices.Concat(r.Unread, other.Unread)

	for _, name := range other.More {
		r.also(name)
	}
}

// clone is r, whose change leaves r as it is.
func (r *reading) clone() *reading {
	out := *r
	out.More = slices.Clone(r.More)

	return &out
}
