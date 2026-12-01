package bilibili

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/BigBlackBlob/MusicParty/backend-go/internal/platform"
)

const (
	// defaultMaxVideoHeight caps proxied Bilibili DASH video tracks at 720p by
	// default. Bilibili ignores qn for logged-in DASH requests and serves 1080p60
	// streams that can exceed 100 MB, saturating overseas VPS bandwidth when
	// multiple room members watch together.
	defaultMaxVideoHeight = 720

	playURLCacheTTL      = 5 * time.Minute
	playURLCacheCapacity = 128
	playURLResolveLimit  = 15 * time.Second
)

type playURLCacheEntry struct {
	play      playURLResponse
	expiresAt time.Time
}

type playURLFlight struct {
	done       chan struct{}
	play       playURLResponse
	err        error
	generation uint64
}

type Service struct {
	client         *platform.Client
	baseURL        string
	maxVideoHeight int
	credentialMu   sync.RWMutex
	cookie         string
	generation     uint64
	now            func() time.Time
	mu             sync.Mutex
	mixin          string
	mixinAt        time.Time
	playMu         sync.Mutex
	playURLs       map[string]playURLCacheEntry
	playFlights    map[string]*playURLFlight
}

func New(client *platform.Client, baseURL, cookie string, maxVideoHeight ...int) *Service {
	limit := defaultMaxVideoHeight
	if len(maxVideoHeight) > 0 {
		limit = max(0, maxVideoHeight[0])
	}
	return &Service{
		client:         client,
		baseURL:        strings.TrimRight(baseURL, "/"),
		maxVideoHeight: limit,
		cookie:         cookie,
		now:            time.Now,
		playURLs:       make(map[string]playURLCacheEntry),
		playFlights:    make(map[string]*playURLFlight),
	}
}
func (*Service) Name() string    { return "bilibili" }
func (*Service) Available() bool { return true }
func (s *Service) UpdateCredential(value string) {
	s.credentialMu.Lock()
	s.cookie = value
	s.generation++
	s.credentialMu.Unlock()
	s.mu.Lock()
	s.mixin = ""
	s.mixinAt = time.Time{}
	s.mu.Unlock()
	s.playMu.Lock()
	s.playURLs = make(map[string]playURLCacheEntry)
	s.playFlights = make(map[string]*playURLFlight)
	s.playMu.Unlock()
}
func (s *Service) InvalidateStream(bvid string) {
	s.playMu.Lock()
	delete(s.playURLs, bvid)
	s.playMu.Unlock()
}
func (s *Service) credentialGeneration() uint64 {
	s.credentialMu.RLock()
	defer s.credentialMu.RUnlock()
	return s.generation
}
func (s *Service) credential() string {
	s.credentialMu.RLock()
	defer s.credentialMu.RUnlock()
	return s.cookie
}

