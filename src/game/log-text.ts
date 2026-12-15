import {
  CARD_INFO,
  GOODS,
  GOOD_INFO,
  HALL_CARD_INFO,
  HALL_INFO,
  RESOURCES,
  RESOURCE_INFO,
  TERRAIN_INFO,
  type CardType,
  type Good,
  type GoodsMap,
  type Hall,
  type HallCard,
  type LogParams,
  type Resource,
  type ResourceMap,
  type Terrain,
} from './types';

/** A bundle of resources as icons, such as "2 🌲 1 🧱". */
export function describeRes(m: Partial<ResourceMap> | undefined, none = 'nothing'): string {
  const parts = RESOURCES.filter((r) => (m?.[r] ?? 0) > 0).map((r) => `${m![r]} ${RESOURCE_INFO[r].icon}`);
  return parts.length ? parts.join(' ') : none;
}

/** Resources and goods together as icons, such as "2 🌲 1 📜". */
export function describeAll(res: Partial<ResourceMap> | undefined, goods: Partial<GoodsMap> | undefined, none = 'nothing'): string {
  const parts = [
    ...RESOURCES.filter((r) => (res?.[r] ?? 0) > 0).map((r) => `${res![r]} ${RESOURCE_INFO[r].icon}`),
    ...GOODS.filter((g) => (goods?.[g] ?? 0) > 0).map((g) => `${goods![g]} ${GOOD_INFO[g].icon}`),
  ];
  return parts.length ? parts.join(' ') : none;
}

/** The icon of a resource or a good. */
export const tradeIcon = (x: unknown): string => RESOURCE_INFO[x as Resource]?.icon ?? GOOD_INFO[x as Good]?.icon ?? '';

const str = (p: LogParams, k: string) => String(p[k] ?? '');
const num = (p: LogParams, k: string) => Number(p[k] ?? 0);
/** One side of a deal: resources, then any goods. */
const bundle = (p: LogParams, k: string) => describeAll(p[k] as Partial<ResourceMap>, p[k] as Partial<GoodsMap>);
const gains = (p: LogParams) => describeAll(p.res as Partial<ResourceMap>, p.goods as Partial<GoodsMap>);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const hall = (p: LogParams) => `${HALL_INFO[p.hall as Hall].icon} ${HALL_INFO[p.hall as Hall].label}`;
const hallCard = (p: LogParams) => `${HALL_CARD_INFO[p.card as HallCard].icon} ${HALL_CARD_INFO[p.card as HallCard].label}`;
const hallCardOf = (c: unknown) => `${HALL_CARD_INFO[c as HallCard].icon} ${HALL_CARD_INFO[c as HallCard].label}`;
/** One card that changed hands, a resource (`res`) or a good (`good`), such as "1 🌲 Tree"; null when the line does not say which. */
const oneCard = (p: LogParams) =>
  typeof p.res === 'string'
    ? `1 ${RESOURCE_INFO[p.res as Resource].icon} ${RESOURCE_INFO[p.res as Resource].label}`
    : typeof p.good === 'string'
      ? `1 ${GOOD_INFO[p.good as Good].icon} ${GOOD_INFO[p.good as Good].label}`
      : null;

/**
 * Every line the game log can show, in English. Lines are stored with their
 * key and values too, so a viewer can show them in another language.
 */
