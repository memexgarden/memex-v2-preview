import { onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ContentProcessingTranscriptionProgress } from "@app/common/features/media-transcription/types";
import type {
  PageInteractionsEvent,
  SavedContentEntityWithJob,
} from "@/features/page-interactions/logic/types";
import type {
  YoutubeTranscriptBackgroundRemoteInterface,
  FetchTranscriptResult,
} from "@/features/youtube/logic/types";
import { ClipboardService } from "@/features/ui-environment/services/clipboard-service";
import type {
  ExtUIContextType,
  ExtUIEvent,
} from "@/features/core/live/ui/types";
import type { ReaderSidebarContent } from "../types";
import { ReaderSidebarLogic } from "./reader-sidebar-logic";

type JobStatus = {
  jobId: string;
  currentStage: string;
  overallStatus: "queued" | "running" | "completed" | "failed";
  fetchStatus: "pending" | "running" | "completed" | "failed" | "skipped";
  enrichmentStatus: "pending" | "running" | "completed" | "failed" | "skipped";
  indexingStatus: "pending" | "running" | "completed" | "failed" | "skipped";
  autoTaggingStatus: "pending" | "running" | "completed" | "failed" | "skipped";
  error?: string;
};

export function jobStatus(
  jobId: string,
  status: Partial<JobStatus> = {},
): JobStatus {
  return {
    jobId,
    currentStage: "enrichment",
    overallStatus: "running",
    fetchStatus: "completed",
    enrichmentStatus: "running",
    indexingStatus: "pending",
    autoTaggingStatus: "pending",
    ...status,
  };
}

/**
 * A reader sidebar Logic with the real event emitters and clipboard service,
 * and fakes at the background module, browser clipboard and video player
 * boundaries.
 */
export function createReaderSidebar(
  options: {
    readerContent?: ReaderSidebarContent;
    youtubeTranscripts?: YoutubeTranscriptBackgroundRemoteInterface;
    /** The real global UI Logic, for tests of what the reader stores in it. */
    globalLogic?: Pick<
      ExtUIContextType["globalLogic"],
      "state" | "addContentEntitiesToCache" | "setCurrentContentEntity"
    >;
    contentEntities?: ContentEntity[];
    currentContentEntityId?: string;
    /** Puts a real wrapper, such as the demo module, around the fake module. */
    wrapPageInteractions?: (module: unknown) => unknown;
  } = {},
) {
  const events = new EventEmitter<ExtUIEvent>();
  const emitted: ExtUIEvent[] = [];
  events.listen((event) => {
    emitted.push(event);
  });

  const contentEntities: Record<string, ContentEntity> = {};
  for (const entity of options.contentEntities ?? []) {
    contentEntities[entity.id] = entity;
  }
  const globalState = {
    contentEntities,
    currentContentEntity: options.currentContentEntityId,
  };
  const globalLogic = {
    state: globalState,
    addContentEntitiesToCache: vi.fn((entities: ContentEntity[]) => {
      for (const entity of entities) contentEntities[entity.id] = entity;
    }),
    setCurrentContentEntity: vi.fn((id: string) => {
      globalState.currentContentEntity = id;
    }),
  };

  const capturedErrors: unknown[] = [];
  const errorHandling = {
    events: {
      emitDetached: vi.fn((event: unknown) => {
        capturedErrors.push(event);
      }),
    },
  };

  const youtubeTranscripts = {
    fetchTranscript: vi.fn(
      async (
        _videoId: string,
        _language: string,
      ): Promise<FetchTranscriptResult> => null,
    ),
    generateTranscriptFromAudio: vi.fn(
      async (
        _videoId: string,
        _language: string,
        _options?: { timeoutMs?: number },
      ): Promise<FetchTranscriptResult> => null,
    ),
  };

  const pageInteractionEvents = new EventEmitter<PageInteractionsEvent>();
  const job = {
    status: null as JobStatus | null,
    progress: null as ContentProcessingTranscriptionProgress | null,
    activeJobId: null as string | null,
    entities: [] as ContentEntity[],
  };
  const save = Promise.withResolvers<SavedContentEntityWithJob>();
  const pageInteractions = {
    events: pageInteractionEvents,
    saveContentEntity: vi.fn(
      (_params: unknown, _options?: { timeoutMs?: number }) => save.promise,
    ),
    getActiveContentProcessingJobIdForContentEntity: vi.fn(
      async (_params: { contentEntityId: string; createdAfter: string }) =>
        job.activeJobId,
    ),
    subscribeToContentProcessingRealtime: vi.fn(
      async (
        _params: { subscriptionId: string; jobId: string },
        _options?: { signal?: AbortSignal },
      ) => undefined,
    ),
    unsubscribeFromContentProcessingRealtime: vi.fn(
      async (_params: { subscriptionId: string }) => undefined,
    ),
    getContentProcessingJobStatus: vi.fn(
      async (_params: { jobId: string }, _options?: { signal?: AbortSignal }) =>
        job.status,
    ),
    getContentProcessingTranscriptionProgress: vi.fn(
      async (_params: { jobId: string }) => job.progress,
    ),
    getContentEntities: vi.fn(
      async (params: { contentIds: string[]; includeTranscript?: boolean }) =>
        job.entities.filter((entity) => params.contentIds.includes(entity.id)),
    ),
  };

  const copiedTexts: string[] = [];
  const copiedRichItems: Record<string, Blob>[] = [];
  const browserClipboard = {
    writeText: vi.fn(async (text: string) => {
      copiedTexts.push(text);
    }),
    write: vi.fn(async (_items: ClipboardItem[]) => undefined),
  };
  const clipboard = new ClipboardService({
    clipboard: browserClipboard,
    document,
    createClipboardItem: (data) => {
      copiedRichItems.push(data);
      return new ClipboardItem(data);
    },
  });
  const video = { findFirstVideoPlayer: vi.fn(async () => null) };

  const logic = new ReaderSidebarLogic({
    api: {
      background: {
        youtubeTranscripts: options.youtubeTranscripts ?? youtubeTranscripts,
        pageInteractions:
          options.wrapPageInteractions?.(pageInteractions) ?? pageInteractions,
        errorHandling,
      },
    },
    services: { clipboard, video },
    storage: {},
    globalLogic: options.globalLogic ?? globalLogic,
    initialInputs: {
      events,
      readerContent: options.readerContent,
    },
  } as never);
  onTestFinished(() => logic.cleanup());

  /** The id of the realtime subscription the Logic opened last. */
  const lastSubscriptionId = () =>
    pageInteractions.subscribeToContentProcessingRealtime.mock.lastCall?.[0]
      .subscriptionId;

  return {
    logic,
    events,
    emitted,
    globalState,
    globalLogic,
    capturedErrors,
    youtubeTranscripts,
    pageInteractions,
    pageInteractionEvents,
    job,
    save,
    browserClipboard,
    copiedTexts,
    copiedRichItems,
    video,
    lastSubscriptionId,
    eventsOfType<Type extends ExtUIEvent["type"]>(type: Type) {
      return emitted.filter(
        (event): event is Extract<ExtUIEvent, { type: Type }> =>
          event.type === type,
      );
    },
  };
}

/** Waits until the condition holds, letting pending promises and timers run. */
export async function waitUntil(condition: () => boolean) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Condition did not hold in time");
}
