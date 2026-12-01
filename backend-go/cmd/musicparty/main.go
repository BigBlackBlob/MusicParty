package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/BigBlackBlob/MusicParty/backend-go/internal/config"
	accountdomain "github.com/BigBlackBlob/MusicParty/backend-go/internal/domain/account"
	mediasource "github.com/BigBlackBlob/MusicParty/backend-go/internal/domain/media"
	roomdomain "github.com/BigBlackBlob/MusicParty/backend-go/internal/domain/room"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/httpapi"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/media"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/observability"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/platform"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/platform/bilibili"
	localplatform "github.com/BigBlackBlob/MusicParty/backend-go/internal/platform/local"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/platform/netease"
	qqplatform "github.com/BigBlackBlob/MusicParty/backend-go/internal/platform/qq"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/platform/soundcloud"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/platform/youtube"
	"github.com/BigBlackBlob/MusicParty/backend-go/internal/realtime"
	securitycompat "github.com/BigBlackBlob/MusicParty/backend-go/internal/security"
	storesqlite "github.com/BigBlackBlob/MusicParty/backend-go/internal/store/sqlite"
	wsruntime "github.com/BigBlackBlob/MusicParty/backend-go/internal/ws"
)

const (
	// localTrackRemovalReloadTimeout bounds how long a deleted track may keep living in a room
	// runtime before the reload is abandoned and logged.
	localTrackRemovalReloadTimeout = 5 * time.Second

	proxyMaxIdleConnections        = 64
	proxyMaxIdleConnectionsPerHost = 16
	proxyIdleConnectionTimeout     = 90 * time.Second
	proxyResponseHeaderTimeout     = 15 * time.Second
)

