package httpapi

import (
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/BigBlackBlob/MusicParty/backend-go/internal/config"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/domain/account"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/media"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/platform"
	storesqlite "github.com/BigBlackBlob/MusicParty/backend-go/internal/store/sqlite"
	"github.com/go-chi/chi/v5"
)

type MediaAPI struct {
	cfg             config.Config
	accounts        *account.Service
	repository      *storesqlite.LocalTrackRepository
	library         *media.LocalLibrary
	platforms       *PlatformAPI
	proxy           media.Proxy
	cache           *media.Cache
	soundCloudCache *media.Cache
	videoCache      *media.Cache
	uploads         chan struct{}
	resolverLimiter *loginLimiter
}

func NewMediaAPI(cfg config.Config, accounts *account.Service, store *storesqlite.Store, library *media.LocalLibrary, platforms *PlatformAPI, proxyClient *http.Client, cache *media.Cache) *MediaAPI {
	return &MediaAPI{cfg: cfg, accounts: accounts, repository: storesqlite.NewLocalTrackRepository(store), library: library, platforms: platforms, proxy: media.Proxy{Client: proxyClient}, cache: cache, uploads: make(chan struct{}, 2), resolverLimiter: &loginLimiter{enabled: true, max: 30, maxTracked: 10000, window: time.Minute, block: time.Minute, items: map[string]loginAttempt{}, now: time.Now}}
}

// SetSoundCloudCache installs the session-scoped cache that holds SoundCloud
// audio. It is separate from the shared media cache, because SoundCloud only
// permits storing audio for the session that requested it.
func (api *MediaAPI) SetSoundCloudCache(cache *media.Cache) {
	api.soundCloudCache = cache
}

// SetVideoCache installs the short-lived cache for proxied video renditions
// (such as Bilibili DASH video tracks) so multi-viewer rooms share one upstream
// pull without displacing cached audio files.
func (api *MediaAPI) SetVideoCache(cache *media.Cache) {
	api.videoCache = cache
}

func (api *MediaAPI) Routes(r chi.Router) {
	r = r.With(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
			if strings.HasPrefix(request.URL.Path, "/api/local/") && (!api.cfg.LocalLibrary.Enabled || api.library == nil) {
				WriteMappedError(w, &APIError{Status: http.StatusServiceUnavailable, Message: "Local library is disabled"})
				return
			}
			next.ServeHTTP(w, request)
		})
	})
	r.Get("/api/local/tracks", Adapt(api.listLocal))
	r.Post("/api/local/tracks/upload", Adapt(api.uploadLocal))
	r.Patch("/api/local/tracks/{id}", Adapt(api.updateLocal))
	r.Delete("/api/local/tracks/{id}", Adapt(api.deleteLocal))
	r.Get("/api/local/upload-access", Adapt(api.listUploadAccess))
	r.Post("/api/local/upload-access/grant", Adapt(api.grantUploadAccess))
	r.Post("/api/local/upload-access/revoke", Adapt(api.revokeUploadAccess))
	r.Get("/api/local/media/{id}", Adapt(api.localMedia))
	r.Head("/api/local/media/{id}", Adapt(api.localMedia))
	r.Get("/api/local/cover/{id}", Adapt(api.localCover))
	r.Get("/api/netease/stream/{songId}", Adapt(api.neteaseStream))
	r.Get("/api/bilibili/stream/{bvid}", Adapt(api.bilibiliStream))
	r.Get("/api/bilibili/video/{bvid}", Adapt(api.bilibiliVideo))
	r.Head("/api/bilibili/video/{bvid}", Adapt(api.bilibiliVideo))
	r.Get("/api/youtube/stream/{videoId}", Adapt(api.youtubeStream))
	r.Get("/api/soundcloud/stream/{trackId}", Adapt(api.soundCloudStream))
	r.Get("/api/qq/stream/{songId}", Adapt(api.qqStream))
	r.Get("/api/navidrome/stream/{songId}", Adapt(api.navidromeStream))
	r.Get("/api/navidrome/cover/{coverId}", Adapt(api.navidromeCover))
	r.Get("/api/subsonic/{sourceId}/stream/{songId}", Adapt(api.subsonicStream))
	r.Get("/api/subsonic/{sourceId}/cover/{coverId}", Adapt(api.subsonicCover))
	r.Get("/api/subsonic/{roomId}/{sourceId}/stream/{songId}", Adapt(api.subsonicStream))
	r.Get("/api/subsonic/{roomId}/{sourceId}/cover/{coverId}", Adapt(api.subsonicCover))
}