func (s *Service) Search(ctx context.Context, keyword string, offset, limit int) ([]platform.Music, error) {
	if err := platform.ValidateSearch(keyword, offset, limit); err != nil {
		return nil, err
	}
	id := trackURLID(keyword)
	if id != "" && offset != 0 {
		return []platform.Music{}, nil
	}
	if strings.TrimSpace(s.credential()) == "" {
		return nil, errors.New("bilibili SESSDATA is not configured")
	}
	if id != "" {
		music, err := s.fetchTrack(ctx, id)
		if err != nil {
			var upstream *platform.UpstreamError
			if errors.As(err, &upstream) && upstream.Status == http.StatusNotFound {
				return []platform.Music{}, nil
			}
			return nil, err
		}
		if music.ID == "" {
			return []platform.Music{}, nil
		}
		return []platform.Music{music}, nil
	}
	page := offset/max(1, limit) + 1
	query, err := s.sign(ctx, url.Values{"search_type": {"video"}, "keyword": {keyword}, "page": {strconv.Itoa(page)}, "page_size": {strconv.Itoa(limit)}})
	if err != nil {
		return nil, err
	}
	var response struct {
		Code int `json:"code"`
		Data struct {
			Result []struct {
				BVID     string `json:"bvid"`
				Title    string `json:"title"`
				Author   string `json:"author"`
				Duration string `json:"duration"`
				Pic      string `json:"pic"`
			} `json:"result"`
		} `json:"data"`
	}
	headers := map[string]string{"Referer": "https://www.bilibili.com/", "Cookie": cookieHeader(s.credential()), "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}
	if err := s.client.JSON(ctx, s.baseURL+"/x/web-interface/wbi/search/type?"+query, headers, &response); err != nil {
		return nil, err
	}
	if response.Code != 0 {
		return []platform.Music{}, nil
	}
	result := make([]platform.Music, 0, len(response.Data.Result))
	for _, item := range response.Data.Result {
		result = append(result, platform.Music{ID: item.BVID, Name: stripHTML(item.Title), Artists: []string{item.Author}, Duration: duration(item.Duration), Platform: "bilibili", CoverURL: normalizeImage(item.Pic)})
	}
	return result, nil
}

var videoID = regexp.MustCompile(`^BV[A-Za-z0-9]{10}$`)

func trackURLID(raw string) string {
	u, err := url.Parse(raw)
	// TODO: Resolve b23.tv short links, which redirect to the canonical URL.
	if err != nil || u.Scheme != "https" || !strings.EqualFold(u.Host, "www.bilibili.com") {
		return ""
	}
	if id, ok := strings.CutPrefix(u.Path, "/video/"); ok && videoID.MatchString(id) {
		return id
	}
	return ""
}

func (s *Service) ResolvePlayable(ctx context.Context, bvid string) (platform.PlayableMusic, error) {
	music, err := s.fetchTrack(ctx, bvid)
	if err != nil {
		return platform.PlayableMusic{}, err
	}
	if music.ID == "" {
		return platform.PlayableMusic{}, fmt.Errorf("bilibili video %s was not found", bvid)
	}
	return platform.PlayableMusic{Music: music, URL: "/api/bilibili/stream/" + url.PathEscape(bvid)}, nil
}

func (s *Service) fetchTrack(ctx context.Context, bvid string) (platform.Music, error) {
	var response struct {
		Code int `json:"code"`
		Data struct {
			BVID, Title, Pic string
			Duration         int64
			Owner            struct {
				Name string `json:"name"`
			} `json:"owner"`
		} `json:"data"`
	}
	if err := s.client.JSON(ctx, s.baseURL+"/x/web-interface/view?"+url.Values{"bvid": {bvid}}.Encode(), s.headers(), &response); err != nil {
		return platform.Music{}, err
	}
	if response.Code != 0 || response.Data.BVID == "" {
		return platform.Music{}, nil
	}
	return platform.Music{ID: response.Data.BVID, Name: response.Data.Title, Artists: []string{response.Data.Owner.Name}, Duration: response.Data.Duration * 1000, Platform: "bilibili", CoverURL: normalizeImage(response.Data.Pic)}, nil
}

var mixinTable = []int{46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52}

func (s *Service) sign(ctx context.Context, values url.Values) (string, error) {
	key, err := s.mixinKey(ctx)
	if err != nil {
		return "", err
	}
	copyValues := url.Values{}
	for k, v := range values {
		copyValues[k] = append([]string(nil), v...)
	}
	copyValues.Set("wts", strconv.FormatInt(s.now().Unix(), 10))
	keys := make([]string, 0, len(copyValues))
	for key := range copyValues {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		parts = append(parts, encode(key)+"="+encode(copyValues.Get(key)))
	}
	query := strings.Join(parts, "&")
	sum := md5.Sum([]byte(query + key))
	return query + "&w_rid=" + hex.EncodeToString(sum[:]), nil
}
func (s *Service) mixinKey(ctx context.Context) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.mixin != "" && s.now().Sub(s.mixinAt) < time.Hour {
		return s.mixin, nil
	}
	var response struct {
		Data struct {
			WBI struct {
				ImageURL string `json:"img_url"`
				SubURL   string `json:"sub_url"`
			} `json:"wbi_img"`
		} `json:"data"`
	}
	headers := map[string]string{"Cookie": cookieHeader(s.credential()), "User-Agent": "Mozilla/5.0"}
	if err := s.client.JSON(ctx, s.baseURL+"/x/web-interface/nav", headers, &response); err != nil {
		return "", err
	}
	raw := fileKey(response.Data.WBI.ImageURL) + fileKey(response.Data.WBI.SubURL)
	var builder strings.Builder
	for _, index := range mixinTable {
		if index < len(raw) {
			builder.WriteByte(raw[index])
		}
	}
	key := builder.String()
	if len(key) > 32 {
		key = key[:32]
	}
	if len(key) < 32 {
		return "", errors.New("invalid Bilibili WBI key")
	}
	s.mixin = key
	s.mixinAt = s.now()
	return key, nil
}
func encode(value string) string { return strings.ReplaceAll(url.QueryEscape(value), "+", "%20") }
func fileKey(raw string) string {
	parsed, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	name := path.Base(parsed.Path)
	return strings.TrimSuffix(name, path.Ext(name))
}
func cookieHeader(raw string) string {
	if raw == "" {
		return ""
	}
	if strings.Contains(raw, "=") {
		return raw
	}
	return "SESSDATA=" + raw
}
func stripHTML(value string) string {
	for {
		start := strings.IndexByte(value, '<')
		if start < 0 {
			break
		}
		end := strings.IndexByte(value[start:], '>')
		if end < 0 {
			break
		}
		value = value[:start] + value[start+end+1:]
	}
	return value
}
func normalizeImage(value string) string {
	if strings.HasPrefix(value, "//") {
		return "https:" + value
	}
	return value
}
func duration(value string) int64 {
	parts := strings.Split(value, ":")
	var seconds int64
	for _, part := range parts {
		number, _ := strconv.ParseInt(part, 10, 64)
		seconds = seconds*60 + number
	}
	return seconds * 1000
}
func (s *Service) UserPlaylists(ctx context.Context, userID string) ([]platform.Playlist, error) {
	if strings.TrimSpace(s.credential()) == "" {
		return nil, errors.New("bilibili SESSDATA is not configured")
	}
	var response struct {
		Code int `json:"code"`
		Data struct {
			List []struct {
				ID    jsonID `json:"id"`
				Title string `json:"title"`
				Cover string `json:"cover"`
				Count int    `json:"media_count"`
			} `json:"list"`
		} `json:"data"`
	}
	query := url.Values{"up_mid": {userID}}
	if err := s.client.JSON(ctx, s.baseURL+"/x/v3/fav/folder/created/list-all?"+query.Encode(), s.headers(), &response); err != nil {
		return nil, err
	}
	result := []platform.Playlist{}
	if response.Code != 0 {
		return result, nil
	}
	for _, item := range response.Data.List {
		if item.Count > 0 {
			result = append(result, platform.Playlist{ID: item.ID.String(), Name: item.Title, CoverImgURL: item.Cover, TrackCount: item.Count, Platform: "bilibili"})
		}
	}
	return result, nil
}
func (s *Service) PlaylistSongs(ctx context.Context, playlistID string, offset, limit int) ([]platform.Music, error) {
	if err := platform.ValidatePage(offset, limit, platform.MaxPlaylistLimit); err != nil {
		return nil, err
	}
	if strings.TrimSpace(s.credential()) == "" {
		return nil, errors.New("bilibili SESSDATA is not configured")
	}
	// The upstream caps pages at 20. Use a fixed page size so an arbitrary
	// offset and a shorter final request never shift the page boundary.
	result := []platform.Music{}
	for len(result) < limit {
		page, err := s.playlistPage(ctx, playlistID, offset/20+1)
		if err != nil {
			return nil, err
		}
		start := offset % 20
		if start >= len(page) {
			break
		}
		count := min(len(page)-start, limit-len(result))
		result = append(result, page[start:start+count]...)
		offset += count
		if len(page) < 20 {
			break
		}
	}
	return result, nil
}