func main() {
	if err := run(); err != nil {
		slog.Error("musicparty stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	applicationContext, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cfg, err := config.Load(os.LookupEnv)
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: parseLogLevel(cfg.Application.LogLevel)}))
	slog.SetDefault(logger)

	health := observability.NewHealth()
	metrics := observability.NewMetrics()
	databaseStore, err := openDatabase(applicationContext, cfg)
	if err != nil {
		return err
	}
	if databaseStore != nil {
		defer func() {
			if closeErr := databaseStore.Close(); closeErr != nil {
				logger.Error("close SQLite storage", "error", closeErr)
			}
		}()
	}
	neteaseCookie, bilibiliCookie, soundcloudToken, qqCookie, err := loadPlatformSettings(applicationContext, cfg, databaseStore)
	if err != nil {
		return err
	}
	platformClient := platform.NewClient(15 * time.Second)
	soundcloudService := soundcloud.New(platformClient, cfg.Platforms.SoundCloud.Enabled, cfg.Platforms.SoundCloud.ClientID, cfg.Platforms.SoundCloud.ClientSecret)
	soundcloudService.UpdateCredential(soundcloudToken)
	// SoundCloud audio is fetched with yt-dlp and joined into one seekable file
	// with ffmpeg. Neither tool needs a SoundCloud credential.
	soundcloudService.SetDownloadTools(cfg.Platforms.SoundCloud.YTDLPPath, cfg.Platforms.SoundCloud.FFmpegPath)
	qqService := qqplatform.New(platformClient, cfg.Platforms.QQMusic.Enabled, cfg.Platforms.QQMusic.SidecarURL)
	qqService.UpdateCredential(qqCookie)
	services := []platform.Service{
		netease.New(platformClient, cfg.Platforms.Netease.BaseURL, neteaseCookie, cfg.Platforms.Netease.Quality),
		bilibili.New(platformClient, cfg.Platforms.Bilibili.BaseURL, bilibiliCookie, cfg.Platforms.Bilibili.VideoMaxHeight),
		youtube.New(platformClient, cfg.Platforms.YouTube.Enabled, cfg.Platforms.YouTube.APIKey, cfg.Platforms.YouTube.MaxResults, cfg.Platforms.YouTube.YTDLPPath),
		soundcloudService,
		qqService,
	}
	if databaseStore != nil && cfg.LocalLibrary.Enabled {
		services = append(services, localplatform.New(storesqlite.NewLocalTrackRepository(databaseStore)))
	}
	platformAPI := httpapi.NewPlatformAPI(cfg, services...)
	var authAPI *httpapi.AuthAPI
	var roomAPI *httpapi.RoomAPI
	var playlistAPI *httpapi.PlaylistAPI
	var adminAPI *httpapi.AdminAPI
	var mediaAPI *httpapi.MediaAPI
	var transcoder *media.Transcoder
	var mediaCache *media.Cache
	var soundCloudCache *media.Cache
	var videoCache *media.Cache
	var webSocketAPI *httpapi.WebSocketAPI
	var realtimeManager *realtime.Manager
	var socketHub *wsruntime.Hub
	var accountService *accountdomain.Service
	var roomService *roomdomain.Service
	if databaseStore != nil {
		accountService = accountdomain.New(databaseStore)
		platformAPI.SetAccounts(accountService)
		if cfg.Application.BootstrapAdminUsername != "" || cfg.Application.BootstrapAdminPassword != "" {
			if err := accountService.Bootstrap(applicationContext, cfg.Application.BootstrapAdminUsername, cfg.Application.BootstrapAdminPassword); err != nil {
				return fmt.Errorf("bootstrap administrator: %w", err)
			}
		}
		if err := storesqlite.MigrateMemberAccountsToGuests(applicationContext, databaseStore); err != nil {
			return fmt.Errorf("migrate guest-only authentication: %w", err)
		}
		authAPI = httpapi.NewAuthAPI(cfg, accountService)
		roomService = roomdomain.New(databaseStore, accountService)
		roomAPI = httpapi.NewRoomAPI(roomService, cfg)
		roomAPI.SetAuthService(accountService)
		playlistAPI = httpapi.NewPlaylistAPI(cfg, databaseStore, accountService, roomService, platformAPI)
		adminAPI = httpapi.NewAdminAPI(databaseStore, accountService, platformClient, platformAPI)
		var library *media.LocalLibrary
		if cfg.LocalLibrary.Enabled {
			transcoder = media.NewTranscoder("ffmpeg", cfg.Performance.SubprocessThreads, cfg.Performance.SubprocessQueueCapacity, 30*time.Minute)
			defer transcoder.Close()
			var libraryErr error
			library, libraryErr = media.NewLocalLibrary(cfg.LocalLibrary.Path, cfg.LocalLibrary.MaxUploadBytes, storesqlite.NewLocalTrackRepository(databaseStore), transcoder)
			if libraryErr != nil {
				return fmt.Errorf("initialize local media library: %w", libraryErr)
			}
			recoveryCtx, stopRecovery := context.WithCancel(applicationContext)
			recoveryDone := make(chan struct{})
			go func() {
				defer close(recoveryDone)
				if err := library.RecoverPending(recoveryCtx); err != nil && recoveryCtx.Err() == nil {
					logger.Error("recover local transcodes", "error", err)
				}
			}()
			defer func() { stopRecovery(); <-recoveryDone }()
		}
		proxyClient := newProxyClient()
		cacheBytes, sizeErr := media.ParseByteSize(cfg.Cache.MaxSize)
		if sizeErr != nil {
			return fmt.Errorf("parse media cache size: %w", sizeErr)
		}
		mediaCache, sizeErr = media.NewCache("cached_media", cacheBytes, proxyClient, cfg.Performance.DownloadMaxActiveTasks, cfg.Performance.DownloadMaxQueuedTasks, cfg.Performance.DownloadMaxRetries, cfg.Performance.DownloadRetryInitialDelay, media.CacheOptions{
			ReservationBytes: cfg.Performance.DownloadReservationBytes, MaxFileBytes: cfg.Performance.DownloadMaxFileBytes,
			TaskTTL: cfg.Performance.DownloadTaskTTL, RetryMaxDelay: cfg.Performance.DownloadRetryMaxDelay,
			PlatformLimits: map[string]int{
				"netease": cfg.Performance.NeteaseDownloadConcurrency, "bilibili": cfg.Performance.BilibiliDownloadConcurrency,
				"youtube": cfg.Performance.YouTubeDownloadConcurrency, "local": cfg.Performance.LocalDownloadConcurrency,
			}})
		if sizeErr != nil {
			return fmt.Errorf("initialize media cache: %w", sizeErr)
		}
		defer mediaCache.Close()
		// SoundCloud only permits storing audio for the session that requested it,
		// so its cache is separate, ephemeral and expires on its own.
		soundCloudBytes, soundCloudSizeErr := media.ParseByteSize(cfg.Cache.SoundCloudMaxSize)
		if soundCloudSizeErr != nil {
			return fmt.Errorf("parse SoundCloud cache size: %w", soundCloudSizeErr)
		}
		soundCloudCache, sizeErr = media.NewCache("cached_media_soundcloud", soundCloudBytes, proxyClient,
			cfg.Performance.SoundCloudDownloadConcurrency, cfg.Performance.DownloadMaxQueuedTasks,
			cfg.Performance.DownloadMaxRetries, cfg.Performance.DownloadRetryInitialDelay, media.CacheOptions{
				ReservationBytes: cfg.Performance.DownloadReservationBytes, MaxFileBytes: cfg.Performance.DownloadMaxFileBytes,
				TaskTTL: cfg.Performance.DownloadTaskTTL, RetryMaxDelay: cfg.Performance.DownloadRetryMaxDelay,
				EntryTTL: cfg.Cache.SoundCloudEntryTTL, Ephemeral: true,
				PlatformLimits: map[string]int{"soundcloud": cfg.Performance.SoundCloudDownloadConcurrency},
			})
		if sizeErr != nil {
			return fmt.Errorf("initialize SoundCloud cache: %w", sizeErr)
		}
		defer soundCloudCache.Close()
		videoBytes, videoSizeErr := media.ParseByteSize(cfg.Cache.VideoMaxSize)
		if videoSizeErr != nil {
			return fmt.Errorf("parse video cache size: %w", videoSizeErr)
		}
		videoCache, sizeErr = media.NewCache("cached_media_video", videoBytes, proxyClient,
			max(1, cfg.Performance.BilibiliDownloadConcurrency), cfg.Performance.DownloadMaxQueuedTasks,
			cfg.Performance.DownloadMaxRetries, cfg.Performance.DownloadRetryInitialDelay, media.CacheOptions{
				ReservationBytes: cfg.Performance.DownloadReservationBytes, MaxFileBytes: cfg.Performance.DownloadMaxFileBytes,
				TaskTTL: cfg.Performance.DownloadTaskTTL, RetryMaxDelay: cfg.Performance.DownloadRetryMaxDelay,
				EntryTTL: cfg.Cache.VideoEntryTTL, Ephemeral: true,
				PlatformLimits: map[string]int{"bilibili-video": max(1, cfg.Performance.BilibiliDownloadConcurrency)},
			})
		if sizeErr != nil {
			return fmt.Errorf("initialize video cache: %w", sizeErr)
		}
		defer videoCache.Close()
		mediaAPI = httpapi.NewMediaAPI(cfg, accountService, databaseStore, library, platformAPI, proxyClient, mediaCache)
		mediaAPI.SetSoundCloudCache(soundCloudCache)
		mediaAPI.SetVideoCache(videoCache)
		// SoundCloud audio may only be cached for the session that requested
		// it, so it is kept in its own short-lived cache.
		platformAPI.SetSoundCloudCache(soundCloudCache)
		if err := seedNavidromeSource(applicationContext, cfg, databaseStore); err != nil {
			return err
		}
		dynamicServices, dynamicAccess, loadErr := loadSubsonicServices(applicationContext, databaseStore, platformClient)
		if loadErr != nil {
			return fmt.Errorf("load Subsonic sources: %w", loadErr)
		}
		for _, service := range dynamicServices {
			platformAPI.Register(service)
		}
		for name, allowed := range dynamicAccess {
			platformAPI.SetAccess(name, httpapi.PlatformAccess(accountService, allowed))
		}
		socketHub = wsruntime.NewHub(cfg.Performance.WebSocketClientQueueCapacity)
		authAPI.SetSessionCloser(socketHub)
		accountService.SetSessionsRevokedHook(socketHub.CloseSessionHashes)
		if err := accountService.CleanupExpiredSessions(applicationContext); err != nil {
			return fmt.Errorf("clean expired sessions: %w", err)
		}
		cleanupCtx, stopCleanup := context.WithCancel(applicationContext)
		cleanupDone := make(chan struct{})
		go func() {
			defer close(cleanupDone)
			ticker := time.NewTicker(time.Hour)
			defer ticker.Stop()
			for {
				select {
				case <-cleanupCtx.Done():
					return
				case <-ticker.C:
					if err := accountService.CleanupExpiredSessions(cleanupCtx); err != nil && cleanupCtx.Err() == nil {
						logger.Error("clean expired sessions", "error", err)
					}
				}
			}
		}()
		defer func() { stopCleanup(); <-cleanupDone }()
		// SoundCloud audio may only be cached for the session that requested it,
		// so expired entries are deleted instead of waiting for capacity eviction.
		soundCloudCleanupCtx, stopSoundCloudCleanup := context.WithCancel(applicationContext)
		soundCloudCleanupDone := make(chan struct{})
		go func() {
			defer close(soundCloudCleanupDone)
			ticker := time.NewTicker(time.Minute)
			defer ticker.Stop()
			for {
				select {
				case <-soundCloudCleanupCtx.Done():
					return
				case <-ticker.C:
					soundCloudCache.SweepExpired()
					videoCache.SweepExpired()
				}
			}
		}()
		defer func() { stopSoundCloudCleanup(); <-soundCloudCleanupDone }()
		authAPI.SetSessionPresenceUpdater(socketHub)
		realtimeManager = realtime.NewManager(databaseStore, cfg.Performance.RoomCommandQueueCapacity, cfg.Performance.RoomCommandQueueTimeout, cfg.Player.RoomEvictionIdle, socketHub, realtime.QueueLimits{MaxSize: cfg.Queue.MaxSize, MaxUserSongs: cfg.Queue.MaxUserSongs, HistorySize: cfg.Queue.HistorySize})
		realtimeManager.SetPreResolver(func(ctx context.Context, music storesqlite.Music) {
			platformAPI.PreResolveMedia(ctx, platform.Music{ID: music.ID, Name: music.Name, Artists: music.Artists, Duration: music.Duration, Platform: music.Platform, CoverURL: music.CoverURL}, mediaCache)
			if music.Platform == "bilibili" && music.PreferredStream == mediasource.PreferredStreamVideo {
				platformAPI.PreResolveBilibiliVideo(ctx, music.ID, videoCache)
			}
		})
		realtimeManager.SetYouTubeCache(func(id string) bool {
			return platformAPI.YouTubeCached(id, mediaCache)
		}, func(ctx context.Context, id string) {
			platformAPI.PreResolveMedia(ctx, platform.Music{ID: id, Platform: "youtube"}, mediaCache)
		})
		realtimeManager.SetSoundCloudCache(func(id string) bool {
			return platformAPI.SoundCloudCached(id, soundCloudCache)
		}, func(ctx context.Context, id string) {
			platformAPI.PreResolveMedia(ctx, platform.Music{ID: id, Platform: "soundcloud"}, soundCloudCache)
		})
		realtimeManager.SetStreamVerifier(func(ctx context.Context, music storesqlite.Music) error {
			return platformAPI.VerifyStream(ctx, music.Platform, music.ID)
		})
		realtimeManager.SetChatLimits(realtime.ChatLimits{MinInterval: cfg.Chat.MinInterval, MaxHistorySize: cfg.Chat.MaxHistorySize, MaxMessageLength: cfg.Chat.MaxMessageLength})
		defer realtimeManager.Close()
		defer socketHub.Close()
		if library != nil {
			// Deleting a local track removes its rows everywhere, but the room runtimes keep serving
			// the track from memory until they reload. Errors are logged, never fatal for the delete.
			library.SetTracksRemovedHook(func(ctx context.Context, trackID string, roomIDs []string) {
				// The hook runs on the deleting request's goroutine. Detaching from its deadline keeps
				// the refresh alive when that client disconnects mid-delete; the runtime would
				// otherwise keep a reference to the removed row and write it back later.
				ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), localTrackRemovalReloadTimeout)
				defer cancel()
				for _, roomID := range roomIDs {
					if err := realtimeManager.ReloadQueue(ctx, roomID, trackID); err != nil {
						logger.Error("reload room queue after local track removal", "room", roomID, "error", err)
					}
				}
			})
		}
		roomService.SetRoomDeletedHook(func(roomID string) {
			realtimeManager.CloseRoom(roomID)
			socketHub.CloseRoom(roomID)
		})
		playlistAPI.SetRealtime(realtimeManager)
		webSocketAPI = httpapi.NewWebSocketAPI(cfg, databaseStore, accountService, roomService, socketHub, realtimeManager, platformAPI)
		defer webSocketAPI.Close()
	}
	var handler http.Handler
	var desktopAPI *httpapi.DesktopAPI
	if accountService != nil {
		desktopAPI = httpapi.NewDesktopAPI(cfg, accountService, roomService, socketHub, platformAPI)
	}
	staticRoot := os.Getenv("STATIC_PATH")
	if staticRoot == "" {
		staticRoot = "static"
	}
	staticAPI := httpapi.NewStaticAPI(staticRoot)
	if authAPI != nil {
		handler = httpapi.NewHandler(cfg, logger, health, metrics, platformAPI, authAPI, roomAPI, playlistAPI, adminAPI, mediaAPI, webSocketAPI, desktopAPI, staticAPI)
	} else {
		handler = httpapi.NewHandler(cfg, logger, health, metrics, platformAPI, staticAPI)
	}
	return serve(applicationContext, cfg, handler, health, logger, func() {
		if webSocketAPI != nil {
			webSocketAPI.Close()
		}
	})
}

