package routeserver

import (
	"net/http"
	"net/url"
)

// WindowPath is where the EFB app's POST, with FileHeader, hands over what
// its page shows, as JSON, for the page's window in the PC's browser, see
// Window: while one is open, as each answer to the EFB app tells, see
// route.Route.Window.
const WindowPath = "/efb-page"

// Window is the window of the EFB app's page in the PC's browser:
// Challenge is what the EFB app's hand-overs are to name, "" while none is
// open, asked with every answer to the EFB app, with the ID of its plugin,
// see PluginParam, so it mustn't wait;
// Handler answers the POSTs to WindowPath that the server lets through,
// taking those proven with token, the one installed with the plugin, and
// answering them with the taps in the window, if any: the server proves
// the answers. See efbwindow.Window.
type Window interface {
	Challenge(plugin string) string
	Handler(token string) http.Handler
}

// windowFor is Config's Window's challenge for the EFB app's request of
// query, "" without a window, or for another client's.
func (s *Server) windowFor(query url.Values) string {
	if s.cfg.Window == nil || clientOf(query.Get(ClientParam)) != clientEFB {
		return ""
	}

	return s.cfg.Window.Challenge(query.Get(PluginParam))
}

// takeWindow answers a POST to WindowPath, see Window.
func (s *Server) takeWindow(w http.ResponseWriter, r *http.Request) { s.window.ServeHTTP(w, r) }
