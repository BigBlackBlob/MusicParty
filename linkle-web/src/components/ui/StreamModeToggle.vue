<template>
  <div
    class="stream-mode-toggle"
    role="radiogroup"
    :aria-label="label"
  >
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="preferredStream === option.value"
      class="stream-mode-toggle__option"
      :class="{ 'stream-mode-toggle__option--active': preferredStream === option.value }"
      :title="option.title"
      @click="select(option.value)"
    >
      <span class="material-symbols-outlined stream-mode-toggle__icon" aria-hidden="true">{{ option.icon }}</span>
      <span class="stream-mode-toggle__text">{{ option.text }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  PREFERRED_STREAM_AUDIO,
  PREFERRED_STREAM_VIDEO,
  useStreamPreferenceStore,
  type PreferredStream,
} from '../../domains/playback/streamPreference'

const { t } = useI18n()
const preference = useStreamPreferenceStore()

const preferredStream = computed(() => preference.preferredStream)

const options = computed(() => [
  {
    value: PREFERRED_STREAM_AUDIO,
    icon: 'graphic_eq',
    text: t('streamPreference.audio'),
    title: t('streamPreference.audioHint'),
  },
  {
    value: PREFERRED_STREAM_VIDEO,
    icon: 'movie',
    text: t('streamPreference.video'),
    title: t('streamPreference.videoHint'),
  },
])

const label = computed(() => t('streamPreference.label'))

function select(value: PreferredStream): void {
  preference.setPreferredStream(value)
}
</script>

<style scoped>
.stream-mode-toggle {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-full, 9999px);
  background: var(--surface-control);
  border: 1px solid var(--border-subtle);
}

.stream-mode-toggle__option {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border: 0;
  border-radius: var(--radius-full, 9999px);
  background: transparent;
  color: var(--text-tertiary);
  font-size: 11px;
  font-weight: 700;
  line-height: 1.2;
  cursor: pointer;
  transition: background var(--motion-exit, 150ms) ease, color var(--motion-exit, 150ms) ease;
}

.stream-mode-toggle__option:hover {
  color: var(--text-primary);
}

.stream-mode-toggle__option:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.stream-mode-toggle__option--active {
  background: var(--surface-raised);
  color: var(--accent);
}

.stream-mode-toggle__icon {
  font-size: 14px;
  font-variation-settings: 'FILL' 1;
}
</style>
