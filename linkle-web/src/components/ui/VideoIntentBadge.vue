<template>
  <span
    class="material-symbols-outlined shrink-0 text-[16px] text-primary"
    role="img"
    :aria-label="t('streamPreference.queuedAsVideo')"
    :title="t('streamPreference.queuedAsVideo')"
  >movie</span>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>
