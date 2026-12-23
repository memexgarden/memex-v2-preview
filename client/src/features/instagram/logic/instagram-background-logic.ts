import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import type { InstagramVideoMutedPreferenceStorageInterface } from "../storage/instagram-video-muted-preference-storage";
import type {
  InstagramBackgroundEvent,
  InstagramBackgroundRemoteInterface,
} from "./types";

interface InstagramBackgroundDeps extends BackgroundModuleDeps {
  videoMutedPreferenceStorage: InstagramVideoMutedPreferenceStorageInterface;
}

export interface InstagramBackgroundState {}

export class InstagramBackgroundLogic extends LogicWithRPC<
  InstagramBackgroundDeps,
  InstagramBackgroundState,
  InstagramBackgroundEvent,
  InstagramBackgroundRemoteInterface &
    BackgroundModuleRemoteInterface<InstagramBackgroundEvent>
> {
  constructor(deps: InstagramBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  remoteInterface = {
    getVideoMutedPreference: this.getVideoMutedPreference,
    setVideoMutedPreference: this.setVideoMutedPreference,
    events: this.events,
  };

  protected async onInitialize(): Promise<void> {}

  async getVideoMutedPreference(): Promise<boolean | null> {
    const tabId = this.rpcContext?.callingTabId;
    return tabId == null
      ? null
      : this.deps.videoMutedPreferenceStorage.getForTab(tabId);
  }

  async setVideoMutedPreference(muted: boolean): Promise<void> {
    const tabId = this.rpcContext?.callingTabId;
    if (tabId != null) {
      await this.deps.videoMutedPreferenceStorage.setForTab(tabId, muted);
    }
  }
}
