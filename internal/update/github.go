package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// repo is the repository the updates come from.
	repo = "saschagrunert/skydemon-connect"
	// apiBase is GitHub's API of repo's releases.
	apiBase = "https://api.github.com/repos/" + repo + "/releases"
	// downloadBase starts the link of each asset of repo's releases,
	// followed by the tag and the asset's name, and pageBase the link of
	// a release's page, followed by its tag.
	downloadBase = "https://github.com/" + repo + "/releases/download/"
	pageBase     = "https://github.com/" + repo + "/releases/tag/"
	// unstablePrefix starts the tag of the pre-release of a build of main,
	// followed by its version, e.g. unstable-v0.6.0-12-g95cce61.
	unstablePrefix = "unstable-"
	// listed is how many releases are asked for, the newest: the builds
	// of main are among them.
	listed = 30
	// zipPrefix and zipExt make an asset's name, as make bundle names
	// it, SkyDemonConnect-<version>.zip; sumsName is the release's
	// checksums.
	zipPrefix = "SkyDemonConnect-"
	zipExt    = ".zip"
	sumsName  = "SHA256SUMS"
	// apiTimeout bounds asking the API, or downloading a file as small as
	// its answers, e.g. SHA256SUMS; downloadTimeout a download of a zip
	// of some 20 MB on a slow line too; headerTimeout the wait for any
	// answer, so that a server that stalls fails a zip's download long
	// before downloadTimeout.
	apiTimeout      = 30 * time.Second
	downloadTimeout = 15 * time.Minute
	headerTimeout   = 30 * time.Second
	// maxAPI bounds the API's answer, a release with its notes, maxList
	// one of listed releases; maxSums
	// SHA256SUMS, maxSig its signature; maxZip the zip.
	maxAPI  = 1 << 20
	maxList = 8 << 20
	maxSums = 64 << 10
	maxSig  = 1 << 10
	maxZip  = 128 << 20
	// gitHubJSON is what the API is asked for.
	gitHubJSON = "application/vnd.github+json"
)

var (
	// ErrNoRelease is an answer without a release to update to, e.g.
	// one that lacks its zip, or a release of the wrong kind.
	ErrNoRelease = errors.New("no release to update to")
	// ErrBusy is a build of main while CI publishes it, which takes a few
	// seconds: its zip and SHA256SUMS may not be there, or not match.
	ErrBusy   = errors.New("the build of main is being published; trying again later")
	errStatus = errors.New("GitHub answered with status")
	errSize   = errors.New("download isn't the size GitHub gave")
)

// statusError is GitHub's answer of a status other than 200 that isn't
// its rate limit: errStatus.
type statusError struct{ code int }

func (e *statusError) Error() string { return fmt.Sprintf("%v %d", errStatus, e.code) }

func (*statusError) Is(target error) bool { return target == errStatus }

// missing reports whether err is GitHub's answer that a file isn't
// there, e.g. an asset of a build of main not uploaded yet, or deleted.
func missing(err error) bool {
	se, ok := errors.AsType[*statusError](err)

	return ok && (se.code == http.StatusNotFound || se.code == http.StatusGone)
}

// RateLimitError is GitHub's refusal of too many requests, after which
// it is asked again after Wait.
type RateLimitError struct{ Wait time.Duration }

func (e *RateLimitError) Error() string {
	return "GitHub's rate limit reached; asking again in " + e.Wait.Round(time.Minute).String()
}

// Asset is a release's file.
type Asset struct {
	Name, URL string
	// Digest is GitHub's own SHA-256 of it, "sha256:<hex>", "" without.
	Digest string
	Size   int64
}

// Release is a release as GitHub tells of it, of a channel.
type Release struct {
	// Version is the version its tag names: the tag, v1.2.3, or for a
	// build of main, the tag's after unstablePrefix.
	Version Version
	// Tag is its tag.
	Tag string
	// Zips are its zips, Sums its SHA256SUMS, Sig the signature of that,
	// SigName, with no Name without one.
	Zips []Asset
	Sums Asset
	Sig  Asset
}

// Candidate is the update a channel offers: its version, and the zip of
// it, which SHA256SUMS lists.
type Candidate struct {
	Version Version
	Zip     Asset
}

