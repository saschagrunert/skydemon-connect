// Package simbrief imports a pilot's latest SimBrief flight plan (OFP) as
// a SkyDemon route: it fetches the OFP from SimBrief's public fetcher, by
// the pilot's SimBrief username or pilot ID, without a key, and writes its
// points as a SkyDemon .flightplan. See ofp.go for what it assumes about
// SimBrief's answer.
package simbrief

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// timeout bounds a request, its answer included: SimBrief may take a
	// while to put an OFP together.
	timeout = 20 * time.Second
	// maxBody bounds an OFP: a short VFR one, with its weather and
	// NOTAMs, is some 300 KB.
	maxBody = 8 << 20
	// maxMessage bounds what SimBrief says, as shown.
	maxMessage = 120
)

var (
	// ErrRefused is SimBrief's answer without an OFP, with what it says,
	// e.g. "SimBrief: Unknown request".
	ErrRefused = errors.New("SimBrief")
	// ErrUnknownUser is SimBrief's refusal of a user it doesn't know.
	ErrUnknownUser = errors.New("SimBrief doesn't know your SimBrief user")
	// ErrNoPlan is SimBrief's refusal of a user without an OFP.
	ErrNoPlan = errors.New("SimBrief has no flight plan for your SimBrief user yet")
	// ErrUnreachable is no answer from SimBrief: no connection, a name
	// that didn't resolve, or a timeout. It wraps the error.
	ErrUnreachable = errors.New("couldn't reach SimBrief")
	errStatus      = errors.New("SimBrief answered with status")
)

// Plan is an OFP's route, as SkyDemon gets it.
type Plan struct {
	// ID is SimBrief's ID of the OFP, "" without.
	ID string
	// Origin and Destination are their ICAO codes, letters and digits
	// only, "" without.
	Origin, Destination string
	// Points are the origin, the fixes and the destination, in the order
	// flown.
	Points []Point
	// LevelFt is the cruise altitude, in feet, a flight level with
	// FlightLevel, e.g. 7500 for FL75: as the plan's ICAO route says,
	// else above the origin's transition altitude, or at or above
	// 18,000 ft.
	LevelFt     int
	FlightLevel bool
	// CruiseKt is the cruise's true airspeed planned, in knots, 0
	// without; Cruise is the cruise profile of SkyDemon's aircraft
	// closest to it at LevelFt, see PickCruise, none without.
	CruiseKt float64
	Cruise   Cruise
	// VFR is whether it is planned for VFR, else IFR.
	VFR bool
	// Registration is the aircraft's, as SimBrief has it, "" without.
	Registration string
	// AircraftType is its ICAO type designator, e.g. C182, letters and
	// digits only, "" without: of SkyDemon's aircraft of Registration,
	// the one of the type, see Match.
	AircraftType string
	// AirframeID is the Internal ID of the pilot's SimBrief airframe the
	// plan was made for, see AirframeID, "" for SimBrief's own airframe
	// of the type, or none that is valid; AirframeType is SimBrief's
	// type of the airframe, e.g. C182, letters and digits only, "" for
	// none, for SimBrief's page to name it by, not for Match, which
	// takes AircraftType.
	AirframeID, AirframeType string
	// MaxTakeoffKg is the airframe's maximum takeoff weight, in kg, 0
	// without, see Matched.PickWeight.
	MaxTakeoffKg float64
	// Procedures are the SID and the STAR of an IFR plan, which Points
	// leave out but for the SID's last fix, where it ends; the STAR
	// starts at the point before its fixes, Via.
	Procedures Procedures
	// Generated is when SimBrief made the plan, and Departure when it
	// plans off blocks, else the takeoff, UTC, the zero time for none.
	Generated time.Time
	Departure time.Time
	// Alternate is the destination's alternate, nil without; AlternateErr
	// is why SimBrief's alternate is none, nil for no alternate or one.
	Alternate    *Alternate
	AlternateErr error
	// Fuel and Payload are the block fuel, the alternate's in it, and the
	// payload planned, see Loads; Pounds is whether SimBrief planned them
	// in pounds, else in kg, as the import tells them, and UnitsUnread
	// whether it gives them in units that can't be read.
	Fuel        Fuel
	Payload     Payload
	Pounds      bool
	UnitsUnread bool
	// Read is what of the OFP its fuel, payload, procedures, cruise, age,
	// departure and alternate were made of, by the OFP's names, on one
	// line for the log: never the SimBrief user.
	Read string
}

// Alternate is a plan's alternate: where, by its ICAO code if any, and
// the cruise altitude to it, a flight level or not, 0 for the route's.
type Alternate struct {
	Point

	LevelFt     int
	FlightLevel bool
}

// Name is the plan's name as the tray tells it, its departure and
// destination, e.g. "EDDK-EDLN", as a route's name has them: a code that
// is empty once cleaned is ZZZZ.
func (p *Plan) Name() string {
	return cmp.Or(ident.Code(p.Origin, maxCode), noCode) + "-" +
		cmp.Or(ident.Code(p.Destination, maxCode), noCode)
}

// noCode is ICAO's code for an aerodrome without one.
const noCode = "ZZZZ"

// Procedures are an IFR plan's SID, with the Runway it starts from, and
// STAR, with the fix it is joined at, Via: "" for those the plan doesn't
// tell. A Runway or Via without its procedure is told of none.
type Procedures struct {
	SID, Runway string
	STAR, Via   string
}

