package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// sum is a SHA256SUMS line's checksum, of 64 hex digits.
const sum = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

// asset is a release's asset named name, downloaded from tag.
func asset(tag, name string) assetJSON {
	return assetJSON{Name: name, URL: downloadBase + tag + "/" + name, Size: 10}
}

// releaseBody is GitHub's answer for a release of tag, title and assets.
func releaseBody(t *testing.T, r *releaseJSON) []byte {
	t.Helper()

	b, err := json.Marshal(r)
	if err != nil {
		t.Fatal(err)
	}

	return b
}

// A release of a version's tag, with its zip and SHA256SUMS, is the
// Releases channel's; anything else isn't.
func TestParseLatest(t *testing.T) {
	t.Parallel()

	releaseOfTag := func(tag string) *releaseJSON {
		return &releaseJSON{
			TagName: tag,
			Assets: []assetJSON{
				asset(tag, "SkyDemonConnect-"+tag+".zip"), asset(tag, sumsName),
				asset(tag, "notes.txt"),
			},
		}
	}
	good := func() *releaseJSON { return releaseOfTag("v0.7.0") }

	rel, err := parseLatest(releaseBody(t, good()))
	if err != nil || rel.Tag != "v0.7.0" || rel.Version.String() != "v0.7.0" ||
		len(rel.Zips) != 1 || rel.Sums.Name != sumsName ||
		rel.Zips[0].URL != "https://github.com/saschagrunert/skydemon-connect/releases/download/"+
			"v0.7.0/SkyDemonConnect-v0.7.0.zip" {
		t.Fatalf("%+v %v", rel, err)
	}

	for name, change := range map[string]func(r *releaseJSON){
		"draft":       func(r *releaseJSON) { r.Draft = true },
		"pre-release": func(r *releaseJSON) { r.Prerelease = true },
		// Of tags that aren't a release's, but complete, and not said
		// to be a pre-release.
		"rc tag":     func(r *releaseJSON) { *r = *releaseOfTag("v0.7.0-rc.1") },
		"build tag":  func(r *releaseJSON) { *r = *releaseOfTag("v0.7.0-0-gabc1234") },
		"unstable":   func(r *releaseJSON) { *r = *releaseOfTag("unstable-v0.7.0") },
		"no version": func(r *releaseJSON) { r.TagName = "latest" },
		"no sums":    func(r *releaseJSON) { r.Assets = r.Assets[:1] },
		"no zip":     func(r *releaseJSON) { r.Assets = r.Assets[1:] },
		"elsewhere": func(r *releaseJSON) {
			r.Assets[0].URL = "https://example.com/SkyDemonConnect-v0.7.0.zip"
		},
		"other repo": func(r *releaseJSON) {
			r.Assets[1].URL = strings.Replace(r.Assets[1].URL, "saschagrunert", "someone", 1)
		},
	} {
		r := good()
		change(r)

		_, err := parseLatest(releaseBody(t, r))
		if !errors.Is(err, ErrNoRelease) {
			t.Errorf("%s: %v, want %v", name, err, ErrNoRelease)
		}
	}

	_, err = parseLatest([]byte("{"))
	if err == nil {
		t.Error("broken JSON taken")
	}
}

// unstable is the pre-release of the build of main of version, with its
// zip and SHA256SUMS.
func unstable(version string) releaseJSON {
	tag := unstablePrefix + version

	return releaseJSON{
		TagName: tag, Prerelease: true,
		Assets: []assetJSON{
			asset(tag, "SkyDemonConnect-"+version+".zip"), asset(tag, sumsName),
		},
	}
}

