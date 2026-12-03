import { cleanCustomMap, type CustomMap } from '../game/types';

const KEY = 'colonist-rush.maps';
const MAX_SAVED = 20;

/** Maps drawn in the editor and saved in this browser, newest first. */
export function loadMaps(): CustomMap[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.map(cleanCustomMap).filter((m): m is CustomMap => m !== null) : [];
  } catch {
    return [];
  }
}

/** Saves a map, replacing any saved map with the same name. */
export function saveMap(map: CustomMap): void {
  const rest = loadMaps().filter((m) => m.name !== map.name);
  localStorage.setItem(KEY, JSON.stringify([map, ...rest].slice(0, MAX_SAVED)));
}

export function deleteMap(name: string): void {
  localStorage.setItem(KEY, JSON.stringify(loadMaps().filter((m) => m.name !== name)));
}
