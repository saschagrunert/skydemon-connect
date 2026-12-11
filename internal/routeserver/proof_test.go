package routeserver_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

const (
	token = "0123456789abcdef0123456789abcdef"
	nonce = "00112233445566778899aabbccddeeff"
)

// setupQuery is a set-up's text, "Cockpit set-up waits for the avionics'
// power (off!) * Zürich ✈ 𝄞", as the plugins send it, whose test has the
// same: each character but RFC 3986's unreserved ones percent-encoded,
// also the apostrophe, which the sim's browser engine would otherwise
// encode itself, so that the target the plugins hash is RequestURI.
const setupQuery = "setup=Cockpit%20set-up%20waits%20for%20the%20avionics%27%20power" +
	"%20%28off%21%29%20%2A%20Z%C3%BCrich%20%E2%9C%88%20%F0%9D%84%9E"

// The proof is of the whole answer, as the plugins work it out
// themselves, whose test has the same values: of a route, with text
// beyond ASCII, also asked with a set-up's text, see setupQuery, and of
// an empty answer. Another value of any field is another proof.
func TestProof(t *testing.T) {
	t.Parallel()

	route := routeserver.Answer{
		Method: http.MethodGet, Target: "/route?client=efb&plugin=p1&nonce=" + nonce,
		Status: http.StatusOK, Plugin: "p1", G1000: "G3000",
		Body: []byte("{\"name\":\"Zürich ✈ 𝄞\"}\n"),
	}
	setup := route
	setup.Target = "/route?client=efb&plugin=p1&" + setupQuery + "&nonce=" + nonce

	opened := routeserver.Answer{
		Method: http.MethodPost, Target: "/vatsim?nonce=" + nonce,
		Status: http.StatusNoContent,
	}

	for _, tc := range []struct {
		a    routeserver.Answer
		want string
	}{
		{route, "1346093aaeca3bf46257234af673c4332d42fb8b57635cf9b598bd83ce264ca2"},
		{opened, "7b53b5b34ecc0484fa6f9be1753e95ccbcfb33c8246202515ab0be678da598fb"},
		{setup, "c57b8b6adeddb7a16693828b22173b720117a2167ec5ca44733954ce8f74cc21"},
	} {
		if got := routeserver.Proof(token, &tc.a); got != tc.want {
			t.Errorf("%+v: %s, want %s", tc.a, got, tc.want)
		}
	}

	want := routeserver.Proof(token, &route)

	for name, change := range map[string]func(a *routeserver.Answer){
		"nonce": func(a *routeserver.Answer) {
			a.Target = strings.Replace(a.Target, nonce, "ff"+nonce[2:], 1)
		},
		"client": func(a *routeserver.Answer) {
			a.Target = strings.Replace(a.Target, "client=efb", "client=g3000", 1)
		},
		"method": func(a *routeserver.Answer) { a.Method = http.MethodPost },
		"path":   func(a *routeserver.Answer) { a.Target = "/vatsim?nonce=" + nonce },
		"status": func(a *routeserver.Answer) { a.Status = http.StatusNotFound },
		"plugin": func(a *routeserver.Answer) { a.Plugin = routeserver.PluginUpdating },
		"G1000":  func(a *routeserver.Answer) { a.G1000 = "" },
		"body":   func(a *routeserver.Answer) { a.Body = []byte(`{"name":"Other"}`) },
		"token":  func(*routeserver.Answer) {},
	} {
		a := route
		change(&a)

		key := token
		if name == "token" {
			key = strings.Repeat("f", len(token))
		}

		if routeserver.Proof(key, &a) == want {
			t.Errorf("%s: the same proof", name)
		}
	}
}

// proofOf is the proof the answer rec to a request of method to target
// should carry, as the plugins check it.
func proofOf(rec *httptest.ResponseRecorder, method, target string) string {
	return routeserver.Proof(token, &routeserver.Answer{
		Method: method,
		Target: target,
		Status: rec.Code,
		Plugin: rec.Header().Get(routeserver.PluginHeader),
		G1000:  rec.Header().Get(routeserver.G1000Header),
		Body:   rec.Body.Bytes(),
	})
}