func (s *Service) playlistPage(ctx context.Context, playlistID string, page int) ([]platform.Music, error) {
	query := url.Values{"media_id": {playlistID}, "ps": {"20"}, "pn": {strconv.Itoa(page)}}
	var response struct {
		Code int `json:"code"`
		Data struct {
			Medias []struct {
				BVID     string `json:"bvid"`
				Title    string `json:"title"`
				Duration int64  `json:"duration"`
				Cover    string `json:"cover"`
				Upper    struct {
					Name string `json:"name"`
				} `json:"upper"`
			} `json:"medias"`
		} `json:"data"`
	}
	if err := s.client.JSON(ctx, s.baseURL+"/x/v3/fav/resource/list?"+query.Encode(), s.headers(), &response); err != nil {
		return nil, err
	}
	result := []platform.Music{}
	if response.Code != 0 {
		return result, nil
	}
	for _, item := range response.Data.Medias {
		if item.Title == "已失效视频" {
			result = append(result, platform.Music{ID: "INVALID_SKIP", Name: item.Title, Artists: []string{"Unknown"}, Platform: "bilibili"})
			continue
		}
		result = append(result, platform.Music{ID: item.BVID, Name: item.Title, Artists: []string{item.Upper.Name}, Duration: item.Duration * 1000, Platform: "bilibili", CoverURL: item.Cover})
	}
	return result, nil
}