func (api *MediaAPI) admin(r *http.Request) (account.Session, bool) {
	session, err := api.accounts.Resolve(r.Context(), sessionToken(r))
	return session, err == nil && session.Admin()
}

func (api *MediaAPI) canManage(r *http.Request) (account.Session, bool) {
	if session, ok := api.admin(r); ok {
		return session, true
	}
	session, err := api.accounts.Resolve(r.Context(), sessionToken(r))
	if err != nil {
		return account.Session{}, false
	}
	allowed, err := api.repository.FindAllowedUploadUsers(r.Context())
	if err != nil {
		return account.Session{}, false
	}
	_, byName := allowed[strings.ToLower(session.Username)]
	_, byID := allowed[strings.ToLower(session.PublicID)]
	return session, byName || byID
}

func (api *MediaAPI) listLocal(w http.ResponseWriter, r *http.Request) error {
	if _, ok := api.admin(r); !ok {
		return accessDenied(w)
	}
	tracks, err := api.repository.FindAll(r.Context())
	if err != nil {
		return err
	}
	writeJSON(w, tracks)
	return nil
}

func (api *MediaAPI) uploadLocal(w http.ResponseWriter, r *http.Request) error {
	session, ok := api.canManage(r)
	if !ok {
		return accessDenied(w)
	}
	select {
	case api.uploads <- struct{}{}:
		defer func() { <-api.uploads }()
	default:
		return &APIError{Status: http.StatusServiceUnavailable, Message: "Upload capacity reached"}
	}
	r.Body = http.MaxBytesReader(w, r.Body, api.cfg.LocalLibrary.MaxUploadBytes+1<<20)
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
		return badRequest("Upload exceeds configured limit")
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		return badRequest("file is required")
	}
	defer file.Close()
	track, duplicate, err := api.library.Upload(r.Context(), media.Upload{FileName: header.Filename, ContentType: header.Header.Get("Content-Type"), Title: r.FormValue("title"), Artists: r.FormValue("artists"), Album: r.FormValue("album"), UploadedBy: defaultValue(session.DisplayName, "user"), Size: header.Size, Reader: file})
	if err != nil {
		if errors.Is(err, media.ErrTranscodeQueueFull) {
			return &APIError{Status: http.StatusServiceUnavailable, Message: err.Error()}
		}
		return badRequest(err.Error())
	}
	result := map[string]any{"track": track, "duplicate": duplicate, "duplicateOf": nil}
	if duplicate {
		result["duplicateOf"] = track.ID
	}
	writeJSON(w, result)
	return nil
}

func (api *MediaAPI) updateLocal(w http.ResponseWriter, r *http.Request) error {
	var request struct {
		Title, Album *string
		Artists      []string `json:"artists"`
	}
	if err := decodeJSONBody(r, &request); err != nil {
		return badRequest("Invalid request body")
	}
	if _, ok := api.canManage(r); !ok {
		return accessDenied(w)
	}
	if request.Title != nil {
		title := strings.TrimSpace(*request.Title)
		request.Title = stringPointer(title)
	}
	track, err := api.repository.UpdateMetadata(r.Context(), chi.URLParam(r, "id"), storesqlite.LocalTrackMetadata{Title: request.Title, Artists: request.Artists, Album: request.Album}, time.Now().UnixMilli())
	if errors.Is(err, storesqlite.ErrLocalTrackGone) {
		w.WriteHeader(http.StatusNotFound)
		return nil
	}
	if err != nil {
		return err
	}
	writeJSON(w, track)
	return nil
}

func (api *MediaAPI) deleteLocal(w http.ResponseWriter, r *http.Request) error {
	if _, ok := api.canManage(r); !ok {
		return accessDenied(w)
	}
	if err := api.library.Delete(r.Context(), chi.URLParam(r, "id")); err != nil {
		if errors.Is(err, sql.ErrNoRows) || strings.Contains(err.Error(), sql.ErrNoRows.Error()) {
			w.WriteHeader(http.StatusNotFound)
			return nil
		}
		return err
	}
	writeJSON(w, map[string]string{"message": "LOCAL TRACK DELETED"})
	return nil
}

func (api *MediaAPI) listUploadAccess(w http.ResponseWriter, r *http.Request) error {
	if _, ok := api.admin(r); !ok {
		return accessDenied(w)
	}
	users, err := api.repository.FindAllowedUploadUsers(r.Context())
	if err != nil {
		return err
	}
	values := make([]string, 0, len(users))
	for user := range users {
		values = append(values, user)
	}
	writeJSON(w, values)
	return nil
}