// releaseJSON is what GitHub's API tells of a release.
type releaseJSON struct {
	TagName    string      `json:"tag_name"`
	Assets     []assetJSON `json:"assets"`
	Draft      bool        `json:"draft"`
	Prerelease bool        `json:"prerelease"`
}

type assetJSON struct {
	Name   string `json:"name"`
	URL    string `json:"browser_download_url"`
	Digest string `json:"digest"`
	Size   int64  `json:"size"`
}

// parseLatest is the release in GitHub's answer b of the latest release:
// a release of a version's tag, not a pre-release, with its zip and
// SHA256SUMS; ErrNoRelease if it isn't one.
func parseLatest(b []byte) (*Release, error) {
	var r releaseJSON

	err := json.Unmarshal(b, &r)
	if err != nil {
		return nil, fmt.Errorf("GitHub's answer: %w", err)
	}

	v, err := ParseVersion(r.TagName)

	switch {
	case err != nil:
		return nil, fmt.Errorf("%w: tag %w", ErrNoRelease, err)
	case r.Draft || r.Prerelease || !v.Release():
		return nil, fmt.Errorf("%w: %s is a draft or a pre-release", ErrNoRelease, r.TagName)
	}

	return releaseOf(&r, v)
}

// parseUnstable are the builds of main in GitHub's answer b of the
// releases, newest first: the pre-releases of the tags unstablePrefix and
// a build's version, each with SHA256SUMS and a zip. One of a release's
// version, e.g. unstable-v99.0.0, is skipped: no build after it would be
// newer, so the channel would stay at it for good. CI makes a new one for
// each build, and deletes the older ones once it is complete, so that
// while it publishes, there may be two, the newer not complete yet: none
// at all complete is ErrBusy, none at all ErrNoRelease.
func parseUnstable(b []byte) ([]*Release, error) {
	var list []releaseJSON

	err := json.Unmarshal(b, &list)
	if err != nil {
		return nil, fmt.Errorf("GitHub's answer: %w", err)
	}

	var (
		out     []*Release
		partial bool
	)

	for i := range list {
		r := &list[i]

		v, ok := unstableVersion(r)
		if !ok {
			continue
		}

		rel, err := releaseOf(r, v)
		if err != nil {
			partial = true

			continue
		}

		out = append(out, rel)
	}

	switch {
	case len(out) > 0:
		slices.SortStableFunc(out, func(a, b *Release) int { return b.Version.Compare(a.Version) })

		return out, nil
	case partial:
		return nil, fmt.Errorf("%w: no build of main complete", ErrBusy)
	}

	return nil, fmt.Errorf("%w: no build of main", ErrNoRelease)
}

// unstableVersion is the version of r, if it is a build of main's: a
// pre-release, not a draft, of the tag unstablePrefix and a build's
// version.
func unstableVersion(r *releaseJSON) (Version, bool) {
	text, ok := strings.CutPrefix(r.TagName, unstablePrefix)
	if !ok || r.Draft || !r.Prerelease {
		return Version{}, false
	}

	v, err := ParseVersion(text)

	return v, err == nil && v.Build()
}

// ReleasePage is the page on GitHub of the release of version v, of the
// channel named channel, as the journal has them, see Journal: of a
// build of main, its pre-release's, of unstablePrefix and v, which CI
// deletes once a newer build is complete; else v's own.
func ReleasePage(v, channel string) string {
	tag := v
	if channel == Unstable.String() {
		tag = unstablePrefix + v
	}

	return pageBase + url.PathEscape(tag)
}

// IsReleasePage reports whether page is one ReleasePage gives, of any
// version, see ParseVersion: nothing else, e.g. with \ or %2e, by which
// a browser would leave the releases' pages.
func IsReleasePage(page string) bool {
	tag, ok := strings.CutPrefix(page, pageBase)
	_, err := ParseVersion(strings.TrimPrefix(tag, unstablePrefix))

	return ok && err == nil
}

