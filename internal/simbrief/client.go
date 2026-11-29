// Package simbrief imports a pilot's latest SimBrief flight plan (OFP) as
// a SkyDemon route: it fetches the OFP from SimBrief's public fetcher, by
// the pilot's SimBrief username or pilot ID, without a key, and writes its
// points as a SkyDemon .flightplan. See ofp.go for what it assumes about
// SimBrief's answer.
package simbrief

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// timeout bounds a request, its answer included: SimBrief may take a
	// while to put an OFP together.
	timeout = 20 * time.Second
	// maxBody bounds an OFP: a short VFR one, with its weather and
	// NOTAMs, is some 300 KB; maxErrBody bounds any other answer.
	maxBody    = 8 << 20
	maxErrBody = 64 << 10
	// maxRedirects bounds the redirects followed within SimBrief.
	maxRedirects = 5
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
	// errOffSite is a redirect away from SimBrief, which isn't followed.
	errOffSite = errors.New("SimBrief redirected elsewhere; not followed")
	// errTooManyRedirects is more than maxRedirects within SimBrief.
	errTooManyRedirects = errors.New("SimBrief redirected too often")
	errStatus           = errors.New("SimBrief answered with status")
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
	// LevelFt is the cruise altitude, in feet.
	LevelFt int
	// VFR is whether it is planned for VFR, else IFR.
	VFR bool
	// Registration is the aircraft's, as SimBrief has it, "" without.
	Registration string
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
	http      *http.Client
	maxBody   int64
}

// New returns a client that sends userAgent, e.g.
// "SkyDemonConnect/v1.2.0".
func New(userAgent string) *Client {
	return newClient(defaultBaseURL, userAgent, simbriefURL, maxBody)
}

// newClient is New with SimBrief's fetcher at base, redirects followed
// only to URLs that allowed takes, and an OFP of at most limit bytes.
func newClient(base, userAgent string, allowed func(*url.URL) bool, limit int64) *Client {
	return &Client{
		base:      base,
		userAgent: userAgent,
		http: &http.Client{
			Timeout: timeout,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				switch {
				case !allowed(req.URL):
					return errOffSite
				case len(via) >= maxRedirects:
					return errTooManyRedirects
				}

				return nil
			},
		},
		maxBody: limit,
	}
}

// simbriefURL reports whether u is SimBrief's, over HTTPS: simbrief.com
// or one of its subdomains, e.g. www.simbrief.com.
func simbriefURL(u *url.URL) bool {
	host := strings.ToLower(u.Hostname())

	return u.Scheme == "https" &&
		(host == allowedDomain || strings.HasSuffix(host, "."+allowedDomain))
}

// Latest is the latest OFP of u. Its errors never name u: SimBrief's
// refusal is ErrUnknownUser, ErrNoPlan, or ErrRefused with what it says.
func (c *Client) Latest(ctx context.Context, u User) (*Plan, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fetchURL(c.base, u), http.NoBody)
	if err != nil {
		return nil, fmt.Errorf("request: %w", unnamed(err))
	}

	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", c.userAgent)

	resp, err := c.http.Do(req)
	if err != nil {
		return nil, unnamed(err)
	}

	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrBody))

		// SimBrief may say why with another status too.
		if message, ok := refusal(body); ok && message != "" {
			return nil, refusedError(message)
		}

		return nil, fmt.Errorf("%w %d", errStatus, resp.StatusCode)
	}

	b, err := fileio.ReadAtMost(resp.Body, c.maxBody)
	if err != nil {
		return nil, fmt.Errorf("SimBrief's answer: %w", unnamed(err))
	}

	return decodeOFP(b)
}

// unnamed is err without the URL a *url.Error has, which names the
// user.
func unnamed(err error) error {
	if urlErr, ok := errors.AsType[*url.Error](err); ok {
		return urlErr.Err
	}

	return err
}

// code is s in capitals, of letters and digits only, at most n of them,
// e.g. an ICAO code, safe in a file name and in a log.
func code(s string, n int) string {
	out := strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z':
			return r - 'a' + 'A'
		case r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
			return r
		}

		return -1
	}, s)

	return out[:min(len(out), n)]
}

const (
	// maxCode bounds an ICAO code or a fix's ident; maxID an OFP's ID.
	maxCode = 12
	maxID   = 20
)

// oneLine is s on one line of printable ASCII, at most n characters:
// SimBrief's own words, as shown in a box and the log.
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
