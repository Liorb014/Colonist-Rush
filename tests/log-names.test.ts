import { describe, expect, it } from 'vitest';
import { markNames } from '../src/ui/i18n';

const who = (name: string, color: string) => `<bdi class="who" style="--pc:${color}">${name}</bdi>`;

describe('player names in log lines', () => {
  it('marks each name in its player color', () => {
    const players = [
      { name: 'Mira', color: '#e5484d' },
      { name: 'Tobin', color: '#3e7bfa' },
    ];
    expect(markNames('Mira steals a card from Tobin.', players)).toBe(`${who('Mira', '#e5484d')} steals a card from ${who('Tobin', '#3e7bfa')}.`);
  });

  it('marks only whole names, never part of a word', () => {
    expect(markNames('Also, Al builds a road.', [{ name: 'Al', color: '#111111' }])).toBe(`Also, ${who('Al', '#111111')} builds a road.`);
  });

  it('prefers the longer of two names that start alike', () => {
    const players = [
      { name: 'Mira', color: '#aaaaaa' },
      { name: 'Mira Quill', color: '#bbbbbb' },
    ];
    expect(markNames('Mira Quill trades with Mira.', players)).toBe(`${who('Mira Quill', '#bbbbbb')} trades with ${who('Mira', '#aaaaaa')}.`);
  });

  it('leaves tags alone and finds names inside them', () => {
    const html = '<b>Ivy</b>: <span title="Ivy">x</span> שומר חדש.';
    expect(markNames(html, [{ name: 'Ivy', color: '#f2efe6' }])).toBe(`<b>${who('Ivy', '#f2efe6')}</b>: <span title="Ivy">x</span> שומר חדש.`);
  });

  it('matches names as they appear escaped in the line', () => {
    expect(markNames('A&amp;B builds a city.', [{ name: 'A&B', color: '#123456' }])).toBe(`${who('A&amp;B', '#123456')} builds a city.`);
  });

  it('changes nothing without players', () => {
    expect(markNames('Mira rolls 8.', [])).toBe('Mira rolls 8.');
  });
});
