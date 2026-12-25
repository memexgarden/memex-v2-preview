import { Effect } from "effect";
import { fetchRemoteRasterImageEffect } from "../../images/services/remote-image-service";
import type { FetchRasterImageEffect } from "../../images/services/types";
import type { FacebookServiceInterface } from "../../facebook/types";
import type { InstagramServiceInterface } from "../../instagram/types";
import type { RedditServiceInterface } from "../../reddit/types";
import type { SocialContentProviderService } from "../../social-content/services/social-content-provider-service";
import type { AcquireSocialContentEffect } from "../../social-content/types";
import { wrapFacebookService } from "../../social-content/utils/facebook";
import { wrapInstagramService } from "../../social-content/utils/instagram";
import type { SocialContentProviderConfig } from "../../social-content/utils/provider-config";
import { wrapRedditService } from "../../social-content/utils/reddit";
import { wrapTiktokService } from "../../social-content/utils/tiktok";
import { wrapTwitterService } from "../../social-content/utils/x";
import type { TiktokServiceInterface } from "../../tiktok/types";
import { XOwnKeysService } from "../../twitter/services/x-own-keys-service";
import type {
  TwitterServiceInterface,
  XOwnKeysRequests,
} from "../../twitter/types";
import type {
  YoutubeChannelServiceInterface,
  YoutubeTranscriptServiceInterface,
} from "../../youtube/types";
import { SafeOutboundRequestService } from "../services/safe-outbound-request-service";
import { attempt } from "../utils/attempt";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { getEnv } from "../utils/env";
import { memoizeAsyncFactory } from "../utils/lazy";
import {
  getPositiveIntegerEnvValue,
  resolveXApiConfig,
} from "./backend-services-helpers";
import { providerResponseTape } from "./provider-response-tape";

function createSocialOutboundRequests(): SafeOutboundRequestService {
  return new SafeOutboundRequestService((input, init) => fetch(input, init));
}

const fetchSocialRasterImage: FetchRasterImageEffect = (sourceUrl, params) =>
  fetchRemoteRasterImageEffect(
    createSocialOutboundRequests(),
    sourceUrl,
    params,
  );

export function createYoutubeTranscriptService(
  provider: SocialContentProviderService,
): YoutubeTranscriptServiceInterface {
  const getYoutubeTranscripts =
    memoizeAsyncFactory<YoutubeTranscriptServiceInterface>(
      async () => provider,
    );
  return {
    fetchVideoInfo: async (videoId) =>
      (await getYoutubeTranscripts()).fetchVideoInfo(videoId),
    fetchTranscript: async (videoId, language) =>
      (await getYoutubeTranscripts()).fetchTranscript(videoId, language),
    fetchAudio: async (videoId) => {
      const service = await getYoutubeTranscripts();
      if (!service.fetchAudio) {
        throw new Error(
          "The configured social provider cannot fetch YouTube audio",
        );
      }
      return service.fetchAudio(videoId);
    },
  };
}

export function createYoutubeChannelService(
  provider: SocialContentProviderService,
): YoutubeChannelServiceInterface {
  const getYoutubeChannels = memoizeAsyncFactory(async () => provider);
  return {
    searchChannels: async (query) =>
      (await getYoutubeChannels()).searchChannels(query),
    fetchChannelInfo: async (channelId) =>
      (await getYoutubeChannels()).fetchChannelInfo(channelId),
    fetchChannelVideoPage: async (channelId, options) =>
      (await getYoutubeChannels()).fetchChannelVideoPage!(channelId, options),
    fetchChannelVideos: async (channelId, options) =>
      (await getYoutubeChannels()).fetchChannelVideos(channelId, options),
  };
}

export function createXOwnKeysRequests(): XOwnKeysRequests {
  const xOwnKeys = new XOwnKeysService();
  return {
    requestAppBearerToken: (params) =>
      runBoundaryEffect(xOwnKeys.requestAppBearerTokenEffect(params)),
    getAuthenticatedAccount: (params) =>
      runBoundaryEffect(xOwnKeys.getAuthenticatedAccountEffect(params)),
  };
}

export function createTwitterService(
  acquire: AcquireSocialContentEffect,
): TwitterServiceInterface {
  const twitterRequestTimeoutMs = getPositiveIntegerEnvValue(
    "TWITTER_REQUEST_TIMEOUT_MS",
  );
  const getTwitter = memoizeAsyncFactory(async () => {
    const { TwitterService } =
      await import("../../twitter/services/twitter-service.js");
    return wrapTwitterService({
      acquire,
      direct: new TwitterService({
        rapidApiKey: getEnv("RAPIDAPI_KEY"),
        requestTimeoutMs: twitterRequestTimeoutMs,
      }),
      xApiBearerToken: resolveXApiConfig().bearerToken,
    });
  });
  return {
    fetchBroadcast: (broadcastId) =>
      Effect.flatMap(attempt(getTwitter), (twitter) =>
        twitter.fetchBroadcast(broadcastId),
      ),
    fetchTweet: (tweetId, params) =>
      Effect.flatMap(attempt(getTwitter), (twitter) =>
        twitter.fetchTweet(tweetId, params),
      ),
    resolveTcoUrl: (url) =>
      Effect.flatMap(attempt(getTwitter), (twitter) =>
        twitter.resolveTcoUrl(url),
      ),
    fetchPublicXUserProfileByUsername: (username, params) =>
      Effect.flatMap(attempt(getTwitter), (twitter) =>
        twitter.fetchPublicXUserProfileByUsername(username, params),
      ),
    fetchPublicXUserProfileByUserId: (userId, params) =>
      Effect.flatMap(attempt(getTwitter), (twitter) =>
        twitter.fetchPublicXUserProfileByUserId(userId, params),
      ),
    fetchAuthenticatedUserProfile: (params) =>
      Effect.flatMap(attempt(getTwitter), (twitter) =>
        twitter.fetchAuthenticatedUserProfile(params),
      ),
    fetchRemoteImageAsset: (sourceUrl) =>
      Effect.flatMap(attempt(getTwitter), (twitter) =>
        twitter.fetchRemoteImageAsset(sourceUrl),
      ),
  };
}

