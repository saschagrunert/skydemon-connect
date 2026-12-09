package simbrief

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
)

// Airframe is the aircraft of an OFP, as SimBrief's airframe has it, for
// an aircraft profile of SkyDemon's: every field "" without, each of
// letters, digits and, in the registration, dashes only.
type Airframe struct {
	// ICAO is the type designator, e.g. DA40.
	ICAO string
	// Registration is e.g. D-EXXX.
	Registration string
	// COMNAV is ICAO's item 10a, e.g. SBDFGRY, and Surveillance item
	// 10b, e.g. S.
	COMNAV, Surveillance string
	// PBN is item 18's PBN/ without it, e.g. B2C2D2O2S1.
	PBN string
	// HexCode is the Mode S address, six hex digits in capitals.
	HexCode string
}

// LatestAirframe is the aircraft of the latest OFP of u: as Latest, also
// of a plan whose route couldn't be read. Its errors never name u.
func (c *Client) LatestAirframe(ctx context.Context, u User) (*Airframe, error) {
	b, err := c.latestBody(ctx, u)
	if err != nil {
		return nil, err
	}

	return decodeAirframe(b)
}

const (
	// maxEquipment bounds item 10a or 10b, longer than any.
	maxEquipment = 40
	// maxPBN is item 18's PBN/: at most 8 codes of 2 characters.
	maxPBN = 16
	// maxRegistration is the longest registration: ATC IDs have 10 at
	// most.
	maxRegistration = 10
)

// decodeAirframe is the airframe of an OFP's JSON, body: an error for a
// refusal, as SimBrief words it, and for an answer that isn't an OFP.
func decodeAirframe(body []byte) (*Airframe, error) {
	if message, ok := refusal(body); ok && message != "" {
		return nil, refusedError(message)
	}

	var ofp apiAirframe

	err := json.Unmarshal(body, &ofp)
	if !decodes(err) {
		return nil, errAnswer
	}

	if !strings.EqualFold(strings.TrimSpace(string(ofp.Fetch.Status)), successStatus) {
		return nil, errAnswer
	}

	plane, data := &ofp.Aircraft, &ofp.Params.Data

	comnav, surveillance := splitEquip(string(plane.Equip))
	if n := ident.Code(string(plane.Navigation), maxEquipment); n != "" {
		comnav = n
	}

	if s := ident.Code(string(plane.Transponder), maxEquipment); s != "" {
		surveillance = s
	}

	return &Airframe{
		ICAO: first(ident.Code(string(plane.ICAO), maxCode),
			ident.Code(string(data.ICAO), maxCode)),
		Registration: first(registration(string(plane.Registration)),
			registration(string(data.Registration))),
		COMNAV:       comnav,
		Surveillance: surveillance,
		PBN: ident.Code(strings.TrimPrefix(strings.ToUpper(strings.TrimSpace(string(data.PBN))),
			"PBN/"), maxPBN),
		HexCode: ident.HexCode(string(data.HexCode)),
	}, nil
}

// splitEquip is item 10a and 10b of SimBrief's equip, e.g. SBDFGRY and S
// of "L-SBDFGRY/S", the wake category before the dash; "" without.
func splitEquip(equip string) (string, string) {
	if _, after, ok := strings.Cut(equip, "-"); ok {
		equip = after
	}

	comnav, surveillance, _ := strings.Cut(equip, "/")

	return ident.Code(comnav, maxEquipment), ident.Code(surveillance, maxEquipment)
}

// first is a, else b.
func first(a, b string) string {
	if a != "" {
		return a
	}

	return b
}

// registration is r as ident.Registration has it, "" for one longer than
// maxRegistration.
func registration(r string) string {
	out := ident.Registration(r)
	if len(out) > maxRegistration {
		return ""
	}

	return out
}