func openDatabase(ctx context.Context, cfg config.Config) (*storesqlite.Store, error) {
	if !cfg.Database.Enabled {
		return nil, nil
	}
	databaseContext, cancel := context.WithTimeout(ctx, cfg.Database.ConnectionTimeout)
	defer cancel()
	store, err := storesqlite.OpenStore(databaseContext, storesqlite.StoreConfig{
		Path:               cfg.Database.Path,
		CredentialKeyPath:  os.Getenv("SITE_SECRET_FILE"),
		BusyTimeout:        cfg.Database.BusyTimeout,
		ReadConnections:    cfg.Performance.DBReadThreads,
		WriteQueueCapacity: cfg.Performance.DBWriteQueueCapacity,
	})
	if err == nil {
		err = storesqlite.EnsureCompatibleSchema(databaseContext, store, cfg.Database.InitSchema)
	}
	if err != nil {
		if store != nil {
			_ = store.Close()
		}
		return nil, fmt.Errorf("initialize SQLite storage: %w", err)
	}
	if _, err := store.CredentialKey(ctx); err != nil {
		_ = store.Close()
		return nil, fmt.Errorf("initialize credential encryption: %w", err)
	}
	if err := ensureSystemRoom(ctx, store); err != nil {
		_ = store.Close()
		return nil, fmt.Errorf("ensure system room: %w", err)
	}
	return store, nil
}

