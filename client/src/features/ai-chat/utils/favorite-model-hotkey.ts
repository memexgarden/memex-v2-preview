/** Favourites from the first to the ninth get Alt+1 to Alt+9. */
export const FAVORITE_MODEL_HOTKEY_COUNT = 9;

/**
 * The favourite index of an Alt+1 to Alt+9 key press, or null. Reads the
 * physical key, since Option+digit types a symbol on a Mac.
 */
export function getFavoriteModelHotkeyIndex(event: {
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  code: string;
}): number | null {
  if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) {
    return null;
  }
  const match = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
  return match ? Number(match[1]) - 1 : null;
}
