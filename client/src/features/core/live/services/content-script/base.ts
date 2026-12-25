import type { ContentScriptServices, ContentScriptServicesDeps } from "./types";
import { RedditContentScriptLogic } from "@/features/reddit/ui/reddit-content-script-logic";
import { TwitterContentScriptLogic } from "@/features/twitter/ui/twitter-content-script-logic";
import { FacebookContentScriptLogic } from "@/features/facebook/ui/facebook-content-script-logic";
import { YoutubeShortsContentScriptLogic } from "@/features/youtube/ui/youtube-shorts-content-script-logic";
import { InstagramContentScriptLogic } from "@/features/instagram/ui/instagram-content-script-logic";
import { RedditHttpService } from "@/features/reddit/services/reddit-http-service";
import { buildUIServices } from "./ui-services";

/**
 * The UI services plus the site logic that the global UI logic uses on every
 * page. The site logic that only acts on its own site (X video summary,
 * TikTok, arXiv, LinkedIn) is added by the caller.
 */
export function setupBaseContentScriptServices(
  _deps: Omit<ContentScriptServicesDeps, "getServices">,
): ContentScriptServices {
  const deps: ContentScriptServicesDeps = {
    ..._deps,
    getServices: () => services,
  };
  const fetchImpl = globalThis.fetch.bind(globalThis);
  const services: ContentScriptServices = {
    ...buildUIServices(deps),
    twitter: new TwitterContentScriptLogic(deps),
    reddit: new RedditContentScriptLogic({
      document: deps.document,
      bgModules: deps.bgModules,
      readSaveAccount: deps.readSaveAccount,
      redditHttp: new RedditHttpService({ fetch: fetchImpl }),
    }),
    facebook: new FacebookContentScriptLogic(deps),
    youtubeShorts: new YoutubeShortsContentScriptLogic(deps),
    instagram: new InstagramContentScriptLogic(deps),
  };
  return services;
}
