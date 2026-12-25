import { Effect } from "effect";
import { ProviderCredentialCryptoService } from "@app/common/features/provider-credentials/services/provider-credential-crypto-service";
import { resolveMemexServicesOrigin } from "@app/common/features/core/utils/public-endpoints";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { createMemexServicesClient } from "~/features/memex-services/utils/create-memex-services-client";
import { FetchSocialContentLogic } from "~/features/content-api/logic/fetch-social-content-logic";
import { GetContentLogic } from "~/features/content-api/logic/get-content-logic";
import { ReplayMemexGardenContentLogic } from "~/features/content-api/logic/replay-memex-garden-content-logic";
import type { ContentApiWorkflow } from "~/features/content-api/types";
import { MemexPricesLogic } from "~/features/memex-services/logic/memex-prices-logic";
import { MemexServicesCredentialLogic } from "~/features/memex-services/logic/memex-services-credential-logic";
import { MemexPricesService } from "~/features/memex-services/services/memex-prices-service";
import { resolveSocialContentProviderConfig } from "~/features/social-content/utils/provider-config";
import { getEnv } from "~/features/core/utils/env";
import { createYoutubeTranscriptDataLogic } from "./create-youtube-transcript-data";
import type { BackendLogicDeps, FunctionHandlerDeps } from "../handlers/types";
import { providerResponseTape } from "./provider-response-tape";
import { createTwitterLogic } from "./x-workflows";

type ContentApiWorkflowRefs = Pick<
  FunctionHandlerDeps,
  | "contentBillingWorkflow"
  | "mediaEnrichmentWorkflow"
  | "mediaTranscriptionTimingLogs"
  | "socialSaveWorkflow"
  | "tiktokSaveWorkflow"
>;

export function createContentApiWorkflow(
  deps: BackendLogicDeps,
  selfHosted: boolean,
  getWorkflows: () => ContentApiWorkflowRefs,
): ContentApiWorkflow {
  const provider = resolveSocialContentProviderConfig((key) => getEnv(key));
  const memexServicesOrigin = resolveMemexServicesOrigin(
    getEnv("MEMEX_SERVICES_URL"),
  );
  const twitter = createTwitterLogic({
    storage: deps.storage,
    services: deps.services,
  });
  const getYoutubeLogic = () => {
    const workflows = getWorkflows();
    return createYoutubeTranscriptDataLogic({
      db: deps.db,
      services: deps.services,
      storage: deps.storage,
      contentBillingWorkflow: workflows.contentBillingWorkflow,
      mediaEnrichmentWorkflow: workflows.mediaEnrichmentWorkflow,
      mediaTranscriptionTimingLogs: workflows.mediaTranscriptionTimingLogs,
    });
  };

  const fetchSocialContent = new FetchSocialContentLogic({
    storage: deps.storage.contentFetches,
    selfHosted,
    billing: {
      assertCanStartSaveStep: (userId, requiredUsageMicros) =>
        getWorkflows().contentBillingWorkflow.assertCanStartSaveStep(
          userId,
          requiredUsageMicros,
        ),
      chargeUsageBalance: (params) =>
        getWorkflows().contentBillingWorkflow.chargeUsageBalance(params),
    },
    recordProviderResponses: (work) =>
      Effect.tryPromise({
        try: (signal) =>
          providerResponseTape.recordProviderResponses(
            provider.mode,
            () => runBoundaryEffect(work, { signal }),
            signal,
          ),
        catch: (error) => error,
      }),
    providers: {
      getTweetSaveData: ({ tweetId, userId }) =>
        twitter.getTweetSaveData({ tweetId, userId }),
      getTwitterProfileData: ({ username, userId }) =>
        twitter.getTwitterProfileData({ username, userId }),
      getYoutubeMetadata: ({ userId, youtubeId }) =>
        getYoutubeLogic().getYoutubeMetadataDataEffect(
          userId,
          youtubeId,
          {},
          { persistAssets: false },
        ),
      getYoutubeCaptions: ({ userId, youtubeId }) =>
        getYoutubeLogic().getYoutubeTranscriptDataOnlyEffect({
          youtubeId,
          userId,
        }),
      getTiktokVideoCoreData: (externalId) =>
        getWorkflows().tiktokSaveWorkflow.getTiktokVideoCoreData(externalId, {
          existingEntity: {},
        }),
      getInstagramPostData: (params) =>
        getWorkflows().socialSaveWorkflow.getInstagramPostData(params),
      getInstagramProfileData: (params) =>
        getWorkflows().socialSaveWorkflow.getInstagramProfileData(params),
      getFacebookPostData: (params) =>
        getWorkflows().socialSaveWorkflow.getFacebookPostData({
          ...params,
          deps: {
            services: { facebook: deps.services.facebook },
          },
        }),
      getLinkedInPostSaveData: (url) =>
        getWorkflows().socialSaveWorkflow.getLinkedInPostSaveData(
          url,
          deps.services.linkedIn,
        ),
      getLinkedInProfileSaveData: (url, options) =>
        getWorkflows().socialSaveWorkflow.getLinkedInProfileSaveData(
          url,
          deps.services.linkedIn,
          options,
        ),
      getLinkedInCompanySaveData: (url) =>
        getWorkflows().socialSaveWorkflow.getLinkedInCompanySaveData(
          url,
          deps.services.linkedIn,
        ),
      fetchRedditPostByUrl: (url) => deps.services.reddit.fetchPostByUrl(url),
      fetchRedditSubredditByName: (subredditName) =>
        deps.services.reddit.fetchSubredditByName(subredditName),
      getRumbleVideoSaveData: (url) =>
        getWorkflows().socialSaveWorkflow.getRumbleVideoSaveData({
          incoming: { url },
        }),
      fetchRumbleChannel: (channelUrl) =>
        deps.services.rumble.fetchChannel(channelUrl),
    },
  });

  const memexServicesCredentials = new MemexServicesCredentialLogic({
    storage: deps.storage.memexServices,
    services: {
      crypto: new ProviderCredentialCryptoService({
        encryptionKey: getEnv("OPENROUTER_KEY_ENCRYPTION_KEY"),
        encryptionKeyName: "OPENROUTER_KEY_ENCRYPTION_KEY",
      }),
    },
  });
  const memexGardenContent = new ReplayMemexGardenContentLogic({
    source: provider.source,
    responseTape: providerResponseTape,
    readCredential: () =>
      runBoundaryEffect(memexServicesCredentials.readCredential()),
    requestContent: (credential, url, signal) =>
      runBoundaryEffect(
        createMemexServicesClient(
          credential,
          memexServicesOrigin,
        ).requestContent(url, signal),
        { signal },
      ),
  });

  const getContent = new GetContentLogic({
    storage: { pageInteractions: deps.storage.pageInteractions },
    fetchSocialContent: (params) => fetchSocialContent.execute(params),
    withMemexGardenContent: ({ urls, signal, run }) =>
      memexGardenContent.execute({
        urls,
        signal,
        run: () => runBoundaryEffect(run(), { signal }),
      }),
  });

  return {
    fetchSocialContent: {
      executeEffect: (params) => fetchSocialContent.execute(params),
    },
    getContent,
    memexGardenContent,
    prices: new MemexPricesLogic({
      memexGarden: selfHosted
        ? new MemexPricesService({ hostedOrigin: memexServicesOrigin })
        : null,
      now: Date.now,
    }),
  };
}
