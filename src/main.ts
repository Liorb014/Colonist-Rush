import './style.css';
import { Game } from './game/game';
import type { PlayerSetup } from './game/types';
import { GameView } from './ui/game-view';

const COLORS = [
  { name: 'Ruby', value: '#e5484d' },
  { name: 'Cobalt', value: '#3e7bfa' },
  { name: 'Ivory', value: '#f2efe6' },
  { name: 'Plum', value: '#a368f0' },
];
const BOT_NAMES = ['Admiral Hale', 'Mira Quill', 'Tobin Rook', 'Juno Marsh'];

interface Settings {
  name: string;
  color: string;
  bots: number;
  targetVp: number;
  rushRolls: boolean;
}

const STORAGE_KEY = 'colonist-rush.settings';

function loadSettings(): Settings {
  const defaults: Settings = { name: 'Player', color: COLORS[0].value, bots: 3, targetVp: 10, rushRolls: true };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return defaults;
  }
}

const app = document.querySelector<HTMLDivElement>('#app')!;
let view: GameView | null = null;

function showStart(): void {
  view?.destroy();
  view = null;
  const s = loadSettings();
  app.innerHTML = `
    <div class="start">
      <div class="start-card">
        <div class="start-logo">COLONIST <span>RUSH</span></div>
        <p class="tagline">A new island every match. Settle it, trade for it, race to claim it.</p>
        <label>Your name<input id="name" maxlength="16" value="${s.name.replace(/"/g, '&quot;')}" /></label>
        <div class="field">
          <span>Your color</span>
          <div class="swatches">${COLORS.map(
            (c) => `<button type="button" class="swatch-btn ${c.value === s.color ? 'sel' : ''}" data-color="${c.value}" title="${c.name}" style="--pc:${c.value}"></button>`,
          ).join('')}</div>
        </div>
        <div class="field">
          <span>Opponents</span>
          <div class="seg" id="bots">${[1, 2, 3].map((n) => `<button type="button" data-val="${n}" class="${n === s.bots ? 'sel' : ''}">${n}</button>`).join('')}</div>
        </div>
        <div class="field">
          <span>Victory points</span>
          <div class="seg" id="vp">${[8, 10, 12].map((n) => `<button type="button" data-val="${n}" class="${n === s.targetVp ? 'sel' : ''}">${n}</button>`).join('')}</div>
        </div>
        <label class="toggle"><input type="checkbox" id="rush" ${s.rushRolls ? 'checked' : ''} /> Rush rolls: doubles pay out twice</label>
        <button class="primary big" id="start">Set sail</button>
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

  app.querySelector('#start')!.addEventListener('click', () => {
    const settings: Settings = {
      name: app.querySelector<HTMLInputElement>('#name')!.value.trim() || 'Player',
      color: app.querySelector<HTMLElement>('.swatch-btn.sel')!.dataset.color!,
      bots: +app.querySelector<HTMLElement>('#bots .sel')!.dataset.val!,
      targetVp: +app.querySelector<HTMLElement>('#vp .sel')!.dataset.val!,
      rushRolls: app.querySelector<HTMLInputElement>('#rush')!.checked,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    startGame(settings);
  });
}

function startGame(s: Settings): void {
  const botColors = COLORS.map((c) => c.value).filter((c) => c !== s.color);
  const players: PlayerSetup[] = [
    { name: s.name, color: s.color, isBot: false },
    ...Array.from({ length: s.bots }, (_, i) => ({ name: BOT_NAMES[i], color: botColors[i], isBot: true })),
  ];
  const game = new Game({ players, targetVp: s.targetVp, rushRolls: s.rushRolls });
  app.innerHTML = '';
  view = new GameView(app, game, 0, showStart);
  if (import.meta.env.DEV) Object.assign(window, { game });
}

showStart();
