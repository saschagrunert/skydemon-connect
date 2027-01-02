package efbwindow

import (
	"crypto/rand"
	"net/http"
	"strings"
	"time"
)

const (
	// leadPath begins the path of an address of LeadTo, before its name.
	leadPath = "/to/"
	// leadFor is how long such an address leads on: a browser may take a
	// while to start, and ask twice.
	leadFor = 2 * time.Minute
)

// lead is where an address of this PC leads, see LeadTo, and until when.
type lead struct {
	name, to string
	until    time.Time
}

// LeadTo is an address of this PC that leads the browser to the address to, for
// a while, until the next: Windows opens none of more than some 2,000
// characters in the browser, which itself takes one of many more. Its name is
// random, as what is in to is no other program's.
func (w *Window) LeadTo(to string) string {
	w.mu.Lock()
	defer w.mu.Unlock()

	w.led = lead{name: rand.Text(), to: to, until: time.Now().Add(leadFor)}

	return URL + strings.TrimPrefix(leadPath, "/") + w.led.name
}

// serveLead answers the request for an address of LeadTo.
func (w *Window) serveLead(out http.ResponseWriter, r *http.Request) {
	w.mu.Lock()
	led := w.led
	w.mu.Unlock()

	if led.to == "" || r.URL.Path != leadPath+led.name || time.Now().After(led.until) {
		http.Error(out, "this link is over: click in SkyDemonConnect's tray menu again",
			http.StatusNotFound)

		return
	}

	out.Header().Set("Location", led.to)
	out.WriteHeader(http.StatusFound)
}