// The builds of main are the pre-releases of unstable- tags of a build's
// version with their zip and SHA256SUMS, newest first; while the newest
// is published, it may lack them, and the older is taken.
func TestParseUnstable(t *testing.T) {
	t.Parallel()

	partial := unstable("v0.6.0-14-g1111111")
	partial.Assets = partial.Assets[:1]

	release := unstable("v0.7.0")
	release.TagName, release.Prerelease = "v0.7.0", false

	// Complete, and newer, but not a pre-release, or a draft.
	notPre := unstable("v0.6.0-15-g2222222")
	notPre.Prerelease = false
	draft := unstable("v0.6.0-16-g3333333")
	draft.Draft = true

	list := []releaseJSON{
		unstable("v0.6.0-12-g95cce61"), partial, release, unstable("v0.6.0-13-gabcdef0"),
		{TagName: "unstable-dev", Prerelease: true},
		notPre, draft,
		// Complete and newer, but of a release's or a pre-release's
		// version, not a build's: none would ever be newer.
		unstable("v99.0.0"), unstable("v99.0.0-rc.1"),
	}

	b, err := json.Marshal(list)
	if err != nil {
		t.Fatal(err)
	}

	rels, err := parseUnstable(b)
	if err != nil || len(rels) != 2 || rels[0].Tag != "unstable-v0.6.0-13-gabcdef0" ||
		rels[1].Version.String() != "v0.6.0-12-g95cce61" {
		t.Fatalf("%+v %v", rels, err)
	}

	for name, tc := range map[string]struct {
		list []releaseJSON
		want error
	}{
		"only one being published": {[]releaseJSON{partial}, ErrBusy},
		"none":                     {[]releaseJSON{release}, ErrNoRelease},
		"no build's version":       {[]releaseJSON{unstable("v99.0.0")}, ErrNoRelease},
		"empty":                    {nil, ErrNoRelease},
	} {
		b, err := json.Marshal(tc.list)
		if err != nil {
			t.Fatal(err)
		}

		_, err = parseUnstable(b)
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}

	_, err = parseUnstable([]byte("{}"))
	if err == nil {
		t.Error("an object taken for a list")
	}
}

// The zip is the one SHA256SUMS lists, of the release's version: a build
// of main whose SHA256SUMS doesn't list it isn't complete yet.
func TestCandidate(t *testing.T) {
	t.Parallel()

	release := func(tag, version string, zips ...string) *Release {
		v, err := ParseVersion(version)
		if err != nil {
			t.Fatal(err)
		}

		rel := &Release{Version: v, Tag: tag}
		for _, z := range zips {
			rel.Zips = append(rel.Zips, Asset(asset(tag, "SkyDemonConnect-"+z+".zip")))
		}

		return rel
	}
	sums := func(versions ...string) []byte {
		var b strings.Builder
		for _, v := range versions {
			fmt.Fprintf(&b, "%s  SkyDemonConnect-%s.zip\n", sum, v)
		}

		return []byte(b.String())
	}

	c, err := candidate(release("v0.7.0", "v0.7.0", "v0.7.0"), sums("v0.7.0"), Releases)
	if err != nil || c.Version.String() != "v0.7.0" || c.Zip.Name != "SkyDemonConnect-v0.7.0.zip" {
		t.Errorf("release: %+v %v", c, err)
	}

	for name, tc := range map[string]struct {
		rel  *Release
		sums []byte
	}{
		"not listed":   {release("v0.7.0", "v0.7.0", "v0.7.0"), sums("v0.6.0")},
		"other zip":    {release("v0.7.0", "v0.7.0", "v0.6.0"), sums("v0.6.0")},
		"two listed":   {release("v0.7.0", "v0.7.0", "v0.7.0", "v0.7.1"), sums("v0.7.0", "v0.7.1")},
		"sums of none": {release("v0.7.0", "v0.7.0", "v0.7.0"), []byte(sum + "  other.zip\n")},
	} {
		_, err = candidate(tc.rel, tc.sums, Releases)
		if !errors.Is(err, ErrNoRelease) || errors.Is(err, ErrBusy) {
			t.Errorf("release, %s: %v", name, err)
		}

		_, err = candidate(tc.rel, tc.sums, Unstable)
		if !errors.Is(err, ErrBusy) {
			t.Errorf("unstable, %s: %v, want %v", name, err, ErrBusy)
		}
	}

	const build = "v0.6.0-12-g95cce61"

	c, err = candidate(release(unstablePrefix+build, build, build), sums(build), Unstable)
	if err != nil || c.Version.String() != build {
		t.Errorf("unstable: %+v %v", c, err)
	}
}

