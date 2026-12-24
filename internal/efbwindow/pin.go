package efbwindow

import (
	"errors"
	"net/http"
	"time"
)

const (
	// pinPath is where the page POSTs a click on its pin, which keeps its
	// window on top of the others: whether it is to be, as JSON, answered
	// 204 once it is so, else why not. The page has the pin in a window
	// without tabs alone, see page.js. Unlike a tap, it isn't the EFB
	// app's: it changes the window, and nothing in the sim.
	pinPath = "/pin"
	// pinnedHeader tells the page with what it is to show that its window
	// is kept on top, see Config.Pinned.
	pinnedHeader = "Skydemonconnect-Pinned"
)

// errNoPin is what isn't a click on the page's pin.
var errNoPin = errors.New("not a click on the page's pin")

// servePin answers a click on the page's pin, let through by refusal, see
// pinPath.
func (w *Window) servePin(out http.ResponseWriter, r *http.Request) {
	if w.askedTooOften(time.Now()) {
		http.Error(out, "asked too often", http.StatusTooManyRequests)

		return
	}

	var click struct {
		On *bool `json:"on"`
	}

	if !readJSON(out, r, &click) || click.On == nil {
		http.Error(out, errNoPin.Error(), http.StatusBadRequest)

		return
	}

	err := w.cfg.Pin(*click.On)
	if err != nil {
		http.Error(out, err.Error(), http.StatusConflict)

		return
	}

	out.WriteHeader(http.StatusNoContent)
}
