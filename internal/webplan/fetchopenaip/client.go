package main

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	userAgent = "SkyDemonConnect"
	keyHeader = "X-Openaip-Api-Key"
	// timeout bounds a request, its answer included.
	timeout = 2 * time.Minute
	// tries is how often a page is asked for, with a wait before each but the
	// first that doubles, and how often a list, until it is whole.
	tries     = 5
	listTries = 3
	// maxPage is far more than a page has, and maxPages than a list.
	maxPage  = 128 << 20
	maxPages = 1000
)

var (
	errStatus = errors.New("openAIP answered")
	// errRefused is an answer that another try won't change, e.g. of a wrong key.
	errRefused = errors.New("openAIP refused it")
	errNotAll  = errors.New("not all of the list")
	errNoPage  = errors.New("no page of a list")
)

// client asks openAIP, one request at a time.
type client struct {
	URL string
	Key string
	// Gap is the time between two requests, Wait that before a second try, and
	// Longest how long it waits at most where openAIP asks it to.
	Gap, Wait, Longest time.Duration
	http               *http.Client
}

// newClient is a client of the API at address, with the key.
func newClient(address, key string) *client {
	const (
		wait    = 5 * time.Second
		longest = 3 * time.Minute
	)

	return &client{
		URL: address, Key: strings.TrimSpace(key), Gap: gap, Wait: wait, Longest: longest,
		// Go would send the key along to wherever a redirect leads.
		http: fetch.NewClient(timeout, 0, fetch.NoRedirects),
	}
}

// page is a page of a list, as openAIP answers.
type page struct {
	TotalCount *int             `json:"totalCount"`
	TotalPages int              `json:"totalPages"`
	Items      []jsontext.Value `json:"items"`
}

// whole are all items of a list, asked for anew where they changed while its
// pages came.
func (c *client) whole(ctx context.Context, from list) ([]jsontext.Value, error) {
	for try := 1; ; try++ {
		items, err := c.pages(ctx, from)
		if err == nil || try == listTries || !errors.Is(err, errNotAll) {
			return items, err
		}
	}
}

// pages are the items of a list's pages, errNotAll where they are more or fewer
// than openAIP counts, one comes twice, or the count changes.
func (c *client) pages(ctx context.Context, from list) ([]jsontext.Value, error) {
	var out []jsontext.Value

	total := 0
	seen := make(seenIDs)

	for number := 1; number <= maxPages; number++ {
		one, err := c.page(ctx, from, number)
		if err != nil {
			return nil, err
		}

		if number == 1 {
			total = *one.TotalCount
		}

		if *one.TotalCount != total {
			return nil, fmt.Errorf("%w: %d, then %d", errNotAll, total, *one.TotalCount)
		}

		err = seen.add(one.Items)
		if err != nil {
			return nil, err
		}

		out = append(out, one.Items...)

		if number >= one.TotalPages || len(one.Items) == 0 {
			break
		}
	}

	if len(out) != total || total == 0 {
		return nil, fmt.Errorf("%w: %d of %d", errNotAll, len(out), total)
	}

	return out, nil
}

// seenIDs are the IDs of a list's items so far.
type seenIDs map[string]bool

// add adds the items' IDs, which each have to have one of its own.
func (s seenIDs) add(items []jsontext.Value) error {
	for _, item := range items {
		var its struct {
			ID string `json:"_id"`
		}

		err := json.Unmarshal(item, &its)
		if err != nil || its.ID == "" {
			return fmt.Errorf("%w: an item without an ID", errNoPage)
		}

		if s[its.ID] {
			return fmt.Errorf("%w: %s twice", errNotAll, its.ID)
		}

		s[its.ID] = true
	}

	return nil
}

// page is a page of a list, asked for a few times.
func (c *client) page(ctx context.Context, from list, number int) (*page, error) {
	query := url.Values{
		"page": {strconv.Itoa(number)}, "limit": {strconv.Itoa(from.PerPage)},
		"fields": {from.Fields}, "sortBy": {"_id"},
	}
	if from.Type != 0 {
		query.Set("type", strconv.Itoa(from.Type))
	}

	address := c.URL + from.Name + "?" + query.Encode()
	wait := c.Gap

	for try := 1; ; try++ {
		err := throttle.Sleep(ctx, wait)
		if err != nil {
			return nil, err
		}

		one, asked, err := c.ask(ctx, address)
		if err == nil || try == tries || errors.Is(err, errRefused) {
			return one, err
		}

		// As long as openAIP asks for, but not for the rest of the job, and at
		// least twice as long each time.
		wait = max(min(asked, c.Longest), c.Wait<<(try-1))

		_, _ = fmt.Fprintf(os.Stdout, "fetchopenaip: page %d of %s again in %s: %v\n",
			number, from.Name, wait, err)
	}
}

// ask asks for a page once, and with an error says how long openAIP wants it
// to wait, if it does.
func (c *client) ask(ctx context.Context, address string) (*page, time.Duration, error) {
	resp, err := fetch.Get(ctx, c.http, address, userAgent, map[string]string{keyHeader: c.Key})
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = resp.Body.Close() }()

	switch {
	case resp.StatusCode == http.StatusTooManyRequests:
		return nil, throttle.RetryAfter(resp.Header.Get("Retry-After"), time.Now()),
			fmt.Errorf("%w %s", errStatus, resp.Status)
	case resp.StatusCode >= http.StatusInternalServerError:
		return nil, 0, fmt.Errorf("%w %s", errStatus, resp.Status)
	case resp.StatusCode != http.StatusOK:
		return nil, 0, fmt.Errorf("%w: %s", errRefused, resp.Status)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxPage))
	if err != nil {
		return nil, 0, fmt.Errorf("read: %w", err)
	}

	out := &page{TotalCount: nil, TotalPages: 0, Items: nil}

	err = json.Unmarshal(data, out)
	if err != nil {
		return nil, 0, fmt.Errorf("%w: %w", errNoPage, err)
	}

	if out.TotalCount == nil || out.Items == nil {
		return nil, 0, errNoPage
	}

	return out, 0, nil
}
