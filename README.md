# Colonist Rush

A hex-island settlement and trading game for the browser. Every match grows a new map, and 2–6 players (friends or AI captains) race to a victory-point target by building settlements and cities, sailing ships to new islands, trading, and sending the Robber (or, at sea, the Sea Robber) onto their rivals.

The board is drawn in 3D (tilted tiles with cliffs, standing pieces, the Robber, a cloaked figure whose eyes glint under his hood, and the Sea Robber's red-sailed ship) and you can zoom and drag it around. There are sound effects, music and a turn alert, and the whole game is in English and Hebrew.

More of my projects are in [my portfolio](https://liorb014.github.io/).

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
3. In the lobby everyone can change their name and pick a color (from the palette or any custom color; colors too close to another player's are taken). The host can fill empty seats with bots (up to 6 players) and, with the pencil on a bot, rename it and pick its color; pick a map from the previews, set the game options below, then **Start game**.

**Bots** come in three levels, set per bot in the lobby (the host can change a bot's level until the game starts) or for all of them when playing offline. **Easy** bots play loosely: they settle and send the Robber partly at random, take fewer steps a turn, trade generously and sometimes sit on their hall cards. **Normal** bots play a steady game. **Hard** bots send the Robber at the leader, pour spare goods into their halls, trade carefully and stop trading with anyone close to winning sooner.

If the game server can't be reached, the page offers **Play offline against bots** instead.

In a game there is chat (with 5 or 6 players on a wide screen it folds away so the log has room: the **Chat** button on the log's header pops it up, with a count of new messages, which also show briefly at the top), and **Trade** opens the trade window: on the **Players** tab you build a deal (with Knights & Raiders goods can be part of it too) and offer it to everyone, each player accepts or declines, and you pick who to trade with; on the **Bank & harbors** tab you trade at your best rate, several at a time. If someone's connection drops, their seat is held for them; after 20 seconds a bot plays it until they come back. Refreshing the page puts you back in your seat.

**Server updates:** games and lobbies carry on when the server restarts or a new version goes live. Before the old server stops, it hands every room to the new one, and a locked copy to each player's browser in case the new server doesn't have it. Players see **Server updating…** or **Reconnecting…** for a few seconds, then play on from where they were. Some hosts (Render among them) stop passing messages along before they close the old connections, so the page doesn't wait for that: when a connection goes quiet, it asks the server for a sign of life, and if none comes back within 4 seconds, it connects again. Refreshing the page during an update works too. Each browser also keeps a locked copy that the server refreshes every 20 seconds, so even a server that crashes takes at most the last 20 seconds of play with it.

**Settings** (⚙️ on the welcome page, in a room's lobby and in a game): name and color, language, sound effects and music volume (each with a **Mute** box that keeps the volume for later), 3D or flat board, turn alerts and warning signs. When it's your turn you hear a chime and see a banner; if the tab is in the background the title flashes and, if you allow it, a notification pops up. Warning signs light up dangers in red: the raider fleet glows when it is two steps from the island, and a player's card count turns red, with a light running along its digits from first to last, while a 7 would cost them half their cards.

**Card counts** beside each player are drawn in seven-segment LED digits, and count every card in hand: resources and, in Knights & Raiders, goods. Nobody sees how many of another player's cards are goods.

**The board:** scroll or pinch to zoom, or use the + / − / ⟲ buttons in the corner. Once zoomed in, drag to move around; the view stops at the edges of the map. On short desktop windows the top bar, the prompt, your cards and the build buttons slim down and the turn buttons stand in a column at the end of the dock, so the board keeps its room. The build buttons show how many of each piece you have left. Rest the mouse on a development card or hall card in your hand (or hold a finger on it) and the card itself opens above it: what kind of card it is, its picture, its name, what it does, and when you may play it if not now.

**The log** groups the game by turn: each turn opens with a header on its player's color ("Turn 8 · Mira"), player names stand out in their own colors, a roll shows its total on a small die, and background lines such as which hall the event die shows are dimmer.

**On a phone:** the game fits the screen: a one-line top bar, the players in a row above the board (each with their cards in hand, development or hall cards, and road length, gold for the Longest Road), and your cards and buttons below it (the build buttons scroll sideways). ☰ opens a panel with the players, the bank, the log and the chat; new chat messages show as a badge on it. On its side the board sits on the left and your cards on the right.

**Robbery:** everyone sees that a card was stolen, but only the thief and the victim see which one. The victim gets a big notice over the board with the card they lost.

**End of the game:** a window with three tabs: **Score** (settlements, cities, VP cards, Longest Road, Warden, Landfalls and Defender each in its own column, then the total), **Statistics** (dice rolls, cards from dice and from everything else, steals, discards, trades, cards bought and played, pieces built) and **Dice** (how often each number came up against its odds).

**Playing with friends on the same Wi-Fi:** run `npm.cmd run dev:lan` (or `npm.cmd run build` then `npm.cmd start`). The lobby then shows a link with your network address for friends to open. Windows may ask to let Node.js through the firewall: allow it on private networks.

**Playing over the internet:** the repository is set up for [Render](https://render.com). Sign in to Render with GitHub, choose **New > Blueprint**, and pick this repository: `render.yaml` creates a free web service that builds the game, serves it and hosts online rooms on one address (`https://<name>.onrender.com`). It redeploys by itself whenever `main` changes and CI passes, and games in progress carry on through it (see **Server updates** above). A free service sleeps after 15 minutes with nobody connected, so the first visit after that takes about a minute, and rooms that were open are gone.

Any other host that runs Node works too: run `npm ci`, `npm run build` and `npm start` (it listens on `PORT`, default 8787). Put HTTPS in front of it: the game connects back over `wss://` automatically.

For games to outlive an update, the old and the new server must share the key that locks a saved room. On Render, and when restarting on the same computer, that happens by itself. On another host, set `ROOM_SECRET` to a long random text that stays the same from one version to the next. If that host starts the new server before stopping the old one, also set `PUBLIC_URL` to the address players use: the old server then hands its rooms over as soon as the new one answers there. To see how rooms got through the last update, open `/api/instance?events` on the site: the new server's diary, and what the old one reported before it stopped.

**The loading page:** A free server sleeps after 15 minutes with nobody in, and the next visitor waits up to a minute. `loading/site/index.html` is what they see meanwhile, instead of the host's page: one file, in the game's look, in Hebrew and English. It asks `/api/health` every 2.5 seconds, opens the game by itself the moment it answers, and offers **Try again** after 75 seconds. The service worker `loading/sw.js` (served as `/sw.js`) shows it at the game's own address, in every browser that has been in the game before. It steps in only when the server doesn't answer as the game: the game marks its answers with `X-Game`. A browser's first visit while the server sleeps still gets the host's page: nothing of ours is running then.

The same page also stands at `https://play-colonist-rush.onrender.com`, a free static site that opens the game. Nothing links there any more: everything happens at the game's own address.

**Who is playing:** whenever it changes (looked at every 10 seconds), the server writes a line like `[stats] rooms=1 players=2 names=["Ann","Ben"]` to its log (Render's **Logs**), or `[stats] rooms=0 players=0` once everyone has left: the people connected right now, the names they play under (50 at most) and the rooms they are in. Whoever typed no name is `Player`. Bots don't count, and the line never has a room code. Only the owner can read the log.

The numbers, without the names, are at `/api/stats` on the site (`{"rooms":2,"players":5,"bots":1,"visitors":3,"memoryMb":120,"memoryLimitMb":512,"lastPlayerAt":…,"startedAt":…}`: bots in those rooms; visitors with the game open but not in an online room, counted from a random id each tab sends to `/api/here` every 30 seconds while on screen; the server's memory now and its limit), for the owner alone: they answer only a request with `Authorization: Bearer <key>`, where the key is the `STATS_KEY` set on the server (without it, the address answers 404). The owner's activity page (https://game-leads.onrender.com, from OilToFly's repository) shows them. They are counts only, never a room code or a name. Opening it wakes a sleeping free service, like any visit.

**Entry history:** the server also tells OilToFly, which keeps the list for that page, when each entry started and ended (`server/entries.ts`): players from the moment they are in a room until they leave, and visitors, who had the game open and never went into a room. Someone who drops out and is back within two minutes is still in the same entry, also through a server update. An entry has a random id, its times and the player's name, never a room code. OilToFly shows the name to the owner alone: in the history, and in the notification on the owner's phone when someone goes in. It is on only where Render runs the server and `STATS_KEY` is set (or with `ENTRIES_URL`, for another address).

## Game options

Set them on the start screen for games against bots, or in the lobby as host.

| Option | Choices |
| --- | --- |
| Map | **Classic**: one big hexagon-shaped island with harbors all around. **Heartland**: one big island in a new shape every game. **Outer Isles**: a home island ringed by small islands. **Cloudbank**: half the map is under cloud until someone sails in. **Shattered Isles**: no mainland, start on any of several islands. **Map of the Week**: a themed map that changes every Monday at 00:00 UTC (see below). **Custom**: a map you draw yourself in the map editor. |
| Map size | Standard (2–4 players), Large and Huge (up to 6). With 5–6 players the map is at least Large. Custom maps are as big as you draw them. |
| ⚡ Rush mode | Off by default. The dice roll by themselves at the start of every turn (with 3D rolling only the bots' do; players still throw their own), except for a player holding the Alchemist, who gets to play it first. Everyone may build and buy (roads, ships, settlements, cities, development cards, and with Knights & Raiders knights, promotions, readying, walls and halls) and trade with the bank or their harbors at any moment: on anyone's turn, before or after the roll, while the dice fly or the Robber moves. Only a discard you owe comes first. Development cards can be played the moment you buy them. Hall cards can be played at any moment too, on anyone's turn, before or after the roll. Plunder, Envoy, Unrest, Informer and Surveyors wait until any step under way (the Robber, free roads, discards, an Informer's pick) is over, and then whoever played them takes the step they start; the Alchemist is played before any player's roll and sets those dice. Deals with other players can be made at any moment too, while the Robber moves included, except while cards are being discarded. Two Resources and Monopoly can be played even on other players' turns. The first to reach the target wins on the spot. |
| 🛡️ Knights & Raiders | Off by default. Everyone starts with a city; cities make goods that raise three halls, which bring hall cards (in place of development cards) and crowns; knights defend against a raider fleet, and walls let you hold more cards. Switching it on moves a 10 VP goal to 13. See the rules below. |
| Victory points | 8 to 25. Longer games get a bigger bank and a bigger development deck; the pieces stay as set below. |
| Pieces per player | 5 settlements, 4 cities, 15 roads and 15 ships, and with Knights & Raiders 2 knights of each rank, unless the host sets other numbers (settlements 2–15, cities 1–12, roads 2–40, ships 0–40, knights 1–6 of rank 1 and 0–6 of ranks 2 and 3; ships only on maps with sea). The form shows the most points buildings can bring (2 per city plus 1 per settlement) and suggests more pieces when the target is well past that. |
| Discard limit | 7 to 20: when a 7 is rolled, you lose half your hand only if you hold more cards than this. |
| Resource cards in the bank | Auto (19 of each, more for 5–6 players or targets above 15 VP), or any number from 5 to 60 of each resource. |
| Hide bank counts | Off by default. Nobody sees how many cards the bank holds, or how many development cards are left, until the game ends. The bank still runs out as usual. |
| Development cards | Auto (the usual deck for the players and the target), or set how many of each card the deck holds: Knight, Two Resources, Two Roads, Monopoly and Victory Point (0 to 40 each). Not offered with Knights & Raiders, which has no development cards. |
| Dice | **Random**; **Balanced**: rolls come from a shuffled deck of all 36 outcomes, so numbers land close to their odds; or **3D rolling**: real dice thrown on the board, under physics. When it is a player's turn to roll the dice wait on their board, hopping now and then; nobody else sees them until they are thrown. The player grabs them with the mouse or a finger: the dice knock about in the hand as it shakes, under the same physics, and when they let go the dice fly on the way the hand was going, onto the board, and roll and tumble against each other and the board's edges; the face that ends up on top of each is the roll. With Knights & Raiders the event die is thrown with them, a third die with the raider ship on three faces and the halls' colours and goods on the other three, and the face it lands on is the event. The player's own board moves the dice at once, and the server runs the throw from just where the hand let go of them and numbers each die as it leaves the hand (one of the 24 turns that leave a die looking the same), so every number comes up equally often whatever the hand does, and nobody can fake a throw. Every other player watches it play back, the shaking in the hand included, with the knocks and the total over the dice (a tap skips it); once the dice have shown the roll for a moment they fade away. There is no Roll button: only a bot, or the turn timer when time runs out, throws without a hand (a board without 3D graphics keeps its Roll button). |
| Nice Robber | The Robber can't be sent next to players with 2 VP or less, and they can't be robbed. Not offered with Knights & Raiders, whose Robber has its own rule: it spares everyone until the raiders first attack, and nobody after that. |
| Lucky doubles | Doubles make every producing tile pay out twice. |
| 2 & 12 together | The 2 and the 12 share one tile, which pays out on either roll; no tile has a 2 or a 12 alone. The tile this frees up gets a random number from 3 to 11. |
| Time per turn | Off, or any number of seconds from 10 to 600 (type it, or pick a preset), in games against bots and online. When time runs out the game makes the plainest moves for you and ends your turn. Discards get their own shorter clock. Bots are never timed. |

### Map of the Week

Every Monday at 00:00 UTC the Map of the Week moves on to the next of eight themes, then starts over. Within a theme the layout, tiles and numbers are new every game; the theme sets the shape, the mix of tiles and the harbors. A game keeps the theme it started with, even if the week ends while it is being played or saved.

| Theme | What it is |
|---|---|
| 🌲 Enchanted Forest | Rings of forest land, mostly timber, with clouds in the middle that hide iron, clay, grain and gold. Every harbor trades timber 2:1. |
| 🌋 Fire Mountain | A volcano island: a wasteland crater ringed by iron, clay and gold. Harbors favor iron and clay. |
| 🌍 Around the World | The continents: start in the Americas, Europe, Asia and Africa, and sail to Australia and Greenland for gold. |
| ⚔️ Twin Kingdoms | Two islands that mirror each other tile for tile and number for number, with a small gold isle between them. |
| 💗 Sweetheart Island | A heart-shaped island rich in fiber and grain, with gold at its heart. |
| 🌙 Moonlit Bay | A crescent island around a bay of small islands under cloud, some with gold. |
| 🥾 The Boot | Italy: the boot, with Sicily and Sardinia to sail to. Rich in grain and fiber. |
| ⭐ Starfall | A six-pointed star of an island with clouds of stardust hiding gold in the middle. Every harbor trades 3:1. |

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

- **Setup:** everyone places a settlement and a road, then again in reverse order. Your second settlement pays out immediately. On a sea map, a settlement or city on the coast may take a ship instead of its road.
- **Rolling:** every tile showing the dice total pays its resource to each settlement (1) and city (2) touching it.
- **When the bank runs short:** if the bank can't pay everyone a resource, the player who rolled is paid first, then the others in turn order, as long as it lasts.
- **Lucky doubles:** doubles make every producing tile pay out twice (can be turned off).
- **A 7 brings the Robber:** anyone over the discard limit (7 by default) discards half; the roller moves the Robber to a land tile (it stops producing) and robs a neighbor: with two or more beside it, they choose who (a player with no cards gives nothing).
- **🪙 Gold Vein:** pays out like any other tile, but you choose which resource each card is. Gold never gets a 6 or an 8.
- **Building:** settlements need a free corner on your road or ship, two steps from any building. Each player builds with a limited set of pieces (5 settlements, 4 cities, 15 roads and 15 ships unless the host sets other numbers); a settlement that becomes a city goes back to your supply.
- **Trading:** 4:1 with the bank, 3:1 or 2:1 at harbors you've settled, or offer deals to other players.
- **Bonuses:** Longest Road (5+ in a chain) and Warden (3+ Knights played) are worth 2 VP each.

On every map except Heartland and the land-only themes of the Map of the Week:

- **Ships** sail on open water from your coastal buildings or your other ships. Roads and ships count together for Longest Road, but a chain switches between them only at your own building.
- **Landfall:** your first settlement on each island you didn't start on is worth +1 VP.
- **⛵ The Sea Robber:** on a 7 the roller may send the Sea Robber, a red-sailed ship, to a sea tile instead of moving the Robber. No ship can sail its waters, and the roller robs a player with a ship beside it.
- **Gold:** the outer islands of Outer Isles and the small islands of Shattered Isles hold Gold Veins.
- **Cloud** (Cloudbank, custom maps, and the Enchanted Forest, Moonlit Bay and Starfall weeks): build a road or ship next to a cloud tile to uncover it. Land you uncover gives you 1 of its resource (gold lets you pick). Some clouds hide gold. What's under the cloud stays on the server until then, so nobody can peek.

| Build | Cost | Gives |
| --- | --- | --- |
| Road | 🌲 🧱 | Extends your network over land |
| Ship | 🌲 🐑 | Extends your network over water |
| Settlement | 🌲 🧱 🐑 🌾 | 1 VP |
| City | 🌾🌾 ⛏️⛏️⛏️ | Upgrades a settlement: 2 VP, double yield |
| Development card | 🐑 🌾 ⛏️ | Knight, Two Resources, Two Roads, Monopoly or Victory Point |

### 🛡️ Knights & Raiders

An optional, longer mode with more to build and a threat from the sea. It plays to 13 VP unless you pick another goal. There are no development cards in this mode (so no Knights and no Warden): the halls' cards take their place.

- **Setup:** everyone places a settlement and a road, then a **city** and a road in reverse order. The city pays out at once.
- **The fleet:** an event die rolls with the two dice, one of which is red. Three of its six faces show the raider ship and move the fleet one step closer; after 7 steps the raiders attack. The other three each show a hall's good on the hall's color: 🧵 Cloth (yellow, Harbor Hall), ⚙️ Steel (blue, Watch Hall) or 📜 Charts (green, Lore Hall), and the red die then says who draws a hall card (see below). Every roll is written in the log, hall faces too, even when nobody draws. The fleet sails a column of sea tiles down the open sea beside the map (right in Hebrew, left in English), tile by tile, setting out from open sea before the first tile: at 1/7 it is on the first tile, at 7/7 on the island; where the map leaves no sea there, the column floats down the side of the map, or across its top on small screens. Under the track a box shows which tile the fleet is on (for example 3/7) above the raiders' strength against your defense.
- **Strength and defense:** the raiders are as strong as the number of cities on the board. The defense is the total rank of all ready knights.
- **A quiet start:** until the raiders first attack, the Robber spares everyone, as if all players were under the Nice Robber rule: it can only be moved to a tile with no other player's buildings beside it, and nobody can be robbed (a knight's Chase and Plunder take nothing either). No 7 is rolled before then either: a roll that comes up 7 is rolled again (the log says so), so there are no discards and the Alchemist can't set a 7. From the first attack on, anyone can be robbed: the Nice Robber's 2 VP rule is not part of this mode.
- **Victory:** if the defense holds, the strongest defender becomes Defender of the Isle (+1 VP). On a tie nobody gets the point: each top defender picks 1 resource of their choice instead.
- **Defeat:** the weakest defenders who own cities lose one: it falls back to a settlement, even when they have no settlement pieces left (the next piece a new city frees pays that back). A city without a wall goes first; a wall falls with its city.
- **Knights:** recruit them on corners your roads reach, promote them up to rank 3 (rank 3 needs Watch Hall level 3) and ready them with wheat. Each player may have only so many knights of each rank at a time: 2 of rank 1, 2 of rank 2 and 2 of rank 3 unless the host sets other numbers under Pieces per player. A full rank stops recruiting (rank 1) or promoting into it; a Turncoat's knight joins at the highest rank you have room for, or not at all. After an attack every knight must be readied again. On the board a ready knight stands in full color, spear raised with a gold pennant, on a gold ring; one that is not ready is greyed out with silver rank dots.
- **Chase:** on your turn a ready knight next to the Robber can drive it to another tile, robbing as usual. In Rush mode it can at any moment, before your roll or on another player's turn.
- **Walls:** each wall around one of your cities raises your own discard limit by 2 (up to 3 walls, so at most +6); other players' limits don't change. Walls don't hold off the raiders.

| Build | Cost | Gives |
| --- | --- | --- |
| Knight | 🐑 ⛏️ | A rank 1 knight on a corner your road reaches |
| Promote | 🐑 ⛏️ | Raises a knight one rank |
| Ready | 🌾 | A ready knight defends and can chase the Robber |
| Wall | 🧱🧱 | +2 to your discard limit |

#### Goods and halls

- **Goods:** a city next to a 🐑 Sheep, ⛏️ Iron or 🌲 Tree tile takes 1 resource and 1 good instead of 2 resources: 🧵 Cloth, ⚙️ Steel or 📜 Charts. Goods are cards in hand like resources: they count toward the discard limit, you can pick them when you discard, and a thief can take one. They trade at the bank 4:1 like resources, in either direction. Other players see only how many cards you hold, not how many are goods.
- **Halls:** everyone has three, each with five levels, starting at level 0. Raising a hall to level *n* costs *n* of its good (1, then 2, 3, 4 and 5). No city is needed: goods can also be stolen or traded for at the bank and harbors. Level 3 unlocks the hall's ability. The first player to bring a hall to level 4 takes its crown, worth 2 VP; the first to reach level 5 takes the crown from a holder who is still below 5.
- **The halls window** shows each hall as a C-shaped board of five boxes, one per level, with the goods that level costs drawn on it. The box for a hall's next level glows when you can pay for it: click it to raise the hall. A raised box turns over for good, with a ✓ beside its dice, the red die numbers that bring that level a hall card; it never turns back. Boxes you can't buy yet stay shut and say what they need.

| Hall | Good | Ability from level 3 |
| --- | --- | --- |
| ⚖️ Harbor Hall | 🧵 Cloth | Bank trades cost 3:1 for resources and 2:1 for goods |
| 🗼 Watch Hall | ⚙️ Steel | Your knights can reach rank 3 |
| 📚 Lore Hall | 📜 Charts | A roll that brings you nothing (not a 7) lets you pick 1 resource |

- **Hall cards:** when the event die shows a hall, every player whose level in that hall reaches the red die draws a card from that hall's deck, starting with the player whose turn it is. A hall at level *n* draws on a red 1 to *n* + 1:

| Level | 1 | 2 | 3 | 4 | 5 |
| --- | --- | --- | --- | --- | --- |
| Red die | 1–2 | 1–3 | 1–4 | 1–5 | 1–6 |

You hold at most 4 hall cards: when a fifth comes, you pick one of the five to give up (the new one too), and it goes back under its deck. The turn waits for you. Victory point cards are shown at once and count straight away. Play the rest on your own turn after the roll (the Alchemist before it; in Rush mode any of them at any moment, on anyone's turn), as many as you like. Other players see how many you hold, not which. Each hall has its own deck of 20 to 22 cards:

| Hall | Cards (how many) |
| --- | --- |
| ⚖️ Harbor Hall | 🛒 Peddler (6): put the peddler on a land tile beside your buildings; you trade its resource 2:1 while it stays (on a gold tile you pick one resource to trade 2:1), and it is worth 1 VP while you hold it (the next Peddler played takes it over). 🧾 Monopoly (4): name a resource; every opponent gives you 2 of it. 📦 Busy Wharf (2): every opponent holding goods gives you 1 good for 1 of your resources; you choose which resource each of them gets. 🤝 Broker (2): take 2 cards at random from an opponent with more points than you. ⛵ Convoy (2): name a resource or a good; the bank takes it 2:1 for the rest of your turn. 🏺 Bazaar (2): name a good; every opponent gives you 1. 🐫 Caravan (1): take 1 of each good. 💰 Tribute (1): every opponent holding more cards than you gives you 1 at random. 🏷️ Harbor Dues (1): pick 1 resource per harbor you have settled (1 to 3). 🏅 Golden Charter (1): 1 VP. |
| 🗼 Watch Hall | 💰 Plunder (2): move the Robber, then take 1 card at random from everyone beside it. 🎭 Turncoat (2): an opponent's knight leaves them and one of the same rank joins you for free. 🕊️ Envoy (2): remove a road with an open end (no building, knight, road or ship of its owner's at that end); your own you build again for free. 🗡️ Ambush (2): drive off an opponent's knight on a corner your roads or ships touch. 🔥 Unrest (2): every opponent with at least as many points as you discards half of their cards. 🕵️ Informer (3): look through an opponent's hall cards and take the one you want. 📯 Rally (2): ready all your knights for free. 🍷 Feast (2): every opponent with more points than you gives you 2 cards. 🪖 Muster (1): recruit a knight for free. 🎖️ Drill (1): promote a knight for free. 🏮 Signal Fire (1): the raider fleet falls back 2 steps. 🚩 Hero's Banner (1): 1 VP. |
| 📚 Lore Hall | 🔮 Alchemist (2): before you roll, choose what the two dice show. 🏗️ Scaffold (2): raise a hall a level for 1 good less. 🔧 Tinkerer (2): swap the numbers of 2 tiles (not a 2, 12, 6 or 8). 💧 Canals (2): 2 wheat for each wheat field beside your buildings. 🪨 Deep Shafts (2): 2 iron for each iron ridge beside your buildings. 📘 Blueprints (2): turn a settlement into a city for 2 iron and 1 wheat. 🔨 Forge (2): promote 2 knights for free. 📐 Surveyors (2): build 2 roads (or ships, on sea maps) for free. ⚒️ Masonry (1): a free wall around one of your cities. ⚗️ Assay (1): pick 1 resource per city you own. 🌻 Harvest (1): every tile around one of your cities pays you 1 of its resource. 🔭 Observatory (1): 1 VP. |

Cards played on the board (Peddler, Turncoat, Envoy, Ambush, Blueprints, Tinkerer and the like) light up the spots they can go; cards that need a choice (a player, a resource, a good, a hall or the dice) open a window for it. A card that does nothing at the moment (Muster with no free corner, say) can still be played to make room in your hand: the game asks first.

Keyboard: `Space` or `R` roll (not in Rush mode, where the dice roll by themselves, nor with 3D rolling, where you throw them by hand), `E` end turn, `Esc` cancel, `+` / `-` zoom, `0` reset the view.

## Project layout

```
src/
  game/        rules engine, no DOM: runs in tests and in the browser
    board.ts   board builder: tiles, number tokens, harbors, corners and edges
    maps.ts    the built-in maps in three sizes, and custom maps
    themes.ts  the Map of the Week: its eight themes and which one is on this week
    clock.ts   turn timer, shared by local and online games
    game.ts    game state and every rule (setup, rolls, robbers, building, ships, cloud, cards, trades, bonuses, Knights & Raiders, stats, win)
    log-text.ts  game log lines in English
    ai.ts      bot players
    rng.ts     seeded random numbers, so any game can be replayed from its seed
    types.ts   shared types, costs, names and icons
  net/
    protocol.ts    messages between browser and server
    client.ts      WebSocket client that reconnects on its own
  ui/
    board-view.ts  3D SVG board: tiles, tokens, harbors, pieces, the Robber, the Sea Robber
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
  entries.ts       when each player and visitor came in and for how long, sent to the owner's activity page
  game-server.ts   rooms: lobby, seats, bots, reconnects, turn timer; the server runs the rules, so nobody can cheat.
                   On an update it hands every room to the next server.
  seal.ts          locks a saved room, so only a server with the same key can open it
  index.ts         production server: static files plus rooms
tests/         Vitest suite
```

## Ideas for next steps

- Bots that propose trades to you
- Sharing custom maps as a link or file
