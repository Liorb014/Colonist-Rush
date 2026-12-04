# Colonist Rush

A hex-island settlement and trading game for the browser. Every match grows a new map, and 2–6 players (friends or AI captains) race to a victory-point target by founding outposts, raising strongholds, sailing ships to new islands, trading, and steering the Storm onto their rivals.

The board is drawn in 3D (tilted tiles with cliffs, standing pieces, a stone Storm statue and a pirate ship) and you can zoom and drag it around. There are sound effects, music and a turn alert, and the whole game is in English and Hebrew.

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

The welcome page has two choices, **Create a room** or **Join a room**, plus your name, the EN / עב language switch and ⚙️ settings.

1. Click **Create a room**. You get a 4-letter code and a link to share.
2. Friends open the link, or type the code and click **Join**.
3. In the lobby everyone can change their name and pick a color (from the palette or any custom color; colors too close to another player's are taken). The host can fill empty seats with bots (up to 6 players), pick a map from the previews, set the game options below, then **Start game**.

If the game server can't be reached, the page offers **Play offline against bots** instead.

In a game there is chat, and **Trade** opens the trade window: on the **Players** tab you build a deal and offer it to everyone, each player accepts or declines, and you pick who to trade with; on the **Bank & harbors** tab you trade at your best rate, several at a time. If someone's connection drops, their seat is held for them; after 20 seconds a bot plays it until they come back. Refreshing the page puts you back in your seat.

**Settings** (⚙️ on the welcome page and in a game): name and color, language, sound and music volume, 3D or flat board, and turn alerts. When it's your turn you hear a chime and see a banner; if the tab is in the background the title flashes and, if you allow it, a notification pops up.

**The board:** scroll or pinch to zoom, or use the + / − / ⟲ buttons in the corner. Once zoomed in, drag to move around; the view stops at the edges of the map.

**On a phone:** the game fits the screen: a one-line top bar, the players in a row above the board, and your cards and buttons below it (the build buttons scroll sideways). ☰ opens a panel with the players, the bank, the log and the chat; new chat messages show as a badge on it. On its side the board sits on the left and your cards on the right.

**Robbery:** everyone sees that a card was stolen, but only the thief and the victim see which one. The victim gets a big notice over the board with the card they lost.

**End of the game:** a window with three tabs: **Score** (outposts, strongholds, VP cards, Longest Road, Warden, Landfalls and Defender each in its own column, then the total), **Statistics** (dice rolls, cards from dice and from everything else, steals, discards, trades, cards bought and played, pieces built) and **Dice** (how often each number came up against its odds).

**Playing with friends on the same Wi-Fi:** run `npm.cmd run dev:lan` (or `npm.cmd run build` then `npm.cmd start`). The lobby then shows a link with your network address for friends to open. Windows may ask to let Node.js through the firewall: allow it on private networks.

**Playing over the internet:** the repository is set up for [Render](https://render.com). Sign in to Render with GitHub, choose **New > Blueprint**, and pick this repository: `render.yaml` creates a free web service that builds the game, serves it and hosts online rooms on one address (`https://<name>.onrender.com`). It redeploys by itself whenever `main` changes and CI passes. A free service sleeps after 15 minutes with nobody connected, so the first visit after that takes about a minute, and rooms that were open are gone.

Any other host that runs Node works too: run `npm ci`, `npm run build` and `npm start` (it listens on `PORT`, default 8787). Put HTTPS in front of it: the game connects back over `wss://` automatically.

## Game options

Set them on the start screen for games against bots, or in the lobby as host.

| Option | Choices |
| --- | --- |
| Map | **Classic**: one big hexagon-shaped island with harbors all around. **Heartland**: one big island in a new shape every game. **Outer Isles**: a home island ringed by small islands. **Cloudbank**: half the map is under cloud until someone sails in. **Shattered Isles**: no mainland, start on any of several islands. **Custom**: a map you draw yourself in the map editor. |
| Map size | Standard (2–4 players), Large and Huge (up to 6). With 5–6 players the map is at least Large. Custom maps are as big as you draw them. |
| ⚡ Rush mode | Off by default. The dice roll by themselves at the start of every turn. Everyone may build, buy and play development cards (a card can be played the moment you buy it) and trade with the bank, their harbors or each other at any time, without waiting for their turn. Windfall and Embargo can be played even on other players' turns. The first to reach the target wins on the spot. |
| 🛡️ Guards & Raiders | Off by default. Adds guards, palisades and a raider fleet that attacks the island; see the rules below. |
| Victory points | 8 to 25. Longer games get more pieces, a bigger bank and a bigger development deck. |
| Discard limit | 7 to 20: when a 7 is rolled, you lose half your hand only if you hold more cards than this. |
| Resource cards in the bank | Auto (19 of each, more for 5–6 players or targets above 15 VP), or any number from 5 to 60 of each resource. |
| Development cards | Auto (the usual deck for the players and the target), or set how many Scouts, Windfalls, Trailblazers, Embargos and Landmarks the deck holds (0 to 40 each). |
| Dice | **Random**, or **Balanced**: rolls come from a shuffled deck of all 36 outcomes, so numbers land close to their odds. |
| Gentle Storm | The Storm can't be sent next to players with 2 VP or less, and they can't be robbed. |
| Lucky doubles | Doubles make every producing tile pay out twice. |
| Time per turn | Off, or any number of seconds from 10 to 600 (type it, or pick a preset), in games against bots and online. When time runs out the game makes the plainest moves for you and ends your turn. Discards get their own shorter clock. Bots are never timed. |

### Map editor

Pick **Custom** and draw a map tile by tile. Start from a blank sea, the Classic hexagon or one of the other built-in maps, click or drag to paint, and save.

- **Tiles:** the five resources, 🪙 Gold Vein, Dunes and sea.
- **☁️ Cloud:** hides a land tile until someone builds or sails next to it (a cloud is never open sea). Choose what is under each cloud, or leave it on **Random**.
- **🎲 Random area:** paint tiles as random, then use the steppers to say which tiles the area must hold (for example 2 iron and 1 gold). The rest of the area is the usual mix, rolled when the game starts.
- **Numbers:** give a tile a number token from 2 to 12. Tiles without one get a random number.
- **Harbors:** click near the side of a coastal land tile that faces the sea and pick the harbor (3:1, a 2:1 for one resource, or Random). A map with no harbors gets them spread at random.
- **🚩 Starting tiles:** mark where players may settle; with no marks they may start anywhere on land.

On a phone, pinch or use + / − to zoom the editor; one finger paints and two fingers move the map.

Maps are kept in your browser; as host, your map goes to everyone in the room. The lobby shows a preview of every map before you pick it.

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

### 🛡️ Guards & Raiders

An optional mode with more to build and a threat from the sea.

- **The fleet:** an event die rolls with the dice. Half its faces move the raider fleet one step closer; after 7 steps the raiders attack.
- **Strength and defense:** the raiders are as strong as the number of strongholds on the board. The defense is the total rank of all ready guards.
- **Victory:** if the defense holds, the strongest defender becomes Defender of the Isle (+1 VP). On a tie, each top defender draws a development card.
- **Defeat:** the weakest defenders who own strongholds lose one. A palisade breaks instead if they have one; otherwise the stronghold falls back to an outpost.
- **Guards:** recruit them on corners your roads reach, promote them up to rank 3 (rank 3 needs a stronghold) and ready them with grain. After an attack every guard must be readied again.
- **Chase:** on your turn a ready guard next to the Storm can drive it to another tile, robbing as usual.
- **Palisades:** built around a stronghold, they raise your discard limit by 2 and take one defeat for it.

| Build | Cost | Gives |
| --- | --- | --- |
| Guard | 🐑 ⛏️ | A rank 1 guard on a corner your road reaches |
| Promote | 🐑 ⛏️ | Raises a guard one rank |
| Ready | 🌾 | A ready guard defends and can chase the Storm |
| Palisade | 🧱🧱 | Protects a stronghold |

Keyboard: `Space` or `R` roll (not in Rush mode, where the dice roll by themselves), `E` end turn, `Esc` cancel, `+` / `-` zoom, `0` reset the view.

## Project layout

```
src/
  game/        rules engine, no DOM: runs in tests and in the browser
    board.ts   board builder: tiles, number tokens, harbors, corners and edges
    maps.ts    the five built-in maps in three sizes, and custom maps
    clock.ts   turn timer, shared by local and online games
    game.ts    game state and every rule (setup, rolls, Storm, building, ships, cloud, cards, trades, bonuses, Guards & Raiders, stats, win)
    log-text.ts  game log lines in English
    ai.ts      bot players
    rng.ts     seeded random numbers, so any game can be replayed from its seed
    types.ts   shared types, costs, names and icons
  net/
    protocol.ts    messages between browser and server
    client.ts      WebSocket client that reconnects on its own
  ui/
    board-view.ts  3D SVG board: tiles, tokens, harbors, pieces, Storm statue, Maelstrom
    camera.ts      zoom and pan for the board
    map-preview.ts small map pictures for the lobby and the map picker
    game-view.ts   HUD, dock, modals, chat, trade window, end-of-game tables
    settings.ts    the settings window and the color picker
    audio.ts       sound effects and music, made in the browser with WebAudio
    i18n.ts        translation helpers; i18n-he.ts holds the Hebrew text
    prefs.ts       name, color, language and settings kept in this browser
    session.ts     local games (bots run in the browser)
    online.ts      connecting, lobby, online games
    rules-form.ts  game options form, shared by the start screen and the lobby
    map-editor.ts  the map editor
    map-library.ts maps saved in this browser
  main.ts      welcome page and the offline start screen
server/
  game-server.ts   rooms: lobby, seats, bots, reconnects, turn timer; the server runs the rules, so nobody can cheat
  index.ts         production server: static files plus rooms
tests/         Vitest suite
```

## Ideas for next steps

- Bots that propose trades to you
- Sharing custom maps as a link or file
