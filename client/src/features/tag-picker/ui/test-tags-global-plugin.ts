import { vi } from "vitest";
import { TagsGlobalLogicPlugin } from "../logic-plugin";

type PluginDeps = ConstructorParameters<typeof TagsGlobalLogicPlugin>[0];

export const ROOT = "root-id";

export function tag(id: string, name: string) {
  return { id, name, created_at: 1, updated_at: 1 };
}

export function folder(
  id: string,
  members: Array<{ id: string; type: "tag" | "folder" | "view" }>,
  options: { name?: string; parent_id?: string } = {},
) {
  return {
    id,
    name: options.name ?? id,
    parent_id: options.parent_id,
    members: members.map((member, index) => ({
      ...member,
      position: (index + 1) * 1000,
    })),
    created_at: 1,
    updated_at: 1,
  };
}

export function library() {
  return {
    tags: [tag("a", "Alpha"), tag("b", "Beta"), tag("c", "Gamma")],
    tagFolders: [
      folder(
        ROOT,
        [
          { id: "a", type: "tag" },
          { id: "b", type: "tag" },
          { id: "f1", type: "folder" },
        ],
        { name: "Root" },
      ),
      folder(
        "f1",
        [
          { id: "c", type: "tag" },
          { id: "f2", type: "folder" },
        ],
        { parent_id: ROOT },
      ),
      folder("f2", [], { parent_id: "f1" }),
    ],
    views: [],
  };
}

export function setup(overrides: Record<string, unknown> = {}) {
  const global = {
    currentContentEntity: undefined as string | undefined,
    contentEntities: {} as Record<string, unknown>,
  };
  const pageInteractions = {
    addTagRelationship: vi.fn(async () => undefined),
    createNewTag: vi.fn(async ({ id }: { id: string }) => ({ tagId: id })),
    deleteTag: vi.fn(async () => undefined),
    generateTagId: vi.fn(async () => "generated"),
    getTagEntities: vi.fn(async () => [tag("remote", "Remote")]),
    removeTagFromContentEntity: vi.fn(async () => undefined),
    renameTag: vi.fn(async () => undefined),
    updateTag: vi.fn(async () => undefined),
  };
  const folders = {
    addViewToFolder: vi.fn(async () => undefined),
    createFolder: vi.fn(async () => "id"),
    deleteFolder: vi.fn(async () => undefined),
    removeFolderMember: vi.fn(async () => undefined),
    renameFolder: vi.fn(async () => undefined),
    reorderFolderChild: vi.fn(async () => undefined),
    searchUserTags: vi.fn(async () => ({
      tags: [tag("found", "Found")],
      hasMore: true,
    })),
  };
  const deps = {
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
    getContentIdForUrl: vi.fn((url: string) => `id-of:${url}`),
    resolveTagOnboardingSubstep: vi.fn(() => null as string | null),
    getGlobalState: () => global,
    setContentEntities: vi.fn((entities: Record<string, unknown>) => {
      global.contentEntities = entities;
    }),
    withTabBlocking: vi.fn((run: () => Promise<unknown>) => run()),
    loadLibraryResourcesIntoGlobalCache: vi.fn(async () => library()),
    isActionAllowed: vi.fn(() => true),
    isExtensionContextInvalid: vi.fn(() => false),
    browserLocation: { getCurrentUrl: vi.fn(() => "https://current.test/") },
    pageInteractions,
    folders,
    captureError: vi.fn(),
    events: { emitDetached: vi.fn() },
    ...overrides,
  };
  const plugin = new TagsGlobalLogicPlugin(deps as unknown as PluginDeps);
  return { plugin, deps, global, pageInteractions, folders };
}

export async function setupLoaded(overrides: Record<string, unknown> = {}) {
  const context = setup(overrides);
  await context.plugin.initialize();
  await context.plugin.loadAllTagsIntoCache();
  context.deps.loadLibraryResourcesIntoGlobalCache.mockClear();
  return context;
}

export function memberIds(plugin: TagsGlobalLogicPlugin, folderId: string) {
  return plugin.state.tagFolders[folderId].members.map((member) => member.id);
}

export function shownError(message: string, errorCategory = "red") {
  return { type: "showError", errorCategory, message };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}
