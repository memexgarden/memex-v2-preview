import { ContentEntityPersistenceLogic } from "~/features/page-interactions/logic/content-entity-persistence-logic";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { getEnv, isEmulator } from "~/features/core/utils/env";
import { QdrantChunkIndexingLogicPlugin } from "~/features/search/logic/qdrant-chunk-indexing-logic-plugin";
import { ensureSharedLibraryEntryLink } from "~/features/sharing/handlers/ensure-shared-library-entry-link";
import { updateSharedLibraryEntryLinkPermission } from "~/features/sharing/handlers/update-shared-library-entry-link-permission";
import { TwitterLogic } from "~/features/twitter/logic/twitter-logic";
import { parseTweetPayload } from "~/features/twitter/utils/parse-tweet-payload";
import { resolveFunctionsEndpoint } from "@app/common/features/core/utils/instance/function-endpoint";
import { resolveMemexPublicEndpoints } from "@app/common/features/core/utils/public-endpoints";
import { XSyncLogic } from "~/features/x-sync/logic/x-sync-logic";
import { type SaveXSyncBatch } from "~/features/x-sync/types";
import { XSyncWebhookLogic } from "~/features/x-sync/logic/x-sync-webhook-logic";
import { HttpXHistoryImportRunnerService } from "~/features/x-sync/services/http-x-history-import-runner-service";
import { XSyncApiService } from "~/features/x-sync/services/x-sync-api-service";
import { TwitterBotChapterReplyLogic } from "~/features/twitter-bot/logic/twitter-bot-chapter-reply-logic";
import { TwitterBotMentionCommandLogic } from "~/features/twitter-bot/logic/twitter-bot-mention-command-logic";
import { TwitterBotSummaryReplyLogic } from "~/features/twitter-bot/logic/twitter-bot-summary-reply-logic";
import { TwitterBotTranslationLogic } from "~/features/twitter-bot/logic/twitter-bot-translation-logic";
import { TwitterBotUserLogic } from "~/features/twitter-bot/logic/twitter-bot-user-logic";
import { ProcessTwitterMentionLogic } from "~/features/twitter-bot/logic/process-twitter-mention-logic";
import { TwitterBotAccountClaimLogic } from "~/features/twitter-bot/logic/twitter-bot-account-claim-logic";
import { TwitterBotDashboardViewerLogic } from "~/features/twitter-bot/logic/twitter-bot-dashboard-viewer-logic";
import { TwitterBotWebhookLogic } from "~/features/twitter-bot/logic/twitter-bot-webhook-logic";
import { EdgeRuntimeBackgroundTaskService } from "~/features/twitter-bot/services/edge-runtime-background-task-service";
import type {
  TwitterBotMentionRequestContext,
  TwitterBotWorkflow,
} from "~/features/twitter-bot/types";
import { backgroundWorkerServiceAuth } from "../utils/background-worker-service-auth";
import type { BackendLogicDeps, FunctionHandlerDeps } from "../handlers/types";

export function createTwitterLogic({
  storage,
  services,
}: Pick<FunctionHandlerDeps, "storage" | "services">): TwitterLogic {
  const pageInteractions = new ContentEntityPersistenceLogic({
    storage: { pageInteractions: storage.pageInteractions },
  });
  return new TwitterLogic({
    storage: {
      twitter: storage.twitter,
      twitterCredentials: storage.twitterCredentials,
    },
    services: {
      twitter: services.twitter,
      xOwnKeys: services.xOwnKeys,
      logger: services.logger,
    },
    pageInteractions,
  });
}

