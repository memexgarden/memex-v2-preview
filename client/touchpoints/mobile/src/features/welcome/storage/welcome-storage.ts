import { parseQueue, upgradeV1Entry, type QueuedLinkSave } from './save-queue'

const QUEUE_KEY = 'memex:mobile-link-save-queue:v2'
// v1 entries name their backend `supabaseUrl`. Early hosted builds stored the
// former hosted project URL there.
const V1_QUEUE_KEY = 'memex:mobile-link-save-queue:v1'

const MOBILE_PENDING_SHARE_STORAGE_KEY = 'memex-mobile-pending-share-url'
const MOBILE_SHARE_EVENT_NAME = 'memex-mobile-share'
const MOBILE_SHARE_WINDOW_KEY = '__MEMEX_MOBILE_PENDING_SHARE__'
const WEB_UI_THEME_STORAGE_KEY = 'memex-ext-ui-theme'
const WEB_UI_THEME_FALLBACK_STORAGE_KEY = 'ui-theme'

export const MOBILE_ACTION_SIDEBAR_VISIBILITY_STORAGE_KEY =
    'memex-mobile-action-sidebar-visible-v1'

export interface WelcomeAsyncStorage {
    getItem(key: string): Promise<string | null>
    setItem(key: string, value: string): Promise<void>
    removeItem(key: string): Promise<void>
}

export interface WelcomeStorageInterface {
    getMobileActionSidebarVisibility(): Promise<boolean | null>
    setMobileActionSidebarVisibility(isVisible: boolean): Promise<void>
    readLinkSaveQueue(): Promise<QueuedLinkSave[]>
    writeLinkSaveQueue(items: QueuedLinkSave[]): Promise<void>
    buildPreloadStorageStatements(params: {
        sharedPayload?: unknown
        colorThemePreference: 'light' | 'dark' | 'system'
    }): string
    buildSharePayloadInjectionScript(params: { sharedPayload: unknown }): string
}

export class WelcomeStorage implements WelcomeStorageInterface {
    constructor(private readonly asyncStorage: WelcomeAsyncStorage) {}

    async getMobileActionSidebarVisibility(): Promise<boolean | null> {
        const storedValue = await this.asyncStorage.getItem(
            MOBILE_ACTION_SIDEBAR_VISIBILITY_STORAGE_KEY,
        )
        return storedValue == null ? null : storedValue !== 'false'
    }

    async setMobileActionSidebarVisibility(isVisible: boolean): Promise<void> {
        await this.asyncStorage.setItem(
            MOBILE_ACTION_SIDEBAR_VISIBILITY_STORAGE_KEY,
            String(isVisible),
        )
    }

    async readLinkSaveQueue(): Promise<QueuedLinkSave[]> {
        await this.moveV1Entries()
        return parseQueue(await this.asyncStorage.getItem(QUEUE_KEY))
    }

    writeLinkSaveQueue(items: QueuedLinkSave[]): Promise<void> {
        return this.asyncStorage.setItem(QUEUE_KEY, JSON.stringify(items))
    }

    private async moveV1Entries(): Promise<void> {
        const raw = await this.asyncStorage.getItem(V1_QUEUE_KEY)
        if (raw == null) return
        const moved = parseQueue(raw, upgradeV1Entry)
        const current = parseQueue(await this.asyncStorage.getItem(QUEUE_KEY))
        // A run that wrote v2 but could not remove v1 runs again.
        const currentIds = new Set(current.map((item) => item.id))
        await this.writeLinkSaveQueue([
            ...moved.filter((item) => !currentIds.has(item.id)),
            ...current,
        ])
        // Last, so that a failure above keeps the v1 entries.
        await this.asyncStorage.removeItem(V1_QUEUE_KEY)
    }

    buildPreloadStorageStatements(params: {
        sharedPayload?: unknown
        colorThemePreference: 'light' | 'dark' | 'system'
    }): string {
        const sharedPayload = JSON.stringify(params.sharedPayload ?? null)
        const colorThemePreference = JSON.stringify(params.colorThemePreference)
        const storageKey = JSON.stringify(MOBILE_PENDING_SHARE_STORAGE_KEY)
        const windowKey = JSON.stringify(MOBILE_SHARE_WINDOW_KEY)
        const themeStorageKey = JSON.stringify(WEB_UI_THEME_STORAGE_KEY)
        const themeFallbackStorageKey = JSON.stringify(
            WEB_UI_THEME_FALLBACK_STORAGE_KEY,
        )

        return `    const initialColorThemePreference = ${colorThemePreference};
    const sharedPayload = ${sharedPayload};
    if (
      sharedPayload &&
      Array.isArray(sharedPayload.items) &&
      sharedPayload.items.length > 0
    ) {
      window[${windowKey}] = sharedPayload;

      const canPersistInLocalStorage = sharedPayload.items.every(
        (item) => item?.kind === 'url' && typeof item?.value === 'string' && /^https?:\\/\\//i.test(item.value)
      );

      if (canPersistInLocalStorage) {
        window.localStorage.setItem(${storageKey}, JSON.stringify(sharedPayload));
      } else {
        window.localStorage.removeItem(${storageKey});
      }
    }

    window.localStorage.setItem(${themeStorageKey}, JSON.stringify(initialColorThemePreference));
    window.localStorage.setItem(${themeFallbackStorageKey}, initialColorThemePreference);
`
    }

    buildSharePayloadInjectionScript(params: {
        sharedPayload: unknown
    }): string {
        const sharedPayload = JSON.stringify(params.sharedPayload)
        const storageKey = JSON.stringify(MOBILE_PENDING_SHARE_STORAGE_KEY)
        const eventName = JSON.stringify(MOBILE_SHARE_EVENT_NAME)
        const windowKey = JSON.stringify(MOBILE_SHARE_WINDOW_KEY)

        return `(() => {
  try {
    const sharedPayload = ${sharedPayload};
    if (
      sharedPayload &&
      Array.isArray(sharedPayload.items) &&
      sharedPayload.items.length > 0
    ) {
      window[${windowKey}] = sharedPayload;

      const canPersistInLocalStorage = sharedPayload.items.every(
        (item) => item?.kind === 'url' && typeof item?.value === 'string' && /^https?:\\/\\//i.test(item.value)
      );

      try {
        if (canPersistInLocalStorage) {
          window.localStorage.setItem(${storageKey}, JSON.stringify(sharedPayload));
        } else {
          window.localStorage.removeItem(${storageKey});
        }
      } finally {
        window.dispatchEvent(new Event(${eventName}));
      }
    }
  } catch {
  }
})();
true;`
    }
}
