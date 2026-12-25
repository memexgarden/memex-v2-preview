import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createBackendStorage } from "../../core/live/backend-storage";
import type { openIsolatedDatabase } from "../../core/tests/isolated-database";
import { createTestWorkOwnership } from "../../core/tests/test-work-ownership";
import { attempt } from "../../core/utils/attempt";
import {
  buildRequiredSocialIdentitySearchChunks,
  hasRequiredSocialIdentitySearchChunks,
} from "../../search/indexing/shared/social-identity-chunk-completeness";
import { fetchPublicUrlContent } from "../utils/fetch-public-url-content";
import { PageContentRetrievalLogic } from "./page-content-retrieval-logic";
import { SaveContentPreparationLogic } from "./save-content-preparation-logic";
import { SaveTagsLogic } from "./save-tags-logic";

/** An input value whose fields a test reads by name. */
export interface RecordedInput {
  [field: string]: RecordedInput;
}

type Responder = (input: RecordedInput, ...rest: RecordedInput[]) => unknown;

/** An operation that the save called, without the dependencies it passed on. */
export type RecordedCall = { name: string; input: unknown };

export const TEST_USER_ID = "3f8f2f0a-0f1d-4a53-9d3e-0a6f5b1c2d3e";
export const TEST_REQUEST_ID = "7d1a5b0e-6f0c-4c53-8a41-1be0a2f3c4d5";
/** The ID that Storage gives an entity that comes without one. */
const TEST_STORED_CONTENT_ID = "11f0c7a2-5a0e-4d0b-9d55-6a7b8c9d0e1f";

const PAGE_TEXT = "Feed the starter twice a day. ".repeat(20);
const PAGE_HTML = `<html><head><title>Sourdough</title><meta property="og:title" content="Sourdough"></head><body><article><h1>Sourdough</h1><p>${PAGE_TEXT}</p></article></body></html>`;

const nothing = async () => undefined;

/** The answers of a backend that has no stored content yet. */
const defaultResponses: Record<string, Responder> = {
  "storage.autoTagging.getContentEntityRow": () => Effect.succeed(null),
  "storage.books.findBookContentIdByAliasKeys": async () => null,
  "storage.books.upsertBookIdentityAliases": nothing,
  "storage.pageInteractions.assignContentOwnerIfUnownedOrMatching": async () =>
    true,
  "storage.pageInteractions.contentEntityExists": async () => true,
  "storage.pageInteractions.findUserLibraryEntry": async () => null,
  "storage.pageInteractions.getContentEntitiesByIds": async () => [],
  "storage.pageInteractions.getContentEntityByExternalId": async () => null,
  "storage.pageInteractions.getContentEntityLifecycleStatus": async () => null,
  "storage.pageInteractions.getDirectContentEntitiesByIds": async () => [],
  "storage.pageInteractions.getUserLibraryEntryIdForContentId": async () =>
    null,
  "storage.pageInteractions.loadSharedTwitterContentEntity": async () => null,
  "storage.pageInteractions.loadStoredQuotedLinkedInPost": async () => null,
  "storage.pageInteractions.loadStoredQuotedTweet": async () => null,
  "storage.pageInteractions.saveContentEntity": async ({ data }) => ({
    contentEntityId: data?.id ?? TEST_STORED_CONTENT_ID,
    isNew: true,
  }),
  "storage.pageInteractions.saveUserLibraryEntry": async (input) => ({
    isNew: true,
    libraryId: input.userLibraryId ?? input.contentEntityId,
  }),
  "storage.pageInteractions.saveUserLibraryReference": nothing,
  "storage.pageInteractions.setUserSelectorColor": nothing,
  "storage.pageInteractions.updateContentEntity": nothing,
  "storage.pageInteractions.upsertContentEntity": nothing,
  "storage.pageInteractions.upsertContentEntityRelationship": nothing,
  "services.backendSentry.captureException": () => undefined,
  "services.logger.error": () => undefined,
  "services.pageInteractions.fetchPublicUrlResponse": async () => ({
    response: new Response(null, { headers: { "content-type": "text/html" } }),
    bytes: new TextEncoder().encode(PAGE_HTML),
  }),
  "services.mediaTranscriptionRunner.trigger": () => Effect.void,
  "workflow.contentProcessing.createContentProcessingRequest": async () => ({
    id: TEST_REQUEST_ID,
    retried: false,
  }),
  "workflow.contentProcessing.failCurrentContentProcessingStage": nothing,
  "workflow.contentProcessing.findActiveContentProcessingRequestForContentEntity":
    async () => null,
  "workflow.contentProcessing.loadContentProcessingRequest": async () => null,
  "workflow.contentProcessing.markContentProcessingStageCompleted": nothing,
  "workflow.contentProcessing.markContentProcessingStageFailed": nothing,
  "workflow.contentProcessing.markContentProcessingStageRunning": nothing,
  "workflow.contentProcessing.markContentProcessingStageSkipped": nothing,
  "workflow.contentProcessing.patchContentProcessingResult": nothing,
  "workflow.contentProcessing.waitForContentProcessingStage": nothing,
  "workflow.failureInbox.clearAsyncIngestionFailure": nothing,
  "workflow.failureInbox.recordAsyncIngestionFailure": nothing,
  "workflow.mediaTranscriptionQueue.ensureMediaTranscriptionProcessingRequests":
    async () => ({ requestIds: [], createdRequestIds: [] }),
  "workflow.normalizePdfViewerSelectorExternalIdForSave": async (entity) =>
    entity,
  "workflow.preparation.applyPublicWebDetectionForTypedSave": async (entity) =>
    entity,
  "workflow.preparation.applyRequestedSaveTagsToContentEntity": async () => [],
  "workflow.preparation.completeAutoTaggingSkippedIfNoActiveRules": async () =>
    false,
  "workflow.preparation.hasCompleteSocialIdentitySearchChunks": async () =>
    true,
  "workflow.preparation.hasCompleteTwitterProfileSearchChunks": async () =>
    true,
  "workflow.preparation.hasUsableFetchedAutoTaggingContent": async () => false,
  "workflow.resolveUnsavedReferencesForSave": async ({ payload }) => ({
    payload,
    savedReferenceEntities: [],
  }),
  "workflow.saveBilling.assertCanStartSaveStep": nothing,
  "workflow.saveBilling.getMaxBillablePdfPages": () => Effect.succeed(50),
  "workflow.saveBilling.resolveLibrarySaveChargeMicros": async () => 0,
  "workflow.saveQuotedLinkedInPostViaSaveFlow": async () => null,
  "workflow.saveQuotedTweetViaSaveFlow": () => null,
  "workflow.scheduleDirectIndexContentInvocation": () => undefined,
  "workflow.scheduleEnrichContentInvocation": () => undefined,
  "workflow.sharing.ensurePublicSharedGrantForSaveRequest": nothing,
  "workflow.syncSearchContentUserIds": nothing,
  "social.syncSavedSocialPostTargets": nothing,
  invokeRegisteredFunction: async () => ({ success: true }),
};

