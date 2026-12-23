/**
 * The session storage of this tab, or null outside a window. It throws when the
 * browser blocks the storage, so get it again for each read and write.
 */
export function getDemoSessionStorage(): Storage | null {
  return typeof window === "undefined" ? null : window.sessionStorage;
}

export function readDemoShadowItem(
  storage: Storage | null,
  key: string,
): string | null {
  return storage?.getItem(key) ?? null;
}

export function writeDemoShadowItem(
  storage: Storage | null,
  key: string,
  value: string,
): void {
  storage?.setItem(key, value);
}

export function removeDemoShadowItem(
  storage: Storage | null,
  key: string,
): void {
  storage?.removeItem(key);
}
