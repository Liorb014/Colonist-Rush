import { MAP_INFO, SIZE_INFO, customProblems, effectiveSize } from '../game/maps';
import { DISCARD_RANGE, MAP_IDS, MAP_SIZES, VP_RANGE } from '../game/types';
import { TURN_TIMERS, cleanRoomOptions, type RoomOptions } from '../net/protocol';
import { esc } from './html';
import { loadMaps } from './map-library';

export interface RulesFormView {
  /** How many will play: 5–6 players rule out the standard size. */
  players: number;
  editable: boolean;
  /** Show the turn timer. */
  timer: boolean;
}

export const timerLabel = (s: number) => (s === 0 ? 'Off' : s < 60 || s % 60 ? `${s}s` : `${s / 60} min`);

const mapName = (o: RoomOptions) =>
  o.map === 'custom' ? `${MAP_INFO.custom.icon} ${esc(o.customMap?.name ?? 'Custom map')}` : `${MAP_INFO[o.map].icon} ${MAP_INFO[o.map].name}`;

/** The game options: an editable form for whoever sets up the game, a summary for everyone else. */
export function rulesFormHtml(o: RoomOptions, v: RulesFormView): string {
  const size = effectiveSize(o.size, v.players);
  const problem = o.map === 'custom' ? customProblems(o.customMap, v.players)[0] : undefined;
  if (!v.editable) {
    const chips = [
      o.map === 'custom' ? mapName(o) : `${mapName(o)} · ${SIZE_INFO[size].name}`,
      o.rushMode ? '⚡ Rush mode' : '',
      `${o.targetVp} VP to win`,
      `Discard over ${o.discardLimit} cards`,
      `${o.dice === 'balanced' ? 'Balanced' : 'Random'} dice`,
      o.gentleStorm ? 'Gentle Storm' : '',
      o.luckyDoubles ? 'Lucky doubles' : '',
      v.timer && o.turnTimer ? `${timerLabel(o.turnTimer)} turns` : '',
    ].filter(Boolean);
    return `<div class="rules-summary">${chips.map((c) => `<span class="rule-chip">${c}</span>`).join('')}</div>
      ${problem ? `<p class="hint">${esc(problem)}</p>` : ''}`;
  }

  const maps = MAP_IDS.map(
    (id) => `<button type="button" class="map-card ${id === 'custom' ? 'custom' : ''} ${o.map === id ? 'sel' : ''}" data-rule="map" data-val="${id}">
      <span class="map-icon">${MAP_INFO[id].icon}</span><b>${MAP_INFO[id].name}</b><small>${MAP_INFO[id].blurb}</small></button>`,
  ).join('');

  let mapDetail: string;
  if (o.map === 'custom') {
    const saved = loadMaps();
    const current = o.customMap;
    const options = [
      ...(current && !saved.some((m) => m.name === current.name) ? [`<option value="current" selected>${esc(current.name)}</option>`] : []),
      ...saved.map((m, i) => `<option value="${i}" ${m.name === current?.name ? 'selected' : ''}>${esc(m.name)}</option>`),
    ];
    mapDetail = `<div class="field custom-pick"><span>Map</span>
        ${options.length ? `<select data-rule="customMap" aria-label="Custom map">${options.join('')}</select>` : '<span class="muted">None drawn yet</span>'}
        <button type="button" data-action="edit-map" ${current ? '' : 'class="primary"'}>${current ? 'Edit' : 'Draw a map'}</button>
        ${current ? '<button type="button" data-action="new-map">New</button>' : ''}</div>
      ${problem ? `<p class="hint">${esc(problem)}</p>` : ''}`;
  } else {
    const sizes = MAP_SIZES.map((s) => {
      const off = s === 'standard' && v.players > 4;
      return `<button type="button" data-rule="size" data-val="${s}" class="${size === s ? 'sel' : ''}" ${off ? 'disabled title="5–6 players need a Large or Huge map"' : ''}>
        ${SIZE_INFO[s].name}<small>${SIZE_INFO[s].note}</small></button>`;
    }).join('');
    mapDetail = `<div class="field"><span>Map size</span><div class="seg sizes">${sizes}</div></div>`;
  }

  const slider = (key: 'targetVp' | 'discardLimit', label: string, range: { min: number; max: number }) => `
    <div class="field slider"><span>${label} <output data-out="${key}">${o[key]}</output></span>
      <input type="range" min="${range.min}" max="${range.max}" value="${o[key]}" data-rule="${key}" aria-label="${label}" /></div>`;
  const toggle = (key: 'gentleStorm' | 'luckyDoubles' | 'rushMode', label: string, note: string) => `
    <label class="toggle"><input type="checkbox" data-rule="${key}" ${o[key] ? 'checked' : ''} /> <span>${label} <small>${note}</small></span></label>`;
  const seg = (key: string, items: Array<[string | number, string, string?]>, current: string | number) =>
    `<div class="seg">${items
      .map(([val, label, title]) => `<button type="button" data-rule="${key}" data-val="${val}" class="${current === val ? 'sel' : ''}" ${title ? `title="${title}"` : ''}>${label}</button>`)
      .join('')}</div>`;
  const tooBig = o.targetVp >= 15 && size === 'standard' && o.map !== 'custom';
  const timerIndex = Math.max(0, TURN_TIMERS.indexOf(o.turnTimer as (typeof TURN_TIMERS)[number]));

  return `
    <div class="rules-form">
      <div class="map-cards">${maps}</div>
      ${mapDetail}
      ${toggle('rushMode', '⚡ Rush mode', 'everyone builds, buys and trades with the bank any time; a turn is just the roll and the Storm')}
      ${slider('targetVp', 'Victory points to win', VP_RANGE)}
      ${tooBig ? '<p class="hint">High targets play best on a Large or Huge map.</p>' : ''}
      ${slider('discardLimit', 'A 7 costs half your hand above', DISCARD_RANGE)}
      <div class="field"><span>Dice</span>${seg('dice', [
        ['random', 'Random', 'Every roll is independent'],
        ['balanced', 'Balanced', 'Rolls come from a shuffled deck of all 36 outcomes, so numbers land close to their odds'],
      ], o.dice)}</div>
      ${
        v.timer
          ? `<div class="field slider"><span>Time per turn <output data-out="turnTimer">${timerLabel(o.turnTimer)}</output></span>
              <input type="range" min="0" max="${TURN_TIMERS.length - 1}" value="${timerIndex}" data-rule="turnTimer" aria-label="Time per turn" /></div>`
          : ''
      }
      ${toggle('gentleStorm', 'Gentle Storm', 'spares players with 2 VP or less')}
      ${toggle('luckyDoubles', 'Lucky doubles', 'doubles pay out twice')}
    </div>`;
}

