/** The local storage of the page. Null outside a window or when it is blocked. */
export function getUIThemeLocalStorage(): Storage | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readUIThemeValues(
  storage: Storage,
  storageKeys: string[],
): unknown[] {
  return storageKeys.map((key) => {
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  });
}

export function writeUIThemeValues(
  storage: Storage,
  entries: Array<[key: string, value: string]>,
): void {
  for (const [key, value] of entries) {
    storage.setItem(key, value);
  }
}
