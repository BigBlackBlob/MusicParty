<template>
  <div class="layout-renderer-container flex flex-col h-full w-full overflow-hidden">
    <!-- Edit Mode Toolbar -->
    <Transition name="slide-fade">
      <EditModeToolbar v-if="layoutStore.isEditMode" />
    </Transition>

    <!-- Main Grid -->
    <div
      ref="gridRef"
      class="layout-grid flex-1 grid h-full w-full overflow-hidden"
      :style="gridStyle"
    >
      <template v-for="(col, index) in effectiveColumns" :key="'stage' in col ? 'video-stage' : col.id">
        <div v-if="'stage' in col" class="room-video-stage">
          <div class="room-video-stage__picture">
            <RoomVideoSlot name="stage" />
            <RoomVideoToolbar />
          </div>
        </div>
        <!-- Column -->
        <LayoutColumn
          v-else
          :column="col"
          @add-module="openModulePicker"
        />

        <!-- Resize Handle (except after last column) -->
        <ColumnResizeHandle
          v-if="'id' in col && layoutStore.isEditMode && normalColumns[index + 1]"
          :left-col-id="col.id"
          :right-col-id="normalColumns[index + 1]?.id ?? ''"
        />
      </template>
    </div>


    <!-- Module Picker Modal -->
    <Transition name="mp-modal-fade">
      <ModulePicker
        v-if="showModulePicker && activeColumnId !== null"
        :column-id="activeColumnId"
        @close="showModulePicker = false"
      />
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue';
import { useElementSize, useWindowSize } from '@vueuse/core';
import { useLayoutStore, type LayoutColumn as LayoutColumnState } from '../stores/layout';
import { useUiStore } from '../stores/ui';
import { dockedColumns, useVideoViewStore } from '../domains/playback/videoView';
import RoomVideoSlot from '../components/video/RoomVideoSlot.vue';
import RoomVideoToolbar from '../components/video/RoomVideoToolbar.vue';
import { MODULE_MANIFEST } from './moduleManifest';
import LayoutColumn from './LayoutColumn.vue';
import ColumnResizeHandle from './ColumnResizeHandle.vue';
import EditModeToolbar from './EditModeToolbar.vue';
import ModulePicker from './ModulePicker.vue';

const layoutStore = useLayoutStore();
const uiStore = useUiStore();
const videoView = useVideoViewStore();
const { width: windowWidth } = useWindowSize();
const gridRef = ref<HTMLElement | null>(null);
const { width: gridWidth } = useElementSize(gridRef);
const showModulePicker = ref(false);
const activeColumnId = ref<string | null>(null);
const DESKTOP_HORIZONTAL_PADDING = 40;
const BASE_STAGE_GAP = 18;
const MIN_STAGE_GAP = 10;
const MAX_STAGE_GAP = 26;
const STAGE_GAP_SCALE_FACTOR = 60;
const ZOOM_GAP_COMPRESSION = 12;

const stageGap = computed(() => (
  Math.round(Math.max(
    MIN_STAGE_GAP,
    Math.min(
      MAX_STAGE_GAP,
      BASE_STAGE_GAP
        + ((uiStore.mainStageScale - 1) * STAGE_GAP_SCALE_FACTOR)
        - ((uiStore.globalZoomLevel - 1) * ZOOM_GAP_COMPRESSION)
    )
  ))
));

const availableStageWidth = computed(() => Math.max(
  0,
  windowWidth.value / uiStore.globalZoomLevel - (DESKTOP_HORIZONTAL_PADDING * 2)
));

const columnMinWidth = (column: LayoutColumnState) => Math.max(
  0,
  ...column.modules.map(moduleId => MODULE_MANIFEST[moduleId]?.minWidthPx || 0)
);