export function createFacebookService(
  acquire: AcquireSocialContentEffect,
): FacebookServiceInterface {
  const getFacebook = memoizeAsyncFactory(async () => {
    const { FacebookService } =
      await import("../../facebook/services/facebook-service.js");
    return wrapFacebookService({
      acquire,
      direct: new FacebookService({
        fetchRasterImage: fetchSocialRasterImage,
      }),
    });
  });
  return {
    fetchPost: (postUrl) =>
      Effect.flatMap(attempt(getFacebook), (facebook) =>
        facebook.fetchPost(postUrl),
      ),
    fetchRemoteAsset: (sourceUrl) =>
      Effect.flatMap(attempt(getFacebook), (facebook) =>
        facebook.fetchRemoteAsset(sourceUrl),
      ),
  };
}

export function createInstagramService(
  acquire: AcquireSocialContentEffect,
): InstagramServiceInterface {
  const getInstagram = memoizeAsyncFactory(async () => {
    const { InstagramService } =
      await import("../../instagram/services/instagram-service.js");
    return wrapInstagramService({
      acquire,
      direct: new InstagramService({
        fetchRasterImage: fetchSocialRasterImage,
      }),
    });
  });
  return {
    fetchContent: (contentUrl) =>
      Effect.flatMap(attempt(getInstagram), (instagram) =>
        instagram.fetchContent(contentUrl),
      ),
    fetchProfile: (username) =>
      Effect.flatMap(attempt(getInstagram), (instagram) =>
        instagram.fetchProfile(username),
      ),
    fetchRemoteAsset: (sourceUrl) =>
      Effect.flatMap(attempt(getInstagram), (instagram) =>
        instagram.fetchRemoteAsset(sourceUrl),
      ),
  };
}

export function createTiktokService(
  acquire: AcquireSocialContentEffect,
): TiktokServiceInterface {
  const getTiktok = memoizeAsyncFactory(async () => {
    const { TiktokService } =
      await import("../../tiktok/services/tiktok-service.js");
    return wrapTiktokService({
      acquire,
      direct: new TiktokService({
        outbound: createSocialOutboundRequests(),
        fetchRasterImage: fetchSocialRasterImage,
      }),
    });
  });
  return {
    fetchPostDetail: (videoId) =>
      Effect.flatMap(attempt(getTiktok), (tiktok) =>
        tiktok.fetchPostDetail(videoId),
      ),
    fetchRemoteAsset: (sourceUrl) =>
      Effect.flatMap(attempt(getTiktok), (tiktok) =>
        tiktok.fetchRemoteAsset(sourceUrl),
      ),
    fetchSubtitle: (subtitleUrl) =>
      Effect.flatMap(attempt(getTiktok), (tiktok) =>
        tiktok.fetchSubtitle(subtitleUrl),
      ),
  };
}

export function createRedditService({
  acquire,
  config,
}: {
  acquire: AcquireSocialContentEffect;
  config: SocialContentProviderConfig;
}): RedditServiceInterface {
  const getReddit = memoizeAsyncFactory(async () => {
    const [
      { RedditService },
      { mapReddit3PostToEntity },
      { mapSubredditAboutToEntity },
    ] = await Promise.all([
      import("../../reddit/services/reddit-service.js"),
      import("../../reddit/utils/reddit-post-mapping.js"),
      import("../../reddit/utils/subreddit-mapping.js"),
    ]);
    return wrapRedditService({
      acquire,
      config,
      currentProviderMode: providerResponseTape.currentProviderMode,
      direct: new RedditService({ outbound: createSocialOutboundRequests() }),
      mapReddit3PostToEntity,
      mapSubredditAboutToEntity,
    });
  });
  return {
    fetchPostByUrl: (postUrl) =>
      Effect.flatMap(attempt(getReddit), (reddit) =>
        reddit.fetchPostByUrl(postUrl),
      ),
    fetchSubredditByName: (name) =>
      Effect.flatMap(attempt(getReddit), (reddit) =>
        reddit.fetchSubredditByName(name),
      ),
    resolveShareUrl: (url) =>
      Effect.flatMap(attempt(getReddit), (reddit) =>
        reddit.resolveShareUrl(url),
      ),
    fetchRemoteAsset: (sourceUrl) =>
      Effect.flatMap(attempt(getReddit), (reddit) =>
        reddit.fetchRemoteAsset(sourceUrl),
      ),
    resolveVideoAudioFileUrl: (videoUrl) =>
      Effect.flatMap(attempt(getReddit), (reddit) =>
        reddit.resolveVideoAudioFileUrl(videoUrl),
      ),
  };
}