// Each answer to a request of the sim's with a nonce proves what it is,
// the route's, a 404's, the EFB app's with the avionics that ask, and a
// form's, opened or not, which the plugins read; none without a token, a
// nonce or the sim's origin, as a program's that isn't the plugin's, nor
// with a nonce too long or not in hex.
func TestProofSent(t *testing.T) {
	t.Parallel()

	withRoute := vatsimOpening(t, (&opener{}).open, token)

	none := routeserver.New(
		&routeserver.Config{
			Dir:      t.TempDir(),
			Plugin:   plugin,
			Log:      testutil.Log(t),
			Token:    token,
			Airports: airports,
			Open:     (&opener{}).open,
		},
	)

	noToken, _ := vatsimServer(t, true, &opener{})

	// The route plugin asks first, which the EFB app is told.
	requestTo(t, withRoute, "/route?plugin="+plugin, http.MethodGet, coui, nil)

	route := "/route?plugin=" + plugin + "&nonce=" + nonce

	for _, tc := range []struct {
		name   string
		s      http.Handler
		target string
		method string
		origin string
		proven bool
		code   int
	}{
		{"route", withRoute, route, http.MethodGet, coui, true, http.StatusOK},
		{
			"EFB", withRoute, "/route?client=efb&plugin=" + plugin + "&nonce=" + nonce,
			http.MethodGet, coui, true, http.StatusOK,
		},
		{
			"EFB set-up", withRoute,
			"/route?client=efb&plugin=" + plugin + "&" + setupQuery + "&nonce=" + nonce,
			http.MethodGet, coui, true, http.StatusOK,
		},
		{"no route", none, route, http.MethodGet, coui, true, http.StatusNotFound},
		{
			"form", withRoute, "/vatsim?nonce=" + nonce, http.MethodPost, coui, true,
			http.StatusNoContent,
		},
		{
			"form again", withRoute, "/vatsim?nonce=" + nonce, http.MethodPost, coui, true,
			http.StatusTooManyRequests,
		},
		{
			"no form", none, "/simbrief?nonce=" + nonce, http.MethodPost, coui, true,
			http.StatusNotFound,
		},
		{"no nonce", withRoute, "/route?plugin=" + plugin, http.MethodGet, coui, false, http.StatusOK},
		{
			"too long", withRoute, "/route?nonce=" + strings.Repeat("0", 65), http.MethodGet, coui,
			false, http.StatusOK,
		},
		{
			"not hex", withRoute, "/route?nonce=" + nonce[:30] + "%0A", http.MethodGet, coui, false,
			http.StatusOK,
		},
		{"no token", noToken, route, http.MethodGet, coui, false, http.StatusOK},
		{"no origin", withRoute, route, http.MethodGet, "", false, http.StatusOK},
		{
			"form no origin", withRoute, "/simbrief?nonce=" + nonce, http.MethodPost, "", false,
			http.StatusNoContent,
		},
	} {
		rec := requestTo(t, tc.s, tc.target, tc.method, tc.origin, file())

		want := ""
		if tc.proven {
			want = proofOf(rec, tc.method, tc.target)
		}

		if rec.Code != tc.code || rec.Header().Get(routeserver.ProofHeader) != want {
			t.Errorf("%s: %d, proof %q, want %q", tc.name, rec.Code,
				rec.Header().Get(routeserver.ProofHeader), want)
		}

		if tc.origin != "" && !strings.Contains(rec.Header().Get("Access-Control-Expose-Headers"),
			routeserver.ProofHeader) {
			t.Errorf("%s: not exposed: %v", tc.name, rec.Header())
		}

		// The plugins require the length of any but a 204.
		if tc.proven && rec.Code != http.StatusNoContent &&
			rec.Header().Get("Content-Length") != strconv.Itoa(rec.Body.Len()) {
			t.Errorf("%s: length %q of %d", tc.name, rec.Header().Get("Content-Length"),
				rec.Body.Len())
		}

		if tc.name == "EFB" && rec.Header().Get(routeserver.G1000Header) != "1" {
			t.Errorf("EFB: headers %v", rec.Header())
		}
	}
}

// A request that is refused gets no proof: one to another Host, as a web
// page's through a name that points here, a web page's, by its origin, a
// POST without the EFB app's header, and one with a body.
func TestProofRefused(t *testing.T) {
	t.Parallel()

	s := vatsimOpening(t, (&opener{}).open, token)

	route := "/route?plugin=" + plugin + "&nonce=" + nonce
	vatsim := "/vatsim?nonce=" + nonce

	for _, tc := range []struct {
		name   string
		target string
		method string
		origin string
		host   string
		header map[string]string
		body   string
		code   int
	}{
		{"host", route, http.MethodGet, coui, "localhost:49080", nil, "", http.StatusForbidden},
		{
			"form host", vatsim, http.MethodPost, coui, "localhost:49080", file(), "",
			http.StatusForbidden,
		},
		{"origin", route, http.MethodGet, "https://example.com", "", nil, "", http.StatusForbidden},
		{
			"form origin", vatsim, http.MethodPost, "https://example.com", "", file(), "",
			http.StatusForbidden,
		},
		{"no file header", vatsim, http.MethodPost, coui, "", nil, "", http.StatusForbidden},
		{"body", vatsim, http.MethodPost, coui, "", file(), "x", http.StatusBadRequest},
	} {
		req := httptest.NewRequestWithContext(t.Context(), tc.method,
			"http://"+routeserver.Addr+tc.target, strings.NewReader(tc.body))

		req.Host = routeserver.Addr
		if tc.host != "" {
			req.Host = tc.host
		}

		req.Header.Set("Origin", tc.origin)

		for k, v := range tc.header {
			req.Header.Set(k, v)
		}

		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)

		if rec.Code != tc.code || rec.Header().Get(routeserver.ProofHeader) != "" {
			t.Errorf("%s: %d, %v", tc.name, rec.Code, rec.Header())
		}
	}
}

