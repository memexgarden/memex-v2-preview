import { onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { ExtUIEvent } from "@/ui-scripts/types";
import type { SidebarLogicInputs } from "./logic-state";
import { SidebarLogic } from "./sidebar-logic";

// Seeded data: server/database/seed/landing-demo-web-highlights.sql.
export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const PAGE_ID = "2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49";
export const SELECTOR_ID = "8e45a922-97cb-558b-9bf4-c576aaaca523";
export const ANNOTATION_ID = "ccdc7dbc-91ae-5759-b125-8712749cdd7a";
export const OTHER_ANNOTATION_ID = "1092e05e-3113-5938-abb9-35b14987daf9";
export const SELECTOR_QUOTE = "Allen Ginsberg’s famous poem on Moloch:";
export const NOTE_TEXT =
  "Look for other ways writers turn an abstract problem into a character.";

type Entity = { id: string; [key: string]: unknown };

export type SidebarInputs = Partial<SidebarLogicInputs>;

export function selectorEntity(): Entity {
  return {
    id: SELECTOR_ID,
    type: "selector",
    selector_type: "text_selector",
    target_id: PAGE_ID,
    user_id: USER_ID,
    quote: SELECTOR_QUOTE,
    color: 1,
  };
}

export function annotationEntity(
  overrides: Partial<Entity> = {},
): Entity & { created_at: string } {
  return {
    id: ANNOTATION_ID,
    type: "annotation",
    user_id: USER_ID,
    text: NOTE_TEXT,
    content: { type: "doc", content: [] },
    reference_content_ids: [SELECTOR_ID, PAGE_ID],
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

/**
 * A sidebar Logic with the real event emitter and fakes for the global UI
 * Logic and the background modules. The global state is a plain object that
 * the fakes change, as the real cache does.
 */
export function createSidebar(inputs: SidebarInputs = {}) {
  const events = new EventEmitter<ExtUIEvent>();
  const emitted: ExtUIEvent[] = [];
  events.listen((event) => {
    emitted.push(event);
  });
  const settings = structuredClone(SETTINGS_CONFIG) as unknown as {
    inpageUi: { id: string; localConfig?: Record<string, unknown> }[];
    aiChat: { config: { aiProviderConnections?: unknown[] } };
  };
  // A connected provider, as the settings refresh gives it.
  settings.aiChat.config.aiProviderConnections = [
    {
      id: "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
      provider: "codex",
      authMode: "subscription",
      status: "connected",
    },
  ];
  const globalState = {
    isMobile: false,
    deviceInfo: undefined as unknown,
    user: { id: USER_ID } as { id: string } | null,
    currentContentEntity: undefined as string | undefined,
    contentEntities: {
      [PAGE_ID]: {
        id: PAGE_ID,
        type: "page",
        url: "https://slatestarcodex.com/2014/07/30/meditations-on-moloch/",
      },
    } as Record<string, Entity>,
    referencesByContentEntityId: {} as Record<
      string,
      { contentEntityIds: unknown; tagIds: string[] }
    >,
  };
  const annotations: Entity[] = [];
  const settingsPlugin = {
    state: {
      settings,
      settingsLoadState: "success",
      aiProviderConnectionsLoadState: "success",
    },
    subscribe: vi.fn(() => () => {}),
    updateSidebarModeLocalConfig: vi.fn(
      async (config: Record<string, unknown>) => {
        const item = settings.inpageUi.find(
          (entry) => entry.id === "sidebarMode",
        );
        if (item) item.localConfig = { ...item.localConfig, ...config };
      },
    ),
    updateHighlightDefaultColorLocal: vi.fn(async (_colorId: number) => {}),
  };
  const globalLogic = {
    state: globalState,
    events,
    plugins: {
      settings: settingsPlugin,
      highlightAnchoring: {
        findAnnotationsBySelectorId: vi.fn((selectorId: string) =>
          annotations.filter((annotation) =>
            (annotation.reference_content_ids as string[]).includes(selectorId),
          ),
        ),
      },
    },
    setSidebarOpen: vi.fn(),
    getActiveEditor: vi.fn((): unknown => null),
    savePage: vi.fn(async () => true),
    showCurrentWindowTabImportOverlay: vi.fn(),
    stageCurrentPageDelete: vi.fn(() => true),
    showDeletePageConfirmation: vi.fn(() => true),
    openSaveNotificationTagPicker: vi.fn(() => false),
    loadNotesForContentId: vi.fn(async (_contentId: string) => undefined),
    checkExtensionValidity: vi.fn(() => false),
    setPermissionRequestVisible: vi.fn(),
    showFullScreenOverlay: vi.fn(),
    remoteInterface: undefined as unknown,
  };
  const errorEvents = { emitDetached: vi.fn() };
  const bgModules = {
    pageInteractions: { events: new EventEmitter<unknown>() },
    errorHandling: { events: errorEvents },
    promptTemplates: { getCachedPromptTemplates: vi.fn(async () => []) },
    settings: { updateActionRibbonOrder: vi.fn(async () => undefined) },
    onboarding: { requestAutoUpdatePermission: vi.fn(async () => undefined) },
    webExtension: undefined as
      { openTab: (params: { url: string }) => Promise<void> } | undefined,
  };
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const localStorage = { setItem: vi.fn(async () => undefined) };
  const mobileActionSidebarBridge = { postVisibility: vi.fn() };
  const services = {
    logger,
    localStorage,
    mobileActionSidebarBridge,
    runtimeConfig: { isWebApp: false },
  };
  const uiCapabilities = { dashboard: { preloadSettings: vi.fn() } };
  const deps = {
    services,
    storage: {},
    bgModules,
    globalLogic,
    initialInputs: {
      events,
      uiCapabilities,
      loadState: "success",
      canShowActivationIntro: false,
      isTriggerBlockedBySettings: false,
      useMobileActionBarLayout: false,
      shouldUseSideBySideMobileBrowserLayout: false,
      ...inputs,
    } as unknown as SidebarLogicInputs,
  };
  const logic = new SidebarLogic(deps as never);
  onTestFinished(async () => {
    await logic.cleanup();
    document.documentElement.removeAttribute("style");
    document.documentElement.className = "";
    document.body.removeAttribute("style");
  });
  return {
    logic,
    initialInputs: deps.initialInputs,
    events,
    emitted,
    globalState,
    globalLogic,
    annotations,
    settings,
    settingsPlugin,
    bgModules,
    uiCapabilities,
    errorEvents,
    logger,
    localStorage,
    mobileActionSidebarBridge,
    services,
    eventsOfType<Type extends ExtUIEvent["type"]>(type: Type) {
      return emitted.filter(
        (event): event is Extract<ExtUIEvent, { type: Type }> =>
          event.type === type,
      );
    },
    /** Tells the sidebar that its Dashboard has mounted. */
    async dashboardReady() {
      await events.emit({ type: "dashboardReady", context: "sidebar" });
    },
  };
}

export type TestSidebar = ReturnType<typeof createSidebar>;