export function createTwitterBotWorkflow({
  storage,
  services,
  getHandlerDeps,
  initializeBotUser,
  chunkIndexing,
  twitter,
}: Pick<BackendLogicDeps, "storage" | "services"> & {
  initializeBotUser: FunctionHandlerDeps["userInitializationWorkflow"]["initializeUser"];
  chunkIndexing: QdrantChunkIndexingLogicPlugin;
  twitter: TwitterLogic;
  getHandlerDeps(
    context: TwitterBotMentionRequestContext,
    userId: string | null,
  ): FunctionHandlerDeps;
}): TwitterBotWorkflow {
  const { process: node } = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  const readEnv = (name: string): string | undefined =>
    node?.env?.[name]?.trim() || undefined;
  const botHandle = readEnv("TWITTER_BOT_HANDLE") ?? "memexgarden";
  const staleMs = Number(readEnv("TWITTER_BOT_PROCESSING_STALE_MS"));
  const backgroundTask = new EdgeRuntimeBackgroundTaskService();

  const chapter = new TwitterBotChapterReplyLogic({
    openRouter: services.openRouter,
  });
  const command = new TwitterBotMentionCommandLogic({
    openRouter: services.openRouter,
  });
  const translation = new TwitterBotTranslationLogic({
    openRouter: services.openRouter,
  });
  const summary = new TwitterBotSummaryReplyLogic({
    openRouter: services.openRouter,
    backendSentry: services.backendSentry,
    logTiming:
      node?.env?.E2E_TIMING_LOGS === "true" ||
      node?.env?.SUMMARY_TIMING_LOGS === "true",
    translateReplies: (params) => translation.translateReplies(params),
  });
  const user = new TwitterBotUserLogic({
    services,
    storage,
    functionsTestMode: node?.env?.MEMEX_FUNCTIONS_TEST_MODE === "true",
    initializeUser: initializeBotUser,
  });
  const mention = new ProcessTwitterMentionLogic({
    storage: {
      contentBodies: storage.contentBodies,
      pageInteractions: storage.pageInteractions,
      twitterBot: storage.twitterBot,
      user: storage.user,
    },
    services: {
      backendSentry: services.backendSentry,
      logger: services.logger,
      twitterBot: services.twitterBot,
    },
    backgroundTask,
    bindContentWorkflows: (context) => ({
      saveContentEntity: (input, userId) => {
        const deps = getHandlerDeps(context, userId);
        return deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
          input,
          deps,
        );
      },
      ensureSharedLibraryEntryLink: (input, userId) =>
        ensureSharedLibraryEntryLink(input, getHandlerDeps(context, userId)),
      updateSharedLibraryEntryLinkPermission: (input, userId) =>
        updateSharedLibraryEntryLinkPermission(
          input,
          getHandlerDeps(context, userId),
        ),
    }),
    syncSearchContentUserIds: (contentId) =>
      chunkIndexing.syncSearchContentUserIds({ contentId }),
    mentionWorkflows: {
      buildChapterReplies: (params) => chapter.execute(params),
      buildSummaryReplies: (params) => summary.execute(params),
      detectCommand: (params) => command.execute(params),
      translateTranscriptBlockGroups: (params) =>
        translation.translateTranscriptBlockGroups(params),
      getOrCreateUser: (params) => user.getOrCreate(params),
      resolveExistingUser: (params) => user.resolveExisting(params),
    },
    mentionConfig: {
      botHandle,
      replyAuthorName: readEnv("TWITTER_BOT_DISPLAY_NAME") ?? "Memex Garden",
      staleProcessingMentionThresholdMs:
        Number.isFinite(staleMs) && staleMs > 0
          ? Math.max(1_000, Math.trunc(staleMs))
          : 15 * 60 * 1000,
    },
  });
  const claim = new TwitterBotAccountClaimLogic({
    storage: {
      pageInteractions: storage.pageInteractions,
      searchQdrant: storage.searchQdrant,
      twitterBot: storage.twitterBot,
      user: storage.user,
    },
    services: {
      authAdmin: services.authAdmin,
      backendSentry: services.backendSentry,
    },
    initializeUser: (input) =>
      initializeBotUser({ ...input, storage, services }),
    collectUserSearchIndexTargets: (userId) =>
      chunkIndexing.collectUserSearchIndexTargets({ userId }),
    syncDeletedUserSearchIndex: (input) =>
      chunkIndexing.syncDeletedUserSearchIndex(input),
  });
  const dashboard = new TwitterBotDashboardViewerLogic({
    storage,
    getTwitterProfileData: ({ twitterHandle, userId }) =>
      twitter.getTwitterProfileData({ username: twitterHandle, userId }),
  });
  const webhook = new TwitterBotWebhookLogic({
    storage,
    services,
    backgroundTask,
    parseTweetPayload,
    config: {
      botHandle: botHandle.toLowerCase(),
      botUserId: readEnv("TWITTER_BOT_USER_ID") ?? null,
      workerToken: readEnv(backgroundWorkerServiceAuth.envVar),
      debugWebhook: readEnv("TWITTER_BOT_DEBUG_WEBHOOK") === "true",
    },
  });

  return {
    getOrCreateUser: (params) => user.getOrCreate(params),
    claimAccount: (params) => claim.execute(params),
    processMention: (params) => mention.execute(params),
    resolveDashboardViewer: (params) => dashboard.execute(params),
    getWebhookCrcResponseToken: (token) => webhook.getCrcResponseToken(token),
    verifyWebhookSignature: (body, signature) =>
      webhook.verifySignature(body, signature),
    processWebhook: (params) => webhook.execute(params),
  };
}

export interface XSyncConfig {
  api: Omit<ConstructorParameters<typeof XSyncApiService>[0], "fetch">;
  importRunner: { serviceUrl: string; authToken: string };
  webhookId: string;
  webhookEndpoint: {
    publicOrigin: string;
    apiUrl: string;
    publicFunctionsUrl: string;
  };
  isSelfHosted: boolean;
}

