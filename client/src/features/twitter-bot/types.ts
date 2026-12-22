import type { ResolveTwitterBotDashboardViewerOutput } from "@app/common/features/twitter-bot/dashboard-viewer-types";

export type TwitterBotDashboardViewerState =
  | {
      status: "inactive";
      requestedTid: null;
      twitterHandle: null;
      isReadOnly: false;
    }
  | {
      status: "loading";
      requestedTid: string;
      twitterHandle: string | null;
      isReadOnly: true;
    }
  | ({
      requestedTid: string;
    } & ResolveTwitterBotDashboardViewerOutput)
  | {
      status: "error";
      requestedTid: string;
      twitterHandle: string | null;
      isReadOnly: true;
      message?: string;
    };

export function getInactiveTwitterBotDashboardViewerState(): TwitterBotDashboardViewerState {
  return {
    status: "inactive",
    requestedTid: null,
    twitterHandle: null,
    isReadOnly: false,
  };
}