func loadPlatformSettings(ctx context.Context, cfg config.Config, store *storesqlite.Store) (string, string, string, string, error) {
	neteaseCookie := cfg.Platforms.Netease.Cookie
	bilibiliCookie := cfg.Platforms.Bilibili.Sessdata
	soundcloudToken := ""
	qqCookie := ""
	if store == nil {
		return neteaseCookie, bilibiliCookie, soundcloudToken, qqCookie, nil
	}
	settings := storesqlite.NewSiteSettingRepository(store)
	var err error
	if neteaseCookie, err = settingOrDefault(ctx, settings, "netease.cookie", neteaseCookie); err != nil {
		return "", "", "", "", fmt.Errorf("load Netease cookie setting: %w", err)
	}
	if bilibiliCookie, err = settingOrDefault(ctx, settings, "bilibili.sessdata", bilibiliCookie); err != nil {
		return "", "", "", "", fmt.Errorf("load Bilibili cookie setting: %w", err)
	}
	if soundcloudToken, err = settingOrDefault(ctx, settings, "soundcloud.token", ""); err != nil {
		return "", "", "", "", fmt.Errorf("load SoundCloud token setting: %w", err)
	}
	if qqCookie, err = settingOrDefault(ctx, settings, "qq.cookie", ""); err != nil {
		return "", "", "", "", fmt.Errorf("load QQ Music cookie setting: %w", err)
	}
	return neteaseCookie, bilibiliCookie, soundcloudToken, qqCookie, nil
}

