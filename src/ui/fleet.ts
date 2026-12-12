/** Guards & Raiders: where the raider fleet's track goes around the map, and how big its tiles are. */
export interface FleetFit {
  /** In the open sea beside the map or above it, or floating over the top of the map. */
  place: 'side' | 'top' | 'over';
  /** The track runs down a column or across a row. */
  dir: 'down' | 'across';
  /** A tile's size in px. */
  cell: number;
  /** The open sea it sits in: its width beside the map, its height above it (0 over the map). */
  room: number;
}

/**
 * Tile sizes in px: the largest; the smallest that still goes in the open sea (below it the fleet floats
 * over the map); and over the map, the largest, the smallest for a column down its side, and the smallest
 * across its top with the pill still beside the track.
 */
export const FLEET_CELL = { max: 64, min: 26, over: 36, overDown: 28, overBeside: 24 };
/**
 * The pill: the fleet's step counter over its strength against the guards' defense, laid out across. Its
 * size beside or under a row; under a column it shrinks to the column's width, down to `narrow`, and where
 * the column is narrower still it reaches out over the map's edge.
 */
export const FLEET_PILL = { w: 124, h: 52, narrow: 76 };

/** The track's length in tiles: `tiles` sea tiles and the island, with a gap of 0.2 tiles between them. */
export const trackSpan = (tiles: number): number => tiles + 1 + tiles * 0.2;

/**
 * Fits the fleet's track of `tiles` sea tiles into a board `w` by `h` px whose map leaves `sideRoom` px of
 * open sea at each side and `topRoom` px above and below it. The track runs down the side sea wherever its
 * tiles come out big enough there; otherwise it takes whichever place gives the biggest tiles.
 */
export function fitFleet(w: number, h: number, sideRoom: number, topRoom: number, tiles: number): FleetFit {
  const span = trackSpan(tiles);
  const P = FLEET_PILL;
  // Across the track, the ship with its glow takes 1.8 tiles. Around it go the fleet's padding, the gap
  // before the pill, and a margin. Under a column the pill shrinks to the column's width (see FLEET_PILL).
  const column = (roomW: number, roomH: number) => Math.min((roomW - 8) / 1.8, (roomH - P.h - 40) / span);
  // A row, with the pill beside it (as tall as the room lets) or under it (as wide).
  const row = (roomW: number, roomH: number) =>
    Math.max(
      roomH - 8 < P.h ? 0 : Math.min((roomW - P.w - 40) / span, (roomH - 8) / 1.8),
      roomW - 30 < P.w ? 0 : Math.min((roomW - 30) / span, (roomH - P.h - 12) / 1.8),
    );
  const down: FleetFit = { place: 'side', dir: 'down', cell: column(sideRoom, h), room: sideRoom };
  if (down.cell >= FLEET_CELL.min) return { ...down, cell: Math.floor(Math.min(down.cell, FLEET_CELL.max)) };
  const fits: FleetFit[] = [
    { place: 'side', dir: 'across', cell: row(sideRoom, h), room: sideRoom },
    { place: 'top', dir: 'across', cell: row(w, topRoom), room: topRoom },
  ];
  const best = fits.reduce((a, b) => (b.cell > a.cell ? b : a));
  if (best.cell >= FLEET_CELL.min) return { ...best, cell: Math.floor(Math.min(best.cell, FLEET_CELL.max)) };
  // Over the map, 8 px in from its edges: down its side where the board is tall enough, otherwise across
  // its top, with the pill under the track where it does not fit beside it.
  const overDown = Math.min((h - 16 - P.h - 30) / span, FLEET_CELL.over);
  if (overDown >= FLEET_CELL.overDown) return { place: 'over', dir: 'down', cell: Math.floor(overDown), room: 0 };
  const beside = (w - 16 - P.w - 40) / span;
  const cell = beside >= FLEET_CELL.overBeside ? Math.min(beside, FLEET_CELL.over) : Math.min((w - 46) / span, FLEET_CELL.over);
  return { place: 'over', dir: 'across', cell: Math.floor(Math.max(cell, 12)), room: 0 };
}