// Only GitHub's own hosts, over HTTPS on its port, are followed.
func TestGitHubURL(t *testing.T) {
	t.Parallel()

	for raw, want := range map[string]bool{
		"https://api.github.com/repos/x":                           true,
		"https://github.com/saschagrunert/skydemon-connect":        true,
		"https://objects.githubusercontent.com/github-production":  true,
		"https://release-assets.githubusercontent.com/github-prod": true,
		"https://GitHub.com/x":                                     true,
		"http://github.com/x":                                      false,
		"https://github.com:8443/x":                                false,
		"https://github.com.example.com/x":                         false,
		"https://example.com/x":                                    false,
		"https://raw.githubusercontent.com/x":                      false,
	} {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatal(err)
		}

		if got := gitHubURL(u); got != want {
			t.Errorf("%s: %v", raw, got)
		}
	}
}

// A release's page is of its tag: a build of main's of its pre-release.
func TestReleasePage(t *testing.T) {
	t.Parallel()

	const base = "https://github.com/saschagrunert/skydemon-connect/releases/tag/"

	for _, tc := range []struct{ v, channel, want string }{
		{"v1.2.3", "releases", base + "v1.2.3"},
		{"v1.2.3-4-gabcdef0", "unstable", base + "unstable-v1.2.3-4-gabcdef0"},
		{"v1.2.3", "", base + "v1.2.3"},
	} {
		if got := ReleasePage(tc.v, tc.channel); got != tc.want || !IsReleasePage(got) {
			t.Errorf("%s of %q: %q, want %q", tc.v, tc.channel, got, tc.want)
		}
	}

	for _, page := range []string{
		"", base, base + "v1.2.3/../../x", base + "v1.2.3?x", "https://example.com/v1.2.3",
		base + `..\..\..\..\x\y`, base + "%2e%2e/x", base + "v..", base + "1.2.3",
		base + "unstable-", base + "v1.2.3#x",
	} {
		if IsReleasePage(page) {
			t.Errorf("%q: a release page", page)
		}
	}
}

// testClient is a client of srv, whose URLs it follows.
func testClient(srv *httptest.Server, now time.Time) *Client {
	return newClient(srv.URL+"/repos/x/releases", "SkyDemonConnect/v1.0.0",
		func(u *url.URL) bool { return strings.HasPrefix(u.String(), srv.URL) },
		func() time.Time { return now })
}

// sendJSON answers v as JSON.
func sendJSON(t *testing.T, w http.ResponseWriter, v any) {
	t.Helper()

	err := json.NewEncoder(w).Encode(v)
	if err != nil {
		t.Error(err)
	}
}

