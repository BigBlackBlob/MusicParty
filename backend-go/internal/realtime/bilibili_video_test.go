package realtime

import (
	"context"
	"testing"
	"time"

	"github.com/BigBlackBlob/MusicParty/backend-go/internal/domain/account"
	storesqlite "github.com/BigBlackBlob/MusicParty/backend-go/internal/store/sqlite"
	"github.com/stretchr/testify/require"
)

func TestBilibiliVideoPreferenceSelectsTheNativeVideoEngine(t *testing.T) {
	manager := NewManager(realtimeStore(t), 10, time.Second, time.Hour, nil)
	t.Cleanup(manager.Close)
	room, err := manager.Room(context.Background(), "lounge")
	require.NoError(t, err)

	track := room.startingMusic(storesqlite.Music{
		ID: "BV1abC23dEF4", Platform: "bilibili",
		PreferredStream: "video",
	})
	require.Equal(t, "native-video", track.PlayerType)
	// The picture rides in its own field, because the Bilibili video track
	// carries no sound and the audio track keeps playing underneath it.
	require.Equal(t, "/api/bilibili/video/BV1abC23dEF4", track.VideoURL)
	require.Equal(t, "/api/bilibili/stream/BV1abC23dEF4", track.URL)
	require.Empty(t, track.EmbedID)
}

func TestBilibiliAudioPreferenceKeepsTheNativeAudioEngine(t *testing.T) {
	manager := NewManager(realtimeStore(t), 10, time.Second, time.Hour, nil)
	t.Cleanup(manager.Close)
	room, err := manager.Room(context.Background(), "lounge")
	require.NoError(t, err)

	track := room.startingMusic(storesqlite.Music{
		ID: "BV1abC23dEF4", Platform: "bilibili",
		PreferredStream: "audio",
	})
	require.Empty(t, track.PlayerType)
	require.Empty(t, track.VideoURL)
	require.Equal(t, "/api/bilibili/stream/BV1abC23dEF4", track.URL)
}

func TestBilibiliWithoutAPreferenceKeepsTheNativeAudioEngine(t *testing.T) {
	manager := NewManager(realtimeStore(t), 10, time.Second, time.Hour, nil)
	t.Cleanup(manager.Close)
	room, err := manager.Room(context.Background(), "lounge")
	require.NoError(t, err)

	track := room.startingMusic(storesqlite.Music{ID: "BV1abC23dEF4", Platform: "bilibili"})
	require.Empty(t, track.PlayerType)
	require.Empty(t, track.VideoURL)
	require.Equal(t, "/api/bilibili/stream/BV1abC23dEF4", track.URL)
}

func TestBilibiliVideoTrackSurvivesTheRoomSnapshot(t *testing.T) {
	manager := NewManager(realtimeStore(t), 10, time.Second, time.Hour, nil)
	t.Cleanup(manager.Close)
	room, err := manager.Room(context.Background(), "lounge")
	require.NoError(t, err)

	user := account.Session{PublicID: "user"}
	_, err = room.Enqueue(context.Background(), user, storesqlite.Music{
		ID: "BV1abC23dEF4", Platform: "bilibili",
		PreferredStream: "video", Duration: 60000,
	}, "bilibili-video")
	require.NoError(t, err)

	snapshot, err := room.Snapshot(context.Background())
	require.NoError(t, err)
	track := snapshot["nowPlaying"].(map[string]any)["music"].(*storesqlite.PlayableMusic)
	require.Equal(t, "native-video", track.PlayerType)
	require.Equal(t, "/api/bilibili/video/BV1abC23dEF4", track.VideoURL)
	require.Equal(t, "/api/bilibili/stream/BV1abC23dEF4", track.URL)
	require.Equal(t, "bilibili", track.Platform)
}
