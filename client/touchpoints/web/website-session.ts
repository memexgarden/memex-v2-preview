import { WebsiteSessionBackgroundLogic } from "@/features/website-session/logic/website-session-background-logic";
import type { WebsiteSessionBackgroundRemoteInterface } from "@/features/website-session/logic/types";
import { WebsiteSessionStorage } from "@/features/website-session/storage/website-session-storage";

export const websiteSessionBackground: WebsiteSessionBackgroundRemoteInterface =
  new WebsiteSessionBackgroundLogic({
    storage: new WebsiteSessionStorage({
      window: typeof window === "undefined" ? null : window,
    }),
    now: () => Date.now(),
  });
