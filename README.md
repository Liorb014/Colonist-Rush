# Colonist Rush

A hex-island settlement and trading game for the browser. Every match grows a new island, and you race friends or AI captains to 10 victory points by founding outposts, raising strongholds, trading, and steering the Storm onto your rivals.

## Play

```powershell
npm.cmd install
npm.cmd run dev
```

Then open http://localhost:5173. (On Windows PowerShell, `npm.cmd` avoids the "npm.ps1 cannot be loaded" script-policy error; plain `npm` works in other shells.)

| Command | What it does |
| --- | --- |
| `npm.cmd run dev` | Dev server with hot reload; online rooms work on this machine |
| `npm.cmd run dev:lan` | Same, reachable by others on your Wi-Fi |
| `npm.cmd test` | Engine and server tests, including 40 full bot-vs-bot games |
| `npm.cmd run build` | Type-check and build the site into `dist/` |
| `npm.cmd start` | Serve `dist/` and the online rooms on port 8787 (set `PORT` to change) |

## Play online

1. Click **Create a room**. You get a 4-letter code and a link to share.
2. Friends open the link, or type the code and click **Join**.
3. The host can fill empty seats with bots, pick the VP target and Rush rolls, then **Start game**.

In a game there is chat, and on your turn **Trade** can send an offer to everyone: each player accepts or declines, and you pick who to trade with. If someone's connection drops, their seat is held for them; after 20 seconds a bot plays it until they come back. Refreshing the page puts you back in your seat.

**Playing with friends on the same Wi-Fi:** run `npm.cmd run dev:lan` (or `npm.cmd run build` then `npm.cmd start`). The lobby then shows a link with your network address for friends to open. Windows may ask to let Node.js through the firewall: allow it on private networks.

**Playing over the internet:** run `npm.cmd run build` and `npm.cmd start` on any host that runs Node (a VPS, Render, Fly.io, Railway…) and share its address. Use HTTPS in front of it: the game connects back over `wss://` automatically.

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
  net/
    protocol.ts    messages between browser and server
    client.ts      WebSocket client that reconnects on its own
  ui/
    board-view.ts  SVG board
    game-view.ts   HUD, dock, modals, chat, trade offers
    session.ts     local games (bots run in the browser)
    online.ts      connecting, lobby, online games
  main.ts      start screen
server/
  game-server.ts   rooms: lobby, seats, bots, reconnects; the server runs the rules, so nobody can cheat
  index.ts         production server: static files plus rooms
tests/         Vitest suite
```

## Ideas for next steps

- Bots that propose trades to you
- Turn timer, sound effects and animations
- Bigger islands for 5–6 players
