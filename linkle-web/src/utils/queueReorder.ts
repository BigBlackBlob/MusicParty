import type { SortableEvent } from 'sortablejs';
import type { QueueItem } from '../contracts/generated/models';

type QueueIdentity = Pick<QueueItem, 'queueId'>;
type QueueId = QueueIdentity['queueId'];
export type QueueReorderPosition = 'before' | 'after';

interface QueueReorderMove {
  oldIndex: number;
  newIndex: number;
  queueId?: QueueId | null;
  targetQueueId?: QueueId | null;
  position?: QueueReorderPosition;
}

interface QueueReorderPayload extends QueueReorderMove {
  queueId: QueueId;
  targetQueueId: QueueId;
  position: QueueReorderPosition;
}

export const buildQueueReorderPayload = (
  queue: readonly Partial<QueueIdentity>[],
  oldIndex: number | undefined,
  newIndex: number | undefined,
): QueueReorderPayload | null => {
  if (!Array.isArray(queue) || oldIndex === undefined || newIndex === undefined || oldIndex === newIndex) return null;
  if (oldIndex < 0 || newIndex < 0 || oldIndex >= queue.length || newIndex >= queue.length) return null;

  const moved = queue[oldIndex];
  const target = queue[newIndex];
  if (!moved?.queueId || !target?.queueId) {
    return null;
  }

  return {
    oldIndex,
    newIndex,
    queueId: moved.queueId,
    targetQueueId: target.queueId,
    position: oldIndex < newIndex ? 'after' : 'before'
  };
};

const queueIdOf = (element: Element | null | undefined) =>
  element?.getAttribute('data-queue-id') || '';

export const isQueueReorderSourceCurrent = (
  queue: readonly QueueIdentity[],
  evt: Pick<SortableEvent, 'item' | 'oldIndex'> | null | undefined,
) => {
  const movedId = queueIdOf(evt?.item);
  return Boolean(movedId && evt?.oldIndex !== undefined && Array.isArray(queue) && queue[evt.oldIndex]?.queueId === movedId);
};

export const buildQueueReorderPayloadFromDom = (
  evt: Pick<SortableEvent, 'item' | 'oldIndex' | 'newIndex'> | null | undefined,
): QueueReorderPayload | null => {
  if (!evt) return null;
  const { oldIndex, newIndex } = evt;
  if (oldIndex === undefined || newIndex === undefined || oldIndex === newIndex) return null;
  const movedId = queueIdOf(evt.item);
  if (!movedId) return null;

  const previousId = queueIdOf(evt.item.previousElementSibling);
  if (previousId) {
    return {
      oldIndex,
      newIndex,
      queueId: movedId,
      targetQueueId: previousId,
      position: 'after'
    };
  }

  const nextId = queueIdOf(evt.item.nextElementSibling);
  if (nextId) {
    return {
      oldIndex,
      newIndex,
      queueId: movedId,
      targetQueueId: nextId,
      position: 'before'
    };
  }

  return null;
};

export const applyQueueReorder = <T extends QueueIdentity>(
  queue: T[],
  { oldIndex, newIndex, queueId, targetQueueId, position = 'before' }: QueueReorderMove,
): T[] => {
  const snapshot: T[] = Array.isArray(queue) ? [...queue] : [];
  if (snapshot.length < 2) return snapshot;

  const sourceIndex = queueId ? snapshot.findIndex(item => item.queueId === queueId) : oldIndex;
  if (sourceIndex < 0 || sourceIndex >= snapshot.length) return snapshot;

  const [item] = snapshot.splice(sourceIndex, 1);
  if (!item) return snapshot;
  let insertIndex = newIndex;

  if (targetQueueId) {
    const targetIndex = snapshot.findIndex(candidate => candidate.queueId === targetQueueId);
    if (targetIndex < 0) return queue;
    insertIndex = position === 'after' ? targetIndex + 1 : targetIndex;
  }

  if (!Number.isFinite(insertIndex)) return queue;
  insertIndex = Math.max(0, Math.min(insertIndex, snapshot.length));
  snapshot.splice(insertIndex, 0, item);
  return snapshot;
};

// Sortable moves the dragged node itself, behind Vue's back. Put it back at the
// sibling captured on drag start so Vue re-renders the order from the store.
export const restoreDraggedNode = (evt: { from: Element; item: Element } | null | undefined, anchor: Node | null) => {
  const parent = evt?.from;
  if (!parent || evt.item?.parentNode !== parent) return false;
  if (anchor && anchor.parentNode !== parent) return false;
  parent.insertBefore(evt.item, anchor ?? null);
  return true;
};
