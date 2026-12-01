import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { isModuleId, MODULE_MANIFEST, type ModuleId } from '../layouts/moduleManifest';
import { isPlainObject } from '../utils/safeJsonStorage';

export interface LayoutColumn {
  id: string;
  order: number;
  widthPercent: number;
  modules: ModuleId[];
}

interface Layout {
  version: number;
  columnCount: number;
  columns: LayoutColumn[];
}

export const LAYOUT_STORAGE_KEY = 'mp-layout-v1';
export const MAX_MODULES_PER_COLUMN = 1;

const QUEUE_PLAYLISTS_MODULE = 'queue-playlists';
const QUEUE_PLAYLISTS_IDS = [QUEUE_PLAYLISTS_MODULE, 'queue', 'playlists'];

const DEFAULT_LAYOUT: Layout = {
  version: 3,
  columnCount: 3,
  columns: [
    { id: 'col-0', order: 0, widthPercent: 28, modules: ['nowplaying'] },
    { id: 'col-1', order: 1, widthPercent: 44, modules: ['lyrics'] },
    { id: 'col-2', order: 2, widthPercent: 28, modules: [QUEUE_PLAYLISTS_MODULE] }
  ]
};

const cloneDefaultLayout = (): Layout => ({
  ...DEFAULT_LAYOUT,
  columns: DEFAULT_LAYOUT.columns.map(column => ({ ...column, modules: [...column.modules] }))
});

const sanitizeLayout = (candidate: unknown): Layout => {
  if (!isPlainObject(candidate)) return cloneDefaultLayout();
  if (candidate.version !== DEFAULT_LAYOUT.version) return cloneDefaultLayout();
  if (!Array.isArray(candidate.columns) || candidate.columns.length < 2 || candidate.columns.length > 4) {
    return cloneDefaultLayout();
  }

  const defaultWidth = 100 / candidate.columns.length;
  const columns = candidate.columns
    .map((value: unknown, index) => {
      const column = isPlainObject(value) ? value : {};
      const { id, order, widthPercent, modules } = column;
      return {
        id: typeof id === 'string' && id ? id : `col-${index}`,
        order: typeof order === 'number' && Number.isFinite(order) ? order : index,
        widthPercent: typeof widthPercent === 'number' && Number.isFinite(widthPercent) ? widthPercent : defaultWidth,
        modules: Array.isArray(modules) ? modules.filter((id): id is string => typeof id === 'string') : []
      };
    })
    .sort((a, b) => a.order - b.order)
    .map((column, index) => ({ ...column, order: index }));

  // Reuse the merged module's position first, then the old queue, then the old playlists.
  const savedQueueId = QUEUE_PLAYLISTS_IDS.find(id => columns.some(column => column.modules.includes(id)));
  const placed = new Set<ModuleId>();
  const sanitizedColumns = columns.map((column): LayoutColumn => {
    const moduleIds = column.modules
      .filter(id => !QUEUE_PLAYLISTS_IDS.includes(id) || id === savedQueueId)
      .map(id => id === savedQueueId ? QUEUE_PLAYLISTS_MODULE : id)
      .filter(isModuleId);

    const modules = moduleIds.slice(0, MAX_MODULES_PER_COLUMN).filter((moduleId) => {
      const manifest = MODULE_MANIFEST[moduleId];
      if (manifest.maxInstances !== -1 && placed.has(moduleId)) return false;
      placed.add(moduleId);
      return true;
    });
    return { ...column, modules };
  });

  if (!placed.has('nowplaying')) {
    const playerColumn = sanitizedColumns.find(column => column.modules.length === 0)
      ?? sanitizedColumns.find(column => !column.modules.includes(QUEUE_PLAYLISTS_MODULE));
    playerColumn?.modules.unshift('nowplaying');
  }

  return {
    version: DEFAULT_LAYOUT.version,
    columnCount: sanitizedColumns.length,
    columns: sanitizedColumns
  };
};

const loadInitialLayout = () => {
  const savedLayout = localStorage.getItem(LAYOUT_STORAGE_KEY);
  if (!savedLayout) return cloneDefaultLayout();

  let candidate: unknown;
  try {
    candidate = JSON.parse(savedLayout);
  } catch {
    localStorage.removeItem(LAYOUT_STORAGE_KEY);
    return cloneDefaultLayout();
  }

  const layout = sanitizeLayout(candidate);
  const serialized = JSON.stringify(layout);
  if (serialized !== savedLayout) {
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, serialized);
    } catch {
      // The migrated layout still works when browser storage cannot be written.
    }
  }
  return layout;
};

