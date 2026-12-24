/** The Web Lock that every writer of this stored session holds. */
export const getAuthSessionLockName = (storageKey: string): string =>
  `lock:${storageKey}`;
