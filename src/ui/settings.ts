import { PALETTE, cleanColor } from '../net/protocol';
import { art } from './art';
import { sound } from './audio';
import { esc } from './html';
import { setLang, t } from './i18n';
import { prefs, savePrefs, type Lang } from './prefs';
import { panelStyle } from './panels';

export interface SettingsOptions {
  /** Show the player's name and color (the welcome page); in a game only sound, look and language. */
  profile: boolean;
  onClose?: () => void;
}

/** A color picker: the ready-made colors plus any color of the player's own. */
export function colorPickerHtml(current: string, attr: string, disabled: (c: string) => boolean = () => false): string {
  const own = !PALETTE.some((c) => c.value === current);
  const swatches = PALETTE.map(
    (c) =>
      `<button type="button" class="swatch-btn ${c.value === current ? 'sel' : ''}" ${attr}="${c.value}" title="${t(c.name)}" style="--pc:${c.value}" ${disabled(c.value) ? 'disabled' : ''}></button>`,
  ).join('');
  return `<div class="swatches">${swatches}
    <label class="swatch-btn custom ${own ? 'sel' : ''}" title="${t('Pick any color')}" style="--pc:${own ? current : '#ffffff'}">
      <input type="color" value="${esc(current)}" data-custom-color aria-label="${t('Pick any color')}" />${art('palette')}</label></div>`;
}

