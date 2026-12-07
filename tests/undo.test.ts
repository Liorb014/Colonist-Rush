import { describe, expect, it } from 'vitest';
import { UndoHistory } from '../src/ui/undo';

describe('undo and redo in the map editor', () => {
  it('steps back and forth through changes', () => {
    const h = new UndoHistory();
    expect(h.canUndo).toBe(false);
    expect(h.undo('a')).toBeNull();
    h.record('a', 'b');
    h.record('b', 'c');
    expect([h.canUndo, h.canRedo]).toEqual([true, false]);
    expect(h.undo('c')).toBe('b');
    expect(h.undo('b')).toBe('a');
    expect([h.canUndo, h.canRedo]).toEqual([false, true]);
    expect(h.undo('a')).toBeNull();
    expect(h.redo('a')).toBe('b');
    expect(h.redo('b')).toBe('c');
    expect(h.redo('c')).toBeNull();
    expect(h.undo('c')).toBe('b');
  });

  it('skips a change that changed nothing', () => {
    const h = new UndoHistory();
    h.record('a', 'a');
    expect(h.canUndo).toBe(false);
  });

  it('forgets what could be redone once something new changes', () => {
    const h = new UndoHistory();
    h.record('a', 'b');
    expect(h.undo('b')).toBe('a');
    expect(h.canRedo).toBe(true);
    h.record('a', 'x');
    expect(h.canRedo).toBe(false);
    expect(h.undo('x')).toBe('a');
  });

  it('keeps only so many steps', () => {
    const h = new UndoHistory(3);
    for (let i = 1; i <= 5; i++) h.record(String(i - 1), String(i));
    const back: string[] = [];
    for (let now = '5', s = h.undo(now); s !== null; now = s, s = h.undo(now)) back.push(s);
    expect(back).toEqual(['4', '3', '2']);
  });
});
