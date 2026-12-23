export function readExtensionStorage<T>(key: string): Promise<T | undefined> {
  return chrome.storage.local
    .get(key)
    .then((result) => result[key] as T | undefined);
}

export function writeExtensionStorage(
  key: string,
  value: unknown,
): Promise<void> {
  return chrome.storage.local.set({ [key]: value });
}
