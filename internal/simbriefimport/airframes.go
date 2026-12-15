package simbriefimport

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"path/filepath"
	"regexp"
	"slices"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// AirframesFile is the file in appDir that keeps the pilot's SimBrief
// airframes by registration and model, as their latest SimBrief plans
// had them, for Plan in SimBrief, see Airframes.
const AirframesFile = "simbrief-airframes.json"

// How many airframes are kept, those seen last, and the longest
// registration kept, of letters and digits: ATC IDs have 7, SimBrief's
// registrations up to 10.
const (
	maxAirframes    = 20
	maxRegistration = 10
)

// simbriefType matches SimBrief's type of an airframe kept: an ICAO type
// designator.
var simbriefType = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,3}$`)

// knownAirframe is an airframe as AirframesFile keeps it: its
// registration, of letters and digits in capitals, see
// ident.PlainRegistration, the key of the SimBrief user whose plan it
// was, see simbrief.User.Key, its Internal ID, "" for none, see
// simbrief.AirframeID, SimBrief's type of it, see
// simbrief.Plan.AirframeType, and the plan's ICAO type, each "" for none.
type knownAirframe struct {
	Registration string `json:"reg"`
	User         string `json:"user"`
	ID           string `json:"id,omitempty"`
	Type         string `json:"type,omitempty"`
	ICAO         string `json:"icao,omitempty"`
}

// valid reports whether a is one to keep: of a registration and a user,
// with a valid ID or type, and nothing else.
func (a knownAirframe) valid() bool {
	return a.Registration != "" && a.Registration == plainRegistration(a.Registration) &&
		a.User != "" && len(a.User) <= maxUserKey &&
		(a.ID != "" || a.Type != "") && a.ID == simbrief.AirframeID(a.ID) &&
		typeOrNone(a.Type) && typeOrNone(a.ICAO)
}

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
// first.
type airframesRecord struct {
	Airframes []knownAirframe `json:"airframes"`
}

// Airframes keeps the pilot's SimBrief airframes by registration and
// model, those of the SimBrief plans fetched, see Note, for SimBrief's
// dispatch page to name the pilot's own airframe, see Of: in
// AirframesFile in its folder, so that they hold after a restart,
// maxAirframes at most. Until the file is read, those noted are kept in
// memory only, and the file isn't written, so that one that couldn't be
// read for a moment isn't replaced by them.
type Airframes struct {
	dir string
	log *log.Logger

	// writing is held while AirframesFile is written, so that the last
	// written holds what was noted last.
	writing sync.Mutex

	mu  sync.Mutex
	all []knownAirframe
	// read: AirframesFile was read, or is none; saved: it holds all;
	// unread: why it couldn't be read last, logged once.
	read, saved bool
	unread      string
}

// NewAirframes keeps the airframes in AirframesFile in dir, "" for none,
// which keeps none: without the app's folder there is no SimBrief user
// either, see User. l logs why the file can't be read or written.
func NewAirframes(dir string, l *log.Logger) *Airframes {
	return &Airframes{dir: dir, log: l}
}

// plainRegistration is r of letters and digits in capitals, "" for one
// of more than maxRegistration.
func plainRegistration(r string) string {
	out := ident.PlainRegistration(r)
	if len(out) > maxRegistration {
		return ""
	}

	return out
}

// Note keeps the airframe of plan, of u, the pilot's latest SimBrief
// plan as fetched, as the newest: its Internal ID, SimBrief's type of
// it, see simbrief.Plan.AirframeType, and the plan's ICAO type, which
// replace those kept of its registration and model, see replaces. A
// plan without a registration, or with neither an ID nor SimBrief's
// type, is left alone; one the same as kept, and the newest, isn't
// written again, once written.
func (a *Airframes) Note(plan *simbrief.Plan, u simbrief.User) {
	if plan == nil || a.dir == "" {
		return
	}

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

	if !known.valid() {
		return
	}

	read := a.load()

	a.mu.Lock()

	if n := len(a.all); n > 0 && a.all[n-1] == known && a.saved {
		a.mu.Unlock()

		return
	}

	a.all, a.saved = added(a.all, known), false
	a.mu.Unlock()

	if read {
		a.save()
	}
}

// Of are the airframes of u, the SimBrief user set up, kept for
// registration, SkyDemon's, whatever its dashes and case, newest first:
// none for none, nor of another user's plans.
func (a *Airframes) Of(registration string, u simbrief.User) []forms.SimBriefAirframe {
	reg := plainRegistration(registration)
	if reg == "" || a.dir == "" {
		return nil
	}

	a.load()

	a.mu.Lock()
	defer a.mu.Unlock()

	key := u.Key()

	var out []forms.SimBriefAirframe

	for _, k := range slices.Backward(a.all) {
		if k.Registration == reg && k.User == key {
			out = append(out, forms.SimBriefAirframe{ID: k.ID, Type: k.Type, ICAO: k.ICAO})
		}
	}

	return out
}

// load reads AirframesFile once, and reports whether it was: none
// without the file, as at the first start, or for one that can't be
// read as the airframes, corrupt or too big, which is logged and noted
// anew, and those of it that aren't valid left out, see
// knownAirframe.valid. Where the file is there but can't be read now,
// e.g. while another program has it open, that is logged and it is read
// again next time, those noted meanwhile then added as the newest. Note
// and Of load first.
func (a *Airframes) load() bool {
	a.mu.Lock()
	read := a.read
	a.mu.Unlock()

	if read {
		return true
	}

	var record airframesRecord

	path := filepath.Join(a.dir, AirframesFile)
	text, err := userfolders.ReadAppFile(path)

	switch {
	case errors.Is(err, fs.ErrNotExist):
	case errors.Is(err, fileio.ErrTooBig):
		a.log.Printf("simbrief: %s is too big, so the SimBrief airframes are noted anew", path)
	case err != nil:
		a.unreadNow(err)

		return false
	case json.Unmarshal([]byte(text), &record) != nil:
		record = airframesRecord{}

		a.log.Printf("simbrief: %s can't be read, so the SimBrief airframes are noted anew", path)
	}

	a.mu.Lock()
	defer a.mu.Unlock()

	// Another load read it meanwhile.
	if a.read {
		return true
	}

	kept := slices.DeleteFunc(record.Airframes, func(k knownAirframe) bool { return !k.valid() })
	kept = kept[max(0, len(kept)-maxAirframes):]

	// Those noted before, newer than the file's.
	for _, k := range a.all {
		kept = added(kept, k)
	}

	a.read, a.saved, a.all = true, len(a.all) == 0, kept

	return true
}

// unreadNow logs err, why AirframesFile can't be read now, once while it
// is the same, so that a file that stays unreadable isn't logged at
// each fetch and each SimBrief page opened.
func (a *Airframes) unreadNow(err error) {
	a.mu.Lock()
	logged := a.unread == err.Error()
	a.unread = err.Error()
	a.mu.Unlock()

	if !logged {
		a.log.Printf("simbrief: the SimBrief airframes can't be read now, those noted are kept "+
			"until they can: %v", err)
	}
}

// save writes the airframes kept into AirframesFile, logging why it
// can't, so that they are written at the next Note.
func (a *Airframes) save() {
	a.writing.Lock()
	defer a.writing.Unlock()

	a.mu.Lock()
	record := airframesRecord{Airframes: slices.Clone(a.all)}
	a.mu.Unlock()

	b, err := json.Marshal(record)
	if err == nil {
		err = userfolders.WriteAppFile(a.dir, AirframesFile, string(b)+"\r\n")
	}

	a.mu.Lock()
	// Those noted meanwhile are written by their own save.
	if slices.Equal(record.Airframes, a.all) {
		a.saved = err == nil
	}
	a.mu.Unlock()

	if err != nil {
		a.log.Printf("simbrief: couldn't note the SimBrief airframe: %v", err)
	}
}
