import { defineAsyncComponent } from 'vue'

export const MODULE_MANIFEST = {
  userlist: {
    id: 'userlist' as const,
    label: { en: 'Users', zh: '用户列表' },
    icon: 'group',
    component: defineAsyncComponent(() => import('@/components/modules/UserListModule.vue')),
    minWidthPx: 280,
    maxInstances: 1,
    removable: true,
  },
  nowplaying: {
    id: 'nowplaying' as const,
    label: { en: 'Now Playing', zh: '正在播放' },
    icon: 'play_circle',
    component: defineAsyncComponent(() => import('@/components/modules/NowPlayingModule.vue')),
    minWidthPx: 300,
    maxInstances: 1,
    removable: false,   // 播放器始终存在
  },
  lyrics: {
    id: 'lyrics' as const,
    label: { en: 'Lyrics', zh: '歌词' },
    icon: 'lyrics',
    component: defineAsyncComponent(() => import('@/components/modules/LyricsModule.vue')),
    minWidthPx: 320,
    maxInstances: 1,
    removable: true,
  },
  chat: {
    id: 'chat' as const,
    label: { en: 'Chat', zh: '聊天' },
    icon: 'chat',
    component: defineAsyncComponent(() => import('@/components/modules/ChatModule.vue')),
    minWidthPx: 280,
    maxInstances: 1,
    removable: true,
  },
  'queue-playlists': {
    id: 'queue-playlists' as const,
    label: { en: 'Queue & Playlists', zh: '队列与歌单' },
    icon: 'queue_music',
    component: defineAsyncComponent(() => import('../components/modules/QueuePlaylistsModule.vue')),
    minWidthPx: 300,
    maxInstances: 1,
    removable: true,
  },
}

export type ModuleId = keyof typeof MODULE_MANIFEST

export function isModuleId(value: unknown): value is ModuleId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MODULE_MANIFEST, value)
}