export const LOG_EN: Record<string, (p: LogParams) => string> = {
  placesFirst: (p) => `${str(p, 'name')} places first.`,
  setupOutpost2: (p) => `${str(p, 'name')} builds a second settlement and collects ${bundle(p, 'res')}.`,
  setupCity: (p) => `${str(p, 'name')} builds a city and collects ${bundle(p, 'res')}.`,
  outpost: (p) => `${str(p, 'name')} builds a settlement.`,
  settled: (p) => `The island is settled. ${str(p, 'name')} rolls first.`,
  reroll7: (p) => `${str(p, 'name')} rolls 7, but the Robber waits for the raiders' first attack: the dice are rolled again.`,
  roll7: (p) => `${str(p, 'name')} rolls 7. The Robber strikes!`,
  roll: (p) => `${str(p, 'name')} rolls ${num(p, 'sum')}${p.doubles ? ' (doubles)' : ''}.`,
  lucky: (p) => `Lucky doubles! Every tile showing ${num(p, 'sum')} pays out twice.`,
  bankShort: (p) => `The bank is short of ${RESOURCE_INFO[p.res as Resource].label}, so nobody gets any.`,
  bankShortRoller: (p) => `The bank is short of ${RESOURCE_INFO[p.res as Resource].label}: ${str(p, 'name')} rolled, so they are paid first, then the others in turn order while it lasts.`,
  collects: (p) => `${str(p, 'name')} collects ${gains(p)}.`,
  gold: (p) => `${str(p, 'name')} strikes gold: ${plural(num(p, 'n'), 'resource')} of their choice.`,
  goldTake: (p) => `${str(p, 'name')} takes ${bundle(p, 'res')} from the gold.`,
  goldAuto: (p) => `${str(p, 'name')}'s gold turns into ${bundle(p, 'res')}.`,
  pickTake: (p) => `${str(p, 'name')} picks ${bundle(p, 'res')}.`,
  pickAuto: (p) => `${str(p, 'name')} gets ${bundle(p, 'res')}.`,
  discard: (p) => (p.unrest ? `${str(p, 'name')} discards ${gains(p)} in the unrest.` : `${str(p, 'name')} loses ${gains(p)} to the Robber.`),
  maelstrom: (p) => `${str(p, 'name')} sails the Sea Robber to new waters.`,
  stormTo: (p) => `${str(p, 'name')} sends the Robber to ${p.num ? p.num : p.dunes ? 'the dunes' : 'a quiet tile'}.`,
  // `res` or `good` is there only for the thief and the victim.
  steal: (p) => `${str(p, 'name')} steals ${oneCard(p) ?? 'a card'} from ${str(p, 'victim')}.`,
  road: (p) => `${str(p, 'name')} builds a road${p.free ? ' (Two Roads)' : ''}.`,
  ship: (p) => `${str(p, 'name')} builds a ship${p.free ? ' (Two Roads)' : ''}.`,
  exploreSea: (p) => `${str(p, 'name')} sails into the cloud and finds open sea.`,
  exploreGold: (p) => `${str(p, 'name')} uncovers a ${TERRAIN_INFO.gold.label}!`,
  exploreTake: (p) => `${str(p, 'name')} uncovers ${TERRAIN_INFO[p.terrain as Terrain].label} and takes 1 ${RESOURCE_INFO[p.terrain as Resource].icon}.`,
  explore: (p) => `${str(p, 'name')} uncovers ${TERRAIN_INFO[p.terrain as Terrain].label}.`,
  landfall: (p) => `${str(p, 'name')} makes landfall on a new island (+1 VP).`,
  stronghold: (p) => `${str(p, 'name')} builds a city.`,
  buyCard: (p) => `${str(p, 'name')} buys a development card.`,
  play: (p) => `${str(p, 'name')} plays ${CARD_INFO[p.card as CardType].label}.`,
  windfall: (p) => `${str(p, 'name')} plays ${CARD_INFO.windfall.label} and takes ${bundle(p, 'res')}.`,
  embargo: (p) => `${str(p, 'name')} plays ${CARD_INFO.embargo.label} on ${RESOURCE_INFO[p.res as Resource].label} and collects ${num(p, 'n')}.`,
  // Lines from before goods traded name no place: a better rate than 4:1 was a harbor's.
  bankTrade: (p) =>
    `${str(p, 'name')} trades ${num(p, 'ratio')} ${tradeIcon(p.give)} for 1 ${tradeIcon(p.get)} at the ${(p.at ?? (num(p, 'ratio') < 4 ? 'harbor' : 'bank')) === 'harbor' ? 'harbor' : 'bank'}.`,
  offer: (p) => `${str(p, 'name')} offers ${bundle(p, 'give')} for ${bundle(p, 'get')}.`,
  trade: (p) => `${str(p, 'name')} trades ${bundle(p, 'give')} with ${str(p, 'other')} for ${bundle(p, 'get')}.`,
  roadTake: (p) => `${str(p, 'name')} takes the Longest Road (+2 VP).`,
  roadLose: (p) => `${str(p, 'name')} loses the Longest Road.`,
  warden: (p) => `${str(p, 'name')} becomes Warden of the Isle (+2 VP).`,
  win: (p) => `${str(p, 'name')} wins with ${num(p, 'vp')} VP!`,
  away: (p) => `${str(p, 'name')} is away. A bot plays for them until they return.`,
  back: (p) => `${str(p, 'name')} is back.`,
  timeUp: (p) => `Time's up for ${str(p, 'names')}.`,
  guard: (p) => `${str(p, 'name')} recruits a knight${p.free ? ` (${HALL_CARD_INFO.muster.label})` : ''}.`,
  promote: (p) => `${str(p, 'name')} promotes a knight to rank ${num(p, 'rank')}${p.free ? ` (${HALL_CARD_INFO.drill.label})` : ''}.`,
  activate: (p) => `${str(p, 'name')} readies a knight.`,
  chase: (p) => `${str(p, 'name')}'s knight chases the Robber away.`,
  palisade: (p) => `${str(p, 'name')} builds a wall${p.free ? ` (${HALL_CARD_INFO.masonry.label})` : ''}.`,
  raidNear: (p) => `The raider fleet draws closer (${num(p, 'track')}/${num(p, 'max')}).`,
  raidNothing: () => 'The raiders land, find no cities worth sacking and sail away.',
  raidWon: (p) => `The knights (${num(p, 'defense')}) drive off the raiders (${num(p, 'strength')})!`,
  raidLost: (p) => `The raiders (${num(p, 'strength')}) overwhelm the knights (${num(p, 'defense')})!`,
  defender: (p) => `${str(p, 'name')} is Defender of the Isle (+1 VP).`,
  defenderTie: (p) => `${str(p, 'name')} ties for the strongest defence: no point, a resource of their choice instead.`,
  sacked: (p) => `${str(p, 'name')}'s city is sacked and falls back to a settlement${p.wall ? ', and its wall comes down with it' : ''}.`,
  razed: (p) => `${str(p, 'name')}'s city is razed${p.wall ? ', wall and all' : ''}.`,
  // Only in logs from before walls stopped shielding cities.
  palisadeLost: (p) => `${str(p, 'name')}'s wall breaks, saving the city behind it.`,
  raiseHall: (p) => `${str(p, 'name')} raises the ${hall(p)} to level ${num(p, 'n')}.`,
  crown: (p) => `${str(p, 'name')} takes the crown of the ${hall(p)} (+2 VP)!`,
  crownTake: (p) => `${str(p, 'name')} reaches the top of the ${hall(p)} and takes its crown from ${str(p, 'from')} (+2 VP)!`,
  // `card` is there only for the player who drew it.
  hallDraw: (p) => (p.card ? `${str(p, 'name')} draws ${hallCard(p)}.` : `${str(p, 'name')} draws a card from the ${hall(p)}.`),
  hallHonor: (p) => `${str(p, 'name')} draws ${hallCard(p)} (+1 VP)!`,
  hallFull: (p) => `${str(p, 'name')} holds more hall cards than they may, and gives one up.`,
  hallDrop: (p) => (p.card ? `${str(p, 'name')} puts ${hallCard(p)} back under its deck.` : `${str(p, 'name')} puts a hall card back under its deck.`),
  lorePick: (p) => `${str(p, 'name')}'s Lore Hall pays 1 resource of their choice.`,
  hallPlay: (p) => `${str(p, 'name')} plays ${hallCard(p)}.`,
  // `res` or `good` is there only for the two players.
  tribute: (p) => `${str(p, 'victim')} pays ${str(p, 'name')} ${oneCard(p) ?? 'a card'} in tribute.`,
  hallGain: (p) => `${str(p, 'name')} plays ${hallCard(p)} and collects ${gains(p)}.`,
  hallRally: (p) => `${str(p, 'name')} plays ${hallCard(p)} and readies ${plural(num(p, 'n'), 'knight')}.`,
  hallSignal: (p) => `${str(p, 'name')} plays ${hallCard(p)}: the raider fleet falls back (${num(p, 'track')}/${num(p, 'max')}).`,
  // Logged by the Lore Hall card this one replaced, which drew a development card; kept for games saved then.
  hallScholar: (p) => `${str(p, 'name')} plays ${hallCard(p)} and draws a development card.`,
  hallPicks: (p) => `${str(p, 'name')} plays ${hallCard(p)}: ${plural(num(p, 'n'), 'resource')} of their choice.`,
  hallWasted: (p) => `${str(p, 'name')} plays ${hallCard(p)}, but it does nothing now.`,
  eventHall: (p) =>
    p.names
      ? `${hall(p)} event (red die ${num(p, 'red')}): ${str(p, 'names')} draw a hall card (level ${num(p, 'n')} and up).`
      : `${hall(p)} event (red die ${num(p, 'red')}): the deck is empty, so nobody draws.`,
  eventHallNone: (p) => `${hall(p)} event (red die ${num(p, 'red')}): nobody has this hall at level ${num(p, 'n')} or higher yet, so nobody draws.`,
  peddler: (p) =>
    `${str(p, 'name')} plays ${hallCard(p)}: the peddler sets up on the ${TERRAIN_INFO[p.terrain as Terrain].label}${p.res ? ` and trades ${RESOURCE_INFO[p.res as Resource].label} 2:1` : ''}${p.from ? `, leaving ${str(p, 'from')}` : ''} (+1 VP).`,
  levy: (p) => `${str(p, 'name')} plays ${hallCard(p)} on ${RESOURCE_INFO[p.res as Resource].label} and collects ${num(p, 'n')}.`,
  // `res` and `good` are there only for the two players.
  wharf: (p) =>
    p.res
      ? `${str(p, 'name')} swaps 1 ${tradeIcon(p.res)} for 1 ${tradeIcon(p.good)} with ${str(p, 'other')}.`
      : `${str(p, 'name')} swaps a resource for a good with ${str(p, 'other')}.`,
  // `res` and `goods` are there only for the two players.
  broker: (p) => `${str(p, 'name')} plays ${hallCard(p)} and takes ${p.res ? gains(p) : plural(num(p, 'n'), 'card')} from ${str(p, 'victim')}.`,
  convoy: (p) => `${str(p, 'name')} plays ${hallCard(p)}: the bank takes ${tradeIcon(p.x)} 2:1 from them this turn.`,
  turncoat: (p) => `${str(p, 'name')} plays ${hallCard(p)}: a knight of ${str(p, 'other')}'s ${p.joins ? 'changes sides' : 'leaves'}.`,
  envoy: (p) =>
    `${str(p, 'name')} plays ${hallCard(p)} and removes ${str(p, 'other') === str(p, 'name') ? 'one of their own roads' : `a road of ${str(p, 'other')}'s`}.`,
  ambush: (p) => `${str(p, 'name')} plays ${hallCard(p)}: ${str(p, 'other')}'s knight ${p.fled ? 'flees' : 'goes home'}.`,
  unrest: (p) =>
    p.names
      ? `${str(p, 'name')} plays ${hallCard(p)}: ${str(p, 'names')} must discard half their cards.`
      : `${str(p, 'name')} plays ${hallCard(p)}, but nobody has cards to lose.`,
  // `took` is there only for the two players.
  informerLook: (p) => `${str(p, 'name')} plays ${hallCard(p)} and looks through ${str(p, 'victim')}'s hall cards.`,
  informer: (p) => `${str(p, 'name')} takes ${p.took ? hallCardOf(p.took) : 'a hall card'} from ${str(p, 'victim')} (${hallCard(p)}).`,
  // `res` and `goods` are there only for the two players.
  feast: (p) => `${str(p, 'other')} brings ${str(p, 'name')} ${p.res ? gains(p) : plural(num(p, 'n'), 'card')} for the feast.`,
  tinker: (p) => `${str(p, 'name')} plays ${hallCard(p)} and swaps the ${str(p, 'a')} and the ${str(p, 'b')}.`,
  hallForge: (p) => `${str(p, 'name')} plays ${hallCard(p)} and promotes ${plural(num(p, 'n'), 'knight')}.`,
};

export function logTextEn(k: string, p: LogParams): string {
  return LOG_EN[k]?.(p) ?? k;
}