// seedNavidromeSource creates the built-in Navidrome source on a fresh
// database. The environment only seeds: once the row exists the database is
// authoritative, so later edits in the admin panel are not overwritten on the
// next start.
func seedNavidromeSource(ctx context.Context, cfg config.Config, store *storesqlite.Store) error {
	seed := cfg.Platforms.Subsonic
	if !seed.Enabled || store == nil {
		return nil
	}
	if seed.BaseURL == "" || seed.Username == "" || seed.Password == "" {
		return nil
	}
	repository := storesqlite.NewSubsonicSourceRepository(store)
	if _, err := repository.FindByID(ctx, httpapi.NavidromeSourceID); err == nil {
		return nil
	} else if !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("find Navidrome source: %w", err)
	}
	siteSecret, err := store.CredentialKey(ctx)
	if err != nil {
		return fmt.Errorf("load site secret for Navidrome seed: %w", err)
	}
	password, err := securitycompat.EncryptSubsonicCredential(seed.Password, siteSecret)
	if err != nil {
		return fmt.Errorf("encrypt Navidrome password: %w", err)
	}
	now := time.Now().UnixMilli()
	allowed := seed.AllowedUsers
	source := storesqlite.SubsonicSource{ID: httpapi.NavidromeSourceID, Label: defaultString(seed.Label, "Navidrome"),
		BaseURL: strings.TrimRight(seed.BaseURL, "/"), Username: seed.Username, Password: password,
		Client: defaultString(seed.Client, "musicparty"), APIVersion: defaultString(seed.APIVersion, "1.16.1"),
		AllowedUsers: &allowed, Enabled: true, System: true, CreatedAt: now, UpdatedAt: now}
	// The built-in source is global, so it has no room binding.
	if err := repository.Upsert(ctx, source); err != nil {
		return fmt.Errorf("seed Navidrome source: %w", err)
	}
	return nil
}