// SearchAlbums has no upstream concept on this platform: an empty page, no known total.
func (*Service) SearchAlbums(context.Context, string, int, int) (platform.AlbumSearchResult, error) {
	return platform.AlbumSearchResult{Items: []platform.Album{}}, nil
}
func (*Service) AlbumSongs(context.Context, string) ([]platform.Music, error) {
	return []platform.Music{}, nil
}
func (s *Service) StreamURL(ctx context.Context, bvid string) (string, error) {
	play, err := s.cachedPlayURL(ctx, bvid)
	if err != nil {
		return "", err
	}
	if len(play.Data.Dash.Audio) > 0 {
		return play.Data.Dash.Audio[0].BaseURL, nil
	}
	if len(play.Data.DURL) > 0 {
		return play.Data.DURL[0].URL, nil
	}
	return "", errors.New("bilibili audio URL is unavailable")
}

// VideoStreamURL resolves the DASH video rendition for a Bilibili video.
// The audio and video tracks are separate streams, so the audio URL cannot
// be reused for picture. The returned URL is short-lived and must not be
// handed to the browser directly: Bilibili rejects requests without a
// matching Referer.
func (s *Service) VideoStreamURL(ctx context.Context, bvid string) (string, error) {
	play, err := s.cachedPlayURL(ctx, bvid)
	if err != nil {
		return "", err
	}
	if track, ok := selectVideoTrack(play.Data.Dash.Video, s.maxVideoHeight); ok {
		return track, nil
	}
	// Older uploads still ship a combined MP4 rendition, where the same URL
	// carries both picture and sound.
	if len(play.Data.DURL) > 0 {
		return play.Data.DURL[0].URL, nil
	}
	return "", errors.New("bilibili video URL is unavailable")
}

// dashTrack is one DASH rendition. Bilibili labels every rendition with a
// codec identifier, and only AVC plays in every browser.
type dashTrack struct {
	BaseURL   string `json:"baseUrl"`
	CodecID   int    `json:"codecid"`
	Width     int    `json:"width"`
	Height    int    `json:"height"`
	Bandwidth int    `json:"bandwidth"`
}

// codecAVC is the H.264 codec identifier. AV1 and HEVC are still refused by
// some of the browsers this client supports, so they are only used when no
// AVC rendition exists.
const codecAVC = 7

// trackShortEdge returns the smaller dimension of a video rendition so both
// landscape (1280x720) and portrait (720x1280) tracks are compared against the
// same quality cap.
func trackShortEdge(track dashTrack) int {
	if track.Width > 0 && track.Height > 0 {
		return min(track.Width, track.Height)
	}
	return track.Height
}

