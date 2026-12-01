package bilibili

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/BigBlackBlob/MusicParty/backend-go/internal/platform"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// playURLFixture serves the two upstream calls that a stream resolution makes:
// the video metadata that carries the cid, and the playurl payload that carries
// the renditions.
func playURLFixture(t *testing.T, body string) *Service {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/x/web-interface/view":
			_, _ = w.Write([]byte(`{"code":0,"data":{"cid":42}}`))
		case "/x/player/playurl":
			assert.Equal(t, "42", r.URL.Query().Get("cid"))
			assert.Equal(t, "16", r.URL.Query().Get("fnval"))
			_, _ = w.Write([]byte(body))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	return New(&platform.Client{HTTP: server.Client(), MaxBody: 1 << 20}, server.URL, "SESSDATA=secret")
}

func TestVideoStreamURLResolvesTheVideoTrack(t *testing.T) {
	service := playURLFixture(t, `{"code":0,"data":{"dash":{"video":[{"baseUrl":"https://upos.test/video-avc.mp4","codecid":7,"width":1920,"height":1080}],"audio":[{"baseUrl":"https://upos.test/audio.m4s","codecid":0}]}}}`)

	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/video-avc.mp4", target)
}

func TestVideoStreamURLDoesNotReturnTheAudioTrack(t *testing.T) {
	service := playURLFixture(t, `{"code":0,"data":{"dash":{"video":[{"baseUrl":"https://upos.test/video.mp4","codecid":7}],"audio":[{"baseUrl":"https://upos.test/audio.m4s"}]}}}`)

	video, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	audio, err := service.StreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)

	assert.Equal(t, "https://upos.test/video.mp4", video)
	assert.Equal(t, "https://upos.test/audio.m4s", audio)
	assert.NotEqual(t, video, audio)
}

func TestVideoStreamURLFallsBackToTheCombinedRendition(t *testing.T) {
	// Older uploads have no DASH track and ship one combined MP4 instead.
	service := playURLFixture(t, `{"code":0,"data":{"durl":[{"url":"https://upos.test/combined.mp4"}]}}`)

	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/combined.mp4", target)
}

func TestVideoStreamURLReportsAMissingTrack(t *testing.T) {
	service := playURLFixture(t, `{"code":0,"data":{"dash":{"audio":[{"baseUrl":"https://upos.test/audio.m4s"}]}}}`)

	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.EqualError(t, err, "bilibili video URL is unavailable")
	assert.Empty(t, target)
}