func defaultString(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

func newProxyClient() *http.Client {
	return &http.Client{Transport: &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		MaxIdleConns:          proxyMaxIdleConnections,
		MaxIdleConnsPerHost:   proxyMaxIdleConnectionsPerHost,
		IdleConnTimeout:       proxyIdleConnectionTimeout,
		ResponseHeaderTimeout: proxyResponseHeaderTimeout,
	}}
}

func serve(ctx context.Context, cfg config.Config, handler http.Handler, health *observability.Health, logger *slog.Logger, shutdownHooks ...func()) error {
	server := &http.Server{
		Addr:              fmt.Sprintf(":%d", cfg.Server.Port),
		Handler:           handler,
		ReadHeaderTimeout: cfg.Server.ReadHeaderTimeout,
		IdleTimeout:       cfg.Server.IdleTimeout,
	}
	for _, hook := range shutdownHooks {
		server.RegisterOnShutdown(hook)
	}
	listener, err := net.Listen("tcp", server.Addr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", server.Addr, err)
	}
	health.SetReady(true)
	logger.Info("musicparty Go backend listening", "address", listener.Addr().String())

	serverErrors := make(chan error, 1)
	go func() { serverErrors <- server.Serve(listener) }()

	select {
	case <-ctx.Done():
		logger.Info("shutdown requested")
	case serveErr := <-serverErrors:
		if !errors.Is(serveErr, http.ErrServerClosed) {
			return fmt.Errorf("serve: %w", serveErr)
		}
		return nil
	}

	health.SetReady(false)
	shutdownContext, cancel := context.WithTimeout(context.Background(), cfg.Server.ShutdownTimeout)
	defer cancel()
	if err := server.Shutdown(shutdownContext); err != nil {
		return fmt.Errorf("graceful shutdown: %w", err)
	}
	return nil
}

func ensureSystemRoom(ctx context.Context, store *storesqlite.Store) error {
	now := time.Now().UnixMilli()
	return store.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `insert into room(id,name,owner_public_id,visibility,password_hash,password_version,system,created_at,last_active_at,deleted_at) values('lounge','Lounge','SYSTEM','PUBLIC',null,0,1,?,?,null) on conflict(id) do nothing`, now, now)
		return err
	})
}

func loadSubsonicServices(ctx context.Context, store *storesqlite.Store, client *platform.Client) ([]platform.Service, map[string]string, error) {
	siteSecret, err := store.CredentialKey(ctx)
	if err != nil {
		return nil, nil, err
	}
	repository := storesqlite.NewSubsonicSourceRepository(store)
	sources, err := repository.FindAll(ctx)
	if err != nil {
		return nil, nil, err
	}
	bindings, err := repository.FindAllRoomBindings(ctx)
	if err != nil {
		return nil, nil, err
	}
	return httpapi.SubsonicServices(client, sources, bindings, siteSecret)
}

func settingOrDefault(ctx context.Context, repository *storesqlite.SiteSettingRepository, key, fallback string) (string, error) {
	value, err := repository.FindValue(ctx, key)
	if err == nil && value != nil {
		return *value, nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	if strings.TrimSpace(fallback) == "" {
		return fallback, nil
	}
	now := time.Now().UnixMilli()
	if err := repository.Upsert(ctx, storesqlite.SiteSetting{Key: key, Value: &fallback, Secret: true, UpdatedAt: now}); err != nil {
		return "", err
	}
	return fallback, nil
}

func parseLogLevel(raw string) slog.Level {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case "DEBUG":
		return slog.LevelDebug
	case "WARN", "WARNING":
		return slog.LevelWarn
	case "ERROR":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}