// While SkyDemon routes are off, each request of the plugins gets why,
// proven: the route's, the forms', the aircraft's and the import's, which
// read no folder, as there is none. A request that isn't the plugins' is
// refused as ever, another path not found.
func TestRoutesOff(t *testing.T) {
	t.Parallel()

	s := routeserver.New(&routeserver.Config{Log: testutil.Log(t), Token: token, Off: true})

	for _, tc := range []struct {
		name, target, method, origin, host string
		header                             map[string]string
		code                               int
		proven                             bool
	}{
		{
			"route", "/route?plugin=" + plugin + "&nonce=" + nonce, http.MethodGet, coui, "",
			nil, http.StatusNotFound, true,
		},
		{
			"EFB", "/route?client=efb&plugin=" + plugin + "&nonce=" + nonce, http.MethodGet, coui,
			"", nil, http.StatusNotFound, true,
		},
		{
			"VATSIM", "/vatsim?nonce=" + nonce, http.MethodPost, coui, "", file(),
			http.StatusServiceUnavailable, true,
		},
		{
			"SimBrief", "/simbrief?nonce=" + nonce, http.MethodPost, coui, "", file(),
			http.StatusServiceUnavailable, true,
		},
		{
			"aircraft", routeserver.AircraftPath + "?nonce=" + nonce, http.MethodPost, coui, "",
			file(), http.StatusServiceUnavailable, true,
		},
		{
			"import", routeserver.ImportPath + "?nonce=" + nonce, http.MethodPost, coui, "",
			file(), http.StatusServiceUnavailable, true,
		},
		{
			"preflight", "/vatsim", http.MethodOptions, coui, "",
			map[string]string{"Access-Control-Request-Method": http.MethodPost},
			http.StatusNoContent, false,
		},
		{
			"no file header", "/vatsim?nonce=" + nonce, http.MethodPost, coui, "", nil,
			http.StatusForbidden, false,
		},
		{
			"host", "/route?plugin=" + plugin, http.MethodGet, coui, "localhost:49080", nil,
			http.StatusForbidden, false,
		},
		{
			"origin", "/route?plugin=" + plugin, http.MethodGet, "https://example.com", "", nil,
			http.StatusForbidden, false,
		},
		{"other", "/other", http.MethodGet, coui, "", nil, http.StatusNotFound, false},
	} {
		req := httptest.NewRequestWithContext(t.Context(), tc.method,
			"http://"+routeserver.Addr+tc.target, nil)

		req.Host = routeserver.Addr
		if tc.host != "" {
			req.Host = tc.host
		}

		req.Header.Set("Origin", tc.origin)

		for k, v := range tc.header {
			req.Header.Set(k, v)
		}

		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)

		want := ""
		if tc.proven {
			want = proofOf(rec, tc.method, tc.target)
		}

		if rec.Code != tc.code || rec.Header().Get(routeserver.ProofHeader) != want {
			t.Errorf("%s: %d, proof %q, want %q", tc.name, rec.Code,
				rec.Header().Get(routeserver.ProofHeader), want)
		}

		switch {
		case !tc.proven:
		case tc.method == http.MethodGet:
			if got := reason(t, rec); got != routeserver.RoutesOffReason {
				t.Errorf("%s: reason %q", tc.name, got)
			}
		case strings.TrimSpace(rec.Body.String()) != routeserver.RoutesOffReason:
			t.Errorf("%s: %q", tc.name, rec.Body)
		}
	}
}

// Another reason, e.g. that the Routes folder can't be found, takes
// RoutesOffReason's place: for the route and a POST alike.
func TestRoutesOffReason(t *testing.T) {
	t.Parallel()

	const why = "the Routes folder can't be found"

	s := routeserver.New(&routeserver.Config{
		Log: testutil.Log(t), Token: token, Off: true, OffReason: why,
	})

	for _, tc := range []struct{ target, method string }{
		{"/route?plugin=" + plugin + "&nonce=" + nonce, http.MethodGet},
		{"/vatsim?nonce=" + nonce, http.MethodPost},
	} {
		req := httptest.NewRequestWithContext(t.Context(), tc.method,
			"http://"+routeserver.Addr+tc.target, nil)
		req.Host = routeserver.Addr
		req.Header.Set("Origin", coui)

		for k, v := range file() {
			req.Header.Set(k, v)
		}

		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)

		got := strings.TrimSpace(rec.Body.String())
		if tc.method == http.MethodGet {
			got = reason(t, rec)
		}

		if got != why {
			t.Errorf("%s %s: %d %q", tc.method, tc.target, rec.Code, got)
		}
	}
}
