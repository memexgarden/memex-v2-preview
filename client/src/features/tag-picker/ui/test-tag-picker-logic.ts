import { vi } from "vitest";
import { cacheRead } from "@/features/core/utils/cache-read";
import { TagPickerLogic } from "./tag-picker-logic";
import type { TagPickerLogicProps } from "./tag-picker-logic-types";

export const ROOT = "root";

export function tag(id: string, name: string) {
  return { id, name, created_at: 1, updated_at: 1 };
}

export function createPicker(inputs: Partial<TagPickerLogicProps> = {}) {
  const tags = {
    state: { tagEntities: {}, tagFolders: {}, foldersLoadState: "success" },
    moveTagOrFolder: vi.fn(async () => undefined),
    addViewToFolder: vi.fn(async () => undefined),
    addTagForContentEntity: vi.fn(async () => undefined),
    createTagOrFolder: vi.fn(async (params: { id: string }) => params.id),
    applyTagToContentEntityCache: vi.fn(() => ({
      allowed: true,
      didChange: true,
    })),
    removeTagFromContentEntityCache: vi.fn(() => true),
    persistTagForContentEntity: vi.fn(async () => undefined),
    persistTagRemovalForContentEntity: vi.fn(async () => undefined),
    renameTagOrFolder: vi.fn(async () => undefined),
    deleteTagOrFolder: vi.fn(async () => undefined),
    removeFolderMember: vi.fn(async () => undefined),
    ensureTagEntitiesLoaded: vi.fn(async () => undefined),
    searchUserTags: vi.fn(async () => ({
      tags: [tag("s1", "server")],
      hasMore: false,
    })),
  };
  const bgTagPicker = {
    getPreferences: vi.fn(async () => ({
      listMode: "favourites" as const,
      recentTagIds: [],
    })),
    setListMode: vi.fn(async () => undefined),
    setRecentTagIds: vi.fn(async () => undefined),
  };
  const logger = { warn: vi.fn(), error: vi.fn() };
  const events = { emitDetached: vi.fn() };
  const deps = {
    services: { logger },
    storage: {},
    bgModules: {
      tagPicker: bgTagPicker,
      errorHandling: { events: { emitDetached: vi.fn() } },
      pageInteractions: { getTagsForContentIds: vi.fn(async () => ({})) },
    },
    globalLogic: {
      state: {
        deviceInfo: { shouldUseHoverInteractions: true },
        user: { id: "user-1" },
        currentContentEntity: undefined,
        contentEntities: {},
      },
      plugins: {
        // The plugin gives an Effect. The tests control the Promise of the request.
        tags: Object.assign(Object.create(tags) as typeof tags, {
          searchUserTags: (...params: Parameters<typeof tags.searchUserTags>) =>
            cacheRead(() => tags.searchUserTags(...params)),
        }),
        views: { state: { views: [] } },
      },
      reconcileContentEntityTagCache: vi.fn(),
      loadLibraryResourcesIntoGlobalCache: vi.fn(async () => undefined),
    },
    initialInputs: {
      events,
      libraryResources: {
        views: [],
        tags: [tag("a", "Alpha"), tag("b", "Beta"), tag("c", "Gamma")],
        tagFolders: [
          {
            id: ROOT,
            name: "root",
            parent_id: undefined,
            members: [
              { id: "a", type: "tag", position: 1000 },
              { id: "b", type: "tag", position: 2000 },
              { id: "f1", type: "folder", position: 3000 },
            ],
          },
          {
            id: "f1",
            name: "Folder",
            parent_id: ROOT,
            members: [{ id: "c", type: "tag", position: 1000 }],
          },
        ],
      },
      ...inputs,
    },
  };
  const logic = new TagPickerLogic(deps as never);
  return { logic, tags, bgTagPicker, logger, events, deps };
}

export function dragEvent(options: {
  y: number;
  x?: number;
  shiftKey?: boolean;
}) {
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    shiftKey: options.shiftKey ?? false,
    clientX: options.x ?? 40,
    clientY: options.y,
    currentTarget: {
      getBoundingClientRect: () => ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 40,
        height: 40,
      }),
    },
    dataTransfer: { types: [] as string[], dropEffect: "none" },
  } as never;
}

interface FakeWindowListener {
  name: string;
  handler: unknown;
  capture: boolean;
}

/** Stubs `window` with listeners that follow the DOM: one entry for each exact name, handler and capture flag. */
export function installFakeWindow() {
  const listeners: FakeWindowListener[] = [];
  const same = (
    entry: FakeWindowListener,
    name: string,
    handler: unknown,
    options: unknown,
  ) =>
    entry.name === name &&
    entry.handler === handler &&
    entry.capture === (options === true);
  vi.stubGlobal("window", {
    addEventListener: (name: string, handler: unknown, options?: unknown) => {
      if (!listeners.some((entry) => same(entry, name, handler, options))) {
        listeners.push({ name, handler, capture: options === true });
      }
    },
    removeEventListener: (
      name: string,
      handler: unknown,
      options?: unknown,
    ) => {
      const index = listeners.findIndex((entry) =>
        same(entry, name, handler, options),
      );
      if (index >= 0) listeners.splice(index, 1);
    },
  });
  return {
    count: (name: string) =>
      listeners.filter((entry) => entry.name === name).length,
    fire: (name: string, event: unknown) => {
      for (const entry of listeners.slice()) {
        if (entry.name === name) (entry.handler as (e: unknown) => void)(event);
      }
    },
  };
}