// selectVideoTrack picks the rendition a browser can actually play. AVC wins
// over the newer codecs, because a high-resolution HEVC stream would leave
// the browser without any picture at all.
//
// When maxHeight > 0, the largest rendition whose short edge fits within
// maxHeight is chosen (breaking ties in favor of lower bandwidth so 720p30
// beats 720p60). If every rendition exceeds maxHeight, the smallest one is
// returned so playback still works without jumping to 4K.
func selectVideoTrack(tracks []dashTrack, maxHeight int) (string, bool) {
	hasAVC := false
	for _, track := range tracks {
		if track.BaseURL != "" && track.CodecID == codecAVC {
			hasAVC = true
			break
		}
	}
	var candidates []dashTrack
	for _, track := range tracks {
		if track.BaseURL == "" {
			continue
		}
		if hasAVC && track.CodecID != codecAVC {
			continue
		}
		candidates = append(candidates, track)
	}
	if len(candidates) == 0 {
		return "", false
	}
	if maxHeight > 0 {
		if best, ok := pickBestWithinCap(candidates, maxHeight); ok {
			return best, true
		}
		if best, ok := pickSmallestKnown(candidates); ok {
			return best, true
		}
		return candidates[0].BaseURL, true
	}
	best := candidates[0]
	for _, track := range candidates[1:] {
		if betterHighRes(track, best) {
			best = track
		}
	}
	return best.BaseURL, true
}

func pickBestWithinCap(tracks []dashTrack, maxHeight int) (string, bool) {
	var best dashTrack
	found := false
	for _, track := range tracks {
		edge := trackShortEdge(track)
		if edge <= 0 || edge > maxHeight {
			continue
		}
		if !found || betterHighRes(track, best) {
			best, found = track, true
		}
	}
	return best.BaseURL, found
}

func pickSmallestKnown(tracks []dashTrack) (string, bool) {
	var best dashTrack
	found := false
	for _, track := range tracks {
		pixels := track.Width * track.Height
		if pixels <= 0 {
			continue
		}
		if !found {
			best, found = track, true
			continue
		}
		bestPixels := best.Width * best.Height
		if pixels < bestPixels || (pixels == bestPixels && track.Bandwidth > 0 && best.Bandwidth > 0 && track.Bandwidth < best.Bandwidth) {
			best = track
		}
	}
	return best.BaseURL, found
}

func betterHighRes(candidate, current dashTrack) bool {
	candPixels := candidate.Width * candidate.Height
	currPixels := current.Width * current.Height
	if candPixels != currPixels {
		return candPixels > currPixels
	}
	return candidate.Bandwidth > 0 && current.Bandwidth > 0 && candidate.Bandwidth < current.Bandwidth
}

// playURLResponse holds the parts of the playurl payload that both the audio
// and the video resolution need.
type playURLResponse struct {
	Code int `json:"code"`
	Data struct {
		Dash struct {
			Audio []dashTrack `json:"audio"`
			Video []dashTrack `json:"video"`
		} `json:"dash"`
		DURL []struct {
			URL string `json:"url"`
		} `json:"durl"`
	} `json:"data"`
}

func (s *Service) cachedPlayURL(ctx context.Context, bvid string) (playURLResponse, error) {
	now := s.now()
	s.playMu.Lock()
	if entry, ok := s.playURLs[bvid]; ok {
		if now.Before(entry.expiresAt) {
			s.playMu.Unlock()
			return entry.play, nil
		}
		delete(s.playURLs, bvid)
	}
	if flight, ok := s.playFlights[bvid]; ok {
		s.playMu.Unlock()
		return awaitPlayURLFlight(ctx, flight)
	}
	flight := &playURLFlight{done: make(chan struct{}), generation: s.credentialGeneration()}
	s.playFlights[bvid] = flight
	s.playMu.Unlock()

	go s.completePlayURLFlight(flight, bvid, ctx)
	return awaitPlayURLFlight(ctx, flight)
}

