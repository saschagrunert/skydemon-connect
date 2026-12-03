// Package aircraft makes a starter SkyDemon aircraft profile, an
// .aircraft file, of the aircraft loaded in MSFS, as the EFB app reads it
// from the sim: its name, registration, type, masses, tanks and fuel,
// seats and holds, and a placeholder cruise profile, with what SimBrief's
// airframe of it says of its equipment. What the sim doesn't know, the
// lever arms, the envelope and the performance tables, is left for the
// pilot to fill in from the handbook, in a form that shows it: see
// Profile.
package aircraft

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"
)

// Sim is the aircraft as the EFB app reads it from the sim's SimVars, in
// the sim's units, as it sends it: see Parse for what is checked. A
// number the sim doesn't give is 0.
type Sim struct {
	// Title is the TITLE, e.g. "Cessna 172 Skyhawk", ATCID the ATC ID,
	// the registration, and ATCModel the ATC MODEL, which may name the
	// ICAO type designator, see icaoType.
	Title    string `json:"title"`
	ATCID    string `json:"atcId"`
	ATCModel string `json:"atcModel"`
	// EmptyLbs is the EMPTY WEIGHT, MaxGrossLbs the MAX GROSS WEIGHT.
	EmptyLbs    float64 `json:"emptyLbs"`
	MaxGrossLbs float64 `json:"maxGrossLbs"`
	// EngineType is the ENGINE TYPE, see fuelType.
	EngineType int `json:"engineType"`
	// FuelLbsPerGal is the FUEL WEIGHT PER GALLON, UnusableGal the
	// UNUSABLE FUEL TOTAL QUANTITY.
	FuelLbsPerGal float64 `json:"fuelLbsPerGal"`
	UnusableGal   float64 `json:"unusableGal"`
	// Tanks are the tanks of the fuel system in use, as the EFB's Load
	// fills them, each with its capacity.
	Tanks []SimTank `json:"tanks"`
	// Stations are the payload stations, by their names as the EFB app
	// shows them, each with its weight now. Their names and the tanks'
	// are the loading points' as PointNames makes them, which the EFB app
	// makes alike, so that its Load finds them by those names.
	Stations []SimStation `json:"stations"`
	// ClimbKt is the DESIGN SPEED CLIMB, CruiseKt the DESIGN SPEED VC,
	// CruiseAltFt the DESIGN CRUISE ALT and FuelFlowPph the ESTIMATED
	// FUEL FLOW of all engines together, at cruise.
	ClimbKt     float64 `json:"climbKt"`
	CruiseKt    float64 `json:"cruiseKt"`
	CruiseAltFt float64 `json:"cruiseAltFt"`
	FuelFlowPph float64 `json:"fuelFlowPph"`
}

// SimTank is a fuel tank of the sim's, with its capacity in US gallons.
type SimTank struct {
	Name string  `json:"name"`
	Gal  float64 `json:"gal"`
}

// SimStation is a payload station of the sim's, with its weight now.
type SimStation struct {
	Name string  `json:"name"`
	Lbs  float64 `json:"lbs"`
}

// Bounds of what Parse takes: far beyond any aircraft's, so that what
// passes is a number of the sim's, not one that overflows a sum or a
// file's name.
const (
	// MaxRequest bounds the JSON of a Sim, in bytes: far more than an
	// aircraft of MaxStations stations and MaxTanks tanks.
	MaxRequest = 32 << 10
	// maxText bounds the ATC model kept, in bytes.
	maxText = 128
	// MaxTanks is the most tanks of the EFB's: MSFS 2024's modular fuel
	// system's it looks at; MaxStations the most payload stations, as the
	// EFB app takes at most, which contract_internal_test.go checks.
	MaxTanks    = 20
	MaxStations = 50
	// maxLbs is above the heaviest aircraft's 1.4 million lb.
	maxLbs = 1.5e6
	// maxGal is above any tank's.
	maxGal = 1e5
	// maxLbsPerGal is above any fuel's weight, some 6 to 7 lb.
	maxLbsPerGal = 20
	// maxKt is above any design speed of MSFS's aircraft.
	maxKt = 1000
	// maxAltFt is FL999, as flightplan.MaxLevelFt.
	maxAltFt = 99900
	// maxPph is above any aircraft's fuel flow at cruise.
	maxPph = 1e5
	// maxEngineType bounds the ENGINE TYPE.
	maxEngineType = 10
)