function createXSyncDeps(
  {
    storage,
    services,
    twitterWorkflow,
  }: Pick<FunctionHandlerDeps, "storage" | "services" | "twitterWorkflow">,
  config: Pick<XSyncConfig, "api" | "importRunner">,
) {
  const fetch = globalThis.fetch.bind(globalThis);
  return {
    services: {
      logger: services.logger,
      xHistoryImportRunner: new HttpXHistoryImportRunnerService({
        fetch,
        ...config.importRunner,
      }),
      xSync: new XSyncApiService({
        fetch,
        ...config.api,
      }),
    },
    storage: {
      user: storage.user,
      pageInteractions: storage.pageInteractions,
      xSync: storage.xSync,
    },
    resolveXApiAccess: (userId: string) =>
      twitterWorkflow.resolveUserXApiAccess({
        twitterCredentials: storage.twitterCredentials,
        xOwnKeys: services.xOwnKeys,
        userId,
      }),
  };
}

// X must reach the public gateway even when the worker uses private endpoints.
function getXSyncWebhookBaseUrl({
  publicOrigin,
  apiUrl,
  publicFunctionsUrl,
}: XSyncConfig["webhookEndpoint"]): string {
  const functionsUrl = publicOrigin
    ? resolveMemexPublicEndpoints(publicOrigin).functionsUrl
    : resolveFunctionsEndpoint(apiUrl, publicFunctionsUrl);
  return `${functionsUrl}/x-sync-webhook`;
}

// The worker and edge wrapper can build new workflow dependencies during operations.
let liveXSyncConfig: XSyncConfig | undefined;

export function getLiveXSyncConfig(): XSyncConfig {
  return (liveXSyncConfig ??= {
    api: {
      oauthClientId: getEnv("X_OAUTH_CLIENT_ID"),
      oauthClientSecret: getEnv("X_OAUTH_CLIENT_SECRET"),
      consumerSecret: getEnv("X_API_SECRET_TOKEN"),
      bearerToken: getEnv("X_API_BEARER_TOKEN"),
    },
    importRunner: {
      serviceUrl:
        getEnv("BACKGROUND_WORKERS_URL").trim() ||
        (isEmulator() ? "http://127.0.0.1:8082" : ""),
      authToken: getEnv("BACKGROUND_WORKER_SERVICE_TOKEN").trim(),
    },
    webhookId: getEnv("X_SYNC_WEBHOOK_ID"),
    webhookEndpoint: {
      publicOrigin: getEnv("MEMEX_PUBLIC_ORIGIN"),
      apiUrl: getEnv("MEMEX_PUBLIC_API_URL") || getEnv("MEMEX_API_URL"),
      publicFunctionsUrl: getEnv("PUBLIC_FUNCTIONS_URL"),
    },
    isSelfHosted: Boolean(getEnv("MEMEX_INSTANCE_ID")),
  });
}

export function createXSyncWorkflow(config: XSyncConfig) {
  return {
    createLogic(deps: FunctionHandlerDeps) {
      const logic = new XSyncLogic({
        ...createXSyncDeps(deps, config),
        webhookId: config.webhookId,
        webhookBaseUrl: getXSyncWebhookBaseUrl(config.webhookEndpoint),
        isSelfHosted: config.isSelfHosted,
        getUsageBalanceMicros: (userId) =>
          deps.contentBillingWorkflow.getTotalRemainingUsageBalanceMicros(
            userId,
          ),
      });
      const saveBatch: SaveXSyncBatch = ({ userId, items }) =>
        deps.pageInteractionsRuntimeWorkflow.saveContentEntityFunction(
          { items },
          { ...deps, userId, isServiceRequest: true },
        );
      return {
        manage: (
          input: Parameters<XSyncLogic["manage"]>[0]["input"],
          userId: string | null,
        ) =>
          runBoundaryEffect(logic.manage({ input, userId, saveBatch }), {
            signal: input.action === "status" ? deps.request.signal : undefined,
          }),
        handleWebhookEvent: (
          event: Omit<
            Parameters<XSyncLogic["handleWebhookEvent"]>[0],
            "saveBatch"
          >,
        ) =>
          runBoundaryEffect(logic.handleWebhookEvent({ ...event, saveBatch })),
        beforeOwnKeysChange: (userId: string) =>
          runBoundaryEffect(logic.beforeOwnKeysChange(userId)),
        afterOwnKeysChange: (userId: string) =>
          runBoundaryEffect(logic.afterOwnKeysChange(userId)),
        sweep: (input: Parameters<XSyncLogic["sweep"]>[0]) =>
          logic.sweep(input, saveBatch),
        listUnfinishedImportUserIds: () => logic.listUnfinishedImportUserIds(),
        runImport: (input: Parameters<XSyncLogic["runImport"]>[0]) =>
          logic.runImport(input, saveBatch),
      };
    },
    createWebhookLogic: (
      deps: Pick<
        FunctionHandlerDeps,
        "db" | "storage" | "services" | "twitterWorkflow"
      >,
    ) => new XSyncWebhookLogic(createXSyncDeps(deps, config)),
  };
}
