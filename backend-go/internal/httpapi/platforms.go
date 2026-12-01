package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/BigBlackBlob/MusicParty/backend-go/internal/config"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/domain/account"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/media"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/platform"
	"github.com/go-chi/chi/v5"
	"golang.org/x/sync/singleflight"
)

type PlatformAPI struct {
	cfg        config.Config
	mu         sync.RWMutex
	services   map[string]platform.Service
	access     map[string]func(context.Context, string) bool
	coverSlots chan struct{}

	accounts     *account.Service
	coverClient  *http.Client
	colorsMu     sync.Mutex
	colors       map[string]cachedCoverColor
	colorFlights singleflight.Group
	// soundCloudCache holds the session-scoped SoundCloud audio. SoundCloud
	// only permits storing audio for the session that requested it, so this
	// cache is short-lived and separate from the general-purpose one.
	soundCloudMu    sync.RWMutex
	soundCloudCache *media.Cache
}

// decodedURLParam restores the complete value emitted by encodeURIComponent.
// chi deliberately keeps escaped path bytes in URLParam so encoded slashes do
// not change routing; application identifiers still need their decoded form.
func decodedURLParam(r *http.Request, name string) (string, error) {
	value, err := url.PathUnescape(chi.URLParam(r, name))
	if err != nil {
		// net/http may already have consumed part of an escape sequence. In
		// that case retain the literal value instead of rejecting identifiers
		// that legitimately contain a percent sign.
		return chi.URLParam(r, name), nil
	}
	return value, nil
}

func NewPlatformAPI(cfg config.Config, services ...platform.Service) (api *PlatformAPI) {
	defer func() {
		api.coverClient = newCoverClient()
		api.colors = make(map[string]cachedCoverColor)
	}()
	m := make(map[string]platform.Service, len(services))
	for _, service := range services {
		if service != nil {
			m[service.Name()] = service
		}
	}
	return &PlatformAPI{cfg: cfg, services: m, access: map[string]func(context.Context, string) bool{}, coverSlots: make(chan struct{}, 2)}
}

// SetAccounts configures session authentication for cover-color requests.
func (api *PlatformAPI) SetAccounts(accounts *account.Service) {
	api.mu.Lock()
	defer api.mu.Unlock()
	api.accounts = accounts
}

// PlatformAccess builds the same allowlist policy for startup configuration and live updates.
func PlatformAccess(accounts *account.Service, rawAllowed string) func(context.Context, string) bool {
	allowed := make(map[string]struct{})
	for _, value := range strings.Split(rawAllowed, ",") {
		if normalized := strings.ToLower(strings.TrimSpace(value)); normalized != "" {
			allowed[normalized] = struct{}{}
		}
	}
	return func(ctx context.Context, token string) bool {
		if accounts == nil || len(allowed) == 0 {
			return false
		}
		session, err := accounts.Resolve(ctx, token)
		if err != nil {
			return false
		}
		if _, ok := allowed["*"]; ok {
			return true
		}
		_, byID := allowed[strings.ToLower(session.PublicID)]
		_, byName := allowed[strings.ToLower(session.Username)]
		return byID || byName
	}
}

// PlatformAllowed snapshots the policy under the lock, then evaluates it without holding the lock.
func (api *PlatformAPI) PlatformAllowed(ctx context.Context, name, token string) bool {
	api.mu.RLock()
	check := api.access[name]
	api.mu.RUnlock()
	return check == nil || check(ctx, token)
}

func (api *PlatformAPI) SetAccess(platformName string, check func(context.Context, string) bool) {
	api.mu.Lock()
	defer api.mu.Unlock()
	if check != nil {
		api.access[platformName] = check
	}
}
func (api *PlatformAPI) Register(service platform.Service) {
	api.mu.Lock()
	defer api.mu.Unlock()
	if service != nil {
		api.services[service.Name()] = service
	}
}
func (api *PlatformAPI) Unregister(name string) {
	api.mu.Lock()
	delete(api.services, name)
	delete(api.access, name)
	api.mu.Unlock()
}
func (api *PlatformAPI) Service(name string) (platform.Service, bool) {
	api.mu.RLock()
	service := api.services[name]
	api.mu.RUnlock()
	return service, service != nil && service.Available()
}

