package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/BigBlackBlob/MusicParty/backend-go/internal/media"
	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"
)

// bilibiliVideoFixture stands in for the Bilibili platform service. It
// resolves a video URL and records what the proxy asked the upstream for.
type bilibiliVideoFixture struct {
	resourceFixture
	target      string
	err         error
	gotReferer  string
	gotRange    string
	resolveHits atomic.Int32
	invalidated atomic.Int32
}

func (f *bilibiliVideoFixture) VideoStreamURL(context.Context, string) (string, error) {
	f.resolveHits.Add(1)
	if f.err != nil {
		return "", f.err
	}
	return f.target, nil
}

func (f *bilibiliVideoFixture) InvalidateStream(string) {
	f.invalidated.Add(1)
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

func TestBilibiliVideoNeverEntersTheAudioMediaCache(t *testing.T) {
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
	// The shared audio cache must remain untouched so video files never evict
	// cached audio tracks.
	audioCache, err := media.NewCache(t.TempDir(), 4096, nil, 1, 1, 0, 0)
	require.NoError(t, err)
	t.Cleanup(audioCache.Close)
	api := NewMediaAPI(cfg, nil, nil, nil, platforms, http.DefaultClient, audioCache)

	request := bilibiliVideoRequest(http.MethodGet, "/api/bilibili/video/BV1abC23dEF4", "BV1abC23dEF4")
	response := httptest.NewRecorder()
	require.NoError(t, api.bilibiliVideo(response, request))
	require.Equal(t, http.StatusOK, response.Code)
	require.False(t, audioCache.Has("bilibili-video:BV1abC23dEF4"))
	require.False(t, audioCache.Has("bilibili:BV1abC23dEF4"))
}

func TestBilibiliVideoCachesInDedicatedVideoCache(t *testing.T) {
	var upstreamHits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamHits.Add(1)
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
	videoCache, err := media.NewCache(t.TempDir(), 1<<20, upstream.Client(), 1, 4, 0, 0, media.CacheOptions{
		EntryTTL:  time.Minute,
		Ephemeral: true,
	})
	require.NoError(t, err)
	t.Cleanup(videoCache.Close)
	api := NewMediaAPI(cfg, nil, nil, nil, platforms, upstream.Client(), nil)
	api.SetVideoCache(videoCache)

	first := httptest.NewRecorder()
	require.NoError(t, api.bilibiliVideo(first, bilibiliVideoRequest(http.MethodGet, "/api/bilibili/video/BV1abC23dEF4", "BV1abC23dEF4")))
	require.Equal(t, http.StatusOK, first.Code)
	require.Equal(t, "hello world", first.Body.String())

	require.Eventually(t, func() bool {
		return videoCache.Has("bilibili-video:BV1abC23dEF4")
	}, 2*time.Second, 20*time.Millisecond)

	hitsBeforeCached := upstreamHits.Load()
	resolvesBeforeCached := fixture.resolveHits.Load()

	second := httptest.NewRecorder()
	req := bilibiliVideoRequest(http.MethodGet, "/api/bilibili/video/BV1abC23dEF4", "BV1abC23dEF4")
	req.Header.Set("Range", "bytes=0-4")
	require.NoError(t, api.bilibiliVideo(second, req))
	require.Equal(t, http.StatusPartialContent, second.Code)
	require.Equal(t, "hello", second.Body.String())
	require.Equal(t, hitsBeforeCached, upstreamHits.Load(), "cached video should be served from disk without hitting upstream")
	require.Equal(t, resolvesBeforeCached, fixture.resolveHits.Load(), "cached video should not re-resolve upstream URL")
}

func TestBilibiliVideoSupportsHeadRequests(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, http.MethodHead, r.Method)
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Accept-Ranges", "bytes")
		w.Header().Set("Content-Length", "11")
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	fixture := &bilibiliVideoFixture{
		resourceFixture: resourceFixture{name: "bilibili"},
		target:          upstream.URL + "/video.mp4",
	}
	cfg := testConfig(t)
	platforms := NewPlatformAPI(cfg, fixture)
	api := NewMediaAPI(cfg, nil, nil, nil, platforms, upstream.Client(), nil)

	router := chi.NewRouter()
	api.Routes(router)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodHead, "/api/bilibili/video/BV1abC23dEF4", nil))
	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, "11", response.Header().Get("Content-Length"))
	require.Empty(t, response.Body.Bytes())
}

func TestBilibiliVideoInvalidatesExpiredStreamOnRejection(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	}))
	defer upstream.Close()

	fixture := &bilibiliVideoFixture{
		resourceFixture: resourceFixture{name: "bilibili"},
		target:          upstream.URL + "/video.mp4",
	}
	cfg := testConfig(t)
	platforms := NewPlatformAPI(cfg, fixture)
	api := NewMediaAPI(cfg, nil, nil, nil, platforms, upstream.Client(), nil)

	response := httptest.NewRecorder()
	require.NoError(t, api.bilibiliVideo(response, bilibiliVideoRequest(http.MethodGet, "/api/bilibili/video/BV1abC23dEF4", "BV1abC23dEF4")))
	require.Equal(t, http.StatusBadGateway, response.Code)
	require.Equal(t, int32(1), fixture.invalidated.Load())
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
