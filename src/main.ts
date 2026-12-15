// Rubik, the Hebrew pages' font, bundled so offline games have it too. Browsers fetch only the letters a page uses.
import '@fontsource-variable/rubik/wght.css';
import './style.css';
import { Game, GameError } from './game/game';
import { BOT_LEVELS, isBotLevel, type PlayerSetup } from './game/types';
import { BOT_NAMES, MAX_SEATS, PALETTE, tooClose } from './net/protocol';
import { art, ensureArt } from './ui/art';
import { sound } from './ui/audio';
import { GameView } from './ui/game-view';
import { esc } from './ui/html';
import { applyLang, errHtml, setLang, t } from './ui/i18n';
import { openMapEditor } from './ui/map-editor';
import { startHere } from './net/here';
import { JOINED_KEY, runOnline } from './ui/online';
import { onPrefs, playerName, prefs, savePrefs, type Lang } from './ui/prefs';
import { readRuleChange, rulesFormHtml, syncSliderLabel } from './ui/rules-form';
import { LocalSession } from './ui/session';
import { initPanels } from './ui/panels';
import { openSettings } from './ui/settings';

const MAX_BOTS = MAX_SEATS - 1;
const app = document.querySelector<HTMLDivElement>('#app')!;
let view: GameView | null = null;
/** Undoes the listeners of whichever start screen is showing. */
let cleanup: (() => void) | null = null;

applyLang();
ensureArt();
initPanels();
startHere();

function clearScreen(): void {
  cleanup?.();
  cleanup = null;
  view?.destroy();
  view = null;
}

/** The corner buttons on every start screen: language and settings, and a ✕ doing `closeAct` on screens that can be left. */
const cornerHtml = (closeAct?: string) => {
  const l = prefs().lang;
  return `<div class="corner">
    <div class="lang-switch" role="group" aria-label="${t('Language')}">
      <button type="button" data-lang="en" class="${l === 'en' ? 'sel' : ''}">EN</button>
      <button type="button" data-lang="he" class="${l === 'he' ? 'sel' : ''}">עב</button>
    </div>
    <button type="button" class="icon-btn" data-act="settings" title="${t('Settings')}" aria-label="${t('Settings')}">${art('gear')}</button>
    ${closeAct ? `<button type="button" class="icon-btn close-btn" data-act="${closeAct}" title="${t('Close')}" aria-label="${t('Close')}">✕</button>` : ''}
  </div>`;
};

