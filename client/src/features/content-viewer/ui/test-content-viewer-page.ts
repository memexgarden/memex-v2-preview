import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { ContentViewerPageInputs, ViewerResolution } from "./page-model";

export function createTestEntity(
  id: string,
  overrides: Record<string, unknown> = {},
): ContentEntity {
  return {
    id,
    type: "web",
    url: `https://example.com/${id}`,
    title: id,
    created_at: 1,
    updated_at: 1,
    ...overrides,
  } as unknown as ContentEntity;
}

export function createTestResolution(
  entity: ContentEntity,
  document: unknown = {},
): ViewerResolution {
  return {
    backend: {},
    resolvedDocument: {
      entity,
      sourceUrl: (entity as { url: string }).url,
      document,
    },
  } as unknown as ViewerResolution;
}

/** Records the requests of the viewer page and answers them from `answers`. */
export function createTestContentViewerInputs(
  inputs: Partial<ContentViewerPageInputs> = {},
) {
  const logger = new MemoryLoggerService();
  const events = new EventEmitter<ExtUIEvent>();
  const emitted: ExtUIEvent[] = [];
  events.listen((event) => void emitted.push(event));
  const reports: { options: { context: string } }[] = [];
  const calls = {
    saved: [] as Partial<ContentEntity>[],
    expectedUserIds: [] as (string | undefined)[],
    savedPages: 0,
    cached: [] as string[],
    activated: [] as string[],
    notes: [] as string[],
    claims: [] as string[],
    routes: [] as string[],
    downloads: [] as string[],
    revokedUrls: [] as string[],
  };
  const answers = {
    save: async (data: Partial<ContentEntity>): Promise<ContentEntity> =>
      ({ ...data, id: `saved-${data.id}` }) as ContentEntity,
    loadNotes: async (): Promise<unknown> => undefined,
    claim: async (): Promise<unknown> => undefined,
  };
  const globalState: { user: { id: string } | null } = { user: { id: "me" } };
  const context = {
    events,
    services: {
      logger,
      browserFile: {
        createObjectUrl: () => "blob:pdf",
        triggerDownload: ({ filename }: { filename: string }) =>
          void calls.downloads.push(filename),
        revokeObjectUrl: (url: string) => void calls.revokedUrls.push(url),
      },
    },
    globalLogic: {
      state: globalState,
      setViewerStorageReady: () => undefined,
      saveCurrentPage: async () => {
        calls.savedPages += 1;
      },
      addContentEntitiesToCache: (entities: ContentEntity[]) =>
        void calls.cached.push(...entities.map(({ id }) => id)),
      activateViewerContent: (id: string) => void calls.activated.push(id),
      loadNotesForContentId: (id: string) => {
        calls.notes.push(id);
        return answers.loadNotes();
      },
    },
    bgModules: {
      auth: {
        ensureAnonymousUser: async () => ({ id: "me" }),
        ensureAnonymousUserForSharedInvite: ({ key }: { key: string }) => {
          calls.claims.push(key);
          return answers.claim();
        },
      },
      pageInteractions: {
        saveContentEntity: ({
          data,
          expectedUserId,
        }: {
          data: Partial<ContentEntity>;
          expectedUserId?: string;
        }) => {
          calls.saved.push(data);
          calls.expectedUserIds.push(expectedUserId);
          return answers.save(data);
        },
      },
      errorHandling: {
        events: {
          emitDetached: (report: (typeof reports)[number]) =>
            void reports.push(report),
        },
      },
    },
  } as unknown as ContentViewerPageInputs["context"];
  const initialInputs: ContentViewerPageInputs = {
    context,
    contentId: null,
    url: null,
    demoId: null,
    selectorId: null,
    searchParams: new URLSearchParams("url=x&tab=1"),
    setSearchParams: (params, options) =>
      void calls.routes.push(`${params.toString()} ${options?.replace}`),
    onSavedContentEntityId: undefined,
    viewerPublicToken: undefined,
    viewerPublicNoteId: undefined,
    viewerSharedResourceId: undefined,
    isRouteUrlImportManaged: undefined,
    shouldDeferViewerAutoSaveToTranscriptReader: false,
    defaultPdfDrawingColorId: 1,
    toolMode: null,
    initialSidebarRequest: null,
    onLastBack: undefined,
    navigate: () => undefined,
    ...inputs,
  };
  return {
    logger,
    events,
    emitted,
    reports,
    calls,
    answers,
    initialInputs,
    signIn: (id: string | null) => {
      globalState.user = id === null ? null : { id };
    },
  };
}
