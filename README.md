# Colonist Rush

A hex-island settlement and trading game for the browser. Every match grows a new island, and you race the AI captains to 10 victory points by founding outposts, raising strongholds, trading, and steering the Storm onto your rivals.

## Play

```powershell
npm.cmd install
npm.cmd run dev
```

Then open http://localhost:5173. (On Windows PowerShell, `npm.cmd` avoids the "npm.ps1 cannot be loaded" script-policy error; plain `npm` works in other shells.)

| Command | What it does |
| --- | --- |
| `npm.cmd run dev` | Dev server with hot reload |
| `npm.cmd test` | Engine tests, including 40 full bot-vs-bot games |
| `npm.cmd run build` | Type-check and build a static site into `dist/` |

## Rules in short

- **Setup:** everyone places an outpost and a road, then again in reverse order. Your second outpost pays out immediately.
- **Rolling:** every tile showing the dice total pays its resource to each outpost (1) and stronghold (2) touching it.
- **Rush rolls:** doubles make every producing tile pay out twice (can be turned off).
- **A 7 brings the Storm:** anyone with more than 7 cards discards half; the roller moves the Storm (its tile stops producing) and robs a neighbor.
- **Building:** outposts need a free corner on your road, two steps from any building.
- **Trading:** 4:1 with the bank, 3:1 or 2:1 at harbors you've settled, or offer deals to other players.
- **Bonuses:** Longest Road (5+ in a chain) and Warden (3+ Scouts played) are worth 2 VP each.

| Build | Cost | Gives |
| --- | --- | --- |
| Road | 🌲 🧱 | Extends your network |
| Outpost | 🌲 🧱 🐑 🌾 | 1 VP |
| Stronghold | 🌾🌾 ⛏️⛏️⛏️ | Upgrades an outpost: 2 VP, double yield |
| Rush card | 🐑 🌾 ⛏️ | Scout, Windfall, Trailblazer, Embargo or Landmark |

Keyboard: `Space` roll, `E` end turn, `Esc` cancel.

## Project layout

```
src/
  game/        rules engine, no DOM: runs in tests and in the browser
    board.ts   island generator: shape, tiles, number tokens, harbors
    game.ts    game state and every rule (setup, rolls, Storm, building, cards, trades, bonuses, win)
    ai.ts      bot players
    rng.ts     seeded random numbers, so any game can be replayed from its seed
    types.ts   shared types, costs, names and icons
  ui/
    board-view.ts  SVG board
    game-view.ts   HUD, dock, modals, bot pacing
  main.ts      start screen
tests/         Vitest suite
```

## Ideas for next steps

- Online multiplayer (rooms over WebSockets)
- Bots that propose trades to you
- Turn timer, sound effects and animations
- Bigger islands for 5–6 players