function showStart(error?: string): void {
  clearScreen();
  let editingName = !prefs().name.trim();
  const roomInUrl = new URL(location.href).searchParams.get('room')?.toUpperCase() ?? '';

  const render = () => {
    const p = prefs();
    const code = app.querySelector<HTMLInputElement>('#code')?.value ?? roomInUrl;
    app.innerHTML = `
      <div class="start welcome">
        <div class="sea-bg" aria-hidden="true"></div>
        ${cornerHtml()}
        <div class="start-card hero">
          <div class="start-logo">COLONIST <span>RUSH</span></div>
          <p class="tagline">${t('A new island every match. Settle it, sail it, trade for it, race to claim it.')}</p>
          ${
            error
              ? `<div class="net-banner">${errHtml(error)}
                  <button type="button" class="small" data-act="offline">${art('bot')} ${t('Play offline against bots')}</button></div>`
              : ''
          }
          <div class="name-chip" style="--pc:${p.color}">
            ${
              editingName
                ? `<span class="avatar">${esc((p.name.trim() || '?').slice(0, 1).toUpperCase())}</span>
                   <input id="name" maxlength="16" value="${esc(p.name)}" placeholder="${t('Your name')}" aria-label="${t('Your name')}" />
                   <button type="button" class="primary small" data-act="save-name">${t('Save')}</button>`
                : `<span class="avatar">${esc(playerName().slice(0, 1).toUpperCase())}</span>
                   <span class="chip-label"><small>${t('Playing as')}</small><b>${esc(playerName())}</b></span>
                   <button type="button" class="ghost small" data-act="edit-name" title="${t('Change your name')}">${art('pencil')} ${t('Change')}</button>`
            }
          </div>
          <div class="choice-cards">
            <button type="button" class="choice-card create ${roomInUrl ? '' : 'main'}" data-act="create">
              <span class="choice-icon">${art('island')}</span><b>${t('Create a room')}</b>
              <small>${t('Choose the map and rules, then invite friends or add bots.')}</small>
            </button>
            <div class="choice-card join ${roomInUrl ? 'main' : ''}">
              <span class="choice-icon">${art('key')}</span><b>${t('Join a room')}</b>
              <small>${t('Enter the 4-letter code a friend sent you.')}</small>
              <div class="join-row">
                <input id="code" maxlength="4" placeholder="${t('CODE')}" value="${esc(code)}" aria-label="${t('Room code')}" autocomplete="off" />
                <button type="button" class="${roomInUrl ? 'primary' : ''}" data-act="join">${t('Join')}</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    if (editingName) app.querySelector<HTMLInputElement>('#name')?.focus();
  };

  const saveName = (): boolean => {
    const input = app.querySelector<HTMLInputElement>('#name');
    if (!input) return true;
    const name = input.value.trim().slice(0, 16);
    if (!name) {
      input.classList.add('invalid');
      input.focus();
      return false;
    }
    savePrefs({ name });
    editingName = false;
    return true;
  };

  const go = (mode: 'create' | 'join') => {
    if (!saveName()) return;
    const p = prefs();
    const codeInput = app.querySelector<HTMLInputElement>('#code')!;
    const code = codeInput.value.trim().toUpperCase();
    if (mode === 'join' && code.length !== 4) {
      codeInput.focus();
      codeInput.classList.add('invalid');
      sound.play('bad');
      return;
    }
    clearScreen();
    runOnline(app, { mode, code, name: playerName(), color: p.color, options: p.options, offline: showOffline }, showStart);
  };

  const onClick = (e: MouseEvent) => {
    const el = e.target as Element;
    if (el.closest('button')) sound.play('click');
    const lang = el.closest<HTMLElement>('[data-lang]')?.dataset.lang;
    if (lang) return setLang(lang as Lang);
    switch (el.closest<HTMLElement>('[data-act]')?.dataset.act) {
      case 'settings':
        return openSettings({ profile: true });
      case 'edit-name':
        editingName = true;
        return render();
      case 'save-name':
        if (saveName()) render();
        return;
      case 'create':
        return go('create');
      case 'join':
        return go('join');
      case 'offline':
        return showOffline();
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLInputElement;
    if (e.key !== 'Enter') return;
    if (el.id === 'name' && saveName()) render();
    else if (el.id === 'code') go('join');
  };
  const onInput = (e: Event) => {
    const el = e.target as HTMLInputElement;
    if (el.id === 'code') {
      el.value = el.value.toUpperCase().replace(/[^A-Z]/g, '');
      el.classList.remove('invalid');
    }
  };
  app.addEventListener('click', onClick);
  app.addEventListener('keydown', onKey);
  app.addEventListener('input', onInput);
  // The settings window and the language switch change what this page shows.
  const off = onPrefs(() => {
    applyLang();
    if (!app.querySelector('#name:focus')) render();
  });
  cleanup = () => {
    app.removeEventListener('click', onClick);
    app.removeEventListener('keydown', onKey);
    app.removeEventListener('input', onInput);
    off();
  };
  render();
}

const LEVEL_LABELS = { easy: 'Easy', normal: 'Normal', hard: 'Hard' } as const;

/** A game against bots in this browser, for when the game server cannot be reached. */
function showOffline(): void {
  clearScreen();
  const render = () => {
    const p = prefs();
    app.innerHTML = `
      <div class="start">
        ${cornerHtml('back')}
        <div class="start-card wide">
          <div class="start-logo small">COLONIST <span>RUSH</span></div>
          <p class="tagline">${art('bot')} ${t('Offline game against bots. Nothing leaves this browser.')}</p>
          <div class="start-cols">
            <div class="start-col">
              <div class="field"><span>${t('Opponents')}</span>
                <div class="seg" id="bots">${Array.from({ length: MAX_BOTS }, (_, i) => i + 1)
                  .map((n) => `<button type="button" data-bots="${n}" class="${n === p.bots ? 'sel' : ''}">${n}</button>`)
                  .join('')}</div></div>
              <div class="field"><span>${t('Bot level')}</span>
                <div class="seg" id="bot-level">${BOT_LEVELS.map(
                  (l) => `<button type="button" data-bot-level="${l}" class="${l === p.botLevel ? 'sel' : ''}">${t(LEVEL_LABELS[l])}</button>`,
                ).join('')}</div></div>
              <button class="primary big" data-act="play">▶ ${t('Start game')}</button>
              <button class="ghost" data-act="back">← ${t('Back')}</button>
            </div>
            <div class="start-col">
              <h3 class="col-title">${t('Game options')}</h3>
              <div id="rules">${rulesFormHtml(p.options, { players: p.bots + 1, editable: true, timer: true })}</div>
            </div>
          </div>
        </div>
      </div>`;
  };
  const editMap = (fresh: boolean) =>
    openMapEditor(fresh ? null : prefs().options.customMap, prefs().bots + 1, (map) => {
      savePrefs({ options: { ...prefs().options, map: 'custom', customMap: map } });
    });
  const onRule = (target: EventTarget | null) => {
    const next = readRuleChange(target, prefs().options, prefs().bots + 1);
    if (!next) return;
    if (next.map === 'custom' && !next.customMap) return editMap(true);
    savePrefs({ options: next });
  };
  const onClick = (e: MouseEvent) => {
    const el = e.target as Element;
    if (el.closest('button')) sound.play('click');
    const lang = el.closest<HTMLElement>('[data-lang]')?.dataset.lang;
    if (lang) return setLang(lang as Lang);
    const bots = el.closest<HTMLElement>('[data-bots]')?.dataset.bots;
    if (bots) return void savePrefs({ bots: +bots });
    const level = el.closest<HTMLElement>('[data-bot-level]')?.dataset.botLevel;
    if (isBotLevel(level)) return void savePrefs({ botLevel: level });
    const action = el.closest<HTMLElement>('[data-action]')?.dataset.action;
    if (action === 'edit-map' || action === 'new-map') return editMap(action === 'new-map');
    if (el.closest('button[data-rule]')) return onRule(e.target);
    switch (el.closest<HTMLElement>('[data-act]')?.dataset.act) {
      case 'settings':
        return openSettings({ profile: true });
      case 'play':
        return startLocal();
      case 'back':
        return showStart();
    }
  };
  const onChange = (e: Event) => {
    if ((e.target as Element).closest('#rules')) onRule(e.target);
  };
  const onInput = (e: Event) => syncSliderLabel(e.target);
  app.addEventListener('click', onClick);
  app.addEventListener('change', onChange);
  app.addEventListener('input', onInput);
  const off = onPrefs(() => {
    applyLang();
    render();
  });
  cleanup = () => {
    app.removeEventListener('click', onClick);
    app.removeEventListener('change', onChange);
    app.removeEventListener('input', onInput);
    off();
  };
  render();
}

function startLocal(): void {
  const p = prefs();
  const used = [p.color];
  const botColors = PALETTE.map((c) => c.value).filter((c) => {
    if (tooClose(c, used)) return false;
    used.push(c);
    return true;
  });
  const players: PlayerSetup[] = [
    { name: playerName(), color: p.color, isBot: false },
    ...Array.from({ length: p.bots }, (_, i) => ({ name: BOT_NAMES[i], color: botColors[i] ?? PALETTE[i].value, isBot: true, level: p.botLevel })),
  ];
  let game: Game;
  try {
    game = new Game({ ...p.options, players });
  } catch (err) {
    if (err instanceof GameError) return showStart(err.message);
    throw err;
  }
  clearScreen();
  view = new GameView(app, new LocalSession(game, 0, p.options.turnTimer), () => showOffline());
  if (import.meta.env.DEV) Object.assign(window, { game });
}

// A refreshed tab that was in a room goes straight back to it.
function resume(): boolean {
  const code = new URL(location.href).searchParams.get('room')?.toUpperCase();
  try {
    const joined = JSON.parse(sessionStorage.getItem(JOINED_KEY) ?? 'null') as { code: string; name: string; color: string } | null;
    if (!code || !joined || joined.code !== code) return false;
    runOnline(app, { mode: 'join', code, name: joined.name, color: joined.color, options: prefs().options, offline: showOffline, resume: true }, showStart);
    return true;
  } catch {
    return false;
  }
}

if (!resume()) showStart();
