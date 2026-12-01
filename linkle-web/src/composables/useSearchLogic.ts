import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AlbumSummary } from '../api/music';
import type { Music } from '../contracts/generated/models';
import { useToast } from './useToast';
import { extractErrorMessage } from '../utils/errors';
import { useRoomCommandStore } from '../domains/realtime/roomCommandStore';
import { useRoomStore } from '../stores/room';
import { usePlatforms } from './usePlatforms';
import { useExternalPlaylist, parseNeteasePlaylistId } from './useExternalPlaylist';
import { clearSearchCache, hasMissingCovers, loadAlbumTracks, searchAlbums, searchTracks } from '../domains/search/searchService';

export type SearchType = 'song' | 'album' | 'playlist';
type ListMode = 'search' | 'playlist' | 'albumSearch' | 'album';

export function useSearchLogic() {
    const { success, error } = useToast();
    const { t } = useI18n();
    const playerStore = useRoomCommandStore();
    const roomStore = useRoomStore();

    const SONGS_CACHE_KEY = 'mp_search_songs';
    const ALBUMS_CACHE_KEY = 'mp_search_albums';

    const platform = ref('netease');
    const { platforms, supportsAlbumSearch, loadPlatforms } = usePlatforms(platform);
    const keyword = ref('');
    localStorage.removeItem(SONGS_CACHE_KEY);
    localStorage.removeItem(ALBUMS_CACHE_KEY);
    const songs = ref<Music[]>([]);
    const albums = ref<AlbumSummary[]>([]);
    const {
        playlistSongs,
        playlistId,
        currentPlaylistPage,
        canGoPlaylistNext,
        loadNeteasePlaylistPage,
        clearExternalPlaylist
    } = useExternalPlaylist();

    const loading = ref(false);
    const searchError = ref('');
    const hasSubmittedSearch = ref(false);
    const currentPage = ref(1);
    const canGoNext = ref(true);
    const SEARCH_LIMIT = 20;

    const listMode = ref<ListMode>('search');
    const searchType = ref<SearchType>('song');

    const albumSongs = ref<Record<string, Music[]>>({});
    const loadingAlbumIds = ref(new Set<string>());
    const expandedAlbumIds = ref(new Set<string>());
    let searchRequestSeq = 0;

    watch(platform, (newPlatform) => {
        if (newPlatform === 'local') {
            keyword.value = '';
            doSearch(1);
        }
    });

    const doSearch = async (page = 1) => {
        const requestSeq = ++searchRequestSeq;
        searchError.value = '';
        await clearSearchCache();
        const val = keyword.value.trim();
        const isLocal = platform.value === 'local';
        if (!val && searchType.value !== 'playlist' && !isLocal) return;

        const effectiveKeyword = (!val && isLocal) ? '%' : val;

        // 1. 歌单解析逻辑
        if (searchType.value === 'playlist') {
            const id = parseNeteasePlaylistId(val) || playlistId.value;
            if (!id) {
                error(t('search.invalidPlaylistId'));
                return;
            }

            platform.value = 'netease';

            try {
                loading.value = true;
                await loadNeteasePlaylistPage(id, page);
                if (requestSeq !== searchRequestSeq) return;
                listMode.value = 'playlist';
                hasSubmittedSearch.value = true;
                return;
            } catch (e) {
                if (requestSeq !== searchRequestSeq) return;
                searchError.value = extractErrorMessage(e, t('search.playlistFailed'));
                error(extractErrorMessage(e, t('search.playlistFailed')));
            } finally {
                if (requestSeq === searchRequestSeq) loading.value = false;
            }
            return;
        }


        // 2. 普通搜索
        currentPage.value = page;
        const offset = (page - 1) * SEARCH_LIMIT;

        listMode.value = searchType.value === 'album' && supportsAlbumSearch.value ? 'albumSearch' : 'search';
        hasSubmittedSearch.value = true;
        loading.value = true;
        expandedAlbumIds.value = new Set();
        loadingAlbumIds.value = new Set();
        
        try {
            if (searchType.value === 'album' && supportsAlbumSearch.value) {
                const data = await searchAlbums(platform.value, val, roomStore.currentRoomId);
                if (requestSeq !== searchRequestSeq) return;
                albums.value = data;
                canGoNext.value = false;
            } else {
                const data = await searchTracks(platform.value, effectiveKeyword, offset, SEARCH_LIMIT, roomStore.currentRoomId);
                if (requestSeq !== searchRequestSeq) return;
                songs.value = data;
                
                // 如果返回的数量达到 Limit，假设还有下一页
                canGoNext.value = data.length === SEARCH_LIMIT;

                const missingCoverCount = Array.isArray(data) ? hasMissingCovers(data) : 0;
                if (missingCoverCount > 0) {
                    console.warn(`[search] ${platform.value} results missing coverUrl: ${missingCoverCount}/${data.length}`);
                }
            }
        } catch (e) {
            if (requestSeq !== searchRequestSeq) return;
            console.error('Search failed:', e);
            searchError.value = extractErrorMessage(e, t('search.failed'));
            error(extractErrorMessage(e, t('search.failed')));
        } finally {
            if (requestSeq === searchRequestSeq) loading.value = false;
        }
    };

    const clearSearchState = () => {
        searchError.value = '';
        songs.value = [];
        albums.value = [];
        clearExternalPlaylist();
        albumSongs.value = {};
        loadingAlbumIds.value = new Set();
        expandedAlbumIds.value = new Set();
        hasSubmittedSearch.value = false;
        currentPage.value = 1;
        localStorage.removeItem(SONGS_CACHE_KEY);
        localStorage.removeItem(ALBUMS_CACHE_KEY);
    };

    const refreshPlatformsAndClear = async () => {
        await loadPlatforms(true);
        clearSearchState();
    };

    const nextPage = () => {
        if (loading.value) return;
        if (searchType.value === 'playlist') {
            if (!canGoPlaylistNext.value) return;
            doSearch(currentPlaylistPage.value + 1);
        } else {
            if (!canGoNext.value) return;
            doSearch(currentPage.value + 1);
        }
    };

    const prevPage = () => {
        if (loading.value) return;
        if (searchType.value === 'playlist') {
            if (currentPlaylistPage.value <= 1) return;
            doSearch(currentPlaylistPage.value - 1);
        } else {
            if (currentPage.value <= 1) return;
            doSearch(currentPage.value - 1);
        }
    };

    const addAllPlaylistSongs = () => {
        if (!playlistId.value) return;
        playerStore.enqueuePlaylist('netease', playlistId.value);
        success(t('search.addingPlaylist'));
    };

    const toggleAlbum = async (albumId: string) => {
        if (expandedAlbumIds.value.has(albumId)) {
            expandedAlbumIds.value.delete(albumId);
            return;
        }

        expandedAlbumIds.value.add(albumId);
        if (albumSongs.value[albumId]) return;

        try {
            loadingAlbumIds.value.add(albumId);
            const data = await loadAlbumTracks(platform.value, albumId, roomStore.currentRoomId);
            albumSongs.value[albumId] = data;
        } catch (e) {
            console.error('Failed to load album songs:', e);
            error(extractErrorMessage(e, t('search.failed')));
            expandedAlbumIds.value.delete(albumId);
        } finally {
            loadingAlbumIds.value.delete(albumId);
        }
    };

    return {
        platform,
        platforms,
        supportsAlbumSearch,
        loadPlatforms,
        keyword,
        songs,
        albums,
        playlistSongs,
        playlistId,
        loading,
        searchError,
        listMode,
        searchType,
        hasSubmittedSearch,
        currentPage,
        currentPlaylistPage,
        canGoNext,
        canGoPlaylistNext,
        albumSongs,
        loadingAlbumIds,
        expandedAlbumIds,
        doSearch,
        refreshPlatformsAndClear,
        nextPage,
        prevPage,
        addAllPlaylistSongs,
        toggleAlbum
    };
}

