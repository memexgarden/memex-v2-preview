import { vi } from "vitest";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { holdWakeEvent } from "@/features/web-extension-api/utils/wake-event";
import { OnboardingStorage } from "../storage/onboarding-storage";
import {
  OnboardingBackgroundLogic,
  type Deps,
} from "./onboarding-background-logic";
import type { OnboardingBackgroundEvent } from "./types";

export const USER_ID = "user-1";
export const STARTED_AT = "2026-12-01T10:00:00.000Z";

export function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function startedPath(
  savingTargets: OnboardingPathDoc["questionnaire"]["savingTargets"],
  progress: OnboardingPathDoc["progress"] = {},
): OnboardingPathDoc {
  return {
    version: 3,
    status: "in_progress",
    questionnaire: {
      features: [],
      savingTargets,
      integrations: [],
      customIntegrationText: null,
      goals: ["second-brain-for-ai-agents"],
      customGoalText: null,
      customSavingTargetText: null,
    },
    progress: {
      questionnaire: STARTED_AT,
      "extension-tutorial-started": STARTED_AT,
      ...progress,
    },
  };
}

/** A fake of a browser event. Removal removes only the exact handler. */
export function createBrowserEvent() {
  const listeners = new Set<(...args: never[]) => unknown>();
  return {
    listeners,
    addListener: (listener: (...args: never[]) => unknown) => {
      listeners.add(listener);
    },
    removeListener: (listener: (...args: never[]) => unknown) => {
      listeners.delete(listener);
    },
    emit: async (...args: unknown[]) => {
      await Promise.all(
        [...listeners].map((listener) => listener(...(args as never[]))),
      );
    },
  };
}

type FakeTab = { id?: number; url?: string; pendingUrl?: string };

