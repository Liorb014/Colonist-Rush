import { describeRes } from '../game/log-text';
import { MAP_INFO, SIZE_INFO } from '../game/maps';
import { CARD_INFO, RESOURCE_INFO, TERRAIN_INFO, type CardType, type LogEntry, type MapId, type MapSize, type Resource, type ResourceMap, type Terrain } from '../game/types';
import { esc } from './html';
import { ERR_HE, ERR_HE_PATTERNS, HE, LOG_HE } from './i18n-he';
import { prefs, savePrefs, type Lang } from './prefs';

export const lang = (): Lang => prefs().lang;

/** Points the page at the player's language: Hebrew reads right to left. */
export function applyLang(): void {
  document.documentElement.lang = lang();
  document.documentElement.dir = lang() === 'he' ? 'rtl' : 'ltr';
}

export function setLang(l: Lang): void {
  savePrefs({ lang: l });
  applyLang();
}

type Params = Record<string, string | number>;

const fill = (tpl: string, p: Params, escape: boolean) =>
  tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in p ? (escape ? esc(String(p[k])) : String(p[k])) : m));

/**
 * UI text in the player's language. The key is the English text; `{name}`
 * marks are filled from `p`, escaped. The result is HTML (a translation may
 * hold simple tags such as <b> or <kbd>).
 */
export function t(key: string, p: Params = {}): string {
  const tpl = lang() === 'he' ? HE[key] ?? key : key;
  return fill(tpl, p, true);
}

/** Like t, but the values are HTML already (icons, markup) and go in as they are. */
export function tHtml(key: string, p: Params = {}): string {
  const tpl = lang() === 'he' ? HE[key] ?? key : key;
  return fill(tpl, p, false);
}

/** Picks the singular or plural text by `n`, which is also passed in as {n}. */
export function tn(one: string, many: string, n: number, p: Params = {}): string {
  return t(n === 1 ? one : many, { ...p, n });
}

/** Plain text (for attributes such as title and placeholder). */
export const tAttr = (key: string, p: Params = {}) => t(key, p);

export const resName = (r: Resource) => t(RESOURCE_INFO[r].label);
export const terrainName = (x: Terrain) => t(TERRAIN_INFO[x].label);
export const cardName = (c: CardType) => t(CARD_INFO[c].label);
export const cardText = (c: CardType) => t(CARD_INFO[c].text);
export const mapName = (m: MapId) => t(MAP_INFO[m].name);
export const mapBlurb = (m: MapId) => t(MAP_INFO[m].blurb);
export const sizeName = (s: MapSize) => t(SIZE_INFO[s].name);
export const sizeNote = (s: MapSize) => t(SIZE_INFO[s].note);
export const bundle = (m: Partial<ResourceMap>) => describeRes(m, t('nothing'));

/** A game log line in the player's language, as HTML. */
export function logHtml(e: LogEntry): string {
  if (lang() === 'he' && e.k && LOG_HE[e.k]) return LOG_HE[e.k](e.p ?? {});
  return esc(e.text);
}

/** An error from the game or server in the player's language, as HTML. */
export function errHtml(message: string): string {
  if (lang() !== 'he') return esc(message);
  const exact = ERR_HE[message];
  if (exact) return esc(exact);
  for (const [re, fn] of ERR_HE_PATTERNS) {
    const m = message.match(re);
    if (m) return esc(fn(m));
  }
  return esc(message);
}
