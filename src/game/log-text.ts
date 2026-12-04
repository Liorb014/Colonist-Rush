import { CARD_INFO, RESOURCES, RESOURCE_INFO, TERRAIN_INFO, type CardType, type LogParams, type Resource, type ResourceMap, type Terrain } from './types';

/** A bundle of resources as icons, such as "2 🌲 1 🧱". */
export function describeRes(m: Partial<ResourceMap> | undefined, none = 'nothing'): string {
  const parts = RESOURCES.filter((r) => (m?.[r] ?? 0) > 0).map((r) => `${m![r]} ${RESOURCE_INFO[r].icon}`);
  return parts.length ? parts.join(' ') : none;
}

const str = (p: LogParams, k: string) => String(p[k] ?? '');
const num = (p: LogParams, k: string) => Number(p[k] ?? 0);
const bundle = (p: LogParams, k: string) => describeRes(p[k] as Partial<ResourceMap>);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Every line the game log can show, in English. Lines are stored with their
 * key and values too, so a viewer can show them in another language.
 */
export const LOG_EN: Record<string, (p: LogParams) => string> = {
  placesFirst: (p) => `${str(p, 'name')} places first.`,
  setupOutpost2: (p) => `${str(p, 'name')} founds a second outpost and collects ${bundle(p, 'res')}.`,
  outpost: (p) => `${str(p, 'name')} founds an outpost.`,
  settled: (p) => `The island is settled. ${str(p, 'name')} rolls first.`,
  roll7: (p) => `${str(p, 'name')} rolls 7. A Storm rolls in!`,
  roll: (p) => `${str(p, 'name')} rolls ${num(p, 'sum')}${p.doubles ? ' (doubles)' : ''}.`,
  lucky: (p) => `Lucky doubles! Every tile showing ${num(p, 'sum')} pays out twice.`,
  bankShort: (p) => `The bank is short of ${RESOURCE_INFO[p.res as Resource].label}, so nobody gets any.`,
  collects: (p) => `${str(p, 'name')} collects ${bundle(p, 'res')}.`,
  gold: (p) => `${str(p, 'name')} strikes gold: ${plural(num(p, 'n'), 'resource')} of their choice.`,
  goldTake: (p) => `${str(p, 'name')} takes ${bundle(p, 'res')} from the gold.`,
  goldAuto: (p) => `${str(p, 'name')}'s gold turns into ${bundle(p, 'res')}.`,
  discard: (p) => `${str(p, 'name')} loses ${bundle(p, 'res')} to the Storm.`,
  maelstrom: (p) => `${str(p, 'name')} stirs up the Maelstrom at sea.`,
  stormTo: (p) => `${str(p, 'name')} sends the Storm to ${p.num ? p.num : p.dunes ? 'the dunes' : 'a quiet tile'}.`,
  // `res` is there only for the thief and the victim.
  steal: (p) =>
    p.res
      ? `${str(p, 'name')} steals 1 ${RESOURCE_INFO[p.res as Resource].icon} ${RESOURCE_INFO[p.res as Resource].label} from ${str(p, 'victim')}.`
      : `${str(p, 'name')} steals a card from ${str(p, 'victim')}.`,
  road: (p) => `${str(p, 'name')} builds a road${p.free ? ' (Trailblazer)' : ''}.`,
  ship: (p) => `${str(p, 'name')} builds a ship${p.free ? ' (Trailblazer)' : ''}.`,
  exploreSea: (p) => `${str(p, 'name')} sails into the cloud and finds open sea.`,
  exploreGold: (p) => `${str(p, 'name')} uncovers a ${TERRAIN_INFO.gold.label}!`,
  exploreTake: (p) => `${str(p, 'name')} uncovers ${TERRAIN_INFO[p.terrain as Terrain].label} and takes 1 ${RESOURCE_INFO[p.terrain as Resource].icon}.`,
  explore: (p) => `${str(p, 'name')} uncovers ${TERRAIN_INFO[p.terrain as Terrain].label}.`,
  landfall: (p) => `${str(p, 'name')} makes landfall on a new island (+1 VP).`,
  stronghold: (p) => `${str(p, 'name')} raises a stronghold.`,
  buyCard: (p) => `${str(p, 'name')} buys a development card.`,
  play: (p) => `${str(p, 'name')} plays ${CARD_INFO[p.card as CardType].label}.`,
  windfall: (p) => `${str(p, 'name')} plays ${CARD_INFO.windfall.label} and takes ${bundle(p, 'res')}.`,
  embargo: (p) => `${str(p, 'name')} plays ${CARD_INFO.embargo.label} on ${RESOURCE_INFO[p.res as Resource].label} and collects ${num(p, 'n')}.`,
  bankTrade: (p) =>
    `${str(p, 'name')} trades ${num(p, 'ratio')} ${RESOURCE_INFO[p.give as Resource].icon} for 1 ${RESOURCE_INFO[p.get as Resource].icon} at the ${num(p, 'ratio') < 4 ? 'harbor' : 'bank'}.`,
  offer: (p) => `${str(p, 'name')} offers ${bundle(p, 'give')} for ${bundle(p, 'get')}.`,
  trade: (p) => `${str(p, 'name')} trades ${bundle(p, 'give')} with ${str(p, 'other')} for ${bundle(p, 'get')}.`,
  roadTake: (p) => `${str(p, 'name')} takes the Longest Road (+2 VP).`,
  roadLose: (p) => `${str(p, 'name')} loses the Longest Road.`,
  warden: (p) => `${str(p, 'name')} becomes Warden of the Isle (+2 VP).`,
  win: (p) => `${str(p, 'name')} wins with ${num(p, 'vp')} VP!`,
  away: (p) => `${str(p, 'name')} is away. A bot plays for them until they return.`,
  back: (p) => `${str(p, 'name')} is back.`,
  timeUp: (p) => `Time's up for ${str(p, 'names')}.`,
  guard: (p) => `${str(p, 'name')} recruits a guard.`,
  promote: (p) => `${str(p, 'name')} promotes a guard to rank ${num(p, 'rank')}.`,
  activate: (p) => `${str(p, 'name')} readies a guard.`,
  chase: (p) => `${str(p, 'name')}'s guard chases the Storm away.`,
  palisade: (p) => `${str(p, 'name')} builds a palisade.`,
  raidNear: (p) => `The raider fleet draws closer (${num(p, 'track')}/${num(p, 'max')}).`,
  raidNothing: () => 'The raiders land, find no strongholds worth sacking and sail away.',
  raidWon: (p) => `The guards (${num(p, 'defense')}) drive off the raiders (${num(p, 'strength')})!`,
  raidLost: (p) => `The raiders (${num(p, 'strength')}) overwhelm the guards (${num(p, 'defense')})!`,
  defender: (p) => `${str(p, 'name')} is Defender of the Isle (+1 VP).`,
  defenderTie: (p) => `${str(p, 'name')} shares the defence and draws a development card.`,
  sacked: (p) => `${str(p, 'name')}'s stronghold is sacked and falls back to an outpost.`,
  razed: (p) => `${str(p, 'name')}'s stronghold is razed.`,
  palisadeLost: (p) => `${str(p, 'name')}'s palisade breaks, saving the stronghold behind it.`,
};

export function logTextEn(k: string, p: LogParams): string {
  return LOG_EN[k]?.(p) ?? k;
}