const normalColumns = computed(() => {
  const sorted = layoutStore.sortedColumns;
  if (windowWidth.value > 1180 || layoutStore.isEditMode) return sorted;

  const handleWidth = layoutStore.isEditMode ? Math.max(0, sorted.length - 1) * 6 : 0;
  const gapWidth = Math.max(0, sorted.length - 1) * stageGap.value;
  const totalMinWidth = sorted.reduce((sum, column) => sum + columnMinWidth(column), handleWidth);

  const [first, second, ...remaining] = sorted;
  if (first && second && remaining.length && totalMinWidth + gapWidth > availableStageWidth.value) {
    return [
      { ...first, widthPercent: 50, modules: [...first.modules] },
      { ...second, widthPercent: 50, modules: [...second.modules, ...remaining.flatMap(column => column.modules)] }
    ];
  }
  
  return sorted;
});

const effectiveColumns = computed(() => videoView.isDocked && !layoutStore.isEditMode
  ? dockedColumns(layoutStore.sortedColumns)
  : normalColumns.value);

const gridStyle = computed(() => {
  const cols = effectiveColumns.value;
  if (windowWidth.value <= 1200 && !layoutStore.isEditMode) {
    const gapWidth = Math.max(0, cols.length - 1) * stageGap.value;
    // Budget against the grid itself so padding and zoom cannot add hidden overflow.
    const availableWidth = Math.max(0, gridWidth.value - gapWidth);
    const scale = Math.max(0, windowWidth.value - 1024);
    const minimumWidths = cols.map(column => {
      if ('stage' in column) return 0;
      if (column.modules.includes('nowplaying')) return Math.min(340, 320 + scale * 0.05);
      if (column.modules.includes('queue-playlists')) return Math.min(300, 288 + scale * 0.03);
      if (column.modules.includes('lyrics')) return 300;
      return 0;
    });
    const minimumTotal = minimumWidths.reduce((sum, width) => sum + width, 0);
    const remaining = Math.max(0, availableWidth - minimumTotal);
    const flexibleColumns = cols.map(column => 'stage' in column || (!column.modules.includes('nowplaying') && !column.modules.includes('queue-playlists')));
    const hasFlexibleColumn = flexibleColumns.some(Boolean);
    const weights = cols.map((column, index) => !hasFlexibleColumn || flexibleColumns[index] ? column.widthPercent : 0);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const compression = minimumTotal > 0 ? Math.min(1, availableWidth / minimumTotal) : 1;
    const widths = minimumWidths.map((minimum, index) => minimum * compression + (totalWeight > 0 ? remaining * (weights[index] ?? 0) / totalWeight : 0));

    return {
      // The last track absorbs subpixel rounding without extending past the grid.
      gridTemplateColumns: widths.map((width, index) => index === cols.length - 1 ? 'minmax(0, 1fr)' : `${width}px`).join(' '),
      columnGap: `${stageGap.value}px`,
      transition: 'grid-template-columns 0.2s ease'
    };
  }

  const templateParts: string[] = [];
  
  cols.forEach((col, index) => {
    // Column width
    // Use 1fr for the last column to absorb rounding errors
    if ('stage' in col) {
      templateParts.push('minmax(0, 1fr)');
    } else if (index === cols.length - 1 && (!videoView.isDocked || layoutStore.isEditMode)) {
      templateParts.push('1fr');
    } else {
      templateParts.push(`${col.widthPercent}%`);
    }
    
    if (layoutStore.isEditMode && index < cols.length - 1) {
      templateParts.push(layoutStore.isEditMode ? '6px' : '0px');
    }
  });
  
  return {
    gridTemplateColumns: templateParts.join(' '),
    columnGap: layoutStore.isEditMode ? '0px' : `${stageGap.value}px`,
    transition: 'grid-template-columns 0.2s ease'
  };
});


const openModulePicker = (columnId: string) => {
  activeColumnId.value = columnId;
  showModulePicker.value = true;
};
</script>

<style scoped>
.layout-grid {
  gap: 0;
  padding: 0;
}

.room-video-stage {
  container-type: size;
  display: grid;
  place-items: start center;
  min-width: 0;
  min-height: 0;
}

.room-video-stage__picture {
  --video-toolbar-height: 36px;
  width: min(100%, max(0px, (100cqh - var(--video-toolbar-height)) * 16 / 9));
}
</style>