// releaseOf is the release r, of version v, with its zips, SHA256SUMS
// and its signature, if any, of its own tag of repo. One without the
// signature is still a release: the update refuses it, and says why.
func releaseOf(r *releaseJSON, v Version) (*Release, error) {
	rel := &Release{Version: v, Tag: r.TagName}

	for _, a := range r.Assets {
		err := rel.take(a)
		if err != nil {
			return nil, err
		}
	}

	if rel.Sums.Name == "" || len(rel.Zips) == 0 {
		return nil, fmt.Errorf("%w: %s lacks its zip or %s", ErrNoRelease, r.TagName, sumsName)
	}

	return rel, nil
}

// take notes a in rel, if it is one of its zips, its SHA256SUMS or the
// signature of that.
func (rel *Release) take(a assetJSON) error {
	isZip := strings.HasPrefix(a.Name, zipPrefix) && strings.HasSuffix(a.Name, zipExt)
	if !isZip && a.Name != sumsName && a.Name != SigName {
		return nil
	}

	asset, err := assetOf(rel.Tag, a)
	if err != nil {
		return err
	}

	switch {
	case isZip:
		rel.Zips = append(rel.Zips, asset)
	case a.Name == sumsName:
		rel.Sums = asset
	default:
		rel.Sig = asset
	}

	return nil
}

// assetOf is a, which must be downloaded from the release of tag of
// repo.
func assetOf(tag string, a assetJSON) (Asset, error) {
	want := downloadBase + url.PathEscape(tag) + "/" + url.PathEscape(a.Name)
	if a.URL != want {
		return Asset{}, fmt.Errorf("%w: %s isn't downloaded from %s", ErrNoRelease, a.Name, want)
	}

	return Asset(a), nil
}

// candidate is the update rel offers to channel: its one zip that sums,
// its SHA256SUMS, lists, whose name has rel's version. A build of main
// whose SHA256SUMS lists no such zip isn't complete yet: ErrBusy, to try
// another, or again later.
func candidate(rel *Release, sums []byte, channel Channel) (*Candidate, error) {
	notReady := ErrNoRelease
	if channel == Unstable {
		notReady = ErrBusy
	}

	var listed []Asset

	for _, z := range rel.Zips {
		if _, err := checksum(sums, z.Name); err == nil { //nolint:noinlineerr // a filter
			listed = append(listed, z)
		}
	}

	if len(listed) != 1 {
		return nil, fmt.Errorf("%w: %s of %s lists %d of its zips, not one", notReady, sumsName,
			rel.Tag, len(listed))
	}

	text := strings.TrimSuffix(strings.TrimPrefix(listed[0].Name, zipPrefix), zipExt)
	if text != rel.Version.String() {
		return nil, fmt.Errorf("%w: zip %s of the release %s", notReady, listed[0].Name, rel.Tag)
	}

	return &Candidate{Version: rel.Version, Zip: listed[0]}, nil
}

// Client asks GitHub for the releases and downloads their assets,
// without a token: a few requests a day stay far below the limit of
// those.
type Client struct {
	api, userAgent string
	http           *http.Client
	now            func() time.Time
}

// NewClient returns a client that sends userAgent, e.g.
// "SkyDemonConnect/v1.2.0", and nothing else of the PC or its user.
func NewClient(userAgent string) *Client {
	return newClient(apiBase, userAgent, gitHubURL, time.Now)
}

// newClient is NewClient with the releases' API at api, and a few
// redirects, e.g. of a download to GitHub's storage, followed only to
// URLs that allowed takes. Its requests are bounded by their contexts.
func newClient(api, userAgent string, allowed func(*url.URL) bool, now func() time.Time) *Client {
	return &Client{
		api:       api,
		userAgent: userAgent,
		now:       now,
		http:      fetch.NewClient(0, headerTimeout, fetch.Follow(allowed)),
	}
}

// gitHubURL reports whether u is GitHub's over HTTPS: its API, its
// site, or the storage its downloads redirect to, objects. or, since
// 2025, release-assets.githubusercontent.com.
func gitHubURL(u *url.URL) bool {
	switch strings.ToLower(u.Hostname()) {
	case "api.github.com", "github.com", "objects.githubusercontent.com",
		"release-assets.githubusercontent.com":
		return u.Scheme == "https" && u.Port() == ""
	}

	return false
}

