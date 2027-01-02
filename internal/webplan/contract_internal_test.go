package webplan

import (
	"cmp"
	"maps"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// contract is web/planner.d.ts without its comments.
func contract(t *testing.T) string {
	t.Helper()

	b, err := os.ReadFile("../../web/planner.d.ts")
	if err != nil {
		t.Fatal(err)
	}

	return regexp.MustCompile(`(?s)/\*\*.*?\*/|//[^\n]*`).ReplaceAllString(string(b), "")
}

// ownNames are the names the package balance has for types of the contract, by
// the contract's.
func ownNames() map[string]string {
	return map[string]string{
		"BalanceState": "State", "BalanceMissing": "Missing", "BalancePoint": "Point",
		"BalanceLimit": "Limit",
	}
}

// nameOf is the contract's name of a type.
func nameOf(typ reflect.Type) string {
	for name, own := range ownNames() {
		if typ.Name() == own && strings.HasSuffix(typ.PkgPath(), "/balance") {
			return name
		}
	}

	return typ.Name()
}

// contractTypes are the structs the page gets or gives, by their names in
// web/planner.d.ts, but for a PathPoint and an ArmAndMass, which are lists
// there.
func contractTypes() map[string]reflect.Type {
	out := map[string]reflect.Type{}

	for _, typ := range []reflect.Type{
		reflect.TypeFor[None](), reflect.TypeFor[OpenArg](), reflect.TypeFor[FileArg](),
		reflect.TypeFor[AircraftArg](), reflect.TypeFor[RestoreArg](),
		reflect.TypeFor[FlightArg](), reflect.TypeFor[ChoicesArg](), reflect.TypeFor[TripArg](),
		reflect.TypeFor[GroundArg](), reflect.TypeFor[Ground](),
		reflect.TypeFor[NotamWay](), reflect.TypeFor[NotamPoint](),
		reflect.TypeFor[NotamSpacesArg](), reflect.TypeFor[NotamArea](),
		reflect.TypeFor[NotamLimit](), reflect.TypeFor[NotamSpaces](), reflect.TypeFor[NotamSpace](),
		reflect.TypeFor[SpacesArg](), reflect.TypeFor[Spaces](), reflect.TypeFor[Space](),
		reflect.TypeFor[MapArg](), reflect.TypeFor[RouteMap](), reflect.TypeFor[MapRoute](),
		reflect.TypeFor[MapPoint](), reflect.TypeFor[MapField](), reflect.TypeFor[MapGround](),
		reflect.TypeFor[MapWorld](),
		reflect.TypeFor[Weather](), reflect.TypeFor[PeakNames](), reflect.TypeFor[PeakName](),
		reflect.TypeFor[DrawnAirArg](), reflect.TypeFor[DrawnAir](), reflect.TypeFor[Dark](),
		reflect.TypeFor[SunTurn](), reflect.TypeFor[CloudBand](), reflect.TypeFor[ZeroLine](),
		reflect.TypeFor[SimBriefUserArg](), reflect.TypeFor[SimBriefAnswerArg](),
		reflect.TypeFor[SimBriefLinkArg](), reflect.TypeFor[AircraftPageArg](),
		reflect.TypeFor[Picks](), reflect.TypeFor[LoadPicks](), reflect.TypeFor[Loading](),
		reflect.TypeFor[Problem](), reflect.TypeFor[Version](),
		reflect.TypeFor[Listing](), reflect.TypeFor[Opened](), reflect.TypeFor[OpenFile](),
		reflect.TypeFor[Skipped](), reflect.TypeFor[Aircraft](), reflect.TypeFor[Kept](),
		reflect.TypeFor[Trip](), reflect.TypeFor[Airfield](), reflect.TypeFor[Route](),
		reflect.TypeFor[SimBriefFigures](),
		reflect.TypeFor[RouteAircraft](), reflect.TypeFor[Flight](), reflect.TypeFor[Choices](),
		reflect.TypeFor[Choice](), reflect.TypeFor[ChoicePoint](), reflect.TypeFor[ClimbEnd](),
		reflect.TypeFor[DescentStart](), reflect.TypeFor[Burns](), reflect.TypeFor[Plan](),
		reflect.TypeFor[Nearby](), reflect.TypeFor[NearbyWeather](),
		reflect.TypeFor[FieldDay](), reflect.TypeFor[FieldHour](), reflect.TypeFor[Spread](),
		reflect.TypeFor[PlanTerrain](), reflect.TypeFor[TerrainLeg](),
		reflect.TypeFor[Totals](), reflect.TypeFor[PlanPoint](), reflect.TypeFor[PlanProcedure](), reflect.TypeFor[Leg](),
		reflect.TypeFor[LegFIS](), reflect.TypeFor[Radio](),
		reflect.TypeFor[Fuel](), reflect.TypeFor[Empty](), reflect.TypeFor[Weight](),
		reflect.TypeFor[Load](), reflect.TypeFor[Note](), reflect.TypeFor[TripTotals](),
		reflect.TypeFor[TripFlight](), reflect.TypeFor[SkyDemonFile](),
		reflect.TypeFor[WayBackArg](), reflect.TypeFor[WayBackFile](),
		reflect.TypeFor[FlightPlan](), reflect.TypeFor[ChartsRoute](), reflect.TypeFor[ShortRoute](),
		reflect.TypeFor[BackupArg](), reflect.TypeFor[Backup](), reflect.TypeFor[BackedUp](),
		reflect.TypeFor[Restored](),
		reflect.TypeFor[SendArg](), reflect.TypeFor[SentFlight](),
		reflect.TypeFor[PastedFile](), reflect.TypeFor[PointAtArg](),
		reflect.TypeFor[RouteTextArg](), reflect.TypeFor[RouteText](),
		reflect.TypeFor[SuggestArg](), reflect.TypeFor[Suggestions](), reflect.TypeFor[Suggestion](),
		reflect.TypeFor[PasteArg](),
		reflect.TypeFor[DestinationsArg](), reflect.TypeFor[DestinationsRequest](),
		reflect.TypeFor[DestinationsFindArg](), reflect.TypeFor[Destinations](),
		reflect.TypeFor[Destination](), reflect.TypeFor[DestinationBack](),
		reflect.TypeFor[DestinationPlace](), reflect.TypeFor[DestinationWeather](),
		reflect.TypeFor[RerouteArg](), reflect.TypeFor[RerouteFile](),
		reflect.TypeFor[RoutePoint](), reflect.TypeFor[Sketch](),
		reflect.TypeFor[FindPointsArg](), reflect.TypeFor[FoundPoints](),
		reflect.TypeFor[FoundPoint](),
		reflect.TypeFor[SimBriefLink](), reflect.TypeFor[Value](),
		reflect.TypeFor[SimBriefRequest](), reflect.TypeFor[AirportsRead](),
		reflect.TypeFor[AircraftPage](), reflect.TypeFor[SimBriefAircraft](),
		reflect.TypeFor[AircraftRow](), reflect.TypeFor[CopyValue](),
		reflect.TypeFor[Starter](), reflect.TypeFor[StarterValue](),
		reflect.TypeFor[Named](), reflect.TypeFor[Names](), reflect.TypeFor[NamedPoint](),
		reflect.TypeFor[Balance](), reflect.TypeFor[BalanceMissing](), reflect.TypeFor[Envelope](),
		reflect.TypeFor[BalancePoint](), reflect.TypeFor[Breach](), reflect.TypeFor[Margin](),
		reflect.TypeFor[AircraftBalance](),
		reflect.TypeFor[Air](), reflect.TypeFor[WindsRequestArg](), reflect.TypeFor[WindsArg](),
		reflect.TypeFor[WindsRequest](), reflect.TypeFor[Winds](), reflect.TypeFor[ChoiceWind](),
		reflect.TypeFor[LegWind](), reflect.TypeFor[StillAir](),
		reflect.TypeFor[FieldWindsArg](), reflect.TypeFor[FieldAir](), reflect.TypeFor[FieldWind](),
		reflect.TypeFor[ReportArg](), reflect.TypeFor[ReportRead](), reflect.TypeFor[ReportAsk](),
		reflect.TypeFor[WayWeather](), reflect.TypeFor[WayReport](),
		reflect.TypeFor[FieldReport](), reflect.TypeFor[SentPart](),
		reflect.TypeFor[CountedWind](), reflect.TypeFor[WorseWind](),
		reflect.TypeFor[Performance](),
		reflect.TypeFor[PowerFigures](), reflect.TypeFor[PowerGap](), reflect.TypeFor[Hundred](),
		reflect.TypeFor[FullTanks](),
		reflect.TypeFor[ClimbFigures](), reflect.TypeFor[DescentFigures](),
		reflect.TypeFor[Fastest](), reflect.TypeFor[AircraftTanks](),
		reflect.TypeFor[AircraftWeights](), reflect.TypeFor[AircraftPair](),
		reflect.TypeFor[PairAbove](), reflect.TypeFor[PairRow](), reflect.TypeFor[PairSide](),
		reflect.TypeFor[Needed](), reflect.TypeFor[Diversion](),
		reflect.TypeFor[FieldPick](), reflect.TypeFor[FieldPicks](),
		reflect.TypeFor[HoursArg](), reflect.TypeFor[Hours](), reflect.TypeFor[Mark](),
		reflect.TypeFor[PlanField](), reflect.TypeFor[Mine](), reflect.TypeFor[MyRunway](),
		reflect.TypeFor[Minima](), reflect.TypeFor[PlanMinima](), reflect.TypeFor[FieldSky](),
		reflect.TypeFor[FieldFacts](), reflect.TypeFor[FieldHours](), reflect.TypeFor[HoursSpan](),
		reflect.TypeFor[FieldFuel](),
		reflect.TypeFor[SkyMark](), reflect.TypeFor[MyRate](), reflect.TypeFor[MyPower](),
		reflect.TypeFor[FuelPrice](),
		reflect.TypeFor[Rate](),
		reflect.TypeFor[OwnOf](), reflect.TypeFor[distances.Own](),
		reflect.TypeFor[distances.Known](), reflect.TypeFor[distances.Sums](),
		reflect.TypeFor[distances.EndSums](), reflect.TypeFor[distances.Step](),
	} {
		out[nameOf(typ)] = typ
	}

	return out
}

// The contract's interfaces have the keys of the structs here, of the same
// kinds, each "| null" where it is a pointer.
func TestContract(t *testing.T) {
	t.Parallel()

	types := contractTypes()
	// The page's side of the call itself, and its own names for it.
	seen := map[string]bool{"Planner": true, "RawAnswer": true, "Calls": true}
	interfaceRE := regexp.MustCompile(`(?s)export interface (\w+) \{(.*?)\n?\}`)
	keyRE := regexp.MustCompile(`(?s)\n {2}(\w+):\s+(.*?);`)

	for _, match := range interfaceRE.FindAllStringSubmatch(contract(t), -1) {
		name, body := match[1], match[2]
		if seen[name] {
			continue
		}

		seen[name] = true

		typ, ok := types[name]
		if !ok {
			t.Errorf("%s: no such struct", name)

			continue
		}

		got := map[string]string{}
		for _, key := range keyRE.FindAllStringSubmatch(body, -1) {
			got[key[1]] = kindIn(key[2])
			if strings.HasSuffix(key[2], "| null") {
				got[key[1]] += " or null"
			}
		}

		want := map[string]string{}

		for f := range typ.Fields() {
			if f.Tag.Get("json") == "-" {
				continue
			}

			want[f.Tag.Get("json")] = kindOf(f.Type)
			if f.Type.Kind() == reflect.Pointer {
				want[f.Tag.Get("json")] += " or null"
			}
		}

		if !maps.Equal(got, want) {
			t.Errorf("%s: keys %v in planner.d.ts, %v here", name, got, want)
		}
	}

	for name := range types {
		if !seen[name] {
			t.Errorf("%s: not in planner.d.ts", name)
		}
	}
}

// The calls of the contract are those answered.
func TestContractCalls(t *testing.T) {
	t.Parallel()

	_, body, _ := strings.Cut(contract(t), "export interface Calls {")
	body, _, _ = strings.Cut(body, "\n}")

	got := groups(regexp.MustCompile(`(\w+): \{ arg: \w+; answer: \w+ \};`), body)
	if want := slices.Sorted(maps.Keys(calls())); !slices.Equal(got, want) {
		t.Errorf("calls %v in planner.d.ts, %v here", got, want)
	}
}

// kindOf is what a field of the type is to the page: a "list", a "record", a
// "number", a "boolean", a "string", or the name of an interface.
func kindOf(typ reflect.Type) string {
	if typ.Kind() == reflect.Pointer {
		return kindOf(typ.Elem())
	}

	kinds := map[reflect.Kind]string{
		reflect.Slice: "list", reflect.Array: "list", reflect.Map: "record",
		reflect.Struct: nameOf(typ), reflect.Bool: "boolean", reflect.String: "string",
		reflect.Int: "number", reflect.Int64: "number", reflect.Float64: "number",
	}

	return kinds[typ.Kind()]
}

// kindIn is kindOf of a type as text of web/planner.d.ts.
func kindIn(text string) string {
	text = strings.TrimSuffix(strings.TrimSpace(text), " | null")

	switch {
	case strings.HasSuffix(text, "[]"), strings.HasPrefix(text, "["):
		return "list"
	case strings.HasPrefix(text, "Record<"):
		return "record"
	case strings.Contains(text, `"`), slices.Contains(
		[]string{
			"Question", "PointKind", "FuelUnit", "BalanceState", "BalanceLimit", "Whose",
			"RunwaySurface", "ReportKind", "AskedFor", "SpaceKind", "RadioKind", "HoursState",
			"WeatherKind",
			"DestinationsWhy", "DestinationSky",
		}, text):
		return "string"
	}

	return strings.TrimPrefix(text, "Partial")
}

// The codes the page tells apart are those the calls give: all of a type's,
// where more than one interface has some of them.
func TestContractCodes(t *testing.T) {
	t.Parallel()

	var source []byte

	for _, name := range []string{"contract.go", "../distances/distances.go"} {
		b, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}

		source = append(source, b...)
	}

	ofBalance, err := os.ReadFile("../balance/balance.go")
	if err != nil {
		t.Fatal(err)
	}

	text := contract(t)

	for typ, unions := range map[string][]string{
		"Question":        {`export type Question = ([^;]*);`},
		"ProblemCode":     {`(?s)export interface Problem \{.*?code:([^;]*);`},
		"FileKind":        {`(?s)export interface OpenFile \{.*?kind:([^;]*);`},
		"KeptState":       {`(?s)export interface Aircraft \{.*?kept:([^;]*);`},
		"Source":          {`(?s)export interface Route \{.*?source:([^;]*);`},
		"Rules":           {`(?s)export interface Route \{.*?rules:([^;]*);`},
		"AircraftFrom":    {`(?s)export interface RouteAircraft \{.*?from:([^;]*);`},
		"UnknownWhy":      {`(?s)export interface Flight \{.*?unknown:([^;]*);`},
		"MarkKind":        {`(?s)export interface Mark \{.*?kind:([^;]*);`},
		"Limit":           {`(?s)export interface Choice \{.*?limit:([^;]*);`},
		"Uncounted":       {`(?s)export interface Choice \{.*?uncounted:([^;]*);`},
		"NeededPart":      {`(?s)export interface Needed \{.*?short:([^;]*);`},
		"RadioKind":       {`(?s)export type RadioKind =([^;]*);`},
		"PointKind":       {`(?s)export type PointKind =([^;]*);`},
		"Phase":           {`(?s)export type PathPoint = ([^;]*);`},
		"FuelFrom":        {`(?s)export interface Fuel \{.*?from:([^;]*);`},
		"NoteCode":        {`(?s)export interface Note \{.*?code:([^;]*);`},
		"LeftOut":         {`(?s)export interface SimBriefLink \{.*?left:([^;]*);`},
		"RowState":        {`(?s)export interface AircraftRow \{.*?state:([^;]*);`},
		"Whose":           {`export type Whose =([^;]*);`},
		"Lack":            {`export type Lack =([^;]*);`},
		"PowerWithout":    {`(?s)export interface PowerGap \{.*?without:([^;]*);`},
		"PairOf":          {`(?s)export interface PairAbove \{.*?of:([^;]*);`},
		"PairWhat":        {`(?s)export interface PairRow \{.*?what:([^;]*);`},
		"PairWhy":         {`(?s)export interface PairSide \{.*?why:([^;]*);`},
		"BalanceState":    {`(?s)export type BalanceState =([^;]*);`},
		"MissingWhat":     {`(?s)export interface BalanceMissing \{.*?what:([^;]*);`},
		"BalanceLimit":    {`(?s)export type BalanceLimit =([^;]*);`},
		"FieldRole":       {`(?s)export interface PlanField \{.*?role:([^;]*);`},
		"ReportKind":      {`export type ReportKind = ([^;]*);`},
		"AskedFor":        {`export type AskedFor = ([^;]*);`},
		"SpaceKind":       {`(?s)export type SpaceKind =([^;]*);`},
		"WeatherKind":     {`(?s)export type WeatherKind =([^;]*);`},
		"Verdict":         {`(?s)export interface EndSums \{.*?verdict:([^;]*);`},
		"Why":             {`(?s)export interface Sums \{.*?why:([^;]*);`},
		"State":           {`export type RunwayState =([^;]*);`},
		"Surface":         {`export type RunwaySurface =([^;]*);`},
		"WindsWhy":        {`(?s)export interface WindsRequest \{.*?why:([^;]*);`},
		"DestinationsWhy": {`export type DestinationsWhy = ([^;]*);`},
		"DestinationSky":  {`(?s)export type DestinationSky =([^;]*);`},
		"LevelUnit": {
			`(?s)export interface Flight \{.*?unit:([^;]*);`,
			`(?s)export interface Choice \{.*?levelUnits:([^;]*);`,
		},
		"AircraftWhat": {
			`(?s)export interface AircraftRow \{.*?what:([^;]*);`,
			`(?s)export interface CopyValue \{.*?what:([^;]*);`,
			`(?s)export interface Starter \{.*?empty:([^;]*);`,
		},
	} {
		var got []string

		for _, union := range unions {
			match := regexp.MustCompile(union).FindStringSubmatch(text)
			if match == nil {
				t.Fatalf("%s: not in planner.d.ts", typ)
			}

			got = append(got, groups(regexp.MustCompile(`"([^"]*)"`), match[1])...)
		}

		slices.Sort(got)

		from, name := source, typ
		if own := ownNames()[typ]; own != "" || typ == "MissingWhat" {
			from, name = ofBalance, cmp.Or(own, typ)
		}

		want := groups(regexp.MustCompile(`(?m)^\t\w+ +`+name+` += "([^"]*)"`), string(from))
		if got = slices.Compact(got); len(want) == 0 || !slices.Equal(got, want) {
			t.Errorf("%s: %q in planner.d.ts, %q here", typ, got, want)
		}
	}
}

