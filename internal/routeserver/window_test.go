package routeserver_test

import (
	"encoding/json"
	"io"
	"net/http"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// openWindow is a Window that is open, unless closed, and keeps what is
// handed over, and the last plugin's ID it was asked with.
type openWindow struct {
	closed bool
	plugin string
	token  string
	got    []string
}

func (w *openWindow) Challenge(plugin string) string {
	w.plugin = plugin

	if w.closed {
		return ""
	}

	return "c1"
}

func (w *openWindow) Handler(token string) http.Handler {
	w.token = token

	return http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(out, err.Error(), http.StatusBadRequest)

			return
		}

		w.got = append(w.got, string(body))

		out.WriteHeader(http.StatusNoContent)
	})
}

// windowTold is the window the answer to query from origin tells.
func windowTold(t *testing.T, s http.Handler, query, origin string) string {
	t.Helper()

	var answer struct {
		Window string `json:"window"`
	}

	rec := get(t, s, routeserver.Addr, "/route?"+query, origin)

	err := json.Unmarshal(rec.Body.Bytes(), &answer)
	if err != nil {
		t.Fatalf("%s: %v", rec.Body, err)
	}

	return answer.Window
}

// The answers to the EFB app tell it of a window open, with a route or
// without, and while SkyDemon routes are off: not those to the route
// plugin, nor to anything else.
func TestWindowTold(t *testing.T) {
	t.Parallel()

	const efb = "client=efb&plugin=" + plugin

	routes, _ := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, bautzenXML))

	for _, cfg := range []routeserver.Config{
		{Dir: routes}, {Dir: t.TempDir()}, {Dir: t.TempDir(), Off: true},
	} {
		for _, tc := range []struct {
			name, query, origin, want string
			closed                    bool
		}{
			{"the EFB app", efb, coui, "c1", false},
			{"none open", efb, coui, "", true},
			{"the route plugin", "client=g1000&plugin=" + plugin, coui, "", false},
			{"without an origin", efb, "", "", false},
		} {
			window := &openWindow{closed: tc.closed}
			cfg.Window, cfg.Plugin = window, plugin
			cfg.Log = testutil.Log(t)

			got := windowTold(t, routeserver.New(&cfg), tc.query, tc.origin)
			if got != tc.want {
				t.Errorf("%s, off %t: told %q, want %q", tc.name, cfg.Off, got, tc.want)
			}

			// It is asked for the EFB app alone, by which version's it is.
			if efbApp := tc.query == efb && tc.origin == coui; efbApp != (window.plugin == plugin) {
				t.Errorf("%s, off %t: asked with %q", tc.name, cfg.Off, window.plugin)
			}
		}
	}
}

// The EFB app's page goes to the Window, with the token the proofs are of,
// also while SkyDemon routes are off, by a POST with its header from the
// sim only: no web page's, also not the window's own.
func TestWindowPosted(t *testing.T) {
	t.Parallel()

	const page = "http://localhost:49081"

	for _, off := range []bool{false, true} {
		window := &openWindow{}
		s, _ := aircraftServerOf(t, &routeserver.Config{Window: window, Off: off, Token: "t1"})

		for _, tc := range []struct {
			name, method, origin string
			header               map[string]string
			want                 int
		}{
			{"the EFB app", http.MethodPost, coui, file(), http.StatusNoContent},
			{"without the header", http.MethodPost, coui, nil, http.StatusForbidden},
			{"the window's page", http.MethodPost, page, file(), http.StatusForbidden},
			{"a web page", http.MethodPost, "https://example.com", file(), http.StatusForbidden},
			{"a GET", http.MethodGet, coui, file(), http.StatusBadRequest},
		} {
			rec := postBody(t, s, routeserver.WindowPath, tc.method, tc.origin, "{}", tc.header)
			if rec.Code != tc.want {
				t.Errorf("%s, off %t: %d %s, want %d", tc.name, off, rec.Code, rec.Body, tc.want)
			}
		}

		if len(window.got) != 1 || window.token != "t1" {
			t.Errorf("off %t: handed over %q, token %q", off, window.got, window.token)
		}

		// Nor does the window's page get the route.
		if rec := get(t, s, routeserver.Addr, "/route", page); rec.Code != http.StatusForbidden {
			t.Errorf("off %t: the route to the window's page: %d", off, rec.Code)
		}
	}

	s, _ := aircraftServerOf(t, &routeserver.Config{})

	rec := postBody(t, s, routeserver.WindowPath, http.MethodPost, coui, "{}", file())
	if rec.Code != http.StatusNotFound {
		t.Errorf("without a Window: %d", rec.Code)
	}
}
