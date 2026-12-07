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
 * over the map); and over the map, the largest, and the smallest with the strength still beside the track.
 */
export const FLEET_CELL = { max: 64, min: 26, over: 36, overBeside: 24 };
/** The room the strength pill takes: its width beside a row, its height under a row, and under a column. */
export const FLEET_PILL = { wide: 120, high: 28, tall: 66 };

/** The track's length in tiles: `tiles` sea tiles and the island, with a gap of 0.2 tiles between them. */
export const trackSpan = (tiles: number): number => tiles + 1 + tiles * 0.2;

/**
 * Fits the fleet's track of `tiles` sea tiles into a board `w` by `h` px whose map leaves `sideRoom` px of
 * open sea at each side and `topRoom` px above and below it. Takes whichever place gives the biggest tiles.
 */
export function fitFleet(w: number, h: number, sideRoom: number, topRoom: number, tiles: number): FleetFit {
  const span = trackSpan(tiles);
  // Across the track, the ship with its glow takes 1.8 tiles. Around it go the fleet's padding, the gap
  // before the strength pill, and a margin.
  const column = (roomW: number, roomH: number) => Math.min((roomW - 8) / 1.8, (roomH - FLEET_PILL.tall - 40) / span);
  // A row, with the pill beside it or under it.
  const row = (roomW: number, roomH: number) =>
    Math.max(
      Math.min((roomW - FLEET_PILL.wide - 40) / span, (roomH - 8) / 1.8),
      Math.min((roomW - 30) / span, (roomH - FLEET_PILL.high - 12) / 1.8),
    );
  const fits: FleetFit[] = [
    { place: 'side', dir: 'down', cell: column(sideRoom, h), room: sideRoom },
    { place: 'side', dir: 'across', cell: row(sideRoom, h), room: sideRoom },
    { place: 'top', dir: 'across', cell: row(w, topRoom), room: topRoom },
  ];
  const best = fits.reduce((a, b) => (b.cell > a.cell ? b : a));
  if (best.cell >= FLEET_CELL.min) return { ...best, cell: Math.floor(Math.min(best.cell, FLEET_CELL.max)) };
  // Over the map, 8 px in from its sides. The pill goes under the track where it does not fit beside it.
  const beside = (w - 16 - FLEET_PILL.wide - 40) / span;
  const cell = beside >= FLEET_CELL.overBeside ? Math.min(beside, FLEET_CELL.over) : Math.min((w - 46) / span, FLEET_CELL.over);
  return { place: 'over', dir: 'across', cell: Math.floor(Math.max(cell, 12)), room: 0 };
}