/**
 * Reads an option change from a click or change event inside the form.
 * Returns the new options, or null if the event was not on an option control.
 */
export function readRuleChange(target: EventTarget | null, current: RoomOptions): RoomOptions | null {
  const el = (target as Element | null)?.closest?.<HTMLElement>('[data-rule]');
  if (!el || (el as HTMLButtonElement).disabled) return null;
  const key = el.dataset.rule!;
  if (key === 'customMap') {
    const value = (el as HTMLSelectElement).value;
    const map = value === 'current' ? current.customMap : loadMaps()[Number(value)];
    return map ? { ...current, map: 'custom', customMap: map } : null;
  }
  let value: unknown;
  if (key === 'turnTimer' && el instanceof HTMLInputElement) value = TURN_TIMERS[Number(el.value)];
  else if (el instanceof HTMLInputElement) value = el.type === 'checkbox' ? el.checked : Number(el.value);
  else value = key === 'turnTimer' ? Number(el.dataset.val) : el.dataset.val;
  return cleanRoomOptions({ ...current, [key]: value }, current);
}

/** Keeps a slider's label in step while it is dragged. */
export function syncSliderLabel(target: EventTarget | null): void {
  const input = target as HTMLInputElement | null;
  if (!input || input.type !== 'range' || !input.dataset.rule) return;
  const out = input.closest('.field')?.querySelector('output');
  if (out) out.textContent = input.dataset.rule === 'turnTimer' ? timerLabel(TURN_TIMERS[Number(input.value)]) : input.value;
}
