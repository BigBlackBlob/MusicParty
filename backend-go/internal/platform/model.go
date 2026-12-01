package platform

import "context"

type Music struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Artists  []string `json:"artists"`
	Duration int64    `json:"duration"`
	Platform string   `json:"platform"`
	CoverURL string   `json:"coverUrl"`
}

// PlayableMusic is the canonical queue payload resolved from a platform ID.
// URL always points at a MusicParty proxy rather than an upstream credentialed URL.
type PlayableMusic struct {
	Music
	URL string
	// PlayerType distinguishes native audio from embed players.
	// Empty string means native audio (backward-compatible default).
	// Valid values: "audio", "youtube-embed", "soundcloud-widget", "video-embed", "native-video", "mkv-video"
	PlayerType string `json:"playerType,omitempty"`
	// EmbedID is the platform-native video/track ID used to construct the embed.
	// Only set when PlayerType is an embed player.
	EmbedID string `json:"embedId,omitempty"`
}

type PlayableResolver interface {
	ResolvePlayable(context.Context, string) (PlayableMusic, error)
}

type Playlist struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	CoverImgURL string `json:"coverImgUrl"`
	TrackCount  int    `json:"trackCount"`
	Platform    string `json:"platform"`
}

type Album struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	ArtistName string `json:"artistName"`
	CoverURL   string `json:"coverUrl"`
	TrackCount int    `json:"trackCount"`
	Platform   string `json:"platform"`
}

type User struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatarUrl"`
	Platform  string `json:"platform"`
}

type Lyric struct {
	Lyric           string `json:"lyric"`
	TranslatedLyric string `json:"translatedLyric"`
	RomanizedLyric  string `json:"romanizedLyric"`
	WordLyric       string `json:"wordLyric,omitempty"`           // 原始 YRC 文本（逐字）
	WordTranslated  string `json:"wordTranslatedLyric,omitempty"` // 逐字译文（ytlrc）
	WordRomanized   string `json:"wordRomanizedLyric,omitempty"`  // 逐字罗马音（yromalrc）
}

// AlbumSearchResult is one page of album search plus what the platform chose to say about the
// whole result set. Total is the number of matching albums when the upstream reports one and 0
// when it does not, so callers must treat 0 as "unknown" rather than "nothing left".
type AlbumSearchResult struct {
	Items []Album `json:"items"`
	Total int     `json:"total"`
}

type Service interface {
	Name() string
	Available() bool
	Search(context.Context, string, int, int) ([]Music, error)
	UserPlaylists(context.Context, string) ([]Playlist, error)
	PlaylistSongs(context.Context, string, int, int) ([]Music, error)
	SearchAlbums(context.Context, string, int, int) (AlbumSearchResult, error)
	AlbumSongs(context.Context, string) ([]Music, error)
	SearchUsers(context.Context, string) ([]User, error)
	Lyric(context.Context, string) (Lyric, error)
}

// CredentialUpdater allows an authenticated administrator to replace an
// upstream platform credential without restarting the service.
type CredentialUpdater interface {
	UpdateCredential(string)
}

// MediaSource exposes authenticated upstream URLs to the streaming proxy.
type MediaSource interface {
	StreamURL(context.Context, string) (string, error)
	CoverURL(context.Context, string) (string, error)
}

// VideoStreamResolver is implemented by a MediaSource whose platform carries
// a separate video rendition, such as Bilibili's DASH video track.
//
// The resolved URL is short-lived and platform protected, so the caller must
// proxy it instead of handing it to the browser.
type VideoStreamResolver interface {
	VideoStreamURL(context.Context, string) (string, error)
}

// StreamCacheable is implemented by MediaSource when its resolved URLs are
// stable enough to cache. Sources that return short-lived signed URLs must
// NOT implement this interface - the proxy will skip cache.Submit for them.
type StreamCacheable interface {
	StreamCacheable() bool
}

type Unsupported struct{ Platform string }

func (u Unsupported) Name() string                                            { return u.Platform }
func (Unsupported) Available() bool                                           { return true }
func (Unsupported) Search(context.Context, string, int, int) ([]Music, error) { return []Music{}, nil }
func (Unsupported) UserPlaylists(context.Context, string) ([]Playlist, error) {
	return []Playlist{}, nil
}
func (Unsupported) PlaylistSongs(context.Context, string, int, int) ([]Music, error) {
	return []Music{}, nil
}
func (Unsupported) SearchAlbums(context.Context, string) ([]Album, error) { return []Album{}, nil }
func (Unsupported) AlbumSongs(context.Context, string) ([]Music, error)   { return []Music{}, nil }
func (Unsupported) SearchUsers(context.Context, string) ([]User, error)   { return []User{}, nil }
func (Unsupported) Lyric(context.Context, string) (Lyric, error)          { return Lyric{}, nil }