// ErrInvalid is a Sim that Parse refuses. Its errors say why alone, for
// the pilot, e.g. "the sim gives no empty weight".
var ErrInvalid = errors.New("invalid aircraft")

// invalidError is ErrInvalid, saying why.
type invalidError struct{ why string }

func (e *invalidError) Error() string { return e.why }

// Is makes it ErrInvalid.
func (*invalidError) Is(target error) bool { return target == ErrInvalid }

// invalid is ErrInvalid, why formatted.
func invalid(format string, a ...any) error {
	return &invalidError{why: fmt.Sprintf(format, a...)}
}

// Parse reads a Sim of body, JSON of at most MaxRequest bytes with no
// other fields, and checks it: an empty weight and a maximum gross weight
// above it, a registration of at most maxRegistration letters, digits and
// dashes, every number finite, not below 0 and within the bounds above,
// and at most MaxTanks tanks of a capacity each and MaxStations stations.
// The strings are then cleaned, see clean, and cut where too long, not
// refused. The error is ErrInvalid with why.
func Parse(body []byte) (*Sim, error) {
	if len(body) > MaxRequest {
		return nil, invalid("the request is longer than %d bytes", MaxRequest)
	}

	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()

	var s Sim

	err := dec.Decode(&s)
	if err != nil {
		return nil, invalid("the request isn't the EFB app's: %v", err)
	}

	_, rest := dec.Token()
	if !errors.Is(rest, io.EOF) {
		return nil, invalid("the request isn't the EFB app's: more after it")
	}

	err = s.check()
	if err != nil {
		return nil, err
	}

	s.clean()

	return &s, nil
}

// check checks s as Parse does, before it is cleaned.
func (s *Sim) check() error {
	for _, c := range []func(*Sim) error{checkAircraft, checkNumbers, checkLoads} {
		err := c(s)
		if err != nil {
			return err
		}
	}

	return nil
}

// checkAircraft checks the masses and the registration, then the counts.
func checkAircraft(s *Sim) error {
	switch {
	case !within(s.EmptyLbs, maxLbs) || s.EmptyLbs == 0:
		return invalid("the sim gives no empty weight")
	case !within(s.MaxGrossLbs, maxLbs) || s.MaxGrossLbs <= s.EmptyLbs:
		return invalid("the sim gives no maximum gross weight above the empty weight")
	case registration(s.ATCID) == "":
		return invalid("the sim gives no registration (ATC ID)")
	case len(registration(s.ATCID)) > maxRegistration:
		return invalid("the sim's registration (ATC ID) is longer than %d characters",
			maxRegistration)
	}

	return checkCounts(s)
}

// checkCounts checks the engine type and the counts of tanks and
// stations.
func checkCounts(s *Sim) error {
	switch {
	case s.EngineType < 0 || s.EngineType > maxEngineType:
		return invalid("the sim's engine type is out of range")
	case len(s.Tanks) > MaxTanks:
		return invalid("more than %d tanks", MaxTanks)
	case len(s.Stations) > MaxStations:
		return invalid("more than %d payload stations", MaxStations)
	}

	return nil
}

// checkNumbers checks the fuel's weight, the unusable fuel, the speeds,
// the altitude and the fuel flow.
func checkNumbers(s *Sim) error {
	for _, v := range []struct {
		name  string
		value float64
		most  float64
	}{
		{"fuel weight", s.FuelLbsPerGal, maxLbsPerGal},
		{"unusable fuel", s.UnusableGal, maxGal * MaxTanks},
		{"climb speed", s.ClimbKt, maxKt},
		{"cruise speed", s.CruiseKt, maxKt},
		{"cruise altitude", s.CruiseAltFt, maxAltFt},
		{"fuel flow", s.FuelFlowPph, maxPph},
	} {
		if !within(v.value, v.most) {
			return invalid("the sim's %s is out of range", v.name)
		}
	}

	return nil
}

