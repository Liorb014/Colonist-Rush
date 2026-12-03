import './style.css';
import { Game } from './game/game';
import type { PlayerSetup } from './game/types';
import { BOT_NAMES, PALETTE, VP_CHOICES } from './net/protocol';
import { GameView } from './ui/game-view';
import { esc } from './ui/html';
import { JOINED_KEY, runOnline } from './ui/online';
import { LocalSession } from './ui/session';

interface Settings {
  name: string;
  color: string;
  bots: number;
  targetVp: number;
  rushRolls: boolean;
}

const STORAGE_KEY = 'colonist-rush.settings';

const roomOptions = (s: Settings) => ({ targetVp: s.targetVp, rushRolls: s.rushRolls });

function loadSettings(): Settings {
  const defaults: Settings = { name: 'Player', color: PALETTE[0].value, bots: 3, targetVp: 10, rushRolls: true };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return defaults;
  }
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
      <div class="start-card">
        <div class="start-logo">COLONIST <span>RUSH</span></div>
        <p class="tagline">A new island every match. Settle it, trade for it, race to claim it.</p>
        ${error ? `<div class="net-banner">${esc(error)}</div>` : ''}
        <label>Your name<input id="name" maxlength="16" value="${esc(s.name)}" /></label>
        <div class="field">
          <span>Your color</span>
          <div class="swatches">${PALETTE.map(
            (c) => `<button type="button" class="swatch-btn ${c.value === s.color ? 'sel' : ''}" data-color="${c.value}" title="${c.name}" style="--pc:${c.value}"></button>`,
          ).join('')}</div>
        </div>
        <div class="field">
          <span>Victory points</span>
          <div class="seg" id="vp">${VP_CHOICES.map((n) => `<button type="button" data-val="${n}" class="${n === s.targetVp ? 'sel' : ''}">${n}</button>`).join('')}</div>
        </div>
        <label class="toggle"><input type="checkbox" id="rush" ${s.rushRolls ? 'checked' : ''} /> Rush rolls: doubles pay out twice</label>

        <section class="mode-box ${roomInUrl ? 'dim' : ''}">
          <h3>Play vs AI</h3>
          <div class="field">
            <span>Opponents</span>
            <div class="seg" id="bots">${[1, 2, 3].map((n) => `<button type="button" data-val="${n}" class="${n === s.bots ? 'sel' : ''}">${n}</button>`).join('')}</div>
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
        </section>
      </div>
    </div>`;

  const pickIn = (id: string) => {
    const box = app.querySelector<HTMLElement>(`#${id}`)!;
    box.addEventListener('click', (e) => {
      const b = (e.target as Element).closest('button');
      if (!b) return;
      box.querySelectorAll('button').forEach((x) => x.classList.remove('sel'));
      b.classList.add('sel');
    });
  };
  pickIn('bots');
  pickIn('vp');
  app.querySelector('.swatches')!.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-color]');
    if (!b) return;
    app.querySelectorAll('.swatch-btn').forEach((x) => x.classList.remove('sel'));
    b.classList.add('sel');
  });

  const read = (): Settings => {
    const settings: Settings = {
      name: app.querySelector<HTMLInputElement>('#name')!.value.trim() || 'Player',
      color: app.querySelector<HTMLElement>('.swatch-btn.sel')!.dataset.color!,
      bots: +app.querySelector<HTMLElement>('#bots .sel')!.dataset.val!,
      targetVp: +app.querySelector<HTMLElement>('#vp .sel')!.dataset.val!,
      rushRolls: app.querySelector<HTMLInputElement>('#rush')!.checked,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    return settings;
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
    runOnline(app, { mode: 'join', code, name: st.name, color: st.color, options: roomOptions(st) }, showStart);
  };
  codeInput.addEventListener('keydown', (e) => e.key === 'Enter' && join());
  app.querySelector('#join')!.addEventListener('click', join);
  app.querySelector('#create')!.addEventListener('click', () => {
    const st = read();
    runOnline(app, { mode: 'create', name: st.name, color: st.color, options: roomOptions(st) }, showStart);
  });
  app.querySelector('#start')!.addEventListener('click', () => startLocal(read()));
}

function startLocal(s: Settings): void {
  const botColors: string[] = PALETTE.map((c) => c.value).filter((c) => c !== s.color);
  const players: PlayerSetup[] = [
    { name: s.name, color: s.color, isBot: false },
    ...Array.from({ length: s.bots }, (_, i) => ({ name: BOT_NAMES[i], color: botColors[i], isBot: true })),
  ];
  const game = new Game({ players, targetVp: s.targetVp, rushRolls: s.rushRolls });
  view = new GameView(app, new LocalSession(game, 0), () => showStart());
  if (import.meta.env.DEV) Object.assign(window, { game });
}

// A refreshed tab that was in a room goes straight back to it.
function resume(): boolean {
  const code = new URL(location.href).searchParams.get('room')?.toUpperCase();
  try {
    const joined = JSON.parse(sessionStorage.getItem(JOINED_KEY) ?? 'null') as { code: string; name: string; color: string } | null;
    if (!code || !joined || joined.code !== code) return false;
    runOnline(app, { mode: 'join', code, name: joined.name, color: joined.color, options: roomOptions(loadSettings()) }, showStart);
    return true;
  } catch {
    return false;
  }
}

if (!resume()) showStart();