// The units of a Value are those of the contract.
func TestContractUnits(t *testing.T) {
	t.Parallel()

	text := contract(t)
	quoted := regexp.MustCompile(`"([^"]*)"`)
	unit := regexp.MustCompile(`(?s)export interface Value \{.*?unit:([^;]*);`).
		FindStringSubmatch(text)[1]

	got := groups(quoted, unit)

	for _, alias := range []string{"FuelUnit", "BurnUnit", "PerFuelUnit"} {
		if !strings.Contains(unit, alias) {
			t.Errorf("no %s in %s", alias, unit)
		}

		match := regexp.MustCompile(`export type ` + alias + ` = ([^;]*);`).FindStringSubmatch(text)
		got = append(got, groups(quoted, match[1])...)
	}

	want := []string{UnitText, UnitKt, UnitKg, UnitFt, UnitNM, UnitMinutes}

	for _, fuel := range []string{
		flightplan.FuelShownLitres, flightplan.FuelShownUSGallons,
		flightplan.FuelShownImperialGallons, flightplan.FuelShownKg, flightplan.FuelShownLb,
	} {
		want = append(want, fuel, fuel+PerHour, PerNM+fuel)
	}

	slices.Sort(got)
	slices.Sort(want)

	if want = slices.Compact(want); !slices.Equal(got, want) {
		t.Errorf("%q in planner.d.ts, %q here", got, want)
	}
}

// groups are the first groups of re's matches in s, in order.
func groups(re *regexp.Regexp, s string) []string {
	all := re.FindAllStringSubmatch(s, -1)
	out := make([]string, 0, len(all))

	for _, match := range all {
		out = append(out, match[1])
	}

	slices.Sort(out)

	return out
}
