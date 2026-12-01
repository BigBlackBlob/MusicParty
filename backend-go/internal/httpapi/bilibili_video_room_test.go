package httpapi

import (
	"context"
	"log/slog"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/BigBlackBlob/MusicParty/backend-go/internal/domain/account"
	roomdomain "github.com/BigBlackBlob/MusicParty/backend-go/internal/domain/room"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/observability"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/realtime"
	wsruntime "github.com/BigBlackBlob/MusicParty/backend-go/internal/ws"
	"github.com/coder/websocket"
	"github.com/stretchr/testify/require"
)

// bilibiliRoomServer starts a room server whose only platform is Bilibili.
func bilibiliRoomServer(t *testing.T) *httptest.Server {
	t.Helper()
	store := httpStore(t)
	insertStage5User(t, store, "member-token", "member", "MEMBER")
	insertStage5Room(t, store, "lounge", "PUBLIC", 0)
	accounts := account.New(store)
	rooms := roomdomain.New(store, accounts)
	cfg := testConfig(t)
	hub := wsruntime.NewHub(256)
	manager := realtime.NewManager(store, 100, 5*time.Second, time.Hour, hub)
	provider := namedFixturePlatform{fixturePlatform: fixturePlatform{playablePlatform: "bilibili"}, name: "bilibili"}
	api := NewWebSocketAPI(cfg, store, accounts, rooms, hub, manager, NewPlatformAPI(cfg, provider))
	server := httptest.NewServer(NewHandler(cfg, slog.Default(), observability.NewHealth(), observability.NewMetrics(), api))
	t.Cleanup(func() {
		server.Close()
		hub.Close()
		manager.Close()
	})
	return server
}

// enqueueBilibiliTrack queues a Bilibili track with the given stream intent
// and returns the room snapshot that carries the resolved media.
func enqueueBilibiliTrack(t *testing.T, server *httptest.Server, intent string) map[string]any {
	t.Helper()
	connection := dialWebSocket(t, server, "member-token", "lounge")
	readUntilType(t, connection, "player.state")

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	require.NoError(t, connection.Write(ctx, websocket.MessageText, []byte(`{"type":"enqueue","payload":{"platform":"bilibili","musicId":"BV1abC23dEF4","mutationId":"m-bili","preferredStream":"`+intent+`"}}`)))
	readUntilType(t, connection, "enqueue.ack")

	require.NoError(t, connection.Write(ctx, websocket.MessageText, []byte(`{"type":"player.resync","requestId":"r1","roomId":"lounge","payload":{}}`)))
	snapshot := readUntilType(t, connection, "player.state")
	payload, ok := snapshot.Payload.(map[string]any)
	require.True(t, ok, "snapshot has no payload")
	nowPlaying, ok := payload["nowPlaying"].(map[string]any)
	require.True(t, ok, "snapshot has no nowPlaying")
	music, ok := nowPlaying["music"].(map[string]any)
	require.True(t, ok, "nowPlaying has no music")
	return music
}

// TestWebSocketBilibiliVideoIntentCarriesTheVideoTrack walks the whole room
// path: a listener enqueues a Bilibili track with a video intent, and the
// room snapshot has to carry both the sound and the picture.
func TestWebSocketBilibiliVideoIntentCarriesTheVideoTrack(t *testing.T) {
	music := enqueueBilibiliTrack(t, bilibiliRoomServer(t), "video")
	require.Equal(t, "native-video", music["playerType"])
	// The picture has its own field, because the Bilibili video track carries
	// no sound and the sound keeps its own URL.
	require.Equal(t, "/api/bilibili/video/BV1abC23dEF4", music["videoUrl"])
	require.Equal(t, "/api/bilibili/stream/BV1abC23dEF4", music["url"])
}

// TestWebSocketBilibiliAudioIntentStaysAudioOnly keeps the audio intent on
// the single stream path, with no picture.
func TestWebSocketBilibiliAudioIntentStaysAudioOnly(t *testing.T) {
	music := enqueueBilibiliTrack(t, bilibiliRoomServer(t), "audio")
	require.Equal(t, "/api/bilibili/stream/BV1abC23dEF4", music["url"])
	if value, ok := music["videoUrl"]; ok {
		require.Empty(t, value)
	}
}