// checkLoads checks the tanks and the stations: each tank with a
// capacity, the unusable fuel no more than they hold.
func checkLoads(s *Sim) error {
	total := 0.0

	for _, t := range s.Tanks {
		if !within(t.Gal, maxGal) || t.Gal == 0 {
			return invalid("a tank's capacity is out of range")
		}

		total += t.Gal
	}

	if s.UnusableGal > total {
		return invalid("the sim's unusable fuel is more than its tanks hold")
	}

	for _, st := range s.Stations {
		if !within(st.Lbs, maxLbs) {
			return invalid("a payload station's weight is out of range")
		}
	}

	return nil
}

// within reports whether v is a number from 0 to most: not NaN or
// infinite, which fail both comparisons or the second.
func within(v, most float64) bool { return v >= 0 && v <= most }

// clean makes s's strings safe for SkyDemon's file and its name: see
// cleanText; the tanks and stations are named as PointNames names them.
func (s *Sim) clean() {
	s.Title = cleanText(s.Title, maxName)
	s.ATCID = registration(s.ATCID)
	s.ATCModel = cleanText(s.ATCModel, maxText)

	tanks := make([]string, len(s.Tanks))
	for i, t := range s.Tanks {
		tanks[i] = t.Name
	}

	stations := make([]string, len(s.Stations))
	for i, st := range s.Stations {
		stations[i] = st.Name
	}

	tanks, stations = PointNames(tanks, stations)

	for i := range s.Tanks {
		s.Tanks[i].Name = tanks[i]
	}

	for i := range s.Stations {
		s.Stations[i].Name = stations[i]
	}
}

const (
	// maxName bounds an aircraft's name, in bytes, so that its file's
	// name stays well within Windows' 255.
	maxName = 100
	// maxRegistration is the longest ATC ID MSFS takes.
	maxRegistration = 10
	// minType and maxType bound an ICAO type designator's length.
	minType = 2
	maxType = 4
)

// cleanText is s as oneLine makes it, at most n bytes, cut at a
// character.
func cleanText(s string, n int) string {
	s = oneLine(s)

	for len(s) > n {
		_, size := utf8.DecodeLastRuneInString(s)
		s = s[:len(s)-size]
	}

	return strings.TrimSpace(s)
}

// registration is r in capitals, of ASCII letters, digits and dashes only,
// without dashes at either end: "" for one of none.
func registration(r string) string {
	out := strings.Map(func(c rune) rune {
		switch {
		case c >= 'a' && c <= 'z':
			return c - 'a' + 'A'
		case c >= 'A' && c <= 'Z', c >= '0' && c <= '9', c == '-':
			return c
		}

		return -1
	}, r)

	return strings.Trim(out, "-")
}

// plainRegistration is r of letters and digits only, in capitals: D-EXXX
// and dexxx are the same.
func plainRegistration(r string) string {
	return strings.ReplaceAll(registration(r), "-", "")
}

// icaoType is the ICAO type designator of the sim's ATC MODEL: one of 2
// to 4 letters and digits, starting with a letter, as it is, e.g. C172,
// or at the end of a key of the sim's texts, e.g.
// "TT:ATCCOM.AC_MODEL C172.0.text" or "ATCCOM.AC_MODEL_C172.0.text"; ""
// for anything else.
func icaoType(model string) string {
	designator := strings.ToUpper(strings.TrimSpace(model))
	if rest, ok := strings.CutSuffix(designator, ".0.TEXT"); ok {
		i := strings.LastIndexAny(rest, " _.")
		if i < 0 || !strings.Contains(rest[:i], "AC_MODEL") {
			return ""
		}

		designator = rest[i+1:]
	}

	if len(designator) < minType || len(designator) > maxType || designator[0] < 'A' ||
		designator[0] > 'Z' || strings.Trim(designator, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") != "" {
		return ""
	}

	return designator
}
