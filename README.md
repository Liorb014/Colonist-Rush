# Colonist Rush

A hex-island settlement and trading game for the browser. Every match grows a new map, and 2–6 players (friends or AI captains) race to a victory-point target by building settlements and cities, sailing ships to new islands, trading, and steering the Storm onto their rivals.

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

**Server updates:** games and lobbies carry on when the server restarts or a new version goes live. Before the old server stops, it hands every room to the new one, and a locked copy to each player's browser in case the new server doesn't have it. Players see **Server updating…** or **Reconnecting…** for a few seconds, then play on from where they were. Some hosts (Render among them) stop passing messages along before they close the old connections, so the page doesn't wait for that: when a connection goes quiet, it asks the server for a sign of life, and if none comes back within 4 seconds, it connects again. Refreshing the page during an update works too. Each browser also keeps a locked copy that the server refreshes every 20 seconds, so even a server that crashes takes at most the last 20 seconds of play with it.

**Settings** (⚙️ on the welcome page, in a room's lobby and in a game): name and color, language, sound effects and music volume (each with a **Mute** box that keeps the volume for later), 3D or flat board, turn alerts and warning signs. When it's your turn you hear a chime and see a banner; if the tab is in the background the title flashes and, if you allow it, a notification pops up. Warning signs light up dangers in red: the raider fleet glows when it is two steps from the island, and your card count gets a running red light while a 7 would cost you half your cards.

**The board:** scroll or pinch to zoom, or use the + / − / ⟲ buttons in the corner. Once zoomed in, drag to move around; the view stops at the edges of the map.

**On a phone:** the game fits the screen: a one-line top bar, the players in a row above the board, and your cards and buttons below it (the build buttons scroll sideways). ☰ opens a panel with the players, the bank, the log and the chat; new chat messages show as a badge on it. On its side the board sits on the left and your cards on the right.

**Robbery:** everyone sees that a card was stolen, but only the thief and the victim see which one. The victim gets a big notice over the board with the card they lost.

**End of the game:** a window with three tabs: **Score** (settlements, cities, VP cards, Longest Road, Warden, Landfalls and Defender each in its own column, then the total), **Statistics** (dice rolls, cards from dice and from everything else, steals, discards, trades, cards bought and played, pieces built) and **Dice** (how often each number came up against its odds).

**Playing with friends on the same Wi-Fi:** run `npm.cmd run dev:lan` (or `npm.cmd run build` then `npm.cmd start`). The lobby then shows a link with your network address for friends to open. Windows may ask to let Node.js through the firewall: allow it on private networks.

**Playing over the internet:** the repository is set up for [Render](https://render.com). Sign in to Render with GitHub, choose **New > Blueprint**, and pick this repository: `render.yaml` creates a free web service that builds the game, serves it and hosts online rooms on one address (`https://<name>.onrender.com`). It redeploys by itself whenever `main` changes and CI passes, and games in progress carry on through it (see **Server updates** above). A free service sleeps after 15 minutes with nobody connected, so the first visit after that takes about a minute, and rooms that were open are gone.

Any other host that runs Node works too: run `npm ci`, `npm run build` and `npm start` (it listens on `PORT`, default 8787). Put HTTPS in front of it: the game connects back over `wss://` automatically.

For games to outlive an update, the old and the new server must share the key that locks a saved room. On Render, and when restarting on the same computer, that happens by itself. On another host, set `ROOM_SECRET` to a long random text that stays the same from one version to the next. If that host starts the new server before stopping the old one, also set `PUBLIC_URL` to the address players use: the old server then hands its rooms over as soon as the new one answers there. To see how rooms got through the last update, open `/api/instance?events` on the site: the new server's diary, and what the old one reported before it stopped.

## Game options

Set them on the start screen for games against bots, or in the lobby as host.

| Option | Choices |
| --- | --- |
| Map | **Classic**: one big hexagon-shaped island with harbors all around. **Heartland**: one big island in a new shape every game. **Outer Isles**: a home island ringed by small islands. **Cloudbank**: half the map is under cloud until someone sails in. **Shattered Isles**: no mainland, start on any of several islands. **Custom**: a map you draw yourself in the map editor. |
| Map size | Standard (2–4 players), Large and Huge (up to 6). With 5–6 players the map is at least Large. Custom maps are as big as you draw them. |
| ⚡ Rush mode | Off by default. The dice roll by themselves at the start of every turn. Everyone may build, buy and play development cards (a card can be played the moment you buy it) and trade with the bank, their harbors or each other at any time, without waiting for their turn. Two Resources and Monopoly can be played even on other players' turns. The first to reach the target wins on the spot. |
| 🛡️ Guards & Raiders | Off by default. Everyone starts with a city; cities make goods that raise three halls, which bring hall cards (in place of development cards) and crowns; guards and walls defend against a raider fleet. Switching it on moves a 10 VP goal to 13. See the rules below. |
| Victory points | 8 to 25. Longer games get more pieces, a bigger bank and a bigger development deck. |
| Discard limit | 7 to 20: when a 7 is rolled, you lose half your hand only if you hold more cards than this. |
| Resource cards in the bank | Auto (19 of each, more for 5–6 players or targets above 15 VP), or any number from 5 to 60 of each resource. |
| Development cards | Auto (the usual deck for the players and the target), or set how many of each card the deck holds: Knight, Two Resources, Two Roads, Monopoly and Victory Point (0 to 40 each). Not offered with Guards & Raiders, which has no development cards. |
| Dice | **Random**, or **Balanced**: rolls come from a shuffled deck of all 36 outcomes, so numbers land close to their odds. |
| Nice Robber | The Storm can't be sent next to players with 2 VP or less, and they can't be robbed. |
| Lucky doubles | Doubles make every producing tile pay out twice. |
| 2 & 12 together | The 2 and the 12 share one tile, which pays out on either roll; no tile has a 2 or a 12 alone. The tile this frees up gets a random number from 3 to 11. |
| Time per turn | Off, or any number of seconds from 10 to 600 (type it, or pick a preset), in games against bots and online. When time runs out the game makes the plainest moves for you and ends your turn. Discards get their own shorter clock. Bots are never timed. |

### Map editor

Pick **Custom** and draw a map tile by tile. Start from a blank sea, the Classic hexagon or one of the other built-in maps, click or drag to paint, and save.

- **Tiles:** the five resources, 🪙 Gold Vein, Dunes and sea.
- **☁️ Cloud:** hides a land tile until someone builds or sails next to it (a cloud is never open sea). Choose what is under each cloud, or leave it on **Random**.
- **🎲 Random area:** paint tiles as random, then use the steppers to say which tiles the area must hold (for example 2 iron and 1 gold). The rest of the area is the usual mix, rolled when the game starts.
- **Numbers:** give a tile a number token from 2 to 12, or a 2·12 token that pays out on both. Tiles without one get a random number.
- **Harbors:** click near the side of a coastal land tile that faces the sea and pick the harbor (3:1, a 2:1 for one resource, or Random). A map with no harbors gets them spread at random.
- **🚩 Starting tiles:** mark where players may settle; with no marks they may start anywhere on land.
- **Undo and redo:** the arrow buttons in the board's corner (or Ctrl+Z and Ctrl+Y) step back and forth through your changes. Closing with ✕ asks first if you have changes you haven't saved.

On a phone, pinch or use + / − to zoom the editor; one finger paints and two fingers move the map.

Maps are kept in your browser; as host, your map goes to everyone in the room. The lobby shows a preview of every map before you pick it.

## Rules in short

- **Setup:** everyone places a settlement and a road, then again in reverse order. Your second settlement pays out immediately.
- **Rolling:** every tile showing the dice total pays its resource to each settlement (1) and city (2) touching it.
- **Lucky doubles:** doubles make every producing tile pay out twice (can be turned off).
- **A 7 brings the Storm:** anyone over the discard limit (7 by default) discards half; the roller moves the Storm to a land tile (it stops producing) and robs a neighbor.
- **🪙 Gold Vein:** pays out like any other tile, but you choose which resource each card is. Gold never gets a 6 or an 8.
- **Building:** settlements need a free corner on your road or ship, two steps from any building.
- **Trading:** 4:1 with the bank, 3:1 or 2:1 at harbors you've settled, or offer deals to other players.
- **Bonuses:** Longest Road (5+ in a chain) and Warden (3+ Knights played) are worth 2 VP each.

On every map except Heartland:

- **Ships** sail on open water from your coastal buildings or your other ships. Roads and ships count together for Longest Road, but a chain switches between them only at your own building.
- **Landfall:** your first settlement on each island you didn't start on is worth +1 VP.
- **🌀 The Maelstrom:** on a 7 the roller may stir up the Maelstrom on a sea tile instead of moving the Storm. No ship can sail its waters, and the roller robs a player with a ship beside it.
- **Gold:** the outer islands of Outer Isles and the small islands of Shattered Isles hold Gold Veins.
- **Cloud** (Cloudbank and custom maps): build a road or ship next to a cloud tile to uncover it. Land you uncover gives you 1 of its resource (gold lets you pick). Some clouds hide gold. What's under the cloud stays on the server until then, so nobody can peek.

| Build | Cost | Gives |
| --- | --- | --- |
| Road | 🌲 🧱 | Extends your network over land |
| Ship | 🌲 🐑 | Extends your network over water |
| Settlement | 🌲 🧱 🐑 🌾 | 1 VP |
| City | 🌾🌾 ⛏️⛏️⛏️ | Upgrades a settlement: 2 VP, double yield |
| Development card | 🐑 🌾 ⛏️ | Knight, Two Resources, Two Roads, Monopoly or Victory Point |

### 🛡️ Guards & Raiders

An optional, longer mode with more to build and a threat from the sea. It plays to 13 VP unless you pick another goal. There are no development cards in this mode (so no Knights and no Warden): the halls' cards take their place.

- **Setup:** everyone places a settlement and a road, then a **city** and a road in reverse order. The city pays out at once.
- **The fleet:** an event die rolls with the two dice, one of which is red. Half its faces move the raider fleet one step closer; after 7 steps the raiders attack. The other half each show one of the three halls (see below). The fleet sails a row of sea tiles in the open sea beside the map (over the top of the map when there is no room), tile by tile, and the raiders' strength against your defense shows beside it.
- **Strength and defense:** the raiders are as strong as the number of cities on the board. The defense is the total rank of all ready guards.
- **Victory:** if the defense holds, the strongest defender becomes Defender of the Isle (+1 VP). On a tie, each top defender draws a card from the hall they have raised highest (if their hand has room).
- **Defeat:** the weakest defenders who own cities lose one. A wall breaks instead if they have one; otherwise the city falls back to a settlement.
- **Guards:** recruit them on corners your roads reach, promote them up to rank 3 (rank 3 needs Watch Hall level 3) and ready them with wheat. After an attack every guard must be readied again.
- **Chase:** on your turn a ready guard next to the Storm can drive it to another tile, robbing as usual.
- **Walls:** built around a city, they raise your discard limit by 2 and take one defeat for it.

| Build | Cost | Gives |
| --- | --- | --- |
| Guard | 🐑 ⛏️ | A rank 1 guard on a corner your road reaches |
| Promote | 🐑 ⛏️ | Raises a guard one rank |
| Ready | 🌾 | A ready guard defends and can chase the Storm |
| Wall | 🧱🧱 | Protects a city |

#### Goods and halls

- **Goods:** a city next to a 🐑 Sheep, ⛏️ Iron or 🌲 Tree tile takes 1 resource and 1 good instead of 2 resources: 🧵 Sailcloth, ⚙️ Steel or 📜 Charts. Goods don't count toward the Storm's discard limit, and they trade at the bank 4:1 like resources, in either direction.
- **Halls:** everyone has three, each with five levels, starting at level 0. Raising a hall to level *n* costs *n* of its good (1, then 2, 3, 4 and 5) and needs at least one city. Level 3 unlocks the hall's ability. The first player to bring a hall to level 4 takes its crown, worth 2 VP; the first to reach level 5 takes the crown from a holder who is still below 5.
- **The halls window** shows each hall as a C-shaped board of five boxes, one per level, with the goods that level costs drawn on it. Tap a box to turn it over: its back shows the red die numbers that bring that level a hall card.

| Hall | Good | Ability from level 3 |
| --- | --- | --- |
| ⚖️ Harbor Hall | 🧵 Sailcloth | Bank trades cost 3:1 for resources and 2:1 for goods |
| 🗼 Watch Hall | ⚙️ Steel | Your guards can reach rank 3 |
| 📚 Lore Hall | 📜 Charts | A roll that brings you nothing (not a 7) lets you pick 1 resource |

- **Hall cards:** when the event die shows a hall, every player whose level in that hall reaches the red die draws a card from that hall's deck, starting with the player whose turn it is. A hall at level *n* draws on a red 1 to *n* + 1:

| Level | 1 | 2 | 3 | 4 | 5 |
| --- | --- | --- | --- | --- | --- |
| Red die | 1–2 | 1–3 | 1–4 | 1–5 | 1–6 |

You hold at most 4 hall cards; with 4 in hand you draw nothing. Victory point cards are shown at once and count straight away. Play the rest on your own turn after the roll, as many as you like. Other players see how many you hold, not which.

| Hall | Cards (how many) |
| --- | --- |
| ⚖️ Harbor Hall | 🐫 Caravan (3): take 1 of each good. 💰 Tribute (3): every opponent holding more resource cards than you gives you 1 at random. 🏷️ Harbor Dues (3): pick 1 resource per harbor you have settled (1 to 3). 🏺 Bazaar (3): every opponent hands you 1 of the good they hold most of. 🏅 Golden Charter (1): 1 VP. |
| 🗼 Watch Hall | 📯 Rally (3): ready up to 2 guards for free. 🪖 Muster (3): recruit a guard for free. 🎖️ Drill (3): promote a guard for free. 🏮 Signal Fire (3): the raider fleet falls back 2 steps. 🚩 Hero's Banner (1): 1 VP. |
| 📚 Lore Hall | ⚗️ Assay (3): pick 1 resource per city you own. 🌻 Harvest (3): every tile around one of your cities pays you 1 of its resource. 📐 Surveyors (3): build 2 roads (or ships, on sea maps) for free. ⚒️ Masonry (3): a free wall around one of your cities. 🔭 Observatory (1): 1 VP. |

A card that does nothing at the moment (Muster with no free corner, say) can still be played to make room in your hand.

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
  game-server.ts   rooms: lobby, seats, bots, reconnects, turn timer; the server runs the rules, so nobody can cheat.
                   On an update it hands every room to the next server.
  seal.ts          locks a saved room, so only a server with the same key can open it
  index.ts         production server: static files plus rooms
tests/         Vitest suite
```

## Ideas for next steps

- Bots that propose trades to you
- Sharing custom maps as a link or file
