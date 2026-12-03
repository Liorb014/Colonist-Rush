import './style.css';
import { Game, GameError } from './game/game';
import type { PlayerSetup } from './game/types';
import { BOT_NAMES, DEFAULT_ROOM_OPTIONS, MAX_SEATS, PALETTE, cleanRoomOptions, type RoomOptions } from './net/protocol';
import { GameView } from './ui/game-view';
import { esc } from './ui/html';
import { openMapEditor } from './ui/map-editor';
import { JOINED_KEY, runOnline } from './ui/online';
import { readRuleChange, rulesFormHtml, syncSliderLabel } from './ui/rules-form';
import { LocalSession } from './ui/session';

interface Settings {
  name: string;
  color: string;
  bots: number;
  options: RoomOptions;
}

const STORAGE_KEY = 'colonist-rush.settings';
const MAX_BOTS = MAX_SEATS - 1;

function loadSettings(): Settings {
  const defaults: Settings = { name: 'Player', color: PALETTE[0].value, bots: 3, options: DEFAULT_ROOM_OPTIONS };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Settings> & Record<string, unknown>;
    const bots = Number.isInteger(saved.bots) ? Math.min(MAX_BOTS, Math.max(1, saved.bots as number)) : defaults.bots;
    return {
      name: typeof saved.name === 'string' ? saved.name : defaults.name,
      color: PALETTE.some((c) => c.value === saved.color) ? (saved.color as string) : defaults.color,
      bots,
      // Older saves kept targetVp and rushRolls (now luckyDoubles) at the top level.
      options: cleanRoomOptions({ ...saved, ...(saved.options ?? {}) }, DEFAULT_ROOM_OPTIONS),
    };
  } catch {
    return defaults;
  }
}

function saveSettings(s: Settings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
}

const app = document.querySelector<HTMLDivElement>('#app')!;
let view: GameView | null = null;

