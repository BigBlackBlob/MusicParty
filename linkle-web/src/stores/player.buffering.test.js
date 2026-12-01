import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useAudioPlaybackStore } from '../domains/playback/audioPlaybackStore';
import { useRoomRealtimeCoordinator } from '../domains/realtime/roomRealtimeCoordinator';

const readSrc = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('buffering progress + reload position restore', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('player store exposes reset bufferedMs state', () => {
    const player = useAudioPlaybackStore();
    const coordinator = useRoomRealtimeCoordinator();
    expect(player.bufferedMs).toBe(0);
    player.bufferedMs = 12345;
    expect(player.bufferedMs).toBe(12345);
    coordinator.resetRoomState();
    expect(player.bufferedMs).toBe(0);
  });

  it('useAudioEngine tracks buffered ranges and restores position after reload (source-level)', () => {
    const src = readSrc('src/composables/useAudioEngine.ts');
    // 缓冲进度采集
    expect(src).toContain('updateBufferedMs');
    expect(src).toContain('audio.buffered');
    expect(src).toContain('bufferedMs');
    // 重载后位置恢复，避免从开头播放
    expect(src).toContain('pendingResumePositionMs');
    expect(src).toContain('audio.currentTime = restoreMs / 1000');
    // 重试路径不再直接 safePlay（由 canplay -> checkAutoPlay 恢复进度后再播放）
    expect(src).not.toContain('currentAudio.load();\n            safePlay();');
  });

  it('ProgressScrubber exposes a loaded (buffered) range layer', () => {
    const src = readSrc('src/components/ui/ProgressScrubber.vue');
    expect(src).toContain('loadedMs');
    expect(src).toContain('loadedPercent');
    expect(src).toContain('progress-loaded');
  });

  it('NowPlayingModule renders the buffered range behind the played range', () => {
    const src = readSrc('src/components/modules/NowPlayingModule.vue');
    expect(src).toContain('bufferedPercent');
    expect(src).toContain('progress-loaded');
  });

  it('PlayerControl renders the buffered range behind the played range', () => {
    const src = readSrc('src/components/PlayerControl.vue');
    expect(src).toContain('bufferedPercent');
    expect(src).toContain('audio.bufferedMs');
  });

  it('useNowPlayingViewModel exposes bufferedPercent', () => {
    const src = readSrc('src/composables/useNowPlayingViewModel.ts');
    expect(src).toContain('bufferedPercent');
    expect(src).toContain('audio.bufferedMs');
  });

  it('useAudioEngine lets the media element recover stalls without reloading its source', () => {
    const src = readSrc('src/composables/useAudioEngine.ts');
    expect(src).not.toContain('playbackRate =');
    expect(src).not.toContain('audio.src = currentSrc');
    expect(src).not.toContain('audio.src = currentSrc');
    expect(src).toContain('isActuallyStalled');
    expect(src).toContain("reason === 'emptied'");
    expect(src).toContain("reason === 'suspend'");
  });

  it('native audio filters stalled events via isActuallyStalled and drops emptied', () => {
    const src = readSrc('src/components/NativeAudioPlayerAdapter.vue');
    expect(src).toContain('isActuallyStalled');
    // emptied 事件不再触发 onPlaybackStalled
    expect(src).not.toContain("@emptied=\"onPlaybackStalled('emptied')\"");
  });
});
