import { TIMER_PRESETS, TIMER_RANGE } from '../game/clock';
import { bankSize, deckCounts } from '../game/game';
import { MAP_INFO, customProblems, effectiveSize } from '../game/maps';
import {
  BANK_RANGE,
  CARD_TYPES,
  DECK_MAX,
  DEFAULT_PIECES,
  DEFAULT_RULES,
  DISCARD_RANGE,
  MAP_IDS,
  MAP_SIZES,
  GUARD_KINDS,
  PIECE_KINDS,
  PIECE_RANGE,
  isGuardKind,
  RAIDERS_VP,
  VP_RANGE,
  type CardType,
  type DevDeck,
  type PieceLimits,
} from '../game/types';
import { cleanRoomOptions, type RoomOptions } from '../net/protocol';
import { MAP_ART, art, type ArtId } from './art';
import { esc } from './html';
import { cardName, errHtml, mapBlurb, mapName, sizeName, sizeNote, t } from './i18n';
import { loadMaps } from './map-library';
import { mapPreview } from './map-preview';

export interface RulesFormView {
  /** How many will play: 5–6 players rule out the standard size. */
  players: number;
  editable: boolean;
  /** Show the turn timer. */
  timer: boolean;
}

/** A turn length for people: "Off", "45s", "2 min" or "2 min 30s". */
export function timerLabel(s: number): string {
  if (s === 0) return t('Off');
  if (s < 60) return t('{n}s', { n: s });
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? t('{m} min {s}s', { m, s: r }) : t('{n} min', { n: m });
}

/** The default length when the timer is switched on. */
const TIMER_DEFAULT = 90;

const deckTotal = (d: DevDeck) => CARD_TYPES.reduce((n, c) => n + d[c], 0);

/** A number with − and + buttons. `part` names the kind of development card or piece it counts. */
function stepper(key: 'bankCards' | 'devDeck' | 'pieces', value: number, min: number, max: number, label: string, part?: string): string {
  const c = part ? ` data-part="${part}"` : '';
  return `<span class="stepper amount">
    <button type="button" data-rule="${key}"${c} data-val="${value - 1}" ${value <= min ? 'disabled' : ''} aria-label="${t('Fewer')}">−</button>
    <input type="number" class="amount-input" min="${min}" max="${max}" step="1" value="${value}" data-rule="${key}"${c} aria-label="${label}" />
    <button type="button" data-rule="${key}"${c} data-val="${value + 1}" ${value >= max ? 'disabled' : ''} aria-label="${t('More')}">+</button></span>`;
}

/** How many resource and development cards the game starts with: the usual amounts, or the host's. */
function amountsHtml(o: RoomOptions, players: number): string {
  const autoBank = bankSize(players, o.targetVp);
  const autoDeck = deckTotal(deckCounts(players, o.targetVp));
  const bank = `<div class="field amounts"><span>${t('Resource cards in the bank')}</span>
      <div class="timer-row">
        <label class="switch"><input type="checkbox" data-rule="bankOn" ${o.bankCards ? 'checked' : ''} aria-label="${t('Set it yourself')}" /><span></span></label>
        ${
          o.bankCards
            ? `${stepper('bankCards', o.bankCards, BANK_RANGE.min, BANK_RANGE.max, t('Resource cards in the bank'))}<span class="muted">${t('of each resource')}</span>`
            : `<span class="muted">${t('Auto: {n} of each resource', { n: autoBank })}</span>`
        }
      </div></div>`;
  const d = o.devDeck;
  const deck = `<div class="field amounts"><span>${t('Development cards')}</span>
      <div class="timer-row">
        <label class="switch"><input type="checkbox" data-rule="deckOn" ${d ? 'checked' : ''} aria-label="${t('Set it yourself')}" /><span></span></label>
        <span class="muted">${d ? t('{n} cards in the deck', { n: deckTotal(d) }) : t('Auto: {n} cards', { n: autoDeck })}</span>
      </div>
      ${
        d
          ? `<div class="deck-grid">${CARD_TYPES.map(
              (c) => `<div class="deck-item"><span>${art(c)} ${cardName(c)}</span>${stepper('devDeck', d[c], 0, DECK_MAX, cardName(c), c)}</div>`,
            ).join('')}</div>`
          : ''
      }</div>`;
  // Guards & Raiders has no development cards, so no deck to set.
  return o.raiders ? bank : bank + deck;
}

