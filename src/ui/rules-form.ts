import { MAP_INFO, SIZE_INFO, effectiveSize } from '../game/maps';
import { DISCARD_RANGE, MAP_IDS, MAP_SIZES, VP_RANGE } from '../game/types';
import { TURN_TIMERS, cleanRoomOptions, type RoomOptions } from '../net/protocol';

export interface RulesFormView {
  /** How many will play: 5–6 players rule out the standard size. */
  players: number;
  editable: boolean;
  /** Show the turn timer (online rooms only). */
  timer: boolean;
}

const timerLabel = (s: number) => (s === 0 ? 'Off' : s < 60 || s % 60 ? `${s}s` : `${s / 60} min`);

/** The game options: an editable form for whoever sets up the game, a summary for everyone else. */
export function rulesFormHtml(o: RoomOptions, v: RulesFormView): string {
  const size = effectiveSize(o.size, v.players);
  if (!v.editable) {
    const m = MAP_INFO[o.map];
    const chips = [
      `${m.icon} ${m.name} · ${SIZE_INFO[size].name}`,
      `${o.targetVp} VP to win`,
      `Discard over ${o.discardLimit} cards`,
      `${o.dice === 'balanced' ? 'Balanced' : 'Random'} dice`,
      o.gentleStorm ? 'Gentle Storm' : '',
      o.rushRolls ? 'Rush rolls' : '',
      v.timer && o.turnTimer ? `${timerLabel(o.turnTimer)} turns` : '',
    ].filter(Boolean);
    return `<div class="rules-summary">${chips.map((c) => `<span class="rule-chip">${c}</span>`).join('')}</div>`;
  }

  const maps = MAP_IDS.map(
    (id) => `<button type="button" class="map-card ${o.map === id ? 'sel' : ''}" data-rule="map" data-val="${id}">
      <span class="map-icon">${MAP_INFO[id].icon}</span><b>${MAP_INFO[id].name}</b><small>${MAP_INFO[id].blurb}</small></button>`,
  ).join('');
  const sizes = MAP_SIZES.map((s) => {
    const off = s === 'standard' && v.players > 4;
    return `<button type="button" data-rule="size" data-val="${s}" class="${size === s ? 'sel' : ''}" ${off ? 'disabled title="5–6 players need a Large or Huge map"' : ''}>
      ${SIZE_INFO[s].name}<small>${SIZE_INFO[s].note}</small></button>`;
  }).join('');
  const slider = (key: 'targetVp' | 'discardLimit', label: string, range: { min: number; max: number }) => `
    <div class="field slider"><span>${label} <output data-out="${key}">${o[key]}</output></span>
      <input type="range" min="${range.min}" max="${range.max}" value="${o[key]}" data-rule="${key}" aria-label="${label}" /></div>`;
  const toggle = (key: 'gentleStorm' | 'rushRolls', label: string, note: string) => `
    <label class="toggle"><input type="checkbox" data-rule="${key}" ${o[key] ? 'checked' : ''} /> <span>${label} <small>${note}</small></span></label>`;
  const seg = (key: string, items: Array<[string | number, string, string?]>, current: string | number) =>
    `<div class="seg">${items
      .map(([val, label, title]) => `<button type="button" data-rule="${key}" data-val="${val}" class="${current === val ? 'sel' : ''}" ${title ? `title="${title}"` : ''}>${label}</button>`)
      .join('')}</div>`;
  const tooBig = o.targetVp >= 15 && size === 'standard';

  return `
    <div class="rules-form">
      <div class="map-cards">${maps}</div>
      <div class="field"><span>Map size</span><div class="seg sizes">${sizes}</div></div>
      ${slider('targetVp', 'Victory points to win', VP_RANGE)}
      ${tooBig ? '<p class="hint">High targets play best on a Large or Huge map.</p>' : ''}
      ${slider('discardLimit', 'A 7 costs half your hand above', DISCARD_RANGE)}
      <div class="field"><span>Dice</span>${seg('dice', [
        ['random', 'Random', 'Every roll is independent'],
        ['balanced', 'Balanced', 'Rolls come from a shuffled deck of all 36 outcomes, so numbers land close to their odds'],
      ], o.dice)}</div>
      ${toggle('gentleStorm', 'Gentle Storm', 'spares players with 2 VP or less')}
      ${toggle('rushRolls', 'Rush rolls', 'doubles pay out twice')}
      ${v.timer ? `<div class="field"><span>Turn timer</span>${seg('turnTimer', TURN_TIMERS.map((t) => [t, timerLabel(t)]), o.turnTimer)}</div>` : ''}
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
  let value: unknown;
  if (el instanceof HTMLInputElement) value = el.type === 'checkbox' ? el.checked : Number(el.value);
  else value = key === 'turnTimer' ? Number(el.dataset.val) : el.dataset.val;
  return cleanRoomOptions({ ...current, [key]: value }, current);
}

/** Keeps a slider's number in step while it is dragged. */
export function syncSliderLabel(target: EventTarget | null): void {
  const input = target as HTMLInputElement | null;
  if (!input || input.type !== 'range' || !input.dataset.rule) return;
  const out = input.closest('.field')?.querySelector('output');
  if (out) out.textContent = input.value;
}
