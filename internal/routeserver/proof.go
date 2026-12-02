package routeserver

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"
)

// ProofHeader proves to the plugins that the answer is this copy's, and
// unchanged: it is Proof, with the token installed with their package,
// of the answer to their request, from a page of the sim's, with the
// query parameter NonceParam, which they check, so that another program
// listening on Addr in SkyDemonConnect's place, e.g. while it doesn't
// run, can't hand them routes of its own. The plugins make a new nonce,
// at random, for each request; a proof of SkyDemonConnect's for one,
// which any program may ask for, proves only its answer to that very
// request, which another program can at most hand on as it is.
const (
	ProofHeader = "Skydemonconnect-Proof"
	NonceParam  = "nonce"
)

// maxNonce is the longest nonce answered: the plugins' are 32 hex digits.
const maxNonce = 64

// MaxProven is the longest body of an answer proven, in bytes: the plugins
// read no longer one, which another program could send to hold up the sim
// while they hash it. A route's JSON is far shorter, even with hundreds of
// points; a longer answer is never sent, see send.
const MaxProven = 256 << 10

// errTooLong is what is sent in place of an answer longer than MaxProven.
const errTooLong = "answer too long, see the log"

// Answer is what a proof proves: the request's method and target, its
// path and query, with the nonce, as URL.RequestURI has them and the
// plugins asked for them, and the answer's status, the values of
// PluginHeader and G1000Header, "" for none, which the plugins read
// after checking the proof, and its body.
type Answer struct {
	Method string
	Target string
	Status int
	Plugin string
	G1000  string
	Body   []byte
}

// Proof is ProofHeader's value for token and a, in lowercase hex: the
// HMAC-SHA256, with token as the key, of a's fields in their order,
// joined by "\n", the status in decimal and the body as its SHA-256 in
// lowercase hex. None of them holds a newline: net/http takes no target
// with one, and the method and the headers' values can't.
func Proof(token string, a *Answer) string {
	body := sha256.Sum256(a.Body)

	mac := hmac.New(sha256.New, []byte(token))
	// A hash doesn't fail.
	_, _ = io.WriteString(mac, strings.Join([]string{
		a.Method, a.Target, strconv.Itoa(a.Status), a.Plugin, a.G1000,
		hex.EncodeToString(body[:]),
	}, "\n"))

	return hex.EncodeToString(mac.Sum(nil))
}

// SetToken sets the token installed with the plugin's package, see
// ProofHeader: "" for none, as without a package installed, sends no
// proof. Call it before serving.
func (s *Server) SetToken(token string) {
	s.token = token
}

// proving reports whether to prove the answer to r: with a token, to a
// request from a page of the sim's, as the plugins' are, with a nonce of
// up to maxNonce lowercase hex digits. Another request, e.g. without an
// origin, would get another answer than the plugin's, e.g. the route
// looked up last, see cachedRoute, without G1000Header.
func (s *Server) proving(r *http.Request) bool {
	nonce := r.URL.Query().Get(NonceParam)
	if s.token == "" || !simOrigin(r.Header.Get("Origin")) || nonce == "" ||
		len(nonce) > maxNonce {
		return false
	}

	for _, c := range nonce {
		if !strings.ContainsRune("0123456789abcdef", c) {
			return false
		}
	}

	return true
}

// prover holds an answer back until it is whole, then sends it with its
// proof, see send.
type prover struct {
	http.ResponseWriter

	status int
	body   bytes.Buffer
}

// WriteHeader notes the answer's status, the first only, as
// http.ResponseWriter's does.
func (p *prover) WriteHeader(status int) {
	if p.status == 0 {
		p.status = status
	}
}

// Write holds b back, as the body's next bytes.
func (p *prover) Write(b []byte) (int, error) {
	p.WriteHeader(http.StatusOK)

	return p.body.Write(b)
}

// Unwrap is the writer the answer goes to, for http.ResponseController.
func (p *prover) Unwrap() http.ResponseWriter { return p.ResponseWriter }

// send sends the answer held back, to r, with ProofHeader, unless it
// refuses r, with 403, as one to another Host or without the EFB app's
// header: those get no proof. Each but a 204 has its Content-Length, which
// the plugins require, and is no longer than MaxProven: a longer one is
// logged, and a 500 sent in its place. Where the plugins can't read the
// body's bytes, they read it as text, decoded from UTF-8, and hash it
// encoded again: it is sent as valid UTF-8, without byte order marks at
// its start, which decoding drops one of, so that they hash the bytes
// proven. JSON always is; a text, e.g. why a form didn't open, of a file's
// name, may not be.
func (s *Server) send(p *prover, r *http.Request) {
	if p.status == 0 {
		p.status = http.StatusOK
	}

	body := bytes.TrimLeft(p.body.Bytes(), "\uFEFF")
	if !utf8.Valid(body) {
		body = bytes.ToValidUTF8(body, []byte("\uFFFD"))
	}

	h := p.Header()

	if len(body) > MaxProven {
		s.log.Printf("route: the answer to %s %s is %d bytes, more than the plugins read: "+
			"not sent", r.Method, r.URL.Path, len(body))

		p.status, body = http.StatusInternalServerError, []byte(errTooLong+"\n")

		h.Set("Content-Type", "text/plain; charset=utf-8")
		h.Set("X-Content-Type-Options", "nosniff")
	}

	if p.status != http.StatusForbidden {
		h.Set(ProofHeader, Proof(s.token, &Answer{
			Method: r.Method,
			Target: r.URL.RequestURI(),
			Status: p.status,
			Plugin: h.Get(PluginHeader),
			G1000:  h.Get(G1000Header),
			Body:   body,
		}))
	}

	if p.status != http.StatusNoContent {
		h.Set("Content-Length", strconv.Itoa(len(body)))
	}

	p.ResponseWriter.WriteHeader(p.status)

	if len(body) == 0 {
		return
	}

	_, err := p.ResponseWriter.Write(body)
	if err != nil {
		s.log.Printf("route: send: %v", err)
	}
}