const PIECE_ART: Record<keyof PieceLimits, ArtId> = { outposts: 'outpost', strongholds: 'stronghold', roads: 'road', ships: 'ship', guards1: 'guard', guards2: 'guard', guards3: 'guard' };
const pieceName = (k: keyof PieceLimits) =>
  ({ outposts: t('Settlements'), strongholds: t('Cities'), roads: t('Roads'), ships: t('Ships'), guards1: t('Knights ★'), guards2: t('Knights ★★'), guards3: t('Knights ★★★') })[k];
/** A piece's mark in the rules summary: guards carry their rank's stars. */
const pieceMark = (k: keyof PieceLimits) => (isGuardKind(k) ? `${art('guard')}<small class="rank-stars">${'★'.repeat(GUARD_KINDS.indexOf(k) + 1)}</small>` : art(PIECE_ART[k]));

/** Whether the map has sea lanes, where ships sail. */
const hasSea = (o: RoomOptions) =>
  o.map === 'custom' ? !!o.customMap?.cells.some((c) => c.t === 'sea' || c.t === 'fog') : MAP_INFO[o.map].seafaring;

/** The most points a player's buildings bring: every city at once, and every settlement besides. */
const buildingVp = (p: PieceLimits) => 2 * p.strongholds + p.outposts;

/** The pieces a room plays with: ships only where the map has sea lanes, guards only with Guards & Raiders. */
const roomPieces = (o: RoomOptions) => PIECE_KINDS.filter((k) => (k !== 'ships' || hasSea(o)) && (!isGuardKind(k) || o.raiders));

/** How many settlements, cities, roads, ships and guards of each rank each player builds with. */
function piecesHtml(o: RoomOptions): string {
  const p = o.pieces;
  const kinds = roomPieces(o);
  const items = kinds
    .map((k) => `<div class="deck-item"><span>${art(PIECE_ART[k])} ${pieceName(k)}</span>${stepper('pieces', p[k], PIECE_RANGE[k].min, PIECE_RANGE[k].max, pieceName(k), k)}</div>`)
    .join('');
  const most = buildingVp(p);
  // Longest road and other points make up a little; much past the buildings' most, a game drags on.
  const short = o.targetVp > most + 2;
  return `<div class="field amounts pieces"><span>${t('Pieces per player')}</span>
      <div class="deck-grid">${items}</div>
      <small class="muted">${t('Buildings bring at most {n} VP.', { n: most })}</small>
      ${short ? `<p class="hint">${t('A target of {target} VP plays best with more settlements or cities.', { target: o.targetVp })}</p>` : ''}</div>`;
}

const mapTitle = (o: RoomOptions) =>
  o.map === 'custom' ? `${art(MAP_ART.custom)} ${esc(o.customMap?.name ?? t('Custom map'))}` : `${art(MAP_ART[o.map])} ${mapName(o.map)}`;

/** The game options: an editable form for whoever sets up the game, a summary for everyone else. */
/** Rush mode, in a few words: in 3D rolling players still throw their own dice. */
function rushNote(o: { raiders: boolean; dice: string }): string {
  if (o.dice === 'physics') return o.raiders ? t('bots roll by themselves, players throw their own; everyone builds and trades any time') : t('bots roll by themselves, players throw their own; everyone builds, trades and plays development cards any time');
  return o.raiders ? t('the dice roll by themselves; everyone builds and trades any time') : t('the dice roll by themselves; everyone builds, trades and plays development cards any time');
}

