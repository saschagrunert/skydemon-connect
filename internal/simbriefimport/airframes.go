package simbriefimport

import (
	"log"
	"math"
	"regexp"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// AirframesFile is the file in appDir that keeps the pilot's SimBrief
// airframes by registration and model, as their latest SimBrief plans
// had them, and the units of the latest plan, for Plan in SimBrief, see
// Airframes.
const AirframesFile = "simbrief-airframes.json"

// maxAirframes is how many airframes are kept, those seen last.
const maxAirframes = 20

// simbriefType matches SimBrief's type of an airframe kept: an ICAO type
// designator.
var simbriefType = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,3}$`)

// knownAirframe is an airframe as AirframesFile keeps it: its
// registration, of letters and digits in capitals, see
// ident.PlainRegistration, the key of the SimBrief user whose plan it
// was, see simbrief.User.Key, its Internal ID, "" for none, see
// simbrief.AirframeID, SimBrief's type of it, see
// simbrief.Plan.AirframeType, and the plan's ICAO type, each "" for none,
// and its empty weight in the plan, to the kg, 0 for none, as in a file
// of an older version.
type knownAirframe struct {
	Registration string  `json:"reg"`
	User         string  `json:"user"`
	ID           string  `json:"id,omitempty"`
	Type         string  `json:"type,omitempty"`
	ICAO         string  `json:"icao,omitempty"`
	OEWKg        float64 `json:"oew,omitempty"`
}

// maxOEWKg is more than any aircraft weighs empty.
const maxOEWKg = 1e6

// valid reports whether a is one to keep: of a registration and a user,
// with a valid ID or type, and nothing else.
func (a knownAirframe) valid() bool {
	return a.Registration != "" && a.Registration == plainRegistration(a.Registration) &&
		a.User != "" && len(a.User) <= maxUserKey &&
		(a.ID != "" || a.Type != "") && a.ID == simbrief.AirframeID(a.ID) &&
		typeOrNone(a.Type) && typeOrNone(a.ICAO) && oewOrNone(a.OEWKg)
}

// oewOrNone reports whether kg may be an aircraft's empty weight, or 0.
func oewOrNone(kg float64) bool { return kg >= 0 && kg <= maxOEWKg }

// typeOrNone reports whether t is an ICAO type designator, or "".
func typeOrNone(t string) bool { return t == "" || simbriefType.MatchString(t) }

// replaces reports whether a, the newest, replaces b, kept: of the same
// user, and the same airframe, by its ID, whatever its registration, so
// that an airframe the pilot gave another registration is named for the
// newest only, or of the same registration and of one model, see
// sameModels, so that airframes of one registration and other models,
// e.g. a BE36 and a C182, are both kept. One of SimBrief's own, of no
// ID, replaces only another of SimBrief's own, so that an airframe the
// pilot saved stays known, which reg would select.
func (a knownAirframe) replaces(b knownAirframe) bool {
	return a.User == b.User && (a.ID != "" && a.ID == b.ID ||
		a.Registration == b.Registration && (a.ID != "" || b.ID == "") &&
			sameModels(a.types(), b.types()))
}

// added is all with a the newest, replacing those it replaces, see
// replaces, maxAirframes at most, those seen last.
func added(all []knownAirframe, a knownAirframe) []knownAirframe {
	kept := append(slices.DeleteFunc(slices.Clone(all), a.replaces), a)

	return kept[max(0, len(kept)-maxAirframes):]
}

// types are a's types known, SimBrief's and the ICAO type.
func (a knownAirframe) types() []string {
	return slices.DeleteFunc([]string{a.Type, a.ICAO}, func(t string) bool { return t == "" })
}

// sameModels reports whether the types of two airframes are of one
// model: one of each alike, or of one model, see simbrief.SameModel;
// both none too.
func sameModels(these, those []string) bool {
	if len(these) == 0 || len(those) == 0 {
		return len(these) == len(those)
	}

	for _, x := range these {
		for _, y := range those {
			if x == y || simbrief.SameModel(x, y) {
				return true
			}
		}
	}

	return false
}

// maxUserKey bounds a user's key, longer than simbrief.User.Key's, so
// that maxAirframes of the longest fit userfolders.MaxAppFile.
const maxUserKey = 32

// airframesRecord is what AirframesFile holds: the airframes, oldest
// first, and the units of the latest plan fetched, nil for none known.
type airframesRecord struct {
	Airframes []knownAirframe `json:"airframes"`
	Units     *knownUnits     `json:"units,omitempty"`
}

// knownUnits are whether the latest SimBrief plan fetched gives its
// weights in pounds, and the key of the SimBrief user whose plan it was,
// see simbrief.User.Key: so that Plan in SimBrief sends the pilot's
// units also after a restart, before a plan was fetched, see
// Airframes.Pounds. Without it, SimBrief's dispatch page gets those the
// aircraft suggests, see formopen.Config.SimBriefPounds, which set the
// units of the plan made there, and so of every one after it.
type knownUnits struct {
	User   string `json:"user"`
	Pounds bool   `json:"pounds"`
}

// valid reports whether u is of a user, see knownAirframe.valid.
func (u *knownUnits) valid() bool {
	return u != nil && u.User != "" && len(u.User) <= maxUserKey
}

// merged is file, AirframesFile's record, read, with those noted
// before, noted, as the newest: of the file's, those valid, see
// knownAirframe.valid, maxAirframes at most; the units noted, else the
// file's, if valid.
func (file airframesRecord) merged(noted airframesRecord) airframesRecord {
	kept := slices.DeleteFunc(slices.Clone(file.Airframes),
		func(k knownAirframe) bool { return !k.valid() })
	kept = kept[max(0, len(kept)-maxAirframes):]

	for _, k := range noted.Airframes {
		kept = added(kept, k)
	}

	units := noted.Units
	if units == nil && file.Units.valid() {
		units = file.Units
	}

	return airframesRecord{Airframes: kept, Units: units}
}

// about is AirframesFile, see notes.
func (airframesRecord) about() (string, string) { return AirframesFile, "the SimBrief airframes" }

// Airframes keeps the pilot's SimBrief airframes by registration and
// model, those of the SimBrief plans fetched, see Note, for SimBrief's
// dispatch page to name the pilot's own airframe, see Of: in
// AirframesFile in its folder, so that they hold after a restart,
// maxAirframes at most, see noteFile. Until the file is read, those
// noted are kept in memory only, and the file isn't written, so that one
// that couldn't be read for a moment isn't replaced by them.
type Airframes struct {
	dir  string
	log  *log.Logger
	file noteFile[airframesRecord]
}

// NewAirframes keeps the airframes in AirframesFile in dir, "" for none,
// which keeps none: without the app's folder there is no SimBrief user
// either, see User. l logs why the file can't be read or written.
func NewAirframes(dir string, l *log.Logger) *Airframes {
	return &Airframes{dir: dir, log: l}
}

// plainRegistration is r of letters and digits in capitals, "" for one
// of more than simbrief.MaxRegistration.
func plainRegistration(r string) string {
	out := ident.PlainRegistration(r)
	if len(out) > simbrief.MaxRegistration {
		return ""
	}

	return out
}

// Note keeps the airframe of plan, of u, the pilot's latest SimBrief
// plan as fetched, as the newest: its Internal ID, SimBrief's type of
// it, see simbrief.Plan.AirframeType, and the plan's ICAO type, which
// replace those kept of its registration and model, see replaces, with
// its empty weight; and its units, see Pounds, unless they can't be
// read. A plan without a registration, or with neither an ID nor
// SimBrief's type, keeps its units only; what is the same as kept, and
// the newest, isn't written again, once written.
func (a *Airframes) Note(plan *simbrief.Plan, u simbrief.User) {
	if plan == nil || a.dir == "" {
		return
	}

	var units *knownUnits
	if !plan.UnitsUnread {
		units = &knownUnits{User: u.Key(), Pounds: plan.Pounds}
	}

	known := airframeOf(plan, u)

	a.file.use(a.dir, a.log, func(r *airframesRecord) bool {
		changed := keepUnits(r, units)

		if n := len(r.Airframes); !known.valid() || n > 0 && r.Airframes[n-1] == known {
			return changed
		}

		r.Airframes = added(r.Airframes, known)

		return true
	})
}

// airframeOf is the airframe of plan, of u, as Note keeps it.
func airframeOf(plan *simbrief.Plan, u simbrief.User) knownAirframe {
	known := knownAirframe{
		Registration: plainRegistration(plan.Registration),
		User:         u.Key(),
		ID:           simbrief.AirframeID(plan.AirframeID),
		Type:         plan.AirframeType,
		ICAO:         plan.AircraftType,
	}
	if !simbriefType.MatchString(known.Type) {
		known.Type = ""
	}

	if !simbriefType.MatchString(known.ICAO) {
		known.ICAO = ""
	}

	if oew := math.Round(plan.Payload.OEWKg); plan.Payload.OEWKnown && oewOrNone(oew) {
		known.OEWKg = oew
	}

	return known
}

// keepUnits keeps units, if valid, in r as the latest plan's, and
// reports whether they changed.
func keepUnits(r *airframesRecord, units *knownUnits) bool {
	if !units.valid() || r.Units != nil && *r.Units == *units {
		return false
	}

	r.Units = units

	return true
}

// Pounds reports whether the latest SimBrief plan noted, see Note, gives
// its weights in pounds, also of an earlier start: only of u, the
// SimBrief user set up, not of another user's plan; and whether one is
// known.
func (a *Airframes) Pounds(u simbrief.User) (bool, bool) {
	if a.dir == "" {
		return false, false
	}

	units := a.file.use(a.dir, a.log, nil).Units
	if units == nil || units.User != u.Key() {
		return false, false
	}

	return units.Pounds, true
}

// Of are the airframes of u, the SimBrief user set up, kept for
// registration, SkyDemon's, whatever its dashes and case, newest first:
// none for none, nor of another user's plans.
func (a *Airframes) Of(registration string, u simbrief.User) []forms.SimBriefAirframe {
	reg := plainRegistration(registration)
	if reg == "" || a.dir == "" {
		return nil
	}

	key := u.Key()

	var out []forms.SimBriefAirframe

	for _, k := range slices.Backward(a.file.use(a.dir, a.log, nil).Airframes) {
		if k.Registration == reg && k.User == key {
			out = append(out, forms.SimBriefAirframe{
				ID: k.ID, Type: k.Type, ICAO: k.ICAO, OEWKg: k.OEWKg,
			})
		}
	}

	return out
}

// Flush writes the airframes noted while AirframesFile couldn't be read,
// if it can be now: as the app ends, once no import notes any more.
func (a *Airframes) Flush() { a.file.flush(a.dir, a.log) }
