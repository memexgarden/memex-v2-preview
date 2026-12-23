import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  PageElementServiceInterface,
  WebExtensionNavigationServiceInterface,
} from "../types";
import type {
  WebExtensionBackgroundEvents,
  WebExtensionBackgroundRemoteInterface,
  WebExtensionBackgroundState,
} from "./types";

export interface Deps extends BackgroundModuleDeps {
  navigationService: WebExtensionNavigationServiceInterface;
  pageElementService: PageElementServiceInterface;
}

export class WebExtensionBackgroundLogic extends LogicWithRPC<
  Deps,
  WebExtensionBackgroundState,
  WebExtensionBackgroundEvents,
  WebExtensionBackgroundRemoteInterface
> {
  remoteInterface: WebExtensionBackgroundRemoteInterface = {
    events: this.events,
    openOptionsPage: (args) => this.openOptionsPage(args),
    openTab: (args) => this.openTab(args),
    notifyWhenCustomElementDefined: (args) =>
      this.notifyWhenCustomElementDefined(args),
  };

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  openOptionsPage: WebExtensionBackgroundRemoteInterface["openOptionsPage"] =
    async (args) => {
      let url = this.deps.navigationService.getRuntimeUrl("options.html");

      if (args?.queryParameters) {
        const params = new URLSearchParams(args.queryParameters);
        url += `?${params.toString()}`;
      }

      if (args?.hash) {
        url += `#${args.hash}`;
      }

      await this.deps.navigationService.openTab(url);
    };

  openTab: WebExtensionBackgroundRemoteInterface["openTab"] = async ({
    url,
  }) => {
    await this.deps.navigationService.openTab(url);
  };

  notifyWhenCustomElementDefined: WebExtensionBackgroundRemoteInterface["notifyWhenCustomElementDefined"] =
    async (args) => {
      const tabId = this.rpcContext?.callingTabId;
      if (tabId == null) {
        throw new Error("Custom element notification requires a calling tab");
      }
      await this.deps.pageElementService.notifyWhenCustomElementDefined({
        ...args,
        tabId,
      });
    };
}