export function rulesFormHtml(o: RoomOptions, v: RulesFormView): string {
  const size = effectiveSize(o.size, v.players);
  const problem = o.map === 'custom' ? customProblems(o.customMap, v.players)[0] : undefined;
  const problemHtml = problem ? `<p class="hint">${errHtml(problem)}</p>` : '';

  if (!v.editable) {
    const chips = [
      o.map === 'custom' ? '' : sizeName(size),
      o.rushMode ? `${art('rush')} ${t('Rush mode')}` : '',
      o.raiders ? `${art('guard')} ${t('Knights & Raiders')}` : '',
      t('{n} VP to win', { n: o.targetVp }),
      t('Discard limit: {n}', { n: o.discardLimit }),
      o.dice === 'balanced' ? t('Balanced dice') : o.dice === 'physics' ? t('3D rolling') : t('Random dice'),
      o.gentleStorm && !o.raiders ? t('Nice Robber') : '',
      o.luckyDoubles ? t('Lucky doubles') : '',
      o.twoTwelve ? t('2 & 12 together') : '',
      o.bankCards ? t('Bank: {n} of each', { n: o.bankCards }) : '',
      o.hideBank ? t('Bank counts hidden') : '',
      o.devDeck && !o.raiders ? t('{n} development cards', { n: deckTotal(o.devDeck) }) : '',
      roomPieces(o).some((k) => o.pieces[k] !== DEFAULT_PIECES[k])
        ? roomPieces(o)
            .map((k) => `${pieceMark(k)} ${o.pieces[k]}`)
            .join(' ')
        : '',
      v.timer && o.turnTimer ? `${art('timer')} ${t('{time} per turn', { time: timerLabel(o.turnTimer) })}` : '',
    ].filter(Boolean);
    return `<div class="map-showcase">
        <div class="map-preview big">${mapPreview(o.map, size, o.customMap)}</div>
        <div><h4>${mapTitle(o)}</h4><p class="muted">${o.map === 'custom' ? mapBlurb('custom') : mapBlurb(o.map)}</p></div>
      </div>
      <div class="rules-summary">${chips.map((c) => `<span class="rule-chip">${c}</span>`).join('')}</div>
      ${problemHtml}`;
  }

  const maps = MAP_IDS.map(
    (id) => `<button type="button" class="map-card ${id === 'custom' ? 'custom' : ''} ${o.map === id ? 'sel' : ''}" data-rule="map" data-val="${id}">
      <span class="map-preview">${mapPreview(id, size, id === 'custom' ? o.customMap : null)}</span>
      <b>${art(MAP_ART[id])} ${mapName(id)}</b><small>${mapBlurb(id)}</small></button>`,
  ).join('');

  let mapDetail: string;
  if (o.map === 'custom') {
    const saved = loadMaps();
    const current = o.customMap;
    const options = [
      ...(current && !saved.some((m) => m.name === current.name) ? [`<option value="current" selected>${esc(current.name)}</option>`] : []),
      ...saved.map((m, i) => `<option value="${i}" ${m.name === current?.name ? 'selected' : ''}>${esc(m.name)}</option>`),
    ];
    mapDetail = `<div class="field custom-pick"><span>${t('Map')}</span>
        ${options.length ? `<select data-rule="customMap" aria-label="${t('Custom map')}">${options.join('')}</select>` : `<span class="muted">${t('None drawn yet')}</span>`}
        <button type="button" data-action="edit-map" ${current ? '' : 'class="primary"'}>${current ? `${art('pencil')} ${t('Edit')}` : `${art('pencil')} ${t('Draw a map')}`}</button>
        ${current ? `<button type="button" data-action="new-map">${t('New')}</button>` : ''}</div>
      ${problemHtml}`;
  } else {
    const sizes = MAP_SIZES.map((s) => {
      const off = s === 'standard' && v.players > 4;
      return `<button type="button" data-rule="size" data-val="${s}" class="${size === s ? 'sel' : ''}" ${off ? `disabled title="${t('5–6 players need a Large or Huge map')}"` : ''}>
        ${sizeName(s)}<small>${sizeNote(s)}</small></button>`;
    }).join('');
    mapDetail = `<div class="field"><span>${t('Map size')}</span><div class="seg sizes">${sizes}</div></div>`;
  }

  const slider = (key: 'targetVp' | 'discardLimit', label: string, range: { min: number; max: number }, note = '') => `
    <div class="field slider"><span>${label} <output data-out="${key}">${o[key]}</output></span>
      <input type="range" min="${range.min}" max="${range.max}" value="${o[key]}" data-rule="${key}" aria-label="${label}" />
      ${note ? `<small class="muted">${note}</small>` : ''}</div>`;
  const toggle = (key: 'gentleStorm' | 'luckyDoubles' | 'twoTwelve' | 'rushMode' | 'raiders' | 'hideBank', label: string, note: string) => `
    <label class="toggle ${o[key] ? 'on' : ''}"><input type="checkbox" data-rule="${key}" ${o[key] ? 'checked' : ''} /> <span><span>${label}</span> <small>${note}</small></span></label>`;
  const seg = (key: string, items: Array<[string | number, string, string?]>, current: string | number) =>
    `<div class="seg">${items
      .map(([val, label, title]) => `<button type="button" data-rule="${key}" data-val="${val}" class="${current === val ? 'sel' : ''}" ${title ? `title="${title}"` : ''}>${label}</button>`)
      .join('')}</div>`;
  const tooBig = o.targetVp >= 15 && size === 'standard' && o.map !== 'custom';

  const timerOn = o.turnTimer > 0;
  const timer = v.timer
    ? `<div class="field timer-field"><span>${t('Time per turn')}</span>
        <div class="timer-row">
          <label class="switch"><input type="checkbox" data-rule="timerOn" ${timerOn ? 'checked' : ''} /><span></span></label>
          ${
            timerOn
              ? `<input type="number" class="timer-input" min="${TIMER_RANGE.min}" max="${TIMER_RANGE.max}" step="1" value="${o.turnTimer}" data-rule="turnTimer" aria-label="${t('Seconds per turn')}" />
                 <span class="muted">${t('seconds')}</span>
                 <div class="seg presets">${TIMER_PRESETS.map((s) => `<button type="button" data-rule="turnTimer" data-val="${s}" class="${o.turnTimer === s ? 'sel' : ''}">${timerLabel(s)}</button>`).join('')}</div>`
              : `<span class="muted">${t('No time limit')}</span>`
          }
        </div>
        ${timerOn ? `<small class="muted">${t('Any length from {min} to {max} seconds.', { min: TIMER_RANGE.min, max: TIMER_RANGE.max })}</small>` : ''}</div>`
    : '';

  return `
    <div class="rules-form">
      <div class="map-cards">${maps}</div>
      ${mapDetail}
      <div class="mode-toggles">
        ${toggle('rushMode', `${art('rush')} ${t('Rush mode')}`, rushNote(o))}
        ${toggle('raiders', `${art('guard')} ${t('Knights & Raiders')}`, t('start with a city; cities make goods to raise halls, which bring hall cards (in place of development cards) and crowns; knights defend your cities from a raider fleet'))}
      </div>
      ${slider('targetVp', t('Victory points to win'), VP_RANGE)}
      ${tooBig ? `<p class="hint">${t('High targets play best on a Large or Huge map.')}</p>` : ''}
      ${slider('discardLimit', t('Discard limit'), DISCARD_RANGE, t('Hold more cards than this when a 7 is rolled and you lose half.'))}
      <div class="field"><span>${t('Dice')}</span>${seg('dice', [
        ['random', t('Random'), t('Every roll is independent')],
        ['balanced', t('Balanced'), t('Rolls come from a shuffled deck of all 36 outcomes, so numbers land close to their odds')],
        ['physics', t('3D rolling'), t('Real dice on the board: grab them, shake them and throw them with the mouse or a finger. How they bounce and land decides the roll')],
      ], o.dice)}</div>
      ${timer}
      ${amountsHtml(o, v.players)}
      ${piecesHtml(o)}
      ${o.raiders ? '' : toggle('gentleStorm', t('Nice Robber'), t('spares players with 2 VP or less'))}
      ${toggle('luckyDoubles', t('Lucky doubles'), t('doubles pay out twice'))}
      ${toggle('twoTwelve', t('2 & 12 together'), t('one tile pays out on both; no 2 or 12 alone'))}
      ${toggle('hideBank', t('Hide bank counts'), t('nobody sees how many cards the bank holds until the game ends'))}
    </div>`;
}

