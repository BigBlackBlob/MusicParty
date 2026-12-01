package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/BigBlackBlob/MusicParty/backend-go/internal/media"
	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"
)

// bilibiliVideoFixture stands in for the Bilibili platform service. It
// resolves a video URL and records what the proxy asked the upstream for.
type bilibiliVideoFixture struct {
	resourceFixture
	target     string
	err        error
	gotReferer string
	gotRange   string
}

func (f *bilibiliVideoFixture) VideoStreamURL(context.Context, string) (string, error) {
	if f.err != nil {
		return "", f.err
	}
	return f.target, nil
}

// bilibiliVideoRequest builds a request that carries the video id the way the
// router delivers it, so the handler reads the same parameter it would in
// production.
func bilibiliVideoRequest(method, target, bvid string) *http.Request {
	request := httptest.NewRequest(method, target, nil)
	route := chi.NewRouteContext()
	route.URLParams.Add("bvid", bvid)
	return request.WithContext(context.WithValue(request.Context(), chi.RouteCtxKey, route))
}

func TestBilibiliVideoProxiesWithTheVideoPageReferer(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Accept-Ranges", "bytes")
		w.Header().Set("Content-Length", "11")
		_, _ = w.Write([]byte("hello world"))
	}))
	defer upstream.Close()

	fixture := &bilibiliVideoFixture{
		resourceFixture: resourceFixture{name: "bilibili"},
		target:          upstream.URL + "/video.mp4",
	}
	cfg := testConfig(t)
	platforms := NewPlatformAPI(cfg, fixture)
	api := NewMediaAPI(cfg, nil, nil, nil, platforms, http.DefaultClient, nil)
	api.proxy = media.Proxy{Client: &http.Client{Transport: &refererCapturingTransport{base: http.DefaultTransport, fixture: fixture}}}

	request := bilibiliVideoRequest(http.MethodGet, "/api/bilibili/video/BV1abC23dEF4", "BV1abC23dEF4")
	response := httptest.NewRecorder()
	require.NoError(t, api.bilibiliVideo(response, request))

	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, "hello world", response.Body.String())
	// The proxy must send the video page as the Referer, because Bilibili
	// rejects a request whose Referer does not name the requested video.
	require.Equal(t, "https://www.bilibili.com/video/BV1abC23dEF4", fixture.gotReferer)
}

func TestBilibiliVideoPassesTheRangeRequestThrough(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, "bytes=0-4", r.Header.Get("Range"))
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Range", "bytes 0-4/11")
		w.Header().Set("Accept-Ranges", "bytes")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write([]byte("hello"))
	}))
	defer upstream.Close()

	fixture := &bilibiliVideoFixture{
		resourceFixture: resourceFixture{name: "bilibili"},
		target:          upstream.URL + "/video.mp4",
	}
	cfg := testConfig(t)
	platforms := NewPlatformAPI(cfg, fixture)
	api := NewMediaAPI(cfg, nil, nil, nil, platforms, http.DefaultClient, nil)
	api.proxy = media.Proxy{Client: &http.Client{Transport: &refererCapturingTransport{base: http.DefaultTransport, fixture: fixture}}}

	request := bilibiliVideoRequest(http.MethodGet, "/api/bilibili/video/BV1abC23dEF4", "BV1abC23dEF4")
	request.Header.Set("Range", "bytes=0-4")
	response := httptest.NewRecorder()
	require.NoError(t, api.bilibiliVideo(response, request))

	require.Equal(t, http.StatusPartialContent, response.Code)
	require.Equal(t, "bytes 0-4/11", response.Header().Get("Content-Range"))
	require.Equal(t, "bytes", response.Header().Get("Accept-Ranges"))
	require.Equal(t, "bytes=0-4", fixture.gotRange)
}

func TestBilibiliVideoReportsAMissingTrack(t *testing.T) {
	fixture := &bilibiliVideoFixture{
		resourceFixture: resourceFixture{name: "bilibili"},
		err:             errors.New("bilibili video URL is unavailable"),
	}
	cfg := testConfig(t)
	platforms := NewPlatformAPI(cfg, fixture)
	api := NewMediaAPI(cfg, nil, nil, nil, platforms, http.DefaultClient, nil)

	request := bilibiliVideoRequest(http.MethodGet, "/api/bilibili/video/BV1abC23dEF4", "BV1abC23dEF4")
	response := httptest.NewRecorder()
	err := api.bilibiliVideo(response, request)
	var apiErr *APIError
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, http.StatusNotFound, apiErr.Status)
}

func TestBilibiliVideoNeverEntersTheMediaCache(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("hello world"))
	}))
	defer upstream.Close()

	fixture := &bilibiliVideoFixture{
		resourceFixture: resourceFixture{name: "bilibili"},
		target:          upstream.URL + "/video.mp4",
	}
	cfg := testConfig(t)
	platforms := NewPlatformAPI(cfg, fixture)
	// A cache is available, but the video route must ignore it: the files are
	// large and the upstream URLs expire.
	cache, err := media.NewCache(t.TempDir(), 4096, nil, 1, 1, 0, 0)
	require.NoError(t, err)
	t.Cleanup(cache.Close)
	api := NewMediaAPI(cfg, nil, nil, nil, platforms, http.DefaultClient, cache)

	request := bilibiliVideoRequest(http.MethodGet, "/api/bilibili/video/BV1abC23dEF4", "BV1abC23dEF4")
	response := httptest.NewRecorder()
	require.NoError(t, api.bilibiliVideo(response, request))
	require.Equal(t, http.StatusOK, response.Code)
}

// refererCapturingTransport records the headers that reached the upstream.
type refererCapturingTransport struct {
	base    http.RoundTripper
	fixture *bilibiliVideoFixture
}

func (t *refererCapturingTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	t.fixture.gotReferer = request.Header.Get("Referer")
	t.fixture.gotRange = request.Header.Get("Range")
	return t.base.RoundTrip(request)
}