// Latest are the releases channel offers, newest first: GitHub's latest
// release, or the builds of main.
func (c *Client) Latest(ctx context.Context, channel Channel) ([]*Release, error) {
	ctx, cancel := context.WithTimeout(ctx, apiTimeout)
	defer cancel()

	switch channel {
	case Releases:
		b, err := c.get(ctx, c.api+"/latest", maxAPI, gitHubJSON)
		if err != nil {
			return nil, err
		}

		rel, err := parseLatest(b)
		if err != nil {
			return nil, err
		}

		return []*Release{rel}, nil
	case Unstable:
		b, err := c.get(ctx, c.api+"?per_page="+strconv.Itoa(listed), maxList, gitHubJSON)
		if err != nil {
			return nil, err
		}

		return parseUnstable(b)
	case Off:
	}

	return nil, fmt.Errorf("%w: updates are off", ErrNoRelease)
}

// Fetch downloads a, of size bytes at most limit, within fetchTimeout's
// time for limit.
func (c *Client) Fetch(ctx context.Context, a Asset, limit int64) ([]byte, error) {
	if a.Size > limit {
		return nil, fmt.Errorf("%s: %w", a.Name, fileio.ErrTooBig)
	}

	ctx, cancel := context.WithTimeout(ctx, fetchTimeout(limit))
	defer cancel()

	b, err := c.get(ctx, a.URL, limit, "application/octet-stream")
	if err != nil {
		return nil, fmt.Errorf("%s: %w", a.Name, err)
	}

	if int64(len(b)) != a.Size {
		return nil, fmt.Errorf("%s: %w: %d bytes, not %d", a.Name, errSize, len(b), a.Size)
	}

	return b, nil
}

// fetchTimeout bounds downloading limit bytes at most: apiTimeout for a
// file no larger than the API's answer, e.g. SHA256SUMS or its signature,
// so that a stalled one doesn't leave Check now unanswered for
// downloadTimeout, which a zip gets.
func fetchTimeout(limit int64) time.Duration {
	if limit <= maxAPI {
		return apiTimeout
	}

	return downloadTimeout
}

// get is the body of u, of limit bytes at most, asked for as accept.
func (c *Client) get(ctx context.Context, u string, limit int64, accept string) ([]byte, error) {
	resp, err := fetch.Get(ctx, c.http, u, c.userAgent, map[string]string{
		"Accept": accept, "X-Github-Api-Version": "2022-11-28",
	})
	if err != nil {
		// As net/http says it, e.g. Get "<URL>": ..., without fetch's
		// prefix; a URL that can't be parsed stays fetch's request error.
		urlErr, ok := errors.AsType[*url.Error](err)
		if ok && urlErr.Op != "parse" {
			return nil, fmt.Errorf("GitHub: %w", urlErr)
		}

		return nil, err
	}

	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		_ = fetch.ErrBody(resp.Body)

		if wait, ok := rateLimited(resp, c.now()); ok {
			return nil, &RateLimitError{Wait: wait}
		}

		return nil, &statusError{code: resp.StatusCode}
	}

	b, err := fileio.ReadAtMost(resp.Body, limit)
	if err != nil {
		return nil, fmt.Errorf("GitHub's answer: %w", err)
	}

	return b, nil
}

// rateLimited reports whether resp is GitHub's refusal of too many
// requests, and how long to wait: a 429, or a 403 with none left, until
// its reset or after its Retry-After.
func rateLimited(resp *http.Response, now time.Time) (time.Duration, bool) {
	h := resp.Header

	switch {
	case resp.StatusCode == http.StatusTooManyRequests:
	case resp.StatusCode == http.StatusForbidden && h.Get("X-Ratelimit-Remaining") == "0":
	default:
		return 0, false
	}

	if v := h.Get("Retry-After"); v != "" {
		return throttle.RetryAfter(v, now), true
	}

	reset, err := strconv.ParseInt(h.Get("X-Ratelimit-Reset"), 10, 64)
	if err != nil {
		return throttle.RateBackoff, true
	}

	return min(max(time.Unix(reset, 0).Sub(now), time.Minute), throttle.MaxRetryAfter), true
}