function showStart(error?: string): void {
  view?.destroy();
  view = null;
  const s = loadSettings();
  const roomInUrl = new URL(location.href).searchParams.get('room')?.toUpperCase() ?? '';
  app.innerHTML = `
    <div class="start">
      <div class="start-card wide">
        <div class="start-logo">COLONIST <span>RUSH</span></div>
        <p class="tagline">A new island every match. Settle it, sail it, trade for it, race to claim it.</p>
        ${error ? `<div class="net-banner">${esc(error)}</div>` : ''}
        <div class="start-cols">
          <div class="start-col">
            <label>Your name<input id="name" maxlength="16" value="${esc(s.name)}" /></label>
            <div class="field">
              <span>Your color</span>
              <div class="swatches">${PALETTE.map(
                (c) => `<button type="button" class="swatch-btn ${c.value === s.color ? 'sel' : ''}" data-color="${c.value}" title="${c.name}" style="--pc:${c.value}"></button>`,
              ).join('')}</div>
            </div>

            <section class="mode-box ${roomInUrl ? 'dim' : ''}">
              <h3>Play vs AI</h3>
              <div class="field">
                <span>Opponents</span>
                <div class="seg" id="bots">${Array.from({ length: MAX_BOTS }, (_, i) => i + 1)
                  .map((n) => `<button type="button" data-val="${n}" class="${n === s.bots ? 'sel' : ''}">${n}</button>`)
                  .join('')}</div>
              </div>
              <button class="${roomInUrl ? '' : 'primary'} big" id="start">Set sail</button>
            </section>

            <section class="mode-box ${roomInUrl ? 'highlight' : ''}">
              <h3>Play online</h3>
              <div class="online-row">
                <button class="big" id="create">Create a room</button>
                <span class="muted">or</span>
                <input id="code" maxlength="4" placeholder="CODE" value="${esc(roomInUrl)}" aria-label="Room code" />
                <button class="${roomInUrl ? 'primary' : ''}" id="join">Join</button>
              </div>
              <p class="muted">A new room starts with these options. As host you can change them in the lobby.</p>
            </section>
          </div>
          <div class="start-col">
            <h3 class="col-title">Game options</h3>
            <div id="rules"></div>
          </div>
        </div>
      </div>
    </div>`;

  const rulesBox = app.querySelector<HTMLElement>('#rules')!;
  const renderRules = () => (rulesBox.innerHTML = rulesFormHtml(s.options, { players: s.bots + 1, editable: true, timer: true }));
  renderRules();
  const editMap = (fresh: boolean) =>
    openMapEditor(fresh ? null : s.options.customMap, s.bots + 1, (map) => {
      s.options = { ...s.options, map: 'custom', customMap: map };
      saveSettings(s);
      renderRules();
    });
  const onRule = (e: Event) => {
    const next = readRuleChange(e.target, s.options);
    if (!next) return;
    s.options = next;
    saveSettings(s);
    renderRules();
    if (next.map === 'custom' && !next.customMap) editMap(true);
  };
  rulesBox.addEventListener('click', (e) => {
    const action = (e.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
    if (action === 'edit-map' || action === 'new-map') editMap(action === 'new-map');
    else if ((e.target as Element).closest('button')) onRule(e);
  });
  rulesBox.addEventListener('change', onRule);
  rulesBox.addEventListener('input', (e) => syncSliderLabel(e.target));

  const bots = app.querySelector<HTMLElement>('#bots')!;
  bots.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b) return;
    bots.querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b));
    s.bots = +b.dataset.val!;
    saveSettings(s);
    renderRules(); // 5–6 players change which map sizes fit
  });
  app.querySelector('.swatches')!.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-color]');
    if (!b) return;
    app.querySelectorAll('.swatch-btn').forEach((x) => x.classList.toggle('sel', x === b));
    s.color = b.dataset.color!;
    saveSettings(s);
  });

  const read = (): Settings => {
    s.name = app.querySelector<HTMLInputElement>('#name')!.value.trim() || 'Player';
    saveSettings(s);
    return s;
  };

  const codeInput = app.querySelector<HTMLInputElement>('#code')!;
  codeInput.addEventListener('input', () => (codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z]/g, '')));
  const join = () => {
    const code = codeInput.value.trim();
    if (code.length !== 4) {
      codeInput.focus();
      codeInput.classList.add('invalid');
      return;
    }
    const st = read();
    runOnline(app, { mode: 'join', code, name: st.name, color: st.color, options: st.options }, showStart);
  };
  codeInput.addEventListener('keydown', (e) => e.key === 'Enter' && join());
  app.querySelector('#join')!.addEventListener('click', join);
  app.querySelector('#create')!.addEventListener('click', () => {
    const st = read();
    runOnline(app, { mode: 'create', name: st.name, color: st.color, options: st.options }, showStart);
  });
  app.querySelector('#start')!.addEventListener('click', () => startLocal(read()));
}

function startLocal(s: Settings): void {
  const botColors: string[] = PALETTE.map((c) => c.value).filter((c) => c !== s.color);
  const players: PlayerSetup[] = [
    { name: s.name, color: s.color, isBot: false },
    ...Array.from({ length: s.bots }, (_, i) => ({ name: BOT_NAMES[i], color: botColors[i], isBot: true })),
  ];
  let game: Game;
  try {
    game = new Game({ ...s.options, players });
  } catch (err) {
    if (err instanceof GameError) return showStart(err.message);
    throw err;
  }
  view = new GameView(app, new LocalSession(game, 0, s.options.turnTimer), () => showStart());
  if (import.meta.env.DEV) Object.assign(window, { game });
}

// A refreshed tab that was in a room goes straight back to it.
function resume(): boolean {
  const code = new URL(location.href).searchParams.get('room')?.toUpperCase();
  try {
    const joined = JSON.parse(sessionStorage.getItem(JOINED_KEY) ?? 'null') as { code: string; name: string; color: string } | null;
    if (!code || !joined || joined.code !== code) return false;
    runOnline(app, { mode: 'join', code, name: joined.name, color: joined.color, options: loadSettings().options }, showStart);
    return true;
  } catch {
    return false;
  }
}

if (!resume()) showStart();
