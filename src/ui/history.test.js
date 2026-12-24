import { describe, expect, it } from 'vitest';
import { createHistory } from './history.js';

describe('createHistory', () => {
  it('goes back and forward, and a new change drops what was undone', () => {
    const history = createHistory({ n: 1 });
    history.push({ n: 2 });
    history.push({ n: 3 });
    expect(history.undo()).toEqual({ n: 2 });
    expect(history.undo()).toEqual({ n: 1 });
    expect(history.undo()).toBeNull();
    expect(history.redo()).toEqual({ n: 2 });
    history.push({ n: 4 });
    expect(history.canRedo).toBe(false);
    expect(history.undo()).toEqual({ n: 2 });
  });

  it('ignores a change that changes nothing', () => {
    const history = createHistory({ n: 1 });
    history.push({ n: 1 });
    expect(history.canUndo).toBe(false);
  });
});
