import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import {
  FaviconsBackgroundEvent,
  FaviconsBackgroundRemoteInterface,
  FaviconsBackgroundState,
} from "./types";
import { bytesToDataUrl } from "@app/common/features/core/utils/blob-utils";

export interface FaviconsBackgroundDeps extends BackgroundModuleDeps {}

export class FaviconsBackgroundLogic extends LogicWithRPC<
  FaviconsBackgroundDeps,
  FaviconsBackgroundState,
  FaviconsBackgroundEvent,
  FaviconsBackgroundRemoteInterface
> {
  remoteInterface: FaviconsBackgroundRemoteInterface = {
    getFaviconDataUrlForDomain: this.getFaviconDataUrlForDomain,
    events: this.events,
  };

  constructor(deps: FaviconsBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  async getFaviconDataUrlForDomain(domain: string) {
    const result = await this.deps.services.cloudFunctions.fetchFavicon({
      domain,
    });
    if (result.status === "success") {
      return bytesToDataUrl(result.data, result.mimeType);
    }
    return undefined;
  }
}