// authorizedMediaSource snapshots a service and its policy together, then runs
// the policy without holding the registry lock across account/database work.
func (api *PlatformAPI) authorizedMediaSource(r *http.Request, name string) (platform.MediaSource, error) {
	return api.MediaSourceFor(r.Context(), name, sessionToken(r))
}

// MediaSourceFor resolves and authorizes a platform media source without requiring
// an HTTP request, so the room runtime can use it for pre-resolution at track change.
func (api *PlatformAPI) MediaSourceFor(ctx context.Context, name, token string) (platform.MediaSource, error) {
	api.mu.RLock()
	service, check := api.services[name], api.access[name]
	api.mu.RUnlock()
	if service == nil || !service.Available() || (check != nil && !check(ctx, token)) {
		return nil, &APIError{Status: http.StatusForbidden, Message: "Forbidden"}
	}
	source, ok := service.(platform.MediaSource)
	if !ok {
		return nil, BadGateway("Platform does not expose media")
	}
	return source, nil
}

// PreResolveMedia submits a best-effort cache job for a queued track. It shares
// the same resolver, cache key, and upstream headers as the serving path.
//
// The SoundCloud cache is separate, because SoundCloud only permits storing
// audio for the session that requested it. Such a track must never reach the
// general-purpose cache, which keeps files beyond a single session, so the
// routing happens here instead of at every call site.
func (api *PlatformAPI) PreResolveMedia(ctx context.Context, music platform.Music, cache *media.Cache) {
	if music.Platform == "soundcloud" {
		api.soundCloudMu.RLock()
		sessionCache := api.soundCloudCache
		api.soundCloudMu.RUnlock()
		if sessionCache == nil {
			return
		}
		cache = sessionCache
	}
	if cache == nil || music.Platform == "local" || music.ID == "" {
		return
	}
	source, err := api.MediaSourceFor(ctx, music.Platform, "")
	if err != nil {
		return
	}
	key := platformCacheKey(source, music.Platform, music.ID)
	if music.Platform == "youtube" || music.Platform == "soundcloud" {
		if downloader, ok := source.(interface {
			Download(context.Context, string, string, int64) error
		}); ok {
			_ = cache.SubmitGenerated(key, func(jobCtx context.Context, path string, maxBytes int64) error {
				return downloader.Download(jobCtx, music.ID, path, maxBytes)
			})
		}
		return
	}
	target, err := source.StreamURL(ctx, music.ID)
	if err != nil || target == "" {
		return
	}
	headers := http.Header{"Accept": {"application/octet-stream"}}
	if music.Platform == "netease" {
		headers.Set("Referer", "https://music.163.com/")
		headers.Set("User-Agent", "Mozilla/5.0")
	}
	if music.Platform == "bilibili" {
		headers.Set("Referer", "https://www.bilibili.com/video/"+music.ID)
		headers.Set("User-Agent", "Mozilla/5.0")
	}
	if cacheable, ok := source.(platform.StreamCacheable); !ok || cacheable.StreamCacheable() {
		_ = cache.Submit(key, target, headers)
	}
}

// PreResolveBilibiliVideo warms the short-lived video cache for an upcoming
// Bilibili track queued with video intent so room members hit disk instead of
// contending on Bilibili's CDN when playback starts.
func (api *PlatformAPI) PreResolveBilibiliVideo(ctx context.Context, bvid string, cache *media.Cache) {
	if cache == nil || bvid == "" {
		return
	}
	service, ok := api.Service("bilibili")
	if !ok {
		return
	}
	resolver, ok := service.(platform.VideoStreamResolver)
	if !ok {
		return
	}
	cacheKey := "bilibili-video:" + bvid
	if cache.Has(cacheKey) || cache.IsInflight(cacheKey) {
		return
	}
	target, err := resolver.VideoStreamURL(ctx, bvid)
	if err != nil || target == "" {
		return
	}
	_ = cache.Submit(cacheKey, target, bilibiliVideoHeaders(bvid))
}

