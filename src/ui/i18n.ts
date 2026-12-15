import { describeRes, logTextEn } from '../game/log-text';
import { MAP_INFO, SIZE_INFO } from '../game/maps';
import { THEME_INFO, weeklyTheme } from '../game/themes';
import {
  CARD_INFO,
  GOODS,
  GOOD_INFO,
  HALLS,
  HALL_CARDS,
  HALL_CARD_INFO,
  HALL_INFO,
  RESOURCES,
  RESOURCE_INFO,
  TERRAIN_INFO,
  type CardType,
  type Good,
  type Hall,
  type HallCard,
  type LogEntry,
  type LogParams,
  type MapId,
  type MapSize,
  type Resource,
  type ResourceMap,
  type Terrain,
  type ThemeId,
} from '../game/types';
import { art, type ArtId } from './art';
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
export const goodName = (g: Good) => t(GOOD_INFO[g].label);
export const hallName = (h: Hall) => t(HALL_INFO[h].label);
export const hallAbility = (h: Hall) => t(HALL_INFO[h].ability);
export const hallCardName = (c: HallCard) => t(HALL_CARD_INFO[c].label);
export const hallCardText = (c: HallCard) => t(HALL_CARD_INFO[c].text);
export const mapName = (m: MapId) => t(MAP_INFO[m].name);
export const mapBlurb = (m: MapId) => (m === 'weekly' ? weeklyBlurb() : t(MAP_INFO[m].blurb));
export const themeName = (id: ThemeId) => t(THEME_INFO[id].name);
/** A Map of the Week theme with its icon. */
export const themeTitle = (id: ThemeId) => `${THEME_INFO[id].icon} ${themeName(id)}`;
/** This week's theme and what makes it special, as HTML. */
export const weeklyBlurb = (theme: ThemeId = weeklyTheme()) => `<b>${themeTitle(theme)}</b>: ${t(THEME_INFO[theme].blurb)} ${t('A new theme every Monday.')}`;
export const sizeName = (s: MapSize) => t(SIZE_INFO[s].name);
export const sizeNote = (s: MapSize) => t(SIZE_INFO[s].note);
export const bundle = (m: Partial<ResourceMap>) => withArt(describeRes(m, t('nothing')));

/** A log line's values as `viewer` may see them: with its secret part only if it is meant for them. */
export function logParams(e: LogEntry, viewer: number): LogParams {
  return e.secret?.to.includes(viewer) ? { ...e.p, ...e.secret.p } : (e.p ?? {});
}

/**
 * A game log line in the player's language, as HTML, as `viewer` may see it.
 * Given the players, their names stand out in bold in their own colors.
 */
export function logHtml(e: LogEntry, viewer: number, players: readonly { name: string; color: string }[] = []): string {
  const p = logParams(e, viewer);
  const html =
    lang() === 'he' && e.k && LOG_HE[e.k] ? LOG_HE[e.k](p) : e.secret && e.k && p !== e.p ? esc(logTextEn(e.k, p)) : esc(e.text);
  return withArt(markNames(html, players));
}

/**
 * Wraps each player name in a line's HTML in a `.who` mark tinted with that player's color.
 * Only text between tags is touched, and only whole names: "Al" is not marked inside "Also".
 * The mark isolates the name, so an English name keeps Hebrew text around it in order.
 */
export function markNames(html: string, players: readonly { name: string; color: string }[]): string {
  const colorOf = new Map(players.filter((p) => p.name.trim()).map((p) => [esc(p.name), p.color]));
  if (!colorOf.size) return html;
  const names = [...colorOf.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(names.join('|'), 'gu');
  const word = /[\p{L}\p{N}]/u;
  return html
    .split(/(<[^>]*>)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(re, (m: string, at: number, s: string) =>
            word.test(s[at - 1] ?? ' ') || word.test(s[at + m.length] ?? ' ') ? m : `<bdi class="who" style="--pc:${colorOf.get(m)}">${m}</bdi>`,
          ),
    )
    .join('');
}

/**
 * Log lines are stored as text, with emoji for resources, goods, halls, hall
 * cards, crowns and the winner's trophy; the page shows those as the same
 * drawings as everywhere else.
 */
const LOG_ART = new Map<string, ArtId>([
  ...RESOURCES.map((r): [string, ArtId] => [RESOURCE_INFO[r].icon, r]),
  ...GOODS.map((g): [string, ArtId] => [GOOD_INFO[g].icon, g]),
  ...HALLS.map((h): [string, ArtId] => [HALL_INFO[h].icon, h]),
  ...HALL_CARDS.map((c): [string, ArtId] => [HALL_CARD_INFO[c].icon, c]),
  ['👑', 'crown'],
  ['🏆', 'landmark'],
]);
/** Longest first, so an emoji with its variation selector wins over the bare one. */
const LOG_ART_RE = new RegExp(
  [...LOG_ART.keys()]
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|'),
  'gu',
);
const withArt = (html: string) => html.replace(LOG_ART_RE, (m) => art(LOG_ART.get(m)!));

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
