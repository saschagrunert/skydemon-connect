package efbwindow

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The query of the EFB app's hand-over: the window's challenge, see
// Window.Challenge, an ID of the app's own, by which two tablets are told
// apart, the number of its hand-over, one more each time, the SHA-256 of
// the body, in hex, and the Proof of these.
const (
	windowParam = "window"
	idParam     = "id"
	numberParam = "n"
	bodyParam   = "body"
	proofParam  = "by"
)

const (
	// MaxPage is how large what the page shows may be: that of a route of
	// a hundred points is about a twentieth of it.
	MaxPage = 1 << 20
	// handEvery is how often a hand-over is taken at most: the EFB app
	// sends one each second.
	handEvery = 250 * time.Millisecond
	// maxID and base10 are of what an EFB app names itself and counts by.
	maxID  = 64
	base10 = 10
)

// Why a hand-over isn't taken, each with its status, see statusOf.
var (
	errNotProven = errors.New("not proven to be the EFB app's")
	errClosed    = errors.New("no window is open for it")
	errOld       = errors.New("handed over before, or by another tablet")
	errTooSoon   = errors.New("handed over a moment ago")
	errTooLarge  = errors.New("the page is too large")
	errNoPage    = errors.New("not what the EFB app's page shows")
	errNoEarlier = errors.New("the flights before aren't known")
)

// sameEarlier ends a page whose earlier flights are those handed over before,
// in the place of all of them: see WindowFeed.body of the EFB app.
const sameEarlier = `"earlier":null}`

// Proof proves a hand-over to be of the EFB app installed with token: the
// HMAC-SHA256, in hex, of "/efb-page" and the hand-over's challenge, ID,
// number and body's SHA-256, in hex, a line each. The route server proves
// its answers, to whoever asks, with the same token, but those proofs, see
// routeserver.Proof, start with the request's method, which can't have a
// slash: net/http refuses it.
func Proof(token, challenge, id, number, body string) string {
	mac := hmac.New(sha256.New, []byte(token))
	// A hash doesn't fail.
	_, _ = io.WriteString(mac,
		strings.Join([]string{"/efb-page", challenge, id, number, body}, "\n"))

	return hex.EncodeToString(mac.Sum(nil))
}

// Handler answers the EFB app's hand-overs, which the route server lets
// through, see routeserver.WindowPath, proven with token: for one taken,
// 204, or the taps that wait as Taps, which the route server proves to be
// its own as each of its answers; else why not as text. Without a token,
// none is taken.
func (w *Window) Handler(token string) http.Handler {
	return http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		taps, err := w.hand(out, r, token)

		switch {
		case err == nil && len(taps) == 0:
			out.WriteHeader(http.StatusNoContent)

			return
		case err == nil:
			b, _ := json.Marshal(Taps{Taps: taps}) //nolint:errchkjson // plain values

			out.Header().Set("Content-Type", "application/json")
			// To an EFB app gone, there is nothing to tell.
			_, _ = out.Write(b)

			return
		}

		// A window closed, or one tablet of two, is as it should be.
		if !errors.Is(err, errClosed) && !errors.Is(err, errOld) && w.refused.Take(time.Now()) {
			w.cfg.Log.Printf("window: what the EFB app handed over isn't taken: %v; "+
				"the next ones for a minute aren't logged", err)
		}

		// Its body may be unread.
		out.Header().Set("Connection", "close")
		http.Error(out, err.Error(), statusOf(err))
	})
}

// statusOf is the status of the answer to a hand-over not taken for err.
func statusOf(err error) int {
	switch {
	case errors.Is(err, errNotProven):
		return http.StatusForbidden
	case errors.Is(err, errClosed):
		return http.StatusGone
	case errors.Is(err, errOld):
		return http.StatusConflict
	case errors.Is(err, errTooSoon):
		return http.StatusTooManyRequests
	case errors.Is(err, errTooLarge):
		return http.StatusRequestEntityTooLarge
	}

	return http.StatusUnprocessableEntity
}

// hand takes the hand-over r, its body read only once its query is
// proven and expected, see expect, and taken only if it is the one proven:
// the taps that wait for the EFB app then.
func (w *Window) hand(out http.ResponseWriter, r *http.Request, token string) ([]Tap, error) {
	query := r.URL.Query()

	proof := Proof(token, query.Get(windowParam), query.Get(idParam), query.Get(numberParam),
		query.Get(bodyParam))
	if token == "" || !hmac.Equal([]byte(proof), []byte(query.Get(proofParam))) {
		return nil, errNotProven
	}

	err := w.expect(query, time.Now())
	if err != nil {
		return nil, err
	}

	// The route server set a deadline for it.
	body, err := io.ReadAll(http.MaxBytesReader(out, r.Body, MaxPage))

	var tooLarge *http.MaxBytesError

	switch {
	case errors.As(err, &tooLarge):
		return nil, errTooLarge
	case err == nil && bodySum(body) != query.Get(bodyParam):
		return nil, errNotProven
	case err != nil || !bytes.HasPrefix(body, []byte("{")) || !json.Valid(body):
		return nil, errNoPage
	}

	return w.keep(query.Get(windowParam), query.Get(idParam), body)
}

// bodySum is body's SHA-256 in hex, see Proof.
func bodySum(body []byte) string {
	sum := sha256.Sum256(body)

	return hex.EncodeToString(sum[:])
}

// expect notes the hand-over of query at now, proven, and returns why it
// isn't to be read: nil for the next of the EFB app whose page is shown,
// or, once that stopped, of another.
func (w *Window) expect(query url.Values, now time.Time) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	id := query.Get(idParam)
	number, err := strconv.ParseUint(query.Get(numberParam), base10, 64)

	switch {
	case !w.openLocked(now) || query.Get(windowParam) != w.challenge:
		return errClosed
	case err != nil || w.oldLocked(id, number, now):
		return errOld
	case now.Sub(w.started) < handEvery:
		return errTooSoon
	}

	w.from, w.counts[id], w.started = id, number, now

	return nil
}

// oldLocked reports whether the hand-over number of the EFB app id came
// before, or is of another tablet than the one shown at now.
func (w *Window) oldLocked(id string, number uint64, now time.Time) bool {
	return id == "" || len(id) > maxID || number <= w.counts[id] ||
		w.from != "" && w.from != id && now.Sub(w.taken) < newsFor
}

// keep keeps page, handed over by the EFB app id for the window of challenge,
// to be shown, with its earlier flights, see whole, unless that was closed
// meanwhile, and returns the taps that wait.
func (w *Window) keep(challenge, id string, page []byte) ([]Tap, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if challenge != w.challenge {
		return nil, errClosed
	}

	page, err := w.wholeLocked(id, page)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	w.page, w.taken, w.other = page, now, time.Time{}
	w.number++

	return w.fetchLocked(now), nil
}

// wholeLocked is page with its earlier flights: those the EFB app id handed
// over before where it says that they are the same, see sameEarlier, else its
// own, which are kept for its next ones.
func (w *Window) wholeLocked(id string, page []byte) ([]byte, error) {
	if start, same := bytes.CutSuffix(page, []byte(sameEarlier)); same {
		if w.earlier == nil || w.earlierOf != id {
			return nil, errNoEarlier
		}

		return slices.Concat(start, []byte(`"earlier":`), w.earlier, []byte("}")), nil
	}

	var has struct {
		Earlier json.RawMessage `json:"earlier"`
	}

	err := json.Unmarshal(page, &has)
	if err != nil {
		return nil, errNoPage
	}

	w.earlier, w.earlierOf = has.Earlier, id

	return page, nil
}
