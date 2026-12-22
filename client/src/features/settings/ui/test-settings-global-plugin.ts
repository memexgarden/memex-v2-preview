import { vi } from "vitest";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import { SettingsGlobalPlugin } from "./settings-global-plugin";

type Listener = (event: unknown) => unknown;

function createEventSource() {
  const listeners = new Set<Listener>();
  return {
    listen: vi.fn((listener: Listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    emit: async (event: unknown) => {
      for (const listener of Array.from(listeners)) await listener(event);
    },
    count: () => listeners.size,
  };
}

export function defaultSettings(): UserSettings {
  return structuredClone(SETTINGS_CONFIG);
}

export function connectionSummary(
  id: string,
  overrides: Partial<AiProviderConnectionSummary> = {},
): AiProviderConnectionSummary {
  return {
    id,
    provider: "codex",
    authMode: "subscription",
    status: "connected",
    ...overrides,
  };
}

export function createSettingsPlugin(
  options: {
    user?: { id: string; settings?: UserSettings } | null;
    currentUrl?: string;
  } = {},
) {
  let user = options.user === undefined ? { id: "user-1" } : options.user;
  const settingsEvents = createEventSource();
  const aiExecutionsEvents = createEventSource();
  const deps = {
    logger: { warn: vi.fn(), error: vi.fn() },
    getUser: () => user,
    updateUserSettings: vi.fn(),
    auth: {
      getCurrentAuthUser: vi.fn(async () =>
        user ? { uid: user.id } : null,
      ) as ReturnType<typeof vi.fn>,
    },
    errorHandling: { events: { emitDetached: vi.fn() } },
    settings: {
      events: settingsEvents,
      getSettings: vi.fn(async () => defaultSettings()),
      manageXSync: vi.fn(async () => ({ status: { connected: false } })),
      refreshSettings: vi.fn(async () => defaultSettings()),
      updateSettings: vi.fn(async (settings: UserSettings) => settings),
    },
    aiExecutions: {
      events: aiExecutionsEvents,
      listConnectionModels: vi.fn(async (_connectionId: string) => [
        { id: "m-b", name: "Beta" },
        { id: "m-a", name: "Alpha" },
      ]) as ReturnType<typeof vi.fn>,
    },
    keyboardShortcuts: { bindShortcut: vi.fn(), unbindShortcut: vi.fn() },
    browserLocation: {
      getCurrentUrl: () => options.currentUrl ?? "https://example.com/page",
    },
    events: { emitDetached: vi.fn() },
    isPageReadyForStorageOps: () => true,
  };
  const plugin = new SettingsGlobalPlugin(deps as never);
  return {
    plugin,
    deps,
    settingsEvents,
    aiExecutionsEvents,
    setUser: (next: typeof user) => {
      user = next;
    },
  };
}

export const SHIFT_OPTIONS = { allowShiftModifier: true };
export const VOICE_OPTIONS = {
  allowShiftModifier: true,
  allowInsideEditor: true,
  preferFocusedEditorVoiceInput: true,
};

export function lastSaved(
  deps: ReturnType<typeof createSettingsPlugin>["deps"],
) {
  const calls = deps.settings.updateSettings.mock.calls;
  return calls[calls.length - 1][0];
}