// The client asks for the latest release, or the tag unstable, with the
// app's user agent only, and downloads an asset of the size GitHub
// gives, no larger than asked.
func TestClient(t *testing.T) {
	t.Parallel()

	var (
		lock   sync.Mutex
		agents []string
	)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lock.Lock()

		agents = append(agents, r.Header.Get("User-Agent"))

		lock.Unlock()

		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Errorf("credentials sent: %v", r.Header)
		}

		switch r.URL.Path {
		case "/repos/x/releases/latest":
			sendJSON(t, w, releaseJSON{
				TagName: "v1.1.0",
				Assets: []assetJSON{
					asset("v1.1.0", "SkyDemonConnect-v1.1.0.zip"), asset("v1.1.0", sumsName),
				},
			})
		case "/repos/x/releases":
			if r.URL.RawQuery != "per_page=30" {
				t.Errorf("query %q", r.URL.RawQuery)
			}

			sendJSON(t, w, []releaseJSON{unstable("v1.1.0-1-gabcdef0")})
		case "/file":
			_, _ = w.Write([]byte("0123456789"))
		case "/away":
			http.Redirect(w, r, "https://example.com/file", http.StatusFound)
		case "/redirect":
			http.Redirect(w, r, "/file", http.StatusFound)
		case "/loop":
			n, _ := strconv.Atoi(r.URL.Query().Get("n"))
			if n >= fetch.MaxRedirects {
				_, _ = w.Write([]byte("0123456789"))

				return
			}

			http.Redirect(w, r, "/loop?n="+strconv.Itoa(n+1), http.StatusFound)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := testClient(srv, time.Now())
	ctx := context.Background()

	rels, err := c.Latest(ctx, Releases)
	if err != nil || len(rels) != 1 || rels[0].Tag != "v1.1.0" {
		t.Errorf("latest: %+v %v", rels, err)
	}

	rels, err = c.Latest(ctx, Unstable)
	if err != nil || len(rels) != 1 || rels[0].Version.String() != "v1.1.0-1-gabcdef0" {
		t.Errorf("unstable: %+v %v", rels, err)
	}

	_, err = c.Latest(ctx, Off)
	if !errors.Is(err, ErrNoRelease) {
		t.Errorf("off: %v", err)
	}

	b, err := c.Fetch(ctx, Asset{Name: "f", URL: srv.URL + "/redirect", Size: 10}, 10)
	if err != nil || string(b) != "0123456789" {
		t.Errorf("fetch: %q %v", b, err)
	}

	// fetch.MaxRedirects redirects are followed, one more isn't.
	b, err = c.Fetch(ctx, Asset{Name: "f", URL: srv.URL + "/loop?n=1", Size: 10}, 10)
	if err != nil || string(b) != "0123456789" {
		t.Errorf("fetch after %d redirects: %q %v", fetch.MaxRedirects-1, b, err)
	}

	_, err = c.Fetch(ctx, Asset{Name: "f", URL: srv.URL + "/loop?n=0", Size: 10}, 10)
	if !errors.Is(err, fetch.ErrTooManyRedirects) {
		t.Errorf("fetch after %d redirects: %v", fetch.MaxRedirects, err)
	}

	for name, tc := range map[string]struct {
		a     Asset
		limit int64
		want  error
	}{
		"larger than GitHub says":  {Asset{Name: "f", URL: srv.URL + "/file", Size: 9}, 100, errSize},
		"smaller than GitHub says": {Asset{Name: "f", URL: srv.URL + "/file", Size: 11}, 100, errSize},
		"said too large":           {Asset{Name: "f", URL: srv.URL + "/file", Size: 11}, 10, fileio.ErrTooBig},
		"larger than the limit":    {Asset{Name: "f", URL: srv.URL + "/file", Size: 5}, 5, fileio.ErrTooBig},
		"redirected away":          {Asset{Name: "f", URL: srv.URL + "/away", Size: 10}, 10, fetch.ErrOffSite},
		"not found":                {Asset{Name: "f", URL: srv.URL + "/gone", Size: 10}, 10, errStatus},
	} {
		_, err := c.Fetch(ctx, tc.a, tc.limit)
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}

	lock.Lock()
	defer lock.Unlock()

	for _, a := range agents {
		if a != "SkyDemonConnect/v1.0.0" {
			t.Errorf("user agent %q", a)
		}
	}
}

