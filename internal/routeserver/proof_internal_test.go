package routeserver

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// An answer proven is sent whole, with its length, as valid UTF-8
// without byte order marks at its start, as the plugins hash it, also
// when written otherwise, and proven as sent.
func TestSendDecodable(t *testing.T) {
	t.Parallel()

	s := New(
		&Config{Dir: t.TempDir(), Log: testutil.Log(t), Token: "0123456789abcdef0123456789abcdef"},
	)

	rec := httptest.NewRecorder()
	p := &prover{ResponseWriter: rec}
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"/vatsim?nonce=00112233445566778899aabbccddeeff", nil)

	http.Error(p, "\uFEFF\uFEFFroute \xff\xfe: no callsign", http.StatusUnprocessableEntity)
	s.send(p, req)

	const want = "route \uFFFD: no callsign\n"

	body := rec.Body.Bytes()
	if rec.Code != http.StatusUnprocessableEntity || string(body) != want || !utf8.Valid(body) ||
		rec.Header().Get("Content-Length") != strconv.Itoa(len(want)) {
		t.Errorf("%d %q, %v", rec.Code, body, rec.Header())
	}

	proof := Proof(s.cfg.Token, &Answer{
		Method: http.MethodPost, Target: req.URL.RequestURI(),
		Status: http.StatusUnprocessableEntity, Body: []byte(want),
	})
	if rec.Header().Get(ProofHeader) != proof {
		t.Errorf("proof %q, want %q", rec.Header().Get(ProofHeader), proof)
	}
}

// A handler that wrote nothing, not even its status, answers 200 with an
// empty body, proven as such.
func TestSendNothingWritten(t *testing.T) {
	t.Parallel()

	s := New(
		&Config{Dir: t.TempDir(), Log: testutil.Log(t), Token: "0123456789abcdef0123456789abcdef"},
	)

	rec := httptest.NewRecorder()
	p := &prover{ResponseWriter: rec}
	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet,
		"/route?nonce=00112233445566778899aabbccddeeff", nil)

	s.send(p, req)

	proof := Proof(s.cfg.Token, &Answer{
		Method: http.MethodGet, Target: req.URL.RequestURI(), Status: http.StatusOK, Body: nil,
	})
	if rec.Code != http.StatusOK || rec.Body.Len() != 0 ||
		rec.Header().Get("Content-Length") != "0" || rec.Header().Get(ProofHeader) != proof {
		t.Errorf("%d %q, %v", rec.Code, rec.Body, rec.Header())
	}
}

// An answer longer than the plugins read is logged and never sent: a 500
// saying so is, proven, as it fits.
func TestSendTooLong(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	s := New(&Config{Dir: t.TempDir(), Log: l, Token: "0123456789abcdef0123456789abcdef"})

	rec := httptest.NewRecorder()
	p := &prover{ResponseWriter: rec}
	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet,
		"/route?nonce=00112233445566778899aabbccddeeff", nil)

	p.Header().Set("Content-Type", "application/json")
	_, _ = p.Write([]byte(`"` + strings.Repeat("x", MaxProven) + `"`))
	s.send(p, req)

	const want = errTooLong + "\n"

	if rec.Code != http.StatusInternalServerError || rec.Body.String() != want ||
		rec.Header().Get("Content-Length") != strconv.Itoa(len(want)) ||
		rec.Header().Get("Content-Type") != "text/plain; charset=utf-8" ||
		!strings.Contains(out.String(), "route: the answer to GET /route is 262146 bytes") {
		t.Errorf("%d %q, %v; log:\n%s", rec.Code, rec.Body, rec.Header(), out)
	}

	proof := Proof(s.cfg.Token, &Answer{
		Method: http.MethodGet, Target: req.URL.RequestURI(),
		Status: http.StatusInternalServerError, Body: []byte(want),
	})
	if rec.Header().Get(ProofHeader) != proof {
		t.Errorf("proof %q, want %q", rec.Header().Get(ProofHeader), proof)
	}
}
