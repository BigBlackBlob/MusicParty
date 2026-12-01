import { describe, expect, it } from 'vitest';
import { applyQueueReorder, buildQueueReorderPayload, buildQueueReorderPayloadFromDom, isQueueReorderSourceCurrent, restoreDraggedNode } from './queueReorder';

const queue = [
  { queueId: 'a' },
  { queueId: 'b' },
  { queueId: 'c' },
  { queueId: 'd' }
];

describe('buildQueueReorderPayload', () => {
  it('uses after when an item is dragged downward to a later index', () => {
    expect(buildQueueReorderPayload(queue, 0, 2)).toEqual({
      oldIndex: 0,
      newIndex: 2,
      queueId: 'a',
      targetQueueId: 'c',
      position: 'after'
    });
  });

  it('uses before when an item is dragged upward to an earlier index', () => {
    expect(buildQueueReorderPayload(queue, 3, 1)).toEqual({
      oldIndex: 3,
      newIndex: 1,
      queueId: 'd',
      targetQueueId: 'b',
      position: 'before'
    });
  });

  it('skips payloads that cannot be verified by queue id', () => {
    expect(buildQueueReorderPayload([{ queueId: 'a' }, {}], 0, 1)).toBeNull();
    expect(buildQueueReorderPayload(queue, 1, 1)).toBeNull();
  });
});

describe('buildQueueReorderPayloadFromDom', () => {
  const item = (id: string) => {
    const element = document.createElement('div');
    element.dataset.queueId = id;
    return element;
  };

  it('places the moved item after its previous DOM sibling when dropped in the middle or bottom', () => {
    const first = item('a');
    const moved = item('b');
    const third = item('c');
    const list = document.createElement('div');
    list.append(first, third, moved);

    expect(buildQueueReorderPayloadFromDom({ oldIndex: 1, newIndex: 2, item: moved })).toEqual({
      oldIndex: 1,
      newIndex: 2,
      queueId: 'b',
      targetQueueId: 'c',
      position: 'after'
    });
  });

  it('places the moved item before its next DOM sibling when dropped at the top', () => {
    const moved = item('c');
    const first = item('a');
    const second = item('b');
    const list = document.createElement('div');
    list.append(moved, first, second);

    expect(buildQueueReorderPayloadFromDom({ oldIndex: 2, newIndex: 0, item: moved })).toEqual({
      oldIndex: 2,
      newIndex: 0,
      queueId: 'c',
      targetQueueId: 'a',
      position: 'before'
    });
  });

  it('returns null when DOM neighbors are missing', () => {
    const moved = item('a');
    expect(buildQueueReorderPayloadFromDom({ oldIndex: 0, newIndex: 1, item: moved })).toBeNull();
  });

  it('requires both Sortable indices even when the DOM identifies the reordered rows', () => {
    const moved = item('a');
    const list = document.createElement('div');
    list.append(item('b'), moved);

    expect(buildQueueReorderPayloadFromDom({ oldIndex: undefined, newIndex: 1, item: moved })).toBeNull();
    expect(buildQueueReorderPayloadFromDom({ oldIndex: 0, newIndex: undefined, item: moved })).toBeNull();
    expect(buildQueueReorderPayload(queue, 0, undefined)).toBeNull();
  });
});

describe('isQueueReorderSourceCurrent', () => {
  it('only permits the index fallback when the dragged DOM item still matches the queue source', () => {
    const item = document.createElement('div');
    item.dataset.queueId = 'a';

    expect(isQueueReorderSourceCurrent(queue, { item, oldIndex: 0 })).toBe(true);
    expect(isQueueReorderSourceCurrent([{ queueId: 'b' }, ...queue.slice(1)], { item, oldIndex: 0 })).toBe(false);
  });
});

describe('applyQueueReorder', () => {
  it('optimistically mirrors a downward by-id reorder', () => {
    expect(applyQueueReorder(queue, {
      oldIndex: 0,
      newIndex: 2,
      queueId: 'a',
      targetQueueId: 'c',
      position: 'after'
    }).map(item => item.queueId)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('optimistically mirrors an upward by-id reorder', () => {
    expect(applyQueueReorder(queue, {
      oldIndex: 3,
      newIndex: 1,
      queueId: 'd',
      targetQueueId: 'b',
      position: 'before'
    }).map(item => item.queueId)).toEqual(['a', 'd', 'b', 'c']);
  });
});

describe('restoreDraggedNode', () => {
  const list = () => {
    const parent = document.createElement('div');
    for (const id of ['a', 'b', 'c']) {
      const row = document.createElement('div');
      row.dataset.queueId = id;
      parent.appendChild(row);
    }
    return parent;
  };
  const order = (parent: HTMLElement) => [...parent.children].map(row => row.getAttribute('data-queue-id'));

  it('puts a Sortable-moved row back so Vue owns the order', () => {
    const parent = list();
    const [item] = parent.children;
    if (!item) throw new Error('Missing dragged row');
    const anchor = item.nextSibling;
    parent.appendChild(item);
    expect(order(parent)).toEqual(['b', 'c', 'a']);
    expect(restoreDraggedNode({ from: parent, item }, anchor)).toBe(true);
    expect(order(parent)).toEqual(['a', 'b', 'c']);
  });

  it('restores the last row when it had no following sibling', () => {
    const parent = list();
    const [first, , item] = parent.children;
    if (!first || !item) throw new Error('Missing fixture rows');
    parent.insertBefore(item, first);
    expect(restoreDraggedNode({ from: parent, item }, null)).toBe(true);
    expect(order(parent)).toEqual(['a', 'b', 'c']);
  });

  it('leaves the DOM alone when the anchor is no longer in the list', () => {
    const parent = list();
    const [item, anchor] = parent.children;
    if (!item || !anchor) throw new Error('Missing fixture rows');
    anchor.remove();
    expect(restoreDraggedNode({ from: parent, item }, anchor)).toBe(false);
  });
});
