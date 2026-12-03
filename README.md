# Colonist Rush

A hex-island settlement and trading game for the browser. Every match grows a new map, and 2–6 players (friends or AI captains) race to a victory-point target by founding outposts, raising strongholds, sailing ships to new islands, trading, and steering the Storm onto their rivals.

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
| `npm.cmd test` | Engine and server tests, including full bot-vs-bot games on every map with 2–6 players |
| `npm.cmd run build` | Type-check and build the site into `dist/` |
| `npm.cmd start` | Serve `dist/` and the online rooms on port 8787 (set `PORT` to change) |

## Play online

1. Click **Create a room**. You get a 4-letter code and a link to share.
2. Friends open the link, or type the code and click **Join**.
3. The host can fill empty seats with bots (up to 6 players), set the game options below, then **Start game**.

In a game there is chat, and on your turn **Trade** can send an offer to everyone: each player accepts or declines, and you pick who to trade with. If someone's connection drops, their seat is held for them; after 20 seconds a bot plays it until they come back. Refreshing the page puts you back in your seat.

**Playing with friends on the same Wi-Fi:** run `npm.cmd run dev:lan` (or `npm.cmd run build` then `npm.cmd start`). The lobby then shows a link with your network address for friends to open. Windows may ask to let Node.js through the firewall: allow it on private networks.

**Playing over the internet:** the repository is set up for [Render](https://render.com). Sign in to Render with GitHub, choose **New > Blueprint**, and pick this repository: `render.yaml` creates a free web service that builds the game, serves it and hosts online rooms on one address (`https://<name>.onrender.com`). It redeploys by itself whenever `main` changes and CI passes. A free service sleeps after 15 minutes with nobody connected, so the first visit after that takes about a minute, and rooms that were open are gone.

Any other host that runs Node works too: run `npm ci`, `npm run build` and `npm start` (it listens on `PORT`, default 8787). Put HTTPS in front of it: the game connects back over `wss://` automatically.

## Game options

Set them on the start screen for games against bots, or in the lobby as host.

| Option | Choices |
| --- | --- |
| Map | **Heartland**: one big island. **Outer Isles**: a home island ringed by small islands. **Cloudbank**: half the map is under cloud until someone sails in. **Shattered Isles**: no mainland, start on any of several islands. **Custom**: a map you draw yourself in the map editor. |
| Map size | Standard (2–4 players), Large and Huge (up to 6). With 5–6 players the map is at least Large. Custom maps are as big as you draw them. |
| ⚡ Rush mode | Off by default. Everyone may build, buy development cards and trade with the bank or their harbors at any time, without waiting for their turn. A turn is just the roll, the Storm, playing development cards and deals with other players. The first to reach the target wins on the spot. |
| Victory points | 8 to 25. Longer games get more pieces, a bigger bank and a bigger development deck. |
| Discard limit | 7 to 20: a 7 costs half your hand only if you hold more cards than this. |
| Dice | **Random**, or **Balanced**: rolls come from a shuffled deck of all 36 outcomes, so numbers land close to their odds. |
| Gentle Storm | The Storm can't be sent next to players with 2 VP or less, and they can't be robbed. |
| Lucky doubles | Doubles make every producing tile pay out twice. |
| Time per turn | Off, 30 s, 45 s, 1 min, 90 s, 2 min, 3 min or 5 min, in games against bots and online. When time runs out the game makes the plainest moves for you and ends your turn. Discards get their own shorter clock. Bots are never timed. |

### Map editor

Pick **Custom** and draw a map tile by tile: the five resources, 🪙 Gold Vein, Dunes, sea, and cloud (each cloud hides a random tile: land, gold or open sea). Mark 🚩 starting tiles to choose where players settle; with no marks they may start anywhere on land. Start from a blank sea or from one of the built-in maps, click or drag to paint, and save. Number tokens and harbors are placed when the game starts, so every game on the same map plays differently. Maps are kept in your browser; as host, your map goes to everyone in the room.

## Rules in short

- **Setup:** everyone places an outpost and a road, then again in reverse order. Your second outpost pays out immediately.
- **Rolling:** every tile showing the dice total pays its resource to each outpost (1) and stronghold (2) touching it.
- **Lucky doubles:** doubles make every producing tile pay out twice (can be turned off).
- **A 7 brings the Storm:** anyone over the discard limit (7 by default) discards half; the roller moves the Storm to a land tile (it stops producing) and robs a neighbor.
- **🪙 Gold Vein:** pays out like any other tile, but you choose which resource each card is. Gold never gets a 6 or an 8.
- **Building:** outposts need a free corner on your road or ship, two steps from any building.
- **Trading:** 4:1 with the bank, 3:1 or 2:1 at harbors you've settled, or offer deals to other players.
- **Bonuses:** Longest Road (5+ in a chain) and Warden (3+ Scouts played) are worth 2 VP each.

On every map except Heartland:

- **Ships** sail on open water from your coastal buildings or your other ships. Roads and ships count together for Longest Road, but a chain switches between them only at your own building.
- **Landfall:** your first outpost on each island you didn't start on is worth +1 VP.
- **🌀 The Maelstrom:** on a 7 the roller may stir up the Maelstrom on a sea tile instead of moving the Storm. No ship can sail its waters, and the roller robs a player with a ship beside it.
- **Gold:** the outer islands of Outer Isles and the small islands of Shattered Isles hold Gold Veins.
- **Cloud** (Cloudbank and custom maps): build a road or ship next to a cloud tile to uncover it. Land you uncover gives you 1 of its resource (gold lets you pick). Some clouds hide gold. What's under the cloud stays on the server until then, so nobody can peek.

| Build | Cost | Gives |
| --- | --- | --- |
| Road | 🌲 🧱 | Extends your network over land |
| Ship | 🌲 🐑 | Extends your network over water |
| Outpost | 🌲 🧱 🐑 🌾 | 1 VP |
| Stronghold | 🌾🌾 ⛏️⛏️⛏️ | Upgrades an outpost: 2 VP, double yield |
| Development card | 🐑 🌾 ⛏️ | Scout, Windfall, Trailblazer, Embargo or Landmark |

Keyboard: `Space` roll, `E` end turn, `Esc` cancel.

## Project layout

```
src/
  game/        rules engine, no DOM: runs in tests and in the browser
    board.ts   board builder: tiles, number tokens, harbors, corners and edges
    maps.ts    the four built-in maps in three sizes, and custom maps
    clock.ts   turn timer, shared by local and online games
    game.ts    game state and every rule (setup, rolls, Storm, building, ships, cloud, cards, trades, bonuses, win)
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
    rules-form.ts  game options form, shared by the start screen and the lobby
    map-editor.ts  the map editor
    map-library.ts maps saved in this browser
  main.ts      start screen
server/
  game-server.ts   rooms: lobby, seats, bots, reconnects, turn timer; the server runs the rules, so nobody can cheat
  index.ts         production server: static files plus rooms
tests/         Vitest suite
```

## Ideas for next steps

- Bots that propose trades to you
- Sound effects and animations
- Sharing custom maps as a link or file
