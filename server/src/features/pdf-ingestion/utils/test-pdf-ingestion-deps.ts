import { readFileSync } from "node:fs";
import path from "node:path";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { OpenRouterChatOptions } from "~/features/open-router/types";
import type { PdfIngestionLogicDeps } from "../logic/pdf-ingestion-logic";
import type {
  PdfDocumentRendererServiceInterface,
  PdfIngestionRunnerConfig,
  PdfNativeDocument,
  PdfRenderedDocument,
} from "../types";
import type { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";

// A real arXiv paper with the model responses recorded from OpenRouter.
const FIXTURE_DIRECTORY = path.resolve(
  __dirname,
  "../../page-interactions/testing/pdf-fixtures/2406.00693v2",
);

type RecordedChat = {
  kind: "page" | "metadata" | "unknown";
  pageNumber: number | null;
  response: {
    choices: Array<{ message: { content: string } }>;
    usage: {
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
    };
  };
};
type PdfRecording = {
  source: { sha256: string };
  expected: {
    contentEntities: Array<{
      type: string;
      external_id: string;
      metadata: Record<string, unknown>;
    }>;
    ingestionJobs: Array<{
      total_pages: number;
      processed_pages: number;
      usage: RecordedChat["response"]["usage"];
    }>;
    documentPages: Array<{ page_number: number; text_sha256: string }>;
  };
  openRouterRecordings: RecordedChat[];
};

export const paperBytes = new Uint8Array(
  readFileSync(path.join(FIXTURE_DIRECTORY, "source.pdf")),
);
export const paperRecording = JSON.parse(
  readFileSync(path.join(FIXTURE_DIRECTORY, "recording.json"), "utf8"),
) as PdfRecording;

export const runnerConfig: PdfIngestionRunnerConfig = {
  claimBatchSize: 1,
  staleInterval: "20 minutes",
  pageStaleInterval: "20 minutes",
  pageJobMaxAttempts: 5,
  pageClaimBatchSize: 40,
  notifyChannel: "pdf_ingestion_pending",
  listenEnabled: true,
  fallbackSweepMs: 60_000,
};

export function recordedChat(kind: "page" | "metadata", pageNumber?: number) {
  const recorded = paperRecording.openRouterRecordings.find(
    (entry) =>
      entry.kind === kind &&
      (kind !== "page" || entry.pageNumber === pageNumber),
  );
  if (!recorded) throw new Error(`No recorded ${kind} response`);
  const { choices, usage } = recorded.response;
  return { content: choices[0].message.content, usage };
}

export function promptOf({ messages }: OpenRouterChatOptions): string {
  const [{ content }] = messages;
  return typeof content === "string"
    ? content
    : (content[0] as { text: string }).text;
}

type NativeDocuments = {
  openDocument(sourceBytes: Uint8Array): Promise<PdfNativeDocument>;
};
type LogEntry = {
  level: "debug" | "info" | "warn" | "error";
  message: string;
  fields?: Record<string, unknown>;
};

export function createLogRecorder() {
  const entries: LogEntry[] = [];
  const record =
    (level: LogEntry["level"]) =>
    (message: string, fields?: Record<string, unknown>) => {
      entries.push({ level, message, fields });
    };
  return {
    entries,
    debug: record("debug"),
    info: record("info"),
    warn: record("warn"),
    error: record("error"),
  };
}

/** Renders in this process, without the child process of the live renderer. */
function createInProcessRenderer(nativeDocuments: NativeDocuments) {
  const documents = { opened: 0, destroyed: 0 };
  const openDocument = async (
    sourceBytes: Uint8Array,
  ): Promise<PdfRenderedDocument> => {
    const document = await nativeDocuments.openDocument(sourceBytes);
    documents.opened += 1;
    return {
      totalPages: document.totalPages,
      fileMetadata: document.fileMetadata,
      renderCover: async () => document.renderCover(),
      renderPage: async (pageNumber, includeExtractedImages) =>
        document.renderPage({ pageNumber, includeExtractedImages }),
      extractPageImages: (pageNumber) => document.extractPageImages(pageNumber),
      destroy: async () => {
        documents.destroyed += 1;
        await document.destroy();
      },
    };
  };
  const service: PdfDocumentRendererServiceInterface = {
    createSession: () => ({ openDocument, destroy: async () => {} }),
    openDocument: (sourceBytes, session) =>
      (session ?? { openDocument }).openDocument(sourceBytes),
  };
  return { service, documents };
}

/**
 * Dependencies of the PDF ingestion Logic for tests that run without a
 * database, a network and a renderer process. The rest of the result shows
 * what the Logic sent to them.
 */
export function createTestPdfIngestionDeps({
  storage,
  logger,
  nativeDocuments,
}: {
  storage: TestPdfIngestionStorage;
  logger: ReturnType<typeof createLogRecorder>;
  nativeDocuments: NativeDocuments;
}) {
  const renderer = createInProcessRenderer(nativeDocuments);
  const chatRequests: OpenRouterChatOptions[] = [];
  const savedEntities: Array<
    Parameters<PdfIngestionLogicDeps["saveContentEntityFn"]>[0]
  > = [];
  const indexDispatches: string[] = [];
  const autoTagDispatches: unknown[] = [];
  const searchIndexCalls: Array<{ call: string; contentId: string }> = [];
  const capturedErrors: unknown[] = [];
  const sourceResponses = new Map<
    string,
    { status: number; contentType?: string; bytes: Uint8Array }
  >();
  const notifications: {
    channel?: string;
    onNotification?: (payload: string) => void;
    closed: number;
    startError?: Error;
  } = { closed: 0 };
  const intervals: Array<{ callback: () => void; ms: number; live: boolean }> =
    [];
  const intervalHandles = new Map<unknown, (typeof intervals)[number]>();
  const chat = {
    respond: async (
      request: OpenRouterChatOptions,
    ): Promise<ReturnType<typeof recordedChat>> => {
      const page = /Page number: (\d+)\./.exec(promptOf(request));
      return page
        ? recordedChat("page", Number(page[1]))
        : recordedChat("metadata");
    },
  };
  const searchFailure: { error?: Error } = {};
  const recordSearchCall =
    (call: string) =>
    async ({ contentId }: { contentId: string }) => {
      searchIndexCalls.push({ call, contentId });
      if (searchFailure.error) throw searchFailure.error;
    };

  const deps: PdfIngestionLogicDeps = {
    storage: { pdfIngestion: storage },
    services: {
      logger,
      openRouter: {
        chat: async (request: OpenRouterChatOptions) => {
          chatRequests.push(request);
          return chat.respond(request);
        },
      } as PdfIngestionLogicDeps["services"]["openRouter"],
      pdfDocumentRenderer: renderer.service,
      pdfIngestion: {
        dispatchIndexContent: async (contentEntityId) => {
          indexDispatches.push(contentEntityId);
        },
        dispatchAutoTagContent: async (input) => {
          autoTagDispatches.push(input);
        },
        startNotifications: async ({ channel, onNotification }) => {
          if (notifications.startError) throw notifications.startError;
          Object.assign(notifications, { channel, onNotification });
          return async () => {
            notifications.closed += 1;
          };
        },
        startInterval: (callback, ms) => {
          const interval = { callback, ms, live: true };
          intervals.push(interval);
          const handle = {} as ReturnType<typeof setInterval>;
          intervalHandles.set(handle, interval);
          return handle;
        },
        stopInterval: (handle) => {
          intervalHandles.get(handle)!.live = false;
        },
      },
      safeOutboundRequests: {
        fetchBytes: async (url) => {
          const response = sourceResponses.get(String(url));
          if (!response) throw new Error(`No response for ${String(url)}`);
          return {
            status: response.status,
            bytes: response.bytes,
            headers: new Headers(
              response.contentType
                ? { "content-type": response.contentType }
                : {},
            ),
          } as Awaited<
            ReturnType<
              PdfIngestionLogicDeps["services"]["safeOutboundRequests"]["fetchBytes"]
            >
          >;
        },
      },
    },
    saveContentEntityFn: async (payload) => {
      savedEntities.push(payload);
      return {} as Awaited<
        ReturnType<PdfIngestionLogicDeps["saveContentEntityFn"]>
      >;
    },
    saveContentEntityDeps: {
      searchWorkflow: {
        syncSearchContentUserIds: recordSearchCall("sync-users"),
        deleteSearchContentPoints: recordSearchCall("delete-points"),
      },
      services: {
        backendSentry: {
          captureException: (error: unknown, details: unknown) => {
            capturedErrors.push({ error, details });
          },
        },
      },
    } as unknown as FunctionHandlerDeps,
    openRouterHeaders: { "X-Title": "Memex" },
  };

  return {
    deps,
    storage,
    logger,
    documents: renderer.documents,
    chat,
    chatRequests,
    savedEntities,
    indexDispatches,
    autoTagDispatches,
    searchIndexCalls,
    searchFailure,
    capturedErrors,
    sourceResponses,
    notifications,
    intervals,
  };
}
