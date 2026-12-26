import { Effect } from "effect";
import { vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { Logic } from "@app/common/features/core/logic/logic";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { HighlightingTooltipLogic } from "./logic";

export const USER_ID = "user-1";
export const PAGE_ID = "page-1";
export const PAGE_URL = "https://example.com/article";

type Entity = { id: string; [key: string]: unknown };

/** The state and the change notices of a real Logic, which the fakes write. */
class SharedState<State extends object> extends Logic<object, State> {
  update = (updates: Partial<State>) => this.setState(updates);
}

/**
 * A tooltip Logic with the real event emitter and fakes for the global UI
 * Logic and the background modules. A real Logic holds the global state and
 * the settings.
 */
export function createTooltip(
  options: {
    pageUrl?: string;
    ownerDocument?: Document;
    portalRoot?: HTMLElement;
  } = {},
) {
  const events = new EventEmitter<ExtUIEvent>();
  const emitted: ExtUIEvent[] = [];
  events.listen((event) => {
    emitted.push(event);
  });
  const initialSettings = structuredClone(SETTINGS_CONFIG) as unknown as {
    inpageUi: {
      id: string;
      config: { enabled: boolean; blocklist: string[] };
    }[];
    highlightColors: { localConfig: { defaultColor: number } };
  };
  const initialGlobalState = {
    currentContentEntity: PAGE_ID as string | undefined,
    contentEntities: {
      [PAGE_ID]: {
        id: PAGE_ID,
        type: "page",
        url: options.pageUrl ?? PAGE_URL,
        external_id: "page-external",
      },
    } as Record<string, Entity>,
    referencesByContentEntityId: {} as Record<
      string,
      { contentEntityIds: unknown; tagIds: string[] }
    >,
    pageReadyForStorageOps: true,
    user: { id: USER_ID } as { id: string } | null,
    activeEditorId: null as string | null,
  };
  type GlobalSnapshot = Readonly<
    Omit<typeof initialGlobalState, "contentEntities">
  > & { readonly contentEntities: Readonly<Record<string, Readonly<Entity>>> };
  const shared = new SharedState<typeof initialGlobalState>({
    deps: {},
    initialState: initialGlobalState,
  });
  const sharedSettings = new SharedState({
    deps: {},
    initialState: { settings: initialSettings },
  });
  let selectorCount = 0;
  const highlightAnchoring = {
    state: { renderedHighlights: new Map<string, unknown[]>() },
    clearHighlightSelection: vi.fn(),
    removeHighlight: vi.fn(),
    renderHighlights: vi.fn(),
    isOnCurrentPage: () => true,
    selectHighlight: vi.fn((): Range | null => null),
    findAnnotationBySelectorId: vi.fn((): unknown => undefined),
    refreshHighlightColors: vi.fn(),
    addHighlight: vi.fn(
      async (
        _range: Range,
        _shouldRender?: boolean,
        color: number = 1,
        content?: unknown,
      ) => ({
        id: `selector-${++selectorCount}`,
        type: "selector",
        selector_type: "text",
        target_id: PAGE_ID,
        user_id: USER_ID,
        color,
        content,
      }),
    ),
    resolveSelectorColor: vi.fn(() => "#FDFF95"),
    setRenderedHighlights: vi.fn(),
  };
  const settingsPlugin = {
    get state() {
      return sharedSettings.state;
    },
    subscribe: (listener: () => void) => sharedSettings.subscribe(listener),
    updateSettingConfig: vi.fn(
      async (id: string, config: Record<string, unknown>) => {
        const { settings } = sharedSettings.state;
        sharedSettings.update({
          settings: {
            ...settings,
            inpageUi: settings.inpageUi.map((item) =>
              item.id === id
                ? { ...item, config: { ...item.config, ...config } }
                : item,
            ),
          },
        });
      },
    ),
    updateHighlightColorsConfig: vi.fn(async () => undefined),
  };
  let noteCount = 0;
  const globalLogic = {
    get state() {
      return shared.state;
    },
    subscribe: (listener: () => void) => shared.subscribe(listener),
    plugins: {
      settings: settingsPlugin,
      highlightAnchoring,
      highlightSaves: new KeyedSavesPlugin(),
      onboarding: { state: { currentUrl: undefined as string | undefined } },
    },
    getEditor: vi.fn((): unknown => undefined),
    replaceContentEntityCache: vi.fn(
      (
        contentEntities: Record<string, Entity>,
        references?: typeof initialGlobalState.referencesByContentEntityId,
      ) => {
        shared.update({
          contentEntities,
          ...(references && { referencesByContentEntityId: references }),
        });
      },
    ),
    addContentEntitiesToCache: vi.fn((entities: Entity[]) => {
      const added = Object.fromEntries(
        entities.map((entity) => [entity.id, entity]),
      );
      shared.update({
        contentEntities: { ...shared.state.contentEntities, ...added },
      });
    }),
    addTempImageContentToCache: vi.fn(),
    isActionAllowed: vi.fn(() => true),
    generateContentId: vi.fn(async () => `note-${++noteCount}`),
    saveNoteToPage: vi.fn(async () => undefined),
  };
  const pageInteractions = {
    deleteAnnotation: vi.fn(async () => undefined),
    deleteSelector: vi.fn(async () => undefined),
    updateSelector: vi.fn(async () => undefined),
    generateContentId: vi.fn(async () => "image-1"),
  };
  const errorEvents = { emitDetached: vi.fn() };
  const imageSupport = {
    uploadImage: vi.fn(async () => ({ success: true })),
  };
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const contentExtraction = {
    fetchImage: vi.fn(() =>
      Effect.succeed({ bytesBase64: "aW1hZ2U=", mimeType: "image/png" }),
    ),
  };
  const annotations = {
    removeHighlights: vi.fn(),
    renderHighlightRange: vi.fn(
      (
        _selectorId: string,
        _color: string,
        _range: Range,
        _options: { onPostClick: () => void },
      ) => ["rendered"],
    ),
  };
  const deps = {
    services: { logger, contentExtraction, annotations },
    storage: {},
    bgModules: {
      pageInteractions,
      errorHandling: { events: errorEvents },
      imageSupport,
    },
    globalLogic,
    initialInputs: {
      events,
      ownerDocument: options.ownerDocument,
      portalRoot: options.portalRoot,
    },
  };
  const logic = new HighlightingTooltipLogic(deps as never);
  return {
    logic,
    deps,
    events,
    emitted,
    get globalState(): GlobalSnapshot {
      return shared.state;
    },
    updateGlobalState: shared.update,
    /** Adds a cached entity, or changes fields of one. */
    updateEntity: (id: string, fields: Record<string, unknown>) =>
      shared.update({
        contentEntities: {
          ...shared.state.contentEntities,
          [id]: { ...shared.state.contentEntities[id], ...fields, id },
        },
      }),
    globalLogic,
    highlightAnchoring,
    settingsPlugin,
    pageInteractions,
    errorEvents,
    imageSupport,
    logger,
    contentExtraction,
    annotations,
    eventsOfType<Type extends ExtUIEvent["type"]>(type: Type) {
      return emitted.filter(
        (event): event is Extract<ExtUIEvent, { type: Type }> =>
          event.type === type,
      );
    },
  };
}

/** Selects the text of a new paragraph in the document. */
export function selectText(text: string, doc: Document = document) {
  const paragraph = doc.createElement("p");
  paragraph.textContent = text;
  doc.body.appendChild(paragraph);
  const range = doc.createRange();
  range.selectNodeContents(paragraph);
  const selection = doc.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return { paragraph, range };
}

export function clearDocument(doc: Document = document) {
  doc.getSelection()?.removeAllRanges();
  doc.body.replaceChildren();
}

export function keyDown(
  key: string,
  init: KeyboardEventInit = {},
  target: EventTarget = document.body,
) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

export function keyUp(
  key: string,
  init: KeyboardEventInit = {},
  target: EventTarget = document.body,
) {
  const event = new KeyboardEvent("keyup", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

export function mouseUp(target: EventTarget = document.body) {
  target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
}

export async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

export const FAKE_TIMERS: (
  "setTimeout" | "setInterval" | "clearTimeout" | "clearInterval" | "Date"
)[] = ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"];

/** Meta on macOS and Control elsewhere, as the tooltip reads the platform. */
export const primaryModifier = () =>
  navigator.platform.toUpperCase().includes("MAC")
    ? { metaKey: true }
    : { ctrlKey: true };

export function noteContent(selectorId: string) {
  return {
    type: "doc",
    content: [{ type: "memex-reference", attrs: { contentId: selectorId } }],
  };
}

export async function openWithSelection(
  tooltip: ReturnType<typeof createTooltip>,
) {
  await tooltip.logic.initialize();
  const selected = selectText("Selected words");
  mouseUp();
  return selected;
}
