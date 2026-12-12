import { describe, expect, it } from 'vitest';
import { FLEET_CELL, FLEET_PILL, fitFleet, trackSpan, type FleetFit } from '../src/ui/fleet';
import { RAID } from '../src/game/types';

const span = trackSpan(RAID.track);

/** The board's open sea around a map of this shape (width / height), fitted in the middle as the board's SVG does. */
function rooms(w: number, h: number, aspect: number): [number, number] {
  const scale = Math.min(w / aspect, h);
  return [(w - aspect * scale) / 2, (h - scale) / 2];
}

/** Whether the track, the ship with its glow, and the strength pill fit in the room the fit gives them. */
function fits(f: FleetFit, w: number, h: number): boolean {
  const c = f.cell;
  if (f.place === 'over') return f.dir === 'down' ? span * c + 22 + FLEET_PILL.h <= h - 16 : span * c + 20 <= w - 16;
  const [roomW, roomH] = f.place === 'side' ? [f.room, h] : [w, f.room];
  // Under a column the pill shrinks to the column's width (see FLEET_PILL), so only the track has to fit.
  if (f.dir === 'down') return 1.8 * c <= roomW && span * c + 22 + FLEET_PILL.h <= roomH;
  const beside = span * c + 30 + FLEET_PILL.w <= roomW && Math.max(1.8 * c, FLEET_PILL.h) <= roomH;
  const under = Math.max(span * c, FLEET_PILL.w) + 20 <= roomW && 1.8 * c + 12 + FLEET_PILL.h <= roomH;
  return beside || under;
}

describe('the raider fleet around the map', () => {
  it('runs down the open sea beside a map on a wide board', () => {
    const [side, top] = rooms(1036, 525, 1.28);
    const f = fitFleet(1036, 525, side, top, RAID.track);
    expect(f).toMatchObject({ place: 'side', dir: 'down' });
    expect(f.cell).toBeGreaterThanOrEqual(40);
  });

  it('keeps running down the side sea when that sea is narrower than the pill', () => {
    const [side, top] = rooms(810, 589, 1.1);
    expect(side).toBeLessThan(FLEET_PILL.w);
    const f = fitFleet(810, 589, side, top, RAID.track);
    expect(f).toMatchObject({ place: 'side', dir: 'down' });
    expect(f.cell).toBeGreaterThanOrEqual(FLEET_CELL.min);
  });

  it('runs down the side sea even where a row would get bigger tiles', () => {
    const [side, top] = rooms(1026, 339, 1.1);
    const f = fitFleet(1026, 339, side, top, RAID.track);
    expect(f).toMatchObject({ place: 'side', dir: 'down' });
  });

  it('lies across the side sea when the board is too short for a column', () => {
    const [side, top] = rooms(732, 128, 1.28);
    const f = fitFleet(732, 128, side, top, RAID.track);
    expect(f).toMatchObject({ place: 'side', dir: 'across' });
    expect(f.cell).toBeGreaterThanOrEqual(FLEET_CELL.min);
  });

  it('goes above the map on a tall board', () => {
    const [side, top] = rooms(700, 900, 1.28);
    const f = fitFleet(700, 900, side, top, RAID.track);
    expect(f).toMatchObject({ place: 'top', dir: 'across' });
    expect(f.cell).toBeGreaterThanOrEqual(40);
  });

  it('floats over the map when the map fills the board, with its strength under the track on a phone', () => {
    const [side, top] = rooms(370, 330, 1.28);
    const f = fitFleet(370, 330, side, top, RAID.track);
    expect(f.place).toBe('over');
    expect(f.room).toBe(0);
    // Too narrow for the pill beside the track, so the track gets the whole width.
    expect(f.cell).toBeGreaterThan((370 - 16 - FLEET_PILL.w - 40) / span);
  });

  it('floats down the side of the map where the map fills a desktop board', () => {
    const [side, top] = rooms(786, 553, 1.745);
    const f = fitFleet(786, 553, side, top, RAID.track);
    expect(f).toMatchObject({ place: 'over', dir: 'down', room: 0 });
    expect(f.cell).toBeGreaterThanOrEqual(FLEET_CELL.overDown);
  });

  it('never grows past the largest tile size', () => {
    expect(fitFleet(3000, 900, 1100, 0, RAID.track).cell).toBe(FLEET_CELL.max);
  });

  it('always fits in the room it takes, from phones to wide screens', () => {
    for (const aspect of [0.9, 1.28, 1.8]) {
      for (let w = 320; w <= 2400; w += 97) {
        for (let h = 120; h <= 1300; h += 61) {
          const [side, top] = rooms(w, h, aspect);
          const f = fitFleet(w, h, side, top, RAID.track);
          expect(fits(f, w, h), `${w}x${h} (map ${aspect}): ${JSON.stringify(f)}`).toBe(true);
          if (f.place !== 'over') expect(f.cell).toBeGreaterThanOrEqual(FLEET_CELL.min);
        }
      }
    }
  });
});