export function setupOnboardingBackgroundLogic(
  options: {
    path?: OnboardingPathDoc | null;
    signedIn?: boolean;
    /** Runs before the auth service answers, and can fail the answer. */
    onReadSession?: () => void;
    canScript?: boolean;
    tabs?: FakeTab[];
    activeTabs?: FakeTab[];
    /** Tabs whose content script answers. */
    loadedTabIds?: number[];
    contentEntities?: Array<{ id: string; libraryId?: string; url: string }>;
    savedContent?: unknown[];
    storedFlags?: Record<string, unknown>;
    skipExtensionSetup?: boolean;
    /** Holds the clicks from before the logic starts, as the service worker does. */
    holdsClicks?: boolean;
    /** Settles when the browser finishes the close of this tab. */
    onCloseTab?: (tabId: number) => Promise<void>;
  } = {},
) {
  const user: { onboardingPath: OnboardingPathDoc | null } = {
    onboardingPath: options.path ?? null,
  };
  const session = {
    userId: options.signedIn === false ? null : (USER_ID as string | null),
  };
  const calls: string[] = [];
  const tabs = options.tabs ?? [];
  const contentEntities = options.contentEntities ?? [];
  const storedFlags = { ...options.storedFlags };
  const events = {
    onUpdateAvailable: createBrowserEvent(),
    onInstalled: createBrowserEvent(),
    onActivated: createBrowserEvent(),
    onUpdated: createBrowserEvent(),
    onActionClicked: createBrowserEvent(),
    onMenuClicked: createBrowserEvent(),
    onCommand: createBrowserEvent(),
  };
  const executeScript = vi.fn(
    async (params: { target: { tabId: number }; files: string[] }) => {
      calls.push(`inject ${params.target.tabId} ${params.files.join()}`);
    },
  );
  const createdMenus: Array<{ id: string; contexts: string[] }> = [];
  const webExtAPIs = {
    runtime: {
      onUpdateAvailable: events.onUpdateAvailable,
      onInstalled: events.onInstalled,
      getManifest: () => ({ version: "1.2.3" }),
      getURL: (path: string) => `chrome-extension://memex/${path}`,
      reload: () => calls.push("reload extension"),
    },
    tabs: {
      onActivated: events.onActivated,
      onUpdated: events.onUpdated,
      query: (_query: unknown, onResult: (tabs: FakeTab[]) => void) =>
        onResult(options.activeTabs ?? []),
      get: async (tabId: number) => {
        const tab = tabs.find(({ id }) => id === tabId);
        if (!tab) throw new Error(`No tab with id: ${tabId}`);
        return tab;
      },
      create: async ({ url }: { url: string }) => {
        calls.push(`open ${url}`);
      },
      update: async (tabId: number, { url }: { url: string }) => {
        calls.push(`navigate ${tabId} ${url}`);
      },
      remove: async (tabId: number) => {
        calls.push(`close ${tabId}`);
        await options.onCloseTab?.(tabId);
      },
      reload: (tabId: number) => calls.push(`reload tab ${tabId}`),
    },
    windows: {
      getAll: async () => [{ tabs }],
      create: async ({ url }: { url: string }) => {
        calls.push(`popup ${url}`);
      },
    },
    scripting: { executeScript },
    action: { onClicked: events.onActionClicked },
    commands: { onCommand: events.onCommand },
    contextMenus: {
      removeAll: (onRemoved: () => void) => {
        createdMenus.length = 0;
        onRemoved();
      },
      create: (menu: { id: string; contexts: string[] }) =>
        createdMenus.push(menu),
      onClicked: events.onMenuClicked,
    },
    storage: {
      local: {
        set: (values: Record<string, unknown>, onStored: () => void) => {
          Object.assign(storedFlags, values);
          onStored();
        },
        get: async (keys: string[]) =>
          Object.fromEntries(
            keys
              .filter((key) => key in storedFlags)
              .map((key) => [key, storedFlags[key]]),
          ),
        remove: async (keys: string[]) => {
          for (const key of keys) delete storedFlags[key];
        },
      },
    },
  };
  const checkLoaded = vi.fn(async (tabId: number) => {
    if (!options.loadedTabIds?.includes(tabId)) {
      throw new Error("No content script");
    }
  });
  const contentScriptRpcClient = ({ tabId }: { tabId: number }) => ({
    lifecycle: {
      checkLoaded: () => checkLoaded(tabId),
      unload: async (params: { newVersion: string; canReinject: boolean }) => {
        calls.push(
          `unload ${tabId} ${params.newVersion} ${params.canReinject}`,
        );
        if (!options.loadedTabIds?.includes(tabId)) {
          throw new Error("No content script");
        }
      },
    },
    ui: {
      toggleSidebar: async () => {
        calls.push(`sidebar ${tabId}`);
      },
    },
    contextMenu: {
      addHighlight: () => calls.push(`highlight ${tabId}`),
      addNote: () => calls.push(`note ${tabId}`),
      askAI: () => calls.push(`ask ${tabId}`),
      saveImage: ({ imageUrl }: { imageUrl: string }) =>
        calls.push(`image ${tabId} ${imageUrl}`),
    },
  });
  const loggedErrors: Array<{ message: string; details: unknown }> = [];
  const updateUser = vi.fn(
    async (_userId: string, updates: Partial<typeof user>) => {
      Object.assign(user, updates);
    },
  );
  const updateCachedPath = vi.fn(
    async (_path: OnboardingPathDoc, _userId?: string) => undefined,
  );
  const getLatestContentEntities = vi.fn(
    async (_params: unknown, _userId: string) => options.savedContent ?? [],
  );

  const deps = {
    webExtAPIs,
    wakeEvents: options.holdsClicks
      ? {
          actionClicked: holdWakeEvent(events.onActionClicked),
          contextMenuClicked: holdWakeEvent(events.onMenuClicked),
        }
      : undefined,
    contentScriptRpcClient,
    services: {
      auth: {
        getCurrentUser: async () => {
          options.onReadSession?.();
          return session.userId ? { uid: session.userId } : null;
        },
      },
      permissions: {
        hasScriptingAccess: async () => options.canScript ?? true,
      },
      logger: {
        error: (message: string, details: unknown) =>
          loggedErrors.push({ message, details }),
      },
    },
    storage: {
      user: { getUser: async () => ({ ...user }), updateUser },
      pageInteractions: {
        getLatestContentEntities,
        getContentEntitiesByIds: async (ids: string[]) =>
          contentEntities.filter(({ id }) => ids.includes(id)),
        getContentEntityByUserLibraryId: async (libraryId: string) =>
          contentEntities.find((entity) => entity.libraryId === libraryId) ??
          null,
      },
    },
    skipExtensionSetup: options.skipExtensionSetup ?? false,
    onboardingStorage: new OnboardingStorage({
      storage: webExtAPIs.storage
        .local as unknown as typeof chrome.storage.local,
    }),
    updateCachedCurrentUserOnboardingPath: updateCachedPath,
  } as unknown as Deps;

  const logic = new OnboardingBackgroundLogic(deps);
  const emitted: OnboardingBackgroundEvent[] = [];
  logic.events.listen((event) => {
    emitted.push(event);
  });

  return {
    logic,
    user,
    session,
    calls,
    events,
    emitted,
    createdMenus,
    checkLoaded,
    executeScript,
    loggedErrors,
    updateUser,
    updateCachedPath,
    getLatestContentEntities,
    storedFlags,
  };
}