func (api *MediaAPI) grantUploadAccess(w http.ResponseWriter, r *http.Request) error {
	return api.changeUploadAccess(w, r, true)
}
func (api *MediaAPI) revokeUploadAccess(w http.ResponseWriter, r *http.Request) error {
	return api.changeUploadAccess(w, r, false)
}
func (api *MediaAPI) changeUploadAccess(w http.ResponseWriter, r *http.Request, grant bool) error {
	var request struct{ UserName string }
	if err := decodeJSONBody(r, &request); err != nil {
		return badRequest("Invalid request body")
	}
	if _, ok := api.admin(r); !ok {
		return accessDenied(w)
	}
	name := strings.ToLower(strings.TrimSpace(request.UserName))
	if name == "" {
		return badRequest("userName is required")
	}
	var err error
	message := "LOCAL UPLOAD ACCESS REVOKED"
	if grant {
		err = api.repository.GrantUploadUser(r.Context(), name, time.Now().UnixMilli())
		message = "LOCAL UPLOAD ACCESS GRANTED"
	} else {
		err = api.repository.RevokeUploadUser(r.Context(), name)
	}
	if err != nil {
		return err
	}
	writeJSON(w, map[string]string{"message": message})
	return nil
}

func (api *MediaAPI) canRead(r *http.Request) bool {
	_, err := api.accounts.Resolve(r.Context(), sessionToken(r))
	return err == nil
}

func (api *MediaAPI) localMedia(w http.ResponseWriter, r *http.Request) error {
	return api.localFile(w, r, false)
}
func (api *MediaAPI) localCover(w http.ResponseWriter, r *http.Request) error {
	return api.localFile(w, r, true)
}
func (api *MediaAPI) localFile(w http.ResponseWriter, r *http.Request, cover bool) error {
	if !api.canRead(r) {
		w.WriteHeader(http.StatusForbidden)
		return nil
	}
	track, err := api.repository.FindByID(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return nil
	}
	if track.Status == "DELETED" {
		w.WriteHeader(http.StatusGone)
		return nil
	}
	var relative *string
	contentType := "audio/ogg"
	cache := "no-store"
	if cover {
		relative, contentType, cache = track.CoverPath, dereference(track.CoverMIMEType), "private, max-age=86400"
	} else {
		relative = track.OGGPath
	}
	if track.Status != "COMPLETED" || relative == nil {
		w.WriteHeader(http.StatusNotFound)
		return nil
	}
	path, err := media.ResolveWithin(api.library.Root(), *relative)
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return nil
	}
	if err := media.ServeFile(w, r, path, contentType, cache); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			w.WriteHeader(http.StatusNotFound)
			return nil
		}
		return err
	}
	return nil
}

func (api *MediaAPI) neteaseStream(w http.ResponseWriter, r *http.Request) error {
	return api.proxyPlatform(w, r, "netease", chi.URLParam(r, "songId"), false)
}
func (api *MediaAPI) bilibiliStream(w http.ResponseWriter, r *http.Request) error {
	return api.proxyPlatform(w, r, "bilibili", chi.URLParam(r, "bvid"), false)
}