// An API answer larger than maxAPI isn't read.
func TestClientAnswerTooLarge(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"tag_name": "` + strings.Repeat("x", maxAPI) + `"}`))
	}))
	defer srv.Close()

	_, err := testClient(srv, time.Now()).Latest(context.Background(), Releases)
	if !errors.Is(err, fileio.ErrTooBig) {
		t.Errorf("%v, want %v", err, fileio.ErrTooBig)
	}
}

// A server that doesn't answer fails a request after headerTimeout; the
// files as small as the API's answers, SHA256SUMS and its signature, are
// downloaded within apiTimeout, only the zip gets downloadTimeout.
func TestTimeouts(t *testing.T) {
	t.Parallel()

	transport, ok := NewClient("SkyDemonConnect/v1.0.0").http.Transport.(*http.Transport)
	if !ok {
		t.Fatal("no transport of its own")
	}

	if transport.ResponseHeaderTimeout != headerTimeout {
		t.Errorf("header timeout %v, want %v", transport.ResponseHeaderTimeout, headerTimeout)
	}

	for limit, want := range map[int64]time.Duration{
		maxSig: apiTimeout, maxSums: apiTimeout, maxAPI: apiTimeout, maxZip: downloadTimeout,
	} {
		if got := fetchTimeout(limit); got != want {
			t.Errorf("%d bytes: %v, want %v", limit, got, want)
		}
	}
}

// GitHub's rate limit is waited out: until its reset, after its
// Retry-After, or else a while.
func TestRateLimited(t *testing.T) {
	t.Parallel()

	now := time.Unix(1_800_000_000, 0)

	for name, tc := range map[string]struct {
		status  int
		headers map[string]string
		want    time.Duration
		limited bool
	}{
		"403 with none left": {
			http.StatusForbidden,
			map[string]string{"X-Ratelimit-Remaining": "0", "X-Ratelimit-Reset": "1800001800"},
			30 * time.Minute, true,
		},
		"403 reset passed": {
			http.StatusForbidden,
			map[string]string{"X-Ratelimit-Remaining": "0", "X-Ratelimit-Reset": "1700000000"},
			time.Minute, true,
		},
		"403 without a reset": {
			http.StatusForbidden, map[string]string{"X-Ratelimit-Remaining": "0"}, 15 * time.Minute, true,
		},
		"429 with Retry-After": {
			http.StatusTooManyRequests, map[string]string{"Retry-After": "120"}, 2 * time.Minute, true,
		},
		"403 of something else": {http.StatusForbidden, nil, 0, false},
		"500":                   {http.StatusInternalServerError, nil, 0, false},
	} {
		h := http.Header{}
		for k, v := range tc.headers {
			h.Set(k, v)
		}

		got, limited := rateLimited(&http.Response{StatusCode: tc.status, Header: h}, now)
		if got != tc.want || limited != tc.limited {
			t.Errorf("%s: %v %v, want %v %v", name, got, limited, tc.want, tc.limited)
		}
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Retry-After", "60")
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer srv.Close()

	_, err := testClient(srv, now).Latest(context.Background(), Releases)

	rl, ok := errors.AsType[*RateLimitError](err)
	if !ok || rl.Wait != time.Minute || !strings.Contains(err.Error(), "rate limit") {
		t.Errorf("%v", err)
	}
}

// Only GitHub's answer that a file isn't there is one of a build of main
// not complete yet; any other error is one.
func TestMissing(t *testing.T) {
	t.Parallel()

	for err, want := range map[error]bool{
		&statusError{code: http.StatusNotFound}:            true,
		&statusError{code: http.StatusGone}:                true,
		&statusError{code: http.StatusInternalServerError}: false,
		&statusError{code: http.StatusForbidden}:           false,
		errStatus:                                          false,
		fileio.ErrTooBig:                                   false,
	} {
		if got := missing(fmt.Errorf("SHA256SUMS: %w", err)); got != want {
			t.Errorf("%v: %v", err, got)
		}
	}

	err := &statusError{code: http.StatusNotFound}
	if !errors.Is(err, errStatus) || err.Error() != "GitHub answered with status 404" {
		t.Errorf("%v", err)
	}
}