/** The operations that return an Effect. Their answers are plain functions too. */
const EFFECT_OPERATIONS = [
  "social.getFacebookPostData",
  "social.getInstagram",
  "social.getLinkedIn",
  "social.getRumble",
  "social.getTweet",
  "social.getTwitter",
  "tiktok.",
  "youtube.",
  "services.reddit.",
  "services.pageInteractions.",
  "workflow.enrichment.",
  "workflow.mediaTranscriptionQueue.",
  "workflow.preparation.",
  "workflow.sharing.",
  "workflow.syncSearchContentUserIds",
];
/** The start of the PDF import still returns a Promise. */
const PROMISE_OPERATION = "workflow.preparation.initializePdfContentForSave";

/** Copies the input, so a later change of the object does not change the record. */
function snapshot(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(snapshot);
  }
  if (
    value === null ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, snapshot(entry)]),
  );
}

function withoutDeps(value: unknown): unknown {
  if (Array.isArray(value) || value === null || typeof value !== "object") {
    return value;
  }
  const { deps: _deps, ...input } = value as Record<string, unknown>;
  return input;
}

/** The real Storage of the backend. Only the files are kept in memory. */
function createStorage({ db }: TestDatabase) {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  type StorageDeps = Parameters<typeof createBackendStorage>[0];
  return createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: Date.now,
    objectStorage: {
      upload: async ({ path, body }) => {
        files.set(path, body as Uint8Array<ArrayBuffer>);
        return { data: { path }, error: null };
      },
    } as Partial<StorageDeps["objectStorage"]> as StorageDeps["objectStorage"],
    openObjectReads: () =>
      ({
        download: async ({ path }) => ({
          data: new Blob([files.get(path)!]),
          error: null,
        }),
      }) as Partial<ReturnType<StorageDeps["openObjectReads"]>> as ReturnType<
        StorageDeps["openObjectReads"]
      >,
    xSync: {} as StorageDeps["xSync"],
    searchQdrant: {} as StorageDeps["searchQdrant"],
  });
}

