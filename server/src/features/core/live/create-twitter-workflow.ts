import { TwitterBroadcastLogic } from "~/features/twitter/logic/twitter-broadcast-logic";
import { TwitterVideoTranscriptLogic } from "~/features/twitter/logic/twitter-video-transcript-logic";
import { XCredentialSetupLogic } from "~/features/twitter/logic/x-credential-setup-logic";
import type { TwitterWorkflow } from "~/features/twitter/types";
import { parseTweetPayload } from "~/features/twitter/utils/parse-tweet-payload";
import { resolveUserXApiAccess } from "~/features/twitter/utils/user-x-api-access";
import { createTwitterLogic } from "./x-workflows";
import type { TwitterLogic } from "~/features/twitter/logic/twitter-logic";
import type { BackendLogicDeps } from "../handlers/types";

export function createTwitterWorkflow({
  storage,
  services,
  twitter,
}: Pick<BackendLogicDeps, "storage" | "services"> & {
  twitter: Pick<
    TwitterLogic,
    | "getTwitterProfileData"
    | "hasTwitterImageAsset"
    | "uploadTwitterImageAsset"
    | "uploadTwitterProfileImageAsset"
  >;
}): TwitterWorkflow {
  const twitterBroadcast = new TwitterBroadcastLogic({
    storage: {},
    services: { twitter: services.twitter },
  });
  const twitterVideoTranscript = new TwitterVideoTranscriptLogic({
    storage: { twitter: storage.twitter },
    services: {
      backendSentry: services.backendSentry,
      logger: services.logger,
    },
    hydrateBodies: storage.contentBodies.hydrateBodiesEffect.bind(
      storage.contentBodies,
    ),
  });
  const credentialSetup = new XCredentialSetupLogic({
    storage: { twitterCredentials: storage.twitterCredentials },
    services: {},
    credentialSetup: services.xCredentialSetup,
  });
  const manageXDeveloperCredentials: TwitterWorkflow["manageXDeveloperCredentials"] =
    (input, deps) => {
      const requestTwitter = createTwitterLogic(deps);
      if (input.action === "get" || !deps.userId) {
        return requestTwitter.getXDeveloperCredentials(deps.userId);
      }
      return requestTwitter.changeXDeveloperCredentials({
        input,
        userId: deps.userId,
        listener: deps.createXOwnKeysSyncWorkflow(deps),
      });
    };

  return {
    parseTweetPayload,
    resolveUserXApiAccess,
    enrichTweetVideosWithTranscripts: ({ deps, contentEnrichment, ...input }) =>
      twitterVideoTranscript.enrich({
        ...input,
        userId: deps.userId,
        collaborators: {
          saveContent: (payload) =>
            deps.pageInteractionsRuntimeWorkflow.saveContentEntity(payload, {
              ...deps,
              userId: deps.userId ?? null,
            }),
          transcribeMediaUrlCandidates: (params) =>
            contentEnrichment.transcribeMediaUrlCandidatesWithBilling({
              ...params,
              deps,
              transcriptionWorkflow: deps.mediaEnrichmentWorkflow,
            }),
          identifySpeakerIds: (params) =>
            contentEnrichment.identifyTranscriptSpeakerIds({
              ...params,
              deps,
            }),
          reportAsyncEnrichmentIssue: (params) =>
            contentEnrichment.reportAsyncEnrichmentIssue(params),
        },
      }),
    fetchTweet: (tweetId, userId) =>
      createTwitterLogic({ storage, services }).fetchTweet(tweetId, userId),
    getTwitterProfileData: twitter.getTwitterProfileData.bind(twitter),
    hasTwitterImageAsset: twitter.hasTwitterImageAsset.bind(twitter),
    manageXDeveloperCredentials,
    credentialSetup: {
      status: credentialSetup.status.bind(credentialSetup),
      prepare: credentialSetup.prepare.bind(credentialSetup),
      save: (input, deps) =>
        credentialSetup.save({
          input,
          userId: deps.userId,
          saveCredentials: (credentials) =>
            manageXDeveloperCredentials(credentials, deps),
        }),
    },
    resolveBroadcastReplay:
      twitterBroadcast.resolveReplay.bind(twitterBroadcast),
    uploadTwitterImageAsset: twitter.uploadTwitterImageAsset.bind(twitter),
    uploadTwitterProfileImageAsset:
      twitter.uploadTwitterProfileImageAsset.bind(twitter),
  };
}