/** Opens the settings window over the page. Every change is saved at once. */
export function openSettings(opts: SettingsOptions): void {
  document.querySelector('.settings-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'overlay settings-overlay';
  overlay.dataset.key = 'settings';
  document.body.append(overlay);

  const render = () => {
    const p = prefs();
    const pct = (v: number) => Math.round(v * 100);
    const notify = 'Notification' in window ? Notification.permission : 'unsupported';
    /** A volume slider with its own Mute box; muting keeps the volume for when it is turned back on. */
    const volume = (key: 'sfx' | 'music', mute: 'muteSfx' | 'muteMusic', icon: string, label: string, muteLabel: string) => {
      const off = p[mute];
      return `<div class="field slider ${off ? 'off' : ''}">
          <span><label for="set-${key}">${icon} ${label}</label>
            <span class="slider-end"><label class="mute-check" title="${muteLabel}"><input type="checkbox" data-set="${mute}" aria-label="${muteLabel}" ${off ? 'checked' : ''} /> ${t('Mute')}</label>
            <output>${pct(p[key])}%</output></span></span>
          <input id="set-${key}" type="range" min="0" max="100" value="${pct(p[key])}" data-set="${key}" ${off ? 'disabled' : ''} /></div>`;
    };
    overlay.innerHTML = `
      <div class="modal settings"${panelStyle('settings')} role="dialog" aria-label="${t('Settings')}">
        <div class="modal-head"><h2>${art('gear')} ${t('Settings')}</h2><button class="ghost icon-btn" data-set="close" aria-label="${t('Close')}">✕</button></div>
        ${
          opts.profile
            ? `<section class="set-group"><h3>${t('Player')}</h3>
                <label class="field"><span>${t('Your name')}</span><input data-set="name" maxlength="16" value="${esc(p.name)}" placeholder="${t('Player')}" /></label>
                <div class="field"><span>${t('Your color')}</span>${colorPickerHtml(p.color, 'data-color')}</div></section>`
            : ''
        }
        <section class="set-group"><h3>${t('Language')}</h3>
          <div class="seg">
            <button type="button" data-lang="en" class="${p.lang === 'en' ? 'sel' : ''}">English</button>
            <button type="button" data-lang="he" class="${p.lang === 'he' ? 'sel' : ''}">עברית</button>
          </div></section>
        <section class="set-group"><h3>${t('Sound')}</h3>
          ${volume('sfx', 'muteSfx', art('sound'), t('Sound effects'), t('Mute sound effects'))}
          ${volume('music', 'muteMusic', art('music'), t('Music'), t('Mute music'))}</section>
        <section class="set-group"><h3>${t('Board')}</h3>
          <div class="seg">
            <button type="button" data-view="3d" class="${p.view3d ? 'sel' : ''}">${art('hex')} ${t('3D')}</button>
            <button type="button" data-view="flat" class="${p.view3d ? '' : 'sel'}">${art('charts')} ${t('Flat')}</button>
          </div>
          <p class="muted">${t('Scroll or pinch to zoom the board, drag to move around.')}</p></section>
        <section class="set-group"><h3>${t('Turn alerts')}</h3>
          <label class="toggle"><input type="checkbox" data-set="alerts" ${p.alerts ? 'checked' : ''} />
            <span>${t('Chime and flash the tab when it is your turn')}
            <small>${notify === 'granted' ? t('Notifications are on for when the game is in the background.') : notify === 'denied' ? t('Notifications are blocked in this browser.') : notify === 'default' ? t('Turning this on also asks to show notifications.') : ''}</small></span></label></section>
        <section class="set-group"><h3>${t('Warning signs')}</h3>
          <label class="toggle"><input type="checkbox" data-set="warnings" ${p.warnings ? 'checked' : ''} />
            <span>${t('Light up dangers in red')}
            <small>${t('The raider fleet glows when it is two steps from the island, and your card count when a 7 would cost you half your cards.')}</small></span></label></section>
        <section class="set-group"><h3>${t('Panels')}</h3>
          <label class="toggle"><input type="checkbox" data-set="blurPanels" ${p.blurPanels ? 'checked' : ''} />
            <span>${t('Blur the game behind pop-up panels')}
            <small>${t('Drag a panel by its title to see the board behind it. The game waits until you choose.')}</small></span></label></section>
        <div class="modal-actions"><button class="primary" data-set="close">${t('Done')}</button></div>
      </div>`;
  };

  const close = () => {
    window.removeEventListener('keydown', onKey);
    overlay.remove();
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);

  overlay.addEventListener('click', (e) => {
    const el = e.target as Element;
    if (el === overlay) return close();
    const set = el.closest<HTMLElement>('[data-set]');
    if (set?.dataset.set === 'close' && set.tagName === 'BUTTON') return close();
    const lang = el.closest<HTMLElement>('[data-lang]');
    if (lang) {
      setLang(lang.dataset.lang as Lang);
      return render();
    }
    const view = el.closest<HTMLElement>('[data-view]');
    if (view) {
      savePrefs({ view3d: view.dataset.view === '3d' });
      sound.play('click');
      return render();
    }
    const color = el.closest<HTMLElement>('[data-color]');
    if (color) {
      savePrefs({ color: color.dataset.color! });
      sound.play('click');
      return render();
    }
  });

  overlay.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    const key = el.dataset.set;
    if (key === 'sfx' || key === 'music') {
      savePrefs({ [key]: Number(el.value) / 100 });
      const out = el.closest('.field')?.querySelector('output');
      if (out) out.textContent = `${el.value}%`;
    } else if (key === 'name') savePrefs({ name: el.value.slice(0, 16) });
  });

  overlay.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.set === 'sfx') sound.play('coin');
    if (el.dataset.set === 'muteSfx' || el.dataset.set === 'muteMusic') {
      savePrefs({ [el.dataset.set]: el.checked });
      // Updated in place, so the box keeps keyboard focus.
      const row = el.closest('.field');
      row?.classList.toggle('off', el.checked);
      const slider = row?.querySelector<HTMLInputElement>('input[type="range"]');
      if (slider) slider.disabled = el.checked;
      if (el.dataset.set === 'muteSfx' && !el.checked) sound.play('coin');
    }
    if (el.matches('[data-custom-color]')) {
      const c = cleanColor(el.value);
      if (c) savePrefs({ color: c });
      render();
    }
    if (el.dataset.set === 'alerts') {
      savePrefs({ alerts: el.checked });
      if (el.checked && 'Notification' in window && Notification.permission === 'default') {
        void Notification.requestPermission().then(render, render);
      } else render();
    }
    if (el.dataset.set === 'warnings') savePrefs({ warnings: el.checked });
    if (el.dataset.set === 'blurPanels') savePrefs({ blurPanels: el.checked });
    if (el.dataset.set === 'name') {
      savePrefs({ name: el.value.trim().slice(0, 16) });
    }
  });

  render();
  overlay.querySelector<HTMLInputElement>('[data-set="name"]')?.focus();
}