export const useLayoutStore = defineStore('layout', () => {
  const isEditMode = ref(false);
  const layout = ref(loadInitialLayout());

  // Computed
  const sortedColumns = computed(() => {
    return [...layout.value.columns].sort((a, b) => a.order - b.order);
  });

  const placedModuleIds = computed(() => {
    return layout.value.columns.flatMap(col => col.modules);
  });

  const availableModules = computed(() => {
    return Object.values(MODULE_MANIFEST).filter(mod => {
      if (mod.maxInstances === -1) return true;
      const count = placedModuleIds.value.filter(id => id === mod.id).length;
      return count < mod.maxInstances;
    });
  });

  // Actions
  function enterEditMode() {
    isEditMode.value = true;
  }

  function exitEditMode() {
    isEditMode.value = false;
  }

  function resetToDefault() {
    layout.value = cloneDefaultLayout();
  }

  function setColumnCount(n: number) {
    if (!Number.isInteger(n) || n < 2 || n > 4) return;
    const currentCount = layout.value.columnCount;
    if (n === currentCount) return;

    const sortedColumns = [...layout.value.columns].sort((a, b) => a.order - b.order);
    const avgWidth = 100 / n;
    const newColumns = Array.from({ length: n }, (_, order): LayoutColumn => {
      const column = sortedColumns[order];
      const modules = column?.modules ?? [];
      return {
        id: column?.id ?? `col-${Date.now()}-${order}`,
        order,
        widthPercent: avgWidth,
        // Moving to fewer columns keeps the removed columns' modules in the last one.
        modules: order === n - 1 ? [...modules, ...sortedColumns.slice(n).flatMap(col => col.modules)] : modules
      };
    });

    layout.value.columnCount = n;
    layout.value.columns = newColumns;
  }

  function moveModule(moduleId: ModuleId, fromColId: string, toColId: string, toIndex?: number) {
    const fromCol = layout.value.columns.find(c => c.id === fromColId);
    const toCol = layout.value.columns.find(c => c.id === toColId);
    
    if (!fromCol || !toCol) return;
    if (fromCol !== toCol && toCol.modules.length >= MAX_MODULES_PER_COLUMN) return;

    const fromIndex = fromCol.modules.indexOf(moduleId);
    if (fromIndex === -1) return;

    // Remove from source
    fromCol.modules.splice(fromIndex, 1);
    
    // Add to destination
    if (toIndex !== undefined) {
      toCol.modules.splice(toIndex, 0, moduleId);
    } else {
      toCol.modules.push(moduleId);
    }
  }

  function addModule(moduleId: ModuleId, colId: string, index?: number) {
    const col = layout.value.columns.find(c => c.id === colId);
    if (!col) return;
    if (col.modules.length >= MAX_MODULES_PER_COLUMN) return;

    // Check manifest constraints
    const manifest = MODULE_MANIFEST[moduleId];
    if (!manifest) return;

    if (manifest.maxInstances !== -1) {
      const count = placedModuleIds.value.filter(id => id === moduleId).length;
      if (count >= manifest.maxInstances) return;
    }

    if (index !== undefined) {
      col.modules.splice(index, 0, moduleId);
    } else {
      col.modules.push(moduleId);
    }
  }

  function removeModule(moduleId: ModuleId, colId: string) {
    const col = layout.value.columns.find(c => c.id === colId);
    if (!col) return;

    const manifest = MODULE_MANIFEST[moduleId];
    if (manifest && !manifest.removable) return;

    const index = col.modules.indexOf(moduleId);
    if (index !== -1) {
      col.modules.splice(index, 1);
    }
  }

  function removeModuleById(moduleId: ModuleId) {
    const col = layout.value.columns.find(column => column.modules.includes(moduleId));
    if (col) removeModule(moduleId, col.id);
  }

  function swapColumns(indexA: number, indexB: number) {
    const cols = layout.value.columns;
    const a = cols[indexA];
    const b = cols[indexB];
    if (!a || !b) return;
    
    // Swap order
    [a.order, b.order] = [b.order, a.order];
  }

  function resizeColumns(leftColId: string, rightColId: string, deltaPercent: number) {
    const leftCol = layout.value.columns.find(c => c.id === leftColId);
    const rightCol = layout.value.columns.find(c => c.id === rightColId);
    
    if (!leftCol || !rightCol) return;

    const newLeftWidth = leftCol.widthPercent + deltaPercent;
    const newRightWidth = rightCol.widthPercent - deltaPercent;

    // Constraint: min 15% width
    if (newLeftWidth < 15 || newRightWidth < 15) return;

    leftCol.widthPercent = newLeftWidth;
    rightCol.widthPercent = newRightWidth;
  }

  // Persistence
  watch(layout, (newVal) => {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(newVal));
  }, { deep: true });

  return {
    layout,
    isEditMode,
    sortedColumns,
    placedModuleIds,
    availableModules,
    maxModulesPerColumn: MAX_MODULES_PER_COLUMN,
    enterEditMode,
    exitEditMode,
    resetToDefault,
    setColumnCount,
    moveModule,
    addModule,
    removeModule,
    removeModuleById,
    swapColumns,
    resizeColumns
  };
});
