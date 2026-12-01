import type { Music } from '../contracts/generated/models';

type SongIdentity = Pick<Music, 'id'>;

export const makeAlbumSongSelectionKey = (platform: string, albumId: string, songId: string) => `${platform}:${albumId}:${songId}`;

export const isAlbumSongSelected = (selected: ReadonlySet<string>, platform: string, albumId: string, songId: string) =>
  selected.has(makeAlbumSongSelectionKey(platform, albumId, songId));

export const toggleAlbumSongSelection = (selected: Set<string>, platform: string, albumId: string, songId: string) => {
  const key = makeAlbumSongSelectionKey(platform, albumId, songId);
  if (selected.has(key)) {
    selected.delete(key);
  } else {
    selected.add(key);
  }
};

export const addAlbumSelections = (selected: Set<string>, platform: string, albumId: string, songs: readonly SongIdentity[]) => {
  songs.forEach(song => selected.add(makeAlbumSongSelectionKey(platform, albumId, song.id)));
};

export const clearAlbumSelections = (selected: Set<string>, platform: string, albumId: string, songs: readonly SongIdentity[]) => {
  songs.forEach(song => selected.delete(makeAlbumSongSelectionKey(platform, albumId, song.id)));
};

export const selectedAlbumSongs = <T extends SongIdentity>(selected: ReadonlySet<string>, platform: string, albumId: string, songs: readonly T[]) =>
  songs.filter(song => isAlbumSongSelected(selected, platform, albumId, song.id));

export const hasAlbumSelections = (selected: ReadonlySet<string>, platform: string, albumId: string, songs: readonly SongIdentity[]) =>
  songs.some(song => isAlbumSongSelected(selected, platform, albumId, song.id));