// YouTubeCached checks the same completed-file key used by the stream route.
func (api *PlatformAPI) YouTubeCached(videoID string, cache *media.Cache) bool {
	if cache == nil {
		return false
	}
	source, ok := api.Service("youtube")
	return ok && cache.Has(platformCacheKey(source, "youtube", videoID))
}

// SoundCloudCached checks the same completed-file key used by the stream route.
func (api *PlatformAPI) SoundCloudCached(trackID string, cache *media.Cache) bool {
	if cache == nil {
		return false
	}
	source, ok := api.Service("soundcloud")
	return ok && cache.Has(platformCacheKey(source, "soundcloud", trackID))
}

// SetSoundCloudCache installs the session-scoped SoundCloud audio cache.
// It must be configured before rooms are loaded, so every SoundCloud download
// lands in the short-lived cache instead of the general-purpose one.
func (api *PlatformAPI) SetSoundCloudCache(cache *media.Cache) {
	api.soundCloudMu.Lock()
	defer api.soundCloudMu.Unlock()
	api.soundCloudCache = cache
}

// SoundCloudCache returns the session-scoped SoundCloud audio cache.
func (api *PlatformAPI) SoundCloudCache() *media.Cache {
	api.soundCloudMu.RLock()
	defer api.soundCloudMu.RUnlock()
	return api.soundCloudCache
}
func (api *PlatformAPI) SupportsCredentialUpdate(name string) bool {
	api.mu.RLock()
	service := api.services[name]
	api.mu.RUnlock()
	_, ok := service.(platform.CredentialUpdater)
	return ok
}
func (api *PlatformAPI) UpdateCredential(name, credential string) error {
	api.mu.RLock()
	service := api.services[name]
	api.mu.RUnlock()
	updater, ok := service.(platform.CredentialUpdater)
	if !ok {
		return fmt.Errorf("platform credential updates are not supported")
	}
	updater.UpdateCredential(credential)
	return nil
}

// A source snapshot owns its namespace, so an old in-flight request can only
// populate that source's cache even if the registry changes before it completes.
func platformCacheKey(source any, name, id string) string {
	if scoped, ok := source.(interface{ CacheNamespace() string }); ok {
		return name + ":" + scoped.CacheNamespace() + ":" + id
	}
	return name + ":" + id
}

// VerifyStream checks media resolution without fetching audio. Room verification has
// no user session, just like pre-resolution. Token-restricted sources remain
// unconfirmed when their access policy rejects the empty session token.
func (api *PlatformAPI) VerifyStream(ctx context.Context, platformName, musicID string) error {
	source, err := api.MediaSourceFor(ctx, platformName, "")
	if err != nil {
		return err
	}
	_, err = source.StreamURL(ctx, musicID)
	return err
}

func (api *PlatformAPI) ResolvePlayable(ctx context.Context, platformName, musicID, sessionToken string) (platform.PlayableMusic, error) {
	service, err := api.authorizedPlatform(ctx, platformName, sessionToken)
	if err != nil {
		return platform.PlayableMusic{}, err
	}
	resolver, ok := service.(platform.PlayableResolver)
	if !ok {
		return platform.PlayableMusic{}, fmt.Errorf("platform %s does not resolve playable tracks", platformName)
	}
	return resolver.ResolvePlayable(ctx, musicID)
}

func (api *PlatformAPI) Routes(r chi.Router) {
	r.Get("/api/config", api.config)
	r.Get("/api/platforms", api.platforms)
	r.Get("/api/search/{platform}/{keyword}", Adapt(api.search))
	r.Get("/api/user/playlists/{platform}/{userId}", Adapt(api.userPlaylists))
	r.Get("/api/playlist/songs/{platform}/{playlistId}", Adapt(api.playlistSongs))
	r.Get("/api/album/search/{platform}", Adapt(api.searchAlbums))
	r.Get("/api/album/songs/{platform}/{albumId}", Adapt(api.albumSongs))
	r.Get("/api/user/search/{platform}/{keyword}", Adapt(api.searchUsers))
	r.Get("/api/music/lyric/{platform}/{musicId}", Adapt(api.lyric))
	r.Get("/api/music/lyric-detail/{platform}/{musicId}", Adapt(api.lyricDetail))
	r.With(api.requireCoverSession).Get("/api/theme/extract-cover-color", Adapt(api.coverColor))
}
func (api *PlatformAPI) config(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, map[string]string{"authorName": api.cfg.Application.AuthorName, "backWords": api.cfg.Application.BackWords})
}

