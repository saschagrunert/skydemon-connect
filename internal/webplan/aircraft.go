package webplan

import (
	"cmp"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// How SkyDemon's and SimBrief's values of an aircraft are compared.
const (
	// comparedFt is the altitude the cruise and the climb are of without a
	// plan or a flight to take one of.
	comparedFt = 4500
	// sameKg and sameKt are what two weights and two airspeeds shown may
	// differ by and be as good as the same.
	sameKg = 1
	sameKt = 1
	// roundedBy is how many of its unit, kg or lb, SimBrief's fuel is off
	// by at most, which it rounds to whole ones.
	roundedBy = 0.501
)

// aircraft answers aircraft.
func (p *Planner) aircraft(arg AircraftPageArg) (AircraftPage, error) {
	var ours *craft

	if arg.Aircraft != "" {
		var err error

		ours, err = p.craftOf(arg.Aircraft)
		if err != nil {
			return AircraftPage{}, err
		}
	}

	theirs, err := p.comparedPlan(arg.File, ours)
	if err != nil {
		return AircraftPage{}, err
	}

	if ours == nil && theirs == nil {
		return AircraftPage{}, problem(ProblemGone, "neither an aircraft nor a SimBrief plan")
	}

	both, err := p.comparison(arg, ours, theirs)
	if err != nil {
		return AircraftPage{}, err
	}

	out := AircraftPage{
		SkyDemon: nil, SimBrief: nil, Rows: both.rows(), Copy: nil, Balance: nil,
	}

	if ours != nil {
		out.SkyDemon = &ours.Head
		out.Copy = copied(ours.Plane, p.poundsFor(ours.Plane))
		out.Balance = aircraftBalance(ours.Plane)
	}

	if theirs != nil {
		out.SimBrief = theirs.simbriefAircraft()
	}

	return out, nil
}

// comparison is ours beside the aircraft of theirs, and without that as the
// flight of arg has it, where it flies ours.
func (p *Planner) comparison(
	arg AircraftPageArg,
	ours *craft,
	theirs *opened,
) (*compared, error) {
	out := compare(ours, theirs)
	if theirs != nil || arg.Flight == "" {
		return out, nil
	}

	picked, err := p.pickOf(arg.Flight, arg.Picks, nil)
	if err != nil {
		return nil, err
	}

	out.asFlown(picked, ours)

	return out, nil
}

// comparedPlan is the open SimBrief plan of the ID, or for "" the newest of
// c's registration, else of its type, and the newest of all without c, nil
// for none.
func (p *Planner) comparedPlan(id string, c *craft) (*opened, error) {
	if id != "" {
		return p.simbriefFile(id)
	}

	files := p.simbriefFiles()
	newest := func(ok func(*simbrief.Plan) bool) *opened {
		i := slices.IndexFunc(files, func(f *opened) bool { return ok(f.SimBrief) })
		if i < 0 {
			return nil
		}

		return files[i]
	}

	if c == nil {
		return newest(func(*simbrief.Plan) bool { return true }), nil
	}

	registration := ident.PlainRegistration(c.Plane.Registration)

	found := newest(func(plan *simbrief.Plan) bool {
		return registration != "" && ident.PlainRegistration(plan.Registration) == registration
	})
	if found == nil {
		found = newest(func(plan *simbrief.Plan) bool {
			return plan.AircraftType != "" && plan.AircraftType == simbrief.TypeOf(c.Plane)
		})
	}

	return found, nil
}

// simbriefAircraft is the airframe of f, a SimBrief plan.
func (f *opened) simbriefAircraft() *SimBriefAircraft {
	return &SimBriefAircraft{
		Type:         f.SimBrief.AircraftType,
		Registration: f.SimBrief.Registration,
		Own:          f.SimBrief.AirframeID != "",
		File:         f.Head.ID,
		Generated:    f.Head.Generated,
	}
}

// airframe is the equipment of f, a SimBrief plan: none where it can't be
// read, as an airframe without any.
func (f *opened) airframe() simbrief.Airframe {
	text, err := answerJSON(f.Data)
	if err != nil {
		return simbrief.Airframe{}
	}

	a, err := simbrief.DecodeAirframe(text)
	if err != nil {
		return simbrief.Airframe{}
	}

	return *a
}

// compared is an aircraft of SkyDemon's, Plane, and the one of a SimBrief
// plan: each empty, with nothing known, where there is none.
type compared struct {
	Plane *flightplan.Aircraft
	Plan  *simbrief.Plan
	// Frame is the plan's equipment.
	Frame simbrief.Airframe
	// LevelFt is the altitude they are compared at: the plan's, else that of
	// the flight SkyDemon's flies, whose cruise profile Cruise is, "" for none.
	LevelFt int
	Cruise  string
}

// compare is ours beside the aircraft of theirs, either nil for none.
func compare(ours *craft, theirs *opened) *compared {
	out := &compared{
		Plane: &flightplan.Aircraft{}, Plan: &simbrief.Plan{}, Frame: simbrief.Airframe{},
		LevelFt: comparedFt, Cruise: "",
	}

	if ours != nil {
		out.Plane = ours.Plane
	}

	if theirs != nil {
		// PickCruise notes the cruise in it.
		plan := *theirs.SimBrief
		out.Plan, out.Frame = &plan, theirs.airframe()

		if plan.LevelFt > 0 {
			out.LevelFt = plan.LevelFt
		}
	}

	return out
}

// asFlown takes the altitude and the cruise profile of picked where that flies
// ours, c's aircraft: there is no plan to compare it with.
func (c *compared) asFlown(picked *pick, ours *craft) {
	if !same(picked.Craft, ours) {
		return
	}

	if picked.Cruise != nil {
		c.Cruise = picked.Cruise.Name
	}

	c.LevelFt = picked.LevelFt
	if c.LevelFt == 0 {
		c.LevelFt, _ = picked.Route.level()
	}

	c.LevelFt = cmp.Or(c.LevelFt, comparedFt)
}

// rows are all of both, those that differ first.
func (c *compared) rows() []AircraftRow {
	cruise, burn := c.cruise()

	out := []AircraftRow{
		c.typeRow(), c.registrationRow(), c.emptyRow(), c.maximumRow(), c.fuelRow(),
		cruise, burn, c.equipmentRow(),
		c.climbRow(), onlySkyDemon(WhatSeatArms, arms(c.Plane, false)),
		onlySkyDemon(WhatTankArms, arms(c.Plane, true)), onlySkyDemon(WhatLimits, limits(c.Plane)),
	}

	order := []RowState{RowDifferent, RowSame, RowUnknown, RowOnlySkyDemon}

	slices.SortStableFunc(out, func(a, b AircraftRow) int {
		return cmp.Compare(slices.Index(order, a.State), slices.Index(order, b.State))
	})

	return out
}

// row is a row of what both have, which are as good as the same with same.
// The first values of two in different units don't compare.
func row(what AircraftWhat, ours, theirs []Value, same bool, note string) AircraftRow {
	out := AircraftRow{
		What: what, LevelFt: nil, SkyDemon: ours, SimBrief: theirs, State: RowUnknown,
		Difference: nil, Note: "",
	}

	if len(ours) == 0 || len(theirs) == 0 || ours[0].Unit != theirs[0].Unit {
		return out
	}

	if a, b := ours[0].Number, theirs[0].Number; a != nil && b != nil {
		difference := tenth(*b - *a)
		out.Difference = &difference
	}

	out.State, out.Note = RowDifferent, note
	if same {
		out.State = RowSame
	}

	return out
}

// onlySkyDemon is a row of what SimBrief has no place for.
func onlySkyDemon(what AircraftWhat, ours []Value) AircraftRow {
	return AircraftRow{
		What: what, LevelFt: nil, SkyDemon: ours, SimBrief: nil, State: RowOnlySkyDemon,
		Difference: nil, Note: "",
	}
}

// at is r, of a value at the altitude compared at.
func (c *compared) at(r AircraftRow) AircraftRow {
	r.LevelFt = &c.LevelFt

	return r
}

// typeRow is of the types, of which one model may have several, e.g. T182
// and C182.
func (c *compared) typeRow() AircraftRow {
	ours, theirs := c.Plane.Type, c.Plan.AircraftType
	same, note := !simbrief.OtherType(c.Plan, c.Plane), ""

	if same && !strings.EqualFold(strings.TrimSpace(ours), theirs) {
		note = "counted as the same model"
	}

	return row(WhatType, textValue(ours), textValue(theirs), same, note)
}

func (c *compared) registrationRow() AircraftRow {
	ours, theirs := c.Plane.Registration, c.Plan.Registration
	same, note := ident.PlainRegistration(ours) == ident.PlainRegistration(theirs), ""

	if same && !strings.EqualFold(ours, theirs) {
		note = "without the dash"
	}

	return row(WhatRegistration, textValue(ours), textValue(theirs), same, note)
}

// pilotKg is the most a pilot weighs, with what he always has aboard.
const pilotKg = 130

// emptyRow is of the empty weights: a pilot who has one airframe for
// SimBrief often has himself in SimBrief's, which is then heavier by one
// person, and not by more, as that of another type or a full cabin is.
func (c *compared) emptyRow() AircraftRow {
	theirs := 0.0
	if c.Plan.Payload.OEWKnown {
		theirs = c.Plan.Payload.OEWKg
	}

	note := c.generic()
	if simbrief.CrewInEmpty(theirs, c.Plane.EmptyKg) && theirs-c.Plane.EmptyKg <= pilotKg &&
		!simbrief.OtherType(c.Plan, c.Plane) {
		note = "likely with the pilot"
	}

	return weightRow(WhatEmptyWeight, c.Plane.EmptyKg, theirs, note)
}

func (c *compared) maximumRow() AircraftRow {
	return weightRow(WhatMaximumWeight, c.Plane.MaxKg, c.Plan.MaxTakeoffKg, c.generic())
}

// weightRow is of two weights in kg, 0 for one that isn't known, with the
// note why they may differ.
func weightRow(what AircraftWhat, ours, theirs float64, note string) AircraftRow {
	same := math.Abs(float64(whole(ours)-whole(theirs))) <= sameKg
	if same {
		note = ""
	}

	return row(what, wholeOf(ours, UnitKg), wholeOf(theirs, UnitKg), same, note)
}

// generic tells of an airframe that isn't the pilot's own in SimBrief,
// whose weights are SimBrief's, "" for the pilot's.
func (c *compared) generic() string {
	if c.Plan.AirframeID != "" {
		return ""
	}

	return "SimBrief's own " + c.model()
}

// model is SimBrief's name of the aircraft its figures are of, e.g. "DA40".
func (c *compared) model() string {
	return cmp.Or(c.Plan.AirframeType, c.Plan.AircraftType, "aircraft")
}

func (c *compared) fuelRow() AircraftRow {
	ours := usable(c.Plane)

	return row(WhatUsableFuel, fuelOf(c.Plane, ours, ""), c.fuelOfPlan(c.Plan.TanksKg, ""),
		c.sameFuel(ours, c.Plan.TanksKg), c.generic()).unlessSame()
}

// unlessSame is r without its note where both are the same.
func (r AircraftRow) unlessSame() AircraftRow {
	if r.State == RowSame {
		r.Note = ""
	}

	return r
}

// cruise are the rows of the airspeed and the burn in cruise: SkyDemon's of
// the profile closest to the plan's, as a route of it has, of the flight's
// without a plan, or of the middle one without either.
func (c *compared) cruise() (AircraftRow, AircraftRow) {
	all := profiles(c.Plane)
	if len(all) == 0 {
		return c.cruiseRow(nil, 0), c.burnRow(0)
	}

	profile := all[(len(all)-1)/2]
	if i := indexOf(all, c.Cruise); i >= 0 && c.Cruise != "" {
		profile = all[i]
	}

	if c.Plan.CruiseKt > 0 {
		simbrief.PickCruise(c.Plan, c.Plane, simbrief.RouteCruise{})
		profile = cruiseOf(c.Plane, c.Plan.Cruise.Profile)
	}

	entry, _ := profile.CruiseAt(c.LevelFt)

	kt, ok := profile.TrueAirspeedAt(c.LevelFt)
	if !ok {
		return c.cruiseRow(nil, 0), c.burnRow(entry.Burn)
	}

	return c.cruiseRow(append(wholeOf(kt, UnitKt), textValue(trueAt(profile.Name))...), kt),
		c.burnRow(entry.Burn)
}

// trueAt tells that an airspeed is true, and of which cruise profile, e.g.
// "true, at 65 %".
func trueAt(profile string) string {
	profile = strings.TrimSpace(profile)

	switch {
	case profile == "":
		return "true"
	case profile[0] >= '0' && profile[0] <= '9':
		return "true, at " + profile
	}

	return "true, of " + quoted(profile)
}

// cruiseRow is of the airspeed in cruise, SkyDemon's as the values ours,
// of speed in kt.
func (c *compared) cruiseRow(ours []Value, speed float64) AircraftRow {
	theirs := wholeOf(c.Plan.CruiseKt, UnitKt)
	if len(theirs) > 0 {
		theirs = append(theirs, textValue(trueAt(""))...)
	}

	faster := whole(c.Plan.CruiseKt) - whole(speed)

	note := "SimBrief's " + c.model() + " is faster"
	if faster < 0 {
		note = "SimBrief's " + c.model() + " is slower"
	}

	return c.at(row(WhatCruise, ours, theirs, max(faster, -faster) <= sameKt, note).unlessSame())
}

// burnRow is of the burn in cruise, SkyDemon's in the unit it saves.
func (c *compared) burnRow(ours float64) AircraftRow {
	note := "SimBrief's " + c.model() + " burns more"
	if c.Plan.BurnKg < ours*kgPerSaved(c.Plane) {
		note = "SimBrief's " + c.model() + " burns less"
	}

	return c.at(row(WhatBurn, fuelOf(c.Plane, ours, PerHour), c.fuelOfPlan(c.Plan.BurnKg, PerHour),
		c.sameFuel(ours, c.Plan.BurnKg), note).unlessSame())
}

// sameFuel reports whether ours, of SkyDemon's aircraft as it saves fuel,
// is theirs, in kg, but for what SimBrief rounds.
func (c *compared) sameFuel(ours, theirs float64) bool {
	most := roundedBy
	if c.Plan.Pounds {
		most *= kgPerPound
	}

	return math.Abs(ours*kgPerSaved(c.Plane)-theirs) <= most
}

// fuelOfPlan is SimBrief's fuel, of kg, in the units of SkyDemon's aircraft,
// else in kg and lb, the unit of the plan first, as no plan has its density:
// none for 0. See fuelOf of per.
func (c *compared) fuelOfPlan(mass float64, per string) []Value {
	if perSaved := kgPerSaved(c.Plane); perSaved > 0 {
		return fuelOf(c.Plane, mass/perSaved, per)
	}

	byMass := flightplan.Aircraft{FuelMass: true, FuelShown: flightplan.FuelShownKg}
	if c.Plan.Pounds {
		byMass.FuelShown = flightplan.FuelShownLb
	}

	return fuelOf(&byMass, mass, per)
}

// fuelOf is an amount of a's fuel, as SkyDemon saves it, in the unit it
// shows it in and in the other usual one, none for one that isn't known, 0.
// With per PerHour it is a burn.
func fuelOf(a *flightplan.Aircraft, amount float64, per string) []Value {
	var out []Value

	shown := cmp.Or(a.FuelShown, flightplan.FuelShownLitres)

	for _, unit := range []string{shown, otherUnit(shown)} {
		if n := tenth(amount * unitsPerSaved(a, unit)); n > 0 {
			out = append(out, numberIn(n, unit+per))
		}
	}

	return out
}

// usable is the fuel a's tanks hold that can be used, as SkyDemon saves it:
// 0 where one of them has no capacity.
func usable(a *flightplan.Aircraft) float64 {
	sum := 0.0

	for i, l := range a.Defaults {
		switch {
		case !l.Fuel:
		case i >= len(a.Capacities) || a.Capacities[i] <= 0:
			return 0
		default:
			sum += a.Capacities[i]
		}
	}

	return max(sum-a.FuelUnusable, 0)
}

// equipmentRow is of the equipment for a flight plan, in which SimBrief's S
// is SkyDemon's L, O and V together.
func (c *compared) equipmentRow() AircraftRow {
	ours, theirs := c.Plane.Equipment, c.Frame
	one, other := aircraft.COMNAV(ours.COMNAV), aircraft.COMNAV(theirs.COMNAV)

	var notes []string

	if one == other && strings.Contains(theirs.COMNAV, "S") && !strings.Contains(ours.COMNAV, "S") {
		notes = append(notes, "S stands for L, O and V")
	}

	if more := lacking(one, other); more != "" {
		notes = append(notes, "only SkyDemon has "+more)
	}

	if more := lacking(other, one); more != "" {
		notes = append(notes, "only SimBrief has "+more)
	}

	same := one == other &&
		transponder(ours.Surveillance) == transponder(theirs.Surveillance)

	return row(WhatEquipment, textValue(equipmentText(ours.COMNAV, ours.Surveillance)),
		textValue(equipmentText(theirs.COMNAV, theirs.Surveillance)), same,
		strings.Join(notes, ", "))
}

// equipmentCode is a code of ICAO's item 10a, e.g. G or J1.
var equipmentCode = regexp.MustCompile(`[A-Z]\d?`)

// lacking are the codes of has that other hasn't, both of aircraft.COMNAV.
func lacking(has, other string) string {
	theirs := equipmentCode.FindAllString(other, -1)

	return strings.Join(slices.DeleteFunc(equipmentCode.FindAllString(has, -1),
		func(code string) bool { return slices.Contains(theirs, code) }), ", ")
}

// transponder is ICAO's item 10b to compare: none is N.
func transponder(surveillance string) string {
	return cmp.Or(strings.ToUpper(strings.TrimSpace(surveillance)), "N")
}

// equipmentText is ICAO's item 10 of its two parts, e.g. "DGLOVY/S", ""
// without the first.
func equipmentText(comnav, surveillance string) string {
	comnav = strings.ToUpper(strings.TrimSpace(comnav))
	if comnav == "" {
		return ""
	}

	return comnav + "/" + transponder(surveillance)
}

// climbRow is of SkyDemon's climb from sea level: its time and its fuel.
func (c *compared) climbRow() AircraftRow {
	var values []Value

	top := float64(c.LevelFt)

	if up := climbOf(&c.Plane.Flown, 0, top); climbs(&c.Plane.Flown) && up.top() >= top {
		way := up.at(top)

		values = wholeOf(way.Min, UnitMinutes)
		if fuel := fuelOf(c.Plane, way.Fuel, ""); len(fuel) > 0 {
			values = append(values, fuel[0])
		}
	}

	return c.at(onlySkyDemon(WhatClimb, values))
}

// arms are the lever arms of a's tanks, or of its other places, each once,
// from the front to the back: none that nobody filled in.
func arms(a *flightplan.Aircraft, fuel bool) []Value {
	var out []int

	for i, l := range a.Defaults {
		if l.Fuel == fuel && i < len(a.ArmsMM) && whole(a.ArmsMM[i]) != 0 {
			out = append(out, whole(a.ArmsMM[i]))
		}
	}

	slices.Sort(out)

	return millimetres(slices.Compact(out)...)
}

// limits are the foremost and the rearmost center of gravity a may have.
func limits(a *flightplan.Aircraft) []Value {
	if len(a.Limits) == 0 {
		return nil
	}

	byArm := func(a, b flightplan.Limit) int { return cmp.Compare(a.ArmMM, b.ArmMM) }

	return millimetres(whole(slices.MinFunc(a.Limits, byArm).ArmMM),
		whole(slices.MaxFunc(a.Limits, byArm).ArmMM))
}

func millimetres(arms ...int) []Value {
	out := make([]Value, 0, len(arms))
	for _, n := range arms {
		out = append(out, numberIn(float64(n), UnitMM))
	}

	return out
}

// poundsFor is whether the pilot of a has SimBrief's weights in pounds, see
// pounds.
func (p *Planner) poundsFor(a *flightplan.Aircraft) bool {
	var r flightplan.Route

	r.Aircraft, r.FuelShown = a.Aircraft, a.FuelShown

	return p.pounds(&r)
}

// copied are the values of a that SimBrief's form for an airframe takes, in
// its order, its weights in pounds with pounds, else in kg. What isn't known
// is left out.
func copied(a *flightplan.Aircraft, pounds bool) []CopyValue {
	unit, perUnit := UnitKg, 1.0
	if pounds {
		unit, perUnit = flightplan.FuelShownLb, kgPerPound
	}

	weight := func(kg float64) string {
		if whole(kg/perUnit) <= 0 {
			return ""
		}

		return strconv.Itoa(whole(kg / perUnit))
	}

	all := []CopyValue{
		{What: WhatType, Text: simbrief.TypeOf(a), Unit: UnitText},
		{What: WhatRegistration, Text: strings.TrimSpace(a.Registration), Unit: UnitText},
		{What: WhatEmptyWeight, Text: weight(a.EmptyKg), Unit: unit},
		{What: WhatMaximumWeight, Text: weight(a.MaxKg), Unit: unit},
		{What: WhatMaximumFuel, Text: weight(usable(a) * kgPerSaved(a)), Unit: unit},
		{
			What: WhatEquipment, Unit: UnitText,
			Text: equipmentText(standard(a.Equipment.COMNAV), a.Equipment.Surveillance),
		},
		{What: WhatName, Text: modelName(a), Unit: UnitText},
	}

	return slices.DeleteFunc(all, func(v CopyValue) bool { return v.Text == "" })
}

// standard is SkyDemon's Equipment1 as ICAO's item 10a: S for the standard
// equipment, L, O and V, which SkyDemon has no S for.
func standard(comnav string) string {
	codes := aircraft.COMNAV(comnav)
	for _, c := range []string{"L", "O", "V"} {
		if !strings.Contains(codes, c) {
			return codes
		}
	}

	return "S" + strings.NewReplacer("L", "", "O", "", "V", "").Replace(codes)
}

// modelName is the short name SimBrief shows an aircraft by: the word of
// a's name that its type is in, e.g. "DA40D" of "Diamond DA40D", else its
// type.
func modelName(a *flightplan.Aircraft) string {
	typ := simbrief.TypeOf(a)
	if typ == "" {
		return ""
	}

	for word := range strings.FieldsSeq(a.Name) {
		if strings.Contains(strings.ToUpper(word), typ) {
			return word
		}
	}

	return typ
}
