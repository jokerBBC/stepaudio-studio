const FAVORITES_KEY = "stepaudio.voiceFavorites";

function readList(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 50) : [];
  } catch {
    return [];
  }
}

function writeList(key: string, value: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable in privacy modes; voice selection still works.
  }
}

export function loadFavoriteVoices(): string[] {
  return readList(FAVORITES_KEY);
}

export function saveFavoriteVoices(ids: string[]): void {
  writeList(FAVORITES_KEY, [...new Set(ids)].slice(0, 50));
}
