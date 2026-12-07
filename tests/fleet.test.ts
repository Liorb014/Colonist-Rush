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
  if (f.place === 'over') return span * c + 20 <= w - 16;
  const [roomW, roomH] = f.place === 'side' ? [f.room, h] : [w, f.room];
  if (f.dir === 'down') return 1.8 * c <= roomW && span * c + 22 + FLEET_PILL.tall <= roomH;
  const beside = span * c + 30 + FLEET_PILL.wide <= roomW && 1.8 * c <= roomH;
  const under = span * c + 20 <= roomW && 1.8 * c + 12 + FLEET_PILL.high <= roomH;
  return beside || under;
}

describe('the raider fleet around the map', () => {
  it('runs down the open sea beside a map on a wide board', () => {
    const [side, top] = rooms(1036, 525, 1.28);
    const f = fitFleet(1036, 525, side, top, RAID.track);
    expect(f).toMatchObject({ place: 'side', dir: 'down' });
    expect(f.cell).toBeGreaterThanOrEqual(40);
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
    expect(f.cell).toBeGreaterThan((370 - 16 - FLEET_PILL.wide - 40) / span);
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