func TestVideoStreamURLReportsMissingMetadata(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"code":0,"data":{"cid":0}}`))
	}))
	defer server.Close()
	service := New(&platform.Client{HTTP: server.Client(), MaxBody: 1 << 20}, server.URL, "SESSDATA=secret")

	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.EqualError(t, err, "bilibili video metadata is unavailable")
	assert.Empty(t, target)
}

func TestVideoStreamURLPrefersAVCOverNewerCodecs(t *testing.T) {
	// A high-resolution AV1 rendition is useless in a browser that cannot
	// decode it, so the AVC rendition has to win even at a lower resolution.
	service := playURLFixture(t, `{"code":0,"data":{"dash":{"video":[
		{"baseUrl":"https://upos.test/av1-4k.mp4","codecid":13,"width":3840,"height":2160},
		{"baseUrl":"https://upos.test/avc-720.mp4","codecid":7,"width":1280,"height":720}
	]}}}`)

	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/avc-720.mp4", target)
}

func TestVideoStreamURLCapsDefaultResolutionAt720p(t *testing.T) {
	service := playURLFixture(t, `{"code":0,"data":{"dash":{"video":[
		{"baseUrl":"https://upos.test/avc-480.mp4","codecid":7,"width":854,"height":480,"bandwidth":500000},
		{"baseUrl":"https://upos.test/avc-720-60.mp4","codecid":7,"width":1280,"height":720,"bandwidth":2200000},
		{"baseUrl":"https://upos.test/avc-720-30.mp4","codecid":7,"width":1280,"height":720,"bandwidth":1200000},
		{"baseUrl":"https://upos.test/avc-1080.mp4","codecid":7,"width":1920,"height":1080,"bandwidth":4500000}
	]}}}`)

	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/avc-720-30.mp4", target)
}

func TestVideoStreamURLHandlesPortraitVideosUnderThe720pCap(t *testing.T) {
	service := playURLFixture(t, `{"code":0,"data":{"dash":{"video":[
		{"baseUrl":"https://upos.test/avc-720-portrait.mp4","codecid":7,"width":720,"height":1280,"bandwidth":1100000},
		{"baseUrl":"https://upos.test/avc-1080-portrait.mp4","codecid":7,"width":1080,"height":1920,"bandwidth":3800000}
	]}}}`)

	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/avc-720-portrait.mp4", target)
}

func TestVideoStreamURLFallsBackToSmallestTrackWhenAllExceedCap(t *testing.T) {
	service := playURLFixture(t, `{"code":0,"data":{"dash":{"video":[
		{"baseUrl":"https://upos.test/avc-4k.mp4","codecid":7,"width":3840,"height":2160,"bandwidth":12000000},
		{"baseUrl":"https://upos.test/avc-1080.mp4","codecid":7,"width":1920,"height":1080,"bandwidth":4000000}
	]}}}`)

	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/avc-1080.mp4", target)
}

func TestVideoStreamURLAllowsUncappedResolutionWhenConfigured(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/x/web-interface/view":
			_, _ = w.Write([]byte(`{"code":0,"data":{"cid":42}}`))
		case "/x/player/playurl":
			_, _ = w.Write([]byte(`{"code":0,"data":{"dash":{"video":[
				{"baseUrl":"https://upos.test/avc-720.mp4","codecid":7,"width":1280,"height":720},
				{"baseUrl":"https://upos.test/avc-1080.mp4","codecid":7,"width":1920,"height":1080}
			]}}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	service := New(&platform.Client{HTTP: server.Client(), MaxBody: 1 << 20}, server.URL, "SESSDATA=secret", 0)
	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/avc-1080.mp4", target)
}

func TestPlayURLCacheReusesResolutionAndHonorsInvalidation(t *testing.T) {
	playCalls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/x/web-interface/view":
			_, _ = w.Write([]byte(`{"code":0,"data":{"cid":42}}`))
		case "/x/player/playurl":
			playCalls++
			if playCalls == 1 {
				_, _ = w.Write([]byte(`{"code":0,"data":{"dash":{"video":[{"baseUrl":"https://upos.test/video-1.mp4","codecid":7,"width":1280,"height":720}],"audio":[{"baseUrl":"https://upos.test/audio-1.m4s"}]}}}`))
				return
			}
			_, _ = w.Write([]byte(`{"code":0,"data":{"dash":{"video":[{"baseUrl":"https://upos.test/video-2.mp4","codecid":7,"width":1280,"height":720}],"audio":[{"baseUrl":"https://upos.test/audio-2.m4s"}]}}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	service := New(&platform.Client{HTTP: server.Client(), MaxBody: 1 << 20}, server.URL, "SESSDATA=secret")
	video1, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	audio1, err := service.StreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/video-1.mp4", video1)
	assert.Equal(t, "https://upos.test/audio-1.m4s", audio1)
	assert.Equal(t, 1, playCalls, "audio and video resolution should share the cached playurl")

	service.InvalidateStream("BV1abC23dEF4")
	video2, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/video-2.mp4", video2)
	assert.Equal(t, 2, playCalls, "invalidating the stream must force a fresh playurl lookup")
}

func TestVideoStreamURLUsesANonAVCRenditionWhenItIsTheOnlyOne(t *testing.T) {
	service := playURLFixture(t, `{"code":0,"data":{"dash":{"video":[{"baseUrl":"https://upos.test/hevc.mp4","codecid":12,"width":1920,"height":1080}]}}}`)

	target, err := service.VideoStreamURL(context.Background(), "BV1abC23dEF4")
	require.NoError(t, err)
	assert.Equal(t, "https://upos.test/hevc.mp4", target)
}