func (s *Service) completePlayURLFlight(flight *playURLFlight, bvid string, ctx context.Context) {
	resolveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), playURLResolveLimit)
	defer cancel()
	play, err := s.fetchPlayURL(resolveCtx, bvid)
	generation := s.credentialGeneration()
	s.playMu.Lock()
	if err == nil && flight.generation == generation {
		if len(s.playURLs) >= playURLCacheCapacity {
			var oldestID string
			var oldest time.Time
			for id, entry := range s.playURLs {
				if oldestID == "" || entry.expiresAt.Before(oldest) {
					oldestID, oldest = id, entry.expiresAt
				}
			}
			delete(s.playURLs, oldestID)
		}
		s.playURLs[bvid] = playURLCacheEntry{play: play, expiresAt: s.now().Add(playURLCacheTTL)}
	}
	flight.play, flight.err = play, err
	if s.playFlights[bvid] == flight {
		delete(s.playFlights, bvid)
	}
	close(flight.done)
	s.playMu.Unlock()
}

func awaitPlayURLFlight(ctx context.Context, flight *playURLFlight) (playURLResponse, error) {
	select {
	case <-flight.done:
		return flight.play, flight.err
	case <-ctx.Done():
		return playURLResponse{}, ctx.Err()
	}
}

// fetchPlayURL resolves the stream locations for a video. The DASH payload
// carries the audio and the video track in separate lists, so both are
// decoded here and each caller picks the list it needs.
func (s *Service) fetchPlayURL(ctx context.Context, bvid string) (playURLResponse, error) {
	var play playURLResponse
	var view struct {
		Code int `json:"code"`
		Data struct {
			CID int64 `json:"cid"`
		} `json:"data"`
	}
	if err := s.client.JSON(ctx, s.baseURL+"/x/web-interface/view?"+url.Values{"bvid": {bvid}}.Encode(), s.headers(), &view); err != nil {
		return play, err
	}
	if view.Code != 0 || view.Data.CID == 0 {
		return play, errors.New("bilibili video metadata is unavailable")
	}
	query := url.Values{"bvid": {bvid}, "cid": {strconv.FormatInt(view.Data.CID, 10)}, "fnval": {"16"}, "qn": {"64"}}
	if err := s.client.JSON(ctx, s.baseURL+"/x/player/playurl?"+query.Encode(), s.headers(), &play); err != nil {
		return play, err
	}
	return play, nil
}

func (*Service) CoverURL(context.Context, string) (string, error) { return "", nil }
func (s *Service) SearchUsers(ctx context.Context, keyword string) ([]platform.User, error) {
	if strings.TrimSpace(s.credential()) == "" {
		return nil, errors.New("bilibili SESSDATA is not configured")
	}
	query, err := s.sign(ctx, url.Values{"search_type": {"bili_user"}, "keyword": {keyword}})
	if err != nil {
		return nil, err
	}
	var response struct {
		Code int `json:"code"`
		Data struct {
			Result []struct {
				MID     jsonID `json:"mid"`
				Name    string `json:"uname"`
				Picture string `json:"upic"`
			} `json:"result"`
		} `json:"data"`
	}
	if err := s.client.JSON(ctx, s.baseURL+"/x/web-interface/wbi/search/type?"+query, s.headers(), &response); err != nil {
		return nil, err
	}
	result := []platform.User{}
	if response.Code != 0 {
		return result, nil
	}
	for _, item := range response.Data.Result {
		result = append(result, platform.User{ID: item.MID.String(), Name: item.Name, AvatarURL: normalizeImage(item.Picture), Platform: "bilibili"})
	}
	return result, nil
}
func (*Service) Lyric(context.Context, string) (platform.Lyric, error) { return platform.Lyric{}, nil }
func (s *Service) headers() map[string]string {
	return map[string]string{"Referer": "https://www.bilibili.com/", "Cookie": cookieHeader(s.credential()), "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}
}

type jsonID string

func (id *jsonID) UnmarshalJSON(data []byte) error {
	*id = jsonID(strings.Trim(string(data), "\""))
	return nil
}
func (id jsonID) String() string { return string(id) }