// String is the procedures as the tray tells them, e.g. "SID LAVAA5
// (runway 10R), STAR HELNS5 via SEA": "" for none.
func (p Procedures) String() string {
	var parts []string

	if p.SID != "" {
		sid := "SID " + p.SID
		if p.Runway != "" {
			sid += " (runway " + p.Runway + ")"
		}

		parts = append(parts, sid)
	}

	if p.STAR != "" {
		star := "STAR " + p.STAR
		if p.Via != "" {
			star += " via " + p.Via
		}

		parts = append(parts, star)
	}

	return strings.Join(parts, ", ")
}

// Point is a point of a plan.
type Point struct {
	// Ident is its name, e.g. EDDK or ADMUM, letters and digits only.
	Ident    string
	Lat, Lon float64
	// Type is what SkyDemon has it as: Aerodrome, RadioAid or Unknown.
	Type string
}

// Client fetches OFPs from SimBrief.
type Client struct {
	base      string
	userAgent string
	app       string
	http      *http.Client
	maxBody   int64
}

// New returns a client that sends userAgent, e.g.
// "SkyDemonConnect/v1.2.0", and names app, the app and its version, e.g.
// "SkyDemonConnect-1.2.0", in each request's client=, as SimBrief asks.
func New(userAgent, app string) *Client {
	return newClient(defaultBaseURL, userAgent, app, fetch.Within(allowedDomain), maxBody)
}

// newClient is New with SimBrief's fetcher at base, redirects followed
// only to URLs that allowed takes, and an OFP of at most limit bytes.
func newClient(
	base, userAgent, app string,
	allowed func(*url.URL) bool,
	limit int64,
) *Client {
	return &Client{
		base:      base,
		userAgent: userAgent,
		app:       app,
		http:      fetch.NewClient(timeout, 0, fetch.Follow(allowed)),
		maxBody:   limit,
	}
}

// Latest is the latest OFP of u. Its errors never name u: SimBrief's
// refusal is ErrUnknownUser, ErrNoPlan, or ErrRefused with what it says.
func (c *Client) Latest(ctx context.Context, u User) (*Plan, error) {
	b, err := c.latestBody(ctx, u)
	if err != nil {
		return nil, err
	}

	return decodeOFP(b)
}

// latestBody is SimBrief's answer of the latest OFP of u, as Latest
// fetches it: SimBrief's refusal with another status than 200 is an
// error, one with 200 is left to the decoding.
func (c *Client) latestBody(ctx context.Context, u User) ([]byte, error) {
	resp, err := fetch.Get(ctx, c.http, fetchURL(c.base, u, c.app), c.userAgent,
		map[string]string{"Accept": "application/json"})
	if err != nil {
		return nil, reached(unnamed(err))
	}

	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, statusError(resp, time.Now())
	}

	b, err := fileio.ReadAtMost(resp.Body, c.maxBody)
	if err != nil {
		return nil, fmt.Errorf("SimBrief's answer: %w", reached(unnamed(err)))
	}

	return b, nil
}

// HoldError is an answer after which nothing may ask SimBrief by itself
// for For: one that refuses the request, e.g. a 429, for RefusedFor, or
// one with a Retry-After.
type HoldError struct {
	Err error
	For time.Duration
}

func (e *HoldError) Error() string { return e.Err.Error() }

func (e *HoldError) Unwrap() error { return e.Err }

// RefusedFor is how long a refusal holds at least.
const RefusedFor = time.Hour

// statusError is the error of resp, come at now with another status than
// 200, with which SimBrief may say why too.
func statusError(resp *http.Response, now time.Time) error {
	err := fmt.Errorf("%w %d", errStatus, resp.StatusCode)
	if message, ok := refusal(fetch.ErrBody(resp.Body)); ok && message != "" {
		err = refusedError(message)
	}

	var hold time.Duration

	switch resp.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden, http.StatusTooManyRequests:
		hold = RefusedFor
	}

	if after := resp.Header.Get("Retry-After"); after != "" {
		hold = max(hold, throttle.RetryAfter(after, now))
	}

	if hold == 0 {
		return err
	}

	return &HoldError{Err: err, For: hold}
}

// reached is err, an error of asking SimBrief, as ErrUnreachable where it
// is the network's: a net.Error, as a refused connection, a name that
// didn't resolve or the client's timeout are, or the context's deadline.
func reached(err error) error {
	_, isNet := errors.AsType[net.Error](err)
	if isNet || errors.Is(err, context.DeadlineExceeded) {
		return fmt.Errorf("%w: %w", ErrUnreachable, err)
	}

	return err
}

// unnamed is err without the URL a *url.Error has, which names the
// user, and what wraps it, e.g. fetch.Get's "request: ".
func unnamed(err error) error {
	if urlErr, ok := errors.AsType[*url.Error](err); ok {
		return urlErr.Err
	}

	return err
}

const (
	// maxCode bounds an ICAO code or a fix's ident; maxID an OFP's ID.
	maxCode = 12
	maxID   = 20
)

// oneLine is s on one line of printable ASCII, at most n characters:
// SimBrief's own words, as shown in a box and the log. Unlike
// prose.OneLine it keeps ASCII only, as SimBrief's messages are English
// and anything else in them is taken for noise.
func oneLine(s string, n int) string {
	out := strings.Map(func(r rune) rune {
		if r < ' ' || r > '~' {
			return ' '
		}

		return r
	}, s)
	out = strings.Join(strings.Fields(out), " ")

	return out[:min(len(out), n)]
}