// bilibiliVideo serves the DASH video rendition of a Bilibili video.
//
// When a dedicated short-lived video cache is configured, every room member
// shares one background download (serving the completed file or the growing
// prefix via ServePartial) instead of multiplying upstream pulls against
// Bilibili's CDN. The general audio cache is deliberately never used here so
// large video files cannot evict cached songs.
//
// The Referer must name the exact video page, because Bilibili rejects a
// request whose Referer does not match the requested video.
func (api *MediaAPI) bilibiliVideo(w http.ResponseWriter, r *http.Request) error {
	bvid := chi.URLParam(r, "bvid")
	service, ok := api.platforms.Service("bilibili")
	if !ok {
		return &APIError{Status: http.StatusServiceUnavailable, Message: "Bilibili is not available"}
	}
	resolver, ok := service.(platform.VideoStreamResolver)
	if !ok {
		return BadGateway("Platform does not expose video")
	}
	cacheKey := "bilibili-video:" + bvid
	if api.videoCache != nil {
		// 1. Completed file: serve directly from disk.
		if path, release, cached := api.videoCache.Acquire(cacheKey); cached {
			defer release()
			return media.ServeFile(w, r, path, "video/mp4", "private, max-age=1800")
		}
		// 2. An active download can serve its growing prefix or reuse its resolved URL.
		if url, headers, inflight := api.videoCache.InflightURL(cacheKey); inflight {
			if served, serveErr := api.videoCache.ServePartial(w, r, cacheKey, "video/mp4"); served {
				if serveErr != nil {
					panic(http.ErrAbortHandler)
				}
				return serveErr
			}
			status, proxyErr := api.proxy.ServeWithStatus(w, r, url, headers)
			if status == http.StatusForbidden || status == http.StatusNotFound || status == http.StatusGone {
				if invalidator, ok := service.(platform.StreamInvalidator); ok {
					invalidator.InvalidateStream(bvid)
				}
				slog.Info("bilibili video link rejected", "bvid", bvid, "status", status)
			}
			if proxyErr != nil {
				return BadGateway("Media proxy failed")
			}
			return nil
		}
	}
	target, err := resolver.VideoStreamURL(r.Context(), bvid)
	if err != nil {
		slog.Warn("bilibili video resolution failed", "bvid", bvid, "error", err)
		return &APIError{Status: http.StatusNotFound, Message: "The requested video is unavailable"}
	}
	headers := bilibiliVideoHeaders(bvid)
	if api.videoCache != nil && r.Method != http.MethodHead {
		_ = api.videoCache.Submit(cacheKey, target, headers)
	}
	status, proxyErr := api.proxy.ServeWithStatus(w, r, target, headers)
	if status == http.StatusForbidden || status == http.StatusNotFound || status == http.StatusGone {
		// The upstream link expired between the resolution and the fetch.
		// Drop the cached playurl entry so the next request resolves a fresh one.
		if invalidator, ok := service.(platform.StreamInvalidator); ok {
			invalidator.InvalidateStream(bvid)
		}
		slog.Info("bilibili video link rejected", "bvid", bvid, "status", status)
	}
	if proxyErr != nil {
		return BadGateway("Media proxy failed")
	}
	return nil
}

func bilibiliVideoHeaders(bvid string) http.Header {
	headers := http.Header{"Accept": {"*/*"}}
	headers.Set("Referer", "https://www.bilibili.com/video/"+bvid)
	headers.Set("User-Agent", "Mozilla/5.0")
	return headers
}

func (api *MediaAPI) youtubeStream(w http.ResponseWriter, r *http.Request) error {
	return api.proxyPlatform(w, r, "youtube", chi.URLParam(r, "videoId"), false)
}

// soundCloudStream serves a cached SoundCloud track from the host.
//
// SoundCloud only permits caching audio for the session that requested it, so
// this route never falls back to proxying an upstream URL. It either serves the
// session's own copy or reports that the track is not available.
func (api *MediaAPI) soundCloudStream(w http.ResponseWriter, r *http.Request) error {
	return api.soundCloudStreamFor(w, r, chi.URLParam(r, "trackId"))
}