/** The real Logic that prepares a save. The page check has no AI provider. */
function createPreparation({
  storage,
  services,
  pageInteractionsRuntimeWorkflow: { contentProcessing },
}: FunctionHandlerDeps) {
  const deps = { storage, services };
  const saveTags = new SaveTagsLogic({ storage });
  return {
    preparation: new SaveContentPreparationLogic({
      storage,
      services,
      skipAutoTaggingStage: (input) =>
        contentProcessing.markContentProcessingStageSkipped({
          ...input,
          deps,
          stage: "auto_tagging",
        }),
      resolveRequestedSaveTags: (params) =>
        saveTags.resolveRequestedSaveTags(params),
      uploadInlinePdfSourceForInitialization: () => {
        throw new Error("These tests save no PDF file");
      },
      buildRequiredSocialIdentitySearchChunks,
      hasRequiredSocialIdentitySearchChunks,
    }),
    pageRetrieval: new PageContentRetrievalLogic({
      service: services.pageInteractions,
      logger: services.logger,
      backendSentry: services.backendSentry,
      fetchPublicUrlContent,
      evaluate: (async () => ({
        answers: { content: { type: "choice", choice: "usable" } },
      })) as never,
      recordRetrievalSummary: async () => undefined,
    }),
  };
}

type TestDatabase = Awaited<ReturnType<typeof openIsolatedDatabase>>;

export type TestSaveContentBackendOptions = {
  userId?: string | null;
  isServiceRequest?: boolean;
  respond?: Record<string, Responder>;
  /** Makes Storage and the preparation real. `respond` cannot replace them. */
  database?: TestDatabase;
};

/**
 * The dependencies of one save request on in-memory answers. A call without an
 * answer fails, so a save that reaches the wrong Service or Storage fails too.
 */
export function createTestSaveContentBackend({
  userId = TEST_USER_ID,
  isServiceRequest,
  respond = {},
  database,
}: TestSaveContentBackendOptions = {}) {
  const calls: RecordedCall[] = [];
  const background: Promise<unknown>[] = [];
  const responses: Record<string, Responder> = {
    ...defaultResponses,
    "services.edgeRuntime.getWaitUntil": () => (work: Promise<unknown>) => {
      background.push(work);
    },
    ...respond,
  };

  const invoke = (name: string, args: unknown[]) => {
    const response = responses[name];
    if (!response) {
      throw new Error(`Unexpected call to ${name}`);
    }
    const inputs = args.map((arg) => snapshot(withoutDeps(arg)));
    calls.push({ name, input: inputs.length === 1 ? inputs[0] : inputs });
    const answer = () =>
      (response as (...input: unknown[]) => unknown)(...args);
    return name !== PROMISE_OPERATION &&
      EFFECT_OPERATIONS.some((prefix) => name.startsWith(prefix))
      ? attempt(async () => answer())
      : answer();
  };

  const node = (path: string): object =>
    new Proxy(() => undefined, {
      get: (_target, key) =>
        typeof key === "symbol" || key === "then"
          ? undefined
          : node(`${path}.${key}`),
      apply: (_target, _receiver, args) => invoke(path, args),
    });

  const workOwnership = createTestWorkOwnership();
  const deps = {
    storage: database ? createStorage(database) : node("storage"),
    services: new Proxy(
      {},
      {
        get: (_target, key) =>
          key === "workOwnership"
            ? workOwnership
            : typeof key === "symbol"
              ? undefined
              : Reflect.get(node("services"), key),
      },
    ),
    pageInteractionsRuntimeWorkflow: node("workflow"),
    socialSaveWorkflow: node("social"),
    tiktokSaveWorkflow: node("tiktok"),
    youtubeSaveEnrichmentWorkflow: node("youtube"),
    sharingAccessWorkflow: node("sharingAccess"),
    contentProcessingTriggerWorkflow: node("trigger"),
    invokeRegisteredFunction: (...args: unknown[]) =>
      invoke("invokeRegisteredFunction", args),
    userId,
    isServiceRequest,
  } as unknown as FunctionHandlerDeps;
  if (database) {
    const workflow = deps.pageInteractionsRuntimeWorkflow;
    const real = createPreparation(deps);
    deps.pageInteractionsRuntimeWorkflow = new Proxy(workflow, {
      get: (_target, key) => Reflect.get(key in real ? real : workflow, key),
    });
  }

  return {
    deps,
    calls,
    /** Waits for the work after the response, and for work that it starts. */
    backgroundWork: async (): Promise<void> => {
      for (let next = background.shift(); next; next = background.shift()) {
        await next;
      }
    },
    /** The inputs of each call to the operation, in order. */
    inputsOf: (name: string): RecordedInput[] =>
      calls
        .filter((call) => call.name === name)
        .map((call) => call.input as RecordedInput),
    /** The names of the calls that match, in order. */
    namesOf: (pattern: RegExp): string[] =>
      calls.map((call) => call.name).filter((name) => pattern.test(name)),
  };
}
