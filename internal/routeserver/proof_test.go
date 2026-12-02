package routeserver_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

const token = "0123456789abcdef0123456789abcdef"

// The proof is the HMAC-SHA256 the plugins work out themselves, of
// RFC 4231's test case 2, and of a token and nonce as theirs, which their
// test has too.
func TestProof(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ token, nonce, want string }{
		{
			"Jefe", "what do ya want for nothing?",
			"5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
		},
		{
			token, "00112233445566778899aabbccddeeff",
			"e2f18cb41fd0132236a07d04a640d4835d49aa14a1e3cadc7a6af79b13bd33bb",
		},
	} {
		if got := routeserver.Proof(tc.token, tc.nonce); got != tc.want {
			t.Errorf("%q, %q: %s, want %s", tc.token, tc.nonce, got, tc.want)
		}
	}
}

// Each answer to a request with a nonce proves that it is this copy's, the
// route's, a 404's and a form's, which the plugins may read; none without
// a token or a nonce, or with a nonce too long.
func TestProofSent(t *testing.T) {
	t.Parallel()

	const nonce = "00112233445566778899aabbccddeeff"

	want := routeserver.Proof(token, nonce)

	withRoute, _ := vatsimServer(t, true, &opener{})
	withRoute.SetToken(token)

	none := routeserver.New(t.TempDir(), plugin, testutil.Log(t))
	none.SetToken(token)

	noToken, _ := vatsimServer(t, true, &opener{})

	for _, tc := range []struct {
		name   string
		s      http.Handler
		path   string
		method string
		want   string
		code   int
	}{
		{"route", withRoute, "/route?plugin=" + plugin + "&nonce=" + nonce, http.MethodGet, want, http.StatusOK},
		{"no route", none, "/route?plugin=" + plugin + "&nonce=" + nonce, http.MethodGet, want, http.StatusNotFound},
		{"form", withRoute, "/vatsim?nonce=" + nonce, http.MethodPost, want, http.StatusNoContent},
		{"no nonce", withRoute, "/route?plugin=" + plugin, http.MethodGet, "", http.StatusOK},
		{"too long", withRoute, "/route?nonce=" + strings.Repeat("0", 65), http.MethodGet, "", http.StatusOK},
		{"no token", noToken, "/route?nonce=" + nonce, http.MethodGet, "", http.StatusOK},
	} {
		rec := requestTo(t, tc.s, tc.path, tc.method, coui, file())
		if rec.Code != tc.code || rec.Header().Get(routeserver.ProofHeader) != tc.want {
			t.Errorf("%s: %d, proof %q", tc.name, rec.Code,
				rec.Header().Get(routeserver.ProofHeader))
		}

		if !strings.Contains(rec.Header().Get("Access-Control-Expose-Headers"),
			routeserver.ProofHeader) {
			t.Errorf("%s: not exposed: %v", tc.name, rec.Header())
		}
	}
}
