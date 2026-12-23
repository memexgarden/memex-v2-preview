import { cn } from "@/features/core/ui/coss/lib/utils";
import type { Placement } from "@/features/core/ui/components/overlay";
import type { McpConnectedProviders } from "@app/common/features/users/types";
import type { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import { DOWNLOAD_LINKS } from "../../utils/download-links";
import type { DashboardActionBarLogic } from "../dashboard-action-bar-logic";
import type { ListMenuItem } from "./dashboard-action-bar-types";

export function getDashboardActionBarIntegrationMenuItems(params: {
  logic: DashboardActionBarLogic;
  state: DashboardActionBarLogic["state"];
  kindleImport: ReturnType<typeof useUICapabilities>["kindleImport"];
  canUseKindleImport: boolean;
  shouldShowKindleImportAlert: boolean;
  tooltipPlacement: Placement;
  mcpConnectedProviders: McpConnectedProviders | undefined;
}): ListMenuItem[] {
  const {
    logic,
    state,
    kindleImport,
    canUseKindleImport,
    shouldShowKindleImportAlert,
    tooltipPlacement,
    mcpConnectedProviders,
  } = params;
  const kindleSyncTooltip = kindleImport.formatSyncTooltip({
    lastSyncAt: state.kindleImportLastSyncAt,
    syncsPerDay:
      state.kindleImportSyncsPerDay ?? kindleImport.defaultSyncsPerDay,
  });
  const kindleIntegrationMenuItems: ListMenuItem[] = canUseKindleImport
    ? [
        state.isKindleImportConfigured
          ? {
              id: "kindle-sync",
              label: state.isKindleImportSyncing ? "Syncing..." : "Sync Kindle",
              icon: "kindleMonochrome",
              ariaLabel: "Sync Kindle",
              title: "Sync Kindle",
              disabled: state.isKindleImportSyncing,
              tooltipContent: (
                <div className={"flex flex-col items-center gap-0.5"}>
                  <div>{kindleSyncTooltip.title}</div>
                  <div className={cn(true, "text-muted-foreground")}>
                    {kindleSyncTooltip.lastSync}
                  </div>
                </div>
              ),
              tooltipPlacement,
              onClick: () => {
                logic.manualSyncKindleImport();
              },
            }
          : {
              id: "kindle-connect",
              label: "Kindle",
              icon: "kindleMonochrome",
              ariaLabel: "Connect Kindle import",
              title: "Connect Kindle import",
              onClick: () => {
                void logic.startKindleImportLogin();
              },
            },
      ]
    : [];
  const integrationMenuItems: ListMenuItem[] = shouldShowKindleImportAlert
    ? []
    : [
        ...kindleIntegrationMenuItems,
        ...DOWNLOAD_LINKS.flatMap((link) => {
          const agentProvider =
            link.agentPluginId === "chatgpt" ? "codex" : link.agentPluginId;
          const connectionSummary =
            agentProvider && mcpConnectedProviders?.[agentProvider]
              ? "Connected"
              : undefined;
          const isAgentPluginSetup = link.agentPluginId != null;
          const integrationItem: ListMenuItem = {
            id: link.label,
            label: connectionSummary
              ? `${link.label} · ${connectionSummary}`
              : link.label,
            icon: link.icon,
            iconOriginalImage: link.originalImage,
            ariaLabel: connectionSummary
              ? `${link.ariaLabel}. ${connectionSummary}.`
              : link.ariaLabel,
            title: connectionSummary
              ? `${link.title}. ${connectionSummary}.`
              : link.title,
            href: isAgentPluginSetup ? undefined : link.href,
            target: isAgentPluginSetup ? undefined : (link.target ?? "_blank"),
            rel: isAgentPluginSetup
              ? undefined
              : (link.rel ?? "noopener noreferrer"),
            onClick: () => {
              if (link.agentPluginId) {
                logic.openAgentPluginSetup(link.agentPluginId);
                return;
              }
              logic.closeDownloadMenu();
            },
          };
          return [integrationItem];
        }),
      ];
  return integrationMenuItems;
}