const clampTo = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(v)));
const clampTimer = (v: number) => (Number.isFinite(v) ? Math.min(TIMER_RANGE.max, Math.max(TIMER_RANGE.min, Math.round(v))) : TIMER_DEFAULT);

/**
 * Reads an option change from a click or change event inside the form.
 * Returns the new options, or null if the event was not on an option control.
 * `players` sizes the usual bank and deck when the host starts setting them.
 */
export function readRuleChange(target: EventTarget | null, current: RoomOptions, players: number): RoomOptions | null {
  const el = (target as Element | null)?.closest?.<HTMLElement>('[data-rule]');
  if (!el || (el as HTMLButtonElement).disabled) return null;
  const key = el.dataset.rule!;
  if (key === 'customMap') {
    const value = (el as HTMLSelectElement).value;
    const map = value === 'current' ? current.customMap : loadMaps()[Number(value)];
    return map ? { ...current, map: 'custom', customMap: map } : null;
  }
  if (key === 'raiders' && el instanceof HTMLInputElement) {
    // The usual goal moves with the mode; a goal the host picked stays.
    const on = el.checked;
    let targetVp = current.targetVp;
    if (on && targetVp === DEFAULT_RULES.targetVp) targetVp = RAIDERS_VP;
    else if (!on && targetVp === RAIDERS_VP) targetVp = DEFAULT_RULES.targetVp;
    return cleanRoomOptions({ ...current, raiders: on, targetVp }, current);
  }
  if (key === 'timerOn' && el instanceof HTMLInputElement) {
    return cleanRoomOptions({ ...current, turnTimer: el.checked ? current.turnTimer || TIMER_DEFAULT : 0 }, current);
  }
  const num = () => Number(el instanceof HTMLInputElement ? el.value : el.dataset.val);
  if (key === 'bankOn' && el instanceof HTMLInputElement) {
    return cleanRoomOptions({ ...current, bankCards: el.checked ? bankSize(players, current.targetVp) : 0 }, current);
  }
  if (key === 'bankCards') {
    const n = num();
    return Number.isFinite(n) ? cleanRoomOptions({ ...current, bankCards: clampTo(n, BANK_RANGE.min, BANK_RANGE.max) }, current) : null;
  }
  if (key === 'deckOn' && el instanceof HTMLInputElement) {
    return cleanRoomOptions({ ...current, devDeck: el.checked ? deckCounts(players, current.targetVp) : null }, current);
  }
  if (key === 'devDeck') {
    const card = el.dataset.part as CardType | undefined;
    const n = num();
    if (!card || !current.devDeck || !Number.isFinite(n)) return null;
    return cleanRoomOptions({ ...current, devDeck: { ...current.devDeck, [card]: clampTo(n, 0, DECK_MAX) } }, current);
  }
  if (key === 'pieces') {
    const kind = PIECE_KINDS.find((k) => k === el.dataset.part);
    const n = num();
    if (!kind || !Number.isFinite(n)) return null;
    const pieces = { ...current.pieces, [kind]: clampTo(n, PIECE_RANGE[kind].min, PIECE_RANGE[kind].max) };
    return cleanRoomOptions({ ...current, pieces }, current);
  }
  let value: unknown;
  if (key === 'turnTimer') value = clampTimer(Number(el instanceof HTMLInputElement ? el.value : el.dataset.val));
  else if (el instanceof HTMLInputElement) value = el.type === 'checkbox' ? el.checked : Number(el.value);
  else value = el.dataset.val;
  return cleanRoomOptions({ ...current, [key]: value }, current);
}

/** Keeps a slider's label in step while it is dragged. */
export function syncSliderLabel(target: EventTarget | null): void {
  const input = target as HTMLInputElement | null;
  if (!input || input.type !== 'range' || !input.dataset.rule) return;
  const out = input.closest('.field')?.querySelector('output');
  if (out) out.textContent = input.value;
}