// soundCloudStreamFor serves a cached SoundCloud track from the host.
//
// SoundCloud only permits caching audio for the session that requested it, so
// this route never falls back to proxying an upstream URL. It either serves the
// session's own copy or reports that the track is not available.
func (api *MediaAPI) soundCloudStreamFor(w http.ResponseWriter, r *http.Request, id string) error {
	source, err := api.platforms.authorizedMediaSource(r, "soundcloud")
	if err != nil {
		return err
	}
	cacheKey := platformCacheKey(source, "soundcloud", id)
	if api.soundCloudCache != nil {
		if path, release, ok := api.soundCloudCache.Acquire(cacheKey); ok {
			defer release()
			return media.ServeFile(w, r, path, "audio/mp4", "private, max-age=3600")
		}
	}
	// The track is either not cached yet or only playable through the widget.
	return &APIError{Status: http.StatusNotFound, Code: "stream-unavailable", Message: "The requested track is unavailable for streaming"}
}
func (api *MediaAPI) qqStream(w http.ResponseWriter, r *http.Request) error {
	return api.proxyPlatform(w, r, "qq", chi.URLParam(r, "songId"), false)
}
func (api *MediaAPI) navidromeStream(w http.ResponseWriter, r *http.Request) error {
	return api.proxyPlatform(w, r, "navidrome", chi.URLParam(r, "songId"), false)
}
func (api *MediaAPI) navidromeCover(w http.ResponseWriter, r *http.Request) error {
	return api.proxyPlatform(w, r, "navidrome", chi.URLParam(r, "coverId"), true)
}
func (api *MediaAPI) subsonicStream(w http.ResponseWriter, r *http.Request) error {
	roomID, err := decodedURLParam(r, "roomId")
	if err != nil {
		return err
	}
	sourceID, err := decodedURLParam(r, "sourceId")
	if err != nil {
		return err
	}
	songID, err := decodedURLParam(r, "songId")
	if err != nil {
		return err
	}
	return api.proxyPlatform(w, r, "subsonic-"+sourceID+"@"+defaultValue(roomID, "lounge"), songID, false)
}
func (api *MediaAPI) subsonicCover(w http.ResponseWriter, r *http.Request) error {
	roomID, err := decodedURLParam(r, "roomId")
	if err != nil {
		return err
	}
	sourceID, err := decodedURLParam(r, "sourceId")
	if err != nil {
		return err
	}
	coverID, err := decodedURLParam(r, "coverId")
	if err != nil {
		return err
	}
	return api.proxyPlatform(w, r, "subsonic-"+sourceID+"@"+defaultValue(roomID, "lounge"), coverID, true)
}
func (api *MediaAPI) proxyPlatform(w http.ResponseWriter, r *http.Request, name, id string, cover bool) error {
	source, err := api.platforms.authorizedMediaSource(r, name)
	if err != nil {
		return err
	}
	cacheKey := platformCacheKey(source, name, id)
	if !cover && name == "youtube" && api.cache != nil {
		if path, release, ok := api.cache.Acquire(cacheKey); ok {
			defer release()
			return media.ServeFile(w, r, path, "audio/mp4", "private, max-age=86400")
		}
	}
	if name == "youtube" {
		if retry, blocked := api.resolverLimiter.admit(ClientIP(r)); blocked {
			w.Header().Set("Retry-After", retry)
			return &APIError{Status: http.StatusTooManyRequests, Message: "Media resolution rate limit reached"}
		}
	}
	if !cover && name == "youtube" {
		// Only committed downloads are served. The room queue submits the jobs.
		w.WriteHeader(http.StatusNotFound)
		return nil
	}
	if !cover && api.cache != nil {
		// 1. Completed file: serve directly.
		if path, release, ok := api.cache.Acquire(cacheKey); ok {
			defer release()
			return media.ServeFile(w, r, path, "", "private, max-age=86400")
		}
		// 2. An active download can serve its prefix or reuse its resolved URL.
		if url, headers, inflight := api.cache.InflightURL(cacheKey); inflight {
			if served, serveErr := api.cache.ServePartial(w, r, cacheKey, ""); served {
				if serveErr != nil {
					panic(http.ErrAbortHandler)
				}
				return serveErr
			}
			status, proxyErr := api.proxy.ServeWithStatus(w, r, url, headers)
			if status == http.StatusForbidden || status == http.StatusNotFound || status == http.StatusGone {
				if invalidator, ok := source.(platform.StreamInvalidator); ok {
					invalidator.InvalidateStream(id)
				}
			}
			if proxyErr != nil {
				return BadGateway("Media proxy failed")
			}
			return nil
		}
	}
	var target string
	if cover {
		target, err = source.CoverURL(r.Context(), id)
	} else {
		target, err = source.StreamURL(r.Context(), id)
	}
	var streamErr *platform.StreamResolutionError
	if errors.As(err, &streamErr) {
		code, message := "stream-unavailable", "The requested track is unavailable for streaming"
		if streamErr.Kind == platform.StreamTrialOnly {
			code, message = "stream-trial-only", "Only a preview is available for this track"
		}
		slog.Warn("platform stream resolution rejected", "platform", name, "id", id, "reason", streamErr.Reason, "code", code)
		return &APIError{Status: http.StatusUnprocessableEntity, Code: code, Message: message}
	}
	if err != nil || target == "" {
		w.WriteHeader(http.StatusNotFound)
		return nil
	}
	headers := http.Header{"Accept": {"application/octet-stream"}}
	if name == "netease" {
		headers.Set("Referer", "https://music.163.com/")
		headers.Set("User-Agent", "Mozilla/5.0")
	}
	if name == "bilibili" {
		headers.Set("Referer", "https://www.bilibili.com/video/"+id)
		headers.Set("User-Agent", "Mozilla/5.0")
	}
	if !cover && api.cache != nil {
		if cacheable, ok := source.(platform.StreamCacheable); !ok || cacheable.StreamCacheable() {
			_ = api.cache.Submit(cacheKey, target, headers)
		}
	}
	if cover {
		w.Header().Set("Cache-Control", "private, max-age=86400")
	}
	status, proxyErr := api.proxy.ServeWithStatus(w, r, target, headers)
	if !cover && (status == http.StatusForbidden || status == http.StatusNotFound || status == http.StatusGone) {
		if invalidator, ok := source.(platform.StreamInvalidator); ok {
			invalidator.InvalidateStream(id)
		}
	}
	if proxyErr != nil {
		return BadGateway("Media proxy failed")
	}
	return nil
}

func dereference(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}