// albumSearchSupported answers "does this provider have albums at all" in one place, so the web
// list and the desktop capabilities cannot drift apart. It mirrors what the providers do: netease
// and the subsonic family issue a real upstream call. Other providers return an empty page.
func albumSearchSupported(name string) bool {
	return name == "netease" || name == NavidromePlatformID || strings.HasPrefix(name, "subsonic-")
}

func (api *PlatformAPI) platforms(w http.ResponseWriter, r *http.Request) {
	type item struct {
		ID                  string `json:"id"`
		Label               string `json:"label"`
		SupportsAlbumSearch bool   `json:"supportsAlbumSearch"`
		Subsonic            bool   `json:"subsonic"`
	}
	api.mu.RLock()
	services := make(map[string]platform.Service, len(api.services))
	for name, service := range api.services {
		services[name] = service
	}
	api.mu.RUnlock()
	var out []item
	for _, name := range []string{"netease", "bilibili", "youtube", "soundcloud", "qq", "local"} {
		if service := services[name]; service != nil && service.Available() {
			if !api.PlatformAllowed(r.Context(), name, sessionToken(r)) {
				continue
			}
			out = append(out, item{name, name, albumSearchSupported(name), false})
		}
	}
	// The built-in Navidrome source is published for every room, so it is
	// listed separately from the room-scoped Subsonic sources below.
	if service := services[NavidromePlatformID]; service != nil && service.Available() {
		if api.PlatformAllowed(r.Context(), NavidromePlatformID, sessionToken(r)) {
			label := NavidromePlatformID
			if labeled, ok := service.(interface{ Label() string }); ok {
				label = labeled.Label()
			}
			out = append(out, item{NavidromePlatformID, label, true, true})
		}
	}
	roomID := defaultValue(r.URL.Query().Get("roomId"), "lounge")
	names := make([]string, 0, len(services))
	for name := range services {
		if strings.HasPrefix(name, "subsonic-") {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	for _, name := range names {
		service := services[name]
		roomAware, ok := service.(interface{ RoomID() string })
		if ok && roomAware.RoomID() != roomID {
			continue
		}
		if !service.Available() {
			continue
		}
		if !api.PlatformAllowed(r.Context(), name, sessionToken(r)) {
			continue
		}
		label := name
		if labeled, ok := service.(interface{ Label() string }); ok {
			label = labeled.Label()
		}
		out = append(out, item{name, label, albumSearchSupported(name), true})
	}
	writeJSON(w, out)
}
func (api *PlatformAPI) authorizedService(r *http.Request) (platform.Service, error) {
	name, err := decodedURLParam(r, "platform")
	if err != nil {
		return nil, err
	}
	return api.authorizedPlatform(r.Context(), name, sessionToken(r))
}

func (api *PlatformAPI) authorizedPlatform(ctx context.Context, name, token string) (platform.Service, error) {
	api.mu.RLock()
	service, check := api.services[name], api.access[name]
	api.mu.RUnlock()
	if service == nil || !service.Available() {
		return nil, &APIError{Status: http.StatusInternalServerError, Message: "Platform not supported: " + name}
	}
	if check != nil && !check(ctx, token) {
		return nil, &APIError{Status: http.StatusForbidden, Message: "Forbidden"}
	}
	return service, nil
}
func queryPage(r *http.Request, maxLimit int) (int, int, error) {
	offset, err := strconv.Atoi(defaultValue(r.URL.Query().Get("offset"), "0"))
	if err != nil {
		return 0, 0, badRequest("Invalid pagination parameters")
	}
	limit, err := strconv.Atoi(defaultValue(r.URL.Query().Get("limit"), "20"))
	if err != nil || platform.ValidatePage(offset, limit, maxLimit) != nil {
		return 0, 0, badRequest("Invalid pagination parameters")
	}
	return offset, limit, nil
}
func (api *PlatformAPI) search(w http.ResponseWriter, r *http.Request) error {
	keyword, err := decodedURLParam(r, "keyword")
	if err != nil {
		return err
	}
	offset, limit, err := queryPage(r, platform.MaxSearchLimit)
	if err != nil {
		return err
	}
	if err := platform.ValidateKeyword(keyword); err != nil {
		return mapPlatformError(err)
	}
	service, err := api.authorizedService(r)
	if err != nil {
		return err
	}
	result, err := service.Search(r.Context(), keyword, offset, limit)
	if err != nil && chi.URLParam(r, "platform") == "netease" {
		return mapNeteaseError(err)
	}
	return writePlatformResult(w, result, err)
}
func (api *PlatformAPI) userPlaylists(w http.ResponseWriter, r *http.Request) error {
	userID, err := decodedURLParam(r, "userId")
	if err != nil {
		return err
	}
	service, err := api.authorizedService(r)
	if err != nil {
		return err
	}
	v, err := service.UserPlaylists(r.Context(), userID)
	return writePlatformResult(w, v, err)
}
func (api *PlatformAPI) playlistSongs(w http.ResponseWriter, r *http.Request) error {
	playlistID, err := decodedURLParam(r, "playlistId")
	if err != nil {
		return err
	}
	offset, limit, err := queryPage(r, platform.MaxPlaylistLimit)
	if err != nil {
		return err
	}
	service, err := api.authorizedService(r)
	if err != nil {
		return err
	}
	v, err := service.PlaylistSongs(r.Context(), playlistID, offset, limit)
	if err != nil && chi.URLParam(r, "platform") == "netease" {
		return mapNeteaseError(err)
	}
	return writePlatformResult(w, v, err)
}
func (api *PlatformAPI) searchAlbums(w http.ResponseWriter, r *http.Request) error {
	if err := platform.ValidateKeyword(r.URL.Query().Get("keyword")); err != nil {
		return mapPlatformError(err)
	}
	service, err := api.authorizedService(r)
	if err != nil {
		return err
	}
	// The web contract stays a bare album array with the upstream's own page size; only the
	// desktop route asks for a page and a total.
	v, err := service.SearchAlbums(r.Context(), r.URL.Query().Get("keyword"), 0, 0)
	return writePlatformResult(w, v.Items, err)
}
func (api *PlatformAPI) albumSongs(w http.ResponseWriter, r *http.Request) error {
	albumID, err := decodedURLParam(r, "albumId")
	if err != nil {
		return err
	}
	service, err := api.authorizedService(r)
	if err != nil {
		return err
	}
	v, err := service.AlbumSongs(r.Context(), albumID)
	return writePlatformResult(w, v, err)
}
func (api *PlatformAPI) searchUsers(w http.ResponseWriter, r *http.Request) error {
	keyword, err := decodedURLParam(r, "keyword")
	if err != nil {
		return err
	}
	if err := platform.ValidateKeyword(keyword); err != nil {
		return mapPlatformError(err)
	}
	service, err := api.authorizedService(r)
	if err != nil {
		return err
	}
	v, err := service.SearchUsers(r.Context(), keyword)
	return writePlatformResult(w, v, err)
}
func (api *PlatformAPI) lyric(w http.ResponseWriter, r *http.Request) error {
	service, err := api.authorizedService(r)
	if err != nil {
		return err
	}
	musicID, err := decodedURLParam(r, "musicId")
	if err != nil {
		return err
	}
	v, err := service.Lyric(r.Context(), musicID)
	if err != nil {
		return mapPlatformError(err)
	}
	w.Header().Set("Content-Type", "text/plain;charset=UTF-8")
	_, err = w.Write([]byte(v.Lyric))
	return err
}
func (api *PlatformAPI) lyricDetail(w http.ResponseWriter, r *http.Request) error {
	service, err := api.authorizedService(r)
	if err != nil {
		return err
	}
	musicID, err := decodedURLParam(r, "musicId")
	if err != nil {
		return err
	}
	v, err := service.Lyric(r.Context(), musicID)
	return writePlatformResult(w, v, err)
}
func (api *PlatformAPI) coverColor(w http.ResponseWriter, r *http.Request) error {
	target, upstreamErr := upstreamCoverURL(r.URL.Query().Get("url"))
	if upstreamErr == nil {
		value, err := api.upstreamColor(r.Context(), target)
		if err != nil {
			return err
		}
		writeJSON(w, value)
		return nil
	}
	name, id, err := proxiedCover(r.URL.Query().Get("url"))
	if err != nil {
		return badRequest("Only proxied or allowlisted cover URLs are supported")
	}
	source, err := api.authorizedMediaSource(r, name)
	if err != nil {
		return err
	}
	select {
	case api.coverSlots <- struct{}{}:
		defer func() { <-api.coverSlots }()
	default:
		return &APIError{Status: http.StatusServiceUnavailable, Message: "Cover processing capacity reached"}
	}
	target, err = source.CoverURL(r.Context(), id)
	if err != nil || target == "" {
		return BadGateway("Cover source unavailable")
	}
	// Configured media sources retain their existing network and access policy.
	value, err := api.readCoverColor(r.Context(), target, &http.Client{Timeout: 5 * time.Second, CheckRedirect: noCoverRedirect})
	if err != nil {
		return err
	}
	writeJSON(w, value)
	return nil
}

// proxiedCover accepts only concrete proxy routes. Queries, absolute URLs and
// path traversal never become upstream targets; providers construct those URLs.
func proxiedCover(raw string) (string, string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.IsAbs() || u.Host != "" || u.RawQuery != "" || u.Fragment != "" {
		return "", "", errors.New("invalid cover path")
	}
	parts := strings.Split(u.Path, "/")
	for _, part := range parts[1:] {
		if part == "" || part == "." || part == ".." || strings.ContainsAny(part, "\\\x00\r\n") {
			return "", "", errors.New("invalid cover path segment")
		}
	}
	if len(parts) == 5 && parts[0] == "" && parts[1] == "api" && parts[2] == "navidrome" && parts[3] == "cover" {
		return "navidrome", parts[4], nil
	}
	if len(parts) == 6 && parts[0] == "" && parts[1] == "api" && parts[2] == "subsonic" && parts[4] == "cover" {
		return "subsonic-" + parts[3] + "@lounge", parts[5], nil
	}
	if len(parts) == 7 && parts[0] == "" && parts[1] == "api" && parts[2] == "subsonic" && parts[5] == "cover" {
		return "subsonic-" + parts[4] + "@" + parts[3], parts[6], nil
	}
	return "", "", errors.New("unsupported cover path")
}
func writePlatformResult(w http.ResponseWriter, value any, err error) error {
	if err != nil {
		return mapPlatformError(err)
	}
	writeJSON(w, value)
	return nil
}
func mapPlatformError(err error) error {
	var input *platform.InputError
	if errors.As(err, &input) {
		return badRequest(input.Message)
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return &APIError{Status: http.StatusGatewayTimeout, Message: "Upstream request timed out"}
	}
	return BadGateway("Upstream API request failed")
}

func mapNeteaseError(err error) error {
	var credentialErr *platform.CredentialNotConfiguredError
	if errors.As(err, &credentialErr) {
		return BadGateway("尚未配置网易云 Cookie，请联系管理员设置")
	}

	var upstream *platform.UpstreamError
	if errors.As(err, &upstream) {
		switch {
		case upstream.Status == http.StatusUnauthorized || upstream.Status == http.StatusForbidden:
			return BadGateway("网易云 Cookie 无效或已过期，请在管理员设置中更新")
		case upstream.Status == 0:
			return BadGateway("网易云 API 服务不可达，请检查管理员平台配置")
		case upstream.Status >= http.StatusInternalServerError:
			return BadGateway("网易云 API 服务异常，请稍后重试")
		}
	}

	return mapPlatformError(err)
}
func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}
func defaultValue(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

// DecodeConfig checks allocation size before the image decoder allocates pixels.
func decodeBoundedCover(encoded []byte) (image.Image, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(encoded))
	if err != nil {
		return nil, err
	}
	const maxPixels = 4 * 1024 * 1024
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 4096 || cfg.Height > 4096 || cfg.Width > maxPixels/cfg.Height {
		return nil, errors.New("cover image dimensions exceed limit")
	}
	decoded, _, err := image.Decode(bytes.NewReader(encoded))
	return decoded, err
}
