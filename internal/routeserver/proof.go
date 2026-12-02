package routeserver

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
)

// ProofHeader proves to the plugins that the answer is this copy's: it is
// Proof of the token installed with their package and the nonce they sent
// as the query parameter NonceParam, which they check, so that another
// program listening on Addr in SkyDemonConnect's place, e.g. while it
// doesn't run, can't hand them routes of its own. Answering any nonce
// gives nothing away for another: the plugins make a new one, at random,
// for each request.
const (
	ProofHeader = "Skydemonconnect-Proof"
	NonceParam  = "nonce"
)

// maxNonce is the longest nonce answered: the plugins' are 32 hex digits.
const maxNonce = 64

// Proof is ProofHeader's value for token and nonce: the HMAC-SHA256 of
// nonce with token as the key, in lowercase hex.
func Proof(token, nonce string) string {
	mac := hmac.New(sha256.New, []byte(token))
	_, _ = mac.Write([]byte(nonce)) // a hash doesn't fail

	return hex.EncodeToString(mac.Sum(nil))
}

// SetToken sets the token installed with the plugin's package, see
// ProofHeader: "" for none, as without a package installed, sends no
// proof. Call it before serving.
func (s *Server) SetToken(token string) {
	s.token = token
}

// prove sets ProofHeader in the answer to r, if it sent a nonce and the
// server has a token.
func (s *Server) prove(w http.ResponseWriter, r *http.Request) {
	nonce := r.URL.Query().Get(NonceParam)
	if s.token == "" || nonce == "" || len(nonce) > maxNonce {
		return
	}

	w.Header().Set(ProofHeader, Proof(s.token, nonce))
}
